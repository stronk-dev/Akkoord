// Package db opens the SQLite database and applies schema migrations.
package db

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

//go:embed migrations/*.sql
var migrationFS embed.FS

// Open opens (creating if needed) the database at path and migrates it to the
// latest schema. WAL mode is required for Litestream backups.
func Open(ctx context.Context, dbPath string) (*sql.DB, error) {
	// Acquire the WAL writer before taking a read snapshot. Otherwise a
	// concurrent job claim between an edit's revision check and its UPDATE
	// can make SQLite reject the upgrade immediately, bypassing busy_timeout.
	// Explicit ReadOnly transactions still use a deferred BEGIN.
	dsn := "file:" + dbPath + "?_txlock=immediate&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)" +
		"&_pragma=foreign_keys(1)" +
		"&_pragma=synchronous(NORMAL)"
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	if err := ping(ctx, conn); err != nil {
		conn.Close()
		return nil, fmt.Errorf("open %s: %w", dbPath, err)
	}
	if err := Migrate(ctx, conn); err != nil {
		conn.Close()
		return nil, err
	}
	return conn, nil
}

// Two first-time openers can both request the WAL journal upgrade. SQLite
// may report BUSY immediately when upgrading a shared lock. Retry only
// this initial connection, never a migration that might have executed.
func ping(ctx context.Context, db *sql.DB) error {
	deadline := time.Now().Add(5 * time.Second)
	for delay := 10 * time.Millisecond; ; delay = min(delay*2, 200*time.Millisecond) {
		err := db.PingContext(ctx)
		var driverErr *sqlite.Error
		if !errors.As(err, &driverErr) || driverErr.Code()&255 != sqlite3.SQLITE_BUSY || time.Now().After(deadline) {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(delay):
		}
	}
}

// Latest is the schema version (PRAGMA user_version) this binary migrates
// to. A restored database may be at most this version.
func Latest() int {
	ms, _ := migrations()
	return len(ms)
}

type migration struct {
	version int
	name    string
}

func migrations() ([]migration, error) {
	entries, err := fs.ReadDir(migrationFS, "migrations")
	if err != nil {
		return nil, err
	}
	var ms []migration
	seen := map[int]string{}
	for _, e := range entries {
		n := e.Name()
		num, _, ok := strings.Cut(n, "_")
		v, err := strconv.Atoi(num)
		if !ok || err != nil || v <= 0 {
			return nil, fmt.Errorf("migration %q: name must be NNNN_description.sql", n)
		}
		if prev, dup := seen[v]; dup {
			return nil, fmt.Errorf("migrations %q and %q share version %d", prev, n, v)
		}
		seen[v] = n
		ms = append(ms, migration{v, n})
	}
	sort.Slice(ms, func(i, j int) bool { return ms[i].version < ms[j].version })
	for i, m := range ms {
		if m.version != i+1 {
			return nil, fmt.Errorf("migration %q: versions must be contiguous from 1", m.name)
		}
	}
	return ms, nil
}

// Migrate applies every migration newer than PRAGMA user_version, each in its
// own transaction together with the version bump.
func Migrate(ctx context.Context, conn *sql.DB) error {
	if err := migrateTo(ctx, conn, 0); err != nil {
		return err
	}
	return installFence(ctx, conn)
}

// MigrateTo applies the migrations newer than PRAGMA user_version up to
// version upto (0: the latest). For upgrade tests that replay one repair on
// a database already past it.
func MigrateTo(ctx context.Context, conn *sql.DB, upto int) error {
	return migrateTo(ctx, conn, upto)
}

// migrateTo migrates up to version upto (0: the latest).
func migrateTo(ctx context.Context, conn *sql.DB, upto int) error {
	ms, err := migrations()
	if err != nil {
		return err
	}
	if upto > 0 && upto < len(ms) {
		ms = ms[:upto]
	}
	var cur int
	if err := conn.QueryRowContext(ctx, "PRAGMA user_version").Scan(&cur); err != nil {
		return err
	}
	if cur > len(ms) {
		return fmt.Errorf("database schema version %d is newer than this binary (%d)", cur, len(ms))
	}
	if cur == len(ms) {
		return nil
	}
	// The CLI can open the same database while the server is starting.
	// Serialize only schema work. Normal app transactions stay deferred.
	c, err := conn.Conn(ctx)
	if err != nil {
		return err
	}
	defer c.Close()
	if err := dropFence(ctx, c); err != nil {
		return err
	}
	for {
		done, err := migrateNext(ctx, c, ms)
		if err != nil || done {
			return err
		}
	}
}

// A pinned connection keeps BEGIN IMMEDIATE and the version check together.
// Recheck after acquiring the write lock, even between migrations.
func migrateNext(ctx context.Context, c *sql.Conn, ms []migration) (bool, error) {
	if _, err := c.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		return false, err
	}
	committed := false
	defer func() {
		if !committed {
			c.ExecContext(context.Background(), "ROLLBACK")
		}
	}()
	var cur int
	if err := c.QueryRowContext(ctx, "PRAGMA user_version").Scan(&cur); err != nil {
		return false, err
	}
	if cur < 0 || cur > len(ms) {
		return false, fmt.Errorf("database schema version %d is unsupported by this binary (%d)", cur, len(ms))
	}
	if cur == len(ms) {
		return true, nil
	}
	m := ms[cur]
	if err := applyMigration(ctx, c, m); err != nil {
		return false, fmt.Errorf("migration %s: %w", m.name, err)
	}
	if _, err := c.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d", m.version)); err != nil {
		return false, err
	}
	if _, err := c.ExecContext(ctx, "COMMIT"); err != nil {
		return false, fmt.Errorf("migration %s: %w", m.name, err)
	}
	committed = true
	return m.version == len(ms), nil
}

// Recovery shipped as version 8 before the played log took that slot.
// On that branch versions 9–12 apply normally, then 13 must install the
// missing played log. Reject partial layouts instead of ignoring DDL errors.
func applyMigration(ctx context.Context, tx *sql.Conn, m migration) error {
	name := m.name
	if name == "0013_recovery.sql" {
		var recovery, complete bool
		var played int
		err := tx.QueryRowContext(ctx, `
 SELECT EXISTS(SELECT 1 FROM pragma_table_info('members') WHERE name='recovery_hash' AND type='BLOB'),
 (SELECT count(*) FROM pragma_table_info('sessions') WHERE name IN
  ('ref','device','seen','draft_hash','draft_until','merge_hash','merge_into','merge_until'))=8
 AND (SELECT count(*) FROM sqlite_schema WHERE type='index' AND name IN ('recovery_lookup','session_ref'))=2,
 (SELECT count(*) FROM sqlite_schema WHERE name IN ('played','played_songs','played_day','played_songs_song'))`).Scan(&recovery, &complete, &played)
		if err != nil {
			return err
		}
		if recovery && complete && played == 0 {
			name = "0008_played.sql"
		} else if recovery || played != 4 {
			return fmt.Errorf("unexpected played/recovery schema at version 12")
		}
	}
	if name == "0018_conversations.sql" {
		if err := repairEditions(ctx, tx); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_band_transitions.sql") {
		if err := widenChecks(ctx, tx, [][3]string{
			{"members", `'aanhang', 'wacht')`, `'aanhang', 'wacht', 'oud-lid')`},
			{"workspaces", `'admin', 'plan')`, `'admin', 'plan', 'rustend')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_song_versions.sql") {
		// Revision kinds of versions: fork (Nieuwe versie), version (Maak dit
		// de bandversie, Oude versies) and merge (Samenvoegen als versies).
		if err := widenChecks(ctx, tx, [][3]string{
			{"revisions", `'restore', 'import')`, `'restore', 'import', 'fork', 'version', 'merge')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_invaller_until.sql") {
		// Notices of an invaller's end date (store/invallerend.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'reminder', 'plan')`, `'reminder', 'plan', 'invaller')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_plein_handover.sql") {
		// Prompts about a plein without a moderator (store/pleinhandover.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'release', 'opheffen')`, `'release', 'opheffen', 'plein')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_age16.sql") {
		// Melden: "jonger dan 16" (U12), which Beheer may answer by removing
		// the account.
		if err := widenChecks(ctx, tx, [][3]string{
			{"reports", `'onwettig', 'anders')`, `'onwettig', 'anders', 'jonger16')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_releases.sql") {
		// Melden: "auteursrecht" (a release that is someone else's work);
		// notices "release": the operator's covers switch made a band's
		// release aanhang-only (store/releases.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"reports", `'anders', 'jonger16')`, `'anders', 'jonger16', 'auteursrecht')`},
			{"notices", `'plan', 'invaller')`, `'plan', 'invaller', 'release')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_band_close.sql") {
		// Band opheffen: read-only during the 30 days (store/bandclose.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"workspaces", `'admin', 'plan', 'rustend')`, `'admin', 'plan', 'rustend', 'opheffen')`},
			// A proposal in each lid's bell and push (requests).
			{"notices", `'invaller', 'release')`, `'invaller', 'release', 'opheffen')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_channel_posts.sql") {
		// A band's channel: a post is a conversation of kind post in scope
		// kanaal (store/posts.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"conversations", `'private', 'space')`, `'private', 'space', 'kanaal')`},
			{"conversations", `'add', 'drop')`, `'add', 'drop', 'post')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_musician_pages.sql") {
		// A musician owns a channel post without needing a band or a space.
		if err := widenChecks(ctx, tx, [][3]string{
			{"public_notices", `'lesbrief', 'post')`, `'lesbrief', 'post', 'musician')`},
			{"channel_log", `workspace_id    INTEGER NOT NULL REFERENCES workspaces(id)`, `workspace_id    INTEGER REFERENCES workspaces(id)`},
			{"conversations", `(scope = 'space') = (workspace_id IS NULL)`, `(scope = 'space' OR (scope='kanaal' AND kind='post' AND owner_account IS NOT NULL AND workspace_id IS NULL)) = (workspace_id IS NULL)`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_person_messages.sql") {
		// Messages without a band (route C, step 3): dropping a NOT NULL is
		// the same kind of in-place edit as widening a CHECK.
		if err := widenChecks(ctx, tx, [][3]string{
			{"messages", "workspace_id    INTEGER NOT NULL REFERENCES workspaces(id)", "workspace_id    INTEGER REFERENCES workspaces(id)"},
			{"plein_held", "member_id       INTEGER NOT NULL REFERENCES members(id)", "member_id       INTEGER REFERENCES members(id)"},
			// 0113_following rebuilt scene_notices with release and post last.
			{"scene_notices", `'release', 'post')`, `'release', 'post', 'mention', 'reply', 'dm')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_bandless_recordings.sql") {
		// Recordings and media without a band (route C, step 5): the same
		// in-place NOT NULL drop as messages in step 3.
		if err := widenChecks(ctx, tx, [][3]string{
			{"recordings", "workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE", "workspace_id  INTEGER REFERENCES workspaces(id) ON DELETE CASCADE"},
			{"media", "workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE", "workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE"},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_event_studio.sql") {
		// A studio day is a third kind of appointment (K27).
		if err := widenChecks(ctx, tx, [][3]string{
			{"events", `'repetitie', 'optreden')`, `'repetitie', 'optreden', 'studio')`},
			{"played", `'optreden', 'repetitie')`, `'optreden', 'repetitie', 'studio')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_learn_notices.sql") {
		// Songs put on your Leerlijst (store/transitions.go, NotifyLearn).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'opheffen', 'plein')`, `'opheffen', 'plein', 'leerlijst')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_band_questions.sql") {
		// A visitor's question from the public band page (store/bandquestions.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'plein', 'leerlijst')`, `'plein', 'leerlijst', 'vraag')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_join_waits.sql") {
		// The lids' reminder of a join request that waits a day (store/invites.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'leerlijst', 'vraag')`, `'leerlijst', 'vraag', 'aanvraag')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_aanhang_follow.sql") {
		if err := widenChecks(ctx, tx, [][3]string{
			{"scene_notices", `'spotify', 'crew')`, `'spotify', 'crew', 'aanhang')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_musician_questions.sql") {
		// Vraag deze muzikant: a question in the musician's bell (store/musicianquestions.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"scene_notices", `'crew', 'aanhang')`, `'crew', 'aanhang', 'vraag')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_problem_reply.sql") {
		// An admin's answer to a problem report in the reporter's bell (store/datarights.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"scene_notices", `'vraag', 'bemiddeling')`, `'vraag', 'bemiddeling', 'problem')`},
			// Lid aanwijzen tells the member they are lid now (store/admincalls.go).
			{"notices", `'stil', 'bemiddeling')`, `'stil', 'bemiddeling', 'lid')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_crew_seats.sql") {
		// Crew helpers gain a second, mutually exclusive owner. Existing
		// rows and the helper id sequence stay intact.
		if err := widenChecks(ctx, tx, [][3]string{
			{"crew_helpers", `member_id INTEGER NOT NULL REFERENCES`, `member_id INTEGER REFERENCES`},
			{"crew_helpers", `'pending','confirmed','declined')`, `'pending','confirmed','declined','asked')`},
			{"scene_notices", `'live', 'spotify')`, `'live', 'spotify', 'crew')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_spotify_slots.sql") {
		if err := widenChecks(ctx, tx, [][3]string{
			{"scene_notices", `'release_comment', 'live')`, `'release_comment', 'live', 'spotify')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_release_premiere.sql") {
		if err := widenChecks(ctx, tx, [][3]string{
			{"scene_notices", `'rec', 'release_comment')`, `'rec', 'release_comment', 'live')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_release_comments.sql") {
		// No band or channel owns this conversation. The release's current
		// audience and reply mode are the sole route to its timed messages.
		if err := widenChecks(ctx, tx, [][3]string{
			{"conversations", `'space', 'kanaal')`, `'space', 'kanaal', 'release')`},
			{"conversations", `'drop', 'post')`, `'drop', 'post', 'release')`},
			{"conversations", `(scope = 'space' OR (scope='kanaal'`, `((scope='release' AND kind='release' AND release_id IS NOT NULL) OR scope = 'space' OR (scope='kanaal'`},
			{"scene_notices", `'plein', 'rec')`, `'plein', 'rec', 'release_comment')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_release_recs.sql") {
		if err := widenChecks(ctx, tx, [][3]string{
			{"scene_notices", `'server', 'plein')`, `'server', 'plein', 'rec')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_forum_people.sql") {
		// A personal forum notice also works for a musician without a band.
		if err := widenChecks(ctx, tx, [][3]string{
			{"scene_notices", `'dm', 'server')`, `'dm', 'server', 'plein')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_ops_notices.sql") {
		// Operator notices in an admin's bell (store/opsnotices.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"scene_notices", `'mention', 'reply', 'dm')`, `'mention', 'reply', 'dm', 'server')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_kiezen.sql") {
		// "Niet meer" as a song status next to the loop's four (migration
		// 0133: the archive in Overleg becomes a status in Liedjes).
		if err := widenChecks(ctx, tx, [][3]string{
			{"songs", `'oefenen', 'klaar')`, `'oefenen', 'klaar', 'nietmeer')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_kiezen_twins.sql") {
		if err := kiezenBusy(ctx, tx); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_availability_via.sql") {
		// An answer a bandmate filled in for you, in your bell (store/availabilityfor.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'mededeling', 'roles')`, `'mededeling', 'roles', 'invullen')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_public_photos.sql") {
		// Photos of the night on the band page: bell-only notices (store/publicphotos.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'roles', 'invullen')`, `'roles', 'invullen', 'fotos')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_mediation_notices.sql") {
		// Mediation tells people: the asked band's lids and the mediator (store/mediation.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'fotos', 'stil')`, `'fotos', 'stil', 'bemiddeling')`},
			{"scene_notices", `'aanhang', 'vraag')`, `'aanhang', 'vraag', 'bemiddeling')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_drift.sql") {
		// Stil geworden: a bandmate quiet for six weeks, in the other lids' bell (store/drift.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'invullen', 'fotos')`, `'invullen', 'fotos', 'stil')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_lesson_inbox.sql") {
		// A pupil's take arrived, or a lesbrief's inbox is full: the link's maker's bell (store/lessoninbox.go).
		if err := widenChecks(ctx, tx, [][3]string{
			// After S85's 'bemiddeling' and S86's 'lid' (migrations 0265, 0266).
			{"notices", `'bemiddeling', 'lid')`, `'bemiddeling', 'lid', 'lesinbox')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_take_notices.sql") {
		// New takes of a night in the bell (store/notices.go, noticeTakes).
		if err := widenChecks(ctx, tx, [][3]string{
			// After the lesson inbox's 'lesinbox' (migration 0268).
			{"notices", `'lid', 'lesinbox')`, `'lid', 'lesinbox', 'take')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_musician_video_gone_notices.sql") {
		// The same, for a musician's own video (store/fwgone.go): in their bell.
		if err := widenChecks(ctx, tx, [][3]string{
			{"scene_notices", `'bemiddeling', 'problem')`, `'bemiddeling', 'problem', 'videoweg')`},
		}); err != nil {
			return err
		}
	} else if strings.HasSuffix(name, "_video_gone_notices.sql") {
		// The admin gave up video that lived only at a Frameworks tenant
		// that is gone: the band's lids are told (store/fwgone.go).
		if err := widenChecks(ctx, tx, [][3]string{
			// After W31's 'take' (migration 0270).
			{"notices", `'lesinbox', 'take')`, `'lesinbox', 'take', 'videoweg')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_person_roles.sql") {
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'aanvraag', 'mededeling')`, `'aanvraag', 'mededeling', 'roles')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_announcements.sql") {
		// A Mededeling for the band (store/announce.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"notices", `'vraag', 'aanvraag')`, `'vraag', 'aanvraag', 'mededeling')`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_weekly_rehearsals.sql") {
		if err := widenChecks(ctx, tx, [][3]string{
			{"event_series", `'monthly_weekday')`, `'monthly_weekday', 'weekly')`},
			{"event_series", `occurrences BETWEEN 2 AND 12`, `occurrences BETWEEN 2 AND CASE WHEN cadence='weekly' THEN 53 ELSE 12 END`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_personal_evenings.sql") {
		if err := widenChecks(ctx, tx, [][3]string{
			{"events", "workspace_id INTEGER NOT NULL REFERENCES workspaces(id)", "workspace_id INTEGER REFERENCES workspaces(id)"},
			{"social_events", "workspace_id INTEGER NOT NULL REFERENCES workspaces(id)", "workspace_id INTEGER REFERENCES workspaces(id)"},
			{"invaller_requests", "workspace_id INTEGER NOT NULL REFERENCES workspaces(id)", "workspace_id INTEGER REFERENCES workspaces(id)"},
			{"event_rsvps", "member_id  INTEGER NOT NULL REFERENCES members(id)", "member_id  INTEGER REFERENCES members(id)"},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_personal_series.sql") {
		// A vaste avond of a host without a band: the schedule is the account's.
		if err := widenChecks(ctx, tx, [][3]string{
			{"event_series", "workspace_id INTEGER NOT NULL REFERENCES workspaces(id)", "workspace_id INTEGER REFERENCES workspaces(id)"},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_standalone_videos.sql") {
		// A personal video uses the same durable processing and placement
		// queue. The migration limits NULL to that subject and its job kinds.
		if err := widenChecks(ctx, tx, [][3]string{
			{"jobs", "workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE", "workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE"},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_conv_attachments.sql") {
		// A voice message and a file sent in a conversation (J08).
		if err := widenChecks(ctx, tx, [][3]string{
			{"media", `CHECK (kind IN ('', 'photo', 'video'))`, `CHECK (kind IN ('', 'photo', 'video', 'voice', 'file'))`},
		}); err != nil {
			return err
		}
	}
	if strings.HasSuffix(name, "_band_moves.sql") {
		// A band fenced for a move to another server (DESIGN §9f, store/moves.go).
		if err := widenChecks(ctx, tx, [][3]string{
			{"workspaces", `'admin', 'plan', 'rustend', 'opheffen')`, `'admin', 'plan', 'rustend', 'opheffen', 'move')`},
		}); err != nil {
			return err
		}
	}
	body, err := migrationFS.ReadFile(path.Join("migrations", name))
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, string(body)); err != nil {
		return err
	}
	if strings.HasSuffix(name, "_song_work.sql") {
		return backfillSongArtists(ctx, tx)
	}
	if strings.HasSuffix(name, "_accounts.sql") {
		return backfillSlugs(ctx, tx)
	}
	if strings.HasSuffix(name, "_song_tags.sql") {
		return backfillSongFacts(ctx, tx)
	}
	return nil
}

// kiezenBusy fills the temp table kiezen_busy, for 0134_kiezen_twins, with
// every song that a table with a foreign key to songs points at, read from
// the schema so a table added later counts too. Left out: the song's own
// revisions, its views, and conversations (0134 counts those itself).
func kiezenBusy(ctx context.Context, tx *sql.Conn) error {
	if _, err := tx.ExecContext(ctx, `CREATE TEMP TABLE kiezen_busy(song INTEGER PRIMARY KEY)`); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT m.name, f."from" FROM sqlite_schema m, pragma_foreign_key_list(m.name) f
		WHERE m.type = 'table' AND f."table" = 'songs' AND m.name NOT IN ('revisions', 'song_views', 'own_sounds', 'conversations') ORDER BY 1, 2`)
	if err != nil {
		return err
	}
	var refs [][2]string
	for rows.Next() {
		var t, c string
		if err := rows.Scan(&t, &c); err != nil {
			rows.Close()
			return err
		}
		refs = append(refs, [2]string{t, c})
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, r := range refs {
		q := fmt.Sprintf(`INSERT OR IGNORE INTO kiezen_busy(song) SELECT "%s" FROM "%s" WHERE "%s" IS NOT NULL`, r[1], r[0], r[1])
		if _, err := tx.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("kiezen busy %s.%s: %w", r[0], r[1], err)
		}
	}
	return nil
}

// widenChecks adds values to IN (...) CHECK constraints: for each {table,
// old, new}, old must occur exactly once in the table's SQL and becomes new.
// SQLite cannot ALTER a constraint, and rebuilding a table that others
// reference (members, workspaces) would cascade-delete through their foreign
// keys inside the migration's transaction. Widening a CHECK does not change
// what is stored, so editing the schema text is the documented way
// (sqlite.org/lang_altertable.html, "other kinds of table schema changes"):
// writable_schema, then a schema_version bump so every connection reloads.
func widenChecks(ctx context.Context, tx *sql.Conn, changes [][3]string) error {
	var ver int
	if err := tx.QueryRowContext(ctx, `PRAGMA schema_version`).Scan(&ver); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `PRAGMA writable_schema = ON`); err != nil {
		return err
	}
	for _, c := range changes {
		var def string
		if err := tx.QueryRowContext(ctx, `SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?`, c[0]).Scan(&def); err != nil {
			return fmt.Errorf("widen %s: %w", c[0], err)
		}
		if strings.Count(def, c[1]) != 1 {
			return fmt.Errorf("widen %s: expected one %q in its schema", c[0], c[1])
		}
		if _, err := tx.ExecContext(ctx, `UPDATE sqlite_schema SET sql = ? WHERE type = 'table' AND name = ?`, strings.Replace(def, c[1], c[2], 1), c[0]); err != nil {
			return fmt.Errorf("widen %s: %w", c[0], err)
		}
	}
	if _, err := tx.ExecContext(ctx, `PRAGMA writable_schema = OFF`); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, fmt.Sprintf(`PRAGMA schema_version = %d`, ver+1))
	return err
}

// backfillSlugs gives every band its URL name (/b/{slug}/…), unique, from
// its name, then makes the column unique.
func backfillSlugs(ctx context.Context, tx *sql.Conn) error {
	rows, err := tx.QueryContext(ctx, `SELECT id, name FROM workspaces ORDER BY id`)
	if err != nil {
		return err
	}
	type ws struct {
		id   int64
		name string
	}
	var all []ws
	for rows.Next() {
		var w ws
		if err := rows.Scan(&w.id, &w.name); err != nil {
			rows.Close()
			return err
		}
		all = append(all, w)
	}
	rows.Close()
	taken := map[string]bool{}
	for _, w := range all {
		slug := UniqueSlug(invite.Slug(w.name), func(s string) bool { return taken[s] })
		taken[slug] = true
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET slug = ? WHERE id = ?`, slug, w.id); err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, `CREATE UNIQUE INDEX workspace_slug ON workspaces(slug)`)
	return err
}

// UniqueSlug returns base, or base-2, base-3… the first that is not taken.
// Reserved words that are app routes are never used as they are.
func UniqueSlug(base string, taken func(string) bool) string {
	if base == "" {
		base = "band"
	}
	for i := 1; ; i++ {
		s := base
		if i > 1 {
			s = fmt.Sprintf("%s-%d", base, i)
		}
		if !taken(s) {
			return s
		}
	}
}

// The editions model shipped as version 17 (0017_recording_editions) before
// recording rounds took that slot. A database on that branch is at version 17
// with recordings.source_id/source_rev, an index and a trigger, and without the
// rounds schema. Undo the editions DDL (published editions stay as ordinary
// band recordings with their own audio), then install the missing rounds so
// 0018 onwards apply normally. Reject partial layouts.
func repairEditions(ctx context.Context, tx *sql.Conn) error {
	var editions, rounds int
	err := tx.QueryRowContext(ctx, `
 SELECT (SELECT count(*) FROM pragma_table_info('recordings') WHERE name IN ('source_id','source_rev')),
 (SELECT count(*) FROM pragma_table_info('recordings') WHERE name = 'visibility')`).Scan(&editions, &rounds)
	if err != nil {
		return err
	}
	switch {
	case editions == 0 && rounds == 1:
		return nil // the normal path
	case editions != 2 || rounds != 0:
		return fmt.Errorf("unexpected recordings schema at version 17")
	}
	for _, q := range []string{
		`DROP TRIGGER IF EXISTS no_raw_publication`,
		`DROP INDEX IF EXISTS recording_edition`,
		`ALTER TABLE recordings DROP COLUMN source_id`,
		`ALTER TABLE recordings DROP COLUMN source_rev`,
	} {
		if _, err := tx.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("undo editions: %w", err)
		}
	}
	body, err := migrationFS.ReadFile(path.Join("migrations", "0017_recording_rounds.sql"))
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, string(body))
	return err
}
