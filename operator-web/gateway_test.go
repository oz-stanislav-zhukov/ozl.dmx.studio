package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const fakeOrigin = "https://studio.test-tailnet.ts.net"
const fakeUser = "fixture-operator@example.invalid"
const fakeOwner = "0123456789abcdef0123456789abcdef"
const fakeToken = "fixture_internal_token_never_sent_to_browser"

var testFixture = fixtureID{Universe: 1, Address: 1, Profile: "Test Spider"}
var secondFixture = fixtureID{Universe: 1, Address: 16, Profile: "Test Head"}

type rigFixture struct {
	mu                    sync.Mutex
	rev, mode, generation string
	version               string
	capability            int
	running               bool
	withNativeMedia       bool
	actions               []manualPayload
	now                   *atomic.Int64
	expires               int64
	red                   int
}

func (f *rigFixture) state() (string, int, []manualPayload) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.mode, f.red, append([]manualPayload(nil), f.actions...)
}

func (f *rigFixture) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Header.Get("Tailscale-User-Login") != "" || r.Header.Get("X-Ozl-CSRF") != "" || r.Header.Get("Cookie") != "" ||
		!strings.HasPrefix(r.Host, "127.0.0.1:") {
		problem(w, 400, "frontend_identity_leak")
		return
	}
	if f.mode == "manual" && f.now.Load() >= f.expires {
		f.mode = "music"
	}
	switch r.URL.Path {
	case "/api/info":
		replyJSON(w, 200, map[string]string{"version": f.version, "webAddress": r.Host, "sshHost": "do_not_leak"})
	case "/api/status":
		manual := map[string]any{"id": "1:1", "fixture": testFixture, "mode": f.mode,
			"values":  map[string]int{"red": f.red, "intensity": 39, "pan": 201},
			"ranges":  map[string]levelRange{"red": {0, 255}, "intensity": {0, 150}, "pan": {0, 255}},
			"allowed": map[string]bool{"capture": f.mode == "music", "write": f.mode == "manual", "release": f.mode == "manual", "motion": true}}
		if f.mode == "manual" {
			manual["leaseOwnerId"], manual["remainingMs"] = fakeOwner, f.expires-f.now.Load()
		}
		decks := []map[string]any{{"deck": 1, "source": "local", "sourceId": "local:1", "playing": true,
			"currentBpm": 132.5, "beat": 2.1, "positionMs": 900}}
		tracks := []map[string]any{{"deck": 1, "sourceId": "local:1", "generation": f.generation,
			"title": "True fixture track", "artist": "Fixture artist", "key": "5B", "deckColor": "#125C9F",
			"durationMs": 2000, "ageMs": 0, "waveform": true, "artwork": true}}
		if f.withNativeMedia {
			decks = []map[string]any{nativeClock(1, 0), nativeClock(2, 1500)}
			tracks = []map[string]any{nativeTrack(nativePacket(1, f.generation), true), nativeTrack(nativePacket(2, "native_b"), true)}
		}
		replyJSON(w, 200, map[string]any{"running": f.running, "decksAgeMs": 0, "patchRevision": f.rev,
			"config": map[string]any{"patch": []fixtureID{testFixture, secondFixture}, "sshHost": "do_not_leak", "outputs": []string{"192.0.2.77"}},
			"decks":  decks, "deckMediaV1": map[string]any{"decks": tracks},
			"capabilities": map[string]int{"fixtureManual": f.capability}, "fixtureManualV1": map[string]any{"fixtures": []any{manual,
				map[string]any{"id": "1:16", "fixture": secondFixture, "mode": "music"}}}, "secret": "never_forward"})
	case "/api/engine-media/1/" + f.generation + "/waveform":
		if f.withNativeMedia {
			replyJSON(w, 200, nativePacket(1, f.generation))
			return
		}
		replyJSON(w, 200, wavePacket{Version: 1, Deck: 1, SourceID: "local:1", Generation: f.generation, DurationMS: 2000,
			BinsPerSecond: 2, Encoding: "uint8", Peaks: []int{10, 22, 12, 33}})
	case "/api/engine-media/2/native_b/waveform":
		if !f.withNativeMedia {
			problem(w, 404, "unexpected_proxy")
			return
		}
		replyJSON(w, 200, nativePacket(2, "native_b"))
	case "/api/engine-media/1/" + f.generation + "/artwork":
		w.Header().Set("Content-Type", "image/png")
		_ = png.Encode(w, image.NewRGBA(image.Rect(0, 0, 2, 2)))
	case "/api/action":
		var req manualPayload
		if r.Method != http.MethodPost || r.Header.Get("Origin") != "http://"+r.Host ||
			json.NewDecoder(r.Body).Decode(&req) != nil || req.Action != "fixture-manual" ||
			req.PatchRevision != f.rev || req.Fixture != testFixture {
			problem(w, 400, "unexpected_upstream_action")
			return
		}
		f.actions = append(f.actions, req)
		ack := manualReply{Applied: true, Revision: f.rev, Fixture: testFixture}
		switch req.Op {
		case "takeover":
			if f.mode != "music" || req.LeaseToken != "" || req.Values != nil {
				problem(w, 409, "fixture_busy")
				return
			}
			f.mode, f.expires = "manual", f.now.Load()+20000
			ack.Mode, ack.Token, ack.Owner, ack.LeaseMS = "manual", fakeToken, fakeOwner, 20000
		case "update":
			if f.mode != "manual" || req.LeaseToken != fakeToken || req.Values == nil {
				problem(w, 409, "fixture_busy")
				return
			}
			if red, found := (*req.Values)["red"]; found {
				f.red = red
			}
			f.expires = f.now.Load() + 20000
			ack.Mode, ack.Owner, ack.LeaseMS = "manual", fakeOwner, 20000
		case "release":
			if f.mode != "manual" || req.LeaseToken != fakeToken || req.Values != nil {
				problem(w, 409, "fixture_busy")
				return
			}
			f.mode = "music"
			ack.Mode = "music"
		default:
			problem(w, 400, "unexpected_op")
			return
		}
		replyJSON(w, 200, ack)
	default:
		problem(w, 404, "unexpected_proxy")
	}
}

type operatorTest struct {
	t           *testing.T
	base        *httptest.Server
	rig         *rigFixture
	clock       *atomic.Int64
	cookie      *http.Cookie
	token, code string
}

func testOperator(t *testing.T, writes bool) *operatorTest {
	t.Helper()
	clock := &atomic.Int64{}
	clock.Store(time.Now().UnixMilli())
	rig := &rigFixture{now: clock, rev: "fixture_revision", mode: "music", generation: "real_a", running: true,
		version: "0.6.9", capability: 1}
	up := httptest.NewServer(rig)
	t.Cleanup(up.Close)
	synthetic := bytes.Repeat([]byte{0xaa}, 32)
	digest := sha256.Sum256(synthetic)
	cfg := fileConfig{Listen: "127.0.0.1:17837", Studio: strings.TrimPrefix(up.URL, "http://"), Origin: fakeOrigin,
		Operator: fakeUser, CodeSHA256: hex.EncodeToString(digest[:]), Fixture: testFixture, StudioVersion: "0.6.9"}
	g, err := newGateway(cfg, writes, func() time.Time { return time.UnixMilli(clock.Load()) })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(g.bridge.close)
	base := httptest.NewTLSServer(g)
	t.Cleanup(base.Close)
	return &operatorTest{t: t, base: base, rig: rig, clock: clock, code: hex.EncodeToString(synthetic)}
}

func (o *operatorTest) do(method, path, body string, edit func(*http.Request)) (*http.Response, string) {
	o.t.Helper()
	r, err := http.NewRequest(method, o.base.URL+path, strings.NewReader(body))
	if err != nil {
		o.t.Fatal(err)
	}
	r.Host = strings.TrimPrefix(fakeOrigin, "https://")
	r.Header.Set("Tailscale-User-Login", fakeUser) // Injected by the test: never trusted from an unauthenticated network client.
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	if method == http.MethodPost {
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", fakeOrigin)
		r.Header.Set("X-Ozl-CSRF", o.token)
	}
	if o.cookie != nil {
		r.AddCookie(o.cookie)
	}
	if edit != nil {
		edit(r)
	}
	response, err := o.base.Client().Do(r)
	if err != nil {
		o.t.Fatal(err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		o.t.Fatal(err)
	}
	if response.Header.Get("Access-Control-Allow-Origin") != "" || response.Header.Get("Cache-Control") == "" {
		o.t.Fatal("missing private no-store policy or unexpected CORS")
	}
	return response, string(data)
}

func (o *operatorTest) expect(method, path, body string, status int, edit func(*http.Request)) string {
	o.t.Helper()
	res, data := o.do(method, path, body, edit)
	if res.StatusCode != status {
		o.t.Fatalf("%s %s: got %d, want %d: %s", method, path, res.StatusCode, status, data)
	}
	return data
}

func (o *operatorTest) login() {
	o.t.Helper()
	r, body := o.do(http.MethodPost, "/api/operator/login", fmt.Sprintf(`{"code":%q}`, o.code), nil)
	if r.StatusCode != 200 || strings.Contains(body, o.code) {
		o.t.Fatalf("login failed: %d", r.StatusCode)
	}
	c := r.Cookies()
	if len(c) != 1 || c[0].Name != sessionCookie || !c[0].HttpOnly || !c[0].Secure ||
		c[0].SameSite != http.SameSiteStrictMode || c[0].Path != "/" || c[0].Domain != "" {
		o.t.Fatal("expected a host-only Secure HttpOnly SameSite=Strict session")
	}
	o.cookie = c[0]
	raw := o.expect(http.MethodGet, "/api/operator/session", "", 200, nil)
	var s struct {
		CSRF string `json:"csrf"`
		Role string `json:"role"`
	}
	if json.Unmarshal([]byte(raw), &s) != nil || s.Role != "light-operator" || len(s.CSRF) != 43 || s.CSRF == o.cookie.Value {
		o.t.Fatal("invalid restricted session")
	}
	o.token = s.CSRF
}

func TestTLSReadOnlyOperatorHasRealDecksAndNoBridgeBackdoor(t *testing.T) {
	o := testOperator(t, false)
	for _, change := range []func(*http.Request){
		func(r *http.Request) {
			r.Header.Del("Tailscale-User-Login")
			r.Header.Set("X-Forwarded-User", fakeUser)
		},
		func(r *http.Request) { r.Header.Set("Tailscale-User-Login", "other@example.invalid") },
		func(r *http.Request) { r.Host = "localhost:17837" },
		func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") },
	} {
		o.expect(http.MethodGet, "/", "", 403, change)
	}
	o.expect(http.MethodGet, "/api/operator/status", "", 401, nil)
	if html := o.expect(http.MethodGet, "/", "", 200, nil); !strings.Contains(html, "/assets/login.js") {
		t.Fatal("no private login UI")
	}
	o.expect(http.MethodPost, "/api/operator/login", fmt.Sprintf(`{"code":%q}`, o.code), 403, func(r *http.Request) { r.Header.Del("Origin") })
	o.login()
	if html := o.expect(http.MethodGet, "/", "", 200, nil); !strings.Contains(html, "/assets/overview.js") {
		t.Fatal("no authenticated operator page")
	}
	for _, p := range []string{"/api/connection", "/api/info", "/api/action", "/api/engine-transport", "/api/engine-media/1/real_a/artwork", "/admin", "/ModHub", "/api/operator/status?debug=1", "/api/%6fperator/status"} {
		o.expect(http.MethodGet, p, "", 404, nil)
	}
	o.expect(http.MethodGet, "/api/operator/media/1/real_a/waveform", "", 404, nil)
	lookup := o.expect(http.MethodGet, "/api/operator/status", "", 200, nil)
	for _, unwanted := range []string{"192.0.2.77", "do_not_leak", "never_forward", "leaseToken", "leaseOwnerId", "patchRevision", "sshHost"} {
		if strings.Contains(lookup, unwanted) {
			t.Fatal("unsafe status field exposed")
		}
	}
	var s statusView
	if json.Unmarshal([]byte(lookup), &s) != nil || !s.Running || !s.Connected || len(s.Decks) != 1 ||
		s.Decks[0].Track == nil || s.Decks[0].Track.Title != "True fixture track" ||
		s.Decks[0].BPM == nil || *s.Decks[0].BPM != 132.5 || s.Decks[0].Beat == nil || *s.Decks[0].Beat != 3 ||
		s.Manual.Available || s.Manual.Reason != "candidate_read_only" {
		t.Fatalf("wrong live read projection: %s", lookup)
	}
	o.expect(http.MethodGet, "/api/operator/media/1/real_a/waveform", "", 200, nil)
	o.expect(http.MethodGet, "/api/operator/media/1/real_a/artwork", "", 200, nil)
	o.expect(http.MethodGet, "/api/operator/media/2/real_a/artwork", "", 404, nil)
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"takeover"}`, 403, nil)
	_, _, writes := o.rig.state()
	if len(writes) != 0 {
		t.Fatal("read-only gateway wrote to the helper")
	}
	o.rig.mu.Lock()
	o.rig.generation = "real_b"
	o.rig.mu.Unlock()
	o.expect(http.MethodGet, "/api/operator/status", "", 200, nil)
	o.expect(http.MethodGet, "/api/operator/media/1/real_a/artwork", "", 404, nil)
}

func TestTLSCandidateOwnsOneFixtureAndReturnsItWithoutGlobalAction(t *testing.T) {
	o := testOperator(t, true)
	o.login()
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"takeover"}`, 403, func(r *http.Request) { r.Header.Del("X-Ozl-CSRF") })
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"takeover"}`, 403, func(r *http.Request) { r.Header.Set("Origin", "https://different.example.invalid") })
	for _, p := range []string{"/api/action", "/api/connection", "/api/engine-transport"} {
		o.expect(http.MethodPost, p, `{"op":"takeover"}`, 404, nil)
	}
	for _, invalid := range []string{`{"op":"start"}`, `{"op":"stop"}`, `{"op":"flash"}`,
		`{"op":"takeover","fixture":{"universe":1,"address":16}}`, `{"op":"takeover","op":"release"}`,
		`{"op":"update","values":{"pan":90}}`, `{"op":"update","values":{"laserRed1":50}}`,
		`{"op":"update","values":{"intensity":999}}`, `{"op":"update","values":{"red":null}}`,
		`{"op":"update","values":{"red":0,"red":255}}`} {
		o.expect(http.MethodPost, "/api/operator/fixture", invalid, 400, nil)
	}
	o.rig.mu.Lock()
	o.rig.version = "0.6.8"
	o.rig.mu.Unlock()
	if !strings.Contains(o.expect(http.MethodGet, "/api/operator/status", "", 200, nil), "bridge_mismatch") {
		t.Fatal("wrong central bridge version should remain read only")
	}
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"takeover"}`, 409, nil)
	o.rig.mu.Lock()
	o.rig.version, o.rig.capability = "0.6.9", 0
	o.rig.mu.Unlock()
	if !strings.Contains(o.expect(http.MethodGet, "/api/operator/status", "", 200, nil), "unsupported") {
		t.Fatal("no helper capability should leave controls disabled")
	}
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"takeover"}`, 409, nil)
	o.rig.mu.Lock()
	o.rig.capability = 1
	o.rig.mu.Unlock()
	take := o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"takeover"}`, 200, nil)
	if strings.Contains(take, fakeToken) || strings.Contains(take, fakeOwner) || !strings.Contains(take, `"owned":true`) {
		t.Fatal("missing own lease or bearer leaked")
	}
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"takeover"}`, 409, nil)
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"update","values":{"white":12}}`, 400, nil)
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"update","values":{"intensity":151}}`, 400, nil)
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"update","values":{"red":43}}`, 200, nil)
	o.clock.Add(4000)
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"update","values":{}}`, 200, nil)
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"release"}`, 200, nil)
	mode, red, ops := o.rig.state()
	if mode != "music" || red != 43 || len(ops) != 4 {
		t.Fatalf("wrong projected fixture flow: %s red %d events %d", mode, red, len(ops))
	}
	for _, op := range ops {
		if op.Fixture != testFixture || op.Action != "fixture-manual" {
			t.Fatal("action affected more than the assigned fixture")
		}
	}
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"takeover"}`, 200, nil)
	o.clock.Add(21000)
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"update","values":{}}`, 409, nil)
	o.expect(http.MethodPost, "/api/operator/fixture", `{"op":"takeover"}`, 200, nil)
	o.expect(http.MethodPost, "/api/operator/logout", `{}`, 200, nil)
	o.expect(http.MethodGet, "/api/operator/status", "", 401, nil)
	mode, _, _ = o.rig.state()
	if mode != "music" {
		t.Fatal("explicit logout did not release only the owned lease")
	}
}
