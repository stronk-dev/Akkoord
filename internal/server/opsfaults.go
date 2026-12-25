package server

// Module faults (DESIGN §6.4, *The server calls its admins*): a module that
// works in the background can fail with nobody looking. Some keep their own
// state, and opsConditions reads it there (mail_sent for the relay,
// fw_connector for Frameworks, the catalogue's dataset files, the machines'
// capacity reports, the sealed secrets for provider.key). The others have
// no state of their own, so the place that sees the failure records it here,
// and the place that sees it work again clears it:
//
//   - spotify_app: Spotify's token endpoint refused the app's client id or
//     secret (invalid_client);
//   - s3_down: the S3 bucket kept answering "temporarily unavailable" for a
//     transfer of originals;
//   - storage_full:s3: the bucket said it has no room (507).
//
// A fault is one row per key in server_settings ("ops_faults"), written
// only when it starts or ends, never per attempt, so a module that fails
// every minute writes once. It survives a restart: the same incident is
// never told twice. Each becomes one operator notice through SyncOps, once,
// until it is cleared.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sort"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

const keyOpsFaults = "ops_faults"

// opsFault is one module failure that holds now.
type opsFault struct {
	What  string `json:"what"`
	Label string `json:"label,omitempty"` // never an address, a secret or a provider's answer
	Since int64  `json:"since"`
}

// faultAfter: how long each fault must hold before the admins hear of it.
// A bucket that is away for a few minutes is no news; a refused secret is.
var faultAfter = map[string]time.Duration{
	"s3_down": 30 * time.Minute,
}

func (s *server) loadFaults(ctx context.Context) map[string]opsFault {
	if s.faultCache != nil {
		return s.faultCache
	}
	m := map[string]opsFault{}
	if raw := s.st.Setting(ctx, keyOpsFaults); raw != "" {
		json.Unmarshal([]byte(raw), &m)
	}
	s.faultCache = m
	return m
}

func (s *server) saveFaults(ctx context.Context, m map[string]opsFault) {
	b, _ := json.Marshal(m)
	if _, err := s.st.DB.ExecContext(ctx, `INSERT INTO server_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, keyOpsFaults, string(b)); err != nil {
		slog.Error("operator notices: saving a module fault", "err", err)
	}
}

// faultSet records that a module fails (key, e.g. "s3_down"). Nothing is
// written while the same fault already holds.
func (s *server) faultSet(key, what, label string) {
	ctx := contextBG()
	s.faultMu.Lock()
	m := s.loadFaults(ctx)
	if _, ok := m[key]; ok {
		s.faultMu.Unlock()
		return
	}
	m[key] = opsFault{What: what, Label: label, Since: s.now().Unix()}
	s.saveFaults(ctx, m)
	s.faultMu.Unlock()
	slog.Warn("module failing", "what", what, "label", label)
	s.opsKick()
}

// faultClear records that the module works again.
func (s *server) faultClear(key string) {
	ctx := contextBG()
	s.faultMu.Lock()
	m := s.loadFaults(ctx)
	if _, ok := m[key]; !ok {
		s.faultMu.Unlock()
		return
	}
	delete(m, key)
	s.saveFaults(ctx, m)
	s.faultMu.Unlock()
	slog.Info("module works again", "key", key)
	s.opsKick()
}

// faultHolds: the fault is recorded now.
func (s *server) faultHolds(key string) bool {
	s.faultMu.Lock()
	defer s.faultMu.Unlock()
	_, ok := s.loadFaults(contextBG())[key]
	return ok
}

// faultConditions: the recorded faults as operator conditions. SyncOps
// starts each one's clock when it first sees it (ops_conditions, kept
// across a restart), which is when the fault was recorded.
func (s *server) faultConditions(ctx context.Context) []store.OpsCondition {
	s.faultMu.Lock()
	m := s.loadFaults(ctx)
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var out []store.OpsCondition
	for _, k := range keys {
		f := m[k]
		out = append(out, store.OpsCondition{Key: k, What: f.What, Label: f.Label, After: faultAfter[f.What]})
	}
	s.faultMu.Unlock()
	return out
}

// noteStorage records what a transfer of originals to the S3 bucket showed
// (OPR-5): unreachable, full, or working. A machine that holds recordings
// has its own conditions (offline, a full store), so only S3 is noted.
func (s *server) noteStorage(err error) {
	if s.classHolder("recordings") != "" {
		return
	}
	switch {
	case err == nil:
		s.faultClear("s3_down")
		s.faultClear("storage_full:s3")
	case errors.Is(err, recstore.ErrFull):
		s.faultSet("storage_full:s3", "storage_full", "S3")
	case errors.Is(err, recstore.ErrUnavailable), errors.Is(err, context.DeadlineExceeded):
		s.faultSet("s3_down", "s3_down", "")
	}
}
