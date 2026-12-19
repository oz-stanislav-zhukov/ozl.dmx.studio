package bridge

import (
	"math"
	"time"
)

// downloadPace spaces out the track download. The file shares one SSH
// connection with deck status, so when status replies slow down the download
// yields, and it speeds up again once the link is quiet.
type downloadPace struct {
	readTime  func() time.Duration // latest deck status read
	slow      time.Duration        // a reply above this means the link is full
	rate, min float64              // bytes per second
	due       time.Time
	judged    time.Time
}

const (
	paceStart = 256 << 10
	paceFloor = 128 << 10
	paceStep  = 96 << 10
	paceEvery = 400 * time.Millisecond
	// Deck Media closes a track response after 90 s.
	paceDeadline = 70 * time.Second
)

func newDownloadPace(readTime func() time.Duration, total int64) *downloadPace {
	p := &downloadPace{readTime: readTime, slow: 450 * time.Millisecond, min: paceFloor}
	if idle := readTime() * 5 / 2; idle > p.slow {
		p.slow = min(idle, 2*time.Second) // the link was slow before we started
	}
	if total > 0 {
		p.min = math.Min(detailDownloadRate, math.Max(paceFloor, float64(total)/paceDeadline.Seconds()))
	}
	p.rate = math.Max(paceStart, p.min)
	return p
}

// wait returns the pause after n received bytes.
func (p *downloadPace) wait(n int, now time.Time) time.Duration {
	if p.judged.IsZero() {
		p.judged, p.due = now, now
	}
	if now.Sub(p.judged) >= paceEvery {
		p.judged = now
		if p.readTime() > p.slow {
			p.rate = math.Max(p.min, p.rate/2)
		} else {
			p.rate = math.Min(detailDownloadRate, p.rate+paceStep)
		}
	}
	if p.due.Before(now) {
		p.due = now
	}
	p.due = p.due.Add(time.Duration(float64(n) / p.rate * float64(time.Second)))
	return p.due.Sub(now)
}
