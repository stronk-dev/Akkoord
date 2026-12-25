import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// "Wat we nodig hebben" (store/needs.go, DESIGN §10.6b, UX.md Sessies):
// the equipment a rehearsal needs from its room, derived on the server from
// who comes and what they play. The band profile lives in Band → Spullen,
// what a member brings in Ik → Mijn profiel, and a shared room's list in
// the rehearsal. Only the evening's changes are stored. The copied text for the room
// has counts and kinds, never names.
import { t as msg } from './i18n.ts';
import { formDialog, api, app, esc, full, owner, toast, copy, modal, may } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { roleIcon } from './roleicon.ts';
import { avatarStack } from './avatar.ts';
import { afspraakPath } from './afspraakpure.ts';
import { amount, andList, noun, roomText, sameLine, status, type NeedChanges, type NeedLine, type NeedsOp, type NeedWho } from './needstext.ts';

interface Attendee { id?: number; name: string; answer: string; counts: boolean; maybe?: boolean; override?: boolean; guest?: boolean }
interface Asked { at: number; by: number; name: string; text: string }
export interface NeedsView {
  event: number; gig?: boolean; day: string; part: string; start?: string; source: string;
  lines: NeedLine[]; removed: NeedLine[]; unmapped: string[]; attendees: Attendee[];
  kan: number; maybe: number; open: number; changes: NeedChanges; rev: number;
  carried?: { event: number; day: string }; room?: { id: number; name: string };
  asked?: Asked; changed_since_asked?: string[]; profile: boolean; members: Attendee[]; can_edit: boolean;
}
interface Kind { k: string; one: string; many: string; once?: boolean }
interface Item { k: string; n?: number; l?: string }
interface ProfileView {
  profile: { roles: Record<string, Item[]>; extras: Item[] }; rev: number; roles: string[]; kinds: Kind[];
  suggest: Record<string, Item[]>; plot?: { counts: Record<string, number>; profile: Record<string, number>; add: Item[] };
}

const fmtDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
const readonly = () => app.me?.band_status?.state === 'readonly';
const path = (id: number) => `/api/planner/events/${id}/needs`;
export const needsHref = (id: number) => afspraakPath(id) + '#needs';

let kindCache: Promise<Kind[]> | null = null, kindOwner = '';
function kinds(): Promise<Kind[]> {
  if (!kindCache || kindOwner !== owner()) {
    kindOwner = owner();
    kindCache = api<ProfileView>('GET', '/api/needs/profile', undefined, true).then(r => r.ok ? r.j.kinds : []);
  }
  return kindCache;
}
const itemText = (it: Item, ks: Kind[]) => {
  const n = it.n || 1, k = ks.find(x => x.k === it.k);
  if (it.k === 'overig') return n === 1 ? it.l || '' : `${n}× ${it.l}`;
  if (!k) return it.k;
  return k.once && n === 1 ? k.one : `${n} ${n === 1 ? k.one : k.many}`;
};

// ---------- the block in the session ----------

const views = new WeakMap<HTMLElement, NeedsView>();

export function needsSlot(id: number) {
  return `<section class="ndBox" id="needs" data-event="${id}" aria-live="polite"><p class="small">${uiText('uiAgenda.watWeNodigHebbenLaden')}</p></section>`;
}

export async function showNeeds(box: HTMLElement) {
  const id = Number(box.dataset.event), who = owner();
  const r = await api<NeedsView>('GET', path(id), undefined, true);
  if (!box.isConnected || who !== owner()) return;
  if (!r.ok) { box.innerHTML = `<h3>${uiText('daypanel.gear')}</h3><p class="small">${uiText('uiAgenda.nietBereikbaarProbeerHetLater')}</p>`; return }
  draw(box, r.j);
}

const ANSWER: Record<string, string> = uiTable(() => ({ kan: uiText('firstday.can'), misschien: uiText('agenda.fxMaybe'), niet: uiText('agenda.fxNo'), '': uiText('firstday.waitingReply') }));

function draw(box: HTMLElement, v: NeedsView) {
  views.set(box, v);
  const edit = v.can_edit && !readonly();
  const atRehearsal=!!box.parentElement?.querySelector('#afRooms');
  const maybeLines = v.lines.filter(l => (l.maybe ?? 0) > 0);
  const label = (l: NeedLine) => l.n ? amount(l, l.n) : `${uiText('agenda.maybe')} ` + amount(l, l.maybe ?? 0);
  const row = (l: NeedLine) => `<li data-key="${esc(l.key)}" data-open="${l.open > 0}">
    <button type="button" class="ndLine" data-nd="line" ${edit ? '' : 'disabled'}>
      <span class="ndMark">${icon(l.open > 0 ? 'open' : 'check')}</span>
      <span class="ndWhat"><b>${esc(label(l))}</b>${l.n && l.maybe ? ` <span class="small">+${l.maybe} ${uiText('agenda.fxMaybe')}</span>` : ''}${l.extra ? ' <span class="small">extra</span>' : ''}
        ${l.for.length ? `<small>${l.for.map(w => esc(w.name) + (w.maybe ? '*' : '')).join(', ')}</small>` : ''}${l.unused ? `<small class="ndUnused">${uiText('uiAgenda.niemandMeerDieDitGebruikt')}</small>` : ''}</span>
      <span class="ndState${v.gig ? ' ndGig' : ''}">${esc(status(l, v.gig))}</span></button></li>`;
  const text = roomText(v.lines, fmtDay(v.day), v.start || '', v.part, v.kan, v.maybe, v.gig);
  const asked = v.asked ? new Date(v.asked.at * 1000).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  box.innerHTML = `<div class="ndHead"><h3>${icon('equipment')} ${msg('daypanel.gear')}</h3>
      ${v.lines.length ? `<span class="ndBadge" data-open="${v.open > 0}">${v.open ? v.open + ' regelen' : 'Geregeld'}</span>` : ''}</div>
    <p class="small">${v.kan} ${v.kan === 1 ? msg('daypanel.yes') : msg('daypanel.yesMany')}${v.maybe ? `, ${v.maybe} ${msg('agenda.fxMaybe')}` : ''} · ${msg('daypanel.who',{source:v.source === 'bezetting' ? msg('daypanel.lineup') : msg('daypanel.fixed')})}${v.room ? ` · ${uiText('uiAgenda.gedeeldeOefenruimte', { name: esc(v.room.name) })}` : ''}</p>
    ${v.carried ? `<p class="small">${uiText('uiAgenda.begintBijDeLijstVan')} ${esc(fmtDay(v.carried.day))}${uiText('uiAgenda.watJeWeghaaltBlijftOok')}</p>` : ''}
    ${!v.profile ? `<p class="ndWarn">${icon('warn')} <span>${msg('daypanel.gearSetup')} ${may('beheer') ? `<a href="/band/spullen#needs">${msg('daypanel.gearLink')}</a>` : msg('daypanel.gearMember')}</span></p>` :
      v.unmapped.length ? `<p class="ndWarn">${icon('warn')} <span>${v.unmapped.map(r => esc(r)).join(', ')}${uiText('uiAgenda.watIsNodig')} ${may('beheer') ? `<a href="/band/spullen#needs">${uiText('uiAgenda.instellen')}</a>` : ''}</span></p>` : ''}
    ${v.asked && v.changed_since_asked?.length ? `<div class="ndChanged" role="status">${icon('warn')} <div><b>${uiText('uiAgenda.gewijzigdSindsJeHetVroeg')}</b> <span class="small">(${esc(asked)}, ${esc(v.asked.name)})</span>
      <p>${esc(v.changed_since_asked.join(', '))}</p>${edit ? `<button class="sm pri" data-nd="copy">${uiText('uiAgenda.nieuweLijstKopieren')}</button>` : ''}</div></div>` : ''}
    ${v.lines.length ? `<ul class="ndLines">${v.lines.map(row).join('')}</ul>` : `<p class="small">${v.profile ? uiText('uiAgenda.nietsNodigVoorDezeAvond') : ''}</p>`}
    ${v.maybe && maybeLines.length ? `<p class="small">${uiText('uiAgenda.zeiMisschienKomenZeDan')} ${esc(andList(maybeLines.map(l => amount({ ...l, without: [] }, l.maybe!))))}.</p>` : ''}
    ${v.removed.length ? `<details class="ndRemoved"><summary>${uiText('uiAgenda.weggehaaldVoorDezeAvond')}${v.removed.length})</summary><ul>${v.removed.map(l =>
      `<li data-key="${esc(l.key)}"><span>${esc(amount(l, l.n || 1))}</span>${edit ? `<button class="sm" data-nd="restore">${uiText('uiLiedjes.terugzetten')}</button>` : ''}</li>`).join('')}</ul></details>` : ''}
    <details class="ndWho"><summary>${msg('daypanel.counts')}</summary><ul>${v.attendees.map(a => `<li data-member="${a.id ?? 0}">
      <span><b>${esc(a.name)}</b> <span class="small">${a.guest ? uiText('agenda.substitute') : esc(ANSWER[a.answer] ?? a.answer)}</span></span>
      ${edit && !a.guest ? `<span class="seg" role="group" aria-label="${uiAttribute('uiAgenda.telt')} ${esc(a.name)} mee?">${[['true', uiText('uiAgenda.teltMee')], ['false', uiText('uiAgenda.teltNiet')], ['', uiText('uiAgenda.volgensAgenda')]].map(([on, t]) =>
        `<button type="button" class="sm ${String(a.override ?? '') === on ? 'on' : ''}" aria-pressed="${String(a.override ?? '') === on}" data-nd="attend" data-on="${on}">${t}</button>`).join('')}</span>` :
        `<span class="small">${a.counts ? 'telt mee' : a.maybe ? 'misschien' : uiText('uiAgenda.teltNiet2')}</span>`}</li>`).join('')}</ul></details>
    ${edit ? `<div class="row ndActions"><button type="button" class="sm" data-nd="extra">${icon('plus')} ${uiText('uiAgenda.extra')}</button>
      ${v.lines.length || atRehearsal ? `<button type="button" class="sm pri" data-nd="copy">${icon('copy')} ${atRehearsal?uiText('uiAgenda.oefenruimteVragen'):uiText('uiAgenda.lijstVoorDeRuimteKopieren')}</button>` : ''}</div>
      <div class="ndAsk" role="status" hidden>${uiText('uiAgenda.gekopieerdGevraagdAanDeRuimte')} <button type="button" class="sm" data-nd="asked">${uiText('uiAgenda.jaGevraagd')}</button></div>` :
      `<p class="small">${msg('daypanel.bring')} <a href="/ik/profiel#prBrings">${msg('daypanel.profile')}</a>.</p>`}
    ${v.asked ? `<p class="small ndAsked">${uiText('uiAgenda.gevraagdOp')} ${esc(asked)} ${uiText('uiAgenda.door')} ${esc(v.asked.name)}.</p>` : ''}
    ${v.lines.length || atRehearsal ? `<details class="ndPreview"><summary>${uiText('uiAgenda.voorbeeldVanDeTekst')}</summary><pre class="ndText">${esc(text)}</pre></details>` : ''}`;
}

async function send(box: HTMLElement, op: NeedsOp): Promise<boolean> {
  const v = views.get(box);
  if (!v || box.dataset.saving) return false;
  box.dataset.saving = '1';
  try {
    let r = await api<NeedsView & { current?: NeedsView }>('PUT', path(v.event), { rev: v.rev, op });
    if (r.status === 409 && r.j?.current) {
      const cur = r.j.current;
      // Another device saved first. Re-apply unless it changed this same line.
      if (sameLine(v.changes, cur.changes, op) || await modal({ title: uiText('uiAgenda.iemandAndersPasteDezeRegel'), note: uiText('uiAgenda.kiesOfJouwWijzigingToch'), ok: uiText('uiAgenda.mijneOpslaan'), cancel: uiText('uiAgenda.dieVanDeAnderHouden') }) === true)
        r = await api('PUT', path(v.event), { rev: cur.rev, op });
      else { if (box.isConnected) draw(box, cur); return false }
    }
    if (!box.isConnected) return false;
    if (!r.ok) { toast(r.status === 403 ? uiText('uiAgenda.alleenVasteBandledenPassenDe') : uiText('uiAgenda.opslaanLukteNietProbeerHet'), 5000, 'shake'); return false }
    draw(box, r.j);
    return true;
  } finally { delete box.dataset.saving }
}

function sheet(title: string, body: string) {
  const { dialog: d, show: showForm } = formDialog('panel');
  d.className = 'dlg ndSheet';
  d.setAttribute('aria-label', title);
  d.innerHTML = `<header class="jhead"><h2>${esc(title)}</h2><button type="button" aria-label="${uiAttribute('firstcard.close')}" data-s="close">${icon('x')}</button></header>${body}`;
  document.body.append(d);
  d.onclose = () => d.remove();
  d.querySelector('[data-s=close]')!.addEventListener('click', () => d.close());
  showForm({head:d.querySelector<HTMLElement>('header')!});
  return d;
}
const memberOptions = (v: NeedsView, sel = 0) => v.members.map(m => `<option value="${m.id}"${m.id === sel ? ' selected' : ''}>${esc(m.name)}</option>`).join('');

function lineSheet(box: HTMLElement, l: NeedLine) {
  const v = views.get(box)!;
  const extra = v.changes.extras?.find(x => x.id === l.extra);
  const manual = l.extra ? (extra?.who ? 'wij' : v.gig ? l.room : '') : v.changes.who?.[l.key] ? 'wij' : v.changes.room?.[l.key] ?? '';
  const split = v.gig && v.changes.split?.[l.key];
  const how = split ? 'split' : manual === 'wij' || l.who ? 'wij' : manual === 'heeft' || manual === 'navragen' ? manual : l.room === 'heeft' ? 'heeft' : 'open';
  const radio = (value: string, text: string, extraHtml = '') => `<label class="ndRadio"><input type="radio" name="how" value="${value}"${how === value ? ' checked' : ''}> ${text}${extraHtml}</label>`;
  const d = sheet(amount(l, l.n || 1), `<form method="dialog" class="ndForm">
    ${l.unused ? `<p class="small ndUnused">${uiText('uiAgenda.niemandMeerDieDitGebruikt2')}</p>` : ''}
    ${l.for.length ? `<p class="small">${uiText('uiAgenda.nodigVoor')} ${l.for.map(w => esc(w.name) + (w.maybe ? ` ${uiText('uiAgenda.misschien')}` : '')).join(', ')}</p>` : ''}
    ${l.brought.length && !l.who && !split ? `<p class="small">${esc(andList(l.brought.map(w => w.name)))} neemt zelf mee.</p>` : ''}
    <div class="ndCount"><span>${uiText('uiAgenda.aantalDezeAvond')}</span><button type="button" class="sm" data-step="-1" aria-label="${uiAttribute('uiAgenda.eenMinder')}">−</button><output>${l.n}</output><button type="button" class="sm" data-step="1" aria-label="${uiAttribute('uiAgenda.eenMeer')}">+</button></div>
    <fieldset><legend>${uiText('uiAgenda.wieRegeltHet')}</legend>
      ${radio('heeft', v.room ? `${uiText('uiAgenda.deRuimteHeeftHet')}${l.room_has ? ` (${l.room_has} in ${esc(v.room.name)})` : ''}` : uiText('uiAgenda.deRuimteHeeftHet'))}
      ${radio('navragen', uiText('uiAgenda.navragenBijDeRuimte'))}
      ${radio('open', uiText('uiAgenda.nogRegelen'))}
      ${radio('wij', uiText('uiAgenda.nemenWeMee'), ` <select name="who" aria-label="${uiAttribute('uiAgenda.wieNeemtHetMee')}">${memberOptions(v, l.who || extra?.who || app.me?.id || 0)}</select>`)}
      ${v.gig ? radio('split', uiText('gigGear.split')) : ''}
      ${v.gig ? `<div class="ndSplit" hidden>
        <label>${uiText('gigGear.venue')}<input type="number" inputmode="numeric" name="room_n" required min="0" value="${l.ask-l.open}"></label>
        <label>${uiText('gigGear.band')}<input type="number" inputmode="numeric" name="brought_n" required min="0" value="${l.brought_n}"></label>
        <label>${uiText('uiAgenda.wieNeemtHetMee')}<select name="carrier" required>${memberOptions(v, l.brought[0]?.id || app.me?.id || 0)}</select></label>
        <output></output>
      </div>` : ''}
    </fieldset>
    ${v.day >= new Date().toISOString().slice(0, 10) ? `<p class="small"><a href="/band/spullen?dag=${v.day}" data-gear-day>${icon('equipment')} ${uiText('uiAgenda.bandSpullenLenenVoor')} ${esc(fmtDay(v.day))}</a></p>` : ''}
    <p class="small">${uiText('uiAgenda.alleenVoorDezeAvondHet')}</p>
    <div class="row"><button class="pri" value="save">${uiText('firstday.save')}</button>
      ${!l.extra && (l.edited || v.changes.room?.[l.key] || v.changes.who?.[l.key]) ? `<button value="reset" formnovalidate>${uiText('uiAgenda.terugNaarAfgeleid')}</button>` : ''}
      <button value="remove" formnovalidate>${uiText('uiAgenda.weghalenVoorDezeAvond')}</button></div></form>`);
  let n = l.n;
  const out = d.querySelector('output')!;
  const panel = d.querySelector<HTMLElement>('.ndSplit');
  const updateSplit = () => {
    if (!panel) return;
    panel.hidden = !d.querySelector<HTMLInputElement>('[value=split]')!.checked;
    if (!panel.hidden && n < 1) { n = 1; out.textContent = '1' }
    d.querySelector<HTMLSelectElement>('[name=who]')!.hidden = !panel.hidden;
    const room = panel.querySelector<HTMLInputElement>('[name=room_n]')!;
    const band = panel.querySelector<HTMLInputElement>('[name=brought_n]')!;
    room.disabled = band.disabled = panel.hidden;
    panel.querySelector('select')!.disabled = panel.hidden || !band.valueAsNumber;
    const open = n - Number(room.value) - Number(band.value);
    const error = open < 0 ? uiText('gigGear.excess') : '';
    band.setCustomValidity(error);
    panel.querySelector('output')!.textContent = error || uiText('gigGear.open', {open});
  };
  if (panel) {
    updateSplit();
    d.addEventListener('input', updateSplit);
    d.addEventListener('change', updateSplit);
  }
  d.addEventListener('click', e => {
    const step = (e.target as Element).closest<HTMLElement>('[data-step]');
    if (step) {
      const min = panel && !panel.hidden ? 1 : 0;
      n = Math.max(min, Math.min(50, n + Number(step.dataset.step)));
      out.textContent = String(n);
      updateSplit();
    }
  });
  d.querySelector('select')!.addEventListener('change', () => { d.querySelector<HTMLInputElement>('input[value=wij]')!.checked = true });
  d.querySelector('[data-gear-day]')?.addEventListener('click', () => d.close());
  d.querySelector('form')!.addEventListener('submit', async e => {
    e.preventDefault();
    const act = (e.submitter as HTMLButtonElement | null)?.value || 'save';
    const f = new FormData(d.querySelector('form')!), pick = String(f.get('how')), who = Number(f.get('who'));
    if (act === 'save' && pick === 'split') {
      if (n < 1 || n > 50) { toast(uiText('gigGear.excess')); return }
      d.close();
      await send(box, {op:'split', key:l.key, n, room_n:Number(f.get('room_n')), brought_n:Number(f.get('brought_n')), member:Number(f.get('carrier'))});
      return;
    }
    d.close();
    if (l.extra && extra) {
      if (act === 'remove') { await send(box, { op: 'unextra', id: l.extra }); return }
      if (!await send(box, { op: 'extra', id: l.extra, item: { k: extra.k, l: extra.l, n: Math.max(1, n) }, member: pick === 'wij' ? who : 0 })) return;
      if (pick !== 'wij') await send(box, { op: 'room', key: l.key, state: pick === 'open' ? (v.room ? 'niet' : '') : pick });
      return;
    }
    if (act === 'remove') { await send(box, { op: 'remove', key: l.key }); return }
    const ops: NeedsOp[] = [];
    if (act === 'reset') {
      if (l.edited) ops.push({ op: 'count', key: l.key, n: null });
      if (v.changes.room?.[l.key]) ops.push({ op: 'room', key: l.key, state: '' });
      if (v.changes.who?.[l.key]) ops.push({ op: 'who', key: l.key, member: 0 });
    } else {
      if (n !== l.n) ops.push({ op: 'count', key: l.key, n });
      if (pick === 'wij') { if (v.changes.who?.[l.key] !== who) ops.push({ op: 'who', key: l.key, member: who }) }
      else {
        if (v.changes.who?.[l.key]) ops.push({ op: 'who', key: l.key, member: 0 });
        const state = pick === 'open' ? (v.room ? 'niet' : '') : pick;
        if (split || (v.changes.room?.[l.key] ?? '') !== state) ops.push({ op: 'room', key: l.key, state });
      }
    }
    for (const op of ops) if (!await send(box, op)) return;
  });
}

async function extraSheet(box: HTMLElement) {
  const v = views.get(box)!, ks = (await kinds()).filter(k => k.k !== 'overig');
  const d = sheet(uiText('uiAgenda.extraVoorDezeAvond'), `<form method="dialog" class="ndForm">
    <label>${uiText('uiAgenda.wat')}<select name="k">${ks.map(k => `<option value="${k.k}">${esc(k.one)}</option>`).join('')}<option value="overig" selected>${uiText('uiAgenda.ietsAnders')}</option></select></label>
    <label data-label>${uiText('uiAgenda.omschrijving')}<input name="l" maxlength="40" placeholder="${uiAttribute('uiAgenda.bijvCongas')}" autocomplete="off"></label>
    <label>${uiText('uiAgenda.aantal')}<input name="n" type="number" min="1" max="50" value="1"></label>
    <label>${uiText('uiAgenda.wieRegeltHet')}<select name="who"><option value="0">${uiText('uiAgenda.vragenAanDeRuimte')}</option>${v.members.map(m => `<option value="${m.id}">${esc(m.name)} neemt mee</option>`).join('')}</select></label>
    <p class="small">${v.gig ? uiText('gigGear.only') : uiText('uiAgenda.eenExtraBlijftBijVolgende')}</p>
    <div class="row"><button class="pri" value="save">${uiText('firstbook.add')}</button><button value="" formnovalidate>${uiText('firstsub.cancel')}</button></div></form>`);
  const kind = d.querySelector<HTMLSelectElement>('[name=k]')!, label = d.querySelector<HTMLElement>('[data-label]')!;
  const sync = () => { label.hidden = kind.value !== 'overig'; label.querySelector('input')!.required = kind.value === 'overig' };
  kind.onchange = sync; sync();
  label.querySelector('input')!.focus();
  d.querySelector('form')!.addEventListener('submit', async e => {
    e.preventDefault();
    if ((e.submitter as HTMLButtonElement | null)?.value !== 'save') { d.close(); return }
    const f = new FormData(d.querySelector('form')!);
    d.close();
    await send(box, { op: 'extra', item: { k: String(f.get('k')), l: String(f.get('l') || ''), n: Number(f.get('n')) || 1 }, member: Number(f.get('who')) });
  });
}

async function onClick(e: Event) {
  const b = (e.target as Element).closest<HTMLElement>('[data-nd]');
  const box = b?.closest<HTMLElement>('.ndBox');
  if (!b || !box) return;
  const v = views.get(box);
  if (!v) return;
  const key = b.closest<HTMLElement>('[data-key]')?.dataset.key ?? '';
  switch (b.dataset.nd) {
    case 'line': { const l = v.lines.find(x => x.key === key); if (l) lineSheet(box, l); break }
    case 'restore': await send(box, { op: 'restore', key }); break;
    case 'attend': {
      const on = b.dataset.on;
      await send(box, { op: 'attend', member: Number(b.closest<HTMLElement>('[data-member]')!.dataset.member), on: on === '' ? null : on === 'true' });
      box.querySelector<HTMLDetailsElement>('.ndWho')!.open = true;
      break;
    }
    case 'extra': await extraSheet(box); break;
    case 'copy': {
      const text = roomText(v.lines, fmtDay(v.day), v.start || '', v.part, v.kan, v.maybe, v.gig);
      box.dataset.copied = text;
      if (await copy(text)) toast(uiText('uiAgenda.gekopieerdPlakHetInEen'), 5000, 'nod');
      else { const p = box.querySelector<HTMLDetailsElement>('.ndPreview'); if (p) p.open = true; toast(uiText('uiAgenda.kopierenLukteNietSelecteerDe')) }
      const ask = box.querySelector<HTMLElement>('.ndAsk');
      if (ask) { ask.hidden = false; ask.querySelector('button')!.focus() }
      break;
    }
    case 'asked': {
      const r = await api<NeedsView>('POST', path(v.event) + '/asked', { text: box.dataset.copied || roomText(v.lines, fmtDay(v.day), v.start || '', v.part, v.kan, v.maybe, v.gig) });
      if (r.ok && box.isConnected) { draw(box, r.j); toast(uiText('uiAgenda.bewaardZoZieJeWat'), 4000, 'nod') }
      else toast(uiText('firstchannel.saveError'), 4000, 'shake');
      break;
    }
  }
}

// ---------- Band → Spullen: the band profile ----------

let profileTurn = 0;
export async function showNeedsProfile(box: HTMLElement) {
  const n = ++profileTurn, who = owner();
  const [r, up] = await Promise.all([api<ProfileView>('GET', '/api/needs/profile', undefined, true), api<NeedsView[]>('GET', '/api/needs/upcoming', undefined, true)]);
  if (n !== profileTurn || who !== owner() || !box.isConnected) return;
  if (!r.ok) { box.innerHTML = ''; return }
  upcoming.set(box, up.ok ? up.j : []);
  drawProfile(box, r.j);
  if (location.hash === '#needs' && !box.dataset.scrolled) { box.dataset.scrolled = '1'; box.querySelector('#needs')?.scrollIntoView({ block: 'start' }) }
}

// ---------- Band → Spullen: who brings what to the next rehearsals ----------

const upcoming = new WeakMap<HTMLElement, NeedsView[]>();
/** Who takes a line along: the member set for it, else who brings their own. */
function bringers(v: NeedsView, l: NeedLine): NeedWho[] {
  if (l.who) { const m = v.members.find(x => x.id === l.who); return m ? [{ id: l.who, name: m.name }] : [] }
  return l.brought;
}
function nightCard(v: NeedsView) {
  const coming = v.attendees.filter(a => a.counts);
  const row = (l: NeedLine) => {
    const who = bringers(v, l), open = l.open > 0;
    const state = who.length && !open ? `${avatarStack(who.map(w => ({ id: w.id ?? 0, name: w.name })), 22, 4)}<span>${esc(andList(who.map(w => w.name)))}</span>` : `<span>${esc(status(l))}</span>`;
    return `<li data-key="${esc(l.key)}" data-open="${open}"><span class="ndMark">${icon(open ? 'open' : 'check')}</span>
      <span class="ndWhat">${esc(l.n ? amount(l, l.n) : `${uiText('agenda.maybe')} ` + amount(l, l.maybe ?? 0))}</span><span class="ndWho2">${state}</span></li>`;
  };
  return `<article class="ndNight" data-event="${v.event}">
    <a class="ndNightHead" href="${needsHref(v.event)}"><span class="ndDate"><b>${esc(fmtDay(v.day))}</b><span class="small">${esc(v.start || (v.part === 'middag' ? 'middag' : 'avond'))}</span></span>
      <span class="ndComing">${avatarStack(coming.map(a => ({ id: a.id ?? 0, name: a.name })), 24, 6)}<span class="small">${coming.length} ${coming.length === 1 ? 'komt' : 'komen'}</span></span>
      ${v.lines.length ? `<span class="ndBadge" data-open="${v.open > 0}">${v.open ? v.open + ' regelen' : 'Geregeld'}</span>` : ''}</a>
    ${v.lines.length ? `<ul class="ndCheck">${v.lines.map(row).join('')}</ul>` : v.profile ? `<p class="small ndNone">${uiText('uiAgenda.nietsNodigVoorDezeAvond')}</p>` : ''}
  </article>`;
}
function upcomingHtml(box: HTMLElement) {
  const list = upcoming.get(box) ?? [];
  return `<section class="ndUp" id="wieneemtwat" aria-labelledby="ndUpH"><h3 id="ndUpH">${icon('equipment')} ${uiText('uiAgenda.wieNeemtWatMee')}</h3>
    ${list.length ? `<p class="small">${list.some(v => v.profile) ? uiText('uiAgenda.deKomendeRepetitiesWatEr')
        : uiText('uiAgenda.deKomendeRepetitiesEnWie')}</p>
      <div class="ndNights">${list.map(nightCard).join('')}</div>`
      : `<p class="small">${uiText('uiAgenda.geenRepetitieInDeKomende')}</p>`}</section>`;
}

const profiles = new WeakMap<HTMLElement, ProfileView>();
function drawProfile(box: HTMLElement, p: ProfileView) {
  profiles.set(box, p);
  const edit = may('beheer') && !readonly();
  const ks = p.kinds;
  const roleRow = (r: string) => {
    const items = p.profile.roles[r], sugg = p.suggest[r];
    const text = !items ? uiText('uiAgenda.nogNietIngesteld') + (sugg ? ` · ${msg('guess.needs', { items: sugg.map(i => itemText(i, ks)).join(', ') })}` : '') : items.length ? items.map(i => itemText(i, ks)).join(', ') : uiText('uiAgenda.nietsNodig');
    return `<li class="ndRole" data-role="${esc(r)}" data-set="${!!items}"><span class="ndRoleName">${roleIcon(r)}${esc(r)}</span><span class="small">${esc(text)}</span>
      ${edit ? `<button type="button" class="sm" data-np="edit">${items ? uiText('setlist.edit') : 'Instellen'}</button>` : ''}<div class="ndEditor" hidden></div></li>`;
  };
  const plot = p.plot;
  const open = Object.keys(p.suggest);
  box.innerHTML = `${upcomingHtml(box)}<section class="ndProfile" id="needs"><h3>${uiText('uiAgenda.watWeMeestalNodigHebben')}</h3>
    <p class="small">${uiText('uiAgenda.geldtVoorElkeRepetitiePer')}</p>
    ${edit && open.length ? `<div class="ndSuggest" role="group" aria-label="${uiAttribute('search.proposeHead')}"><span><b>${open.length === 1 ? '1 rol' : open.length + ' rollen'} ${uiText('uiAgenda.nogNietIngesteld')}</b><span class="small"> · ${esc(andList(open))}${uiText('uiAgenda.neemDeVoorstellenOverEn')}</span></span>
      <button type="button" class="sm pri" data-np="suggested">${icon('check')} ${uiText('uiAgenda.voorstellenOvernemen')}</button></div>` : ''}
    <h4>${uiText('uiAgenda.perRol')}</h4>${p.roles.length ? `<ul class="ndRoles">${p.roles.map(roleRow).join('')}</ul>` : `<p class="small">${uiText('uiAgenda.nogGeenRollenInDe')}</p>`}
    <h4>${uiText('uiAgenda.altijdErbij')}</h4><ul class="ndRoles"><li class="ndRole" data-role="" data-set="true"><span class="ndRoleName">${uiText('uiAgenda.vast')}</span><span class="small">${esc(p.profile.extras.map(i => itemText(i, ks)).join(', ') || uiText('uiAgenda.nietsVastBijvMonitorsOf'))}</span>
      ${edit ? `<button type="button" class="sm" data-np="edit">${uiText('setlist.edit')}</button>` : ''}<div class="ndEditor" hidden></div></li></ul>
    ${plot ? `<div class="ndPlot"><p class="small">${uiText('uiAgenda.volgensHetPodiumplan')} ${esc(Object.entries(plot.counts).map(([k, n]) => { const kd = ks.find(x => x.k === k); return kd ? `${n} ${n === 1 ? kd.one : kd.many}` : '' }).filter(Boolean).join(', '))}.</p>
      ${plot.add.length ? `<p class="small">${uiText('uiAgenda.meerDanHetProfielBij')} ${esc(plot.add.map(i => itemText(i, ks)).join(', '))}${uiText('uiAgenda.overnemenZetDatBijAltijd')}</p>${edit ? `<button type="button" class="sm" data-np="plot">${uiText('uiAgenda.overnemenUitPodiumplan')}</button>` : ''}` :
        `<p class="small">${uiText('uiAgenda.hetProfielDektHetPodiumplan')}</p>`}</div>` : ''}</section>`;
}

function editorHtml(items: Item[], ks: Kind[], role: boolean) {
  const opt = (it: Item) => ks.map(k => `<option value="${k.k}"${k.k === it.k ? ' selected' : ''}>${esc(k.k === 'overig' ? uiText('uiAgenda.ietsAnders') : k.one)}</option>`).join('');
  const row = (it: Item) => `<div class="ndItem"><select name="k" aria-label="${uiAttribute('uiAgenda.wat')}">${opt(it)}</select>
    <input name="l" maxlength="40" placeholder="${uiAttribute('uiAgenda.wat2')}" aria-label="${uiAttribute('uiAgenda.omschrijving')}" value="${esc(it.l ?? '')}"${it.k === 'overig' ? '' : ' hidden'}>
    <input name="n" type="number" min="1" max="50" value="${it.n || 1}" aria-label="${uiAttribute('uiAgenda.aantal')}"><button type="button" class="sm" data-np="del" aria-label="${uiAttribute('firstbook.remove')}">${icon('x')}</button></div>`;
  return `<form class="ndItems">${items.map(row).join('')}<template>${row({ k: role ? 'versterker:gitaar' : 'monitor', n: 1 })}</template>
    <button type="button" class="sm" data-np="add">${icon('plus')} ${uiText('uiAgenda.ietsToevoegen')}</button>
    <div class="row"><button class="sm pri" value="save">${uiText('firstday.save')}</button>${role ? `<button class="sm" value="none">${uiText('uiAgenda.nietsNodig2')}</button>` : ''}<button type="button" class="sm" data-np="cancel">${uiText('firstsub.cancel')}</button></div></form>`;
}
const readItems = (f: HTMLElement): Item[] => [...f.querySelectorAll<HTMLElement>('.ndItem')].map(row => ({
  k: row.querySelector<HTMLSelectElement>('[name=k]')!.value, n: Number(row.querySelector<HTMLInputElement>('[name=n]')!.value) || 1,
  l: row.querySelector<HTMLInputElement>('[name=l]')!.value.trim() || undefined,
}));

async function saveProfile(box: HTMLElement, body: Record<string, unknown>, part: (p: ProfileView) => unknown): Promise<boolean> {
  const p = profiles.get(box)!;
  let r = await api<ProfileView & { current?: ProfileView }>('PUT', '/api/needs/profile', { ...body, rev: p.rev });
  if (r.status === 409 && r.j?.current) {
    const cur = r.j.current;
    if (JSON.stringify(part(p) ?? null) === JSON.stringify(part(cur) ?? null)) r = await api('PUT', '/api/needs/profile', { ...body, rev: cur.rev });
    else { drawProfile(box, cur); toast(uiText('uiAgenda.iemandAndersPasteDitNet'), 6000, 'shake'); return false }
  }
  if (!r.ok) { toast(r.status === 400 ? uiText('uiAgenda.controleerDeRegelsElkeRegel') : uiText('firstday.failedSave'), 5000, 'shake'); return false }
  kindCache = null;
  if (box.isConnected) drawProfile(box, r.j);
  return true;
}

function onProfileClick(e: Event) {
  const b = (e.target as Element).closest<HTMLElement>('[data-np]');
  const box = b?.closest<HTMLElement>('#bNeeds');
  if (!b || !box) return;
  const p = profiles.get(box);
  if (!p) return;
  const li = b.closest<HTMLElement>('.ndRole'), ed = li?.querySelector<HTMLElement>('.ndEditor');
  switch (b.dataset.np) {
    case 'edit': {
      if (!li || !ed) return;
      const role = li.dataset.role!;
      const items = role ? p.profile.roles[role] ?? p.suggest[role] ?? [] : p.profile.extras;
      ed.innerHTML = editorHtml(items, p.kinds, !!role); ed.hidden = false; b.hidden = true;
      ed.querySelector<HTMLElement>('select,button')?.focus();
      break;
    }
    case 'add': { const f = b.closest('form')!; b.before((f.querySelector('template') as HTMLTemplateElement).content.cloneNode(true)); break }
    case 'del': b.closest('.ndItem')?.remove(); break;
    case 'cancel': drawProfile(box, p); break;
    case 'plot': void saveProfile(box, { plot: true }, x => x.profile.extras); break;
    case 'suggested': void saveProfile(box, { suggested: true }, x => x.profile.roles).then(ok => ok && toast(uiText('uiAgenda.voorstellenOvergenomenPasPerRol'), 5000, 'nod')); break;
  }
}

// ---------- Ik → Mijn profiel: what I bring ----------

interface BringRole { role: string; usual: boolean; set: boolean; options: { k: string; label: string }[]; brings: string[] }
export async function showBrings(box: HTMLElement) {
  if (!full()) { box.innerHTML = ''; return } // only a lid or invaller brings gear to a rehearsal
  const who = owner();
  const r = await api<BringRole[]>('GET', '/api/needs/brings', undefined, true);
  if (!box.isConnected || who !== owner() || !r.ok) return;
  box.innerHTML = r.j.length ? `<h3>${uiText('uiAgenda.watNeemJeZelfMee')}</h3>
    <p class="small">${uiText('uiAgenda.perRolWatJeAanvinkt')}</p>
    ${r.j.map(b => `<fieldset class="ndBring" data-role="${esc(b.role)}"><legend>${roleIcon(b.role)}${esc(b.role)}${b.usual ? '' : ' <span class="small">soms</span>'}</legend>
      ${b.options.length ? b.options.map(o => `<label><input type="checkbox" value="${esc(o.k)}"${b.brings.includes(o.k) ? ' checked' : ''}> ${esc(o.label)}</label>`).join('') :
        `<span class="small">${b.set ? uiText('uiAgenda.hiervoorIsNietsNodig') : uiText('uiAgenda.deBandHeeftNogNiet')}</span>`}</fieldset>`).join('')}` : '';
}
// One save per role at a time; quick ticks send the latest state afterwards.
async function onBringChange(e: Event) {
  const input = (e.target as Element).closest<HTMLInputElement>('.ndBring input');
  if (!input) return;
  const set = input.closest<HTMLElement>('.ndBring')!, box = set.closest<HTMLElement>('#prBrings')!;
  if (set.dataset.saving) { set.dataset.again = '1'; return }
  set.dataset.saving = '1';
  try {
    do {
      delete set.dataset.again;
      const kinds = [...set.querySelectorAll<HTMLInputElement>('input:checked')].map(i => i.value);
      const r = await api('PUT', '/api/needs/brings', { role: set.dataset.role, kinds });
      if (!r.ok) { toast(uiText('firstday.failedSave'), 4000, 'shake'); void showBrings(box); return }
    } while (set.dataset.again);
  } finally { delete set.dataset.saving }
}

// ---------- Rehearsal: what stands in a shared room ----------

export async function fillRoomGear(root: HTMLElement) {
  const boxes = [...root.querySelectorAll<HTMLElement>('.ndRoomGear')];
  if (!boxes.length) return;
  const ks = await kinds();
  for (const el of boxes) {
    const gear: Item[] = JSON.parse(el.dataset.gear || '[]');
    el.innerHTML = `<h4>${uiText('uiAgenda.watStaatEr')}</h4><p>${esc(gear.map(i => itemText(i, ks)).join(', ') || uiText('uiAgenda.nogNietsIngevuld'))}</p>
      <p class="small">${uiText('uiAgenda.eenLijstVoorDeRuimte')}</p>
      ${may('beheer') && !readonly() ? `<details><summary>${uiText('setlist.edit')}</summary>${editorHtml(gear, ks, false).replace(`<button class="sm" value="none">${uiText('uiAgenda.nietsNodig2')}</button>`, '').replace(/<button type="button" class="sm" data-np="cancel">[^<]*<\/button>/, '')}</details>` : ''}`;
  }
  if (root.dataset.gearBound) return;
  root.dataset.gearBound = '1';
  root.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLElement>('.ndRoomGear [data-np]');
    if (!b) return;
    if (b.dataset.np === 'add') { const f = b.closest('form')!; b.before((f.querySelector('template') as HTMLTemplateElement).content.cloneNode(true)) }
    if (b.dataset.np === 'del') b.closest('.ndItem')?.remove();
  });
  root.addEventListener('change', e => itemKind(e));
  root.addEventListener('submit', async e => {
    const f = (e.target as Element).closest<HTMLFormElement>('.ndRoomGear form');
    if (!f) return;
    e.preventDefault(); e.stopPropagation();
    const el = f.closest<HTMLElement>('.ndRoomGear')!;
    const r = await api('PUT', `/api/rooms/${el.dataset.room}/gear`, { rev: Number(el.dataset.rev), gear: readItems(f) });
    if (r.status === 409) { toast(uiText('uiAgenda.eenAndereBandPasteDe'), 6000, 'shake'); root.dispatchEvent(new Event('rooms-reload')); return }
    if (!r.ok) { toast(r.status === 400 ? uiText('uiAgenda.controleerDeRegelsElkeRegel') : uiText('firstday.failedSave'), 5000, 'shake'); return }
    toast(uiText('uiAgenda.bewaardVoorIedereenInDeze'), 4000, 'nod');
    root.dispatchEvent(new Event('rooms-reload'));
  }, true);
}
function itemKind(e: Event) {
  const sel = (e.target as Element).closest<HTMLSelectElement>('.ndItem [name=k]');
  if (!sel) return;
  const label = sel.parentElement!.querySelector<HTMLInputElement>('[name=l]')!;
  label.hidden = sel.value !== 'overig';
  if (!label.hidden) label.focus();
}

// ---------- Planner chip and Vandaag ----------

/** Fill the "Spullen" chips on rehearsal cards (Planner day panel). */
export async function fillNeedsChips(root: HTMLElement) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>('[data-needs]:not([data-filled])')) {
    a.dataset.filled = '1';
    const r = await api<NeedsView>('GET', path(Number(a.dataset.needs)), undefined, true);
    if (!a.isConnected || !r.ok || !r.j.lines.length) continue;
    a.innerHTML = `${icon('equipment')} ${r.j.open ? uiText('socialMsg.gearOpen', {count:r.j.open}) : uiText('socialMsg.gearReady')}`;
    a.dataset.open = String(r.j.open > 0);
    a.hidden = false;
  }
}

export interface NeedsTask { event: number; day: string; part: string; open: number }
export const taskTitle = (t: NeedsTask) => 'Spullen regelen · ' + fmtDay(t.day);
export const taskHint = (t: NeedsTask) => `${t.open} ${uiText('uiAgenda.nogTeRegelenVoorDe')}`;

export function initNeeds() {
  const style = document.createElement('style'); style.textContent = styles; document.head.append(style);
  document.addEventListener('click', e => {
    void onClick(e); onProfileClick(e);
  });
  document.addEventListener('change', e => { void onBringChange(e); itemKind(e) });
  document.addEventListener('submit', e => {
    const f = (e.target as Element).closest<HTMLFormElement>('#bNeeds .ndItems');
    if (!f) return;
    e.preventDefault();
    const box = f.closest<HTMLElement>('#bNeeds')!, role = f.closest<HTMLElement>('.ndRole')!.dataset.role!;
    const none = (e.submitter as HTMLButtonElement | null)?.value === 'none';
    const items = none ? [] : readItems(f);
    if (role) void saveProfile(box, { role, items }, p => p.profile.roles[role]);
    else void saveProfile(box, { extras: items }, p => p.profile.extras);
  });
  onLive(e => {
    if (e.type !== 'changed' || !['planner', 'needs', 'agenda', 'songroles', 'members', 'rooms', 'setlists'].includes(e.topic ?? '')) return;
    const box = document.querySelector<HTMLElement>('.view.active .ndBox') ?? document.querySelector<HTMLElement>('.ndBox');
    if (box && !box.dataset.saving && !document.querySelector('dialog.ndSheet')) void showNeeds(box);
    const prof = document.querySelector<HTMLElement>('#bNeeds');
    if (prof && !prof.hidden && !prof.querySelector('.ndEditor:not([hidden])') && ['needs', 'members', 'stageplot', 'planner', 'agenda', 'songroles'].includes(e.topic ?? '')) void showNeedsProfile(prof);
  });
}

const styles = `
.ndBox{container-type:inline-size;display:grid;gap:10px;padding:14px;border:1px solid var(--line);border-radius:14px;background:var(--bg);margin:10px 0;scroll-margin-top:70px}
.ndBox h3,.ndProfile h3{margin:0;display:flex;align-items:center;gap:8px}
.ndBox p{margin:0}
.ndHead{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ndBadge{padding:4px 10px;border-radius:20px;font-size:13px;font-weight:600;color:light-dark(#216036,#91e8a9);background:light-dark(#e9f5e9,#183321)}
.ndBadge[data-open=true]{color:var(--accent-text);background:var(--card)}
.ndLines{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.ndLine{width:100%;min-height:48px;display:grid;grid-template-columns:auto 1fr auto;gap:10px;align-items:center;text-align:left;padding:8px 10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:inherit}
.ndLine:disabled{opacity:1;cursor:default}
.ndLine small{display:block;color:var(--mut)}
.ndWhat{min-width:0;overflow-wrap:anywhere}
.ndLines [data-open=true] .ndMark,.ndLines [data-open=true] .ndState{color:var(--accent-text)}
.ndState{font-size:14px;text-align:right}
.ndState.ndGig{max-width:34ch;overflow-wrap:anywhere}
.ndUnused{color:var(--warn,#b3541e);font-weight:600}
.ndWarn,.ndChanged{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-radius:10px;background:var(--card)}
.ndChanged{border:1px solid var(--accent-text)}
.ndChanged p{margin:4px 0 8px}
.ndWho ul,.ndRemoved ul{list-style:none;padding:0;margin:6px 0 0;display:grid;gap:6px}
.ndWho li,.ndRemoved li{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.ndBox summary,.ndRoomGear summary{cursor:pointer;min-height:40px;display:flex;align-items:center;gap:8px;list-style:none}
.ndBox summary::-webkit-details-marker,.ndRoomGear summary::-webkit-details-marker{display:none}
.ndBox summary::before,.ndRoomGear summary::before{content:"";flex:none;width:7px;height:7px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(-45deg);transition:transform .15s}
.ndBox details[open]>summary::before,.ndRoomGear details[open]>summary::before{transform:rotate(45deg)}
@media (prefers-reduced-motion:reduce){.ndBox summary::before,.ndRoomGear summary::before{transition:none}}
.ndText{white-space:pre-wrap;font:inherit;font-size:14px;background:var(--card);padding:10px;border-radius:10px;margin:6px 0 0}
.ndActions button,.ndAsk button,.ndBox .seg button{min-height:44px}
.ndSheet{max-width:min(480px,calc(100vw - 24px))}
.ndForm{display:grid;gap:12px}
.ndForm label{display:grid;gap:4px}
.ndForm :is(input,select){min-height:44px;font-size:16px}
.ndForm fieldset{display:grid;gap:6px;border:1px solid var(--line);border-radius:10px;padding:10px}
.ndRadio{display:flex!important;align-items:center;gap:8px;flex-wrap:wrap;min-height:40px}
.ndRadio input{min-height:auto;width:20px;height:20px}
.ndSplit:not([hidden]){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.ndSplit label:nth-child(3),.ndSplit output{grid-column:1/-1}
.ndSplit label,.ndSplit input,.ndSplit select{min-width:0;width:100%}
.ndCount{display:flex;align-items:center;gap:10px}
.ndCount span{flex:1}
.ndCount output{min-width:2ch;text-align:center;font-weight:700;font-size:18px}
.ndCount button{min-width:44px;min-height:44px}
#bNeeds{scroll-margin-top:70px}
.ndUp{display:grid;gap:8px;padding-bottom:14px;margin-bottom:12px;border-bottom:1px solid var(--line)}
.ndUp h3{margin:0;display:flex;align-items:center;gap:8px}
.ndUp p{margin:0}
.ndNights{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}
.ndNight{border:1px solid var(--line);border-radius:12px;background:var(--bg);overflow:hidden}
.ndNightHead{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;color:inherit;text-decoration:none;min-height:48px}
.ndNightHead:not(:last-child){border-bottom:1px solid var(--line)}
.ndNone{padding:8px 12px}
.ndNightHead:hover{background:var(--card)}
.ndDate{display:grid;line-height:1.2;min-width:84px}
.ndComing{display:flex;align-items:center;gap:6px;flex:1}
.ndCheck{list-style:none;margin:0;padding:4px 12px 8px;display:grid}
.ndCheck li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;align-items:center;min-height:38px;border-bottom:1px dashed var(--line)}
.ndCheck li:last-child{border-bottom:0}
.ndCheck .ndMark .ic{width:16px;height:16px}
.ndCheck [data-open=true] .ndMark,.ndCheck [data-open=true] .ndWho2{color:var(--accent-text)}
.ndCheck [data-open=false] .ndMark{color:light-dark(#216036,#91e8a9)}
.ndWho2{display:flex;align-items:center;gap:6px;font-size:14px;text-align:right;justify-content:flex-end}
.ndSuggest{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:space-between;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card)}
.ndSuggest button{min-height:44px}
.ndProfile{display:grid;gap:8px;padding-bottom:12px;border-bottom:1px solid var(--line)}
.ndProfile h4{margin:6px 0 0}
.ndRoles{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.ndRole{display:grid;grid-template-columns:minmax(90px,auto) 1fr auto;gap:8px;align-items:center;padding:8px 10px;border-radius:10px;background:var(--card)}
.ndRole[data-set=false] .small{color:var(--accent-text)}
.ndRoleName{display:flex;align-items:center;gap:6px;font-weight:600}
.ndRole button{min-height:44px}
.ndEditor{grid-column:1/-1}
.ndItems{display:grid;gap:8px}
.ndItem{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 70px auto;gap:6px;align-items:center}
.ndItem :is(select,input){min-height:44px;font-size:16px;min-width:0}
.ndItem [hidden]{display:none}
.ndItem select:only-of-type{grid-column:span 1}
.ndBring{border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin:0 0 8px;display:flex;flex-wrap:wrap;gap:6px 16px}
.ndBring legend{display:flex;gap:6px;align-items:center;font-weight:600}
.ndBring label{display:flex;gap:6px;align-items:center;min-height:40px}
.ndRoomGear{display:grid;gap:6px;margin:8px 0}
.ndRoomGear h4,.ndRoomGear p{margin:0}
.plneeds{display:inline-flex;align-items:center;gap:4px}
.plneeds[data-open=true]{color:var(--accent-text);font-weight:600}
@container (max-width:520px){.ndLine{grid-template-columns:auto minmax(0,1fr)}.ndState{grid-column:2;text-align:left;font-weight:600}}
@media (max-width:560px){.ndNights{grid-template-columns:minmax(0,1fr)}.ndItem{grid-template-columns:minmax(0,1fr) 64px auto}.ndItem [name=l]{grid-column:1/-1;order:3}.ndRole{grid-template-columns:1fr auto}.ndRole>.small{grid-column:1/-1;order:3}.ndEditor{order:4}}
`;
