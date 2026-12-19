package connection

import (
	"errors"
	"net"
	"strconv"
	"time"

	"ozl.dmx.studio/internal/tunnel"
)

// AudioLink opens a short-lived read-only forward to Deck Media for one track
// download. It lives no longer than the display forward it belongs to.
func (m *Manager) AudioLink() (string, func(), error) {
	m.mu.RLock()
	parent, ok := m.mediaSession, !m.closed && m.connected && m.active != nil && m.audioSession == nil
	var c Config
	if ok {
		c = *m.active
	}
	m.mu.RUnlock()
	if !ok || parent == nil {
		return "", nil, errors.New("display link is not ready")
	}
	free, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", nil, err
	}
	port := strconv.Itoa(free.Addr().(*net.TCPAddr).Port)
	free.Close()
	s, err := tunnel.StartConfigured(m.binary, c.Destination(), tunnel.Options{
		Port: port, RemotePort: deckMediaRemotePort, RemoteConsolePort: c.RemoteConsolePort,
		SSHPort: c.SSHPort, Timeout: c.ConnectTimeoutSec, KeepAlive: c.KeepAliveSec,
		KeepAliveCount: c.KeepAliveCount, Quiet: true, Identity: m.identity(),
	})
	if err != nil {
		return "", nil, err
	}
	m.mu.Lock()
	if m.closed || m.mediaSession != parent || m.audioSession != nil {
		m.mu.Unlock()
		s.Close()
		return "", nil, errors.New("display link changed")
	}
	m.audioSession = s
	m.mu.Unlock()
	closeLink := func() {
		s.Close()
		m.mu.Lock()
		if m.audioSession == s {
			m.audioSession = nil
		}
		m.mu.Unlock()
	}
	go func() {
		select {
		case <-parent.Done():
			closeLink()
		case <-s.Done():
		}
	}()
	for deadline := time.Now().Add(time.Duration(c.ConnectTimeoutSec+1) * time.Second); time.Now().Before(deadline); {
		conn, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", port), 100*time.Millisecond)
		if err == nil {
			conn.Close()
			return "http://127.0.0.1:" + port, closeLink, nil
		}
		select {
		case <-s.Done():
			closeLink()
			return "", nil, errors.New("audio link closed")
		case <-time.After(50 * time.Millisecond):
		}
	}
	closeLink()
	return "", nil, errors.New("audio link timed out")
}
