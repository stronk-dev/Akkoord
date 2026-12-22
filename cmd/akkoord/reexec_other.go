//go:build !unix

package main

import (
	"errors"
	"net"
)

func listen(addr string) (net.Listener, error) { return net.Listen("tcp", addr) }

func keepListener(net.Listener) int { return -1 }

// reexec: start the program again by hand on this system.
func reexec(int) error { return errors.New("restored into place: start Akkoord again") }
