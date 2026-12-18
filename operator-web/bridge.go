package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"time"
)

var errInvalidWire = errors.New("invalid operator wire data")
var errBridgeUnavailable = errors.New("local studio bridge unavailable")
var errMissingPinnedVersion = errors.New("manual mode requires studioVersion for the trusted local bridge")

type bridgeHTTPError int

func (bridgeHTTPError) Error() string { return "local studio rejected a request" }

type localBridge struct {
	host string
	http *http.Client
}

func newLocalBridge(host string) *localBridge {
	return &localBridge{host: host, http: &http.Client{
		Transport: &http.Transport{Proxy: nil, MaxConnsPerHost: 4, MaxIdleConnsPerHost: 2,
			ResponseHeaderTimeout: 3 * time.Second, IdleConnTimeout: 20 * time.Second},
		Timeout:       4 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

func (b *localBridge) close() { b.http.CloseIdleConnections() }

func readBounded(r io.Reader, max int) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, int64(max)+1))
	if err != nil || len(data) > max {
		return nil, errInvalidWire
	}
	return data, nil
}

func (b *localBridge) request(ctx context.Context, path, accept string, body []byte, max int) ([]byte, string, error) {
	method := http.MethodGet
	var reader io.Reader
	if body != nil {
		method, reader = http.MethodPost, bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, "http://"+b.host+path, reader)
	if err != nil {
		return nil, "", errInvalidWire
	}
	req.Host = b.host
	req.Header.Set("Accept", accept)
	if body != nil {
		req.Header.Set("Origin", "http://"+b.host)
		req.Header.Set("Content-Type", "application/json")
	}
	r, err := b.http.Do(req)
	if err != nil {
		return nil, "", errBridgeUnavailable
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return nil, "", bridgeHTTPError(r.StatusCode)
	}
	typ, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || r.ContentLength > int64(max) {
		return nil, "", errInvalidWire
	}
	data, err := readBounded(r.Body, max)
	if err != nil || len(data) == 0 {
		return nil, "", errInvalidWire
	}
	return data, typ, nil
}

// Only the configured loopback origin can satisfy this check. The address
// and version must match the opted-in bridge; its info payload stays server-side.
func (b *localBridge) confirmsVersion(ctx context.Context, version string) bool {
	data, typ, err := b.request(ctx, "/api/info", "application/json", nil, 16<<10)
	var info struct {
		Version string `json:"version"`
		Address string `json:"webAddress"`
	}
	return version != "" && err == nil && typ == "application/json" &&
		json.Unmarshal(data, &info) == nil && info.Version == version && info.Address == b.host
}

func (b *localBridge) status(ctx context.Context) (*wireStatus, error) {
	data, typ, err := b.request(ctx, "/api/status", "application/json", nil, 1<<20)
	if err != nil {
		return nil, err
	}
	var s wireStatus
	if typ != "application/json" || json.Unmarshal(data, &s) != nil || s.Running == nil || s.Config == nil {
		return nil, errInvalidWire
	}
	return &s, nil
}

func (b *localBridge) sendManual(ctx context.Context, payload manualPayload) (manualReply, error) {
	var reply manualReply
	body, err := json.Marshal(payload)
	if err != nil {
		return reply, errInvalidWire
	}
	data, typ, err := b.request(ctx, "/api/action", "application/json", body, 1<<20)
	if err != nil {
		return reply, err
	}
	if typ != "application/json" || json.Unmarshal(data, &reply) != nil {
		return reply, errInvalidWire
	}
	return reply, nil
}
