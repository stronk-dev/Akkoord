package server

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime/debug"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// Data rights and operator pages (DESIGN §6.5 decisions, §6.7).
//
//	GET  /api/account/export   Mijn gegevens downloaden: a zip of the person's own data
//	GET  /api/account/delete   what Account verwijderen would do (bands where you are the last lid; per band the farewell choices)
//	POST /api/account/delete   {confirm: "verwijderen", orphan_ok, bands: {band id: {name, ink: {song: choice}}}}:
//	                           the farewell per band, preserving shared work and deleting personal files
//	POST /api/problems         Probleem melden {note, route, screen?, errors?}
//	GET  /privacy, /huisregels, /cookies   the operator's pages, signed out (policy.go)
//
// Admin (admin.go's 404-unless-admin and fresh sign-in):
//
//	GET  /api/admin/problems
//	PUT  /api/admin/problems/{id}  {done}
//	GET  /api/admin/policies
//	PUT  /api/admin/policies/{key} {text}   "" goes back to the template
//	GET  /api/admin/health

func (s *server) dataRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/account/export", s.auth(s.myExport))
	mux.Handle("GET /api/account/delete", s.auth(s.deleteCheck))
	mux.Handle("POST /api/account/delete", s.auth(s.deleteAccount))
	mux.Handle("POST /api/problems", s.auth(s.reportProblem))
	mux.Handle("GET /api/problems", s.auth(s.myProblems))
	mux.Handle("GET /api/band/export", s.auth(s.bandExport))
	for _, k := range store.Policies {
		mux.HandleFunc("GET /"+k, s.policyPage(k))
		// An old or hand-made band-prefixed link (/b/{slug}/privacy) goes to the one page.
		mux.Handle("GET /b/{slug}/"+k, http.RedirectHandler("/"+k, http.StatusMovedPermanently))
	}
}

// ---------- Mijn gegevens downloaden ----------

func (s *server) myExport(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	x, err := s.st.MyData(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	day := time.Now().Format("2006-01-02")
	o := startZip(w, "akkoord-mijn-gegevens-"+day+".zip")
	o.bytes("README.txt", []byte(fmt.Sprintf(myReadme, day)))
	songs := x.Docs["songs"].([]map[string]any)
	titles := map[int64]string{}
	for _, sg := range songs {
		id, _ := sg["song"].(int64)
		t, _ := sg["title"].(string)
		titles[id] = t
	}
	paths := s.revisionFiles(r, o, 0, m.Account, func(b store.RevBody) string {
		return fmt.Sprintf("liedjes/%s/%s-%d/%d.txt", zipName(b.Band, 40), zipName(titles[b.Song], 60), b.Song, b.ID)
	})
	for _, sg := range songs {
		id, _ := sg["revision"].(int64)
		sg["file"] = paths[id]
	}
	s.copyFiles(r, o, x.Docs["recordings"].([]map[string]any), x.Recordings, "opnames", false)
	s.copyFiles(r, o, x.Docs["media"].([]map[string]any), x.Media, "fotos-en-videos", true)
	s.cardFiles(r, o, x.Docs["card_recordings"].([]map[string]any))
	for _, a := range x.Avatars {
		ext := map[string]string{"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}[a.Mime]
		o.bytes("profiel/foto-"+zipName(a.Band, 40)+"."+ext, a.Bytes)
	}
	o.json("account.json", map[string]any{
		"format": "akkoord-mijn-gegevens", "version": 1, "exported_at": time.Now().Unix(),
		"account": first(x.Docs["account"]), "settings": first(x.Docs["settings"]),
		"passkeys": x.Docs["passkeys"], "devices": x.Docs["devices"],
		// A linked Spotify account: dates, permissions and the playlists Akkoord made; never a token.
		"spotify": first(x.Docs["spotify"]), "spotify_playlists": x.Docs["spotify_playlists"],
		// The personal agenda feed: when the link was made; never the link.
		"agenda_feed": first(x.Docs["agenda_feed"]),
		// The own account number (E53), when the person added one; only here, never in a band export.
		"rekeningnummer": first(x.Docs["bank_account"]),
	})
	o.json("bands.json", x.Docs["memberships"])
	o.json("liedjes.json", songs)
	o.json("berichten.json", x.Docs["messages"])
	o.json("gesprekken.json", x.Docs["gesprekken"])
	o.json("beschikbaarheid.json", x.Docs["availability"])
	o.json("collecties.json", x.Docs["collecties"])
	o.json("inkt.json", x.Docs["ink"])
	o.json("eigen-aantekeningen.json", map[string]any{"inkt": x.Docs["ink_private"], "kanttekeningen": x.Docs["margin_notes"], "na_vertrek": x.Docs["own_notes_left"], "klanken": x.Docs["own_sounds"], "klanken_per_woord": x.Docs["own_sound_words"], "pdf_leesweergave": x.Docs["song_readings"]})
	o.json("opnames.json", x.Docs["recordings"])
	o.json("spullen.json", map[string]any{"beheer": x.Docs["gear"], "geleend": x.Docs["gear_loans"]})
	o.json("beoordelingen.json", x.Docs["take_ratings"])
	o.json("fotos-en-videos.json", x.Docs["media"])
	o.json("eigen-opnames.json", x.Docs["card_recordings"])
	o.json("muzikantkaart.json", x.Docs["musician_card"])
	o.json("muzikantpagina.json", map[string]any{"instellingen": first(x.Docs["musician_page"]), "uitgaven": x.Docs["card_releases"], "berichten": x.Docs["card_posts"], "gevolgd": x.Docs["card_follows"], "bewaard": x.Docs["release_saves"], "geluisterd": x.Docs["release_listened"], "vermeldingen": x.Docs["release_credits"]})
	o.json("samen-spelen.json", map[string]any{"aangevinkt": x.Docs["samen_spelen_ticks"], "allebei": x.Docs["samen_spelen_mutual"]})
	o.json("invallen.json", map[string]any{"invallerlijst": first(x.Docs["invaller_optin"]), "vrij": x.Docs["invaller_free"], "antwoorden": x.Docs["invaller_answers"]})
	o.json("invalwerk.json", x.Docs["invalwerk"])
	o.json("nummers-die-ik-ken.json", x.Docs["tunebook"])
	o.json("jamvergelijkingen.json", x.Docs["jam_comparisons"])
	o.json("tips.json", map[string]any{"schakelaar": first(x.Docs["moment_switch"]), "getoond": x.Docs["moment_cards"], "niet_nu": x.Docs["moment_mutes"]})
	o.json("rondleiding.json", map[string]any{"hoofdstukken": x.Docs["tour_progress"], "uitleg_gezien": x.Docs["help_seen"], "regel_op_vandaag": x.Docs["tour_line"]})
	o.json("uitleg.json", map[string]any{"instelling": first(x.Docs["help_setting"]), "geopend": x.Docs["help_seen"]})
	if err := o.close(); err != nil {
		slog.Error("my export", "account", m.Account, "err", err)
	}
}

const myReadme = `Akkoord: mijn gegevens (%s)

Alles wat deze server over jou bewaart en wat jij zelf maakte. Wat de band
samen maakte en jij niet schreef, zit hier niet in (vraag een lid om de
bandexport). Privé-opnames van anderen zitten er nooit in.

  account.json         je account: sinds wanneer, gebruikersnaam (geen
                       wachtwoord), of er een herstelcode is, je passkeys
                       (alleen naam en datums), je apparaten (alleen het
                       soort browser en datums) en je instellingen.
  bands.json           je bands: naam, soort (lid, invaller, aanhang),
                       instrument, rollen, wanneer je erbij kwam of wegging,
                       wanneer je de band laatst opende en op welke dagen
                       de andere leden een melding kregen dat je stil was
                       geworden (niet wie).
  liedjes.json         elke versie van een liedje die jij opsloeg, met het
                       bestand onder liedjes/<band>/<titel>/<versie>.txt.
  berichten.json       de berichten die jij schreef in Overleg.
  gesprekken.json      je gesprekken met één persoon uit een andere band
                       ("Alleen wij tweeën"): met wie, en elk bericht erin,
                       van jullie allebei (het gesprek is van jullie twee).
  beschikbaarheid.json je antwoorden in de agenda (kan, misschien, niet).
  collecties.json      je eigen grepencollecties.
  inkt.json            wat je zelf in liedjes tekende (je inktlaag), per
                       band en titel: streken bij de namen van de delen,
                       nooit de tekst van het liedje.
  eigen-aantekeningen.json  wat alleen jij ziet: je privé-inkt en je eigen
                       kanttekeningen, per band en titel, met de regels in
                       de versie waar ze bij horen. Onder na_vertrek staat
                       wat je meenam uit een band waar je niet meer in zit.
  spullen.json         wat je beheert en je eigen leenaanvragen als vast lid.
  beoordelingen.json   je beoordelingen en notities per take, met elke
                       wijziging. 1 = Goed, 2 = Matig, 3 = Weg ermee,
                       0 = geen oordeel.
  opnames.json         je eigen opnames (ook privé, en die zonder band:
                       band leeg), met de originelen onder opnames/.
  fotos-en-videos.json je eigen foto's en video's (ook die zonder band),
                       originelen onder fotos-en-videos/.
  muzikantkaart.json   je Muzikantkaart zoals jij hem invulde: naam,
                       instrumenten met niveau, regio, genres, wanneer je
                       kunt, over jou, welke bands en of je foto erop staat,
                       of hij aan staat, wat bij Zo klinkt het staat en
                       wanneer je hem het laatst wijzigde. Wie je kaart
                       volgt of bekeek, wordt niet meegegeven.
  eigen-opnames.json   je eigen opnames op je Muzikantkaart: naam, datum,
                       duur en welke "Zo klinkt het" is, met de originelen
                       onder eigen-opnames/.
  samen-spelen.json    "Nog eens spelen" na een jam: wie jij
                       aanvinkte, en met wie het van beide kanten kwam.
                       Nooit wie jou aanvinkte als jij dat niet deed.
  invallen.json        de invallerlijst: voor welke instrumenten je aanstaat
                       (en last-minute), de dagen die je zelf vrij gaf voor
                       invalwerk, en je antwoorden op invalvragen en
                       jam-oproepen zolang die vraag loopt. Of je vrij was
                       wordt verder nergens bewaard.
  invalwerk.json       je invalbeurten (Ik → Invalwerk): datum,
                       band, partij, locatie, de gage van de band en je eigen
                       bedrag, of je ze op Betaald zette en je notitie.
                       Alleen van jou: geen band of beheerder ziet dit.
  nummers-die-ik-ken.json
                       je eigen lijst op de Muzikantkaart (titel en
                       artiest). Uitkomsten van vergelijkingen worden
                       nergens bewaard.
  jamvergelijkingen.json
                       het nummer van de jam en het tijdstip waarop de
                       wachttijd van een uur inging.
  tips.json            "Tips op het juiste moment": of de schakelaar aan
                       staat, welke tips je kreeg en wat je ermee deed, en
                       welke soorten je met Niet nu stilzette.
  rondleiding.json     de rondleiding: welke hoofdstukken je deed, waar je
                       stopte, bij welke plekken de uitleg al openging, en
                       per band of je de regel op Vandaag wegklikte.
                       De voorbeelden uit de rondleiding worden nergens
                       bewaard.
  uitleg.json          "Uitleg bij het eerste bezoek": of het aan staat, en
                       bij welke plekken de uitleg vanzelf openging (alleen
                       de naam van de plek en wanneer).
  profiel/             je profielfoto per band.

Niet bewaard en dus ook niet hier: e-mail, telefoonnummer, locatie, IP-
adressen, wachtwoorden (alleen een hash, die niet meegaat) en sleutels.
`

// cardFiles streams the originals of the person's own recordings on the
// Muzikantkaart into the zip under eigen-opnames/, wherever their placement
// keeps them (local, S3 or a machine: cardOriginal), and notes in each row
// its zip path, its day and whether it is Zo klinkt het. An original that
// cannot be read now is marked missing, as copyFiles does.
func (s *server) cardFiles(r *http.Request, o *zipOut, rows []map[string]any) {
	for _, row := range rows {
		id, _ := row["id"].(int64)
		name, _ := row["name"].(string)
		ext, _ := row["ext"].(string)
		created, _ := row["created_at"].(int64)
		chosen, _ := row["zo_klinkt_het"].(int64)
		row["zo_klinkt_het"] = chosen == 1
		row["day"] = time.UnixMilli(created).Format("2006-01-02")
		path := fmt.Sprintf("eigen-opnames/%d-%s", id, zipName(name, 60))
		if ext != "" {
			path = strings.TrimSuffix(path, "."+ext) + "." + zipName(ext, 8)
		}
		ok := false
		if c, err := s.st.CardRecording(r.Context(), id); err == nil && s.recDir != "" {
			if f, err := s.cardOriginal(r.Context(), c); err == nil {
				ok = o.original(path, f)
			}
		}
		if ok {
			row["file"] = path
		} else {
			row["file"], row["missing"] = nil, true
		}
	}
}

// ---------- Account verwijderen ----------

func (s *server) deleteCheck(w http.ResponseWriter, r *http.Request) {
	acct := member(r).Account
	last, err := s.st.LastLidBands(r.Context(), acct)
	if err != nil {
		serverErr(w, err)
		return
	}
	bands, err := s.st.DeleteFarewell(r.Context(), acct)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"last_lid": last, "bands": bands, "fresh": s.st.Fresh(r.Context(), acct, sessionToken(r))})
}

// deleteAccount: a fresh sign-in, the typed word, and for a band where this
// is the last lid an explicit orphan_ok (the band becomes read-only). bands:
// the farewell per band (store.BandFarewell); a band left out keeps all.
func (s *server) deleteAccount(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Confirm  string                       `json:"confirm"`
		OrphanOK bool                         `json:"orphan_ok"`
		Bands    map[int64]store.BandFarewell `json:"bands"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if strings.ToLower(strings.TrimSpace(req.Confirm)) != "verwijderen" {
		writeErr(w, http.StatusBadRequest, `type "verwijderen" to confirm`)
		return
	}
	if !s.fresh(w, r) {
		return
	}
	m := member(r)
	d, err := s.st.DeleteAccount(r.Context(), m.Account, m.DisplayName, store.DeleteOpts{OrphanOK: req.OrphanOK, Bands: req.Bands})
	if !s.deleteErr(w, m.Account, err) {
		return
	}
	clearSession(w, r)
	bands := s.accountGone(m.Account, d)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "bands": bands})
}

// deleteErr answers a failed DeleteAccount (false) or nothing (true).
func (s *server) deleteErr(w http.ResponseWriter, acct int64, err error) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, store.ErrLastLidBands):
		last, _ := s.st.LastLidBands(contextBG(), acct)
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "last_lid": last})
	case errors.Is(err, store.ErrBadFarewell):
		writeErr(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	default:
		serverErr(w, err)
	}
	return false
}

// accountGone: after DeleteAccount, the account's live connections close
// and its bands refetch their members. Returns how many bands it was in.
func (s *server) accountGone(acct int64, d store.Deleted) int {
	if d.Pending != nil {
		slog.Warn("account purge deferred to maintenance", "account", acct, "err", d.Pending)
	}
	s.hub.disconnectAccount(acct)
	s.sweepCardFiles(s.jobs.ctx) // own recordings on the card: their files go now (cardrec.go)
	s.dropOwnFiles(d)            // recordings and media without a band (ownrec.go)
	bands := map[int64]bool{}
	for id, ws := range d.Members {
		s.hub.disconnect(id)
		bands[ws] = true
	}
	for ws := range bands {
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: "members"})
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: "band"})
	}
	s.adminChanged()
	return len(bands)
}

// ---------- Probleem melden ----------

var (
	reBand   = regexp.MustCompile(`/b/[a-z0-9-]+`)
	reQuoted = regexp.MustCompile(`"[^"]{12,}"|'[^']{12,}'|“[^”]{12,}”|‘[^’]{12,}’`)
	reDigits = regexp.MustCompile(`\d{2,}`)
	reQuery  = regexp.MustCompile(`\?[^\s)]*`)
	reScreen = regexp.MustCompile(`^\d{2,5}×\d{2,5}(@\d(\.\d+)?x)?$`)
)

// redactRoute keeps the shape of a page path: the band and every segment
// with a digit (ids, nights, tokens) become "…", the query and hash go.
func redactRoute(p string) string {
	p, _, _ = strings.Cut(p, "?")
	p, _, _ = strings.Cut(p, "#")
	p = reBand.ReplaceAllString(p, "/b/…")
	seg := strings.Split(p, "/")
	for i, x := range seg {
		if strings.ContainsAny(x, "0123456789") || len(x) > 24 {
			seg[i] = "…"
		}
	}
	p = strings.Join(seg, "/")
	if len(p) > 120 {
		p = p[:120]
	}
	return p
}

// redactError keeps an error's kind and place, not its data: quoted text
// (it could be lyrics or a message), numbers, bands and queries go.
func redactError(e string) string {
	e = strings.Join(strings.Fields(e), " ")
	e = reQuoted.ReplaceAllString(e, `"…"`)
	e = reBand.ReplaceAllString(e, "/b/…")
	e = reQuery.ReplaceAllString(e, "")
	e = reDigits.ReplaceAllString(e, "#")
	if r := []rune(e); len(r) > 240 {
		e = string(r[:240]) + "…"
	}
	return e
}

func (s *server) reportProblem(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Note   string   `json:"note"`
		Route  string   `json:"route"`
		Screen string   `json:"screen"`
		Errors []string `json:"errors"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	note, ok := cleanText(req.Note, 2000)
	if !ok || strings.TrimSpace(note) == "" {
		writeErr(w, http.StatusBadRequest, "note must be 1–2000 characters")
		return
	}
	m := member(r)
	if s.st.ProblemsToday(r.Context(), m.Account) >= 5 {
		writeErr(w, http.StatusTooManyRequests, "five reports a day")
		return
	}
	p := store.Problem{Name: m.DisplayName, Note: strings.TrimSpace(note), Route: redactRoute(req.Route), Version: appVersion(), Browser: deviceLabel(r.UserAgent())}
	if reScreen.MatchString(req.Screen) {
		p.Screen = req.Screen
	}
	var errs []string
	for i, e := range req.Errors {
		if i >= 10 {
			break
		}
		if e = redactError(e); e != "" {
			errs = append(errs, e)
		}
	}
	p.Errors = strings.Join(errs, "\n")
	id, err := s.st.AddProblem(r.Context(), m.Account, p)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "route": p.Route, "errors": errs})
}

func (s *server) adminProblems(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.Problems(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) adminProblem(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Done  *bool   `json:"done"`
		Reply *string `json:"reply"` // an answer to the reporter's bell (S86)
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Reply != nil {
		text, ok := cleanText(*req.Reply, store.ProblemReplyMax)
		text = strings.TrimSpace(text)
		if !ok || text == "" {
			writeErr(w, http.StatusBadRequest, "reply must be 1–500 characters")
			return
		}
		acct, err := s.st.ReplyProblem(r.Context(), s.actor(r), id, text, req.Done != nil && *req.Done)
		if err != nil {
			adminErr(w, err)
			return
		}
		if acct != 0 {
			s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "notices"})
		}
		s.adminChanged()
		writeJSON(w, http.StatusOK, map[string]any{"told": acct != 0})
		return
	}
	if req.Done == nil {
		writeErr(w, http.StatusBadRequest, "missing done")
		return
	}
	s.done(w, s.st.SetProblemDone(r.Context(), s.actor(r), id, *req.Done))
}

// myProblems: the signed-in person's own problem reports, with the admin's
// answer, for Hulp (Jouw meldingen; S86).
func (s *server) myProblems(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.MyProblems(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// ---------- policy texts (the pages: policy.go) ----------

func (s *server) adminPolicies(w http.ResponseWriter, r *http.Request) {
	out := []map[string]any{}
	for _, k := range store.Policies {
		text, at := s.st.PolicyText(r.Context(), k)
		row := map[string]any{"key": k, "title": policyTitles[k], "text": text, "updated": at, "template": policyTemplate(k)}
		if k == "privacy" {
			modules := s.privacyModules(r.Context())
			row["template"] = renderModules(privacyTemplate, modules)
			row["differences"] = policyDifferences(text, modules)
			row["destinations"] = s.policyDestinations(r.Context())
		}
		out = append(out, row)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) adminPolicy(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	text, ok := cleanText(req.Text, 30000)
	if !ok && strings.TrimSpace(req.Text) != "" {
		writeErr(w, http.StatusBadRequest, "text must be at most 30000 characters")
		return
	}
	s.done(w, s.st.SetPolicy(r.Context(), s.actor(r), r.PathValue("key"), strings.TrimSpace(text)))
}

// ---------- server health ----------

var started = time.Now()

// appVersion is the version stamped at build time (version.Version, from
// deploy/version.sh: the release tag in a release), the same as /healthz;
// a plain go build falls back to the VCS revision Go records.
func appVersion() string {
	if version.Version != "dev" && version.Version != "" {
		return version.Version
	}
	if bi, ok := debug.ReadBuildInfo(); ok {
		rev, dirty := "", false
		for _, kv := range bi.Settings {
			switch kv.Key {
			case "vcs.revision":
				rev = kv.Value
			case "vcs.modified":
				dirty = kv.Value == "true"
			}
		}
		if len(rev) > 12 {
			rev = rev[:12]
		}
		if rev != "" {
			if dirty {
				rev += "+"
			}
			return rev
		}
	}
	return "dev"
}

// WithBackupStamp: a file the operator's backup job touches after each
// successful run (Litestream snapshot, rsync of recordings and media). Its
// age shows in /beheer → Server; older than backupStale is a warning.
func WithBackupStamp(path string) Option {
	return func(s *server) { s.backupStamp = path }
}

const backupStale = 36 * time.Hour

// backupTruth is the one answer to "is there a recent backup of this
// server?" (DESIGN §9, One backup truth). Beheer → Server, the attention
// list on Overzicht, Basis in Server inrichten, the operator's notices and
// the hand-over check all read it. The backups Akkoord makes itself count:
// every chosen target (a folder on this server, the S3 bucket, each
// machine with the duty Backups) must be recent, and one that cannot be
// reached counts as stale at once (Backups as a policy). Without any, the
// operator's stamp file (-backup-stamp) speaks for their own backup job.
// Whichever it is, the backup counts only once an admin confirmed the
// recovery sheet: without the keys outside the database no backup opens.
type backupTruth struct {
	Configured bool   // a target is chosen, or a stamp file is set
	OnMachine  bool   // a machine with class:backups is a target
	Machine    string // those machines' names
	Folder     string // the backup folder on this server, when set
	S3         string // the bucket and prefix, when S3 is a target
	Copies     int    // how many targets are chosen
	Away       string // the first target that cannot be reached now (its name)
	AwayKind   string // and its kind: folder, s3 or machine
	At, Age    int64  // the last good backup (unix s) and its age (s); 0: none
	Stale      bool   // a target older than StaleAfter, never, or unreachable
	Missing    bool   // no backup at all yet (no snapshot, no stamp file)
	StaleAfter int64  // seconds
	Bytes      int64  // the last snapshot's size
	Error      string // an unreachable target's code first, then any error
	Sheet      bool   // the recovery sheet of the current backup.key is confirmed (recovery.go)
	// Check: the weekly Hersteltest of a target failed ("failed"), or a
	// target that has held backups for over a week was never tested
	// ("never"); CheckWhere names that target. A backup that does not
	// open is the case the drill exists for, so it never counts as good.
	Check, CheckWhere string
	// OriginalsAway: the last run could not read every original whose only
	// copy is on another machine, in S3 or at Frameworks.
	OriginalsAway bool
	// OneDisk: the only copy is a folder on the database's own disk (band
	// leader's decision, 25 Dec 2026, "Telt als 'Deels'"): it counts, so
	// hand-over and stopping accept it, but Basis says Deels and the bell
	// asks once for a second disk.
	OneDisk bool
}

// checkGrace: a target with backups older than this and no Hersteltest yet
// was never tested (it runs by itself once a week).
const checkGrace = folderCheckEvery + 24*time.Hour

// need is what the operator must do: "none" (no backup set up), "stale"
// (set up, but old or never ran), "sheet" (the recovery sheet of the
// current backup.key is not confirmed, E20), "check" (Hersteltest failed or
// never ran), "away" (originals kept elsewhere are missing from the last
// run) or "" (in order). Basis, hand-over and stopping the server count
// only "" as a good backup.
func (b backupTruth) need() string {
	switch {
	case !b.Configured:
		return "none"
	case b.Stale || b.Missing:
		return "stale"
	case !b.Sheet:
		return "sheet"
	case b.Check != "":
		return "check"
	case b.OriginalsAway:
		return "away"
	}
	return ""
}

// foldCheck adds one target's Hersteltest and originals to the truth: a
// failed test wins over one never run; the first such target is named.
func (b *backupTruth) foldCheck(t targetStatus, name string, now int64) {
	switch {
	case t.Check != nil && !t.Check.OK && b.Check != "failed":
		b.Check, b.CheckWhere = "failed", name
	case t.Check == nil && !t.Checking && t.First > 0 && now-t.First > int64(checkGrace/time.Second) && b.Check == "":
		b.Check, b.CheckWhere = "never", name
	}
	b.OriginalsAway = b.OriginalsAway || t.Error == errOriginalsAway.Error()
}

func (s *server) backupTruth(ctx context.Context) backupTruth {
	out := s.backupSources(ctx)
	if out.Configured {
		out.Sheet = s.recoveryConfirmed(ctx)
	}
	return out
}

func (s *server) backupSources(ctx context.Context) backupTruth {
	var b backupStatus
	if s.backups != nil {
		b = s.backupState(ctx)
	}
	var targets []targetStatus
	if b.Folder != nil {
		targets = append(targets, *b.Folder)
	}
	if b.S3 != nil {
		targets = append(targets, *b.S3)
	}
	targets = append(targets, b.Machines...)
	if len(targets) > 0 {
		out := backupTruth{Configured: true, StaleAfter: b.StaleAfter, Copies: len(targets)}
		var names []string
		var lastAt int64
		now := s.now().Unix()
		for _, t := range targets {
			name := t.Name
			switch t.Kind {
			case kindFolder:
				out.Folder, name = t.Path, t.Path
			case kindS3:
				out.S3, name = t.Where, "S3"
			default:
				out.OnMachine = true
				names = append(names, t.Name)
			}
			out.Stale = out.Stale || t.Stale
			if unreachable(t.Error) && out.Away == "" {
				out.Away, out.AwayKind, out.Error = name, t.Kind, t.Error
			}
			if out.Error == "" {
				out.Error = t.Error
			}
			out.foldCheck(t, name, now)
			// The last good backup is the newest of any target; it is
			// missing only when no target has one.
			out.At = max(out.At, t.Good)
			if t.Last != nil && t.Good >= lastAt {
				out.Bytes, lastAt = t.Last.Bytes, t.Good
			}
		}
		out.Machine = strings.Join(names, ", ")
		out.OneDisk = len(targets) == 1 && targets[0].Kind == kindFolder && targets[0].SameDisk
		if out.At == 0 {
			out.Missing, out.Stale = true, true
		} else {
			out.Age = max(s.now().Unix()-out.At, 0)
		}
		return out
	}
	out := backupTruth{Configured: s.backupStamp != "", StaleAfter: int64(backupStale.Seconds())}
	if s.backupStamp != "" {
		if fi, err := os.Stat(s.backupStamp); err == nil {
			age := max(s.now().Sub(fi.ModTime()), 0)
			out.At, out.Age, out.Stale = fi.ModTime().Unix(), int64(age.Seconds()), age > backupStale
		} else {
			out.Stale, out.Missing = true, true
		}
	}
	return out
}

// backupHealth is backupTruth as Beheer → Server shows it.
func (s *server) backupHealth(ctx context.Context) map[string]any {
	b := s.backupTruth(ctx)
	out := map[string]any{"configured": b.Configured, "stale_after": b.StaleAfter, "recovery": b.Sheet}
	if b.Copies > 0 {
		out["stale"], out["error"], out["copies"] = b.Stale, b.Error, b.Copies
		if b.OnMachine {
			out["machine"] = b.Machine
		}
		if b.Folder != "" {
			out["folder"] = b.Folder
		}
		if b.S3 != "" {
			out["s3"] = b.S3
		}
		if b.Away != "" {
			out["away"], out["away_kind"] = b.Away, b.AwayKind
		}
		if b.Bytes > 0 {
			out["bytes"] = b.Bytes
		}
		if b.Check != "" {
			out["check"], out["check_where"] = b.Check, b.CheckWhere
		}
		if b.OriginalsAway {
			out["originals_away"] = true
		}
		if b.OneDisk {
			out["one_disk"] = true
		}
	} else if b.Configured {
		out["stale"] = b.Stale
	}
	if b.Missing {
		out["missing"] = true
	} else if b.At > 0 {
		out["at"], out["age"] = b.At, b.Age
	}
	return out
}

func dirBytes(dir string) (n int64) {
	if dir == "" {
		return 0
	}
	filepath.WalkDir(dir, func(_ string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if fi, err := d.Info(); err == nil {
				n += fi.Size()
			}
		}
		return nil
	})
	return n
}

func fileBytes(p string) int64 {
	if fi, err := os.Stat(p); err == nil {
		return fi.Size()
	}
	return 0
}

type diskInfo struct {
	Total int64  `json:"total,omitempty"`
	Path  string `json:"path,omitempty"`
	Bytes int64  `json:"bytes"`
	Free  int64  `json:"free,omitempty"` // 0: unknown
}

func freeOf(dir string) int64 {
	if dir == "" {
		return 0
	}
	if n, ok := diskFree(dir); ok {
		return int64(n)
	}
	return 0
}

func (s *server) adminHealth(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	dbFile := s.st.DBFile(ctx)
	db := diskInfo{Path: filepath.Base(dbFile), Bytes: s.st.DBBytes(ctx)}
	if dbFile != "" {
		db.Bytes = fileBytes(dbFile) + fileBytes(dbFile+"-wal")
		db.Free = freeOf(filepath.Dir(dbFile))
		db.Total = diskTotal(filepath.Dir(dbFile))
	}
	rec := diskInfo{Path: filepath.Base(s.recDir), Bytes: dirBytes(s.recDir), Free: freeOf(s.recDir), Total: diskTotal(s.recDir)}
	med := diskInfo{}
	if lm, ok := s.media.(localMedia); ok {
		med = diskInfo{Path: filepath.Base(lm.dir), Bytes: dirBytes(lm.dir), Free: freeOf(lm.dir), Total: diskTotal(lm.dir)}
	}
	usage, err := s.st.Usage(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	backup := s.backupHealth(ctx)
	// The running version's admin note and the earlier ones, embedded in
	// the binary (internal/version/adminnotes.md).
	notes, err := version.ParseAdminNotes(version.AdminNotesFile)
	if err != nil {
		serverErr(w, err)
		return
	}
	own, earlier := version.NotesFor(appVersion(), notes)
	if earlier == nil {
		earlier = []version.AdminNote{}
	}
	health := map[string]any{
		"notes":   map[string]any{"own": own, "earlier": earlier},
		"version": appVersion(), "go": strings.TrimPrefix(goVersion(), "go"), "started": started.Unix(), "uptime": int64(time.Since(started).Seconds()),
		"db": db, "recordings": rec, "media": med, "bands": usage, "backup": backup,
		"open_problems": s.st.OpenProblems(ctx), "ffmpeg": s.ffEnabled(),
		"version_check": s.versionView(ctx),
		"last_stop":     s.lastStop(ctx), // the previous run's unclean stop (serverlog.go)
	}
	// Pupil takes through lesbrieven (S98): a count and bytes, never a file, label or band.
	if n, bytes, err := s.st.PupilTakeTotals(ctx); err == nil {
		health["pupil_takes"] = map[string]any{"n": n, "bytes": bytes}
	}
	if s.stems != nil {
		health["stems"], health["stems_worker"] = s.stems.observation(s)
		totals, err := s.st.PartsQueue(ctx)
		if err != nil {
			serverErr(w, err)
			return
		}
		health["stems_queue"] = totals
	}
	writeJSON(w, http.StatusOK, health)
}

func goVersion() string {
	if bi, ok := debug.ReadBuildInfo(); ok {
		return bi.GoVersion
	}
	return ""
}

// resumeAccountPurges finishes account deletions whose purge was cut short
// (a crash, a restart) and removes the files of their media.
func (s *server) resumeAccountPurges(ctx context.Context) {
	media, err := s.st.ResumeAccountPurges(ctx)
	if len(media) > 0 {
		s.removeDeletedMedia(ctx, media)
		s.sweepDeletedRecordings(ctx)
	}
	if err != nil && ctx.Err() == nil {
		slog.Warn("account purge deferred", "err", err)
	}
}
