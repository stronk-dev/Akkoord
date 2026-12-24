package server

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"html/template"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The programme's pages for people without an account (J16, S39):
//
//	GET/POST /avond/plek/{token}           a band's slot: Ja, wij spelen / Kunnen niet; a lid: Ja, voor <band>
//	GET/POST /avond/helpen/{token}         the helpers link: tasks by time, a name per task, no script
//	GET      /avond/helpen/{token}/agenda.ics?taak=…   one shift as a calendar entry
//	GET      /avond/draaiboek/{token}      the day's run sheet, read only, printable
//	GET      /avond/draaiboek/{token}/agenda.ics       the whole programme as one entry
//
// Server-rendered and plain forms (the crew link's way), so they work in a
// chat app's own browser. What each shows is cut in store/programme.go
// (ForSlot, ForHelpers, ForDraaiboek): never money but the slot's own fee,
// never member names, never song text. The preview card carries only the
// programme's name, the day and the slot's time or "Help mee". A post from
// another site is refused; GET never writes.

func (s *server) programmePages(mux *http.ServeMux, limits *attempts) {
	mux.HandleFunc("GET /avond/plek/{token}", limits.limit(s.slotPage))
	mux.HandleFunc("POST /avond/plek/{token}", limits.limit(s.slotPost))
	mux.HandleFunc("GET /avond/helpen/{token}", limits.limit(s.helpersPage))
	mux.HandleFunc("POST /avond/helpen/{token}", limits.limit(s.helpersPost))
	mux.HandleFunc("GET /avond/helpen/{token}/agenda.ics", limits.limit(s.helpersICS))
	mux.HandleFunc("GET /avond/draaiboek/{token}", limits.limit(s.draaiboekPage))
	mux.HandleFunc("GET /avond/draaiboek/{token}/agenda.ics", limits.limit(s.draaiboekICS))
}

func init() {
	for k, v := range map[string][4]string{
		"prog.order":              {"Optreden %d van %d", "Set %d of %d", "Auftritt %d von %d", "Concert %d sur %d"},
		"prog.there":              {"Wat is er al", "Already there", "Schon vorhanden", "Déjà sur place"},
		"prog.fee":                {"Gage", "Fee", "Gage", "Cachet"},
		"prog.running":            {"Programma", "Running order", "Ablauf", "Programme"},
		"prog.set":                {"Optreden %d", "Set %d", "Auftritt %d", "Concert %d"},
		"prog.soundcheck":         {"Soundcheck", "Soundcheck", "Soundcheck", "Balance"},
		"prog.soundFor":           {"Soundcheck %s", "Soundcheck %s", "Soundcheck %s", "Balance %s"},
		"prog.ask":                {"Vragen? Bel %s: %s", "Questions? Call %s: %s", "Fragen? Ruf %s an: %s", "Des questions ? Appelle %s : %s"},
		"prog.askInvite":          {"Vragen via de uitnodiging die je kreeg.", "Questions: reply to the invitation you got.", "Fragen: antworte auf die Einladung, die du bekommen hast.", "Des questions : réponds à l’invitation reçue."},
		"prog.bandName":           {"Naam van de band", "Band name", "Name der Band", "Nom du groupe"},
		"prog.yourName":           {"Jouw naam", "Your name", "Dein Name", "Ton prénom"},
		"prog.yes":                {"Ja, wij spelen", "Yes, we’ll play", "Ja, wir spielen", "Oui, on joue"},
		"prog.no":                 {"Kunnen niet", "We can’t", "Können nicht", "On ne peut pas"},
		"prog.yesFor":             {"Ja, voor %s", "Yes, for %s", "Ja, für %s", "Oui, pour %s"},
		"prog.phoneOpt":           {"Jouw telefoon voor de commissie (mag leeg)", "Your phone for the committee (optional)", "Deine Telefonnummer für das Komitee (optional)", "Ton téléphone pour le comité (facultatif)"},
		"prog.saidYes":            {"Jullie zeiden ja (%s).", "You said yes (%s).", "Ihr habt zugesagt (%s).", "Vous avez dit oui (%s)."},
		"prog.withdraw":           {"Toch niet", "Not after all", "Doch nicht", "Finalement non"},
		"prog.inPlanner":          {"In jullie planner gezet. Bevestig als genoeg mensen kunnen.", "Put in your planner. Confirm when enough of you can.", "In euren Planer gesetzt. Bestätigt, wenn genug können.", "Ajouté à votre planning. Confirmez quand assez de membres peuvent."},
		"prog.toAfspraak":         {"Naar de afspraak", "Open the gig", "Zum Termin", "Voir la date"},
		"prog.plays":              {"%s speelt hier.", "%s plays here.", "%s spielt hier.", "%s joue ici."},
		"prog.noted":              {"Doorgegeven. De commissie vraagt een andere band.", "Passed on. The committee will ask another band.", "Weitergegeben. Das Komitee fragt eine andere Band.", "Transmis. Le comité demandera un autre groupe."},
		"prog.thanks":             {"Dank je! De commissie ziet jullie ja.", "Thanks! The committee sees your yes.", "Danke! Das Komitee sieht eure Zusage.", "Merci ! Le comité voit votre oui."},
		"prog.needBoth":           {"Vul de naam van de band en je eigen naam in.", "Fill in the band’s name and your own.", "Trag den Namen der Band und deinen eigenen ein.", "Indique le nom du groupe et ton prénom."},
		"prog.lidOnly":            {"Alleen een lid van de band kan ja zeggen. Een invaller of aanhang vraagt een lid.", "Only a member of the band can say yes. A dep or supporter asks a member.", "Nur ein Bandmitglied kann zusagen. Aushilfen oder Fans fragen ein Mitglied.", "Seul un membre du groupe peut dire oui. Un remplaçant ou un fan demande à un membre."},
		"prog.address":            {"Adres en verzamelpunt", "Address and meeting point", "Adresse und Treffpunkt", "Adresse et point de rendez-vous"},
		"prog.uitloop":            {"Loopt %d min uit", "Running %d min late", "%d Min. Verspätung", "%d min de retard"},
		"prog.uitloopYou":         {"Loopt %d min uit, jullie nu %s", "Running %d min late, you’re now on at %s", "%d Min. Verspätung, ihr jetzt um %s", "%d min de retard, vous jouez à %s"},
		"prog.now":                {"Nu", "Now", "Jetzt", "Maintenant"},
		"prog.was":                {"was %s", "was %s", "statt %s", "au lieu de %s"},
		"prog.helpTitle":          {"Help mee · %s", "Help out · %s", "Hilf mit · %s", "Viens aider · %s"},
		"prog.helpDesc":           {"Zet je naam bij een klus, zonder account.", "Put your name on a task, no account needed.", "Trag deinen Namen bei einer Aufgabe ein, ohne Konto.", "Inscris ton prénom à une tâche, sans compte."},
		"prog.left1":              {"nog 1 plek", "1 place left", "noch 1 Platz", "encore 1 place"},
		"prog.leftN":              {"nog %d plekken", "%d places left", "noch %d Plätze", "encore %d places"},
		"prog.full":               {"Vol", "Full", "Voll", "Complet"},
		"prog.reserve":            {"reserve", "reserve", "Reserve", "réserve"},
		"prog.do":                 {"Ik doe dit", "I’ll do this", "Mach ich", "Je m’en charge"},
		"prog.doReserve":          {"Toch erbij (reserve)", "Join anyway (reserve)", "Trotzdem dazu (Reserve)", "M’inscrire quand même (réserve)"},
		"prog.needName":           {"Vul je naam in.", "Fill in your name.", "Trag deinen Namen ein.", "Indique ton prénom."},
		"prog.know":               {"Wat moet je weten", "What to know", "Was du wissen musst", "À savoir"},
		"prog.name":               {"Je naam", "Your name", "Dein Name", "Ton prénom"},
		"prog.signup":             {"Opgeven", "Sign up", "Eintragen", "M’inscrire"},
		"prog.other":              {"Iemand anders opgeven", "Sign someone else up", "Jemand anderen eintragen", "Inscrire quelqu’un d’autre"},
		"prog.otherName":          {"Naam", "Name", "Name", "Prénom"},
		"prog.remove":             {"Weghalen", "Remove", "Entfernen", "Retirer"},
		"prog.removed":            {"%s weggehaald.", "%s removed.", "%s entfernt.", "%s retiré·e."},
		"prog.undo":               {"Ongedaan maken", "Undo", "Rückgängig", "Annuler"},
		"prog.you":                {"jij", "you", "du", "toi"},
		"prog.viaLink":            {"via de link", "via the link", "über den Link", "via le lien"},
		"prog.viaCommittee":       {"via de commissie", "via the committee", "über das Komitee", "via le comité"},
		"prog.youAre":             {"Je staat bij %s", "You’re on %s", "Du bist bei %s", "Tu es inscrit·e à %s"},
		"prog.calendar":           {"In mijn agenda", "Add to my calendar", "In meinen Kalender", "Ajouter à mon agenda"},
		"prog.contact":            {"Contact", "Contact", "Kontakt", "Contact"},
		"prog.private":            {"Hier staan alleen de klussen, tijden en voornamen. De namen worden de dag erna om 12:00 gewist.", "Only tasks, times and first names are here. The names are deleted at noon the day after.", "Hier stehen nur Aufgaben, Zeiten und Vornamen. Die Namen werden am Tag danach um 12 Uhr gelöscht.", "Seuls les tâches, horaires et prénoms figurent ici. Les prénoms sont effacés le lendemain à midi."},
		"prog.goneWhy":            {"Het feest is voorbij, de link is vervangen of de commissie heeft hem ingetrokken.", "The party is over, the link was replaced or the committee withdrew it.", "Das Fest ist vorbei, der Link wurde ersetzt oder vom Komitee zurückgezogen.", "La fête est passée, le lien a été remplacé ou le comité l’a retiré."},
		"prog.draaiboek":          {"Draaiboek · %s", "Run sheet · %s", "Ablaufplan · %s", "Feuille de route · %s"},
		"prog.draaiDesc":          {"Het tijdschema van de dag, wie er speelt en wie helpt.", "The day’s schedule, who plays and who helps.", "Der Zeitplan des Tages, wer spielt und wer hilft.", "Le planning du jour, qui joue et qui aide."},
		"prog.slotDesc":           {"Speel je mee? Kijk en zeg ja of nee.", "Will you play? Look and say yes or no.", "Spielt ihr mit? Schau und sag ja oder nein.", "Vous jouez ? Regarde et dis oui ou non."},
		"prog.print":              {"Afdrukken", "Print", "Drucken", "Imprimer"},
		"prog.brings":             {"Neemt mee", "Brings", "Bringt mit", "Apporte"},
		"prog.helpers":            {"Vrijwilligers", "Volunteers", "Helfer", "Bénévoles"},
		"prog.plots":              {"Podiumplannen", "Stage plots", "Bühnenpläne", "Plans de scène"},
		"prog.committee":          {"Commissie", "Committee", "Komitee", "Comité"},
		"prog.timeFollows":        {"tijd volgt", "time to follow", "Zeit folgt", "horaire à venir"},
		"prog.nobody":             {"nog niemand", "nobody yet", "noch niemand", "personne encore"},
		"prog.shared":             {"Gedeeld materiaal", "Shared gear", "Geteiltes Material", "Matériel partagé"},
		"prog.yourSlot":           {"Jullie tijd", "Your time", "Eure Zeit", "Votre horaire"},
		"prog.b.drumstel":         {"Drumstel", "Drum kit", "Schlagzeug", "Batterie"},
		"prog.b.basversterker":    {"Basversterker", "Bass amp", "Bassverstärker", "Ampli basse"},
		"prog.b.gitaarversterker": {"Gitaarversterker", "Guitar amp", "Gitarrenverstärker", "Ampli guitare"},
		"prog.b.pa":               {"PA", "PA", "PA", "Sono"},
		"prog.b.toetsen":          {"Toetsen", "Keyboards", "Keyboards", "Claviers"},
		"prog.b.monitors":         {"Monitors", "Monitors", "Monitore", "Retours"},
		"prog.b.licht":            {"Licht", "Lights", "Licht", "Lumières"},
		"prog.p.pa":               {"Geluid (PA)", "Sound (PA)", "Ton (PA)", "Sono (PA)"},
		"prog.p.technicus":        {"Iemand voor het geluid", "A sound engineer", "Jemand für den Ton", "Un·e ingé son"},
		"prog.p.podium":           {"Podium", "Stage", "Bühne", "Scène"},
		"prog.p.licht":            {"Licht", "Lights", "Licht", "Lumières"},
		"prog.p.stroom":           {"Stroom voor een band", "Power for a band", "Strom für eine Band", "Électricité pour un groupe"},
		"prog.p.backline":         {"Backline", "Backline", "Backline", "Backline"},
	} {
		noticePhrases[k] = v
	}
}

// ---------- rows as a page shows them ----------

type progPageRow struct {
	ID        int64
	Time, Was string
	What, Who string
	Kind      string
	Now, Mine bool
	Brings    string
}

// progMinutes: the page's clock on the programme's day (server time).
func (s *server) progNow() (string, int) {
	t := s.now()
	return t.Format(time.DateOnly), t.Hour()*60 + t.Minute()
}

func hm(t string) int {
	if len(t) != 5 {
		return -1
	}
	h, _ := strconv.Atoi(t[:2])
	m, _ := strconv.Atoi(t[3:])
	return h*60 + m
}

func hmAt(m int) string {
	m = ((m % 1440) + 1440) % 1440
	return fmt.Sprintf("%02d:%02d", m/60, m%60)
}

// progRows: the schedule in time order, with Uitloop applied to the rows
// that have not started yet and Nu on the row that runs now (on the day).
func (s *server) progRows(l noticeLanguage, p store.Programme) []progPageRow {
	today, now := s.progNow()
	onDay := today == p.Day
	n := 0
	for _, x := range p.Slots {
		if x.Kind == "optreden" && x.Removed == 0 {
			n++
		}
	}
	names := map[int64]string{}
	for _, x := range p.Slots {
		if x.Kind == "optreden" {
			names[x.ID] = x.Band
			if names[x.ID] == "" {
				names[x.ID] = l.line("prog.set", x.Order)
			}
		}
	}
	out := []progPageRow{}
	for _, x := range p.Slots {
		if x.Removed != 0 {
			continue
		}
		r := progPageRow{ID: x.ID, Kind: x.Kind, Mine: x.Mine}
		switch x.Kind {
		case "optreden":
			r.What = names[x.ID]
			if x.Band != "" {
				r.Who = l.line("prog.set", x.Order)
			}
			var b []string
			for _, k := range x.Brings {
				b = append(b, l.line("prog.b."+k))
			}
			r.Brings = strings.Join(b, ", ")
		case "soundcheck":
			r.What = l.line("prog.soundFor", names[x.ForSlot])
		default:
			r.What = x.Label
		}
		start, end := hm(x.Start), hm(x.End)
		if start >= 0 && onDay && p.Uitloop > 0 && start+p.Uitloop > now {
			r.Was = l.line("prog.was", x.Start)
			start += p.Uitloop
			if end >= 0 {
				end += p.Uitloop
			}
		}
		switch {
		case start < 0:
			r.Time = l.line("prog.timeFollows")
		case end < 0:
			r.Time = hmAt(start)
		default:
			r.Time = hmAt(start) + "–" + hmAt(end)
			if onDay && start <= now && now < end {
				r.Now = true
			}
		}
		out = append(out, r)
	}
	return out
}

func (l noticeLanguage) progPresent(keys []string) string {
	var out []string
	for _, k := range keys {
		out = append(out, l.line("prog.p."+k))
	}
	return strings.Join(out, ", ")
}

// ---------- the shared page shell ----------

type progPage struct {
	Lang, Title, Sub, Org string
	Card                  template.HTML
	Nonce                 string
	Gone                  bool
	GoneTitle, GoneWhy    string
	Uitloop               string
	Msg, Warn             string
	Undo                  int64
	UndoLabel             string
	Action                string
	Rows                  []progPageRow
	RunningH, NowLabel    string
	Body                  template.HTML // the page's own part
	Foot                  string
	Print                 string
	ICS                   string
	ICSLabel              string
}

var progTmpl = template.Must(template.New("prog").Parse(`<!DOCTYPE html><html lang="{{.Lang}}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>{{.Title}} · Akkoord</title>{{.Card}}<style>
:root{--bg:#fff7ec;--card:#fff;--line:#e6d8c6;--ink:#2a1d16;--soft:#6b5a4c;--acc:#b4452b;--ok:#2f7d4a;--okbg:#e3f3e7;--warnbg:#fdf1ee;--nowbg:#fbf0d4}
@media(prefers-color-scheme:dark){:root{--bg:#15100c;--card:#221a14;--line:#3a2e25;--ink:#f3e7d9;--soft:#bba996;--acc:#f0943d;--ok:#7fd39a;--okbg:#1f3a28;--warnbg:#3d211b;--nowbg:#3a3016}}
*{box-sizing:border-box}body{margin:0;font:16px/1.45 system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--ink)}
main{max-width:760px;margin:0 auto;padding:16px 12px 40px}main.wide{max-width:1200px}h1{font-size:22px;margin:4px 0 2px;overflow-wrap:anywhere}h2{font-size:17px;margin:18px 0 6px}p{margin:6px 0}.soft{color:var(--soft);font-size:14px}
.box{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px;margin:12px 0;overflow-wrap:anywhere}
.msg{background:var(--okbg);border-left:3px solid var(--ok);padding:8px 10px;border-radius:0 8px 8px 0}.msg.warn{background:var(--warnbg);border-left-color:var(--acc)}
.late{font-weight:700;color:var(--acc)}
ol.rows{list-style:none;margin:0;padding:0;display:grid;gap:2px}ol.rows li{display:grid;grid-template-columns:7.5em 1fr;gap:8px;padding:8px 6px;border-radius:10px}
ol.rows li.now{background:var(--nowbg)}ol.rows li.mine{box-shadow:inset 3px 0 0 var(--acc)}ol.rows time{font-variant-numeric:tabular-nums;font-weight:600}ol.rows .was{display:block;font-weight:400;font-size:13px;color:var(--soft);text-decoration:line-through}
.tag{display:inline-block;font-size:12px;font-weight:700;padding:1px 8px;border-radius:99px;background:var(--acc);color:#fff;margin-left:6px;vertical-align:1px}
form.f{display:grid;gap:8px;max-width:440px}form.f label{display:grid;gap:4px;font-weight:600}
input[type=text],input[type=tel]{font:inherit;color:inherit;background:var(--card);min-height:44px;padding:0 10px;border:1px solid var(--line);border-radius:10px;width:100%}
button,.btn{font:inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-weight:600;text-decoration:none}
.pri{background:var(--acc);border-color:var(--acc);color:#fff}.link{background:none;border:0;color:var(--acc);padding:0 4px;min-height:44px}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
table.tasks{border-collapse:collapse;width:100%}table.tasks td{border-top:1px solid var(--line);padding:10px 4px;vertical-align:top}
.task h3{margin:0;font-size:16px}.names{list-style:none;margin:6px 0;padding:0;display:grid;gap:4px}.names li{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.names li.me b::after{content:"";}.names form{display:inline}details>summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--acc);font-weight:600}
.cols{display:grid;gap:12px}@media(min-width:1000px){.cols{grid-template-columns:3fr 2fr;align-items:start}}
.plot{overflow-x:auto}
@media print{body{background:#fff;color:#000}.noprint,form,details>summary{display:none}.box{border-color:#999}}
</style></head><body><main id="prog"{{if .Rows}} class="wide"{{end}}>
{{if .Gone}}<div class="box"><h1 id="progGone">{{.GoneTitle}}</h1><p>{{.GoneWhy}}</p></div>{{else}}
<h1 id="progTitle">{{.Title}}</h1><p class="soft" id="progSub">{{.Sub}}</p>{{if .Org}}<p class="soft">{{.Org}}</p>{{end}}
{{if .Uitloop}}<p class="late" id="progLate" role="status">{{.Uitloop}}</p>{{end}}
{{if .Msg}}<p class="msg{{if .Warn}} warn{{end}}" id="progMsg" role="status">{{.Msg}}{{if .Undo}} <form method="post" action="{{.Action}}" style="display:inline"><input type="hidden" name="action" value="undo"><input type="hidden" name="id" value="{{.Undo}}"><button class="link" id="progUndo">{{.UndoLabel}}</button></form>{{end}}</p>{{end}}
{{.Body}}
{{if .ICS}}<p class="bar noprint"><a class="btn" href="{{.ICS}}" id="progICS">{{.ICSLabel}}</a>{{if .Print}}<button type="button" id="progPrint">{{.Print}}</button>{{end}}</p>{{end}}
{{if .Foot}}<p class="soft">{{.Foot}}</p>{{end}}{{end}}
</main>{{if .Print}}<script nonce="{{.Nonce}}">document.getElementById('progPrint')?.addEventListener('click',function(){print()})</script>{{end}}</body></html>`))

func renderProg(w http.ResponseWriter, code int, d progPage) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("Referrer-Policy", "no-referrer") // the token is in the path
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-"+d.Nonce+"'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
	w.WriteHeader(code)
	progTmpl.Execute(w, d)
}

func progNonce() string {
	b := make([]byte, 12)
	rand.Read(b)
	return base64.RawStdEncoding.EncodeToString(b)
}

func (s *server) progGone(w http.ResponseWriter, r *http.Request) {
	l, lang := s.prikLanguage(r)
	renderProg(w, http.StatusNotFound, progPage{Lang: noticeCodes[l], Title: l.line("prik.gone"), Nonce: progNonce(), Gone: true,
		GoneTitle: l.line("prik.gone"), GoneWhy: l.line("prog.goneWhy"), Card: template.HTML(appCardMeta(s.baseURL(r), lang, ""))})
}

func (s *server) progBase(r *http.Request, l noticeLanguage, p store.Programme, title, desc string) progPage {
	d := progPage{Lang: noticeCodes[l], Title: title, Nonce: progNonce(), Org: p.Org, Action: r.URL.Path,
		Card: template.HTML(linkCardMeta(s.baseURL(r), title+" · "+l.when(p.Day, "", "", ""), desc))}
	if p.Uitloop > 0 {
		d.Uitloop = l.line("prog.uitloop", p.Uitloop)
	}
	return d
}

func formOK(r *http.Request) bool {
	if o := r.Header.Get("Origin"); o != "" && o != "null" {
		if u, err := url.Parse(o); err != nil || u.Host != r.Host {
			return false
		}
	}
	return r.Header.Get("Sec-Fetch-Site") != "cross-site"
}

func rowsHTML(rows []progPageRow, l noticeLanguage, brings bool) string {
	e := template.HTMLEscapeString
	var b strings.Builder
	b.WriteString(`<ol class="rows" id="progRows">`)
	for _, x := range rows {
		cls := []string{}
		if x.Now {
			cls = append(cls, "now")
		}
		if x.Mine {
			cls = append(cls, "mine")
		}
		b.WriteString(`<li data-kind="` + e(x.Kind) + `" class="` + strings.Join(cls, " ") + `"><time>` + e(x.Time))
		if x.Was != "" {
			b.WriteString(`<span class="was">` + e(x.Was) + `</span>`)
		}
		b.WriteString(`</time><div><b>` + e(x.What) + `</b>`)
		if x.Now {
			b.WriteString(`<span class="tag">` + e(l.line("prog.now")) + `</span>`)
		}
		if x.Who != "" {
			b.WriteString(` <span class="soft">· ` + e(x.Who) + `</span>`)
		}
		if brings && x.Brings != "" {
			b.WriteString(`<div class="soft">` + e(l.line("prog.brings")) + `: ` + e(x.Brings) + `</div>`)
		}
		b.WriteString(`</div></li>`)
	}
	b.WriteString(`</ol>`)
	return b.String()
}

// ---------- the slot link ----------

func (s *server) slotFor(r *http.Request) (store.Programme, int64, bool) {
	id, kind, slot, err := s.st.ProgrammeByToken(r.Context(), r.PathValue("token"))
	if err != nil || kind != "plek" {
		return store.Programme{}, 0, false
	}
	p, err := s.st.ProgrammeView(r.Context(), id, nil)
	if err != nil {
		return store.Programme{}, 0, false
	}
	return p, slot, true
}

// lidBands: the signed-in account's bands where it is a lid (they may say yes).
func (s *server) lidBands(r *http.Request) (store.Member, []store.MyBand, bool) {
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return store.Member{}, nil, false
	}
	m, err := s.st.SessionMember(r.Context(), c.Value)
	if err != nil || m.Account == 0 {
		return store.Member{}, nil, false
	}
	all, _ := s.st.Bands(r.Context(), m.Account)
	var out []store.MyBand
	for _, b := range all {
		if b.Tier == store.TierLid {
			out = append(out, b)
		}
	}
	return m, out, true
}

func (s *server) slotPage(w http.ResponseWriter, r *http.Request) {
	p, slot, ok := s.slotFor(r)
	if !ok {
		s.progGone(w, r)
		return
	}
	s.renderSlot(w, r, p, slot, r.URL.Query().Get("m"))
}

func (s *server) renderSlot(w http.ResponseWriter, r *http.Request, full store.Programme, slot int64, msg string) {
	l, _ := s.prikLanguage(r)
	p := full.ForSlot(slot)
	var mine store.ProgrammeSlot
	n := 0
	for _, x := range p.Slots {
		if x.Kind == "optreden" {
			n++
		}
		if x.ID == slot {
			mine = x
		}
	}
	for _, x := range full.Slots {
		if x.ID == slot {
			mine.Workspace, mine.By = x.Workspace, x.By
		}
	}
	when := l.when(p.Day, "", "", "")
	if mine.Start != "" {
		when += " · " + mine.Start
		if mine.End != "" {
			when += "–" + mine.End
		}
	}
	d := s.progBase(r, l, p, p.Title, when+" · "+l.line("prog.slotDesc"))
	d.Sub = when + " · " + p.Town
	if p.Uitloop > 0 && mine.Start != "" {
		d.Uitloop = l.line("prog.uitloopYou", p.Uitloop, hmAt(hm(mine.Start)+p.Uitloop))
	}
	e := template.HTMLEscapeString
	var b strings.Builder
	b.WriteString(`<div class="box"><p><b id="progOrder">` + e(l.line("prog.order", mine.Order, n)) + `</b></p>`)
	if mine.Fee > 0 {
		b.WriteString(`<p id="progFee">` + e(l.line("prog.fee")) + `: €` + e(euroText(mine.Fee)) + `</p>`)
	}
	if len(p.Present) > 0 {
		b.WriteString(`<p>` + e(l.line("prog.there")) + `: ` + e(l.progPresent(p.Present)) + `</p>`)
	}
	if p.Address != "" {
		b.WriteString(`<p id="progAddress">` + e(l.line("prog.address")) + `: ` + e(p.Address) + `</p>`)
	}
	if p.Name != "" && p.Phone != "" {
		b.WriteString(`<p id="progAsk">` + e(l.line("prog.ask", p.Name, p.Phone)) + `</p>`)
	} else {
		b.WriteString(`<p class="soft">` + e(l.line("prog.askInvite")) + `</p>`)
	}
	b.WriteString(`</div>`)
	m, lids, signed := s.lidBands(r)
	switch {
	case msg == "ja" && mine.Workspace != 0:
		b.WriteString(`<p class="msg" id="progPlanner">` + e(l.line("prog.inPlanner")) + `</p>`)
		if ev := s.slotEvent(r, full.Request, mine.Workspace); ev != 0 {
			b.WriteString(`<p><a class="btn pri" id="progAfspraak" href="/afspraak/` + strconv.FormatInt(ev, 10) + `">` + e(l.line("prog.toAfspraak")) + `</a></p>`)
		}
	case mine.Workspace != 0:
		b.WriteString(`<p class="msg" id="progTaken">` + e(l.line("prog.plays", mine.Band)) + `</p>`)
		for _, x := range lids {
			if x.ID == mine.Workspace {
				if ev := s.slotEvent(r, full.Request, mine.Workspace); ev != 0 {
					b.WriteString(`<p><a class="btn" id="progAfspraak" href="/afspraak/` + strconv.FormatInt(ev, 10) + `">` + e(l.line("prog.toAfspraak")) + `</a></p>`)
				}
			}
		}
	case mine.State == "ja":
		if msg == "ja" {
			b.WriteString(`<p class="msg" id="progThanks">` + e(l.line("prog.thanks")) + `</p>`)
		}
		b.WriteString(`<p id="progSaid">` + e(l.line("prog.saidYes", mine.By)) + `</p><form method="post" class="f"><input type="hidden" name="action" value="nee"><button id="progWithdraw">` + e(l.line("prog.withdraw")) + `</button></form>`)
	default:
		if msg == "naam" {
			b.WriteString(`<p class="msg warn" role="alert">` + e(l.line("prog.needBoth")) + `</p>`)
		}
		if signed && len(lids) > 0 {
			b.WriteString(`<form method="post" class="f" id="progLid"><input type="hidden" name="action" value="lid">`)
			b.WriteString(`<label for="progPhone">` + e(l.line("prog.phoneOpt")) + `<input type="tel" id="progPhone" name="phone" maxlength="30" autocomplete="tel"></label><div class="bar">`)
			for _, x := range lids {
				b.WriteString(`<button class="pri" name="ws" value="` + strconv.FormatInt(x.ID, 10) + `">` + e(l.line("prog.yesFor", x.Name)) + `</button>`)
			}
			b.WriteString(`</div></form>`)
		} else if signed {
			_ = m
			b.WriteString(`<p class="soft">` + e(l.line("prog.lidOnly")) + `</p>`)
		}
		if !signed || len(lids) == 0 {
			b.WriteString(`<form method="post" class="f" id="progYes"><input type="hidden" name="action" value="ja">
<label for="progBand">` + e(l.line("prog.bandName")) + `<input type="text" id="progBand" name="band" maxlength="80" required value="` + e(mine.Band) + `"></label>
<label for="progName">` + e(l.line("prog.yourName")) + `<input type="text" id="progName" name="name" maxlength="60" autocomplete="given-name" required></label>
<button class="pri" id="progJa">` + e(l.line("prog.yes")) + `</button></form>`)
		}
		b.WriteString(`<form method="post" class="f" style="margin-top:8px"><input type="hidden" name="action" value="nee"><button id="progNee">` + e(l.line("prog.no")) + `</button></form>`)
	}
	b.WriteString(`<h2>` + e(l.line("prog.running")) + `</h2>` + rowsHTML(s.progRows(l, p), l, false))
	d.Body = template.HTML(b.String())
	renderProg(w, http.StatusOK, d)
}

func euroText(c int64) string {
	if c%100 == 0 {
		return strconv.FormatInt(c/100, 10)
	}
	return fmt.Sprintf("%d,%02d", c/100, c%100)
}

func (s *server) slotEvent(r *http.Request, id, ws int64) int64 {
	var ev int64
	s.st.DB.QueryRowContext(r.Context(), `SELECT coalesce(event_id,0) FROM evening_asks WHERE request_id=? AND workspace_id=?`, id, ws).Scan(&ev)
	return ev
}

func (s *server) slotPost(w http.ResponseWriter, r *http.Request) {
	if !formOK(r) {
		http.Error(w, "cross-site form", http.StatusForbidden)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if r.ParseForm() != nil {
		s.progGone(w, r)
		return
	}
	p, slot, ok := s.slotFor(r)
	if !ok {
		s.progGone(w, r)
		return
	}
	back := r.URL.Path
	ctx := r.Context()
	var err error
	msg := ""
	switch r.PostForm.Get("action") {
	case "ja":
		band, name := cleanName(r.PostForm.Get("band"), 80), cleanName(r.PostForm.Get("name"), 60)
		if band == "" || name == "" {
			http.Redirect(w, r, back+"?m=naam", http.StatusSeeOther)
			return
		}
		err, msg = s.st.AnswerSlot(ctx, p.Request, slot, "ja", band, name), "ja"
	case "nee":
		err = s.st.AnswerSlot(ctx, p.Request, slot, "nee", "", "")
		if err == nil {
			l, _ := s.prikLanguage(r)
			d := s.progBase(r, l, p.ForSlot(slot), p.Title, "")
			d.Msg = l.line("prog.noted")
			renderProg(w, http.StatusOK, d)
			s.mediationChanged(r, s.cardBands(p.Request)...)
			return
		}
	case "lid":
		m, lids, signed := s.lidBands(r)
		ws, _ := strconv.ParseInt(r.PostForm.Get("ws"), 10, 64)
		var band store.Member
		for _, x := range lids {
			if x.ID == ws {
				band = store.Member{ID: x.Member, Account: m.Account, Workspace: store.Workspace{ID: x.ID, Name: x.Name}, Tier: x.Tier}
			}
		}
		if !signed || band.ID == 0 {
			http.Redirect(w, r, back, http.StatusSeeOther)
			return
		}
		s.st.DB.QueryRowContext(ctx, `SELECT display_name FROM members WHERE id=?`, band.ID).Scan(&band.DisplayName)
		phone := cleanName(r.PostForm.Get("phone"), 30)
		if phone != "" && !phoneRE.MatchString(phone) {
			phone = ""
		}
		err, msg = s.st.AcceptSlot(ctx, band, p.Request, slot, phone), "ja"
		if err == nil {
			s.mediationChanged(r, ws)
		}
	default:
		http.Redirect(w, r, back, http.StatusSeeOther)
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		s.progGone(w, r)
		return
	}
	if err != nil && !errors.Is(err, store.ErrSlotTaken) && !errors.Is(err, store.ErrEveningState) {
		serverErr(w, err)
		return
	}
	if err != nil {
		msg = ""
	}
	s.mediationChanged(r, s.cardBands(p.Request)...)
	if msg != "" {
		back += "?m=" + msg
	}
	http.Redirect(w, r, back, http.StatusSeeOther)
}

// ---------- the helpers link ----------

const helperCookie = "akk_helpen"

// helperBrowser: this browser's id for "Jij" (a random cookie on the
// link's path; only its hash is stored with a name it typed).
func helperBrowser(w http.ResponseWriter, r *http.Request, make bool) []byte {
	if c, err := r.Cookie(helperCookie); err == nil && len(c.Value) >= 16 && len(c.Value) <= 64 {
		return store.HashToken(c.Value)
	}
	if !make {
		return nil
	}
	tok, h := store.NewToken()
	http.SetCookie(w, &http.Cookie{Name: helperCookie, Value: tok, Path: r.URL.Path, MaxAge: 60 * 86400, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: r.TLS != nil})
	return h
}

func (s *server) helpersFor(r *http.Request) (int64, bool) {
	id, kind, _, err := s.st.ProgrammeByToken(r.Context(), r.PathValue("token"))
	return id, err == nil && kind == "helpen"
}

func (s *server) helpersPage(w http.ResponseWriter, r *http.Request) {
	id, ok := s.helpersFor(r)
	if !ok {
		s.progGone(w, r)
		return
	}
	full, err := s.st.ProgrammeView(r.Context(), id, helperBrowser(w, r, false))
	if err != nil {
		s.progGone(w, r)
		return
	}
	l, _ := s.prikLanguage(r)
	p := full.ForHelpers()
	title := l.line("prog.helpTitle", p.Title)
	d := s.progBase(r, l, p, title, l.when(p.Day, "", "", "")+" · "+l.line("prog.helpDesc"))
	d.Sub = l.when(p.Day, "", "", "") + " · " + p.Town
	switch r.URL.Query().Get("m") {
	case "weg":
		undo, _ := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
		for _, t := range full.Tasks {
			for _, n := range t.Gone {
				if n.ID == undo {
					d.Msg, d.Undo, d.UndoLabel = l.line("prog.removed", n.Name), n.ID, l.line("prog.undo")
				}
			}
		}
	case "naam":
		d.Msg, d.Warn = l.line("prog.needName"), "1"
	}
	e := template.HTMLEscapeString
	tok := r.PathValue("token")
	var b strings.Builder
	var mine []store.ProgrammeTask
	for _, t := range p.Tasks {
		for _, n := range t.Names {
			if n.Me {
				mine = append(mine, t)
				break
			}
		}
	}
	if len(mine) > 0 {
		b.WriteString(`<div class="box" id="progMine">`)
		for _, t := range mine {
			b.WriteString(`<p><b>` + e(l.line("prog.youAre", t.Label+" "+timeSpan(t.Start, t.End))) + `</b> <a class="btn" href="/avond/helpen/` + e(tok) + `/agenda.ics?taak=` + strconv.FormatInt(t.ID, 10) + `">` + e(l.line("prog.calendar")) + `</a></p>`)
		}
		if p.Address != "" {
			b.WriteString(`<p id="progAddress">` + e(l.line("prog.address")) + `: ` + e(p.Address) + `</p>`)
		}
		if p.Name != "" && p.Phone != "" {
			b.WriteString(`<p id="progAsk">` + e(l.line("prog.ask", p.Name, p.Phone)) + `</p>`)
		}
		b.WriteString(`</div>`)
	}
	b.WriteString(`<table class="tasks" id="progTasks"><tbody>`)
	for _, t := range p.Tasks {
		taken := t.Taken()
		left := t.Places - taken
		status := l.line("prog.full")
		if left == 1 {
			status = l.line("prog.left1")
		} else if left > 1 {
			status = l.line("prog.leftN", left)
		}
		b.WriteString(`<tr class="task" data-task="` + strconv.FormatInt(t.ID, 10) + `"><td><h3>` + e(t.Label) + ` · ` + e(timeSpan(t.Start, t.End)) + `</h3><p class="soft">` + e(status) + `</p>`)
		if t.Info != "" {
			b.WriteString(`<details><summary>` + e(l.line("prog.know")) + `</summary><p>` + e(t.Info) + `</p></details>`)
		}
		b.WriteString(`<ul class="names">`)
		for _, n := range t.Names {
			cls := ""
			who := n.Name
			if n.Me {
				cls, who = ` class="me"`, n.Name+" ("+l.line("prog.you")+")"
			}
			note := ""
			if n.Reserve {
				note = l.line("prog.reserve")
			}
			if n.Via == "commissie" {
				note = strings.TrimPrefix(note+" · "+l.line("prog.viaCommittee"), " · ")
			}
			b.WriteString(`<li` + cls + ` data-name="` + strconv.FormatInt(n.ID, 10) + `"><b>` + e(who) + `</b>`)
			if note != "" {
				b.WriteString(` <span class="soft">` + e(note) + `</span>`)
			}
			b.WriteString(`<form method="post"><input type="hidden" name="action" value="remove"><input type="hidden" name="id" value="` + strconv.FormatInt(n.ID, 10) + `"><button class="link" aria-label="` + e(l.line("prog.remove")+" "+n.Name) + `">` + e(l.line("prog.remove")) + `</button></form></li>`)
		}
		b.WriteString(`</ul>`)
		label := l.line("prog.do")
		if left <= 0 {
			label = l.line("prog.doReserve")
		}
		b.WriteString(`<form method="post" class="f"><input type="hidden" name="action" value="add"><input type="hidden" name="task" value="` + strconv.FormatInt(t.ID, 10) + `">
<label>` + e(l.line("prog.name")) + `<input type="text" name="name" maxlength="60" autocomplete="given-name" required></label><button class="pri">` + e(label) + `</button></form>
<details><summary>` + e(l.line("prog.other")) + `</summary><form method="post" class="f"><input type="hidden" name="action" value="other"><input type="hidden" name="task" value="` + strconv.FormatInt(t.ID, 10) + `">
<label>` + e(l.line("prog.otherName")) + `<input type="text" name="name" maxlength="60" required></label><button>` + e(l.line("prog.signup")) + `</button></form></details></td></tr>`)
	}
	b.WriteString(`</tbody></table>`)
	b.WriteString(`<details class="box"><summary>` + e(l.line("prog.running")) + `</summary>` + rowsHTML(s.progRows(l, p), l, false) + `</details>`)
	d.Body = template.HTML(b.String())
	d.Foot = l.line("prog.private")
	renderProg(w, http.StatusOK, d)
}

func timeSpan(a, b string) string {
	switch {
	case a != "" && b != "":
		return a + "–" + b
	case a != "":
		return a
	}
	return ""
}

func (s *server) helpersPost(w http.ResponseWriter, r *http.Request) {
	if !formOK(r) {
		http.Error(w, "cross-site form", http.StatusForbidden)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if r.ParseForm() != nil {
		s.progGone(w, r)
		return
	}
	id, ok := s.helpersFor(r)
	if !ok {
		s.progGone(w, r)
		return
	}
	back := r.URL.Path
	ctx := r.Context()
	num := func(k string) int64 { v, _ := strconv.ParseInt(r.PostForm.Get(k), 10, 64); return v }
	var err error
	switch r.PostForm.Get("action") {
	case "add", "other":
		name := cleanName(r.PostForm.Get("name"), 60)
		if name == "" {
			http.Redirect(w, r, back+"?m=naam", http.StatusSeeOther)
			return
		}
		var browser []byte
		if r.PostForm.Get("action") == "add" {
			browser = helperBrowser(w, r, true)
		}
		_, err = s.st.AddTaskName(ctx, id, num("task"), name, "link", browser)
	case "remove":
		err = s.st.RemoveTaskName(ctx, id, num("id"), "link", false)
		if err == nil {
			back += "?m=weg&id=" + strconv.FormatInt(num("id"), 10)
		}
	case "undo":
		err = s.st.RemoveTaskName(ctx, id, num("id"), "", true)
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) && !errors.Is(err, store.ErrAskLimit) {
		serverErr(w, err)
		return
	}
	http.Redirect(w, r, back, http.StatusSeeOther)
}

// helpersICS: one shift as a calendar entry (its task and time, the
// programme's name and place; no names).
func (s *server) helpersICS(w http.ResponseWriter, r *http.Request) {
	id, ok := s.helpersFor(r)
	if !ok {
		s.progGone(w, r)
		return
	}
	p, err := s.st.ProgrammeView(r.Context(), id, nil)
	if err != nil {
		s.progGone(w, r)
		return
	}
	task, _ := strconv.ParseInt(r.URL.Query().Get("taak"), 10, 64)
	for _, t := range p.Tasks {
		if t.ID != task || t.Removed != 0 {
			continue
		}
		start, end := t.Start, t.End
		if start == "" { // a task without its own time: the programme's
			start, end = p.Start, p.End
		}
		writeICS(w, r, "programma-taak-"+strconv.FormatInt(t.ID, 10), t.Label+" · "+p.Title, p.Day, start, end, placeLine(p), s.baseURL(r)+"/avond/helpen/"+r.PathValue("token"))
		return
	}
	s.progGone(w, r)
}

func placeLine(p store.Programme) string {
	return strings.Trim(strings.Join([]string{p.Place, p.Town}, ", "), ", ")
}

// writeICS: one entry (a shift or the whole programme) with its times in
// Europe/Amsterdam, the public place and a link back to the page.
func writeICS(w http.ResponseWriter, r *http.Request, uid, summary, day, start, end, place, back string) {
	briefHeaders(w)
	h := w.Header()
	h.Set("Content-Type", "text/calendar; charset=utf-8")
	h.Set("Content-Disposition", `attachment; filename="agenda.ics"`)
	var b strings.Builder
	add := func(l string) { b.WriteString(fold(l)) }
	add("BEGIN:VCALENDAR")
	add("VERSION:2.0")
	add("PRODID:-//Akkoord//Programma//NL")
	add("CALSCALE:GREGORIAN")
	add("METHOD:PUBLISH")
	for _, l := range icsVTimezone {
		add(l)
	}
	add("BEGIN:VEVENT")
	add("UID:" + uid + "@" + icsText(r.Host))
	add("DTSTAMP:" + time.Now().UTC().Format("20060102T150405Z"))
	if start == "" || !icsTimed(add, day, start, end) {
		d, _ := time.Parse(time.DateOnly, day)
		add("DTSTART;VALUE=DATE:" + d.Format("20060102"))
		add("DTEND;VALUE=DATE:" + d.AddDate(0, 0, 1).Format("20060102"))
	}
	add("STATUS:CONFIRMED")
	add("SUMMARY:" + icsText(summary))
	if place != "" {
		add("LOCATION:" + icsText(place))
	}
	add("URL:" + back)
	add("END:VEVENT")
	add("END:VCALENDAR")
	w.Write([]byte(b.String()))
}

// ---------- the draaiboek link ----------

func (s *server) draaiboekFor(r *http.Request) (store.Programme, bool) {
	id, kind, _, err := s.st.ProgrammeByToken(r.Context(), r.PathValue("token"))
	if err != nil || kind != "draaiboek" {
		return store.Programme{}, false
	}
	p, err := s.st.ProgrammeView(r.Context(), id, nil)
	return p, err == nil
}

func (s *server) draaiboekPage(w http.ResponseWriter, r *http.Request) {
	full, ok := s.draaiboekFor(r)
	if !ok {
		s.progGone(w, r)
		return
	}
	l, _ := s.prikLanguage(r)
	p := full.ForDraaiboek()
	title := l.line("prog.draaiboek", p.Title)
	d := s.progBase(r, l, p, title, l.when(p.Day, "", "", "")+" · "+l.line("prog.draaiDesc"))
	d.Sub = l.when(p.Day, "", "", "") + " · " + p.Start + "–" + p.End + " · " + placeLine(p)
	e := template.HTMLEscapeString
	var b strings.Builder
	b.WriteString(`<div class="box">`)
	if p.Address != "" {
		b.WriteString(`<p id="progAddress">` + e(l.line("prog.address")) + `: ` + e(p.Address) + `</p>`)
	}
	if p.Name != "" {
		b.WriteString(`<p>` + e(l.line("prog.committee")) + `: ` + e(p.Name) + `</p>`)
	}
	if len(p.Present) > 0 {
		b.WriteString(`<p>` + e(l.line("prog.there")) + `: ` + e(l.progPresent(p.Present)) + `</p>`)
	}
	b.WriteString(`</div><div class="cols"><section><h2>` + e(l.line("prog.running")) + `</h2>` + rowsHTML(s.progRows(l, p), l, true))
	// Shared gear: who brings what (shared backline saves changeover time).
	gear := map[string][]string{}
	var order []string
	for _, x := range p.Slots {
		for _, k := range x.Brings {
			if _, ok := gear[k]; !ok {
				order = append(order, k)
			}
			gear[k] = append(gear[k], x.Band)
		}
	}
	if len(order) > 0 {
		b.WriteString(`<h2>` + e(l.line("prog.shared")) + `</h2><ul id="progGear">`)
		for _, k := range order {
			b.WriteString(`<li>` + e(l.line("prog.b."+k)) + `: ` + e(strings.Join(gear[k], ", ")) + `</li>`)
		}
		b.WriteString(`</ul>`)
	}
	b.WriteString(`</section><section><h2>` + e(l.line("prog.helpers")) + `</h2><ul class="names" id="progShifts">`)
	for _, t := range p.Tasks {
		var names []string
		for _, n := range t.Names {
			if !n.Reserve {
				names = append(names, n.Name)
			}
		}
		who := strings.Join(names, ", ")
		if who == "" {
			who = l.line("prog.nobody")
		}
		b.WriteString(`<li><b>` + e(timeSpan(t.Start, t.End)) + ` ` + e(t.Label) + `</b> <span>` + e(who) + `</span></li>`)
	}
	b.WriteString(`</ul></section></div>`)
	// The stage plots the bands ticked for the draaiboek.
	var plots strings.Builder
	t := s.publicText(w, r)
	for _, x := range full.Slots {
		if !x.Plot || x.Workspace == 0 || x.Line == 0 {
			continue
		}
		ev := s.slotEvent(r, full.Request, x.Workspace)
		sp, err := s.st.GigPlot(r.Context(), x.Workspace, ev)
		if err != nil {
			continue
		}
		body, _, err := s.stageBody(r.Context(), x.Workspace, ev, sp)
		if err != nil || len(body.Items) == 0 && len(body.Inputs) == 0 && body.Note == "" {
			continue
		}
		plots.WriteString(`<h3>` + e(x.Band) + `</h3><div class="plot">` + plotSection(t, body) + `</div>`)
	}
	if plots.Len() > 0 {
		b.WriteString(`<section id="progPlots"><h2>` + e(l.line("prog.plots")) + `</h2><style>` + progPlotCSS() + `</style>` + plots.String() + `</section>`)
	}
	d.Body = template.HTML(b.String())
	d.ICS, d.ICSLabel, d.Print = r.URL.Path+"/agenda.ics", l.line("prog.calendar"), l.line("prog.print")
	renderProg(w, http.StatusOK, d)
}

// progPlotCSS: the stage plot's own styles without its page rules, on a
// light card so a plot reads the same in dark mode.
func progPlotCSS() string {
	var out []string
	for _, l := range strings.Split(plotCSS, "\n") {
		if strings.HasPrefix(l, "body{") || strings.HasPrefix(l, "h1{") || strings.HasPrefix(l, "@media print") {
			continue
		}
		out = append(out, l)
	}
	return strings.Join(out, "\n") + ".plot{background:#fff;color:#141210;border-radius:12px;padding:10px}"
}

func (s *server) draaiboekICS(w http.ResponseWriter, r *http.Request) {
	p, ok := s.draaiboekFor(r)
	if !ok {
		s.progGone(w, r)
		return
	}
	writeICS(w, r, "programma-"+strconv.FormatInt(p.Request, 10), p.Title, p.Day, p.Start, p.End, placeLine(p), s.baseURL(r)+"/avond/draaiboek/"+r.PathValue("token"))
}
