import { delen, shareButton } from './delen.ts';
import { bandReadonly } from './bandgate.ts';
import { listLine } from './delenpure.ts';
import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { t, locale } from './i18n.ts';
import { previewHtml } from './preview.ts';
// Band transitions (docs/UX.md §4q, DESIGN §10.2b; the server's lineup.go):
//   - Vertrek: "Lid vertrekt…" (Band → Leden); the leaver chooses per song
//     with ink: keep as a band part, give to the band layer, or take along;
//     finishing makes them oud-lid.
//   - Leerlijst (Band → Leden #leerlijst): a newcomer's songs for the next gig, each
//     with the predecessor's part, the reference take and the Reeks drill.
//     The songs land as a group in the member's one list on Oefenen and are
//     ticked off there (UX §4ap); here the member sees the count and a link.
//     The band sees "9 van 14 afgevinkt" only when shared. No scores
//     (PRACTICE §8.4).
//   - Bandregels (Band → Leden #afspraken): a versioned text the lids accept.
//   - Bandkroniek (Band → Profiel #kroniek): a timeline of what exists.
//   (The old URLs /band/leerlijst, /band/afspraken and /band/kroniek land there.)
//   - Rusten and Wekken (Bandinstellingen), the band export (zip).
//   - In memoriam (DESIGN §10.2d): a lid asks from a member's row in Leden,
//     another lid confirms under Leden (one is enough in a band with no
//     other lid); the person's own devices can undo it for 30 days.
//   - The oud-lid's page (/afscheid): the afscheidsmap, the afspraken and, of
//     a resting band, the Kroniek and Wekken.
import { formDialog, $, esc, api, app, toast, arm, inspector, closeInspector, nav, bp, emit, may, offTip } from './core.ts';
import { icon } from './icons.ts';
import { lidRule } from './quorum.ts';
import { instSelect, instValue, instStyle, wireInst, OTHER } from './instpick.ts';
import { sparkBars, monthName } from './minibars.ts';

export interface Departure { id: number; member: number; name: string; starter?: string; prev_tier: string; part: string; afscheid: boolean; done_at?: number;
  items: { song: number; title: string; strokes: number; choice: Choice }[] }
type Choice = 'keep' | 'give' | 'take';
interface LearnItem { item?: number; song: number; title: string; key?: string; done: boolean; part?: number; part_label?: string; reference?: number }
interface LearnList { id: number; member: number; name: string; made_by?: string; event?: number; event_day?: string; event_place?: string; share: boolean; total: number; done?: number; items?: LearnItem[] }
interface Agreement { id: number; version: number; body: string; by: string; at: number; accepted_at?: number; result: 'aangenomen' | 'open' | 'verworpen'; votes: { name: string; choice: 'ja' | 'nee' }[]; mine?: 'ja' | 'nee' }
interface Agreements { current: Agreement | null; draft: Agreement | null; latest: number; lids: number; versions: Agreement[] }
interface RestState { resting: boolean; since?: number; hidden: boolean; votes: string[]; need: number; mine: boolean; can_vote: boolean; blocked?: boolean; /** active lids (E95): the words say alleen at 1, allebei at 2 */ lids?: number }
interface Chron { day: string; kind: string; text: string; args?: string[] }

// Interpolate original values once. Names, titles and places can contain any punctuation.
function chronText(e: Chron): string {
  if (e.kind === 'first') return t('copy.chFirst');
  if (e.kind === 'rest') return t('copy.chRest');
  if (!e.args) return e.text;
  const [name, detail, number] = e.args;
  switch (e.kind) {
    case 'start': return t('copy.chStart', {name});
    case 'song': return t('copy.chSong', {name});
    case 'join': return t(detail === 'sub' ? 'copy.chSub' : 'copy.chJoin', {name});
    case 'leave': return t('copy.chLeave', {name}) + (detail ? ` (${detail})` : '');
    case 'gig': {
      let gig = number === '1' ? t('copy.chDebut') : t('agenda.gig');
      if (name) gig = t('copy.chPlace', {gig, place: name});
      return detail ? t('copy.chList', {gig, list: detail}) : gig;
    }
    case 'jubilee': return name === 'gig' ? t('copy.chN', {n: detail})
      : detail === '1' ? t('copy.chYear') : t('copy.chYears', {n: detail});
    case 'release': return t('copy.chOut', {name});
    case 'session': return name === '1' ? t('copy.chOne') : t('copy.chMany', {n: name});
    case 'afspraken': return t('copy.chRules', {n: name});
    case 'wake': return name ? t('copy.chBy', {name}) : t('copy.chWake');
    default: return e.text;
  }
}

const CHOICES: [Choice, string, string][] = uiTable(() => ([
  ['keep', uiText('uiAgenda.bewarenAlsPartij'), uiText('uiAgenda.blijftVoorDeBandZichtbaar')],
  ['give', uiText('uiAgenda.aanDeBandGeven'), uiText('uiAgenda.gaatNaarDeGedeeldeBandlaag')],
  ['take', uiText('mvp.carry'), uiText('uiAgenda.gaatMeeInJeDownload')],
]));
const longDay = (s: string) => new Date(s + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const msDay = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });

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

// ---------- Vertrek ----------

/** "Lid vertrekt…": open (or start) the Vertrek for member id. */
export async function startDeparture(member: number, name: string) {
  const r = await api<Departure>('POST', '/api/departures', { member });
  if (!r.ok) {
    toast(r.j?.last_lid ? (app.me?.band_lids === 1 ? uiText('small.leaveAlone') : uiText('uiAgenda.deBandHoudtMinstensEen'))
      : r.status === 400 ? `${name} ${uiText('uiAgenda.isGeenLidOfInvaller')}` : r.j?.done ? `${name} ${uiText('uiAgenda.heeftAlAfscheidGenomen')}` : uiText('uiAgenda.startenLukteNiet'), 6000, 'shake');
    return;
  }
  openDeparture(r.j.id);
}

/** The Vertrek panel (inspector): the leaver chooses; a lid finishes. */
export async function openDeparture(id: number) {
  const [r, ag] = await Promise.all([api<Departure>('GET', `/api/departures/${id}`), api<Agreements>('GET', '/api/afspraken')]);
  if (!r.ok) { toast(t('terms.departed')); return }
  const d = r.j, me = app.me?.id === d.member, lid = may('beheer');
  const b = inspector(me ? t('terms.leaveSelf') : t('terms.leaveMember', {name:d.name}));
  instStyle(); wireInst(b);
  const agreed = ag.ok && ag.j.current ? ag.j.current : null;
  b.innerHTML = `<div class="lnpanel" id="depPanel" data-dep="${d.id}">
    <p>${me ? uiText('uiAgenda.watJeInDeLiedjes')
      : `${esc(d.name)} ${uiText('uiAgenda.kiestPerLiedjeWatEr')}`}</p>
    <label class="small" for="depPart">${uiText('uiAgenda.partijOfInstrument')}</label>
    ${instSelect({ name: 'depPart', as: 'part', value: d.part, empty: uiText('uiAgenda.geen'), label: uiText('uiAgenda.partijOfInstrument') }).replace('<select ', `<select id="depPart"${me || lid ? '' : ' disabled'} `)}
    <p class="small">${uiText('uiAgenda.eenBewaardeLaagHeetDan')} ${esc(d.name)}${d.part ? ' (' + esc(d.part) + ')' : ''}”.</p>
    ${d.items.length ? `<ul class="depitems">${d.items.map(it => `<li data-song="${it.song}"><b>${esc(it.title)}</b> <span class="small">${it.strokes} ${it.strokes === 1 ? 'streek' : 'streken'}</span>
      <span class="seg" role="radiogroup" aria-label="${esc(it.title)}">${CHOICES.map(([c, l, hint]) =>
        `<button type="button" data-choice="${c}" role="radio" aria-checked="${it.choice === c}" class="${it.choice === c ? 'on' : ''}" data-tip="${esc(hint)}"${offTip(!me)}>${l}</button>`).join('')}</span></li>`).join('')}</ul>`
      : `<p class="small">${uiText('uiAgenda.geenInktInDeLiedjes')}</p>`}
    ${me ? `<div class="row"><a class="btn" id="depTake" href="${bp(`/api/departures/${d.id}/takeaway`)}" download>${icon('download')} ${uiText('uiAgenda.meenemenDownloaden')}</a></div>
      <p class="small">${uiText('uiAgenda.jeDownloadBevatJeInkt')}</p>
      <p class="small" id="depOwnNotes">${icon('lock')} ${esc(uiText('ownNotes.leaveTakes'))}</p>` : ''}
    <p class="small" id="depOwn">${me ? `${esc(t('own.after'))} <a href="/ik/opnames">${esc(t('ov.own'))}</a>` : esc(t('own.member'))}</p>
    ${lid ? `<label class="chk"><input type="checkbox" id="depAfscheid"${d.afscheid ? ' checked' : ''}> ${uiText('uiAgenda.afscheidsmapOpenlaten')} <span class="small">${esc(d.name)} ${uiText('uiAgenda.houdtToegangTotEigenOpnames')}</span></label>` : ''}
    <details class="lnagree"${agreed ? ' open' : ''}><summary>${t('bandset.rules')}</summary>${agreed ? `<pre class="lnbody">${esc(agreed.body)}</pre><p class="small">${uiText('firstday.version')} ${agreed.version}, aangenomen ${msDay(agreed.accepted_at!)}.</p>`
      : `<p class="small">${t('runband.none')} <a href="/band/leden#afspraken">${t('bandset.rules')}</a></p>`}</details>
    <div class="row"><button class="pri" data-dep="finish">${me ? uiText('uiAgenda.afscheidNemen') : t('terms.finish')}</button><button data-dep="cancel">${me ? uiText('firstsub.noAfterAll') : uiText('firstsub.cancel')}</button></div>
    <p class="small">${uiText('uiAgenda.daarnaIs')} ${me ? 'je' : esc(d.name)} oud-lid: ${me ? uiText('uiAgenda.jeZiet') : 'ziet'} ${uiText('uiAgenda.nietsMeerVanDeBand')} ${me ? 'je' : 'hij of zij'} ${uiText('uiAgenda.deedBlijftOpNaamStaan')}</p>
  </div>`;
  b.onclick = async e => {
    const target = e.target as HTMLElement;
    const c = target.closest<HTMLButtonElement>('[data-choice]');
    if (c && !c.disabled) {
      const song = +c.closest<HTMLElement>('[data-song]')!.dataset.song!;
      const r = await api<Departure>('PUT', `/api/departures/${d.id}/items/${song}`, { choice: c.dataset.choice });
      if (!r.ok) { toast(uiText('firstsub.pickFail'), 4000, 'shake'); return }
      for (const x of c.parentElement!.querySelectorAll<HTMLButtonElement>('[data-choice]')) { x.classList.toggle('on', x === c); x.setAttribute('aria-checked', String(x === c)) }
      return;
    }
    const a = target.closest<HTMLElement>('[data-dep]')?.dataset.dep;
    if (a === 'finish') arm(target.closest('button')!, me ? 'Echt afscheid nemen?' : t('terms.finishAsk'), async () => {
      const r = await api<Departure>('POST', `/api/departures/${d.id}/finish`, lid ? { afscheid: ($('depAfscheid') as HTMLInputElement | null)?.checked ?? d.afscheid } : undefined);
      if (!r.ok) { toast(r.j?.last_lid ? uiText('uiAgenda.deBandHoudtMinstensEen2') : r.j?.readonly ? uiText('uiAgenda.deBandIsAlleenLezen') : t('terms.finishFail'), 6000, 'shake'); return }
      closeInspector();
      toast(me ? t('terms.left') : t('terms.former', {name:d.name}), 6000, 'nod');
      emit('band');
      if (me) location.reload();
    });
    if (a === 'cancel') arm(target.closest('button')!, uiText('uiAgenda.echtAnnuleren'), async () => {
      const r = await api('DELETE', `/api/departures/${d.id}`);
      if (r.ok) { closeInspector(); toast(me ? uiText('uiAgenda.jeBlijftFijn') : `${d.name} blijft.`, 4000, 'nod'); emit('band') }
    });
  };
  b.onchange = async e => {
    const t = e.target as HTMLInputElement;
    // The part comes from the one list (instpick.ts); Andere… saves once typed.
    if ((t.id === 'depPart' && t.value !== OTHER) || t.matches('.instother')) {
      if (!(await api('PUT', `/api/departures/${d.id}`, { part: instValue($('depPart') as HTMLSelectElement, 'part') })).ok) toast(uiText('firstday.failedSave'))
    }
    if (t.id === 'depAfscheid') { if (!(await api('PUT', `/api/departures/${d.id}`, { afscheid: t.checked })).ok) toast(uiText('firstday.failedSave')) }
  };
  b.oninput = null; b.onsubmit = null;
}

/** Leden: open departures and, for a lid, In memoriam asks waiting for a
 *  second lid (the Leerlijsten have their own section below). */
export async function ledenExtras(box: HTMLElement) {
  const lid = may('beheer');
  const [dr, mr] = await Promise.all([api<Departure[]>('GET', '/api/departures', undefined, true), lid ? api<MemoriamAsk[]>('GET', '/api/memoriam', undefined, true) : null]);
  const deps = dr.ok ? dr.j : [], asks = mr?.ok ? mr.j.filter(x => !x.set_at) : [];
  const html = (deps.length ? `<h3>${t('terms.vertrek')}</h3><ul class="lnlist" id="depList">${deps.map(d => `<li><span><b>${esc(d.member === app.me?.id ? uiText('uiAgenda.jij') : d.name)}</b>
      <span class="small">${d.member === app.me?.id ? uiText('uiAgenda.vertrektKiesWatJeAchterlaat') : 'vertrekt'}${d.starter ? ` ${uiText('uiAgenda.gestartDoor')} ` + esc(d.starter) : ''}</span></span>
      <button class="sm" data-open-dep="${d.id}">${d.member === app.me?.id ? uiText('firstsub.pick') : uiText('set.open')}</button></li>`).join('')}</ul>` : '')
    + (asks.length ? `<h3>In memoriam</h3><ul class="lnlist" id="memList">${asks.map(x => { const mine = x.asked_by === app.me?.id; return `<li data-mem="${x.member}"><span><b>${esc(x.name)}</b>
      <span class="small">${mine ? uiText('uiAgenda.jeVroegHetWachtOp') : `${esc(x.asker || uiText('uiAgenda.eenLid'))} ${uiText('uiAgenda.vraagtHetEenTweedeLid')}`}</span></span>
      <span class="row">${mine ? '' : `<button class="sm pri" data-mem-ok="${x.member}">${uiText('agenda.confirm')}</button>`}<button class="sm" data-mem-no="${x.member}">${uiText('firstchannel.withdraw')}</button></span></li>` }).join('')}</ul>` : '');
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
  box.hidden = !html;
  box.onclick = e => {
    const t = e.target as HTMLElement;
    const o = t.closest<HTMLElement>('[data-open-dep]'); if (o) { openDeparture(+o.dataset.openDep!); return }
    const ok = t.closest<HTMLButtonElement>('[data-mem-ok]');
    if (ok) { const x = asks.find(a => a.member === +ok.dataset.memOk!); if (x) arm(ok, uiText('uiAgenda.echtBevestigen'), () => askMemoriam(x.member, x.name)); return }
    const no = t.closest<HTMLButtonElement>('[data-mem-no]');
    if (no) arm(no, uiText('uiAgenda.echtIntrekken'), async () => {
      const r = await api('DELETE', `/api/memoriam/${no.dataset.memNo}`);
      toast(r.ok ? uiText('request.withdrawn') : uiText('uiAgenda.intrekkenLukteNiet'), 4000, r.ok ? 'nod' : 'shake');
      delete box.dataset.html; ledenExtras(box);
    });
  };
}

// ---------- In memoriam ----------

interface MemoriamAsk { id: number; member: number; name: string; asked_by?: number; asker?: string; asked_at: number; set_at?: number; need: number }

/** Ask (or, as a second lid, confirm) In memoriam for member. */
async function askMemoriam(member: number, name: string) {
  const r = await api<{ set: boolean }>('POST', '/api/memoriam', { member });
  if (!r.ok) { toast(r.status === 409 ? `${name} ${uiText('uiAgenda.staatAlOpInMemoriam')}` : uiText('firstsub.failed'), 5000, 'shake'); return }
  toast(r.j.set ? `${name} ${uiText('uiAgenda.staatNuOpInMemoriam')}` : uiText('uiAgenda.gevraagdEenTweedeLidBevestigt'), 6000, 'nod');
  emit('band');
  const box = document.getElementById('lnExtras');
  if (box) { delete box.dataset.html; ledenExtras(box) }
}

/** The dialog before asking: what In memoriam does, and the way back. */
export function memoriamDialog(m: { id: number; name: string }) {
  const { dialog: d, show: showForm } = formDialog('ask');
  d.className = 'dlg'; d.id = 'memDlg'; d.setAttribute('aria-labelledby', 'memH');
  d.innerHTML = `<form method="dialog"><h2 id="memH">${icon('heart')}<span>${esc(m.name)} in memoriam</span></h2>
    <p>${uiText('uiAgenda.voorAls')} ${esc(m.name)} is overleden.</p>
    <ul class="small" style="margin:0;padding-left:18px">
      <li>${uiText('uiAgenda.deNaamOpnamesLiedjesBerichten')}</li>
      <li>${uiText('uiAgenda.deBandVraagt')} ${esc(m.name)} ${uiText('uiAgenda.nietsMeerGeenVragenUit')} ${esc(m.name)} ${uiText('uiAgenda.wordtOudLid')}</li>
      <li>${uiText('uiAgenda.eenTweedeLidBevestigtHet')}</li>
      <li>${uiText('uiAgenda.wasHetEenVergissingOp')} ${esc(m.name)} ${uiText('uiAgenda.verschijntEenMeldingEnDaar')}</li>
    </ul>
    <p class="small">${uiText('uiAgenda.willenNabestaandenHetAccountLaten')}</p>
    <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri" id="memGo">${uiText('uiAgenda.inMemoriamZetten')}</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  d.onclose = () => d.remove();
  f.onsubmit = e => { e.preventDefault(); end(); askMemoriam(m.id, m.name) };
  showForm();
}

// ---------- Leerlijst ----------

/** Leden #leerlijst: my list (if any), the band's lists, and for a lid the maker.
 *  The section stays out of sight (data-empty) with nothing to show or make. */
export async function leerlijstPane(box: HTMLElement, members: { id: number; name: string; tier?: string }[], pick = 0) {
  const [mr, lr] = await Promise.all([api<LearnList | null>('GET', '/api/leerlijst', undefined, true), api<LearnList[]>('GET', '/api/leerlijsten', undefined, true)]);
  const mine = mr.ok ? mr.j : null, lists = lr.ok ? lr.j : [];
  const players = members.filter(m => m.tier === 'lid' || m.tier === 'invaller' || !m.tier);
  const formers = members.filter(m => m.tier === 'oud-lid');
  // Leerlijst maken starts on whoever needs one: an invaller without a list, else anyone without one.
  if (!pick) {
    const without = players.filter(m => m.id !== app.me?.id && !lists.some(l => l.member === m.id));
    pick = (without.find(m => m.tier === 'invaller') ?? without[0])?.id ?? 0;
  }
  const done = mine?.items?.filter(i => i.done).length ?? 0;
  box.closest('section')?.toggleAttribute('data-empty', !mine && !lists.length && !may('beheer'));
  // My own list is ticked off in one place, Oefenen (UX §4ap): here only its count and the way there.
  box.innerHTML = (mine ? `<h4>${uiText('firstday.learn')}</h4>
      <p class="small">${mine.event_day ? `${uiText('copy.for')} ${esc(mine.event_place || uiText('uiAgenda.hetOptreden'))} ${uiText('uiLiedjes.op')} ${esc(longDay(mine.event_day))}` : uiText('uiAgenda.voorDeSetlijst')}${mine.made_by ? `${uiText('uiAgenda.gemaaktDoor')} ` + esc(mine.made_by) : ''}.</p>
      <p id="learnCount"><b>${done} ${uiText('uiAgenda.van')} ${mine.total} afgevinkt.</b> <span class="small">${uiText('uiAgenda.deLiedjesStaanBovenaanJe')}</span></p>
      <div class="row"><a class="btn sm pri" href="/oefenen?lijst=1#prLearnG" id="learnGo">${icon('list')} ${uiText('uiAgenda.naarMijnWerklijst')}</a></div>` : '')
    + `<h4>${uiText('uiAgenda.leerlijstenInDeBand')}</h4>${lists.length ? `<ul class="lnlist" id="learnOverview">${lists.map(l => `<li><span><b>${esc(l.name)}</b>
      <span class="small">${l.done !== undefined && (l.share || l.member === app.me?.id) ? t('firstday.done',{done:l.done,total:l.total}) : `${l.total} ${uiText('uiAgenda.liedjesDeeltDeVoortgangNiet')}`}</span></span>
      ${shareButton(`data-learn-share="${l.member}"`, 'sm lidonly')}<button class="sm lidonly" data-learn-rm="${l.member}" aria-label="${uiAttribute('uiAgenda.leerlijstVan')} ${esc(l.name)} weghalen">×</button></li>`).join('')}</ul>` : `<p class="small">${uiText('uiAgenda.nogGeenLeerlijsten')}</p>`}
    <form class="lidonly accountBox" id="learnMake"><b>${uiText('uiAgenda.leerlijstMaken')}</b>
      <p class="small">${uiText('uiAgenda.voorEenNieuwLidOf')}</p>
      <label class="small" for="learnWho">${uiText('copy.for')}</label><select id="learnWho">${players.filter(m => m.id !== app.me?.id || players.length === 1).map(m => `<option value="${m.id}"${m.id === pick ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      <label class="small" for="learnPred">${uiText('uiAgenda.partijenVan')}</label><select id="learnPred"><option value="0">${uiText('uiAgenda.wieErHetLaatstEen')}</option>${formers.map(m => `<option value="${m.id}">${esc(m.name)} (oud-lid)</option>`).join('')}</select>
      <div class="row"><button class="pri">${uiText('uiAgenda.leerlijstMaken')}</button></div></form>`;
  box.onsubmit = async e => {
    e.preventDefault();
    const who = +($('learnWho') as HTMLSelectElement).value, pred = +($('learnPred') as HTMLSelectElement).value;
    const r = await api<LearnList>('POST', '/api/leerlijsten', { member: who, predecessor: pred });
    if (!r.ok) { toast(r.j?.no_set ? uiText('uiAgenda.erIsNogGeenSetlijst') : uiText('uiAgenda.makenLukteNiet'), 6000, 'shake'); return }
    toast(`${uiText('uiAgenda.leerlijstVoor')} ${r.j.name}: ${r.j.total} liedjes.`, 4000, 'nod');
    leerlijstPane(box, members);
  };
  box.onclick = e => {
    // Naar de groepsapp (E11): whose leerlijst, how many songs, for which gig; the link opens the reader's own werklijst, where the leerlijst is the first group.
    const sh = (e.target as HTMLElement).closest<HTMLElement>('[data-learn-share]'), l = sh && lists.find(x => x.member === +sh.dataset.learnShare!);
    if (l) { void delen(listLine({ name: l.name, songs: l.total, day: l.event_day, place: l.event_place }), '/oefenen?lijst=1#prLearnG', `${t('bandset.learn')} · Akkoord`); return }
    const rm = (e.target as HTMLElement).closest<HTMLElement>('[data-learn-rm]');
    if (rm) arm(rm, 'Weg?', async () => { const r = await api('DELETE', `/api/leerlijsten/${rm.dataset.learnRm}`); if (r.ok || r.status === 404) leerlijstPane(box, members) }); // 404: already gone
  };
}

// ---------- Bandregels ----------

export async function afsprakenPane(box: HTMLElement) {
  const r = await api<Agreements>('GET', '/api/afspraken');
  if (!r.ok) { box.innerHTML = `<p class="small">${t('runband.unavailable')}</p>`; return }
  const a = r.j, lid = may('beheer');
  const votes = (x: Agreement) => x.votes.length ? x.votes.map(v => `${esc(v.name)}: ${v.choice}`).join(' · ') : uiText('uiAgenda.nogNiemand');
  const result = (x: Agreement) => x.result === 'aangenomen' ? 'aangenomen' : x.result === 'verworpen' ? 'verworpen' : uiText('uiAgenda.stemmenLoopt');
  // A band of one or a duo (E95): the rule in words that fit, from the lids now.
  const rule = lidRule(a.lids);
  box.innerHTML = `<p class="small" id="agRule" data-rule="${rule}">${rule === 'alone' ? uiText('small.agreeAlone') : rule === 'both' ? uiText('small.agreeBoth') : uiText('uiAgenda.afsprakenOverDeNaamOpnames')}</p>
    ${a.current ? `<section class="lnagree" id="agCurrent"><h4>${uiText('uiAgenda.geldtNuVersie')} ${a.current.version}</h4><pre class="lnbody">${esc(a.current.body)}</pre>
      <p class="small">${uiText('uiLiedjes.voorgesteldDoor')} ${esc(a.current.by)}, aangenomen ${msDay(a.current.accepted_at!)}.</p></section>` : `<p id="agNone">${uiText('uiAgenda.nogGeenAfsprakenDieGelden')}</p>`}
    ${a.draft ? `<section class="lnagree" id="agDraft"><h4>${uiText('firstday.version')} ${a.draft.version}: ${result(a.draft)}</h4><pre class="lnbody">${esc(a.draft.body)}</pre>
      <p class="small">${uiText('uiLiedjes.voorgesteldDoor')} ${esc(a.draft.by)}${uiText('uiAgenda.stemmen')} ${votes(a.draft)} ${uiText('uiAgenda.van2')} ${a.lids} ${a.lids === 1 ? 'lid' : 'leden'}).</p>
      ${lid && a.draft.result === 'open' ? `<div class="row"><button data-agvote="ja" class="${a.draft.mine === 'ja' ? 'on' : ''}">${icon('check')} ${uiText('firstday.yes')}</button><button data-agvote="nee" class="${a.draft.mine === 'nee' ? 'on' : ''}">${icon('x')} ${uiText('firstday.no')}</button></div>` : ''}</section>` : ''}
    <form class="lidonly accountBox" id="agEdit"><b>${a.latest ? uiText('uiAgenda.nieuweVersieVoorstellen') : t('runband.create')}</b>
      <textarea id="agBody" rows="14" maxlength="20000">${esc((a.draft ?? a.current)?.body ?? AGREEMENT_TEMPLATE)}</textarea>
      <div class="row"><button class="pri">${uiText('search.proposeHead')}</button></div></form>
    ${a.versions.length > 1 ? `<details><summary>${uiText('uiAgenda.eerdereVersies')}</summary><ul class="lnlist">${a.versions.map(v => `<li><span>${uiText('firstday.version')} ${v.version} <span class="small">${esc(v.by)} · ${msDay(v.at)}${v.accepted_at ? ' · aangenomen' : ''}</span></span></li>`).join('')}</ul></details>` : ''}`;
  box.onclick = async e => {
    const v = (e.target as HTMLElement).closest<HTMLElement>('[data-agvote]');
    if (!v || !a.draft) return;
    const r = await api('POST', `/api/afspraken/${a.draft.id}/vote`, { choice: v.dataset.agvote });
    if (!r.ok) toast(uiText('firstday.voteFail'), 4000, 'shake');
    else if (r.j?.current?.version === a.draft.version) toast(`${uiText('firstday.version')} ${a.draft.version} is aangenomen.`, 4000, 'nod');
    afsprakenPane(box);
  };
  box.onsubmit = async e => {
    e.preventDefault();
    const r = await api('PUT', '/api/afspraken', { base: a.latest, body: ($('agBody') as HTMLTextAreaElement).value });
    if (r.status === 409) { toast(uiText('uiAgenda.iemandAndersSteldeNetEen'), 7000, 'shake'); const keep = ($('agBody') as HTMLTextAreaElement).value; await afsprakenPane(box); ($('agBody') as HTMLTextAreaElement).value = keep; return }
    if (!r.ok) { toast(uiText('uiAgenda.voorstellenLukteNiet'), 4000, 'shake'); return }
    toast(r.j?.current?.version === r.j?.latest ? 'Aangenomen.' : uiText('uiAgenda.voorgesteldDeAndereLedenStemmen'), 4000, 'nod');
    afsprakenPane(box);
  };
  box.onchange = null;
}

// ---------- Bandkroniek ----------

const CHRON_ICON: Record<string, string> = { start: 'star', first: 'people', song: 'note', join: 'user', leave: 'leave', gig: 'mic', release: 'share', jubilee: 'heart', session: 'rec', afspraken: 'check', rest: 'pause', wake: 'play' };
/** Milestones (U56): the start, the first rehearsal, gigs, new members, releases and jubilea. Never a number per person. */
const MILESTONE = new Set(['start', 'first', 'gig', 'join', 'release', 'jubilee']);
interface ChronMonth { month: string; gigs: number; sessions: number }
const shortDay = (s: string) => new Date(s + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short' });

/** Two sparklines for the band as a whole: gigs and rehearsals per month, the last twelve months. */
function kronSpark(ms: ChronMonth[]) {
  if (!ms.length) return '';
  const range = `${monthName(ms[0].month)} ${ms[0].month.slice(0, 4)} – ${monthName(ms[ms.length - 1].month)} ${ms[ms.length - 1].month.slice(0, 4)}`;
  const one = (label: string, one: string, many: string, vs: number[]) => {
    const n = vs.reduce((a, b) => a + b, 0);
    return `<figure class="kspark"><figcaption><b>${n}</b> <span class="small">${n === 1 ? one : many}</span></figcaption>${sparkBars(ms.map(m => m.month), vs, label)}</figure>`;
  };
  return `<div class="ksparks" aria-label="${uiAttribute('uiAgenda.deBandPerMaand')}">${one(uiText('firstday.gigs'), t('copy.gigOne'), t('copy.gigMany'), ms.map(m => m.gigs))}${one(t('uiOpnames.repetities'), t('copy.rehOne'), t('copy.rehMany'), ms.map(m => m.sessions))}
    <p class="small">${range} ${uiText('uiAgenda.voorDeBandSamen')}</p></div>`;
}

/** The Kroniek as a timeline per year, oldest first: milestones on the line
 *  with their icon, the rest as quiet lines between. With limit, only the
 *  latest entries and an "Alles tonen" button (#kronAll; the page that shows
 *  it handles the click). */
export async function kroniekPane(box: HTMLElement, limit = 0) {
  kronCss();
  const r = await api<{ band: string; entries: Chron[]; months?: ChronMonth[]; resting: boolean }>('GET', '/api/kroniek');
  if (!r.ok) { box.innerHTML = `<p class="small">${uiText('uiAgenda.deKroniekIsNuNiet')}</p>`; return }
  const all = r.j.entries, shown = limit && all.length > limit ? all.slice(-limit) : all;
  const years = new Map<string, Chron[]>();
  for (const e of shown) { const y = e.day.slice(0, 4); years.set(y, [...(years.get(y) ?? []), e]) }
  const item = (e: Chron) => {
    const big = MILESTONE.has(e.kind);
    return `<li data-kind="${esc(e.kind)}"${big ? ' data-milestone' : ''}><span class="kdot">${big ? icon(CHRON_ICON[e.kind] ?? 'flag') : ''}</span>
      <span class="ktext"><time class="small" datetime="${esc(e.day)}">${esc(shortDay(e.day))}</time> ${big ? `<b>${esc(chronText(e))}</b>` : esc(chronText(e))}</span></li>`;
  };
  box.innerHTML = `${kronSpark(r.j.months ?? [])}
    <p class="small">${t('publish.timeline')}</p>
    ${shown.length < all.length ? `<p class="small">${uiText('uiAgenda.deLaatste')} ${shown.length} ${uiText('uiAgenda.van')} ${all.length}.</p>` : ''}
    ${all.length ? `<div class="ktimeline">${[...years].map(([y, es]) => `<section class="kyear" aria-label="${esc(y)}"><h4>${esc(y)}</h4><ol class="kroniek">${es.map(item).join('')}</ol></section>`).join('')}</div>`
      : `<p>${uiText('uiAgenda.nogNietsTeVertellen')}</p>`}
    ${shown.length < all.length ? `<div class="row"><button class="sm" id="kronAll">${uiText('uiAgenda.allesTonen')}${all.length})</button></div>` : ''}`;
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
  const s = r.j, lid = may('beheer'), rule = lidRule(s.lids ?? 0);
  const votes = s.votes.length ? `${s.votes.map(esc).join(', ')} (${s.votes.length} ${uiText('uiAgenda.van')} ${s.need} ${uiText('copy.required')})` : `${uiText('uiAgenda.nogNiemand2')}${s.need} ${uiText('copy.required')})`;
  // Alles downloaden is Exporteren, just above (band.ts; one band export, lid only).
  box.innerHTML = `<h3>${s.resting ? uiText('copy.resting') : uiText('bandset.rest')}</h3>
    ${s.resting ? `<p id="rustState">${uiText('uiAgenda.sinds')} ${s.since ? msDay(s.since) : 'kort'} ${uiText('uiAgenda.rustDeBandAllesIs')} <a href="/band#kroniek">${uiText('uiAgenda.bandkroniek')}</a> ${uiText('uiAgenda.enExporterenLedenWerkt')}</p>
      ${lid ? `<label class="chk"><input type="checkbox" id="rustListed"${s.hidden ? '' : ' checked'}> ${uiText('uiAgenda.zichtbaarBlijvenInDeBandgids')}</label>` : ''}
      <p class="small">${uiText('uiAgenda.wekken')} ${votes}${uiText('uiAgenda.tweeLedenVanToenOf')}</p>
      ${s.can_vote ? `<div class="row"><button class="pri" id="wakeBtn"${s.mine ? ' disabled' : ''}>${icon('play')} ${s.mine ? uiText('uiAgenda.jeWiltWekken') : uiText('uiAgenda.bandWekken')}</button></div>` : ''}`
    : `<p class="small" id="rustRule" data-rule="${rule}">${rule === 'alone' ? uiText('small.restAlone') : rule === 'both' ? uiText('small.restBoth') : uiText('uiAgenda.stoptDeBandDanWordt')}</p>
      ${s.blocked ? `<p class="small">${uiText('uiAgenda.deBandIsNuAl')}</p>` : `${rule === 'alone' ? '' : `<p class="small" id="rustVotes">${uiText('uiAgenda.willenRusten')} ${votes}.</p>`}
      ${lid ? `<div class="row"><button id="restBtn">${icon('pause')} ${s.mine ? uiText('uiAgenda.stemIntrekken') : rule === 'alone' ? uiText('small.restAloneBtn') : uiText('uiAgenda.ikWilDeBandLaten')}</button></div>` : ''}`}`}`;
  box.onclick = e => {
    const t = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!t) return;
    if (t.id === 'restBtn') {
      if (s.mine) { api('DELETE', '/api/rust/vote').then(() => rustPane(box)); return }
      arm(t, s.votes.length + 1 >= s.need ? uiText('uiAgenda.echtLatenRusten') : uiText('uiAgenda.echtStemmen'), async () => {
        const r = await api<{ changed: boolean }>('POST', '/api/rust/vote');
        if (!r.ok) { toast(uiText('firstday.voteFail'), 4000, 'shake'); return }
        if (r.j.changed) { toast(uiText('uiAgenda.deBandRustNuAlles'), 6000, 'nod'); location.reload(); return }
        rustPane(box);
      });
    }
    if (t.id === 'wakeBtn') wake(t, () => rustPane(box));
  };
  box.onchange = async e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'rustListed' && !(await api('PUT', '/api/rust/directory', { listed: t.checked })).ok) { t.checked = !t.checked; toast(uiText('firstday.failedSave')) }
  };
}

function wake(btn: HTMLButtonElement, again: () => void) {
  arm(btn, 'Echt wekken?', async () => {
    const r = await api<{ changed: boolean; state: RestState }>('POST', '/api/rust/wake');
    if (!r.ok) { toast(uiText('uiAgenda.wekkenLukteNiet'), 4000, 'shake'); return }
    if (r.j.changed) { toast(uiText('uiBand.bandWakker'), 6000, 'nod'); setTimeout(() => location.reload(), 600); return }
    toast(uiText('uiAgenda.jeStemTeltNogEen'), 6000, 'nod');
    again();
  });
}

// ---------- the oud-lid's page ----------

interface Farewell { band: string; left: number; open: boolean; departure: number; recordings: { id: number; name: string; day: string; duration: number }[]; media: { id: number; name: string; kind: string; day: string }[] }

export async function showAfscheid() {
  document.title = 'Afscheid · Akkoord';
  const box = $('byeWrap');
  const [fr, rr, ar, nr] = await Promise.all([api<Farewell>('GET', '/api/afscheid'), api<RestState>('GET', '/api/rust', undefined, true), api<Agreements>('GET', '/api/afspraken', undefined, true),
    api<unknown[]>('GET', '/api/me/aantekeningen', undefined, true)]);
  // Own notes this or another membership handed over (E93): one tap to them.
  const notes = nr.ok && nr.j.length > 0;
  const f = fr.ok ? fr.j : null, rest = rr.ok ? rr.j : null, agreed = ar.ok ? ar.j.current : null;
  const name = f?.band ?? app.me?.workspace.name ?? uiText('firstday.theBand');
  box.innerHTML = `<akkoord-mascot follow></akkoord-mascot>
    <h2 id="byeTitle">${uiText('uiAgenda.oudLidVan')} ${esc(name)}</h2>
    <p>${esc(f?.left ? uiText('lineupBye.leftOn', { day: msDay(f.left), except: f?.open ? uiText('uiAgenda.behalveJeAfscheidsmap') : '' }) : uiText('lineupBye.left', { except: f?.open ? uiText('uiAgenda.behalveJeAfscheidsmap') : '' }))}</p>
    <p class="row"><a class="btn" id="byeOwn" href="/ik/opnames">${icon('mic')} ${esc(t('ov.own'))}</a>${notes ? `<a class="btn" id="byeNotes" href="/ik/aantekeningen">${icon('pencil')} ${esc(t('keptNotes.title'))}</a>` : ''}</p>
    ${f?.departure ? `<p><a class="btn" href="${bp('/api/afscheid/takeaway')}" download>${icon('download')} ${uiText('uiAgenda.watIkMeenamDownloaden')}</a></p>` : ''}
    ${f?.open ? `<section class="lnbye" id="byeMap"><h3>${uiText('uiAgenda.afscheidsmap')}</h3>
      ${f.recordings.length ? `<ul class="lnlist">${f.recordings.map(r => `<li data-rec="${r.id}"><span><b>${esc(r.name || uiText('firstcard.recording'))}</b> <span class="small">${esc(longDay(r.day))}</span></span>
        ${previewHtml(bp(`/api/recordings/${r.id}/audio`), r.name || uiText('firstcard.recording'), uiText('uiAgenda.afscheidsmap'), r.duration)}</li>`).join('')}</ul>` : `<p class="small">${uiText('uiAgenda.geenEigenOpnames')}</p>`}
      ${f.media.length ? `<ul class="lnlist">${f.media.map(m => `<li><a href="${bp(`/api/media/${m.id}/file?v=o&dl=1`)}" download>${icon(m.kind === 'video' ? 'video' : 'image')} ${esc(m.name || uiText('set.photo'))}</a> <span class="small">${esc(longDay(m.day))}</span></li>`).join('')}</ul>` : ''}</section>`
      : `<p class="small">${uiText('uiAgenda.deBandHeeftGeenAfscheidsmap')}</p>`}
    ${agreed ? `<details class="lnagree"><summary>${t('runband.version',{n:agreed.version})}</summary><pre class="lnbody">${esc(agreed.body)}</pre></details>` : ''}
    ${rest?.resting ? `<section class="lnbye" id="byeRest"><h3>${uiText('copy.resting')}</h3><p class="small">${uiText('uiAgenda.wekken')} ${rest.votes.length ? rest.votes.map(esc).join(', ') + ` (${rest.votes.length} ${uiText('uiAgenda.van')} ${rest.need})` : `${uiText('uiAgenda.nogNiemand2')}${rest.need} ${uiText('copy.required')})`}.</p>
      ${rest.can_vote ? `<div class="row"><button class="pri" id="byeWake"${rest.mine ? ' disabled' : ''}>${icon('play')} ${rest.mine ? uiText('uiAgenda.jeWiltWekken') : uiText('uiAgenda.bandWekkenVoorEenReunie')}</button></div>` : ''}
      <div id="byeKroniek"></div></section>` : ''}
    <section class="lnbye" id="byeHome"><h3>${uiText('uiAgenda.jeThuisOpDezeServer')}</h3>
      <p class="small">${uiText('uiAgenda.ookZonderBandBlijvenJe')}</p>
      <div class="row"><a class="btn pri" href="/ik/muzikantkaart" id="byeCard">${icon('user')} ${uiText('firstcard.mine')}</a><a class="btn" href="/scene/prikbord">${icon('flag')} ${uiText('landing.ss2H')}</a><a class="btn" href="/scene/muzikanten">${icon('users')} ${uiText('venue.people')}</a><a class="btn" href="/overleg/inbox">${icon('chat')} ${t('talk.inbox')}</a></div></section>
    <p class="small">${uiText('uiAgenda.jeEigenInstellingenEnAndere')} <a href="/ik">${uiText('rail.ik')}</a>.</p>`;
  if (rest?.resting) kroniekPane($('byeKroniek'));
  box.onclick = e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>('#byeWake'); if (b) wake(b, showAfscheid) };
}

/** Band → Leden context menu items for member m. */
export function memberLineupItems(m: { id: number; name: string; tier?: string; memoriam?: boolean }) {
  const mine = m.id === app.me?.id, lid = may('beheer'), playing = !m.tier || m.tier === 'lid' || m.tier === 'invaller';
  const out = [];
  if (bandReadonly()) return out; // read-only band (S47): departures and memoriam are refused
  if (playing && (mine || lid)) out.push({ label: (mine ? t('terms.leaveSelf') : t('terms.leaveMember', {name:m.name})) + '…', icon: 'leave', hint: t('terms.leaveHint'), run: () => startDeparture(m.id, m.name) });
  if (playing && lid) out.push({ label: uiText('uiAgenda.leerlijstMaken2'), icon: 'list', hint: uiText('uiAgenda.deLiedjesVanHetVolgende'), run: () => nav(`/band/leden?voor=${m.id}#leerlijst`) });
  if (lid && !mine && m.tier !== 'wacht' && !m.memoriam) out.push({ label: uiText('uiAgenda.inMemoriam'), icon: 'heart', hint: uiText('uiAgenda.alsIemandIsOverledenTwee'), run: () => memoriamDialog(m) });
  return out;
}
