package server

// Logboek van de server (A2 OPR-14). The operator without a shell (R19) and
// a second admin (R21) read the server's recent warnings and errors in
// Beheer → Bewaken → Problemen, below the members' reports, so the request
// id a member's report carries (requestID) finds its log line without
// journalctl or docker compose logs. The full log stays where it always was
// (stderr: the journal or `docker compose logs akkoord`); this is a copy in
// memory of the last warnings and errors since the start, never written to
// disk or the database, gone at a restart. The last unclean stop
// (internal/laststop) is kept in server_settings and shown with it.
//
//	GET /api/admin/serverlog   {entries: newest first, container, last_stop, started}

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/laststop"
)

// LogEntry is one warning or error as Beheer shows it.
type LogEntry struct {
	At      int64  `json:"at"` // unix ms
	Level   string `json:"level"`
	Msg     string `json:"msg"`
	Attrs   string `json:"attrs,omitempty"`   // key=value pairs, each value clipped
	Request string `json:"request,omitempty"` // the request id, when the line has one
}

const logKeep = 200

type logRing struct {
	mu      sync.Mutex
	entries []LogEntry // oldest first, at most logKeep
}

func (l *logRing) add(e LogEntry) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.entries) == logKeep {
		copy(l.entries, l.entries[1:])
		l.entries = l.entries[:logKeep-1]
	}
	l.entries = append(l.entries, e)
}

// newest returns the entries, newest first.
func (l *logRing) newest() []LogEntry {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]LogEntry, len(l.entries))
	for i, e := range l.entries {
		out[len(out)-1-i] = e
	}
	return out
}

// serverLog is the process's ring: one log per process, like stderr.
var serverLog = &logRing{}

// LogHandler wraps the server's log handler: every record still goes to
// next; warnings and errors are also kept for Beheer.
func LogHandler(next slog.Handler) slog.Handler {
	return &ringHandler{next: next, ring: serverLog}
}

type ringHandler struct {
	next   slog.Handler
	ring   *logRing
	attrs  []slog.Attr
	groups []string
}

func (h *ringHandler) Enabled(ctx context.Context, l slog.Level) bool {
	return l >= slog.LevelWarn || h.next.Enabled(ctx, l)
}

func (h *ringHandler) Handle(ctx context.Context, r slog.Record) error {
	if r.Level >= slog.LevelWarn {
		e := LogEntry{At: r.Time.UnixMilli(), Level: r.Level.String(), Msg: clipLog(r.Message, 200)}
		var b strings.Builder
		prefix := strings.Join(h.groups, ".")
		put := func(a slog.Attr, grouped bool) {
			a.Value = a.Value.Resolve()
			key := a.Key
			if grouped && prefix != "" {
				key = prefix + "." + key
			}
			if key == "request" {
				e.Request = a.Value.String()
			}
			if b.Len() > 600 {
				return
			}
			if b.Len() > 0 {
				b.WriteByte(' ')
			}
			b.WriteString(key)
			b.WriteByte('=')
			b.WriteString(clipLog(a.Value.String(), 160))
		}
		for _, a := range h.attrs {
			put(a, false) // keyed with their groups by WithAttrs
		}
		r.Attrs(func(a slog.Attr) bool { put(a, true); return true })
		e.Attrs = b.String()
		h.ring.add(e)
	}
	if !h.next.Enabled(ctx, r.Level) {
		return nil
	}
	return h.next.Handle(ctx, r)
}

func (h *ringHandler) WithAttrs(as []slog.Attr) slog.Handler {
	c := *h
	c.next = h.next.WithAttrs(as)
	c.attrs = append([]slog.Attr{}, h.attrs...)
	prefix := strings.Join(h.groups, ".")
	for _, a := range as {
		if prefix != "" {
			a.Key = prefix + "." + a.Key
		}
		c.attrs = append(c.attrs, a)
	}
	return &c
}

func (h *ringHandler) WithGroup(name string) slog.Handler {
	c := *h
	c.next = h.next.WithGroup(name)
	c.groups = append(append([]string{}, h.groups...), name)
	return &c
}

func clipLog(s string, n int) string {
	s = strings.ToValidUTF8(strings.Map(func(r rune) rune {
		if r == '\n' || r == '\r' || r == '\t' {
			return ' '
		}
		return r
	}, s), "?")
	if utf8.RuneCountInString(s) > n {
		return string([]rune(s)[:n]) + "…"
	}
	return s
}

// ---------- request ids ----------

// requestHeader carries the id on every answer; a failed answer's JSON
// carries it too (serverErr), and so does the log line, so a member's error
// (Probleem melden keeps it) and the server's log meet.
const requestHeader = "X-Akkoord-Request"

// requestLetters: no digits, so the client's redaction of numbers in an
// error line (datarights.ts redactedError) keeps the id whole.
const requestLetters = "abcdefghijkmnpqrstuvwxyz"

func newRequestID() string {
	var b [8]byte
	rand.Read(b[:])
	for i := range b {
		b[i] = requestLetters[int(b[i])%len(requestLetters)]
	}
	return string(b[:])
}

// inflight maps a request id to its request while it is served, so
// serverErr, which has only the writer, can name the route (the mux
// pattern, never the path: a path may hold a link's secret).
var inflight sync.Map

// traced serves r with a request id.
func traced(next http.Handler, w http.ResponseWriter, r *http.Request) {
	id := newRequestID()
	w.Header().Set(requestHeader, id)
	inflight.Store(id, r)
	defer inflight.Delete(id)
	next.ServeHTTP(w, r)
}

// requestRoute names the route of the request with this id: "GET
// /api/songs/{id}", or the method alone before routing.
func requestRoute(id string) string {
	v, ok := inflight.Load(id)
	if !ok {
		return ""
	}
	r := v.(*http.Request)
	if r.Pattern != "" {
		return r.Pattern
	}
	return r.Method
}

// ---------- the last unclean stop ----------

const lastStopKey = "last_unclean_stop"

// WithLastStop records the previous run's unclean stop (internal/laststop),
// so Beheer shows it until the next one replaces it.
func WithLastStop(prev *laststop.Stop) Option {
	return func(s *server) {
		if prev == nil {
			return
		}
		b, _ := json.Marshal(prev)
		if err := s.st.SetLastStop(context.Background(), string(b)); err != nil {
			slog.Error("last unclean stop not recorded", "err", err)
		}
		why := prev.Crash
		if why == "" {
			why = "killed, power loss or out of memory"
		}
		slog.Warn("the previous run did not stop cleanly", "last_seen", time.Unix(prev.At, 0).UTC().Format(time.RFC3339), "why", why)
	}
}

func (s *server) lastStop(ctx context.Context) *laststop.Stop {
	v := s.st.Setting(ctx, lastStopKey)
	if v == "" {
		return nil
	}
	var st laststop.Stop
	if json.Unmarshal([]byte(v), &st) != nil || st.At == 0 {
		return nil
	}
	return &st
}

func (s *server) adminServerLog(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"entries":   serverLog.newest(),
		"container": inContainer(),
		"last_stop": s.lastStop(r.Context()),
		"started":   started.Unix(),
		"keep":      logKeep,
	})
}
