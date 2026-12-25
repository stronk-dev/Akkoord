package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// A set three gigs share becomes three sets: the earliest gig keeps it, the
// later ones get a copy with their own Gespeeld entry, skips and
// substitutions, and the gig's set does not count as changed.
func TestOneSetPerGigMigration(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err = migrateTo(t.Context(), db, 279); err != nil {
		t.Fatal(err)
	}
	exec := func(q string) {
		t.Helper()
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO accounts(id) VALUES(10);
 INSERT INTO workspaces(id,name) VALUES(1,'River');
 INSERT INTO members(id,workspace_id,display_name,account_id,tier) VALUES(2,1,'Desk',10,'lid');
 INSERT INTO songs(id,workspace_id,title) VALUES(7,1,'Lied');
 INSERT INTO setlists(id,workspace_id,name,body_json) VALUES(3,1,'Zomerset','{"items":[{"song":7}]}'),(4,1,'Los','{"items":[]}');
 INSERT INTO events(id,workspace_id,day,part,kind,state,setlist_id) VALUES
  (50,1,'2090-07-12','avond','optreden','bevestigd',3),
  (51,1,'2090-06-05','avond','optreden','bevestigd',3),
  (52,1,'2090-08-01','middag','optreden','geschrapt',3),
  (53,1,'2090-08-02','avond','repetitie','bevestigd',4);
 INSERT INTO played(id,workspace_id,day,kind,setlist_id,setlist_name,event_id) VALUES(60,1,'2090-07-12','optreden',3,'Zomerset',50);
 INSERT INTO set_skips(setlist_id,day,song_id) VALUES(3,'2090-07-12',7),(3,'2090-06-05',7);
 INSERT INTO setlist_seen(member_id,setlist_id,seen_at) VALUES(2,3,1);
 INSERT INTO song_role_revisions(workspace_id,song_id,setlist_id,event_id,base,part_key,body) VALUES
  (1,7,3,NULL,'x','zang','[]'),(1,7,3,50,'x','bas','[]')`)
	var seq int64
	db.QueryRow(`SELECT catchup_seq FROM song_role_revisions WHERE event_id IS NULL`).Scan(&seq)
	if err = Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	check := func(q string, args ...any) {
		t.Helper()
		var ok bool
		if err := db.QueryRow(q, args...).Scan(&ok); err != nil || !ok {
			t.Fatalf("%s: %v %v", q, ok, err)
		}
	}
	check(`SELECT setlist_id=3 FROM events WHERE id=51`)
	check(`SELECT setlist_id NOT IN (3,4) FROM events WHERE id=50`)
	check(`SELECT setlist_id NOT IN (3,4) FROM events WHERE id=52`)
	check(`SELECT setlist_id=4 FROM events WHERE id=53`)
	check(`SELECT count(DISTINCT setlist_id)=4 FROM events`)
	check(`SELECT l.name='Zomerset' AND l.body_json='{"items":[{"song":7}]}' FROM events e JOIN setlists l ON l.id=e.setlist_id WHERE e.id=50`)
	check(`SELECT p.setlist_id=e.setlist_id FROM played p JOIN events e ON e.id=p.event_id WHERE p.id=60`)
	check(`SELECT EXISTS(SELECT 1 FROM set_skips k JOIN events e ON e.setlist_id=k.setlist_id AND e.day=k.day WHERE e.id=50)
	 AND EXISTS(SELECT 1 FROM set_skips WHERE setlist_id=3 AND day='2090-06-05')
	 AND NOT EXISTS(SELECT 1 FROM set_skips WHERE setlist_id=3 AND day='2090-07-12')`)
	check(`SELECT count(*)=3 FROM setlist_seen WHERE member_id=2`)
	check(`SELECT v.setlist_id=e.setlist_id AND v.retired=0 FROM song_role_revisions v JOIN events e ON e.id=v.event_id WHERE v.part_key='bas'`)
	check(`SELECT count(*)=3 AND min(catchup_seq)=? AND max(catchup_seq)=? FROM song_role_revisions WHERE event_id IS NULL AND part_key='zang'`, seq, seq)
	check(`SELECT set_changed_at=0 FROM events WHERE id=50`)
	check(`SELECT count(*)=2 AND min(catchup_seq)>0 AND min(from_set)=3 FROM set_splits`)
	check(`SELECT NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)`)
	if _, err := db.Exec(`UPDATE events SET setlist_id=3 WHERE id=53`); err == nil {
		t.Fatal("two appointments may share a set")
	}
	// The triggers the migration set aside are back.
	exec(`UPDATE events SET setlist_id=NULL WHERE id=50`)
	check(`SELECT set_changed_at>0 FROM events WHERE id=50`)
	check(`SELECT retired=1 FROM song_role_revisions WHERE part_key='bas'`)
	exec(`INSERT INTO song_role_revisions(workspace_id,song_id,base,part_key,body) VALUES(1,7,'x','gitaar','[]')`)
	check(`SELECT catchup_seq>? FROM song_role_revisions WHERE part_key='gitaar'`, seq)
}
