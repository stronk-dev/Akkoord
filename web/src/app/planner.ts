// Planner: a shared month agenda. Everyone answers per day part (middag /
// avond) whether they can; a part turns green when every required role is
// covered by someone who can. Rehearsals and gigs are planned on a part and
// can be subscribed to as an .ics feed.

import { $, esc, api, app, toast, arm, on, copy, inspector, inspectorOpen, closeInspector } from './core.ts';
import { icon } from './icons.ts';
import {
  type Answer, type Part, type QMember, PARTS, SUGGESTED_ROLES,
  nextAnswer, coverage, countLabel, monthGrid, addMonths, parseMonth, isoLocal,
} from './quorum.ts';

interface Ev { id: number; day: string; part: Part; kind: 'repetitie' | 'optreden'; start: string; place: string; note: string; setlist?: number; setlist_name?: string; created_by: string; rev: number }
interface Plan { members: QMember[]; required: string[]; availability: { member: number; day: string; part: Part; answer: Answer }[]; events: Ev[]; feed: boolean }
interface SetInfo { id: number; name: string; date: string }

let month = isoLocal(new Date()).slice(0, 7);
let plan: Plan = { members: [], required: [], availability: [], events: [], feed: false };
const answers = new Map<string, Answer>(); // "member day part"
let openDay: string | null = null;
let editing: { ev: Partial<Ev>; } | null = null;
let setlists: SetInfo[] = [];
let feedUrl = '';
let loadSeq = 0;

const PART_NL: Record<Part, string> = { middag: 'Middag', avond: 'Avond' };
const ANSWER_NL: Record<Answer | 'geen', string> = { kan: 'Kan', misschien: 'Misschien', niet: 'Kan niet', geen: 'Geen antwoord' };
const ANSWER_IC: Record<Answer | 'geen', string> = { kan: 'check', misschien: 'maybe', niet: 'x', geen: 'open' };
const KIND_NL = { repetitie: 'Repetitie', optreden: 'Optreden' };
const key = (m: number, day: string, part: Part) => `${m} ${day} ${part}`;
const me = () => app.me?.id ?? 0;
const myRoles = () => plan.members.find(m => m.id === me())?.roles ?? [];
const answerOf = (day: string, part: Part) => (id: number) => answers.get(key(id, day, part));
const cov = (day: string, part: Part) => coverage(plan.members, answerOf(day, part), plan.required);
const eventsOf = (day: string, part?: Part) => plan.events.filter(e => e.day === day && (!part || e.part === part));
const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', o);

// ---------- data ----------
async function load() {
  if (!app.me) return;
  const days = monthGrid(month), seq = ++loadSeq;
  const r = await api<Plan>('GET', `/api/planner?from=${days[0]}&to=${days[days.length - 1]}`);
  if (seq !== loadSeq || !r.ok) return;
  plan = r.j;
  answers.clear();
  for (const a of plan.availability) answers.set(key(a.member, a.day, a.part), a.answer);
}

async function setAnswer(day: string, part: Part, a: Answer | undefined) {
  const k = key(me(), day, part), before = answers.get(k);
  if (a) answers.set(k, a); else answers.delete(k);
  drawGrid(); if (openDay === day) drawDay();
  const r = await api('PUT', '/api/planner/availability', { day, part, answer: a ?? null }, true);
  if (!r.ok) {
    if (before) answers.set(k, before); else answers.delete(k);
    drawGrid(); if (openDay === day) drawDay();
    toast('Opslaan lukte niet. Ben je online?', 5000, 'shake');
  }
}

// ---------- header + roles ----------
function allRoles() {
  const seen = new Set<string>(SUGGESTED_ROLES);
  for (const m of plan.members) for (const r of m.roles) seen.add(r);
  for (const r of plan.required) seen.add(r);
  return [...seen];
}
function drawHead() {
  const [y, m] = month.split('-').map(Number);
  const title = new Date(y, m - 1, 15).toLocaleDateString('nl-NL', { month: 'long', year: 'numeric' });
  const mine = myRoles(), req = plan.required;
  $('plHead').innerHTML = `
    <div class="row plnav">
      <h2 id="plTitle">${esc(title)}</h2>
      <span class="sp"></span>
      <button data-a="prev" aria-label="Vorige maand" data-tip="Vorige maand">${icon('left')}</button>
      <button data-a="today" data-tip="Terug naar deze maand">Vandaag</button>
      <button data-a="next" aria-label="Volgende maand" data-tip="Volgende maand">${icon('right')}</button>
      <button data-a="feed" data-tip="Zet de repetities en optredens in je eigen agenda (Google, Apple, Outlook) via een geheime link">${icon('calendar')}<span class="plhide"> Agenda</span></button>
    </div>
    <div class="plroles">
      <div class="row"><span class="small plk" data-tip="Wat speel jij? Daarmee ziet de band of elke vereiste rol gedekt is.">Mijn rollen</span>
        <span class="chips">${allRoles().map(r => `<button class="sm ${mine.includes(r) ? 'on' : ''}" data-role="${esc(r)}" aria-pressed="${mine.includes(r)}">${esc(r)}</button>`).join('')}</span>
        <form id="plRoleAdd" class="row"><input id="plRoleNew" maxlength="30" placeholder="Andere rol…" aria-label="Andere rol toevoegen"><button class="sm" aria-label="Rol toevoegen" data-tip="Rol toevoegen aan jouw rollen">${icon('plus')}</button></form>
      </div>
      <div class="row"><span class="small plk" data-tip="Een dagdeel wordt groen als elke vereiste rol gedekt is door iemand die kan. Zonder vereiste rollen: als iedereen kan. Geldt voor de hele band.">Vereist</span>
        <span class="chips">${allRoles().map(r => `<button class="sm ${req.includes(r) ? 'on' : ''}" data-req="${esc(r)}" aria-pressed="${req.includes(r)}">${esc(r)}</button>`).join('')}</span>
      </div>
    </div>`;
  document.title = `Planner · Akkoord`;
}

async function saveRoles(kind: 'roles' | 'required', roles: string[]) {
  const r = await api<{ roles: string[] }>('PUT', `/api/planner/${kind}`, { roles });
  if (!r.ok) { toast('Opslaan lukte niet.', 5000, 'shake'); return }
  if (kind === 'roles') { const m = plan.members.find(m => m.id === me()); if (m) m.roles = r.j.roles }
  else plan.required = r.j.roles;
  drawAll();
}

// ---------- month grid ----------
function partCell(day: string, part: Part) {
  const c = cov(day, part), mine = answers.get(key(me(), day, part)), evs = eventsOf(day, part);
  const lv = c.green ? 1 : c.level;
  const ev = evs[0];
  const label = `${PART_NL[part]}: jij ${mine ? ANSWER_NL[mine].toLowerCase() : 'nog geen antwoord'}. ${c.can} van ${c.total} kunnen${c.maybe ? `, ${c.maybe} misschien` : ''}${c.green ? ', compleet' : ''}${ev ? `. ${KIND_NL[ev.kind]}${ev.start ? ' ' + ev.start : ''}` : ''}. Tik om je antwoord te wisselen.`;
  return `<button class="pp${c.green ? ' ok' : ''}${ev ? ' has-ev ev-' + ev.kind : ''}" data-part="${part}" data-mine="${mine ?? ''}" style="--lv:${Math.round(lv * 100)}%" aria-label="${esc(label)}">
    <span class="me a-${mine ?? 'geen'}">${icon(ANSWER_IC[mine ?? 'geen'])}</span><span class="pn">${part === 'middag' ? 'mid' : 'av'}</span><span class="cnt">${countLabel(c)}</span>
    ${ev ? `<span class="evb">${esc(KIND_NL[ev.kind])}${ev.start ? ' ' + esc(ev.start) : ''}${evs.length > 1 ? ` +${evs.length - 1}` : ''}</span>` : ''}</button>`;
}
function drawGrid() {
  const days = monthGrid(month), today = isoLocal(new Date());
  const heads = days.slice(0, 7).map(d => `<div class="pwd">${esc(fmtDay(d, { weekday: 'short' }))}</div>`).join('');
  $('plGrid').innerHTML = heads + days.map(d => `<div class="pday${d.slice(0, 7) !== month ? ' out' : ''}${d === today ? ' today' : ''}${d < today ? ' past' : ''}${d === openDay ? ' sel' : ''}" data-day="${d}">
    <button class="dn" data-a="day" aria-label="${esc(fmtDay(d))}: details en plannen" data-tip="Details: wie kan, welke rollen missen, repetitie of optreden plannen">${+d.slice(8)}</button>
    ${PARTS.map(p => partCell(d, p)).join('')}</div>`).join('');
}

// ---------- inspector: one day ----------
function names(ms: QMember[]) {
  return ms.length ? ms.map(m => `<span class="pname">${esc(m.name)}${m.id === me() ? ' (jij)' : ''}${m.roles.length ? ` <span class="small">${esc(m.roles.join(', '))}</span>` : ''}</span>`).join('') : '<span class="small">niemand</span>';
}
function partHtml(day: string, part: Part) {
  const c = cov(day, part), mine = answers.get(key(me(), day, part));
  const status = c.green
    ? `<p class="plok">${icon('check')} ${plan.required.length ? 'Compleet: alle vereiste rollen gedekt.' : 'Compleet: iedereen kan.'}</p>`
    : plan.required.length
      ? `<p class="small">Mist: <b>${esc(c.missing.join(', '))}</b>${c.maybeCovers.length ? ` (misschien wel: ${esc(c.maybeCovers.join(', '))})` : ''}</p>`
      : `<p class="small">${c.can} van ${c.total} kunnen.</p>`;
  const evs = eventsOf(day, part).map(e => editing?.ev.id === e.id ? formHtml() : `
    <div class="plev ev-${e.kind}">
      <div><b>${icon('calendar')} ${KIND_NL[e.kind]}</b>${e.start ? ` <span>${esc(e.start)}</span>` : ''}${e.place ? ` · ${esc(e.place)}` : ''}</div>
      ${e.setlist ? `<div class="small">Setlijst: <a href="/setlijsten/${e.setlist}">${esc(e.setlist_name || 'setlijst')}</a></div>` : ''}
      ${e.note ? `<div class="small plnote">${esc(e.note)}</div>` : ''}
      <div class="row"><button class="sm" data-a="edit" data-id="${e.id}">${icon('pencil')} Bewerken</button><button class="sm" data-a="del" data-id="${e.id}" data-tip="Uit de agenda halen">Verwijderen</button>${e.created_by ? `<span class="small">door ${esc(e.created_by)}</span>` : ''}</div>
    </div>`).join('');
  return `<section class="plpart" data-part="${part}">
    <h3>${PART_NL[part]} <span class="small">${countLabel(c)}</span></h3>
    <div class="seg plmine" role="group" aria-label="Jouw antwoord voor de ${part}">${(['kan', 'misschien', 'niet'] as Answer[]).map(a => `<button class="${mine === a ? 'on' : ''}" data-ans="${a}" aria-pressed="${mine === a}">${icon(ANSWER_IC[a])} ${ANSWER_NL[a]}</button>`).join('')}<button data-ans="" class="${mine ? '' : 'on'}" aria-pressed="${!mine}" data-tip="Nog geen antwoord (anders dan 'kan niet')">${icon('open')}</button></div>
    ${status}
    <dl class="plwho">${(['kan', 'misschien', 'niet', 'geen'] as const).map(a => `<dt class="a-${a}">${icon(ANSWER_IC[a])} ${ANSWER_NL[a]}</dt><dd>${names(c.by[a])}</dd>`).join('')}</dl>
    ${evs}
    ${editing && !editing.ev.id && editing.ev.part === part ? formHtml() : `<button class="sm" data-a="plan" data-tip="Een repetitie of optreden op deze ${part} zetten; iedereen ziet het, ook in de agenda-link">${icon('plus')} Plannen</button>`}
  </section>`;
}
function formHtml() {
  const e = editing!.ev;
  return `<form class="plform" id="plForm">
    <div class="seg" role="group" aria-label="Soort">${(['repetitie', 'optreden'] as const).map(k => `<button type="button" data-kind="${k}" class="${e.kind === k ? 'on' : ''}">${KIND_NL[k]}</button>`).join('')}</div>
    <div class="row"><label class="small">Dagdeel <select name="part">${PARTS.map(p => `<option value="${p}"${e.part === p ? ' selected' : ''}>${PART_NL[p]}</option>`).join('')}</select></label>
      <label class="small">Begint <input type="time" name="start" value="${esc(e.start ?? '')}" data-tip="Optioneel. Zonder tijd staat het als hele dag in je agenda."></label></div>
    <input name="place" maxlength="120" placeholder="Plaats, bv. oefenruimte of Café de Zon" value="${esc(e.place ?? '')}" aria-label="Plaats">
    <select name="setlist" aria-label="Setlijst"><option value="0">Geen setlijst</option>${setlists.map(s => `<option value="${s.id}"${e.setlist === s.id ? ' selected' : ''}>${esc(s.name || 'Naamloos')}${s.date ? ' · ' + esc(s.date) : ''}</option>`).join('')}</select>
    <textarea name="note" maxlength="1000" rows="2" placeholder="Notitie, bv. soundcheck 19:00" aria-label="Notitie">${esc(e.note ?? '')}</textarea>
    <div class="row"><button class="pri" type="submit">Opslaan</button><button type="button" data-a="cancel">Annuleren</button></div>
  </form>`;
}
function drawDay() {
  if (!openDay || !inspectorOpen()) return;
  const b = $('inspB'), d = openDay;
  const all = PARTS.map(p => answers.get(key(me(), d, p)));
  const same = all[0] === all[1] ? all[0] : null;
  b.innerHTML = `<div class="plday">
    <div class="row"><span class="small" data-tip="Zet middag en avond in één keer">Hele dag</span>
      <div class="seg plmine" role="group" aria-label="Hele dag">${(['kan', 'misschien', 'niet'] as Answer[]).map(a => `<button data-all="${a}" class="${same === a ? 'on' : ''}">${ANSWER_NL[a]}</button>`).join('')}<button data-all="" aria-label="Wissen" data-tip="Beide dagdelen: geen antwoord">${icon('open')}</button></div></div>
    ${PARTS.map(p => partHtml(d, p)).join('')}</div>`;
  if (editing) b.querySelector<HTMLElement>('#plForm [name=place]')?.focus();
}
function openDayPanel(d: string) {
  openDay = d; editing = null;
  const b = inspector(fmtDay(d), () => { openDay = null; editing = null; document.querySelector('.pday.sel')?.classList.remove('sel') });
  // The inspector body is shared: replace whatever handlers the last panel set.
  b.onclick = dayClick; b.onsubmit = daySubmit; b.onchange = null; b.oninput = null;
  document.querySelectorAll('.pday.sel').forEach(x => x.classList.remove('sel'));
  document.querySelector(`.pday[data-day="${d}"]`)?.classList.add('sel');
  drawDay();
}
async function loadSetlists() {
  const r = await api<SetInfo[]>('GET', '/api/setlists');
  if (r.ok) setlists = r.j;
}

async function saveEvent(f: HTMLFormElement) {
  const e = editing!.ev, fd = new FormData(f);
  const body = { day: openDay, part: fd.get('part'), kind: e.kind, start: fd.get('start') || '', place: fd.get('place'), note: fd.get('note'), setlist: +(fd.get('setlist') || 0), rev: e.rev };
  const r = await api<any>(e.id ? 'PUT' : 'POST', e.id ? `/api/planner/events/${e.id}` : '/api/planner/events', body);
  if (r.status === 409) {
    const i = plan.events.findIndex(x => x.id === e.id);
    if (i >= 0) plan.events[i] = r.j.current;
    editing = null; drawGrid(); drawDay();
    toast('Iemand anders heeft dit intussen aangepast; je ziet nu hun versie.', 6000, 'shake');
    return;
  }
  if (!r.ok) { toast('Opslaan lukte niet.', 5000, 'shake'); return }
  plan.events = plan.events.filter(x => x.id !== r.j.id).concat(r.j).sort((a, b) => a.day.localeCompare(b.day) || +(a.part === 'avond') - +(b.part === 'avond') || a.start.localeCompare(b.start));
  editing = null; drawGrid(); drawDay();
  toast(`${KIND_NL[r.j.kind as Ev['kind']]} gepland.`, 4000, 'nod');
}

// ---------- inspector: calendar feed ----------
function openFeed() {
  const b = inspector('Agenda-abonnement', () => { feedUrl = '' });
  b.onsubmit = null; b.onchange = null; b.oninput = null;
  b.onclick = async e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-f]');
    if (!t) return;
    const make = async () => {
      const r = await api<{ url: string }>('POST', '/api/planner/feed');
      if (!r.ok) { toast('Link maken lukte niet.', 5000, 'shake'); return }
      plan.feed = true; feedUrl = r.j.url; drawFeed();
    };
    if (t.dataset.f === 'copy') toast((await copy(feedUrl)) ? 'Gekopieerd.' : 'Kopiëren lukte niet; selecteer de link.');
    if (t.dataset.f === 'new') { if (plan.feed && !feedUrl) arm(t, 'Oude link stopt. Zeker?', make); else make() }
    if (t.dataset.f === 'revoke') arm(t, 'Echt intrekken?', async () => {
      const r = await api('DELETE', '/api/planner/feed');
      if (r.ok) { plan.feed = false; feedUrl = ''; drawFeed(); toast('Agenda-link ingetrokken.') } else toast('Intrekken lukte niet.');
    });
  };
  drawFeed();
}
function drawFeed() {
  const b = $('inspB');
  const host = location.host, path = feedUrl ? new URL(feedUrl).pathname : '';
  b.innerHTML = `<p class="small">Met deze geheime link zet je de repetities en optredens van de band in je eigen agenda-app. Wie de link heeft, ziet de afspraken (geen liedteksten). Agenda's halen wijzigingen zelf op, meestal een paar keer per dag.</p>
    ${feedUrl ? `<h3>Jouw link</h3><textarea class="code" readonly id="plFeedUrl" aria-label="Agenda-link">${esc(feedUrl)}</textarea>
      <div class="row"><button class="pri" data-f="copy">${icon('copy')} Kopiëren</button><a class="small" href="webcal://${esc(host + path)}">Openen in agenda-app</a></div>
      <p class="small">Bewaar hem nu: we tonen hem maar één keer. Kwijt? Maak een nieuwe; de oude stopt dan.</p>`
      : plan.feed ? `<p class="plok">${icon('check')} Er is een actieve agenda-link.</p><p class="small">De link wordt niet leesbaar bewaard en is dus niet opnieuw te tonen. Een nieuwe link maken zet de oude uit.</p>`
        : `<p class="small">Er is nog geen agenda-link.</p>`}
    <div class="row"><button data-f="new"${plan.feed ? '' : ' class="pri"'}>${plan.feed ? 'Nieuwe link maken' : 'Link maken'}</button>${plan.feed ? `<button data-f="revoke" data-tip="Elke agenda die deze link gebruikt, krijgt niets meer">Intrekken</button>` : ''}</div>`;
}

// ---------- view ----------
function drawAll() {
  if (!app.me) {
    $('plHead').innerHTML = '<h2>Planner</h2>';
    $('plGrid').innerHTML = '<div class="lempty" style="grid-column:1/-1"><akkoord-mascot follow></akkoord-mascot><p>De planner is van de band. Meld je aan met een uitnodiging (Band).</p></div>';
    $('plLegend').hidden = true;
    return;
  }
  $('plLegend').hidden = false;
  drawHead(); drawGrid();
  if (openDay) drawDay();
}

export async function showPlanner(m: string | null) {
  const want = parseMonth(m) ?? month;
  if (want !== month) { month = want; openDay = null }
  if (!m && location.pathname !== '/planner') history.replaceState(null, '', '/planner');
  drawAll();
  await Promise.all([load(), loadSetlists()]);
  drawAll();
}

function go(m: string) {
  month = m;
  history.pushState(null, '', `/planner/${m}`);
  closeInspector();
  drawAll();
  load().then(drawAll);
}

export function initPlanner() {
  $('plLegend').innerHTML = `<span class="pp ok"><span class="cnt">3/3</span></span> compleet · <span class="pp" style="--lv:50%"><span class="cnt">2/4</span></span> hoe voller, hoe meer kunnen (misschien telt half) ·
    <span class="a-kan">${icon('check')}</span> kan · <span class="a-misschien">${icon('maybe')}</span> misschien · <span class="a-niet">${icon('x')}</span> kan niet · <span class="a-geen">${icon('open')}</span> nog geen antwoord. Tik een dagdeel om je antwoord te wisselen; tik de datum voor details en plannen.`;
  $('plHead').addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'prev') go(addMonths(month, -1));
    if (a === 'next') go(addMonths(month, 1));
    if (a === 'today') go(isoLocal(new Date()).slice(0, 7));
    if (a === 'feed') openFeed();
    const role = t.closest<HTMLElement>('[data-role]')?.dataset.role;
    if (role) { const mine = myRoles(); saveRoles('roles', mine.includes(role) ? mine.filter(r => r !== role) : [...mine, role]) }
    const req = t.closest<HTMLElement>('[data-req]')?.dataset.req;
    if (req) saveRoles('required', plan.required.includes(req) ? plan.required.filter(r => r !== req) : [...plan.required, req]);
  });
  $('plHead').addEventListener('submit', e => {
    e.preventDefault();
    const v = $<HTMLInputElement>('plRoleNew').value.trim().toLowerCase();
    if (v && !myRoles().includes(v)) saveRoles('roles', [...myRoles(), v]);
  });
  $('plGrid').addEventListener('click', e => {
    const t = e.target as HTMLElement, day = t.closest<HTMLElement>('[data-day]')?.dataset.day;
    if (!day) return;
    const pp = t.closest<HTMLElement>('.pp');
    if (pp) { const p = pp.dataset.part as Part; setAnswer(day, p, nextAnswer(answers.get(key(me(), day, p)))); return }
    openDayPanel(day);
  });
  bindLive();
}

function dayClick(e: MouseEvent) {
  if (!openDay) return;
  const t = e.target as HTMLElement, d = openDay;
  const all = t.closest<HTMLElement>('[data-all]');
  if (all) { for (const p of PARTS) setAnswer(d, p, (all.dataset.all || undefined) as Answer | undefined); return }
  const ans = t.closest<HTMLElement>('[data-ans]');
  if (ans) { setAnswer(d, ans.closest<HTMLElement>('[data-part]')!.dataset.part as Part, (ans.dataset.ans || undefined) as Answer | undefined); return }
  const kind = t.closest<HTMLElement>('[data-kind]');
  if (kind && editing) { editing.ev.kind = kind.dataset.kind as Ev['kind']; kind.parentElement!.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === kind)); return }
  const b = t.closest<HTMLElement>('[data-a]');
  if (!b) return;
  const ev = plan.events.find(x => x.id === +(b.dataset.id ?? 0));
  switch (b.dataset.a) {
    case 'plan': editing = { ev: { kind: 'repetitie', part: b.closest<HTMLElement>('[data-part]')!.dataset.part as Part } }; drawDay(); break;
    case 'edit': if (ev) { editing = { ev: { ...ev } }; drawDay() } break;
    case 'cancel': editing = null; drawDay(); break;
    case 'del': if (ev) arm(b, 'Echt verwijderen?', async () => {
      const r = await api('DELETE', `/api/planner/events/${ev.id}`);
      if (r.ok || r.status === 404) { plan.events = plan.events.filter(x => x.id !== ev.id); drawGrid(); drawDay(); toast('Uit de agenda gehaald.') }
      else toast('Verwijderen lukte niet.');
    }); break;
  }
}
function daySubmit(e: SubmitEvent) {
  const f = e.target as HTMLFormElement;
  if (f.id !== 'plForm' || !editing) return;
  e.preventDefault();
  saveEvent(f);
}

function bindLive() {
  on('me', () => { plan = { members: [], required: [], availability: [], events: [], feed: false }; answers.clear(); if ($('vPlan').classList.contains('active')) showPlanner(month) });
  // Pick up the others' answers when coming back to the tab.
  addEventListener('visibilitychange', async () => {
    if (document.hidden || !app.me || !$('vPlan').classList.contains('active') || editing) return;
    await load(); drawAll();
  });
}
