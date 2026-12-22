package store

import (
	"context"
	"strings"
)

// Attachments in a conversation (DESIGN §10, "Attachments"; migration 0207).
// A photo, video, voice message or file sent with a message is a media row
// of the band with conversation_id set: it uses the media storage, the
// location removal and the placement of §9b, but no night, album or share.
// Until it is sent (message_id NULL) only its uploader sees it; once sent,
// exactly the readers of the conversation (the server checks
// CanSeeConversation through Store.Message). Unsent rows go after a week,
// rows of a deleted message or conversation at once (AttachmentsToSweep).

// MaxAttachments is how many attachments one message carries.
const MaxAttachments = 10

// AttachmentMedia lists the uploader's own unsent attachments of conv by id
// (the caller checks the count against ids).
func (s *Store) AttachmentMedia(ctx context.Context, ws, uploader, conv int64, ids []int64) ([]Media, error) {
	if len(ids) == 0 {
		return []Media{}, nil
	}
	ph := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := []any{ws, uploader, conv}
	for _, id := range ids {
		args = append(args, id)
	}
	return s.mediaWhere(ctx, `m.workspace_id = ? AND m.uploader_id = ? AND m.conversation_id = ? AND m.message_id IS NULL AND m.id IN (`+ph+`) ORDER BY m.id`, args...)
}

// AttachToMessage hands unsent attachments to their message: from now on
// they are shared with the conversation's readers. All or nothing.
func (s *Store) AttachToMessage(ctx context.Context, uploader, conv, msg int64, ids []int64) error {
	if len(ids) == 0 {
		return nil
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	at := nowMS()
	for _, id := range ids {
		res, err := tx.ExecContext(ctx, `UPDATE media SET message_id = ?, shared_at = ?, updated_at = ?
			WHERE id = ? AND uploader_id = ? AND conversation_id = ? AND message_id IS NULL AND state IN ('ready', 'processing') AND warn = ''`,
			msg, at, at, id, uploader, conv)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrConflict
		}
	}
	return tx.Commit()
}

// MessageAttachments lists the attachments of these messages that are
// readable (ready, or still processing for their uploader to see), by message.
func (s *Store) MessageAttachments(ctx context.Context, msgs []int64) (map[int64][]Media, error) {
	out := map[int64][]Media{}
	if len(msgs) == 0 {
		return out, nil
	}
	ph := strings.TrimSuffix(strings.Repeat("?,", len(msgs)), ",")
	args := make([]any, len(msgs))
	for i, id := range msgs {
		args[i] = id
	}
	ms, err := s.mediaWhere(ctx, `m.message_id IN (`+ph+`) AND m.state IN ('ready', 'processing') ORDER BY m.id`, args...)
	if err != nil {
		return nil, err
	}
	for _, m := range ms {
		out[m.Message] = append(out[m.Message], m)
	}
	return out, nil
}

// AttachmentsOf lists every attachment row of one message.
func (s *Store) AttachmentsOf(ctx context.Context, msg int64) ([]Media, error) {
	return s.mediaWhere(ctx, `m.message_id = ? ORDER BY m.id`, msg)
}

// AttachmentsToSweep lists attachment rows that must go: never sent and
// older than before (unix ms), or whose message or conversation is gone
// (a deleted message keeps its row as a stub, so deleted counts as gone).
func (s *Store) AttachmentsToSweep(ctx context.Context, before int64) ([]Media, error) {
	return s.mediaWhere(ctx, `m.conversation_id IS NOT NULL AND (
		(m.message_id IS NULL AND m.created_at < ?)
		OR NOT EXISTS(SELECT 1 FROM conversations c WHERE c.id = m.conversation_id)
		OR (m.message_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM messages x WHERE x.id = m.message_id AND x.deleted = 0)))`, before)
}

// TouchMessage marks a message changed (an attachment finished processing
// or was removed), so open conversations fetch it again.
func (s *Store) TouchMessage(ctx context.Context, msg int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE messages SET updated_at = max(updated_at + 1, ?) WHERE id = ?`, nowMS(), msg)
	return err
}

// ConvOfMessage is the conversation a message belongs to (0: none).
func (s *Store) ConvOfMessage(ctx context.Context, msg int64) int64 {
	var c int64
	s.DB.QueryRowContext(ctx, `SELECT conversation_id FROM messages WHERE id = ?`, msg).Scan(&c)
	return c
}
