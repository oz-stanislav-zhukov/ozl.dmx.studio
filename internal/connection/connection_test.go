package connection

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestLANChecksSSHWithoutTailscale(t *testing.T) {
	c := Defaults()
	c.Host = "192.168.43.156"
	m := New(c, "", filepath.Join(t.TempDir(), "missing-ssh"), c.WebAddress)
	checks := m.Test(context.Background(), c).Checks
	if !checks["tailscale"].Skipped || checks["tailscale"].Details != "LAN IP" || checks["ssh"].Skipped || checks["ssh"].OK || !checks["helper"].Skipped {
		t.Fatalf("LAN diagnostics: %+v", checks)
	}
}

func TestConfigValidationAndRecovery(t *testing.T) {
	for _, host := range []string{"-oProxyCommand=evil", "http://100.70.117.41", "root@100.70.117.41", "host;cmd", "host with spaces", "a..b"} {
		c := Defaults()
		c.Host = host
		if c.Validate() == nil {
			t.Fatalf("accepted unsafe host %q", host)
		}
	}
	c := Defaults()
	c.Host = "numark.tailnet-name.ts.net"
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	c.WebAddress = "0.0.0.0:17835"
	if c.Validate() == nil {
		t.Fatal("public listener accepted")
	}
	c = Defaults()
	c.LocalConsolePort = c.LocalPort
	if c.Validate() == nil {
		t.Fatal("conflicting tunnel ports")
	}
	path := filepath.Join(t.TempDir(), "connection.json")
	first := Defaults()
	if err := save(path, first); err != nil {
		t.Fatal(err)
	}
	second := first
	second.Host = "100.70.117.42"
	if err := save(path, second); err != nil {
		t.Fatal(err)
	}
	got, err := Load(path)
	if err != nil || got != second {
		t.Fatal("saved settings did not round trip", err)
	}
	old, err := Load(path + ".bak")
	if err != nil || old != first {
		t.Fatal("previous settings backup lost", err)
	}
	data, _ := os.ReadFile(path)
	if err := os.WriteFile(path, append([]byte{0xef, 0xbb, 0xbf}, data...), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := Load(path); err != nil || got != second {
		t.Fatal("UTF8 BOM settings failed", err)
	}
	if err := os.WriteFile(path, []byte("{broken"), 0600); err != nil {
		t.Fatal(err)
	}
	got, err = Load(path)
	if err == nil || got != Defaults() {
		t.Fatal("corrupt configuration must produce recoverable defaults and error")
	}
}

func TestSettingsRemainAvailableWhenSSHOffline(t *testing.T) {
	c := Defaults()
	path := filepath.Join(t.TempDir(), "connection.json")
	m := New(c, path, "missing-ssh-binary", c.WebAddress)
	defer m.Close()
	m.SetError(os.ErrNotExist)
	request := func(method, path string, body []byte) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		m.ServeHTTP(w, r)
		return w
	}
	if w := request("GET", "/api/connection", nil); w.Code != 200 {
		t.Fatal("offline settings unavailable")
	}
	changed := c
	changed.Host = "numark.ts.net"
	data, _ := json.Marshal(changed)
	if w := request("POST", "/api/connection", data); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if state := m.State(); state.Config != changed || state.Active != nil || state.Connected {
		t.Fatal("save unexpectedly activated a connection")
	}
	if w := request("POST", "/api/connection", append(data, []byte("{}")...)); w.Code != 400 {
		t.Fatal("trailing JSON accepted")
	}
	changed.User = "-bad"
	data, _ = json.Marshal(changed)
	if w := request("POST", "/api/connection", data); w.Code != 400 {
		t.Fatal("invalid SSH user accepted")
	}
	if m.State().Config.Host != "numark.ts.net" {
		t.Fatal("bad save altered active settings")
	}
	if base, host := m.Endpoint(); base != "" || host != "" {
		t.Fatal("offline manager must not proxy arbitrary occupied local ports")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	result := m.Test(ctx, c)
	for _, key := range []string{"dns", "tailscale", "ssh", "helper"} {
		if _, ok := result.Checks[key]; !ok {
			t.Fatal("missing diagnostic", key)
		}
	}
}
