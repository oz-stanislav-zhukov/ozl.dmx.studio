package connection

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Check struct {
	OK         bool     `json:"ok"`
	Skipped    bool     `json:"skipped,omitempty"`
	DurationMS int64    `json:"durationMs"`
	LatencyMS  *float64 `json:"latencyMs,omitempty"`
	Details    string   `json:"details"`
}
type Diagnostics struct {
	CheckedAt string           `json:"checkedAt"`
	Checks    map[string]Check `json:"checks"`
}
type boundedBuffer struct{ bytes.Buffer }

func (b *boundedBuffer) Write(p []byte) (int, error) {
	n := len(p)
	if b.Len() < 131072 {
		p = p[:min(len(p), 131072-b.Len())]
		b.Buffer.Write(p)
	}
	return n, nil
}
func command(ctx context.Context, binary string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, binary, args...)
	var out boundedBuffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	err := cmd.Run()
	return strings.ToValidUTF8(out.String(), "?"), err
}

var pingTime = regexp.MustCompile(`\bin ([0-9.]+)ms\b`)

func (m *Manager) Test(ctx context.Context, c Config) Diagnostics {
	ctx, cancel := context.WithTimeout(ctx, time.Duration(c.ConnectTimeoutSec+2)*time.Second)
	defer cancel()
	result := Diagnostics{CheckedAt: time.Now().UTC().Format(time.RFC3339), Checks: map[string]Check{}}
	var wg sync.WaitGroup
	var mu sync.Mutex
	put := func(key string, value Check) { mu.Lock(); result.Checks[key] = value; mu.Unlock() }
	wg.Add(3)
	go func() {
		defer wg.Done()
		start := time.Now()
		addresses, err := net.DefaultResolver.LookupHost(ctx, c.Host)
		check := Check{OK: err == nil, DurationMS: time.Since(start).Milliseconds(), Details: strings.Join(addresses, ", ")}
		if err != nil {
			check.Details = err.Error()
		}
		put("dns", check)
	}()
	go func() {
		defer wg.Done()
		start := time.Now()
		if ip := net.ParseIP(c.Host); ip != nil && ip.To4() != nil && ip.IsPrivate() {
			put("tailscale", Check{Skipped: true, Details: "LAN IP"})
			return
		}
		binary, err := exec.LookPath("tailscale")
		if err != nil {
			candidate := filepath.Join(os.Getenv("ProgramFiles"), "Tailscale", "tailscale.exe")
			if filepath.IsAbs(candidate) {
				if _, e := os.Stat(candidate); e == nil {
					binary, err = candidate, nil
				}
			}
		}
		if err != nil {
			put("tailscale", Check{Skipped: true, Details: "Tailscale CLI not installed or not in PATH; SSH/DNS checks are still available"})
			return
		}
		text, err := command(ctx, binary, "ping", "--c", "1", "--timeout", "2s", c.Host)
		check := Check{OK: err == nil, DurationMS: time.Since(start).Milliseconds(), Details: strings.TrimSpace(text)}
		if matches := pingTime.FindStringSubmatch(text); len(matches) > 1 {
			value, _ := strconv.ParseFloat(matches[1], 64)
			check.LatencyMS = &value
		}
		if err != nil && check.Details == "" {
			check.Details = err.Error()
		}
		put("tailscale", check)
	}()
	go func() {
		defer wg.Done()
		start := time.Now()
		args := append([]string{"-o", "BatchMode=yes", "-o", "ConnectTimeout=" + strconv.Itoa(c.ConnectTimeoutSec), "-o", "ConnectionAttempts=1", "-p", strconv.Itoa(c.SSHPort)}, m.identity()...)
		text, err := command(ctx, m.binary, append(args, c.Destination(), "wget -qO- http://127.0.0.1:"+strconv.Itoa(c.RemotePort)+"/status")...)
		duration := time.Since(start).Milliseconds()
		var exit *exec.ExitError
		sshOK := err == nil
		if e, ok := err.(*exec.ExitError); ok {
			exit = e
			sshOK = exit.ExitCode() != 255 && ctx.Err() == nil
		}
		ssh := Check{OK: sshOK, DurationMS: duration, Details: "SSH authentication succeeded"}
		if !sshOK {
			ssh.Details = strings.TrimSpace(text)
			if ctx.Err() == context.DeadlineExceeded {
				ssh.Details = "SSH connection timed out"
			} else if ssh.Details == "" {
				ssh.Details = fmt.Sprint(err)
			}
		}
		put("ssh", ssh)
		var status struct {
			Config  json.RawMessage `json:"config"`
			Running *bool           `json:"running"`
		}
		valid := err == nil && json.Unmarshal([]byte(text), &status) == nil && len(status.Config) > 0 && status.Running != nil
		helper := Check{OK: valid, DurationMS: duration, Details: "DMX helper returned valid status"}
		if !valid {
			helper.Details = "DMX helper status unavailable or invalid"
			if !sshOK {
				helper.Skipped = true
				helper.Details = "SSH unavailable; helper could not be checked"
			}
		}
		put("helper", helper)
	}()
	wg.Wait()
	return result
}
