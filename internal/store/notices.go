package store

import (
	"context"
	"database/sql"
	"errors"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Notices: someone mentioned you, replied to you or wrote to you alone (dm),
// a band shared something into a space you are in, a band asked to connect,
// a band joined a space, a planned gig or rehearsal moved or was cancelled
// (event). In-app; a device that opted in also gets some kinds as a browser
// notification (server/push.go re-reads this list, so the same audience
// rule decides). Each notice points at what it is about and
// is re-checked against the audience rule when listed, so a notice never
// reveals a conversation its member can no longer read.

// Notice is one entry of the notice list.
type Notice struct {
	Credit     int64    `json:"credit,omitempty"`
	ID         int64    `json:"id"`
	Kind       string   `json:"kind"` // mention | reply | dm | share | connect | space | judge | comment | approval | event | plan | invaller | release | opheffen | plein | leerlijst | aanvraag | invullen | fotos | stil
	At         int64    `json:"at"`
	Read       bool     `json:"read"`
	By         string   `json:"by,omitempty"`
	Band       string   `json:"band,omitempty"` // the other band (connect, space, share)
	Conv       int64    `json:"conv,omitempty"`
	ConvTitle  string   `json:"conv_title,omitempty"`
	Space      int64    `json:"space,omitempty"`
	SpaceName  string   `json:"space_name,omitempty"`
	Message    int64    `json:"message,omitempty"`
	Excerpt    string   `json:"excerpt,omitempty"`
	Connection int64    `json:"connection,omitempty"`
	State      string   `json:"state,omitempty"`     // a connection's state
	Expense    int64    `json:"expense,omitempty"`   // personal balance, only for participants
	Count      int      `json:"count,omitempty"`     // judge: takes still awaiting my rating
	Recording  int64    `json:"recording,omitempty"` // comment: the take
	RecName    string   `json:"rec_name,omitempty"`  // comment: the take's name
	Night      string   `json:"night,omitempty"`     // judge: the session key
	Day        string   `json:"day,omitempty"`       // judge: the day played
	CrewStart  string   `json:"crew_start,omitempty"`
	CrewPart   string   `json:"crew_part,omitempty"`
	At2        *float64 `json:"t,omitempty"`          // comment: its time in the take
	// A remark about a song (mention, reply, comment; G25 B10): the song and
	// the remark (the top message of its thread), so the notice opens the
	// song at that remark (noticepath.go). Zero when the message is no remark
	// with a place, or the take has no song.
	Song   int64 `json:"song,omitempty"`
	Remark int64 `json:"remark,omitempty"`
	Request    int64    `json:"request,omitempty"`    // approval: the tier request; scene-inval: the invaller request
	Instrument string   `json:"instrument,omitempty"` // scene-inval: the instrument asked for
	Subject    string   `json:"subject,omitempty"`    // approval: who would get the tier
	SubjectID  int64    `json:"subject_id,omitempty"` // stil (drift.go): the quiet member, whose card the notice opens
	Tier       string   `json:"tier,omitempty"`       // approval: which tier
	Joining    bool     `json:"joining,omitempty"`    // approval: a new member waiting to get in
	OneLid     bool     `json:"one_lid,omitempty"`    // approval: Subject asks to switch "Een tweede lid keurt goed" off
	For        string   `json:"for,omitempty"`        // aanvraag (personal.go): the name on the personal invite
	Group      bool     `json:"group,omitempty"`      // aanvraag (personal.go): came in through the founding group link (M20)
	Until      int64    `json:"until,omitempty"`      // aanvraag: Toch weigeren is possible until (unix s)
	Refuser    string   `json:"refuser,omitempty"`    // aanvraag: the lid who refused (What "geweigerd")
	Seat       bool     `json:"seat,omitempty"`       // aanvraag: they claimed an existing seat (seatclaim.go)
	Event      int64    `json:"event,omitempty"`      // scene notices (social.go): the event
	What       string   `json:"what,omitempty"`       // scene notices: what happened (going, waitlist, moved, cancelled…); event: moved | cancelled
	EventKind  string   `json:"event_kind,omitempty"` // event: optreden | repetitie | …
	// A moved event (kind event, what moved): where it is now, read from the
	// event itself, so the bell, push and mail say the new day, time and place.
	NewDay    string `json:"new_day,omitempty"`
	NewPart   string `json:"new_part,omitempty"`
	NewStart  string `json:"new_start,omitempty"`
	NewPlace  string `json:"new_place,omitempty"`
	Post      int64  `json:"post,omitempty"`       // scene notices of the prikbord: the post
	PlanLabel string `json:"plan_label,omitempty"` // plan: the plan asked for (approved | rejected)
	Page      string `json:"page,omitempty"`       // release: the release's page
	// Path: where the notice lands, band-relative (noticepath.go). The bell,
	// push, mail and search all go there.
	Path       string `json:"path,omitempty"`
	Plein      int64  `json:"plein,omitempty"` // plein (pleinhandover.go): the plein; What orphan | admin | offer | assigned, State why it has no moderator, Subject who offers it
	PleinTitle string `json:"plein_title,omitempty"`
	// Follow notices (scene-release, scene-post; following.go): the owner
	// to stop following (a band, or a Muzikantkaart's id) and whether the
	// person still follows it. The digest: Nieuw van wie je volgt.
	FollowBand int64 `json:"follow_band,omitempty"`
	FollowCard int64 `json:"follow_card,omitempty"`
	Following  bool  `json:"following,omitempty"`
	// OwnBand: a live notice of the person's own band (lid or invaller):
	// it falls under "events", on by default, not under "volgen".
	OwnBand bool         `json:"own_band,omitempty"`
	Lines   []FollowLine `json:"lines,omitempty"`
	Release int64        `json:"-"` // scene-release: its latest live release
	stream  int64        // private link target, never a playback grant
	detail  string       // scene-release: the releases it tells of (JSON ids)
}

func (s *Store) addNotice(ctx context.Context, member int64, kind string, by int64, refs map[string]int64) {
	// A muted conversation, or a band whose talk the member muted, makes no
	// notice, but a mention or a reply only when also quiet (announce.go);
	// an announcement comes through all the same.
	if id := refs["conversation_id"]; id != 0 && kind != "mededeling" && s.talkMuted(ctx, member, id, kind) {
		return
	}
	cols, ph, args := []string{"member_id", "kind", "by_member", "created_at"}, []string{"?", "?", "?", "?"}, []any{member, kind, nullable(by), nowMS()}
	for _, k := range []string{"conversation_id", "message_id", "connection_id", "space_id", "recording_id"} {
		if v := refs[k]; v != 0 {
			cols, ph, args = append(cols, k), append(ph, "?"), append(args, v)
		}
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(`+strings.Join(cols, ",")+`) VALUES (`+strings.Join(ph, ",")+`)`, args...); err == nil {
		s.noticed(0, member, 0)
	}
}

// addAccountNotice: a notice about a person's own conversation (a Gesprek or
// a plein) for account acct, in their account's bell (scene_notices): the
// same in every band, and also without one. kind: mention | reply | dm.
// Nothing when acct muted the conversation.
func (s *Store) addAccountNotice(ctx context.Context, acct int64, kind string, conv, msg int64) bool {
	if kind == "first-post" || kind == "unanswered" {
		return s.addForumPrompt(ctx, acct, kind, conv, msg)
	}
	if acct == 0 {
		return false
	}
	var muted bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM account_reads WHERE conversation_id = ? AND account_id = ? AND muted = 1)`, conv, acct).Scan(&muted); err != nil || muted {
		return false
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, conversation_id, message_id, created_at) VALUES (?,?,?,?,?)`,
		acct, kind, conv, nullable(msg), nowMS()); err != nil {
		return false
	}
	s.noticed(acct, 0, 0)
	return true
}

// Told is who got a notice: band members, and people (accounts) for the
// notices of their own conversations. The server pings both live.
type Told struct {
	Members  []int64
	Accounts []int64
}

// notifyWorkspace notifies every active lid and invaller of band ws (spaces
// and connections between bands are not aanhang's business).
func (s *Store) notifyWorkspace(ctx context.Context, ws int64, kind string, by int64, refs map[string]int64) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller')`, ws)
	if err != nil {
		return
	}
	var ids []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		ids = append(ids, v)
	}
	rows.Close()
	for _, id := range ids {
		s.addNotice(ctx, id, kind, by, refs)
	}
}

// notifyBands notifies the members of every band in a space except m's own.
func (s *Store) notifyBands(ctx context.Context, space int64, m Member, kind string, refs map[string]int64) {
	bands, err := s.SpaceBands(ctx, space)
	if err != nil {
		return
	}
	for _, b := range bands {
		if b != m.Workspace.ID {
			s.notifyWorkspace(ctx, b, kind, m.ID, refs)
		}
	}
}

// NotifyMessage records the notices a new message causes: mentions of people
// who can read it, a reply to someone else's message, and in a space a shared
// card for the other bands. Returns who got one (for live pings).
func (s *Store) NotifyMessage(ctx context.Context, m Member, c Conv, msg Message, people []Person) Told {
	if c.Scope == ScopeKanaal {
		if c.ws == 0 {
			owner := s.CardPostOwner(ctx, c.ID)
			var recent bool
			if owner != 0 && m.Account != owner && msg.Parent != 0 && s.DB.QueryRowContext(ctx,
				`SELECT EXISTS(SELECT 1 FROM scene_notices WHERE account_id=? AND conversation_id=? AND kind='reply' AND created_at>?)`,
				owner, c.ID, nowMS()-replyNoticeEvery).Scan(&recent) == nil && !recent && s.addAccountNotice(ctx, owner, "reply", c.ID, msg.ID) {
				return Told{Accounts: []int64{owner}}
			}
			return Told{}
		}
		return Told{Members: s.notifyChannelReply(ctx, m, c, msg)} // posts.go
	}
	if c.Scope == ScopeDirect {
		return s.notifyDirect(ctx, m, c, msg)
	}
	if msg.Announce {
		// One notice for everyone, instead of mentions and a reply.
		return Told{Members: s.notifyAnnounce(ctx, m, c, msg, people)}
	}
	refs := map[string]int64{"conversation_id": c.ID, "message_id": msg.ID}
	if c.Space != 0 {
		refs["space_id"] = c.Space
	}
	done := map[int64]bool{m.ID: true}
	var out []int64
	for _, id := range Mentions(msg.Body, people) {
		if !done[id] {
			done[id] = true
			s.addNotice(ctx, id, "mention", m.ID, refs)
			out = append(out, id)
		}
	}
	if msg.Parent != 0 {
		var author sql.NullInt64
		s.DB.QueryRowContext(ctx, `SELECT author_id FROM messages WHERE id = ?`, msg.Parent).Scan(&author)
		if author.Valid && !done[author.Int64] {
			for _, p := range people { // only someone who can still read it
				if p.ID == author.Int64 {
					done[p.ID] = true
					s.addNotice(ctx, p.ID, "reply", m.ID, refs)
					out = append(out, p.ID)
				}
			}
		}
	}
	// A Gesprek (one-on-one) notifies on every message (notifyDirect); a
	// private channel of the band notifies like any other, by mention or reply.
	// A comment on a recording reaches its followers: the uploader, whoever
	// wrote in its conversation before, and whoever made it their favourite
	// take; only those who can read the conversation (people).
	if c.Recording != 0 && c.Space == 0 {
		can := map[int64]bool{}
		for _, p := range people {
			can[p.ID] = true
		}
		cr := map[string]int64{"conversation_id": c.ID, "message_id": msg.ID, "recording_id": c.Recording}
		for _, id := range s.recFollowers(ctx, c.Recording, c.ID) {
			if can[id] && !done[id] {
				done[id] = true
				s.addNotice(ctx, id, "comment", m.ID, cr)
				out = append(out, id)
			}
		}
	}
	if c.Space != 0 && len(msg.Card) > 0 {
		for _, p := range people {
			if !done[p.ID] && p.Band != "" {
				var ws int64
				s.DB.QueryRowContext(ctx, `SELECT workspace_id FROM members WHERE id = ?`, p.ID).Scan(&ws)
				if ws != m.Workspace.ID {
					done[p.ID] = true
					s.addNotice(ctx, p.ID, "share", m.ID, refs)
					out = append(out, p.ID)
				}
			}
		}
	}
	return Told{Members: out}
}

// notifyDirect: every message in a Gesprek reaches the other person's bell
// (band leader, 20 Dec 2026: a private message between two people always
// notifies; push and e-mail follow the person's own settings). Not when they
// blocked the writer (then they no longer have it) or muted the Gesprek.
func (s *Store) notifyDirect(ctx context.Context, m Member, c Conv, msg Message) Told {
	me := s.accountOf(ctx, m)
	other := c.DirectOther(me)
	if other == 0 || s.BlockedBy(ctx, other, me) {
		return Told{}
	}
	if !s.addDirectNotice(ctx, other, c.ID, msg.ID) {
		return Told{}
	}
	return Told{Accounts: []int64{other}}
}

// dmBurst: messages in a Gesprek closer together than this are one burst,
// told by one notice (one push, one e-mail line).
const dmBurst = 10 * 60 * 1000 // ms

// addDirectNotice: the 'dm' notice of a Gesprek for acct, at most one in the
// bell per Gesprek while it is unread. A message within dmBurst of the
// previous one folds into the unread notice (its id stays, so push and
// e-mail, which go by id, do not tell it again; it points at the newest
// message and counts them). After a pause the unread notice is replaced by
// a new one with the running count, so a message hours later is told again.
// Reading the Gesprek reads the notice (SeenConv), and the next message
// starts a new one.
func (s *Store) addDirectNotice(ctx context.Context, acct, conv, msg int64) bool {
	if acct == 0 {
		return false
	}
	var muted bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM account_reads WHERE conversation_id = ? AND account_id = ? AND muted = 1)`, conv, acct).Scan(&muted); err != nil || muted {
		return false
	}
	now := nowMS()
	var id, at int64
	var count int
	s.DB.QueryRowContext(ctx, `SELECT id, created_at, count FROM scene_notices WHERE account_id = ? AND conversation_id = ? AND kind = 'dm' AND read_at IS NULL ORDER BY id DESC LIMIT 1`,
		acct, conv).Scan(&id, &at, &count)
	if count < 1 {
		count = 1
	}
	if id != 0 && now-at < dmBurst {
		if _, err := s.DB.ExecContext(ctx, `UPDATE scene_notices SET message_id = ?, count = ?, created_at = ? WHERE id = ?`, nullable(msg), count+1, now, id); err != nil {
			return false
		}
		s.noticed(acct, 0, 0)
		return true
	}
	next := 1
	if id != 0 {
		next = count + 1
	}
	// Insert before removing the old one: a new id above every one before
	// (SQLite reuses the highest id once deleted), so push and e-mail see it.
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, conversation_id, message_id, count, created_at) VALUES (?, 'dm', ?, ?, ?, ?)`,
		acct, conv, nullable(msg), next, now); err != nil {
		return false
	}
	if id != 0 {
		s.DB.ExecContext(ctx, `DELETE FROM scene_notices WHERE id = ?`, id)
	}
	s.noticed(acct, 0, 0)
	return true
}

// Notices lists m's newest notices (at most 60), dropping any whose
// conversation m can no longer read.
func (s *Store) Notices(ctx context.Context, m Member) ([]Notice, error) {
	return s.notices(ctx, m, false)
}

func (s *Store) notices(ctx context.Context, m Member, unreadActions bool) ([]Notice, error) {
	// Retired batch announcements must not displace a personal notice
	// from the newest sixty, including on an upgraded database.
	filter := " AND n.kind <> 'takes'"
	if unreadActions {
		filter = " AND n.kind IN ('crew','reminder','plan') AND n.read_at IS NULL"
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT n.id, n.kind, n.created_at, n.read_at IS NOT NULL, coalesce(bm.display_name, ''), coalesce(bw.name, ''),
		coalesce(n.conversation_id, 0), coalesce(n.space_id, 0), coalesce(sp.name, ''), coalesce(n.message_id, 0), coalesce(msg.body, ''), coalesce(msg.deleted, 0) OR msg.hidden_at IS NOT NULL,
		coalesce(n.connection_id, 0), coalesce(bc.state, ''), coalesce(fw.name, ''), coalesce(n.recording_id, 0), msg.at, coalesce(n.tier_request_id, 0),
		coalesce(n.event_id, 0), n.day, n.what, coalesce(ev.day, ''), coalesce(ev.part, ''), coalesce(ev.start, ''), coalesce(ev.place, ''), coalesce(n.path, '')
		FROM notices n LEFT JOIN members bm ON bm.id = n.by_member LEFT JOIN workspaces bw ON bw.id = bm.workspace_id
		LEFT JOIN events ev ON ev.id = n.event_id AND n.kind = 'event' AND ev.workspace_id = ?
		LEFT JOIN spaces sp ON sp.id = n.space_id LEFT JOIN messages msg ON msg.id = n.message_id
		LEFT JOIN band_connections bc ON bc.id = n.connection_id LEFT JOIN workspaces fw ON fw.id = bc.from_ws
		WHERE n.member_id = ?`+filter+` ORDER BY n.id DESC LIMIT 60`, m.Workspace.ID, m.ID)
	if err != nil {
		return nil, err
	}
	var all []Notice
	stored := map[int64]string{}
	for rows.Next() {
		var n Notice
		var del bool
		var from, path string
		var atMS sql.NullFloat64
		if err := rows.Scan(&n.ID, &n.Kind, &n.At, &n.Read, &n.By, &n.Band, &n.Conv, &n.Space, &n.SpaceName, &n.Message, &n.Excerpt, &del,
			&n.Connection, &n.State, &from, &n.Recording, &atMS, &n.Request, &n.Event, &n.Day, &n.What, &n.NewDay, &n.NewPart, &n.NewStart, &n.NewPlace, &path); err != nil {
			rows.Close()
			return nil, err
		}
		if del {
			n.Excerpt = ""
		}
		if r := []rune(n.Excerpt); len(r) > 120 {
			n.Excerpt = string(r[:120]) + "…"
		}
		if n.Kind == "connect" {
			n.Band = from
		}
		if n.Kind == "event" {
			n.What, n.EventKind, _ = strings.Cut(n.What, ":")
			if n.What == "playing" || n.What == "notplaying" { // a personal brief's answer: the name typed on the link
				n.EventKind, n.Subject, _ = strings.Cut(n.EventKind, ":")
			}
			if n.What != "moved" {
				n.NewDay, n.NewPart, n.NewStart, n.NewPlace = "", "", "", ""
			}
		}
		if atMS.Valid && n.Kind == "comment" {
			t := atMS.Float64
			n.At2 = &t
		}
		if path != "" {
			stored[n.ID] = path
		}
		all = append(all, n)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return nil, err
	}
	var judgeNights map[string]int
	out := []Notice{}
	for _, n := range all {
		if !Full(tier) && (n.Space != 0 || n.Kind == "roles" || n.Kind == "connect" || n.Kind == "share" || n.Kind == "space" || n.Kind == "event") {
			continue // spaces and band connections are lid + invaller business
		}
		if n.Kind == "crew" && !s.currentCrewNotice(ctx, m, &n) {
			continue
		}
		if n.Kind == "reminder" && !s.pendingReminder(ctx, m, n) {
			continue
		}
		if n.Kind == "invaller" && !s.currentInvallerNotice(ctx, m, tier, &n) {
			continue
		}
		if n.Kind == "stil" && !s.currentQuietNotice(ctx, m, tier, &n) {
			continue // a bandmate quiet for six weeks, while still true (drift.go)
		}
		if n.Kind == "invullen" && (!Full(tier) || !s.currentFillNotice(ctx, m, &n)) {
			continue // an answer a bandmate filled in for you (availabilityfor.go)
		}
		if n.Kind == "leerlijst" && (!Full(tier) || !s.currentLearnNotice(ctx, m, &n)) {
			continue // songs on your Leerlijst (transitions.go)
		}
		if n.Kind == "release" && !s.currentReleaseNotice(ctx, m, tier, &n) {
			continue
		}
		if n.Kind == "opheffen" && !s.currentCloseNotice(ctx, m, tier, &n) {
			continue // answered, or the proposal ended (bandclose.go)
		}
		if n.Kind == "plan" {
			if tier != TierLid || !s.currentPlanNotice(ctx, m.Workspace.ID, &n) {
				continue
			}
		}
		if n.Kind == "plein" && !s.pleinNotice(ctx, m, tier, &n) {
			continue
		}
		if n.Kind == "fotos" && (!Full(tier) || !s.photoNotice(ctx, m, &n)) {
			continue // photos of the night on the band page (publicphotos.go)
		}
		if n.Kind == "bemiddeling" && !s.mediationAskNotice(ctx, m, tier, &n) {
			continue // answered, past its deadline, the evening off, or no longer a lid (mediation.go)
		}
		if n.Kind == "take" && (!Full(tier) || !s.takeNotice(ctx, m, &n)) {
			continue // new takes of a night, while m may hear the newest (W31)
		}
		if n.Kind == "videoweg" {
			if tier != TierLid {
				continue // lids only: video the admin gave up (fwgone.go)
			}
			v, st, _ := strings.Cut(n.What, ":")
			a, _ := strconv.Atoi(v)
			b, _ := strconv.Atoi(st)
			n.Count = a + b
		}
		if n.Kind == "lesinbox" && !s.lessonNotice(ctx, m, &n) {
			continue // a pupil's take, or a full lesbrief inbox, for the link's maker (lessoninbox.go)
		}
		if n.Kind == "aanvraag" && !s.currentJoinNotice(ctx, m, tier, &n) {
			continue // decided, withdrawn, or no longer a lid (invites.go)
		}
		if n.Kind == "approval" {
			q, err := s.tierRequest(ctx, m.Workspace.ID, n.Request)
			if err != nil || tier != TierLid || q.AskedBy == m.ID || q.Member == m.ID {
				continue // decided, withdrawn, or no longer mine to decide
			}
			n.Subject, n.Tier, n.Joining, n.OneLid = q.Name, JoinTier(q.Tier, q.Coach), q.Joining, q.Kind == "one_lid"
		}
		if n.Conv != 0 {
			c, err := s.Conv(ctx, m, n.Conv)
			if err != nil {
				continue // gone, or no longer readable: say nothing
			}
			if n.Kind == "reminder" && !openReminderProposal(c) {
				continue
			}
			n.ConvTitle = c.Title
			if c.Event != 0 && c.Item != "" && (n.Kind == "mention" || n.Kind == "reply") {
				// A rehearsal note (W37): it lands on the rehearsal's agenda, where the note sits.
				n.Page = "/repetitie/" + strconv.FormatInt(c.Event, 10)
			}
			if c.Scope == ScopeKanaal {
				n.ConvTitle, n.Page = "het kanaal", PostPage(c.ws, c.ID)
			}
			if c.Plein != 0 {
				n.Page = PleinPage(c.Plein)
				if c.Kind == KindTopic {
					n.Page = "/scene/onderwerp/" + strconv.FormatInt(c.ID, 10)
				}
			}
		}
		if n.Space != 0 {
			if ok, _ := s.InSpace(ctx, m.Workspace.ID, n.Space); !ok {
				continue
			}
		}
		if n.Kind == "judge" {
			if !Full(tier) {
				continue
			}
			if judgeNights == nil {
				judgeNights, err = s.judgeCounts(ctx, m.Workspace.ID)
				if err != nil {
					return nil, err
				}
			}
			n.Night, n.What = n.What, ""
			n.Count = judgeNights[n.Night]
			if n.Count == 0 {
				continue
			}
		}
		if n.Conv != 0 && n.Message != 0 && stored[n.ID] == "" && (n.Kind == "mention" || n.Kind == "reply" || n.Kind == "comment") {
			n.Song, n.Remark = s.remarkSpot(ctx, m, n.Conv, n.Message)
		}
		if n.Kind == "comment" {
			r, err := s.Recording(ctx, m.Workspace.ID, n.Recording)
			if err != nil {
				continue
			}
			if ok, err := s.CanSee(ctx, m.Workspace.ID, r, m.ID); err != nil || !ok {
				continue
			}
			n.RecName = r.Name
		}
		if n.Kind != "connect" && n.Band == m.Workspace.Name {
			n.Band = ""
		}
		out = append(out, n)
	}
	ps := make([]*Notice, len(out))
	for i := range out {
		ps[i] = &out[i]
	}
	s.settlePaths(ctx, "notices", ps, stored)
	sort.SliceStable(out, func(i, j int) bool { return out[i].At > out[j].At })
	return out, nil
}

// SeenNotices marks notices read: ids, or all of them when ids is empty.
func (s *Store) SeenNotices(ctx context.Context, m Member, ids []int64) error {
	if len(ids) == 0 {
		_, err := s.DB.ExecContext(ctx, `UPDATE notices SET read_at = ? WHERE member_id = ? AND read_at IS NULL`, nowMS(), m.ID)
		return err
	}
	for _, id := range ids {
		if _, err := s.DB.ExecContext(ctx, `UPDATE notices SET read_at = ? WHERE member_id = ? AND id = ? AND read_at IS NULL`, nowMS(), m.ID, id); err != nil {
			return err
		}
	}
	return nil
}

// SeenConvNotices marks m's notices about a conversation read (opening it
// reads them), the person's own (a Gesprek, a plein) included.
func (s *Store) SeenConvNotices(ctx context.Context, m Member, conv int64) error {
	if _, err := s.DB.ExecContext(ctx, `UPDATE scene_notices SET read_at = ? WHERE account_id = ? AND conversation_id = ? AND read_at IS NULL`, nowMS(), s.accountOf(ctx, m), conv); err != nil {
		return err
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE notices SET read_at = ? WHERE member_id = ? AND conversation_id = ? AND read_at IS NULL`, nowMS(), m.ID, conv)
	return err
}

// NotifyEventChange tells the band's lids and invallers (not m) that a
// planned gig or rehearsal moved (what "moved") or was cancelled
// ("cancelled"), or its agreement changed ("changed"). Only for an optie or bevestigd event from today on: a
// voorstel is not a plan yet. Returns who got one (for live pings).
//
// Only who the date asks hears of it (M37, A1 F6): every lid, and an
// invaller only when the date asks them (askedRule); unasked names the
// invallers it does not ask, read before a delete (nil: read now, the date
// still there).
func (s *Store) NotifyEventChange(ctx context.Context, m Member, before Event, what string, unasked map[int64]bool) []int64 {
	if before.State != "optie" && before.State != "bevestigd" || before.Day < time.Now().Format(time.DateOnly) {
		return nil
	}
	if unasked == nil && before.ID != 0 {
		unasked = s.Unasked(ctx, m.Workspace.ID, before.ID)
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND id != ? AND tier IN ('lid', 'invaller')`, m.Workspace.ID, m.ID)
	if err != nil {
		return nil
	}
	var ids []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		ids = append(ids, v)
	}
	rows.Close()
	var out []int64
	for _, id := range ids {
		if unasked[id] {
			continue
		}
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, event_id, day, what, created_at) VALUES (?, 'event', ?, ?, ?, ?, ?)`,
			id, nullable(m.ID), nullable(before.ID), before.Day, what+":"+before.Kind, nowMS()); err == nil {
			s.noticed(0, id, 0)
			out = append(out, id)
		}
	}
	return out
}

// NotifySetChange tells the invallers of a gig that its set changed (S87,
// A1 proposal 1F): the band's invaller-tier members on that gig's line-up
// or with a personal brief for it, never the lids (they see the set in the
// app) and never the one who changed it. A kind "event" notice with what
// "set", so it follows the person's existing Afspraken choice for push and
// mail. Only a confirmed or optioned gig from today on. setlist 0 with an
// event: that gig only (another set linked); else every such gig that has
// the setlist. An unread notice for the same gig is refreshed, not repeated,
// so ten edits in a row ring once. Returns the members newly told.
func (s *Store) NotifySetChange(ctx context.Context, m Member, setlist, event int64) []int64 {
	ws := m.Workspace.ID
	q := `SELECT id, day FROM events WHERE workspace_id = ? AND kind = 'optreden' AND state IN ('optie', 'bevestigd') AND day >= ? AND `
	args := []any{ws, time.Now().Format(time.DateOnly)}
	if event != 0 {
		q += `id = ?`
		args = append(args, event)
	} else {
		q += `setlist_id = ?`
		args = append(args, setlist)
	}
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil
	}
	type gig struct {
		id  int64
		day string
	}
	var gigs []gig
	for rows.Next() {
		var g gig
		if rows.Scan(&g.id, &g.day) == nil {
			gigs = append(gigs, g)
		}
	}
	rows.Close()
	var out []int64
	for _, g := range gigs {
		for _, id := range s.gigInvallers(ctx, ws, g.id) {
			if id == m.ID {
				continue
			}
			res, err := s.DB.ExecContext(ctx, `UPDATE notices SET created_at = ?, by_member = ? WHERE member_id = ? AND kind = 'event' AND event_id = ? AND what = 'set:optreden' AND read_at IS NULL`,
				nowMS(), nullable(m.ID), id, g.id)
			if err != nil {
				continue
			}
			if n, _ := res.RowsAffected(); n > 0 {
				continue
			}
			if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, event_id, day, what, created_at) VALUES (?, 'event', ?, ?, ?, 'set:optreden', ?)`,
				id, nullable(m.ID), g.id, g.day, nowMS()); err == nil {
				s.noticed(0, id, 0)
				out = append(out, id)
			}
		}
	}
	return out
}

// gigInvallers: the band's current invallers playing a gig: on its line-up,
// or holding a personal brief for it.
func (s *Store) gigInvallers(ctx context.Context, ws, event int64) []int64 {
	on := map[int64]bool{}
	if slots, _, err := s.EventLineup(ctx, ws, event); err == nil {
		for _, x := range slots {
			if x.Member != 0 {
				on[x.Member] = true
			}
		}
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT member_id FROM event_brief_links WHERE workspace_id = ? AND event_id = ? AND member_id IS NOT NULL AND answer != 'nee'`, ws, event)
	if err == nil {
		for rows.Next() {
			var id int64
			if rows.Scan(&id) == nil {
				on[id] = true
			}
		}
		rows.Close()
	}
	if len(on) == 0 {
		return nil
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND tier = 'invaller' AND removed_at IS NULL ORDER BY id`, ws)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil && on[id] {
			out = append(out, id)
		}
	}
	return out
}

// takeAudienceSQL: members of band ?1 who may hear recording ?2 (r), its
// uploader not: lid and invaller (aanhang have Nieuw om te horen).
var takeAudienceSQL = `SELECT m.id FROM members m, recordings r WHERE r.id = ?2 AND r.workspace_id = ?1 AND m.workspace_id = ?1
	AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') AND m.id IS NOT r.uploaded_by AND ` + visibleSQL("m.id")

// noticeTakes: take id can be heard by the band now (published, shared, or
// shared again). New takes (W31, A1 3D): one bell notice per member and
// night, moved to the newest take while unread; never pushed or mailed
// (alertOf has no case for it: the passive member gets no extra channel).
// The bell counts the night's takes they have not heard yet.
func noticeTakes(ctx context.Context, tx *sql.Tx, ws, id int64) error {
	var night, day string
	var by, event sql.NullInt64
	err := tx.QueryRowContext(ctx, `SELECT `+NightSQL+`, r.day, r.uploaded_by, r.event_id FROM recordings r
		WHERE r.workspace_id = ? AND r.id = ? AND r.visibility = 'band' AND r.parent_id IS NULL AND r.state != 'uploading' AND r.source_rev > 0`, ws, id).Scan(&night, &day, &by, &event)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	at := nowMS()
	if _, err := tx.ExecContext(ctx, `UPDATE notices SET recording_id = ?2, by_member = ?3, event_id = ?4, day = ?5, created_at = ?6
		WHERE kind = 'take' AND what = ?7 AND read_at IS NULL AND member_id IN (`+takeAudienceSQL+`)`, ws, id, by, event, day, at, night); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, recording_id, event_id, day, what, created_at)
		SELECT a.id, 'take', ?3, ?2, ?4, ?5, ?7, ?6 FROM (`+takeAudienceSQL+`) a
		WHERE NOT EXISTS (SELECT 1 FROM notices n WHERE n.member_id = a.id AND n.kind = 'take' AND n.what = ?7 AND n.read_at IS NULL)`, ws, id, by, event, day, at, night)
	return err
}

// takeNotice fills a take notice for the bell (false: drop it): its newest
// take while m may hear it, and how many takes of its night m has not heard.
func (s *Store) takeNotice(ctx context.Context, m Member, n *Notice) bool {
	r, err := s.Recording(ctx, m.Workspace.ID, n.Recording)
	if err != nil || r.SourceRev == 0 {
		return false
	}
	if ok, err := s.CanSee(ctx, m.Workspace.ID, r, m.ID); err != nil || !ok {
		return false
	}
	n.Night, n.What, n.RecName = n.What, "", r.Name
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM recordings r WHERE r.workspace_id = ?1 AND r.parent_id IS NULL AND r.state != 'uploading' AND r.source_rev > 0
		AND `+NightSQL+` = ?3 AND `+visibleSQL("?2")+` AND NOT EXISTS (SELECT 1 FROM recording_seen v WHERE v.recording_id = r.id AND v.member_id = ?2)`,
		m.Workspace.ID, m.ID, n.Night).Scan(&n.Count)
	return true
}
