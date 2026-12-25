package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/store"
)

const adminHelp = `akkoord admin COMMAND -data akkoord.db [flags]   (every change is in the audit log as "CLI")

Update approval bridge (JSON on stdin):
  update ACTION -data PATH      designate, publish, status, policy, approve, withdraw, retry, reserve, confirm, finish
Admins:
  claim                         print a one-time code (10 min); type it signed in under Ik → Account → Beheerder worden
  list [-q TEXT] [-admins]      accounts with their names and bands (find an id here)
  grant -account N              make an account admin
  revoke -account N             take it away (never the last admin)
Hand-over to another operator (SELFHOST.md, Handing the server over; Beheer → Inrichten → Server overdragen of stoppen):
  handover-check                what a next operator needs: a second admin, who runs it, the privacy text,
                                the admin card (Beheerderskaart: checked, recent, complete)
                                (the backup and -public-url are checked in Beheer)
  card                          the Beheerderskaart: what admins typed, its machines and its state
                                (the server's own facts are in Beheer)
  export-settings               the server's settings as JSON on stdout, without secrets
  handover -account N -from M   make N admin and take it from M (N first: never without an admin)
Stopping the server (every band sees the notice; read-only from the first date, closed after the last day):
  shutdown                      the plan, if any
  shutdown -readonly YYYY-MM-DD -final YYYY-MM-DD -message TEXT
                                plan or change it (reminders to download go out again)
  shutdown -cancel [-force]     cancel it until the last day has passed; -force also after, to reopen
Long-unused accounts (Beheer → Mensen → Lang niet gebruikt; nothing goes on its own):
  inactive [-months N]          accounts unused for the threshold (or N months, 3–120), longest unused first
  delete-inactive -account N -confirm verwijderen
                                delete one with Account verwijderen's defaults (refused if used within the threshold)
Getting an account back (last resort; Beheer → Accounts → Terugzetcode, DESIGN §6.3):
  recover -account N -note TEXT a single-use return code (24 h) for that account, shown once. The person types
                                it in Inloggen on a new device; after 72 hours that new account folds into
                                account N and N's devices and sign-in ways are wiped. N's devices and confirmed
                                e-mail hear of it at once; only a passkey, password or phrase of N can stop it.
                                -note: how you checked it is that person (audit log; no contact details)
  recover                       open return codes, then the last that ended
  recover -stop ID              stop one
Bemiddeling (the mediated evening; a role separate from admin):
  mediator -account N [-off]    grant the Bemiddelaar role (-off: take it away)
Switches (never sign-in, passkeys, passwords or reclaim):
  status                        pauses, access mode and numbers
  pause -what invites|join|bands|requests [-message TEXT]
  unpause -what invites|join|bands|requests
  access -mode open|allowlist
  set [-bands-per-week N] [-pow-bits N] [-inactive-months N] [-card-quota-mb N]
  set push on|off               browser notifications via the browsers' push services (Web Push);
                                off: only notifications while Akkoord is open in a tab
  set public_agenda on|off      the public agenda /uitagenda with its iCal and RSS feeds;
                                off: they answer 404 and bands cannot mark events Openbaar
  set frameworks on|off         pause or resume the configured video connector
  set public_discover on|off    public own-work releases at /luisteren and its RSS feed (default off)
  set mail on|off               e-mail through the configured relay (Beheer → Inrichten → E-mail);
                                off: nothing is sent and recovery by e-mail stops; addresses stay
  set version_check on|off      once a day ask api.github.com for the newest release tag and tell
                                the admins of a newer one; nothing else is sent (default off)
The bar on every page (deploy.sh sets one during a deploy):
  notice -message TEXT [-minutes N]   show it (N: ends by itself after N minutes)
  notice -clear                 take it away
Optional local music catalogue:
  refresh-index [-musicbrainz=true|false] [-scope links|all]
                [-chordonomicon=true|false] [-choco=true|false]
                [-cadence weekly|monthly] [-configure-only]
Machines (Beheer → Machines; the app needs -machines-listen):
  machine code -name NAME [-ttl 30m] [-json]   a single-use join code (at most 24h); shown once
  machine list [-json]          enrolled machines: state, version, last contact, offers, duties
  machine duty -name NAME [-add D,…] [-remove D,…]   duties: class:recordings, class:catalogue, class:backups, job:parts, job:peaks, …
  machine pause NAME|ID         no new work for it (duties stay); this server takes over after the fallback delay
  machine resume NAME|ID        give it work again
  machine revoke -name NAME|ID  takes its access away at once; a new code is the only way back
  machine source -name NAME|ID -from ADDR|PREFIX|any   where it may dial from
  machine replace FROM TO [-yes] [-json]   Vervangen door: every duty of FROM to TO (recordings and backups copied and checked, the catalogue built anew); without -yes only the preview
  machine replace status|retry|stop|cleanup   follow the replacement the running server carries out; cleanup deletes what a stopped one left
  machine repoint-code [-json]  after a restore onto another host: the code that points linked machines
                                at this server's listener (on each: akkoord machine repoint -code …)
Database backups (on the machine with the duty class:backups; akkoord admin backup help):
  backup list | run | restore -to DIR [-snapshot KEY] | restore -from FILE -key PATH -to DIR | policy
Storage:
  check-recordings -data PATH -recordings DIR
                                compare local files and known checksums, read only
Bands and plans:
  bands                         members, storage, plan, allowlist, pause, badges
  band -id N [-plan KEY] [-until YYYY-MM-DD|none] [-allow | -disallow] [-status active|grace|readonly [-reason admin|plan] [-note TEXT]] [-badges beheer,officieel,…]
                   (-pause -note TEXT = -status readonly -reason admin; -unpause = -status active)
  plans
  plan -key KEY [-label TEXT] [-description TEXT] [-max-members N] [-storage-mb N] [-media-mb N] [-max-file-mb N]
            [-invite=true|false] [-public=true|false] [-parts auto|request|off]
            [-video true|false] [-alignment true|false] [-live true|false] [-rev N]
  band -id N [-parts auto|request|off|inherit] [-video true|false|inherit]
             [-alignment true|false|inherit] [-live true|false|inherit] [-rev N]
  plan-delete -key KEY [-rev N]
  usage [-month YYYY-MM] [-id N]
                                usage per band for a month (this month by default) as CSV: members, storage,
                                live hours and the plan history (Beheer → Plannen → Hosten voor andere bands)
Band aanvragen:
  requests                      the queue
  approve -id N
  reject -id N [-note TEXT]
Moderation (Melden; the queue in /beheer → Meldingen):
  reports                       the queue: open first, with the reporter's snapshot
  report -id N -action hide|freeze|readonly|dismiss [-days N] [-why TEXT]
                                every action but dismiss sends the person a statement of reasons
  modlog [-n 50]                the moderation log
  trust -account N [-lift-probation] [-unfreeze] [-resume-invites]   probation, freeze, invite chain of an account
  invites                       invite links held for review (a band on invite review)
  invite -ref REF [-reject]     let a held invite link work (or delete it)
Audit log:
  log [-n 50]
`

func admin(args []string) error {
	if len(args) == 0 || args[0] == "help" || args[0] == "-h" || args[0] == "--help" {
		fmt.Print(adminHelp)
		return nil
	}
	cmd := args[0]
	if cmd == "update" {
		return adminUpdate(args[1:], os.Stdin, os.Stdout)
	}
	if cmd == "check-recordings" {
		return checkRecordings(args[1:])
	}
	if cmd == "machine" {
		return adminMachine(args[1:])
	}
	if cmd == "backup" {
		return adminBackup(args[1:])
	}
	if cmd == "refresh-index" {
		return refreshIndex(args[1:])
	}
	fs := flag.NewFlagSet("admin "+cmd, flag.ExitOnError)
	dataPath := fs.String("data", "akkoord.db", "path to the SQLite database")
	acct := fs.Int64("account", 0, "account id")
	id := fs.Int64("id", 0, "band or request id")
	month := fs.String("month", "", "usage: the month (YYYY-MM; default this month)")
	q := fs.String("q", "", "search")
	onlyAdmins := fs.Bool("admins", false, "only admins")
	what := fs.String("what", "", "invites | join | bands | requests")
	msg := fs.String("message", "", "the message people see")
	mode := fs.String("mode", "", "open | allowlist")
	perWeek := fs.Int("bands-per-week", -1, "new bands per account per week")
	powBits := fs.Int("pow-bits", -1, "proof-of-work difficulty in bits (8–28)")
	cardQuota := fs.Int("card-quota-mb", -1, "space for a musician's own recordings on the Muzikantkaart, per account, in MB (default 200)")
	inactiveMonths := fs.Int("inactive-months", -1, "months without use before an account is listed as long unused (3–120)")
	months := fs.Int("months", 0, "inactive: list with this many months instead of the setting")
	confirm := fs.String("confirm", "", "delete-inactive: type verwijderen")
	plan := fs.String("plan", "", "plan key")
	allow := fs.Bool("allow", false, "put on the allowlist")
	disallow := fs.Bool("disallow", false, "take off the allowlist")
	pause := fs.Bool("pause", false, "pause the band (read-only)")
	unpause := fs.Bool("unpause", false, "lift the band's pause")
	status := fs.String("status", "", "band state: active, grace (plan running out) or readonly (whole band read-only)")
	reason := fs.String("reason", "", "why the band is in grace or read-only: admin or plan")
	note := fs.String("note", "", "a note (band pause, rejection)")
	badges := fs.String("badges", "-", "comma-separated badge keys (beheer, officieel, geverifieerd); \"\" removes all")
	key := fs.String("key", "", "plan key")
	label := fs.String("label", "", "plan label")
	description := fs.String("description", "", "band-facing plan text (≤600 characters)")
	until := fs.String("until", "", "end of the band's plan period (YYYY-MM-DD, or none); after it and the grace days the band falls back to basis")
	maxMembers := fs.Int("max-members", 0, "0: no limit")
	storageMB := fs.Int64("storage-mb", 0, "0: no limit")
	mediaMB := fs.Int64("media-mb", 0, "0: no limit")
	maxFile := fs.Int64("max-file-mb", 0, "maximum file size for recordings and media, 0 inherits server")
	public := fs.Bool("public", true, "allow a public page")
	parts := fs.String("parts", "", "auto, request, off or inherit")
	video := fs.String("video", "", "true, false or inherit")
	alignment := fs.String("alignment", "", "true, false or inherit")
	live := fs.String("live", "", "true, false or inherit: go live through Frameworks (only while a tenant is connected in Video en live)")
	rev := fs.Int64("rev", -1, "expected plan or band revision")
	mayInvite := fs.Bool("invite", true, "bands on this plan may invite")
	n := fs.Int("n", 50, "entries")
	minutes := fs.Int("minutes", 0, "notice: ends by itself after this many minutes (0: until cleared)")
	clear := fs.Bool("clear", false, "notice: take it away")
	action := fs.String("action", "", "hide | freeze | readonly | dismiss")
	days := fs.Int("days", 0, "freeze: days (0: until lifted)")
	why := fs.String("why", "", "the reason the person is told")
	lift := fs.Bool("lift-probation", false, "end the account's probation now")
	unfreeze := fs.Bool("unfreeze", false, "lift a freeze")
	resume := fs.Bool("resume-invites", false, "let the account invite musicians again after a pause")
	ref := fs.String("ref", "", "invite link ref")
	rejectInv := fs.Bool("reject", false, "delete the held invite instead")
	off := fs.Bool("off", false, "mediator: take the role away")
	stop := fs.Int64("stop", 0, "recover: stop this return code")
	from := fs.Int64("from", 0, "handover: the admin account that hands over")
	readonlyDay := fs.String("readonly", "", "shutdown: every band read-only from this day (YYYY-MM-DD)")
	finalDay := fs.String("final", "", "shutdown: the last day (YYYY-MM-DD); closed after it")
	cancel := fs.Bool("cancel", false, "shutdown: cancel it")
	force := fs.Bool("force", false, "shutdown -cancel: also after the last day (reopens the server)")
	fs.Parse(args[1:])
	// Words and flags may mix ("set push off -data x.db"): keep the words, parse the rest.
	var words []string
	for fs.NArg() > 0 {
		words = append(words, fs.Arg(0))
		fs.Parse(fs.Args()[1:])
	}

	provided := map[string]bool{}
	fs.Visit(func(f *flag.Flag) { provided[f.Name] = true })
	ctx := context.Background()
	conn, err := db.Open(ctx, *dataPath)
	if err != nil {
		return err
	}
	defer conn.Close()
	st := &store.Store{DB: conn}
	a := store.CLI
	tw := tabwriter.NewWriter(os.Stdout, 2, 4, 2, ' ', 0)
	defer tw.Flush()
	day := func(t int64) string {
		if t == 0 {
			return "-"
		}
		return time.Unix(t, 0).Format("2006-01-02 15:04")
	}

	switch cmd {
	case "claim":
		code, err := st.AdminClaimCode(ctx)
		if err != nil {
			return err
		}
		fmt.Printf("%s\n", code[:4]+"-"+code[4:8]+"-"+code[8:])
		fmt.Fprintln(os.Stderr, "Valid 10 minutes, once. Signed in, open Ik → Account → Beheerder worden and type it.")
	case "list":
		as, err := st.Accounts(ctx, *q)
		if err != nil {
			return err
		}
		fmt.Fprintln(tw, "ACCOUNT\tADMIN\tNAMES\tBANDS\tUSERNAME")
		for _, x := range as {
			if *onlyAdmins && !x.Admin {
				continue
			}
			fmt.Fprintf(tw, "%d\t%s\t%s\t%s\t%s\n", x.ID, map[bool]string{true: "ja", false: ""}[x.Admin], strings.Join(x.Names, ", "), strings.Join(x.Bands, ", "), x.Username)
		}
	case "grant", "revoke":
		if *acct == 0 {
			return errors.New("pass -account N (find it with: akkoord admin list -q NAME)")
		}
		if err := st.SetAdmin(ctx, a, *acct, cmd == "grant"); err != nil {
			return err
		}
		fmt.Printf("account %d (%s): %s\n", *acct, st.AccountName(ctx, *acct), map[bool]string{true: "admin", false: "no longer admin"}[cmd == "grant"])
	case "recover":
		switch {
		case *stop != 0:
			if _, err := st.AdminStopRecovery(ctx, a, *stop); err != nil {
				return err
			}
			fmt.Printf("return code %d stopped\n", *stop)
		case *acct != 0:
			info, err := st.MakeRecovery(ctx, a, *acct, *note)
			if errors.Is(err, store.ErrRecoverNote) {
				return errors.New("pass -note: how you checked it is this person (no contact details)")
			}
			if errors.Is(err, store.ErrPending) {
				return errors.New("a return code for this account is already open (akkoord admin recover; -stop ID first)")
			}
			if err != nil {
				return err
			}
			fmt.Printf("return code for account %d (%s), valid until %s:\n\n  %s\n\nGive it to the person yourself. They type it in Inloggen on their new device; after 72 hours\nthat account folds into this one, unless the account stops it with a passkey, password or phrase.\n",
				*acct, info.AccountName, day(info.CodeUntil), info.Code)
		default:
			rs, err := st.Recoveries(ctx)
			if err != nil {
				return err
			}
			fmt.Fprintln(tw, "ID\tACCOUNT\tSTATE\tMADE BY\tCREATED\tDUE\tENDED")
			for _, x := range rs {
				fmt.Fprintf(tw, "%d\t%d %s\t%s\t%s\t%s\t%s\t%s %s\n", x.ID, x.Account, x.AccountName, x.State, x.MadeBy, day(x.Created), day(x.Due), day(x.Ended), x.EndedHow)
			}
		}
	case "mediator":
		if *acct == 0 {
			return errors.New("pass -account N (find it with: akkoord admin list -q NAME)")
		}
		if err := st.SetMediator(ctx, a, *acct, !*off); err != nil {
			return err
		}
		fmt.Printf("account %d (%s): %s\n", *acct, st.AccountName(ctx, *acct), map[bool]string{true: "bemiddelaar", false: "no longer bemiddelaar"}[!*off])
	case "status":
		c := st.Config(ctx)
		for _, p := range store.Pauses {
			x := c.Pauses[p]
			fmt.Fprintf(tw, "pause %s\t%s\t%s\n", p, map[bool]string{true: "ON", false: "off"}[x.On], x.Message)
		}
		fmt.Fprintf(tw, "access\t%s\t\nbands per week\t%d\t\nproof of work\t%d bits\t\npush\t%s\t\nlong unused after\t%d months\t\n", c.Access, c.BandsPerWeek, c.PowBits, map[bool]string{true: "on", false: "off"}[c.Push], c.InactiveMonths)
		if n := len(st.Admins(ctx)); n < 2 {
			fmt.Fprintf(tw, "admins\t%d\tname a second one: akkoord admin grant -account N\n", n)
		}
		if sd := st.ShutdownPlan(ctx); sd != nil {
			fmt.Fprintf(tw, "shutdown\t%s\tread-only from %s, last day %s\n", sd.Phase, sd.Readonly, sd.Final)
		}
		if b := st.Broadcast(ctx); b != nil {
			fmt.Fprintf(tw, "notice\t%s\t%s\n", b.Message, map[bool]string{true: "", false: "until " + time.Unix(b.Until, 0).Format(time.DateTime)}[b.Until == 0])
		}
	case "notice":
		if *clear {
			*msg = ""
		} else if strings.TrimSpace(*msg) == "" {
			return errors.New("notice: -message TEXT, or -clear")
		}
		var until int64
		if *minutes > 0 && *msg != "" {
			until = time.Now().Add(time.Duration(*minutes) * time.Minute).Unix()
		}
		if err := st.SetNotice(ctx, a, strings.TrimSpace(*msg), until); err != nil {
			return err
		}
		fmt.Println(map[bool]string{true: "notice cleared", false: "notice set"}[*msg == ""])
	case "pause", "unpause":
		if err := st.SetPause(ctx, a, *what, cmd == "pause", *msg); err != nil {
			return err
		}
		fmt.Printf("%s: %s\n", *what, cmd)
	case "access":
		return st.SetAccess(ctx, a, *mode)
	case "set":
		if rest := words; len(rest) > 0 {
			if len(rest) != 2 || rest[0] != "push" && rest[0] != "public_agenda" && rest[0] != "public_discover" && rest[0] != "mail" && rest[0] != "frameworks" && rest[0] != "musician_pages" && rest[0] != "release_covers" && rest[0] != "version_check" || rest[1] != "on" && rest[1] != "off" {
				return errors.New("set push on|off, set public_agenda on|off, set public_discover on|off, set mail on|off, set frameworks on|off, set musician_pages on|off, set release_covers on|off, or set version_check on|off")
			}
			if rest[0] == "release_covers" {
				if _, err := st.SetReleaseCovers(ctx, a, rest[1] == "on"); err != nil {
					return err
				}
				fmt.Println(rest[0], rest[1])
				return nil
			}
			set := st.SetPush
			if rest[0] == "musician_pages" {
				set = st.SetMusicianPages
			}
			if rest[0] == "public_discover" {
				set = st.SetPublicDiscover
			}
			if rest[0] == "public_agenda" {
				set = st.SetPublicAgenda
			}
			if rest[0] == "frameworks" {
				set = st.SetFrameworks
			}
			if rest[0] == "mail" {
				set = st.SetMail
			}
			if rest[0] == "version_check" {
				// The optional version check (off by default): the running
				// server looks within ten minutes, then once a day.
				set = st.SetVersionCheck
			}
			if err := set(ctx, a, rest[1] == "on"); err != nil {
				return err
			}
			fmt.Println(rest[0], rest[1])
			return nil
		}
		if *perWeek >= 0 {
			if err := st.SetNumber(ctx, a, "bands_per_week", *perWeek); err != nil {
				return err
			}
		}
		if *powBits >= 0 {
			if err := st.SetNumber(ctx, a, "pow_bits", *powBits); err != nil {
				return err
			}
		}
		if *cardQuota >= 0 {
			if err := st.SetNumber(ctx, a, store.CardQuotaSetting, *cardQuota); err != nil {
				return err
			}
		}
		if *inactiveMonths >= 0 {
			if err := st.SetInactiveMonths(ctx, a, *inactiveMonths); err != nil {
				return err
			}
		}
	case "inactive":
		as, err := st.InactiveAccounts(ctx, *months)
		if err != nil {
			return err
		}
		n := *months
		if n == 0 {
			n = st.InactiveMonths(ctx)
		}
		fmt.Fprintf(os.Stderr, "Unused for %d months or more. Nothing is deleted on its own.\n", n)
		fmt.Fprintln(tw, "ACCOUNT\tLAST USE\tNAMES\tBANDS\tLAST LID OF")
		for _, x := range as {
			fmt.Fprintf(tw, "%d\t%s\t%s\t%s\t%s\n", x.ID, day(x.LastActive), strings.Join(x.Names, ", "), strings.Join(x.Bands, ", "), strings.Join(x.LastLid, ", "))
		}
	case "delete-inactive":
		if *acct == 0 {
			return errors.New("pass -account N (find it with: akkoord admin inactive)")
		}
		if strings.ToLower(strings.TrimSpace(*confirm)) != "verwijderen" {
			return errors.New("pass -confirm verwijderen")
		}
		name := st.AccountName(ctx, *acct)
		d, err := st.DeleteInactive(ctx, a, *acct)
		if err != nil {
			return err
		}
		fmt.Printf("account %d (%s) deleted; %d membership(s) ended\n", *acct, name, len(d.Members))
	case "bands":
		bs, err := st.AdminBands(ctx)
		if err != nil {
			return err
		}
		fmt.Fprintln(tw, "ID\tBAND\tMEMBERS\tSTORAGE\tPLAN\tALLOWED\tSTATE\tBADGES\tLAST ACTIVE\tREV\tPARTS\tVIDEO\tALIGNMENT\tLIVE")
		for _, b := range bs {
			var bl []string
			for _, x := range b.Badges {
				bl = append(bl, x.Label)
			}
			fmt.Fprintf(tw, "%d\t%s\t%d\t%d MB\t%s\t%v\t%s\t%s\t%s\t%d\t%s\t%v\t%v\t%v\n", b.ID, b.Name, b.Members, b.Storage>>20, b.Plan, b.Allowed, b.Status.State+" "+b.Status.Reason+" "+b.Status.Note, strings.Join(bl, ", "), day(b.LastActive), b.Rev, b.Effective.Parts, b.Effective.Video, b.Effective.Alignment, b.Effective.Live)
		}
	case "band":
		if *id == 0 {
			return errors.New("pass -id N (see: akkoord admin bands)")
		}
		if *plan != "" || *parts != "" || *video != "" || *alignment != "" || *live != "" {
			b, err := st.AdminBandByID(ctx, *id)
			if err != nil {
				return err
			}
			var key *string
			if *plan != "" {
				key = plan
			}
			var o *store.Overrides
			if *parts != "" || *video != "" || *alignment != "" || *live != "" {
				o = &b.Overrides
				if *parts == "inherit" {
					o.Parts = nil
				} else if *parts != "" {
					o.Parts = parts
				}
				for _, field := range []struct {
					v   string
					dst **bool
				}{{*video, &o.Video}, {*alignment, &o.Alignment}, {*live, &o.Live}} {
					if field.v == "" {
						continue
					}
					if field.v == "inherit" {
						*field.dst = nil
						continue
					}
					val, e := strconv.ParseBool(field.v)
					if e != nil {
						return e
					}
					*field.dst = &val
				}
			}
			if !provided["rev"] {
				*rev = b.Rev
			}
			if err := st.SetBandFeatures(ctx, a, *id, key, o, rev); err != nil {
				return err
			}
		}
		if *until != "" {
			var end *int64
			if *until != "none" {
				t, err := time.ParseInLocation("2006-01-02", *until, time.Local)
				if err != nil {
					return fmt.Errorf("-until: %w", err)
				}
				v := t.AddDate(0, 0, 1).Unix() // the whole named day counts
				end = &v
			}
			if err := st.SetPlanUntil(ctx, a, *id, end); err != nil {
				return err
			}
			if _, err := st.ExpirePlans(ctx); err != nil {
				return err
			}
		}
		if *allow || *disallow {
			if err := st.SetBandAllowed(ctx, a, *id, *allow); err != nil {
				return err
			}
		}
		switch {
		case *pause:
			*status, *reason = store.BandReadonly, store.ReasonAdmin
		case *unpause:
			*status = store.BandActive
		}
		if *status != "" {
			if err := st.SetBandStatus(ctx, a, *id, store.BandStatus{State: *status, Reason: *reason, Note: *note}); err != nil {
				return err
			}
		}
		if *badges != "-" {
			var bs []store.Badge
			for _, k := range strings.Split(*badges, ",") {
				if k = strings.TrimSpace(k); k != "" {
					bs = append(bs, store.Badge{Key: k})
				}
			}
			if err := st.SetBadges(ctx, a, *id, bs); err != nil {
				return fmt.Errorf("%w (built-in keys: beheer, officieel, geverifieerd; custom badges in /beheer)", err)
			}
		}
	case "plans":
		ps, err := st.Plans(ctx)
		if err != nil {
			return err
		}
		fmt.Fprintln(tw, "KEY\tLABEL\tMAX MEMBERS\tSTORAGE MB\tMEDIA MB\tFILE MB\tINVITE\tPUBLIC\tPARTS\tVIDEO\tALIGNMENT\tLIVE\tBANDS\tREV")
		for _, p := range ps {
			fmt.Fprintf(tw, "%s\t%s\t%d\t%d\t%d\t%d\t%v\t%v\t%s\t%v\t%v\t%v\t%d\t%d\n", p.Key, p.Label, p.MaxMembers, p.StorageMB, p.MediaMB, p.MaxFileMB, p.MayInvite, p.MayPublic, p.Parts, p.Video, p.Alignment, p.Live, p.Bands, p.Rev)
		}
	case "plan":
		ps, err := st.Plans(ctx)
		if err != nil {
			return err
		}
		p := store.Plan{Key: *key, MayInvite: true, MayPublic: true, Parts: "auto", Video: true, Alignment: true, Offered: true}
		for _, old := range ps {
			if old.Key == *key {
				p = old
				break
			}
		}
		if provided["label"] {
			p.Label = *label
		}
		if provided["description"] {
			p.Description = *description
		}
		if provided["max-members"] {
			p.MaxMembers = *maxMembers
		}
		if provided["storage-mb"] {
			p.StorageMB = *storageMB
		}
		if provided["media-mb"] {
			p.MediaMB = *mediaMB
		}
		if provided["max-file-mb"] {
			p.MaxFileMB = *maxFile
		}
		if provided["invite"] {
			p.MayInvite = *mayInvite
		}
		if provided["public"] {
			p.MayPublic = *public
		}
		if provided["parts"] {
			p.Parts = *parts
		}
		for _, field := range []struct {
			v   string
			dst *bool
		}{{*video, &p.Video}, {*alignment, &p.Alignment}, {*live, &p.Live}} {
			if field.v != "" {
				*field.dst, err = strconv.ParseBool(field.v)
				if err != nil {
					return err
				}
			}
		}
		if !provided["rev"] {
			*rev = p.Rev
		}
		return st.SavePlanAt(ctx, a, p, rev)
	case "usage":
		m, err := st.MonthOf(*month)
		if err != nil {
			return err
		}
		bands, err := st.HostedUsage(ctx, m, *id)
		if err != nil {
			return err
		}
		return writeUsage(os.Stdout, m, bands)
	case "plan-delete":
		if provided["rev"] {
			return st.DeletePlanAt(ctx, a, *key, rev)
		}
		return st.DeletePlan(ctx, a, *key)
	case "requests":
		rs, err := st.RequestQueue(ctx)
		if err != nil {
			return err
		}
		fmt.Fprintln(tw, "ID\tSTATE\tNAME\tBAND\tCONTACT\tSENT\tSAME NETWORK\tNOTE")
		for _, x := range rs {
			fmt.Fprintf(tw, "%d\t%s\t%s\t%s\t%s\t%s\t%d\t%s\n", x.ID, x.State, x.Name, x.Band, x.Contact, day(x.Created), x.SameClient, strings.ReplaceAll(x.Note, "\n", " "))
		}
	case "approve", "reject":
		if *id == 0 {
			return errors.New("pass -id N (see: akkoord admin requests)")
		}
		return st.DecideRequest(ctx, a, *id, cmd == "approve", *note)
	case "reports":
		rs, err := st.Reports(ctx)
		if err != nil {
			return err
		}
		fmt.Fprintln(tw, "ID\tSTATE\tKIND\tCATEGORY\tABOUT\tREPORTER\tSENT\tSNAPSHOT")
		for _, x := range rs {
			var snap []string
			for _, it := range x.Snapshot {
				snap = append(snap, it.Who+": "+strings.ReplaceAll(it.Text, "\n", " "))
			}
			fmt.Fprintf(tw, "%d\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", x.ID, x.State, x.Kind, x.Category, x.TargetLabel, x.Reporter, day(x.At), strings.Join(snap, " | "))
		}
	case "report":
		if *id == 0 || *action == "" {
			return errors.New("pass -id N -action hide|freeze|readonly|dismiss (see: akkoord admin reports)")
		}
		_, err := st.ModAction(ctx, a, *id, *action, *days, *why)
		return err
	case "modlog":
		es, err := st.ModLog(ctx, *n)
		if err != nil {
			return err
		}
		for _, e := range es {
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\n", day(e.At), e.Actor, e.Action, e.Target, e.Reason)
		}
	case "trust":
		if *acct == 0 {
			return errors.New("pass -account N (find it with: akkoord admin list -q NAME)")
		}
		if *lift {
			if err := st.LiftProbation(ctx, a, *acct); err != nil {
				return err
			}
		}
		if *unfreeze {
			if err := st.Unfreeze(ctx, a, *acct); err != nil {
				return err
			}
		}
		if *resume {
			if err := st.ResumeInvites(ctx, a, *acct); err != nil {
				return err
			}
		}
		t := st.TrustOf(ctx, *acct)
		fmt.Fprintf(tw, "account\t%d (%s)\n", *acct, st.AccountName(ctx, *acct))
		fmt.Fprintf(tw, "probation until\t%s\n", day(t.ProbationUntil))
		fmt.Fprintf(tw, "frozen until\t%s\n", day(t.FrozenUntil))
		fmt.Fprintf(tw, "invited by\t%s\n", strings.Join(t.InvitedBy, ", "))
		fmt.Fprintf(tw, "actions against\t%d\n", t.Actions)
		fmt.Fprintf(tw, "musician invite from\t%s\n", t.Musician)
		fmt.Fprintf(tw, "invites paused\t%v\n", t.InvitesPaused)
	case "invites":
		hs, err := st.HeldInvites(ctx)
		if err != nil {
			return err
		}
		fmt.Fprintln(tw, "REF\tBAND\tBY\tTIER\tMADE")
		for _, h := range hs {
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\n", h.Ref, h.Band, h.By, h.Tier, day(h.Created))
		}
	case "invite":
		if *ref == "" {
			return errors.New("pass -ref REF (see: akkoord admin invites)")
		}
		return st.DecideHeldInvite(ctx, a, *ref, !*rejectInv)
	case "handover-check":
		labels := map[string]string{"second_admin": "a second admin", "operator": "who runs the server (Over deze server: name and contact)", "privacy": "the privacy text (Publiek → Beleid)",
			"card": "the admin card, checked in the last 180 days and complete (Server overdragen of stoppen → Beheerderskaart)"}
		for _, c := range st.HandoverChecks(ctx) {
			fmt.Fprintf(tw, "%s\t%s\n", map[bool]string{true: "ok", false: "MISSING"}[c.OK], labels[c.Key])
		}
		fmt.Fprintf(tw, "-\tthe backup and -public-url: see Beheer → Inrichten → Server overdragen of stoppen\n")
	case "card":
		c, err := st.AdminCard(ctx)
		if err != nil {
			return err
		}
		checked := "never"
		if c.Checked != nil {
			checked = day(c.Checked.At) + " by " + c.Checked.By
		}
		fmt.Fprintf(tw, "state\t%s (checked %s)\n", c.State, checked)
		for _, f := range c.Fields {
			fmt.Fprintf(tw, "%s\t%s\n", f.Key, f.Value)
		}
		for _, m := range c.Machines {
			fmt.Fprintf(tw, "machine %s\towner: %s; access: %s\n", m.Name, m.Owner.Value, m.Access.Value)
		}
		if len(c.Missing) > 0 {
			fmt.Fprintf(tw, "missing\t%s\n", strings.Join(c.Missing, ", "))
		}
	case "export-settings":
		e, err := st.ExportSettings(ctx)
		if err != nil {
			return err
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		return enc.Encode(e)
	case "handover":
		if *acct == 0 || *from == 0 {
			return errors.New("pass -account N (the new admin) and -from M (find them with: akkoord admin list)")
		}
		if err := st.HandOver(ctx, a, *acct, *from); err != nil {
			return err
		}
		fmt.Printf("account %d (%s) is admin; account %d (%s) no longer\n", *acct, st.AccountName(ctx, *acct), *from, st.AccountName(ctx, *from))
		// Nieuwe sleutel, nieuw blad (M66): a new backup.key next to the
		// database; the new admin keeps the new recovery sheet in Beheer.
		rotated, err := dbbackup.RotateKey(filepath.Join(filepath.Dir(*dataPath), dbbackup.KeyFile), func(old dbbackup.Key) error {
			return st.RotateBackupKey(ctx, a, old, time.Now().Unix())
		})
		if err != nil {
			return fmt.Errorf("handed over, but backup.key was not replaced: %w", err)
		}
		if rotated {
			fmt.Println("backup.key replaced: the new admin keeps the new recovery sheet (Beheer → Bewaken → Back-up); the old sheet opens only backups made before now")
		}
	case "shutdown":
		switch {
		case *cancel:
			if err := st.CancelShutdown(ctx, a, *force); err != nil {
				return err
			}
			fmt.Println("shutdown cancelled: every band works as before")
		case *readonlyDay != "" || *finalDay != "" || *msg != "":
			if err := st.SetShutdown(ctx, a, *msg, *readonlyDay, *finalDay); err != nil {
				return err
			}
			fmt.Println("shutdown planned; the running server sends the reminders within a few seconds")
		}
		sd := st.ShutdownPlan(ctx)
		if sd == nil {
			fmt.Println("no shutdown planned")
			return nil
		}
		fmt.Fprintf(tw, "phase\t%s\nread-only from\t%s\nlast day\t%s\nnotice\t%s\n", sd.Phase, sd.Readonly, sd.Final, sd.Notice)
	case "log":
		es, err := st.AdminLog(ctx, *n)
		if err != nil {
			return err
		}
		for _, e := range es {
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\n", day(e.At), e.Actor, e.Action, e.Target, e.Detail)
		}
	default:
		fmt.Print(adminHelp)
		return fmt.Errorf("unknown command %q", cmd)
	}
	return nil
}
