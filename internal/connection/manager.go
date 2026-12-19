package connection

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"ozl.dmx.studio/internal/tunnel"
	"strconv"
	"sync"
	"time"
)

type State struct {
	Config          Config  `json:"config"`
	Active          *Config `json:"active"`
	Connected       bool    `json:"connected"`
	Error           string  `json:"error"`
	ConfigPath      string  `json:"configPath"`
	RestartRequired bool    `json:"restartRequired"`
}
type Manager struct {
	mu                     sync.RWMutex
	op                     sync.Mutex
	config                 Config
	active                 *Config
	session                *tunnel.Session
	mediaSession           *tunnel.Session
	audioSession           *tunnel.Session // one track download at a time
	mediaPort              int
	mediaRevision          uint64
	connected, closed      bool
	err, path, binary, web string
	client                 *http.Client
}

func New(c Config, path, binary, web string) *Manager {
	return &Manager{config: c, path: path, binary: binary, web: web, client: &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{Proxy: nil}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (m *Manager) State() State {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var active *Config
	if m.active != nil {
		copy := *m.active
		active = &copy
	}
	return State{Config: m.config, Active: active, Connected: m.connected, Error: m.err, ConfigPath: m.path, RestartRequired: m.config.WebAddress != m.web}
}
func (m *Manager) SetError(err error) { m.mu.Lock(); defer m.mu.Unlock(); m.err = err.Error() }
func (m *Manager) Info() map[string]any {
	s := m.State()
	out := map[string]any{"connectionState": s, "sshHost": "", "tunnelPort": "", "consoleURL": ""}
	if s.Active != nil {
		out["sshHost"] = s.Active.Destination()
		out["tunnelPort"] = strconv.Itoa(s.Active.LocalPort)
		if s.Connected && s.Active.ConsoleEnabled {
			out["consoleURL"] = "http://127.0.0.1:" + strconv.Itoa(s.Active.LocalConsolePort)
		}
	}
	return out
}
func (m *Manager) Endpoint() (string, string) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if !m.connected || m.active == nil || m.session == nil {
		return "", ""
	}
	select {
	case <-m.session.Done():
		return "", ""
	default:
	}
	return "http://127.0.0.1:" + strconv.Itoa(m.active.LocalPort), "127.0.0.1:" + strconv.Itoa(m.active.RemotePort)
}
func (m *Manager) Save(c Config) error {
	m.op.Lock()
	defer m.op.Unlock()
	if err := c.Validate(); err != nil {
		return err
	}
	if err := save(m.path, c); err != nil {
		return err
	}
	m.mu.Lock()
	m.config = c
	m.mu.Unlock()
	return nil
}

func (m *Manager) outputRunning() bool {
	endpoint, host := m.Endpoint()
	if endpoint == "" {
		return false
	}
	req, _ := http.NewRequest("GET", endpoint+"/status", nil)
	req.Host = host
	resp, err := m.client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var s struct {
		Running bool `json:"running"`
	}
	return resp.StatusCode == 200 && json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&s) == nil && s.Running
}
func (m *Manager) Reconnect() error {
	m.op.Lock()
	defer m.op.Unlock()
	if m.outputRunning() {
		return fmt.Errorf("stop DMX with Blackout before reconnecting or switching devices")
	}
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return fmt.Errorf("application is closing")
	}
	c, old, oldMedia := m.config, m.session, m.mediaSession
	m.session, m.mediaSession = nil, nil
	m.mediaRevision++
	m.connected = false
	m.err = ""
	m.mu.Unlock()
	if oldMedia != nil {
		oldMedia.Close()
	}
	if old != nil {
		old.Close()
	}
	if err := c.Validate(); err != nil {
		m.SetError(err)
		return err
	}
	console := ""
	if c.ConsoleEnabled {
		console = strconv.Itoa(c.LocalConsolePort)
	}
	s, err := tunnel.StartConfigured(m.binary, c.Destination(), tunnel.Options{Port: strconv.Itoa(c.LocalPort), ConsolePort: console, RemotePort: c.RemotePort, RemoteConsolePort: c.RemoteConsolePort, SSHPort: c.SSHPort, Timeout: c.ConnectTimeoutSec, KeepAlive: c.KeepAliveSec, KeepAliveCount: c.KeepAliveCount, Identity: m.identity()})
	if err != nil {
		m.SetError(err)
		return err
	}
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		s.Close()
		return fmt.Errorf("application is closing")
	}
	m.session = s
	m.mu.Unlock()
	deadline := time.Now().Add(time.Duration(c.ConnectTimeoutSec+1) * time.Second)
	for {
		select {
		case <-s.Done():
			err = fmt.Errorf("SSH connection failed: %v; check SSH key and host trust in terminal", s.Err())
		default:
		}
		if err != nil {
			break
		}
		conn, dialErr := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(c.LocalPort)), 100*time.Millisecond)
		if dialErr == nil {
			conn.Close()
			break
		}
		if time.Now().After(deadline) {
			err = fmt.Errorf("SSH tunnel did not become ready")
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if err != nil {
		s.Close()
		m.SetError(err)
		return err
	}
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		s.Close()
		return fmt.Errorf("application is closing")
	}
	m.active = &c
	m.session = s
	m.connected = true
	m.mu.Unlock()
	go m.startMedia(s, c)
	go func() {
		<-s.Done()
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.session == s {
			m.connected = false
			m.err = fmt.Sprintf("SSH tunnel closed: %v; reconnect in Settings", s.Err())
		}
	}()
	return nil
}
func (m *Manager) Close() {
	m.mu.Lock()
	m.closed = true
	s, media, audio := m.session, m.mediaSession, m.audioSession
	m.mediaSession, m.audioSession = nil, nil
	m.mediaRevision++
	m.connected = false
	m.mu.Unlock()
	if audio != nil {
		audio.Close()
	}
	if media != nil {
		media.Close()
	}
	if s != nil {
		s.Close()
	}
	m.client.CloseIdleConnections()
}

func (m *Manager) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	fail := func(code int, err error) {
		w.WriteHeader(code)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
	}
	if r.URL.Path == "/api/connection/defaults" && r.Method == "GET" {
		json.NewEncoder(w).Encode(Defaults())
		return
	}
	if r.URL.Path == "/api/connection" && r.Method == "GET" {
		json.NewEncoder(w).Encode(m.State())
		return
	}
	if r.Method != "POST" {
		fail(405, fmt.Errorf("method not allowed"))
		return
	}
	if r.Header.Get("Content-Type") != "application/json" {
		fail(415, fmt.Errorf("expected application/json"))
		return
	}
	var err error
	switch r.URL.Path {
	case "/api/connection", "/api/connection/test":
		var c Config
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536))
		decoder.DisallowUnknownFields()
		if err = decoder.Decode(&c); err == nil {
			var extra any
			if decoder.Decode(&extra) != io.EOF {
				err = fmt.Errorf("one JSON object required")
			}
		}
		if err == nil {
			err = c.Validate()
		}
		if err != nil {
			fail(400, err)
			return
		}
		if r.URL.Path == "/api/connection/test" {
			json.NewEncoder(w).Encode(m.Test(r.Context(), c))
			return
		}
		err = m.Save(c)
	case "/api/connection/reconnect":
		err = m.Reconnect()
	default:
		fail(404, fmt.Errorf("unknown connection endpoint"))
		return
	}
	if err != nil {
		fail(409, err)
		return
	}
	json.NewEncoder(w).Encode(m.State())
}
