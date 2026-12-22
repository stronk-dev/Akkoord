package store

import (
	"context"
	"testing"
)

// A musician's card recording kept on a machine counts like any other
// object there: the machine's count, the duty check and its retirement.
func TestCardRecordingsOnAMachine(t *testing.T) {
	ctx := context.Background()
	s, _, _ := jobFixture(t)
	const target = "worker-0123456789abcdef0123456789abcdef"
	if _, err := s.DB.Exec(`INSERT INTO machines(id,name,created_at) VALUES('m_kelder','kelder',1)`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(`INSERT INTO accounts DEFAULT VALUES`); err != nil {
		t.Fatal(err)
	}
	before := s.RemoteObjects(ctx, target)
	if _, err := s.DB.Exec(`INSERT INTO card_recordings(account_id,size,created_at,updated_at,object_key,target,digest,local_ok,remote_ok)
 VALUES((SELECT max(id) FROM accounts),100,1,1,'k-card',?,'d',0,1)`, target); err != nil {
		t.Fatal(err)
	}
	if n := s.RemoteObjects(ctx, target); n != before+1 {
		t.Fatalf("RemoteObjects: %d, want %d", n, before+1)
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	inUse, err := RecordingsInUse(ctx)(tx)
	tx.Rollback()
	if err != nil || !inUse {
		t.Fatalf("RecordingsInUse: %v %v", inUse, err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "class:recordings", true, -1, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RetireMachine(ctx, CLI, "m_kelder", -1); err == nil {
		t.Fatal("retired a machine that keeps a card recording")
	}
}
