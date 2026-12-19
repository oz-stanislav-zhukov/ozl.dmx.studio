package bridge

import (
	"testing"
	"time"
)

func TestDownloadPaceYieldsToDeckStatus(t *testing.T) {
	read := 150 * time.Millisecond
	p := newDownloadPace(func() time.Duration { return read }, 8<<20)
	now := time.Unix(100, 0)
	run := func(d time.Duration) (bytes int) {
		for end := now.Add(d); now.Before(end); bytes += 32 << 10 {
			now = now.Add(p.wait(32<<10, now))
		}
		return
	}
	if got := run(time.Second); got > 600<<10 {
		t.Fatal("starts too fast", got)
	}
	run(5 * time.Second)
	if p.rate != detailDownloadRate {
		t.Fatal("did not reach the cap on a quiet link", p.rate)
	}
	read = 1200 * time.Millisecond
	run(3 * time.Second)
	if p.rate != p.min || p.min > 160<<10 {
		t.Fatal("did not yield", p.rate, p.min)
	}
	read = 150 * time.Millisecond
	run(6 * time.Second)
	if p.rate != detailDownloadRate {
		t.Fatal("did not recover", p.rate)
	}
}
