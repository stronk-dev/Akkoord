//go:build unix

package main

import (
	"os"
	"syscall"
)

// reexec starts this program again in the same process, with the same
// flags and environment (after a restore into place).
func reexec() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	return syscall.Exec(exe, os.Args, os.Environ())
}
