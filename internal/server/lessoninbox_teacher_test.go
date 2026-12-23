package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The teacher's side of pupil takes (S98 P5): Ingeleverd names the
// assignment and whether the teacher replied; the take page gets the
// pupil's head and marks the take seen; the bell tells the link's maker
// alone, never with the pupil's name in the notification, and once when
// the link is full; the admin sees only a count and bytes.
func TestLessonInboxTeacher(t *testing.T) {
	f := lessonInboxFixture(t)
	a, b, st := f.a, f.b, f.st
	ctx := context.Background()
	want(t, a.do("PUT", f.inbox, map[string]any{"on": true}, nil), 200)
	p := newPupil(t, f.ts)
	tok := p.consent(f.link, "Mila", "16+")
	code, _, sent := p.send(f.link+"/stuur", tok, "1", fakeMP3(3000))
	if code != 303 {
		t.Fatalf("send = %d", code)
	}
	receipt := strings.SplitN(sent.Get("Location"), "?", 2)[0]

	// Ingeleverd: the assignment's title, not seen, not replied.
	var box struct {
		On    bool
		Takes []store.PupilTake
	}
	want(t, a.do("GET", f.inbox, nil, &box), 200)
	if len(box.Takes) != 1 {
		t.Fatalf("Ingeleverd = %+v", box)
	}
	tk := box.Takes[0]
	if tk.TaskTitle != "Kadelicht · Refrein" || tk.Seen || tk.Replied || tk.Label != "Mila" {
		t.Fatalf("take = %+v", tk)
	}
	id := itoa(tk.Recording)

	// The bell: the maker alone; the notification never names the pupil.
	ns := noticesOf(t, a, "lesinbox")
	if len(ns) != 1 || ns[0].Alert == nil || !strings.HasSuffix(ns[0].Alert.Path, "/opnames/"+id) || strings.Contains(ns[0].Alert.Body+ns[0].Alert.Title, "Mila") ||
		!strings.Contains(ns[0].Alert.Body, "lesbrief") {
		t.Fatalf("teacher's notices = %+v (alert %+v)", ns, ns[0].Alert)
	}
	if len(noticesOf(t, b, "lesinbox")) != 0 {
		t.Fatal("another lid got the pupil-take notice")
	}

	// The take page: the pupil's head; opening it marks it seen.
	var doc struct {
		Pupil     bool
		PupilTake *struct {
			Label     string `json:"label"`
			TaskTitle string `json:"task_title"`
			Task      int    `json:"task"`
			DeleteAt  int64  `json:"delete_at"`
			Setlist   int64  `json:"setlist"`
			Ref       string `json:"ref"`
			ConsentBy string `json:"consent_by"`
			Pupil     int64  `json:"pupil"`
		} `json:"pupil_take"`
	}
	want(t, a.do("GET", "/api/recordings/"+id, nil, &doc), 200)
	if !doc.Pupil || doc.PupilTake == nil || doc.PupilTake.Label != "Mila" || doc.PupilTake.TaskTitle != "Kadelicht · Refrein" || doc.PupilTake.Task != 1 ||
		doc.PupilTake.Setlist != f.setlist || doc.PupilTake.Ref != f.ref || doc.PupilTake.DeleteAt == 0 || doc.PupilTake.ConsentBy != "self" || doc.PupilTake.Pupil == 0 {
		t.Fatalf("take page = %+v %+v", doc, doc.PupilTake)
	}

	// The comment bar works on a pupil take: the conversation, a remark at a
	// stretch; Ingeleverd then says replied and seen.
	var conv struct{ ID int64 }
	want(t, a.do("POST", "/api/recordings/"+id+"/conv", nil, &conv), 200)
	want(t, a.do("POST", "/api/convs/"+itoa(conv.ID)+"/messages", map[string]any{"text": "hier sneller", "at": 0.5, "end": 1.5}, nil), 201)
	want(t, a.do("GET", f.inbox, nil, &box), 200)
	if !box.Takes[0].Seen || !box.Takes[0].Replied {
		t.Fatalf("after opening and replying: %+v", box.Takes[0])
	}
	want(t, a.do("POST", "/api/convs/"+itoa(conv.ID)+"/messages", map[string]any{"text": "Mooi, nu met links erbij"}, nil), 201)
	if code, page, _ := p.get(receipt); code != 200 || !strings.Contains(page, "hier sneller") || !strings.Contains(page, "<li>Mooi, nu met links erbij</li>") ||
		strings.Index(page, "hier sneller") > strings.Index(page, "Mooi, nu met links erbij") {
		t.Fatalf("receipt lacks the remarks, timed first then the whole take: %d\n%s", code, page)
	}

	// The admin's count: numbers only.
	n, bytes, err := st.PupilTakeTotals(ctx)
	if err != nil || n != 1 || bytes == 0 {
		t.Fatalf("totals = %d %d %v", n, bytes, err)
	}
	makeAdmin(t, st, b)
	adm := b
	var health struct {
		PupilTakes *struct {
			N     int   `json:"n"`
			Bytes int64 `json:"bytes"`
		} `json:"pupil_takes"`
	}
	want(t, adm.do("GET", "/api/admin/health", nil, &health), 200)
	if health.PupilTakes == nil || health.PupilTakes.N != 1 || health.PupilTakes.Bytes != bytes {
		t.Fatalf("health pupil takes = %+v", health.PupilTakes)
	}

	// Erasing the take takes its notice along.
	want(t, a.do("DELETE", f.inbox+"/pupils/"+itoa(tk.Pupil), nil, nil), 204)
	if len(noticesOf(t, a, "lesinbox")) != 0 {
		t.Fatal("the notice outlived the take")
	}

	// The link full: one notice to the maker, pointing at the lesbrief panel;
	// a blocked device makes none.
	fillLinkCap(t, f)
	q := newPupil(t, f.ts)
	qt := q.consent(f.link, "Noor", "16+")
	for range 2 {
		if code, _, _ := q.send(f.link+"/stuur", qt, "0", fakeMP3(2000)); code != 429 {
			t.Fatalf("send on a full link = %d", code)
		}
	}
	full := noticesOf(t, a, "lesinbox")
	if len(full) != 1 || full[0].Alert == nil || !strings.HasSuffix(full[0].Alert.Path, "/setlijsten/"+itoa(f.setlist)+"?lesbrief=1") || strings.Contains(full[0].Alert.Body, "Noor") {
		t.Fatalf("full notices = %+v", full)
	}
	if len(noticesOf(t, b, "lesinbox")) != 0 {
		t.Fatal("another lid got the full notice")
	}
}

// fillLinkCap makes link f look full: LessonLinkKept takes, as rows only.
func fillLinkCap(t *testing.T, f inboxFixture) {
	t.Helper()
	ctx := context.Background()
	b, err := f.st.LessonBriefs(ctx, f.ws, f.setlist)
	if err != nil || len(b) == 0 {
		t.Fatal(err)
	}
	pp, _, err := f.st.NewLessonPupil(ctx, f.ws, f.ref, "Vuller", "16+", "self")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < store.LessonLinkKept; i++ {
		if _, err := f.st.DB.Exec(`INSERT INTO recordings(id, workspace_id, name, day, uploaded_by, size, visibility, kind, origin, created_at, updated_at)
			VALUES ((SELECT last_id+1 FROM recording_id_clock), ?, '', '2026-12-01', ?, 10, 'private', 'home', 'les', 1, 1)`, f.ws, f.maker); err != nil {
			t.Fatal(err)
		}
		if _, err := f.st.DB.Exec(`INSERT INTO lesson_pupil_takes(recording_id, pupil_id, link_ref, workspace_id, n, task, delete_at, created_at)
			VALUES ((SELECT max(id) FROM recordings), ?, ?, ?, ?, 0, 4102444800, 1)`, pp.ID, f.ref, f.ws, i+1); err != nil {
			t.Fatal(err)
		}
	}
}
