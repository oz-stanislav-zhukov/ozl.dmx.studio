// Package bluetoothinput is an offline candidate, not an installed EngineX mod.
package bluetoothinput

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"sync/atomic"
	"time"
)

const (
	Version        = 1
	maxKnown       = 8
	pollInterval   = 500 * time.Millisecond
	maxObservation = 1500 * time.Millisecond
	readTimeout    = 300 * time.Millisecond
)

type State string

const (
	Unknown State = "unknown"
	Idle    State = "idle"
	Active  State = "active"
)

type Route string

const (
	RouteUnknown  Route = ""
	RouteMaster   Route = "master"
	RouteChannel1 Route = "channel1"
	RouteChannel2 Route = "channel2"
)

type Playback string

const (
	PlaybackPlaying Playback = "playing"
	PlaybackPaused  Playback = "paused"
	PlaybackStopped Playback = "stopped"
)

// Evidence is valid only if freshly verified and associated with this exact
// input transport by the Probe, not by a guessed lane or global audio meter.
type Evidence struct {
	Verified    bool
	Age         time.Duration
	Playback    Playback
	InputFrames bool
	Route       Route
}

// Probe may supply non-content playback and routing booleans from a separately
// validated input-only source. It must not read track info or payloads. The
// opaque transportRef cannot leave process memory or appear in logs.
type Probe interface {
	Read(ctx context.Context, transportRef string) (Evidence, error)
}

type Options struct {
	// VerifiedReceiver requires off-air evidence on the exact target build;
	// false is the safe default and prevents all D-Bus calls.
	VerifiedReceiver bool
	// VerifiedTransportOnly also requires a device-specific off-air pause,
	// resume, and disconnect matrix for sources without AVRCP control.
	VerifiedTransportOnly bool
}

// Snapshot is the versioned local bluetoothInput capability. ObservationID
// advances on a fresh, known observation, not on a status read. Generation is
// random per contiguous input span. Omitted fields do not imply absence of a
// signal and must not be fabricated by clients.
type Snapshot struct {
	Version       int    `json:"version"`
	Supported     bool   `json:"supported"`
	State         State  `json:"state"`
	ObservedAgeMs *int64 `json:"observedAgeMs,omitempty"`
	ObservationID uint64 `json:"observationId,omitempty"`
	Generation    string `json:"generation,omitempty"`
	Route         Route  `json:"route,omitempty"`
}

var (
	ErrNotEnabled = errors.New("bluetooth input observer not validated on this target")
	ErrWatch      = errors.New("bluetooth input signal subscription unavailable")
	ErrBusy       = errors.New("bluetooth input observer already running")
)

type reading struct {
	snapshot Snapshot
	at       time.Time
}

type Observer struct {
	bus     Bus
	probe   Probe
	options Options
	now     func() time.Time
	running atomic.Bool
	last    atomic.Pointer[reading]
	// These are used only by Run's goroutine, never by Status.
	known      map[string]struct{}
	saturated  bool
	activePath string
	counter    uint64
}

func New(bus Bus, probe Probe, options Options) *Observer {
	return &Observer{
		bus: bus, probe: probe, options: options, now: time.Now,
		known: make(map[string]struct{}),
	}
}

func (o *Observer) fallback() Snapshot {
	return Snapshot{Version: Version, Supported: o.bus != nil && o.options.VerifiedReceiver, State: Unknown}
}

// Status does not touch the bus or wait for the observer goroutine. The
// caller can add this value to a preexisting authenticated local status API.
func (o *Observer) Status() Snapshot {
	p := o.last.Load()
	if p == nil || p.snapshot.State == Unknown {
		return o.fallback()
	}
	age := o.now().Sub(p.at)
	if age < 0 || age > maxObservation {
		return o.fallback()
	}
	out := p.snapshot
	ms := age.Milliseconds()
	out.ObservedAgeMs = &ms
	return out
}

func (o *Observer) publish(state State, at time.Time, path string, route Route) {
	out := o.fallback()
	if state == Unknown {
		o.activePath = ""
		o.last.Store(&reading{snapshot: out})
		return
	}
	out.State = state
	if state == Active {
		old := o.last.Load()
		if old != nil && old.snapshot.State == Active && o.activePath == path &&
			!at.Before(old.at) && at.Sub(old.at) <= maxObservation {
			out.Generation = old.snapshot.Generation
		} else {
			var id [16]byte
			rand.Read(id[:])
			out.Generation = hex.EncodeToString(id[:])
		}
		o.activePath = path
		out.Route = route
	} else {
		o.activePath = ""
	}
	o.counter++
	out.ObservationID = o.counter
	o.last.Store(&reading{snapshot: out, at: at})
}

func (o *Observer) clear() {
	clear(o.known)
	o.saturated = false
	o.publish(Unknown, time.Time{}, "", RouteUnknown)
}

// Run processes only receive-side signal hints and targets existing transport
// properties. It never enumerates peers or opens/controls a transport.
// Disconnect, signal loss or cancellation must invalidate the capability
// reading, requiring positive evidence again after reconnect.
func (o *Observer) Run(ctx context.Context) error {
	if o.bus == nil || !o.options.VerifiedReceiver {
		return ErrNotEnabled
	}
	if !o.running.CompareAndSwap(false, true) {
		return ErrBusy
	}
	defer func() {
		o.clear()
		o.running.Store(false)
	}()
	watchCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	updates, err := o.bus.Subscribe(watchCtx, signalMatches())
	if err != nil || updates == nil {
		return ErrWatch
	}
	tick := time.NewTicker(pollInterval)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case event, open := <-updates:
			if !open {
				return ErrWatch
			}
			o.handle(ctx, event)
		case <-tick.C:
			o.refresh(ctx)
		}
	}
}
