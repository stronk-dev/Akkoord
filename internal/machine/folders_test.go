//go:build linux || darwin

package machine

import (
	"os"
	"path/filepath"
	"testing"
)

func TestManagedFolderConfinement(t *testing.T) {
	for _, path := range []string{"relative", "/", "/one/../two", "/srv/./a", ""} {
		if checkSpaces([]string{path}) == nil {
			t.Fatalf("allowed %q", path)
		}
	}
	dir, outside := t.TempDir(), t.TempDir()
	c := Config{Spaces: []string{dir}, CatalogueBudgetMiB: 32}
	f := Folder{Class: "catalogue", Rev: 1, Space: c.spaces()[0].ID, BudgetMiB: 16}
	apply := func(req Folder) Assignment {
		var a Assignment
		c.applyFolders([]Folder{req}, &a)
		return a
	}
	for _, bad := range []Folder{
		{Class: "../other", Rev: 1, Space: f.Space, BudgetMiB: 16},
		{Class: "catalogue", Rev: 1, Space: outside, BudgetMiB: 16},
		{Class: "catalogue", Rev: 1, Space: f.Space, BudgetMiB: 33},
		{Class: "catalogue", Rev: 1, Space: f.Space, BudgetMiB: 0},
	} {
		if apply(bad).catalogue.path != "" || len(c.pools) != 0 {
			t.Fatal("bad grant accepted")
		}
	}
	parent := filepath.Join(dir, "akkoord")
	if _, err := os.Stat(parent); !os.IsNotExist(err) {
		t.Fatal("created a directory for a refused offer")
	}
	for _, p := range []string{parent, filepath.Join(parent, "catalogue")} {
		if err := os.Symlink(outside, p); err != nil {
			t.Fatal(err)
		}
		if apply(f).catalogue.path != "" {
			t.Fatal("followed symlink", p)
		}
		if entries, err := os.ReadDir(outside); err != nil || len(entries) != 0 {
			t.Fatal("escaped the grant")
		}
		if err := os.Remove(p); err != nil {
			t.Fatal(err)
		}
		if p == parent {
			if err := os.Mkdir(parent, 0700); err != nil {
				t.Fatal(err)
			}
		}
	}
	c.Catalogue = outside
	if apply(f).catalogue.path != "" {
		t.Fatal("overrode a pinned catalogue")
	}
	c.Catalogue = ""
	a := apply(f)
	if a.catalogue.path != filepath.Join(parent, "catalogue") || a.catalogue.budget != 16 || !c.folders[0].Empty {
		t.Fatal("missing catalogue", a, c.folders)
	}
	f.BudgetMiB = 24
	if a.key() == apply(f).key() {
		t.Fatal("a running lane would miss the budget change")
	}
	data := filepath.Join(a.catalogue.path, "data")
	if err := os.WriteFile(data, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	f.Remove = true
	if apply(f).catalogue.path == "" || c.folders[0].State != "notempty" {
		t.Fatal("detached a nonempty folder")
	}
	if b, err := os.ReadFile(data); err != nil || string(b) != "existing" {
		t.Fatal("lost data")
	}
	c.Spaces = nil
	if apply(f).catalogue.path != "" {
		t.Fatal("used a withdrawn grant")
	}
}

func TestManagedFolderBudgets(t *testing.T) {
	dir := t.TempDir()
	c := Config{Spaces: []string{dir}}
	space := c.spaces()[0].ID
	var a Assignment
	c.applyFolders([]Folder{{Class: "recordings", Rev: 1, Space: space, BudgetMiB: 32}, {Class: "backups", Rev: 2, Space: space, BudgetMiB: 16}}, &a)
	if a.recordings.budget != 32 || a.backups.budget != 16 || a.backups.path != filepath.Join(dir, "akkoord", "backups") || a.recordings.path != filepath.Join(dir, "akkoord", "recordings") {
		t.Fatalf("wrong allocation: %+v", a)
	}
	if len(c.pools) != 2 || len(c.pools[0].Classes) != 2 || c.pools[0].Classes[1] != "media" {
		t.Fatal("media must follow recordings")
	}
}
