# Admin notes

One short note per release for the people who run an Akkoord server, shown in
Beheer → Bewaken under the running version, in the admin's language
(SELFHOST.md "Admin notes"). Write it in plain words for someone who is not a
developer: what changes for the server, and what the admin has to do, if
anything. Bands see nothing of it: what members see goes in
web/changelog.json, developer detail in docs/CHANGELOG.md.

Add to the "## Onuitgebracht" section while working. `make release` renames
the section to the tag; without an `nl:` line it writes "Geen actie nodig voor
beheerders.". Lines:

- `markers: action, security` (optional): Actie nodig when the admin has
  to do something before or after updating, Beveiliging when the version
  fixes a security problem.
- `nl:` the note in Dutch (required), at most 600 characters.
- `en:`, `de:`, `fr:` the same note in English, German and French
  (optional; an admin in another language reads English, then Dutch).

A line that starts with neither continues the line before it. The text is
shown as plain text: no Markdown.

## Onuitgebracht

## v2026.12.27 (2026-12-27)

nl: Nieuwe bescherming van de openbare formulieren (volgen per e-mail, melden,
Vraag het de band, aanvragen) en van inloggen. Tijdelijke e-mailadressen
worden geweigerd, één internetadres kan een formulier niet eindeloos
versturen, en wie de server aftast wordt een tijd geblokkeerd. Je ziet het
onder Beheer → Bewaken → Afgeweerd, met Opheffen. Daar staan drie extra
controles die standaard uit staan: lijsten bijwerken, Tor weren en de
mailserver van een adres controleren. Achter een reverse proxy: zet
AKKOORD_TRUSTED_PROXY.
en: New protection for the public forms (following by email, reporting, Ask
the band, requests) and for signing in. Temporary email addresses are
refused, one internet address cannot send a form endlessly, and whoever
probes the server is blocked for a while. See Beheer → Bewaken → Afgeweerd,
with Opheffen. Three extra checks there are off by default: updating the
lists, keeping Tor out and checking an address's mail server. Behind a
reverse proxy: set AKKOORD_TRUSTED_PROXY.

## v2026.12.26 (2026-12-26)

nl: Beheer → Bewaken toont nu welke versie draait en bij elke versie een
korte notitie voor beheerders, met Actie nodig als je zelf iets moet doen
en Beveiliging als de versie een beveiligingsprobleem oplost. Eerdere
notities staan eronder. Op één server met Docker Compose kan een
beheerder nu vanuit Beheer bijwerken met de update-helper (SELFHOST.md):
eerst een back-up, en de vorige versie terug als de nieuwe niet goed start.
en: Beheer → Bewaken now shows which version is running and, for every
version, a short note for admins, marked Action needed when you have to do
something yourself and Security when the version fixes a security problem.
Earlier notes are listed below it. On one box with Docker Compose an
admin can now update from Beheer with the update helper (SELFHOST.md): a
backup first, and the previous version back if the new one does not start
properly.
de: Beheer → Bewaken zeigt jetzt, welche Version läuft, und zu jeder Version
einen kurzen Hinweis für Admins, markiert mit Handlung nötig, wenn du
selbst etwas tun musst, und Sicherheit, wenn die Version ein
Sicherheitsproblem behebt. Frühere Hinweise stehen darunter. Auf einem
einzelnen Server mit Docker Compose kann ein Admin jetzt aus Beheer heraus
aktualisieren, mit dem Update-Helfer (SELFHOST.md): zuerst eine Sicherung,
und die vorige Version zurück, wenn die neue nicht richtig startet.
fr: Beheer → Bewaken indique maintenant la version en cours et, pour chaque
version, une courte note pour les administrateurs, marquée Action requise
quand vous devez faire quelque chose vous-même et Sécurité quand la
version corrige un problème de sécurité. Les notes précédentes suivent.
Sur un seul serveur avec Docker Compose, un administrateur peut désormais
mettre à jour depuis Beheer avec l'assistant de mise à jour (SELFHOST.md) :
d'abord une sauvegarde, et la version précédente revient si la nouvelle ne
démarre pas correctement.
