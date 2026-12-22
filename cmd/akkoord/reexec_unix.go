//go:build unix

package main

import (
	"errors"
	"net"
	"os"
	"strconv"
	"syscall"
)

// listenFDEnv hands the listening socket to the program started again
// after a restore into place: browsers that reload meanwhile wait in the
// socket's queue instead of getting a refused connection.
const listenFDEnv = "AKKOORD_LISTEN_FD"

// kept holds the handed-over socket open until the exec.
var kept *os.File

// listen opens addr, or takes over the socket of the previous run.
func listen(addr string) (net.Listener, error) {
	if v := os.Getenv(listenFDEnv); v != "" {
		os.Unsetenv(listenFDEnv)
		if fd, err := strconv.Atoi(v); err == nil {
			f := os.NewFile(uintptr(fd), "listener")
			ln, err := net.FileListener(f)
			f.Close()
			if err == nil {
				return ln, nil
			}
		}
	}
	return net.Listen("tcp", addr)
}

// keepListener duplicates the socket so it stays open across Shutdown and
// the exec; -1 when it cannot.
func keepListener(ln net.Listener) int {
	tl, ok := ln.(*net.TCPListener)
	if !ok {
		return -1
	}
	f, err := tl.File()
	if err != nil {
		return -1
	}
	fd := int(f.Fd())
	if _, _, e := syscall.Syscall(syscall.SYS_FCNTL, uintptr(fd), syscall.F_SETFD, 0); e != 0 {
		f.Close()
		return -1
	}
	kept = f
	return fd
}

// reexec starts this program again in the same process, with the same
// flags and environment (after a restore into place), handing over the
// listening socket fd when there is one.
func reexec(fd int) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	env := os.Environ()
	if fd >= 0 {
		env = append(env, listenFDEnv+"="+strconv.Itoa(fd))
	}
	if err := syscall.Exec(exe, os.Args, env); err != nil {
		return errors.Join(errors.New("starting again after the restore"), err)
	}
	return nil
}
