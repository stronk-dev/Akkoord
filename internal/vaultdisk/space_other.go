//go:build !linux && !darwin

package vaultdisk

import "os"

func singleLink(os.FileInfo) bool       { return false }
func available(*os.Root) (int64, error) { return 0, ErrUnavailable }
