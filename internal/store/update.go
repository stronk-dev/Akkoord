package store

// The trusted installation command supplies a verified release. This bridge
// records permission to switch exactly one target. It never runs a command,
// fetches a release, or accepts an installation recipe from the browser.

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/version"
)

const (
	updateKey      = "installation_update"
	helperKey      = "installation_update_helper"
	helperFresh    = 120 // seconds a helper report counts as connected
	switchSeconds  = 20  // single target, deadline exclusive
	reserveSeconds = 90
	receiptSeconds = 15 * 60
)

var ErrUpdateRequest = errors.New("invalid update request")
var ErrUpdateBusy = errors.New("update in progress")

type UpdatePolicy struct {
	Auto     bool   `json:"auto"`
	Hold     bool   `json:"hold"`
	From     string `json:"from"`
	Until    string `json:"until"`
	Timezone string `json:"timezone"`
}

// UpdateRequest is the complete browser input. Version, installation and
// proof are deliberately absent. The web handler also limits the actions.
type UpdateRequest struct {
	Action string `json:"action"`
	Plan   string `json:"plan"`
	Rev    int64  `json:"rev"`
	Target string `json:"target"`
	// Version is the release tag the designated admin asks the Compose
	// helper to fetch (action request; empty cancels the request).
	Version string `json:"version"`
	UpdatePolicy
}

type UpdateOffer struct {
	Installation string   `json:"installation"`
	Tag          string   `json:"tag"`
	Commit       string   `json:"commit"`
	Manifest     string   `json:"manifest"`
	Artifact     string   `json:"artifact"`
	Targets      []string `json:"targets"`
	Expires      int64    `json:"expires"`
	Newer        bool     `json:"newer"`
	Notes        string   `json:"notes"`
	// AdminNotes are the admin notes of the offered version and of every
	// version between the running and the offered one, newest first
	// (internal/version/adminnotes.md, from the bundle's admin.json or the
	// pulled image).
	AdminNotes []version.AdminNote `json:"admin_notes,omitempty"`
}

type UpdateResult struct {
	Target string `json:"target"`
	State  string `json:"state"`
}

type UpdateCommand struct {
	UpdateRequest
	Account     int64          `json:"account"`
	Reservation string         `json:"reservation"`
	Results     []UpdateResult `json:"results"`
	Helper      *HelperReport  `json:"helper"`
	UpdateOffer
}

// HelperReport is what the Compose helper on this box reports on every pass
// (action helper, CLI only): its step, the running release, and the last
// problem with the tag it concerns. Compose is the image reference to pin in
// the compose file when the service names a fixed version.
type HelperReport struct {
	Step    string `json:"step"`
	Running string `json:"running"`
	Problem string `json:"problem"`
	Tag     string `json:"tag"`
	Compose string `json:"compose"`
}

// HelperState is the helper's last report as admins see it. Connected is
// decided by the server's clock: a report in the last two minutes.
type HelperState struct {
	HelperReport
	Connected bool  `json:"connected"`
	Ago       int64 `json:"ago"`
}

type UpdateStatus struct {
	UpdatePolicy
	Rev        int64               `json:"rev"`
	Designated bool                `json:"designated"`
	Plan       string              `json:"plan,omitempty"`
	Tag        string              `json:"tag,omitempty"`
	Notes      string              `json:"notes,omitempty"`
	AdminNotes []version.AdminNote `json:"admin_notes,omitempty"`
	Request    string              `json:"request,omitempty"`
	Helper     *HelperState        `json:"helper,omitempty"`
	// Claim, for an admin who is not designated while the helper is
	// connected and nobody is: "self" when they are the only admin (they
	// may designate themselves, action claim), "cli" when there are more
	// (only `admin update designate` on the server chooses).
	Claim string `json:"claim,omitempty"`
	// Backup is the server's backup state for the card's hint: ok, stale
	// or none (set by the web handler; the store does not know it).
	Backup string `json:"backup,omitempty"`
	// Found is the newer release tag the version check found (S86), set by
	// the server with every status, so the helper's field starts with it.
	Found    string         `json:"found,omitempty"`
	Expires  int64          `json:"expires,omitempty"`
	Newer    bool           `json:"newer"`
	Approved bool           `json:"approved"`
	Reason   string         `json:"reason,omitempty"`
	Targets  []UpdateResult `json:"targets"`
}

type UpdateGrant struct {
	// Unix seconds, only on the final permission, never on a reservation.
	SwitchBy    int64    `json:"switch_by,omitempty"`
	Ready       bool     `json:"ready"`
	Reason      string   `json:"reason,omitempty"`
	Reservation string   `json:"reservation,omitempty"`
	Targets     []string `json:"targets"`
}

type updateState struct {
	Operator, Rev       int64
	Policy              UpdatePolicy
	Offer               UpdateOffer
	Plan                string
	Results             []UpdateResult
	Approval            string // cli, admin, withdrawn, or empty
	Request             string // a release tag for the Compose helper to fetch
	Token, Target       string
	Reserved, Confirmed int64
}

var (
	updateID     = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,48}$`)
	updateTag    = regexp.MustCompile(`^v[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$`)
	updateCommit = regexp.MustCompile(`^([a-f0-9]{40}|[a-f0-9]{64})$`)
	updateDigest = regexp.MustCompile(`^[a-f0-9]{64}$`)
	helperImage  = regexp.MustCompile(`^[a-z0-9][a-z0-9./:_@-]{0,199}$`)
	helperSteps  = []string{"idle", "pulling", "backup", "switching", "checking", "rollback"}
	// pull: the tag could not be fetched; older: not newer than the running
	// release; version: the image is not the release it is named after;
	// backup: no fresh backup could be made; space: no room for the
	// rollback copy; health: the new version did not come up healthy and
	// the previous one runs again; rollback: that rollback failed as well;
	// docker: the helper cannot reach Docker or the app's container;
	// running: the running app is not a release, so nothing is newer.
	// installation: the decision belongs to a management host
	// (deploy/UPDATES.md), so the helper cannot offer here.
	helperProblems = []string{"", "pull", "older", "version", "backup", "space", "health", "rollback", "docker", "running", "installation"}
)

func (h HelperReport) valid() bool {
	return slices.Contains(helperSteps, h.Step) && slices.Contains(helperProblems, h.Problem) &&
		(h.Tag == "" || version.IsRelease(h.Tag)) && len(h.Running) <= 64 && plainLine(h.Running) &&
		(h.Compose == "" || helperImage.MatchString(h.Compose))
}

func plainLine(s string) bool {
	for _, r := range s {
		if unicode.IsControl(r) {
			return false
		}
	}
	return utf8.ValidString(s)
}

// validNotes bounds the admin notes of an offer: release notes up to the
// offered tag, in the known languages, each within the note limit.
func validNotes(tag string, notes []version.AdminNote) bool {
	if len(notes) > version.MaxEarlierNotes+1 {
		return false
	}
	for _, n := range notes {
		if !version.IsRelease(n.Version) || version.Newer(n.Version, tag) || len(n.Date) > 10 || n.Text["nl"] == "" {
			return false
		}
		for lang, text := range n.Text {
			if !slices.Contains(version.NoteLanguages, lang) || utf8.RuneCountInString(text) > version.MaxNoteRunes {
				return false
			}
			for _, r := range text {
				if unicode.IsControl(r) && r != '\n' {
					return false
				}
			}
		}
	}
	return true
}

func (o UpdateOffer) valid(now int64) bool {
	// The Compose helper knows the image, not always its commit.
	if !updateID.MatchString(o.Installation) || len(o.Tag) > 32 || !updateTag.MatchString(o.Tag) ||
		o.Commit != "" && !updateCommit.MatchString(o.Commit) || !validNotes(o.Tag, o.AdminNotes) || !updateDigest.MatchString(o.Manifest) || !updateDigest.MatchString(o.Artifact) ||
		o.Expires <= now || len(o.Targets) == 0 || len(o.Targets) > 128 || utf8.RuneCountInString(o.Notes) > 1500 {
		return false
	}
	if _, err := time.Parse("2006.01.02", o.Tag[1:11]); err != nil {
		return false
	}
	for _, r := range o.Notes {
		if unicode.IsControl(r) && r != '\n' && r != '\t' {
			return false
		}
	}
	seen := map[string]bool{}
	for _, id := range o.Targets {
		if !updateID.MatchString(id) || seen[id] {
			return false
		}
		seen[id] = true
	}
	return true
}

func (p UpdatePolicy) location() (*time.Location, error) {
	if p.From == p.Until || p.Timezone == "" || p.Timezone == "Local" || len(p.Timezone) > 64 {
		return nil, ErrUpdateRequest
	}
	for _, v := range []string{p.From, p.Until} {
		if _, err := time.Parse("15:04", v); err != nil || len(v) != 5 {
			return nil, ErrUpdateRequest
		}
	}
	zone, err := time.LoadLocation(p.Timezone)
	if err != nil {
		return nil, ErrUpdateRequest
	}
	return zone, nil
}
func (p UpdatePolicy) open(now time.Time) bool {
	v := now.Format("15:04")
	if p.From < p.Until {
		return p.From <= v && v < p.Until
	}
	return v >= p.From || v < p.Until
}
func readUpdate(ctx context.Context, q queryer) (updateState, error) {
	var s updateState
	var b string
	err := q.QueryRowContext(ctx, "SELECT value FROM server_settings WHERE key=?", updateKey).Scan(&b)
	if errors.Is(err, sql.ErrNoRows) {
		s.Policy = UpdatePolicy{From: "03:00", Until: "04:00", Timezone: "Europe/Amsterdam"}
		return s, nil
	}
	if err != nil {
		return s, err
	}
	err = json.Unmarshal([]byte(b), &s)
	return s, err
}
func (s *Store) saveUpdate(ctx context.Context, tx *sql.Tx, a Actor, u *updateState, action string) error {
	u.Rev++
	b, err := json.Marshal(u)
	if err != nil {
		return err
	}
	if err = s.setSetting(ctx, tx, updateKey, string(b)); err != nil {
		return err
	}
	// Only fixed verbs and the validated public release tag reach the audit log.
	return s.logTx(ctx, tx, a, "update_"+action, u.Offer.Tag, "")
}

type helperRecord struct {
	HelperReport
	Seen int64
}

func readHelper(ctx context.Context, q queryer) (helperRecord, error) {
	var h helperRecord
	var b string
	err := q.QueryRowContext(ctx, "SELECT value FROM server_settings WHERE key=?", helperKey).Scan(&b)
	if errors.Is(err, sql.ErrNoRows) {
		return h, nil
	}
	if err != nil {
		return h, err
	}
	return h, json.Unmarshal([]byte(b), &h)
}

func (u *updateState) clear() {
	u.Token, u.Target, u.Reserved, u.Confirmed = "", "", 0, 0
}
func (u *updateState) target(id string) *UpdateResult {
	for i := range u.Results {
		if u.Results[i].Target == id {
			return &u.Results[i]
		}
	}
	return nil
}
func (u *updateState) expire(now int64) {
	if u.Confirmed != 0 && now >= u.Confirmed+receiptSeconds {
		// A lost receipt may mean a successful switch. Never retry by timer.
		if r := u.target(u.Target); r != nil {
			r.State = "failed"
		}
		u.clear()
	} else if u.Confirmed == 0 && now >= u.Reserved+reserveSeconds {
		u.clear()
	}
}
func validAdmin(ctx context.Context, q queryer, id int64) (bool, error) {
	if id == 0 {
		return false, nil
	}
	var ok bool
	err := q.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM accounts WHERE id=? AND admin_at IS NOT NULL AND deleted_at IS NULL)", id).Scan(&ok)
	return ok, err
}

func adminCount(ctx context.Context, q queryer) (n int, err error) {
	err = q.QueryRowContext(ctx, "SELECT count(*) FROM accounts WHERE admin_at IS NOT NULL AND deleted_at IS NULL").Scan(&n)
	return n, err
}

func (u *updateState) status(ctx context.Context, q queryer, a Actor, now int64) (UpdateStatus, error) {
	admin, err := validAdmin(ctx, q, u.Operator)
	if err != nil {
		return UpdateStatus{}, err
	}
	v := UpdateStatus{UpdatePolicy: u.Policy, Rev: u.Rev, Designated: admin && a.Account == u.Operator, Targets: append([]UpdateResult{}, u.Results...),
		Plan: u.Plan, Tag: u.Offer.Tag, Notes: u.Offer.Notes, AdminNotes: u.Offer.AdminNotes, Expires: u.Offer.Expires, Newer: u.Offer.Newer,
		Request: u.Request}
	if h, err := readHelper(ctx, q); err != nil {
		return UpdateStatus{}, err
	} else if h.Seen != 0 {
		v.Helper = &HelperState{HelperReport: h.HelperReport, Ago: max(0, now-h.Seen), Connected: h.Seen <= now+5 && now-h.Seen <= helperFresh}
	}
	if a.Account != 0 && !admin && v.Helper != nil && v.Helper.Connected {
		n, err := adminCount(ctx, q)
		if err != nil {
			return UpdateStatus{}, err
		}
		if n == 1 {
			v.Claim = "self"
		} else if n > 1 {
			v.Claim = "cli"
		}
	}
	if u.Plan == "" {
		return v, nil
	}
	v.Approved = now < u.Offer.Expires && (u.Approval == "cli" || admin && (u.Approval == "admin" || u.Approval == "" && u.Policy.Auto && u.Offer.Newer))
	v.Reason = u.reason(ctx, q, now, v.Approved)
	if u.Token != "" {
		v.Reason = "busy"
	}
	return v, nil
}

func (u *updateState) reason(ctx context.Context, q queryer, now int64, approved bool) string {
	if !slices.ContainsFunc(u.Results, func(r UpdateResult) bool { return r.State == "pending" }) {
		if slices.ContainsFunc(u.Results, func(r UpdateResult) bool { return r.State == "failed" || r.State == "offline" }) {
			return "partial"
		}
		return "complete"
	}
	if now+switchSeconds > u.Offer.Expires {
		return "expired"
	}
	if u.Policy.Hold {
		return "hold"
	}
	if !approved {
		return "approval"
	}
	loc, err := u.Policy.location()
	if err != nil {
		return "unknown"
	}
	local := time.Unix(now, 0).In(loc)
	if !u.Policy.open(local) || !u.Policy.open(local.Add(switchSeconds*time.Second)) {
		return "window"
	}
	return updateActivity(ctx, q, local, u.Plan)
}

// Update runs every decision under the same immediate SQLite transaction as
// the last admission check. The CLI actor is never derived from HTTP input.
func (s *Store) Update(ctx context.Context, a Actor, c UpdateCommand) (any, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	now := s.clock()
	u, err := readUpdate(ctx, tx)
	if err != nil {
		return nil, err
	}
	u.expire(now)
	web := a.Account != 0
	if web {
		admin, e := validAdmin(ctx, tx, a.Account)
		if e != nil {
			return nil, e
		}
		if !admin {
			return nil, ErrNotFound
		}
		if c.Action == "claim" {
			// The only admin designates themselves while the helper is
			// connected and nobody is designated (the handler asked for a
			// fresh session). With more admins only the CLI chooses.
			v, err := u.status(ctx, tx, a, now)
			if err != nil {
				return nil, err
			}
			if v.Claim != "self" {
				return nil, ErrNotFound
			}
			if c.Rev != u.Rev {
				return nil, ErrStale
			}
		} else if c.Action != "status" {
			if a.Account != u.Operator || !slices.Contains([]string{"approve", "withdraw", "policy", "retry", "request"}, c.Action) {
				return nil, ErrNotFound
			}
			if c.Rev != u.Rev {
				return nil, ErrStale
			}
		}
	}
	if c.Action == "status" {
		return u.status(ctx, tx, a, now)
	}
	if c.Action == "reserve" || c.Action == "confirm" {
		g := UpdateGrant{Targets: []string{}}
		target := u.target(c.Target)
		if c.Plan == "" || c.Plan != u.Plan || target == nil || target.State != "pending" {
			g.Reason = "approval"
			return g, nil
		}
		if c.Action == "reserve" && u.Token != "" || c.Action == "confirm" && (u.Confirmed != 0 || u.Token == "" || u.Token != c.Reservation || u.Target != c.Target) {
			g.Reason = "busy"
			return g, nil
		}
		backwards := now < u.Reserved
		if c.Action == "confirm" {
			u.clear()
		}
		v, err := u.status(ctx, tx, a, now)
		if err != nil {
			return nil, err
		}
		if backwards {
			// A new heartbeat could already reflect the adjusted clock. Retire
			// the old ticket even if the operator immediately restores the time.
			v.Reason = "unknown"
		}
		if v.Reason != "" {
			g.Reason = v.Reason
			if c.Action == "confirm" {
				if err = s.saveUpdate(ctx, tx, a, &u, "defer"); err != nil {
					return nil, err
				}
				return g, tx.Commit()
			}
			return g, nil
		}
		u.Target, u.Reserved, u.Token = c.Target, now, rand.Text()
		if c.Action == "confirm" {
			u.Confirmed, u.Token = now, c.Reservation
			g.SwitchBy = now + switchSeconds
		}
		if err = s.saveUpdate(ctx, tx, a, &u, c.Action); err != nil {
			return nil, err
		}
		g.Targets = []string{u.Target}
		g.Ready, g.Reservation = true, u.Token
		return g, tx.Commit()
	}
	if c.Action == "helper" {
		// The Compose helper's report never changes the decision or its
		// revision, so an admin's open confirmation stays valid. Only a
		// problem with the requested tag answers the request.
		if web || c.Helper == nil || !c.Helper.valid() {
			return nil, ErrUpdateRequest
		}
		b, err := json.Marshal(helperRecord{HelperReport: *c.Helper, Seen: now})
		if err != nil {
			return nil, err
		}
		if err = s.setSetting(ctx, tx, helperKey, string(b)); err != nil {
			return nil, err
		}
		if c.Helper.Problem != "" && c.Helper.Tag != "" && c.Helper.Tag == u.Request {
			u.Request = ""
			if err = s.saveUpdate(ctx, tx, a, &u, "refused"); err != nil {
				return nil, err
			}
		}
		v, err := u.status(ctx, tx, a, now)
		if err != nil {
			return nil, err
		}
		return v, tx.Commit()
	}
	if u.Confirmed != 0 && c.Action != "finish" {
		return nil, ErrUpdateBusy
	}
	switch c.Action {
	case "claim":
		if !web {
			return nil, ErrUpdateRequest
		}
		u.Operator = a.Account
		u.Policy.Auto = false
		u.Approval = ""
	case "designate":
		if c.Account != 0 {
			ok, err := validAdmin(ctx, tx, c.Account)
			if err != nil {
				return nil, err
			}
			if !ok {
				return nil, ErrNotFound
			}
		}
		if u.Operator == c.Account {
			return u.status(ctx, tx, a, now)
		}
		u.Operator = c.Account
		u.Policy.Auto = false
		u.Approval = ""
	case "publish":
		if !c.UpdateOffer.valid(now) {
			return nil, ErrUpdateRequest
		}
		old, _ := json.Marshal(u.Offer)
		b, _ := json.Marshal(c.UpdateOffer)
		if string(old) == string(b) {
			return u.status(ctx, tx, a, now)
		}
		if u.Offer.Installation != "" && u.Offer.Installation != c.Installation {
			return nil, ErrUpdateRequest
		}
		u.Offer = c.UpdateOffer
		u.Approval = ""
		if u.Request == c.Tag {
			u.Request = ""
		}
		u.Plan = fmt.Sprintf("%x", sha256.Sum256(append(b, rand.Text()...)))
		u.Results = nil
		for _, id := range c.Targets {
			u.Results = append(u.Results, UpdateResult{Target: id, State: "pending"})
		}
	case "request":
		// Fetch this release with the Compose helper, or cancel with "".
		if c.Version != "" && !version.IsRelease(c.Version) || len(c.Version) > 32 {
			return nil, ErrUpdateRequest
		}
		// Asking for what is already offered (or asked) changes nothing:
		// the offer is there to review, or to retry.
		if u.Request == c.Version || c.Version != "" && u.Plan != "" && u.Offer.Tag == c.Version {
			return u.status(ctx, tx, a, now)
		}
		u.Request = c.Version
	case "policy":
		if _, err = c.UpdatePolicy.location(); err != nil {
			return nil, err
		}
		if c.Auto && u.Operator == 0 {
			return nil, ErrUpdateRequest
		}
		u.Policy = c.UpdatePolicy
		if u.Approval != "withdrawn" {
			u.Approval = ""
		}
	case "approve", "withdraw", "retry":
		if u.Plan == "" || c.Plan != u.Plan || now >= u.Offer.Expires {
			return nil, ErrStale
		}
		if c.Action == "retry" {
			r := u.target(c.Target)
			if r == nil || r.State != "offline" && r.State != "failed" {
				return nil, ErrUpdateRequest
			}
			r.State = "pending"
		} else if c.Action == "withdraw" {
			u.Approval = "withdrawn"
		} else if web {
			u.Approval = "admin"
		} else {
			u.Approval = "cli"
		}
	case "finish":
		if u.Plan != c.Plan || u.Token == "" || c.Reservation != u.Token || len(c.Results) != 1 || c.Results[0].Target != u.Target {
			return nil, ErrStale
		}
		result := c.Results[0]
		if !slices.Contains([]string{"done", "failed", "offline", "disabled"}, result.State) || result.State == "done" && u.Confirmed == 0 {
			return nil, ErrUpdateRequest
		}
		*u.target(u.Target) = result
	default:
		return nil, ErrUpdateRequest
	}
	u.clear()
	if err = s.saveUpdate(ctx, tx, a, &u, c.Action); err != nil {
		return nil, err
	}
	v, err := u.status(ctx, tx, a, now)
	if err != nil {
		return nil, err
	}
	return v, tx.Commit()
}

// passDesignation moves the update decision from one admin to another at a
// hand-over (HandOver), as `admin update designate` would: the new admin
// approves for themselves (automatic installs off, no approval carried
// over). During a switch that is already under way only the name moves.
// Nothing happens when from was not the one designated.
func (s *Store) passDesignation(ctx context.Context, a Actor, from, to int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	u, err := readUpdate(ctx, tx)
	if err != nil {
		return err
	}
	if u.Operator != from {
		return nil
	}
	u.Operator = to
	if u.Confirmed == 0 {
		u.Policy.Auto = false
		u.Approval = ""
	}
	if err := s.saveUpdate(ctx, tx, a, &u, "designate"); err != nil {
		return err
	}
	return tx.Commit()
}
