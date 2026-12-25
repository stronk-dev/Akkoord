package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/frameworks/fwfake"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The file token is pinned to the operator's endpoint. A browser cannot
// redirect it, even when it belongs to a signed-in administrator.
type fwLink struct {
	publicRate     attempts
	mu             sync.Mutex
	broadcast      sync.Mutex
	endpoint, file string
	transport      http.RoundTripper
}

func WithFrameworks(endpoint, file string, fake bool) (Option, error) {
	if fake {
		if file != "" || endpoint != "" {
			return nil, fw.Invalid
		}
		return func(s *server) {
			f := fwfake.New()
			f.AutoSignal = true
			s.fw.transport = f
			s.fw.endpoint = fwfake.Endpoint
		}, nil
	}
	if file != "" && endpoint == "" {
		return nil, fw.Invalid
	}
	if endpoint != "" {
		if _, err := fw.New(endpoint, "check", nil); err != nil {
			return nil, fw.Invalid
		}
	}
	return func(s *server) { s.fw.endpoint = endpoint; s.fw.file = file }, nil
}

type fwSecret struct {
	Token, Tenant string
	Signing       fw.Signing
}

func (s *server) fwClient(c store.FWConfig, token string) (*fw.Client, fwSecret, error) {
	var k fwSecret
	if len(c.Secret) > 0 {
		b, err := s.box.Open(c.Secret, "frameworks:"+c.Endpoint+":"+c.Prefix)
		if err != nil || json.Unmarshal(b, &k) != nil {
			return nil, k, fw.Auth
		}
	}
	if s.fw.endpoint != "" && s.fw.endpoint != c.Endpoint {
		return nil, k, fw.Invalid
	}
	if s.fw.file != "" {
		b, err := os.ReadFile(s.fw.file)
		if err != nil {
			return nil, k, fw.Auth
		}
		token = strings.TrimSpace(string(b))
		k.Token = ""
	} else if token != "" {
		k.Token = token
	} else {
		token = k.Token
	}
	api, err := fw.New(c.Endpoint, token, s.fw.transport)
	return api, k, err
}

func (s *server) fwSave(ctx context.Context, c store.FWConfig, k fwSecret, a store.Actor, action string) error {
	b, err := json.Marshal(k)
	if err != nil {
		return fw.Invalid
	}
	c.Secret, err = s.box.Seal(b, "frameworks:"+c.Endpoint+":"+c.Prefix)
	if err != nil {
		return fw.Invalid
	}
	return s.st.SaveFrameworks(ctx, c, a, action)
}
func fwClass(err error) string {
	for _, e := range []error{fw.Network, fw.Auth, fw.Rate, fw.Missing, fw.Invalid, fw.Unverified} {
		if errors.Is(err, e) {
			return e.Error()
		}
	}
	return "failed"
}

func (s *server) fwProblem(ctx context.Context, c store.FWConfig, err error) {
	c.Issue = fwClass(err)
	c.Failures++
	if errors.Is(err, fw.Auth) || errors.Is(err, fw.Unverified) {
		c.Verified = false
		c.Failures = max(c.Failures, 3)
	}
	c.Checked = time.Now().Unix()
	s.st.SaveFrameworks(ctx, c, store.CLI, "")
	if c.Failures >= 3 {
		s.opsKick() // the admins hear of it now, not at the next sweep (opsnotices.go)
	}
}

func (s *server) fwView(w http.ResponseWriter, r *http.Request) {
	c, err := s.st.Frameworks(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	usage, err := s.st.FWUsage(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	var rules, overrides bool
	var bytes int64
	if err := s.st.DB.QueryRowContext(r.Context(), `SELECT
 EXISTS(SELECT 1 FROM video_policies WHERE workspace_id=0 AND (policy LIKE 'frameworks%' OR delivery)),
 EXISTS(SELECT 1 FROM video_policies WHERE workspace_id!=0 AND (policy LIKE 'frameworks%' OR delivery)),
 coalesce((SELECT sum(size) FROM media_copies WHERE target='frameworks'),0)`).Scan(&rules, &overrides, &bytes); err != nil {
		serverErr(w, err)
		return
	}
	var lost []store.FWLost
	if c.Endpoint != "" && (c.Failures >= 3 || c.Disconnecting && c.Issue != "") {
		if lost, err = s.st.FWLostVideo(r.Context()); err != nil {
			serverErr(w, err)
			return
		}
		for i := range lost {
			if lost[i].Band == 0 && lost[i].Name == "" {
				lost[i].Name = "#" + strconv.FormatInt(lost[i].Owner, 10)
			}
		}
	}
	if c.Endpoint == "" {
		c.Endpoint = s.fw.endpoint
	}
	writeJSON(w, 200, struct {
		store.FWConfig
		Fixed      bool            `json:"fixed"`
		File       bool            `json:"file"`
		Ready      bool            `json:"ready"`
		Connected  bool            `json:"connected"`
		VideoRule  bool            `json:"video_rule"`
		VideoBands bool            `json:"video_bands"`
		VideoBytes int64           `json:"video_bytes"`
		Usage      []store.FWUsage `json:"usage"`
		// KeyLost: the token and signing key are stored, but provider.key
		// no longer opens them (providerkey.go): connect again.
		KeyLost bool `json:"key_lost,omitempty"`
		// Lost: while Frameworks does not answer, what giving up would
		// lose, per band and per musician (fwgone.go). Counts, no titles.
		Lost []store.FWLost `json:"lost,omitempty"`
	}{c, s.fw.endpoint != "", s.fw.file != "", c.Ready(), len(c.Secret) > 0, rules, overrides, bytes, usage, slices.Contains(s.providerKeyLoss(r.Context()), "frameworks"), lost})
}
func (s *server) adminFrameworks(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" {
		s.fwView(w, r)
		return
	}
	var p struct {
		Rev                     int64
		Action, Token, Endpoint string
		Confirm                 bool
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if !readJSON(w, r, &p) {
		return
	}
	s.fw.mu.Lock()
	defer s.fw.mu.Unlock()
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	ctx := r.Context()
	c, err := s.st.Frameworks(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	if c.Rev != p.Rev {
		writeErr(w, 409, "stale")
		return
	}
	if c.Disconnecting && p.Action != "check" && p.Action != "giveup" {
		writeErr(w, 409, "disconnecting")
		return
	}
	a := s.actor(r)
	switch p.Action {
	case "off":
		err = s.st.SetFrameworks(ctx, a, false)
	case "connect", "check", "rotate", "on":
		if p.Action == "connect" {
			endpoint := strings.TrimSpace(p.Endpoint)
			if endpoint == "" {
				endpoint = s.fw.endpoint
			}
			if endpoint == "" || c.Endpoint != "" && endpoint != c.Endpoint {
				writeErr(w, 400, "endpoint")
				return
			}
			c.Endpoint = endpoint
			if c.Prefix == "" {
				c.Prefix = "ak-" + fw.RandomID() + "-"
			}
		} else if c.Endpoint == "" || p.Token != "" {
			writeErr(w, 400, "invalid")
			return
		}
		if c.Disconnecting {
			s.fwView(w, r)
			return
		}
		err = s.fwCheck(ctx, c, strings.TrimSpace(p.Token), p.Action, a)
		if err != nil && p.Action == "check" {
			s.fwProblem(ctx, c, err)
		}
	case "disconnect":
		if !p.Confirm || c.Endpoint == "" {
			writeErr(w, 400, "confirmation")
			return
		}
		err = s.fwDisconnect(ctx, c, a)
	case "giveup":
		if !p.Confirm || c.Endpoint == "" {
			writeErr(w, 400, "confirmation")
			return
		}
		err = s.fwGiveUp(ctx, c, a)
		if errors.Is(err, errFWReachable) {
			writeErr(w, 409, "reachable")
			return
		}
	default:
		writeErr(w, 400, "invalid")
		return
	}
	if err != nil {
		if errors.Is(err, store.ErrStale) {
			writeErr(w, 409, "stale")
			return
		}
		if errors.Is(err, store.ErrBadChoice) {
			writeErr(w, 409, "only_copy")
			return
		}
		writeErr(w, 400, fwClass(err))
		return
	}
	s.adminViewChanged()
	s.fwView(w, r)
}

// A manual inventory includes forgotten uploads with our random
// prefix. Never import or act on objects found by a partial name match.
func (s *server) fwInventory(ctx context.Context, c *store.FWConfig, api *fw.Client) ([]store.FWObject, error) {
	all, err := api.Inventory(ctx, c.Prefix)
	if err != nil {
		return nil, err
	}
	local, err := s.st.FWObjects(ctx, false)
	if err != nil {
		return nil, err
	}
	known := map[string]bool{}
	for _, o := range local {
		known[o.Kind+":"+o.Remote] = true
	}
	c.Orphans, c.OrphanBytes = 0, 0
	var inventory []store.FWObject
	for _, o := range all {
		if !known[o.Kind+":"+o.ID] {
			c.Orphans++
			c.OrphanBytes += o.Bytes
		}
		inventory = append(inventory, store.FWObject{Kind: o.Kind, Name: o.Name, Remote: o.ID, Bytes: o.Bytes})
	}
	return inventory, nil
}

func (s *server) fwCheck(ctx context.Context, c store.FWConfig, token, action string, a store.Actor) (err error) {
	api, k, err := s.fwClient(c, token)
	if err != nil {
		return err
	}
	facts, err := api.Facts(ctx)
	if err != nil {
		return err
	}
	if k.Tenant != "" && k.Tenant != facts.Tenant {
		return fw.Auth
	}
	k.Tenant = facts.Tenant
	c.Verified, c.Tier, c.Checked = facts.Verified, facts.Tier, time.Now().Unix()
	c.VideoDays, c.DVRDays = facts.VideoDays, facts.RecordingDays
	c.Issue, c.Failures = "", 0
	if !facts.Verified {
		c.On = false
		c.Issue = "unverified"
		return s.fwSave(ctx, c, k, a, action)
	}
	keys, err := api.Keys(ctx)
	if err != nil {
		return err
	}
	if action == "check" {
		if _, err := s.fwInventory(ctx, &c, api); err != nil {
			return err
		}
	}
	found := false
	for _, key := range keys {
		if key.ID == k.Signing.Key.ID && key.Kid == k.Signing.Key.Kid && key.Status == "ACTIVE" {
			found = true
		}
	}
	if !found && k.Signing.Key.ID != "" && action != "rotate" {
		c.Issue = "key"
		c.On = false
		return s.fwSave(ctx, c, k, a, action)
	}
	if action == "connect" || action == "on" {
		c.On = true
	}
	// Set tenant defaults only on initial connection, and never shorten
	// an existing retention period. Changes are stated before connecting.
	if k.Signing.Key.ID == "" {
		for _, t := range []struct {
			kind    string
			current *int
		}{{"VOD", &c.VideoDays}, {"DVR", &c.DVRDays}} {
			if *t.current == 0 || *t.current == facts.Cap {
				continue
			}
			if err = api.Retention(ctx, t.kind, facts.Cap); err != nil {
				return err
			}
			*t.current = facts.Cap
		}
	}
	var created string
	defer func() {
		if created != "" {
			// A cancelled or stale save must not abandon an active signing key.
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()
			api.Revoke(cleanup, created)
		}
	}()
	if !found || action == "rotate" {
		newKey, err := api.Create(ctx, c.Prefix+"key-"+fw.RandomID())
		if err != nil {
			return err
		}
		created = newKey.Key.ID
		// Keep the old key usable until the new one is safely on disk.
		if k.Signing.Key.ID != "" {
			objects, err := s.st.FWObjects(ctx, false)
			if err != nil {
				return err
			}
			origin := ""
			if s.rp != nil {
				origin = s.rp.Origin
			}
			var next time.Time
			for _, o := range objects {
				if o.State == "deleting" || o.State == "failed" {
					continue
				}
				if wait := time.Until(next); wait > 0 {
					select {
					case <-ctx.Done():
						return ctx.Err()
					case <-time.After(wait):
					}
				}
				next = time.Now().Add(time.Second)
				kids := []string{newKey.Key.Kid}
				if found {
					kids = append(kids, k.Signing.Key.Kid)
				}
				if err = api.Policy(ctx, fwObject(o), kids, origin); err != nil && err != fw.Missing {
					return err
				}
			}
		}
		k.Signing = newKey
		c.Rotated = time.Now().Unix()
	}
	if err = s.fwSave(ctx, c, k, a, action); err != nil {
		return err
	}
	created = ""
	for _, key := range keys {
		if key.ID != k.Signing.Key.ID && strings.HasPrefix(key.Name, c.Prefix+"key-") {
			if err = api.Revoke(ctx, key.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

func fwObject(o store.FWObject) fw.Object {
	return fw.Object{ID: o.Remote, Name: o.Audience(), Kind: o.Kind, Bytes: o.Bytes, Seconds: o.Seconds}
}
func (s *server) fwDisconnect(ctx context.Context, c store.FWConfig, a store.Actor) error {
	api, k, err := s.fwClient(c, "")
	if err != nil {
		return err
	}
	facts, err := api.Facts(ctx)
	if err != nil {
		return err
	}
	if facts.Tenant != k.Tenant {
		return fw.Auth
	}
	previous, priorBytes := c.Orphans, c.OrphanBytes
	inventory, err := s.fwInventory(ctx, &c, api)
	if err != nil {
		return err
	}
	if !c.Disconnecting && (c.Orphans > previous || c.OrphanBytes > priorBytes) {
		if err := s.st.SaveFrameworks(ctx, c, a, "check"); err != nil {
			return err
		}
		return store.ErrStale
	}
	if !c.Disconnecting || len(inventory) > 0 {
		if err = s.st.DisconnectFW(ctx, c, a, inventory); err != nil {
			return err
		}
		c.Rev++
	}
	remaining, err := s.st.FWObjects(ctx, false)
	if err != nil || len(remaining) > 0 {
		return err
	}
	keys, err := api.Keys(ctx)
	if err != nil {
		return err
	}
	for _, key := range keys {
		if strings.HasPrefix(key.Name, c.Prefix+"key-") {
			if err = api.Revoke(ctx, key.ID); err != nil {
				return err
			}
		}
	}
	return s.st.SaveFrameworks(ctx, store.FWConfig{Rev: c.Rev}, store.CLI, "disconnected")
}

// The recording runner owns derivative jobs that disappear when their
// source is deleted. This server-only lane must outlive the source.
// It performs at most one poll or deletion per second, including retries.
func (s *server) startFrameworks() {
	s.startBroadcasts()
	s.startArchives()
	s.startSessionAudio()
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		ctx := s.jobs.ctx
		t := time.NewTicker(time.Second)
		defer t.Stop()
		for i := 0; ; i++ {
			if i%60 == 0 {
				s.st.PurgeFW(ctx)
				_ = s.st.ReleaseKijkHolds(ctx)
			}
			s.fwTick(ctx)
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()
}
func (s *server) fwTick(ctx context.Context) {
	if !s.fw.mu.TryLock() {
		return
	}
	defer s.fw.mu.Unlock()
	c, err := s.st.Frameworks(ctx)
	if err != nil || (!c.On && !c.Disconnecting) {
		return
	}
	if c.Failures >= 3 {
		if time.Now().Unix()-c.Checked < s.fwRecheckAfter(ctx, c) {
			return
		}
		if c.Disconnecting {
			c.Failures = 0
		} else {
			if err = s.fwCheck(ctx, c, "", "", store.CLI); err != nil {
				s.fwProblem(ctx, c, err)
			}
			return
		}
	}
	if c.Ready() && s.revokeAudience(ctx, c) {
		return
	}
	jobs, err := s.st.FWObjects(ctx, true)
	if err != nil {
		return
	}
	if len(jobs) == 0 {
		if !c.Disconnecting {
			s.fw.mu.Unlock()
			s.fwVideoTick(ctx, c)
			s.fw.mu.Lock()
		}
		if c.Disconnecting {
			remaining, err := s.st.FWObjects(ctx, false)
			if err == nil && len(remaining) == 0 {
				if err = s.fwDisconnect(ctx, c, store.CLI); err != nil {
					s.fwProblem(ctx, c, err)
				}
			}
		}
		return
	}
	o := jobs[0]
	if o.Kind == "stream" && o.State == "pending" {
		// The setup path binds a protected stream before releasing this lock.
		if !s.fw.broadcast.TryLock() {
			return
		}
		defer s.fw.broadcast.Unlock()
	}
	api, key, err := s.fwClient(c, "")
	if err == nil && s.fw.file != "" {
		facts, e := api.Facts(ctx)
		if e != nil {
			err = e
		} else if facts.Tenant != key.Tenant {
			err = fw.Auth
		}
	}
	state, issue := o.State, ""
	if err == nil {
		remote := fwObject(o)
		if !strings.HasPrefix(o.Name, c.Prefix) || c.Prefix == "" {
			err = fw.Invalid
		} else if o.State == "deleting" {
			err = api.Delete(ctx, remote)
			if err == nil {
				state = "gone"
			}
		} else {
			var got string
			got, err = api.Poll(ctx, &remote)
			if err == nil {
				state = got
				o.Bytes, o.Seconds = remote.Bytes, remote.Seconds
				if o.VideoRole != "" {
					if state == "ready" {
						s.fw.mu.Unlock()
						err = s.fwVideoReady(ctx, api, o, remote.Expires)
						s.fw.mu.Lock()
						if err == nil {
							return
						}
						state = "pending"
					}
					if state == "failed" || errors.Is(err, store.ErrStale) || errors.Is(err, errChecksum) || errors.Is(err, fw.Invalid) || errors.Is(err, fw.Missing) || (o.Attempts > 40 && state == "pending") {
						state = "deleting"
						err = nil
						s.st.RetryFWVideo(ctx, o.Media)
					}
				}
			}
		}
	}
	if errors.Is(err, fw.Missing) {
		state = "gone"
		err = nil
	}
	if err != nil {
		issue = fwClass(err)
		s.fwProblem(ctx, c, err)
	} else if c.Failures > 0 {
		c.Failures = 0
		c.Issue = ""
		s.st.SaveFrameworks(ctx, c, store.CLI, "")
		s.opsKick()
	}
	s.st.FinishFW(ctx, o, state, issue)
}

// fwRecheckAfter: seconds between checks of a connector that failed. Every
// minute while something waits at Frameworks (an upload, a deletion, a
// stream); with nothing pending (rule 5: poll only while something is
// pending) the wait doubles with each failure, up to six hours. Controleren
// in Beheer checks at once.
func (s *server) fwRecheckAfter(ctx context.Context, c store.FWConfig) int64 {
	if c.Disconnecting {
		return 60
	}
	if jobs, err := s.st.FWObjects(ctx, true); err != nil || len(jobs) > 0 {
		return 60
	}
	var live bool
	if err := s.st.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM live_streams WHERE state<>'ended')`).Scan(&live); err != nil || live {
		return 60 // viewers are told it is tried every minute (watch.down)
	}
	wait := int64(60)
	for i := 3; i < c.Failures && wait < 6*3600; i++ {
		wait *= 2
	}
	return min(wait, 6*3600)
}
