package store

import (
	"strings"
	"testing"
)

// A member's last sign of life (Stil geworden) is one index lookup per
// source: the sweep runs every minute, so never a scan of messages,
// revisions, recordings or answers.
func TestMemberActiveUsesIndexes(t *testing.T) {
	s := cellStore(t)
	rows, err := s.DB.Query(`EXPLAIN QUERY PLAN SELECT ` + memberActiveSQL + ` FROM members m`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		plan = append(plan, detail)
	}
	all := strings.Join(plan, "\n")
	for _, idx := range []string{"messages_author", "revisions_author", "recordings_uploader"} {
		if !strings.Contains(all, idx) {
			t.Errorf("plan does not use %s:\n%s", idx, all)
		}
	}
	for _, line := range plan {
		if strings.HasPrefix(line, "SCAN") && !strings.HasPrefix(line, "SCAN m") {
			t.Errorf("full scan in %q:\n%s", line, all)
		}
	}
}
