package server

// Beheer → Machines as one snapshot (DESIGN §9, One machines page). Every
// machine, Deze server included, has the same rows: what it keeps and what
// it makes, whether it does it now, whether it could, and why not. The
// client words the fixed codes; bytes are numbers.
//
//	GET /api/admin/machines/overview → {listener, listen, summary, machines, subjects, attention}

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"slices"
	"strings"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// Kinds in the order a card lists them. Placeable on a machine: the
// derivations of workKinds and Partijen. The rest stay on this server for a
// stated reason (fixedKinds).
var (
	overviewKinds = []string{"peaks", "proxy", "rlow", "short", "chapter", "publish", "parts", "mstream", "align", "align-vocal", "mprep", "mclean", "probe"}
	fixedKinds    = map[string]string{
		"probe":  "upload",   // reads a fresh upload where it lands
		"mclean": "location", // removes location data before anything leaves
	}
)

// Overview subjects: kinds that always travel together share one row.
var overviewSubjects = []struct {
	ID, Group string
	Rows      []string
}{
	{"db", "keep", []string{"class:db"}},
	{"recordings", "keep", []string{"class:recordings"}},
	{"media", "keep", []string{"class:media"}},
	{"video_original", "keep", []string{"class:video"}},
	{"catalogue", "keep", []string{"class:catalogue"}},
	{"backups", "keep", []string{"class:backups"}},
	{"audio", "make", []string{"job:peaks", "job:proxy", "job:rlow"}},
	{"renders", "make", []string{"job:short", "job:chapter", "job:publish"}},
	{"parts", "make", []string{"job:parts"}},
	{"video", "make", []string{"job:mstream"}},
	{"align", "make", []string{"job:align", "job:align-vocal"}},
	{"mprep", "make", []string{"job:mprep"}},
	{"mclean", "make", []string{"job:mclean"}},
	{"probe", "make", []string{"job:probe"}},
}

type ovCounts struct {
	Queued int64 `json:"queued"`
	Leased int64 `json:"leased"`
	Failed int64 `json:"failed"`
}

// ovRow is one line of a machine's checklist. Why is a fixed code: for a
// row that cannot be ticked, why not; for a fixed row, why it stays.
type ovRow struct {
	Subject  string    `json:"subject"`
	Group    string    `json:"group"` // keep | make
	Held     bool      `json:"held"`
	Can      bool      `json:"can"`
	Fixed    bool      `json:"fixed,omitempty"`
	With     string    `json:"with,omitempty"` // follows that row's tick (media with recordings)
	Why      string    `json:"why,omitempty"`
	Reserve  int64     `json:"reserve_s,omitempty"`  // Deze server as reserve: the delay
	Fallback int64     `json:"fallback_s,omitempty"` // the kind's reserve delay
	Rev      int64     `json:"rev,omitempty"`        // the kind's placement revision
	Status   string    `json:"status,omitempty"`
	Mode     string    `json:"mode,omitempty"`    // class:recordings held: none | copy | only | returning
	Bands    int64     `json:"bands,omitempty"`   // bands with their own choice
	Left     int64     `json:"left,omitempty"`    // objects still on the machine
	Cleanup  int64     `json:"cleanup,omitempty"` // retired keys still to delete there
	Running  int64     `json:"running,omitempty"` // jobs of this kind running on this machine
	Counts   *ovCounts `json:"counts,omitempty"`  // the kind's queue, all machines
	P50      int64     `json:"p50_ms,omitempty"`
	PerHour  int64     `json:"p50_hour_ms,omitempty"`
}

type ovFolder struct {
	Class    string `json:"class"`
	DiskFree int64  `json:"disk_free"`
	Total    int64  `json:"total,omitempty"`
	Used     int64  `json:"used,omitempty"`
	OK       bool   `json:"ok"`
	Reason   string `json:"reason,omitempty"`
}

// ovConsequence: what happens to one held duty while its machine is
// paused or unreachable.
type ovConsequence struct {
	Subject string `json:"subject"`
	Code    string `json:"code"` // app_takes_over | other_machine | waits | copies_wait | online | backups_wait
	Delay   int64  `json:"delay_s,omitempty"`
	Waiting int64  `json:"waiting,omitempty"`
}

type ovMachine struct {
	StatusAccount int64 `json:"status_account,omitempty"`
	machineView
	Builtin bool `json:"builtin"`
	Health  struct {
		Folders []ovFolder `json:"folders"`
		CPUs    int        `json:"cpus,omitempty"`
		FFmpeg  bool       `json:"ffmpeg"`
	} `json:"health"`
	Rows         []ovRow         `json:"rows"`
	Consequences []ovConsequence `json:"consequences,omitempty"`
}

type ovCell struct {
	Mark    string `json:"mark"` // does | reserve | can | fixed | off | no
	Delay   int64  `json:"delay_s,omitempty"`
	Running int64  `json:"running,omitempty"`
	Why     string `json:"why,omitempty"`
}

type ovSubject struct {
	Subject string            `json:"subject"`
	Group   string            `json:"group"`
	Waiting int64             `json:"waiting,omitempty"` // queued with no machine that can take them now
	Cells   map[string]ovCell `json:"cells"`
}

type ovProblem struct {
	Machine      string          `json:"machine"`
	Name         string          `json:"name"`
	Code         string          `json:"code"` // unreachable | expired | paused
	Since        int64           `json:"since,omitempty"`
	Consequences []ovConsequence `json:"consequences"`
}

type ovDoes struct {
	Machine  string   `json:"machine"`
	Name     string   `json:"name"`
	Subjects []string `json:"subjects"`
}

type ovSummary struct {
	OnlyApp  bool        `json:"only_app"`
	Problems []ovProblem `json:"problems"`
	Waiting  []ovSubject `json:"waiting"`
	Does     []ovDoes    `json:"does"`
	Reserve  []string    `json:"reserve"` // subjects Deze server takes over after a delay
}

type ovAttention struct {
	Code    string `json:"code"` // failed | waiting
	Subject string `json:"subject"`
	N       int64  `json:"n"`
}

// runnerMachine maps a job's runner id to its machine id: this server's
// lanes record "local", "storage" or a test stand-in, a machine's Partijen
// lane "<id>:parts".
func runnerMachine(runner string) string {
	switch runner {
	case "", "local", "storage", "fake-parts":
		return store.AppMachine
	}
	id, _ := strings.CutSuffix(runner, ":parts")
	return id
}

// appOffers: the job kinds this server can make (its ffmpeg) and the
// fixed kinds it always does.
func (s *server) appCan(kind string) bool {
	switch {
	case kind == "parts":
		return false
	case slices.Contains(workKinds, kind):
		return s.localKind(kind)
	}
	_, fixed := fixedKinds[kind]
	return fixed
}

func (s *server) adminMachinesOverview(w http.ResponseWriter, r *http.Request) {
	// A finished "Niet hier" shows at once on the open page (it polls),
	// not only at the next minute's sweep.
	s.returnSweep(r.Context())
	ov, err := s.machinesOverview(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ov)
}

func (s *server) machinesOverview(ctx context.Context) (map[string]any, error) {
	ms, err := s.st.Machines(ctx)
	if err != nil {
		return nil, err
	}
	ps, err := s.st.JobPlacements(ctx)
	if err != nil {
		return nil, err
	}
	place := map[string]store.JobPlacement{}
	if samples, err := s.st.JobSamples(ctx); err == nil {
		for i := range ps {
			ps[i].P50, ps[i].PerHour = medianRun(samples[ps[i].Kind])
		}
	}
	for _, p := range ps {
		place[p.Kind] = p
	}
	leased, _ := s.st.LeasedByRunner(ctx)
	running := map[string]map[string]int64{} // kind → machine → n
	for kind, by := range leased {
		running[kind] = map[string]int64{}
		for runner, n := range by {
			running[kind][runnerMachine(runner)] += n
		}
	}
	open := map[string]bool{}
	listen := []string{}
	listener := "off"
	if l := s.machines; l != nil {
		open = l.connected()
		listen = l.listenView()
		listener = "on"
		if l.err != "" && len(l.addrs) == 0 {
			listener = "failed"
		}
	}
	duties := s.duties()
	paused, _ := s.st.PausedMachines(ctx)
	remote := s.remoteKinds()
	where := s.catalogueWhere(ctx)
	storage := s.vault != nil && s.vault.storage != nil

	// A machine that can take work now: connected, not paused.
	working := func(id string) bool {
		if id == store.AppMachine {
			return true
		}
		for _, m := range ms {
			if m.ID == id {
				return m.State == "active" && s.machineStatus(m, open[id]) != "unreachable" && s.machineStatus(m, open[id]) != "expired" && !paused[id]
			}
		}
		return false
	}

	var out []ovMachine
	var revoked []ovMachine
	for _, m := range ms {
		ds := duties[m.ID]
		if ds == nil {
			ds = []string{}
		}
		v := ovMachine{machineView: machineView{Machine: m, Duties: ds}}
		v.Builtin = m.Transport == "builtin"
		v.Health.Folders = []ovFolder{}
		v.Rows = []ovRow{}
		if v.Builtin {
			v.Status, v.Connected = "connected", true
			v.Version = appVersion()
			v.Seen = s.now().Unix()
			v.Health.FFmpeg = s.ffEnabled()
			v.Health.Folders = s.appFolders(ctx)
			v.Rows = s.appRows(ctx, ds, place, running, where)
			out = append([]ovMachine{v}, out...)
			continue
		}
		v.Status, v.Connected = s.machineStatus(m, open[m.ID]), open[m.ID]
		if m.State == "revoked" {
			revoked = append(revoked, v)
			continue
		}
		v.StatusAccount = s.st.MachineReader(ctx, m.ID)
		v.Folders, err = s.st.MachineFolders(ctx, m.ID)
		if err != nil {
			return nil, err
		}
		var o machine.Offers
		json.Unmarshal(m.Offers, &o)
		v.Health.CPUs = o.CPUs
		for _, ch := range o.Processing.Checks {
			if ch.Name == "ffmpeg" && ch.OK {
				v.Health.FFmpeg = true
			}
		}
		for _, p := range o.Pools {
			for _, c := range p.Classes {
				v.Health.Folders = append(v.Health.Folders, ovFolder{Class: c, DiskFree: int64(p.Free), Total: int64(p.Total), OK: p.OK, Reason: p.Reason})
			}
		}
		v.Rows = machineRows(m, o, ds, place, running, storage, s.originalsOnMachine(ctx), where)
		if slices.Contains(ds, "class:recordings") {
			mode, bands, left, cleanup := s.recordingsMode(ctx)
			for i := range v.Rows {
				if v.Rows[i].Subject == "class:recordings" || v.Rows[i].Subject == "class:media" {
					v.Rows[i].Mode, v.Rows[i].Bands, v.Rows[i].Left, v.Rows[i].Cleanup = mode, bands, left, cleanup
					v.Rows[i].Status = map[string]string{"none": "", "returning": "returning", "copy": "copy", "only": "original"}[mode]
				}
			}
		}
		if v.Status == "unreachable" || v.Status == "expired" || paused[m.ID] {
			v.Consequences = consequences(m.ID, ds, place, duties, working)
			// A folder or the S3 bucket keeps its own copy going too.
			if s.st.BackupFolder(ctx).Path != "" || s.st.BackupS3(ctx).Dest != "" {
				for i := range v.Consequences {
					if v.Consequences[i].Code == "backups_wait" {
						v.Consequences[i].Code = "backups_others"
					}
				}
			}
		}
		out = append(out, v)
	}

	video, err := s.videoReport(ctx, false)
	if err != nil {
		return nil, err
	}
	for i := range out {
		m := &out[i]
		if m.Builtin {
			for j := range m.Rows {
				if m.Rows[j].Subject == "class:video" {
					m.Rows[j].Held = video.LocalHome
				}
			}
		} else if slices.Contains(m.Duties, "class:recordings") {
			m.Rows = append(m.Rows, ovRow{Subject: "class:video", Group: "keep", Can: true, Held: video.WorkerHome})
		}
	}

	// The matrix: one row per subject, one cell per active machine.
	// A merged subject whose kinds are placed differently is shown kind by
	// kind, so a cell never hides who is reserve for which kind.
	subjects := []ovSubject{}
	for _, sub := range overviewSubjects {
		if len(sub.Rows) > 1 && !samePlacement(out, sub.Rows) {
			for _, k := range sub.Rows {
				row := ovSubject{Subject: k, Group: sub.Group, Cells: map[string]ovCell{}}
				for _, m := range out {
					row.Cells[m.ID] = cell(m.Rows, []string{k})
				}
				subjects = append(subjects, row)
			}
			continue
		}
		row := ovSubject{Subject: sub.ID, Group: sub.Group, Cells: map[string]ovCell{}}
		for _, m := range out {
			row.Cells[m.ID] = cell(m.Rows, sub.Rows)
		}
		if sub.ID == "parts" {
			if p := place["parts"]; p.Queued > 0 && !anyWorking(p.Machines, working) {
				row.Waiting = p.Queued
			}
		}
		subjects = append(subjects, row)
	}

	// The summary: problems first, then what each machine does.
	sum := ovSummary{OnlyApp: len(out) == 1, Problems: []ovProblem{}, Waiting: []ovSubject{}, Does: []ovDoes{}, Reserve: []string{}}
	for _, m := range out {
		if m.Builtin {
			continue
		}
		code := ""
		switch {
		case m.Status == "unreachable", m.Status == "expired":
			code = m.Status
		case m.Paused != 0:
			code = "paused"
		}
		if code != "" {
			since := m.Seen
			if code == "paused" {
				since = m.Paused
			}
			sum.Problems = append(sum.Problems, ovProblem{Machine: m.ID, Name: m.Name, Code: code, Since: since, Consequences: m.Consequences})
		}
		// What it does: a merged subject when it holds all of its kinds,
		// else the kinds it holds ("job:peaks").
		d := ovDoes{Machine: m.ID, Name: m.Name, Subjects: []string{}}
		for _, sub := range overviewSubjects {
			var held []string
			for _, r := range m.Rows {
				if r.Held && slices.Contains(sub.Rows, r.Subject) {
					held = append(held, r.Subject)
				}
			}
			switch {
			case len(held) == 0:
			case len(held) == len(sub.Rows):
				d.Subjects = append(d.Subjects, sub.ID)
			default:
				d.Subjects = append(d.Subjects, held...)
			}
		}
		sum.Does = append(sum.Does, d)
	}
	attention := []ovAttention{}
	for _, sub := range subjects {
		if sub.Waiting > 0 {
			sum.Waiting = append(sum.Waiting, sub)
			attention = append(attention, ovAttention{Code: "waiting", Subject: sub.Subject, N: sub.Waiting})
		}
		if c := sub.Cells[store.AppMachine]; c.Mark == "reserve" {
			sum.Reserve = append(sum.Reserve, sub.Subject)
		}
	}
	for _, k := range overviewKinds {
		if p := place[k]; p.Failed > 0 {
			attention = append(attention, ovAttention{Code: "failed", Subject: "job:" + k, N: p.Failed})
		}
	}
	machines := append(out, revoked...)
	session := ""
	if storage {
		session = s.vault.session
	}
	view := map[string]any{"video": video, "listener": listener, "listen": listen, "bound": s.machines.boundView(), "advertise": s.machines.advertiseView(), "storage": storage, "storage_session": session, "storage_encrypted": storage && s.vault.encrypted(), "summary": sum,
		"machines": machines, "subjects": subjects, "attention": attention, "remote": remote, "replace": s.replaceStatus(ctx),
		// The Partijen image of this release: the models line in a GPU host's readiness.
		"image_parts": machineInstall(version.Version).Parts}
	if rp := s.repointView(ctx); rp != nil {
		view["repoint"] = rp
	}
	return view, nil
}

// samePlacement: every kind in rows has the same cell on every machine.
func samePlacement(ms []ovMachine, rows []string) bool {
	for _, m := range ms {
		first := cell(m.Rows, rows[:1])
		for _, k := range rows[1:] {
			c := cell(m.Rows, []string{k})
			if c.Mark != first.Mark || c.Delay != first.Delay {
				return false
			}
		}
	}
	return true
}

func anyWorking(ids []string, working func(string) bool) bool {
	for _, id := range ids {
		if working(id) {
			return true
		}
	}
	return false
}

// cell: one machine's mark for a merged subject. Held anywhere in the group
// counts; the first row with a reason gives it.
func cell(rows []ovRow, subjects []string) ovCell {
	c := ovCell{Mark: "no"}
	for _, sub := range subjects {
		for _, r := range rows {
			if r.Subject != sub {
				continue
			}
			c.Running += r.Running
			switch {
			case r.Held && r.Fixed:
				c.Mark, c.Why = "fixed", r.Why
			case r.Held && r.Reserve > 0 && c.Mark != "does":
				c.Mark, c.Delay = "reserve", r.Reserve
			case r.Held:
				c.Mark, c.Delay = "does", 0
			case (r.Status == "none" || r.Status == "off") && c.Mark == "no":
				c.Mark, c.Why = "off", r.Status
			case r.Can && c.Mark == "no":
				c.Mark = "can"
			case c.Mark == "no" && c.Why == "":
				c.Why = r.Why
			}
		}
	}
	if c.Mark != "no" && c.Mark != "fixed" && c.Mark != "off" {
		c.Why = ""
	}
	return c
}

func kindCounts(p store.JobPlacement) *ovCounts {
	return &ovCounts{Queued: p.Queued, Leased: p.Leased, Failed: p.Failed}
}

// appFolders: where this server keeps data, with the free disk space.
func (s *server) appFolders(ctx context.Context) []ovFolder {
	out := []ovFolder{}
	if f := s.st.DBFile(ctx); f != "" {
		dir := filepath.Dir(f)
		out = append(out, ovFolder{Class: "db", DiskFree: freeOf(dir), Total: diskTotal(dir), OK: true})
	}
	if s.recDir != "" {
		out = append(out, ovFolder{Class: "recordings", DiskFree: freeOf(s.recDir), Total: diskTotal(s.recDir), OK: true})
	}
	if lm, ok := s.media.(localMedia); ok {
		out = append(out, ovFolder{Class: "media", DiskFree: freeOf(lm.dir), Total: diskTotal(lm.dir), OK: true})
	}
	return out
}

// appRows: Deze server's checklist. It keeps the database, the originals
// and the photos and videos; the catalogue when it serves here. Its job
// rows follow the placement table; fixed kinds say why they stay.
func (s *server) appRows(ctx context.Context, ds []string, place map[string]store.JobPlacement, running map[string]map[string]int64, where store.CatalogueLocation) []ovRow {
	rows := []ovRow{
		{Subject: "class:db", Group: "keep", Held: true, Can: true, Fixed: true, Why: "always"},
		{Subject: "class:recordings", Group: "keep", Held: true, Can: true, Fixed: true, Why: "originals", Status: "original"},
		{Subject: "class:media", Group: "keep", Held: true, Can: true, Fixed: true, Why: "media", Status: "original"},
		{Subject: "class:video", Group: "keep", Can: true},
	}
	// With a machine holding recordings, where the originals live is chosen
	// in one place, Opslag van opnames under Verplaatsen; these rows only
	// say what that choice is (the server-wide one; bands may differ there).
	if s.vault != nil && s.vault.storage != nil && s.classHolder("recordings") != "" {
		for i := 1; i <= 2; i++ {
			rows[i].Why = "storage_choice"
			if s.originalsOnMachine(ctx) {
				rows[i].Held, rows[i].Can, rows[i].Why, rows[i].Status = false, false, "on_machine", "elsewhere"
			}
		}
	}
	// Database backups never stay on this server's own data disk: a folder
	// on another disk or the S3 bucket, chosen on the Back-up card, or any
	// machine with Back-ups keeps them (Backups as a policy).
	backups := ovRow{Subject: "class:backups", Group: "keep", Fixed: true, Why: "backups_elsewhere"}
	if s.st.BackupFolder(ctx).Path != "" || s.st.BackupS3(ctx).Dest != "" {
		backups.Held, backups.Can, backups.Fixed, backups.Why, backups.Status = true, true, false, "backups_here", "sealed"
	}
	cat := ovRow{Subject: "class:catalogue", Group: "keep", Can: true, Fixed: true, Why: "move_below"}
	cfg, _ := s.st.Catalogue(ctx)
	on := cfg.MusicBrainz || cfg.Chordonomicon || cfg.ChoCo
	switch {
	case where.Pending == "worker":
		cat.Held, cat.Status = true, "moving"
	case where.Pending == "local":
		cat.Status = "building"
	case where.Where == "local" && on:
		cat.Held, cat.Status = true, "serves"
	case where.Where == "off":
		cat.Status = "off"
	case where.Where == "worker":
		cat.Status = "elsewhere"
	default:
		cat.Status = "none"
	}
	rows = append(rows, cat, backups)
	for _, k := range overviewKinds {
		p := place[k]
		sub := "job:" + k
		row := ovRow{Subject: sub, Group: "make", Held: slices.Contains(ds, sub), Can: s.appCan(k), Rev: p.Rev, Fallback: p.Fallback,
			Counts: kindCounts(p), Running: running[k][store.AppMachine], P50: p.P50, PerHour: p.PerHour}
		switch {
		case k == "parts":
			row.Why = "no_model"
		case fixedKinds[k] != "":
			// Always done here, whatever the placement says.
			row.Fixed, row.Why, row.Held = true, fixedKinds[k], true
		case !row.Can:
			row.Why = "no_ffmpeg"
		}
		if row.Held && !row.Fixed && len(p.Machines) > 1 {
			row.Reserve = max(p.Fallback, 1)
		}
		rows = append(rows, row)
	}
	return rows
}

// machineRows: a linked machine's checklist. Keeping data needs a folder
// for that class; a kind needs its self-check. Kinds that stay on Deze
// server are listed there, not here, unless this machine still holds one.
func machineRows(m store.Machine, o machine.Offers, ds []string, place map[string]store.JobPlacement, running map[string]map[string]int64, storage, originals bool, where store.CatalogueLocation) []ovRow {
	rows := []ovRow{}
	for _, class := range []string{"recordings", "catalogue", "backups"} {
		sub := "class:" + class
		row := ovRow{Subject: sub, Group: "keep", Held: slices.Contains(ds, sub), Can: OffersDuty(m.Offers, sub)}
		switch {
		case !row.Can:
			row.Why = "no_folder"
		case class == "recordings" && !storage:
			row.Can, row.Why = false, "storage_off"
		}
		if row.Held {
			row.Status = "copy"
			if class == "recordings" && originals {
				row.Status = "original"
			}
			if class == "catalogue" {
				switch {
				case where.Pending == "worker":
					row.Status = "building"
				case where.Where == "worker":
					row.Status = "serves"
				default:
					row.Status = "duty_only"
				}
			}
			if class == "backups" {
				row.Status = "sealed"
			}
		}
		rows = append(rows, row)
		// Photos follow the recordings duty (DESIGN §9b,
		// Placement): one tick, shown as its own Bewaren row.
		if class == "recordings" {
			rows = append(rows, ovRow{Subject: "class:media", Group: "keep", Held: row.Held, Can: row.Can, Why: row.Why, Status: row.Status, With: sub})
		}
	}
	for _, k := range overviewKinds {
		sub := "job:" + k
		held, offered := slices.Contains(ds, sub), slices.Contains(o.Processing.Kinds, k)
		_, fixed := fixedKinds[k]
		if !held && (!offered || fixed) {
			continue
		}
		p := place[k]
		row := ovRow{Subject: sub, Group: "make", Held: held, Can: offered && !fixed, Rev: p.Rev, Counts: kindCounts(p), Running: running[k][m.ID]}
		switch {
		case fixed:
			row.Why = fixedKinds[k]
		case !offered:
			row.Why = "not_offered"
		}
		rows = append(rows, row)
	}
	return rows
}

// consequences: per held duty, what happens while machine id cannot work.
func consequences(id string, ds []string, place map[string]store.JobPlacement, duties map[string][]string, working func(string) bool) []ovConsequence {
	out := []ovConsequence{}
	for _, d := range ds {
		switch {
		case d == "class:recordings":
			out = append(out, ovConsequence{Subject: d, Code: "copies_wait"})
		case d == "class:catalogue":
			out = append(out, ovConsequence{Subject: d, Code: "online"})
		case d == "class:backups":
			// Another target keeps its own copy going (Backups as a policy).
			code := "backups_wait"
			for other, ods := range duties {
				if other != id && slices.Contains(ods, d) && working(other) {
					code = "backups_others"
				}
			}
			out = append(out, ovConsequence{Subject: d, Code: code})
		case strings.HasPrefix(d, "job:"):
			k := strings.TrimPrefix(d, "job:")
			p := place[k]
			c := ovConsequence{Subject: d, Code: "waits", Waiting: p.Queued}
			for _, other := range p.Machines {
				if other == id || !working(other) {
					continue
				}
				if other == store.AppMachine {
					c = ovConsequence{Subject: d, Code: "app_takes_over", Delay: max(p.Fallback, 1)}
					break
				}
				c = ovConsequence{Subject: d, Code: "other_machine"}
			}
			out = append(out, c)
		}
	}
	return out
}

// originalsOnMachine: the server-wide choice keeps originals only on the
// machine holding recordings ("Alleen op <machine>" in Opslag van opnames).
func (s *server) originalsOnMachine(ctx context.Context) bool {
	return s.vault != nil && s.vault.storage != nil && !s.st.MirrorOnly() && s.classHolder("recordings") != "" && s.st.ServerPolicy(ctx) == "s3"
}

func (s *server) adminMachineReader(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Rev     int64  `json:"rev"`
		Account *int64 `json:"account"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Account == nil || *in.Account < 0 {
		writeErr(w, 400, "account required")
		return
	}
	if err := s.st.SetMachineReader(r.Context(), s.actor(r), r.PathValue("id"), in.Rev, *in.Account); err != nil {
		adminErr(w, err)
		return
	}
	s.adminViewChanged()
	w.WriteHeader(http.StatusNoContent)
}
