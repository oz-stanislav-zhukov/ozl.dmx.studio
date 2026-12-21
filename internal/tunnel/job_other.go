//go:build !windows

package tunnel

import "os/exec"

func bindToStudio(*exec.Cmd) {}
