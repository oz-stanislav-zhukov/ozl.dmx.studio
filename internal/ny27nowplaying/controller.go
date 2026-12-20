package ny27nowplaying

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type State string

const (
	NotConfigured State = "not-configured"
	Disabled      State = "disabled"
	Waiting       State = "waiting"
	Active        State = "active"
	Unavailable   State = "unavailable"
	Rejected      State = "rejected"
	SettingsError State = "settings-error"
)

// Report is the entire local UI contract; it has no credentials, metadata,
// URL or arbitrary diagnostic string.
type Report struct {
	Configured bool  `json:"configured"`
	Enabled    bool  `json:"enabled"`
	State      State `json:"state"`
}

type Controller struct {
	mu     sync.Mutex
	path   string
	report Report
	rev    uint64
	busy   context.CancelFunc
	wake   chan struct{}
	pub    *Publisher
	read   Source
}

func NewController(profile string, pub *Publisher, read Source) *Controller {
	path := filepath.Join(profile, "ny27-now-playing.json")
	enabled, err := readEnabled(path)
	c := &Controller{
		path: path, wake: make(chan struct{}, 1), pub: pub, read: read,
		report: Report{Configured: pub != nil && read != nil, Enabled: enabled},
	}
	c.report.State = c.initial()
	if err != nil {
		c.report.Enabled, c.report.State = false, SettingsError
	}
	return c
}

func readEnabled(path string) (bool, error) {
	info, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > 16 {
		return false, errors.New("invalid local publisher preference")
	}
	f, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 17))
	switch {
	case err != nil || len(data) > 16:
		return false, errors.New("invalid local publisher preference")
	case strings.TrimSpace(string(data)) == "true":
		return true, nil
	case strings.TrimSpace(string(data)) == "false":
		return false, nil
	default:
		return false, errors.New("invalid local publisher preference")
	}
}

func saveEnabled(path string, enable bool) error {
	if _, err := readEnabled(path); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".ny27-now-playing-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	text := "false\n"
	if enable {
		text = "true\n"
	}
	if _, err = io.WriteString(f, text); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (c *Controller) Report() Report {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.report
}

func (c *Controller) initial() State {
	if !c.report.Configured {
		return NotConfigured
	}
	if !c.report.Enabled {
		return Disabled
	}
	return Waiting
}

// SetEnabled persists exactly one local boolean. Disabling stops sampling and
// cancels the active request before acknowledging; a previous value can survive
// no longer than the receiver TTL. No "off" request is sent.
func (c *Controller) SetEnabled(enabled bool) (Report, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if enabled && (!c.report.Configured || c.report.State == SettingsError) {
		return c.report, false
	}
	if enabled == c.report.Enabled && c.report.State != SettingsError {
		return c.report, true
	}
	if !enabled && c.busy != nil {
		c.busy()
	}
	if err := saveEnabled(c.path, enabled); err != nil {
		c.rev++
		c.report.State = SettingsError
		return c.report, false
	}
	c.rev++
	c.report.Enabled = enabled
	c.report.State = c.initial()
	select {
	case c.wake <- struct{}{}:
	default:
	}
	return c.report, true
}

// Wake publishes a changed track now instead of at the next regular look.
func (c *Controller) Wake() {
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

// Keep one writer and a shared cadence for the lifetime of the Go child, even
// when the local checkbox is toggled repeatedly.
func (c *Controller) Run(ctx context.Context) {
	if c.pub == nil || c.read == nil || !c.pub.running.CompareAndSwap(false, true) {
		return
	}
	defer c.pub.client.CloseIdleConnections()
	ticker := time.NewTicker(sampleEvery)
	defer ticker.Stop()
	var cadence cadence
	for ctx.Err() == nil {
		c.mu.Lock()
		ready := c.report.Enabled && c.report.State != Rejected && c.report.State != SettingsError &&
			cadence.ready(time.Now())
		if ready {
			rev := c.rev
			attempt, stop := context.WithCancel(ctx)
			c.busy = stop
			c.mu.Unlock()
			state := c.pub.step(attempt, c.read, &cadence)
			stop()
			c.mu.Lock()
			c.busy = nil
			if state != "" && rev == c.rev && c.report.Enabled {
				c.report.State = state
			}
		}
		c.mu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-c.wake:
		}
	}
}
