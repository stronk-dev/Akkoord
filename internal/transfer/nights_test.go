package transfer

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"testing"
)

// S96 B2: a band's nights travel. The losse opname of the gig's day is
// exported with the afspraak it was added to (or none, after Loshalen), and
// imported with that grouping. A bundle from before nights (no loose
// entries) is grouped as the nights migration grouped existing data: shared
// band audio on a day whose only afspraak is confirmed joins it.
func TestNightsTravel(t *testing.T) {
	ctx := t.Context()
	src := newSource(t)
	st, ws := src.st, src.ws
	var gig, by int64
	check(t, st.DB.QueryRow(`SELECT id, created_by FROM events WHERE workspace_id=? AND day='2026-01-03'`, ws).Scan(&gig, &by))
	// The gig is the day's only confirmed afspraak: the loose night joins it.
	loose, err := st.LooseNight(ctx, ws, "2026-01-03", "avond", by)
	check(t, err)
	_, err = st.DB.Exec(`UPDATE recordings SET night_id=? WHERE workspace_id=? AND day='2026-01-03' AND event_id IS NULL AND kind='session'`, loose, ws)
	check(t, err)
	_, err = st.DB.Exec(`UPDATE media SET night_id=? WHERE workspace_id=? AND day='2026-01-03' AND event_id=0`, loose, ws)
	check(t, err)

	looseEntry := func(m manifest) (night, bool) {
		for _, n := range m.Nights {
			if n.Loose && n.Day == "2026-01-03" && n.Part == "avond" {
				return n, true
			}
		}
		return night{}, false
	}
	// imported reads the target: the losse opname's night and the afspraak
	// its home belongs to (0: not added to any).
	imported := func(bundle []byte, digest string) (int64, int64) {
		t.Helper()
		target, tst := instance(t)
		check(t, tst.DB.Close())
		rep := importBundle(t, target, bundle, digest, "")
		conn := openDB(t, target)
		var night, home int64
		check(t, conn.QueryRow(`SELECT coalesce(min(r.night_id),0), coalesce(max(h.event_id),0) FROM recordings r JOIN nights n ON n.id=r.night_id LEFT JOIN nights h ON h.id=n.merged_into
			WHERE r.workspace_id=? AND r.day='2026-01-03' AND r.event_id IS NULL AND r.kind='session'`, rep.Workspace).Scan(&night, &home))
		var missing int
		check(t, conn.QueryRow(`SELECT count(*) FROM recordings WHERE workspace_id=? AND kind='session' AND night_id IS NULL`, rep.Workspace).Scan(&missing))
		if night == 0 || missing != 0 {
			t.Fatalf("imported recordings without a night (%d)", missing)
		}
		var gigThere int64
		check(t, conn.QueryRow(`SELECT id FROM events WHERE workspace_id=? AND day='2026-01-03'`, rep.Workspace).Scan(&gigThere))
		if home != 0 && home != gigThere {
			t.Fatalf("added to afspraak %d, the gig is %d", home, gigThere)
		}
		return night, home
	}

	bundle, digest, _ := exportBand(t, src.root, ws, "")
	m, _, files := unzip(t, bundle)
	if n, ok := looseEntry(m); !ok || n.Merged == 0 {
		t.Fatalf("losse opname added to the gig not exported: %+v", m.Nights)
	}
	if _, home := imported(bundle, digest); home == 0 {
		t.Error("imported losse opname lost its afspraak")
	}

	// Loshalen in the source: exported and imported as loose.
	_, err = st.DB.Exec(`UPDATE nights SET merged_into=NULL, rev=rev+1 WHERE id=?`, loose)
	check(t, err)
	bundle, digest, _ = exportBand(t, src.root, ws, "")
	m, _, files = unzip(t, bundle)
	if n, ok := looseEntry(m); !ok || n.Merged != 0 {
		t.Fatalf("losse opname after Loshalen: %+v", n)
	}
	if _, home := imported(bundle, digest); home != 0 {
		t.Error("a losse opname taken loose was added to the gig on import")
	}

	// The same band exported before nights: no loose entries.
	var old []night
	for _, n := range m.Nights {
		if n.Loose && !n.Aanhang && n.Cover == 0 && !n.Archived {
			continue
		}
		n.Loose, n.Merged = false, 0
		old = append(old, n)
	}
	m.Nights = old
	raw, err := json.Marshal(m)
	check(t, err)
	files["manifest.json"] = raw
	if _, home := imported(archive(t, files), fmt.Sprintf("%x", sha256.Sum256(raw))); home == 0 {
		t.Error("an export from before nights lost today's grouping on import")
	}
}
