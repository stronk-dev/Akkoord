package server

import (
	"context"
	"errors"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Large VOD transfers must not hold up the live signal and permission checks.
// Connector changes take both locks. Never wait for the transfer lock here.
func (s *server) startBroadcasts() {
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		ctx := s.jobs.ctx
		t := time.NewTicker(time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				s.broadcastTick(ctx)
			}
		}
	}()
}

func (s *server) broadcastTick(ctx context.Context) {
	if !s.fw.broadcast.TryLock() {
		return
	}
	defer s.fw.broadcast.Unlock()
	b, err := s.st.NextBroadcast(ctx)
	if err != nil {
		return
	}
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return
	}
	s.pollBroadcast(ctx, c, b)
}

func (s *server) pollBroadcast(ctx context.Context, c store.FWConfig, b store.LiveStream) {
	if b.Object.ID == 0 {
		_ = s.st.TransitionBroadcast(ctx, b, "ended")
		return
	}
	if b.State != "stopping" {
		now := time.Now().Unix()
		expired := b.State == "preview" && now-b.Created >= 900 || b.State == "starting" && now-b.Started >= 900 || b.State == "interrupted" && now-b.Seen >= 7200
		if expired || s.recheckBroadcast(ctx, c, b) != nil {
			if s.st.TransitionBroadcast(ctx, b, "stopping") != nil {
				return
			}
			b.Stopped = now
			b.State = "stopping"
		}
	}
	if b.State == "preview" {
		_ = s.st.TransitionBroadcast(ctx, b, b.State)
		return
	}
	api, k, err := s.broadcastClient(ctx, c)
	next := b.State
	if err == nil && b.State == "stopping" {
		fixed := b.Encoder && b.Event == 0
		err = api.EndPublisher(ctx, b.Object.Remote, fixed)
		if err == nil && fixed {
			// Invalidate outstanding passes before allowing the encoder to
			// prepare the next show with its familiar ingest key.
			o := b.Object
			o.Name = c.Prefix + "stream-" + fw.RandomID()
			if err = s.streamPolicy(ctx, api, k, o); err == nil {
				b.Object = o
			}
		}
		next = "ended"
	} else if err == nil {
		var signal bool
		signal, err = api.BroadcastState(ctx, b.Object.Remote)
		if signal {
			next = "live"
		} else if b.State == "live" {
			next = "interrupted"
		}
	}
	if err == nil && b.Record && b.Started != 0 {
		err = s.collectBroadcastParts(ctx, c, api, k, b)
	}
	if errors.Is(err, fw.Missing) {
		_ = s.st.FinishFW(ctx, b.Object, "gone", "")
		return
	}
	if err != nil {
		s.fwProblem(ctx, c, err)
		next = b.State
		if next == "live" {
			next = "interrupted"
		}
	} else if c.Failures > 0 {
		c.Failures = 0
		c.Issue = ""
		_ = s.st.SaveFrameworks(ctx, c, store.CLI, "")
	}
	_ = s.st.TransitionBroadcast(ctx, b, next)
}

func (s *server) collectBroadcastParts(ctx context.Context, c store.FWConfig, api *fw.Client, k fwSecret, b store.LiveStream) error {
	parts, err := api.BroadcastRecordings(ctx, b.Object.Remote)
	if err != nil {
		return err
	}
	for _, part := range parts {
		if part.CreatedAt.IsZero() || part.CreatedAt.Unix() < b.Started || b.Stopped > 0 && part.CreatedAt.Unix() > b.Stopped || part.SizeBytes < 0 {
			continue
		}
		id, err := s.st.KnownRecording(ctx, part.DeleteID)
		if err != nil {
			return err
		}
		if id != 0 && id != b.ID {
			continue
		}
		o := store.FWObject{Kind: "dvr", Remote: part.DeleteID, Bytes: int64(part.SizeBytes)}
		if id == 0 {
			o.Name = c.Prefix + "dvr-" + fw.RandomID()
			if err = s.streamPolicy(ctx, api, k, o); err != nil {
				if errors.Is(err, fw.Missing) {
					continue
				}
				return err
			}
		}
		if err = s.st.AttachRecording(ctx, b, o, part.PlaybackID, part.CreatedAt.Unix()); err != nil {
			return err
		}
	}
	return nil
}
