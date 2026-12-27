package server

import (
	"context"
	"fmt"
	"net/url"
	"strings"

	"github.com/stronk-dev/akkoord/internal/netcheck"
)

type privacyModule struct {
	Key, Label string
	Active     bool
	Body       string
}

type policyDestination struct {
	netcheck.Host
	Enabled bool `json:"enabled"`
}

// Read settings only. Neither rendering nor comparison initiates a probe.
func (s *server) privacyModules(ctx context.Context) []privacyModule {
	push := !s.st.PushOff(ctx)
	mail, uses := false, ""
	if s.mail != nil {
		st, ready := s.mail.ready(ctx)
		mail = ready
		if st.Notices {
			uses += ", voor meldingen die je kiest"
		}
		if st.Digest {
			uses += ", voor het weekoverzicht als je dat aanzet"
		}
		if st.Recovery {
			uses += ", voor een herstellink als je daarom vraagt"
		}
	}
	k, _, err := s.lookupKeys(ctx)
	if err != nil {
		k = songLookupKeys{}
	}
	providers := []string{"MusicBrainz", "iTunes", "Cover Art Archive", "LRCLIB"}
	if k.Deezer {
		providers = append(providers, "Deezer")
	}
	if k.YouTubeKey != "" {
		providers = append(providers, "YouTube Data API")
	}
	app := k.SpotifyID != "" && k.SpotifySecret != ""
	if app {
		providers = append(providers, "Spotify")
	}
	c, _ := s.spotifyConfig(ctx)
	spotify := app && c.On
	cfg, e := s.st.Frameworks(ctx)
	fw := e == nil && cfg.On
	caps := s.st.SecretCaps(ctx)
	agenda := !s.publicOff && !s.st.PublicAgendaOff(ctx)
	follow := s.followOn(ctx)
	return []privacyModule{
		{"pages", "Openbare pagina’s", !s.publicOff, `## Wat openbaar is
- **Openbare bandpagina**: wat een lid van de band aanzet (de tekst over de band, links, logo en bandfoto, optredens, takes die Openbaar zijn), en de naam en foto van een bandlid alleen als dat lid dat zelf aanzet. Locatiegegevens van de bandfoto halen we weg voordat we hem bewaren.
- **Openbare releases**: een opname die de maker als eigen werk uitbrengt voor *Iedereen*, op de openbare bandpagina, in een RSS-feed voor podcast-apps en als speler om in te sluiten op een andere site. Hoes, titel, datum en de toelichting van de band; geen songtekst of akkoorden. Alleen met jouw toestemming kan je naam bij je partij staan. Een cover wordt nooit openbaar. Niemand ziet tellers. Downloaden alleen als de band dat per release aanzet.`},
		{"discover", "Openbaar luisteren", !s.publicOff && s.st.PublicDiscoverOn(ctx), `- **Openbaar luisteren**. Op /luisteren en in de bijbehorende RSS-feed kan iedereen openbare releases van bands en muzikanten vinden en beluisteren.`},
		{"preview", "Geheime luisterlinks", true, fmt.Sprintf(`- **Geheime luisterlinks**. Iedereen met de link kan zonder account luisteren, ook vóór de releasedatum. De pagina toont de titel en de naam van de band of muzikant. De server houdt bij hoeveel luisterbeurten er over zijn. De afzender kan de link intrekken. De limieten voor nieuwe links zijn %d dagen en %d luisterbeurten.`, caps.Days, caps.Plays)},
		{"musician", "Muzikantpagina", !s.publicOff && s.st.MusicianPagesOn(ctx), `- **Openbare muzikantpagina**. Wie de eigen pagina aanzet, kiest welke informatie over de muzikant en welke releases iedereen mag zien.`},
		{"device", "Push op apparaten", push, `- **Meldingen op je apparaat** (alleen als je ze aanzet): het adres dat je browser ons geeft om meldingen te bezorgen, met de sleutels om ze te versleutelen, en welke soorten je wilt. Per apparaat; weg als je het uitzet, uitlogt of je account verwijdert.`},
		{"email", "E-mailadres", mail, fmt.Sprintf(`- **E-mailadres** (alleen als je het zelf toevoegt) voor beveiligingsberichten%s. De beheerder ziet je adres voor hulp bij inloggen. Een onbevestigd adres verdwijnt na een dag, een bevestigd adres als je het wist of je account verwijdert.`, uses)},
		{"follow", "Volgen per e-mail", follow, `- **Een band volgen per e-mail** (zonder account, op een openbare bandpagina of release): je e-mailadres en de taal van je browser, alleen voor mail over nieuwe releases en openbare optredens van die band. Pas na je bevestiging; een onbevestigd adres verdwijnt na een dag. Elke mail heeft een afmeldlink die je adres meteen wist. De band ziet alleen hoeveel mensen volgen, nooit wie.`},
		{"lesinbox", "Opnames van leerlingen", true, `- **Opnames van leerlingen via een lesbrief**: als de docent het aanzet, kan een leerling zonder account een opname sturen. Opnemen in de pagina gebeurt in de browser van de leerling: de microfoon staat alleen aan tijdens het opnemen en er gaat pas iets naar de server bij *Versturen*. We bewaren de opname, de naam die de leerling invult, of die 16 of ouder is, en wanneer de leerling of (onder 16) een ouder toestemming gaf. Alleen de docent die de lesbrief maakte hoort de opname en ziet de naam; de band, andere leerlingen en de beheerder niet. Een cookie op het apparaat van de leerling onthoudt de toestemming. Weg na 4 maanden, als de docent de lesbrief stopt of wist, of meteen met *Toestemming intrekken* op de pagina *Jouw opnames*. Kopieën in back-ups verdwijnen met de gewone bewaartermijn van de back-ups.`},
		{"lookup", "Zoekdiensten", true, fmt.Sprintf(`- Zoek je online naar muziek, dan kan de server de artiest, titel of een opnamecode doorgeven aan **%s**. Een geplakte YouTube-link stuurt alleen de videocode naar YouTube. Deze diensten krijgen geen accountgegevens, bandgegevens, bladen of audio. Met Alleen lokaal zoek je zonder externe diensten.`, strings.Join(providers, ", "))},
		{"spotify", "Spotify koppelen", spotify, `- **Spotify**, als je in Ik → Instellingen je eigen Spotify koppelt: Akkoord bewaart je koppeling versleuteld en stuurt alleen de naam van een afspeellijst die jij kiest en de Spotify-nummers die al bij jullie liedjes staan. Zet je Hele nummers aan, dan krijgt Spotify ook waar je in het nummer bent en op welk apparaat het speelt, alleen als jij afspeelt, pauzeert of verspringt; de speler van Spotify laadt dan in je browser (sdk.scdn.co). Spotify vraagt daarbij toestemming voor je naam en e-mailadres; Akkoord vraagt die niet op en bewaart niets van wat Spotify terugstuurt. Nooit teksten, akkoorden, bandnamen of leden. Ontkoppelen wist de koppeling meteen.`},
		{"push", "Pushdienst", push, `- **De pushdienst van je browsermaker** (Google, Mozilla, Apple of Microsoft) bezorgt een melding als je meldingen op een apparaat aanzet en Akkoord dicht is. Het bericht is versleuteld: de pushdienst ziet dat er iets binnenkomt, niet wat. Er staan nooit songteksten of berichten in.`},
		{"relay", "Mailserver", mail, `- **De mailserver van de beheerder** verstuurt de mail als je een e-mailadres toevoegt. Mail is niet versleuteld zoals een pushmelding: de mailserver en je eigen mailprovider kunnen hem lezen. Er staan nooit songteksten of berichten in.`},
		{"agenda", "Openbare agenda", agenda, `- **Openbare agenda** (/uitagenda, met een iCal- en een RSS-feed): optredens, open jams en open repetities die de band Openbaar maakt, met soort, band, dag en tijd, regio en de tekst van de band. Nooit het adres, en nooit wie er komen of meespelen.`},
		{"abuse", "Afweer van misbruik", true, `- **Afweer van misbruik**: tast een internetadres de server af of overspoelt het de formulieren, dan houden we dat adres (bij IPv6 het blok van 64 bits) in het geheugen zolang de blokkade duurt, hoogstens een dag. Alleen de beheerder ziet het, en alleen zolang de blokkade duurt. Het staat in geen logboek of back-up.`},
		{"frameworks", "Video en live", fw, `- **Video en live via Frameworks**. Bij gebruik gaan video’s en livebeelden naar Frameworks. Tijdens het kijken krijgt Frameworks je IP-adres. Akkoord stuurt geen accountgegevens, namen, liedteksten of chatberichten. Bij een openbare uitzending, de openbare opname en een uitzending met een kijklink kan iedereen die kijkt de chat met namen meelezen. Alleen ingelogde kijkers kunnen schrijven.`},
	}
}

// Leave edited prose intact. Only explicit placeholders follow the settings.
func renderModules(text string, ms []privacyModule) string {
	for _, m := range ms {
		line := ""
		if m.Active {
			line = m.Body
		}
		token := "{{" + m.Key + "}}"
		if line == "" {
			text = strings.ReplaceAll(text, token+"\n", "")
		}
		text = strings.ReplaceAll(text, token, line)
	}
	return text
}

func policyDifferences(text string, ms []privacyModule) []string {
	if text == "" {
		return nil
	}
	text = renderModules(text, ms)
	var diff []string
	for _, m := range ms {
		title := m.Body
		if m.Key == "spotify" {
			title = "- **Spotify**, als je in"
		} else if m.Key != "lookup" {
			if _, rest, ok := strings.Cut(m.Body, "**"); ok {
				heading, _, _ := strings.Cut(rest, "**")
				title = "**" + heading + "**"
			}
		}
		if m.Active && !strings.Contains(text, m.Body) {
			diff = append(diff, m.Label+" staat aan. De tekst ontbreekt of wijkt af van het sjabloon.")
		} else if !m.Active && strings.Contains(text, title) {
			diff = append(diff, m.Label+" staat uit. Controleer de vermelding in je tekst.")
		}
	}
	return diff
}

func (s *server) policyDestinations(ctx context.Context) []policyDestination {
	k, _, err := s.lookupKeys(ctx)
	if err != nil {
		k = songLookupKeys{}
	}
	cat, _ := s.st.Catalogue(ctx)
	uses := map[string]bool{"always": true, "musicbrainz": cat.MusicBrainz, "chordonomicon": cat.Chordonomicon, "choco": cat.ChoCo, "push": !s.st.PushOff(ctx), "spotify": k.SpotifyID != "" && k.SpotifySecret != "", "deezer": k.Deezer, "youtube": k.YouTubeKey != "", "version_check": s.st.VersionCheckOn(ctx),
		"abuse_disposable": s.st.Abuse(ctx).DisposableFetch, "abuse_tor": s.st.Abuse(ctx).TorFetch}
	var out []policyDestination
	for _, h := range netcheck.Destinations() {
		out = append(out, policyDestination{h, uses[h.Use]})
	}
	if cfg, e := s.st.Frameworks(ctx); e == nil && cfg.On {
		if u, err := url.Parse(cfg.Endpoint); err == nil {
			out = append(out, policyDestination{netcheck.Host{Host: u.Host, Group: "frameworks", Label: "Frameworks", Use: "frameworks"}, true})
		}
	}
	if s.mail != nil {
		if st, ready := s.mail.ready(ctx); ready {
			out = append(out, policyDestination{netcheck.Host{Host: st.Host, Group: "mail", Label: "SMTP", Use: "mail"}, true})
		}
	}
	return out
}
