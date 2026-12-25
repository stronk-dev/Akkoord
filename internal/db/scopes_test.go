package db

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

// The table ownership manifest (TOPOLOGY section 6). Explicit lists keep
// a new cross-band join from silently choosing where its rows will live.
// A mixed table has to stay global until split, even if some of its rows
// carry a workspace_id. E.g. messages.workspace_id is the sender's band,
// which need not own the conversation. video_policies holds the server
// default (workspace_id 0) alongside overrides for individual bands, and
// so does storage_choices.
// Channel logs include personal posts with no band. Release saves are
// private to an account even when the saved recording belongs to a band.
//
// Band moves (DESIGN §9f) are global on purpose: a move row, its id map and
// the tombstone outlive the band they describe (workspace_id SET NULL).
const globalTables = `
band_moves band_move_map band_tombstones band_move_requests band_move_links band_move_inbox mail_follow_moved band_moved_links
recording_id_clock admin_card admin_card_checks begin_hidden_account account_alerts account_invites account_recoveries account_reads account_feeds account_settings accounts admin_claims admin_log band_badges
band_blocks band_cells band_connections band_follow_off band_follows band_profiles band_requests cafe cafe_archives cafe_mutes card_follows card_recordings
capability_revisions cells channel_log contact_requests conversation_members conversation_reads conversation_votes
backup_files backup_objects backup_recovery conversations db_backup_requests db_backups dep_jobs direct_pairs evening_asks evening_handover evening_lines evening_links evening_mail evening_mail_links evening_requests evening_slots evening_task_names evening_tasks event_places event_rsvp_declines event_rsvps event_series_follows event_takes event_walkins fed_keys invaller_asks
machine_ca machine_codes machine_folders machine_move_objects machine_moves machines mail_addresses mail_follow_items mail_follows mail_marks mail_sent mail_tokens placement placement_machines video_policies storage_choices
away_ranges invaller_free invaller_instruments invaller_optin invaller_requests jam_comparisons
jam_instruments jam_pool jam_votes message_reactions messages mod_hidden mod_log ops_conditions
help_pref help_seen moment_cards moment_mutes moment_off musician_cards musician_questions card_mail_follows card_mail_follow_items own_notes_left pairings part_policy_revisions passkeys person_blocks
plan_requests plans plein_held plein_joins plein_log forum_moderators plein_prefs pleinen
prikbord_interest prikbord_posts prikbord_reactions prikbord_searches provider_links provider_playlists spotify_slots
live_cameras live_settings live_settings_history live_time watch_links kijklinks live_streams live_recordings live_moments
live_rooms live_chat live_moderators live_mutes live_chat_blocks live_event_moderators
fw_connector fw_objects problem_reports public_notices push_marks push_subscriptions reclaim_approvals reclaims release_covers release_credits release_drafts release_links release_links_secret release_secret_streams release_recs release_listens release_listeners release_reminders release_saves releases reports
room_bands room_bookings room_codes rooms samen_matches samen_pairs samen_rounds
samen_ticks scene_digests scene_notices server_settings sessions shared_cost_bands
topic_follows shared_costs double_bills scene_people social_events space_bands space_invites space_items spaces tunebook
take_file_unattributed tour_line tour_progress tunebook_snap tunebook_snap_at wbw_expenses wbw_log wbw_parts wbw_payments
webauthn_challenges
`

func TestTableScopes(t *testing.T) {
	conn, err := Open(context.Background(), filepath.Join(t.TempDir(), "scope.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	global := map[string]bool{}
	direct := map[string]bool{}
	for _, table := range strings.Fields(globalTables) {
		global[table] = true
	}
	for _, table := range strings.Fields(bandTables) {
		direct[table] = true
	}
	owned := map[string]bool{}
	for _, table := range strings.Fields(ownedTables) {
		owned[table], direct[table] = true, true
	}

	rows, err := conn.Query(`SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var tables []string
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			t.Fatal(err)
		}
		tables = append(tables, table)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	for _, table := range tables {
		key, child := bandChildren[table]
		switch {
		case global[table]:
			if direct[table] || child {
				t.Errorf("%s is both global and band", table)
			}
		case table == "workspaces":
			checkBandKey(t, conn, table, bandKey{column: "id"})
		case table == "recording_copies" || table == "media_copies" || table == "part_retirements" || table == "take_file_cleanup" || table == "recording_cleanup":
			// Pending storage cleanup must retain its band id after
			// deleting that band. This tombstone cannot use a cascading FK.
			checkBandKey(t, conn, table, bandKey{column: "workspace_id"})
		case table == "jobs":
			// A band's jobs follow workspace_id. A personal video's jobs
			// instead follow its required media_id and that media's owner.
			for _, k := range []bandKey{{"workspace_id", "workspaces", "id"}, {"media_id", "media", "id"}} {
				var ok bool
				err := conn.QueryRow(`SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_list('jobs')
					WHERE "from"=? AND "table"=? AND "to"=? AND on_delete='CASCADE')`, k.column, k.parent, k.target).Scan(&ok)
				if err != nil || !ok {
					t.Errorf("missing job scope via %s: %v", k.column, err)
				}
			}
			var guards int
			if err := conn.QueryRow(`SELECT count(*) FROM sqlite_schema WHERE tbl_name='jobs' AND type='trigger'
				AND name IN ('personal_video_job_new','personal_video_job_upd')`).Scan(&guards); err != nil || guards != 2 {
				t.Fatalf("job scope constraints: %d %v", guards, err)
			}
		case owned[table]:
			checkOwnedKey(t, conn, table)
		case direct[table]:
			checkBandKey(t, conn, table, bandKey{"workspace_id", "workspaces", "id"})
		case child:
			if !direct[key.parent] {
				t.Errorf("no direct band owner for %s via %s", table, key.parent)
			}
			checkBandKey(t, conn, table, key)
		default:
			t.Errorf("%s needs an explicit band or global scope in scopes_test.go", table)
		}
	}
}

// checkOwnedKey: workspace_id points at the band (NULL: none) and
// owner_account at the person.
func checkOwnedKey(t *testing.T, conn *sql.DB, table string) {
	t.Helper()
	for _, k := range []bandKey{{"workspace_id", "workspaces", "id"}, {"owner_account", "accounts", "id"}} {
		var valid bool
		err := conn.QueryRow(`SELECT EXISTS (
			SELECT 1 FROM pragma_foreign_key_list(?) WHERE "from"=? AND "table"=? AND "to"=?
		)`, table, k.column, k.parent, k.target).Scan(&valid)
		if err != nil || !valid {
			t.Errorf("missing owner path %s.%s -> %s.%s (%v)", table, k.column, k.parent, k.target, err)
		}
	}
}

func checkBandKey(t *testing.T, conn *sql.DB, table string, key bandKey) {
	t.Helper()
	var valid bool
	kind := "INTEGER"
	if key.target == "token_hash" {
		kind = "BLOB"
	}
	err := conn.QueryRow(`SELECT EXISTS (
		SELECT 1 FROM pragma_table_info(?1) WHERE name=?2 AND type=?3
		AND ("notnull" OR (pk=1 AND type='INTEGER'
		    AND NOT EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE pk>1)))
	)`, table, key.column, kind).Scan(&valid)
	if err != nil || !valid {
		t.Errorf("missing required band key %s.%s (%v)", table, key.column, err)
		return
	}
	if key.parent == "" {
		return
	}
	err = conn.QueryRow(`SELECT EXISTS (
		SELECT 1 FROM pragma_foreign_key_list(?) WHERE "from"=? AND "table"=? AND "to"=?
	)`, table, key.column, key.parent, key.target).Scan(&valid)
	if err != nil || !valid {
		t.Errorf("missing band path %s.%s -> %s.%s (%v)", table, key.column, key.parent, key.target, err)
	}
}

func TestCellMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "cells.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, 62); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(name) VALUES ('One'),('Two')`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := conn.QueryRow(`SELECT count(*) FROM band_cells WHERE cell_id='local'`).Scan(&count); err != nil || count != 2 {
		t.Fatalf("backfilled %d bands (%v)", count, err)
	}
}
