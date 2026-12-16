package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/version"
)

// The actual public route exposes public identity only. A second handler
// for the same database must retain the node's signing identity.
func TestNodeIdentity(t *testing.T) {
	ts, st := setup(t)
	var seed []byte
	var id string
	if err := st.DB.QueryRow("SELECT id, private FROM fed_keys WHERE retired_at IS NULL").Scan(&id, &seed); err != nil {
		t.Fatal(err)
	}
	read := func(url string) fed.Document {
		t.Helper()
		code, ct, body := get(t, url+fed.WellKnownPath)
		var d fed.Document
		if code != 200 || ct != "application/json" || json.Unmarshal([]byte(body), &d) != nil || d.Version != version.Version || d.Federation != "off" || d.Register || len(d.Keys) == 0 {
			t.Fatal("missing or unexpected identity")
		}
		if strings.Contains(body, base64.StdEncoding.EncodeToString(seed)) || strings.Contains(body, "private") {
			t.Fatal("private data in public identity")
		}
		return d
	}
	if read(ts.URL).Keys[0].ID != id {
		t.Fatal("public ID mismatch")
	}
	h := New(st.DB)
	defer h.(Handler).Close()
	second := httptest.NewServer(h)
	defer second.Close()
	if read(second.URL).Keys[0].ID != id {
		t.Fatal("new identity on restart")
	}
	keys := fed.Keys{DB: st.DB}
	next, err := keys.Rotate(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	d := read(ts.URL)
	if len(d.Keys) != 2 || d.Keys[0].ID != next.ID || d.Keys[1].ID != id {
		t.Fatal("missing key succession")
	}
	old, err := d.Key(id, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fed.VerifySuccession(old, d.Keys[0].Succession, d.Keys[0].SuccessionSig); err != nil {
		t.Fatal(err)
	}
	var retired int
	if err := st.DB.QueryRow("SELECT count(*) FROM fed_keys WHERE retired_at IS NOT NULL AND private IS NULL").Scan(&retired); err != nil || retired != 1 {
		t.Fatal("retained retired seed")
	}
}
