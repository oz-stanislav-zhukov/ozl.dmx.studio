package tunnel

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

func Port(value string) (string, error) {
	n, err := strconv.Atoi(value)
	if err != nil || n < 1 || n > 65535 {
		return "", fmt.Errorf("invalid port %q", value)
	}
	return strconv.Itoa(n), nil
}
func WebAddress(value string) (string, error) {
	host, port, err := net.SplitHostPort(value)
	if err != nil {
		return "", fmt.Errorf("invalid -web address: %w", err)
	}
	if host == "localhost" {
		host = "127.0.0.1"
	}
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return "", fmt.Errorf("-web must use loopback (127.0.0.1 or ::1)")
	}
	port, err = Port(port)
	if err != nil {
		return "", err
	}
	return net.JoinHostPort(host, port), nil
}

type Session struct {
	cmd  *exec.Cmd
	done chan struct{}
	err  error
	once sync.Once
}

func Start(binary, host, port string) (*Session, error) {
	return StartWithConsole(binary, host, port, "")
}

func StartWithConsole(binary, host, port, consolePort string) (*Session, error) {
	return StartConfigured(binary, host, Options{Port: port, ConsolePort: consolePort, RemotePort: 17834, RemoteConsolePort: 8080, SSHPort: 22, Timeout: 5, KeepAlive: 15, KeepAliveCount: 3})
}

type Options struct {
	Quiet                                                                      bool
	Port, ConsolePort                                                          string
	RemotePort, RemoteConsolePort, SSHPort, Timeout, KeepAlive, KeepAliveCount int
	Identity                                                                   []string
}

func StartConfigured(binary, host string, o Options) (*Session, error) {
	port, consolePort := o.Port, o.ConsolePort
	for _, p := range []int{o.RemotePort, o.RemoteConsolePort, o.SSHPort} {
		if _, err := Port(strconv.Itoa(p)); err != nil {
			return nil, err
		}
	}
	if o.Timeout < 1 || o.Timeout > 30 || o.KeepAlive < 5 || o.KeepAlive > 120 || o.KeepAliveCount < 1 || o.KeepAliveCount > 10 {
		return nil, fmt.Errorf("invalid SSH timing")
	}
	if strings.HasPrefix(host, "-") || strings.TrimSpace(host) == "" {
		return nil, fmt.Errorf("invalid SSH destination")
	}
	checked, err := Port(port)
	if err != nil {
		return nil, err
	}
	if conn, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", checked), 300*time.Millisecond); err == nil {
		conn.Close()
		return nil, fmt.Errorf("tunnel port %s is already in use; close the old app or choose -local-port", checked)
	}
	args := []string{"-o", "ExitOnForwardFailure=yes", "-o", "BatchMode=yes", "-o", "ConnectTimeout=" + strconv.Itoa(o.Timeout), "-o", "ConnectionAttempts=1", "-o", "ServerAliveInterval=" + strconv.Itoa(o.KeepAlive), "-o", "ServerAliveCountMax=" + strconv.Itoa(o.KeepAliveCount), "-p", strconv.Itoa(o.SSHPort), "-N", "-L", "127.0.0.1:" + checked + ":127.0.0.1:" + strconv.Itoa(o.RemotePort)}
	if consolePort != "" {
		consolePort, err = Port(consolePort)
		if err != nil {
			return nil, err
		}
		if consolePort == checked {
			return nil, fmt.Errorf("console port must differ from DMX tunnel port")
		}
		if conn, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", consolePort), 300*time.Millisecond); err == nil {
			conn.Close()
			return nil, fmt.Errorf("console port %s is already in use; close old app or choose -console-port", consolePort)
		}
		args = append(args, "-L", "127.0.0.1:"+consolePort+":127.0.0.1:"+strconv.Itoa(o.RemoteConsolePort))
	}
	args = append(args, o.Identity...)
	args = append(args, host)
	cmd := exec.Command(binary, args...)
	if !o.Quiet {
		cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("cannot start SSH (%s): %w", binary, err)
	}
	bindToStudio(cmd)
	s := &Session{cmd: cmd, done: make(chan struct{})}
	go func() { s.err = cmd.Wait(); close(s.done) }()
	return s, nil
}
func (s *Session) Done() <-chan struct{} { return s.done }
func (s *Session) Err() error            { <-s.done; return s.err }
func (s *Session) Close() {
	s.once.Do(func() {
		select {
		case <-s.done:
			return
		default:
		}
		_ = s.cmd.Process.Kill()
		select {
		case <-s.done:
		case <-time.After(2 * time.Second):
		}
	})
}
