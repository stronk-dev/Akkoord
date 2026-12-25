package vaultcodec

import (
	"bytes"
	"io"
	"testing"
)

// A store that held originals before the codec wrapped it (the S3 bucket)
// keeps reading them as they are, ranges included, while new objects are
// written sealed. Switching the active key off and on changes only what is
// written next.
func TestLegacyPlainObjectsAndActiveKeySwitch(t *testing.T) {
	b, cfg, data := setup(t, "a")
	cfg.AllowPlain = true
	s := openStore(t, b, cfg)
	ctx := t.Context()
	// A raw object written straight to the backend, as before.
	check(t, b.Local.Put(ctx, "old", bytes.NewReader(data), int64(len(data)), digest(data)))
	readAll(t, s, "old", data)
	if n, err := s.Stat(ctx, "old"); err != nil || n != int64(len(data)) {
		t.Fatalf("legacy stat %d %v", n, err)
	}
	if info, err := s.Inspect(ctx, "old"); err != nil || info.Format != "" || info.KeyID != "" {
		t.Fatalf("legacy inspect %+v %v", info, err)
	}
	r, err := s.GetUncached(ctx, "old")
	check(t, err)
	_, err = r.Seek(chunkSize+5, io.SeekStart)
	check(t, err)
	p := make([]byte, 9)
	_, err = io.ReadFull(r, p)
	check(t, err)
	r.Close()
	if !bytes.Equal(p, data[chunkSize+5:chunkSize+14]) {
		t.Fatal("legacy range changed bytes")
	}
	// A tiny raw object, shorter than a header.
	check(t, b.Local.Put(ctx, "tiny", bytes.NewReader([]byte("ID3")), 3, digest([]byte("ID3"))))
	readAll(t, s, "tiny", []byte("ID3"))

	put(t, s, "sealed", data)
	if info, err := s.Inspect(ctx, "sealed"); err != nil || info.KeyID != "a" {
		t.Fatalf("new object not sealed %+v %v", info, err)
	}
	if s.ActiveKey() != "a" {
		t.Fatal("active key")
	}
	check(t, s.SetActiveKey(""))
	put(t, s, "plain", data)
	if info, err := s.Inspect(ctx, "plain"); err != nil || info.KeyID != "" || info.Format != version {
		t.Fatalf("switched off still sealed %+v %v", info, err)
	}
	if err := s.SetActiveKey("integrity"); err == nil {
		t.Fatal("integrity key accepted as an encryption key")
	}
	if err := s.SetActiveKey("missing"); err == nil {
		t.Fatal("missing key accepted")
	}
	check(t, s.SetActiveKey("a"))
	put(t, s, "again", data)
	for _, k := range []string{"old", "sealed", "plain", "again"} {
		readAll(t, s, k, data)
	}
	// Without AllowPlain, a raw object fails closed as before.
	cfg.AllowPlain = false
	strict := openStore(t, b, cfg)
	if _, err := strict.Stat(ctx, "old"); err == nil {
		t.Fatal("strict codec read a raw object")
	}
}
