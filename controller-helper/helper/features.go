package main

import (
	dmxstudio "github.com/Cd1s/EngineX-OS/docs/mods/src/dmx-studio"
	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

// This derivative is installed only in the DMX Studio mod directory. Other
// installed mods retain their own original helper binaries and dispatch tables.
var features = map[string]func(modkit.Env) (modkit.Feature, error){"dmx-studio": dmxstudio.New}
