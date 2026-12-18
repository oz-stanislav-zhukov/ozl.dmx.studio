package dmxstudio

import "math"

// An independent colour phrase for the Energetic light voice. It consumes
// the existing score's confirmed attacks; it does not modify the detector,
// motor scene/step, or any optical effect source.
type studioHueCue struct {
	previous, current int
	mix               float64
	valid             bool
}

type studioHuePhrase struct {
	previous, current int
	index, accents    int
	age               float64
	section           string
	valid             bool
}

const (
	hueEmber = iota
	hueLagoon
	hueViolet
	hueGreen
	hueAmber
)

var studioHuePalettes = [...][2][3]float64{
	{{255, 24, 0}, {238, 0, 31}},   // ember / crimson
	{{0, 151, 252}, {0, 208, 128}}, // lagoon / mint
	{{162, 0, 241}, {0, 39, 255}},  // violet / deep blue
	{{0, 231, 19}, {0, 114, 219}},  // green / ice
	{{253, 114, 0}, {208, 0, 150}}, // amber / magenta
}

func studioHueRoute(section string, tone int) [4]int {
	switch section {
	case "build":
		return [4]int{hueViolet, hueAmber, hueEmber, hueLagoon}
	case "drop":
		return [4]int{hueAmber, hueLagoon, hueGreen, hueViolet}
	}
	switch tone {
	case toneBass:
		return [4]int{hueEmber, hueLagoon, hueViolet, hueGreen}
	case toneBright:
		return [4]int{hueGreen, hueViolet, hueAmber, hueLagoon}
	default:
		return [4]int{hueLagoon, hueGreen, hueEmber, hueViolet}
	}
}

func (p *studioHuePhrase) tick(section string, onset, downbeat bool, tone int, dt float64) studioHueCue {
	p.age += math.Max(0, math.Min(1/frameRate, dt))
	if section == "break" {
		p.section, p.accents = "break", 0
		return studioHueCue{}
	}
	route := studioHueRoute(section, tone)
	if !p.valid {
		// An initial look is a steady colour, not an attack.
		p.valid, p.section, p.age = true, section, 1
		p.previous, p.current = route[0], route[0]
	}
	if onset {
		p.accents = min(8, p.accents+1)
		enter := section != p.section
		// A musical answer every group of confirmed hits. The downbeat can
		// bring the answer earlier, but never creates one without an onset.
		ready := p.accents >= 6 || (p.accents >= 4 && downbeat)
		if p.age >= .72 && (enter || ready) {
			next := (p.index + 1) % len(route)
			if enter {
				next = 0
			}
			if route[next] == p.current {
				next = (next + 1) % len(route)
			}
			p.previous, p.current, p.index = p.current, route[next], next
			p.section, p.accents, p.age = section, 0, 0
		}
	}
	return studioHueCue{previous: p.previous, current: p.current, mix: smooth01(p.age / .36), valid: true}
}

func (s studioHueCue) color(bank int) [3]float64 {
	return scoreBlendRGB(studioHuePalettes[s.previous][bank%2], studioHuePalettes[s.current][bank%2], s.mix)
}
