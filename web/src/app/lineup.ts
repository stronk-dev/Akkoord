import { previewHtml } from './preview.ts';
// Band transitions (docs/UX.md §4q, DESIGN §10.2b; the server's lineup.go):
//   - Overdracht: "Lid vertrekt…" (Band → Leden); the leaver chooses per song
//     with ink: keep as a band part, give to the band layer, or take along;
//     finishing makes them oud-lid.
//   - Leerlijst (Band → Leden #leerlijst): a newcomer's songs for the next gig, each
//     with the predecessor's part, the reference take and the Reeks drill.
//     Ticks are private; the band sees "klaar voor de gig: 9 van 14" only
//     when shared. No scores (PRACTICE §8.4).
//   - Bandafspraken (Band → Leden #afspraken): a versioned text the lids accept.
//   - Bandkroniek (Band → Profiel #kroniek): a timeline of what exists.
//   (The old URLs /band/leerlijst, /band/afspraken and /band/kroniek land there.)
//   - Rusten and Wekken (Bandinstellingen), the band export (zip).
//   - In memoriam (DESIGN §10.2d): a lid asks from a member's row in Leden,
//     another lid confirms under Leden (one is enough in a band with no
//     other lid); the person's own devices can undo it for 30 days.
//   - The oud-lid's page (/afscheid): the afscheidsmap, the afspraken and, of
//     a resting band, the Kroniek and Wekken.
import { practiceParts, filterHtml } from './workparts.ts';
import { matches } from '../music/workplan.ts';
import { $, esc, api, app, toast, arm, inspector, closeInspector, nav, bp, tier, emit } from './core.ts';
import { icon } from './icons.ts';
import { sparkBars, monthName } from './minibars.ts';

export interface Departure { id: number; member: number; name: string; starter?: string; prev_tier: string; part: string; afscheid: boolean; done_at?: number;
  items: { song: number; title: string; strokes: number; choice: Choice }[] }
type Choice = 'keep' | 'give' | 'take';
interface LearnItem { song: number; title: string; key?: string; done: boolean; part?: number; part_label?: string; reference?: number }
interface LearnList { id: number; member: number; name: string; made_by?: string; event?: number; event_day?: string; event_place?: string; share: boolean; total: number; done?: number; items?: LearnItem[] }
interface Agreement { id: number; version: number; body: string; by: string; at: number; accepted_at?: number; result: 'aangenomen' | 'open' | 'verworpen'; votes: { name: string; choice: 'ja' | 'nee' }[]; mine?: 'ja' | 'nee' }
interface Agreements { current: Agreement | null; draft: Agreement | null; latest: number; lids: number; versions: Agreement[] }
interface RestState { resting: boolean; since?: number; hidden: boolean; votes: string[]; need: number; mine: boolean; can_vote: boolean; blocked?: boolean; pleinen?: { id: number; title: string }[] }
interface Chron { day: string; kind: string; text: string }

const CHOICES: [Choice, string, string][] = [
  ['keep', 'Bewaren als partij', 'Blijft voor de band zichtbaar als je partij, op jouw naam (alleen lezen).'],
  ['give', 'Aan de band geven', 'Gaat naar de gedeelde bandlaag: iedereen kan erop verder tekenen.'],
  ['take', 'Meenemen', 'Gaat mee in je download en verdwijnt uit de band.'],
];
const longDay = (s: string) => new Date(s + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const msDay = (ms: number) => new Date(ms).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

/** The prompts a band agreement covers (docs/SOCIAL.md). */
export const AGREEMENT_TEMPLATE = `Naam
- Wie mag de bandnaam gebruiken als iemand stopt of als de band stopt?

Opnames
- Van wie zijn de opnames? Wat mag iemand die vertrekt ermee?

Geld
- Waar gaat gage heen (de pot)? Hoe delen we kosten van repetities en reizen?

Vertrekken
- Hoe lang van tevoren zeg je het? Wat laat je achter (partijen, spullen)?

Repeteren
- Hoe vaak, en wat verwachten we van elkaar?
`;

// ---------- Overdracht ----------

/** "Lid vertrekt…": open (or start) the Overdracht for member id. */
export async function startDeparture(member: number, name: string) {
  const r = await api<Departure>('POST', '/api/departures', { member });
  if (!r.ok) {
    toast(r.j?.last_lid ? 'De band houdt minstens één lid. Wil de band stoppen? Laat de band dan rusten (Band → Instellingen → Ingrijpend).'
      : r.status === 400 ? `${name} is geen lid of invaller.` : r.j?.done ? `${name} heeft al afscheid genomen.` : 'Starten lukte niet.', 6000, 'shake');
    return;
  }
  openDeparture(r.j.id);
}

/** The Overdracht panel (inspector): the leaver chooses; a lid finishes. */
export async function openDeparture(id: number) {
  const [r, ag] = await Promise.all([api<Departure>('GET', `/api/departures/${id}`), api<Agreements>('GET', '/api/afspraken')]);
  if (!r.ok) { toast('Deze overdracht is er niet meer.'); return }
  const d = r.j, me = app.me?.id === d.member, lid = tier() === 'lid';
  const b = inspector(me ? 'Ik vertrek' : `${d.name} vertrekt`);
  const agreed = ag.ok && ag.j.current ? ag.j.current : null;
  b.innerHTML = `<div class="lnpanel" id="depPanel" data-dep="${d.id}">
    <p>${me ? 'Wat je in de liedjes tekende (je inktlaag) kun je achterlaten of meenemen. Kies per liedje.'
      : `${esc(d.name)} kiest per liedje wat er met de eigen inktlaag gebeurt. Jij kunt het afronden.`}</p>
    <label class="small" for="depPart">Partij of instrument</label>
    <input id="depPart" maxlength="40" placeholder="drums, zang, gitaar…" value="${esc(d.part)}"${me || lid ? '' : ' disabled'}>
    <p class="small">Een bewaarde laag heet dan “Partij van ${esc(d.name)}${d.part ? ' (' + esc(d.part) + ')' : ''}”.</p>
    ${d.items.length ? `<ul class="depitems">${d.items.map(it => `<li data-song="${it.song}"><b>${esc(it.title)}</b> <span class="small">${it.strokes} ${it.strokes === 1 ? 'streek' : 'streken'}</span>
      <span class="seg" role="radiogroup" aria-label="${esc(it.title)}">${CHOICES.map(([c, l, hint]) =>
        `<button type="button" data-choice="${c}" role="radio" aria-checked="${it.choice === c}" class="${it.choice === c ? 'on' : ''}" data-tip="${esc(hint)}"${me ? '' : ' disabled'}>${l}</button>`).join('')}</span></li>`).join('')}</ul>`
      : '<p class="small">Geen inkt in de liedjes: er is niets te kiezen.</p>'}
    ${me ? `<div class="row"><a class="btn" id="depTake" href="${bp(`/api/departures/${d.id}/takeaway`)}" download>${icon('download')} Meenemen downloaden</a></div>
      <p class="small">Je download bevat je inkt van de liedjes die je meeneemt en je werklijst, nooit de teksten van de band. Na je afscheid kun je hem nog downloaden.</p>` : ''}
    ${lid ? `<label class="chk"><input type="checkbox" id="depAfscheid"${d.afscheid ? ' checked' : ''}> Afscheidsmap openlaten <span class="small">${esc(d.name)} blijft de eigen opnames en foto's zien</span></label>` : ''}
    <details class="lnagree"${agreed ? ' open' : ''}><summary>Wat we afspraken</summary>${agreed ? `<pre class="lnbody">${esc(agreed.body)}</pre><p class="small">Versie ${agreed.version}, aangenomen ${msDay(agreed.accepted_at!)}.</p>`
      : '<p class="small">De band heeft (nog) geen bandafspraken. <a href="/band/leden#afspraken">Bandafspraken</a></p>'}</details>
    <div class="row"><button class="pri" data-dep="finish">${me ? 'Afscheid nemen' : 'Afronden'}</button><button data-dep="cancel">${me ? 'Toch niet' : 'Annuleren'}</button></div>
    <p class="small">Daarna is ${me ? 'je' : esc(d.name)} oud-lid: ${me ? 'je ziet' : 'ziet'} niets meer van de band, behalve een afscheidsmap als de band die openlaat. Wat ${me ? 'je' : 'hij of zij'} deed, blijft op naam staan.</p>
  </div>`;
  b.onclick = async e => {
    const t = e.target as HTMLElement;
    const c = t.closest<HTMLButtonElement>('[data-choice]');
    if (c && !c.disabled) {
      const song = +c.closest<HTMLElement>('[data-song]')!.dataset.song!;
      const r = await api<Departure>('PUT', `/api/departures/${d.id}/items/${song}`, { choice: c.dataset.choice });
      if (!r.ok) { toast('Kiezen lukte niet.', 4000, 'shake'); return }
      for (const x of c.parentElement!.querySelectorAll<HTMLButtonElement>('[data-choice]')) { x.classList.toggle('on', x === c); x.setAttribute('aria-checked', String(x === c)) }
      return;
    }
    const a = t.closest<HTMLElement>('[data-dep]')?.dataset.dep;
    if (a === 'finish') arm(t.closest('button')!, me ? 'Echt afscheid nemen?' : 'Echt afronden?', async () => {
      const r = await api<Departure>('POST', `/api/departures/${d.id}/finish`, lid ? { afscheid: ($('depAfscheid') as HTMLInputElement | null)?.checked ?? d.afscheid } : undefined);
      if (!r.ok) { toast(r.j?.last_lid ? 'De band houdt minstens één lid.' : r.j?.readonly ? 'De band is alleen-lezen.' : 'Afronden lukte niet.', 6000, 'shake'); return }
      closeInspector();
      toast(me ? 'Je hebt afscheid genomen. Bedankt voor alles!' : `${d.name} is nu oud-lid.`, 6000, 'nod');
      emit('band');
      if (me) location.reload();
    });
    if (a === 'cancel') arm(t.closest('button')!, 'Echt annuleren?', async () => {
      const r = await api('DELETE', `/api/departures/${d.id}`);
      if (r.ok) { closeInspector(); toast(me ? 'Je blijft. Fijn!' : `${d.name} blijft.`, 4000, 'nod'); emit('band') }
    });
  };
  b.onchange = async e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'depPart') { if (!(await api('PUT', `/api/departures/${d.id}`, { part: t.value })).ok) toast('Opslaan lukte niet.') }
    if (t.id === 'depAfscheid') { if (!(await api('PUT', `/api/departures/${d.id}`, { afscheid: t.checked })).ok) toast('Opslaan lukte niet.') }
  };
  b.oninput = null; b.onsubmit = null;
}

/** Leden: open departures and, for a lid, In memoriam asks waiting for a
 *  second lid (the Leerlijsten have their own section below). */
export async function ledenExtras(box: HTMLElement) {
  const lid = tier() === 'lid';
  const [dr, mr] = await Promise.all([api<Departure[]>('GET', '/api/departures', undefined, true), lid ? api<MemoriamAsk[]>('GET', '/api/memoriam', undefined, true) : null]);
  const deps = dr.ok ? dr.j : [], asks = mr?.ok ? mr.j.filter(x => !x.set_at) : [];
  const html = (deps.length ? `<h3>Vertrek</h3><ul class="lnlist" id="depList">${deps.map(d => `<li><span><b>${esc(d.member === app.me?.id ? 'Jij' : d.name)}</b>
      <span class="small">${d.member === app.me?.id ? 'vertrekt: kies wat je achterlaat of meeneemt' : 'vertrekt'}${d.starter ? ' · gestart door ' + esc(d.starter) : ''}</span></span>
      <button class="sm" data-open-dep="${d.id}">${d.member === app.me?.id ? 'Kiezen' : 'Openen'}</button></li>`).join('')}</ul>` : '')
    + (asks.length ? `<h3>In memoriam</h3><ul class="lnlist" id="memList">${asks.map(x => { const mine = x.asked_by === app.me?.id; return `<li data-mem="${x.member}"><span><b>${esc(x.name)}</b>
      <span class="small">${mine ? 'je vroeg het; wacht op een tweede lid' : `${esc(x.asker || 'Een lid')} vraagt het; een tweede lid bevestigt`}</span></span>
      <span class="row">${mine ? '' : `<button class="sm pri" data-mem-ok="${x.member}">Bevestigen</button>`}<button class="sm" data-mem-no="${x.member}">Intrekken</button></span></li>` }).join('')}</ul>` : '');
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
  box.hidden = !html;
  box.onclick = e => {
    const t = e.target as HTMLElement;
    const o = t.closest<HTMLElement>('[data-open-dep]'); if (o) { openDeparture(+o.dataset.openDep!); return }
    const ok = t.closest<HTMLButtonElement>('[data-mem-ok]');
    if (ok) { const x = asks.find(a => a.member === +ok.dataset.memOk!); if (x) arm(ok, 'Echt bevestigen?', () => askMemoriam(x.member, x.name)); return }
    const no = t.closest<HTMLButtonElement>('[data-mem-no]');
    if (no) arm(no, 'Echt intrekken?', async () => {
      const r = await api('DELETE', `/api/memoriam/${no.dataset.memNo}`);
      toast(r.ok ? 'Ingetrokken.' : 'Intrekken lukte niet.', 4000, r.ok ? 'nod' : 'shake');
      delete box.dataset.html; ledenExtras(box);
    });
  };
}

// ---------- In memoriam ----------

interface MemoriamAsk { id: number; member: number; name: string; asked_by?: number; asker?: string; asked_at: number; set_at?: number; need: number }

/** Ask (or, as a second lid, confirm) In memoriam for member. */
async function askMemoriam(member: number, name: string) {
  const r = await api<{ set: boolean }>('POST', '/api/memoriam', { member });
  if (!r.ok) { toast(r.status === 409 ? `${name} staat al op In memoriam.` : 'Dat lukte niet.', 5000, 'shake'); return }
  toast(r.j.set ? `${name} staat nu op In memoriam.` : 'Gevraagd. Een tweede lid bevestigt het onder Band → Leden.', 6000, 'nod');
  emit('band');
  const box = document.getElementById('lnExtras');
  if (box) { delete box.dataset.html; ledenExtras(box) }
}

/** The dialog before asking: what In memoriam does, and the way back. */
export function memoriamDialog(m: { id: number; name: string }) {
  const d = document.createElement('dialog');
  d.className = 'dlg'; d.id = 'memDlg'; d.setAttribute('aria-labelledby', 'memH');
  d.innerHTML = `<form method="dialog"><h2 id="memH">${icon('heart')}<span>${esc(m.name)} in memoriam</span></h2>
    <p>Voor als ${esc(m.name)} is overleden.</p>
    <ul class="small" style="margin:0;padding-left:18px">
      <li>De naam, opnames, liedjes, berichten en partijen blijven, met een stil teken bij de naam.</li>
      <li>De band vraagt ${esc(m.name)} niets meer: geen planner, herinneringen of meldingen. ${esc(m.name)} wordt oud-lid.</li>
      <li>Een tweede lid bevestigt het (in een band met één lid is dat niet nodig).</li>
      <li>Was het een vergissing? Op de eigen apparaten van ${esc(m.name)} verschijnt een melding, en daar kan het 30 dagen lang worden teruggedraaid.</li>
    </ul>
    <p class="small">Willen nabestaanden het account laten verwijderen? Dat kan via de beheerder van deze server.</p>
    <div class="dlga"><button type="button" value="">Annuleren</button><button class="pri" id="memGo">In memoriam zetten</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  d.onclose = () => d.remove();
  f.onsubmit = e => { e.preventDefault(); end(); askMemoriam(m.id, m.name) };
  d.showModal();
}

// ---------- Leerlijst ----------

/** Leden #leerlijst: my list (if any), the band's lists, and for a lid the maker.
 *  The section stays out of sight (data-empty) with nothing to show or make. */
export async function leerlijstPane(box: HTMLElement, members: { id: number; name: string; tier?: string }[], pick = 0) {
  const [mr, lr, parts] = await Promise.all([api<LearnList>('GET', '/api/leerlijst', undefined, true), api<LearnList[]>('GET', '/api/leerlijsten', undefined, true),practiceParts()]);
  const mine = mr.ok ? mr.j : null, lists = lr.ok ? lr.j : [];
  const players = members.filter(m => m.tier === 'lid' || m.tier === 'invaller' || !m.tier);
  const formers = members.filter(m => m.tier === 'oud-lid');
  // Leerlijst maken starts on whoever needs one: an invaller without a list, else anyone without one.
  if (!pick) {
    const without = players.filter(m => m.id !== app.me?.id && !lists.some(l => l.member === m.id));
    pick = (without.find(m => m.tier === 'invaller') ?? without[0])?.id ?? 0;
  }
  const item = (it: LearnItem) => `<li data-song="${it.song}" class="${it.done ? 'done' : ''}"><label class="chk"><input type="checkbox" data-tick="${it.song}"${it.done ? ' checked' : ''}> <b>${esc(it.title)}</b>${it.key ? ` <span class="small">${esc(it.key)}</span>` : ''}</label>
    <span class="lnlinks"><a class="btn sm" href="/liedjes/${it.song}">${icon('page')} Liedje</a>
    ${it.part ? `<a class="btn sm" href="/liedjes/${it.song}" data-part="${it.part}" data-tip="De inktlaag van je voorganger: in het liedje onder Lagen">${icon('layers')} ${esc(it.part_label)}</a>` : ''}
    ${it.reference ? `<a class="btn sm" href="/opnames/${it.reference}" data-tip="De referentie-opname van dit liedje">${icon('listen')} Referentie</a>` : ''}
    <a class="btn sm" href="/oefenen?bron=song:${it.song}&oefening=reeks" data-tip="De grepen van dit liedje als reeks oefenen">${icon('repeat')} Reeks</a></span></li>`;
  const done = mine?.items?.filter(i => i.done).length ?? 0;
  box.closest('section')?.toggleAttribute('data-empty', !mine && !lists.length && tier() !== 'lid');
  box.innerHTML = (mine ? `<h4>Mijn leerlijst</h4>
      <p class="small">${mine.event_day ? `Voor ${esc(mine.event_place || 'het optreden')} op ${esc(longDay(mine.event_day))}` : 'Voor de setlijst'}${mine.made_by ? ', gemaakt door ' + esc(mine.made_by) : ''}.
        Vink af wat je kunt: dat is voor jou, niemand houdt scores bij.</p>
      ${filterHtml((mine.items??[]).flatMap(i=>parts.get(i.song)??[]),'learnFilter')}
      <p class="small" id="learnNoMatch" hidden>Geen liedjes met deze partij.</p>
      <ol class="learn" id="learnMine">${(mine.items ?? []).map(item).join('')}</ol>
      <p class="small" id="learnCount">${done} van ${mine.total} afgevinkt.</p>
      <label class="chk"><input type="checkbox" id="learnShare"${mine.share ? ' checked' : ''}> De band laten zien hoe ver ik ben <span class="small">alleen “klaar voor de gig: ${done} van ${mine.total}”, nooit welke</span></label>` : '')
    + `<h4>Leerlijsten in de band</h4>${lists.length ? `<ul class="lnlist" id="learnOverview">${lists.map(l => `<li><span><b>${esc(l.name)}</b>
      <span class="small">${l.done !== undefined && (l.share || l.member === app.me?.id) ? `klaar voor de gig: ${l.done} van ${l.total}` : `${l.total} liedjes · deelt de voortgang niet`}</span></span>
      <button class="sm lidonly" data-learn-rm="${l.member}" aria-label="Leerlijst van ${esc(l.name)} weghalen">×</button></li>`).join('')}</ul>` : '<p class="small">Nog geen leerlijsten.</p>'}
    <form class="lidonly accountBox" id="learnMake"><b>Leerlijst maken</b>
      <p class="small">Voor een nieuw lid of een invaller: de liedjes van de setlijsten van de komende optredens, in volgorde van het eerstvolgende. Bij elk liedje de partij van de voorganger, de referentie-opname en de reeks van de grepen.</p>
      <label class="small" for="learnWho">Voor</label><select id="learnWho">${players.filter(m => m.id !== app.me?.id || players.length === 1).map(m => `<option value="${m.id}"${m.id === pick ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      <label class="small" for="learnPred">Partijen van</label><select id="learnPred"><option value="0">Wie er het laatst een partij achterliet</option>${formers.map(m => `<option value="${m.id}">${esc(m.name)} (oud-lid)</option>`).join('')}</select>
      <div class="row"><button class="pri">Leerlijst maken</button></div></form>`;
  box.onchange = async e => {
    const t = e.target as HTMLInputElement;
    if (t.id==='learnFilter') {
      let count=0;
      for(const row of box.querySelectorAll<HTMLElement>('#learnMine [data-song]')) {
        row.hidden=!matches(parts.get(+row.dataset.song!)??[],t.value,app.me?.id??0);
        if (!row.hidden) count++;
      }
      $('learnNoMatch').hidden=!!count;
    }
    if (t.dataset.tick) {
      const r = await api<LearnList>('PUT', `/api/leerlijst/items/${t.dataset.tick}`, { done: t.checked });
      if (!r.ok) { t.checked = !t.checked; toast('Afvinken lukte niet.'); return }
      t.closest('li')?.classList.toggle('done', t.checked);
      const n = r.j.items?.filter(i => i.done).length ?? 0;
      $('learnCount').textContent = `${n} van ${r.j.total} afgevinkt.`;
      if (n === r.j.total && t.checked) toast('Alles afgevinkt. Klaar voor de gig!', 4000, 'nod');
    }
    if (t.id === 'learnShare') { if (!(await api('PUT', '/api/leerlijst/share', { on: t.checked })).ok) { t.checked = !t.checked; toast('Opslaan lukte niet.') } }
  };
  box.onsubmit = async e => {
    e.preventDefault();
    const who = +($('learnWho') as HTMLSelectElement).value, pred = +($('learnPred') as HTMLSelectElement).value;
    const r = await api<LearnList>('POST', '/api/leerlijsten', { member: who, predecessor: pred });
    if (!r.ok) { toast(r.j?.no_set ? 'Er is nog geen setlijst om te leren. Maak er een, of koppel er een aan een optreden.' : 'Maken lukte niet.', 6000, 'shake'); return }
    toast(`Leerlijst voor ${r.j.name}: ${r.j.total} liedjes.`, 4000, 'nod');
    leerlijstPane(box, members);
  };
  box.onclick = e => {
    const rm = (e.target as HTMLElement).closest<HTMLElement>('[data-learn-rm]');
    if (rm) arm(rm, 'Weg?', async () => { if ((await api('DELETE', `/api/leerlijsten/${rm.dataset.learnRm}`)).ok) leerlijstPane(box, members) });
  };
}

// ---------- Bandafspraken ----------

export async function afsprakenPane(box: HTMLElement) {
  const r = await api<Agreements>('GET', '/api/afspraken');
  if (!r.ok) { box.innerHTML = '<p class="small">De bandafspraken zijn nu niet te laden.</p>'; return }
  const a = r.j, lid = tier() === 'lid';
  const votes = (x: Agreement) => x.votes.length ? x.votes.map(v => `${esc(v.name)}: ${v.choice}`).join(' · ') : 'nog niemand';
  const result = (x: Agreement) => x.result === 'aangenomen' ? 'aangenomen' : x.result === 'verworpen' ? 'verworpen' : 'stemmen loopt';
  box.innerHTML = `<p class="small">Afspraken over de naam, opnames, geld en vertrekken. Een versie geldt zodra de meerderheid van de leden ja zegt (zoals een voorstel). Wie vertrekt, ziet ze terug.</p>
    ${a.current ? `<section class="lnagree" id="agCurrent"><h4>Geldt nu: versie ${a.current.version}</h4><pre class="lnbody">${esc(a.current.body)}</pre>
      <p class="small">Voorgesteld door ${esc(a.current.by)}, aangenomen ${msDay(a.current.accepted_at!)}.</p></section>` : '<p id="agNone">Nog geen afspraken die gelden.</p>'}
    ${a.draft ? `<section class="lnagree" id="agDraft"><h4>Versie ${a.draft.version}: ${result(a.draft)}</h4><pre class="lnbody">${esc(a.draft.body)}</pre>
      <p class="small">Voorgesteld door ${esc(a.draft.by)}. Stemmen: ${votes(a.draft)} (van ${a.lids} ${a.lids === 1 ? 'lid' : 'leden'}).</p>
      ${lid && a.draft.result === 'open' ? `<div class="row"><button data-agvote="ja" class="${a.draft.mine === 'ja' ? 'on' : ''}">${icon('check')} Ja</button><button data-agvote="nee" class="${a.draft.mine === 'nee' ? 'on' : ''}">${icon('x')} Nee</button></div>` : ''}</section>` : ''}
    <form class="lidonly accountBox" id="agEdit"><b>${a.latest ? 'Nieuwe versie voorstellen' : 'Bandafspraken opstellen'}</b>
      <textarea id="agBody" rows="14" maxlength="20000">${esc((a.draft ?? a.current)?.body ?? AGREEMENT_TEMPLATE)}</textarea>
      <div class="row"><button class="pri">Voorstellen</button></div></form>
    ${a.versions.length > 1 ? `<details><summary>Eerdere versies</summary><ul class="lnlist">${a.versions.map(v => `<li><span>Versie ${v.version} <span class="small">${esc(v.by)} · ${msDay(v.at)}${v.accepted_at ? ' · aangenomen' : ''}</span></span></li>`).join('')}</ul></details>` : ''}`;
  box.onclick = async e => {
    const v = (e.target as HTMLElement).closest<HTMLElement>('[data-agvote]');
    if (!v || !a.draft) return;
    const r = await api('POST', `/api/afspraken/${a.draft.id}/vote`, { choice: v.dataset.agvote });
    if (!r.ok) toast('Stemmen lukte niet.', 4000, 'shake');
    else if (r.j?.current?.version === a.draft.version) toast(`Versie ${a.draft.version} is aangenomen.`, 4000, 'nod');
    afsprakenPane(box);
  };
  box.onsubmit = async e => {
    e.preventDefault();
    const r = await api('PUT', '/api/afspraken', { base: a.latest, body: ($('agBody') as HTMLTextAreaElement).value });
    if (r.status === 409) { toast('Iemand anders stelde net een versie voor. Bekijk die eerst; je tekst staat er nog.', 7000, 'shake'); const keep = ($('agBody') as HTMLTextAreaElement).value; await afsprakenPane(box); ($('agBody') as HTMLTextAreaElement).value = keep; return }
    if (!r.ok) { toast('Voorstellen lukte niet.', 4000, 'shake'); return }
    toast(r.j?.current?.version === r.j?.latest ? 'Aangenomen.' : 'Voorgesteld: de andere leden stemmen.', 4000, 'nod');
    afsprakenPane(box);
  };
  box.onchange = null;
}

// ---------- Bandkroniek ----------

const CHRON_ICON: Record<string, string> = { start: 'star', first: 'people', song: 'note', join: 'user', leave: 'leave', gig: 'mic', release: 'share', jubilee: 'heart', session: 'rec', afspraken: 'check', rest: 'pause', wake: 'play' };
/** Milestones (U56): the start, the first rehearsal, gigs, new members, releases and jubilea. Never a number per person. */
const MILESTONE = new Set(['start', 'first', 'gig', 'join', 'release', 'jubilee']);
interface ChronMonth { month: string; gigs: number; sessions: number }
const shortDay = (s: string) => new Date(s + 'T12:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });

/** Two sparklines for the band as a whole: gigs and rehearsals per month, the last twelve months. */
function kronSpark(ms: ChronMonth[]) {
  if (!ms.length) return '';
  const range = `${monthName(ms[0].month)} ${ms[0].month.slice(0, 4)} – ${monthName(ms[ms.length - 1].month)} ${ms[ms.length - 1].month.slice(0, 4)}`;
  const one = (label: string, one: string, many: string, vs: number[]) => {
    const n = vs.reduce((a, b) => a + b, 0);
    return `<figure class="kspark"><figcaption><b>${n}</b> <span class="small">${n === 1 ? one : many}</span></figcaption>${sparkBars(ms.map(m => m.month), vs, label)}</figure>`;
  };
  return `<div class="ksparks" aria-label="De band per maand">${one('Optredens', 'optreden', 'optredens', ms.map(m => m.gigs))}${one('Repetities', 'repetitie', 'repetities', ms.map(m => m.sessions))}
    <p class="small">${range} · voor de band samen</p></div>`;
}

/** The Kroniek as a timeline per year, oldest first: milestones on the line
 *  with their icon, the rest as quiet lines between. With limit, only the
 *  latest entries and an "Alles tonen" button (#kronAll; the page that shows
 *  it handles the click). */
export async function kroniekPane(box: HTMLElement, limit = 0) {
  kronCss();
  const r = await api<{ band: string; entries: Chron[]; months?: ChronMonth[]; resting: boolean }>('GET', '/api/kroniek');
  if (!r.ok) { box.innerHTML = '<p class="small">De kroniek is nu niet te laden.</p>'; return }
  const all = r.j.entries, shown = limit && all.length > limit ? all.slice(-limit) : all;
  const years = new Map<string, Chron[]>();
  for (const e of shown) { const y = e.day.slice(0, 4); years.set(y, [...(years.get(y) ?? []), e]) }
  const item = (e: Chron) => {
    const big = MILESTONE.has(e.kind);
    return `<li data-kind="${esc(e.kind)}"${big ? ' data-milestone' : ''}><span class="kdot">${big ? icon(CHRON_ICON[e.kind] ?? 'flag') : ''}</span>
      <span class="ktext"><time class="small" datetime="${esc(e.day)}">${esc(shortDay(e.day))}</time> ${big ? `<b>${esc(e.text)}</b>` : esc(e.text)}</span></li>`;
  };
  box.innerHTML = `${kronSpark(r.j.months ?? [])}
    <p class="small">Gemaakt van wat er al is: de eerste repetitie, wie erbij kwam en vertrok, de optredens uit Gespeeld, uitgaven, jubilea, opgenomen sessies, afspraken, rusten en wekken.</p>
    ${shown.length < all.length ? `<p class="small">De laatste ${shown.length} van ${all.length}.</p>` : ''}
    ${all.length ? `<div class="ktimeline">${[...years].map(([y, es]) => `<section class="kyear" aria-label="${esc(y)}"><h4>${esc(y)}</h4><ol class="kroniek">${es.map(item).join('')}</ol></section>`).join('')}</div>`
      : '<p>Nog niets te vertellen.</p>'}
    ${shown.length < all.length ? `<div class="row"><button class="sm" id="kronAll">Alles tonen (${all.length})</button></div>` : ''}`;
}

let kronStyled = false;
function kronCss() {
  if (kronStyled) return;
  kronStyled = true;
  document.head.append(Object.assign(document.createElement('style'), { textContent: `
.ksparks{display:flex;flex-wrap:wrap;gap:8px 24px;align-items:flex-end;margin:4px 0 10px}
.ksparks p{flex-basis:100%;margin:0}
.kspark{margin:0;display:grid;gap:4px}
.kspark figcaption b{font:600 20px/1 Archivo,Inter,sans-serif}
.spark rect{fill:var(--accent-text,var(--acc));opacity:.75}
.spark rect.z{fill:var(--line);opacity:1}
.ktimeline{display:grid;gap:6px}
.kyear{display:grid;grid-template-columns:56px minmax(0,1fr);gap:0 10px;align-items:start}
.kyear>h4{margin:6px 0 0;font:600 17px/1.2 Archivo,Inter,sans-serif;color:var(--mut)}
.ktimeline .kroniek{gap:0}
.ktimeline .kroniek li{display:grid;grid-template-columns:28px minmax(0,1fr);gap:10px;align-items:center;border-left:0;margin:0;padding:3px 0;position:relative}
.ktimeline .kroniek li::before{content:"";position:absolute;left:13px;top:0;bottom:0;width:2px;background:var(--line)}
.ktimeline .kdot{position:relative;display:grid;place-items:center;width:28px;height:28px}
.ktimeline .kdot:empty::after{content:"";width:8px;height:8px;border-radius:50%;background:var(--bg);box-shadow:inset 0 0 0 2px var(--line)}
.ktimeline [data-milestone] .kdot{border-radius:50%;background:var(--card);box-shadow:0 0 0 3px var(--bg)}
.ktimeline .kroniek li .kdot .ic{width:16px;height:16px;margin:0;color:var(--accent-text);background:none}
.ktimeline [data-kind=jubilee] .kdot{background:color-mix(in srgb,var(--acc) 14%,var(--bg))}
.ktimeline .ktext{line-height:1.35}
.ktimeline li:not([data-milestone]) .ktext{color:var(--mut);font-size:14px}
.ktimeline time{display:inline-block;min-width:52px}
@media (max-width:560px){.kyear{grid-template-columns:minmax(0,1fr)}.kyear>h4{margin:8px 0 2px}}
` }));
}

// ---------- Rusten and Wekken (Bandinstellingen) ----------

export async function rustPane(box: HTMLElement) {
  const r = await api<RestState>('GET', '/api/rust', undefined, true);
  if (!r.ok) { box.innerHTML = ''; return }
  const s = r.j, lid = tier() === 'lid';
  const votes = s.votes.length ? `${s.votes.map(esc).join(', ')} (${s.votes.length} van ${s.need} nodig)` : `nog niemand (${s.need} nodig)`;
  // Alles downloaden is Exporteren, just above (band.ts; one band export, lid only).
  // The pleinen the band runs: resting leaves them without a moderator (pleinen.ts, Overdragen).
  const pl = s.pleinen?.length ? s.pleinen.map(p => `<a href="/overleg/plein/${p.id}">${esc(p.title)}</a>`).join(', ') : '';
  const plWarn = pl ? `<p class="small" id="rustPleinen">${icon('globe')} ${s.resting
    ? `Jullie band beheert ${pl}. Zolang de band rust, heeft dat plein geen moderator: draag het over aan een andere band (Overdragen in het plein), anders kiest de beheerder.`
    : `Jullie band beheert ${pl}. Rust de band, dan heeft dat plein geen moderator. Draag het daarom eerst over aan een andere band (Overdragen in het plein); anders kiest de beheerder.`}</p>` : '';
  box.innerHTML = `<h3>${s.resting ? 'De band rust' : 'De band laten rusten'}</h3>
    ${s.resting ? `<p id="rustState">Sinds ${s.since ? msDay(s.since) : 'kort'} rust de band: alles is alleen-lezen en blijft bewaard. Lezen, afspelen, de <a href="/band#kroniek">Bandkroniek</a> en exporteren (leden) werkt.</p>
      ${lid ? `<label class="chk"><input type="checkbox" id="rustListed"${s.hidden ? '' : ' checked'}> Zichtbaar blijven in de bandgids</label>` : ''}
      <p class="small">Wekken: ${votes}. Twee leden van toen (of het enige lid) wekken de band; ieder krijgt zijn plek terug.</p>
      ${plWarn}
      ${s.can_vote ? `<div class="row"><button class="pri" id="wakeBtn"${s.mine ? ' disabled' : ''}>${icon('play')} ${s.mine ? 'Je wilt wekken' : 'Band wekken'}</button></div>` : ''}`
    : `<p class="small">Stopt de band? Dan wordt alles alleen-lezen: niets gaat verloren, iedereen kan blijven lezen, afspelen en downloaden, en de band verdwijnt uit de bandgids. Twee leden van toen kunnen hem later wekken voor een reünie. Rusten gaat door als de meerderheid van de leden het wil.</p>
      ${plWarn}
      ${s.blocked ? '<p class="small">De band is nu al alleen-lezen.</p>' : `<p class="small" id="rustVotes">Willen rusten: ${votes}.</p>
      ${lid ? `<div class="row"><button id="restBtn">${icon('pause')} ${s.mine ? 'Stem intrekken' : 'Ik wil de band laten rusten'}</button></div>` : ''}`}`}`;
  box.onclick = e => {
    const t = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!t) return;
    if (t.id === 'restBtn') {
      if (s.mine) { api('DELETE', '/api/rust/vote').then(() => rustPane(box)); return }
      arm(t, s.votes.length + 1 >= s.need ? 'Echt laten rusten?' : 'Echt stemmen?', async () => {
        const r = await api<{ changed: boolean }>('POST', '/api/rust/vote');
        if (!r.ok) { toast('Stemmen lukte niet.', 4000, 'shake'); return }
        if (r.j.changed) { toast('De band rust nu. Alles blijft bewaard.', 6000, 'nod'); location.reload(); return }
        rustPane(box);
      });
    }
    if (t.id === 'wakeBtn') wake(t, () => rustPane(box));
  };
  box.onchange = async e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'rustListed' && !(await api('PUT', '/api/rust/directory', { listed: t.checked })).ok) { t.checked = !t.checked; toast('Opslaan lukte niet.') }
  };
}

function wake(btn: HTMLButtonElement, again: () => void) {
  arm(btn, 'Echt wekken?', async () => {
    const r = await api<{ changed: boolean; state: RestState }>('POST', '/api/rust/wake');
    if (!r.ok) { toast('Wekken lukte niet.', 4000, 'shake'); return }
    if (r.j.changed) { toast('De band is wakker!', 6000, 'nod'); setTimeout(() => location.reload(), 600); return }
    toast('Je stem telt. Nog één lid van toen, en de band is wakker.', 6000, 'nod');
    again();
  });
}

// ---------- the oud-lid's page ----------

interface Farewell { band: string; left: number; open: boolean; departure: number; recordings: { id: number; name: string; day: string; duration: number }[]; media: { id: number; name: string; kind: string; day: string }[] }

export async function showAfscheid() {
  document.title = 'Afscheid · Akkoord';
  const box = $('byeWrap');
  const [fr, rr, ar] = await Promise.all([api<Farewell>('GET', '/api/afscheid'), api<RestState>('GET', '/api/rust', undefined, true), api<Agreements>('GET', '/api/afspraken', undefined, true)]);
  const f = fr.ok ? fr.j : null, rest = rr.ok ? rr.j : null, agreed = ar.ok ? ar.j.current : null;
  const name = f?.band ?? app.me?.workspace.name ?? 'de band';
  box.innerHTML = `<akkoord-mascot follow></akkoord-mascot>
    <h2 id="byeTitle">Oud-lid van ${esc(name)}</h2>
    <p>Je hebt ${f?.left ? 'op ' + msDay(f.left) + ' ' : ''}afscheid genomen. Wat je deed, blijft op je naam staan. Van de band zie je nu niets meer${f?.open ? ', behalve je afscheidsmap' : ''}.</p>
    ${f?.departure ? `<p><a class="btn" href="${bp('/api/afscheid/takeaway')}" download>${icon('download')} Wat ik meenam downloaden</a></p>` : ''}
    ${f?.open ? `<section class="lnbye" id="byeMap"><h3>Afscheidsmap</h3>
      ${f.recordings.length ? `<ul class="lnlist">${f.recordings.map(r => `<li data-rec="${r.id}"><span><b>${esc(r.name || 'Opname')}</b> <span class="small">${esc(longDay(r.day))}</span></span>
        ${previewHtml(bp(`/api/recordings/${r.id}/audio`), r.name || 'Opname', 'Afscheidsmap', r.duration)}</li>`).join('')}</ul>` : '<p class="small">Geen eigen opnames.</p>'}
      ${f.media.length ? `<ul class="lnlist">${f.media.map(m => `<li><a href="${bp(`/api/media/${m.id}/file?v=o&dl=1`)}" download>${icon(m.kind === 'video' ? 'video' : 'image')} ${esc(m.name || 'Foto')}</a> <span class="small">${esc(longDay(m.day))}</span></li>`).join('')}</ul>` : ''}</section>`
      : '<p class="small">De band heeft geen afscheidsmap voor je opengelaten.</p>'}
    ${agreed ? `<details class="lnagree"><summary>Bandafspraken (versie ${agreed.version})</summary><pre class="lnbody">${esc(agreed.body)}</pre></details>` : ''}
    ${rest?.resting ? `<section class="lnbye" id="byeRest"><h3>De band rust</h3><p class="small">Wekken: ${rest.votes.length ? rest.votes.map(esc).join(', ') + ` (${rest.votes.length} van ${rest.need})` : `nog niemand (${rest.need} nodig)`}.</p>
      ${rest.can_vote ? `<div class="row"><button class="pri" id="byeWake"${rest.mine ? ' disabled' : ''}>${icon('play')} ${rest.mine ? 'Je wilt wekken' : 'Band wekken voor een reünie'}</button></div>` : ''}
      <div id="byeKroniek"></div></section>` : ''}
    <section class="lnbye" id="byeHome"><h3>Je thuis op deze server</h3>
      <p class="small">Ook zonder band blijven je Muzikantkaart, de invallerlijst, het Prikbord en je gesprekken van jou. Zo vind je een nieuwe band of val je ergens in.</p>
      <div class="row"><a class="btn pri" href="/ik/muzikantkaart" id="byeCard">${icon('user')} Mijn Muzikantkaart</a><a class="btn" href="/scene/prikbord">${icon('flag')} Prikbord</a><a class="btn" href="/scene/muzikanten">${icon('users')} Muzikanten</a><a class="btn" href="/overleg/inbox">${icon('chat')} Gesprekken</a></div></section>
    <p class="small">Je eigen instellingen en andere bands vind je onder <a href="/ik">Ik</a>.</p>`;
  if (rest?.resting) kroniekPane($('byeKroniek'));
  box.onclick = e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>('#byeWake'); if (b) wake(b, showAfscheid) };
}

/** Band → Leden context menu items for member m. */
export function memberLineupItems(m: { id: number; name: string; tier?: string; memoriam?: boolean }) {
  const mine = m.id === app.me?.id, lid = tier() === 'lid', playing = !m.tier || m.tier === 'lid' || m.tier === 'invaller';
  const out = [];
  if (playing && (mine || lid)) out.push({ label: mine ? 'Ik vertrek…' : `${m.name} vertrekt…`, icon: 'leave', hint: 'Overdracht: partijen achterlaten of meenemen, daarna oud-lid', run: () => startDeparture(m.id, m.name) });
  if (playing && lid) out.push({ label: 'Leerlijst maken…', icon: 'list', hint: 'De liedjes van het volgende optreden om te leren', run: () => nav(`/band/leden?voor=${m.id}#leerlijst`) });
  if (lid && !mine && m.tier !== 'wacht' && !m.memoriam) out.push({ label: 'In memoriam…', icon: 'heart', hint: 'Als iemand is overleden: twee leden zetten het', run: () => memoriamDialog(m) });
  return out;
}
