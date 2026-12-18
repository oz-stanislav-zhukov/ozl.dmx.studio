package main

import (
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
)

func TestOperatorHeadlessUI(t *testing.T) {
	edge := os.Getenv("OZL_OPERATOR_E2E_EDGE")
	if edge == "" {
		t.Skip("set OZL_OPERATOR_E2E_EDGE to a Chromium browser for visual fixture smoke")
	}
	o := testOperator(t, true)
	o.rig.mu.Lock()
	o.rig.withNativeMedia = true
	o.rig.mu.Unlock()
	expected := ""
	// Simulate only the trust boundary of Serve for a disposable TLS fixture.
	// Keep the browser's actual cross-origin rejection in place.
	browser := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != strings.TrimPrefix(expected, "https://") {
			problem(w, http.StatusForbidden, "unexpected_fixture_host")
			return
		}
		r.Host = strings.TrimPrefix(fakeOrigin, "https://")
		r.Header.Set("Tailscale-User-Login", fakeUser)
		if r.Header.Get("Origin") == expected {
			r.Header.Set("Origin", fakeOrigin)
		}
		o.base.Config.Handler.ServeHTTP(w, r)
	}))
	t.Cleanup(browser.Close)
	expected = browser.URL
	spki := sha256.Sum256(browser.Certificate().RawSubjectPublicKeyInfo)
	task := exec.Command("node", "browser-smoke.mjs", browser.URL, edge, base64.StdEncoding.EncodeToString(spki[:]))
	task.Env = append(os.Environ(), "OZL_OPERATOR_FAKE_CODE="+o.code)
	output, err := task.CombinedOutput()
	if err != nil {
		t.Fatalf("isolated browser failed: %v\n%s", err, output)
	}
	t.Log(strings.TrimSpace(string(output)))
	mode, red, actions := o.rig.state()
	if mode != "music" || red != 73 || len(actions) < 3 {
		t.Fatalf("browser did not complete the assigned fixture flow: %s / %d / %d", mode, red, len(actions))
	}
	for _, event := range actions {
		if event.Fixture != testFixture {
			t.Fatal("browser touched a different fixture")
		}
	}
}
