package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestAanhangFollowMigration(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err = migrateTo(t.Context(), db, 195); err != nil {
		t.Fatal(err)
	}
	exec := func(q string) {
		t.Helper()
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO accounts(id) VALUES(10),(20),(30),(40),(50),(60);
 INSERT INTO workspaces(id,name) VALUES(1,'River');
 INSERT INTO members(id,workspace_id,display_name,account_id,tier) VALUES
 (1,1,'Mira',10,'lid'),(2,1,'Noa',20,'aanhang'),(3,1,'Sam',30,'aanhang'),
 (4,1,'Bo',40,'invaller'),(5,1,'Lien',50,'aanhang');
 UPDATE members SET removed_at=1 WHERE id=5;
 INSERT INTO band_follows(account_id,workspace_id,created_at) VALUES(30,1,7)`)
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
	check(`SELECT count(*)=2 AND sum(via='aanhang' AND account_id=20)=1 AND sum(via='self' AND account_id=30 AND created_at=7)=1 FROM band_follows`)
	check(`SELECT count(*)=1 AND max(kind)='aanhang' AND max(account_id)=20 AND max(workspace_id)=1 FROM scene_notices`)
	exec(`UPDATE members SET removed_at=10 WHERE tier='aanhang'`)
	check(`SELECT count(*)=1 AND max(account_id)=30 FROM band_follows`)
	exec(`UPDATE members SET removed_at=NULL WHERE id=2; UPDATE members SET tier='invaller' WHERE id=2; UPDATE members SET tier='aanhang' WHERE id=2`)
	check(`SELECT count(*)=1 FROM scene_notices WHERE kind='aanhang' AND account_id=20`)
	exec(`UPDATE members SET account_id=60 WHERE id=2`)
	check(`SELECT count(*)=1 AND max(account_id)=60 FROM band_follows WHERE via='aanhang'`)
	exec(`DELETE FROM members WHERE id=2`)
	check(`SELECT NOT EXISTS(SELECT 1 FROM band_follows WHERE via='aanhang') AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)`)
}
