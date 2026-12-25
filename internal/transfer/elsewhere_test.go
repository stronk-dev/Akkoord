package transfer

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/server"
)

// fakeElsewhere holds originals "on a machine": what Original returns for
// each recording id.
type fakeElsewhere map[int64][]byte

func (f fakeElsewhere) Original(_ context.Context, kind string, id int64) (int64, string, func(context.Context) (io.ReadCloser, error), bool) {
	b, ok := f[id]
	size := int64(len(b))
	if b == nil {
		size = 4 // offline: its size is still recorded
	}
	if kind != "rec" || !ok {
		return 0, "", nil, false
	}
	sum := sha256.Sum256(b)
	return size, hex.EncodeToString(sum[:]), func(context.Context) (io.ReadCloser, error) {
		if b == nil {
			return nil, errors.New("the machine is offline")
		}
		return io.NopCloser(bytes.NewReader(b)), nil
	}, true
}

// A2 OPR-7: a band whose originals live on a machine or in S3 can move.
// The export reads an original kept elsewhere the way the backup does,
// checked against its recorded size and SHA-256, instead of counting it
// missing; the CLI without the server's link still asks to bring it home.
func TestExportOriginalsElsewhere(t *testing.T) {
	src := newSource(t)
	recDir, mediaDir := filepath.Join(src.root, "recordings"), filepath.Join(src.root, "media")
	path := filepath.Join(recDir, "5.flac")
	body, err := os.ReadFile(path)
	check(t, err)
	check(t, os.Remove(path)) // only on the machine now

	export := func(e server.OriginalSource) (string, error) {
		out := filepath.Join(t.TempDir(), "band.zip")
		var rep exportReport
		_, err := rep.export(t.Context(), src.st.DB, src.ws, recDir, mediaDir, out, e)
		return out, err
	}
	// Without a way to reach it (the CLI): missing, bring it home first.
	if _, err := export(nil); err == nil || !strings.Contains(err.Error(), "source conflicts") {
		t.Fatalf("an original out of reach blocks the export: %v", err)
	}
	// Read where it is kept: it travels, byte for byte.
	out, err := export(fakeElsewhere{5: body})
	check(t, err)
	z, err := zip.OpenReader(out)
	check(t, err)
	found := false
	for _, f := range z.File {
		if !strings.HasPrefix(f.Name, "blobs/") {
			continue
		}
		r, _ := f.Open()
		b, _ := io.ReadAll(r)
		r.Close()
		if bytes.Equal(b, body) {
			found = true
		}
	}
	z.Close()
	if !found {
		t.Fatal("the original kept elsewhere is not in the bundle")
	}
	// A copy that does not match its checksum, or a machine that does not
	// answer, stops the export with a reason; nothing half-written is left.
	bad := fakeElsewhere{5: append([]byte{}, body...)}
	if _, err := export(fakeElsewhereWrong{bad}); err == nil || !strings.Contains(err.Error(), "checksum") {
		t.Fatalf("a wrong copy: %v", err)
	}
	if _, err := export(fakeElsewhere{5: nil}); err == nil || !strings.Contains(err.Error(), "could not be read") {
		t.Fatalf("an offline machine: %v", err)
	}
}

// fakeElsewhereWrong records the digest of the right bytes but serves others.
type fakeElsewhereWrong struct{ fakeElsewhere }

func (f fakeElsewhereWrong) Original(ctx context.Context, kind string, id int64) (int64, string, func(context.Context) (io.ReadCloser, error), bool) {
	size, digest, _, ok := f.fakeElsewhere.Original(ctx, kind, id)
	b := bytes.Repeat([]byte{'x'}, int(size))
	return size, digest, func(context.Context) (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(b)), nil }, ok
}
