package nativewave

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// maxMediaMounts bounds the directories looked at under the media root.
const maxMediaMounts = 32

// resolveRenamedVolume handles a Link (net://) reference whose volume name is
// Engine's own label for the drive, while Linux mounted the same drive under
// another name. Owner case (2026-12-19): an unlabeled exFAT SD card that
// Engine names with a label containing a space, mounted as /media/<UUID>.
//
// It never guesses from the name. A candidate must be a real current mount
// directly under the media root (same mount proof as the literal path) that
// holds BOTH the exact relative audio file and an Engine catalog. Exactly one
// such candidate is accepted; zero or several leave the overview unavailable.
// The caller then still requires the catalog's unique Track.path row, the
// track duration within 250 ms and the unchanged-inode rechecks, so the
// result can only be this deck's track from this drive's own analysis.
func resolveRenamedVolume(root *os.Root, base string, parts []string, verify checkVolume) ([]string, fs.FileInfo, bool) {
	if len(parts) < 2 || verify == nil {
		return nil, nil, false
	}
	dir, err := os.Open(base)
	if err != nil {
		return nil, nil, false
	}
	entries, err := dir.ReadDir(maxMediaMounts + 1)
	dir.Close()
	if err != nil && len(entries) == 0 || len(entries) > maxMediaMounts {
		return nil, nil, false
	}
	var match []string
	var matchInfo fs.FileInfo
	for _, entry := range entries {
		name := entry.Name()
		if name == parts[0] || strings.HasPrefix(name, ".") || !entry.IsDir() {
			continue
		}
		info, err := root.Lstat(name)
		if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			continue
		}
		candidate := append([]string{name}, parts[1:]...)
		dbParts := append([]string{name}, strings.Split(catalogPath, "/")...)
		if _, err := containedInfo(root, candidate, false); err != nil {
			continue
		}
		if _, err := containedInfo(root, dbParts, false); err != nil {
			continue
		}
		dbPath := filepath.Join(base, filepath.Join(dbParts...))
		proof, err := verify(filepath.Join(base, name), info,
			filepath.Join(base, filepath.Join(candidate...)), dbPath, dbPath+"-wal", dbPath+"-shm", dbPath+"-journal")
		if err != nil || proof.id == 0 {
			continue
		}
		match = append(match, name)
		matchInfo = info
	}
	if len(match) != 1 {
		return nil, nil, false
	}
	return append([]string{match[0]}, parts[1:]...), matchInfo, true
}
