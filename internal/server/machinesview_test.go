package server

import (
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type overviewReply struct {
	Summary struct {
		OnlyApp  bool `json:"only_app"`
		Problems []struct {
			Name, Code   string
			Consequences []ovConsequence
		}
		Does []struct {
			Name     string
			Subjects []string
		}
		Reserve []string
	}
	Machines []struct {
		ID, Name, Status string
		Builtin          bool
		Rows             []ovRow
	}
	Subjects []ovSubject
}

func (o overviewReply) row(machine, subject string) (ovRow, bool) {
	for _, m := range o.Machines {
		if m.ID == machine {
			for _, r := range m.Rows {
				if r.Subject == subject {
					return r, true
				}
			}
		}
	}
	return ovRow{}, false
}

func (o overviewReply) cell(subject, machine string) ovCell {
	for _, s := range o.Subjects {
		if s.Subject == subject {
			return s.Cells[machine]
		}
	}
	return ovCell{}
}

func (o overviewReply) subject(id string) (ovSubject, bool) {
	for _, s := range o.Subjects {
		if s.Subject == id {
			return s, true
		}
	}
	return ovSubject{}, false
}

// One snapshot for Beheer → Machines: Deze server first as a machine with
// its rows and the reasons it keeps fixed kinds, a linked machine with the
// kinds it offers, the matrix with Deze server as reserve, and a pause
// with its consequence in the summary.
func TestMachinesOverview(t *testing.T) {
	r := machineSetup(t, WithFFmpeg("/bin/false", ""))
	get := func() overviewReply {
		t.Helper()
		var o overviewReply
		want(t, r.ad.do("GET", "/api/admin/machines/overview", nil, &o), 200)
		return o
	}
	o := get()
	if !o.Summary.OnlyApp || len(o.Machines) != 1 || !o.Machines[0].Builtin || o.Machines[0].ID != store.AppMachine || o.Machines[0].Status != "connected" {
		t.Fatalf("only Deze server: %+v", o)
	}
	for sub, why := range map[string]string{"job:probe": "upload", "job:mclean": "location", "class:db": "always"} {
		if row, ok := o.row("app", sub); !ok || !row.Held || !row.Fixed || row.Why != why {
			t.Fatalf("%s stays here with a reason: %+v", sub, row)
		}
	}
	// Every other kind can be placed (M10e): nothing else is fixed.
	for _, sub := range []string{"job:mprep", "job:align", "job:align-vocal", "job:mstream"} {
		if row, ok := o.row("app", sub); !ok || row.Fixed {
			t.Fatalf("%s can be placed: %+v", sub, row)
		}
	}
	if row, _ := o.row("app", "job:parts"); row.Held || row.Can || row.Why != "no_model" {
		t.Fatalf("no Partijen model here: %+v", row)
	}
	if row, _ := o.row("app", "job:peaks"); !row.Held || row.Reserve != 0 {
		t.Fatalf("peaks here alone: %+v", row)
	}

	id, _ := r.fakeMachine("kelder", "peaks", "proxy", "rlow", "mstream")
	o = get()
	if o.Summary.OnlyApp || len(o.Machines) != 2 || o.Machines[0].ID != store.AppMachine {
		t.Fatalf("Deze server first, then kelder: %+v", o.Machines)
	}
	if row, ok := o.row(id, "job:peaks"); !ok || row.Held || !row.Can {
		t.Fatalf("kelder offers peaks, unticked: %+v", row)
	}
	if row, ok := o.row(id, "job:mstream"); !ok || row.Held || !row.Can {
		t.Fatalf("kelder offers video copies, unticked: %+v", row)
	}
	if _, ok := o.row(id, "job:mclean"); ok {
		t.Fatal("a kind that stays on Deze server is not offered on kelder")
	}
	if row, _ := o.row(id, "class:catalogue"); row.Can || row.Why != "no_folder" {
		t.Fatalf("no catalogue folder on kelder: %+v", row)
	}
	// Bewaren also lists photos and videos (they follow the recordings
	// tick) and database backups.
	if row, ok := o.row(id, "class:media"); !ok || row.Held || row.With != "class:recordings" || row.Group != "keep" {
		t.Fatalf("kelder: photos and videos with the recordings: %+v", row)
	}
	if row, ok := o.row(id, "class:backups"); !ok || row.Can || row.Why != "no_folder" {
		t.Fatalf("kelder: no folder for backups: %+v", row)
	}
	if row, ok := o.row("app", "class:backups"); !ok || row.Held || row.Why != "backups_elsewhere" {
		t.Fatalf("Deze server keeps no backups of its own: %+v", row)
	}
	if _, ok := o.subject("backups"); !ok {
		t.Fatal("the overview has a backups row")
	}
	// No datasets on: the catalogue is off here, not "can".
	if c := o.cell("catalogue", "app"); c.Mark != "off" || c.Why != "none" {
		t.Fatalf("catalogue without datasets: %+v", c)
	}
	r.duty(id, "job:peaks", true, 200)
	o = get()
	// Waveforms and listening copies placed apart: two rows, not one.
	if _, ok := o.subject("audio"); ok {
		t.Fatalf("audio should split while its kinds are placed apart")
	}
	if c := o.cell("job:peaks", "app"); c.Mark != "reserve" {
		t.Fatalf("Deze server is reserve for waveforms: %+v", c)
	}
	if c := o.cell("job:proxy", "app"); c.Mark != "does" {
		t.Fatalf("Deze server makes listening copies: %+v", c)
	}
	r.duty(id, "job:proxy", true, 200)
	if c := get().cell("job:rlow", "app"); c.Mark != "does" {
		t.Fatalf("low copy must keep its own placement: %+v", c)
	}
	r.duty(id, "job:rlow", true, 200)
	o = get()
	if row, _ := o.row("app", "job:peaks"); !row.Held || row.Reserve != 60 {
		t.Fatalf("Deze server is reserve after 60 s: %+v", row)
	}
	if c := o.cell("audio", id); c.Mark != "does" {
		t.Fatalf("kelder makes waveforms: %+v", c)
	}
	if c := o.cell("audio", "app"); c.Mark != "reserve" || c.Delay != 60 {
		t.Fatalf("Deze server as reserve: %+v", c)
	}
	if c := o.cell("parts", "app"); c.Mark != "no" || c.Why != "no_model" {
		t.Fatalf("Partijen cannot run here: %+v", c)
	}
	if len(o.Summary.Does) != 1 || o.Summary.Does[0].Name != "kelder" || len(o.Summary.Does[0].Subjects) != 1 || o.Summary.Does[0].Subjects[0] != "audio" || len(o.Summary.Reserve) != 1 {
		t.Fatalf("summary: %+v", o.Summary)
	}

	r.pause(id, true, 200)
	o = get()
	if len(o.Summary.Problems) != 1 || o.Summary.Problems[0].Code != "paused" || len(o.Summary.Problems[0].Consequences) != 3 ||
		o.Summary.Problems[0].Consequences[0].Code != "app_takes_over" || o.Summary.Problems[0].Consequences[0].Delay != 60 {
		t.Fatalf("pause and its consequence: %+v", o.Summary.Problems)
	}
}
