//go:build !(linux || darwin)

package updater

import "os"

func diskFree(string) (uint64, bool) { return 0, false }
func owner(os.FileInfo, string)      {}
