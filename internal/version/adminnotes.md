# Admin notes

One short note per release for the people who run an Akkoord server, shown in
Beheer → Bewaken under the running version, in the admin's language
(SELFHOST.md "Admin notes"). Write it in plain words for someone who is not a
developer: what changes for the server, and what the admin has to do, if
anything. Bands see nothing of it: what members see goes in
web/changelog.json, developer detail in docs/CHANGELOG.md.

Add to the "## Onuitgebracht" section while working. `make release` refuses
a version without its `nl:` line and renames the section to the tag. Lines:

- `markers: action, security` (optional): Actie nodig when the admin has
  to do something before or after updating, Beveiliging when the version
  fixes a security problem.
- `nl:` the note in Dutch (required), at most 600 characters.
- `en:`, `de:`, `fr:` the same note in English, German and French
  (optional; an admin in another language reads English, then Dutch).

A line that starts with neither continues the line before it. The text is
shown as plain text: no Markdown.

## Onuitgebracht

nl: Beheer → Bewaken toont nu welke versie draait en bij elke versie een
korte notitie voor beheerders, met Actie nodig als je zelf iets moet doen
en Beveiliging als de versie een beveiligingsprobleem oplost. Eerdere
notities staan eronder.
en: Beheer → Bewaken now shows which version is running and, for every
version, a short note for admins, marked Action needed when you have to do
something yourself and Security when the version fixes a security problem.
Earlier notes are listed below it.
de: Beheer → Bewaken zeigt jetzt, welche Version läuft, und zu jeder Version
einen kurzen Hinweis für Admins, markiert mit Handlung nötig, wenn du
selbst etwas tun musst, und Sicherheit, wenn die Version ein
Sicherheitsproblem behebt. Frühere Hinweise stehen darunter.
fr: Beheer → Bewaken indique maintenant la version en cours et, pour chaque
version, une courte note pour les administrateurs, marquée Action requise
quand vous devez faire quelque chose vous-même et Sécurité quand la
version corrige un problème de sécurité. Les notes précédentes suivent.
