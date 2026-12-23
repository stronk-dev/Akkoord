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
//   - no backup is set up (after a day), or the backup is stale;
//   - a disk is more than 80% full;
//   - a machine with a duty has been out of contact for machineOfflineNotice;
//   - the optional version check found a newer release (versioncheck.go).
//
// One notice per condition until it is resolved (store.SyncOps): a second
// request while the first waits adds nothing; once the queue is empty the
// next request is news again. The conditions are the same as Overzicht's
// attention list (attention, backupTruth).

import (
	"context"
	"log/slog"
	"strconv"
	"time"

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
	switch s.backupTruth(ctx).need() {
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
	return out, nil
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
// same) and gives the place in Beheer that answers it.
func (l noticeLanguage) opsAlert(what, label string, n int) (body, path string) {
	switch what {
	case "spotify":
		return l.line("spotify"), "/beheer?tab=inrichten&view=spotify&focus=admSpotify"
	case "musicians", "requests":
		return l.pending(what, n), "/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs"
	case "reports", "problems", "plans", "held", "jobs":
		return l.pending(what, n), opsItemPath(what, label, n)
	case "backup_none":
		return l.line("backup_none"), "/beheer?tab=bewaken&focus=admBackup"
	case "backup_stale":
		return l.line("backup_stale"), "/beheer?tab=bewaken&focus=admBackup"
	case "backup_sheet":
		return l.line("backup_sheet"), "/beheer?tab=bewaken&focus=admBackup&row=recovery"
	case "disk":
		d := l.line("storage")
		switch label {
		case "db", "media":
			d = l.line(label)
		case "recordings":
			d = l.line("diskRecs")
		}
		return l.line("disk", d), "/beheer?tab=bewaken&focus=admDisk-" + label
	case "machine":
		name := label
		if name == "" {
			name = l.line("machine")
		}
		return l.line("offline", clip(name, 40)), "/beheer?tab=machines&focus=admMachSummary"
	case "version":
		return l.line("version", clip(label, 20)), "/beheer?tab=bewaken&focus=admVersionCheck"
	}
	return "", ""
}

// opsItemPath: the place in Beheer that answers a queue's notice. With one
// item waiting and its id in label, the item itself (Beheer marks it and
// scrolls to it); otherwise the open list. destinations.ts opsPath mirrors
// this for the bell.
func opsItemPath(what, label string, n int) string {
	var p string
	switch what {
	case "reports":
		p = "/beheer?tab=moderatie&view=meldingen&category=open&focus=admReports"
	case "problems":
		p = "/beheer?tab=bewaken&view=problemen&category=open&focus=admProbs"
	case "plans":
		p = "/beheer?tab=plannen&focus=admPlanReqs"
	case "held":
		return "/beheer?tab=toelaten&view=uitnodigingen&focus=admHeld"
	case "jobs":
		return "/beheer?tab=bewaken&view=taken&jobs=failed&focus=admRuns"
	default:
		return "/beheer"
	}
	if id, err := strconv.ParseInt(label, 10, 64); err == nil && id > 0 && n <= 1 {
		p += "&item=" + label
	}
	return p
}
