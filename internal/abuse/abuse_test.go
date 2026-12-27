package abuse

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func listOf(count int, extra ...string) string {
	var b strings.Builder
	b.WriteString("# comment\n\n")
	for i := range count {
		fmt.Fprintf(&b, "burner-%d.example\n", i)
	}
	for _, d := range extra {
		b.WriteString(d + "\n")
	}
	return b.String()
}

func serve(t *testing.T, status int, body string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") != "Akkoord" || r.URL.RawQuery != "" || r.Header.Get("Cookie") != "" {
			w.WriteHeader(http.StatusTeapot)
			return
		}
		w.WriteHeader(status)
		w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestVendoredListRefusesKnownDomainsOnly(t *testing.T) {
	var d Disposable
	if VendoredCount() < 5000 {
		t.Fatalf("vendored list has %d domains", VendoredCount())
	}
	for addr, want := range map[string]bool{
		"a@mailinator.com": true, "a@MAILINATOR.com.": true, "a@sub.yopmail.com": true,
		"a@gmail.com": false, "a@example.nl": false, "geen-adres": false,
	} {
		if got := d.Listed(addr, nil); got != want {
			t.Errorf("Listed(%q) = %v, want %v", addr, got, want)
		}
	}
	// The admin's allow list wins, for the domain and below it.
	if d.Listed("a@mailinator.com", []string{"Mailinator.com"}) || d.Listed("a@x.mailinator.com", []string{"mailinator.com"}) {
		t.Fatal("an allowed domain is refused")
	}
}

func TestDisposableRefreshOnlyAdds(t *testing.T) {
	srv := serve(t, 200, listOf(200, "Fresh-Burner.example", "gmail.com", "privaterelay.appleid.com", "simplelogin.com", "addy.io", "com", "co.uk", "it.com", "github.io"))
	d := Disposable{Sources: []Source{{URL: srv.URL, MinDomains: 100}}}
	now := time.Unix(1_800_000_000, 0)
	if err := d.Refresh(context.Background(), srv.Client(), "Akkoord", now); err != nil {
		t.Fatal(err)
	}
	for addr, want := range map[string]bool{
		"a@fresh-burner.example": true, "a@sub.fresh-burner.example": true, "a@mailinator.com": true,
		"a@gmail.com": false, "a@privaterelay.appleid.com": false, "a@simplelogin.com": false, "a@addy.io": false,
		"a@business.com": false, "a@business.co.uk": false, "a@business.it.com": false, "a@someone.github.io": false,
	} {
		if got := d.Listed(addr, nil); got != want {
			t.Errorf("after refresh Listed(%q) = %v, want %v", addr, got, want)
		}
	}
	extra, at := d.Downloaded()
	if extra != 201 || at != now.Unix() {
		t.Fatalf("downloaded %d at %d", extra, at)
	}

	// A bad download keeps the last good copy and says so.
	for name, c := range map[string]struct {
		status int
		body   string
	}{
		"server error": {500, listOf(200)},
		"truncated":    {200, listOf(20)},
		"html":         {200, strings.Repeat("<p>not a list</p>\n", 500)},
		"too many":     {200, listOf(maxListDomains + 1)},
		"too large":    {200, listOf(200) + strings.Repeat("#", maxListBytes)},
	} {
		bad := serve(t, c.status, c.body)
		d.Sources = []Source{{URL: bad.URL, MinDomains: 100}}
		if err := d.Refresh(context.Background(), bad.Client(), "Akkoord", now.Add(time.Hour)); err == nil {
			t.Errorf("%s: refresh succeeded", name)
		}
		if !d.Listed("a@fresh-burner.example", nil) {
			t.Errorf("%s: the last good download was dropped", name)
		}
	}
	if _, at := d.Downloaded(); at != now.Unix() {
		t.Fatalf("a failed refresh moved the fetch time to %d", at)
	}
	d.Forget()
	if d.Listed("a@fresh-burner.example", nil) || !d.Listed("a@mailinator.com", nil) {
		t.Fatal("Forget must drop downloads and keep the vendored list")
	}
}

func TestMailServerCheck(t *testing.T) {
	ctx := context.Background()
	asked := ""
	lookup := func(hosts ...string) MXLookup {
		return func(_ context.Context, name string) ([]*net.MX, error) {
			asked = name
			var out []*net.MX
			for _, h := range hosts {
				out = append(out, &net.MX{Host: h})
			}
			return out, nil
		}
	}
	if !DisposableMailServer(ctx, lookup("MX.MailDrop.cc."), "a@brand-new.example") || asked != "brand-new.example." {
		t.Fatalf("a disposable mail server was not recognised (asked %q)", asked)
	}
	if DisposableMailServer(ctx, lookup("route1.mx.cloudflare.net."), "a@shop.example") {
		t.Fatal("an ordinary mail host refused")
	}
	failing := func(context.Context, string) ([]*net.MX, error) { return nil, errors.New("SERVFAIL") }
	if DisposableMailServer(ctx, failing, "a@x.example") {
		t.Fatal("a failed lookup refused someone")
	}
	slow := func(ctx context.Context, _ string) ([]*net.MX, error) {
		time.Sleep(MXTimeout + 500*time.Millisecond)
		return []*net.MX{{Host: "mx.maildrop.cc."}}, nil
	}
	start := time.Now()
	if DisposableMailServer(ctx, slow, "a@x.example") {
		t.Fatal("a slow lookup refused someone")
	}
	if took := time.Since(start); took > MXTimeout+300*time.Millisecond {
		t.Fatalf("the check waited %v", took)
	}
}

func TestTorList(t *testing.T) {
	var b strings.Builder
	for i := range 150 {
		fmt.Fprintf(&b, "185.220.%d.%d\n", i/250, i%250+1)
	}
	srv := serve(t, 200, b.String())
	tor := Tor{URL: srv.URL}
	now := time.Unix(1_800_000_000, 0)
	if err := tor.Refresh(context.Background(), srv.Client(), "Akkoord", now); err != nil {
		t.Fatal(err)
	}
	exit := netip.MustParseAddr("185.220.0.5")
	if !tor.Exit(exit, now) || tor.Exit(netip.MustParseAddr("192.0.2.1"), now) {
		t.Fatal("exit check")
	}
	if tor.Exit(exit, now.Add(TorMaxAge+time.Minute)) {
		t.Fatal("a list older than a week still refuses")
	}
	bad := serve(t, 200, "<html>nope</html>")
	tor.URL = bad.URL
	if err := tor.Refresh(context.Background(), bad.Client(), "Akkoord", now.Add(time.Hour)); err == nil || !tor.Exit(exit, now.Add(time.Hour)) {
		t.Fatal("a bad download must fail and keep the last good list")
	}
	if n, at := tor.State(); n != 150 || at != now.Unix() {
		t.Fatalf("state %d %d", n, at)
	}
}

func TestGuardBansAfterProbingAndEscalates(t *testing.T) {
	var g Guard
	ip := netip.MustParseAddr("203.0.113.7")
	now := time.Unix(1_800_000_000, 0)
	// One trap path, even hit twice, is no ban; a second distinct one within ten minutes is.
	if g.Trap(ip, "/.env", now) || g.Trap(ip, "/.env", now.Add(time.Minute)) {
		t.Fatal("one trap path banned")
	}
	if !g.Trap(ip, "/wp-login.php", now.Add(2*time.Minute)) {
		t.Fatal("two distinct trap paths did not ban")
	}
	b, ok := g.Banned(ip, now.Add(3*time.Minute))
	if !ok || b.Until-b.Since != 3600 || b.Reason != ReasonTrap || b.Key != "203.0.113.7" {
		t.Fatalf("first ban %+v", b)
	}
	// Expired: free again; the next lasts four hours, then a day, never more.
	later := now.Add(2 * time.Hour)
	if _, ok := g.Banned(ip, later); ok {
		t.Fatal("ban outlived its hour")
	}
	g.Trap(ip, "/.git/config", later)
	g.Trap(ip, "/xmlrpc.php", later)
	if b, _ := g.Banned(ip, later); b.Until-b.Since != 4*3600 || b.Step != 2 {
		t.Fatalf("second ban %+v", b)
	}
	for i, d := range []time.Duration{24 * time.Hour, 24 * time.Hour} {
		later = later.Add(25 * time.Hour)
		g.Trap(ip, "/a.php", later)
		g.Trap(ip, "/b.php", later)
		if b, _ := g.Banned(ip, later); b.Until-b.Since != int64(d/time.Second) {
			t.Fatalf("ban %d lasts %ds", i+3, b.Until-b.Since)
		}
	}
	// Seven clean days reset the steps.
	later = later.Add(24*time.Hour + cleanReset + time.Hour)
	g.Trap(ip, "/a.php", later)
	g.Trap(ip, "/b.php", later)
	if b, _ := g.Banned(ip, later); b.Step != 1 {
		t.Fatalf("after a clean week: step %d", b.Step)
	}
	// Opheffen ends it.
	if !g.Lift("203.0.113.7", later) {
		t.Fatal("lift")
	}
	if _, ok := g.Banned(ip, later); ok {
		t.Fatal("lifted ban still refuses")
	}
	c := g.Counts(later)
	if c[LayerTrap].Day != 2 || c[LayerBanned].Day != 1 || c[LayerBanned].Week < 1 {
		t.Fatalf("counts %+v", c)
	}
}

func TestGuardLockoutsAndAdminAddress(t *testing.T) {
	var g Guard
	ip := netip.MustParseAddr("2001:db8:1:2::")
	now := time.Unix(1_800_000_000, 0)
	if g.Lockout(ip, now) || g.Lockout(ip, now.Add(time.Minute)) {
		t.Fatal("two lockouts banned")
	}
	if g.Lockout(ip, now.Add(2*time.Hour)) {
		t.Fatal("lockouts outside the hour banned")
	}
	g.Lockout(ip, now.Add(2*time.Hour+time.Minute))
	if !g.Lockout(ip, now.Add(2*time.Hour+2*time.Minute)) {
		t.Fatal("three lockouts within the hour did not ban")
	}
	if b, _ := g.Banned(ip, now.Add(2*time.Hour+3*time.Minute)); b.Key != "2001:db8:1:2::/64" || b.Reason != ReasonLockout {
		t.Fatalf("ban %+v", b)
	}
	// The admin's own address: a ban lifts and none begins.
	g.Admin(ip, now.Add(2*time.Hour+4*time.Minute))
	if _, ok := g.Banned(ip, now.Add(2*time.Hour+5*time.Minute)); ok {
		t.Fatal("the admin's address is banned")
	}
	at := now.Add(3 * time.Hour)
	g.Trap(ip, "/a.php", at)
	if g.Trap(ip, "/b.php", at) {
		t.Fatal("the admin's address got a ban")
	}
}

// An address many visitors share (a proxy that is not trusted, a LAN, CGNAT)
// is never banned, so one prober cannot shut everyone out.
func TestGuardNeverBansSharedAddresses(t *testing.T) {
	var g Guard
	now := time.Unix(1_800_000_000, 0)
	for _, a := range []string{"127.0.0.1", "10.1.2.3", "172.30.80.2", "192.168.1.5", "100.64.0.9", "::1", "fe80::1", "fd00::1"} {
		ip := netip.MustParseAddr(a)
		g.Trap(ip, "/.env", now)
		if g.Trap(ip, "/wp-login.php", now) {
			t.Errorf("%s was banned", a)
		}
	}
	for range SendsPerDay + 1 {
		if !g.Send(netip.MustParseAddr("127.0.0.1"), "follow", now) {
			t.Fatal("a shared address was limited")
		}
	}
	if !Shared(netip.MustParseAddr("::ffff:10.0.0.1")) || Shared(netip.MustParseAddr("203.0.113.7")) {
		t.Fatal("Shared")
	}
}

func TestGuardSendsPerFamily(t *testing.T) {
	var g Guard
	ip, other := netip.MustParseAddr("198.51.100.4"), netip.MustParseAddr("198.51.100.5")
	now := time.Unix(1_800_000_000, 0)
	for i := range SendsPerHour {
		if !g.Send(ip, "follow", now.Add(time.Duration(i)*time.Second)) {
			t.Fatalf("send %d refused", i+1)
		}
	}
	if g.Send(ip, "follow", now.Add(time.Minute)) {
		t.Fatal("sixth send in the hour admitted")
	}
	if !g.Send(ip, "melden", now.Add(time.Minute)) || !g.Send(other, "follow", now.Add(time.Minute)) {
		t.Fatal("another family or client shares the limit")
	}
	// Over the day: 20 at most, even spread over hours.
	at := now
	sent := SendsPerHour
	for h := 1; h < 24; h++ {
		at = now.Add(time.Duration(h) * time.Hour)
		for g.Send(ip, "follow", at) {
			sent++
		}
	}
	if sent != SendsPerDay {
		t.Fatalf("%d sends in a day", sent)
	}
	if g.Counts(at)[LayerRate].Day == 0 {
		t.Fatal("refused sends are not counted")
	}
}
