package bluetoothinput

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"
)

const mockTransport = "/org/bluez/hci0/dev_FIXTURE/fd1"

type busFake struct {
	role       string
	state      string
	err        error
	calls      []PropertyRead
	signals    chan Signal
	subscribed chan []Match
}

func (f *busFake) Subscribe(_ context.Context, matches []Match) (<-chan Signal, error) {
	if f.subscribed != nil {
		f.subscribed <- matches
	}
	return f.signals, nil
}

func (f *busFake) GetString(_ context.Context, call PropertyRead) (string, error) {
	f.calls = append(f.calls, call)
	if f.err != nil {
		return "", f.err
	}
	switch call.Property {
	case "UUID":
		return f.role, nil
	case "State":
		return f.state, nil
	default:
		return "", errors.New("unexpected property")
	}
}

type probeFake func(context.Context, string) (Evidence, error)

func (p probeFake) Read(ctx context.Context, path string) (Evidence, error) {
	return p(ctx, path)
}

func testObserver(f *busFake, p Probe, transportOnly bool) (*Observer, *time.Time) {
	at := time.Unix(1500, 0)
	o := New(f, p, Options{
		VerifiedReceiver:      true,
		VerifiedTransportOnly: transportOnly,
	})
	o.now = func() time.Time { return at }
	return o, &at
}

func observed(o *Observer, path string) {
	o.handle(context.Background(), Signal{Kind: TransportStateChanged, Path: path})
}

func TestInboundClassification(t *testing.T) {
	tests := []struct {
		name          string
		uuid          string
		state         string
		probe         Evidence
		probeErr      error
		transportOnly bool
		want          State
		route         Route
		calls         int
	}{
		{name: "outgoing speaker", uuid: "0000110a-0000-1000-8000-00805f9b34fb", state: "active", transportOnly: true, want: Unknown, calls: 1},
		{name: "unknown profile", uuid: "arbitrary", state: "active", transportOnly: true, want: Unknown, calls: 1},
		{name: "paired or configured idle", uuid: a2dpSinkUUID, state: "idle", want: Idle, calls: 2},
		{name: "stream pending not acquired", uuid: a2dpSinkUUID, state: "pending", want: Idle, calls: 2},
		{name: "active is not proof by default", uuid: a2dpSinkUUID, state: "active", want: Unknown, calls: 2},
		{name: "explicit matched playback", uuid: strings.ToUpper(a2dpSinkUUID), state: "active", probe: Evidence{Verified: true, Playback: PlaybackPlaying}, want: Active, calls: 2},
		{name: "input flow corroborated and mapped channel", uuid: a2dpSinkUUID, state: "active", probe: Evidence{Verified: true, InputFrames: true, Route: RouteChannel2}, want: Active, route: RouteChannel2, calls: 2},
		{name: "unverified route rejected", uuid: a2dpSinkUUID, state: "active", probe: Evidence{Route: RouteChannel2}, transportOnly: true, want: Active, calls: 2},
		{name: "unrecognized route omitted", uuid: a2dpSinkUUID, state: "active", probe: Evidence{Verified: true, InputFrames: true, Route: "private"}, want: Active, calls: 2},
		{name: "verified transport-only exception", uuid: a2dpSinkUUID, state: "active", transportOnly: true, want: Active, calls: 2},
		{name: "paused overrides active", uuid: a2dpSinkUUID, state: "active", transportOnly: true, probe: Evidence{Verified: true, Playback: PlaybackPaused}, want: Idle, calls: 2},
		{name: "stop overrides active frames", uuid: a2dpSinkUUID, state: "active", probe: Evidence{Verified: true, Playback: PlaybackStopped, InputFrames: true}, want: Idle, calls: 2},
		{name: "stale playback proof", uuid: a2dpSinkUUID, state: "active", probe: Evidence{Verified: true, Playback: PlaybackPlaying, Age: 2 * time.Second}, want: Unknown, calls: 2},
		{name: "probe not responding", uuid: a2dpSinkUUID, state: "active", transportOnly: true, probeErr: errors.New("unavailable"), want: Unknown, calls: 2},
		{name: "bad state", uuid: a2dpSinkUUID, state: "unknown", want: Unknown, calls: 2},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			f := &busFake{role: tc.uuid, state: tc.state}
			p := probeFake(func(_ context.Context, ref string) (Evidence, error) {
				if ref != mockTransport {
					t.Fatal("probe used the wrong transport")
				}
				return tc.probe, tc.probeErr
			})
			o, _ := testObserver(f, p, tc.transportOnly)
			observed(o, mockTransport)
			got := o.Status()
			if got.Version != 1 || !got.Supported || got.State != tc.want || got.Route != tc.route {
				t.Fatalf("unexpected public classification: %+v", got)
			}
			if (got.Generation != "") != (tc.want == Active) {
				t.Fatalf("unexpected span ID: %+v", got)
			}
			if len(f.calls) != tc.calls {
				t.Fatalf("unexpected number of property reads: %d", len(f.calls))
			}
			for _, call := range f.calls {
				if call.Path != mockTransport || call.Destination != "org.bluez" ||
					call.Method != "org.freedesktop.DBus.Properties.Get" ||
					call.Interface != "org.bluez.MediaTransport1" || call.Property != "UUID" && call.Property != "State" {
					t.Fatal("non-scoped D-Bus method was called")
				}
			}
			wire, err := json.Marshal(got)
			if err != nil || strings.Contains(string(wire), "FIXTURE") || strings.Contains(string(wire), a2dpSinkUUID) ||
				strings.Contains(string(wire), "artist") || strings.Contains(string(wire), "title") {
				t.Fatal("wire leaked or serialized a non-capability field")
			}
		})
	}
}

func TestFreshnessAndGeneration(t *testing.T) {
	f := &busFake{role: a2dpSinkUUID, state: "active"}
	o, at := testObserver(f, nil, true)
	if o.Status().State != Unknown {
		t.Fatal("must wait for real transport")
	}
	observed(o, mockTransport)
	a := o.Status()
	if a.Generation == "" || a.ObservedAgeMs == nil || *a.ObservedAgeMs != 0 {
		t.Fatalf("missing fresh observation: %+v", a)
	}
	*at = at.Add(pollInterval)
	b := o.Status()
	if b.ObservationID != a.ObservationID || b.Generation != a.Generation || *b.ObservedAgeMs != pollInterval.Milliseconds() {
		t.Fatal("status read changed observed playback")
	}
	o.refresh(context.Background())
	if c := o.Status(); c.ObservationID != a.ObservationID+1 || c.Generation != a.Generation {
		t.Fatal("refresh must advance the observation, not the span ID")
	}
	*at = at.Add(maxObservation + 1)
	if d := o.Status(); d.ObservedAgeMs != nil || d.ObservationID != 0 || d.State != Unknown {
		t.Fatal("stale data cannot retain active capability")
	}
	o.refresh(context.Background())
	if e := o.Status(); e.Generation == "" || e.Generation == a.Generation {
		t.Fatal("must start a new contiguous span following a stale gap")
	}
}

func TestKnownTransportRoleChangeErrorAndRemoval(t *testing.T) {
	f := &busFake{role: a2dpSinkUUID, state: "active"}
	o, _ := testObserver(f, nil, true)
	observed(o, mockTransport)
	active := o.Status()
	f.err = errors.New("short timeout")
	o.refresh(context.Background())
	if o.Status().State != Unknown {
		t.Fatal("transient failure must fail closed")
	}
	f.err = nil
	o.refresh(context.Background())
	if got := o.Status(); got.State != Active || got.Generation == active.Generation {
		t.Fatal("recover with a new span")
	}
	f.role = "0000110a-0000-1000-8000-00805f9b34fb"
	o.refresh(context.Background())
	if o.Status().State != Unknown || len(o.known) != 0 {
		t.Fatal("do not retain or report a reclassified output")
	}
	f.role = a2dpSinkUUID
	observed(o, mockTransport)
	f.err = ErrTransportGone
	o.refresh(context.Background())
	if o.Status().State != Unknown || len(o.known) != 0 {
		t.Fatal("removed input must not be reported or retained")
	}
}

func TestMalformedAmbiguityAndBusReset(t *testing.T) {
	f := &busFake{role: a2dpSinkUUID, state: "active"}
	o, _ := testObserver(f, nil, true)
	for _, p := range []string{"/org/bluez/hci0", "/org/bluez/hci0/dev_EXAMPLE", "/x/fd0", "/org/bluez/hci0/not-a-device/fd3"} {
		observed(o, p)
	}
	if len(f.calls) != 0 {
		t.Fatal("invalid path reached D-Bus")
	}
	for i := 1; i <= maxKnown+1; i++ {
		observed(o, fmt.Sprintf("/org/bluez/hci0/dev_MOCK/fd%d", i))
		if i > 1 && o.Status().State != Unknown {
			t.Fatal("more than one active input is ambiguous")
		}
	}
	if !o.saturated || len(o.known) != 0 {
		t.Fatal("bounded path set must fail closed when saturated")
	}
	observed(o, mockTransport)
	if o.Status().State != Unknown {
		t.Fatal("cannot resume following saturation without an owner reset")
	}
	o.handle(context.Background(), Signal{Kind: BlueZOwnerChanged})
	observed(o, mockTransport)
	if o.Status().State != Active {
		t.Fatal("fresh input observation did not resume after owner reset")
	}
	o.handle(context.Background(), Signal{Kind: BlueZOwnerChanged})
	if o.Status().State != Unknown {
		t.Fatal("BlueZ restart must invalidate all older observations")
	}
}

func TestRunDisabledAndScopedSubscription(t *testing.T) {
	f := &busFake{signals: make(chan Signal), subscribed: make(chan []Match, 1)}
	disabled := New(f, nil, Options{})
	if err := disabled.Run(context.Background()); !errors.Is(err, ErrNotEnabled) ||
		disabled.Status().Supported || len(f.subscribed) != 0 || len(f.calls) != 0 {
		t.Fatal("disabled observer attempted to touch the bus")
	}
	ctx, stop := context.WithTimeout(context.Background(), 2*time.Second)
	defer stop()
	o := New(f, nil, Options{VerifiedReceiver: true})
	result := make(chan error, 1)
	go func() { result <- o.Run(ctx) }()
	select {
	case matches := <-f.subscribed:
		expected := []Match{
			{Sender: "org.bluez", PathNamespace: "/org/bluez", Interface: "org.freedesktop.DBus.Properties", Member: "PropertiesChanged", Arg0: "org.bluez.MediaTransport1"},
			{Sender: "org.freedesktop.DBus", Path: "/org/freedesktop/DBus", Interface: "org.freedesktop.DBus", Member: "NameOwnerChanged", Arg0: "org.bluez"},
		}
		if !reflect.DeepEqual(matches, expected) {
			t.Fatalf("signal filters too broad or incomplete: %+v", matches)
		}
	case <-ctx.Done():
		t.Fatal("did not subscribe")
	}
	close(f.signals)
	if err := <-result; !errors.Is(err, ErrWatch) || o.Status().State != Unknown {
		t.Fatal("losing D-Bus feed must invalidate its reading")
	}
}
