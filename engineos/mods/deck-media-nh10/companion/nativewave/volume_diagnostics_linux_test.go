//go:build linux

package nativewave

import "testing"

func TestDevByUUIDTargetIsMetadataAtOneDirectNode(t *testing.T) {
	for input, want := range map[string]string{"../../sda1": "/dev/sda1", "/dev/mmcblk0p1": "/dev/mmcblk0p1", "../../dm-1": "/dev/dm-1"} {
		if got, ok := uuidDeviceTarget(input); !ok || got != want {
			t.Fatal("lost canonical udev symlink target")
		}
	}
	for _, bad := range []string{
		"/etc/passwd", "/dev/./sda1", "/dev/alias/sda1", "../../../../dev/sda1",
		"../../media/owner", "../../sda/", "../../.", "../sda1", "../../sda 1", "/dev/a\x00",
		"../../sda\\bad", "sda1", "../../name?x",
	} {
		if _, ok := uuidDeviceTarget(bad); ok {
			t.Fatal("unsafe metadata target allowed")
		}
	}
}
