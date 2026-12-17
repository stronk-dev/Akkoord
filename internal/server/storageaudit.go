package server

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// Local recording inventory is explicit and admin-only. No audio reads,
// filename disclosure or deletions. A concurrent transfer can change the
// directory between the database snapshot and stat, so findings are advisory.
type auditGroup struct {
	Files int64 `json:"files"`
	Bytes int64 `json:"bytes"`
}
type storageAudit struct {
	Originals    auditGroup `json:"originals"`
	Parts        auditGroup `json:"parts"`
	Derived      auditGroup `json:"derived"`
	Temporary    auditGroup `json:"temporary"`
	Retiring     auditGroup `json:"retiring"`
	Unknown      auditGroup `json:"unknown"`
	Missing      int        `json:"missing"`
	SizeMismatch int        `json:"size_mismatch"`
}

func (s *server) auditStorage(w http.ResponseWriter, r *http.Request) {
	if s.recDir == "" || !s.auditRunning.CompareAndSwap(false, true) {
		writeErr(w, 503, "audit unavailable")
		return
	}
	defer s.auditRunning.Store(false)
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	var report storageAudit
	if err := report.scan(ctx, s); err != nil {
		writeErr(w, 503, "audit incomplete")
		return
	}
	writeJSON(w, 200, report)
}

func (a *storageAudit) scan(ctx context.Context, s *server) error {
	type item struct {
		group    *auditGroup
		size     int64
		required bool
	}
	expect := map[string]item{}
	// Keep the snapshot only while collecting metadata, never during disk IO.
	rows, err := s.st.DB.QueryContext(ctx, `
 SELECT 'rec',r.id,r.local_token,r.ext,r.size,r.state,r.proxy_ext,r.peak_rate,r.parent_id IS NOT NULL,coalesce(c.local_ok,1)
 FROM recordings r LEFT JOIN recording_copies c ON c.recording_id=r.id
 UNION ALL SELECT 'bundle',0,object_key,'',bytes,'','',0,0,1 FROM recording_parts WHERE policy!='s3'
 UNION ALL SELECT 'retired',0,object_key,'',0,'','',0,0,0 FROM part_retirements
 UNION ALL SELECT 'retired',recording_id,token,ext,0,'','',0,0,0 FROM take_file_cleanup`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, token, ext, state, proxy string
		var id, size, rate int64
		var derived, local bool
		if err := rows.Scan(&kind, &id, &token, &ext, &size, &state, &proxy, &rate, &derived, &local); err != nil {
			return err
		}
		name := token
		if id != 0 {
			name = localKey(id, ext, token)
		}
		switch kind {
		case "bundle":
			expect[name] = item{&a.Parts, size, true}
		case "retired":
			if _, exists := expect[name]; !exists {
				expect[name] = item{group: &a.Retiring}
			}
		case "rec":
			prefix := strconv.FormatInt(id, 10) + "."
			if state == "uploading" {
				expect[prefix+"part"] = item{group: &a.Temporary}
				if ext != "" {
					expect[name] = item{group: &a.Temporary}
				}
				continue
			}
			if local {
				group := &a.Originals
				if derived {
					group = &a.Derived
				}
				expect[name] = item{group, size, true}
			}
			if proxy != "" {
				expect[prefix+"proxy."+proxy] = item{&a.Derived, -1, true}
			}
			if rate > 0 {
				for _, n := range peakLevels {
					expect[prefix+"peaks."+strconv.Itoa(n)] = item{&a.Derived, -1, true}
				}
			}
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	dir, err := os.Open(s.recDir)
	if errors.Is(err, os.ErrNotExist) && len(expect) == 0 {
		return nil
	}
	if err != nil {
		return err
	}
	defer dir.Close()
	for {
		batch, err := dir.ReadDir(128)
		for _, e := range batch {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			info, statErr := e.Info()
			if errors.Is(statErr, os.ErrNotExist) {
				continue
			}
			if statErr != nil {
				return statErr
			}
			if !info.Mode().IsRegular() {
				a.Unknown.Files++
				continue
			}
			n := e.Name()
			group := &a.Unknown
			if x, ok := expect[n]; ok {
				delete(expect, n)
				group = x.group
				if x.required && x.size >= 0 && x.size != info.Size() {
					a.SizeMismatch++
				}
			} else if scratchName.MatchString(n) || strings.Contains(n, ".chapter-") && strings.HasSuffix(n, ".webm") {
				group = &a.Temporary
			}
			group.Files++
			group.Bytes += info.Size()
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
	}
	for _, x := range expect {
		if x.required {
			a.Missing++
		}
	}
	return nil
}
