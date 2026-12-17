//go:build !linux

package vaultdisk

import "os"

// Production pool validation relies on the Linux mount namespace.
func mounts(Config, os.FileInfo) (string, error) { return "", ErrUnavailable }
