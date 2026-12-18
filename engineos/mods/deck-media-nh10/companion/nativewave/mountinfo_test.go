package nativewave

import (
	"strings"
	"testing"
)

func TestOwnedMountInfoProof(t *testing.T) {
	const volume = "/media/MY USB"
	const mount = "57 24 8:1 / /media/MY\\040USB rw,nosuid shared:8 - exfat /dev/sda1 rw\n"
	const unrelated = "81 57 9:1 / /media/MY\\040USB/Other rw - ext4 /dev/foobar rw\n"
	const track = volume + "/Tracks/Beat.flac"
	const db = volume + "/Engine Library/Database2/m.db"
	for _, tc := range []struct {
		name, input string
		ok          bool
	}{
		{"exact block device", mount + unrelated, true},
		{"different case", strings.Replace(mount, "MY", "my", 1), false},
		{"same file on another name", strings.Replace(mount, "MY", "OTHER", 1), false},
		{"directory parent only", "24 1 8:1 / /media rw - ext4 /dev/sda1 rw\n", false},
		{"no fuzzy volume", strings.Replace(mount, "USB", "USB\\040(2)", 1), false},
		{"no network FS", strings.Replace(mount, "exfat /dev/sda1", "nfs 10.0.0.2:/library", 1), false},
		{"no bind of a different subtree", strings.Replace(mount, "1 / /media", "1 /subroot /media", 1), false},
		{"no stacked mounts", mount + strings.Replace(mount, "57 ", "58 ", 1), false},
		{"no hidden foreign audio mount", mount + "82 57 8:1 / /media/MY\\040USB/Tracks rw - ext4 /dev/sda1 rw\n", false},
		{"no mounted DB replacement", mount + "82 57 8:1 / /media/MY\\040USB/Engine\\040Library/Database2/m.db rw - ext4 /dev/sda1 rw\n", false},
		{"no mounted WAL replacement", mount + "82 57 8:1 / /media/MY\\040USB/Engine\\040Library/Database2/m.db-wal rw - ext4 /dev/sda1 rw\n", false},
		{"invalid escape fails shut", strings.Replace(mount, "\\040", "\\039", 1), false},
		{"scan limit", mount + strings.Repeat("oversized\n", maxMountInfo/8), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := exactMountProof(strings.NewReader(tc.input), volume, track, db, db+"-wal", db+"-shm", db+"-journal")
			if ok != tc.ok || ok && got != (mountProof{id: 57, parent: 24, major: 8, minor: 1}) {
				t.Fatalf("wrong proof: %v / %t", got, ok)
			}
		})
	}
}
