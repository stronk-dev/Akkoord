package vaultlink

import (
	"os"
	"path/filepath"
	"testing"
)

// Rule 5 (band leader's decision, 24 Dec 2026): object encryption is on by
// default and the admin may switch it off. A store that never had settings
// starts encrypted; a store whose settings chose plaintext keeps that choice.
func TestNewStoreEncryptsByDefaultAndKeepsAnExistingChoice(t *testing.T) {
	dir := t.TempDir()
	c, err := InitConfig(dir)
	if err != nil {
		t.Fatal(err)
	}
	if c.ActiveKey == "" {
		t.Fatal("a new store must start with an active encryption key")
	}
	if b, err := os.ReadFile(filepath.Join(dir, "keys", c.ActiveKey+".key")); err != nil || len(b) != 32 {
		t.Fatalf("active key file: %d bytes, %v", len(b), err)
	}
	read, err := ReadConfig(dir)
	if err != nil || read.ActiveKey != c.ActiveKey {
		t.Fatalf("read back %+v, %v", read, err)
	}

	// The admin switched it off (empty active key): new writes stay plaintext,
	// and nothing turns it back on behind their back.
	read.ActiveKey = ""
	if err := WriteConfig(dir, read); err != nil {
		t.Fatal(err)
	}
	again, err := ReadConfig(dir)
	if err != nil || again.ActiveKey != "" {
		t.Fatalf("plaintext choice not kept: %+v, %v", again, err)
	}
	if _, err := InitConfig(dir); err == nil {
		t.Fatal("InitConfig must refuse a folder that already holds keys")
	}
}
