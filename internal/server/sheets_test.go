package server

import (
	"encoding/json"
	"testing"
)

// Grips carry their instrument inside the JSON; string count follows it, and
// untagged grips are 6-string guitar exactly as before (no migration).
func TestSheetGripInstruments(t *testing.T) {
	var q sheetReq
	if err := json.Unmarshal([]byte(`{"name":"mix","chords":[
		{"n":"C","b":1,"f":[-1,3,2,0,1,0],"g":[0,3,2,0,1,0]},
		{"n":"C","b":1,"f":[0,0,0,3],"g":[0,0,0,3],"i":"ukulele"},
		{"n":"G","b":1,"f":[3,-1,-1,-1,-1],"g":[1,0,0,0,0],"i":"bass5"},
		{"n":"D","b":1,"f":[-1,-1,0,2,3,2,9],"g":[0,0,0,1,3,2],"i":"guitar"},
		{"n":"E","b":1,"f":[0,2,2]}]}`), &q); err != nil {
		t.Fatal(err)
	}
	_, body, msg := q.validate()
	if msg != "" {
		t.Fatal(msg)
	}
	want := `{"chords":[{"n":"C","b":1,"f":[-1,3,2,0,1,0],"g":[0,3,2,0,1,0]},` +
		`{"n":"C","b":1,"f":[0,0,0,3],"g":[0,0,0,3],"i":"ukulele"},` +
		`{"n":"G","b":1,"f":[3,-1,-1,-1,-1],"g":[1,0,0,0,0],"i":"bass5"},` +
		`{"n":"D","b":1,"f":[-1,-1,0,2,3,2],"g":[0,0,0,1,3,2]},` +
		`{"n":"E","b":1,"f":[0,2,2,0,0,0],"g":[0,0,0,0,0,0]}]}`
	if string(body) != want {
		t.Fatalf("got  %s\nwant %s", body, want)
	}
	q = sheetReq{Chords: []Grip{{N: "x", B: 1, I: "theremin"}}}
	if _, _, msg := q.validate(); msg == "" {
		t.Fatal("unknown instrument accepted")
	}
	q = sheetReq{Chords: []Grip{{N: "x", B: 1, F: []int{0, 0, 0, 30}, I: "ukulele"}}}
	if _, _, msg := q.validate(); msg == "" {
		t.Fatal("fret out of range accepted")
	}
}
