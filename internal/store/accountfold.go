package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// Folding one person's second account into the first: only with proof from
// the person themself (Accounts koppelen: their recovery phrase or link
// code) or by the server admin (`akkoord link-accounts`). A band never moves
// an account: MergeMember merges two seats and leaves both accounts. The rule: nothing that belongs to either
// account is lost. Every row that names the folded account moves to the
// account that stays; where both hold one of a kind, a fixed rule picks:
//
//   - Muzikantkaart: the remaining account's card stays; empty fields are
//     filled in from the other card. The other card's own recordings
//     (card_recordings, files keyed by their id) all move, private as
//     before: they stay own recordings, never on the card unless chosen.
//   - E-mail address: a confirmed address wins over an unconfirmed one;
//     with both confirmed (or neither) the remaining account's stays.
//   - Spotify: the remaining account's link stays; the other's tokens and
//     playlist ids go. Without a link of its own, it takes the other's.
//   - One setting row per account (Ik-instellingen, quiet hours, marks,
//     agenda feed, invallerlijst): the remaining account's wins.
//   - A 1-on-1 with the same person on both accounts: one conversation,
//     the other's messages and reads move into it.
//   - Duplicate marks (the same follow, RSVP, vote, reaction): one stays.
//   - Rows that would name the person twice (following your own card,
//     blocking yourself, a request to yourself): dropped.
//
// The tables are found from the schema (every foreign key on accounts), so a
// table added later moves too without touching this file. After the move,
// content tables must hold nothing of the folded account; if they do, the
// fold is refused (rolled back) rather than lose anything.

// LinkVia names how two accounts became one (the security notice's detail).
const (
	ViaCode   = "koppelcode"
	ViaPhrase = "herstelcode"
	ViaAdmin  = "beheer"
)

// pairTables have one row per pair of accounts, ordered a < b, with columns
// that belong to either side. They are moved by foldPairsTx.
var pairTables = []struct {
	table, a, b string
	sides       [][2]string
}{
	{"direct_pairs", "a_account", "b_account", [][2]string{{"a_member", "b_member"}, {"a_label", "b_label"}}},
	{"samen_matches", "a", "b", [][2]string{{"a_hidden", "b_hidden"}}},
	{"samen_pairs", "a", "b", [][2]string{{"a_member", "b_member"}}},
}

// mustBeEmpty are content tables without a uniqueness on the account: after
// the fold, a row of the folded account left there would be lost.
var mustBeEmpty = [][2]string{
	{"card_recordings", "account_id"},
	{"releases", "account_id"},
	{"prikbord_posts", "account_id"},
	{"prikbord_searches", "account_id"},
	{"voicing_sheets", "owner_account"},
	{"recordings", "owner_account"},
	{"media", "owner_account"},
	{"messages", "author_account"},
	{"passkeys", "account_id"},
	{"sessions", "account_id"},
	{"push_subscriptions", "account_id"},
	{"direct_pairs", "a_account"},
	{"direct_pairs", "b_account"},
	{"musician_cards", "account_id"},
	{"tunebook", "account_id"},
}

// ErrFoldIncomplete: a fold would have left content behind (refused).
var ErrFoldIncomplete = fmt.Errorf("account fold incomplete")

// foldAccountTx moves everything of account from to account into (both
// exist; from's members were already handled by linkTx). It does not
// delete from.
func foldAccountTx(ctx context.Context, tx *sql.Tx, into, from int64) error {
	exec := func(q string, args ...any) error {
		_, err := tx.ExecContext(ctx, q, args...)
		return err
	}
	// The account row: the person keeps every right and mark either account
	// had (beheerder, bemiddelaar, the age check, probation lifted), the
	// earliest start, and the longest freeze (linking never lifts one).
	if err := exec(`UPDATE accounts SET
		admin_at = coalesce(admin_at, (SELECT admin_at FROM accounts WHERE id = ?2)),
		mediator_at = coalesce(mediator_at, (SELECT mediator_at FROM accounts WHERE id = ?2)),
		age16_at = coalesce(age16_at, (SELECT age16_at FROM accounts WHERE id = ?2)),
		let_in_at = coalesce(let_in_at, (SELECT let_in_at FROM accounts WHERE id = ?2)),
		probation_off = coalesce(probation_off, (SELECT probation_off FROM accounts WHERE id = ?2)),
		frozen_until = nullif(max(coalesce(frozen_until, 0), coalesce((SELECT frozen_until FROM accounts WHERE id = ?2), 0)), 0),
		created_at = min(created_at, (SELECT created_at FROM accounts WHERE id = ?2))
		WHERE id = ?1`, into, from); err != nil {
		return err
	}
	// The own account number: into's stays; otherwise from's moves.
	if err := exec(`UPDATE accounts SET iban = f.iban, iban_name = f.iban_name, iban_at = f.iban_at
		FROM (SELECT iban, iban_name, iban_at FROM accounts WHERE id = ?2) f
		WHERE accounts.id = ?1 AND coalesce(accounts.iban, '') = '' AND coalesce(f.iban, '') != ''`, into, from); err != nil {
		return err
	}

	// Muzikantkaart: into's card stays and takes what it leaves empty.
	var intoCard, fromCard bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM musician_cards WHERE account_id = ?), EXISTS(SELECT 1 FROM musician_cards WHERE account_id = ?)`, into, from).Scan(&intoCard, &fromCard)
	if fromCard && intoCard {
		if err := exec(`UPDATE musician_cards SET
			name = CASE WHEN musician_cards.name = '' THEN f.name ELSE musician_cards.name END,
			region = CASE WHEN musician_cards.region = '' THEN f.region ELSE musician_cards.region END,
			availability = CASE WHEN musician_cards.availability = '' THEN f.availability ELSE musician_cards.availability END,
			about = CASE WHEN musician_cards.about = '' THEN f.about ELSE musician_cards.about END,
			instruments_json = CASE WHEN musician_cards.instruments_json = '[]' THEN f.instruments_json ELSE musician_cards.instruments_json END,
			genres_json = CASE WHEN musician_cards.genres_json = '[]' THEN f.genres_json ELSE musician_cards.genres_json END,
			bands_json = CASE WHEN musician_cards.bands_json = '[]' THEN f.bands_json ELSE musician_cards.bands_json END,
			levels_json = CASE WHEN musician_cards.levels_json = '{}' THEN f.levels_json ELSE musician_cards.levels_json END
			FROM (SELECT name, region, availability, about, instruments_json, genres_json, bands_json, levels_json FROM musician_cards WHERE account_id = ?2) f
			WHERE musician_cards.account_id = ?1`, into, from); err != nil {
			return err
		}
	}

	// E-mail: a confirmed address wins; otherwise into's stays.
	var intoMail, intoOK, fromMail, fromOK bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM mail_addresses WHERE account_id = ?1), EXISTS(SELECT 1 FROM mail_addresses WHERE account_id = ?1 AND verified_at IS NOT NULL),
		EXISTS(SELECT 1 FROM mail_addresses WHERE account_id = ?2), EXISTS(SELECT 1 FROM mail_addresses WHERE account_id = ?2 AND verified_at IS NOT NULL)`, into, from).
		Scan(&intoMail, &intoOK, &fromMail, &fromOK)
	if fromMail && intoMail {
		loser := from
		if fromOK && !intoOK {
			loser = into
		}
		if err := exec(`DELETE FROM mail_addresses WHERE account_id = ?`, loser); err != nil {
			return err
		}
	}
	// Pending confirm and sign-in links stop: they were made for one account.
	if err := exec(`DELETE FROM mail_tokens WHERE account_id = ?`, from); err != nil {
		return err
	}

	// The pending address is bound to the account that supplied it.
	if err := exec(`DELETE FROM spotify_slots WHERE account_id = ?`, from); err != nil {
		return err
	}
	if err := exec(`DELETE FROM server_settings WHERE key = 'spotify_refused:' || ?`, from); err != nil {
		return err
	}
	// Spotify: into's link stays and from's tokens go; otherwise from's moves.
	var intoSpotify bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM provider_links WHERE account_id = ?)`, into).Scan(&intoSpotify)
	if intoSpotify {
		for _, q := range []string{`DELETE FROM provider_links WHERE account_id = ?`, `DELETE FROM provider_playlists WHERE account_id = ?`} {
			if err := exec(q, from); err != nil {
				return err
			}
		}
	}

	if err := foldPairsTx(ctx, tx, into, from); err != nil {
		return err
	}

	// Everything else that names an account, found from the schema.
	refs, err := accountRefs(ctx, tx)
	if err != nil {
		return err
	}
	for _, r := range refs {
		if err := exec(`UPDATE OR IGNORE "`+r[0]+`" SET "`+r[1]+`" = ?1 WHERE "`+r[1]+`" = ?2`, into, from); err != nil {
			return fmt.Errorf("fold %s.%s: %w", r[0], r[1], err)
		}
	}
	// What now names the person twice.
	for _, q := range []string{
		`DELETE FROM card_follows WHERE account_id = card_account_id`,
		`DELETE FROM person_blocks WHERE account_id = blocked_account`,
		`DELETE FROM contact_requests WHERE from_account = to_account`,
		`DELETE FROM prikbord_interest WHERE account_id = to_account`,
		`DELETE FROM samen_ticks WHERE from_account = to_account`,
	} {
		if err := exec(q); err != nil {
			return err
		}
	}
	for _, c := range mustBeEmpty {
		if c[0] == "musician_cards" && fromCard && intoCard {
			continue // the duplicate is removed after checking the channel
		}
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM "`+c[0]+`" WHERE "`+c[1]+`" = ?`, from).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return fmt.Errorf("%w: %d row(s) left in %s", ErrFoldIncomplete, n, c[0])
		}
	}
	// Removing a card also erases its channel. Only remove the duplicate
	// after transferring the account references and checking the releases.
	// Credits are tied to the old card's identity and require fresh consent.
	if fromCard && intoCard {
		return exec(`DELETE FROM musician_cards WHERE account_id = ?`, from)
	}
	return nil
}

// accountRefs lists every (table, column) with a foreign key on accounts,
// except members (linkTx moves those around its merges) and the pair tables.
func accountRefs(ctx context.Context, tx *sql.Tx) ([][2]string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT m.name, p."from" FROM sqlite_master m, pragma_foreign_key_list(m.name) p
		WHERE m.type = 'table' AND p."table" = 'accounts' ORDER BY m.name, p."from"`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	skip := map[string]bool{"members": true}
	for _, p := range pairTables {
		skip[p.table] = true
	}
	var out [][2]string
	for rows.Next() {
		var t, c string
		if err := rows.Scan(&t, &c); err != nil {
			return nil, err
		}
		if !skip[t] {
			out = append(out, [2]string{t, c})
		}
	}
	return out, rows.Err()
}

// foldPairsTx moves the pair tables (a < b) from from to into, swapping the
// side columns where into lands on the other side. A pair of from with into
// itself goes. A 1-on-1 that both accounts had with the same person becomes
// one conversation first.
func foldPairsTx(ctx context.Context, tx *sql.Tx, into, from int64) error {
	if err := mergeDirectTx(ctx, tx, into, from); err != nil {
		return err
	}
	for _, p := range pairTables {
		var swap []string
		for _, s := range p.sides {
			swap = append(swap, s[0]+" = "+s[1], s[1]+" = "+s[0])
		}
		sw := ""
		if len(swap) > 0 {
			sw = ", " + strings.Join(swap, ", ")
		}
		for _, q := range []string{
			`UPDATE OR IGNORE ` + p.table + ` SET ` + p.a + ` = ?1 WHERE ` + p.a + ` = ?2 AND ` + p.b + ` > ?1`,
			`UPDATE OR IGNORE ` + p.table + ` SET ` + p.b + ` = ?1 WHERE ` + p.b + ` = ?2 AND ` + p.a + ` < ?1`,
			`UPDATE OR IGNORE ` + p.table + ` SET ` + p.a + ` = ` + p.b + `, ` + p.b + ` = ?1` + sw + ` WHERE ` + p.a + ` = ?2 AND ` + p.b + ` < ?1`,
			`UPDATE OR IGNORE ` + p.table + ` SET ` + p.a + ` = ?1, ` + p.b + ` = ` + p.a + sw + ` WHERE ` + p.b + ` = ?2 AND ` + p.a + ` > ?1`,
		} {
			if _, err := tx.ExecContext(ctx, q, into, from); err != nil {
				return fmt.Errorf("fold %s: %w", p.table, err)
			}
		}
		// A pair of the two accounts themselves has nobody else in it. For a
		// 1-on-1 only the pair row goes: its conversation and messages stay
		// in the database (author moved to into), no longer listed.
		if _, err := tx.ExecContext(ctx, `DELETE FROM `+p.table+` WHERE `+p.a+` IN (?1, ?2) AND `+p.b+` IN (?1, ?2)`, into, from); err != nil {
			return err
		}
	}
	return nil
}

// mergeDirectTx: where from and into each have a 1-on-1 with the same
// person, into's conversation stays and takes from's messages, reads and
// links; from's (now empty) pair, conversation and space go.
func mergeDirectTx(ctx context.Context, tx *sql.Tx, into, from int64) error {
	type dup struct{ dropConv, dropSpace, keepConv, keepSpace int64 }
	rows, err := tx.QueryContext(ctx, `SELECT f.conversation_id, f.space_id, k.conversation_id, k.space_id
		FROM direct_pairs f JOIN direct_pairs k
		ON (CASE WHEN f.a_account = ?2 THEN f.b_account ELSE f.a_account END) = (CASE WHEN k.a_account = ?1 THEN k.b_account ELSE k.a_account END)
		WHERE (f.a_account = ?2 OR f.b_account = ?2) AND (k.a_account = ?1 OR k.b_account = ?1)
		AND f.a_account != ?1 AND f.b_account != ?1 AND k.a_account != ?2 AND k.b_account != ?2`, into, from)
	if err != nil {
		return err
	}
	var dups []dup
	for rows.Next() {
		var d dup
		if err := rows.Scan(&d.dropConv, &d.dropSpace, &d.keepConv, &d.keepSpace); err != nil {
			rows.Close()
			return err
		}
		dups = append(dups, d)
	}
	rows.Close()
	if len(dups) == 0 {
		return nil
	}
	convRefs, err := refsTo(ctx, tx, "conversations")
	if err != nil {
		return err
	}
	spaceRefs, err := refsTo(ctx, tx, "spaces")
	if err != nil {
		return err
	}
	for _, d := range dups {
		if _, err := tx.ExecContext(ctx, `DELETE FROM direct_pairs WHERE space_id = ?`, d.dropSpace); err != nil {
			return err
		}
		// Reads: the later one counts.
		if _, err := tx.ExecContext(ctx, `INSERT INTO account_reads(account_id, conversation_id, seen_at, muted) SELECT account_id, ?1, seen_at, muted FROM account_reads WHERE conversation_id = ?2
			ON CONFLICT(account_id, conversation_id) DO UPDATE SET seen_at = max(seen_at, excluded.seen_at)`, d.keepConv, d.dropConv); err != nil {
			return err
		}
		for _, r := range convRefs {
			if _, err := tx.ExecContext(ctx, `UPDATE OR IGNORE "`+r[0]+`" SET "`+r[1]+`" = ? WHERE "`+r[1]+`" = ?`, d.keepConv, d.dropConv); err != nil {
				return fmt.Errorf("merge 1-on-1 %s.%s: %w", r[0], r[1], err)
			}
		}
		for _, r := range spaceRefs {
			if _, err := tx.ExecContext(ctx, `UPDATE OR IGNORE "`+r[0]+`" SET "`+r[1]+`" = ? WHERE "`+r[1]+`" = ?`, d.keepSpace, d.dropSpace); err != nil {
				return fmt.Errorf("merge 1-on-1 %s.%s: %w", r[0], r[1], err)
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE conversations SET last_at = max(last_at, coalesce((SELECT max(last_at) FROM conversations WHERE id = ?2), 0)) WHERE id = ?1`, d.keepConv, d.dropConv); err != nil {
			return err
		}
		var left int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM messages WHERE conversation_id = ?`, d.dropConv).Scan(&left)
		if left > 0 {
			return fmt.Errorf("%w: %d message(s) left in a 1-on-1", ErrFoldIncomplete, left)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM conversations WHERE id = ?`, d.dropConv); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM spaces WHERE id = ?`, d.dropSpace); err != nil {
			return err
		}
	}
	return nil
}

// refsTo lists every (table, column) with a foreign key on table.
func refsTo(ctx context.Context, tx *sql.Tx, table string) ([][2]string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT m.name, p."from" FROM sqlite_master m, pragma_foreign_key_list(m.name) p
		WHERE m.type = 'table' AND p."table" = ? ORDER BY m.name, p."from"`, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out [][2]string
	for rows.Next() {
		var t, c string
		if err := rows.Scan(&t, &c); err != nil {
			return nil, err
		}
		out = append(out, [2]string{t, c})
	}
	return out, rows.Err()
}
