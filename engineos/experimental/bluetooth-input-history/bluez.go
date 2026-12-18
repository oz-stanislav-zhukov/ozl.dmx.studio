package bluetoothinput

import (
	"context"
	"errors"
	"strings"
)

const (
	bluezService       = "org.bluez"
	transportInterface = "org.bluez.MediaTransport1"
	a2dpSinkUUID       = "0000110b-0000-1000-8000-00805f9b34fb"
	propertiesGet      = "org.freedesktop.DBus.Properties.Get"
)

// ErrTransportGone means the named transport object no longer exists. Do not
// use it for timeouts or malformed replies; those make the reading unknown.
var ErrTransportGone = errors.New("bluetooth transport gone")

// Match is an eavesdrop-free D-Bus signal subscription. An adapter must let
// D-Bus authenticate Sender. It must not subscribe to the full BlueZ tree.
type Match struct {
	Sender        string
	Path          string
	PathNamespace string
	Interface     string
	Member        string
	Arg0          string
}

func signalMatches() []Match {
	return []Match{
		{
			Sender:        bluezService,
			PathNamespace: "/org/bluez",
			Interface:     "org.freedesktop.DBus.Properties",
			Member:        "PropertiesChanged",
			Arg0:          transportInterface,
		},
		{
			Sender:    "org.freedesktop.DBus",
			Path:      "/org/freedesktop/DBus",
			Interface: "org.freedesktop.DBus",
			Member:    "NameOwnerChanged",
			Arg0:      bluezService,
		},
	}
}

type SignalKind uint8

const (
	// TransportStateChanged is forwarded only when State changed or was
	// invalidated. The observer re-reads the property; it trusts no payload.
	TransportStateChanged SignalKind = iota + 1
	BlueZOwnerChanged
)

type Signal struct {
	Kind SignalKind
	// Raw transport object paths can contain addresses. Keep Path local to the
	// bus adapter and observer memory; never log or serialize it.
	Path string
}

type PropertyRead struct {
	Destination string
	Path        string
	Method      string
	Interface   string
	Property    string
}

// Bus is an intentionally injected wire adapter. Subscribe applies the exact
// D-Bus matches, filters the changed/invalidated property names to State, and
// closes on disconnect or overflow. GetString reads only the requested property
// as a string. Both methods must honor context cancellation/deadlines.
type Bus interface {
	Subscribe(ctx context.Context, matches []Match) (<-chan Signal, error)
	GetString(ctx context.Context, call PropertyRead) (string, error)
}

func (o *Observer) property(ctx context.Context, path, name string) (string, error) {
	return o.bus.GetString(ctx, PropertyRead{
		Destination: bluezService,
		Path:        path,
		Method:      propertiesGet,
		Interface:   transportInterface,
		Property:    name,
	})
}

// transportPath checks generic BlueZ transport syntax without parsing or
// extracting the address embedded in the object path.
func transportPath(path string) bool {
	const prefix = "/org/bluez/"
	if !strings.HasPrefix(path, prefix) || len(path) > 256 {
		return false
	}
	pieces := strings.Split(path[len(prefix):], "/")
	if len(pieces) < 3 || !strings.HasPrefix(pieces[0], "hci") {
		return false
	}
	for _, part := range pieces {
		if part == "" {
			return false
		}
		for i := range len(part) {
			b := part[i]
			if !(b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z' || b >= '0' && b <= '9' || b == '_') {
				return false
			}
		}
	}
	end := pieces[len(pieces)-1]
	fds, ok := strings.CutPrefix(end, "fd")
	if !ok || fds == "" {
		return false
	}
	for i := range len(fds) {
		if fds[i] < '0' || fds[i] > '9' {
			return false
		}
	}
	return true
}
