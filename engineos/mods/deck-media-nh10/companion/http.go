package main

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var generationRE = regexp.MustCompile("^[0-9a-f]{32}$")

func reply(w http.ResponseWriter, code int, typ string, body []byte) {
	w.Header().Set("Content-Type", typ)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(code)
	_, _ = w.Write(body)
}

func jsonReply(w http.ResponseWriter, obj any) {
	b, err := json.Marshal(obj)
	if err != nil {
		http.Error(w, "unavailable", http.StatusInternalServerError)
		return
	}
	reply(w, http.StatusOK, "application/json", b)
}

func loopbackOnly(address string, next http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		origin := r.Header.Values("Origin")
		validOrigin := len(origin) == 0 || len(origin) == 1 && (origin[0] == "null" || origin[0] == "qrc://")
		if err != nil || !net.ParseIP(host).IsLoopback() || r.Host != address ||
			!validOrigin || r.Header.Get("Sec-Fetch-Site") == "cross-site" || r.URL.RawQuery != "" ||
			r.URL.ForceQuery || r.URL.RawPath != "" {
			http.Error(w, "local Deck Media request required", http.StatusForbidden)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Deck-Media-Service", "v1")
		next(w, r)
	})
}

func (s *store) publisher(address string) http.Handler {
	return loopbackOnly(address, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/diagnostics" {
			if r.Method != http.MethodGet {
				http.Error(w, "read-only diagnostics", http.StatusMethodNotAllowed)
				return
			}
			jsonReply(w, map[string]any{"decks": s.diagnostics(time.Now())})
			return
		}
		if r.URL.Path == "/snapshot-mixer" {
			s.publishMixer(w, r)
			return
		}
		if r.URL.Path != "/snapshot" {
			http.NotFound(w, r)
			return
		}
		if r.Method != http.MethodPost || strings.TrimSpace(strings.SplitN(r.Header.Get("Content-Type"), ";", 2)[0]) != "application/json" {
			http.Error(w, "local QML JSON POST required", http.StatusMethodNotAllowed)
			return
		}
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
		d.DisallowUnknownFields()
		var value sample
		if d.Decode(&value) != nil || d.Decode(new(any)) != io.EOF {
			http.Error(w, "invalid snapshot", http.StatusBadRequest)
			return
		}
		payload, err := s.ingest(value, time.Now())
		if err != nil {
			http.Error(w, "invalid snapshot", http.StatusBadRequest)
			return
		}
		jsonReply(w, payload)
	})
}

func (s *store) reader(address string) http.Handler {
	return loopbackOnly(address, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "read only", http.StatusMethodNotAllowed)
			return
		}
		if r.URL.Path == "/status" {
			now := time.Now()
			out := map[string]any{"deckMediaV1": map[string]any{"decks": s.status(now)}}
			if mix := s.mixerRead(now); mix != nil {
				out["deckMixerV1"] = mix
				if len(mix.Pads) == 2 {
					out["deckPadsV1"] = mix.Pads
				}
				if mix.Lights != nil {
					out["deckLightsV1"] = mix.Lights
				}
			}
			jsonReply(w, out)
			return
		}
		parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/"), "/")
		if len(parts) != 4 || parts[0] != "engine-media" || (parts[1] != "1" && parts[1] != "2") ||
			!generationRE.MatchString(parts[2]) || (parts[3] != "artwork" && parts[3] != "waveform" && parts[3] != "audio" && parts[3] != "detail") {
			http.NotFound(w, r)
			return
		}
		no, _ := strconv.Atoi(parts[1])
		if parts[3] == "audio" {
			s.serveAudio(w, r, no, parts[1], parts[2])
			return
		}
		if parts[3] == "detail" {
			code, data := s.detailAsset(no, parts[2], time.Now())
			if code == http.StatusNotFound {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("X-EngineX-Media-Deck", parts[1])
			w.Header().Set("X-EngineX-Media-Generation", parts[2])
			_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(20 * time.Second))
			reply(w, code, "application/json", data)
			return
		}
		var data []byte
		typ := "image/png"
		if parts[3] == "waveform" {
			data = s.nativeOverviewAsset(no, parts[2], time.Now())
			typ = "application/json"
		} else {
			data = s.image(no, parts[2], time.Now())
		}
		if data == nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("X-EngineX-Media-Deck", parts[1])
		w.Header().Set("X-EngineX-Media-Generation", parts[2])
		reply(w, http.StatusOK, typ, data)
	})
}
