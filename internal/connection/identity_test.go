package connection

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestIdentityUsesOnlySyncedFiles(t *testing.T) {
	directory := t.TempDir()
	m := &Manager{path: filepath.Join(directory, "connection.json")}
	if got := m.identity(); len(got) != 0 {
		t.Fatalf("no synced files, got %v", got)
	}
	for _, name := range []string{"numark_ssh_key", "numark_known_hosts"} {
		if err := os.WriteFile(filepath.Join(directory, name), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	got := strings.Join(m.identity(), " ")
	if !strings.HasPrefix(got, "-i "+filepath.Join(directory, "numark_ssh_key")) || !strings.Contains(got, "~/.ssh/known_hosts \"") {
		t.Fatal(got)
	}
}
