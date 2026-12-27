package server

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/heartleo/zlib/internal/config"
)

const cookieName = "zlib_web"
const lifetime = 12 * time.Hour

const (
	RoleAdmin  = "admin"
	RoleMember = "member"
)

type Password struct{ Salt, Hash string }

type User struct {
	ID       string    `json:"id"`
	Username string    `json:"username"`
	Role     string    `json:"role"`
	Password Password  `json:"password"`
	Created  time.Time `json:"created"`
}

// UserInfo is the public part of a user, safe to send to the browser.
type UserInfo struct {
	ID       string `json:"id"`
	Username string `json:"username"`
	Role     string `json:"role"`
}

type userKey struct{}

// CurrentUser returns the signed-in user that protect attached to the request.
func CurrentUser(r *http.Request) (UserInfo, bool) {
	u, ok := r.Context().Value(userKey{}).(UserInfo)
	return u, ok
}

func RequireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, ok := CurrentUser(r)
		if !ok || u.Role != RoleAdmin {
			Fail(w, http.StatusForbidden, "forbidden")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func random() string {
	var b [32]byte
	rand.Read(b[:])
	return base64.RawURLEncoding.EncodeToString(b[:])
}

func derive(password, salt string) string {
	key, err := pbkdf2.Key(sha256.New, password, []byte(salt), 600000, 32)
	if err != nil {
		return ""
	}
	return base64.RawStdEncoding.EncodeToString(key)
}

func NewPassword(password string) (Password, error) {
	if len(password) < 12 || len(password) > 256 || strings.TrimSpace(password) == "" {
		return Password{}, errors.New("password length")
	}
	salt := random()
	return Password{salt, derive(password, salt)}, nil
}

func equal(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

func (p Password) Match(v string) bool {
	return p.Hash != "" && len(v) <= 256 && equal(p.Hash, derive(v, p.Salt))
}

type session struct {
	userID string
	csrf   string
	until  time.Time
	issued time.Time
}

type auth struct {
	mu       sync.Mutex
	users    map[string]User
	token    string
	sessions map[string]session
	failures map[string][]time.Time
	work     chan struct{}
}

func newAuth(out io.Writer) (*auth, error) {
	a := &auth{
		users:    make(map[string]User),
		sessions: make(map[string]session),
		failures: make(map[string][]time.Time),
		work:     make(chan struct{}, 4),
	}
	var users []User
	if err := config.ReadWeb("users", &users); err != nil {
		return nil, err
	}
	for _, u := range users {
		if u.ID == "" || u.Username == "" || u.Password.Hash == "" || (u.Role != RoleAdmin && u.Role != RoleMember) {
			continue
		}
		a.users[u.ID] = u
	}
	if len(a.users) == 0 {
		// Older installs stored only the admin password hash. Keep it as the
		// first admin user so updates do not lock the owner out.
		var legacy Password
		if err := config.ReadWeb("admin", &legacy); err != nil {
			return nil, err
		}
		if legacy.Hash != "" {
			u := User{ID: random(), Username: "admin", Role: RoleAdmin, Password: legacy, Created: time.Now().UTC()}
			a.users[u.ID] = u
			if err := a.saveUsersLocked(); err != nil {
				return nil, err
			}
		}
	}
	if len(a.users) == 0 {
		a.token = random()
		fmt.Fprintln(out, "One-time setup token:", a.token)
	}
	return a, nil
}

func publicUser(u User) UserInfo {
	return UserInfo{ID: u.ID, Username: u.Username, Role: u.Role}
}

func (a *auth) adminUserLocked() (User, bool) {
	for _, u := range a.users {
		if u.Role == RoleAdmin {
			return u, true
		}
	}
	return User{}, false
}

func (a *auth) userByUsernameLocked(username string) (User, bool) {
	name := strings.TrimSpace(username)
	if name == "" {
		return User{}, false
	}
	for _, u := range a.users {
		if strings.EqualFold(u.Username, name) {
			return u, true
		}
	}
	return User{}, false
}

func (a *auth) saveUsersLocked() error {
	users := make([]User, 0, len(a.users))
	for _, u := range a.users {
		users = append(users, u)
	}
	sort.Slice(users, func(i, j int) bool {
		if users[i].Role != users[j].Role {
			return users[i].Role == RoleAdmin
		}
		return strings.ToLower(users[i].Username) < strings.ToLower(users[j].Username)
	})
	return config.SaveWeb("users", users)
}

func validUsername(username string) bool {
	if len(username) == 0 || len(username) > 64 {
		return false
	}
	for i, r := range username {
		letter := r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z'
		digit := r >= '0' && r <= '9'
		if letter || digit || (i > 0 && (r == '.' || r == '_' || r == '-' || r == '@' || r == '+')) {
			continue
		}
		return false
	}
	return true
}

func (a *auth) allow(r *http.Request, scope string) bool {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	key := scope + host
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	for k, times := range a.failures {
		if now.Sub(times[len(times)-1]) >= time.Minute {
			delete(a.failures, k)
		}
	}
	times := a.failures[key]
	for len(times) > 0 && now.Sub(times[0]) >= time.Minute {
		times = times[1:]
	}
	if len(times) >= 8 || len(a.failures) >= 1024 {
		return false
	}
	a.failures[key] = append(times, now)
	return true
}

// current returns the active session. The caller must hold a.mu.
func (a *auth) current(r *http.Request) (string, session) {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return "", session{}
	}
	s, ok := a.sessions[c.Value]
	if !ok || !time.Now().Before(s.until) {
		delete(a.sessions, c.Value)
		return "", session{}
	}
	return c.Value, s
}

func (a *auth) userSessionsLocked(userID string) int {
	n := 0
	now := time.Now()
	for _, s := range a.sessions {
		if s.userID == userID && now.Before(s.until) {
			n++
		}
	}
	return n
}

func (a *auth) status(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	id, s := a.current(r)
	resp := map[string]any{"setup": len(a.users) == 0, "authenticated": id != ""}
	if id != "" {
		u, ok := a.users[s.userID]
		if !ok {
			delete(a.sessions, id)
			resp["authenticated"] = false
		} else {
			resp["csrf"] = s.csrf
			resp["expires"] = s.until
			resp["sessions"] = a.userSessionsLocked(u.ID)
			resp["user"] = publicUser(u)
		}
	}
	JSON(w, resp)
}

func setSessionCookie(w http.ResponseWriter, r *http.Request, id string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: id, Path: "/", MaxAge: maxAge,
		HttpOnly: true, SameSite: http.SameSiteStrictMode,
		Secure: r.TLS != nil || strings.HasPrefix(r.Header.Get("Origin"), "https://"),
	})
}

func (a *auth) issue(w http.ResponseWriter, r *http.Request, userID string) {
	now := time.Now()
	for id, s := range a.sessions {
		if s.until.Before(now) {
			delete(a.sessions, id)
		}
	}
	if len(a.sessions) >= 256 {
		var oldestID string
		var oldest time.Time
		for id, s := range a.sessions {
			if oldestID == "" || s.issued.Before(oldest) {
				oldestID, oldest = id, s.issued
			}
		}
		delete(a.sessions, oldestID)
	}
	id := random()
	a.sessions[id] = session{userID: userID, csrf: random(), until: now.Add(lifetime), issued: now}
	setSessionCookie(w, r, id, int(lifetime.Seconds()))
	JSON(w, true)
}

func (a *auth) login(w http.ResponseWriter, r *http.Request) {
	if !a.allow(r, "web") {
		Fail(w, 429, "rate_limited")
		return
	}
	var v struct{ Token, Username, Password string }
	if !Read(w, r, &v) {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if len(a.users) == 0 {
		if a.token == "" || !equal(a.token, v.Token) {
			Fail(w, 401, "invalid_login")
			return
		}
		p, err := NewPassword(v.Password)
		if err != nil {
			Fail(w, 400, "password_length")
			return
		}
		u := User{ID: random(), Username: "admin", Role: RoleAdmin, Password: p, Created: time.Now().UTC()}
		a.users[u.ID] = u
		if err := a.saveUsersLocked(); err != nil {
			delete(a.users, u.ID)
			Fail(w, 500, "save_failed")
			return
		}
		if err := config.SaveWeb("admin", p); err != nil {
			delete(a.users, u.ID)
			_ = a.saveUsersLocked()
			Fail(w, 500, "save_failed")
			return
		}
		a.token = ""
		a.issue(w, r, u.ID)
		return
	}
	u, ok := a.userByUsernameLocked(v.Username)
	if !ok && strings.TrimSpace(v.Username) == "" {
		// Older clients sent only the password. Keep that login path for the
		// migrated admin account.
		u, ok = a.adminUserLocked()
	}
	if !ok || !u.Password.Match(v.Password) {
		Fail(w, 401, "invalid_login")
		return
	}
	a.issue(w, r, u.ID)
}

func (a *auth) protect(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		a.mu.Lock()
		id, s := a.current(r)
		u, ok := a.users[s.userID]
		if id != "" && !ok {
			delete(a.sessions, id)
			id = ""
		}
		a.mu.Unlock()
		if id == "" {
			Fail(w, 401, "unauthorized")
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" && !equal(s.csrf, r.Header.Get("X-CSRF-Token")) {
			Fail(w, 403, "csrf")
			return
		}
		ctx := context.WithValue(r.Context(), userKey{}, publicUser(u))
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (a *auth) manage(w http.ResponseWriter, r *http.Request) {
	var v struct{ Current, Password string }
	action := r.PathValue("action")
	if action == "password" {
		if !a.allow(r, "change") {
			Fail(w, 429, "rate_limited")
			return
		}
		if !Read(w, r, &v) {
			return
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	id, s := a.current(r)
	if id == "" {
		Fail(w, 401, "unauthorized")
		return
	}
	switch action {
	case "logout":
		delete(a.sessions, id)
		setSessionCookie(w, r, "", -1)
	case "revoke":
		for key, other := range a.sessions {
			if key != id && other.userID == s.userID {
				delete(a.sessions, key)
			}
		}
	case "password":
		u, ok := a.users[s.userID]
		if !ok {
			Fail(w, 401, "unauthorized")
			return
		}
		if !u.Password.Match(v.Current) {
			Fail(w, 403, "invalid_login")
			return
		}
		p, err := NewPassword(v.Password)
		if err != nil {
			Fail(w, 400, "password_length")
			return
		}
		u.Password = p
		a.users[u.ID] = u
		if err := a.saveUsersLocked(); err != nil {
			Fail(w, 500, "save_failed")
			return
		}
		if u.Role == RoleAdmin {
			if err := config.SaveWeb("admin", p); err != nil {
				Fail(w, 500, "save_failed")
				return
			}
		}
		for key, other := range a.sessions {
			if other.userID == u.ID {
				delete(a.sessions, key)
			}
		}
		a.issue(w, r, u.ID)
		return
	default:
		Fail(w, 404, "not_found")
		return
	}
	JSON(w, true)
}

type userView struct {
	ID       string    `json:"id"`
	Username string    `json:"username"`
	Role     string    `json:"role"`
	Created  time.Time `json:"created_at"`
	Sessions int       `json:"sessions"`
}

func (a *auth) listUsers(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	users := make([]userView, 0, len(a.users))
	for _, u := range a.users {
		users = append(users, userView{
			ID: u.ID, Username: u.Username, Role: u.Role, Created: u.Created,
			Sessions: a.userSessionsLocked(u.ID),
		})
	}
	sort.Slice(users, func(i, j int) bool {
		if users[i].Role != users[j].Role {
			return users[i].Role == RoleAdmin
		}
		return strings.ToLower(users[i].Username) < strings.ToLower(users[j].Username)
	})
	JSON(w, users)
}

func (a *auth) createUser(w http.ResponseWriter, r *http.Request) {
	var v struct{ Username, Password string }
	if !Read(w, r, &v) {
		return
	}
	username := strings.TrimSpace(v.Username)
	if !validUsername(username) {
		Fail(w, 400, "invalid_username")
		return
	}
	p, err := NewPassword(v.Password)
	if err != nil {
		Fail(w, 400, "password_length")
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if _, exists := a.userByUsernameLocked(username); exists {
		Fail(w, 409, "username_taken")
		return
	}
	u := User{ID: random(), Username: username, Role: RoleMember, Password: p, Created: time.Now().UTC()}
	a.users[u.ID] = u
	if err := a.saveUsersLocked(); err != nil {
		delete(a.users, u.ID)
		Fail(w, 500, "save_failed")
		return
	}
	JSON(w, publicUser(u))
}

func (a *auth) resetUserPassword(w http.ResponseWriter, r *http.Request) {
	var v struct{ Password string }
	if !Read(w, r, &v) {
		return
	}
	p, err := NewPassword(v.Password)
	if err != nil {
		Fail(w, 400, "password_length")
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	u, ok := a.users[r.PathValue("id")]
	if !ok {
		Fail(w, 404, "not_found")
		return
	}
	if u.Role == RoleAdmin {
		Fail(w, 403, "forbidden")
		return
	}
	u.Password = p
	a.users[u.ID] = u
	if err := a.saveUsersLocked(); err != nil {
		Fail(w, 500, "save_failed")
		return
	}
	for key, s := range a.sessions {
		if s.userID == u.ID {
			delete(a.sessions, key)
		}
	}
	JSON(w, true)
}

func (a *auth) deleteUser(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	id := r.PathValue("id")
	u, ok := a.users[id]
	if !ok {
		Fail(w, 404, "not_found")
		return
	}
	if u.Role == RoleAdmin {
		Fail(w, 403, "forbidden")
		return
	}
	delete(a.users, id)
	if err := a.saveUsersLocked(); err != nil {
		a.users[id] = u
		Fail(w, 500, "save_failed")
		return
	}
	for key, s := range a.sessions {
		if s.userID == id {
			delete(a.sessions, key)
		}
	}
	_ = config.RemoveWebUser(id, "preferences")
	JSON(w, true)
}
