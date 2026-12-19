package ny27nowplaying

// PublicText is the check every song name passes before it leaves the
// computer: file paths, links and control characters become an empty string.
func PublicText(s string, maxRunes int) string { return publicText(s, maxRunes) }
