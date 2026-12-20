// Deck Media publishes current metadata and device-owned display assets.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"ozl.deck-media/nativewave"
)

const (
	readAddress    = "127.0.0.1:17846"
	publishAddress = "127.0.0.1:17847"
)

func server(addr string, handler http.Handler) *http.Server {
	return &http.Server{
		Addr: addr, Handler: handler, ReadHeaderTimeout: time.Second,
		ReadTimeout: 2 * time.Second, WriteTimeout: 2 * time.Second,
		IdleTimeout: 4 * time.Second, MaxHeaderBytes: 8192,
	}
}

func serve(ctx context.Context, root string) error {
	if !filepath.IsAbs(root) || filepath.Base(filepath.Clean(root)) != "deck-media" {
		return errors.New("use the absolute Deck Media mod state directory")
	}
	s := newStore(localArtwork)
	s.readWave = func(ctx context.Context, track nativewave.LocalTrack) (nativewave.MatchedOverview, error) {
		return nativewave.ReadLocal(ctx, "/media", track)
	}
	rl, err := net.Listen("tcp4", readAddress)
	if err != nil {
		return err
	}
	defer rl.Close()
	pl, err := net.Listen("tcp4", publishAddress)
	if err != nil {
		return err
	}
	defer pl.Close()
	pub := server(publishAddress, s.publisher(publishAddress))
	rd := server(readAddress, s.reader(readAddress))
	errs := make(chan error, 2)
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	worker := make(chan struct{})
	go func() {
		defer close(worker)
		var wg sync.WaitGroup
		wg.Go(func() { s.coverWorker(ctx) })
		wg.Go(func() { s.nativeOverviewWorker(ctx) })
		wg.Go(func() { s.appleWorker(ctx) })
		wg.Go(func() {
			tick := time.NewTicker(5 * time.Second)
			defer tick.Stop()
			for {
				nativewave.RememberStreamCovers(ctx, "/media")
				select {
				case <-ctx.Done():
					return
				case <-tick.C:
				}
			}
		})
		wg.Wait()
	}()
	go func() { errs <- pub.Serve(pl) }()
	go func() { errs <- rd.Serve(rl) }()
	select {
	case <-ctx.Done():
	case err = <-errs:
	}
	cancel()
	_ = pub.Close()
	_ = rd.Close()
	// A faulty USB medium must never hold up the helper shutdown or the UI.
	select {
	case <-worker:
	case <-time.After(250 * time.Millisecond):
	}
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func run() error {
	if len(os.Args) < 2 {
		return errors.New("expected serve or health")
	}
	switch os.Args[1] {
	case "health":
		c := &http.Client{Timeout: time.Second}
		res, err := c.Get("http://" + readAddress + "/status")
		if err != nil {
			return err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK || res.Header.Get("X-Deck-Media-Service") != "v1" {
			return errors.New("Deck Media health check failed")
		}
		return nil
	case "serve":
		args := flag.NewFlagSet("serve", flag.ContinueOnError)
		state := args.String("state", "/data/enginex/mods-state/deck-media", "isolated mod state directory")
		if err := args.Parse(os.Args[2:]); err != nil {
			return err
		}
		ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer cancel()
		return serve(ctx, *state)
	default:
		return errors.New("unknown command")
	}
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
