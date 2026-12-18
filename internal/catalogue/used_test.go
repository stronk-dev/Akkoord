package catalogue

import (
	"crypto/rand"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The used space of the temp folder's file system moves when a file there
// grows: the database steps' fallback liveness signal.
func TestTempUsedMoves(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("SQLITE_TMPDIR", dir)
	if tempFolder() != dir {
		t.Fatalf("temp folder %s, want %s", tempFolder(), dir)
	}
	before := tempUsed()
	if before < 0 {
		t.Skip("file system size unknown here")
	}
	f, err := os.Create(filepath.Join(dir, "spill"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	buf := make([]byte, 16<<20)
	rand.Read(buf)
	if _, err := f.Write(buf); err != nil {
		t.Fatal(err)
	}
	f.Sync()
	for i := 0; i < 50 && tempUsed() == before; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if tempUsed() == before {
		t.Fatal("used space did not move after writing 16 MiB")
	}
}
