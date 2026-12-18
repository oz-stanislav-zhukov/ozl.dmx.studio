//go:build !linux

package nativewave

import "io/fs"

// Only the Numark Linux worker has an authoritative mount namespace.
func readMountedVolume(string, fs.FileInfo, ...string) (mountProof, error) {
	return mountProof{}, ErrUnavailable
}
