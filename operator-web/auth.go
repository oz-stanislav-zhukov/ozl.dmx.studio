package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"time"
)

const (
	sessionCookie = "__Host-ozl-light-operator"
	sessionTTL    = 6 * time.Hour
	loginWindow   = time.Minute
	loginLimit    = 6
)

type operatorSession struct {
	id, csrf                    string
	expires                     time.Time
	lease                       manualLease
	assets                      map[string]mediaGrant
	statusIssued, statusApplied uint64
}

func randomSecret() (string, error) {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b[:]), nil
}

func sameSecret(a, b string) bool {
	return len(a) == 43 && len(b) == 43 && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

func matchCode(code string, verifier [32]byte) bool {
	if len(code) != 64 {
		return false
	}
	secret, err := hex.DecodeString(code)
	if err != nil || len(secret) != 32 {
		return false
	}
	actual := sha256.Sum256(secret)
	clear(secret)
	return subtle.ConstantTimeCompare(actual[:], verifier[:]) == 1
}

func cookie(value string, maxAge int) *http.Cookie {
	return &http.Cookie{Name: sessionCookie, Value: value, Path: "/", Secure: true, HttpOnly: true,
		SameSite: http.SameSiteStrictMode, MaxAge: maxAge}
}

func (g *gateway) session(r *http.Request) *operatorSession {
	cookies := r.CookiesNamed(sessionCookie)
	if len(cookies) != 1 {
		return nil
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	s := g.active
	if s == nil || !g.now().Before(s.expires) || !sameSecret(cookies[0].Value, s.id) {
		return nil
	}
	return s
}

func (g *gateway) signIn(w http.ResponseWriter, r *http.Request) {
	raw, ok := requestObject(w, r)
	if !ok {
		return
	}
	var code string
	if len(raw) != 1 || decodeStrict(raw["code"], &code) != nil {
		problem(w, http.StatusBadRequest, "invalid_login")
		return
	}
	g.actions.Lock() // Rotate the session only between serialized fixture actions.
	defer g.actions.Unlock()
	g.mu.Lock()
	defer g.mu.Unlock()
	now := g.now()
	if !now.Before(g.nextAttemptWindow) {
		g.attempts, g.nextAttemptWindow = 0, now.Add(loginWindow)
	}
	if g.attempts >= loginLimit {
		w.Header().Set("Retry-After", "60")
		problem(w, http.StatusTooManyRequests, "retry_later")
		return
	}
	g.attempts++
	if !matchCode(code, g.verifier) {
		problem(w, http.StatusUnauthorized, "invalid_login")
		return
	}
	id, e1 := randomSecret()
	csrf, e2 := randomSecret()
	if e1 != nil || e2 != nil {
		problem(w, http.StatusServiceUnavailable, "session_unavailable")
		return
	}
	// A replaced browser cannot claim or renew the old session's fixture. Its
	// previous lease expires on the helper, even if this gateway goes away.
	g.active = &operatorSession{id: id, csrf: csrf, expires: now.Add(sessionTTL)}
	g.attempts = 0
	http.SetCookie(w, cookie(id, int(sessionTTL.Seconds())))
	replyJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (g *gateway) signOut(w http.ResponseWriter, r *http.Request, s *operatorSession) {
	raw, ok := requestObject(w, r)
	if !ok {
		return
	}
	if len(raw) != 0 {
		problem(w, http.StatusBadRequest, "invalid_logout")
		return
	}
	g.actions.Lock()
	defer g.actions.Unlock()
	g.mu.Lock()
	if g.active != s {
		g.mu.Unlock()
		problem(w, http.StatusUnauthorized, "session_required")
		return
	}
	lease := s.lease
	g.active = nil
	g.mu.Unlock()
	if g.candidateManual && lease.valid(g.now()) && g.bridge.confirmsVersion(r.Context(), g.cfg.StudioVersion) {
		// Explicit logout releases only this session's fixture. If disconnected,
		// the helper's bounded lease expiry returns it to the music program.
		_, _ = g.bridge.sendManual(r.Context(), makeManualPayload("release", g.cfg.Fixture, lease, nil))
	}
	http.SetCookie(w, cookie("", -1))
	replyJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
