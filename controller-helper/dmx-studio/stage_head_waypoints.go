package dmxstudio

// Only the reviewed coarse motor planes use these authored targets. The
// patterns are integer stage positions, not a fraction of a distant setpoint
// advanced on each frame. A new command needs an actual musical attack.
type stagePoint [2]int

const (
	smallSpiderPath = iota + 1
	compactHeadPath
	roundedHeadPath
	wideSpiderPath
)

type stagePath struct {
	id      int
	unit    int
	edge    []stagePoint
	near    []stagePoint
	farther []stagePoint
}

var smallSpiderStage = stagePath{
	id:   smallSpiderPath,
	unit: 2,
	edge: []stagePoint{{-2, 0}, {-1, 1}, {0, 2}, {1, 1}, {2, 0}, {1, -1}, {0, -2}, {-1, -1}},
}

// At quicker tempos the old verified windows are shallow. Use a shorter
// circuit in that case so most cues still move both axes and show opposite
// sides of the arc within a musical phrase.
var compactHeadStage = stagePath{
	id:   compactHeadPath,
	unit: 2,
	edge: []stagePoint{{0, 2}, {-1, 1}, {-2, 0}, {-1, -1}, {0, -2}, {1, -1}, {2, 0}, {1, 1}},
}

// The bounded waypoint study's rounded perimeter, with the corner changes
// spread over distinct cues. Apply it only within the old head reach.
var roundedHeadStage = stagePath{
	id:   roundedHeadPath,
	unit: 2,
	edge: []stagePoint{{-2, 0}, {-2, 1}, {-1, 2}, {0, 2}, {1, 2}, {2, 1}, {2, 0}, {2, -1}, {1, -2}, {0, -2}, {-1, -2}, {-2, -1}},
	near: []stagePoint{{-1, 1}, {0, 1}, {1, 1}, {1, 0}, {1, -1}, {0, -1}, {-1, -1}, {-1, 0}},
}

// A different silhouette for the two Spider motors: oblique poses with
// deliberate flat ends. Each authored neighbor is one unit away even on
// the diagonal. The inner entry spokes are also named positions.
var wideSpiderStage = stagePath{
	id:   wideSpiderPath,
	unit: 4,
	edge: []stagePoint{
		{0, 4}, {1, 4}, {2, 3}, {3, 2}, {4, 1}, {4, 0}, {4, -1}, {3, -2}, {2, -3}, {1, -4},
		{0, -4}, {-1, -4}, {-2, -3}, {-3, -2}, {-4, -1}, {-4, 0}, {-4, 1}, {-3, 2}, {-2, 3}, {-1, 4},
	},
	near: []stagePoint{{1, 1}, {1, 0}, {0, 1}, {-1, 1}, {-1, 0}, {-1, -1}, {0, -1}, {1, -1}},
	farther: []stagePoint{
		{2, 2}, {1, 2}, {0, 3}, {-1, 2}, {-2, 2}, {-2, 1}, {-3, 0}, {-2, -1},
		{-2, -2}, {-1, -2}, {0, -3}, {1, -2}, {2, -2}, {2, -1}, {3, 0}, {2, 1},
	},
}

type stageWindow struct {
	center, reach stagePoint
	rails         [2]manualRange
}

type stageHeadWalk struct {
	pathID  int
	entered bool
	index   int
	entry   int
	last    stagePoint
}

func stageAbs(value int) int {
	if value < 0 {
		return -value
	}
	return value
}

func (w stageWindow) contains(p stagePoint) bool {
	for i, v := range p {
		if v < w.rails[i].Min || v > w.rails[i].Max {
			return false
		}
	}
	return true
}

func (w stageWindow) position(offset stagePoint, unit, sign int) stagePoint {
	var p stagePoint
	for i, v := range offset {
		d := (stageAbs(v)*w.reach[i] + unit/2) / unit
		if v < 0 {
			d = -d
		}
		p[i] = w.center[i] + sign*d
	}
	return p
}

func stageNear(from, to stagePoint, maxStep int) bool {
	return from != to && stageAbs(to[0]-from[0]) <= maxStep && stageAbs(to[1]-from[1]) <= maxStep
}

// Select only a reachable, authored neighbor. If the fixture was manually
// left too far from the checked path, hold: don't invent approach samples.
func (s *stageHeadWalk) target(path stagePath, window stageWindow, from stagePoint, sign, maxStep int) stagePoint {
	if !window.contains(from) {
		return from
	}
	at := func(points []stagePoint, index int) stagePoint {
		return window.position(points[index], path.unit, sign)
	}
	near := func(to stagePoint) bool { return window.contains(to) && stageNear(from, to, maxStep) }

	if s.pathID != path.id {
		s.pathID, s.index, s.entry, s.entered = path.id, 0, 0, false
	}
	index, entry, entered := s.index, s.entry, s.entered
	var to stagePoint
	found := false
	if entered {
		for n := 1; n <= len(path.edge); n++ {
			i := (index + n) % len(path.edge)
			p := at(path.edge, i)
			if p == from {
				continue // collapsed, zero-length step in a small window
			}
			if near(p) {
				index, to, found = i, p, true
			}
			break // never skip a nonzero but unreachable waypoint
		}
		if !found {
			s.entered, s.entry = false, 0
		}
	} else {
		for i := range path.edge {
			if at(path.edge, i) == from {
				s.index, s.entered = i, true
				return s.target(path, window, from, sign, maxStep)
			}
		}
		// A nearby perimeter position is a better entry than an interior
		// spoke. Equal distances use a stable, per-bank authored order.
		best := 2*maxStep + 1
		for i := range path.edge {
			p := at(path.edge, i)
			sum := stageAbs(p[0]-from[0]) + stageAbs(p[1]-from[1])
			if near(p) && sum < best {
				best, index, to, found, entered = sum, i, p, true, true
			}
		}
		if !found {
			spokes := [...][]stagePoint{path.farther, path.near}
			for i, points := range spokes {
				level := len(spokes) - i
				if level <= entry {
					break // an entry never walks inward to chase another target
				}
				for j := range points {
					if p := at(points, j); near(p) {
						entry, to, found = level, p, true
						break
					}
				}
				if found {
					break
				}
			}
		}
	}
	if !found {
		return from
	}

	delta := stagePoint{to[0] - from[0], to[1] - from[1]}
	for i, v := range delta {
		// Leave one additional full, music-qualified hold before a
		// substantial command in the opposite direction (e.g. on entry).
		if v*s.last[i] < 0 && stageAbs(v) >= 6 && stageAbs(s.last[i]) >= 6 {
			s.last = stagePoint{}
			return from
		}
	}
	s.index, s.entry, s.entered, s.last = index, entry, entered, delta
	return to
}

type stageHeadCue struct {
	aligned bool
	attacks int
}

func (s *stageHeadCue) accepts(show *showFrame, ready, answer bool) bool {
	if !ready || !(show.cue.onset || show.cue.studioOnset) {
		return false
	}
	if !s.aligned {
		s.aligned = true
		if answer {
			return false // respond on a later corroborated attack, not a timer
		}
	}
	s.attacks++
	// Use the first confirmed kick or downbeat after the mechanical hold.
	// Audio without a deck grid can still speak on its next accepted attack.
	if !(show.cue.downbeat || show.cue.studioDownbeat) && show.hit < .60 && s.attacks < 2 {
		return false
	}
	s.attacks = 0
	return true
}
