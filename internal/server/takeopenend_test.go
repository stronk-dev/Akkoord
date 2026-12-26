package server

import "testing"

// A chapter stored without an end (older rows, hand-made data) runs to the
// end of its recording: the practice list and the judge queue still load
// instead of failing on a NULL scan.
func TestTakesChapterWithoutEnd(t *testing.T) {
	f := newTakeFixture(t)
	want(t, f.a.do("POST", f.path+"/share", map[string]bool{"band": true}, nil), 200)
	if _, err := f.st.DB.Exec(`UPDATE recordings SET chapters_json=json_remove(chapters_json,'$[0].end') WHERE id=?`, f.src.ID); err != nil {
		t.Fatal(err)
	}
	var practice struct {
		Takes []struct{ Start, End float64 }
	}
	want(t, f.a.do("GET", "/api/songs/"+itoa(f.song)+"/tracks?practice=1", nil, &practice), 200)
	if len(practice.Takes) != 1 || practice.Takes[0].End != 3 {
		t.Fatalf("practice takes %+v", practice.Takes)
	}
	q := readJudge(t, f.b, 1)
	if q.Takes[0].End != 3 {
		t.Fatalf("judge take %+v", q.Takes[0])
	}
}
