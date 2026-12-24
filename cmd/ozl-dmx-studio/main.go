package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"ozl.dmx.studio/internal/bridge"
	"ozl.dmx.studio/internal/connection"
	"ozl.dmx.studio/internal/deckplays"
	"ozl.dmx.studio/internal/ny27nowplaying"
	"ozl.dmx.studio/internal/webassets"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
)

const version = "0.6.103"

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
func run() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	configPath := filepath.Join(filepath.Dir(exe), "connection.json")
	for i, arg := range os.Args[1:] {
		if strings.HasPrefix(arg, "-config=") {
			configPath = strings.TrimPrefix(arg, "-config=")
		}
		if arg == "-config" && i+2 < len(os.Args) {
			configPath = os.Args[i+2]
		}
	}
	configPath, err = filepath.Abs(configPath)
	if err != nil {
		return err
	}
	c, loadErr := connection.Load(configPath)
	_ = flag.String("config", configPath, "connection settings JSON")
	host := flag.String("host", c.Destination(), "SSH destination")
	ssh := flag.String("ssh", "ssh", "SSH executable")
	port := flag.Int("local-port", c.LocalPort, "local SSH tunnel port")
	remote := flag.Int("remote-port", c.RemotePort, "remote DMX helper port")
	sshPort := flag.Int("ssh-port", c.SSHPort, "remote SSH port")
	consolePort := flag.Int("console-port", c.LocalConsolePort, "local EngineX Console tunnel port")
	mediaPort := flag.Int("media-port", connection.DefaultMediaPort, "local optional read-only EngineX display tunnel (0 disables)")
	remoteConsole := flag.Int("remote-console-port", c.RemoteConsolePort, "remote EngineX Console port")
	console := flag.Bool("console", c.ConsoleEnabled, "enable console tunnel")
	web := flag.String("web", c.WebAddress, "loopback web address")
	catalog := flag.String("profiles", filepath.Join(filepath.Dir(exe), "profiles"), "fixture JSON directory")
	noBrowser := flag.Bool("no-browser", false, "do not open browser")
	desktopLifetime := flag.Bool("desktop-lifetime", false, "close this bridge and its tunnels when the desktop parent closes stdin")
	flag.Parse()
	publisher := takeNY27NowPlaying()
	c.LocalPort, c.RemotePort, c.SSHPort, c.LocalConsolePort, c.RemoteConsolePort, c.ConsoleEnabled, c.WebAddress = *port, *remote, *sshPort, *consolePort, *remoteConsole, *console, *web
	if parts := strings.Split(*host, "@"); len(parts) == 2 {
		c.User, c.Host = parts[0], parts[1]
	} else if len(parts) == 1 {
		c.Host = parts[0]
	} else {
		return fmt.Errorf("invalid SSH destination")
	}
	if err = c.Validate(); err != nil {
		return err
	}
	listener, err := net.Listen("tcp", c.WebAddress)
	if err != nil {
		return fmt.Errorf("web panel: %w", err)
	}
	defer listener.Close()
	manager := connection.New(c, configPath, *ssh, c.WebAddress)
	defer manager.Close()
	if err = manager.ConfigureMedia(*mediaPort); err != nil {
		return err
	}
	if loadErr != nil {
		manager.SetError(fmt.Errorf("connection file invalid: %w; save corrected settings", loadErr))
	} else {
		go func() {
			if err := manager.Reconnect(); err != nil {
				log.Printf("SSH offline: %v; use Settings", err)
			}
		}()
	}
	client := &http.Client{Timeout: 4 * time.Second, Transport: &http.Transport{Proxy: nil}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	defer client.CloseIdleConnections()
	handler := bridge.New(bridge.Config{Client: client, Authority: c.WebAddress, ProfilesDirectory: *catalog, Version: version, Assets: webassets.Handler(), Connection: manager, MediaEndpoint: manager.MediaEndpoint, AudioLink: manager.AudioLink, Library: manager.Library})
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 6 * time.Second, WriteTimeout: 40 * time.Second, IdleTimeout: 30 * time.Second}
	defer server.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if *desktopLifetime {
		read := bridge.NewNowPlayingSource(client, manager.Endpoint, manager.MediaEndpoint)
		controller := ny27nowplaying.NewController(filepath.Dir(configPath), publisher, read)
		playback := deckplays.Share(bridge.NewPlaybackHistorySource(client, manager.Endpoint, manager.MediaEndpoint))
		history := ny27nowplaying.NewHistoryController(filepath.Dir(configPath), publisher, ny27nowplaying.HistorySource(playback))
		plays := deckplays.New()
		plays.Changed = controller.Wake
		go plays.Run(ctx, playback)
		go controller.Run(ctx)
		go history.Run(ctx)
		go func() {
			serveDesktopPipe(os.Stdin, os.Stdout, plays, controller, history)
			stop()
		}()
	}
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	url := "http://" + c.WebAddress
	fmt.Printf("\nozl.dmx.studio v%s: %s\nSettings: %s\nSSH: %s\nKeep console open. Ctrl+C closes app and tunnels.\n", version, url, configPath, c.Destination())
	if runtime.GOOS == "windows" && !*noBrowser {
		cmd := exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", url)
		if cmd.Start() == nil {
			go cmd.Wait()
		}
	}
	select {
	case <-ctx.Done():
	case err := <-done:
		if err != nil && err != http.ErrServerClosed {
			return err
		}
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	return server.Shutdown(shutdown)
}
