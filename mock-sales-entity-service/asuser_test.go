package main

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// fakeSalesforce accepts only "good-token": userinfo identifies user 005A, and the Account query
// returns one row. Any other token gets 401, like an expired or revoked Salesforce session.
func fakeSalesforce(t *testing.T) (*httptest.Server, *int) {
	t.Helper()
	calls := 0
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Header.Get("Authorization") != "Bearer good-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch {
		case r.URL.Path == "/services/oauth2/userinfo":
			json.NewEncoder(w).Encode(map[string]string{
				"user_id": "005A", "organization_id": "00D", "preferred_username": "a@example.com", "name": "User A", "email": "a@example.com",
			})
		case strings.HasPrefix(r.URL.Path, "/services/data/v62.0/query"):
			json.NewEncoder(w).Encode(map[string]any{"records": []map[string]any{
				{"Id": "001A", "Name": "Visible Account", "Owner": map[string]any{"Name": "User A"}},
			}})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

func userModeMux(t *testing.T) (http.Handler, *int, *bytes.Buffer) {
	t.Helper()
	srv, calls := fakeSalesforce(t)
	logs := &bytes.Buffer{}
	logger := slog.New(slog.NewJSONHandler(logs, nil))
	sf, err := newSalesforceClient(srv.URL, "", logger)
	if err != nil {
		t.Fatal(err)
	}
	sf.http = srv.Client() // trust the test server's certificate
	mux := http.NewServeMux()
	registerUserRoutes(mux, sf)
	return logRequests(logger, mux), calls, logs
}

func call(t *testing.T, h http.Handler, path, sfToken string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{}`))
	if sfToken != "" {
		req.Header.Set(salesforceTokenHeader, sfToken)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var body map[string]any
	raw, _ := io.ReadAll(rec.Body)
	json.Unmarshal(raw, &body)
	return rec, body
}

func TestUserModeRequiresToken(t *testing.T) {
	h, _, _ := userModeMux(t)
	rec, body := call(t, h, "/as-user/customer-search", "")
	if rec.Code != http.StatusUnauthorized || body["code"] != codeTokenMissing {
		t.Fatalf("got %d %v, want 401 %s", rec.Code, body, codeTokenMissing)
	}
}

func TestUserModeRejectedToken(t *testing.T) {
	h, _, _ := userModeMux(t)
	rec, body := call(t, h, "/as-user/customer-search", "expired-token")
	if rec.Code != http.StatusUnauthorized || body["code"] != codeTokenRejected {
		t.Fatalf("got %d %v, want 401 %s", rec.Code, body, codeTokenRejected)
	}
}

func TestUserModeSearchWithValidToken(t *testing.T) {
	h, calls, logs := userModeMux(t)
	for i := 0; i < 2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/as-user/customer-search", strings.NewReader(`{"limit":1}`))
		req.Header.Set(salesforceTokenHeader, "good-token")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("got %d, want 200", rec.Code)
		}
	}
	if *calls != 1 {
		t.Fatalf("userinfo called %d times, want 1 (identity is cached)", *calls)
	}
	if strings.Contains(logs.String(), "good-token") {
		t.Fatal("token must not be logged")
	}
	if !strings.Contains(logs.String(), `"salesforceUserId":"005A"`) {
		t.Fatalf("request log should name the Salesforce user ID: %s", logs.String())
	}
}

func TestWhoami(t *testing.T) {
	h, _, _ := userModeMux(t)
	req := httptest.NewRequest(http.MethodPost, "/as-user/whoami", strings.NewReader(`{}`))
	req.Header.Set(salesforceTokenHeader, "good-token")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("got %d, want 200", rec.Code)
	}
	var out []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out) != 1 {
		t.Fatalf("want one identity record, got %s", rec.Body.String())
	}
	if out[0]["userId"] != "005A" {
		t.Fatalf("userId = %v", out[0]["userId"])
	}
	accounts, _ := out[0]["sampleAccounts"].([]any)
	if len(accounts) != 1 {
		t.Fatalf("sampleAccounts = %v", out[0]["sampleAccounts"])
	}
}

func TestIntegrationRoutesAbsentInUserMode(t *testing.T) {
	h, _, _ := userModeMux(t)
	rec, _ := call(t, h, "/customer-search", "good-token")
	if rec.Code != http.StatusNotFound && rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("got %d, want 404: integration routes must not exist in user mode", rec.Code)
	}
}

func TestBaseURLMustBeHTTPS(t *testing.T) {
	if _, err := newSalesforceClient("http://example.my.salesforce.com", "", slog.Default()); err == nil {
		t.Fatal("want an error for a non-https base URL")
	}
}
