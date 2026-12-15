//go:build !linux && !darwin

package server

import "os/exec"

func lowerPriority(int) {}

func ownGroup(*exec.Cmd) {}
