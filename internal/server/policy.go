package server

import (
	"fmt"
	"html"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The operator's policy pages (/privacy, /huisregels, /cookies): readable
// signed out, server-rendered, no script and no third-party request (not
// even the fonts). The operator edits the text in /beheer → Beleid; until
// then the built-in template shows, with [[…]] where only the operator can
// fill in. The privacy template follows the app's real data flows (docs/
// meta/02 §B), including what is not collected.

var policyTitles = map[string]string{
	"privacy":    "Privacyverklaring",
	"huisregels": "Huisregels",
	"cookies":    "Cookies en opslag",
}

// inactiveToken in a policy text shows the Lang niet gebruikt threshold
// in months (store/inactive.go), so the privacy text follows the setting.
const inactiveToken = "{{maanden}}"

// eveningKeepToken shows how long an evening request keeps the organiser's
// details (store.EveningKeepDays), so the text follows the term.
const eveningKeepToken = "{{avonddagen}}"

func policyTemplate(key string) string {
	switch key {
	case "privacy":
		return privacyTemplate
	case "huisregels":
		return huisregelsTemplate
	case "cookies":
		return cookiesTemplate
	}
	return ""
}

const privacyTemplate = `## Wie zijn wij
Deze Akkoord-server wordt beheerd door [[naam van de beheerder]], [[plaats, land]]. Contact: via *Contact met beheer* in de app, of [[een contactadres]].
Akkoord is vrije software (publiek domein). Deze server is van de beheerder, niet van de makers van Akkoord.

## Wat we bewaren, waarom en hoe lang
- **Je naam, foto, instrument en rollen in een band**: zodat de band ziet wie wie is. Grondslag: de overeenkomst (je bent lid van een band). Bewaard zolang je lid bent; na je vertrek blijft je naam bij wat je maakte.
- **Liedjes, songteksten, berichten en met de band gedeelde opnames, foto's en video's**: het werk van de band. Grondslag: de overeenkomst. Bewaard zolang de band ze bewaart. Songteksten zijn nooit openbaar; een deellink toont alleen nonsens-lettergrepen in plaats van de tekst.
- **Eigen rondes, foto's en video's** die je nooit met de band deelde, blijven van jou. Na je vertrek of als de band is opgeheven, vind je ze onder Ik → Opnames zonder band. Alleen jij kunt ze dan bekijken of beluisteren. Ze verdwijnen als je ze zelf wist of als je account wordt verwijderd.
- **Bewerkingen van opnames** (partijen, golfvorm, luisterkopie) kunnen op een tweede machine van de beheerder draaien, ook voor een privé-ronde. Die machine krijgt alleen het geluid, nooit namen, titels of wie het mag zien, en bewaart het niet langer dan de bewerking nodig heeft.
- **Je beschikbaarheid in de planner**: om repetities en optredens te plannen. Grondslag: de overeenkomst.
- **Inloggegevens**: een gebruikersnaam, een hash van je wachtwoord (argon2id, nooit het wachtwoord zelf), passkeys (alleen de publieke sleutel) en een hash van je herstelcode. Bewaard tot je ze weghaalt of je account verwijdert.
- **Leeftijdsverklaring**: dat je hebt aangevinkt 16 jaar of ouder te zijn, met de datum. Geen geboortedatum. Grondslag: de overeenkomst. Bewaard zolang je account bestaat.
- **Accounts die lang niet gebruikt zijn**: niets verdwijnt vanzelf. Is een account {{maanden}} maanden niet gebruikt (geen bezoek en geen inlog), dan ziet de beheerder het in een lijst en beslist per account of het weg kan. Verwijderen gaat net als *Account verwijderen*: wat je voor een band maakte blijft bij die band, onder je naam.
- **Apparaten**: een sessiecookie en een grove omschrijving van je apparaat (zoals "Firefox · Macintosh"), voor *Mijn apparaten*. Bewaard tot je uitlogt, of 400 dagen na je laatste bezoek.
- **Meldingen op je apparaat** (alleen als je ze aanzet): het adres dat je browser ons geeft om meldingen te bezorgen, met de sleutels om ze te versleutelen, en welke soorten je wilt. Per apparaat; weg als je het uitzet, uitlogt of je account verwijdert.
- **E-mailadres** (alleen als je het zelf toevoegt): voor de meldingen per mail die je kiest, het weekoverzicht als je dat aanzet, beveiligingsmeldingen over je account en een herstellink als je je apparaat kwijt bent. De beheerder van deze server kan het zien, voor hulp bij inloggen; je bandleden niet. Een niet bevestigd adres is na een dag weg; een bevestigd adres tot je het verwijdert of je account verwijdert. [[haal deze regel weg als je e-mail niet gebruikt]]
- **IP-adressen**: alleen in het geheugen, tegen misbruik (te veel pogingen). Bij een openbare *Band aanvragen* bewaren we een grof deel (de eerste drie getallen) 30 dagen.
- **Meldingen zonder account** (/melden, over een openbare pagina of geheime luisterlink): wat je invult, met je naam en contactgegevens om je over de beslissing te laten weten. Alleen de beheerder ziet naam en contact, de band nooit. Naam en contact gaan 6 maanden na de beslissing weg; de melding zelf en de beslissing blijven.
- **Vragen aan een band via de openbare bandpagina** (*Vraag het de band*): je naam, hoe de band je bereikt (telefoon of e-mail), wanneer en je vraag. Alleen de leden en invallers van die band zien het, in hun eigen kanaal; het staat nooit op de pagina. Weg na 90 dagen, of eerder als de band het weghaalt. We bewaren er geen IP-adres of apparaat bij.
- **Een avond aanvragen zonder account** (/avond): je naam, organisatie en telefoonnummer, je wensen, de naam van de plek, hoe je van ons hoorde en een grof deel van je IP-adres, zodat de bemiddelaar je kan bellen. Alleen de bemiddelaar ziet naam en telefoon, de bands nooit. Kies je voor nieuws per e-mail, dan ziet de bemiddelaar ook je bevestigde adres. We wissen je adres na 24 uur zonder bevestiging, anders bij afmelden, overdracht, afwijzing of afzegging en uiterlijk 30 dagen na de avond. Bij overdracht krijgt je opvolger je aanvragen, zonder je contactgegevens. Je oude code en maillinks vervallen dan. Voor de overige gegevens geldt de normale termijn. Weg {{avonddagen}} dagen na de avond (zonder datum na het verlopen of de laatste activiteit), of meteen met *Aanvraag verwijderen*. De datum, het soort avond en de plaats blijven, zodat bands hun optreden en gage houden.
- **Probleemmeldingen**: wat je zelf invult, de pagina (zonder band of nummers), de versie en het soort browser. Alleen de beheerder ziet ze.

## Wat we niet verzamelen
- geen telefoonnummer en geen e-mailadres, tenzij je dat zelf toevoegt of bij een vraag aan een band of een avondaanvraag achterlaat
- geen locatie
- geen statistieken, analytics of tracking
- geen advertenties, en we verkopen niets door
- je liedjes worden niet gebruikt om AI te trainen

## Met wie we iets delen
Alleen als jij er zelf om vraagt:
- **LRCLIB** krijgt artiest en titel als je in de importer een songtekst opzoekt. Bij het ophalen van tekst gaat alleen het nummer van de gekozen opname mee.
- Als je online naar een liedje of afspeellink zoekt, kan de server de artiest, titel of een opnamecode opvragen bij **MusicBrainz, iTunes, Deezer, Cover Art Archive, YouTube** en, als de beheerder sleutels heeft ingesteld, **Spotify**. De beheerder kan Deezer uitzetten. Deze diensten krijgen geen accountgegevens, bandgegevens, bladen of audio. Met Alleen lokaal zoek je zonder externe diensten.
- **YouTube** (youtube-nocookie.com, of youtube.com als je dat kiest) en **Spotify** krijgen het nummer van de video of het lied als je op een ingesloten speler drukt. Uit te zetten of te kiezen in Ik → Instellingen.
- **Spotify**, als je in Ik → Instellingen je eigen Spotify koppelt: Akkoord bewaart je koppeling versleuteld en stuurt alleen de naam van een afspeellijst die jij kiest en de Spotify-nummers die al bij jullie liedjes staan. Zet je Hele nummers aan, dan krijgt Spotify ook waar je in het nummer bent en op welk apparaat het speelt, alleen als jij afspeelt, pauzeert of verspringt; de speler van Spotify laadt dan in je browser (sdk.scdn.co). Spotify vraagt daarbij toestemming voor je naam en e-mailadres; Akkoord vraagt die niet op en bewaart niets van wat Spotify terugstuurt. Nooit teksten, akkoorden, bandnamen of leden. Ontkoppelen wist de koppeling meteen. [[haal deze regel weg als je Koppelen per lid niet aanzet]]
{{frameworks}}
- **De pushdienst van je browsermaker** (Google, Mozilla, Apple of Microsoft) bezorgt een melding als je meldingen op een apparaat aanzet en Akkoord dicht is. Het bericht is versleuteld: de pushdienst ziet dat er iets binnenkomt, niet wat. Er staan nooit songteksten of berichten in. [[haal deze regel weg als je pushmeldingen uitzet met akkoord admin set push off]]
- **De mailserver van de beheerder** ([[naam van je mailprovider of hoster]]) verstuurt de mail als je een e-mailadres toevoegt. Mail is niet versleuteld zoals een pushmelding: de mailserver en je eigen mailprovider kunnen hem lezen. Er staan nooit songteksten of berichten in. [[haal deze regel weg als je e-mail niet gebruikt]]
Waar de server staat: [[kies er één: "De server staat bij de beheerder thuis, in (land). Er is geen hostingbedrijf dat de gegevens bewaart." of "De server is gehuurd bij (hostingbedrijf) in (land), dat de gegevens voor ons bewaart."]]
[[als er een proxy voor staat, bijvoorbeeld: "Het verkeer loopt via Cloudflare (VS), dat de verbinding beveiligt en doorgeeft. Cloudflare slaat geen liedjes, teksten of opnames op." Anders: haal deze regel weg.]]
Back-ups staan [[waar: "op een tweede schijf bij de beheerder thuis" of "bij (bedrijf) in (land)"]] en worden [[hoe lang]] bewaard.

## Wat openbaar is (alleen als een band dat aanzet)
- **Openbare bandpagina**: wat een lid van de band aanzet (de tekst over de band, links, logo en bandfoto, optredens, takes die Openbaar zijn), en de naam en foto van een bandlid alleen als dat lid dat zelf aanzet. Locatiegegevens van de bandfoto halen we weg voordat we hem bewaren.
- **Openbare uitgaven**: een take die de band als eigen werk uitbrengt voor *Iedereen*, op de openbare bandpagina, in een RSS-feed voor podcast-apps en als speler om in te sluiten op een andere site. Hoes, titel, datum en de toelichting van de band; nooit songtekst, akkoorden of namen van leden. Een cover wordt nooit openbaar. Niemand ziet tellers. Downloaden alleen als de band dat per uitgave aanzet.
- **Openbare agenda** (/uitagenda, met een iCal- en een RSS-feed): optredens, open jams en open repetities die de band Openbaar maakt, met soort, band, dag en tijd, regio en de tekst van de band. Nooit het adres, en nooit wie er komen of meespelen. [[haal deze regel weg als je de openbare agenda uitzet met akkoord admin set public_agenda off]]
Het adres van een evenement zie je pas als je bent ingelogd en je hebt aangemeld.

## Jouw rechten
Je mag zien wat we van je hebben, het meenemen, laten verbeteren of laten verwijderen.
- **Mijn gegevens downloaden** (Ik → Instellingen → Je gegevens en hulp) geeft je alles van jou in één zip.
- **Account verwijderen** (Ik → Instellingen → Ingrijpend) wist je inloggegevens, apparaten, sessies, eigen opnames voor je Muzikantkaart en nooit met de band gedeelde eigen rondes, foto's en video's. Het werk van de band blijft bij de band, onder je naam of als Oud-lid.
- Een lid kan de hele band exporteren (Band → Bandinstellingen).
Ben je het niet eens met hoe we met je gegevens omgaan? Laat het de beheerder weten. Je mag ook een klacht indienen bij de Autoriteit Persoonsgegevens.`

const huisregelsTemplate = `## Afspraken op deze server
1. Deel alleen muziek waarvan jullie de rechten hebben, of die je privé oefent. Songteksten blijven binnen de band.
2. Wees aardig tegen elkaar, ook tegen andere bands in de bandgids en in gedeelde ruimtes.
3. De band is zelf verantwoordelijk voor wat hij uploadt. Een lid beheert de band: wie erin mag, en als wat.
4. Het beheer kan een band op alleen-lezen zetten, bijvoorbeeld bij misbruik. Er wordt dan niets verwijderd en je kunt alles blijven downloaden.
5. Meldingen over inhoud (bijvoorbeeld auteursrecht) gaan naar de beheerder: [[hoe je het beheer bereikt]]. We reageren binnen [[termijn]].
6. Een band brengt alleen eigen werk openbaar uit of om te downloaden. Een cover bereikt binnen Akkoord alleen ingelogde luisteraars, of alleen de eigen aanhang als het beheer dat kiest.
7. Een geheime luisterlink is alleen voor de ontvanger, ook bij een cover. Deel hem niet verder. Hij verloopt vanzelf en de afzender kan hem intrekken.
8. Openbare pagina’s en geheime luisterlinks hebben een *Melden*-link naar /melden. Daar meldt iedereen iets, ook zonder account, bijvoorbeeld over auteursrecht. Je krijgt een kenmerk om de beslissing te volgen. De beheerder is een hostingdienst: we beslissen over elke melding, geven de band de reden en hoe die bezwaar maakt, en noemen nooit wie meldde.

## Wat we beloven
- Geen advertenties, geen tracking, geen verkoop van gegevens.
- Songteksten worden nooit openbaar.
- Als deze server stopt, hoor je dat [[termijn]] van tevoren en kun je tot de laatste dag alles downloaden.

## Wat we niet beloven
Dit is een hobbyserver. We doen ons best, maar beloven niets over beschikbaarheid. Maak zelf ook af en toe een export.

## Wijzigingen
Veranderen deze afspraken, dan staat dat in de app voordat het ingaat.`

const cookiesTemplate = `## Alleen wat nodig is
Akkoord gebruikt geen tracking. Daarom vragen we niets en tonen we geen cookiebanner.

## Wat er op je apparaat staat
- **Eén cookie** (ak_s): je sessie, zodat je ingelogd blijft. Alleen voor deze server, niet leesbaar voor scripts, 400 dagen geldig of tot je uitlogt.
- **Lokale opslag** (localStorage) met dingen als de band die je het laatst gebruikte, hints die je al zag en concepten van liedjes die nog niet verstuurd zijn.
- **Een offline-kopie** (service worker): de app zelf, en als je *Offline bewaren* kiest de liedjes van je band, zodat ze ook zonder verbinding werken. Uitloggen haalt de bandkopieën weg.
Dit is allemaal nodig om de app te laten werken (functioneel); daar is geen toestemming voor nodig, wel uitleg (Telecommunicatiewet artikel 11.7a).

## Ingesloten spelers
Druk je op een ingesloten YouTube- of Spotify-speler, dan kan die speler eigen cookies of opslag zetten. Dat gebeurt pas als jij op afspelen drukt. Je kunt de spelers uitzetten in Ik → Instellingen; de link opent dan in een nieuw tabblad.`

var (
	reBold      = regexp.MustCompile(`\*\*([^*]+)\*\*`)
	reEm        = regexp.MustCompile(`\*([^*]+)\*`)
	rePlaceh    = regexp.MustCompile(`\[\[([^\]]+)\]\]`)
	reNumbered  = regexp.MustCompile(`^\d+\.\s+`)
	rePolicyURL = regexp.MustCompile(`https?://[^\s<]+[^\s<.,;:)]`)
)

// inline: escaped text with **bold**, *emphasis*, [[fill-ins]] and links.
func inline(s string) string {
	s = html.EscapeString(s)
	s = reBold.ReplaceAllString(s, "<strong>$1</strong>")
	s = reEm.ReplaceAllString(s, "<em>$1</em>")
	s = rePlaceh.ReplaceAllString(s, `<mark title="Nog in te vullen door de beheerder">[$1]</mark>`)
	return rePolicyURL.ReplaceAllStringFunc(s, func(u string) string { return `<a href="` + u + `" rel="noopener">` + u + `</a>` })
}

// renderPolicy turns the plain text into HTML: "## " headings, "- " and
// "1. " lists, blank lines between paragraphs. Everything is escaped.
func renderPolicy(text string) string {
	var b strings.Builder
	list := ""
	para := []string{}
	flush := func() {
		if len(para) > 0 {
			b.WriteString("<p>" + strings.Join(para, "<br>") + "</p>\n")
			para = para[:0]
		}
	}
	closeList := func() {
		if list != "" {
			b.WriteString("</" + list + ">\n")
			list = ""
		}
	}
	for _, line := range strings.Split(text, "\n") {
		t := strings.TrimSpace(line)
		switch {
		case t == "":
			flush()
			closeList()
		case strings.HasPrefix(t, "### "):
			flush()
			closeList()
			b.WriteString("<h3>" + inline(t[4:]) + "</h3>\n")
		case strings.HasPrefix(t, "## "), strings.HasPrefix(t, "# "):
			flush()
			closeList()
			b.WriteString("<h2>" + inline(strings.TrimLeft(t, "# ")) + "</h2>\n")
		case strings.HasPrefix(t, "- "), reNumbered.MatchString(t):
			flush()
			kind, item := "ul", strings.TrimPrefix(t, "- ")
			if reNumbered.MatchString(t) {
				kind, item = "ol", reNumbered.ReplaceAllString(t, "")
			}
			if list != kind {
				closeList()
				b.WriteString("<" + kind + ">\n")
				list = kind
			}
			b.WriteString("<li>" + inline(item) + "</li>\n")
		default:
			closeList()
			para = append(para, inline(t))
		}
	}
	flush()
	closeList()
	return b.String()
}

// nlStamp: a unix time as "16 december 2026" (nlMonths is publicpage.go's).
func nlStamp(unix int64) string {
	t := time.Unix(unix, 0)
	return fmt.Sprintf("%d %s %d", t.Day(), nlMonths[t.Month()-1], t.Year())
}

func (s *server) policyPage(key string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		text, at := s.st.PolicyText(r.Context(), key)
		stamp := "Laatst gewijzigd: " + nlStamp(at)
		if text == "" {
			text, stamp = policyTemplate(key), "Dit is het standaardsjabloon van Akkoord; de beheerder van deze server heeft het nog niet aangepast."
		}
		// The Lang niet gebruikt threshold (Beheer → Mensen), also in the
		// operator's own text while it keeps the {{maanden}} fill-in.
		if key == "privacy" {
			line := ""
			if c, err := s.st.Frameworks(r.Context()); err == nil && c.On {
				line = "- **Video en live via FrameWorks**. Bij gebruik gaan video’s en livebeelden naar FrameWorks. Tijdens het kijken krijgt FrameWorks je IP-adres. Akkoord stuurt geen accountgegevens, namen, liedteksten of chatberichten."
			}
			text = strings.ReplaceAll(text, "{{frameworks}}", line)
		}
		text = strings.ReplaceAll(text, inactiveToken, strconv.Itoa(s.st.InactiveMonths(r.Context())))
		text = strings.ReplaceAll(text, eveningKeepToken, strconv.Itoa(store.EveningKeepDays))
		var nav strings.Builder
		for _, k := range []string{"privacy", "huisregels", "cookies"} {
			if k == key {
				nav.WriteString(`<b aria-current="page">` + policyTitles[k] + `</b>`)
			} else {
				nav.WriteString(`<a href="/` + k + `">` + policyTitles[k] + `</a>`)
			}
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache, no-transform")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'")
		fmt.Fprintf(w, policyHTML, policyTitles[key], nav.String(), policyTitles[key], html.EscapeString(stamp), renderPolicy(text))
	}
}

const policyHTML = `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>%s · Akkoord</title><link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<style>
:root{--bg:#fff7ec;--ink:#2a1d16;--mut:#6b5d52;--card:#fffdf8;--line:#ead9c4;--acc:#c2410c}
@media(prefers-color-scheme:dark){:root{--bg:#1d1612;--ink:#f6ebdd;--mut:#bba996;--card:#271e18;--line:#3b2f26;--acc:#fb923c}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:20px 16px 48px}
header{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
header a.home{font-weight:800;font-size:20px;color:var(--ink);text-decoration:none;margin-right:auto}
nav{display:flex;gap:14px;flex-wrap:wrap;font-size:14px}
a{color:var(--acc)}
article{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:4px 20px 16px}
h1{font-size:26px;margin:16px 0 2px}.stamp{color:var(--mut);font-size:14px;margin:0 0 12px}
h2{font-size:19px;margin:22px 0 6px}h3{font-size:16px;margin:16px 0 4px}
li{margin:3px 0}mark{background:#fde68a;color:#2a1d16;border-radius:4px;padding:0 3px}
footer{color:var(--mut);font-size:13px;margin-top:20px}
</style></head><body><main>
<header><a class="home" href="/">Akkoord.</a><nav>%s</nav></header>
<h1>%s</h1><p class="stamp" id="stamp">%s</p>
<article id="policy">
%s</article>
<footer>Akkoord is vrije software. Deze server en zijn regels zijn van de beheerder.</footer>
</main></body></html>
`
