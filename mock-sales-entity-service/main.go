// Mock of the Sales Entity Service (digiops-sales/sales-entity-service) for testing
// callers such as the sales MCP server. It serves the same HTTP contract for the
// endpoints those callers use, backed by fixed sample data instead of Salesforce.
//
// It knows nothing about its callers. On Choreo, the API gateway in front of it
// enforces OAuth2 (client credentials from a Dev Portal application); this service
// only logs who called, from the gateway's x-jwt-assertion header.
//
// SF_AUTH_MODE selects the routes, as in the planned per-user deployment of the real service:
//   - integration (default): the original routes (/customer-search, ...).
//   - user: only /as-user/* (see asuser.go). Each call needs the caller's Salesforce token in
//     X-Salesforce-Token; SALESFORCE_BASE_URL is the org to check it against. No integration routes.
package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	port := os.Getenv("PORT")
	if port == "" {
		port = "9090"
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health-check", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		w.Write([]byte("healthy"))
	})

	mode := os.Getenv("SF_AUTH_MODE")
	switch mode {
	case "", "integration":
		mode = "integration"
		mux.HandleFunc("POST /customer-search", jsonHandler(searchCustomers))
		mux.HandleFunc("POST /opportunities/search", jsonHandler(searchOpportunities))
		mux.HandleFunc("POST /contacts/search", jsonHandler(searchContacts))
		mux.HandleFunc("POST /opportunities/stage-history/search", jsonHandler(searchStageHistory))
	case "user":
		sf, err := newSalesforceClient(os.Getenv("SALESFORCE_BASE_URL"), os.Getenv("SALESFORCE_API_VERSION"), logger)
		if err != nil {
			logger.Error("invalid configuration", "error", err.Error())
			os.Exit(1)
		}
		registerUserRoutes(mux, sf)
	default:
		logger.Error("invalid configuration", "error", `SF_AUTH_MODE must be "integration" or "user"`)
		os.Exit(1)
	}

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           logRequests(logger, mux),
		ReadHeaderTimeout: 10 * time.Second,
	}
	logger.Info("mock sales entity service listening", "port", port, "sfAuthMode", mode)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		logger.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

// ---------- HTTP plumbing ----------

type serviceError struct {
	Message string `json:"message"`
}

type badRequest string

func (e badRequest) Error() string { return string(e) }

// jsonHandler decodes the request body into F, runs fn, and writes the result
// (or a ServiceError) as JSON, matching the real service's error shape.
func jsonHandler[F any, R any](fn func(F) (R, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var filter F
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
		if err := dec.Decode(&filter); err != nil {
			writeJSON(w, http.StatusBadRequest, serviceError{"invalid request body"})
			return
		}
		res, err := fn(filter)
		var br badRequest
		switch {
		case errors.As(err, &br):
			writeJSON(w, http.StatusBadRequest, serviceError{br.Error()})
		case err != nil:
			writeJSON(w, http.StatusInternalServerError, serviceError{"internal error"})
		default:
			writeJSON(w, http.StatusOK, res)
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

// logRequests logs each request with its correlationId and, when the call came
// through the Choreo gateway, the calling application and subject.
func logRequests(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		holder := &requestCaller{}
		next.ServeHTTP(rec, r.WithContext(context.WithValue(r.Context(), requestCallerKey{}, holder)))
		attrs := []any{
			"method", r.Method, "path", r.URL.Path, "status", rec.status,
			"durationMs", time.Since(start).Milliseconds(),
			"correlationId", r.Header.Get("correlationId"),
		}
		attrs = append(attrs, callerAttrs(r.Header.Get("x-jwt-assertion"))...)
		if holder.salesforceUserID != "" {
			// The Salesforce user the call ran as (an ID, not the token or the user's email).
			attrs = append(attrs, "salesforceUserId", holder.salesforceUserID)
		}
		logger.Info("request", attrs...)
	})
}

// callerAttrs reads selected claims from the gateway's backend JWT. It is not
// verified here: the gateway already authenticated the call, and this is only
// for logging who called.
func callerAttrs(assertion string) []any {
	parts := strings.Split(assertion, ".")
	if len(parts) != 3 {
		return []any{"caller", "none (no x-jwt-assertion; not via the Choreo gateway)"}
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return []any{"caller", "unreadable x-jwt-assertion"}
	}
	var c map[string]any
	if json.Unmarshal(raw, &c) != nil {
		return []any{"caller", "unreadable x-jwt-assertion"}
	}
	var out []any
	for _, k := range []string{"sub", "azp", "client_id", "application", "scope"} {
		if v, ok := c[k]; ok {
			out = append(out, "caller."+k, v)
		}
	}
	return out
}

// ---------- helpers ----------

func page[T any](items []T, limit, offset, def, max int) []T {
	if limit <= 0 {
		limit = def
	}
	if limit > max {
		limit = max
	}
	if offset < 0 {
		offset = 0
	}
	if offset >= len(items) {
		return []T{}
	}
	end := offset + limit
	if end > len(items) {
		end = len(items)
	}
	return items[offset:end]
}

func containsFold(haystack *string, needle string) bool {
	return haystack != nil && strings.Contains(strings.ToLower(*haystack), strings.ToLower(needle))
}

func inFold(v *string, set []string) bool {
	if v == nil {
		return false
	}
	for _, s := range set {
		if strings.EqualFold(*v, s) {
			return true
		}
	}
	return false
}

func inSet(v string, set []string) bool {
	for _, s := range set {
		if v == s {
			return true
		}
	}
	return false
}

func isSalesforceID(s string) bool {
	if len(s) != 15 && len(s) != 18 {
		return false
	}
	for _, r := range s {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') {
			return false
		}
	}
	return true
}

// ---------- POST /customer-search ----------

type CustomersFilter struct {
	IDs              []string `json:"ids"`
	Company          string   `json:"company"`
	CustomerNameLike string   `json:"customerNameLike"`
	SalesRegions     []string `json:"salesRegions"`
	SubRegions       []string `json:"subRegions"`
	BillingCountries []string `json:"billingCountries"`
	Industries       []string `json:"industries"`
	Industry         string   `json:"industry"`
	CustomerOwners   []string `json:"customerOwners"`
	Limit            int      `json:"limit"`
	Offset           int      `json:"offset"`
	IsRealTime       bool     `json:"isRealTime"`
}

func searchCustomers(f CustomersFilter) ([]Customer, error) {
	out := []Customer{}
	for _, c := range customers {
		if len(f.IDs) > 0 && !inSet(c.ID, f.IDs) {
			continue
		}
		if f.Company != "" && !containsFold(c.Name, f.Company) {
			continue
		}
		if f.CustomerNameLike != "" && !containsFold(c.Name, f.CustomerNameLike) {
			continue
		}
		if len(f.SalesRegions) > 0 && !inFold(c.SalesRegion, f.SalesRegions) {
			continue
		}
		if len(f.SubRegions) > 0 && !inFold(c.SubRegion, f.SubRegions) {
			continue
		}
		if len(f.BillingCountries) > 0 && !inFold(c.BillingCountry, f.BillingCountries) {
			continue
		}
		if len(f.Industries) > 0 && !inFold(c.Industry, f.Industries) {
			continue
		}
		if f.Industry != "" && !inFold(c.Industry, []string{f.Industry}) {
			continue
		}
		if len(f.CustomerOwners) > 0 && (c.Owner == nil || !inFold(c.Owner.Email, f.CustomerOwners)) {
			continue
		}
		out = append(out, c)
	}
	return page(out, f.Limit, f.Offset, 100, 1000), nil
}

// ---------- POST /opportunities/search ----------

type OpportunityFilter struct {
	ID                        string   `json:"id"`
	IDs                       []string `json:"ids"`
	CustomerID                string   `json:"customerId"`
	CustomerIDs               []string `json:"customerIds"`
	Name                      string   `json:"name"`
	NameContains              string   `json:"nameContains"`
	IsOnlyActiveOpportunities bool     `json:"isOnlyActiveOpportunities"`
	IsClosed                  *bool    `json:"isClosed"`
	Limit                     int      `json:"limit"`
	Offset                    int      `json:"offset"`
	SortBy                    string   `json:"sortBy"`
	SortOrder                 string   `json:"sortOrder"`
}

func searchOpportunities(f OpportunityFilter) ([]OpportunityData, error) {
	if f.SortBy != "" && f.SortBy != "id" && f.SortBy != "createdDate" {
		return nil, badRequest("invalid sortBy")
	}
	if f.SortOrder != "" && f.SortOrder != "ASC" && f.SortOrder != "DESC" {
		return nil, badRequest("invalid sortOrder")
	}
	out := []OpportunityData{}
	for _, o := range opportunities {
		if f.ID != "" && o.ID != f.ID {
			continue
		}
		if len(f.IDs) > 0 && !inSet(o.ID, f.IDs) {
			continue
		}
		if f.CustomerID != "" && o.CustomerID != f.CustomerID {
			continue
		}
		if len(f.CustomerIDs) > 0 && !inSet(o.CustomerID, f.CustomerIDs) {
			continue
		}
		if f.Name != "" && (o.Name == nil || !strings.EqualFold(*o.Name, f.Name)) {
			continue
		}
		if f.NameContains != "" && !containsFold(o.Name, f.NameContains) {
			continue
		}
		closed := o.IsClosed != nil && *o.IsClosed
		if f.IsOnlyActiveOpportunities && closed {
			continue
		}
		if f.IsClosed != nil && closed != *f.IsClosed {
			continue
		}
		out = append(out, o)
	}
	sortOpportunities(out, f.SortBy, f.SortOrder)
	return page(out, f.Limit, f.Offset, 100, 1000), nil
}

// sortOpportunities orders by sortBy (id by default) and sortOrder (ASC by default).
// createdDate values share one format, so they compare correctly as strings.
func sortOpportunities(out []OpportunityData, sortBy, sortOrder string) {
	key := func(o OpportunityData) string {
		if sortBy == "createdDate" && o.CreatedDate != nil {
			return *o.CreatedDate + "|" + o.ID
		}
		return o.ID
	}
	desc := sortOrder == "DESC"
	sort.SliceStable(out, func(i, j int) bool {
		if desc {
			return key(out[i]) > key(out[j])
		}
		return key(out[i]) < key(out[j])
	})
}

// ---------- POST /contacts/search ----------

type ContactFilter struct {
	ID        string   `json:"id"`
	IDs       []string `json:"ids"`
	Email     string   `json:"email"`
	AccountID string   `json:"accountId"`
	Name      string   `json:"name"`
	Limit     int      `json:"limit"`
	Offset    int      `json:"offset"`
	SortBy    string   `json:"sortBy"`
	SortOrder string   `json:"sortOrder"`
}

func searchContacts(f ContactFilter) ([]Contact, error) {
	switch f.SortBy {
	case "", "id", "createdDate", "email", "name", "country":
	default:
		return nil, badRequest("invalid sortBy")
	}
	if f.SortOrder != "" && f.SortOrder != "ASC" && f.SortOrder != "DESC" {
		return nil, badRequest("invalid sortOrder")
	}
	out := []Contact{}
	for _, c := range contacts {
		if f.ID != "" && (c.ID == nil || *c.ID != f.ID) {
			continue
		}
		if len(f.IDs) > 0 && (c.ID == nil || !inSet(*c.ID, f.IDs)) {
			continue
		}
		if f.Email != "" && !inFold(c.Email, []string{f.Email}) {
			continue
		}
		if f.AccountID != "" && (c.AccountID == nil || *c.AccountID != f.AccountID) {
			continue
		}
		if f.Name != "" && !containsFold(c.Name, f.Name) {
			continue
		}
		out = append(out, c)
	}
	return page(out, f.Limit, f.Offset, 100, 1000), nil
}

// ---------- POST /opportunities/stage-history/search ----------

type OpportunityStageHistoryFilter struct {
	OpportunityIDs []string `json:"opportunityIds"`
}

func searchStageHistory(f OpportunityStageHistoryFilter) ([]OpportunityStageHistory, error) {
	if len(f.OpportunityIDs) == 0 {
		return nil, badRequest("opportunityIds is required")
	}
	seen := map[string]bool{}
	var ids []string
	for _, id := range f.OpportunityIDs {
		if !isSalesforceID(id) {
			return nil, badRequest("opportunityIds must be Salesforce Ids")
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(ids) > 200 {
		return nil, badRequest("at most 200 distinct opportunityIds")
	}
	out := []OpportunityStageHistory{}
	for _, id := range ids {
		if h, ok := stageHistory[id]; ok {
			out = append(out, h)
		}
	}
	return out, nil
}
