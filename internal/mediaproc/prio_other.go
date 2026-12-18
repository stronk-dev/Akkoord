//go:build !linux && !darwin

package mediaproc

import "os/exec"

func lowerPriority(int) {}

func ownGroup(*exec.Cmd) {}
