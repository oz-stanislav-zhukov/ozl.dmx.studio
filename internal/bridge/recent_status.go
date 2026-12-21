package bridge

import (
	"net/http"
	"strconv"
	"sync"
	"time"
)

const recentStatusTTL = 700 * time.Millisecond

type recentStatus struct {
	mu    sync.Mutex
	data  []byte
	at    time.Time
	place mediaLocation
	light liveLightRing
}

func (s *recentStatus) keep(data []byte, place mediaLocation) {
	s.mu.Lock()
	s.data, s.at, s.place = data, time.Now(), place
	s.mu.Unlock()
	s.light.take(data)
}

// serve answers from memory with the age of the reading, or reports false.
func (s *recentStatus) serve(w http.ResponseWriter, place mediaLocation) bool {
	s.mu.Lock()
	data, age, same := s.data, time.Since(s.at), s.place == place
	s.mu.Unlock()
	if data == nil || !same || age >= recentStatusTTL {
		return false
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Age-Ms", strconv.FormatInt(age.Milliseconds(), 10))
	_, _ = w.Write(data)
	return true
}
