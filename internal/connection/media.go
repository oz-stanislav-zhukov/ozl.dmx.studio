package connection

import (
	"fmt"
	"net"
	"strconv"
	"time"

	"ozl.dmx.studio/internal/tunnel"
)

const (
	DefaultMediaPort    = 27846
	deckMediaRemotePort = 17846
)

// ConfigureMedia is called at startup. Zero disables the optional forward.
func (m *Manager) ConfigureMedia(port int) error {
	if port < 0 || port > 65535 {
		return fmt.Errorf("media port must be 0..65535")
	}
	m.mu.Lock()
	m.mediaPort = port
	m.mu.Unlock()
	return nil
}

func (m *Manager) MediaEndpoint() (string, string, uint64) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	rev := m.mediaRevision
	if !m.connected || m.session == nil || m.mediaSession == nil {
		return "", "", rev
	}
	select {
	case <-m.session.Done():
		return "", "", rev
	default:
	}
	select {
	case <-m.mediaSession.Done():
		return "", "", rev
	default:
	}
	return "http://127.0.0.1:" + strconv.Itoa(m.mediaPort), "127.0.0.1:" + strconv.Itoa(deckMediaRemotePort), rev
}

// The companion is purposely independent of the DMX SSH session. A bind race,
// absent companion or optional-channel failure must not close the primary tunnel.
func (m *Manager) startMedia(parent *tunnel.Session, c Config) {
	m.mu.RLock()
	port, valid := m.mediaPort, !m.closed && m.connected && m.session == parent
	m.mu.RUnlock()
	_, webPort, _ := net.SplitHostPort(m.web)
	if !valid || port == 0 || port == c.LocalPort || c.ConsoleEnabled && port == c.LocalConsolePort || strconv.Itoa(port) == webPort {
		return
	}
	local := strconv.Itoa(port)
	s, err := tunnel.StartConfigured(m.binary, c.Destination(), tunnel.Options{
		Port: local, RemotePort: deckMediaRemotePort, RemoteConsolePort: c.RemoteConsolePort,
		SSHPort: c.SSHPort, Timeout: c.ConnectTimeoutSec, KeepAlive: c.KeepAliveSec,
		KeepAliveCount: c.KeepAliveCount, Quiet: true, Identity: m.identity(),
	})
	if err != nil {
		return
	}
	defer s.Close()
	deadline := time.Now().Add(time.Duration(c.ConnectTimeoutSec+1) * time.Second)
	for {
		select {
		case <-parent.Done():
			return
		case <-s.Done():
			return
		default:
		}
		conn, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", local), 100*time.Millisecond)
		if err == nil {
			conn.Close()
			break
		}
		if time.Now().After(deadline) {
			return
		}
		select {
		case <-parent.Done():
			return
		case <-s.Done():
			return
		case <-time.After(50 * time.Millisecond):
		}
	}
	m.mu.Lock()
	if m.closed || !m.connected || m.session != parent || m.mediaPort != port {
		m.mu.Unlock()
		return
	}
	m.mediaSession = s
	m.mediaRevision++
	m.mu.Unlock()
	select {
	case <-parent.Done():
	case <-s.Done():
	}
	m.mu.Lock()
	if m.mediaSession == s {
		m.mediaSession = nil
		m.mediaRevision++
	}
	m.mu.Unlock()
}
