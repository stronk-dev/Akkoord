package server

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// The admin HTTP inventory compares metadata only. No audio reads,
// filename disclosure or deletions. A concurrent transfer can change the
// directory between the database snapshot and stat, so findings are advisory.
type auditGroup struct {
	Files int64 `json:"files"`
	Bytes int64 `json:"bytes"`
}
type storageAudit struct {
	finding      func(name, issue string)
	Checks       *IntegrityCounts `json:"checks,omitempty"`
	Originals    auditGroup       `json:"originals"`
	Parts        auditGroup       `json:"parts"`
	Derived      auditGroup       `json:"derived"`
	Temporary    auditGroup       `json:"temporary"`
	Retiring     auditGroup       `json:"retiring"`
	Unknown      auditGroup       `json:"unknown"`
	Missing      int              `json:"missing"`
	SizeMismatch int              `json:"size_mismatch"`
}

// IntegrityCounts are produced only by the explicit on-host restore check.
// A size check alone is never reported as a successful hash verification.
type IntegrityCounts struct {
	Verified    int `json:"verified"`
	NoDigest    int `json:"no_digest"`
	Corrupt     int `json:"digest_mismatch"`
	Unavailable int `json:"unavailable"`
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

func (a *storageAudit) note(name, issue string) {
	if a.finding != nil && issue != "" {
		a.finding(name, issue)
	}
}

func (a *storageAudit) scan(ctx context.Context, s *server) error {
	type item struct {
		group    *auditGroup
		size     int64
		required bool
	}
	expect := map[string]item{}
	digests := map[string]string{}
	retiring := map[string]bool{}
	// Keep the snapshot only while collecting metadata, never during disk IO.
	query := `
 SELECT 'rec',r.id,r.local_token,r.ext,r.size,r.state,r.proxy_ext,r.peak_rate,r.parent_id IS NOT NULL,coalesce(c.local_ok,1),coalesce(c.digest,'')
 FROM recordings r LEFT JOIN recording_copies c ON c.recording_id=r.id
 UNION ALL SELECT 'bundle',0,object_key,'',bytes,'','',0,0,1,digest FROM recording_parts WHERE policy!='s3'
 UNION ALL SELECT 'retired',0,object_key,'',0,'','',0,0,0,'' FROM part_retirements
 UNION ALL SELECT 'retired',recording_id,token,ext,0,'','',0,0,0,'' FROM take_file_cleanup`
	// Restored snapshots from before 0087 have no deletion receipts.
	hasCleanup := true
	if a.Checks != nil {
		if err := s.st.DB.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='recording_cleanup')").Scan(&hasCleanup); err != nil {
			return err
		}
	}
	if hasCleanup {
		query += ` UNION ALL SELECT 'deleted',recording_id,token,ext,0,'','',0,uploading,0,'' FROM recording_cleanup`
	}
	// Restored snapshots may predate the low-data copy.
	var hasLow bool
	if err := s.st.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM pragma_table_info('recordings') WHERE name='rlow')`).Scan(&hasLow); err != nil {
		return err
	}
	if hasLow {
		query += ` UNION ALL SELECT 'rlow',id,'','',0,'','',0,0,0,'' FROM recordings WHERE rlow=1`
	}
	rows, err := s.st.DB.QueryContext(ctx, query)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, token, ext, state, proxy, sum string
		var id, size, rate int64
		var derived, local bool
		if err := rows.Scan(&kind, &id, &token, &ext, &size, &state, &proxy, &rate, &derived, &local, &sum); err != nil {
			return err
		}
		name := token
		if id != 0 {
			name = localKey(id, ext, token)
		}
		if a.Checks != nil && local {
			digests[name] = sum
		}
		switch kind {
		case "rlow":
			expect[strconv.FormatInt(id, 10)+".rlow.webm"] = item{&a.Derived, -1, true}
		case "bundle":
			expect[name] = item{&a.Parts, size, true}
		case "deleted":
			prefix := strconv.FormatInt(id, 10)
			retiring[prefix] = true
			if derived {
				if _, ok := expect[prefix+".part"]; !ok {
					expect[prefix+".part"] = item{group: &a.Retiring}
				}
			}
			if ext == "" {
				continue
			}
			fallthrough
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
	if errors.Is(err, os.ErrNotExist) && len(expect) == 0 && a.Checks == nil {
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
				if x, ok := expect[e.Name()]; ok && x.required && a.Checks != nil {
					a.Checks.Unavailable++
					delete(expect, e.Name())
					a.note(e.Name(), "unavailable")
				} else {
					a.note(e.Name(), "unknown")
				}
				a.Unknown.Files++
				continue
			}
			n := e.Name()
			prefix, _, _ := strings.Cut(n, ".")
			group := &a.Unknown
			if x, ok := expect[n]; ok {
				delete(expect, n)
				group = x.group
				if x.required && x.size >= 0 && x.size != info.Size() {
					a.SizeMismatch++
					a.note(n, "size_mismatch")
				} else if x.required && a.Checks != nil && (group == &a.Originals || group == &a.Parts || group == &a.Derived && takeNamePattern.MatchString(n)) {
					a.note(n, a.Checks.verify(filepath.Join(s.recDir, n), x.size, digests[n]))
				}
			} else if retiring[prefix] && (chapterRender.MatchString(n) || derivedAudio.MatchString(n)) {
				group = &a.Retiring
			} else if scratchName.MatchString(n) || chapterRender.MatchString(n) {
				group = &a.Temporary
			}
			switch group {
			case &a.Unknown:
				a.note(n, "unknown")
			case &a.Retiring:
				a.note(n, "retiring")
			case &a.Temporary:
				if scratchName.MatchString(n) {
					a.note(n, "scratch")
				}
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
	for name, x := range expect {
		if x.required {
			a.note(name, "missing")
			a.Missing++
		}
	}
	return nil
}

func (a *IntegrityCounts) verify(path string, size int64, want string) string {
	if want == "" {
		a.NoDigest++
		return "no_digest"
	}
	f, err := os.Open(path)
	if err != nil {
		a.Unavailable++
		return "unavailable"
	}
	defer f.Close()
	got, err := digest(f, size)
	switch {
	case err != nil:
		a.Unavailable++
		return "unavailable"
	case got != want:
		a.Corrupt++
		return "digest_mismatch"
	default:
		a.Verified++
		return ""
	}
}
