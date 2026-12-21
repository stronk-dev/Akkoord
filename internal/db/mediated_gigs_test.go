package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestMediatedGigsUpgrade(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := migrateTo(t.Context(), db, 150); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO workspaces(id,name) VALUES (1,'De Band');
 INSERT INTO events(id,workspace_id,day,part,kind,state,start,place,details) VALUES
 (1,1,'2030-10-10','avond','optreden','bevestigd','20:00','Houten','{"soundcheck":"18:00"}'),
 (2,1,'2030-10-10','avond','optreden','optie','19:00','Eigen zaal','{"set_start":"22:30"}'),
 (3,1,'2030-10-10','avond','optreden','bevestigd','20:00','Houten','{}');
 INSERT INTO crew_jobs(workspace_id,event_id,role) VALUES (1,3,'sound');
 INSERT INTO evening_requests(id,status_hash,state,kind,day,start,end_time,place,town,name,phone,created_at,expires_at,proposal_at)
 SELECT id,randomblob(32),'rond','feest',day,'20:00','23:59','Feestzaal','Houten','Maja','0600000000',1,2,1 FROM events;
 INSERT INTO evening_asks(request_id,workspace_id,asked_at,deadline,answer,role,event_id)
 SELECT id,1,1,2,'interesse','gekozen',id FROM events;
 INSERT INTO evening_lines(request_id,workspace_id,party,set_start,set_end)
 SELECT id,1,'band','22:15','23:15' FROM events;`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	var ok bool
	err = db.QueryRow(`SELECT EXISTS(SELECT 1 FROM events WHERE id=1 AND start='22:15' AND place='Feestzaal' AND json_extract(details,'$.set_start')='22:15' AND json_extract(details,'$.soundcheck')='18:00')
 AND EXISTS(SELECT 1 FROM events WHERE id=2 AND start='19:00' AND place='Eigen zaal' AND json_extract(details,'$.set_start')='22:30')
 AND EXISTS(SELECT 1 FROM crew_jobs WHERE event_id=3)`).Scan(&ok)
	if err != nil || !ok {
		t.Fatalf("upgrade lost the set, an override or a crew job: %v", err)
	}
}
