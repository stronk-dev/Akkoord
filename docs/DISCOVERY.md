# Discovery: how bands and musicians find each other

How bands and musicians on one server find each other once the server has enough of them. Items 1–7 below are built; 8–10 are not. The implementation is in [DESIGN.md](DESIGN.md) §7.0.3 and §10.9–10.13; the social layer it builds on (band directory, Muzikantkaart, public band page, pleinen, Scene agenda with open jams, trust layer) is summarised in [SOCIAL.md](SOCIAL.md).

## 1. Principles

1. **An answer, not a profile.** Discovery answers a real question (*free on that date*, *knows the set*, *room on my instrument*), never offers people to browse.
2. **Bands post, people are asked.** A band is accountable and may post openly. A person is reached only with consent, ideally a double opt-in where a "no" is invisible.
3. **Intent expires.** Every post and every introduction has an end date.
4. **Small scale needs patience, not algorithms.** Filtered posts, saved searches that wait for a match, an opt-in stand-in list asked about one date, mutual opt-in and human-run events. No ranking, feeds or collaborative filtering.
5. **Moments beat a search page.** A suggestion appears in a screen the person already uses, when the need arises.
6. **One opt-in per purpose, and a reason with every suggestion.** The Muzikantkaart does not imply stand-in availability, which does not imply repertoire. If Akkoord cannot say why it suggests something without leaking, it does not suggest it.
7. **Never:** ratings of people, counts, compatibility percentages, "who viewed you", last seen, distance or maps, suggestions from the social graph (mutual connections serve only trust gates), swipe decks, paid boosts, availability patterns or practice data, gear sales or payments (lending only), and members marked *jonger dan 16* in any surface outside their own bands.

## 2. Features

### 1. Prikbord with *Interesse* (built; DESIGN §10.9)
A board under Scene. Kinds: *Gezocht* (band), *Beschikbaar* (person, requires the Muzikantkaart), *Support/co-headliner*, *Ruimte te delen*, *Te leen* (lending only) and *Les*. Gezocht and Beschikbaar state a commitment: *Vast bandlid* (default, first in forms and filters), *Invaller*, *Project* or *Jammen*; a Gezocht for a permanent member states its rehearsal rhythm and may add gigs per year and a trial rehearsal. Typed fields only (instruments, region from the one list, genres, text ≤ 600). Every post expires after 30 days, renewable with a tap, or closes as *Gevonden*.
- **Contact:** anyone may react once to a band post (at most 8 open reactions). A band reaching a person's post taps *Interesse*; the person sees "een band" with its region and genres, and names appear only when the person taps *Interesse* back. An unanswered band is never told. Revealing goes through one function (`openPair`), which opens a 1-on-1 conversation or a space between the bands.
- **Who:** bands at least 14 days old post; probation, frozen and under-16 accounts read only. Person posts never show name, band or photo and are never shown to the author's bandmates. Blocks hold both ways.
- A match can lead to the band's normal invite flow (*Invaller* first for a trial, then *Lid*); matching itself grants no band access.

### 2. Bewaarde zoekopdracht (built; DESIGN §10.9)
A saved prikbord filter (kind, commitment, instrument, region, genre), at most 5 per person, private to its owner. It matches only posts placed after saving, never people. A match is a quiet in-app notice counted into the weekly digest; no push.

### 3. *Invaller zoeken* and the *invallerlijst* (built; DESIGN §10.11)
A band with a confirmed gig asks for a stand-in from the event in the planner. Only people who switched on *Beschikbaar als invaller* for that instrument on their Muzikantkaart, in the same region, are asked, and only if the planner shows them free on that one date. The band sees only those who tap *kan*, as "vrij", never "bezet" or which band; decliners are never shown. At most 3 dates per band per week and 8 people asked per instrument. Within 48 hours it becomes *Invallerlijn*, only for people who ticked last-minute, once per band per week. The band picks someone into a conversation; a lid may then share an invaller invite. Under-16, probation and frozen accounts are never asked.

### 4. Repertoire answers (built; DESIGN §10.12)
Opt-in per band in Bandinstellingen. Song titles and artists, normalised, are compared on the server; never lyrics, chords or sheets; originals never match outside their band. Outside an accepted space only a fraction is shown ("kent 9 van de 14"), never titles or which band: in invaller results, prikbord reactions and the samen-spelen card. Probing guards: only lists of at least 8 songs, only overlaps of at least 3, lists compared as snapshots at most a day old, at most 5 different lists per band per day. A person may add a private *Nummers die ik ken* list to their Muzikantkaart. Not built: a shared set inside a space and the jam-pool line.

### 5. *Momentkaarten* (built; DESIGN §10.13)
One calm card at the top of Liedjes when a moment calls for a discovery tool: a member left (draft Gezocht for a permanent member, or a stand-in for the next gig), a gig with an uncovered required role, the day after a jam, a band nobody can find yet, and real stand-in demand in the person's region. In-app only, never push; a day after the trigger; one per kind per week; *Niet nu* mutes a kind for 30 days; a global switch (*Tips op het juiste moment*). Every card says why. Nothing is posted until the person confirms.

### 6. *Na de jam: nog eens samen spelen?* (built; DESIGN §7.0.3)
After a jam or open rehearsal, players see the people from their line-ups for 14 days, each with a private tick. Only mutual ticks are revealed, and they open a conversation without a contact request. No counts, stars or reviews; never bandmates, minors or blocked pairs.

### 7. *Jam-oproep* per instrument (built; DESIGN §10.11)
The host of a hub-visible jam calls for an instrument; opted-in people from the invallerlijst in the region who are free that evening are asked. One call per instrument per event, counted toward the host band's 3 dates a week.

### 8. *Kennismakingsjam* and blind jam (not built)
A hosted open-jam format with rotations that seat bands with candidates for their gap, followed by private mutual ticks.

### 9. Vakkaart on the prikbord (not built)
Crew discovery (sound, photo and similar), waiting on the crew tier described in SOCIAL.md §7.

### 10. Federated discovery (not built)
Band posts may one day travel to peered servers; persons never do, and repertoire is compared only on the server that holds it, returning a fraction. Prikbord posts already record whether they may travel; the schema allows it only for band posts. Depends on [FEDERATION.md](FEDERATION.md).
