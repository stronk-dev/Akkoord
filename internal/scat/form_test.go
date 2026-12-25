package scat

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// The brief's road map is the Vorm reading's (W78, W99): the shared examples
// in testdata/vorm/roadmap.json, also read by web/src/song/vorm.test.ts.
func TestFormMatchesVorm(t *testing.T) {
	b, err := os.ReadFile("../../testdata/vorm/roadmap.json")
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Cases []struct {
			About string `json:"about"`
			Src   string `json:"src"`
			Steps []struct {
				Name  string   `json:"name"`
				Raw   string   `json:"raw"`
				Bars  int      `json:"bars"`
				Times int      `json:"times"`
				Hits  []string `json:"hits"`
				Lanes []string `json:"lanes"`
			} `json:"steps"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	for _, c := range f.Cases {
		var want []FormStep
		for _, s := range c.Steps {
			want = append(want, FormStep{Name: s.Name, Raw: s.Raw, Bars: s.Bars, Times: s.Times, Hits: s.Hits, Lanes: s.Lanes})
		}
		if got := Form(c.Src); !reflect.DeepEqual(got, want) {
			t.Errorf("%s:\n got  %+v\n want %+v", c.About, got, want)
		}
	}
}
