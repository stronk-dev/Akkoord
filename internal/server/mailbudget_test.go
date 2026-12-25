package server

import (
	"context"
	"errors"
	"testing"

	"github.com/stronk-dev/akkoord/internal/mail"
)

// M50 (A2 ROB-2): mail a stranger can cause (a follow confirmation from the
// public form, a report receipt from /melden) has its own small hourly
// budget and never uses up the shared cap the bands' notices need; a
// recovery link, like a security notice, never waits for the cap.
func TestMailBudgets(t *testing.T) {
	e, anna, _, _ := noticeEnv(t)
	ctx := context.Background()
	var cfg struct{ Rev int64 }
	want(t, anna.do("GET", "/api/admin/mail", nil, &cfg), 200)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": cfg.Rev, "hourly": 5}, nil), 200)
	st, ok := e.m.ready(ctx)
	if !ok || st.Hourly != 5 {
		t.Fatalf("mail ready with a cap of 5: %v %d", ok, st.Hourly)
	}
	send := func(kind string) error {
		return e.m.deliver(ctx, st, 0, kind, "iemand@example.org", mail.Message{Subject: "x", Body: "x"})
	}
	fill := func(kind string, n int) {
		t.Helper()
		e.st.DB.Exec(`DELETE FROM mail_sent`)
		at := e.m.now().Unix() - 60
		for i := 0; i < n; i++ {
			if _, err := e.st.DB.Exec(`INSERT INTO mail_sent(kind, outcome, at) VALUES (?, 'sent', ?)`, kind, at); err != nil {
				t.Fatal(err)
			}
		}
	}

	// A wave of no-script follow confirmations fills the public budget only.
	fill("follow_slow", publicMailHourly)
	if err := send("follow_slow"); !errors.Is(err, errMailLimit) {
		t.Fatalf("no-script follow confirmations past their own budget: %v", err)
	}
	if err := send("melden"); !errors.Is(err, errMailLimit) {
		t.Fatalf("report receipts share the public budget: %v", err)
	}
	if err := send("follow_confirm"); err != nil {
		t.Fatalf("a follow confirmation with the gate's work done has its own budget: %v", err)
	}
	if err := send("notices"); err != nil {
		t.Fatalf("the bands' notices still go after a wave of public mail: %v", err)
	}
	fill("follow_confirm", workedMailHourly)
	if err := send("follow_confirm"); !errors.Is(err, errMailLimit) {
		t.Fatalf("worked follow confirmations past their budget: %v", err)
	}
	if err := send("notices"); err != nil {
		t.Fatalf("worked confirmations never use the shared cap: %v", err)
	}

	// The shared cap is full: public mail and recovery still go.
	fill("notices", 5)
	if err := send("notices"); !errors.Is(err, errMailLimit) {
		t.Fatalf("the shared cap holds: %v", err)
	}
	if err := send("follow_slow"); err != nil {
		t.Fatalf("a follow confirmation has its own budget: %v", err)
	}
	if err := send("recover"); err != nil {
		t.Fatalf("a recovery link never waits for the cap: %v", err)
	}
	if err := send("security"); err != nil {
		t.Fatalf("a security notice never waits for the cap: %v", err)
	}
}
