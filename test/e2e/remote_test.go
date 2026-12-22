package e2e

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
)

// The runner's slot claim (claim_slot in remote.sh) against stand-ins for
// systemctl and systemd-run. The systemd-run stand-in refuses a unit name
// that is already loaded, as systemd does, so a racy claim shows up as that
// error. flock is the real one when installed; elsewhere a perl stand-in
// takes the same kind of lock on the inherited descriptor.
func claimEnv(t *testing.T) (env []string, units string) {
	t.Helper()
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("needs bash")
	}
	dir := t.TempDir()
	bin, units, locks := filepath.Join(dir, "bin"), filepath.Join(dir, "units"), filepath.Join(dir, "locks")
	for _, d := range []string{bin, units, locks} {
		if err := os.Mkdir(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	stubs := map[string]string{
		"systemctl": `case "$1" in
  reset-failed) exit 0 ;;
  show) for u; do :; done; [ -d "$UNITS/$u" ] && echo loaded || echo not-found ;;
  *) exit 1 ;;
esac`,
		"systemd-run": `u=${1#--unit=}
mkdir "$UNITS/$u" 2>/dev/null || { echo "Unit $u.service was already loaded or has a fragment file." >&2; exit 1; }
sleep 1
rmdir "$UNITS/$u"
echo "ran $u"`,
	}
	if _, err := exec.LookPath("flock"); err != nil {
		if _, err := exec.LookPath("perl"); err != nil {
			t.Skip("needs flock or perl")
		}
		stubs["flock"] = `[ "$1" = -n ] && [ "$2" = 9 ] || exit 2
exec perl -MFcntl=:flock -e 'open(my $fh, ">&=", 9) or exit 2; flock($fh, LOCK_EX|LOCK_NB) or exit 1'`
	}
	for name, body := range stubs {
		if err := os.WriteFile(filepath.Join(bin, name), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	env = append(os.Environ(), "PATH="+bin+":"+os.Getenv("PATH"), "UNITS="+units, "AKKOORD_E2E_LOCKDIR="+locks)
	return env, units
}

type claimRun struct {
	slot, out, errOut string
	code              int
}

func claim(t *testing.T, env []string, slots string) claimRun {
	cmd := exec.Command("bash", "remote.sh", "--claim", slots, "--quiet", "/bin/true")
	cmd.Env = env
	var out, errOut bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errOut
	r := claimRun{code: 0}
	if err := cmd.Run(); err != nil {
		var ee *exec.ExitError
		if !errors.As(err, &ee) {
			t.Error(err)
		}
		r.code = ee.ExitCode()
	}
	r.out, r.errOut = out.String(), errOut.String()
	if first, _, _ := strings.Cut(r.out, "\n"); strings.HasPrefix(first, "akkoord-e2e-slot ") {
		r.slot = strings.TrimPrefix(first, "akkoord-e2e-slot ")
	}
	return r
}

func claimAll(t *testing.T, env []string, n int, slots string) []claimRun {
	runs := make([]claimRun, n)
	var wg sync.WaitGroup
	for i := range runs {
		wg.Add(1)
		go func() { defer wg.Done(); runs[i] = claim(t, env, slots) }()
	}
	wg.Wait()
	for _, r := range runs {
		if strings.Contains(r.errOut, "already loaded") {
			t.Errorf("two runs took one slot: %q", r.errOut)
		}
	}
	return runs
}

func TestRemoteSlotClaimIsAtomic(t *testing.T) {
	env, _ := claimEnv(t)
	runs := claimAll(t, env, 3, "1 2 3")
	var got []string
	for _, r := range runs {
		if r.code != 0 || !strings.Contains(r.out, "ran akkoord-e2e-"+r.slot) {
			t.Errorf("run failed: code %d, out %q, err %q", r.code, r.out, r.errOut)
		}
		got = append(got, r.slot)
	}
	sort.Strings(got)
	if strings.Join(got, " ") != "1 2 3" {
		t.Errorf("slots %v, want 1 2 3 once each", got)
	}
}

func TestRemoteSlotClaimBusy(t *testing.T) {
	env, _ := claimEnv(t)
	busy, ran := 0, map[string]bool{}
	for _, r := range claimAll(t, env, 4, "1 2 3") {
		switch {
		case r.code == 75 && strings.TrimSpace(r.out) == "akkoord-e2e-busy":
			busy++
		case r.code == 0 && r.slot != "" && !ran[r.slot]:
			ran[r.slot] = true
		default:
			t.Errorf("unexpected run: code %d, out %q, err %q", r.code, r.out, r.errOut)
		}
	}
	if busy != 1 || len(ran) != 3 {
		t.Errorf("busy %d, ran %v; want one busy and three slots", busy, ran)
	}
	// Every lock went with its run: all three slots are free again.
	for _, s := range []string{"1", "2", "3"} {
		if r := claim(t, env, s); r.slot != s || r.code != 0 {
			t.Errorf("slot %s not free after the runs: %+v", s, r)
		}
	}
}

// A unit that outlived its holder (lost connection) keeps its slot, a lock
// file left behind does not, and the wide slot claims by name.
func TestRemoteSlotClaimSkipsLiveUnit(t *testing.T) {
	env, units := claimEnv(t)
	if err := os.Mkdir(filepath.Join(units, "akkoord-e2e-1"), 0o755); err != nil {
		t.Fatal(err)
	}
	if r := claim(t, env, "1 2"); r.slot != "2" || r.code != 0 {
		t.Errorf("want slot 2 beside a live unit, got %+v", r)
	}
	if r := claim(t, env, "1"); r.code != 75 {
		t.Errorf("want busy with only a live unit, got %+v", r)
	}
	if r := claim(t, env, "full"); r.slot != "full" || r.code != 0 {
		t.Errorf("want the wide slot, got %+v", r)
	}
}

// The audit crawler's settings reach the remote job (remote.sh audit_env and
// load_audit_env), so a remote crawl can be narrowed with AUDIT_SURFACES. An
// empty value is left out, so the crawler's default holds, and only AUDIT_*
// names the crawler reads pass.
func TestRemoteAuditEnv(t *testing.T) {
	run := func(env []string, args ...string) (string, int) {
		cmd := exec.Command("bash", append([]string{"remote.sh", "--audit-env"}, args...)...)
		cmd.Env = env
		out, err := cmd.Output()
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return string(out), ee.ExitCode()
		} else if err != nil {
			t.Fatal(err)
		}
		return string(out), 0
	}
	base := []string{}
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, "AUDIT_") {
			base = append(base, kv)
		}
	}
	none, _ := run(base)
	if strings.TrimSpace(none) != "-" {
		t.Errorf("no settings: want -, got %q", none)
	}
	token, code := run(append(base, "AUDIT_SURFACES=^(overleg/(topics|newspace)|afscheid)$", "AUDIT_ROLES=lid,invaller", "AUDIT_ACTIONS=", "AUDIT_SELECTED=1", "AUDIT_OUT=/elsewhere"))
	if code != 0 {
		t.Fatalf("encode: exit %d", code)
	}
	got, code := run(base, strings.TrimSpace(token))
	want := "AUDIT_ROLES=lid,invaller\nAUDIT_SURFACES=^(overleg/(topics|newspace)|afscheid)$\n"
	if code != 0 || got != want {
		t.Errorf("round trip: exit %d, got %q, want %q", code, got, want)
	}
	if _, code := run(base, "SE9NRT0veAo="); code == 0 { // HOME=/x
		t.Error("a name outside the audit settings was exported")
	}
	if _, code := run(base, "not base64!"); code == 0 {
		t.Error("an invalid token was accepted")
	}
}
