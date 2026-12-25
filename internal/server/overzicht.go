package server

import (
	"net/http"
	"slices"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Ik → Overzicht (UX §4ad): you as a person. Your bands and roles, your own
// figures (money, storage, the Muzikantkaart), the state of your account,
// and how many things wait on Vandaag. No task list: the count links there.
//
//	GET /api/me/overzicht → {bands, money?, deps?, storage?, card?, own?, notes_kept?, account, todo_count, crew_count}
//
// Your own figures only: balances are yours with each person, storage is
// what you uploaded yourself. The browser writes the sentences (in the
// interface language). Read-only: it marks nothing seen. A figure comes from
// the store or from the person's own routes, through their gates (sub), as
// on the start page.

func (s *server) overzichtRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/overzicht", s.auth(s.overzicht))
}

type ovBand struct {
	Follow *store.AanhangFollow `json:"follow,omitempty"`
	Slug   string               `json:"slug"`
	Name   string               `json:"name"`
	Tier   string               `json:"tier"`
	Coach  bool                 `json:"coach,omitempty"` // the coach label on the invaller tier
	Logo   int64                `json:"logo,omitempty"`
	Roles  []string             `json:"roles"`
	Unread int                  `json:"unread"`
	// An invaller's last day and what follows (aanhang | oud-lid).
	Until string `json:"until,omitempty"`
	After string `json:"after,omitempty"`
}
type ovMoney struct {
	Total  int64    `json:"total"`   // + owed to you, − you owe, over everyone
	OwedBy []string `json:"owed_by"` // who owes you
	OweTo  []string `json:"owe_to"`  // whom you owe
	Check  int      `json:"check"`   // payments to you waiting for "Klopt dit?"
}
type ovStorage struct {
	Bytes   int64 `json:"bytes"`
	Private int64 `json:"private"`
}
type ovCard struct {
	On          bool     `json:"on"`
	Instruments []string `json:"instruments"`
	Region      string   `json:"region,omitempty"`
	Invaller    bool     `json:"invallerlijst,omitempty"`
}
type ovAccount struct {
	Recovery bool `json:"recovery"`
	Password bool `json:"password"`
	Passkeys int  `json:"passkeys"`
	// Mail: "" when the server sends no mail, else none | unconfirmed | confirmed.
	Mail    string `json:"mail,omitempty"`
	Devices int    `json:"devices"`
	// SecondWay: a way in that still works when this device is lost (store.SecondWay).
	SecondWay bool `json:"second_way"`
	// Missing: what the account still lacks (the same rows Vandaag lists).
	Missing int `json:"missing"`
}
type ovOut struct {
	Machines  []store.OwnMachine `json:"machines,omitempty"`
	Bands     []ovBand           `json:"bands"`
	Farewells []ovBand           `json:"farewells,omitempty"`
	Money     *ovMoney           `json:"money,omitempty"`
	Storage   *ovStorage         `json:"storage,omitempty"`
	Card      *ovCard            `json:"card,omitempty"`
	Account   ovAccount          `json:"account"`
	CrewCount int                `json:"crew_count"`
	TodoCount int                `json:"todo_count"`
	// Own: recordings and media you keep without a band (ownrec.go), when any,
	// and always for someone in no band they play in (where to add one).
	Own *store.OwnSummary `json:"own,omitempty"`
	// Deps: Invalwerk (invalwerk.go), for anyone who is or was an invaller,
	// keeps jobs, or is on the invallerlijst.
	Deps *store.DepSummary `json:"deps,omitempty"`
	// NotesKept: own notes and pen layers former memberships handed over
	// (Ik → Eigen aantekeningen, E93), when any.
	NotesKept int `json:"notes_kept,omitempty"`
	// NotesHere: own sheet notes and own kladblok lines in this band (M54,
	// Ik → Mijn notities); the member's own count, never another's.
	NotesHere int `json:"notes_here,omitempty"`
}

func (s *server) overzicht(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	me := member(r)
	out := ovOut{Bands: []ovBand{}}
	machines, err := s.st.OwnMachines(ctx, me.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	if len(machines) > 0 {
		leased, err := s.st.LeasedByRunner(ctx)
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, runners := range leased {
			for runner, n := range runners {
				if m := machines[runnerMachine(runner)]; m != nil {
					m.Running += n
				}
			}
		}
		for _, m := range machines {
			// A paused or disconnected machine still owns its duties.
			m.CanStop = m.Duties == 0 && m.Running == 0
			out.Machines = append(out.Machines, *m)
		}
		slices.SortFunc(out.Machines, func(a, b store.OwnMachine) int { return strings.Compare(a.Name, b.Name) })
	}
	bands, err := s.st.Bands(ctx, me.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	tab := bandOf(r)
	if tab == "" {
		tab = me.Workspace.Slug
	}
	fans, err := s.st.AanhangFollows(ctx, me.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	var full []store.MyBand
	for _, b := range bands {
		if b.Tier == store.TierOudLid {
			if s.st.AfscheidOpen(ctx, b.Member) {
				out.Farewells = append(out.Farewells, ovBand{Name: b.Name, Slug: b.Slug, Tier: b.Tier})
			}
			continue
		}
		o := ovBand{Slug: b.Slug, Name: b.Name, Tier: b.Tier, Coach: b.Coach, Logo: b.Logo, Roles: []string{}, Unread: b.Unread}
		if b.Tier == store.TierAanhang {
			for i := range fans {
				if fans[i].Band == b.ID {
					o.Follow = &fans[i]
					break
				}
			}
		}
		if store.Full(b.Tier) {
			full = append(full, b)
			// Your own row of the band's member list: the usual roles and an invaller's end.
			var ms []struct {
				ID    int64    `json:"id"`
				Usual []string `json:"usual"`
				Until string   `json:"invaller_until"`
				After string   `json:"invaller_after"`
			}
			if s.sub(r, b.Slug, "/api/members", &ms) == http.StatusOK {
				for _, m := range ms {
					if m.ID == b.Member {
						if m.Usual != nil {
							o.Roles = m.Usual
						}
						if b.Tier == store.TierInvaller && m.Until != "" {
							o.Until, o.After = m.Until, m.After
							if o.After == "" {
								o.After = store.TierAanhang
							}
						}
					}
				}
			}
		}
		out.Bands = append(out.Bands, o)
	}
	// The account's own routes go through a band where the person plays, as on the start page.
	acct := tab
	if len(full) > 0 && !isFull(bands, tab) {
		acct = full[0].Slug
	}

	// ---- money: your balance with everyone in Wie betaalde wat ----
	if v, err := s.st.WbwOverview(ctx, me.Account, 0); err == nil {
		m := &ovMoney{Total: v.Total, OwedBy: []string{}, OweTo: []string{}}
		for _, p := range v.People {
			switch {
			case p.Balance > 0:
				m.OwedBy = append(m.OwedBy, p.Name)
			case p.Balance < 0:
				m.OweTo = append(m.OweTo, p.Name)
			}
		}
		for _, p := range v.Payments {
			if p.CanConfirm && p.State == "open" {
				m.Check++
			}
		}
		if len(v.People) > 0 || m.Check > 0 {
			out.Money = m
		}
	}

	// ---- Invalwerk: your jobs as an invaller, fee and paid (yours alone) ----
	if d, err := s.st.DepOverview(ctx, me.Account); err == nil {
		out.Deps = d
	}

	// ---- storage: what you uploaded yourself, across your bands ----
	if n, p, err := s.st.AccountStorage(ctx, me.Account); err == nil && n > 0 {
		out.Storage = &ovStorage{n, p}
	}
	// Every account needs an entry point for its first upload.
	if o, err := s.st.OwnTotals(ctx, me.Account); err == nil && (o.Recordings+o.Media > 0 || len(full) == 0 || s.recDir != "") {
		out.Own = &o
	}

	out.NotesKept = s.st.OwnNotesKeptCount(ctx, me.Account)
	out.NotesHere = s.st.OwnWordsCount(ctx, me)

	// ---- the Muzikantkaart ----
	var card struct {
		Card struct {
			On          bool     `json:"on"`
			Instruments []string `json:"instruments"`
			Region      string   `json:"region"`
		} `json:"card"`
	}
	if s.sub(r, acct, "/api/me/muzikantkaart", &card) == http.StatusOK {
		c := &ovCard{On: card.Card.On, Instruments: card.Card.Instruments, Region: card.Card.Region}
		if c.Instruments == nil {
			c.Instruments = []string{}
		}
		var opt struct {
			Optin struct {
				Instruments []string `json:"instruments"`
			} `json:"optin"`
		}
		c.Invaller = s.sub(r, acct, "/api/me/invaller", &opt) == http.StatusOK && len(opt.Optin.Instruments) > 0
		out.Card = c
	}

	// ---- the account: recovery, a second way in, the e-mail address, devices ----
	if a, err := s.st.Account(ctx, me.Account, sessionToken(r)); err == nil {
		out.Account = ovAccount{Recovery: a.Recovery, Password: a.Password > 0, Passkeys: len(a.Passkeys), Devices: len(a.Devices),
			SecondWay: s.st.SecondWay(ctx, me.Account, sessionToken(r), s.mail.use(ctx, "recovery")).OK}
	}
	var mail struct {
		Available bool   `json:"available"`
		Address   string `json:"address"`
		Verified  bool   `json:"verified"`
	}
	if s.sub(r, acct, "/api/mail", &mail) == http.StatusOK && mail.Available {
		switch {
		case mail.Address == "":
			out.Account.Mail = "none"
		case mail.Verified:
			out.Account.Mail = "confirmed"
		default:
			out.Account.Mail = "unconfirmed"
		}
	}
	a := &out.Account
	if !a.Recovery {
		a.Missing++
	}
	if !a.SecondWay {
		a.Missing++
	}
	if a.Mail == "unconfirmed" {
		a.Missing++
	}

	// ---- how many things wait on Vandaag (its own rows, through its own handler) ----
	var start struct {
		Todo []struct {
			Kind string `json:"kind"`
		} `json:"todo"`
	}
	if s.sub(r, tab, "/api/me/start", &start) == http.StatusOK {
		out.TodoCount = len(start.Todo)
		// Count confirmed upcoming tasks without copying the crew board
		// (especially handover details) into the overview.
		for _, row := range start.Todo {
			if row.Kind == "crew" {
				out.CrewCount++
			}
		}
	}
	// Sub-requests remember their band as this device's: put the tab's back.
	if tab != "" {
		s.sub(r, tab, "/api/bands", nil)
	}
	writeJSON(w, http.StatusOK, out)
}
