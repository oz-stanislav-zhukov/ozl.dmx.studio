package nativewave

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io"
	"io/fs"
	"math"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	_ "modernc.org/sqlite"
)

const catalogPath = "Engine Library/Database2/m.db"

var ErrUnavailable = errors.New("no saved Engine overview for the exact local track")

// LocalTrack carries only the already-observed private identity from a current
// Deck Media sample. A title, streaming URI, or peer path is not enough.
type LocalTrack struct {
	MediaRef   string
	TrackURI   string
	DurationMS float64
}

type MatchedOverview struct {
	TrackID int64 `json:"-"`
	Overview
}

func mountedTrackParts(track LocalTrack) ([]string, bool) {
	if track.TrackURI == "" || track.TrackURI != track.MediaRef ||
		len(track.TrackURI) > 4096 || !utf8.ValidString(track.TrackURI) ||
		!finite(track.DurationMS) || track.DurationMS <= 0 || track.DurationMS > 21_600_000 {
		return nil, false
	}
	source := track.TrackURI
	if strings.HasPrefix(source, "file://") {
		if strings.Contains(source, "#") {
			return nil, false
		}
		u, err := url.Parse(source)
		if err != nil || u.Scheme != "file" || u.Host != "" || u.User != nil ||
			u.Opaque != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
			return nil, false
		}
		esc := strings.ToLower(u.EscapedPath())
		if strings.Contains(esc, "%2f") || strings.Contains(esc, "%5c") {
			return nil, false
		}
		source = u.Path
	}
	// Database layout is verified for Engine's /media/<volume>. Other roots
	// and net:// paths are intentionally not guessed or searched.
	relative, ok := strings.CutPrefix(source, "/media/")
	if !ok || !fs.ValidPath(relative) || strings.ContainsAny(relative, "\\:") ||
		strings.ContainsFunc(relative, unicode.IsControl) {
		return nil, false
	}
	parts := strings.Split(relative, "/")
	if len(parts) < 2 || path.Clean(relative) != relative {
		return nil, false
	}
	switch strings.ToLower(path.Ext(relative)) {
	case ".mp3", ".flac", ".wav", ".aif", ".aiff", ".m4a", ".mp4", ".aac", ".ogg", ".alac":
		return parts, true
	default:
		return nil, false
	}
}

// Eligible checks syntax and identity without filesystem I/O.
func Eligible(track LocalTrack) bool {
	_, valid := mountedTrackParts(track)
	return valid
}

func containedInfo(root *os.Root, parts []string, directory bool) (fs.FileInfo, error) {
	var info fs.FileInfo
	for i := range parts {
		var err error
		info, err = root.Lstat(filepath.Join(parts[:i+1]...))
		if err != nil {
			return nil, err
		}
		dir := i < len(parts)-1 || directory
		if info.Mode()&os.ModeSymlink != 0 || dir && !info.IsDir() ||
			!dir && (!info.Mode().IsRegular() || info.Size() <= 0) {
			return nil, ErrUnavailable
		}
	}
	return info, nil
}

func canOpenReadOnly(root *os.Root, parts []string) bool {
	file, err := root.Open(filepath.Join(parts...))
	if err != nil {
		return false
	}
	defer file.Close()
	var hdr [100]byte
	if _, err := io.ReadFull(file, hdr[:]); err != nil || !bytes.Equal(hdr[:16], []byte("SQLite format 3\x00")) {
		return false
	}
	if hdr[18] == 1 && hdr[19] == 1 {
		// A hot rollback journal requires recovery; leave it to Engine.
		_, err := root.Lstat(filepath.Join(parts...) + "-journal")
		return errors.Is(err, fs.ErrNotExist)
	}
	if hdr[18] != 2 || hdr[19] != 2 {
		return false
	}
	// SQLite read-only WAL mode must not create its own sidecars on the
	// mounted library. Use it only while Engine's pair is already present.
	for _, ext := range []string{"-wal", "-shm"} {
		suffix := append([]string(nil), parts...)
		suffix[len(suffix)-1] += ext
		if _, err := containedInfo(root, suffix, false); err != nil {
			return false
		}
	}
	return true
}

func readOnlyDSN(filename string) string {
	absolute := filepath.ToSlash(filename)
	if !strings.HasPrefix(absolute, "/") {
		absolute = "/" + absolute // drive-letter URI in Windows fixtures
	}
	opts := url.Values{
		"mode": {"ro"}, "cache": {"private"},
		"_pragma": {"query_only(1)", "trusted_schema(0)", "busy_timeout(70)"},
	}
	return (&url.URL{Scheme: "file", Path: absolute, RawQuery: opts.Encode()}).String()
}

func uniqueTrackID(ctx context.Context, tx *sql.Tx, relative string) (int64, error) {
	// A second path is ambiguous even if only the first row was analyzed.
	rows, err := tx.QueryContext(ctx, "SELECT id FROM Track WHERE path COLLATE BINARY = ? LIMIT 2", relative)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	var id int64
	if !rows.Next() || rows.Scan(&id) != nil || id <= 0 || rows.Next() || rows.Err() != nil {
		return 0, ErrUnavailable
	}
	return id, nil
}

func catalogOverview(ctx context.Context, name, relative string) (MatchedOverview, error) {
	db, err := sql.Open("sqlite", readOnlyDSN(name))
	if err != nil {
		return MatchedOverview{}, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return MatchedOverview{}, err
	}
	defer tx.Rollback()
	id, err := uniqueTrackID(ctx, tx, relative)
	if err != nil {
		return MatchedOverview{}, err
	}
	rows, err := tx.QueryContext(ctx, "SELECT substr(trackData,1,4097), substr(overviewWaveFormData,1,8388609), "+
		"typeof(trackData), typeof(overviewWaveFormData) FROM PerformanceData WHERE trackId = ? LIMIT 2", id)
	if err != nil {
		return MatchedOverview{}, err
	}
	defer rows.Close()
	var track, overview []byte
	var trackType, overviewType string
	if !rows.Next() || rows.Scan(&track, &overview, &trackType, &overviewType) != nil ||
		trackType != "blob" || overviewType != "blob" || rows.Next() || rows.Err() != nil {
		return MatchedOverview{}, ErrUnavailable
	}
	decoded, err := DecodeOverview(track, overview)
	if err != nil {
		return MatchedOverview{}, err
	}
	return MatchedOverview{TrackID: id, Overview: decoded}, nil
}

// ReadLocal resolves one owned mount and exact catalog row without scanning,
// reading audio contents, or matching display metadata. The caller must
// still revalidate the deck generation and freshness before publishing.
func ReadLocal(ctx context.Context, mediaRoot string, track LocalTrack) (MatchedOverview, error) {
	parts, ok := mountedTrackParts(track)
	if !ok || !filepath.IsAbs(mediaRoot) {
		return MatchedOverview{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, 350*time.Millisecond)
	defer cancel()
	base, err := filepath.EvalSymlinks(mediaRoot)
	if err != nil {
		return MatchedOverview{}, ErrUnavailable
	}
	root, err := os.OpenRoot(base)
	if err != nil {
		return MatchedOverview{}, ErrUnavailable
	}
	defer root.Close()
	audioInfo, err := containedInfo(root, parts, false)
	if err != nil {
		return MatchedOverview{}, ErrUnavailable
	}
	volumeInfo, err := containedInfo(root, parts[:1], true)
	if err != nil {
		return MatchedOverview{}, ErrUnavailable
	}
	dbParts := append([]string{parts[0]}, strings.Split(catalogPath, "/")...)
	catalogInfo, err := containedInfo(root, dbParts, false)
	if err != nil || !canOpenReadOnly(root, dbParts) {
		return MatchedOverview{}, ErrUnavailable
	}

	// The catalog path is relative to "Engine Library" by design; a
	// leading "../" in this bound SQL parameter never becomes an OS path.
	dbPath := filepath.Join(base, filepath.Join(dbParts...))
	library := filepath.Join(base, parts[0], "Engine Library")
	relative, err := filepath.Rel(library, filepath.Join(base, filepath.Join(parts...)))
	if err != nil {
		return MatchedOverview{}, ErrUnavailable
	}
	result, err := catalogOverview(ctx, dbPath, filepath.ToSlash(relative))
	if err != nil || ctx.Err() != nil || math.Abs(result.DurationMS()-track.DurationMS) > 250 {
		return MatchedOverview{}, ErrUnavailable
	}

	// Reject USB eject/replug, a replaced catalog inode, or changed audio
	// metadata rather than associating a result with the wrong track.
	recheck, err := os.OpenRoot(base)
	if err != nil {
		return MatchedOverview{}, ErrUnavailable
	}
	defer recheck.Close()
	newVolume, volumeErr := containedInfo(recheck, parts[:1], true)
	newDB, dbErr := containedInfo(recheck, dbParts, false)
	newAudio, audioErr := containedInfo(recheck, parts, false)
	if volumeErr != nil || dbErr != nil || audioErr != nil ||
		!os.SameFile(volumeInfo, newVolume) || !os.SameFile(catalogInfo, newDB) ||
		!os.SameFile(audioInfo, newAudio) || audioInfo.Size() != newAudio.Size() ||
		!audioInfo.ModTime().Equal(newAudio.ModTime()) {
		return MatchedOverview{}, ErrUnavailable
	}
	return result, nil
}
