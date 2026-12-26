import { formDialog, api, esc, copy, toast, modal, menu, app, settings, setSetting, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { locale, t, tn } from './i18n.ts';
import { isoLocal, nextAnswer, type Answer, type Part } from './quorum.ts';
import { roundText, roundResult, roundDateLine, shortDay, personalText, plainText, againText } from './delenpure.ts';
import { prikDates, roundTitle, ranking, answeredRows, addDays, stillMissing, rankDates, tallyOf, countsSaid, type PrikFilter, type Tally } from './prikpure.ts';
import { qrSvg } from './qr.ts';
// Datum prikken with one group link (G18, UX §4bb). The share form: a few
// optional filters over the planner's own answers (a date range, day parts,
// at least X can, these roles can) leave the subset of dates that goes into
// the text for the group app and onto the link page; a tap leaves a date
// out. Nothing drops out by itself (leader, 23 Dec 2026). The deadline is
// optional, without a default; start time and place are asked at Kiezen,
// where the appointment is made (S43). The round card on the planner: the
// count, the grid (the planner's statuses and cycle, filled in for anyone,
// marked door …), Delen, Kiezen, and only with a deadline Verlengen and
// Stoppen. The link page itself is server-rendered (prik.go); this module
// never shapes what it shows.

interface ROption { id: number; day: string; part: Part; letter: string }
interface RCell { member: number; option: number; answer: Answer; by?: number; by_name?: string; weekly?: boolean }
export interface Round {
  id: number; kind: string; title: string; start?: string; place?: string; deadline: string; state: string; closed: boolean;
  options: ROption[]; members: { id: number; name: string }[]; cells: RCell[]; link: string;
}
interface PMember { id: number; name: string; roles: string[]; all_roles?: string[]; tier?: string }
interface PlanData { members: PMember[]; availability: { member: number; day: string; part: Part; answer: Answer }[]; events: { day: string; part: Part; kind: string; state: string; start?: string; place?: string }[] }

let rounds: Round[] = [];
let refreshPlanner: () => void = () => {};
/** The planner's filter in view (G24): Opnieuw delen starts from it (G19). */
type StartFilter = { min: number; roles: string[]; parts: Part[] };
let plannerFilter: () => StartFilter | undefined = () => undefined;

const today = () => isoLocal(new Date());
const partWord = (p: string) => (p === 'middag' ? t('agenda.afternoon') : t('agenda.evening')).toLowerCase();
const answerWord = (a?: Answer) => a === 'kan' ? t('agenda.can') : a === 'misschien' ? t('agenda.maybe') : a === 'niet' ? t('agenda.cannot') : t('firstday.openAns');
const MARK: Record<string, string> = { kan: icon('check'), misschien: icon('maybe'), niet: icon('x') };
const linkUrl = (r: Round) => location.origin + r.link;
/** M77: "4 kan · 1 misschien · 2 nog niet", the same words in every list of candidate dates. */
const countsLine = (x: Tally) => countsSaid(x).map(([k, v]) => t(k, v)).join(' · ');
/** Candidate dates by most can (default) or by date; one setting with the planner's list. */
const byMostCan = () => settings.planSort !== 'date';
const sortSwitch = () => `<div class="seg prsort" role="group" aria-label="${esc(t('plf.sort'))}">${(['most', 'date'] as const).map(k => `<button type="button" data-psort="${k}" aria-pressed="${byMostCan() === (k === 'most')}">${esc(t(k === 'most' ? 'plf.sortMost' : 'plf.sortDate'))}</button>`).join('')}</div>`;
const pressSort = (host: HTMLElement) => host.querySelectorAll<HTMLButtonElement>('[data-psort]').forEach(b => b.setAttribute('aria-pressed', String(byMostCan() === (b.dataset.psort === 'most'))));

const CSS = `
.prikcard{border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin:8px 0;background:var(--card,var(--bg))}
.prikcard .row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.prikcard h3{font-size:16px;margin:0;flex:1 1 auto}
.prikcard .acts{margin-top:6px}.prikcard ol{margin:6px 0 0;padding-left:20px;font-size:14px}
.prikform form{grid-template-columns:minmax(0,1fr)}.prikform .two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.prikform .chips{display:flex;flex-wrap:wrap;gap:6px}.prikform .chips button{min-height:44px;padding:4px 12px}
.prikform .chips button[aria-pressed=true]{background:var(--action);border-color:var(--action);color:#fff}
.prikform .step{display:flex;align-items:center;gap:6px}.prikform .step button{min-width:44px;min-height:44px}.prikform .step output{min-width:5ch;text-align:center;font-weight:600}
.prikform .dates{list-style:none;margin:0;padding:0;max-height:38dvh;min-height:min(176px,38dvh);flex:none;overflow:auto;border-top:1px solid var(--line)}
.prikform .dates button{width:100%;text-align:left;min-height:44px;border:0;border-bottom:1px solid var(--line);border-radius:0;background:none;display:flex;gap:8px;align-items:center}
.prikform .dates button{color:var(--ink)}.prikform .dates button[aria-pressed=false]{text-decoration:line-through;color:var(--mut)}.prikform .opt{display:flex;gap:10px;align-items:center;min-height:48px;border-bottom:1px solid var(--line)}.prikform .opt input{width:22px;height:22px;min-height:0;flex:none}.prikform .dates b{min-width:1.6em}
.prikform input{min-height:44px}.prikform .opt+.two{margin-top:8px}.prikform .dlga{position:sticky;bottom:0;background:var(--bg);padding-block:4px}
.prikform pre{white-space:pre-wrap;font:inherit;background:var(--card,transparent);border:1px solid var(--line);border-radius:12px;padding:10px;user-select:all}
.prikform .dates.again{min-height:0}.prikform .dates button>span{display:flex;flex-direction:column;align-items:flex-start;min-width:0}.prikform .dates .small{white-space:normal}
.prikform .cnthead{display:flex;align-items:center;justify-content:space-between;gap:6px 10px;flex-wrap:wrap;margin:6px 0 2px}.prikform .cnthead h3{margin:0;font-size:16px}.prikform .prsort button{min-height:44px;padding:0 10px;white-space:nowrap}
.prikgrid .wrap{overflow-x:auto}.prikgrid table{border-collapse:separate;border-spacing:4px;min-width:100%}
.prikgrid th{font-size:13px;font-weight:600;text-align:center;line-height:1.2}.prikgrid th .l{display:block;color:var(--accent-text);font-size:15px}
.prikgrid .n{position:sticky;left:0;background:var(--bg);text-align:left;min-width:84px;z-index:1}
.prikgrid .cell{width:100%;min-width:54px;min-height:50px;border-radius:12px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;padding:2px}
.prikgrid .cell .s{white-space:normal;overflow-wrap:normal;font-size:11px;line-height:1.15;color:var(--mut);max-width:78px;overflow:hidden;text-align:center;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.prikgrid .cell svg{width:22px;height:22px}.prikgrid .cell.a-kan{color:var(--ok);background:color-mix(in srgb,#2f9e44 9%,var(--card));border-color:color-mix(in srgb,#2f9e44 45%,var(--line))}.prikgrid .cell.a-misschien{color:var(--maybe);background:color-mix(in srgb,#e8a400 10%,var(--card));border-color:color-mix(in srgb,#e8a400 45%,var(--line))}.prikgrid .cell.a-niet{color:var(--accent-text);background:color-mix(in srgb,#c0392b 9%,var(--card));border-color:color-mix(in srgb,#c0392b 45%,var(--line))}.prikgrid td.n{vertical-align:middle}
.prikqr{display:flex;justify-content:center;margin:4px 0}.prikqr svg{width:min(100%,62dvh,440px);height:auto;border-radius:10px}
.afprik h3{display:flex;gap:6px;align-items:center;margin:0 0 4px}.afprik p{margin:0}.afprik [data-round]+[data-round]{margin-top:12px}.afprik button{min-height:44px;margin-top:6px}
.prikgrid tr.me .n{box-shadow:inset 3px 0 0 var(--action);padding-left:6px}.prikgrid .rank{font-size:14px;padding-left:20px}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

// ---------- rounds on the planner ----------

export async function loadRounds() {
  const r = await api<Round[]>('GET', '/api/planner/rounds', undefined, true);
  rounds = r.ok && Array.isArray(r.j) ? r.j : [];
}

/** The round cards on top of the planner (nothing when there is no round). */
export function roundsHtml() {
  style();
  return rounds.map(r => {
    const n = answeredRows(r.members, r.cells);
    const top = ranking(r.options, r.cells, r.members.length).slice(0, 3);
    // Opnieuw delen (G19): while the round is open and someone has an empty row.
    const again = !r.closed && stillMissing(r.members, r.cells, r.options.map(o => o.id)).length > 0;
    return `<section class="prikcard" data-round="${r.id}" aria-label="${esc(t('prik.title'))}">
      <div class="row"><h3>${icon('calendar')} ${esc(r.title)}</h3><span class="small">${esc(t('prik.count', { n, of: r.members.length }))}${r.deadline ? ` · ${esc(t('prik.before', { day: shortDay(r.deadline) }))}` : ''}</span></div>
      ${r.closed ? `<p class="small">${esc(t(r.deadline ? 'prik.closedApp' : 'prik.closedDates'))}</p>` : ''}
      ${r.closed && top.length ? `<ol>${top.map(o => `<li>${esc(roundDateLine(o))}: ${esc(countsLine(o))}</li>`).join('')}</ol>` : ''}
      <div class="row acts">${r.closed ? `<button class="sm pri" data-prik="choose">${icon('check')} ${esc(t('prik.choose'))}</button>` : `<button class="sm pri" data-prik="grid">${icon('people')} ${esc(t('prik.fill'))}</button>`}
        ${again ? `<button class="sm" data-prik="again" data-tip="${esc(t('prik.againTip'))}">${esc(t('prik.again'))}</button>` : ''}
        <button class="sm" data-prik="share">${icon('share')} ${esc(t('delen.label'))}</button>
        <button class="sm" data-prik="more" aria-label="${esc(t('prik.more'))}">${icon('dots')}</button></div></section>`;
  }).join('');
}

/** One listener on the planner head for every round card. */
export function bindRounds(host: HTMLElement, refresh: () => void, filter?: () => StartFilter | undefined) {
  refreshPlanner = refresh;
  if (filter) plannerFilter = filter;
  host.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-prik]');
    const id = Number(b?.closest<HTMLElement>('[data-round]')?.dataset.round);
    const r = rounds.find(x => x.id === id);
    if (!b || !r) return;
    const a = b.dataset.prik;
    if (a === 'grid') void openGrid(r.id);
    if (a === 'share') openShare(r);
    if (a === 'again') void openAgain(r, plannerFilter());
    if (a === 'choose') void openChoose(r);
    if (a === 'more') menu(b, moreItems(r), t('prik.more'), 'end', { sheet: true });
  });
}

/** Verlengen and Stoppen exist only because of a deadline (S43): a round
 *  without one ends at Kiezen, or by itself once its dates passed. */
function moreItems(r: Round): CtxItem[] {
  return [
    { label: t('prik.fill'), icon: 'people', run: () => void openGrid(r.id) },
    { label: t('prik.choose'), icon: 'check', run: () => void openChoose(r) },
    ...(r.deadline ? [
      { label: t('prik.extend'), icon: 'calendar', run: () => void extend(r) },
      { label: t('prik.stop'), icon: 'x', danger: true, run: () => void stop(r) },
    ] : []),
  ];
}

async function reload() { await loadRounds(); refreshPlanner() }

async function extend(r: Round) {
  const v = await modal({ title: t('prik.extend'), icon: 'calendar', field: { label: t('prik.deadline'), type: 'date', value: addDays(r.deadline < today() ? today() : r.deadline, 3), min: undefined }, ok: t('prik.extendOk') });
  if (typeof v !== 'string' || !v) return;
  const res = await api('POST', `/api/planner/rounds/${r.id}/extend`, { deadline: v });
  if (!res.ok) { toast(t('prik.failed')); return }
  toast(t('prik.extended', { day: shortDay(v) }), 4000, 'nod');
  await reload();
}

async function stop(r: Round) {
  const ok = await modal({ title: t('prik.stop'), icon: 'x', note: esc(t('prik.stopNote')), ok: t('prik.stopOk') });
  if (ok !== true) return;
  const res = await api('POST', `/api/planner/rounds/${r.id}/stop`);
  if (!res.ok) { toast(t('prik.failed')); return }
  await reload();
}

/** The share sheet when the browser has one (local, rule 5), else the clipboard, else the text to copy by hand. */
async function shareText(text: string, title: string) {
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ title: `${title} · Akkoord`, text }); return }
    catch (e) { if ((e as DOMException)?.name === 'AbortError') return }
  }
  if (await copy(text)) { toast(t('delen.copied'), 5000, 'nod'); return }
  await modal({ title: t('delen.copyTitle'), icon: 'share', note: `<span class="selectall" style="white-space:pre-wrap">${esc(text)}</span>`, ok: t('delen.done') });
}

// ---------- the QR at the rehearsal (G21) ----------

/** The round's group link as a QR, drawn here (qr.ts, rule 5: no service).
 *  The group link, never a personal one: one code for the whole room. */
function qrBlock(r: Round) {
  let svg = '';
  try { svg = qrSvg(linkUrl(r), 440) } catch { return '' }
  return `<div class="prikqr" data-url="${esc(linkUrl(r))}" role="img" aria-label="${esc(t('prik.qrLabel', { title: r.title }))}">${svg}</div>`;
}

/** The QR held up in the room: the title, the code, one line, Klaar. */
export function openQr(r: Round) {
  style();
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg prikform';
  d.setAttribute('aria-labelledby', 'prikQrTitle');
  d.innerHTML = `<form><h2 id="prikQrTitle">${esc(r.title)}</h2>${qrBlock(r)}<p class="small">${esc(t('prik.qrScan'))}</p>
    <div class="dlga"><button type="button" class="pri" data-close>${esc(t('delen.done'))}</button></div></form>`;
  document.body.append(d);
  show({});
  d.querySelector<HTMLElement>('[data-close]')?.focus();
  const close = () => { d.close(); d.remove(); void reload() };
  d.querySelector('[data-close]')!.addEventListener('click', close);
  d.querySelector('form')!.addEventListener('submit', e => { e.preventDefault(); close() });
}

/** Tonight's rehearsal page (De dag): an open round, with QR-code tonen.
 *  Nothing when no round is open, the band is read-only or rounds are not
 *  readable for this person. */
export async function rehearsalRound(el: HTMLElement) {
  el.hidden = true;
  if (app.me?.band_status?.state === 'readonly') return;
  await loadRounds();
  const open = rounds.filter(r => !r.closed && r.link);
  if (!el.isConnected || !open.length) return;
  style();
  el.id = 'afPrik';
  el.classList.add('afprik');
  el.innerHTML = open.map(r => `<div data-round="${r.id}"><h3>${icon('calendar')} ${esc(r.title)}</h3>
    <p class="small">${esc(t('prik.count', { n: answeredRows(r.members, r.cells), of: r.members.length }))} · ${esc(t('prik.qrNow'))}</p>
    <button type="button" class="sm pri" data-prik="qr">${icon('camera')} ${esc(t('prik.qrShow'))}</button></div>`).join('');
  el.hidden = false;
  refreshPlanner = () => { if (el.isConnected) void rehearsalRound(el) };
  el.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-prik=qr]');
    const r = rounds.find(x => x.id === Number(b?.closest<HTMLElement>('[data-round]')?.dataset.round));
    if (b && r) openQr(r);
  };
}

// ---------- the share form ----------

/** Datum prikken: the filters, the resulting dates, the deadline, then the text for the group app. */
/** start: the planner's filter in view (G24), so Delen begins where the person already narrowed the dates. */
export async function openPrik(month: string, refresh: () => void, start?: { min: number; roles: string[]; parts: Part[] }) {
  style();
  refreshPlanner = refresh;
  const first = month + '-01' < today() ? today() : month + '-01';
  const [y, m] = month.split('-').map(Number);
  const last = isoLocal(new Date(y, m, 0));
  const f: PrikFilter = { from: first, to: last < first ? first : last, parts: start?.parts.length ? [...start.parts] : ['middag', 'avond'], min: start?.min ?? 0, roles: [] };
  let plan: PlanData | null = null, fetched = '', left = new Set<string>(), saving = false;
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg prikform';
  d.setAttribute('aria-labelledby', 'prikTitle');
  d.innerHTML = `<form>
    <h2 id="prikTitle">${icon('calendar')} ${esc(t('prik.title'))}</h2>
    <p class="small">${esc(t('prik.intro'))}</p>
    <div class="two"><label class="dlgf">${esc(t('prik.from'))}<input name="from" type="date" required value="${f.from}" min="${today()}"></label>
      <label class="dlgf">${esc(t('prik.to'))}<input name="to" type="date" required value="${f.to}" min="${today()}"></label></div>
    <div class="chips" role="group" aria-label="${esc(t('firstday.part'))}"><button type="button" data-part="middag" aria-pressed="true">${esc(t('firstday.afternoon'))}</button><button type="button" data-part="avond" aria-pressed="true">${esc(t('firstday.evening'))}</button></div>
    <div><b>${esc(t('prik.min'))}</b><div class="step"><button type="button" data-min="-1" aria-label="${esc(t('prik.less'))}">−</button><output data-minout aria-live="polite"></output><button type="button" data-min="1" aria-label="${esc(t('prik.moreMin'))}">+</button></div></div>
    <div data-rolesbox hidden><b>${esc(t('prik.roles'))}</b><div class="chips" data-roles></div></div>
    <div class="cnthead"><h3 data-count aria-live="polite"></h3>${sortSwitch()}</div><p class="small">${esc(t('prik.tapLeaves'))}</p>
    <ul class="dates" data-dates></ul>
    <label class="dlgf">${esc(t('prik.deadline'))}<input name="deadline" type="date" min="${today()}"></label>
    <p class="small"><b>${esc(t('prik.silence'))}</b></p>
    <p role="alert"></p>
    <div class="dlga"><button type="button" data-close>${esc(t('common.cancel'))}</button><button class="pri" data-done>${esc(t('prik.done'))}</button></div>
  </form>`;
  document.body.append(d);
  const surface = show({});
  const form = d.querySelector('form')!;
  const q = <T extends HTMLElement>(s: string) => form.querySelector<T>(s)!;
  const keyOf = (x: { day: string; part: string }) => `${x.day} ${x.part}`;
  // Every role a lid plays counts (G24: a role is covered when anyone who plays it can).
  const lids = () => (plan?.members ?? []).filter(x => x.tier !== 'invaller').map(x => ({ ...x, roles: x.all_roles ?? x.roles }));
  const answers = () => { const mp = new Map<string, Answer>(); for (const a of plan?.availability ?? []) mp.set(`${a.member} ${a.day} ${a.part}`, a.answer); return mp };
  const dates = () => {
    if (!plan) return [];
    const mp = answers();
    return prikDates(f, lids(), (id, day, part) => mp.get(`${id} ${day} ${part}`), (day, part) => plan!.events.some(e => e.day === day && e.part === part && e.state !== 'geschrapt'), today());
  };
  const chosen = () => dates().filter(x => !left.has(keyOf(x)));
  function draw() {
    const all = dates(), keep = chosen();
    q('[data-minout]').textContent = f.min ? String(f.min) : t('prik.noFilter');
    q('[data-count]').textContent = plan ? tn('prik.dates', keep.length) : t('prik.loading');
    // Letters follow the date, as the group app reads them; the list may rank (M77).
    let i = 0;
    const letter = new Map(all.map(x => [keyOf(x), left.has(keyOf(x)) ? '' : String.fromCharCode(65 + i++)]));
    const mp = answers(), tally = (x: { day: string; part: Part }) => tallyOf(lids(), (id, day, part) => mp.get(`${id} ${day} ${part}`), x.day, x.part);
    pressSort(form);
    q('[data-dates]').innerHTML = all.length ? (byMostCan() ? rankDates(all, tally) : all).map(x => {
      const on = !left.has(keyOf(x));
      return `<li><button type="button" data-date="${keyOf(x)}" aria-pressed="${on}"><b>${letter.get(keyOf(x))}</b><span><span>${esc(new Date(x.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }))} ${esc(partWord(x.part))}</span><span class="small">${esc(countsLine(tally(x)))}</span></span></button></li>`;
    }).join('') : plan ? `<li class="small" style="padding:8px 0">${esc(t('prik.none'))}</li>` : '';
    q<HTMLButtonElement>('[data-done]').disabled = !keep.length || saving;
    for (const b of form.querySelectorAll<HTMLButtonElement>('[data-part],[data-role]'))
      b.setAttribute('aria-pressed', String(b.dataset.part ? f.parts.includes(b.dataset.part as Part) : f.roles.includes(b.dataset.role!)));
  }
  async function fetchPlan() {
    if (!f.from || !f.to || f.to < f.from) { draw(); return }
    const want = `${f.from} ${f.to}`;
    if (want === fetched) { draw(); return }
    fetched = want;
    const r = await api<PlanData>('GET', `/api/planner?from=${f.from}&to=${f.to}`, undefined, true);
    if (fetched !== want || !d.isConnected) return;
    if (!r.ok) { q('[role=alert]').textContent = t('prik.loadFail'); return }
    const firstLoad = !plan;
    plan = r.j;
    if (firstLoad) {
      const roles = [...new Set(lids().flatMap(x => x.roles))].sort();
      q('[data-rolesbox]').hidden = !roles.length;
      q('[data-roles]').innerHTML = roles.map(x => `<button type="button" data-role="${esc(x)}" aria-pressed="false">${esc(x)}</button>`).join('');
      const low = (r: string) => r.trim().toLocaleLowerCase('nl');
      f.roles = roles.filter(r => start?.roles.some(x => low(x) === low(r)));
      f.min = Math.min(f.min, lids().length);
    }
    draw();
  }
  let timer = 0;
  form.oninput = e => {
    const el = e.target as HTMLInputElement;
    if (el.name === 'from') f.from = el.value;
    if (el.name === 'to') f.to = el.value;
    if (el.name === 'from' || el.name === 'to') { clearTimeout(timer); timer = window.setTimeout(() => void fetchPlan(), 250) }
  };
  form.onclick = e => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    const s = b.dataset;
    if (s.close !== undefined) { void surface.dismiss(); return }
    if (s.part) { const p = s.part as Part; f.parts = f.parts.includes(p) ? f.parts.filter(x => x !== p) : [...f.parts, p] }
    if (s.min) f.min = Math.max(0, Math.min(lids().length || 1, f.min + Number(s.min)));
    if (s.role) f.roles = f.roles.includes(s.role) ? f.roles.filter(x => x !== s.role) : [...f.roles, s.role];
    if (s.date) { if (left.has(s.date)) left.delete(s.date); else left.add(s.date) }
    if (s.psort) setSetting('planSort', s.psort as 'most' | 'date');
    if (s.part || s.min || s.role || s.date || s.psort) draw();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const keep = chosen();
    if (!keep.length || saving) return;
    saving = true; draw();
    const body = { title: roundTitle(t('agenda.rehearsal'), keep.map(x => x.day), locale()), deadline: q<HTMLInputElement>('[name=deadline]').value, options: keep };
    const r = await api<Round>('POST', '/api/planner/rounds', body);
    saving = false;
    if (!r.ok) { q('[role=alert]').textContent = t('prik.saveFail'); draw(); return }
    await loadRounds();
    refreshPlanner();
    sharedStep(d, r.j);
  };
  draw();
  await fetchPlan();
}

/** The three ways out of one round (band leader's decision, 23 Dec 2026):
 *  the group link anyone fills in, a personal link for one member (their
 *  row only, their own answers), or only text with no link (the replies are
 *  marked by someone in the round's grid). The text shows as it lands in the
 *  chat; Delen hands it to the share sheet. */
function sharedStep(d: HTMLDialogElement, r: Round) {
  let way: 'groep' | 'persoon' | 'tekst' | 'qr' = 'groep', who = 0, text = '';
  const links = new Map<number, string>();
  const f = d.querySelector('form')!;
  f.innerHTML = `<p class="small" data-note></p>
    <div class="chips" role="group" aria-label="${esc(t('prik.how'))}" data-ways>
      <button type="button" data-way="groep" aria-pressed="true">${esc(t('prik.wayGroup'))}</button>
      <button type="button" data-way="persoon" aria-pressed="false">${esc(t('prik.wayPersonal'))}</button>
      <button type="button" data-way="tekst" aria-pressed="false">${esc(t('prik.wayText'))}</button>
      <button type="button" data-way="qr" aria-pressed="false">${esc(t('prik.wayQr'))}</button></div>
    <div data-qr hidden></div>
    <div class="chips" role="group" aria-label="${esc(t('prik.forWho'))}" data-who hidden></div>
    <pre id="prikText" aria-live="polite"></pre>
    <div class="dlga"><button type="button" data-close>${esc(t('delen.done'))}</button><button type="button" class="pri" data-share>${icon('share')} ${esc(t('delen.label'))}</button></div>`;
  const h = d.querySelector('.ovHead h2');
  if (h) h.textContent = t('delen.label');
  const name = (id: number) => r.members.find(m => m.id === id)?.name ?? '';
  async function draw() {
    for (const b of f.querySelectorAll<HTMLButtonElement>('[data-way]')) b.setAttribute('aria-pressed', String(b.dataset.way === way));
    const box = f.querySelector<HTMLElement>('[data-who]')!;
    box.hidden = way === 'groep' || way === 'qr';
    // QR-code (G21): the group link to scan in the room, instead of a text to share.
    const qrBox = f.querySelector<HTMLElement>('[data-qr]')!, pre = f.querySelector<HTMLElement>('#prikText')!, shareB = f.querySelector<HTMLElement>('[data-share]')!;
    qrBox.hidden = way !== 'qr'; pre.hidden = shareB.hidden = way === 'qr';
    qrBox.innerHTML = way === 'qr' ? qrBlock(r) : '';
    if (way === 'qr') { f.querySelector('[data-note]')!.textContent = t('prik.qrScan'); text = ''; return }
    if (way === 'persoon' && !who) who = r.members.find(m => m.id !== app.me?.id)?.id ?? r.members[0]?.id ?? 0;
    box.innerHTML = (way === 'tekst' ? `<button type="button" data-who="0" aria-pressed="${who === 0}">${esc(t('prik.wholeBand'))}</button>` : '') +
      r.members.map(m => `<button type="button" data-who="${m.id}" aria-pressed="${who === m.id}">${esc(m.name)}</button>`).join('');
    f.querySelector('[data-note]')!.textContent = t(way === 'groep' ? 'prik.savedNote' : way === 'persoon' ? 'prik.personalNote' : 'prik.textNote');
    if (way === 'groep') text = roundText(r, linkUrl(r));
    else if (way === 'tekst') text = plainText(r, who ? name(who) : '');
    else {
      if (!links.has(who)) {
        f.querySelector('#prikText')!.textContent = t('prik.loading');
        const res = await api<{ link: string }>('POST', `/api/planner/rounds/${r.id}/personal`, { member: who }, true);
        if (!res.ok) { f.querySelector('#prikText')!.textContent = t('prik.failed'); return }
        links.set(who, location.origin + res.j.link);
      }
      text = personalText(r, name(who), links.get(who)!);
    }
    f.querySelector('#prikText')!.textContent = text;
  }
  f.onsubmit = e => e.preventDefault();
  f.oninput = null;
  f.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.dataset.way) { way = b.dataset.way as typeof way; if (way === 'tekst') who = 0; void draw() } // only text starts for the whole band
    if (b.dataset.who !== undefined) { who = +b.dataset.who; void draw() }
    if (b.dataset.share !== undefined && text) void shareText(text, r.title);
    if (b.dataset.close !== undefined) { d.close(); d.remove() }
  };
  void draw();
  d.querySelector<HTMLElement>('[data-share]')?.focus();
}

/** Delen on an existing round: the same three ways out. */
export function openShare(r: Round) {
  style();
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg prikform';
  d.setAttribute('aria-labelledby', 'prikShareTitle');
  d.innerHTML = `<form><h2 id="prikShareTitle">${icon('share')} ${esc(t('delen.label'))}</h2></form>`;
  document.body.append(d);
  show({});
  sharedStep(d, r);
}

// ---------- Opnieuw delen (G19) ----------

/** Opnieuw delen: the round has been out a few days and some rows are still
 *  empty. The same filters as Datum prikken (at least X can, these roles
 *  can), started from the planner's filter, over the round's own dates and
 *  the answers given so far; a tap leaves a date out. Delen narrows the
 *  round to what is left and hands the re-paste to the share sheet: who is
 *  still missing (first names only) and the open dates. Akkoord sends
 *  nothing itself; silence never counts. */
export async function openAgain(r: Round, start?: StartFilter) {
  style();
  const days = r.options.map(o => o.day).sort();
  const f: PrikFilter = { from: days[0], to: days[days.length - 1], parts: ['middag', 'avond'], min: start?.min ?? 0, roles: [] };
  let plan: PlanData | null = null, busy = false;
  const left = new Set<number>();
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg prikform';
  d.setAttribute('aria-labelledby', 'prikAgainTitle');
  d.innerHTML = `<form>
    <h2 id="prikAgainTitle">${icon('share')} ${esc(t('prik.again'))}</h2>
    <p class="small">${esc(t('prik.againIntro'))}</p>
    <div><b>${esc(t('prik.min'))}</b><div class="step"><button type="button" data-min="-1" aria-label="${esc(t('prik.less'))}">−</button><output data-minout aria-live="polite"></output><button type="button" data-min="1" aria-label="${esc(t('prik.moreMin'))}">+</button></div></div>
    <div data-rolesbox hidden><b>${esc(t('prik.roles'))}</b><div class="chips" data-roles></div></div>
    <div class="cnthead"><h3 data-count aria-live="polite"></h3>${sortSwitch()}</div><p class="small">${esc(t('prik.tapLeaves'))}</p>
    <ul class="dates again" data-dates></ul>
    <pre id="prikAgainText" aria-live="polite"></pre>
    <p role="alert"></p>
    <div class="dlga"><button type="button" data-close>${esc(t('common.cancel'))}</button><button type="button" class="pri" data-share>${icon('share')} ${esc(t('delen.label'))}</button></div>
  </form>`;
  document.body.append(d);
  const surface = show({});
  const form = d.querySelector('form')!;
  const q = <T extends HTMLElement>(sel: string) => form.querySelector<T>(sel)!;
  const lids = () => (plan?.members ?? []).filter(x => x.tier !== 'invaller').map(x => ({ ...x, roles: x.all_roles ?? x.roles }));
  /** The round's dates that pass the filters (the planner's answers; a past date never). */
  const passing = () => {
    if (!plan) return new Set(r.options.map(o => o.id));
    const mp = new Map<string, Answer>();
    for (const a of plan.availability) mp.set(`${a.member} ${a.day} ${a.part}`, a.answer);
    const ok = new Set(prikDates(f, lids(), (id, day, part) => mp.get(`${id} ${day} ${part}`), undefined, today()).map(x => `${x.day} ${x.part}`));
    return new Set(r.options.filter(o => ok.has(`${o.day} ${o.part}`)).map(o => o.id));
  };
  const kept = () => { const p = passing(); return r.options.filter(o => p.has(o.id) && !left.has(o.id)) };
  const text = () => {
    const keep = kept();
    const missing = stillMissing(r.members, r.cells, keep.map(o => o.id)).map(m => m.name);
    return againText({ ...r, options: keep }, missing, linkUrl(r));
  };
  const ranked = ranking(r.options, r.cells, r.members.length), stand = new Map(ranked.map(o => [o.id, o]));
  function draw() {
    const p = passing(), keep = kept();
    q('[data-minout]').textContent = f.min ? String(f.min) : t('prik.noFilter');
    q('[data-count]').textContent = t('prik.againCount', { n: keep.length, of: r.options.length });
    pressSort(form);
    q('[data-dates]').innerHTML = (byMostCan() ? ranked : r.options).map(o => {
      const pass = p.has(o.id), on = pass && !left.has(o.id), s = stand.get(o.id);
      const note = pass && s ? countsLine(s) : t('prik.againDrops');
      return `<li><button type="button" data-opt="${o.id}" aria-pressed="${on}"${pass ? '' : ' disabled'}><b>${o.letter}</b><span><span>${esc(shortDay(o.day))} ${esc(partWord(o.part))}</span><span class="small">${esc(note)}</span></span></button></li>`;
    }).join('');
    q('#prikAgainText').textContent = keep.length ? text() : t('prik.none');
    q<HTMLButtonElement>('[data-share]').disabled = !keep.length || busy;
    for (const b of form.querySelectorAll<HTMLButtonElement>('[data-role]')) b.setAttribute('aria-pressed', String(f.roles.includes(b.dataset.role!)));
  }
  form.onsubmit = e => e.preventDefault();
  form.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    const s = b.dataset;
    if (s.close !== undefined) { void surface.dismiss(); return }
    if (s.min) f.min = Math.max(0, Math.min(lids().length || 1, f.min + Number(s.min)));
    if (s.role) f.roles = f.roles.includes(s.role) ? f.roles.filter(x => x !== s.role) : [...f.roles, s.role];
    if (s.opt) { const id = +s.opt; if (left.has(id)) left.delete(id); else left.add(id) }
    if (s.psort) setSetting('planSort', s.psort as 'most' | 'date');
    if (s.min || s.role || s.opt || s.psort) draw();
    if (s.share !== undefined) void share();
  };
  async function share() {
    const keep = kept();
    if (!keep.length || busy) return;
    busy = true; draw();
    const msg = text();
    // The share sheet first, while the tap still counts as one; the round narrows alongside.
    const narrowed = keep.length === r.options.length ? Promise.resolve(true)
      : api('POST', `/api/planner/rounds/${r.id}/narrow`, { keep: keep.map(o => o.id) }, true).then(x => x.ok);
    await shareText(msg, r.title);
    const ok = await narrowed;
    busy = false;
    if (!ok) { q('[role=alert]').textContent = t('prik.againFail'); draw(); return }
    d.close(); d.remove();
    await reload();
  }
  draw();
  const res = await api<PlanData>('GET', `/api/planner?from=${f.from}&to=${f.to}`, undefined, true);
  if (!d.isConnected) return;
  if (!res.ok) { q('[role=alert]').textContent = t('prik.loadFail'); return }
  plan = res.j;
  const roles = [...new Set(lids().flatMap(x => x.roles))].sort();
  q('[data-rolesbox]').hidden = !roles.length;
  q('[data-roles]').innerHTML = roles.map(x => `<button type="button" data-role="${esc(x)}" aria-pressed="false">${esc(x)}</button>`).join('');
  const low = (x: string) => x.trim().toLocaleLowerCase('nl');
  f.roles = roles.filter(x => start?.roles.some(y => low(y) === low(x)));
  f.min = Math.min(f.min, lids().length);
  draw();
}

// ---------- the grid in the app ----------

function gridHtml(r: Round) {
  const me = app.me?.id ?? 0;
  const cells = new Map(r.cells.map(c => [`${c.member} ${c.option}`, c]));
  const rows = [...r.members].sort((a, b) => Number(b.id === me) - Number(a.id === me));
  const note = (c?: RCell) => !c ? '' : c.weekly ? t('prik.weekly') : (c.by ?? 0) > 0 ? t('prik.by', { name: c.by_name ?? '' }) : (c.by ?? 0) < 0 ? t('prik.viaLink') : t('prik.self');
  const ranked = ranking(r.options, r.cells, r.members.length);
  return `<p class="small">${[t('prik.count', { n: answeredRows(r.members, r.cells), of: r.members.length }), r.deadline ? t('prik.before', { day: shortDay(r.deadline) }) : '', t('prik.silence')].filter(Boolean).map(esc).join(' · ')}</p>
    ${r.closed ? `<p><b>${esc(t(r.deadline ? 'prik.closedApp' : 'prik.closedDates'))}</b></p>` : `<p class="small">${esc(t('prik.howtoApp'))}</p>`}
    <div class="wrap"><table id="prikAppGrid"><thead><tr><th class="n"></th>${r.options.map(o => `<th scope="col"><span class="l">${o.letter}</span>${esc(shortDay(o.day))}<br><span class="small">${esc(partWord(o.part))}</span></th>`).join('')}</tr></thead><tbody>
    ${rows.map(m => `<tr data-member="${m.id}"${m.id === me ? ' class="me"' : ''}><td class="n"><b>${esc(m.name)}</b>${m.id === me ? ` <span class="small">(${esc(t('firstday.youName'))})</span>` : ''}${r.closed ? '' : `<br><button type="button" class="sm" data-all="${m.id}">${esc(t('prik.allCan'))}</button>`}</td>
      ${r.options.map(o => { const c = cells.get(`${m.id} ${o.id}`); const a = c?.answer;
        const label = `${m.name}, ${o.letter} ${shortDay(o.day)} ${partWord(o.part)}: ${answerWord(a)}${note(c) ? ` (${note(c)})` : ''}`;
        return `<td><button type="button" class="cell a-${a ?? ''}" data-cell="${m.id} ${o.id}" aria-label="${esc(label)}"${r.closed ? ' disabled' : ''}>${a ? MARK[a] : '–'}<span class="s">${esc(note(c))}</span></button></td>` }).join('')}</tr>`).join('')}
    </tbody></table></div>
    <h3 style="font-size:15px;margin:10px 0 2px">${esc(t('prik.ranking'))}</h3><ol class="rank">${ranked.map(o => `<li>${esc(roundDateLine(o))}: ${esc(countsLine(o))}</li>`).join('')}</ol>`;
}

export async function openGrid(id: number) {
  style();
  let r = rounds.find(x => x.id === id);
  if (!r) return;
  const { dialog: d, show } = formDialog('panel');
  d.className = 'dlg prikgrid';
  d.setAttribute('aria-labelledby', 'prikGridTitle');
  d.innerHTML = `<form><h2 id="prikGridTitle">${esc(r.title)}</h2><div data-body></div><p role="status" class="small"></p>
    <div class="dlga"><button type="button" data-share>${icon('share')} ${esc(t('delen.label'))}</button><button type="button" class="pri" data-close>${esc(t('delen.done'))}</button></div></form>`;
  d.querySelector('form')!.onsubmit = e => e.preventDefault();
  document.body.append(d);
  const surface = show({});
  const body = d.querySelector<HTMLElement>('[data-body]')!;
  const draw = () => { body.innerHTML = gridHtml(r!) };
  let busy = false;
  async function put(payload: Record<string, unknown>, focusKey: string) {
    if (busy) return;
    busy = true;
    let res = await api('PUT', `/api/planner/rounds/${r!.id}/cells`, payload, true);
    if (res.status === 409) {
      const m = r!.members.find(x => x.id === payload.member);
      const ok = await modal({ title: t('prik.ownTitle', { name: m?.name ?? '' }), icon: 'people', ok: t('prik.yes'), cancel: t('prik.no') });
      if (ok === true) res = await api('PUT', `/api/planner/rounds/${r!.id}/cells`, { ...payload, force: true }, true);
    }
    busy = false;
    if (!res.ok && res.status !== 409) { toast(res.status === 410 ? t('prik.closedApp') : t('prik.failed')); }
    await loadRounds();
    r = rounds.find(x => x.id === id) ?? r;
    draw();
    d.querySelector('[role=status]')!.textContent = res.ok ? t('prik.saved') : '';
    d.querySelector<HTMLElement>(`[data-cell="${focusKey}"],[data-all="${focusKey}"]`)?.focus();
    refreshPlanner();
  }
  d.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.dataset.close !== undefined) { void surface.dismiss(); return }
    if (b.dataset.share !== undefined) { openShare(r!); return }
    if (b.dataset.all) { void put({ member: +b.dataset.all, all: true }, b.dataset.all); return }
    if (b.dataset.cell) {
      const [mem, opt] = b.dataset.cell.split(' ').map(Number);
      const now = r!.cells.find(c => c.member === mem && c.option === opt)?.answer;
      void put({ member: mem, option: opt, answer: nextAnswer(now) ?? '' }, b.dataset.cell);
    }
  });
  draw();
}

// ---------- Kiezen ----------

async function openChoose(r: Round) {
  style();
  const ranked = ranking(r.options, r.cells, r.members.length);
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg prikform';
  d.setAttribute('aria-labelledby', 'prikChooseTitle');
  d.innerHTML = `<form><h2 id="prikChooseTitle">${icon('check')} ${esc(t('prik.choose'))}</h2>
    <p class="small">${esc(t('prik.chooseNote'))}</p>
    <div role="radiogroup" aria-label="${esc(t('prik.ranking'))}">${ranked.map((o, i) => `<label class="opt"><input type="radio" name="opt" value="${o.id}"${i ? '' : ' checked'}> <span><b>${esc(roundDateLine(o))}</b> <span class="small">${esc(countsLine(o))}</span></span></label>`).join('')}</div>
    <div class="two"><label class="dlgf">${esc(t('prik.start'))}<input name="start" type="time" value="${esc(r.start ?? '')}"></label><label class="dlgf">${esc(t('prik.place'))}<input name="place" maxlength="120" autocomplete="off" value="${esc(r.place ?? '')}"></label></div>
    <div class="chips" role="group" aria-label="${esc(t('prik.how'))}"><button type="button" data-state="optie" aria-pressed="false">${esc(t('firstday.option'))}</button><button type="button" data-state="bevestigd" aria-pressed="true">${esc(t('firstday.firm'))}</button></div>
    <p role="alert"></p><div class="dlga"><button type="button" data-close>${esc(t('common.cancel'))}</button><button class="pri" data-go>${esc(t('prik.chooseOk'))}</button></div></form>`;
  document.body.append(d);
  const surface = show({});
  const form = d.querySelector('form')!;
  let state = 'bevestigd';
  // The usual start and place: the band's latest rehearsal before these dates (what the share form used to ask).
  if (!r.start && !r.place && r.options.length) {
    const days = r.options.map(o => o.day).sort();
    void api<PlanData>('GET', `/api/planner?from=${addDays(days[0], -56)}&to=${days[days.length - 1]}`, undefined, true).then(res => {
      const last = res.ok ? [...res.j.events].filter(e => e.kind === 'repetitie' && e.state !== 'geschrapt' && (e.start || e.place)).pop() : undefined;
      const st = form.querySelector<HTMLInputElement>('[name=start]'), pl = form.querySelector<HTMLInputElement>('[name=place]');
      if (last?.start && st && !st.value) st.value = last.start;
      if (last?.place && pl && !pl.value) pl.value = last.place;
    });
  }
  form.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (b?.dataset.close !== undefined) { void surface.dismiss(); return }
    if (b?.dataset.state) { state = b.dataset.state; form.querySelectorAll<HTMLButtonElement>('[data-state]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.state === state))) }
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(form), id = Number(fd.get('opt'));
    const o = ranked.find(x => x.id === id);
    if (!o) return;
    form.inert = true;
    const ev = await api<{ id: number }>('POST', '/api/planner/events', { day: o.day, part: o.part, kind: r.kind, start: String(fd.get('start') ?? '') || undefined, place: String(fd.get('place') ?? '').trim(), state });
    const done = ev.ok && (await api('POST', `/api/planner/rounds/${r.id}/choose`, { event: ev.j.id })).ok;
    form.inert = false;
    if (!done) { form.querySelector('[role=alert]')!.textContent = t('prik.failed'); return }
    await loadRounds();
    refreshPlanner();
    const text = roundResult(o, o.kan, r.members.length);
    form.innerHTML = `<p class="small">${esc(t('prik.chosenNote'))}</p><pre id="prikResult">${esc(text)}</pre>
      <div class="dlga"><button type="button" data-close>${esc(t('delen.done'))}</button><button type="button" class="pri" data-share>${icon('share')} ${esc(t('delen.label'))}</button></div>`;
    const h = d.querySelector('.ovHead h2');
    if (h) h.textContent = t('prik.resultShare');
    form.onsubmit = x => x.preventDefault();
    form.onclick = x => {
      const b = (x.target as HTMLElement).closest('button');
      if (b?.dataset.share !== undefined) void shareText(text, r.title);
      if (b?.dataset.close !== undefined) { d.close(); d.remove() }
    };
    d.querySelector<HTMLElement>('[data-share]')?.focus();
  };
}
