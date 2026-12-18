package main

import (
	"context"
	"encoding/hex"
	"errors"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
)

type fixtureID struct {
	Universe int    `json:"universe"`
	Address  int    `json:"address"`
	Profile  string `json:"profile"`
}

type fileConfig struct {
	Listen        string    `json:"listen"`
	Studio        string    `json:"studio"`
	StudioVersion string    `json:"studioVersion,omitempty"`
	Origin        string    `json:"origin"`
	Operator      string    `json:"operator"`
	CodeSHA256    string    `json:"codeSHA256"`
	Fixture       fixtureID `json:"fixture"`
}

var tailnetHost = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?` +
	`(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\.ts\.net$`)
var identityName = regexp.MustCompile(`^[A-Za-z0-9_.+'%/-]+@[A-Za-z0-9.-]+$`)
var loopbackAddress = regexp.MustCompile(`^127\.0\.0\.1:[1-9][0-9]{0,4}$`)
var studioVersion = regexp.MustCompile(`^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$`)

func validLoopback(address string) bool {
	if !loopbackAddress.MatchString(address) {
		return false
	}
	_, port, _ := net.SplitHostPort(address)
	n, err := net.LookupPort("tcp", port)
	return err == nil && n >= 1024 && n <= 65535
}

func (c fileConfig) validate() error {
	if !validLoopback(c.Listen) || !validLoopback(c.Studio) || c.Listen == c.Studio {
		return errors.New("listen and studio must be distinct numeric 127.0.0.1 ports (1024..65535)")
	}
	if c.StudioVersion != "" && !studioVersion.MatchString(c.StudioVersion) {
		return errors.New("studioVersion must be an exact release version")
	}
	host := strings.TrimPrefix(c.Origin, "https://")
	if !strings.HasPrefix(c.Origin, "https://") || len(host) > 253 || !tailnetHost.MatchString(host) {
		return errors.New("origin must be an exact HTTPS MagicDNS machine FQDN, without path or port")
	}
	if len(c.Operator) > 250 || !identityName.MatchString(c.Operator) {
		return errors.New("operator must be one exact Tailscale login, not a group or wildcard")
	}
	verifier, err := hex.DecodeString(c.CodeSHA256)
	if err != nil || len(verifier) != 32 || allZero(verifier) {
		return errors.New("codeSHA256 must be an SHA-256 verifier for a random operator code")
	}
	f := c.Fixture
	if f.Universe < 1 || f.Universe > 32768 || f.Address < 1 || f.Address > 512 ||
		f.Profile == "" || f.Profile != cleanText(f.Profile, 96) {
		return errors.New("fixture must identify exactly one applied universe, address and profile")
	}
	return nil
}

func allZero(b []byte) bool {
	var v byte
	for _, x := range b {
		v |= x
	}
	return v == 0
}

func readConfig(path string) (fileConfig, error) {
	var c fileConfig
	f, err := os.Open(path)
	if err != nil {
		return c, errors.New("operator configuration is unreadable")
	}
	defer f.Close()
	data, err := readBounded(f, 4096)
	if err != nil || decodeStrict(data, &c) != nil {
		return c, errors.New("invalid operator configuration JSON")
	}
	return c, c.validate()
}

func run() error {
	path := flag.String("config", "", "absolute path of the private operator configuration")
	check := flag.Bool("check", false, "validate configuration and exit without listening")
	manual := flag.Bool("enable-manual-fixture", false, "opt in to one fixture lease on the pinned compatible Studio bridge")
	flag.Parse()
	if *path == "" || !filepath.IsAbs(*path) {
		return errors.New("provide -config with the absolute path of a private operator configuration")
	}
	cfg, err := readConfig(*path)
	if err != nil {
		return err
	}
	g, err := newGateway(cfg, *manual, time.Now)
	if err != nil {
		return err
	}
	defer g.bridge.close()
	if *check {
		log.Print("Operator configuration valid; no listener started")
		return nil
	}
	l, err := net.Listen("tcp4", cfg.Listen)
	if err != nil {
		return errors.New("could not open the operator loopback listener")
	}
	defer l.Close()
	server := &http.Server{Handler: g, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second,
		WriteTimeout: 9 * time.Second, IdleTimeout: 25 * time.Second, MaxHeaderBytes: 16 << 10}
	defer server.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan error, 1)
	go func() { done <- server.Serve(l) }()
	log.Print("Operator gateway listening on loopback; no Tailscale settings changed")
	select {
	case <-ctx.Done():
	case err := <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			return errors.New("operator listener closed unexpectedly")
		}
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	return server.Shutdown(shutdown)
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
