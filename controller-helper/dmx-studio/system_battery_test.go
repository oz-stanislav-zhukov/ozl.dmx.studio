package dmxstudio

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func batterySupplyFixture(t *testing.T, suppliesRoot, name string, attrs map[string]string) {
	t.Helper()
	dir := filepath.Join(suppliesRoot, name)
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	for attr, value := range attrs {
		if err := os.WriteFile(filepath.Join(dir, attr), []byte(value+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestSystemBatteryStatusKnownValues(t *testing.T) {
	cases := []struct {
		name, percent, status string
		wantPercent           int
		wantStatus            string
		wantCharging          bool
	}{
		{"actual NH10 sample", "100", "Full", 100, "full", false},
		{"explicit charging", "53", "Charging", 53, "charging", true},
		{"zero is real", "0", "Discharging", 0, "discharging", false},
		{"external power without charging", "80", "Not charging", 80, "not_charging", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			batterySupplyFixture(t, root, "mains", map[string]string{"type": "Mains", "capacity": "100", "status": "Charging"})
			batterySupplyFixture(t, root, "empty-slot", map[string]string{"type": "Battery", "present": "0", "capacity": "1"})
			batterySupplyFixture(t, root, "pack", map[string]string{"type": "Battery", "present": "1", "capacity": tc.percent, "status": tc.status})
			got := make(map[string]any)
			addBatteryStatus(got, root)
			want := map[string]any{"batteryPercent": tc.wantPercent, "batteryStatus": tc.wantStatus, "batteryCharging": tc.wantCharging}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("got %#v, want %#v", got, want)
			}
		})
	}
}

func TestSystemBatteryStatusUnknownValuesAbsent(t *testing.T) {
	t.Run("USB only", func(t *testing.T) {
		root := t.TempDir()
		batterySupplyFixture(t, root, "usb", map[string]string{"type": "USB", "capacity": "100", "status": "Full"})
		got := map[string]any{"cpuPercent": 5}
		addBatteryStatus(got, root)
		if !reflect.DeepEqual(got, map[string]any{"cpuPercent": 5}) {
			t.Fatalf("one power source was mistaken for a battery: %#v", got)
		}
	})
	t.Run("unknown status and invalid capacity", func(t *testing.T) {
		root := t.TempDir()
		batterySupplyFixture(t, root, "pack", map[string]string{"type": "Battery", "capacity": "101", "status": "Unknown"})
		got := make(map[string]any)
		addBatteryStatus(got, root)
		if len(got) != 0 {
			t.Fatalf("invalid sysfs readings were reported: %#v", got)
		}
	})
	t.Run("optional presence or status", func(t *testing.T) {
		root := t.TempDir()
		batterySupplyFixture(t, root, "pack", map[string]string{"type": "Battery", "capacity": "34"})
		got := make(map[string]any)
		addBatteryStatus(got, root)
		if !reflect.DeepEqual(got, map[string]any{"batteryPercent": 34}) {
			t.Fatalf("unknown battery status should be omitted: %#v", got)
		}
	})
	t.Run("multiple installed packs", func(t *testing.T) {
		root := t.TempDir()
		batterySupplyFixture(t, root, "pack-a", map[string]string{"type": "Battery", "capacity": "37", "status": "Discharging"})
		batterySupplyFixture(t, root, "pack-b", map[string]string{"type": "Battery", "capacity": "93", "status": "Full"})
		got := make(map[string]any)
		addBatteryStatus(got, root)
		if len(got) != 0 {
			t.Fatalf("ambiguous battery data was reported: %#v", got)
		}
	})
}
