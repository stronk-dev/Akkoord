# Edit model: decisions (16 Dec 2026)

The research inventoried about 35 kinds of change in the app.

## Levels
- **Bekijken:** a personal view, with a chip "… · alleen voor jou ×".
- **Proberen:** a try-out bar, Terug on the left, *Toepassen voor de band* on the right.
- **Concept:** a private draft (later).
- **Voorstel:** a change others accept (existing threads).
- **Bandwijziging:** a labelled revision plus an undo toast.

## Decided (dialog)
1. **Song page −½/+½ = Bekijken.** It is remembered per member per song (account-level) and also applies in Meespelen and Podium.
   - *Toepassen voor de band* opens Proberen, then saves one revision labelled "Getransponeerd −1" (text and grips together) with an undo toast.
   - Setlist ± stays per gig, but is labelled "voor dit optreden".
2. **Scope labels everywhere:** "voor de band", "alleen voor jou", "alleen op dit apparaat". One shared undo toast for every band change (undo = a new revision on the current state).
3. **Grips in revisions:** the grip sheet is saved with the text in each revision, in one transaction.
   - Revisions are labelled by kind; the 10-minute merge stops when the kind changes.
   - History compare shows a text and chord diff, and restoring goes through a preview.

4. **Versions (fork).** *Nieuwe versie* copies the text and grips on screen into a new named version of the same song (DESIGN §4b). Its first revision has kind `fork` and records the source version and revision; the Bandversie is untouched. *Maak dit de bandversie*, Oude versies and Samenvoegen als versies write labelled marks of kind `version` and `merge` (same text). These three kinds are written by the server only; a client cannot send them. Every step has an undo toast.

Not chosen now: Mijn greep and arrangementen; delete to archive and the gig freeze.
