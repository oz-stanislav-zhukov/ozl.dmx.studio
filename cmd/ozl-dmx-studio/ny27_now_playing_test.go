package main

import (
	"bytes"
	"os"
	"runtime"
	"strings"
	"testing"

	"ozl.dmx.studio/internal/ny27nowplaying"
)

func TestNY27PublisherIsProvisionedButNeverOptedInByEnvironment(t *testing.T) {
	for _, tc := range []struct {
		name, enabled, token string
		configured           bool
	}{
		{"token-only", "", strings.Repeat("u", 43), true},
		{"legacy-flag", "1", strings.Repeat("u", 43), true},
		{"legacy-flag-no-credential", "1", "", false},
		{"invalid-token", "0", "not-the-publisher-key", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(ny27nowplaying.EnabledEnv, tc.enabled)
			t.Setenv(ny27nowplaying.TokenEnv, tc.token)
			p := takeNY27NowPlaying()
			if (p != nil) != (tc.configured && runtime.GOOS == "windows") {
				t.Fatal("incorrect provisioning selection")
			}
			if _, ok := os.LookupEnv(ny27nowplaying.TokenEnv); ok {
				t.Fatal("token remains available for child processes")
			}
			if _, ok := os.LookupEnv(ny27nowplaying.EnabledEnv); ok {
				t.Fatal("obsolete flag leaked to child processes")
			}
			if c := ny27nowplaying.NewController(t.TempDir(), p, nil); c.Report().Enabled {
				t.Fatal("environment cannot override the saved local preference")
			}
		})
	}
}

func TestNY27DesktopPipeHasOnlyTwoValidatedMessages(t *testing.T) {
	ctx := ny27nowplaying.NewController(t.TempDir(), nil, nil)
	const prefix = nowPlayingPipePrefix
	var out bytes.Buffer
	serveNY27DesktopPipe(strings.NewReader(
		"ignore me\n"+
			strings.Repeat("x", 520)+prefix+"{\"id\":1,\"op\":\"set\",\"enabled\":true}\n"+
			prefix+"{\"id\":2,\"op\":\"set\",\"enabled\":true,\"token\":\"unexpected\"}\n"+
			prefix+"{\"id\":3,\"op\":\"get\"}\n"+
			prefix+"{\"id\":4,\"op\":\"set\",\"enabled\":true}\n"+
			prefix+"{\"id\":5,\"op\":\"set\",\"enabled\":false}\n"), &out, ctx)
	x := out.String()
	if strings.Count(x, prefix) != 3 || strings.Contains(x, "\"id\":1") || strings.Contains(x, "\"id\":2") ||
		!strings.Contains(x, "\"id\":3,\"accepted\":true") || !strings.Contains(x, "\"id\":4,\"accepted\":false") ||
		!strings.Contains(x, "\"id\":5,\"accepted\":true") || strings.Contains(x, "token") || ctx.Report().Enabled {
		t.Fatalf("unexpected private pipe response: %s", x)
	}
}
