package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

const maxLease = 20 * time.Second

var patchToken = regexp.MustCompile(`^[A-Za-z0-9_-]{1,96}$`)
var leaseToken = regexp.MustCompile(`^[A-Za-z0-9_-]{32,128}$`)
var ownerToken = regexp.MustCompile(`^[a-f0-9]{32}$`)

type manualLease struct {
	token, owner, revision string
	until                  time.Time
}

func (l manualLease) valid(now time.Time) bool {
	return l.token != "" && now.Before(l.until)
}

type manualPayload struct {
	Action        string          `json:"action"`
	Op            string          `json:"op"`
	PatchRevision string          `json:"patchRevision"`
	Fixture       fixtureID       `json:"fixture"`
	LeaseToken    string          `json:"leaseToken,omitempty"`
	Values        *map[string]int `json:"values,omitempty"`
}

type manualReply struct {
	Applied  bool      `json:"applied"`
	Revision string    `json:"patchRevision"`
	Fixture  fixtureID `json:"fixture"`
	Mode     string    `json:"mode"`
	Token    string    `json:"leaseToken"`
	Owner    string    `json:"leaseOwnerId"`
	LeaseMS  int       `json:"leaseMs"`
}

type levelRange struct {
	Min int `json:"min"`
	Max int `json:"max"`
}

type fixtureManualWire struct {
	ID        string                `json:"id"`
	Fixture   fixtureID             `json:"fixture"`
	Mode      string                `json:"mode"`
	Ranges    map[string]levelRange `json:"ranges"`
	Values    map[string]int        `json:"values"`
	Owner     string                `json:"leaseOwnerId"`
	Remaining int                   `json:"remainingMs"`
	Allowed   struct {
		Capture bool `json:"capture"`
		Release bool `json:"release"`
		Write   bool `json:"write"`
	} `json:"allowed"`
}

type manualView struct {
	Available bool                  `json:"available"`
	Owned     bool                  `json:"owned"`
	LeaseMS   int64                 `json:"leaseMs"`
	Reason    string                `json:"reason"`
	Values    map[string]int        `json:"values"`
	Ranges    map[string]levelRange `json:"ranges"`
}

func makeManualPayload(op string, fixture fixtureID, lease manualLease, levels *map[string]int) manualPayload {
	return manualPayload{Action: "fixture-manual", Op: op, Fixture: fixture, PatchRevision: lease.revision,
		LeaseToken: lease.token, Values: levels}
}

func lightLevel(key string) bool {
	switch key {
	case "intensity", "red", "green", "blue", "white":
		return true
	default:
		return false
	}
}

func parseManual(raw map[string]json.RawMessage) (string, *map[string]int, bool) {
	var op string
	if decodeStrict(raw["op"], &op) != nil {
		return "", nil, false
	}
	switch op {
	case "takeover", "release":
		return op, nil, len(raw) == 1
	case "update":
		if len(raw) != 2 {
			return "", nil, false
		}
		values, err := strictObject(raw["values"])
		if err != nil {
			return "", nil, false
		}
		result := make(map[string]int, len(values))
		for key, encoded := range values {
			var v *int
			if !lightLevel(key) || decodeStrict(encoded, &v) != nil || v == nil || *v < 0 || *v > 255 {
				return "", nil, false
			}
			result[key] = *v
		}
		return op, &result, true
	default:
		return "", nil, false
	}
}

func (s *wireStatus) fixtureManual(target fixtureID) *fixtureManualWire {
	var envelope struct {
		Fixtures []fixtureManualWire `json:"fixtures"`
	}
	if json.Unmarshal(s.Manual, &envelope) != nil || len(envelope.Fixtures) > 128 {
		return nil
	}
	id := strconv.Itoa(target.Universe) + ":" + strconv.Itoa(target.Address)
	var found *fixtureManualWire
	for i := range envelope.Fixtures {
		member := &envelope.Fixtures[i]
		if member.ID != id {
			continue
		}
		if found != nil || member.Fixture != target || member.Mode != "music" && member.Mode != "manual" {
			return nil
		}
		if member.Mode == "manual" && (!ownerToken.MatchString(member.Owner) || member.Remaining < 1 ||
			member.Remaining > int(maxLease.Milliseconds())) {
			return nil
		}
		found = member
	}
	return found
}

func (g *gateway) manualReason(s *wireStatus, sess *operatorSession, now time.Time) string {
	switch {
	case s == nil:
		return "offline"
	case !s.hasFixture(g.cfg.Fixture):
		return "unassigned"
	case !g.candidateManual:
		return "candidate_read_only"
	case s.Capabilities.FixtureManual != 1 || !patchToken.MatchString(s.PatchRevision):
		return "unsupported"
	case !*s.Running:
		return "output_stopped"
	case !now.Add(maxLease).Before(sess.expires):
		return "session_expiring"
	default:
		return ""
	}
}

func blankManual(reason string) manualView {
	return manualView{Reason: reason, Values: make(map[string]int), Ranges: make(map[string]levelRange)}
}

func manualLevels(view *manualView, m *fixtureManualWire) {
	for name, bounds := range m.Ranges {
		if !lightLevel(name) || bounds.Min < 0 || bounds.Max > 255 || bounds.Min > bounds.Max {
			continue
		}
		view.Ranges[name] = bounds
		if v, found := m.Values[name]; found && v >= bounds.Min && v <= bounds.Max {
			view.Values[name] = v
		}
	}
}

func (g *gateway) manualStatus(s *wireStatus, sess *operatorSession, now time.Time) manualView {
	view := blankManual(g.manualReason(s, sess, now))
	if view.Reason != "" {
		return view
	}
	f := s.fixtureManual(g.cfg.Fixture)
	if f == nil {
		view.Reason = "unsupported"
		return view
	}
	manualLevels(&view, f)
	l := sess.lease
	if f.Mode == "manual" {
		if !l.valid(now) || l.revision != s.PatchRevision || l.owner != f.Owner {
			view.Reason = "fixture_busy"
			return view
		}
		view.Owned = true
		view.Available = f.Allowed.Write
		view.LeaseMS = min(l.until.Sub(now).Milliseconds(), int64(f.Remaining))
		return view
	}
	view.Available = f.Allowed.Capture && len(view.Ranges) > 0
	if !view.Available {
		view.Reason = "capture_pending"
	}
	return view
}

func (g *gateway) manualAction(w http.ResponseWriter, r *http.Request, s *operatorSession) {
	raw, ok := requestObject(w, r)
	if !ok {
		return
	}
	op, values, ok := parseManual(raw)
	if !ok {
		problem(w, http.StatusBadRequest, "invalid_fixture_action")
		return
	}
	if !g.candidateManual {
		problem(w, http.StatusForbidden, "candidate_read_only")
		return
	}
	if !g.actions.TryLock() {
		problem(w, http.StatusTooManyRequests, "fixture_request_busy")
		return
	}
	defer g.actions.Unlock()
	g.mu.Lock()
	if g.active != s || !g.now().Before(s.expires) {
		g.mu.Unlock()
		problem(w, http.StatusUnauthorized, "session_required")
		return
	}
	l := s.lease
	g.mu.Unlock()

	var proposed manualView
	if op != "release" {
		status, _ := g.bridge.status(r.Context())
		proposed = g.manualStatus(status, s, g.now())
		if !proposed.Available || proposed.Owned != (op == "update") {
			problem(w, http.StatusConflict, "fixture_or_lease_unavailable")
			return
		}
		if op == "takeover" {
			l = manualLease{revision: status.PatchRevision}
		} else {
			for name, level := range *values {
				bounds, exists := proposed.Ranges[name]
				if !exists || level < bounds.Min || level > bounds.Max {
					problem(w, http.StatusBadRequest, "unsupported_level")
					return
				}
			}
		}
	} else if !l.valid(g.now()) {
		problem(w, http.StatusConflict, "lease_not_current")
		return
	}

	if !g.bridge.confirmsVersion(r.Context(), g.cfg.StudioVersion) {
		problem(w, http.StatusConflict, "bridge_mismatch")
		return
	}
	sent := g.now()
	result, err := g.bridge.sendManual(r.Context(), makeManualPayload(op, g.cfg.Fixture, l, values))
	if err != nil {
		var denied bridgeHTTPError
		if errors.As(err, &denied) && (denied == 400 || denied == 409 || denied == 403 || denied == 404) {
			g.mu.Lock()
			s.lease = manualLease{}
			g.mu.Unlock()
			problem(w, http.StatusConflict, "lease_rejected")
		} else {
			problem(w, http.StatusBadGateway, "fixture_request_unavailable")
		}
		return
	}
	accepted := result.Applied && result.Revision == l.revision && result.Fixture == g.cfg.Fixture
	switch op {
	case "takeover":
		accepted = accepted && result.Mode == "manual" && leaseToken.MatchString(result.Token) && ownerToken.MatchString(result.Owner)
	case "update":
		accepted = accepted && result.Mode == "manual" && result.Token == "" && result.Owner == l.owner
	case "release":
		accepted = accepted && result.Mode == "music" && result.Token == "" && result.Owner == ""
	}
	if op != "release" {
		accepted = accepted && result.LeaseMS > 0 && result.LeaseMS <= int(maxLease.Milliseconds())
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if !accepted {
		// Never infer success from an unrecognized reply; the controller owns expiry.
		s.lease = manualLease{}
		problem(w, http.StatusBadGateway, "unknown_lease_result")
		return
	}
	if op == "release" {
		s.lease = manualLease{}
		replyJSON(w, http.StatusOK, map[string]any{"manual": blankManual("capture_pending"), "released": true})
		return
	}
	if op == "takeover" {
		l.token, l.owner = result.Token, result.Owner
	}
	if values != nil {
		for k, v := range *values {
			proposed.Values[k] = v
		}
	}
	l.until = sent.Add(time.Duration(result.LeaseMS) * time.Millisecond)
	s.lease = l
	proposed.Owned = l.valid(g.now())
	proposed.LeaseMS = max(0, l.until.Sub(g.now()).Milliseconds())
	replyJSON(w, http.StatusOK, map[string]any{"manual": proposed})
}
