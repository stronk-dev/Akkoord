package server

import "strings"

// The hosting kit's two templates (hosting.go) in Dutch and English: terms
// between the place and a band, and the processing agreement in which the
// band is the controller and the place the processor. Plain text with
// "## " headings, like the policy pages. {{…}} is filled from the server;
// [[…]] is what only the operator can write.

const termsNL = `SJABLOON · GEEN JURIDISCH ADVIES
Dit is een voorbeeld. Akkoord vult in wat de server weet; alles tussen [[ ]] vul je zelf in. Laat het nakijken voordat je het gebruikt. Gemaakt op {{date}}.

# Voorwaarden voor het hosten van een band op Akkoord

## 1. Wie
- Aanbieder: {{operator}}, contact: {{contact}}.
- Band: {{band}}, vertegenwoordigd door [[naam en rol van het lid dat tekent]].
- De dienst: de Akkoord-server op {{address}}. Akkoord is vrije software; deze server is van de aanbieder, niet van de makers van Akkoord.

## 2. Wat de band krijgt
Plan: {{plan}}.{{plandesc}}
{{limits}}
De leden zien hun plan en gebruik ook zelf in Band → Instellingen → Plan en gebruik.

## 3. Prijs en betaling
[[Prijs per maand of per jaar, hoe en wanneer de band betaalt, en wat er gebeurt als dat niet lukt.]] Akkoord rekent zelf niets af; de aanbieder houdt het gebruik per band bij.

## 4. Wat de band zelf regelt
- De band heeft de rechten op wat hij uploadt, of gebruikt het alleen privé om te oefenen.
- De huisregels gelden: {{address}}/huisregels.
- Een lid van de band beslist wie er in de band mag en als wat. De band is verantwoordelijk voor wat zijn leden en invallers doen.

## 5. Persoonsgegevens
De band beslist over de gegevens van zijn leden; de aanbieder verwerkt ze alleen om de dienst te leveren. De afspraken daarover staan in de verwerkersovereenkomst. De privacyverklaring staat op {{address}}/privacy.

## 6. Beschikbaarheid en back-ups
[[Wat de aanbieder belooft over beschikbaarheid, onderhoud en storingen.]] De aanbieder maakt back-ups [[hoe vaak en waar]]. De band kan altijd zelf de hele band exporteren (Band → Bandinstellingen).

## 7. Looptijd en opzeggen
[[Ingangsdatum, looptijd en opzegtermijn.]] Na het einde kan de band nog [[termijn]] alles downloaden; daarna [[wordt de band gewist, of gaat hij naar het gratis plan]].

## 8. Als de server stopt
{{shutdown}}

## 9. Aansprakelijkheid
[[Beperking van de aansprakelijkheid, bijvoorbeeld tot wat de band in een jaar betaalt.]]

## 10. Wijzigingen
Verandert de aanbieder deze voorwaarden, dan staat dat [[termijn]] van tevoren in de app. Op deze afspraken is [[Nederlands]] recht van toepassing.

## Ondertekening
{{operator}}: [[naam, datum, handtekening]]
{{band}}: [[naam, datum, handtekening]]
`

const termsEN = `TEMPLATE · NOT LEGAL ADVICE
This is an example. Akkoord fills in what the server knows; you fill in everything between [[ ]]. Have it checked before you use it. Made on {{date}}.

# Terms for hosting a band on Akkoord

## 1. Who
- Provider: {{operator}}, contact: {{contact}}.
- Band: {{band}}, represented by [[name and role of the member who signs]].
- The service: the Akkoord server at {{address}}. Akkoord is free software; this server belongs to the provider, not to the makers of Akkoord.

## 2. What the band gets
Plan: {{plan}}.{{plandesc}}
{{limits}}
Members also see their plan and usage themselves in Band → Settings → Plan and usage.

## 3. Price and payment
[[Price per month or per year, how and when the band pays, and what happens when it does not.]] Akkoord charges nothing itself; the provider keeps track of the usage per band.

## 4. What the band takes care of
- The band holds the rights to what it uploads, or uses it privately to practise.
- The house rules apply: {{address}}/huisregels.
- A member of the band decides who is in the band and in what role. The band is responsible for what its members and stand-ins do.

## 5. Personal data
The band decides about its members' data; the provider processes it only to deliver the service. The agreements about this are in the processing agreement. The privacy statement is at {{address}}/privacy.

## 6. Availability and backups
[[What the provider promises about availability, maintenance and outages.]] The provider makes backups [[how often and where]]. The band can always export the whole band itself (Band → Band settings).

## 7. Term and cancellation
[[Start date, term and notice period.]] After the end the band can download everything for [[period]]; after that [[the band is deleted, or moves to the free plan]].

## 8. If the server stops
{{shutdown}}

## 9. Liability
[[Limitation of liability, for example to what the band pays in a year.]]

## 10. Changes
When the provider changes these terms, the app says so [[period]] in advance. These terms are governed by [[Dutch]] law.

## Signatures
{{operator}}: [[name, date, signature]]
{{band}}: [[name, date, signature]]
`

const dpaNL = `SJABLOON · GEEN JURIDISCH ADVIES
Dit is een voorbeeld van een verwerkersovereenkomst (artikel 28 AVG). Akkoord vult in wat de server weet; alles tussen [[ ]] vul je zelf in. Laat het nakijken voordat je het gebruikt. Gemaakt op {{date}}.

# Verwerkersovereenkomst

## 1. Partijen
- Verwerkingsverantwoordelijke: de band {{band}}, vertegenwoordigd door [[naam]] (de band).
- Verwerker: {{operator}}, contact: {{contact}} (de verwerker).

## 2. Onderwerp en duur
De verwerker host voor de band een werkruimte op de Akkoord-server {{address}}, zolang de voorwaarden van [[datum]] gelden.

## 3. Welke gegevens, van wie en waarvoor
- Van wie: leden, invallers en aanhang van de band, en mensen die de band via de openbare bandpagina iets vragen.
- Welke gegevens: namen, foto's, instrumenten en rollen; inloggegevens (alleen als hash of publieke sleutel); beschikbaarheid in de agenda; liedjes, songteksten en akkoorden; berichten; opnames, foto's en video's; een e-mailadres van wie e-mail aanzet.
- Geen bijzondere persoonsgegevens, tenzij de band die zelf invoert.
- Waarvoor: alleen om de dienst te leveren. De verwerker gebruikt de gegevens niet voor eigen doelen, verkoopt niets door en gebruikt niets om AI te trainen.

## 4. Instructies
De verwerker verwerkt de gegevens alleen in opdracht van de band. Wat de band en zijn leden in de app instellen, geldt als opdracht.

## 5. Geheimhouding
Wie bij de verwerker toegang heeft tot de server, houdt de gegevens geheim. Toegang hebben: [[namen of rollen van de beheerders]].

## 6. Beveiliging
Wat Akkoord zelf doet:
- wachtwoorden alleen als argon2id-hash, passkeys alleen als publieke sleutel
- songteksten zijn nooit openbaar; een deellink toont alleen nonsens-lettergrepen
- geen tracking, analytics of advertenties
{{security}}
Wat de verwerker doet: [[updates, wie op de server kan, fysieke beveiliging]].

## 7. Subverwerkers
Op {{date}} gaan gegevens van de band naar:
{{processors}}
Een nieuwe subverwerker meldt de verwerker [[termijn]] van tevoren; de band mag bezwaar maken.

## 8. Datalekken
De verwerker meldt een datalek binnen [[48 uur]] na ontdekking aan de band via [[contact van de band]], met wat er dan bekend is.

## 9. Rechten van betrokkenen
Leden downloaden zelf hun gegevens en verwijderen zelf hun account; een lid exporteert de hele band. Bij andere verzoeken helpt de verwerker binnen [[termijn]].

## 10. Einde
Aan het einde kan de band alles exporteren. Daarna wist de verwerker de gegevens van de band binnen [[termijn]], en uit de back-ups binnen [[termijn]], tenzij de wet bewaren verplicht.

## 11. Controle
De verwerker geeft de band op verzoek de informatie die nodig is om na te gaan dat deze afspraken worden nagekomen.

## 12. Waar de gegevens staan
De gegevens blijven in [[land, of: binnen de EU]].

## Ondertekening
{{band}}: [[naam, datum, handtekening]]
{{operator}}: [[naam, datum, handtekening]]
`

const dpaEN = `TEMPLATE · NOT LEGAL ADVICE
This is an example of a data processing agreement (Article 28 GDPR). Akkoord fills in what the server knows; you fill in everything between [[ ]]. Have it checked before you use it. Made on {{date}}.

# Data processing agreement

## 1. Parties
- Controller: the band {{band}}, represented by [[name]] (the band).
- Processor: {{operator}}, contact: {{contact}} (the processor).

## 2. Subject and duration
The processor hosts a workspace for the band on the Akkoord server {{address}}, for as long as the terms of [[date]] apply.

## 3. Which data, of whom and for what
- Of whom: members, stand-ins and entourage of the band, and people who ask the band something through its public page.
- Which data: names, photos, instruments and roles; sign-in data (only as a hash or public key); availability in the calendar; songs, lyrics and chords; messages; recordings, photos and videos; an e-mail address of whoever turns e-mail on.
- No special categories of personal data, unless the band enters them itself.
- For what: only to deliver the service. The processor does not use the data for its own purposes, sells nothing and uses nothing to train AI.

## 4. Instructions
The processor processes the data only on the band's instructions. What the band and its members set in the app counts as an instruction.

## 5. Confidentiality
Whoever has access to the server on the processor's side keeps the data confidential. Access: [[names or roles of the admins]].

## 6. Security
What Akkoord itself does:
- passwords only as an argon2id hash, passkeys only as a public key
- lyrics are never public; a share link shows only nonsense syllables
- no tracking, analytics or advertising
{{security}}
What the processor does: [[updates, who can get onto the server, physical security]].

## 7. Sub-processors
On {{date}} the band's data goes to:
{{processors}}
The processor announces a new sub-processor [[period]] in advance; the band may object.

## 8. Data breaches
The processor reports a data breach to the band within [[48 hours]] of discovering it, through [[the band's contact]], with what is known at that time.

## 9. Rights of data subjects
Members download their own data and delete their own account; a member exports the whole band. The processor helps with other requests within [[period]].

## 10. End
At the end the band can export everything. After that the processor deletes the band's data within [[period]], and from the backups within [[period]], unless the law requires keeping it.

## 11. Audit
On request the processor gives the band the information needed to verify that these agreements are kept.

## 12. Where the data is
The data stays in [[country, or: within the EU]].

## Signatures
{{band}}: [[name, date, signature]]
{{operator}}: [[name, date, signature]]
`

var securityWords = map[string]map[string]string{
	"nl": {"https": "- de server is alleen via HTTPS bereikbaar ({{address}})", "backup": "- back-ups zijn versleuteld met een sleutel die op de server blijft"},
	"en": {"https": "- the server is reachable only over HTTPS ({{address}})", "backup": "- backups are encrypted with a key that stays on the server"},
}

// hostingTemplate fills a template; what the server does not know stays a
// [[fill-in]].
func hostingTemplate(kind, lang string, f hostingFacts, backups bool) string {
	text := map[string]string{"terms-nl": termsNL, "terms-en": termsEN, "dpa-nl": dpaNL, "dpa-en": dpaEN}[kind+"-"+lang]
	nl := lang == "nl"
	pick := func(n, e string) string {
		if nl {
			return n
		}
		return e
	}
	var sec []string
	if strings.HasPrefix(f.Address, "https://") {
		sec = append(sec, securityWords[lang]["https"])
	}
	if backups {
		sec = append(sec, securityWords[lang]["backup"])
	}
	if len(sec) == 0 {
		sec = append(sec, pick("- [[hoe de verbinding en de back-ups beveiligd zijn]]", "- [[how the connection and the backups are secured]]"))
	}
	desc := ""
	if strings.TrimSpace(f.PlanDesc) != "" {
		desc = " " + strings.TrimSpace(f.PlanDesc)
	}
	limits := pick("Limieten: [[welke limieten het plan heeft]]", "Limits: [[which limits the plan has]]")
	if len(f.Limits) > 0 {
		limits = bullets(f.Limits, "")
	}
	shutdown := strings.TrimSpace(f.Shutdown)
	if shutdown == "" {
		shutdown = pick("[[Hoe lang van tevoren de band het hoort en hoe lang hij dan nog alles kan downloaden.]]", "[[How far in advance the band hears it and how long it can then still download everything.]]")
	}
	r := strings.NewReplacer(
		"{{security}}", strings.Join(sec, "\n"),
		"{{processors}}", bullets(f.Processors, ""),
		"{{limits}}", limits,
		"{{plandesc}}", desc,
		"{{shutdown}}", shutdown,
		"{{operator}}", fillIn(f.Operator, pick("naam van de aanbieder", "name of the provider")),
		"{{contact}}", fillIn(f.Contact, pick("contactadres", "contact address")),
		"{{band}}", fillIn(f.Band, pick("naam van de band", "name of the band")),
		"{{plan}}", fillIn(f.Plan, pick("naam van het plan", "name of the plan")),
		"{{date}}", f.Date,
	)
	// Twice: the security lines name the address.
	out := r.Replace(text)
	return strings.NewReplacer("{{address}}", fillIn(f.Address, pick("adres van de server", "address of the server"))).Replace(out)
}
