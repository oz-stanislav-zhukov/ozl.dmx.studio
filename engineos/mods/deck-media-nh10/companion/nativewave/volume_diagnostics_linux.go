//go:build linux

package nativewave

import (
	"os"
	"path"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

const volumeUUIDRoot = "/dev/disk/by-uuid"

// A single symlink from the exact well-formed udev name may point at a real
// device node. It is observed, never opened. No raw devices or media are read.
func uuidDeviceTarget(target string) (string, bool) {
	if target == "" || strings.ContainsRune(target, 0) {
		return "", false
	}
	if !path.IsAbs(target) {
		if !strings.HasPrefix(target, "../../") || strings.Count(target, "/") != 2 {
			return "", false
		}
		target = "/dev/" + strings.TrimPrefix(target, "../../")
	}
	if path.Dir(target) != "/dev" || path.Clean(target) != target {
		return "", false
	}
	name := path.Base(target)
	if name == "." || name == ".." || len(name) > 128 ||
		strings.ContainsFunc(name, func(c rune) bool {
			return !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' ||
				c == '-' || c == '_' || c == '.')
		}) {
		return "", false
	}
	return target, true
}

func uuidBlockMetadata(uuid string) (blockID, bool) {
	if uuid == "" {
		return blockID{}, false
	}
	slug, _ := volumeUUIDShape(uuid)
	if slug == "" || slug != uuid {
		return blockID{}, false
	}
	change, err := os.Readlink(path.Join(volumeUUIDRoot, slug))
	target, ok := uuidDeviceTarget(change)
	if err != nil || !ok {
		return blockID{}, false
	}
	info, err := os.Lstat(target)
	if err != nil || info.Mode()&os.ModeDevice == 0 || info.Mode()&os.ModeCharDevice != 0 {
		return blockID{}, false
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat == nil {
		return blockID{}, false
	}
	return blockID{major: unix.Major(uint64(stat.Rdev)), minor: unix.Minor(uint64(stat.Rdev))}, true
}

func readVolumeMountMetadata(details *VolumeDetails, mediaRoot, token, suffixBase, embedded, uuid string) {
	r, err := os.Open("/proc/self/mountinfo")
	if err != nil {
		return
	}
	defer r.Close()
	dev, known := uuidBlockMetadata(uuid)
	summarizeVolumeMounts(details, r, mediaRoot, token, suffixBase, embedded, dev, known)
}
