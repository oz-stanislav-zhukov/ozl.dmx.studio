package nativewave

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

type catalogGuard struct {
	journalPath string
	journalInfo fs.FileInfo
}

// A missing journal and a regular zero-byte journal are both inactive.
// Never follow a symlink, read journal contents, or permit a hot candidate.
func rollbackJournalInfo(root *os.Root, path string) (fs.FileInfo, error) {
	info, err := root.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() != 0 {
		return nil, fail(OutcomeCatalogJournal)
	}
	return info, nil
}

func (g catalogGuard) verify(root *os.Root) error {
	if g.journalPath == "" {
		return nil // unchanged WAL policy; existing pair required
	}
	now, err := rollbackJournalInfo(root, g.journalPath)
	if err != nil {
		return err
	}
	if g.journalInfo == nil && now == nil {
		return nil
	}
	if g.journalInfo == nil || now == nil || !os.SameFile(g.journalInfo, now) ||
		!g.journalInfo.ModTime().Equal(now.ModTime()) {
		return fail(OutcomeCatalogJournalChanged)
	}
	return nil
}

func preflightCatalog(root *os.Root, parts []string, expected fs.FileInfo) (catalogGuard, error) {
	name := filepath.Join(parts...)
	file, err := root.Open(name)
	if err != nil {
		return catalogGuard{}, fail(OutcomeCatalogHeader)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || !os.SameFile(expected, info) {
		return catalogGuard{}, fail(OutcomeIdentityChanged)
	}
	var hdr [100]byte
	if _, err := io.ReadFull(file, hdr[:]); err != nil || !bytes.Equal(hdr[:16], []byte("SQLite format 3\x00")) {
		return catalogGuard{}, fail(OutcomeCatalogHeader)
	}
	if hdr[18] == 1 && hdr[19] == 1 {
		journal := name + "-journal"
		info, err := rollbackJournalInfo(root, journal)
		if err != nil {
			return catalogGuard{}, err
		}
		return catalogGuard{journalPath: journal, journalInfo: info}, nil
	}
	if hdr[18] != 2 || hdr[19] != 2 {
		return catalogGuard{}, fail(OutcomeCatalogMode)
	}
	// SQLite read-only WAL mode must not create its own sidecars on the
	// mounted library. Use it only while Engine's pair is already present.
	for _, ext := range []string{"-wal", "-shm"} {
		suffix := append([]string(nil), parts...)
		suffix[len(suffix)-1] += ext
		if _, err := containedInfo(root, suffix, false); err != nil {
			return catalogGuard{}, fail(OutcomeCatalogSidecars)
		}
	}
	return catalogGuard{}, nil
}
