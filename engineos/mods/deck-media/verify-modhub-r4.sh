#!/bin/sh
# Run EngineX's unmodified Mod Hub install path on the shipped archives, locally on Linux/WSL.
set -eu
if [ "$#" -ne 1 ]; then
    echo "usage: sh verify-modhub-r4.sh <local clone of EngineX-OS at tag v5.4.0.3-r4>" >&2
    exit 2
fi

upstream=$(cd -- "$1" && pwd)
here=$(cd -- "$(dirname -- "$0")" && pwd)
pin=2f03c2974b0699e322ea457641e90caef504916a
tag=$(git -c safe.directory="$upstream" -C "$upstream" rev-parse 'refs/tags/v5.4.0.3-r4^{commit}')
if [ "$tag" != "$pin" ]; then
    echo "Unexpected EngineX r4 commit: $tag" >&2
    exit 1
fi

scratch=$(mktemp -d /tmp/ozl-modhub-r4.XXXXXXXX)
case "$scratch" in
    /tmp/ozl-modhub-r4.????????) trap 'rm -r -- "$scratch"' EXIT ;;
    *) exit 1 ;;
esac
# Read only the pinned blobs used by this test, even with a partial/sparse clone.
git -c safe.directory="$upstream" -C "$upstream" ls-tree -r --name-only "$pin" \
    go.mod go.sum pkg/mods internal/installer/proto > "$scratch/sources"
while IFS= read -r path; do
    mkdir -p -- "$scratch/$(dirname -- "$path")"
    GIT_NO_LAZY_FETCH=1 git -c safe.directory="$upstream" -C "$upstream" cat-file blob \
        "$pin:$path" > "$scratch/$path"
done < "$scratch/sources"

cat > "$scratch/pkg/mods/deck_media_local_test.go" <<'GOFILE'
package mods

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDeckMediaR4Archives(t *testing.T) {
	root := t.TempDir()
	m := NewManager(filepath.Join(root, "media"), filepath.Join(root, "ui"))
	// Only the board identity is a fixture. InstallArchive and all validation stay unchanged.
	m.host = func() modHost { return modHost{version: "5.4.0", board: "nh10"} }

	install := func(version string) (*Mod, error) {
		t.Helper()
		f, err := os.Open(filepath.Join(os.Getenv("DECK_MEDIA_DIST"), "deck-media-"+version+".tar.gz"))
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		return m.InstallArchive(f)
	}

	initial, err := install("0.1.3")
	if err != nil || initial == nil || !initial.Valid || initial.Enabled {
		t.Fatalf("fixture 0.1.3 must start out installed but off: %v, %+v", err, initial)
	}
	if err := m.QuarantineAll(); err != nil {
		t.Fatal(err)
	}
	if !m.IsSafeModeQuarantined() {
		t.Fatal("fixture must simulate the quarantined state")
	}

	_, err = install("0.2.0")
	want := "QML source file \"ArtistSong.qml\" has invalid syntax: mismatched closing brace '}': expected match for '('"
	if err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("before: wanted the exact Mod Hub r4 rejection, got %v", err)
	}
	t.Logf("before: 0.2.0 rejected: %v", err)
	installed, err := m.Discover()
	if err != nil || len(installed) != 1 || installed[0].Version != "0.1.3" || installed[0].Enabled {
		t.Fatalf("failed archive must leave previous disabled version intact: %v, %+v", err, installed)
	}

	fixed, err := install("0.2.1")
	if err != nil || fixed == nil || !fixed.Valid || fixed.Version != "0.2.1" || fixed.Enabled || m.IsModEnabled("deck-media") || !m.IsSafeModeQuarantined() {
		t.Fatalf("after: wanted valid 0.2.1, disabled with quarantine preserved: %v, %+v", err, fixed)
	}
	leaf := filepath.Join(root, "ui", "mods-overlay", fixed.QMLFiles["ArtistSong.qml"])
	if _, err := os.Stat(leaf); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("disabled installation unexpectedly applied an overlay (stat error: %v)", err)
	}
	t.Log("after: 0.2.1 installed and discovered valid, still disabled, quarantine unchanged, no active overlay")
	for _, version := range []string{"0.2.2", "0.2.1"} {
		if version == "0.2.1" {
			if _, err := install(version); err == nil || err.Error() != "mod ID already installed" {
				t.Fatalf("r4 must reject a downgrade in place; got %v", err)
			}
			t.Log("offline: direct downgrade rejected, as expected")
			if err := m.UninstallMod("deck-media"); err != nil {
				t.Fatalf("remove only the disabled candidate before restoring: %v", err)
			}
		}
		candidate, err := install(version)
		if err != nil || candidate == nil || !candidate.Valid || candidate.Version != version || candidate.Enabled ||
			m.IsModEnabled("deck-media") || !m.IsSafeModeQuarantined() || candidate.QMLFiles["ArtistSong.qml"] != fixed.QMLFiles["ArtistSong.qml"] {
			t.Fatalf("wanted %s valid and disabled with the same single leaf: %v, %+v", version, err, candidate)
		}
		mods, err := m.Discover()
		if err != nil || len(mods) != 1 || mods[0].Version != version || mods[0].Enabled {
			t.Fatalf("unexpected discovery after installing %s: %v, %+v", version, err, mods)
		}
		if _, err := os.Stat(leaf); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("%s applied an overlay while disabled: %v", version, err)
		}
		t.Logf("offline: exact %s archive accepted; remains disabled and quarantined; no active overlay", version)
	}
}
GOFILE

cd "$scratch"
DECK_MEDIA_DIST="$here/dist" GOTOOLCHAIN=local GOWORK=off GOPROXY=off GOSUMDB=off \
    go test ./pkg/mods -v -count=1 -run '^TestDeckMediaR4Archives$'
