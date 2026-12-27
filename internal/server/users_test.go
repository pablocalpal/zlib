package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/heartleo/zlib/internal/config"
)

type userTestClient struct {
	t      *testing.T
	h      http.Handler
	cookie *http.Cookie
	csrf   string
	remote string
}

func (c *userTestClient) call(method, path string, body any, want int) *httptest.ResponseRecorder {
	c.t.Helper()
	var raw []byte
	if body != nil {
		var err error
		raw, err = json.Marshal(body)
		if err != nil {
			c.t.Fatal(err)
		}
	}
	r := httptest.NewRequest(method, "http://localhost"+path, bytes.NewReader(raw))
	r.Header.Set("X-Zlib-Web", "1")
	if c.csrf != "" {
		r.Header.Set("X-CSRF-Token", c.csrf)
	}
	if c.cookie != nil {
		r.AddCookie(c.cookie)
	}
	if c.remote != "" {
		r.RemoteAddr = c.remote
	} else {
		r.RemoteAddr = "192.0.2.10:1234"
	}
	w := httptest.NewRecorder()
	c.h.ServeHTTP(w, r)
	if w.Code != want {
		c.t.Fatalf("%s %s = %d, want %d: %s", method, path, w.Code, want, w.Body.String())
	}
	if cookies := w.Result().Cookies(); len(cookies) > 0 {
		c.cookie = cookies[0]
	}
	return w
}

func (c *userTestClient) session() map[string]any {
	c.t.Helper()
	var out map[string]any
	if err := json.Unmarshal(c.call("GET", "/api/v1/session", nil, 200).Body.Bytes(), &out); err != nil {
		c.t.Fatal(err)
	}
	if csrf, ok := out["csrf"].(string); ok {
		c.csrf = csrf
	}
	return out
}

func userLogin(t *testing.T, h http.Handler, username, password, remote string) (*userTestClient, int) {
	t.Helper()
	c := &userTestClient{t: t, h: h, remote: remote}
	raw, _ := json.Marshal(map[string]string{"Username": username, "Password": password})
	r := httptest.NewRequest("POST", "http://localhost/api/v1/session", bytes.NewReader(raw))
	r.Header.Set("X-Zlib-Web", "1")
	r.RemoteAddr = remote
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 200 {
		return c, w.Code
	}
	for _, cookie := range w.Result().Cookies() {
		c.cookie = cookie
	}
	c.session()
	return c, w.Code
}

func TestLegacyAdminMigrationAndUserManagement(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ZLIB_DATA_DIR", dir)
	legacy, err := NewPassword("fixture-admin")
	if err != nil {
		t.Fatal(err)
	}
	if err := config.SaveWeb("admin", legacy); err != nil {
		t.Fatal(err)
	}
	h, err := New(io.Discard, http.NotFoundHandler(), func() Catalog { return Catalog{} })
	if err != nil {
		t.Fatal(err)
	}
	status := (&userTestClient{t: t, h: h}).session()
	if status["setup"] != false {
		t.Fatal("legacy admin password reopened setup")
	}
	var stored []User
	if err := config.ReadWeb("users", &stored); err != nil || len(stored) != 1 ||
		stored[0].Username != "admin" || stored[0].Role != RoleAdmin || stored[0].Password.Hash == "" {
		t.Fatalf("migrated users = %+v, %v", stored, err)
	}

	admin1, _ := userLogin(t, h, "admin", "fixture-admin", "192.0.2.11:1234")
	admin2, _ := userLogin(t, h, "ADMIN", "fixture-admin", "192.0.2.12:1234")
	if got := admin1.session(); got["user"].(map[string]any)["role"] != RoleAdmin {
		t.Fatalf("admin session = %v", got)
	}

	created := admin1.call("POST", "/api/v1/users", map[string]string{"Username": "reader", "Password": "fixture-reader"}, 200)
	var reader UserInfo
	if err := json.Unmarshal(created.Body.Bytes(), &reader); err != nil || reader.ID == "" || reader.Username != "reader" || reader.Role != RoleMember {
		t.Fatalf("created user = %+v, %v", reader, err)
	}
	admin1.call("POST", "/api/v1/users", map[string]string{"Username": "Reader", "Password": "fixture-reader"}, 409)
	admin1.call("POST", "/api/v1/users", map[string]string{"Username": "../bad", "Password": "fixture-reader"}, 400)
	admin1.call("POST", "/api/v1/users", map[string]string{"Username": "reader2", "Password": "short"}, 400)

	readerClient, _ := userLogin(t, h, "reader", "fixture-reader", "192.0.2.13:1234")
	if got := readerClient.session(); got["user"].(map[string]any)["role"] != RoleMember {
		t.Fatalf("member session = %v", got)
	}
	readerClient.call("GET", "/api/v1/users", nil, 403)
	readerClient.call("POST", "/api/v1/users", map[string]string{"Username": "other", "Password": "fixture-other"}, 403)
	readerClient.call("POST", "/api/v1/users/"+reader.ID+"/password", map[string]string{"Password": "fixture-other"}, 403)

	var users []userView
	if err := json.Unmarshal(admin1.call("GET", "/api/v1/users", nil, 200).Body.Bytes(), &users); err != nil || len(users) != 2 {
		t.Fatalf("users = %+v, %v", users, err)
	}

	// Revoking one admin's other browsers must not sign out another user.
	admin1.call("POST", "/api/v1/session/revoke", nil, 200)
	if got := admin2.session(); got["authenticated"] != false {
		t.Fatalf("other admin session still active: %v", got)
	}
	if got := readerClient.session(); got["authenticated"] != true {
		t.Fatalf("member session was revoked by admin: %v", got)
	}

	admin1.call("POST", "/api/v1/users/"+reader.ID+"/password", map[string]string{"Password": "fixture-reader-new"}, 200)
	if got := readerClient.session(); got["authenticated"] != false {
		t.Fatalf("password reset kept old session: %v", got)
	}
	_, code := userLogin(t, h, "reader", "fixture-reader", "192.0.2.14:1234")
	if code != 401 {
		t.Fatalf("old password login = %d, want 401", code)
	}
	readerClient, _ = userLogin(t, h, "reader", "fixture-reader-new", "192.0.2.15:1234")

	prefsFile := filepath.Join(dir, "web-preferences-"+reader.ID+".json")
	if err := os.WriteFile(prefsFile, []byte(`{"SMTP":"fixture-smtp"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	admin1.call("DELETE", "/api/v1/users/"+reader.ID, nil, 200)
	if got := readerClient.session(); got["authenticated"] != false {
		t.Fatalf("deleted user session still active: %v", got)
	}
	_, code = userLogin(t, h, "reader", "fixture-reader-new", "192.0.2.16:1234")
	if code != 401 {
		t.Fatalf("deleted user login = %d, want 401", code)
	}
	if _, err := os.Stat(prefsFile); !os.IsNotExist(err) {
		t.Fatalf("deleted user preferences were kept: %v", err)
	}
	admin1.call("DELETE", "/api/v1/users/"+reader.ID, nil, 404)

	all, err := os.ReadFile(filepath.Join(dir, "web-users.json"))
	if err != nil || strings.Contains(string(all), "fixture-admin") || strings.Contains(string(all), "fixture-reader-new") {
		t.Fatal("plaintext password stored in user file")
	}
}
