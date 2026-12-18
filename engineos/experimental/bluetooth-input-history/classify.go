package bluetoothinput

import (
	"context"
	"errors"
	"strings"
	"time"
)

func (o *Observer) handle(ctx context.Context, signal Signal) {
	switch signal.Kind {
	case BlueZOwnerChanged:
		o.clear()
	case TransportStateChanged:
		if o.saturated || !transportPath(signal.Path) {
			return
		}
		if _, ok := o.known[signal.Path]; !ok {
			if len(o.known) == maxKnown {
				// An incomplete map is not proof there is only one input.
				// Once saturated, wait for a bus owner reset or a new Run.
				clear(o.known)
				o.saturated = true
				o.publish(Unknown, time.Time{}, "", RouteUnknown)
				return
			}
			o.known[signal.Path] = struct{}{}
		}
		o.refresh(ctx)
	}
}

func (o *Observer) refresh(ctx context.Context) {
	at := o.now()
	bounded, cancel := context.WithTimeout(ctx, readTimeout)
	defer cancel()
	state, path, route := o.readInput(bounded)
	if bounded.Err() != nil || o.now().Sub(at) > maxObservation {
		state, path, route = Unknown, "", RouteUnknown
	}
	o.publish(state, at, path, route)
}

func (o *Observer) readInput(ctx context.Context) (State, string, Route) {
	if o.saturated {
		return Unknown, "", RouteUnknown
	}
	var path string
	var seen bool
	for p := range o.known {
		uuid, err := o.property(ctx, p, "UUID")
		if errors.Is(err, ErrTransportGone) || err == nil && !strings.EqualFold(uuid, a2dpSinkUUID) {
			delete(o.known, p)
			continue
		}
		if err != nil {
			return Unknown, "", RouteUnknown
		}
		state, err := o.property(ctx, p, "State")
		if errors.Is(err, ErrTransportGone) {
			delete(o.known, p)
			continue
		}
		if err != nil {
			return Unknown, "", RouteUnknown
		}
		seen = true
		switch state {
		case "idle", "pending":
		case "active":
			if path != "" {
				return Unknown, "", RouteUnknown
			}
			path = p
		default:
			return Unknown, "", RouteUnknown
		}
	}
	if path == "" {
		if seen {
			return Idle, "", RouteUnknown
		}
		return Unknown, "", RouteUnknown
	}
	var e Evidence
	if o.probe != nil {
		confirmed, err := o.probe.Read(ctx, path)
		if err != nil {
			return Unknown, "", RouteUnknown
		}
		if confirmed.Verified {
			if confirmed.Age < 0 || confirmed.Age > maxObservation {
				return Unknown, "", RouteUnknown
			}
			e = confirmed
		}
	}
	// BlueZ may report active for a brief suspend, and some players keep an
	// active transport open when paused. Known paused/stopped overrides it.
	if e.Playback == PlaybackPaused || e.Playback == PlaybackStopped {
		return Idle, "", RouteUnknown
	}
	if e.Playback != PlaybackPlaying && !e.InputFrames && !o.options.VerifiedTransportOnly {
		return Unknown, "", RouteUnknown
	}
	switch e.Route {
	case RouteMaster, RouteChannel1, RouteChannel2:
	default:
		e.Route = RouteUnknown
	}
	return Active, path, e.Route
}
