package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
)

const adminHelp = `akkoord admin COMMAND -data akkoord.db [flags]   (every change is in the audit log as "CLI")

Admins:
  claim                         print a one-time code (10 min); type it signed in under Ik → Account → Beheerder worden
  list [-q TEXT] [-admins]      accounts with their names and bands (find an id here)
  grant -account N              make an account admin
  revoke -account N             take it away (never the last admin)
Switches (never sign-in, passkeys, passwords or reclaim):
  status                        pauses, access mode and numbers
  pause -what invites|join|bands|requests [-message TEXT]
  unpause -what invites|join|bands|requests
  access -mode open|allowlist
  set [-bands-per-week N] [-pow-bits N]
  set push on|off               browser notifications via the browsers' push services (Web Push);
                                off: only notifications while Akkoord is open in a tab
  set public_agenda on|off      the public agenda /uitagenda with its iCal and RSS feeds;
                                off: they answer 404 and bands cannot mark events Openbaar
The bar on every page (deploy.sh sets one during a deploy):
  notice -message TEXT [-minutes N]   show it (N: ends by itself after N minutes)
  notice -clear                 take it away
Bands and plans:
  bands                         members, storage, plan, allowlist, pause, badges
  band -id N [-plan KEY] [-allow | -disallow] [-status active|grace|readonly [-reason admin|plan] [-note TEXT]] [-badges beheer,officieel,…]
                   (-pause -note TEXT = -status readonly -reason admin; -unpause = -status active)
  plans
  plan -key KEY [-label TEXT] [-max-members N] [-storage-mb N] [-media-mb N] [-invite=true|false]
  plan-delete -key KEY
Band aanvragen:
  requests                      the queue
  approve -id N
  reject -id N [-note TEXT]
Moderation (Melden; the queue in /beheer → Meldingen):
  reports                       the queue: open first, with the reporter's snapshot
  report -id N -action hide|freeze|readonly|dismiss [-days N] [-why TEXT]
                                every action but dismiss sends the person a statement of reasons
  modlog [-n 50]                the moderation log
  trust -account N [-lift-probation] [-unfreeze]   probation, freeze, invite chain of an account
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
	fs := flag.NewFlagSet("admin "+cmd, flag.ExitOnError)
	dataPath := fs.String("data", "akkoord.db", "path to the SQLite database")
	acct := fs.Int64("account", 0, "account id")
	id := fs.Int64("id", 0, "band or request id")
	q := fs.String("q", "", "search")
	onlyAdmins := fs.Bool("admins", false, "only admins")
	what := fs.String("what", "", "invites | join | bands | requests")
	msg := fs.String("message", "", "the message people see")
	mode := fs.String("mode", "", "open | allowlist")
	perWeek := fs.Int("bands-per-week", -1, "new bands per account per week")
	powBits := fs.Int("pow-bits", -1, "proof-of-work difficulty in bits (8–28)")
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
	maxMembers := fs.Int("max-members", 0, "0: no limit")
	storageMB := fs.Int64("storage-mb", 0, "0: no limit")
	mediaMB := fs.Int64("media-mb", 0, "0: no limit")
	mayInvite := fs.Bool("invite", true, "bands on this plan may invite")
	n := fs.Int("n", 50, "entries")
	minutes := fs.Int("minutes", 0, "notice: ends by itself after this many minutes (0: until cleared)")
	clear := fs.Bool("clear", false, "notice: take it away")
	action := fs.String("action", "", "hide | freeze | readonly | dismiss")
	days := fs.Int("days", 0, "freeze: days (0: until lifted)")
	why := fs.String("why", "", "the reason the person is told")
	lift := fs.Bool("lift-probation", false, "end the account's probation now")
	unfreeze := fs.Bool("unfreeze", false, "lift a freeze")
	ref := fs.String("ref", "", "invite link ref")
	rejectInv := fs.Bool("reject", false, "delete the held invite instead")
	fs.Parse(args[1:])
	// Words and flags may mix ("set push off -data x.db"): keep the words, parse the rest.
	var words []string
	for fs.NArg() > 0 {
		words = append(words, fs.Arg(0))
		fs.Parse(fs.Args()[1:])
	}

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
	case "status":
		c := st.Config(ctx)
		for _, p := range store.Pauses {
			x := c.Pauses[p]
			fmt.Fprintf(tw, "pause %s\t%s\t%s\n", p, map[bool]string{true: "ON", false: "off"}[x.On], x.Message)
		}
		fmt.Fprintf(tw, "access\t%s\t\nbands per week\t%d\t\nproof of work\t%d bits\t\npush\t%s\t\n", c.Access, c.BandsPerWeek, c.PowBits, map[bool]string{true: "on", false: "off"}[c.Push])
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
			if len(rest) != 2 || rest[0] != "push" && rest[0] != "public_agenda" || rest[1] != "on" && rest[1] != "off" {
				return errors.New("set push on|off, or set public_agenda on|off")
			}
			set := st.SetPush
			if rest[0] == "public_agenda" {
				set = st.SetPublicAgenda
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
	case "bands":
		bs, err := st.AdminBands(ctx)
		if err != nil {
			return err
		}
		fmt.Fprintln(tw, "ID\tBAND\tMEMBERS\tSTORAGE\tPLAN\tALLOWED\tSTATE\tBADGES\tLAST ACTIVE")
		for _, b := range bs {
			var bl []string
			for _, x := range b.Badges {
				bl = append(bl, x.Label)
			}
			fmt.Fprintf(tw, "%d\t%s\t%d\t%d MB\t%s\t%v\t%s\t%s\t%s\n", b.ID, b.Name, b.Members, b.Storage>>20, b.Plan, b.Allowed, b.Status.State+" "+b.Status.Reason+" "+b.Status.Note, strings.Join(bl, ", "), day(b.LastActive))
		}
	case "band":
		if *id == 0 {
			return errors.New("pass -id N (see: akkoord admin bands)")
		}
		if *plan != "" {
			if err := st.SetBandPlan(ctx, a, *id, *plan); err != nil {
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
		fmt.Fprintln(tw, "KEY\tLABEL\tMAX MEMBERS\tSTORAGE MB\tMEDIA MB\tINVITE\tBANDS")
		for _, p := range ps {
			fmt.Fprintf(tw, "%s\t%s\t%d\t%d\t%d\t%v\t%d\n", p.Key, p.Label, p.MaxMembers, p.StorageMB, p.MediaMB, p.MayInvite, p.Bands)
		}
	case "plan":
		return st.SavePlan(ctx, a, store.Plan{Key: *key, Label: *label, MaxMembers: *maxMembers, StorageMB: *storageMB, MediaMB: *mediaMB, MayInvite: *mayInvite})
	case "plan-delete":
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
		t := st.TrustOf(ctx, *acct)
		fmt.Fprintf(tw, "account\t%d (%s)\n", *acct, st.AccountName(ctx, *acct))
		fmt.Fprintf(tw, "probation until\t%s\n", day(t.ProbationUntil))
		fmt.Fprintf(tw, "frozen until\t%s\n", day(t.FrozenUntil))
		fmt.Fprintf(tw, "jonger dan 16\t%v\n", t.Minor)
		fmt.Fprintf(tw, "invited by\t%s\n", strings.Join(t.InvitedBy, ", "))
		fmt.Fprintf(tw, "actions against\t%d\n", t.Actions)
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
