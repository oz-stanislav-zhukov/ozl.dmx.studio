//go:build !linux

package main

import "os"

// Windows is an offline fixture host; the Linux build also rejects FIFO waits
// and final symlinks at the open itself.
func openArtworkFile(root *os.Root, name string) (*os.File, error) {
	return root.Open(name)
}
