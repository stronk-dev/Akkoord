//go:build linux || darwin

package mediaproc

import (
	"os/exec"
	"syscall"
)

// lowerPriority makes an ffmpeg job yield to the web server (nice 10).
func lowerPriority(pid int) { syscall.Setpriority(syscall.PRIO_PROCESS, pid, 10) }

// ownGroup runs cmd in a process group of its own, and cancelling kills the
// whole group (nothing it started may hold on to our pipes).
func ownGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
}
