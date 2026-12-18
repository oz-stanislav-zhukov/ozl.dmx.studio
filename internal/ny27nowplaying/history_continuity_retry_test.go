package ny27nowplaying

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"ozl.dmx.studio/internal/playhistory"
)

func TestHistoryShortInterruptionRetriesProgressOnSameWireID(t *testing.T) {
	c := newHistoryCapture()
	start := time.Unix(1_800_000_000, 0)
	c.since = start
	sample := func(at time.Time, binding uint64, play bool) {
		f := playhistory.Frame{At: at, Epoch: binding}
		if play {
			f.Inputs = []playhistory.Input{historySample(at, 1, playhistory.DeckTrack, "Synthetic fixture")}
		}
		c.sample(f)
	}
	var requests [][]byte
	var records []historyRecord
	p := &Publisher{token: demoToken, client: newClient(fixtureTransport(func(req *http.Request) (*http.Response, error) {
		if req.Method != "POST" || req.URL.String() != historyURL {
			t.Fatal("unexpected network destination for fake transport")
		}
		raw, err := io.ReadAll(req.Body)
		if err != nil {
			t.Fatal(err)
		}
		var record historyRecord
		if err = json.Unmarshal(raw, &record); err != nil {
			t.Fatal("unexpected wire", err)
		}
		requests, records = append(requests, raw), append(records, record)
		status := http.StatusNoContent
		if len(requests) == 1 {
			status = http.StatusServiceUnavailable
		}
		return &http.Response{StatusCode: status, Header: http.Header{"Retry-After": {"2"}}, Body: io.NopCloser(strings.NewReader(""))}, nil
	}))}
	send := func(at time.Time, success bool) historyRecord {
		t.Helper()
		w, ok := c.due(at)
		if !ok {
			t.Fatal("expected cumulative progress")
		}
		outcome := p.postHistory(context.Background(), w)
		if outcome.ok != success {
			t.Fatalf("unexpected fixture outcome %+v", outcome)
		}
		if success {
			c.ack(w, at)
		}
		return w
	}
	sample(start, 14, true)
	sample(start.Add(time.Second), 14, true)
	base := send(start.Add(time.Second), false)
	sample(start.Add(2*time.Second), 0, false)
	retried := send(start.Add(3*time.Second), true)
	if base.ID != retried.ID || !bytes.Equal(requests[0], requests[1]) || retried.PlayedMS != 1000 {
		t.Fatal("temporary loss/retry did not preserve exactly one immutable UUID and record")
	}
	for i := 4; i <= 17; i++ {
		sample(start.Add(time.Duration(i)*time.Second), 14, true)
	}
	progress := send(start.Add(17*time.Second), true)
	if progress.ID != base.ID || progress.SessionID != base.SessionID ||
		progress.StartedAt != base.StartedAt || progress.EndedAt != start.Add(17*time.Second).UnixMilli() ||
		progress.PlayedMS != 14000 || progress.SessionPlayedMS != 14000 {
		t.Fatalf("wrong cumulative update after resume: %+v (first %+v)", progress, base)
	}
	c.ack(retried, start.Add(19*time.Second)) // old/out-of-order ACK cannot lower watermark
	if _, ok := c.due(start.Add(29 * time.Second)); ok {
		t.Fatal("old ACK caused the same confirmed progress to be sent again")
	}
	sample(start.Add(31*time.Second), 14, false)
	if len(c.entries) != 0 || len(records) != 3 {
		t.Fatal("nothing ages into a new row after confirmed terminal progress")
	}
}
