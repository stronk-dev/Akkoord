package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// Upgrade a working crew board, including its unique confirmed assignment.
// No one should gain a standing seat or lose an existing one-night job.
func TestCrewSeatMigration(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err = migrateTo(t.Context(), db, 192); err != nil {
		t.Fatal(err)
	}
	exec := func(q string) {
		t.Helper()
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO accounts(id) VALUES(10),(20),(30);
 INSERT INTO workspaces(id,name) VALUES(1,'River');
 INSERT INTO members(id,workspace_id,display_name,account_id,tier) VALUES(2,1,'Desk',10,'lid');
 INSERT INTO events(id,workspace_id,day,part,kind,state) VALUES(5,1,'2090-06-05','avond','optreden','bevestigd');
 INSERT INTO crew_jobs(id,workspace_id,event_id,role) VALUES(8,1,5,'sound');
 INSERT INTO crew_helpers(id,job_id,member_id,account_id,state) VALUES(40,8,2,10,'confirmed')`)
	if err = Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	check := func(q string) {
		t.Helper()
		var ok bool
		if err := db.QueryRow(q).Scan(&ok); err != nil || !ok {
			t.Fatalf("%s: %v %v", q, ok, err)
		}
	}
	check(`SELECT NOT EXISTS(SELECT 1 FROM crew_seats)
 AND EXISTS(SELECT 1 FROM crew_active WHERE id=40 AND state='confirmed' AND member_id=2 AND seat_id IS NULL)`)
	exec(`INSERT INTO crew_seats(id,workspace_id,role,state,account_id) VALUES(91,1,'sound','active',20);
 INSERT INTO crew_helpers(job_id,seat_id,account_id,state) VALUES(8,91,20,'asked')`)
	check("SELECT count(*)=2 AND max(id)>40 FROM crew_active")
	for _, q := range []string{
		"UPDATE crew_helpers SET state='confirmed' WHERE seat_id=91",
		"INSERT INTO crew_helpers(job_id,account_id,state) VALUES(8,30,'pending')",
		"INSERT INTO crew_helpers(job_id,account_id,member_id,seat_id,state) VALUES(8,30,2,91,'pending')",
		"INSERT INTO crew_helpers(job_id,account_id,member_id,state) VALUES(8,30,2,'asked')",
	} {
		if _, err := db.Exec(q); err == nil {
			t.Fatalf("invalid assignment allowed: %s", q)
		}
	}
	// A single cancelled job notifies both audiences through their own
	// identity. Neither notice should be copied to the other channel.
	exec("SAVEPOINT cancellation")
	exec("DELETE FROM crew_jobs WHERE id=8")
	check(`SELECT count(*)=1 AND max(member_id)=2 FROM notices WHERE kind='crew' AND what='ended'`)
	check(`SELECT count(*)=1 AND max(account_id)=20 AND max(crew_seat)=91 FROM scene_notices WHERE kind='crew' AND what='ended'`)
	exec("ROLLBACK TO cancellation")
	exec("RELEASE cancellation")
	exec("UPDATE accounts SET deleted_at=unixepoch() WHERE id=20")
	check("SELECT count(*)=1 AND max(id)=40 FROM crew_active")
	check("SELECT NOT EXISTS(SELECT 1 FROM crew_seats) AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)")
}
