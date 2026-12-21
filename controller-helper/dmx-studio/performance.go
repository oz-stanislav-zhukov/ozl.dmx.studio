package dmxstudio

// Local addition: lighting show engine. Phrase-based, deterministic
// choreography for color palettes, independent per-fixture movement and LED
// patterns. It never touches smoke, strobe, macro or reset channels, and it
// never runs when musicMode is off or showStyle is manual: those keep the
// exact legacy output. Audio stays fail-closed: a stale or unavailable
// snapshot leaves brightness at zero through musicFactor.

import (
	"math"
	"strconv"
	"time"
)

// showLimits returns the minimum cycle period in beats and the movement slew
// rate in DMX coarse counts per second. The user's speed setting never loosens
// these bounds.
func showLimits(style string) (period float64, coarse float64) {
	switch style {
	case "energetic":
		return 2, 80
	case "ambient":
		return 8, 22
	default: // balanced
		return 4, 45
	}
}

const (
	showFloorEnergy = 0.18 // silence / unavailable audio: soft ambient show
	showLEDFloor    = 24.0 // soft floor so LED groups never fully black out
)

// Complementary palette pairs; the second entry complements the first.
var showPalettes = [][2][3]float64{
	{{255, 150, 40}, {40, 115, 255}}, // amber / azure
	{{0, 205, 160}, {255, 90, 120}},  // teal / coral
	{{185, 85, 255}, {255, 220, 60}}, // violet / gold
	{{255, 60, 95}, {60, 255, 200}},  // rose / mint
}

// showFrame is one Render pass: shared show constants for every fixture.
type showFrame struct {
	tune            tuning
	drift           float64
	style           string
	period          float64
	phrase          float64
	phraseIdx       int
	beatInPhrase    float64
	energy          float64
	bass, mid, high float64
	hit             float64
	white           float64
	capR, capG      float64
	capB            float64
	dt              float64
	studio          bool
	music, fresh    bool
	cycle           float64
	director        directorOutput
	cue             scoreCue
	ledPunch        studioLEDPunchCue
	response        liveResponse
	look            phraseLook
	spiderDrive     spiderDriveCue
	bpm             float64 // deck tempo, else configured; for beat-length holds
	kick            bekKick // separate kick drums, for the rotation
	section         string  // held look of one fixture, empty follows the music
	trackRank       float64 // loudness rank of the playhead in its track (Engine overview), -1 unknown
}

type showPos struct {
	manualReturn                                   float64
	recall                                         bool // left outside its window by the owner's fader
	pan, tilt, panelPan, panelTilt                 float64
	panV, tiltV, panelPanV, panelTiltV             float64
	panByte, tiltByte, panelPanByte, panelTiltByte int
	bek                                            bekCircuits
	spider                                         spiderPoseState
}

func positiveIndex(v, n int) int { return (v%n + n) % n }

// showEngine caches per-fixture positions. The cache is keyed by the current
// patch signature and rebuilt on any patch change, so it never grows with
// stale fixture keys.
type showEngine struct {
	looks         map[string]string // what each fixture family plays now
	senses        map[string]float64
	quietTime     float64
	signature     string
	last          float64
	pos           map[[2]int]showPos
	director      showDirector
	kick          bekKick
	strobe        strobeState
	directorState directorOutput
	scoreTrigger  string
	score         musicalScore
	banks         map[[2]int]int
	cycle         float64
	ledPunch      studioLEDPunchState
	response      liveResponse
	look          phraseLook
	spiderDrive   spiderDriveState
}

func newShowEngine() *showEngine {
	return &showEngine{pos: map[[2]int]showPos{}}
}

func (e *showEngine) reset(signature string) {
	if e.signature != signature {
		e.signature = signature
		e.pos = map[[2]int]showPos{}
		e.banks = nil
		e.ledPunch.cancel()
		e.ledPunch.banks, e.ledPunch.cursor, e.ledPunch.pair = 0, 0, 0
		e.quietTime = 0
		e.response = liveResponse{}
		e.look = phraseLook{}
		e.spiderDrive.cancel()
	}
}

func showKey(fx map[string]any) [2]int {
	return [2]int{int(num(fx["universe"])), int(num(fx["address"]))}
}

func patchSignature(patch []map[string]any) string {
	s := ""
	for _, fx := range patch {
		s += strconv.Itoa(int(num(fx["universe"]))) + ":" + strconv.Itoa(int(num(fx["address"]))) + ":" + pyStr(fx["profile"]) + ";"
	}
	return s
}

// fixtureSeed is a stable per-fixture hash used for deterministic offsets.
func fixtureSeed(key [2]int) uint32 {
	h := uint32(2166136261)
	for _, part := range [2]int{key[0], key[1]*7919 + 13} {
		h ^= uint32(part)
		h *= 16777619
	}
	return h
}

func clamp255(v float64) float64 { return math.Max(0, math.Min(255, v)) }

func smooth01(v float64) float64 {
	v = math.Max(0, math.Min(1, v))
	return v * v * (3 - 2*v)
}

func slewTo(cur, target, maxStep float64) float64 {
	d := target - cur
	if d > maxStep {
		d = maxStep
	}
	if d < -maxStep {
		d = -maxStep
	}
	return cur + d
}

// beginShow builds this pass's show frame, or nil when the show is inactive.
// Music mode off always keeps the manual behavior, even with a showStyle set.
func (f *Feature) beginShow(c map[string]any, totalBeats, now float64, patch []map[string]any) *showFrame {
	f.perf.looks, f.perf.senses = nil, nil
	mode, _ := c["musicMode"].(string)
	style, _ := c["showStyle"].(string)
	if mode == "" || mode == "off" || style == "" || style == "manual" {
		f.perf.ledPunch.cancel()
		return nil
	}
	period, _ := showLimits(studioMotionStyle(c, style))
	period = math.Max(period, num(c["speed"]))
	phrase := num(c["showPhraseBeats"])
	if phrase < 4 || phrase > 64 {
		phrase = 16
	}
	idx, inPhrase := phrasePosition(totalBeats, phrase)
	fr := &showFrame{
		tune:  tuningOf(c),
		style: style, period: period, phrase: phrase, phraseIdx: idx, beatInPhrase: inPhrase,
		energy: showFloorEnergy,
		white:  clamp255(num(c["white"])),
		capR:   clamp255(num(c["red"])), capG: clamp255(num(c["green"])), capB: clamp255(num(c["blue"])),
	}
	dt := now - f.perf.last
	if math.IsNaN(dt) || dt < 0 || dt > 0.1 {
		dt = 1 / frameRate
	}
	f.perf.last = now
	fr.dt = dt
	fr.bpm = num(c["bpm"])
	if f.clock.deck != 0 && f.clock.bpm > 0 {
		fr.bpm = f.clock.bpm
	}
	fr.bpm = math.Max(30, math.Min(300, fr.bpm))
	fr.trackRank = f.overviewRank(time.Now())
	switch mode {
	case "beat":
		if f.clock.deck == 0 || f.clock.playing {
			phase := totalBeats - math.Floor(totalBeats)
			fr.energy = .25 + .75*math.Exp(-phase/.22)
		}
	default: // audio, hybrid: real fresh audio only, fail closed to the floor
		if s := f.audio.snapshot(); s.Available {
			fr.energy = .2 + .8*s.Response
			fr.hit = s.Hit
			fr.bass, fr.mid, fr.high = s.Bass, s.Mid, s.High
		}
	}
	if fr.energy > 1 {
		fr.energy = 1
	}
	f.perf.reset(patchSignature(patch))
	rank := fr.trackRank
	f.prepareProgram(fr, c, totalBeats, now)
	if fr.music && f.perf.banks == nil {
		f.perf.banks = scoreBanks(patch)
		f.perf.ledPunch.banks = studioLEDPunchBanks(patch, f.perf.banks)
	}
	fr.ledPunch = f.studioLEDPunchFrame(fr, c, totalBeats, now)
	f.strobeFrame(fr, c, now)
	f.perf.looks, f.perf.senses = fr.looks(), f.senses(fr, rank)
	if f.perf.strobe.on && f.perf.looks != nil {
		f.perf.looks["strobe"] = "hit"
	}
	f.nameHeldLooks(patch)
	return fr
}

// showShape is one of four movement scenes over a cycle phase: wide sweep,
// figure 8, fan and a soft breathing circle. x, y are in [-1, 1].
func showShape(scene int, cycle float64) (x, y float64) {
	a := math.Pi * 2 * cycle
	switch scene {
	case 0: // wide sweep
		tri := 4*math.Abs(math.Mod(cycle, 1)-0.5) - 1
		return tri, 0.3 * math.Sin(a)
	case 1: // figure 8
		return math.Sin(a), 0.8 * math.Sin(2*a)
	case 2: // fan
		return math.Sin(a), 0.45 * math.Cos(a)
	default: // soft breathing circle
		r := 0.25 + 0.2*math.Sin(a/2)
		return r * math.Cos(a), r * math.Sin(a)
	}
}

// showBump is a smooth window around a moving head, so LED groups blend
// instead of stepping.
func showBump(d float64) float64 {
	if d >= 4 {
		return 0
	}
	return 0.5 + 0.5*math.Cos(math.Pi*d/4)
}

// showLEDEnv returns a 0..1 envelope for one LED slot. Patterns are rhythm
// coherent with the movement cycle and change smoothly (no hard flashes).
func showLEDEnv(pattern, slot int, cycle, beatInPhrase float64) float64 {
	switch pattern {
	case 0: // soft chase across all eight slots
		head := math.Mod(cycle*8, 8)
		d := math.Mod(math.Abs(float64(slot)-head)+4, 8) - 4
		return showBump(math.Abs(d))
	case 1: // symmetric pairs
		g := math.Min(float64(slot), 7-float64(slot)) // 0..3
		head := math.Mod(cycle*4, 4)
		d := math.Mod(math.Abs(g-head)+2, 4) - 2
		return showBump(math.Abs(d))
	case 2: // alternating rows, smoothed over two beats
		w := 0.5 + 0.5*math.Sin(math.Pi*beatInPhrase)
		if slot%2 == 0 {
			return w
		}
		return 1 - w
	case 3: // breathing
		return 0.5 + 0.5*math.Sin(math.Pi*2*cycle)
	}
	return 0.5
}

// showValues returns the render values overridden for one fixture during a
// show: choreographed pan/tilt inside the user's center/width/height, palette
// color inside the master RGB caps, white with transient accents, panel axis
// motion and the LED pattern.
func (f *Feature) showValues(fr *showFrame, c map[string]any, fx map[string]any, totalBeats float64, values map[string]int) map[string]int {
	out := make(map[string]int, len(values)+8)
	for k, v := range values {
		out[k] = v
	}
	key := showKey(fx)
	seed := fixtureSeed(key)
	family, bank := scoreFamily(pyStr(fx["profile"])), f.perf.banks[key]
	scored := fr.music && family != scoreOther
	_, coarse := showLimits(studioMotionStyle(c, fr.style))
	period := fr.period
	if pyStr(fx["profile"]) == "BEKBOES DW-8BLL 18CH" {
		if fr.music {
			period = math.Max(8, period)
			coarse = math.Min(coarse, 32)
		} else {
			period = math.Max(16, period)
			coarse = math.Min(coarse, 16)
		}
	}

	// Movement: per-fixture scene and phase offsets, rate limited so a kick
	// never jumps the fixture to an extreme.
	scene := positiveIndex(fr.phraseIdx+int(seed%4), 4)
	offset := float64(seed%1024) / 1024 * period
	cycle := (totalBeats + offset) / period
	if fr.music {
		cycle = fr.cycle + float64(seed%1024)/1024
	}
	x, y := showShape(scene, cycle)
	var pose scorePose
	if scored {
		pose = fr.scoredPose(family, bank)
		x, y = pose.pan, pose.tilt
		if studioOwnsLights(c) && family == scoreHead {
			// The head's smaller elevation figure otherwise nearly flattens
			// at fast tempos. Use more of the same rate-bounded travel.
			y = math.Max(-1, math.Min(1, 1.45*y))
		}
	}
	motion := .85
	width, height := num(c["width"])*motion, num(c["height"])*motion
	if fr.music {
		bpm := f.clock.bpm
		if bpm <= 0 {
			bpm = num(c["bpm"])
		}
		travelPeriod := period
		if scored {
			// A hit may change the score's tempo slowly, never motor excursion.
			if studioOwnsLights(c) {
				// Respect the slew cap using the actual, already smoothed cycle.
				// Using the minimum 8 beats even in steady 16+ beat passages
				// unnecessarily squeezed a slow command into a tiny arc.
				travelPeriod = fr.period
			} else {
				travelPeriod = math.Max(8, num(c["speed"]))
			}
			if f.clock.deck == 0 {
				bpm = num(c["bpm"])
			}
		}
		travel := coarse * 256 * (travelPeriod * 60 / math.Max(30, bpm)) / (2 * math.Pi) * .8
		width = math.Min(width, travel)
		height = math.Min(height, travel)
	}
	targetPan := math.Max(0, math.Min(65535, num(c["pan"])+x*width))
	if pyStr(fx["profile"]) == "BEKBOES DW-8BLL 18CH" {
		targetPan = math.Min(targetPan, 235*256)
	}
	targetTilt := math.Max(0, math.Min(65535, num(c["tilt"])+y*height))
	pos, ok := f.perf.pos[key]
	if !ok {
		pos = showPos{pan: num(c["pan"]), tilt: num(c["tilt"]), panelPan: 128, panelTilt: 128, panByte: int(num(c["pan"])) / 256, tiltByte: int(num(c["tilt"])) / 256, panelPanByte: 128, panelTiltByte: 128}
	}
	panMax := 65535.0
	if family == scoreHead {
		panMax = 235 * 256
	}
	headCircuit := smoothBekMusic(fr, c, fx, scored)
	if headCircuit {
		f.moveBekMusic(fr, c, &pos, coarse, width, height, bank)
	} else if f.isStudioSpider(c, fx, scored) {
		pos.bek = bekCircuits{}
		fr.holdSpiderPose(&pos, c, bank)
	} else {
		pos.spider = spiderPoseState{}
		pos.bek = bekCircuits{}
		pos.pan, pos.panV = fr.axis(pos.pan, pos.panV, targetPan, coarse*256, math.Max(0, num(c["pan"])-width), math.Min(panMax, num(c["pan"])+width), scored)
		pos.tilt, pos.tiltV = fr.axis(pos.tilt, pos.tiltV, targetTilt, coarse*256, math.Max(0, num(c["tilt"])-height), math.Min(65535, num(c["tilt"])+height), scored)
	}
	pos.panByte, pos.tiltByte = motorByte(pos.pan, pos.panByte), motorByte(pos.tilt, pos.tiltByte)
	out["pan"] = pos.panByte
	out["panFine"] = int(pos.pan) & 255
	out["tilt"] = pos.tiltByte
	out["tiltFine"] = int(pos.tilt) & 255
	finePan, fineTilt := f.fineMotorSources(pyStr(fx["profile"]))
	if finePan {
		out["pan"] = int(pos.pan) >> 8
	}
	if fineTilt {
		out["tilt"] = int(pos.tilt) >> 8
	}

	// Color: the phrase palette blends in over the first two beats; fixtures
	// alternate between a palette entry and its complement. Master RGB caps
	// are respected, so the show never exceeds the user's color limits.
	blend := smooth01(fr.beatInPhrase / 2)
	prev := showPalettes[positiveIndex(fr.phraseIdx-1, len(showPalettes))]
	cur := showPalettes[positiveIndex(fr.phraseIdx, len(showPalettes))]
	pair := 0
	if seed%2 == 0 {
		pair = 1
	}
	pa, pb := prev[pair], cur[pair]
	mix := func(i int) float64 {
		value := pb[i] + (pa[i]-pb[i])*(1-blend)
		if fr.music {
			accent := unit(fr.director.ColorMix * num(c["showAccent"]))
			next := showPalettes[positiveIndex(fr.phraseIdx+1, len(showPalettes))][pair]
			value = value*(1-accent) + next[i]*accent
		}
		return value
	}
	out["red"] = int(clamp255(mix(0) * fr.capR / 255))
	out["green"] = int(clamp255(mix(1) * fr.capG / 255))
	out["blue"] = int(clamp255(mix(2) * fr.capB / 255))

	// White: config.white breathing gently, plus a small transient accent on
	// real audio hits only.
	breath := 0.55 + 0.45*(0.5+0.5*math.Sin(math.Pi*2*cycle))
	out["white"] = int(clamp255(fr.white * math.Min(1, .02+.10*breath+.18*fr.hit)))

	// Light panel axes (8-bit): a gentle sway around center.
	axis := .75 * math.Sin(math.Pi*cycle+float64(seed%8))
	panelWidth, panelHeight := math.Min(34, num(c["width"])/256), math.Min(34, num(c["height"])/256)
	panelCX, panelCY := 128.0, 128.0
	if pyStr(fx["profile"]) == panelProfile {
		// Swing entirely inside the 0..127 position branch, never into rotation.
		panelCX, panelCY = bekPanelPositionMax-panelWidth, bekPanelPositionMax-panelHeight
	}
	panelPan := clamp255(panelCX + panelWidth*axis)
	panelTilt := clamp255(panelCY + panelHeight*.6*axis)
	if scored {
		panelPan, panelTilt = panelCX+pose.panelPan*panelWidth, panelCY+pose.panelTilt*panelHeight
	}
	if !headCircuit {
		pos.panelPan, pos.panelPanV = fr.axis(pos.panelPan, pos.panelPanV, panelPan, math.Min(coarse, 20), panelCX-panelWidth, panelCX+panelWidth, scored)
		pos.panelTilt, pos.panelTiltV = fr.axis(pos.panelTilt, pos.panelTiltV, panelTilt, math.Min(coarse, 20), panelCY-panelHeight, panelCY+panelHeight, scored)
	}
	if pyStr(fx["profile"]) == panelProfile {
		// Owner map: 128+ on A020/A021 selects rotation. Music stays in position.
		pos.panelPan, pos.panelTilt = math.Min(bekPanelPositionMax, pos.panelPan), math.Min(bekPanelPositionMax, pos.panelTilt)
	}
	pos.panelPanByte, pos.panelTiltByte = motorByte(pos.panelPan*256, pos.panelPanByte), motorByte(pos.panelTilt*256, pos.panelTiltByte)
	out["panelPan"] = pos.panelPanByte
	out["panelTilt"] = pos.panelTiltByte
	f.perf.pos[key] = pos

	// LED pattern, one style per fixture, soft floor, bounded by energy.
	pattern := positiveIndex(int(seed/4)+fr.phraseIdx, 4)
	if fr.music {
		pattern = positiveIndex(fr.director.LEDPattern+int(seed/4), 4)
	}
	bpm := f.clock.bpm
	if bpm <= 0 {
		bpm = num(c["bpm"])
	}
	ledPeriod := math.Max(fr.period, bpm/60*8/4.5)
	ledCycle := (totalBeats + offset) / ledPeriod
	for i := 1; i <= 8; i++ {
		env := showLEDEnv(pattern, i-1, ledCycle, fr.beatInPhrase)
		band := fr.bass
		if i%2 == 0 {
			band = fr.high
		}
		level := showLEDFloor + (255-showLEDFloor)*env*math.Min(1, .35+.45*fr.energy+.2*band)
		out["led"+strconv.Itoa(i)] = int(clamp255(level))
	}
	f.programAccents(fr, c, out)
	if fr.music {
		armed, _ := c["showLEDStrobe"].(bool)
		f.lookFrame(fr, fx).scoreLight(c, out, family, bank, armed && f.Running)
	}
	f.renderHeldWave(fr, c, fx, out)
	return out
}
