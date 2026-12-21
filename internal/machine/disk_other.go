//go:build !(linux || darwin)

package machine

import "os"

func spaceDevice(os.FileInfo, string) (uint64, string) { return 0, "" }
func ownedFolder(os.FileInfo, uint64) bool             { return false }

func diskSpace(string) (uint64, uint64) { return 0, 0 }
