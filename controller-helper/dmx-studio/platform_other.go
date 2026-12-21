//go:build !linux

package dmxstudio

import "errors"

// Builds that are not the console (the browser stage) have no DMX adapters,
// no ALSA MIDI and no system readings. They only render frames.
var errNoDevice = errors.New("not available outside the console")

func openSerial(string) (adapter, error)        { return nil, errNoDevice }
func openUDP(string, int) (adapter, error)      { return nil, errNoDevice }
func openUDMX(int, int) (adapter, error)        { return nil, errNoDevice }
func openPanelMIDI() (panelMIDI, error)         { return nil, errNoDevice }
func openALSAMIDISink() (midiSink, error)       { return nil, errNoDevice }
func (f *Feature) systemStatus() map[string]any { return nil }
func (f *Feature) systemLoop() {
	defer close(f.systemDone)
	<-f.stop
}
