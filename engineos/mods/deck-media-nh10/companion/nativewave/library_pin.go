package nativewave

import (
	"context"
	"database/sql"
	"net/url"
	"path"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Source contract: EngineX v5.4.0.3-r4 tools/ui-mod/build_packs.py scReParse.
// The library slot is never inferred. A distinct same-deck universal ID plus
// the collection resolver's actual file URL are required on the private wire.
const libraryStride = int64(1 << 48)
const maxSafeUID = int64(1<<53 - 1)

type libraryPin struct {
	parts   []string
	uuid    string
	trackID int64
}

func decimal(s string) (int64, bool) {
	if s == "" || len(s) > 16 || s[0] < '1' || s[0] > '9' {
		return 0, false
	}
	for i := 1; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return 0, false
		}
	}
	n, e := strconv.ParseInt(s, 10, 64)
	return n, e == nil
}

func asRemovableID(s string) (int64, bool) {
	n, ok := decimal(s)
	return n, ok && n >= libraryStride && n <= maxSafeUID && n%libraryStride != 0
}

// Only the modern 5.4 device layout. Do not accept a database URL, /data,
// query aliases, fragment contents, a second member of a URI list or an
// escaped path component separator. No normalization of filesystem spelling.
func resolveLibraryPin(track LocalTrack, netParts []string) (libraryPin, bool) {
	var no libraryPin
	uid, ok := asRemovableID(track.UniversalID)
	raw := track.LibraryURI
	if !ok || len(netParts) < 2 || len(raw) == 0 || len(raw) > 2700 ||
		!utf8.ValidString(raw) || strings.ContainsFunc(raw, unicode.IsControl) {
		return no, false
	}
	raw, ok = strings.CutPrefix(raw, "file:///media/")
	if !ok {
		return no, false
	}
	encoded, query, ok := strings.Cut(raw, "?databaseUuid=")
	if !ok || strings.ContainsAny(encoded, "?#\\") {
		return no, false
	}
	lib, fields, ok := strings.Cut(query, "&trackId=")
	if !ok || len(lib) != 36 || linkID(lib) == "" {
		return no, false
	}
	fields, ok = strings.CutSuffix(fields, "&uri=#")
	if !ok {
		return no, false
	}
	idText, repeated, ok := strings.Cut(fields, "%20")
	if !ok || len(repeated) != 36 || !strings.EqualFold(lib, repeated) {
		return no, false
	}
	tid, ok := decimal(idText)
	if !ok || uid%libraryStride != tid {
		return no, false
	}
	lower := strings.ToLower(encoded)
	if strings.Contains(lower, "%2f") || strings.Contains(lower, "%5c") {
		return no, false
	}
	native, e := url.PathUnescape(encoded)
	if e != nil || !utf8.ValidString(native) || strings.ContainsAny(native, "%?#") {
		return no, false
	}
	parts, valid := checkedMediaParts(native)
	if !valid || len(parts) < 2 || path.Clean(native) != native ||
		strings.Join(parts[1:], "/") != strings.Join(netParts[1:], "/") {
		return no, false
	}
	return libraryPin{parts: parts, uuid: strings.ToLower(lib), trackID: tid}, true
}

// LibraryPinStatus projects capability only. No raw ID, URI, volume, filename or
// library UUID is included on either HTTP status surface.
func LibraryPinStatus(track LocalTrack) (hasUID, returned, pinned bool) {
	parts, ok := localNetworkParts(track)
	if !ok {
		return false, false, false
	}
	_, hasUID = asRemovableID(track.UniversalID)
	returned = track.LibraryURI != ""
	_, pinned = resolveLibraryPin(track, parts)
	return
}

// Revalidate the library UUID AND the unique path row's ID under the same
// normal SQLite read transaction before accessing any analysis blobs.
func libraryIdentityMatches(ctx context.Context, tx *sql.Tx, expected string) bool {
	rows, e := tx.QueryContext(ctx, "SELECT substr(uuid,1,64), typeof(uuid) FROM Information LIMIT 2")
	if e != nil {
		return false
	}
	defer rows.Close()
	var raw, typ string
	if !rows.Next() || rows.Scan(&raw, &typ) != nil || typ != "text" || len(raw) != 36 ||
		linkID(raw) != expected {
		return false
	}
	return !rows.Next() && rows.Err() == nil
}
