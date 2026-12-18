package nativewave

import (
	"bufio"
	"errors"
	"io"
	"io/fs"
	"path"
	"path/filepath"
	"strings"
)

// VolumeDetails is the allowlisted device-only projection of a failed literal
// mount lookup. It deliberately carries no path, label, UUID, block identifier
// or raw error. These counters cannot select a volume or publish an asset.
type VolumeDetails struct {
	Literal             string `json:"literal"`
	TokenClass          string `json:"tokenClass"`
	TokenNonASCII       bool   `json:"tokenNonASCII"`
	TokenHasSpace       bool   `json:"tokenHasSpace"`
	TokenLooksUSBSuffix bool   `json:"tokenLooksUSBSuffix"`
	TokenIsMedia        bool   `json:"tokenIsMedia"`
	MountInfoComplete   bool   `json:"mountInfoComplete"`
	DirectMounts        int    `json:"directMounts"`
	ExactMounts         int    `json:"exactMounts"`
	ExactBlockRoots     int    `json:"exactBlockRoots"`
	CaseOnlyBlockRoots  int    `json:"caseOnlyBlockRoots"`
	USBBaseBlockRoots   int    `json:"usbBaseBlockRoots"`
	NumericSuffixRoots  int    `json:"numericSuffixRoots"`
	MediaSubBlockRoots  int    `json:"mediaSubBlockRoots"`
	UUIDDiskKnown       bool   `json:"uuidDiskKnown"`
	UUIDDiskBlockRoots  int    `json:"uuidDiskBlockRoots"`
}

type volumeFailure struct{ details VolumeDetails }

func (e volumeFailure) Error() string { return string(OutcomeVolume) }
func (e volumeFailure) Unwrap() error { return fail(OutcomeVolume) }

func VolumeDetailsFor(err error) *VolumeDetails {
	var failure volumeFailure
	if errors.As(err, &failure) {
		return &failure.details
	}
	return nil
}

type blockID struct{ major, minor uint32 }

func asciiCaseEqual(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	lower := func(c byte) byte {
		if c >= 'A' && c <= 'Z' {
			return c + ('a' - 'A')
		}
		return c
	}
	for i := 0; i < len(a); i++ {
		if lower(a[i]) != lower(b[i]) {
			return false
		}
	}
	return true
}

func usbDecorationBase(token string) string {
	at := strings.LastIndex(token, " (USB ")
	if at <= 0 || !strings.HasSuffix(token, ")") {
		return ""
	}
	ordinal := token[at+6 : len(token)-1]
	if len(ordinal) < 1 || len(ordinal) > 2 || ordinal[0] < '1' || ordinal[0] > '9' {
		return ""
	}
	for _, c := range ordinal[1:] {
		if c < '0' || c > '9' {
			return ""
		}
	}
	return token[:at]
}

// volumeUUIDShape is only a diagnostic spelling for a metadata lookup in the
// udev by-uuid namespace. A compatible spelling is not Engine volume proof.
func volumeUUIDShape(token string) (name, class string) {
	if u := linkID(token); u != "" {
		return u, "uuid"
	}
	if len(token) == 9 && token[4] == '-' && token != "0000-0000" {
		for i := 0; i < len(token); i++ {
			c := token[i]
			if i != 4 && !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
				return "", "plain"
			}
		}
		return strings.ToUpper(token), "fat_serial_shape"
	}
	switch token {
	case "USB", "USB1", "USB2", "USB3", "USB4", "USB 1", "USB 2", "USB 3", "USB 4", "SD", "SD1", "SD 1":
		return "", "slot_name_shape"
	default:
		return "", "plain"
	}
}

func literalVolumeReason(info fs.FileInfo, err error) string {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "missing"
	case errors.Is(err, fs.ErrPermission):
		return "permission"
	case err != nil || info == nil:
		return "stat_unavailable"
	case info.Mode()&fs.ModeSymlink != 0:
		return "symlink"
	case !info.IsDir():
		return "not_directory"
	default:
		return "directory"
	}
}

func volumeFailureFor(mediaRoot string, parts []string, ownedNet bool, info fs.FileInfo, err error) error {
	details := VolumeDetails{Literal: literalVolumeReason(info, err)}
	if ownedNet && len(parts) >= 2 {
		token := parts[0]
		uuid, form := volumeUUIDShape(token)
		details.TokenClass = form
		details.TokenHasSpace = strings.ContainsRune(token, ' ')
		details.TokenNonASCII = strings.ContainsFunc(token, func(c rune) bool { return c >= 128 })
		suffixBase := usbDecorationBase(token)
		details.TokenLooksUSBSuffix = suffixBase != ""
		details.TokenIsMedia = token == "media"
		var embedded string
		if details.TokenIsMedia && len(parts) >= 3 {
			embedded = parts[1] // strictly diagnostic, never opened
		}
		readVolumeMountMetadata(&details, filepath.ToSlash(mediaRoot), token, suffixBase, embedded, uuid)
	}
	return volumeFailure{details}
}

func cappedCount(v *int) {
	if *v < 8 {
		(*v)++
	}
}

// summarizeVolumeMounts reads kernel meta-information only. Case/USB suffix/
// embedded /media equality are hints, NOT allowed path transforms. The result
// deliberately doesn't contain any underlying mountpoint, labels, or IDs.
func summarizeVolumeMounts(details *VolumeDetails, r io.Reader, mediaRoot, token, suffixBase, embedded string, dev blockID, known bool) {
	if !path.IsAbs(mediaRoot) || path.Clean(mediaRoot) != mediaRoot || mediaRoot == "/" {
		return
	}
	result := *details
	result.UUIDDiskKnown = known
	scanner := bufio.NewScanner(io.LimitReader(r, maxMountInfo+1))
	size := 0
	for scanner.Scan() {
		size += len(scanner.Bytes()) + 1
		if size > maxMountInfo {
			return
		}
		fi := strings.Fields(scanner.Text())
		if len(fi) < 6 {
			continue
		}
		mount, valid := mountUnescape(fi[4])
		if !valid || path.Dir(mount) != mediaRoot || path.Clean(mount) != mount {
			continue
		}
		label := path.Base(mount)
		cappedCount(&result.DirectMounts)
		if label == token {
			cappedCount(&result.ExactMounts)
		}
		if fi[3] != "/" {
			continue
		}
		i := 6
		for i < len(fi) && fi[i] != "-" {
			i++
		}
		if i+3 >= len(fi) {
			continue
		}
		source, ok := mountUnescape(fi[i+2])
		if !ok || !strings.HasPrefix(source, "/dev/") || path.Clean(source) != source {
			continue
		}
		majorText, minorText, ok := strings.Cut(fi[2], ":")
		major, okMajor := uint32Field(majorText)
		minor, okMinor := uint32Field(minorText)
		if !ok || !okMajor || !okMinor {
			continue
		}
		if label == token {
			cappedCount(&result.ExactBlockRoots)
		} else if asciiCaseEqual(label, token) {
			cappedCount(&result.CaseOnlyBlockRoots)
		}
		if suffix, matches := strings.CutPrefix(label, token); matches && len(suffix) >= 1 && len(suffix) <= 2 &&
			suffix[0] >= '1' && suffix[0] <= '9' && (len(suffix) == 1 || suffix[1] >= '0' && suffix[1] <= '9') {
			cappedCount(&result.NumericSuffixRoots)
		}
		if suffixBase != "" && label == suffixBase {
			cappedCount(&result.USBBaseBlockRoots)
		}
		if embedded != "" && label == embedded {
			cappedCount(&result.MediaSubBlockRoots)
		}
		if known && dev == (blockID{major, minor}) {
			cappedCount(&result.UUIDDiskBlockRoots)
		}
	}
	if scanner.Err() != nil {
		return
	}
	result.MountInfoComplete = true
	*details = result
}
