package store

import (
	"strings"
	"testing"
)

// The last-use measure for Lang niet gebruikt reads authored activity through
// the 0104 indexes: one lookup per member, never a scan of messages,
// revisions or recordings.
func TestLastActiveUsesIndexes(t *testing.T) {
	s := cellStore(t)
	rows, err := s.DB.Query(`EXPLAIN QUERY PLAN SELECT ` + lastActiveSQL + ` FROM accounts a`)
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
	for _, idx := range []string{"members_account", "messages_author", "messages_author_account", "revisions_author", "recordings_uploader"} {
		if !strings.Contains(all, idx) {
			t.Errorf("plan does not use %s:\n%s", idx, all)
		}
	}
	for _, line := range plan {
		if strings.HasPrefix(line, "SCAN") && !strings.HasPrefix(line, "SCAN a") {
			t.Errorf("full scan in %q:\n%s", line, all)
		}
	}
}
