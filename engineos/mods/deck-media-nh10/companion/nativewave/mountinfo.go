package nativewave

import (
	"bufio"
	"io"
	"path"
	"strconv"
	"strings"
)

const maxMountInfo = 1 << 20

type mountProof struct {
	id, parent, major, minor uint32
}

// Linux escapes exactly these bytes in mountinfo fields. Decode only the
// kernel's escapes and compare the mountpoint by exact byte sequence.
func mountUnescape(v string) (string, bool) {
	if !strings.Contains(v, "\\") {
		return v, true
	}
	var b strings.Builder
	for i := 0; i < len(v); i++ {
		if v[i] != '\\' {
			b.WriteByte(v[i])
			continue
		}
		if i+4 > len(v) {
			return "", false
		}
		switch v[i+1 : i+4] {
		case "040":
			b.WriteByte(' ')
		case "011":
			b.WriteByte('\t')
		case "012":
			b.WriteByte('\n')
		case "134":
			b.WriteByte('\\')
		default:
			return "", false
		}
		i += 3
	}
	return b.String(), true
}

func uint32Field(value string) (uint32, bool) {
	n, err := strconv.ParseUint(value, 10, 32)
	return uint32(n), err == nil
}

// Read only bounded kernel mount metadata. A directory, volume alias, nested
// bind root, stacked mount, NAS URI or unsigned foreign ID is not a drive
// proof. We don't read block devices or list user music directories.
func exactMountProof(r io.Reader, wanted string, leaves ...string) (mountProof, bool) {
	proof, err := classifyMountProof(r, wanted, leaves...)
	return proof, err == nil
}

func classifyMountProof(r io.Reader, wanted string, leaves ...string) (mountProof, error) {
	if !path.IsAbs(wanted) || path.Clean(wanted) != wanted || wanted == "/" {
		return mountProof{}, fail(OutcomeMountTable)
	}
	scanner := bufio.NewScanner(io.LimitReader(r, maxMountInfo+1))
	var result mountProof
	size := 0
	for scanner.Scan() {
		size += len(scanner.Bytes()) + 1
		if size > maxMountInfo {
			return mountProof{}, fail(OutcomeMountTable)
		}
		fields := strings.Fields(scanner.Text())
		if len(fields) < 6 {
			continue
		}
		mountpoint, good := mountUnescape(fields[4])
		if !good {
			continue
		}
		if strings.HasPrefix(mountpoint, wanted+"/") {
			for _, leaf := range leaves {
				if leaf == mountpoint || strings.HasPrefix(leaf, mountpoint+"/") {
					return mountProof{}, fail(OutcomeMountOverlay) // nested overlay covers a track, DB, or SQLite sidecar
				}
			}
		}
		if mountpoint != wanted {
			continue
		}
		if result.id != 0 {
			return mountProof{}, fail(OutcomeMountStack)
		}
		if fields[3] != "/" {
			return mountProof{}, fail(OutcomeMountSubtree)
		}
		i := 6
		for i < len(fields) && fields[i] != "-" {
			i++
		}
		if i+3 >= len(fields) {
			return mountProof{}, fail(OutcomeMountTable)
		}
		source, good := mountUnescape(fields[i+2])
		if !good || !strings.HasPrefix(source, "/dev/") || path.Clean(source) != source {
			return mountProof{}, fail(OutcomeMountSource)
		}
		id, idOK := uint32Field(fields[0])
		parent, parentOK := uint32Field(fields[1])
		majorField, minorField, devOK := strings.Cut(fields[2], ":")
		major, majorOK := uint32Field(majorField)
		minor, minorOK := uint32Field(minorField)
		if !idOK || id == 0 || !parentOK || !devOK || !majorOK || !minorOK {
			return mountProof{}, fail(OutcomeMountTable)
		}
		result = mountProof{id: id, parent: parent, major: major, minor: minor}
	}
	if scanner.Err() != nil {
		return mountProof{}, fail(OutcomeMountTable)
	}
	if result.id == 0 {
		return mountProof{}, fail(OutcomeMountMissing)
	}
	return result, nil
}
