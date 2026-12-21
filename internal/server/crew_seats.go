package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Crew seats are account relationships. No route here creates, switches to
// or impersonates a member of the band. Even a musician with both rights
// receives only the helper projection on their personal route.
type crewSeat struct {
	ID      int64   `json:"id"`
	Rev     int64   `json:"rev"`
	Band    string  `json:"band"`
	Role    string  `json:"role"`
	State   string  `json:"state"`
	Name    string  `json:"name,omitempty"`
	Expires int64   `json:"expires,omitempty"`
	Jobs    []int64 `json:"jobs,omitempty"`
	Shared  bool    `json:"shared"`
}
type crewDate struct {
	Seat    int64  `json:"seat"`
	Event   int64  `json:"event"`
	Day     string `json:"day"`
	Place   string `json:"place"`
	Start   string `json:"start"`
	Band    string `json:"band"`
	Expires int64  `json:"expires"`
	Shared  bool   `json:"shared"`
	Plot    bool   `json:"plot"`
}
type personalCrew struct {
	Seats []crewSeat `json:"seats"`
	Gigs  []crewDate `json:"gigs"`
	Jobs  []crewJob  `json:"jobs"`
}

func validCrewRole(role string) bool {
	return slices.Contains([]string{"welcome", "door", "merch", "photo", "sound", "house", "close"}, role)
}

func seatList(ctx context.Context, db crewQuery, ws, account, event int64) ([]crewSeat, error) {
	// Each side sees only its own relationships. A pending application does
	// not expose a single appointment until a host explicitly accepts it.
	rows, err := db.QueryContext(ctx, `SELECT s.id,s.rev,w.name,s.role,s.state,s.name,s.expires,
  EXISTS(SELECT 1 FROM crew_shares WHERE seat_id=s.id AND event_id=?1),
  (SELECT json_group_array(j.id ORDER BY j.id) FROM crew_helpers h JOIN crew_jobs j ON j.id=h.job_id
   JOIN events e ON e.id=j.event_id AND e.workspace_id=s.workspace_id
   WHERE h.seat_id=s.id AND s.state='active' AND j.role=s.role AND h.state<>'declined'
   AND e.kind='optreden' AND e.state='bevestigd' AND unixepoch(e.day,'+1 day','+12 hours','utc')>unixepoch())
 FROM crew_seats s JOIN workspaces w ON w.id=s.workspace_id
 WHERE ((?2>0 AND s.workspace_id=?2) OR (?3>0 AND s.account_id=?3))
 AND ((?1=0 AND ?2>0 AND s.state='invite' AND s.expires>unixepoch()) OR
      ((?1=0 OR s.state='active') AND EXISTS(SELECT 1 FROM crew_visible_seats v WHERE v.id=s.id)))
 ORDER BY w.name,s.id`, event, ws, account)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	seats := []crewSeat{}
	for rows.Next() {
		var c crewSeat
		var jobs string
		if err := rows.Scan(&c.ID, &c.Rev, &c.Band, &c.Role, &c.State, &c.Name, &c.Expires, &c.Shared, &jobs); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(jobs), &c.Jobs); err != nil {
			return nil, err
		}
		seats = append(seats, c)
	}
	return seats, rows.Err()
}

func (s *server) bandSeats(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	m := member(r)
	if m.Tier != store.TierLid {
		storeErr(w, store.ErrForbidden)
		return
	}
	if r.Method == http.MethodGet {
		seats, err := seatList(r.Context(), s.st.DB, m.Workspace.ID, 0, 0)
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"seats": seats})
		return
	}
	s.changeSeat(w, r, true)
}

func (s *server) myCrew(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method == http.MethodPost {
		s.changeSeat(w, r, false)
		return
	}
	ctx := r.Context()
	tx, err := s.st.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	b, err := ownCrew(ctx, tx, member(r).Account)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, b)
}

const activeGig = ` FROM crew_visible_seats s JOIN workspaces w ON w.id=s.workspace_id
 JOIN events e ON e.workspace_id=s.workspace_id AND e.kind='optreden' AND e.state='bevestigd'
 WHERE s.account_id=? AND s.state='active' AND unixepoch(e.day,'+1 day','+12 hours','utc')>unixepoch() `

func ownCrew(ctx context.Context, db crewQuery, account int64) (personalCrew, error) {
	b := personalCrew{Gigs: []crewDate{}, Jobs: []crewJob{}}
	seats, err := seatList(ctx, db, 0, account, 0)
	if err != nil {
		return b, err
	}
	b.Seats = seats
	if len(seats) == 0 {
		return b, nil
	}
	rows, err := db.QueryContext(ctx, `SELECT s.id,e.id,e.day,e.place,coalesce(e.start,''),w.name,
 s.role='sound' AND EXISTS(SELECT 1 FROM crew_shares WHERE seat_id=s.id AND event_id=e.id),
 EXISTS(SELECT 1 FROM stage_plots p WHERE p.workspace_id=e.workspace_id AND (p.event_id IS NULL OR p.event_id=e.id))`+activeGig+`ORDER BY e.day,e.start,s.id,e.id`, account)
	if err != nil {
		return b, err
	}
	defer rows.Close()
	for rows.Next() {
		var g crewDate
		if err := rows.Scan(&g.Seat, &g.Event, &g.Day, &g.Place, &g.Start, &g.Band, &g.Shared, &g.Plot); err != nil {
			return b, err
		}
		g.Expires = store.CrewExpiry(g.Day)
		g.Plot = g.Plot && g.Shared
		b.Gigs = append(b.Gigs, g)
	}
	if err := rows.Err(); err != nil {
		return b, err
	}
	ids, err := crewIDs(ctx, db, `SELECT j.id FROM crew_active h JOIN crew_jobs j ON j.id=h.job_id
 JOIN events e ON e.id=j.event_id WHERE h.seat_id IS NOT NULL AND h.account_id=?
 AND e.kind='optreden' AND e.state='bevestigd' AND unixepoch(e.day,'+1 day','+12 hours','utc')>unixepoch()
 ORDER BY e.day,e.start,j.id`, account)
	if err != nil {
		return b, err
	}
	for _, id := range ids {
		g, j, err := seatJob(ctx, db, account, id)
		if err != nil {
			return b, err
		}
		if err = j.project(ctx, db, g, false); err != nil {
			return b, err
		}
		b.Jobs = append(b.Jobs, j)
	}
	return b, nil
}

// Recheck the exact seat, job and account in the same snapshot on every
// read, including a separate video range or print request.
func seatJob(ctx context.Context, db crewQuery, account, id int64) (crewGig, crewJob, error) {
	var g crewGig
	var j crewJob
	err := db.QueryRowContext(ctx, `SELECT e.id,e.workspace_id,coalesce(e.setlist_id,0),w.name,e.place,e.day,coalesce(e.start,''),e.details,w.status,
 j.id,j.role,j.rev,h.seat_id,h.state FROM crew_active h JOIN crew_jobs j ON j.id=h.job_id
 JOIN events e ON e.id=j.event_id AND e.workspace_id=j.workspace_id JOIN workspaces w ON w.id=e.workspace_id
 WHERE h.account_id=? AND h.seat_id IS NOT NULL AND j.id=? AND e.kind='optreden' AND e.state='bevestigd'`, account, id).
		Scan(&g.id, &g.ws, &g.setlist, &g.band, &g.place, &g.day, &g.start, &g.details, &g.status, &j.ID, &j.Role, &j.Rev, &j.Seat, &j.Mine)
	if err != nil {
		return g, j, crewCheck(err)
	}
	j.Event, j.Band, j.Place, j.Day, j.Start, j.Expires = g.id, g.band, g.place, g.day, g.start, store.CrewExpiry(g.day)
	if j.Expires <= time.Now().Unix() {
		return g, j, store.ErrNotFound
	}
	j.Filled = j.Mine == "confirmed"
	return g, j, nil
}

type seatUpdate struct {
	ws      int64
	account int64
	value   any
}

func (s *server) changeSeat(w http.ResponseWriter, r *http.Request, host bool) {
	var q crewRequest
	m := member(r)
	if !readJSON(w, r, &q) || !s.allowPost(w, m) {
		return
	}
	ctx := r.Context()
	if host && q.Action == "invite" {
		if on, _ := s.st.Paused(ctx, store.PauseInvites); on || s.st.InvitesPaused(ctx, m.Account) || s.st.FrozenUntil(ctx, m.Account) != 0 {
			storeErr(w, store.ErrForbidden)
			return
		}
	}
	if !host && q.Action == "join" && s.st.FrozenUntil(ctx, m.Account) != 0 {
		storeErr(w, store.ErrForbidden)
		return
	}
	tx, err := s.st.DB.BeginTx(ctx, nil)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	out, err := q.seatChange(ctx, tx, m, host)
	if err != nil {
		storeErr(w, err)
		return
	}
	var hosts []int64
	if out.ws != 0 {
		hosts, err = crewIDs(ctx, tx, `SELECT id FROM members WHERE workspace_id=? AND tier='lid' AND removed_at IS NULL`, out.ws)
		if err != nil {
			serverErr(w, err)
			return
		}
	}
	if err = tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	if len(hosts) > 0 {
		s.hub.publishMembers(hosts, liveEvent{Type: "changed", Topic: "crew", Client: clientID(r)})
		s.pingNotices(r, hosts)
	}
	if out.account != 0 {
		s.crewPing(out.account)
	}
	if out.value == nil {
		out.value = map[string]bool{"ok": true}
	}
	writeJSON(w, 200, out.value)
}

func (s *server) crewPing(account int64) {
	s.hub.publishAccount(account, liveEvent{Type: "changed", Topic: "crew"})
	s.hub.publishAccount(account, liveEvent{Type: "changed", Topic: "notices"})
}

func (q crewRequest) seatChange(ctx context.Context, tx *sql.Tx, m store.Member, host bool) (seatUpdate, error) {
	var out seatUpdate
	var err error
	now := time.Now()
	if host {
		out.ws = m.Workspace.ID
		if q.Action == "invite" {
			if !validCrewRole(q.Role) {
				return out, store.ErrBadChoice
			}
			token, hash := store.NewToken()
			st := crewSeat{Role: q.Role, State: "invite", Band: m.Workspace.Name, Expires: now.Add(14 * 24 * time.Hour).Unix(), Rev: 1}
			err = tx.QueryRowContext(ctx, `INSERT INTO crew_seats(workspace_id,role,state,invite_hash,expires)
 VALUES(?,?,'invite',?,?) RETURNING id`, out.ws, q.Role, hash, st.Expires).Scan(&st.ID)
			out.value = map[string]any{"token": token, "seat": st}
			return out, err
		}
		if q.Action != "accept" && q.Action != "remove" {
			return out, store.ErrBadChoice
		}
	} else {
		out.account = m.Account
		switch q.Action {
		case "preview", "join":
			return q.seatInvitation(ctx, tx, m.Account)
		case "apply", "decline", "withdraw":
			return q.seatAnswer(ctx, tx, m.Account)
		case "leave":
		default:
			return out, store.ErrBadChoice
		}
	}
	var state string
	var rev int64
	err = tx.QueryRowContext(ctx, `SELECT workspace_id,coalesce(account_id,0),state,rev FROM crew_seats s
 WHERE id=? AND ((? AND workspace_id=?) OR (NOT ? AND account_id=?)) AND
 (state='invite' OR EXISTS(SELECT 1 FROM crew_visible_seats v WHERE v.id=s.id))`, q.ID, host, m.Workspace.ID, host, m.Account).
		Scan(&out.ws, &out.account, &state, &rev)
	if err != nil {
		return out, crewCheck(err)
	}
	if rev != q.Rev {
		return out, store.ErrConflict
	}
	if q.Action == "accept" {
		if state != "pending" {
			return out, store.ErrConflict
		}
		if _, err = tx.ExecContext(ctx, `UPDATE crew_seats SET state='active',expires=0,rev=rev+1 WHERE id=?`, q.ID); err != nil {
			return out, err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO scene_notices(account_id,kind,what,crew_seat,created_at) VALUES(?,'crew','accepted',?,?)`, out.account, q.ID, now.UnixMilli())
		return out, err
	}
	if state == "active" {
		// Report only vacated assignments. Other bands and one-off jobs are
		// neither listed in this preview nor affected by the deletion.
		_, err = tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,event_id,day,what,created_at)
 SELECT m.id,'crew',e.id,e.day,'host:'||j.id,? FROM crew_helpers h JOIN crew_jobs j ON j.id=h.job_id
 JOIN events e ON e.id=j.event_id AND e.workspace_id=j.workspace_id JOIN members m ON m.workspace_id=e.workspace_id
 WHERE h.seat_id=? AND h.state='confirmed' AND m.removed_at IS NULL AND m.tier='lid'
 AND unixepoch(e.day,'+1 day','+12 hours','utc')>unixepoch()`, now.UnixMilli(), q.ID)
		if err != nil {
			return out, err
		}
	}
	_, err = tx.ExecContext(ctx, `DELETE FROM crew_seats WHERE id=?`, q.ID)
	return out, err
}

func (q crewRequest) seatInvitation(ctx context.Context, tx *sql.Tx, account int64) (seatUpdate, error) {
	var out seatUpdate
	if len(q.Token) != 22 {
		return out, store.ErrNotFound
	}
	var id, ws int64
	var band, role, status string
	err := tx.QueryRowContext(ctx, `SELECT s.id,s.workspace_id,w.name,s.role,w.status FROM crew_seats s
 JOIN workspaces w ON w.id=s.workspace_id
 WHERE s.invite_hash=? AND s.state='invite' AND s.expires>unixepoch()
 AND NOT EXISTS(SELECT 1 FROM crew_blocked b WHERE b.host=s.workspace_id AND b.account_id=?)`,
		store.HashToken(q.Token), account).Scan(&id, &ws, &band, &role, &status)
	if err != nil {
		return out, crewCheck(err)
	}
	if q.Action == "preview" {
		out.value = map[string]string{"band": band, "role": role}
		return out, nil
	}
	if status == store.BandReadonly {
		return out, store.ErrForbidden
	}
	name := cleanName(q.Name, 60)
	if name == "" {
		return out, store.ErrBadChoice
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM crew_seats WHERE state='pending' AND expires<=unixepoch() AND workspace_id=? AND account_id=?`, ws, account); err != nil {
		return out, err
	}
	res, err := tx.ExecContext(ctx, `UPDATE OR IGNORE crew_seats SET name=?,state='pending',invite_hash=NULL,account_id=?,rev=rev+1 WHERE id=? AND state='invite'`, name, account, id)
	if err != nil {
		return out, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return out, store.ErrConflict
	}
	out.ws, out.account = ws, account
	_, err = tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,what,created_at)
 SELECT id,'crew',?,? FROM members WHERE workspace_id=? AND removed_at IS NULL AND tier='lid'`, "seat:"+strconv.FormatInt(id, 10), time.Now().UnixMilli(), ws)
	return out, err
}

func (q crewRequest) seatAnswer(ctx context.Context, tx *sql.Tx, account int64) (seatUpdate, error) {
	var out seatUpdate
	g, j, err := seatJob(ctx, tx, account, q.ID)
	if err != nil {
		return out, err
	}
	if j.Seat != q.Seat {
		return out, store.ErrNotFound
	}
	if q.Rev != j.Rev {
		return out, store.ErrConflict
	}
	if q.Action == "withdraw" {
		if j.Mine != "pending" && j.Mine != "confirmed" {
			return out, store.ErrConflict
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM crew_helpers WHERE job_id=? AND seat_id=?`, j.ID, j.Seat)
	} else {
		if j.Mine != "asked" {
			return out, store.ErrConflict
		}
		state := "declined"
		if q.Action == "apply" {
			if g.status == store.BandReadonly {
				return out, store.ErrForbidden
			}
			state = "pending"
		}
		if _, err = tx.ExecContext(ctx, `UPDATE crew_jobs SET rev=rev+1 WHERE id=?`, j.ID); err == nil {
			_, err = tx.ExecContext(ctx, `UPDATE crew_helpers SET state=? WHERE job_id=? AND seat_id=?`, state, j.ID, j.Seat)
		}
	}
	if err != nil {
		return out, err
	}
	out.ws, out.account = g.ws, account
	_, err = tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,event_id,day,what,created_at)
 SELECT id,'crew',?,?,?,? FROM members WHERE workspace_id=? AND removed_at IS NULL AND tier='lid'`,
		g.id, g.day, "host:"+strconv.FormatInt(j.ID, 10), time.Now().UnixMilli(), g.ws)
	return out, err
}

// Ask is a request, never a confirmation. It cannot replace a one-off
// application or reserve a role on behalf of someone else.
func (q crewRequest) askSeat(ctx context.Context, tx *sql.Tx, g crewGig, j crewJob) error {
	var account int64
	if err := tx.QueryRowContext(ctx, `SELECT account_id FROM crew_visible_seats
 WHERE id=? AND workspace_id=? AND role=? AND state='active'`, q.Seat, g.ws, j.Role).Scan(&account); err != nil {
		return crewCheck(err)
	}
	var helper int64
	err := tx.QueryRowContext(ctx, `INSERT INTO crew_helpers(job_id,seat_id,account_id,state)
 VALUES(?,?,?,'asked') ON CONFLICT(job_id,account_id) DO NOTHING RETURNING id`, j.ID, q.Seat, account).Scan(&helper)
	if err == sql.ErrNoRows {
		return store.ErrConflict
	}
	if err != nil {
		return err
	}
	return seatNotice(ctx, tx, helper, "asked", j.ID)
}

func seatNotice(ctx context.Context, tx *sql.Tx, helper int64, what string, job int64) error {
	// A removal leaves only a generic notification while this seat exists.
	if what != "ended" {
		what += ":" + strconv.FormatInt(job, 10)
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO scene_notices(account_id,kind,what,crew_seat,crew_helper,created_at)
 SELECT account_id,'crew',?,seat_id,CASE WHEN ?<>'ended' THEN id END,? FROM crew_active
 WHERE id=? AND job_id=? AND seat_id IS NOT NULL`, what, what, time.Now().UnixMilli(), helper, job)
	return err
}

// Only the technical view for an active sound seat on this particular gig.
// The gig and seat revisions cover rescheduling and concurrent revocation.
func (q crewRequest) sharePlan(ctx context.Context, tx *sql.Tx, g crewGig) error {
	var rev int64
	err := tx.QueryRowContext(ctx, `SELECT rev FROM crew_visible_seats WHERE id=? AND workspace_id=? AND state='active' AND role='sound'`, q.Seat, g.ws).Scan(&rev)
	if err != nil {
		return crewCheck(err)
	}
	if rev != q.SeatRev {
		return store.ErrConflict
	}
	query := `INSERT OR IGNORE INTO crew_shares(seat_id,event_id) VALUES(?,?)`
	if q.Action == "unshare" {
		query = `DELETE FROM crew_shares WHERE seat_id=? AND event_id=?`
	}
	res, err := tx.ExecContext(ctx, query, q.Seat, g.id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return store.ErrConflict
	}
	return nil
}

// The shared-plan link lasts only as long as that explicit release.
// A technical view that also accepts an assignment may opt in to the
// independent right of a confirmed sound helper on this exact seat.
func (s *server) seatTechnical(w http.ResponseWriter, r *http.Request, confirmed bool) (ws, event int64, ok bool) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	seat, ok := pathID(w, r)
	if !ok {
		return 0, 0, false
	}
	event, err := strconv.ParseInt(r.PathValue("event"), 10, 64)
	if err != nil || event <= 0 {
		eventErr(w, store.ErrNotFound)
		return 0, 0, false
	}
	err = s.st.DB.QueryRowContext(r.Context(), `SELECT s.workspace_id`+activeGig+`AND s.id=? AND e.id=? AND s.role='sound'
 AND (EXISTS(SELECT 1 FROM crew_shares WHERE seat_id=s.id AND event_id=e.id)
      OR (? AND EXISTS(SELECT 1 FROM crew_active h JOIN crew_jobs j ON j.id=h.job_id
            WHERE h.seat_id=s.id AND h.state='confirmed' AND j.event_id=e.id)))`, member(r).Account, seat, event, confirmed).Scan(&ws)
	if err != nil {
		eventErr(w, crewCheck(err))
		return 0, 0, false
	}
	return ws, event, true
}

// A sound engineer can read anonymous counts for a released gig or a
// confirmed task. Revalidate the grant after deriving the current list.
func (s *server) seatEquipment(w http.ResponseWriter, r *http.Request) {
	ws, event, ok := s.seatTechnical(w, r, true)
	if !ok {
		return
	}
	lines, err := s.st.GigEquipment(r.Context(), ws, event)
	if err != nil {
		eventErr(w, err)
		return
	}
	if _, _, ok := s.seatTechnical(w, r, true); !ok {
		return
	}
	writeJSON(w, http.StatusOK, lines)
}

func (s *server) sharedSeatPlot(w http.ResponseWriter, r *http.Request) {
	ws, event, ok := s.seatTechnical(w, r, false)
	if !ok {
		return
	}
	s.renderCrewPlot(w, r, ws, event, true, func() bool {
		_, _, allowed := s.seatTechnical(w, r, false)
		return allowed
	})
}

// Send a content-free invalidation, never an appointment or a member name.
func (s *server) pingCrewDates(r *http.Request) {
	ids, err := crewIDs(r.Context(), s.st.DB, `SELECT account_id FROM crew_visible_seats WHERE state='active' AND workspace_id=?`, member(r).Workspace.ID)
	if err != nil {
		return
	}
	for _, id := range ids {
		s.crewPing(id)
	}
}
