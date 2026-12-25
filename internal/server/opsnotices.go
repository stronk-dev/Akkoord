package server

// The server calls its admins (DESIGN §6.4; band leader's B2, 19 Dec 2026).
// The operator opens Beheer about once a week. What cannot wait that long
// reaches every admin as a notice in their bell, and from there by push and
// e-mail as each admin chose (kind "beheer", Ik → Instellingen → Meldingen):
//
//   - a band request waits (a founder is waiting to start);
//   - a member reported something, or reported a problem with the app;
//   - a band asks for another plan;
//   - an invite of a band on invite review is held for an admin;
//   - a job failed since an admin last looked at the failed jobs;
//   - a band move could not start at its agreed moment;
//   - no backup is set up (after a day), or the backup is stale;
//   - a disk is more than 80% full;
//   - a machine with a duty has been out of contact for machineOfflineNotice;
//   - the optional version check found a newer release (versioncheck.go);
//   - the weekly Hersteltest failed or never ran, or the last backup could
//     not read every original kept elsewhere;
//   - the only backup is a folder on the database's own disk (asked once);
//   - a module fails in the background (moduleConditions): the mail relay,
//     Frameworks, a catalogue download, Spotify's app keys, the S3 bucket,
//     a full machine store or bucket, or provider.key that no longer opens
//     the stored secrets.
//
// One notice per condition until it is resolved (store.SyncOps): a second
// request while the first waits adds nothing; once the queue is empty the
// next request is news again. The conditions are the same as Overzicht's
// attention list (attention, backupTruth).

import (
	"context"
	"encoding/json"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
)

const (
	opsTick = 5 * time.Minute
	// machineOfflineNotice: how long a machine with a duty may be out of
	// contact before the admins hear of it (a restart or a short outage
	// is no news; Overzicht shows it at once).
	machineOfflineNotice = 6 * time.Hour
	// backupNoneNotice: a new server gets a day before "no backup" is a
	// notice. Overzicht lists it from the start.
	backupNoneNotice = 24 * time.Hour
)

// opsConditions: the server conditions active now.
func (s *server) opsConditions(ctx context.Context) ([]store.OpsCondition, error) {
	counts, err := s.st.AdminCounts(ctx)
	if err != nil {
		return nil, err
	}
	var out []store.OpsCondition
	if counts.Musicians > 0 {
		out = append(out, store.OpsCondition{Key: "musicians", What: "musicians", Count: counts.Musicians})
	}
	if counts.Requests > counts.Musicians {
		out = append(out, store.OpsCondition{Key: "requests", What: "requests", Count: counts.Requests - counts.Musicians})
	}
	// With one item waiting, the label carries its id, so the notice opens
	// that item itself (S86); with more it opens the open list.
	first := s.st.AdminFirst(ctx)
	item := func(k string) string {
		if id := first[k]; id > 0 {
			return strconv.FormatInt(id, 10)
		}
		return ""
	}
	if counts.Reports > 0 {
		out = append(out, store.OpsCondition{Key: "reports", What: "reports", Count: counts.Reports, Label: item("reports")})
	}
	if counts.Problems > 0 {
		out = append(out, store.OpsCondition{Key: "problems", What: "problems", Count: counts.Problems, Label: item("problems")})
	}
	if n := s.st.OpenPlanRequests(ctx); n > 0 {
		out = append(out, store.OpsCondition{Key: "plans", What: "plans", Count: n, Label: item("plans")})
	}
	if counts.Held > 0 {
		out = append(out, store.OpsCondition{Key: "held", What: "held", Count: counts.Held})
	}
	if n := s.st.FailedJobsUnseen(ctx); n > 0 {
		out = append(out, store.OpsCondition{Key: "jobs", What: "jobs", Count: n})
	}
	// A band move that could not start at its moment (OPR-7): what blocks
	// it is on the request in Beheer → Bands.
	if qs, _ := s.st.BlockedMoveRequests(ctx); len(qs) > 0 {
		out = append(out, store.OpsCondition{Key: "moves", What: "moves", Count: len(qs)})
	}
	bt := s.backupTruth(ctx)
	switch bt.need() {
	case "none":
		out = append(out, store.OpsCondition{Key: "backup_none", What: "backup_none", After: backupNoneNotice})
	case "stale":
		out = append(out, store.OpsCondition{Key: "backup_stale", What: "backup_stale"})
	case "sheet":
		// A backup runs, but nobody kept the recovery sheet (E20). Like no
		// backup at all, it waits a day: the admin who just set it up is on
		// the card. Confirming the sheet resolves it.
		out = append(out, store.OpsCondition{Key: "backup_sheet", What: "backup_sheet", After: backupNoneNotice})
	}
	out = append(out, backupChecks(bt)...)
	disks := s.fullDisks
	if s.opsDisks != nil { // tests
		disks = s.opsDisks
	}
	for _, d := range disks(ctx) {
		out = append(out, store.OpsCondition{Key: "disk:" + d, What: "disk", Label: d})
	}
	now := s.now().Unix()
	for _, m := range s.offlineMachines(ctx) {
		// Out of contact since m.Since: the clock runs from then, not from
		// when this server first noticed (after its own restart).
		after := machineOfflineNotice - time.Duration(max(now-m.Since, 0))*time.Second
		if m.Since == 0 {
			after = machineOfflineNotice
		}
		out = append(out, store.OpsCondition{Key: "machine:" + m.ID, What: "machine", Label: m.Name, After: max(after, 0)})
	}
	if c, ok := s.versionCondition(ctx); ok {
		out = append(out, c)
	}
	out = append(out, s.moduleConditions(ctx)...)
	return out, nil
}

// backupChecks: a backup that is made but does not open, or misses
// originals, is told apart from a stale one (OPR-2). A failed Hersteltest
// is news at once; one that never ran already waited a week (checkGrace);
// originals that stay away for a day mean several runs could not read them.
func backupChecks(b backupTruth) []store.OpsCondition {
	if !b.Configured || b.Missing {
		return nil
	}
	var out []store.OpsCondition
	if b.Check != "" {
		out = append(out, store.OpsCondition{Key: "backup_check:" + b.Check, What: "backup_check", Label: b.Check})
	}
	if b.OneDisk {
		// The bell asks once for a second disk (R2-6): one notice until a
		// copy off the database disk exists, a day after the folder was
		// picked (the card already says it to whoever picks it).
		out = append(out, store.OpsCondition{Key: "backup_one_disk", What: "backup_one_disk", After: backupNoneNotice})
	}
	if b.OriginalsAway {
		out = append(out, store.OpsCondition{Key: "backup_away", What: "backup_away", After: backupNoneNotice})
	}
	return out
}

const (
	// catalogueFailNotice: a catalogue download retries by itself (after 5
	// minutes, then less often); one that still fails after this is news.
	catalogueFailNotice = 6 * time.Hour
	// mailFailWindow: relay failures older than this are not looked at.
	mailFailWindow = 24 * time.Hour
)

// moduleConditions: the modules that fail in the background, each once per
// incident (OPR-5). Overzicht lists the same (attention).
func (s *server) moduleConditions(ctx context.Context) []store.OpsCondition {
	var out []store.OpsCondition
	// The mail relay: the newest send since the last good test refused
	// by the relay itself. This notice never goes out by mail (mail.go).
	if s.mail != nil {
		if class := s.relayFailing(ctx, s.mail.settings(ctx)); class != "" {
			out = append(out, store.OpsCondition{Key: "mail", What: "mail", Label: class})
		}
	}
	// Frameworks: three failed calls in a row, a refused token (fwProblem
	// sets three at once) or a signing key that does not match.
	if c, err := s.st.Frameworks(ctx); err == nil && c.On && !c.Disconnecting && len(c.Secret) > 0 && (c.Failures >= 3 || c.Issue == "key") {
		out = append(out, store.OpsCondition{Key: "frameworks", What: "frameworks", Label: c.Issue})
	}
	// The catalogue index on this server: an enabled dataset whose last
	// build failed (a restart that interrupted it is no failure). On a
	// machine, the machine's own condition speaks for it.
	if s.catalogueDir != "" && !s.catalogueOnWorker(ctx) {
		if cfg, err := s.st.Catalogue(ctx); err == nil {
			for _, d := range s.catalogueManager().Status(ctx) {
				if cfg.Enabled(d.ID) && !d.Running && d.Error != "" && d.Cause != "interrupted" {
					out = append(out, store.OpsCondition{Key: "catalogue:" + d.ID, What: "catalogue", Label: d.ID, After: catalogueFailNotice})
				}
			}
		}
	}
	// A machine store with a duty that is more than 80% full, as for the
	// host's own disks (fullDisks).
	for _, m := range s.fullMachines(ctx) {
		out = append(out, store.OpsCondition{Key: "storage_full:" + m.ID, What: "storage_full", Label: m.Name})
	}
	if s.providerKeyLost(ctx) {
		out = append(out, store.OpsCondition{Key: "provider_key", What: "provider_key"})
	}
	return append(out, s.faultConditions(ctx)...)
}

// fullMachines: linked machines with a duty whose store for that duty is
// more than 80% full, by their own last capacity report.
func (s *server) fullMachines(ctx context.Context) []offlineMachine {
	out := []offlineMachine{}
	ms, err := s.st.Machines(ctx)
	if err != nil {
		return out
	}
	duties := s.duties()
	for _, m := range ms {
		if m.Transport == "builtin" || m.State != "active" || len(duties[m.ID]) == 0 {
			continue
		}
		var offer machine.Offers
		if json.Unmarshal(m.Offers, &offer) != nil {
			continue
		}
		for _, p := range offer.Pools {
			if !p.OK || p.Total == 0 || p.Free >= p.Total/5 || !poolServes(p.Classes, duties[m.ID]) {
				continue
			}
			out = append(out, offlineMachine{ID: m.ID, Name: m.Name})
			break
		}
	}
	return out
}

// poolServes: the pool holds a data class one of the duties stores.
func poolServes(classes, duties []string) bool {
	for _, d := range duties {
		if c, ok := strings.CutPrefix(d, "class:"); ok && slices.Contains(classes, c) {
			return true
		}
	}
	return false
}

// opsSweep checks the conditions once and tells the admins what is new.
func (s *server) opsSweep(ctx context.Context) {
	s.opsMu.Lock()
	defer s.opsMu.Unlock()
	conds, err := s.opsConditions(ctx)
	if err != nil {
		slog.Error("operator notices", "err", err)
		return
	}
	told, admins, err := s.st.SyncOps(ctx, conds, s.now())
	if err != nil {
		slog.Error("operator notices", "err", err)
		return
	}
	if len(told) > 0 {
		for _, a := range admins {
			s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
		}
	}
}

// opsKick asks for a sweep soon (a request or a report came in, an admin
// acted). Never blocks.
func (s *server) opsKick() {
	select {
	case s.opsKickCh <- struct{}{}:
	default:
	}
}

// watchOps sweeps every opsTick and after each kick.
func (s *server) watchOps() {
	t := time.NewTicker(opsTick)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
		case <-s.opsKickCh:
		}
		s.opsSweep(contextBG())
	}
}

// opsAlert words an operator notice (the bell, push and e-mail say the
// same; where it lands is store.OpsPath, the one notice path table).
func (l noticeLanguage) opsAlert(what, label string, n int) string {
	switch what {
	case "spotify":
		return l.line("spotify")
	case "musicians", "requests", "reports", "problems", "plans", "held", "jobs", "moves":
		return l.pending(what, n)
	case "backup_none", "backup_stale", "backup_sheet":
		return l.line(what)
	case "disk":
		d := l.line("storage")
		switch label {
		case "db", "media":
			d = l.line(label)
		case "recordings":
			d = l.line("diskRecs")
		}
		return l.line("disk", d)
	case "machine":
		name := label
		if name == "" {
			name = l.line("machine")
		}
		return l.line("offline", clip(name, 40))
	case "version":
		return l.line("version", clip(label, 20))
	case "backup_check":
		if label == "never" {
			return l.line("backup_check_never")
		}
		return l.line("backup_check_failed")
	case "backup_away", "backup_one_disk":
		return l.line(what)
	case "mail":
		return l.line("mailDown")
	case "frameworks":
		return l.line("frameworksDown")
	case "catalogue":
		name := map[string]string{"musicbrainz": "MusicBrainz", "chordonomicon": "Chordonomicon", "choco": "ChoCo"}[label]
		if name == "" {
			name = clip(label, 20)
		}
		return l.line("catalogueDown", name)
	case "spotify_app":
		return l.line("spotifyApp")
	case "s3_down":
		return l.line("s3Down")
	case "storage_full":
		name := label
		if name == "" {
			name = l.line("machine")
		}
		return l.line("storageFull", clip(name, 40))
	case "provider_key":
		return l.line("providerKey")
	case "update_ask":
		// Another admin asks this one to decide about updates (store/update.go):
		// only who asked.
		return l.line("updateAsk", clip(label, 40))
	}
	return ""
}
