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
// default (workspace_id 0) alongside overrides for individual bands.
// Channel logs include personal posts with no band. Release saves are
// private to an account even when the saved recording belongs to a band.
const globalTables = `
recording_id_clock admin_card admin_card_checks begin_hidden_account account_alerts account_invites account_recoveries account_reads account_feeds account_settings accounts admin_claims admin_log band_badges
band_blocks band_cells band_connections band_follow_off band_follows band_profiles band_requests cafe cafe_archives cafe_mutes card_follows card_recordings
capability_revisions cells channel_log contact_requests conversation_members conversation_reads conversation_votes
backup_files backup_objects backup_recovery conversations db_backup_requests db_backups dep_jobs direct_pairs evening_asks evening_handover evening_lines evening_mail evening_mail_links evening_requests event_places event_rsvps event_series_follows event_takes event_walkins fed_keys invaller_asks
machine_ca machine_codes machine_folders machine_move_objects machine_moves machines mail_addresses mail_follow_items mail_follows mail_marks mail_sent mail_tokens placement placement_machines video_policies
invaller_free invaller_instruments invaller_optin invaller_requests jam_comparisons
jam_instruments jam_pool jam_votes message_reactions messages mod_hidden mod_log ops_conditions
help_pref help_seen moment_cards moment_mutes moment_off musician_cards musician_questions own_notes_left pairings part_policy_revisions passkeys person_blocks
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

// Each row lives in the cell that owns its workspace_id.
const bandTables = `
venue_pilot
agendas archived_nights availability pad_lines weekly_answers band_lineup chart_rejections band_closure_votes band_closures band_exports band_imports band_needs band_agreements boekbaar band_page_gigs band_page_names
band_page_takes band_pages band_parts band_rest calendar_feeds date_rounds crew_jobs crew_seats departures event_needs event_series
event_lineup gear_items hub_takes invites learn_lists media_nights members memoriam night_links part_policies planner_changes played
pot_entries settlements practice_log publish_batches recording_parts recording_policies recording_takes
reminder_days repertoire_band repertoire_lists required_roles rest_log rest_members
rest_votes setlists share_links song_alignment_proposals song_alignment_revisions song_files song_merges song_refs song_role_revisions songs
direct_agreements event_brief_links lesson_brief_links lesson_brief_takes stage_plot_links stage_plots take_ratings tier_requests voicing_sheets work_items workspace_logos
workspace_photos band_questions media_public public_nights photo_asks photo_requests band_presskits
share_intents
`

// A row of these lives in the cell of its band when workspace_id is set,
// and is its owner's (global, owner_account) when it is NULL: a recording
// or photo without a band (route C, ownership step 5), or the schedule of
// a vaste avond without a band. Their children
// follow the row.
const ownedTables = `event_series events media recordings`

// A band child inherits its owner's cell through a required foreign key.
// The parent must itself have a direct workspace key.
type bandKey struct{ column, parent, target string }

var bandChildren = map[string]bandKey{
	"event_invaller_fees":   {"event_id", "events", "id"},
	"date_round_options":    {"round_id", "date_rounds", "id"},
	"date_round_people":     {"round_id", "date_rounds", "id"},
	"invaller_spells":       {"member_id", "members", "id"},
	"venue_choices":         {"event_id", "events", "id"},
	"gear_revisions":        {"item_id", "gear_items", "id"},
	"song_tags":             {"song_id", "songs", "id"},
	"gear_loans":            {"item_id", "gear_items", "id"},
	"crew_shares":           {"seat_id", "crew_seats", "id"},
	"crew_helpers":          {"job_id", "crew_jobs", "id"},
	"crew_assets":           {"job_id", "crew_jobs", "id"},
	"crew_guests":           {"job_id", "crew_jobs", "id"},
	"capture_requests":      {"member_id", "members", "id"},
	"recording_tuning":      {"recording_id", "recordings", "id"},
	"media_digests":         {"media_id", "media", "id"},
	"alignment_pending":     {"recording_id", "recordings", "id"},
	"work_receipts":         {"member_id", "members", "id"},
	"agreement_votes":       {"agreement_id", "band_agreements", "id"},
	"answer_links":          {"member_id", "members", "id"},
	"begin_hidden":          {"member_id", "members", "id"},
	"departure_items":       {"departure_id", "departures", "id"},
	"ink":                   {"song_id", "songs", "id"},
	"ink_private":           {"song_id", "songs", "id"},
	"margin_notes":          {"song_id", "songs", "id"},
	"join_requests":         {"invite_hash", "invites", "token_hash"},
	"judge_progress":        {"member_id", "members", "id"},
	"member_avatars":        {"member_id", "members", "id"},
	"quiet_told":            {"member_id", "members", "id"},
	"member_roles":          {"member_id", "members", "id"},
	"seat_carry":            {"member_id", "members", "id"},
	"member_brings":         {"member_id", "members", "id"},
	"notices":               {"member_id", "members", "id"},
	"part_requests":         {"recording_id", "recordings", "id"},
	"played_songs":          {"played_id", "played", "id"},
	"pot_shares":            {"entry_id", "pot_entries", "id"},
	"photo_ask_items":       {"ask_id", "photo_asks", "id"},
	"recording_clocks":      {"recording_id", "recordings", "id"},
	"recording_helpers":     {"recording_id", "recordings", "id"},
	"recording_review_seen": {"recording_id", "recordings", "id"},
	"recording_revisions":   {"recording_id", "recordings", "id"},
	"recording_seen":        {"recording_id", "recordings", "id"},
	"setlist_seen":          {"setlist_id", "setlists", "id"},
	"revisions":             {"song_id", "songs", "id"},
	"song_views":            {"song_id", "songs", "id"},
}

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
