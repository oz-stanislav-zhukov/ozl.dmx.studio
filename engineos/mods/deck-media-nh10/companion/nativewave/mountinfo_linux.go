//go:build linux

package nativewave

import (
	"io/fs"
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

func readMountedVolume(name string, info fs.FileInfo, leaves ...string) (mountProof, error) {
	if info == nil {
		return mountProof{}, fail(OutcomeMountDevice)
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat == nil || !info.IsDir() {
		return mountProof{}, fail(OutcomeMountDevice)
	}
	f, err := os.Open("/proc/self/mountinfo")
	if err != nil {
		return mountProof{}, fail(OutcomeMountTable)
	}
	defer f.Close()
	proof, err := classifyMountProof(f, name, leaves...)
	if err != nil {
		return mountProof{}, err
	}
	device := uint64(stat.Dev)
	if proof.major != unix.Major(device) || proof.minor != unix.Minor(device) {
		return mountProof{}, fail(OutcomeMountDevice)
	}
	return proof, nil
}
