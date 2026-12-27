package cli

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/heartleo/zlib/internal/server"
	"github.com/heartleo/zlib/internal/zlib"
)

type webTestClient struct {
	t      *testing.T
	h      http.Handler
	cookie *http.Cookie
	csrf   string
}

func (c *webTestClient) call(method, path string, body any, want int) *httptest.ResponseRecorder {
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

func (c *webTestClient) refreshCSRF() {
	c.t.Helper()
	var session struct{ CSRF string }
	if err := json.Unmarshal(c.call("GET", "/api/v1/session", nil, 200).Body.Bytes(), &session); err != nil || session.CSRF == "" {
		c.t.Fatalf("session csrf: %v", err)
	}
	c.csrf = session.CSRF
}

func setupMultiUserWeb(t *testing.T, password string) (http.Handler, *webTestClient) {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("ZLIB_DATA_DIR", dir)
	for _, key := range settingEnvNames() {
		t.Setenv(key, "")
	}
	var log bytes.Buffer
	h, err := newWeb(t.TempDir(), &log)
	if err != nil {
		t.Fatal(err)
	}
	token := strings.TrimSpace(strings.TrimPrefix(log.String(), "One-time setup token: "))
	admin := &webTestClient{t: t, h: h}
	admin.call("POST", "/api/v1/session", map[string]string{"Token": token, "Password": password}, 200)
	admin.refreshCSRF()
	return h, admin
}

func addWebUser(t *testing.T, h http.Handler, admin *webTestClient, username, password string) server.UserInfo {
	t.Helper()
	var user server.UserInfo
	if err := json.Unmarshal(admin.call("POST", "/api/v1/users", map[string]string{"Username": username, "Password": password}, 200).Body.Bytes(), &user); err != nil {
		t.Fatal(err)
	}
	return user
}

func loginWebUser(t *testing.T, h http.Handler, username, password string) *webTestClient {
	t.Helper()
	c := &webTestClient{t: t, h: h}
	c.call("POST", "/api/v1/session", map[string]string{"Username": username, "Password": password}, 200)
	c.refreshCSRF()
	return c
}

type webSettingsResponse struct {
	Options    webOptions      `json:"options"`
	Configured map[string]bool `json:"configured"`
	KindleEnv  map[string]any  `json:"kindleEnv"`
	IsAdmin    bool            `json:"isAdmin"`
	Username   string          `json:"username"`
	Role       string          `json:"role"`
}

func readWebSettings(t *testing.T, c *webTestClient) webSettingsResponse {
	t.Helper()
	var got webSettingsResponse
	if err := json.Unmarshal(c.call("GET", "/api/v1/settings", nil, 200).Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	return got
}

func TestWebMultiUserKindlePreferences(t *testing.T) {
	h, admin := setupMultiUserWeb(t, "fixture-admin")
	alice := addWebUser(t, h, admin, "alice", "fixture-alice")
	bob := addWebUser(t, h, admin, "bob", "fixture-bobby")
	aliceClient := loginWebUser(t, h, "alice", "fixture-alice")
	bobClient := loginWebUser(t, h, "bob", "fixture-bobby")

	aliceSettings := readWebSettings(t, aliceClient)
	if aliceSettings.IsAdmin || aliceSettings.Username != "alice" || aliceSettings.Role != server.RoleMember {
		t.Fatalf("member settings identity = %+v", aliceSettings)
	}
	if aliceSettings.Options.Kindle != (zlib.KindleConfig{}) || aliceSettings.Configured["SMTP"] {
		t.Fatal("a new member inherited the admin's Kindle settings")
	}

	aliceOptions := aliceSettings.Options
	aliceOptions.Theme = "dark"
	aliceOptions.Kindle = zlib.KindleConfig{
		To: "alice@kindle.com", From: "alice-sender@example.com",
		SMTPHost: "smtp.alice.example", SMTPPort: 587, SMTPSecurity: zlib.SMTPSecuritySTARTTLS,
	}
	aliceClient.call("PUT", "/api/v1/settings", map[string]any{"Options": aliceOptions, "SMTP": "alice-smtp-secret"}, 200)

	bobSettings := readWebSettings(t, bobClient)
	if bobSettings.Options.Theme == "dark" || bobSettings.Options.Kindle != (zlib.KindleConfig{}) {
		t.Fatalf("alice's settings leaked into bob: %+v", bobSettings.Options)
	}
	bobOptions := bobSettings.Options
	bobOptions.Kindle = zlib.KindleConfig{
		To: "bob@kindle.com", From: "bob-sender@example.com",
		SMTPHost: "smtp.bob.example", SMTPPort: 465, SMTPSecurity: zlib.SMTPSecurityTLS,
	}
	bobClient.call("PUT", "/api/v1/settings", map[string]any{"Options": bobOptions, "SMTP": "bob-smtp-secret"}, 200)

	aliceSaved := readWebSettings(t, aliceClient)
	if aliceSaved.Options.Kindle.To != "alice@kindle.com" || aliceSaved.Options.Kindle.SMTPHost != "smtp.alice.example" ||
		aliceSaved.Options.Theme != "dark" || !aliceSaved.Configured["SMTP"] {
		t.Fatalf("alice's saved settings = %+v", aliceSaved)
	}
	bobSaved := readWebSettings(t, bobClient)
	if bobSaved.Options.Kindle.To != "bob@kindle.com" || bobSaved.Options.Kindle.SMTPHost != "smtp.bob.example" ||
		!bobSaved.Configured["SMTP"] {
		t.Fatalf("bob's saved settings = %+v", bobSaved)
	}
	adminSettings := readWebSettings(t, admin)
	if !adminSettings.IsAdmin || adminSettings.Username != "admin" || adminSettings.Options.Kindle != (zlib.KindleConfig{}) ||
		adminSettings.Configured["SMTP"] || adminSettings.Options.Theme == "dark" {
		t.Fatalf("admin settings were changed by members: %+v", adminSettings)
	}
	adminOptions := adminSettings.Options
	adminOptions.Theme = "light"
	admin.call("PUT", "/api/v1/settings", map[string]any{"Options": adminOptions}, 200)

	// Members cannot change server-wide settings, even if they submit them.
	shared := aliceSaved.Options
	shared.Domain = zlib.KnownDomains()[0]
	shared.OPDS, shared.User, shared.Origin, shared.Retries = true, "hijack", "https://books.example", 10
	aliceClient.call("PUT", "/api/v1/settings", map[string]any{"Options": shared}, 200)
	afterShared := readWebSettings(t, aliceClient).Options
	if afterShared.Domain != adminSettings.Options.Domain || afterShared.OPDS != adminSettings.Options.OPDS ||
		afterShared.User != adminSettings.Options.User || afterShared.Origin != adminSettings.Options.Origin ||
		afterShared.Retries != adminSettings.Options.Retries {
		t.Fatalf("member changed server-wide settings: %+v", afterShared)
	}

	// Admin-only APIs reject members.
	aliceClient.call("POST", "/api/v1/logout", nil, 403)
	aliceClient.call("PUT", "/api/v1/metadata", map[string]string{"Key": "sources", "Value": "google"}, 403)
	aliceClient.call("POST", "/api/v1/weread/start", nil, 403)
	aliceClient.call("POST", "/api/v1/download/1:abc", map[string]string{"target": "weread"}, 403)
	aliceClient.call("POST", "/api/v1/files/deliver", map[string]string{"path": "book.epub", "target": "weread"}, 403)
	if got := readWebSettings(t, aliceClient).Configured["Reader"]; got {
		t.Fatal("member saw the admin OPDS reader as configured")
	}

	// The same lookup used by download and library delivery picks the signed-in
	// user's Kindle configuration and SMTP password.
	app := &webApp{}
	if err := app.load(); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		id, to, host, from, password string
	}{
		{alice.ID, "alice@kindle.com", "smtp.alice.example", "alice-sender@example.com", "alice-smtp-secret"},
		{bob.ID, "bob@kindle.com", "smtp.bob.example", "bob-sender@example.com", "bob-smtp-secret"},
	} {
		p, _ := app.snapshotFor(tc.id, server.RoleMember)
		if p.Kindle.To != tc.to || p.Kindle.SMTPHost != tc.host || p.Kindle.From != tc.from || p.SMTP != tc.password {
			t.Fatalf("delivery settings for %s = %+v", tc.to, p.Kindle)
		}
		if _, code := p.prepareDelivery("kindle"); code != "" {
			t.Fatalf("delivery pretarget for %s = %s", tc.to, code)
		}
	}
	if p := app.snapshot(); p.Kindle != (zlib.KindleConfig{}) || p.SMTP != "" {
		t.Fatalf("admin delivery settings changed: %+v", p.Kindle)
	}

	// Each file holds only its owner's settings and no plaintext password is in
	// the global admin file.
	dir := os.Getenv("ZLIB_DATA_DIR")
	aliceFile, err := os.ReadFile(filepath.Join(dir, "web-preferences-"+alice.ID+".json"))
	if err != nil || !strings.Contains(string(aliceFile), "alice@kindle.com") || !strings.Contains(string(aliceFile), "alice-smtp-secret") {
		t.Fatalf("alice preferences file: %v", err)
	}
	bobFile, err := os.ReadFile(filepath.Join(dir, "web-preferences-"+bob.ID+".json"))
	if err != nil || !strings.Contains(string(bobFile), "bob@kindle.com") || strings.Contains(string(bobFile), "alice-smtp-secret") {
		t.Fatalf("bob preferences file: %v", err)
	}
	adminFile, err := os.ReadFile(filepath.Join(dir, "web-preferences.json"))
	if err != nil || bytes.Contains(adminFile, []byte("alice-smtp-secret")) || bytes.Contains(adminFile, []byte("bob@kindle.com")) {
		t.Fatalf("admin preferences file contains another user's delivery settings: %v", err)
	}
}

func TestWebKindleEnvAllowsPerUserRecipient(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("ZLIB_DATA_DIR", dir)
	for _, key := range settingEnvNames() {
		t.Setenv(key, "")
	}
	t.Setenv("ZLIB_KINDLE_TO", "default@kindle.com")
	t.Setenv("ZLIB_KINDLE_FROM", "shared-sender@example.com")
	t.Setenv("ZLIB_SMTP_HOST", "smtp.example.com")
	t.Setenv("ZLIB_SMTP_PORT", "465")
	t.Setenv(kindleSMTPPasswordEnv, "shared-smtp-secret")
	var log bytes.Buffer
	h, err := newWeb(t.TempDir(), &log)
	if err != nil {
		t.Fatal(err)
	}
	token := strings.TrimSpace(strings.TrimPrefix(log.String(), "One-time setup token: "))
	admin := &webTestClient{t: t, h: h}
	admin.call("POST", "/api/v1/session", map[string]string{"Token": token, "Password": "fixture-admin"}, 200)
	admin.refreshCSRF()
	alice := addWebUser(t, h, admin, "alice", "fixture-alice")
	bob := addWebUser(t, h, admin, "bob", "fixture-bobby")
	aliceClient := loginWebUser(t, h, "alice", "fixture-alice")
	bobClient := loginWebUser(t, h, "bob", "fixture-bobby")

	for _, c := range []*webTestClient{aliceClient, bobClient, admin} {
		s := readWebSettings(t, c)
		if s.KindleEnv == nil || s.Options.Kindle.To != "default@kindle.com" ||
			s.Options.Kindle.From != "shared-sender@example.com" || s.Options.Kindle.SMTPPort != 465 || !s.Configured["SMTP"] {
			t.Fatalf("initial env Kindle settings = %+v", s)
		}
		if strings.Contains(c.call("GET", "/api/v1/settings", nil, 200).Body.String(), "shared-smtp-secret") {
			t.Fatal("SMTP password leaked to settings response")
		}
	}

	aliceOptions := readWebSettings(t, aliceClient).Options
	aliceOptions.Kindle.To = "alice@kindle.com"
	aliceClient.call("PUT", "/api/v1/settings", map[string]any{"Options": aliceOptions}, 200)
	bobOptions := readWebSettings(t, bobClient).Options
	bobOptions.Kindle.To = "bob@kindle.com"
	bobClient.call("PUT", "/api/v1/settings", map[string]any{"Options": bobOptions}, 200)

	if got := readWebSettings(t, aliceClient).Options.Kindle.To; got != "alice@kindle.com" {
		t.Fatalf("alice recipient = %q", got)
	}
	if got := readWebSettings(t, bobClient).Options.Kindle.To; got != "bob@kindle.com" {
		t.Fatalf("bob recipient = %q", got)
	}
	if got := readWebSettings(t, admin).Options.Kindle.To; got != "default@kindle.com" {
		t.Fatalf("admin recipient = %q", got)
	}

	// The shared SMTP connection stays read-only.
	tamper := aliceOptions
	tamper.Kindle.SMTPHost = "smtp.attacker.example"
	aliceClient.call("PUT", "/api/v1/settings", map[string]any{"Options": tamper}, 400)
	aliceClient.call("PUT", "/api/v1/settings", map[string]any{"Options": aliceOptions, "SMTP": "fixture-new"}, 400)

	app := &webApp{}
	if err := app.load(); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		id, role, to string
	}{
		{alice.ID, server.RoleMember, "alice@kindle.com"},
		{bob.ID, server.RoleMember, "bob@kindle.com"},
		{"", server.RoleAdmin, "default@kindle.com"},
	} {
		p, _ := app.snapshotFor(tc.id, tc.role)
		if p.Kindle.To != tc.to || p.Kindle.From != "shared-sender@example.com" ||
			p.Kindle.SMTPHost != "smtp.example.com" || p.SMTP != "shared-smtp-secret" {
			t.Fatalf("environment delivery for %s = %+v", tc.to, p.Kindle)
		}
		if _, code := p.prepareDelivery("kindle"); code != "" {
			t.Fatalf("delivery precheck for %s = %s", tc.to, code)
		}
	}

	// Choosing the server default removes the personal override.
	aliceOptions.Kindle.To = "default@kindle.com"
	aliceClient.call("PUT", "/api/v1/settings", map[string]any{"Options": aliceOptions}, 200)
	raw, _ := os.ReadFile(filepath.Join(dir, "web-preferences-"+alice.ID+".json"))
	if bytes.Contains(raw, []byte("alice@kindle.com")) {
		t.Fatal("default recipient kept the old personal override on disk")
	}
}
