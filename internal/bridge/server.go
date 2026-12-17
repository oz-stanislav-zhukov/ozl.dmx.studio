package bridge

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"ozl.dmx.studio/internal/profiles"
	"strings"
)

type Config struct {
	Client                                                               *http.Client
	Upstream, Authority, ProfilesDirectory, SSHHost, TunnelPort, Version string
	Assets                                                               http.Handler
	ConsoleURL                                                           string
	Connection                                                           interface {
		http.Handler
		Info() map[string]any
		Endpoint() (string, string)
	}
}

// New retains the existing bridge wire contract, independent of the Vue UI.
func New(c Config) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		var path string
		switch r.URL.Path {
		case "/api/connection", "/api/connection/test", "/api/connection/reconnect", "/api/connection/defaults":
			if c.Connection == nil {
				http.Error(w, "connection settings unavailable", 503)
				return
			}
			c.Connection.ServeHTTP(w, r)
			return
		case "/api/profiles":
			if r.Method != "GET" {
				http.Error(w, "method not allowed", 405)
				return
			}
			items, err := profiles.Load(c.ProfilesDirectory)
			if err != nil {
				http.Error(w, err.Error(), 500)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(items)
			return
		case "/api/info":
			if r.Method != "GET" {
				http.Error(w, "method not allowed", 405)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			info := map[string]any{"version": c.Version, "sshHost": c.SSHHost, "webAddress": c.Authority, "tunnelPort": c.TunnelPort, "consoleURL": c.ConsoleURL}
			if c.Connection != nil {
				for key, value := range c.Connection.Info() {
					info[key] = value
				}
			}
			json.NewEncoder(w).Encode(info)
			return
		case "/api/status":
			if r.Method != "GET" {
				http.Error(w, "method not allowed", 405)
				return
			}
			path = "/status"
		case "/api/action":
			if r.Method != "POST" {
				http.Error(w, "method not allowed", 405)
				return
			}
			path = "/action"
		default:
			http.NotFound(w, r)
			return
		}
		var body io.Reader
		if r.Method == "POST" {
			if strings.Split(r.Header.Get("Content-Type"), ";")[0] != "application/json" {
				http.Error(w, "expected application/json", 415)
				return
			}
			data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 65536))
			if err != nil {
				http.Error(w, "request body must be at most 65536 bytes", 413)
				return
			}
			if len(data) == 0 || !json.Valid(data) {
				http.Error(w, "expected valid JSON of 1..65536 bytes", 400)
				return
			}
			body = bytes.NewReader(data)
		}
		upstream, host := c.Upstream, "127.0.0.1:17834"
		if c.Connection != nil {
			upstream, host = c.Connection.Endpoint()
			if upstream == "" {
				http.Error(w, "SSH offline; open Settings to reconnect", 503)
				return
			}
		}
		req, err := http.NewRequestWithContext(r.Context(), r.Method, upstream+path, body)
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		req.Host = host
		if r.Method == "POST" {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := c.Client.Do(req)
		if err != nil {
			http.Error(w, "SSH tunnel / DMX helper unavailable: "+err.Error(), 502)
			return
		}
		defer resp.Body.Close()
		w.Header().Set("Content-Type", resp.Header.Get("Content-Type"))
		w.WriteHeader(resp.StatusCode)
		io.Copy(w, io.LimitReader(resp.Body, 1<<20))
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" && r.Method != "HEAD" {
			http.Error(w, "method not allowed", 405)
			return
		}
		c.Assets.ServeHTTP(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
		if r.Host != c.Authority {
			http.Error(w, "local panel Host required", 403)
			return
		}
		if origins := r.Header.Values("Origin"); len(origins) > 0 {
			origin, err := url.Parse(origins[0])
			if len(origins) != 1 || err != nil || origin.Scheme != "http" || origin.Host != c.Authority || origin.User != nil || origin.Path != "" || origin.RawQuery != "" || origin.Fragment != "" {
				http.Error(w, "same-origin panel request required", 403)
				return
			}
		}
		if r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			http.Error(w, "cross-site request rejected", 403)
			return
		}
		mux.ServeHTTP(w, r)
	})
}
