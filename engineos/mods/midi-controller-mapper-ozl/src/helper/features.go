package main

import (
	midimapper "github.com/Cd1s/EngineX-OS/docs/mods/src/midi-controller-mapper"
	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

// ozl.dmx.studio derivative installed only in the MIDI Mapper mod directory:
// the stock 1.2.0 mapper plus a loopback "remote-seek" action for Studio.
var features = map[string]func(modkit.Env) (modkit.Feature, error){"midi-controller-mapper": midimapper.New}
