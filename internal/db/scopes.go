package db

// The band side of the table ownership manifest (TOPOLOGY section 6). The
// global side and the test that every table is in exactly one list are in
// scopes_test.go. The move fence (fence.go) guards every table listed here,
// so a table a new migration adds is fenced as soon as it is given its scope.

// Each row lives in the cell that owns its workspace_id.
const bandTables = `
venue_pilot
agendas archived_nights availability pad_lines weekly_answers band_lineup chart_rejections band_closure_votes band_closures band_exports band_imports band_needs band_agreements boekbaar band_page_gigs band_page_names
band_page_takes band_pages band_parts band_rest calendar_feeds date_rounds crew_jobs crew_seats departures event_needs event_series
event_lineup gear_items hub_takes invites learn_lists media_nights members memoriam night_links part_policies planner_changes played
pot_entries settlements practice_log publish_batches recording_parts recording_policies recording_takes
reminder_days repertoire_band repertoire_lists required_roles rest_log rest_members
rest_votes setlists share_links song_alignment_proposals song_alignment_revisions song_files song_merges song_refs song_role_revisions songs
direct_agreements event_brief_links lesson_brief_links lesson_brief_practice lesson_brief_takes lesson_pupils lesson_pupil_takes stage_plot_links stage_plots take_ratings tier_requests voicing_sheets work_items workspace_logos
workspace_photos band_questions media_public public_nights photo_asks photo_requests band_presskits
share_intents nights night_keys set_splits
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
	"band_reserve":          {"song_id", "songs", "id"},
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
	"set_skips":             {"setlist_id", "setlists", "id"},
	"ink_private":           {"song_id", "songs", "id"},
	"ink_erased":            {"song_id", "songs", "id"},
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
	"night_revisions":       {"night_id", "nights", "id"},
	"recording_clocks":      {"recording_id", "recordings", "id"},
	"recording_helpers":     {"recording_id", "recordings", "id"},
	"recording_review_seen": {"recording_id", "recordings", "id"},
	"recording_revisions":   {"recording_id", "recordings", "id"},
	"recording_seen":        {"recording_id", "recordings", "id"},
	"setlist_seen":          {"setlist_id", "setlists", "id"},
	"revisions":             {"song_id", "songs", "id"},
	"song_views":            {"song_id", "songs", "id"},
	"own_sounds":            {"song_id", "songs", "id"},
	"song_readings":         {"song_id", "songs", "id"},
	"own_sound_words":       {"member_id", "members", "id"},
}
