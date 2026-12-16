package main

import (
	"os"
	"strings"
	"testing"
)

// TestNoticesFresh: web/notices.txt was generated from this go.mod. After a
// dependency change, run `make notices` and commit web/notices.txt.
func TestNoticesFresh(t *testing.T) {
	hash, err := GoModHash("../..")
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile("../../web/notices.txt")
	if err != nil {
		t.Fatal("web/notices.txt missing: run `make notices`")
	}
	if !strings.Contains(string(b), "go.mod sha256: "+hash+"\n") {
		t.Fatal("web/notices.txt is stale (go.mod changed): run `make notices` and commit it")
	}
	for _, want := range []string{"This is free and unencumbered software", "Copyright 2009 The Go Authors", "modernc.org/sqlite", "golang.org/x/crypto"} {
		if !strings.Contains(string(b), want) {
			t.Errorf("web/notices.txt lacks %q", want)
		}
	}
}
