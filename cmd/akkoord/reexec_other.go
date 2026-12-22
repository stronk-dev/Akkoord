//go:build !unix

package main

import "errors"

// reexec: start the program again by hand on this system.
func reexec() error { return errors.New("restored into place: start Akkoord again") }
