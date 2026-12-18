package vaultlink

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"

	"github.com/stronk-dev/akkoord/internal/version"
)

const blockSize = 1 << 20

// Only a new worker's Begin reply may opt this particular upload into
// larger writes. A rolling upgrade keeps the old 1 MiB wire limit.
const writeSize = 4 << 20
const maxList = 16 << 20
const protocol = version.StorageProtocol
const (
	control = "inventory"
	bulk    = "transfer"
	listen  = "read"
	// Protocol v2 lanes. A worker polls them only when it advertises the
	// catalogue capability. An app that predates them answers 404.
	catalog = "catalogue"
	query   = "query"
)

// PoolBackups is the object pool for database backups.
const PoolBackups = "backups"

// Catalogue bodies travel as the raw payload, bounded on both ends.
const maxBody = 64 << 10

// Only these operations carry a JSON body instead of an object key. Every
// other operation keeps the strict key pattern.
var catalogueOps = map[string]string{
	"configure": catalog, "status": catalog, "refresh": catalog, "retry": catalog, "drop": catalog,
	"records": query, "charts": query, "chart-search": query,
}

// One bounded metadata line and a raw payload. The worker has no route
// for requesting a key. Each response belongs to a single live request.
type frame struct {
	Version  string `json:"version,omitempty"`
	Stages   bool   `json:"stages,omitempty"`
	WriteMax int64  `json:"write_max,omitempty"`
	Token    string `json:"token,omitempty"`
	Op       string `json:"op,omitempty"`
	Key      string `json:"key,omitempty"`
	Digest   string `json:"digest,omitempty"`
	Offset   int64  `json:"off,omitempty"`
	Size     int64  `json:"size,omitempty"`
	Code     string `json:"code,omitempty"`
	Free     int64  `json:"free,omitempty"`
	Used     int64  `json:"used,omitempty"`
	// Advertised in the status frame. A v1 worker sends none and is
	// treated as objects-only.
	Caps []string `json:"caps,omitempty"`
	// Pool names the object pool of an object operation: "" for
	// recordings, "backups" for database backups (only to a machine that
	// advertises the backups capability; an older one would ignore it).
	// BFree and BUsed are the backups pool's capacity in the status frame.
	Pool  string `json:"pool,omitempty"`
	BFree int64  `json:"bfree,omitempty"`
	BUsed int64  `json:"bused,omitempty"`
	Data  []byte `json:"-"`
}

func (f frame) reader() io.Reader {
	h, _ := json.Marshal(f)
	return io.MultiReader(bytes.NewReader(append(h, '\n')), bytes.NewReader(f.Data))
}

var errFrame = errors.New("invalid storage response")

func decode(r io.Reader, maxLen int64) (frame, error) {
	var f frame
	b := bufio.NewReaderSize(r, 2048)
	h, err := b.ReadSlice('\n')
	if err != nil || json.Unmarshal(h, &f) != nil {
		return frame{}, errFrame
	}
	f.Data, err = io.ReadAll(io.LimitReader(b, maxLen+1))
	if err != nil || int64(len(f.Data)) > maxLen {
		return frame{}, errFrame
	}
	return f, nil
}
