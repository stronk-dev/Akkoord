//go:build linux || darwin

package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/machine"
)

func TestMachineFolders(t *testing.T) {
	r := machineSetup(t)
	dir := t.TempDir()
	_, enrolled := r.startWith(r.code("berging"), t.TempDir(), func(c *machine.Config) {
		c.Spaces = []string{dir}
		c.CatalogueBudgetMiB = 256
	})
	id := <-enrolled
	r.until("connected", func() bool { return r.machine(id).Connected })
	m := r.machine(id)
	var o machine.Offers
	if err := json.Unmarshal(m.Offers, &o); err != nil || len(o.Spaces) != 1 || o.Spaces[0].Mount != dir {
		t.Fatal("missing grant", string(m.Offers))
	}
	path := "/api/admin/machines/" + id + "/folders"
	space := o.Spaces[0].ID
	put := func(body any, wantCode int) {
		t.Helper()
		want(t, r.ad.do("PUT", path, body, nil), wantCode)
	}
	f := machine.Folder{Rev: m.Rev, Class: "catalogue", BudgetMiB: 32, Space: space}
	put(map[string]any{"rev": m.Rev, "class": f.Class, "budget_mib": 32, "space": space, "path": dir}, 400)
	put(machine.Folder{Rev: m.Rev, Class: f.Class, BudgetMiB: 32, Space: dir}, 400)
	put(machine.Folder{Rev: m.Rev, Class: f.Class, BudgetMiB: 257, Space: space}, 400)
	put(machine.Folder{Rev: m.Rev, Class: "backups", BudgetMiB: 32, Space: space}, 409) // -store owns this one
	want(t, newClient(t, r.ts.URL).do("PUT", path, f, nil), 404)
	put(f, 200)
	put(f, 409)
	ready := func(budget int64) bool {
		m := r.machine(id)
		return len(m.Folders) == 1 && m.Folders[0].State == "ready" && m.Folders[0].BudgetMiB == budget && OffersDuty(m.Offers, "class:catalogue")
	}
	r.until("folder made", func() bool { return ready(32) })
	root := filepath.Join(dir, "akkoord", "catalogue")
	if files, err := os.ReadDir(root); err != nil || len(files) != 0 {
		t.Fatal("catalogue started without a duty", err)
	}
	f.BudgetMiB = 64
	f.Rev = r.machine(id).Rev
	put(f, 200)
	r.until("new budget", func() bool { return ready(64) })
	r.duty(id, "class:catalogue", true, 200)
	f.Rev = r.machine(id).Rev
	f.Remove = true
	put(f, 409)
	r.duty(id, "class:catalogue", false, 200)
	f.Rev = r.machine(id).Rev
	put(f, 200)
	r.until("empty folder removed", func() bool {
		return len(r.machine(id).Folders) == 0 && !OffersDuty(r.machine(id).Offers, "class:catalogue")
	})
	if _, err := os.Stat(root); !os.IsNotExist(err) {
		t.Fatal("empty folder still present")
	}
}
