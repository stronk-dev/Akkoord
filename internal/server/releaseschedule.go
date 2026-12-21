package server

import (
	"context"
	"github.com/stronk-dev/akkoord/internal/store"
	"log/slog"
)

// The startup and minute sweep use the same path. Re-read the take and
// current audience before sending any announcement.
func (s *server) publishScheduled(ctx context.Context) {
	if err := s.st.ExpireReleaseDrafts(ctx); err != nil {
		slog.Error("expire release drafts", "err", err)
	}
	at := s.now().UnixMilli()
	due, err := s.st.DueReleases(ctx, at)
	if err != nil {
		slog.Error("release sweep", "err", err)
		return
	}
	for _, x := range due {
		var m store.Member
		if x.Account != 0 {
			m.Account = x.Account
		} else if x.ScheduledPost != "" {
			m, err = s.st.MemberByID(ctx, x.Band, x.CreatedBy)
			if err != nil {
				if err != store.ErrNotFound {
					continue
				}
				// A departed author cannot post to the band's channel.
				x.ScheduledPost = ""
			} else if tier, e := s.st.MemberTier(ctx, m); e != nil || tier != store.TierLid {
				x.ScheduledPost = ""
			}
		}
		c, err := s.releaseContext(ctx, m, x, map[int64]string{x.Band: store.TierLid})
		if err != nil || !c.live() {
			continue
		}
		if x.Premiere {
			duration := c.rec.Duration
			if x.Account != 0 {
				duration = c.take.Duration
			}
			x.CreatedAt = x.ReleaseAt
			x.PremiereUntil = x.ReleaseAt + int64(duration*1000)
		}
		ok, err := s.st.PublishDue(ctx, x, m, c.aud, at)
		if err != nil {
			slog.Error("publish release", "id", x.ID, "err", err)
			continue
		}
		if !ok {
			continue
		}
		x.ReleaseAt = 0
		ev := liveEvent{Type: "changed", Topic: "releases"}
		if x.Account != 0 {
			s.tellCardFollowers(ctx, x.Account, &x, 0)
			s.hub.publishAccount(x.Account, ev)
		} else {
			s.tellFollowers(ctx, &x, nil)
			s.hub.publish(x.Band, ev)
		}
	}
}
