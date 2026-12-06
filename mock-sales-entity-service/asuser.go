// User mode (SF_AUTH_MODE=user): the per-user deployment of the sales entity service.
//
// Every /as-user/* request must carry the caller's Salesforce access token in X-Salesforce-Token,
// obtained by the MCP server through OAuth 2.0 token exchange. This mock holds no Salesforce
// credentials of its own. It checks the token against Salesforce (userinfo), so a call only
// succeeds for a real, active Salesforce session, and /as-user/whoami reads Salesforce as that
// user. The search routes still return the fixed sample data: only whoami shows real per-user
// visibility.
package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const (
	salesforceTokenHeader = "X-Salesforce-Token"
	// Error codes in the JSON body. The MCP server drops its cached token and exchanges again on
	// SALESFORCE_TOKEN_REJECTED, so the code must not be used for any other 401.
	codeTokenMissing  = "SALESFORCE_TOKEN_MISSING"
	codeTokenRejected = "SALESFORCE_TOKEN_REJECTED"
	codeUnavailable   = "SALESFORCE_UNAVAILABLE"

	identityCacheTTL = time.Minute
	maxCachedTokens  = 1000
)

// salesforceIdentity is the subset of Salesforce's /services/oauth2/userinfo response used here.
type salesforceIdentity struct {
	UserID            string `json:"user_id"`
	OrganizationID    string `json:"organization_id"`
	PreferredUsername string `json:"preferred_username"`
	Name              string `json:"name"`
	Email             string `json:"email"`
}

type identityKey struct{}

type serviceErrorWithCode struct {
	Message string `json:"message"`
	Code    string `json:"code"`
}

// salesforceClient calls one fixed Salesforce org (SALESFORCE_BASE_URL) with the caller's token.
// The host is configuration, never taken from the request, so callers can't redirect the calls.
type salesforceClient struct {
	baseURL    string
	apiVersion string
	http       *http.Client
	logger     *slog.Logger

	mu    sync.Mutex
	cache map[string]cachedIdentity // key: SHA-256 of the token, never the token itself
}

type cachedIdentity struct {
	identity salesforceIdentity
	expires  time.Time
}

func newSalesforceClient(baseURL, apiVersion string, logger *slog.Logger) (*salesforceClient, error) {
	u, err := url.Parse(baseURL)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return nil, fmt.Errorf("SALESFORCE_BASE_URL must be an https URL, e.g. https://<domain>.my.salesforce.com")
	}
	if apiVersion == "" {
		apiVersion = "62.0"
	}
	return &salesforceClient{
		baseURL:    strings.TrimRight(baseURL, "/"),
		apiVersion: apiVersion,
		http:       &http.Client{Timeout: 10 * time.Second},
		logger:     logger,
		cache:      map[string]cachedIdentity{},
	}, nil
}

var errTokenRejected = errors.New("salesforce rejected the token")

// get calls a Salesforce REST path as the token's user and decodes the JSON response.
func (c *salesforceClient) get(ctx context.Context, token, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("calling salesforce: %w", err)
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		return errTokenRejected
	case resp.StatusCode != http.StatusOK:
		return fmt.Errorf("salesforce returned HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// identity returns who the token belongs to, cached briefly per token.
func (c *salesforceClient) identity(ctx context.Context, token string) (salesforceIdentity, error) {
	sum := sha256.Sum256([]byte(token))
	key := hex.EncodeToString(sum[:])
	now := time.Now()

	c.mu.Lock()
	if hit, ok := c.cache[key]; ok && now.Before(hit.expires) {
		c.mu.Unlock()
		return hit.identity, nil
	}
	c.mu.Unlock()

	var id salesforceIdentity
	if err := c.get(ctx, token, "/services/oauth2/userinfo", &id); err != nil {
		return salesforceIdentity{}, err
	}
	if id.UserID == "" {
		return salesforceIdentity{}, errors.New("salesforce userinfo had no user_id")
	}

	c.mu.Lock()
	if len(c.cache) >= maxCachedTokens {
		for k, v := range c.cache {
			if now.After(v.expires) {
				delete(c.cache, k)
			}
		}
		if len(c.cache) >= maxCachedTokens {
			c.cache = map[string]cachedIdentity{}
		}
	}
	c.cache[key] = cachedIdentity{identity: id, expires: now.Add(identityCacheTTL)}
	c.mu.Unlock()
	return id, nil
}

// requireSalesforceUser rejects requests without a valid Salesforce user token and puts the
// caller's identity in the request context. The token is never logged.
func (c *salesforceClient) requireSalesforceUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := strings.TrimSpace(r.Header.Get(salesforceTokenHeader))
		if token == "" {
			writeJSON(w, http.StatusUnauthorized, serviceErrorWithCode{salesforceTokenHeader + " is required", codeTokenMissing})
			return
		}
		id, err := c.identity(r.Context(), token)
		switch {
		case errors.Is(err, errTokenRejected):
			writeJSON(w, http.StatusUnauthorized, serviceErrorWithCode{"Salesforce rejected the token", codeTokenRejected})
			return
		case err != nil:
			c.logger.Error("salesforce identity check failed", "path", r.URL.Path, "error", err.Error(),
				"correlationId", r.Header.Get("correlationId"))
			writeJSON(w, http.StatusBadGateway, serviceErrorWithCode{"Salesforce is unavailable", codeUnavailable})
			return
		}
		if holder, ok := r.Context().Value(requestCallerKey{}).(*requestCaller); ok {
			holder.salesforceUserID = id.UserID
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), identityKey{}, id)))
	})
}

// requestCaller lets the request logger (main.go) record which Salesforce user a call ran as.
type requestCaller struct{ salesforceUserID string }

type requestCallerKey struct{}

func identityFrom(r *http.Request) (salesforceIdentity, bool) {
	id, ok := r.Context().Value(identityKey{}).(salesforceIdentity)
	return id, ok
}

// sampleAccount is one row of the whoami visibility sample.
type sampleAccount struct {
	ID    string  `json:"id"`
	Name  *string `json:"name"`
	Owner *string `json:"owner"`
}

// whoamiHandler returns the caller's Salesforce identity and up to five accounts that user can
// see, read live from Salesforce with the caller's token. Shaped as a one-element array like the
// search routes.
func (c *salesforceClient) whoamiHandler(w http.ResponseWriter, r *http.Request) {
	id, ok := identityFrom(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, serviceErrorWithCode{salesforceTokenHeader + " is required", codeTokenMissing})
		return
	}
	token := strings.TrimSpace(r.Header.Get(salesforceTokenHeader))
	soql := "SELECT Id, Name, Owner.Name FROM Account ORDER BY LastModifiedDate DESC LIMIT 5"
	var result struct {
		Records []struct {
			ID    string  `json:"Id"`
			Name  *string `json:"Name"`
			Owner *struct {
				Name *string `json:"Name"`
			} `json:"Owner"`
		} `json:"records"`
	}
	var accounts []sampleAccount
	err := c.get(r.Context(), token, fmt.Sprintf("/services/data/v%s/query?q=%s", c.apiVersion, url.QueryEscape(soql)), &result)
	switch {
	case errors.Is(err, errTokenRejected):
		writeJSON(w, http.StatusUnauthorized, serviceErrorWithCode{"Salesforce rejected the token", codeTokenRejected})
		return
	case err != nil:
		// Identity is still useful without the sample (e.g. the user can't read Accounts).
		c.logger.Warn("whoami account sample failed", "error", err.Error(), "correlationId", r.Header.Get("correlationId"))
	default:
		accounts = []sampleAccount{}
		for _, rec := range result.Records {
			a := sampleAccount{ID: rec.ID, Name: rec.Name}
			if rec.Owner != nil {
				a.Owner = rec.Owner.Name
			}
			accounts = append(accounts, a)
		}
	}
	writeJSON(w, http.StatusOK, []map[string]any{{
		"userId":         id.UserID,
		"organizationId": id.OrganizationID,
		"username":       id.PreferredUsername,
		"name":           id.Name,
		"email":          id.Email,
		"sampleAccounts": accounts, // null when the sample could not be read
	}})
}

// registerUserRoutes registers the /as-user/* routes behind the Salesforce token check.
func registerUserRoutes(mux *http.ServeMux, sf *salesforceClient) {
	guard := func(h http.HandlerFunc) http.Handler { return sf.requireSalesforceUser(h) }
	mux.Handle("POST /as-user/customer-search", guard(jsonHandler(searchCustomers)))
	mux.Handle("POST /as-user/opportunities/search", guard(jsonHandler(searchOpportunities)))
	mux.Handle("POST /as-user/contacts/search", guard(jsonHandler(searchContacts)))
	mux.Handle("POST /as-user/opportunities/stage-history/search", guard(jsonHandler(searchStageHistory)))
	mux.Handle("POST /as-user/whoami", guard(sf.whoamiHandler))
}
