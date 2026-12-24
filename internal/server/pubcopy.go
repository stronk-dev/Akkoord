package server

import (
	"errors"
	"io"
	"os"
)

// cleanAudio writes src without its container tags to dst (not yet built).
func cleanAudio(src io.ReaderAt, size int64, dst *os.File) error {
	return errors.New("not built")
}

func oggCRC(b []byte) uint32 { return 0 }
