package main

import (
	"bytes"
	"embed"
	"encoding/hex"
	"encoding/json"
	"io"
	"mime"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

//go:embed static/*
var web embed.FS

type gateway struct {
	cfg             fileConfig
	host            string
	verifier        [32]byte
	bridge          *localBridge
	now             func() time.Time
	candidateManual bool // Explicit startup opt-in; every write also validates the live bridge contract.

	actions           sync.Mutex // Commands cannot race session rotation, logout, or another command.
	mu                sync.Mutex
	active            *operatorSession
	attempts          int
	nextAttemptWindow time.Time
}

func newGateway(cfg fileConfig, candidateManual bool, now func() time.Time) (*gateway, error) {
	if err := cfg.validate(); err != nil {
		return nil, err
	}
	if candidateManual && cfg.StudioVersion == "" {
		return nil, errMissingPinnedVersion
	}
	v, _ := hex.DecodeString(cfg.CodeSHA256)
	g := &gateway{cfg: cfg, host: strings.TrimPrefix(cfg.Origin, "https://"),
		bridge: newLocalBridge(cfg.Studio), now: now, candidateManual: candidateManual}
	copy(g.verifier[:], v)
	return g, nil
}

func protectHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Cache-Control", "no-store, private")
	h.Set("Content-Security-Policy", "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'")
	h.Set("Referrer-Policy", "same-origin")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), usb=(), midi=()")
}

func single(h http.Header, key, value string) bool {
	all := h.Values(key)
	return len(all) == 1 && all[0] == value
}

func (g *gateway) admit(r *http.Request) bool {
	remote, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || remote != "127.0.0.1" || r.Host != g.host || !single(r.Header, "Tailscale-User-Login", g.cfg.Operator) {
		return false
	}
	fetchSite := r.Header.Values("Sec-Fetch-Site")
	if len(fetchSite) > 1 || len(fetchSite) == 1 && fetchSite[0] != "same-origin" && fetchSite[0] != "none" {
		return false
	}
	origin := r.Header.Values("Origin")
	if len(origin) != 0 || r.Method == http.MethodPost {
		return single(r.Header, "Origin", g.cfg.Origin)
	}
	return true
}

func (g *gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	protectHeaders(w)
	if !g.admit(r) {
		problem(w, http.StatusForbidden, "access_denied")
		return
	}
	// Do not use ServeMux's path-cleaning redirects, and never proxy an original URL.
	if r.URL.IsAbs() || r.URL.RawPath != "" || r.URL.RawQuery != "" || r.URL.ForceQuery || r.RequestURI != r.URL.Path {
		problem(w, http.StatusNotFound, "not_found")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		w.Header().Set("Allow", "GET, POST")
		problem(w, http.StatusMethodNotAllowed, "method_not_allowed")
		return
	}
	if r.Method == http.MethodGet && (r.ContentLength != 0 || len(r.TransferEncoding) != 0) {
		problem(w, http.StatusBadRequest, "unexpected_body")
		return
	}
	p := r.URL.Path
	if r.Method == http.MethodPost && p == "/api/operator/login" {
		g.signIn(w, r)
		return
	}
	s := g.session(r)
	if r.Method == http.MethodGet {
		switch p {
		case "/":
			if s == nil {
				g.asset(w, "login.html", "text/html; charset=utf-8")
			} else {
				g.asset(w, "operator.html", "text/html; charset=utf-8")
			}
			return
		case "/assets/operator.css":
			g.asset(w, "operator.css", "text/css; charset=utf-8")
			return
		case "/assets/login.js":
			g.asset(w, "login.js", "text/javascript; charset=utf-8")
			return
		}
	}
	if s == nil {
		problem(w, http.StatusUnauthorized, "session_required")
		return
	}
	if r.Method == http.MethodGet {
		switch p {
		case "/assets/overview.js":
			g.asset(w, "overview.js", "text/javascript; charset=utf-8")
		case "/assets/fixture-manual.js":
			g.asset(w, "fixture-manual.js", "text/javascript; charset=utf-8")
		case "/api/operator/session":
			replyJSON(w, http.StatusOK, map[string]string{"csrf": s.csrf, "role": "light-operator"})
		case "/api/operator/status":
			g.status(w, r, s)
		default:
			if !g.media(w, r, s) {
				problem(w, http.StatusNotFound, "not_found")
			}
		}
		return
	}
	csrf := r.Header.Values("X-Ozl-CSRF")
	if len(csrf) != 1 || !sameSecret(csrf[0], s.csrf) {
		problem(w, http.StatusForbidden, "csrf_required")
		return
	}
	switch p {
	case "/api/operator/logout":
		g.signOut(w, r, s)
	case "/api/operator/fixture":
		g.manualAction(w, r, s)
	default:
		problem(w, http.StatusNotFound, "not_found")
	}
}

func (g *gateway) asset(w http.ResponseWriter, name, contentType string) {
	data, err := web.ReadFile("static/" + name)
	if err != nil {
		problem(w, http.StatusNotFound, "not_found")
		return
	}
	w.Header().Set("Content-Type", contentType)
	_, _ = w.Write(data)
}

func replyJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func problem(w http.ResponseWriter, status int, code string) {
	replyJSON(w, status, map[string]string{"error": code})
}

func decodeStrict(data []byte, out any) error {
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(out); err != nil {
		return err
	}
	if d.Decode(new(json.RawMessage)) != io.EOF {
		return errInvalidWire
	}
	return nil
}

func strictObject(data []byte) (map[string]json.RawMessage, error) {
	d := json.NewDecoder(bytes.NewReader(data))
	first, err := d.Token()
	if err != nil || first != json.Delim('{') {
		return nil, errInvalidWire
	}
	out := make(map[string]json.RawMessage)
	for d.More() {
		k, err := d.Token()
		key, valid := k.(string)
		if err != nil || !valid || len(out) >= 10 {
			return nil, errInvalidWire
		}
		var value json.RawMessage
		if _, exists := out[key]; exists || d.Decode(&value) != nil {
			return nil, errInvalidWire
		}
		out[key] = value
	}
	last, err := d.Token()
	if err != nil || last != json.Delim('}') || d.Decode(new(json.RawMessage)) != io.EOF {
		return nil, errInvalidWire
	}
	return out, nil
}

func requestObject(w http.ResponseWriter, r *http.Request) (map[string]json.RawMessage, bool) {
	values := r.Header.Values("Content-Type")
	if len(values) != 1 {
		problem(w, http.StatusUnsupportedMediaType, "expected_json")
		return nil, false
	}
	typ, _, err := mime.ParseMediaType(values[0])
	if err != nil || typ != "application/json" {
		problem(w, http.StatusUnsupportedMediaType, "expected_json")
		return nil, false
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 2048))
	if err != nil {
		problem(w, http.StatusRequestEntityTooLarge, "request_too_large")
		return nil, false
	}
	raw, err := strictObject(data)
	if err != nil {
		problem(w, http.StatusBadRequest, "invalid_json")
		return nil, false
	}
	return raw, true
}
