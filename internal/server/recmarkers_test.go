package server

import (
	"context"
	"encoding/binary"
	"testing"
	"time"
)

// recorderWAV: a short mono WAV as a field recorder writes it, with a BWF
// start, two MARK presses after the audio and a label on the second.
func recorderWAV(rate uint32, seconds int, date, clock string, marks ...uint32) []byte {
	ck := func(id string, body []byte) []byte {
		b := append([]byte(id), binary.LittleEndian.AppendUint32(nil, uint32(len(body)))...)
		b = append(b, body...)
		if len(body)%2 == 1 {
			b = append(b, 0)
		}
		return b
	}
	bext := make([]byte, 602)
	copy(bext[320:], date)
	copy(bext[330:], clock)
	fmtb := make([]byte, 16)
	binary.LittleEndian.PutUint16(fmtb[0:], 1)
	binary.LittleEndian.PutUint16(fmtb[2:], 1)
	binary.LittleEndian.PutUint32(fmtb[4:], rate)
	binary.LittleEndian.PutUint32(fmtb[8:], rate*2)
	binary.LittleEndian.PutUint16(fmtb[12:], 2)
	binary.LittleEndian.PutUint16(fmtb[14:], 16)
	cue := binary.LittleEndian.AppendUint32(nil, uint32(len(marks)))
	for i, s := range marks {
		e := make([]byte, 24)
		binary.LittleEndian.PutUint32(e[0:], uint32(i+1))
		binary.LittleEndian.PutUint32(e[4:], s)
		copy(e[8:], "data")
		binary.LittleEndian.PutUint32(e[20:], s)
		cue = append(cue, e...)
	}
	labl := append(binary.LittleEndian.AppendUint32(nil, uint32(len(marks))), "Brug mis\x00"...)
	body := []byte("WAVE")
	body = append(body, ck("bext", bext)...)
	body = append(body, ck("fmt ", fmtb)...)
	body = append(body, ck("data", make([]byte, int(rate)*2*seconds))...)
	body = append(body, ck("cue ", cue)...)
	body = append(body, ck("LIST", append([]byte("adtl"), ck("labl", labl)...))...)
	return ck("RIFF", body)
}

// The uploader's /complete answer carries the recorder's markers and its
// plausible start; nothing of it is stored or shown to anyone else.
func TestUploadReadsRecorderMarks(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")

	day := time.Now().Format("2006-01-02")
	type doc struct {
		ID       int64
		State    string
		Chapters []recChapter
		FileMeta *struct {
			Marks []struct {
				T     float64
				Label string
			}
			Start string
		} `json:"file_meta"`
	}
	upload := func(data []byte, day string) doc {
		t.Helper()
		var rec doc
		if code := a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": day, "size": len(data), "type": "audio/wav"}, &rec); code != 201 {
			t.Fatalf("create = %d", code)
		}
		if code, _ := chunk(a, rec.ID, 0, data); code != 200 {
			t.Fatalf("chunk = %d", code)
		}
		if code := a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec); code != 200 || rec.State != "draft" {
			t.Fatalf("complete = %d %+v", code, rec)
		}
		return rec
	}

	rec := upload(recorderWAV(8000, 4, day, "20:03:15", 8000, 24000), day)
	fm := rec.FileMeta
	if fm == nil || len(fm.Marks) != 2 || fm.Marks[0].T != 1 || fm.Marks[0].Label != "" || fm.Marks[1].T != 3 || fm.Marks[1].Label != "Brug mis" {
		t.Fatalf("file_meta = %+v", fm)
	}
	if fm.Start != day+"T20:03:15.000" {
		t.Fatalf("start = %q", fm.Start)
	}
	if len(rec.Chapters) != 0 {
		t.Fatalf("the server must leave the chapters to the editor: %+v", rec.Chapters)
	}
	// A retried /complete (its answer was lost) gets them again; a read never does.
	var again, read doc
	path := "/api/recordings/" + itoa(rec.ID)
	if a.do("POST", path+"/complete", nil, &again); again.FileMeta == nil || len(again.FileMeta.Marks) != 2 {
		t.Fatalf("retry = %+v", again.FileMeta)
	}
	if a.do("GET", path, nil, &read); read.FileMeta != nil {
		t.Fatalf("read carries file_meta: %+v", read.FileMeta)
	}
	// Private: another member gets nothing; once shared, still no header facts.
	if code := b.do("POST", path+"/complete", nil, nil); code != 404 {
		t.Fatalf("other member complete = %d", code)
	}
	share(t, a, rec.ID)
	var theirs doc
	if code := b.do("POST", path+"/complete", nil, &theirs); code != 200 || theirs.FileMeta != nil {
		t.Fatalf("shared: other member = %d %+v", code, theirs.FileMeta)
	}

	// A recorder whose clock reset: markers yes, start no.
	rec = upload(recorderWAV(8000, 2, "2010-01-01", "00:00:00", 8000), day)
	if rec.FileMeta == nil || len(rec.FileMeta.Marks) != 1 || rec.FileMeta.Start != "" {
		t.Fatalf("reset clock: %+v", rec.FileMeta)
	}
	// A malformed header never fails the upload.
	bad := recorderWAV(8000, 1, day, "20:00:00", 4000)
	binary.LittleEndian.PutUint32(bad[16:], 1<<31) // bext claims more than the file
	if rec = upload(bad, day); rec.FileMeta != nil {
		t.Fatalf("malformed: %+v", rec.FileMeta)
	}
}
