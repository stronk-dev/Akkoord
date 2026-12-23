package transfer

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Call the real command from the target's directory. Even an accidental
// default open of akkoord.db, or creation of keys or media, must be visible.
func TestPreviewBand(t *testing.T) {
	f := instances(t)
	t.Chdir(f.target)
	file := filepath.Join(t.TempDir(), "synthetic.zip")
	run := func(t *testing.T, b []byte, expected, problem string) report {
		t.Helper()
		defer f.unchanged(t)
		check(t, os.WriteFile(file, b, 0600))
		args := []string{file}
		if expected != "" {
			args = []string{"-sha256", expected, file}
		}
		var out bytes.Buffer
		err := PreviewBand(args, &out)
		if !bytes.Equal(b, readFile(t, file)) {
			t.Fatal("preview edited its input")
		}
		if problem == "" {
			check(t, err)
		} else if err == nil || !strings.Contains(err.Error(), problem) {
			t.Fatalf("expected %q, got %v", problem, err)
		}
		for _, secret := range []string{"Robin", "Light", "River", "score.pdf", "audio-original", "private-mix", file} {
			if strings.Contains(out.String(), secret) {
				t.Fatalf("preview exposed %q", secret)
			}
		}
		var r report
		check(t, json.Unmarshal(out.Bytes(), &r))
		if (problem == "" && r.Status != "checked") || (problem != "" && (r.Status != "rejected" || r.Error != err.Error())) {
			t.Fatalf("inconsistent validation result: %+v", r)
		}
		return r
	}
	good := f.bundle(t)
	raw, err := json.Marshal(f.m)
	check(t, err)
	digest := fmt.Sprintf("%x", sha256.Sum256(raw))
	valid := run(t, good, "", "")
	var size int64
	for _, b := range f.files {
		size += int64(len(b))
	}
	want := counts{People: 2, Songs: 1, Versions: 2, Revisions: 3, Setlists: 1, Slots: 3, Pins: 1, Grips: 1, Snapshots: 1, Ink: 2, Attachments: 1, Recordings: 4, Photos: 1, Videos: 2, Files: 15, Bytes: size}
	if valid.Verification != "unverified" || valid.Digest != digest || valid.Counts == nil || *valid.Counts != want || valid.Omitted == nil || *valid.Omitted != f.m.Omitted || valid.Blocked == nil || *valid.Blocked != (conflicts{}) {
		t.Fatalf("unexpected report: %+v counts %+v", valid, valid.Counts)
	}
	policy := strings.Join(valid.Policy, " ")
	for _, part := range []string{"explicit target claim", "owner consent", "Cross-band history stays", "temporarily", "404", "revocation", "No target access"} {
		if !strings.Contains(policy, part) {
			t.Errorf("missing transfer rule %q", part)
		}
	}
	verified := run(t, good, digest, "")
	if verified.Verification != "matched supplied digest" {
		t.Fatal(verified)
	}
	run(t, good, strings.Repeat("0", 64), "manifest SHA-256 mismatch")
	run(t, f.v1, "", "readable v1")
	run(t, good[:len(good)-10], "", "directory")
	run(t, []byte("not an archive"), "", "ZIP32")
	for _, tc := range []struct {
		name, want string
		change     func(*manifest)
	}{
		{"wrong format", "unsupported format", func(m *manifest) { m.Format = "sql" }},
		{"version", "unsupported format", func(m *manifest) { m.Version++ }},
		{"newer", "incompatible source schema", func(m *manifest) { m.Schema++ }},
		{"older", "incompatible source schema", func(m *manifest) { m.Schema-- }},
		{"people", "duplicate bundle ID", func(m *manifest) { m.People[1].ID = 11 }},
		{"objects", "duplicate bundle ID", func(m *manifest) { m.Assets[0].ID = 21 }},
		{"unknown member", "unsupported membership", func(m *manifest) { m.People[0].Tier = "admin" }},
		{"author", "missing author", func(m *manifest) { m.Revisions[0].Author = 999 }},
		{"revision parent", "missing parent", func(m *manifest) { m.Revisions[1].Parent = 33 }},
		{"revision cycle", "cycle", func(m *manifest) { m.Revisions[0].Parent = 32 }},
		{"fork revision", "fork revision", func(m *manifest) { m.Songs[2].ForkRev = 33 }},
		{"fork cycle", "cycle", func(m *manifest) { m.Songs[1].ForkRow = 23; m.Songs[1].ForkRev = 33 }},
		{"root", "band version", func(m *manifest) { m.Songs[0].BandRow = 999 }},
		{"mirror", "band version", func(m *manifest) { m.Songs[0].Head = 31 }},
		{"head", "head revision", func(m *manifest) { m.Songs[2].Head = 32 }},
		{"setlist", "item 3: missing", func(m *manifest) { m.Setlists[0].Items[2].Song = 23 }},
		{"pin", "item 3: pinned", func(m *manifest) { m.Setlists[0].Items[2].Version = 111 }},
		{"foreign pin", "item 3: pinned", func(m *manifest) {
			m.Songs = append(m.Songs, song{ID: 24, Title: "Other", Head: 34, Status: "uitzoeken"})
			m.Revisions = append(m.Revisions, revision{ID: 34, Song: 24, Author: 11, Kind: "text", At: 1})
			m.Setlists[0].Items[2].Song = 24
		}},
		{"version 2", "version 2 has no grips", func(m *manifest) { m.Version = 2 }},
		{"break with song", "a break names no song", func(m *manifest) { m.Setlists[0].Items[1].Song = 21 }},
		{"set date", "YYYY-MM-DD", func(m *manifest) { m.Setlists[0].Date = "15-01-27" }},
		{"status", "unsupported status", func(m *manifest) { m.Songs[1].Status = "live" }},
		{"revision kind", "unsupported kind", func(m *manifest) { m.Revisions[0].Kind = "sql" }},
		{"revision time", "unsupported kind", func(m *manifest) { m.Revisions[0].At = 0 }},
		{"role twice", "repeated role", func(m *manifest) { m.People[0].Roles = append(m.People[0].Roles, role{"zang", false}) }},
		{"snapshot", "missing grips snapshot", func(m *manifest) { m.Revisions[0].Sheet = 999 }},
		{"grips of root", "owning arrangement", func(m *manifest) { m.Grips[0].Song = 21 }},
		{"grips elsewhere", "another arrangement", func(m *manifest) { m.Songs[2].Grips = 61 }},
		{"grips mirror", "band version", func(m *manifest) {
			m.Songs[0].Grips = 0
			m.Songs[1].Grips = 0
			m.Songs[0].Grips = 61
			m.Grips[0].Song = 0
		}},
		{"old root", "old version", func(m *manifest) { m.Songs[0].Old = true }},
		{"ink layer", "missing song, layer", func(m *manifest) { m.Ink[1].Layer = 99 }},
		{"ink song", "missing song, layer", func(m *manifest) { m.Ink[1].Song = 999 }},
		{"ink twice", "one layer per person", func(m *manifest) { m.Ink[1].Layer = 0 }},
		{"attachment reference", "missing owning song", func(m *manifest) { m.Assets[0].Song = 999 }},
		{"attachment owner", "owner reference", func(m *manifest) { m.Assets[0].Owner = 99 }},
		{"attachment length", "wrong byte length", func(m *manifest) { m.Assets[0].File.Size++ }},
		{"attachment swap", "own blobs", func(m *manifest) { m.Assets[0].File = m.Assets[1].File }},
		{"media upload length", "wrong byte length", func(m *manifest) { m.Assets[2].File.Size = 99 }},
		{"missing hash", "lowercase SHA", func(m *manifest) { m.Assets[1].File.SHA256 = "" }},
		{"revision hash", "SHA-256 mismatch", func(m *manifest) { m.Revisions[0].File.SHA256 = strings.Repeat("0", 64) }},
		{"private recording", "private material", func(m *manifest) { m.Assets[1].Scope = "private" }},
		{"unknown asset", "unsupported kind", func(m *manifest) { m.Assets[1].Kind = "session" }},
		{"recording night", "day must be", func(m *manifest) { m.Assets[1].Day = "" }},
		{"recording details missing", "supply its kind", func(m *manifest) { m.Assets[1].Rec = nil }},
		{"details on a photo", "recording details on another kind", func(m *manifest) { m.Assets[2].Rec = m.Assets[1].Rec }},
		{"photo song", "unexpected song", func(m *manifest) { m.Assets[2].Song = 21 }},
		{"lesson origin", "origin does not fit", func(m *manifest) { m.Assets[1].Rec.Origin = "les" }},
		{"origin kind", "origin does not fit", func(m *manifest) { m.Assets[4].Rec.Origin = "repetitie" }},
		{"loose version", "loose recording names", func(m *manifest) { m.Assets[4].Rec.Version = 22; m.Assets[4].Song = 23 }},
		{"session song", "loose recording names", func(m *manifest) { m.Assets[1].Song = 21 }},
		{"chapter version", "chapter names a song root", func(m *manifest) { m.Assets[1].Rec.Chapters[0].Song = 0 }},
		{"chapter item", "set item is missing", func(m *manifest) { m.Assets[1].Rec.Setlist = 0 }},
		{"chapter overlap", "sorted, not overlapping", func(m *manifest) { m.Assets[1].Rec.Chapters[1].Start = 3 }},
		{"marker outside", "inside their chapter", func(m *manifest) { m.Assets[1].Rec.Chapters[0].Marks[0].T = 4.5 }},
		{"chapter id", "chapter ids", func(m *manifest) { m.Assets[1].Rec.Chapters[1].ID = "aaaa1111" }},
		{"take source", "source must be an original", func(m *manifest) { m.Assets[3].Rec.Source = 56 }},
		{"take chapter", "source chapter is missing", func(m *manifest) { m.Assets[3].Rec.SourceChapter = "bbbb9999" }},
		{"aanhang draft", "published take", func(m *manifest) { m.Assets[3].Rec.State = "draft" }},
		{"aanhang original", "published take", func(m *manifest) { m.Assets[1].Rec.Aanhang = true }},
		{"setlist link", "missing setlist", func(m *manifest) { m.Assets[1].Rec.Setlist = 99 }},
		{"video part", "day must be", func(m *manifest) { m.Assets[6].Day = ""; m.Assets[6].Part = "avond" }},
		{"no upload time", "upload time", func(m *manifest) { m.Assets[6].At = 0 }},
		{"negative counts", "cannot be negative", func(m *manifest) { m.Omitted.PrivateRecordings = -1 }},
		// The rest of the band (V13): every reference names this bundle.
		{"version 4", "version 4 has no events", func(m *manifest) { m.Version = 4 }},
		{"rest arrays", "supply all object arrays", func(m *manifest) { m.Shares = nil }},
		{"negative left out", "cannot be negative", func(m *manifest) { m.Omitted.Unlinked = -1 }},
		{"event set", "missing set, series or person", func(m *manifest) {
			m.Events = []event{{ID: 81, Day: "2027-01-05", Part: "avond", Kind: "optreden", State: "bevestigd", At: 1, Setlist: 99}}
		}},
		{"event start", "day, part, kind, state, start", func(m *manifest) {
			m.Events = []event{{ID: 81, Day: "2027-01-05", Part: "avond", Kind: "optreden", State: "bevestigd", At: 1, Start: "25:00"}}
		}},
		{"asset event", "missing event", func(m *manifest) { m.Assets[1].Event = 81 }},
		{"answer of a stranger", "missing person", func(m *manifest) {
			m.Available = []answer{{Person: 99, Day: "2027-01-05", Part: "avond", Answer: "kan", At: 1, Seen: 1}}
		}},
		{"vote twice", "invalid vote", func(m *manifest) {
			m.Agreements = []agreement{{ID: 81, Version: 1, Body: "x", At: 1, Votes: []vote{{11, "ja", 1}, {11, "nee", 2}}}}
		}},
		{"ref of a stranger recording", "invalid reference", func(m *manifest) { m.Refs = []songRef{{Song: 21, Recording: 51, At: 1}} }},
		{"role player", "names no person", func(m *manifest) {
			m.Roles = []songRoles{{Song: 21, Part: "role:zang", At: 1, Parts: []rolePart{{Name: "role:zang", State: "assigned", Players: []rolePlayer{{Person: 99}}}}}}
		}},
		{"gear out twice", "out with two people", func(m *manifest) {
			m.Gear = []gearItem{{ID: 81, Name: "PA", Band: true, Loans: []loan{{First: "2027-01-01", Last: "2027-01-02", State: "out", At: 1}, {First: "2027-01-03", Last: "2027-01-04", State: "out", At: 1}}}}
		}},
		{"own gear of nobody", "name or keeper", func(m *manifest) { m.Gear = []gearItem{{ID: 81, Name: "Amp"}} }},
		{"reply to nothing", "parent, author", func(m *manifest) {
			m.Comments = []thread{{ID: 81, Recording: 52, Scope: "band", At: 1, Last: 1, Messages: []message{{ID: 82, Parent: 83, Body: "x", At: 1}}}}
		}},
		{"private comments", "recording, scope", func(m *manifest) {
			m.Comments = []thread{{ID: 81, Recording: 52, Scope: "private", At: 1, Last: 1, Messages: []message{}}}
		}},
		{"rating of a take", "invalid rating", func(m *manifest) { m.Ratings = []rating{{Recording: 53, Chapter: "cccc3333", Person: 11, Rev: 1, At: 1}} }},
		{"cover of a recording", "invalid settings", func(m *manifest) { m.Nights = []night{{Day: "2026-01-03", Cover: 52}} }},
		{"share kind", "missing object or setting", func(m *manifest) { m.Shares = []share{{Kind: "invite", At: 1}} }},
		{"lesbrief without set", "missing object or setting", func(m *manifest) { m.Shares = []share{{Kind: "lesbrief", Until: 5, At: 1}} }},
		{"in flight", "source conflicts", func(m *manifest) { m.Blocked = conflicts{1, 1, 1, 1, 1, 1, 1, 1} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var m manifest
			check(t, json.Unmarshal(raw, &m))
			tc.change(&m)
			altered := fixture{m: m, files: f.files}
			r := run(t, altered.bundle(t), "", tc.want)
			if m.Blocked != (conflicts{}) && (r.Blocked == nil || *r.Blocked != m.Blocked) {
				t.Fatal("lost in-flight counts")
			}
		})
	}
	t.Run("payloads", func(t *testing.T) {
		for _, path := range []string{"../outside", "/root", "./blobs/51", "blobs/../51", "blobs//51", "blobs/051", "blobs\\51", "C:/archive", "blobs/CON", "blobs/7\x00"} {
			run(t, archive(t, map[string][]byte{"manifest.json": raw, path: []byte("x")}), "", "path")
		}
		files := map[string][]byte{"manifest.json": raw}
		for n, b := range f.files {
			files[n] = b
		}
		files["blobs/999"] = []byte("extra")
		run(t, archive(t, files), "", "unreferenced")
		delete(files, "blobs/999")
		delete(files, "blobs/51")
		run(t, archive(t, files), digest, "object 51: missing file")
		files["blobs/51"] = bytes.Repeat([]byte{'a'}, len(score))
		run(t, archive(t, files), digest, "object 51: SHA-256 mismatch")
	})
	t.Run("typed manifest", func(t *testing.T) {
		for _, extra := range []string{`"version":2,`, `"account_id":7,`, `"Version":2,`, `"token":"private",`, `"consent":true,`} {
			run(t, archive(t, map[string][]byte{"manifest.json": []byte("{" + extra + string(raw[1:]))}), "", "manifest shape")
		}
		run(t, archive(t, map[string][]byte{"manifest.json": bytes.Repeat([]byte("x"), maxManifest+1)}), "", "16 MiB")
	})
	t.Run("headers", func(t *testing.T) {
		// Supply an inconsistent local filename while retaining the safe central name.
		bad := bytes.Clone(good)
		bad[30] = '/'
		run(t, bad, "", "local path mismatch")
		oversized := bytes.Clone(good)
		directory := binary.LittleEndian.Uint32(oversized[len(oversized)-6:])
		binary.LittleEndian.PutUint32(oversized[directory+24:], maxFile+1)
		run(t, oversized, "", "over 2 GiB")
		for _, symlink := range []bool{false, true} {
			var buf bytes.Buffer
			z := zip.NewWriter(&buf)
			for i := 0; i < 2; i++ {
				h := &zip.FileHeader{Name: "manifest.json", Method: zip.Store}
				if symlink {
					h.SetMode(os.ModeSymlink | 0777)
				}
				w, err := z.CreateHeader(h)
				check(t, err)
				_, err = w.Write(raw)
				check(t, err)
			}
			check(t, z.Close())
			if symlink {
				run(t, buf.Bytes(), "", "regular files")
			} else {
				run(t, buf.Bytes(), "", "duplicate path")
			}
		}
	})
	t.Run("no target flags", func(t *testing.T) {
		for _, args := range [][]string{{}, {"-data", f.target, file}, {"-sha256", "xyz", file}, {file, f.target}, {f.target}} {
			if err := PreviewBand(args, &bytes.Buffer{}); err == nil {
				t.Fatal("unexpected argument accepted")
			}
			f.unchanged(t)
		}
	})
}
