package dmxstudio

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
