package server

import (
	"context"
	"errors"
	"io"
	"os"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) videoClient(ctx context.Context, c store.FWConfig) (*fw.Client, fwSecret, error) {
	api, k, err := s.fwClient(c, "")
	if err == nil && s.fw.file != "" {
		facts, e := api.Facts(ctx)
		if e != nil {
			return nil, k, e
		}
		if facts.Tenant != k.Tenant || !facts.Verified {
			return nil, k, fw.Auth
		}
	}
	return api, k, err
}

// Resolve a verified receipt internally. A signed URL never leaves this
// process. stageMedia checks the actual bytes before any consumer sees them.
func (s *server) fwDownload(ctx context.Context, p store.MediaPlacement) (io.ReadCloser, error) {
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return nil, recstore.ErrUnavailable
	}
	id, err := s.st.FWOriginal(ctx, p.Key)
	if err != nil {
		return nil, recstore.ErrUnavailable
	}
	api, _, err := s.videoClient(ctx, c)
	if err != nil {
		return nil, err
	}
	return api.OriginalVideo(ctx, id, p.Size)
}

// Called from the connector's single lane when no poll or deletion is due.
// No inventory scan, no external traffic unless work is pending.
func (s *server) fwVideoTick(ctx context.Context, c store.FWConfig) {
	if !c.Ready() || s.mediaLocal() == nil {
		return
	}
	v, action, err := s.st.NextFWVideo(ctx)
	if err != nil || action == "" {
		return
	}
	switch action {
	case "encode":
		if s.jobs != nil && s.derives("mstream") {
			s.st.RequestFWCopy(ctx, v.Media)
			s.jobs.addMedia(v.Workspace, v.Media, "mstream")
		} else {
			s.st.RetryFWVideo(ctx, v.Media)
		}
		return
	case "upload":
		err = s.fwUpload(ctx, c, v)
	case "restore", "retire":
		err = s.fwRestore(ctx, v, action)
	case "prune":
		// A dual policy may have been in place for months. Reverify before
		// turning it into a sole copy, even if a past upload succeeded.
		var api *fw.Client
		api, _, err = s.videoClient(ctx, c)
		if err == nil {
			err = checkOriginal(ctx, api, v)
		}
		if err == nil {
			err = s.fwPrune(ctx, v)
		}
	}
	if err != nil {
		s.st.RetryFWVideo(ctx, v.Media)
		if errors.Is(err, fw.Auth) || errors.Is(err, fw.Rate) || errors.Is(err, fw.Network) {
			s.fwProblem(ctx, c, err)
		}
	}
}

func (s *server) fwUpload(ctx context.Context, c store.FWConfig, v store.FWVideo) error {
	original := v.Role == "original"
	name, ext := mStream(v.Media), "mp4"
	if original {
		name, ext = mOrig(v.Media, v.Ext), v.Ext
	}
	f, err := s.media.Open(name)
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	v.Size = info.Size()
	budget, err := s.st.LiveBudget(ctx, v.Workspace, v.Account)
	if err != nil {
		return err
	}
	if !budget.Video {
		return store.ErrBadChoice
	}
	if err = budget.Check(v.Size); err != nil {
		return err
	}
	if v.Digest, err = digest(f, v.Size); err != nil {
		return err
	}
	// Hold the connector lock through registration and the first policy
	// only. Administrators may pause or rotate during long file transfers.
	s.fw.mu.Lock()
	current, e := s.st.Frameworks(ctx)
	if e != nil || !current.Ready() || current.Rev != c.Rev {
		s.fw.mu.Unlock()
		return store.ErrStale
	}
	api, k, err := s.videoClient(ctx, c)
	if err != nil {
		s.fw.mu.Unlock()
		return err
	}
	v.Name = c.Prefix + "vod-" + fw.RandomID()
	u, err := api.BeginVideo(ctx, v.Name, ext, v.Size, original)
	if err != nil {
		s.fw.mu.Unlock()
		return err
	}
	v.Remote = u.ArtifactHash
	v.ID, err = s.st.ReserveFWVideo(ctx, c, v)
	if err == nil {
		origin := ""
		if s.rp != nil {
			origin = s.rp.Origin
		}
		err = api.Policy(ctx, fw.Object{ID: v.Remote, Name: v.Name, Kind: "vod"}, []string{k.Signing.Key.Kid}, origin)
	}
	s.fw.mu.Unlock()
	if err == nil {
		_, err = s.st.PendingFWVideo(ctx, v.ID)
	}
	if err == nil {
		err = api.UploadVideo(ctx, u, f, v.Size)
	}
	if err != nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		defer cancel()
		api.AbortVideo(cleanup, u.ID)
		if v.ID != 0 {
			v.State = "pending"
			s.st.FinishFW(cleanup, v.FWObject, "deleting", fwClass(err))
		}
	}
	return err
}

func checkOriginal(ctx context.Context, api *fw.Client, v store.FWVideo) error {
	body, err := api.OriginalVideo(ctx, v.Remote, v.Size)
	if err != nil {
		return err
	}
	defer body.Close()
	hash, err := digest(io.LimitReader(body, v.Size+1), v.Size)
	if err != nil || hash != v.Digest {
		return errChecksum
	}
	return nil
}

// A provider's READY is about playback. Only an independently checked
// retained original is allowed to become a storage receipt.
func (s *server) fwVideoReady(ctx context.Context, api *fw.Client, o store.FWObject, expiry int64) error {
	v, err := s.st.PendingFWVideo(ctx, o.ID)
	if err != nil {
		return err
	}
	if v.Role == "original" {
		if sum, e := checksum(ctx, s.mediaLocal(), mOrig(v.Media, v.Ext), v.Size); e != nil || sum != v.Digest {
			return errChecksum
		}
		if err = checkOriginal(ctx, api, v); err != nil {
			return err
		}
	}
	if expiry > 0 {
		v.Expires = expiry
	}
	if err = s.st.VerifyFWVideo(ctx, v, o.Bytes); err != nil {
		return err
	}
	if v.Policy == "frameworks" {
		_ = s.fwPrune(ctx, v)
	}
	return nil
}

func (s *server) fwPrune(ctx context.Context, v store.FWVideo) error {
	l := s.mediaLocal()
	name := mOrig(v.Media, v.Ext)
	if l == nil {
		return store.ErrBadChoice
	}
	if sum, err := checksum(ctx, l, name, v.Size); err != nil || sum != v.Digest {
		return errChecksum
	}
	err := s.st.UpdateFWVideo(ctx, v, "prune", func() error { return l.Delete(ctx, name) })
	if err == nil {
		s.expireVideoCopies(ctx)
	}
	return err
}

func (s *server) fwRestore(ctx context.Context, v store.FWVideo, action string) error {
	var install func() error
	if v.Role == "original" {
		p, err := s.st.MediaPlacement(ctx, v.Media)
		if err != nil || p.Key != v.Name || p.Target != store.FWTarget {
			return store.ErrStale
		}
		name := mOrig(v.Media, v.Ext)
		if sum, e := checksum(ctx, s.mediaLocal(), name, v.Size); e != nil || sum != v.Digest {
			tmp, e := s.stageMedia(ctx, p)
			if e != nil {
				return e
			}
			defer os.Remove(tmp)
			install = func() error { return installSynced(tmp, s.media.Path(name)) }
		}
	}
	if err := s.st.UpdateFWVideo(ctx, v, action, install); err != nil {
		return err
	}
	if action == "retire" && s.jobs != nil {
		s.jobs.placeMedia(v.Media)
	}
	return nil
}
