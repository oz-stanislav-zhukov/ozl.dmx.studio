//go:build !linux

package nativewave

// Do not inspect another operating system's drives or mount provenance.
func readVolumeMountMetadata(*VolumeDetails, string, string, string, string, string) {}
