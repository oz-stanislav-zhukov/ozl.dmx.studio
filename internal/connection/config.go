package connection

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"ozl.dmx.studio/internal/tunnel"
	"path/filepath"
	"regexp"
	"strings"
)

type Config struct {
	Host              string `json:"host"`
	User              string `json:"user"`
	SSHPort           int    `json:"sshPort"`
	LocalPort         int    `json:"localPort"`
	RemotePort        int    `json:"remotePort"`
	ConsoleEnabled    bool   `json:"consoleEnabled"`
	LocalConsolePort  int    `json:"localConsolePort"`
	RemoteConsolePort int    `json:"remoteConsolePort"`
	WebAddress        string `json:"webAddress"`
	ConnectTimeoutSec int    `json:"connectTimeoutSec"`
	KeepAliveSec      int    `json:"keepAliveSec"`
	KeepAliveCount    int    `json:"keepAliveCount"`
}

func Defaults() Config {
	return Config{Host: "100.70.117.41", User: "root", SSHPort: 22, LocalPort: 27834, RemotePort: 17834, ConsoleEnabled: true, LocalConsolePort: 27880, RemoteConsolePort: 8080, WebAddress: "127.0.0.1:17835", ConnectTimeoutSec: 5, KeepAliveSec: 15, KeepAliveCount: 3}
}

var hostname = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9.-]{0,251}[a-zA-Z0-9]$`)
var username = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$`)

func (c Config) Validate() error {
	if net.ParseIP(c.Host) == nil && c.Host != "localhost" && (!hostname.MatchString(c.Host) || strings.Contains(c.Host, "..")) {
		return fmt.Errorf("host must be an IP address or DNS name, without protocol, user or port")
	}
	if !username.MatchString(c.User) {
		return fmt.Errorf("invalid SSH user")
	}
	for _, port := range []int{c.SSHPort, c.LocalPort, c.RemotePort, c.LocalConsolePort, c.RemoteConsolePort} {
		if port < 1 || port > 65535 {
			return fmt.Errorf("ports must be 1..65535")
		}
	}
	if c.ConsoleEnabled && c.LocalPort == c.LocalConsolePort {
		return fmt.Errorf("local tunnel ports must differ")
	}
	address, err := tunnel.WebAddress(c.WebAddress)
	if err != nil {
		return err
	}
	if address != c.WebAddress {
		return fmt.Errorf("use a numeric loopback web address")
	}
	_, webPort, _ := net.SplitHostPort(address)
	if fmt.Sprint(c.LocalPort) == webPort || c.ConsoleEnabled && fmt.Sprint(c.LocalConsolePort) == webPort {
		return fmt.Errorf("web port must differ from tunnel ports")
	}
	if c.ConnectTimeoutSec < 1 || c.ConnectTimeoutSec > 30 || c.KeepAliveSec < 5 || c.KeepAliveSec > 120 || c.KeepAliveCount < 1 || c.KeepAliveCount > 10 {
		return fmt.Errorf("timeout 1..30s, keepalive 5..120s, retries 1..10 required")
	}
	return nil
}
func (c Config) Destination() string { return c.User + "@" + c.Host }

func Load(path string) (Config, error) {
	c := Defaults()
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return c, nil
	}
	if err != nil {
		return c, err
	}
	if len(data) > 65536 {
		return Defaults(), fmt.Errorf("connection file too large")
	}
	if err = json.Unmarshal(bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf}), &c); err != nil {
		return Defaults(), err
	}
	if err = c.Validate(); err != nil {
		return Defaults(), err
	}
	return c, nil
}
func save(path string, c Config) error {
	if err := c.Validate(); err != nil {
		return err
	}
	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".connection-*.tmp")
	if err != nil {
		return err
	}
	temp := f.Name()
	defer os.Remove(temp)
	if _, err = f.Write(append(data, '\n')); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if old, err := os.ReadFile(path); err == nil {
		if err = os.WriteFile(path+".bak", old, 0600); err != nil {
			return err
		}
	}
	return os.Rename(temp, path)
}
