package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

type crewQuery interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}
type crewJob struct {
	Seat    int64             `json:"seat,omitempty"`
	Event   int64             `json:"event,omitempty"`
	ID      int64             `json:"id"`
	Role    string            `json:"role"`
	Day     string            `json:"day"`
	Place   string            `json:"place"`
	Band    string            `json:"band"`
	Start   string            `json:"start"`
	Expires int64             `json:"expires"`
	Rev     int64             `json:"rev"`
	Filled  bool              `json:"filled"`
	Mine    string            `json:"mine,omitempty"`
	Brief   string            `json:"brief,omitempty"`
	Contact string            `json:"contact,omitempty"`
	Media   []crewAsset       `json:"media,omitempty"`
	Times   *store.GigDetails `json:"times,omitempty"`
	// Address and Parking: the gig link's place block (A2 BC-23), for a
	// confirmed helper and the band; never the draaiboek's contact or notes.
	Address string       `json:"address,omitempty"`
	Parking string       `json:"parking,omitempty"`
	Titles  []string     `json:"titles,omitempty"`
	Plot    bool         `json:"plot,omitempty"`
	Invite  bool         `json:"invite,omitempty"`
	People  []crewPerson `json:"people,omitempty"`
}
type crewPerson struct {
	Seat    int64  `json:"seat,omitempty"`
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	State   string `json:"state"`
	Outside bool   `json:"outside"`
	Guest   bool   `json:"guest,omitempty"` // took the task by name on its link (crewlink.go)
}
type crewBoard struct {
	Seats   []crewSeat  `json:"seats,omitempty"`
	Host    bool        `json:"host"`
	Expires int64       `json:"expires,omitempty"`
	Event   int64       `json:"event,omitempty"`
	Rev     int64       `json:"rev,omitempty"`
	Jobs    []crewJob   `json:"jobs"`
	Media   []crewAsset `json:"media,omitempty"`
}
type crewRequest struct {
	Seat    int64   `json:"seat"`
	SeatRev int64   `json:"seat_rev"`
	Name    string  `json:"name"`
	Action  string  `json:"action"`
	Event   int64   `json:"event"`
	ID      int64   `json:"id"`
	Rev     int64   `json:"rev"`
	Person  int64   `json:"person"`
	Role    string  `json:"role"`
	Brief   string  `json:"brief"`
	Contact string  `json:"contact"`
	Media   []int64 `json:"media"`
	Token   string  `json:"token"`
}

func (s *server) crewRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/crew/seats", s.auth(s.bandSeats))
	mux.Handle("POST /api/crew/seats", s.auth(s.bandSeats))
	mux.Handle("GET /api/me/crew", s.auth(s.myCrew))
	mux.Handle("POST /api/me/crew", s.auth(s.myCrew))
	mux.Handle("GET /api/me/crew/{id}/plot", s.auth(s.crewPlot(true)))
	mux.Handle("GET /api/me/crew/{id}/media/{asset}", s.auth(s.crewMedia(true)))
	mux.Handle("GET /api/me/crew/seats/{id}/events/{event}/gear", s.auth(s.seatEquipment))
	mux.Handle("GET /api/me/crew/seats/{id}/events/{event}/plot", s.auth(s.sharedSeatPlot))
	mux.Handle("GET /api/crew", s.auth(s.showCrew))
	mux.Handle("POST /api/crew/preview", s.auth(s.showCrew))
	mux.Handle("POST /api/crew", s.auth(s.changeCrew))
	mux.Handle("GET /api/crew/{id}/plot", s.auth(s.crewPlot(false)))
	mux.Handle("GET /api/crew/{id}/media/{asset}", s.auth(s.crewMedia(false)))
}

// All reads in a response use the same snapshot, including the authorization
// check, selected media and title projection. No grant is a band membership.
type crewGig struct {
	id, ws, rev, setlist                     int64
	band, place, day, start, details, status string
	host                                     bool
}

func crewCheck(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return store.ErrNotFound
	}
	return err
}
func readGig(ctx context.Context, db crewQuery, m store.Member, id int64) (crewGig, error) {
	var g crewGig
	err := db.QueryRowContext(ctx, `SELECT e.id,e.workspace_id,e.rev,coalesce(e.setlist_id,0),w.name,e.place,e.day,coalesce(e.start,''),e.details,w.status,c.tier='lid' AND c.workspace_id=w.id
 FROM events e JOIN workspaces w ON w.id=e.workspace_id
 JOIN crew_candidates c ON c.host=w.id AND c.member_id=? AND c.account_id=?
 WHERE e.id=? AND e.kind='optreden' AND e.state='bevestigd'`, m.ID, m.Account, id).Scan(&g.id, &g.ws, &g.rev, &g.setlist, &g.band, &g.place, &g.day, &g.start, &g.details, &g.status, &g.host)
	if err != nil {
		return g, crewCheck(err)
	}
	if store.CrewExpiry(g.day) <= time.Now().Unix() {
		return g, store.ErrNotFound
	}
	return g, nil
}

func crewIDs(ctx context.Context, db crewQuery, q string, args ...any) ([]int64, error) {
	rows, err := db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func readJob(ctx context.Context, db crewQuery, m store.Member, id int64) (crewGig, crewJob, error) {
	var j crewJob
	var event int64
	err := db.QueryRowContext(ctx, `SELECT j.event_id,j.id,j.role,j.rev,j.invite_hash IS NOT NULL,
 EXISTS(SELECT 1 FROM crew_active h WHERE h.job_id=j.id AND h.state='confirmed') OR EXISTS(SELECT 1 FROM crew_guests WHERE job_id=j.id),
 coalesce((SELECT state FROM crew_active WHERE job_id=j.id AND account_id=? AND member_id IS NOT NULL),'')
 FROM crew_jobs j JOIN events e ON e.id=j.event_id AND e.workspace_id=j.workspace_id WHERE j.id=?`, m.Account, id).Scan(&event, &j.ID, &j.Role, &j.Rev, &j.Invite, &j.Filled, &j.Mine)
	if err != nil {
		return crewGig{}, j, crewCheck(err)
	}
	g, err := readGig(ctx, db, m, event)
	j.Band, j.Place, j.Day, j.Start, j.Expires = g.band, g.place, g.day, g.start, store.CrewExpiry(g.day)
	return g, j, err
}

func (s *server) crewAccess(ctx context.Context, m store.Member, id int64, seat bool) (eventID, wsID int64, role string, media []int64, err error) {
	tx, err := s.st.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return
	}
	defer tx.Rollback()
	var g crewGig
	var j crewJob
	if seat {
		g, j, err = seatJob(ctx, tx, m.Account, id)
	} else {
		g, j, err = readJob(ctx, tx, m, id)
	}
	if err != nil {
		return
	}
	if !g.host && j.Mine != "confirmed" {
		err = store.ErrNotFound
		return
	}
	media, err = crewIDs(ctx, tx, `SELECT media_id FROM crew_assets WHERE job_id=?`, id)
	return g.id, g.ws, j.Role, media, err
}

func (j *crewJob) project(ctx context.Context, db crewQuery, g crewGig, host bool) error {
	if !host {
		j.Invite = false
	}
	if !host && j.Mine != "confirmed" {
		return nil
	}
	if err := db.QueryRowContext(ctx, `SELECT brief,contact,role='sound' AND EXISTS(SELECT 1 FROM stage_plots WHERE workspace_id=? AND (event_id IS NULL OR event_id=?)) FROM crew_jobs WHERE id=?`, g.ws, g.id, j.ID).Scan(&j.Brief, &j.Contact, &j.Plot); err != nil {
		return err
	}
	var d store.GigDetails
	if json.Unmarshal([]byte(g.details), &d) == nil {
		times := store.GigDetails{LoadIn: d.LoadIn, Soundcheck: d.Soundcheck, Doors: d.Doors, SetStart: d.SetStart, Curfew: d.Curfew}
		if !times.Empty() {
			j.Times = &times
		}
		j.Address, j.Parking = d.Address, d.Parking
	}
	if g.setlist != 0 {
		rows, err := db.QueryContext(ctx, `SELECT s.title FROM setlists l, json_each(l.body_json,'$.items') i JOIN songs s ON s.id=json_extract(i.value,'$.song')
   WHERE l.id=? AND l.workspace_id=? AND s.workspace_id=l.workspace_id AND s.deleted_at IS NULL ORDER BY i.key`, g.setlist, g.ws)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var title string
			if err := rows.Scan(&title); err != nil {
				return err
			}
			j.Titles = append(j.Titles, title)
		}
		if err := rows.Err(); err != nil {
			return err
		}
	}
	ids, err := crewIDs(ctx, db, `SELECT media_id FROM crew_assets WHERE job_id=?`, j.ID)
	if err != nil {
		return err
	}
	if len(ids) > 0 {
		assets, err := crewAssets(ctx, db, g.ws, g.id)
		if err != nil {
			return err
		}
		for _, a := range assets {
			if slices.Contains(ids, a.ID) {
				j.Media = append(j.Media, a)
			}
		}
	}
	if !host {
		return nil
	}
	rows, err := db.QueryContext(ctx, `SELECT id,display_name,state,outside,coalesce(seat_id,0) FROM crew_active WHERE job_id=? ORDER BY id`, j.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var p crewPerson
		if err := rows.Scan(&p.ID, &p.Name, &p.State, &p.Outside, &p.Seat); err != nil {
			return err
		}
		j.People = append(j.People, p)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	var guest crewPerson
	err = db.QueryRowContext(ctx, `SELECT id,name FROM crew_guests WHERE job_id=?`, j.ID).Scan(&guest.ID, &guest.Name)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	guest.State, guest.Outside, guest.Guest = "confirmed", true, true
	j.People = append(j.People, guest)
	return nil
}

func (s *server) showCrew(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var event int64
	var token string
	if r.Method == http.MethodPost {
		var q struct {
			Token string `json:"token"`
		}
		if !readJSON(w, r, &q) || !s.allowPost(w, m) {
			return
		}
		token = q.Token
		if len(token) != 22 {
			storeErr(w, store.ErrNotFound)
			return
		}
	} else if r.URL.Query().Has("event") {
		event, _ = strconv.ParseInt(r.URL.Query().Get("event"), 10, 64)
		if event <= 0 {
			storeErr(w, store.ErrBadChoice)
			return
		}
	}
	b, err := s.crewBoard(r.Context(), m, event, token)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}
func (s *server) crewBoard(ctx context.Context, m store.Member, event int64, token string) (crewBoard, error) {
	b := crewBoard{Jobs: []crewJob{}}
	tx, err := s.st.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return b, err
	}
	defer tx.Rollback()
	var ids []int64
	switch {
	case token != "":
		ids, err = crewIDs(ctx, tx, `SELECT id FROM crew_jobs WHERE invite_hash=?`, store.HashToken(token))
		if err == nil && len(ids) != 1 {
			return b, store.ErrNotFound
		}
	case event != 0:
		g, err := readGig(ctx, tx, m, event)
		if err != nil {
			return b, err
		}
		if g.ws != m.Workspace.ID {
			return b, store.ErrNotFound
		}
		b.Host, b.Event, b.Rev = g.host, g.id, g.rev
		b.Expires = store.CrewExpiry(g.day)
		if b.Host {
			b.Seats, err = seatList(ctx, tx, g.ws, 0, event)
			if err != nil {
				return b, err
			}
			b.Media, err = crewAssets(ctx, tx, g.ws, g.id)
			if err != nil {
				return b, err
			}
		}
		ids, err = crewIDs(ctx, tx, `SELECT id FROM crew_jobs WHERE event_id=? ORDER BY id`, event)
		if err != nil {
			return b, err
		}
	default:
		ids, err = crewIDs(ctx, tx, `SELECT j.id FROM crew_active h JOIN crew_jobs j ON j.id=h.job_id JOIN events e ON e.id=j.event_id
    WHERE h.account_id=? AND h.member_id IS NOT NULL AND e.day>=? ORDER BY e.day,e.start,j.id`, m.Account, time.Now().AddDate(0, 0, -1).Format(time.DateOnly))
	}
	if err != nil {
		return b, err
	}
	for _, id := range ids {
		g, j, err := readJob(ctx, tx, m, id)
		if err == store.ErrNotFound && token == "" {
			continue
		}
		if err != nil {
			return b, err
		}
		if err := j.project(ctx, tx, g, b.Host); err != nil {
			return b, err
		}
		b.Jobs = append(b.Jobs, j)
	}
	return b, nil
}

func (s *server) changeCrew(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var q crewRequest
	if !readJSON(w, r, &q) || !s.allowPost(w, m) {
		return
	}
	ctx := r.Context()
	tx, err := s.st.DB.BeginTx(ctx, nil)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	// Remember accounts before cancellation or replacement drops their rows.
	accounts, err := crewIDs(ctx, tx, `SELECT account_id FROM crew_active WHERE job_id=? AND seat_id IS NOT NULL AND ? IN ('accept','decline','remove','cancel','edit')
	 UNION SELECT account_id FROM crew_visible_seats WHERE id=? AND workspace_id=? AND state='active' AND ? IN ('ask','share','unshare')`, q.ID, q.Action, q.Seat, m.Workspace.ID, q.Action)
	if err != nil {
		serverErr(w, err)
		return
	}
	audience, token, err := q.save(ctx, tx, m)
	if err != nil {
		storeErr(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publishMembers(audience, liveEvent{Type: "changed", Topic: "crew", Client: clientID(r)})
	s.pingNotices(r, audience)
	for _, account := range accounts {
		s.crewPing(account)
	}
	if token != "" {
		writeJSON(w, 200, map[string]string{"token": token})
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (q crewRequest) save(ctx context.Context, tx *sql.Tx, m store.Member) ([]int64, string, error) {
	var g crewGig
	var j crewJob
	var err error
	byEvent := q.Action == "create" || q.Action == "share" || q.Action == "unshare"
	if byEvent {
		g, err = readGig(ctx, tx, m, q.Event)
		j.Rev = g.rev
	} else {
		g, j, err = readJob(ctx, tx, m, q.ID)
	}
	if err != nil {
		return nil, "", err
	}
	// A guessed ID must not reveal either the current version or the band.
	switch q.Action {
	case "apply":
		if q.Token != "" || g.ws != m.Workspace.ID {
			var ok bool
			if len(q.Token) != 22 {
				return nil, "", store.ErrNotFound
			}
			err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM crew_jobs WHERE id=? AND invite_hash=?)`, q.ID, store.HashToken(q.Token)).Scan(&ok)
			if err != nil {
				return nil, "", err
			}
			if !ok {
				return nil, "", store.ErrNotFound
			}
		}
		if j.Mine != "" {
			return nil, "", store.ErrConflict
		}
	case "withdraw":
		if j.Mine != "pending" && j.Mine != "confirmed" {
			return nil, "", store.ErrNotFound
		}
	default:
		if !g.host {
			return nil, "", store.ErrNotFound
		}
	}
	if g.status == store.BandReadonly && q.Action != "withdraw" {
		return nil, "", store.ErrForbidden
	}
	if q.Rev != j.Rev {
		return nil, "", store.ErrConflict
	}

	audience, err := crewIDs(ctx, tx, `SELECT id FROM members WHERE workspace_id=? AND removed_at IS NULL AND tier IN ('lid','invaller','aanhang')
 UNION SELECT member_id FROM crew_helpers WHERE job_id=? AND member_id IS NOT NULL`, g.ws, j.ID)
	if err != nil {
		return nil, "", err
	}
	audience = append(audience, m.ID)
	var token string
	if !byEvent {
		if _, err := tx.ExecContext(ctx, `UPDATE crew_jobs SET rev=rev+1 WHERE id=?`, j.ID); err != nil {
			return nil, "", err
		}
	}
	switch q.Action {
	case "ask":
		err = q.askSeat(ctx, tx, g, j)
	case "share", "unshare":
		err = q.sharePlan(ctx, tx, g)
	case "create", "edit":
		err = q.setBrief(ctx, tx, g)
		if err == nil && q.Action == "edit" {
			err = crewNotify(ctx, tx, j.ID, "changed", "confirmed")
		}
	case "invite", "revoke":
		var hash []byte
		if q.Action == "invite" {
			token, hash = store.NewToken()
		}
		_, err = tx.ExecContext(ctx, `UPDATE crew_jobs SET invite_hash=? WHERE id=?`, hash, j.ID)
	case "cancel":
		_, err = tx.ExecContext(ctx, `DELETE FROM crew_jobs WHERE id=?`, j.ID)
	case "unguest":
		// Freeing a task taken by name on its link ends that link too.
		var res sql.Result
		res, err = tx.ExecContext(ctx, `DELETE FROM crew_guests WHERE job_id=?`, j.ID)
		if err == nil {
			if n, _ := res.RowsAffected(); n == 0 {
				return nil, "", store.ErrConflict
			}
			_, err = tx.ExecContext(ctx, `UPDATE crew_jobs SET invite_hash=NULL WHERE id=?`, j.ID)
		}
	case "apply", "withdraw":
		if q.Action == "apply" {
			var res sql.Result
			res, err = tx.ExecContext(ctx, `INSERT INTO crew_helpers(job_id,member_id,account_id,state) VALUES(?,?,?,'pending') ON CONFLICT(job_id,account_id) DO NOTHING`, j.ID, m.ID, m.Account)
			if err == nil {
				if n, _ := res.RowsAffected(); n == 0 {
					return nil, "", store.ErrConflict
				}
			}
			if err == nil && q.Token != "" {
				_, err = tx.ExecContext(ctx, `UPDATE crew_jobs SET invite_hash=NULL WHERE id=?`, j.ID)
			}
		} else {
			_, err = tx.ExecContext(ctx, `DELETE FROM crew_helpers WHERE job_id=? AND account_id=?`, j.ID, m.Account)
		}
		if err == nil {
			_, err = tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,event_id,day,what,created_at)
       SELECT member_id,'crew',?,?,?,? FROM crew_candidates WHERE host=? AND workspace_id=host AND tier='lid' AND account_id<>?`,
				g.id, g.day, "host:"+strconv.FormatInt(j.ID, 10), time.Now().UnixMilli(), g.ws, m.Account)
		}
	case "accept", "decline", "remove":
		err = q.decide(ctx, tx)
	default:
		return nil, "", store.ErrBadChoice
	}
	return audience, token, err
}

func (q crewRequest) setBrief(ctx context.Context, tx *sql.Tx, g crewGig) error {
	q.Brief = strings.TrimSpace(q.Brief)
	q.Contact = strings.TrimSpace(q.Contact)
	if utf8.RuneCountInString(q.Brief) > 400 || utf8.RuneCountInString(q.Contact) > 160 || len(q.Media) > 100 {
		return store.ErrBadChoice
	}
	if q.Action == "create" {
		if !validCrewRole(q.Role) {
			return store.ErrBadChoice
		}
		err := tx.QueryRowContext(ctx, `INSERT INTO crew_jobs(workspace_id,event_id,role,brief,contact) VALUES(?,?,?,?,?) RETURNING id`, g.ws, g.id, q.Role, q.Brief, q.Contact).Scan(&q.ID)
		if err != nil {
			return err
		}
	} else {
		if _, err := tx.ExecContext(ctx, `UPDATE crew_jobs SET brief=?,contact=? WHERE id=?`, q.Brief, q.Contact, q.ID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM crew_assets WHERE job_id=?`, q.ID); err != nil {
			return err
		}
	}
	if len(q.Media) == 0 {
		return nil
	}
	assets, err := crewAssets(ctx, tx, g.ws, g.id)
	if err != nil {
		return err
	}
	allowed := map[int64]bool{}
	for _, a := range assets {
		allowed[a.ID] = true
	}
	for _, id := range q.Media {
		if !allowed[id] {
			return store.ErrBadChoice
		}
		delete(allowed, id)
		if _, err := tx.ExecContext(ctx, `INSERT INTO crew_assets(job_id,media_id) VALUES(?,?)`, q.ID, id); err != nil {
			return err
		}
	}
	return nil
}

// The decision targets an application, not an arbitrary member. Replacement
// and revocation commit together. Reserves never advance automatically.
func (q crewRequest) decide(ctx context.Context, tx *sql.Tx) error {
	var state string
	var member int64
	if err := tx.QueryRowContext(ctx, `SELECT coalesce(member_id,0),state FROM crew_active WHERE job_id=? AND id=?`, q.ID, q.Person).Scan(&member, &state); err != nil {
		return crewCheck(err)
	}
	if q.Action == "remove" && state != "confirmed" || q.Action != "remove" && state != "pending" {
		return store.ErrConflict
	}
	if q.Action == "accept" {
		// One person per task: a name taken on the task's link gives way,
		// and that link ends with it.
		if _, err := tx.ExecContext(ctx, `UPDATE crew_jobs SET invite_hash=NULL WHERE id=? AND EXISTS(SELECT 1 FROM crew_guests WHERE job_id=?)`, q.ID, q.ID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM crew_guests WHERE job_id=?`, q.ID); err != nil {
			return err
		}
	}
	if q.Action == "accept" || q.Action == "remove" {
		if err := crewNotify(ctx, tx, q.ID, "ended", "confirmed"); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM crew_helpers WHERE job_id=? AND state='confirmed'`, q.ID); err != nil {
			return err
		}
		if q.Action == "remove" {
			return nil
		}
	}
	next := "declined"
	if q.Action == "accept" {
		next = "confirmed"
	}
	if _, err := tx.ExecContext(ctx, `UPDATE crew_helpers SET state=? WHERE job_id=? AND id=?`, next, q.ID, q.Person); err != nil {
		return err
	}
	if member == 0 {
		return seatNotice(ctx, tx, q.Person, next, q.ID)
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,what,created_at) VALUES(?,'crew',?,?)`, member, next+":"+strconv.FormatInt(q.ID, 10), time.Now().UnixMilli())
	return err
}
func crewNotify(ctx context.Context, tx *sql.Tx, job int64, what, state string) error {
	helpers, err := crewIDs(ctx, tx, `SELECT id FROM crew_active WHERE job_id=? AND state=? AND seat_id IS NOT NULL`, job, state)
	if err != nil {
		return err
	}
	for _, h := range helpers {
		if err := seatNotice(ctx, tx, h, what, job); err != nil {
			return err
		}
	}
	if what != "ended" {
		what += ":" + strconv.FormatInt(job, 10)
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,what,created_at)
 SELECT member_id,'crew',?,? FROM crew_active WHERE job_id=? AND state=? AND member_id IS NOT NULL`, what, time.Now().UnixMilli(), job, state)
	return err
}
