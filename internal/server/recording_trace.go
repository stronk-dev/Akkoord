package server

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultcodec"
)

// Only the on-host restore command can produce this report. Never include a
// filename, object key, job input, error string or recording title.
type recordingInspection struct {
	storageAudit
	Details []*fileFinding `json:"details,omitempty"`
}
type fileFinding struct {
	NameHash        string       `json:"name_sha256"`
	Issue           string       `json:"issue"`
	Kind            string       `json:"kind,omitempty"`
	Workspace       int64        `json:"workspace_id,omitempty"`
	Recording       int64        `json:"recording_id,omitempty"`
	Revision        int64        `json:"audio_rev,omitempty"`
	Remote          *remoteHint  `json:"remote,omitempty"`
	CleanupDue      int64        `json:"cleanup_due,omitempty"`
	CleanupAttempts int64        `json:"cleanup_attempts,omitempty"`
	ScratchJob      int64        `json:"scratch_job,omitempty"`
	ScratchAttempt  int64        `json:"scratch_attempt,omitempty"`
	Jobs            []relatedJob `json:"related_jobs,omitempty"`
}
type remoteHint struct {
	TargetHash string `json:"target_sha256"`
	KeyHash    string `json:"object_sha256"`
	Backend    string `json:"backend"`
	Registered *bool  `json:"copy_registered,omitempty"`
	Cache      *int   `json:"candidate_chunks,omitempty"`
}
type relatedJob struct {
	ID      int64  `json:"id"`
	Kind    string `json:"kind"`
	State   string `json:"state"`
	Attempt int64  `json:"attempt"`
}

func locator(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }

// InspectRecordingFiles performs a sequential local check without opening a
// remote connection or starting maintenance. Trace only on explicit request.
func InspectRecordingFiles(ctx context.Context, db *sql.DB, dir string, details bool, keys string) (recordingInspection, error) {
	var a recordingInspection
	a.Checks = &IntegrityCounts{}
	var chunks func(string, string) int
	if details && keys != "" {
		var err error
		chunks, err = vaultcodec.CountCachedChunks(dir+".cache", keys)
		if err != nil {
			return a, err
		}
	}
	findings := make(map[string]*fileFinding)
	if details {
		a.finding = func(name, issue string) {
			f := &fileFinding{NameHash: locator(name), Issue: issue}
			findings[name] = f
			a.Details = append(a.Details, f)
		}
	}
	err := a.scan(ctx, &server{st: &store.Store{DB: db}, recDir: dir})
	a.finding = nil
	if err != nil || len(findings) == 0 {
		return a, err
	}
	slices.SortFunc(a.Details, func(x, y *fileFinding) int { return strings.Compare(x.NameHash, y.NameHash) })
	return a, traceFiles(ctx, db, findings, chunks)
}

// Match full registered names. A numeric prefix alone cannot establish
// ownership, especially for restored databases that reused recording ids.
func traceFiles(ctx context.Context, db *sql.DB, findings map[string]*fileFinding, chunks func(string, string) int) error {
	byRecording := map[int64][]*fileFinding{}
	scratch := map[int64]map[int64][]*fileFinding{}
	derivatives := map[int64][]string{}
	for name, f := range findings {
		prefix, _, _ := strings.Cut(name, ".")
		id, err := strconv.ParseInt(prefix, 10, 64)
		if err != nil || id <= 0 {
			continue
		}
		if f.Issue == "retiring" && (chapterRender.MatchString(name) || derivedAudio.MatchString(name)) {
			derivatives[id] = append(derivatives[id], name)
		}
		if m := scratchName.FindStringSubmatch(name); f.Issue == "scratch" && m != nil && m[1] != "" {
			job, jobErr := strconv.ParseInt(m[1], 10, 64)
			attempt, attemptErr := strconv.ParseInt(m[2], 10, 64)
			if jobErr != nil || attemptErr != nil {
				continue
			}
			f.ScratchJob, f.ScratchAttempt = job, attempt
			if scratch[job] == nil {
				scratch[job] = map[int64][]*fileFinding{}
			}
			scratch[job][id] = append(scratch[job][id], f)
		}
	}
	query := `SELECT 'audio',coalesce(r.workspace_id,0),r.id,r.audio_rev,r.local_token,r.ext,r.proxy_ext,r.peak_rate,
    coalesce(c.target,''),coalesce(c.object_key,''),coalesce(c.s3_ok,0),0,0
    FROM recordings r LEFT JOIN recording_copies c ON c.recording_id=r.id AND c.workspace_id=r.workspace_id
 UNION ALL SELECT 'parts',workspace_id,recording_id,audio_rev,object_key,'','',0,target,object_key,policy!='local',0,0 FROM recording_parts
 UNION ALL SELECT 'retired_parts',workspace_id,0,0,object_key,'','',0,target,object_key,0,sweep_at,0 FROM part_retirements
 UNION ALL SELECT 'retired_take',workspace_id,recording_id,0,token,ext,'',0,'','',0,due,0 FROM take_file_cleanup`
	var cleanup bool
	if err := db.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='recording_cleanup' AND type='table')").Scan(&cleanup); err != nil {
		return err
	}
	if cleanup {
		query += ` UNION ALL SELECT 'deleted',workspace_id,recording_id,0,token,ext,'',uploading,'','',0,due,attempts FROM recording_cleanup`
	}
	// Restored snapshots may predate the low-data copy.
	var hasLow bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM pragma_table_info('recordings') WHERE name='rlow')`).Scan(&hasLow); err != nil {
		return err
	}
	if hasLow {
		query += ` UNION ALL SELECT 'rlow',coalesce(workspace_id,0),id,audio_rev,'','','',0,'','',0,0,0 FROM recordings WHERE rlow=1`
	}
	rows, err := db.QueryContext(ctx, query)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, token, ext, proxy, target, key string
		var ws, id, rev, rate, due, attempts int64
		var remote bool
		if err := rows.Scan(&kind, &ws, &id, &rev, &token, &ext, &proxy, &rate, &target, &key, &remote, &due, &attempts); err != nil {
			return err
		}
		retired := kind == "deleted" || strings.HasPrefix(kind, "retired_")
		attach := func(name, label string) {
			f := findings[name]
			if f == nil || f.Kind != "" || retired != (f.Issue == "retiring") {
				return
			}
			f.Kind, f.Workspace, f.Recording, f.Revision = label, ws, id, rev
			f.CleanupDue, f.CleanupAttempts = due, attempts
			if !retired {
				byRecording[id] = append(byRecording[id], f)
			}
			if target != "" && key != "" && label == kind {
				hint := &remoteHint{TargetHash: locator(target), KeyHash: locator(key), Backend: "s3"}
				if !retired {
					hint.Registered = &remote
				}
				if isVaultTarget(target) {
					hint.Backend = "worker"
					if chunks != nil {
						count := chunks(target, key)
						hint.Cache = &count
					}
				}
				f.Remote = hint
			}
		}
		prefix := strconv.FormatInt(id, 10) + "."
		switch kind {
		case "rlow":
			attach(prefix+"rlow.webm", "rlow")
		case "parts", "retired_parts":
			attach(token, kind)
		case "audio":
			attach(localKey(id, ext, token), kind)
			if proxy != "" {
				attach(prefix+"proxy."+proxy, "proxy")
			}
			if ext != "" {
				attach(prefix+"pub."+ext, "public")
			}
			if rate > 0 {
				for _, n := range peakLevels {
					attach(prefix+"peaks."+strconv.Itoa(n), "peaks")
				}
			}
		default:
			if ext != "" {
				attach(localKey(id, ext, token), kind)
			}
			if kind == "deleted" {
				if rate != 0 {
					attach(prefix+"part", kind)
				}
				for _, name := range derivatives[id] {
					attach(name, "deleted_derivative")
				}
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	jobs, err := db.QueryContext(ctx, `SELECT id,workspace_id,recording_id,kind,state,attempt FROM jobs WHERE recording_id IS NOT NULL ORDER BY id`)
	if err != nil {
		return err
	}
	defer jobs.Close()
	for jobs.Next() {
		var j relatedJob
		var ws, id int64
		if err := jobs.Scan(&j.ID, &ws, &id, &j.Kind, &j.State, &j.Attempt); err != nil {
			return err
		}
		switch j.Kind {
		case "probe", "proxy", "rlow", "peaks", "parts", "storage", "publish", "chapter", "short", "align":
		default:
			j.Kind = "other"
		}
		for _, f := range byRecording[id] {
			if ws == f.Workspace {
				f.Jobs = append(f.Jobs, j)
			}
		}
		for _, f := range scratch[j.ID][id] {
			f.Kind, f.Workspace, f.Recording = "job", ws, id
			f.Jobs = []relatedJob{j}
		}
	}
	return jobs.Err()
}
