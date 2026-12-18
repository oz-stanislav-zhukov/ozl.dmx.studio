package dmxstudio

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// addBatteryStatus reads only documented Linux power_supply properties.
// An absent/ambiguous battery or a bad field must not look like 0% or full.
func addBatteryStatus(out map[string]any, suppliesRoot string) {
	supplies, err := os.ReadDir(suppliesRoot)
	if err != nil {
		return
	}

	read := func(dir, field string) string {
		raw, err := os.ReadFile(filepath.Join(dir, field))
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(raw))
	}

	var battery string
	for _, supply := range supplies {
		dir := filepath.Join(suppliesRoot, supply.Name())
		if read(dir, "type") != "Battery" {
			continue
		}
		// Some drivers omit the optional present property.
		if present := read(dir, "present"); present != "" && present != "1" {
			continue
		}
		if battery != "" {
			// These may be independently charged packs. Don't choose one
			// arbitrarily or invent a combined percentage.
			return
		}
		battery = dir
	}
	if battery == "" {
		return
	}

	if capacity, err := strconv.Atoi(read(battery, "capacity")); err == nil && capacity >= 0 && capacity <= 100 {
		out["batteryPercent"] = capacity
	}
	var status string
	switch read(battery, "status") {
	case "Charging":
		status = "charging"
	case "Discharging":
		status = "discharging"
	case "Full":
		status = "full"
	case "Not charging":
		status = "not_charging"
	}
	if status != "" {
		out["batteryStatus"] = status
		out["batteryCharging"] = status == "charging"
	}
}
