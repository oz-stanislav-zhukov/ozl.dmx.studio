package bridge

import (
	"context"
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
	MediaEndpoint                                                        func() (string, string, uint64)
	// AudioLink opens a separate link for one track download (optional).
	AudioLink func() (base string, closeLink func(), err error)
	// Library reads the player's Engine library, read only (optional).
	Library    func(ctx context.Context, known string) (stamp string, gzipped []byte, err error)
	Connection                                                           interface {
		http.Handler
		Info() map[string]any
		Endpoint() (string, string)
	}
}

// New retains the existing bridge wire contract, independent of the Vue UI.
func New(c Config) http.Handler {
	mux := http.NewServeMux()
	media := newMediaRelay(c.Client, c.MediaEndpoint)
	media.audioLink = c.AudioLink
	mediaHandler := engineMediaHandler(media)
	presentationScope := newPresentationScope()
	recent := &recentStatus{}
	endpoint := func() (string, string) {
		if c.Connection != nil {
			return c.Connection.Endpoint()
		}
		return c.Upstream, "127.0.0.1:17834"
	}
	relay := &statusRelay{client: c.Client, endpoint: endpoint, media: media, scope: presentationScope, recent: recent}
	mux.HandleFunc("/api/wave-cache", waveCacheHandler)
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
		case "/api/library":
			if r.Method != "GET" {
				http.Error(w, "method not allowed", 405)
				return
			}
			if c.Library == nil {
				http.Error(w, "library unavailable", 503)
				return
			}
			read := c.Library
			if drive := r.URL.Query().Get("drive"); drive != "" {
				conn, ok := c.Connection.(interface {
					LibraryOnDrive(context.Context, string, string) (string, []byte, error)
				})
				if !ok {
					http.Error(w, "drive unavailable", 503)
					return
				}
				read = func(ctx context.Context, known string) (string, []byte, error) {
					return conn.LibraryOnDrive(ctx, known, drive)
				}
			}
			stamp, data, err := read(r.Context(), r.URL.Query().Get("known"))
			if err != nil {
				http.Error(w, err.Error(), 502)
				return
			}
			w.Header().Set("X-Library-Stamp", stamp)
			if len(data) == 0 {
				w.WriteHeader(204)
				return
			}
			w.Header().Set("Content-Type", "application/gzip")
			_, _ = w.Write(data)
			return
		case "/api/status/stream":
			if r.Method != "GET" {
				http.Error(w, "method not allowed", 405)
				return
			}
			relay.stream(w, r)
			return
		case "/api/light/recent":
			if r.Method != "GET" {
				http.Error(w, "method not allowed", 405)
				return
			}
			recent.light.serve(w, r)
			return
		case "/api/status/recent":
			// The second reader of this PC shares the panel's last reply, so the
			// console is not asked twice.
			if r.Method != "GET" {
				http.Error(w, "method not allowed", 405)
				return
			}
			if recent.serve(w, media.location()) {
				return
			}
			path = "/status"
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
		var viewAt mediaLocation
		if path == "/status" {
			viewAt = media.location()
		}
		upstream, host := endpoint()
		if c.Connection != nil && upstream == "" {
			http.Error(w, "SSH offline; open Settings to reconnect", 503)
			return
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
		if path == "/status" && resp.StatusCode >= 200 && resp.StatusCode < 300 {
			if resp.StatusCode != http.StatusOK {
				http.Error(w, "invalid DMX helper status", http.StatusBadGateway)
				return
			}
			data, err := io.ReadAll(io.LimitReader(resp.Body, statusResponseLimit+1))
			if err != nil || len(data) > statusResponseLimit {
				http.Error(w, "invalid DMX helper status", http.StatusBadGateway)
				return
			}
			if data = relay.complete(data, viewAt); data == nil {
				http.Error(w, "invalid DMX helper status", http.StatusBadGateway)
				return
			}
			w.Header().Set("Content-Type", resp.Header.Get("Content-Type"))
			w.WriteHeader(resp.StatusCode)
			_, _ = w.Write(data)
			return
		}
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
		// Check canonical media paths here, before ServeMux can redirect path spelling.
		if r.URL.Path == "/api/engine-media" || strings.HasPrefix(r.URL.Path, browserMediaPrefix) {
			mediaHandler.ServeHTTP(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	})
}
