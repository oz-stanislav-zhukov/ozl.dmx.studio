package nativewave

import (
	"context"
	"database/sql"
	"errors"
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
// Deck Media sample. Apple Music requires an exact internal catalog match
// and matching analysis duration. A title or remote Link owner is never enough.
type LocalTrack struct {
	MediaRef     string
	TrackURI     string
	DurationMS   float64
	OwnNetworkID string
	UniversalID  string
	LibraryURI   string
}

type MatchedOverview struct {
	Saved     []Marker `json:"-"`
	artKey    []byte
	CoverJPEG []byte `json:"-"`
	TrackID   int64  `json:"-"`
	Overview
	// 0.2.12: the exact audio file proven above (same inode, size and mtime
	// as the catalog row), so the PC can draw the detailed wave from it.
	Audio AudioFile `json:"-"`
}

type AudioFile struct {
	Path    string
	Size    int64
	ModTime time.Time
}

func mountedTrackParts(track LocalTrack) ([]string, bool) {
	if !finite(track.DurationMS) || track.DurationMS <= 0 || track.DurationMS > 21_600_000 {
		return nil, false
	}
	if strings.HasPrefix(track.MediaRef, "net://") {
		parts, valid := localNetworkParts(track)
		if !valid || track.LibraryURI == "" {
			return parts, valid
		}
		pin, ok := resolveLibraryPin(track, parts)
		return pin.parts, ok
	}
	if track.UniversalID != "" || track.LibraryURI != "" || track.TrackURI == "" || track.TrackURI != track.MediaRef ||
		len(track.TrackURI) > 4096 || !utf8.ValidString(track.TrackURI) {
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
	// For an absolute native URI the catalog follows the literal USB volume,
	// not other roots such as /mnt.
	relative, ok := strings.CutPrefix(source, "/media/")
	if !ok {
		return nil, false
	}
	return checkedMediaParts(relative)
}

func checkedMediaParts(relative string) ([]string, bool) {
	if !fs.ValidPath(relative) || strings.ContainsAny(relative, "\\:") ||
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
	if appleTrack(track) {
		return true
	}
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

func readOnlyDSN(filename string) string {
	absolute := filepath.ToSlash(filename)
	if !strings.HasPrefix(absolute, "/") {
		absolute = "/" + absolute // drive-letter URI in Windows fixtures
	}
	// Keep SQLite's normal shared rollback locks. In particular, neither
	// immutable nor nolock can safely read a live Engine library.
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
		return 0, failedQuery(ctx, OutcomeTrackQuery, err)
	}
	defer rows.Close()
	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return 0, failedQuery(ctx, OutcomeTrackQuery, err)
		}
		return 0, fail(OutcomeTrackMissing)
	}
	var id int64
	if err := rows.Scan(&id); err != nil || id <= 0 {
		return 0, failedQuery(ctx, OutcomeTrackQuery, err)
	}
	if rows.Next() {
		return 0, fail(OutcomeTrackDuplicate)
	}
	if err := rows.Err(); err != nil {
		return 0, failedQuery(ctx, OutcomeTrackQuery, err)
	}
	return id, nil
}

func catalogOverview(ctx context.Context, name, relative string, checkJournal func() error, pins ...libraryPin) (MatchedOverview, error) {
	if err := checkJournal(); err != nil {
		return MatchedOverview{}, err
	}
	db, err := sql.Open("sqlite", readOnlyDSN(name))
	if err != nil {
		return MatchedOverview{}, failedQuery(ctx, OutcomeCatalogConnection, err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return MatchedOverview{}, failedQuery(ctx, OutcomeCatalogConnection, err)
	}
	defer tx.Rollback()
	id, err := uniqueTrackID(ctx, tx, relative)
	// On a successful SELECT the ordinary read transaction now holds a
	// shared SQLite lock. Recheck the same inactive journal under it.
	if checkErr := checkJournal(); checkErr != nil {
		return MatchedOverview{}, checkErr
	}
	if err != nil {
		return MatchedOverview{}, err
	}
	if len(pins) > 0 {
		if len(pins) != 1 || id != pins[0].trackID || !libraryIdentityMatches(ctx, tx, pins[0].uuid) {
			return MatchedOverview{}, fail(OutcomeLibraryIdentity)
		}
	}
	var key []byte
	// Older libraries may have analysis without an artwork table.
	_ = tx.QueryRowContext(ctx, "SELECT substr(a.hash,1,2049) FROM Track t JOIN AlbumArt a ON a.id=t.albumArtId WHERE t.id=?", id).Scan(&key)
	rows, err := tx.QueryContext(ctx, "SELECT substr(trackData,1,4097), substr(overviewWaveFormData,1,8388609), "+
		"typeof(trackData), typeof(overviewWaveFormData) FROM PerformanceData WHERE trackId = ? LIMIT 2", id)
	if err != nil {
		return MatchedOverview{}, failedQuery(ctx, OutcomePerformanceQuery, err)
	}
	defer rows.Close()
	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return MatchedOverview{}, failedQuery(ctx, OutcomePerformanceQuery, err)
		}
		return MatchedOverview{artKey: key}, fail(OutcomePerformanceMissing)
	}
	var track, overview []byte
	var trackType, overviewType string
	if err := rows.Scan(&track, &overview, &trackType, &overviewType); err != nil {
		return MatchedOverview{}, failedQuery(ctx, OutcomePerformanceQuery, err)
	}
	if rows.Next() {
		return MatchedOverview{}, fail(OutcomePerformanceDuplicate)
	}
	if err := rows.Err(); err != nil {
		return MatchedOverview{}, failedQuery(ctx, OutcomePerformanceQuery, err)
	}
	if trackType != "blob" || overviewType != "blob" || len(track) == 0 || len(overview) == 0 {
		return MatchedOverview{artKey: key}, fail(OutcomePerformanceType)
	}
	if err := checkJournal(); err != nil {
		return MatchedOverview{}, err
	}
	decoded, err := DecodeOverview(track, overview)
	if err != nil {
		return MatchedOverview{}, err
	}
	var cues, loops []byte
	_ = tx.QueryRowContext(ctx, "SELECT substr(quickCues,1,8192),substr(loops,1,8192) FROM PerformanceData WHERE trackId=?", id).Scan(&cues, &loops)
	return MatchedOverview{TrackID: id, Overview: decoded, artKey: key, Saved: markers(decoded, cues, loops)}, nil
}

// ReadLocal resolves one owned mount and exact catalog row without scanning,
// reading audio contents, or matching display metadata. The caller must
// still revalidate the deck generation and freshness before publishing.
func ReadLocal(ctx context.Context, mediaRoot string, track LocalTrack) (MatchedOverview, error) {
	if appleTrack(track) {
		return readApple(ctx, mediaRoot, track)
	}
	return readLocal(ctx, mediaRoot, track, readMountedVolume)
}

type checkVolume func(string, fs.FileInfo, ...string) (mountProof, error)

func readLocal(ctx context.Context, mediaRoot string, track LocalTrack, verifyVolume checkVolume) (MatchedOverview, error) {
	parts, ok := mountedTrackParts(track)
	if !ok {
		return MatchedOverview{}, fail(OutcomeIneligible)
	}
	if !filepath.IsAbs(mediaRoot) {
		return MatchedOverview{}, fail(OutcomeMediaRoot)
	}
	ctx, cancel := context.WithTimeout(ctx, 350*time.Millisecond)
	defer cancel()
	base, err := filepath.EvalSymlinks(mediaRoot)
	if err != nil {
		return MatchedOverview{}, fail(OutcomeMediaRoot)
	}
	root, err := os.OpenRoot(base)
	if err != nil {
		return MatchedOverview{}, fail(OutcomeMediaRoot)
	}
	defer root.Close()
	net := strings.HasPrefix(track.MediaRef, "net://")
	volumeInfo, err := root.Lstat(parts[0])
	if net && errors.Is(err, fs.ErrNotExist) {
		// Engine's volume label differs from the Linux mount name: accept only
		// a unique mount proven by the exact file and its own catalog.
		if alt, info, ok := resolveRenamedVolume(root, base, parts, verifyVolume); ok {
			parts, volumeInfo, err = alt, info, nil
		}
	}
	if err != nil || !volumeInfo.IsDir() || volumeInfo.Mode()&os.ModeSymlink != 0 {
		// Additional mount classification is observation only: NEVER use its
		// case/suffix/UUID hints to choose a file or query a different catalog.
		return MatchedOverview{}, volumeFailureFor(base, parts, net, volumeInfo, err)
	}
	var proof mountProof
	volumePath := filepath.Join(base, parts[0])
	dbParts := append([]string{parts[0]}, strings.Split(catalogPath, "/")...)
	dbPath := filepath.Join(base, filepath.Join(dbParts...))
	if net {
		// TrackNetworkPath names a volume, not a directory to search. Only
		// an actual current local media mount with this exact name qualifies.
		if verifyVolume == nil {
			return MatchedOverview{}, fail(OutcomeMountTable)
		}
		proof, err = verifyVolume(volumePath, volumeInfo,
			filepath.Join(base, filepath.Join(parts...)), dbPath, dbPath+"-wal", dbPath+"-shm", dbPath+"-journal")
		if err != nil {
			return MatchedOverview{}, err
		}
		if proof.id == 0 {
			return MatchedOverview{}, fail(OutcomeMountMissing)
		}
	}
	audioInfo, err := containedInfo(root, parts, false)
	if err != nil {
		return MatchedOverview{}, fail(OutcomeTrackFile)
	}
	catalogInfo, err := containedInfo(root, dbParts, false)
	if err != nil {
		return MatchedOverview{}, fail(OutcomeCatalogFile)
	}
	guard, err := preflightCatalog(root, dbParts, catalogInfo)
	if err != nil {
		return MatchedOverview{}, err
	}

	// The catalog path is relative to "Engine Library" by design; a
	// leading "../" in this bound SQL parameter never becomes an OS path.
	library := filepath.Join(base, parts[0], "Engine Library")
	relative, err := filepath.Rel(library, filepath.Join(base, filepath.Join(parts...)))
	if err != nil {
		return MatchedOverview{}, fail(OutcomeTrackQuery)
	}
	var pins []libraryPin
	if track.LibraryURI != "" {
		netParts, valid := localNetworkParts(track)
		if !valid {
			return MatchedOverview{}, fail(OutcomeIneligible)
		}
		pin, valid := resolveLibraryPin(track, netParts)
		if !valid {
			return MatchedOverview{}, fail(OutcomeIneligible)
		}
		pins = []libraryPin{pin}
	}
	result, err := catalogOverview(ctx, dbPath, filepath.ToSlash(relative), func() error { return guard.verify(root) }, pins...)
	if ctx.Err() != nil {
		return MatchedOverview{}, fail(OutcomeDeadline)
	}
	if err != nil {
		return MatchedOverview{}, err
	}
	if math.Abs(result.DurationMS()-track.DurationMS) > 250 {
		return MatchedOverview{}, fail(OutcomeDuration)
	}

	// Reject USB eject/replug, a replaced catalog inode, or changed audio
	// metadata rather than associating a result with the wrong track.
	recheck, err := os.OpenRoot(base)
	if err != nil {
		return MatchedOverview{}, fail(OutcomeIdentityChanged)
	}
	defer recheck.Close()
	newVolume, volumeErr := containedInfo(recheck, parts[:1], true)
	newDB, dbErr := containedInfo(recheck, dbParts, false)
	newAudio, audioErr := containedInfo(recheck, parts, false)
	if volumeErr != nil || dbErr != nil || audioErr != nil ||
		!os.SameFile(volumeInfo, newVolume) || !os.SameFile(catalogInfo, newDB) ||
		!os.SameFile(audioInfo, newAudio) || audioInfo.Size() != newAudio.Size() ||
		!audioInfo.ModTime().Equal(newAudio.ModTime()) {
		return MatchedOverview{}, fail(OutcomeIdentityChanged)
	}
	if net {
		nowProof, err := verifyVolume(volumePath, newVolume,
			filepath.Join(base, filepath.Join(parts...)), dbPath, dbPath+"-wal", dbPath+"-shm", dbPath+"-journal")
		if err != nil || nowProof != proof {
			return MatchedOverview{}, fail(OutcomeIdentityChanged)
		}
	}
	if err := guard.verify(recheck); err != nil {
		return MatchedOverview{}, err
	}
	if ctx.Err() != nil {
		return MatchedOverview{}, fail(OutcomeDeadline)
	}
	result.CoverJPEG = cachedCover(recheck, parts[0], result.artKey, false)
	result.Audio = AudioFile{Path: filepath.Join(base, filepath.Join(parts...)), Size: newAudio.Size(), ModTime: newAudio.ModTime()}
	return result, nil
}
