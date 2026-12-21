package server

import (
	"context"

	"github.com/stronk-dev/akkoord/internal/store"
)

func init() { releaseChatRoom = premiereRoom }

// Chat has the exact audience of the signed-in player. The listening window
// belongs to the release, independent of comments and playback position.
func premiereRoom(s *server, ctx context.Context, id, viewer int64) (store.LiveChatRoom, error) {
	var room store.LiveChatRoom
	c, err := s.loadRelease(ctx, store.Member{Account: viewer}, id)
	if err != nil {
		return room, err
	}
	x := c.x
	now := s.now().UnixMilli()
	if viewer <= 0 || !c.visible() || !x.Premiere || x.ReleaseAt != 0 || x.CreatedAt > now || x.PremiereUntil <= x.CreatedAt || x.PremiereHost == 0 {
		return room, store.ErrNotFound
	}
	return store.LiveChatRoom{
		Kind: "release", ID: id, ReleaseUpdatedAt: x.UpdatedAt, Host: x.PremiereHost, Manager: tierMay(c.tier, ruleBeheer),
		Closed: now >= x.PremiereUntil, Public: c.aud == store.AudPublic,
		Until: (x.PremiereUntil+999)/1000 + 7*86400,
	}, nil
}
