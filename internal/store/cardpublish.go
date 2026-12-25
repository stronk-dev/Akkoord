package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"fmt"
	"github.com/stronk-dev/akkoord/internal/invite"
	"strconv"
)

func (r CardRecording) Shareable() bool {
	return r.State == "ready" && (r.Proxy != "" || r.Ext == "mp3" || r.Ext == "wav")
}

type CardPage struct {
	On        bool   `json:"on"`
	Slug      string `json:"slug"`
	Photo     bool   `json:"photo"`
	Indexable bool   `json:"indexable"`
	// Ask: "Vraag deze muzikant", the question form on the public page (on by default; E59).
	Ask bool `json:"ask"`
	// Follow: "Fans kunnen me volgen per e-mail" (on by default; M64), while the server's use is on.
	Follow bool `json:"follow"`
}

func (s *Store) MusicianPagesOn(ctx context.Context) bool {
	return s.Setting(ctx, "musician_pages") != "off"
}
func (s *Store) SetMusicianPages(ctx context.Context, a Actor, on bool) error {
	v := map[bool]string{true: "on", false: "off"}[on]
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, "musician_pages", v); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "musician_pages", v, "")
	})
}

func (s *Store) CardPage(ctx context.Context, acct int64) (p CardPage) {
	s.DB.QueryRowContext(ctx, `SELECT public_on,coalesce(public_slug,''),public_photo,indexable,show_ask,show_follow FROM musician_cards WHERE account_id=?`, acct).Scan(&p.On, &p.Slug, &p.Photo, &p.Indexable, &p.Ask, &p.Follow)
	return
}

func (s *Store) PublicCardAccount(ctx context.Context, slug string) (acct int64) {
	if slug != "" && s.MusicianPagesOn(ctx) {
		s.DB.QueryRowContext(ctx, `SELECT account_id FROM musician_cards WHERE public_on AND shown AND public_slug=?`, slug).Scan(&acct)
	}
	return
}

// The first opt-in allocates the URL. Editing or hiding the card never
// transfers that URL to someone with the same display name.
func (s *Store) SetCardPage(ctx context.Context, acct int64, p CardPage) error {
	c, err := s.Card(ctx, acct)
	if err != nil {
		return err
	}
	var slug any
	if p.On {
		if !c.On || !s.MusicianPagesOn(ctx) {
			return ErrNotFound
		}
		var suffix [5]byte
		if _, err = rand.Read(suffix[:]); err != nil {
			return err
		}
		slug = fmt.Sprintf("%s-%x", invite.Slug(c.Name), suffix)
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE musician_cards SET public_on=?,public_slug=coalesce(public_slug,?),public_photo=?,indexable=?,show_ask=?,show_follow=? WHERE account_id=? AND (shown OR NOT ?)`, p.On, slug, p.On && p.Photo, p.On && p.Indexable, p.Ask, p.Follow, acct, p.On)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) CardChannelVisible(ctx context.Context, viewer, owner int64) bool {
	var shown bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM musician_cards c WHERE c.account_id=? AND c.shown AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='card' AND h.target_id=c.id))`, owner).Scan(&shown)
	return owner != 0 && shown && !s.InMemoriam(ctx, owner) &&
		(viewer == 0 || viewer == owner || !s.BlockedBy(ctx, viewer, owner) && !s.BlockedBy(ctx, owner, viewer))
}

func (s *Store) CardReleaseMax(ctx context.Context) int {
	n, _ := strconv.Atoi(s.Setting(ctx, "release_max"))
	if n <= 0 {
		return 100
	}
	return n
}

func (s *Store) SaveCardRelease(ctx context.Context, x Release) (Release, error) {
	if x.Account == 0 || (x.CardRecording == 0) == (x.MediaID == 0) || x.Recording != 0 || x.Audience != AudScene && x.Audience != AudPublic || !x.OwnWork && (x.Download || x.Audience == AudPublic || !s.ReleaseCoversOn(ctx)) {
		return Release{}, ErrBadChoice
	}
	var err error
	if !s.cardReleaseReady(ctx, x) {
		return Release{}, ErrNotFound
	}
	if x.ID != 0 {
		old, err := s.ReleaseByID(ctx, x.ID)
		if err != nil || old.Account != x.Account || old.CardRecording != x.CardRecording || old.MediaID != x.MediaID {
			return Release{}, ErrNotFound
		}
		if err = s.UpdateRelease(ctx, x); err != nil {
			return Release{}, err
		}
	} else {
		at := nowMS()
		max := s.CardReleaseMax(ctx)
		var notify []int64
		err = s.tx(ctx, func(tx *sql.Tx) error {
			if x.MediaID != 0 {
				if err := checkReleaseVideo(ctx, tx, x.MediaID, 0, x.Account, 0); err != nil {
					return err
				}
				if err := tx.QueryRowContext(ctx, `INSERT INTO releases(account_id,media_id,title,note,day,cover,audience,download,own_work,replies,created_at,updated_at,kind,release_at,scheduled_post,premiere)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM releases WHERE account_id=? AND state='live')<?
   ON CONFLICT DO NOTHING RETURNING id`, x.Account, x.MediaID, x.Title, x.Note, x.Day, x.Cover, x.Audience, x.Download, x.OwnWork, x.Replies, at, at, x.Kind, nullable(x.ReleaseAt), x.ScheduledPost, x.Premiere, x.Account, max).Scan(&x.ID); err != nil {
					return err
				}
			} else if err := tx.QueryRowContext(ctx, `INSERT INTO releases(account_id,card_recording_id,title,note,day,cover,audience,download,own_work,replies,created_at,updated_at,kind,release_at,scheduled_post,premiere)
    SELECT account_id,id,?,?,?,?,?,?,?,?,?,?,?,?,?,? FROM card_recordings WHERE id=? AND account_id=? AND state='ready' AND kind='audio'
    AND (SELECT count(*) FROM releases WHERE account_id=? AND state='live')<?
    ON CONFLICT DO NOTHING RETURNING id`, x.Title, x.Note, x.Day, x.Cover, x.Audience, x.Download, x.OwnWork, x.Replies, at, at, x.Kind, nullable(x.ReleaseAt), x.ScheduledPost, x.Premiere, x.CardRecording, x.Account, x.Account, max).Scan(&x.ID); err != nil {
				return err
			}
			if err := s.consumeDraft(ctx, tx, x); err != nil {
				return err
			}
			return writeReleaseInfo(ctx, tx, x.ID, x, &notify)
		})
		if err == nil {
			for _, acct := range notify {
				s.noticed(acct, 0, 0)
			}
		}
		if err == sql.ErrNoRows {
			return Release{}, ErrConflict
		}
		if err != nil {
			return Release{}, err
		}
	}
	return s.ReleaseByID(ctx, x.ID)
}

func (s *Store) CardReleases(ctx context.Context, acct int64) ([]Release, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+releaseCols+` FROM releases x WHERE x.account_id=? AND state='live' ORDER BY day DESC,id DESC`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Release
	for rows.Next() {
		x, err := scanRelease(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func (s *Store) CardPostOwner(ctx context.Context, id int64) (owner int64) {
	s.DB.QueryRowContext(ctx, `SELECT owner_account FROM conversations WHERE workspace_id IS NULL AND scope='kanaal' AND id=?`, id).Scan(&owner)
	return
}

func (s *Store) CardPostIDs(ctx context.Context, acct int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM conversations WHERE workspace_id IS NULL AND scope='kanaal' AND owner_account=? ORDER BY id DESC LIMIT 100`, acct)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	return ids
}

func (s *Store) PublicCardPosts(ctx context.Context, acct, id int64) []PublicPost {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+publicPostCols+` FROM conversations c JOIN messages m ON m.conversation_id=c.id
   WHERE c.workspace_id IS NULL AND c.owner_account=?1 AND (?2=0 OR c.id=?2) AND `+publicPostWhere+` ORDER BY c.id DESC LIMIT 100`, acct, id)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var posts []PublicPost
	for rows.Next() {
		if p, err := scanPublicPost(rows); err == nil {
			posts = append(posts, p)
		}
	}
	return posts
}

func (s *Store) SaveCardPost(ctx context.Context, acct, id int64, p ChannelPostIn) (int64, error) {
	if acct == 0 || p.Audience != AudScene && p.Audience != AudPublic || p.Replies != RepliesOn && p.Replies != RepliesOff {
		return 0, ErrBadChoice
	}
	var result int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var err error
		result, err = writeSaveCardPost(ctx, tx, acct, id, p)
		return err
	})
	return result, err
}

func writeSaveCardPost(ctx context.Context, tx *sql.Tx, acct, id int64, p ChannelPostIn) (int64, error) {

	at := nowMS()
	if id != 0 {
		var root int64
		if err := tx.QueryRowContext(ctx, `SELECT min(m.id) FROM conversations c JOIN messages m ON m.conversation_id=c.id WHERE c.id=? AND c.workspace_id IS NULL AND c.scope='kanaal' AND c.owner_account=? AND m.parent_id IS NULL`, id, acct).Scan(&root); err != nil {
			return id, ErrNotFound
		}
		if _, err := tx.ExecContext(ctx, `UPDATE conversations SET replies=?,post_audience=? WHERE id=?`, p.Replies, p.Audience, id); err != nil {
			return id, err
		}
		_, err := tx.ExecContext(ctx, `UPDATE messages SET body=?,edited_at=?,updated_at=? WHERE id=?`, p.Body, at, at, root)
		return id, err
	}
	var name string
	if err := tx.QueryRowContext(ctx, `SELECT name FROM musician_cards WHERE account_id=? AND shown`, acct).Scan(&name); err != nil {
		return id, ErrNotFound
	}
	if p.Release != 0 {
		var ok bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM releases WHERE id=? AND account_id=? AND state='live' AND release_at IS NULL)`, p.Release, acct).Scan(&ok); err != nil || !ok {
			return id, ErrNotFound
		}
	}
	if err := tx.QueryRowContext(ctx, `INSERT INTO conversations(scope,owner_account,kind,title,created_at,last_at,post_audience,replies,release_id)
    VALUES ('kanaal',?,'post','Kanaal',?,?,?,?,?) RETURNING id`, acct, at, at, p.Audience, p.Replies, nullable(p.Release)).Scan(&id); err != nil {
		return id, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO messages(conversation_id,author_account,author_label,body,created_at,updated_at) VALUES (?,?,?,?,?,?)`, id, acct, name, p.Body, at, at); err != nil {
		return id, err
	}
	if p.Release != 0 {
		_, err := tx.ExecContext(ctx, `UPDATE releases SET post_id=? WHERE id=? AND post_id IS NULL`, id, p.Release)
		return id, err
	}
	return id, nil
}

func (s *Store) DeleteCardPost(ctx context.Context, acct, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM conversations WHERE workspace_id IS NULL AND scope='kanaal' AND owner_account=? AND id=?`, acct, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) HideCardReply(ctx context.Context, acct, id, msg int64, hide bool, reason string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var at any
		action := "teruggezet"
		if hide {
			at = nowMS()
			action = "verborgen"
		} else {
			reason = ""
		}
		var snapshot string
		err := tx.QueryRowContext(ctx, `UPDATE messages SET hidden_at=?,hidden_reason=?,updated_at=? WHERE id=? AND parent_id IS NOT NULL AND deleted=0 AND conversation_id=? AND EXISTS (SELECT 1 FROM conversations WHERE id=? AND scope='kanaal' AND workspace_id IS NULL AND owner_account=?) RETURNING body`, at, reason, nowMS(), msg, id, id, acct).Scan(&snapshot)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if hide {
			if _, err := tx.ExecContext(ctx, `DELETE FROM scene_notices WHERE message_id=?`, msg); err != nil {
				return err
			}
		}
		return s.logChannel(ctx, tx, 0, Actor{Account: acct, Name: "Jij"}, action, id, msg, reason, snapshot)
	})
}
