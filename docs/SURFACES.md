# Akkoord interface inventory

A design review by musician task, 17 December 2026. Start with the information
that answers the question. Open a form when the musician chooses to change
something. Each row describes a design direction, including what to keep.
It is a code and journey inventory. Only the flows named in browser tests
have a visual check. [UX](UX.md) documents the implemented controls.

## First example · who plays this part?

The song, version, set and rehearsal share [Bezetting](../web/src/app/songroles.ts).
Read the lineup from the portraits, part names and commitments. A badge on a
portrait represents the **part on this row**. A musician can appear twice.
Names, offers, availability and scope stay readable in text. A dashed instrument
marks an empty place. Initials work without a photo. Opening an assignment
reveals player choices. Saving a person for one night leaves the underlying
song untouched.

[Role symbols](../web/src/app/roleicon.ts) are shared with the profile and
planner. Free labels stay intact and unmatched instruments use a music note.
The icon carries no matching or permission logic. A normal part and a skill
someone can offer occasionally are separate choices for each band.

## Rehearsal and music

| Surface · source | What the musician needs | Visual treatment and stopping point |
|---|---|---|
| Vandaag, tips, notifications · today, moments, notify | What changed and where do I act? | Put the changed person, decision or take beside the destination. Group repeat changes per object. Keep one read action. |
| Sessies and Afronden · sessies, sessionpage | Find a night and see unfinished work | Use date, venue and a short line of played, take and media counts. Show only outstanding items as actions. Never infer attendance from a recording. |
| Planner month, day, availability · planner, quorum | Can we rehearse? | Keep the calendar grid. In the day panel pair missing instrument symbols with people who replied and a separate group for unknowns. Keep a text reason for the colour. |
| Agenda, proposals, live rehearsal · repetitie, agendatools | What is next, and what can wait? | Highlight the current item and remaining time. Use a short running order with secondary setup under the pencil. Keep Nu, done and carry distinct. |
| Bezetting, assignments and exceptions · songroles | Who covers this part tonight? | Portrait, instrument badge, name and status. Reuse those rows in open-parts summaries. Keep the scope above actions. |
| Liedjes list, search and versions · songs, search, versions | Which chart should I open? | Put artist, key and current version next to the title. Show personal adjustments once. Keep dense keyboard search. |
| Sheet, Papier, Podium, ink · songs, preview, sheetdrag, ink | Read from a stand | Spend the space on the chart. Show section, next entry and page progress only during navigation. Keep pointer, pedal and manual turn available. |
| Chart editor, arranging and revisions · editor, arrange, histdiff | Which text or chord will change? | Show affected lines and chord anchors in the actual chart. Keep plain text editing and explicit conflict choices. |
| Import, lookup, duplicates and review · import, bulkimport, lookup, importreview, dupes | Did the right arrangement come in? | Show one representative verse or instrumental section inside the signed-in preview. Flag unmatched sections. Never send text from the workspace to search providers. |
| Grepen, fingering, collections · grepen, picker, choose | Can I play this grip? | Use the chord diagram as the choice. Keep fret number, tuning, alternate fingers and text equivalents visible. |
| Set builder, estimates, gig sheet · setlists, settimes, draaiboek | What do we play and how long will it take? | Align start times beside songs and breaks. Emphasise the current occurrence and its effective key. Keep drag and keyboard reorder. |
| Samen, Tussendoor, stage pack · bandsession, sessionpanes, tussendoor, stagepack | Who leads and can I return? | Show leader, shared item, paused state and one return action. A follower renders permitted data locally. Never mirror draft text or operate remote audio. |
| Oefenen, parts, learning list · practice, prepare, workparts, workqueue | What should I practise next? | Combine the instrument mark, section, last attempt and play action in a row. A personal completion never signs off a band decision. |
| Tuner, metronome and drill · tuner, metronome, practice | Am I in tune or in time? | Preserve the large needle, pulse and counts. Keep an accessible numeric readout and reduced motion. |
| History and statistics · played, playlog, stats | What actually happened? | Separate plays from nights. A short sequence of dates can lead back to the original session. Keep exact values and correction history. |

## Sound and media

| Surface · source | What the musician needs | Visual treatment and stopping point |
|---|---|---|
| Capture, device choice, upload queue · capture, recrecord, recupload | Is the recording safe? | Prioritise input level, elapsed time, local copy and acknowledgement by the server. Separate pausing from discarding. |
| Opnames, archived nights and takes · reclib, recordings, takepills | Which take was that? | Date, short waveform when peaks already exist, duration, reference and visibility. Keep text rows when no peaks exist. |
| Editor, chapters and changes · recstudio, recchanges, reccomments | Find and correct one passage | Anchor markers and comments to time. Distinguish draft, saved and published segments. Keep numeric start and end inputs. |
| Take review and comparison · judge | Which performance should we keep? | Put the two takes on equal footing with the same controls. Render member votes compactly. Changing the reference stays explicit. |
| Sources, Meespelen, singing and alignment · sourcepanel, tracks, sing, uitlijnen | Can I start at this section? | Show the selected performance and clock. Mark timing gaps against that take. Do not imply that different solos share timing. |
| Compact player, large player and queue · nowplaying, playercontrols, playerfull | Keep listening while working | One position, loop and transport. Reserve no whole-page overlay space for the floating player. Visualisations stay inside the large player. |
| Partijen, processing and export · recparts, stemload, recexport | Is my part ready? | Instrument-labelled faders with mute and solo. Show progress and retry next to the affected item. Keep original playback available. |
| Photos, video and camera · media, camera | Which memories did we share? | Use a thumbnail strip, uploader and visible audience. Separate the private tray, published album and unshared items. |

## Band, people and public surfaces

| Surface · source | What the musician needs | Visual treatment and stopping point |
|---|---|---|
| Band, members, departing and handover · band, lineup, tiers | Who is in the band and who has access? | Reuse authorized portraits with usual and occasional labels. Give permissions a separate control from instruments. Preserve confirmation for removal. |
| Stage layout, equipment and inputs · plot, band | Where do we stand and plug in? | Reuse instrument symbols on the existing stage plan. Match numbered channels to the input list. Keep the printable list. |
| Spullen · gear | Can I take this amp to rehearsal and who has it now? | Start with the booking day. Show open requests and current custody together. Separate reservation, pickup and confirmed return. |
| Rooms, pot, expenses and payments · potrooms, pot, wbw | What is booked and who owes what? | Pair room and time. Show split totals beside names as weights change. Distinguish a running balance from a paid invoice. Keep precise entry forms. |
| Overleg, direct messages, spaces and threads · talkview, conv, threads, gesprek | Which conversation and audience am I in? | Keep channel or person and audience in view. Use small context previews for songs, nights and takes. Never expose a private title through a preview. |
| Proposals and agreements · overleg, convcards, lineup | Is this settled? | Put decision, deadline and objection state in a single readable card. Keep votes and edits explicit. |
| Scene calendar, gigs, jams and pleinen · sceneview, scene, pleinen | Where can we meet? | Put date and area ahead of description. Offer a location view only where coordinates can be shown at their authorised precision. Keep a list for keyboard and offline use. |
| Prikbord and saved searches · prikbord | Browse or find one match? | Keep dense filtering for intent-driven search and a board for browsing. Reuse the same result and privacy rules. Interest never exposes a name prematurely. |
| Musicians, bands, invallers and repertoire · muzikant, invaller, repertoire, bands | Can we play together? | Instrument labels, availability and shared-song counts. Keep private repertoire out of public cards. Offer a clear path to one conversation. |
| Public band, share links and waiting room · bandpage, spaceshare, tiers, scat | What may this visitor see? | Published band identity and authorised events only. Preserve server-side scat, curated media and invitation boundaries. Avoid anonymous queue actions. |

## Account, support and infrastructure

| Surface · source | What the musician needs | Visual treatment and stopping point |
|---|---|---|
| Shell, band switcher, search, sidebars · main, bottom, core, search | Where am I and how do I return? | Keep band identity visible and highlight the active destination. Restore the selected item as well as scroll. Phone close buttons remain inside safe areas. |
| Profile and preferences · profile, ik, prefs | What applies to me here? | Show per-band role choices and immediate previews for appearance. Keep private preferences separate from public presence. |
| Sign-in, joining, invitations, recovery and devices · login, passkey, account, reclaim, qr | Which identity or band am I granting access to? | Keep device, band, expiry and revoke actions explicit. Retain copyable codes and plain forms. No decorative urgency. |
| Offline, install, conflicts and sync · offline, install, prefsync | Can I use this at rehearsal? | List what is available, pending or failed. Keep retry beside the affected item. A local save and a server acknowledgement must look different. |
| Privacy, reports, blocks and exports · privacy, report, datarights, security | Who can see this and can I undo it? | Group by audience, show the consequence in words and keep confirmations simple. |
| Beheer, applications, processing and storage · beheer, admindashboard, adminlists, aanvraag, partpolicy | Which service needs attention? | Separate current health from configuration. Show affected bands and last successful action before technical details. Keep exact limits, dates and audit tables. |
| Landing, About, agreements, updates · landing, about | Is this for me and what changed? | Use a representative public-safe example and short release entries. Keep policy, credits and support searchable and plain. |

## Order for a future pass

1. Reuse the portrait and part vocabulary in the rehearsal gap list and
   the day inspector. Prove a singer can tell a missing bass from a missing
   reply without opening individual forms.
2. Keep the reason for opening a sheet. Test a repeated set entry, a rehearsal
   section and a chapter, including return after access is withdrawn.
3. Compare two takes and resume the chosen passage from the player or practice
   list. Reuse peaks already available. No extra processing job for decoration.
4. Evaluate the venue and public discovery views against a real booking task
   before adding another location surface.

Stop when the person can identify the object, its current state, the scope of
the change and the next action. Review keyboard focus, 390 and 1440 widths,
long names, missing photos, high contrast, motion preferences and slow loads.
Keep a text fallback. Reuse the same underlying authorisation and data source.
