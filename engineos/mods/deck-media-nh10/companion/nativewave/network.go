package nativewave

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// linkID follows the canonical UUID form documented by EngineX r4. QML
// sometimes supplies upper case or one surrounding pair of braces. No
// identifier shortening, guessed UUID, URL host aliases or port is accepted.
func linkID(raw string) string {
	if len(raw) == 38 && raw[0] == '{' && raw[37] == '}' {
		raw = raw[1:37]
	}
	if len(raw) != 36 || raw == "00000000-0000-0000-0000-000000000000" {
		return ""
	}
	for i := 0; i < len(raw); i++ {
		c := raw[i]
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return ""
			}
		default:
			if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
				return ""
			}
		}
	}
	return strings.ToLower(raw)
}

func networkRelative(track LocalTrack) (string, bool) {
	ref, ok := strings.CutPrefix(track.MediaRef, "net://")
	if !ok || len(track.MediaRef) > 4096 || !utf8.ValidString(ref) {
		return "", false
	}
	authority, relative, ok := strings.Cut(ref, "/")
	owner := linkID(track.OwnNetworkID)
	if !ok || owner == "" || linkID(authority) != owner {
		return "", false
	}
	return relative, true
}

// SameNetworkOwner is a device-local diagnostic of authority equality only;
// it says nothing about a volume or a matched database row.
func SameNetworkOwner(track LocalTrack) bool {
	_, ok := networkRelative(track)
	return ok
}

// NetworkPercentForm describes spelling only on private diagnostics. A hex
// triplet is not proof that the sender meant an escape rather than literal
// filename characters, and this candidate never decodes such Link paths.
func NetworkPercentForm(ref string) (hasPercent, hasEscape bool) {
	rest, net := strings.CutPrefix(ref, "net://")
	_, path, ok := strings.Cut(rest, "/")
	if !net || !ok {
		return false, false
	}
	isHex := func(b byte) bool { return b >= '0' && b <= '9' || b >= 'A' && b <= 'F' || b >= 'a' && b <= 'f' }
	for i := range len(path) {
		if path[i] != '%' {
			continue
		}
		hasPercent = true
		if i+2 < len(path) && isHex(path[i+1]) && isHex(path[i+2]) {
			return true, true
		}
	}
	return hasPercent, false
}

func localNetworkParts(track LocalTrack) ([]string, bool) {
	relative, ok := networkRelative(track)
	// This expects the current active ref to be net://. A separately
	// supplied absolute URI (even if similar) cannot be remapped silently.
	if !ok || track.TrackURI != "" || strings.ContainsAny(relative, "%?#") ||
		strings.ContainsFunc(relative, unicode.IsControl) {
		return nil, false
	}
	parts, valid := checkedMediaParts(relative)
	if !valid || strings.EqualFold(parts[0], "(Unknown)") {
		return nil, false
	}
	return parts, true
}
