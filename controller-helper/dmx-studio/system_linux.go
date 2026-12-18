//go:build linux

package dmxstudio

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func textFile(path string) string { b, _ := os.ReadFile(path); return strings.TrimSpace(string(b)) }
func numberText(v string) float64 { n, _ := strconv.ParseFloat(v, 64); return n }
func cpuCounters() (total, idle float64) {
	fields := strings.Fields(strings.SplitN(textFile("/proc/stat"), "\n", 2)[0])
	if len(fields) < 5 || fields[0] != "cpu" {
		return
	}
	for i := 1; i < len(fields) && i <= 8; i++ {
		value := numberText(fields[i])
		total += value
		if i == 4 || i == 5 {
			idle += value
		}
	}
	return
}

func readSystem(start time.Time) map[string]any {
	out := map[string]any{"available": true, "ageMs": 0, "helperUptimeSec": time.Since(start).Seconds()}
	if fields := strings.Fields(textFile("/proc/uptime")); len(fields) > 0 {
		out["uptimeSec"] = numberText(fields[0])
	}
	if fields := strings.Fields(textFile("/proc/loadavg")); len(fields) > 0 {
		out["load1"] = numberText(fields[0])
	}
	for _, line := range strings.Split(textFile("/proc/meminfo"), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		switch fields[0] {
		case "MemTotal:":
			out["memoryTotalBytes"] = numberText(fields[1]) * 1024
		case "MemAvailable:":
			out["memoryAvailableBytes"] = numberText(fields[1]) * 1024
		}
	}
	if _, ok := out["memoryTotalBytes"]; !ok {
		out["available"] = false
		out["error"] = "System memory counters unavailable"
	}
	zones, _ := filepath.Glob("/sys/class/thermal/thermal_zone*/temp")
	for _, path := range zones {
		value := numberText(textFile(path)) / 1000
		if value > 0 && value < 150 {
			if old, ok := out["temperatureC"].(float64); !ok || value > old {
				out["temperatureC"] = value
			}
		}
	}
	var disk syscall.Statfs_t
	if syscall.Statfs("/data", &disk) == nil {
		out["diskFreeBytes"] = float64(disk.Bavail) * float64(disk.Bsize)
		out["diskTotalBytes"] = float64(disk.Blocks) * float64(disk.Bsize)
	}
	if version := textFile("/data/enginex/version.txt"); version != "" {
		out["version"] = version
	}
	if model := strings.Trim(textFile("/proc/device-tree/model"), "\x00"); model != "" {
		out["model"] = model
	}
	addBatteryStatus(out, "/sys/class/power_supply")
	return out
}

func (f *Feature) systemLoop() {
	defer close(f.systemDone)
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	previousTotal, previousIdle := cpuCounters()
	for {
		values := readSystem(f.start)
		total, idle := cpuCounters()
		if delta := total - previousTotal; delta > 0 {
			values["cpuPercent"] = max(0, min(100, 100*(1-(idle-previousIdle)/delta)))
		}
		previousTotal, previousIdle = total, idle
		f.mu.Lock()
		f.system, f.systemAt = values, time.Now()
		f.mu.Unlock()
		select {
		case <-f.stop:
			return
		case <-ticker.C:
		}
	}
}

func (f *Feature) systemStatus() map[string]any {
	out := map[string]any{"available": false, "ageMs": -1}
	for k, v := range f.system {
		out[k] = v
	}
	if !f.systemAt.IsZero() {
		out["ageMs"] = time.Since(f.systemAt).Milliseconds()
	}
	return out
}
