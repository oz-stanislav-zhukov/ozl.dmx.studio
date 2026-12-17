package audiotap

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
)

func fakeTap(t *testing.T) string {
	t.Helper()
	data := make([]byte, tap4TotalBytes)
	for offset, value := range map[int]uint32{0: tap4Magic, 4: tap4Version, 8: tap4RingFrames, 12: tap4Chans, 16: 44100, 20: 6, 36: monoNowMs(), 40: uint32(os.Getpid())} {
		binary.LittleEndian.PutUint32(data[offset:], value)
	}
	path := filepath.Join(t.TempDir(), "tap.shm")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	return path
}
func TestExclusiveTapOwnership(t *testing.T) {
	path := fakeTap(t)
	owner, err := OpenTap4(path)
	if err != nil {
		t.Fatal(err)
	}
	defer owner.Close()
	if err := owner.TryArm(); err != nil {
		t.Fatal(err)
	}
	other, err := OpenTap4(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := other.TryArm(); err == nil {
		t.Fatal("second reader stole active capture")
	}
	other.Heartbeat()
	other.Disarm()
	other.Close()
	if atomic.LoadUint32(&owner.hdr.Armed) != 1 {
		t.Fatal("non-owner disarmed owner")
	}
	// An Engine restart resets its metadata. The old reader must not re-arm or
	// disarm a new writer's ring, even while its original mapping remains valid.
	atomic.StoreUint32(&owner.hdr.WriterPID, uint32(os.Getpid()+1))
	atomic.StoreUint32(&owner.hdr.Armed, 0)
	owner.Heartbeat()
	if atomic.LoadUint32(&owner.hdr.Armed) != 0 || owner.WriterUnchanged() {
		t.Fatal("old reader rearmed restarted Engine")
	}
}
func TestTapInvalidHeader(t *testing.T) {
	path := filepath.Join(t.TempDir(), "bad.shm")
	os.WriteFile(path, make([]byte, tap4TotalBytes), 0600)
	if r, err := OpenTap4(path); err == nil {
		r.Close()
		t.Fatal("accepted invalid tap ABI")
	}
	os.WriteFile(path, make([]byte, 10), 0600)
	if r, err := OpenTap4(path); err == nil {
		r.Close()
		t.Fatal("accepted truncated tap")
	}
}
