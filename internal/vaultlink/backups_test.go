//go:build linux || darwin

package vaultlink

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/stronk-dev/akkoord/internal/vaultdisk"
)

func testDisk(t *testing.T, root, id string) *vaultdisk.Disk {
	t.Helper()
	processCheck(t, os.MkdirAll(root, 0o700))
	c := vaultdisk.Config{Root: root, ID: id, Budget: 64 << 20}
	processCheck(t, vaultdisk.Init(c))
	d, err := vaultdisk.Open(c)
	processCheck(t, err)
	return d
}

// The backups pool travels over the same lanes as recordings but lands in
// its own folder, is deleted without waiting for a recordings inventory,
// and is never sent to a machine that does not advertise it.
func TestBackupsPool(t *testing.T) {
	ctx := t.Context()
	base := t.TempDir()
	rec := testDisk(t, filepath.Join(base, "pool"), testVault)
	const backupID = "fedcba9876543210fedcba9876543210"
	bak := testDisk(t, filepath.Join(base, "pool", vaultdisk.BackupsDir), backupID)

	hs := newHubServer(t)
	h := hs.hub.Load()
	cctx, cancel := context.WithCancel(ctx)
	done := make(chan error, 1)
	go func() { done <- RunPools(cctx, hs.link(), Pools{Recordings: rec, Backups: bak}, nil) }()
	stop := sync.OnceFunc(func() { cancel(); <-done })
	defer stop()
	processWait(t, "machine connected", func() bool { return h.HasBackups() })

	data := bytes.Repeat([]byte("sealed backup "), 200000) // > 1 MiB: several writes and reads
	sum := sha256.Sum256(data)
	key := "akb-20261218T120000Z-abcdefgh"
	pool := h.Backups()
	processCheck(t, pool.Put(ctx, key, bytes.NewReader(data), int64(len(data)), fmt.Sprintf("%x", sum)))
	if keys, _ := rec.List(ctx); len(keys) != 0 {
		t.Fatal("a backup landed in the recordings pool")
	}
	if keys, err := pool.List(ctx); err != nil || len(keys) != 1 || keys[0] != key {
		t.Fatal("backups inventory", keys, err)
	}
	if keys, err := h.List(ctx); err != nil || len(keys) != 0 {
		t.Fatal("recordings inventory shows backups", keys, err)
	}
	r, err := pool.Get(ctx, key)
	processCheck(t, err)
	got, err := io.ReadAll(r)
	processCheck(t, err)
	if !bytes.Equal(got, data) {
		t.Fatal("read back differs")
	}
	processWait(t, "capacity reported", func() bool { return h.Status().BackupUsed > 0 })
	// The hub is not Ready (no recordings inventory ran), yet retention
	// may delete a backup; a recording delete still waits.
	if err := h.Delete(ctx, key); err == nil {
		t.Fatal("recordings delete before inventory")
	}
	processCheck(t, pool.Delete(ctx, key))
	if keys, _ := bak.List(ctx); len(keys) != 0 {
		t.Fatal("not deleted")
	}

	// A machine without the backups pool never gets a backups operation.
	stop()
	hs2 := newHubServer(t)
	h2 := hs2.hub.Load()
	cctx2, cancel2 := context.WithCancel(ctx)
	done2 := make(chan error, 1)
	go func() { done2 <- RunPools(cctx2, hs2.link(), Pools{Recordings: rec}, nil) }()
	defer func() { cancel2(); <-done2 }()
	processWait(t, "second machine connected", func() bool { return h2.Status().Healthy })
	if h2.HasBackups() {
		t.Fatal("advertised backups without the pool")
	}
	if err := h2.Backups().Put(ctx, key, bytes.NewReader(data), int64(len(data)), fmt.Sprintf("%x", sum)); !errors.Is(err, ErrNoBackups) {
		t.Fatal("backups sent to a machine without the pool:", err)
	}
	if keys, _ := rec.List(ctx); len(keys) != 0 {
		t.Fatal("recordings pool written")
	}
}
