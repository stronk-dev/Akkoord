// Credits en rechten (DESIGN §9c, UX §4h): per song the composers,
// lyricists and arrangers with their shares, proposed and accepted by the
// members named; own work or cover; the registration checklist (Buma/Stemra
// work, Sena and ISRC per published take). The page /band/rechten lists the
// band's songs, what waits for you, the gigs whose Buma setlist is due, and
// the CSV of all credits. Band-internal: lid and invaller only.

import { esc, api, app, toast, inspector, inspectorOpen, full, bp, nav, on } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { ROLES, ROLE_NL, evenSplit, checkLines, parsePct, fmtPct, roleSums, roleLine, type Line, type Role } from './splits.ts';
import { markPlayed, fmtDay, type Played } from './played.ts';

interface CLine extends Line { accepted?: boolean }
interface CreditSet { id: number; song: number; state: 'voorstel' | 'akkoord'; proposed_by: string; proposer?: number; note?: string; origin?: string; created_at: number; decided_at?: number; lines: CLine[]; pending: number[] }
interface TakeR { recording: number; name: string; day: string; duration: number; isrc: string; sena_at?: string }
interface SongRights { song: number; title: string; artist: string; own: boolean | null; is_own: boolean; buma_work: string; buma_at?: string; current: CreditSet | null; proposal: CreditSet | null; takes: TakeR[] }
interface BumaOpen { played: number; day: string; place: string; left: number }
interface MemberLite { id: number; name: string; tier?: string }

const pill = (s: string) => `<span class="rtst" data-state="${esc(s)}">${esc(s)}</span>`;
const ownLabel = (own: boolean) => own ? 'Eigen werk' : 'Cover';

let members: MemberLite[] = [];
async function loadMembers() {
  const r = await api<MemberLite[]>('GET', '/api/members', undefined, true);
  if (r.ok) members = r.j.filter(m => !m.tier || m.tier === 'lid' || m.tier === 'invaller');
  return members;
}

function css() {
  if (document.getElementById('rightsCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'rightsCss', textContent: CSS }));
}

/** The credits as lines per role: "Muziek: Anna 50%, Bas 50%". */
function setHtml(c: CreditSet) {
  return `<dl class="rtset">${ROLES.filter(r => c.lines.some(l => l.role === r)).map(r =>
    `<dt>${ROLE_NL[r]}</dt><dd>${c.lines.filter(l => l.role === r).map(l => `<span class="rtname${l.member && c.state === 'voorstel' ? (l.accepted ? ' ok' : ' wait') : ''}">${esc(l.name)} <span class="small">${fmtPct(l.share)}%</span>${l.member && c.state === 'voorstel' ? (l.accepted ? ` ${icon('check')}` : '') : ''}</span>`).join('')}</dd>`).join('')}</dl>`;
}

// ---------- the song's Meer panel ----------
/** Fill `el` with a short credits summary and a button to open them. */
export async function rightsInto(el: HTMLElement, song: number) {
  if (!full()) { el.innerHTML = ''; return }
  css();
  const r = await api<SongRights>('GET', `/api/songs/${song}/credits`, undefined, true);
  if (!r.ok) { el.innerHTML = ''; return }
  const s = r.j, c = s.current ?? s.proposal;
  el.innerHTML = `<h3>Credits</h3>
    ${c ? `<p class="small">${ROLES.filter(x => c.lines.some(l => l.role === x)).map(x => `${ROLE_NL[x]}: ${esc(roleLine(c.lines, x))}`).join(' · ')} ${pill(c.state)}</p>` : '<p class="small">Nog niet ingevuld: wie schreef muziek en tekst?</p>'}
    ${s.proposal && s.proposal.pending.includes(app.me?.id ?? 0) ? '<p class="small rtwait">Er ligt een voorstel dat op jou wacht.</p>' : ''}
    <button data-a="credits">${icon('users')} Credits en rechten</button>`;
  el.querySelector<HTMLElement>('[data-a=credits]')!.onclick = e => { e.stopPropagation(); openCredits(song) };
}

// ---------- the Credits inspector ----------
let cur: SongRights | null = null, draft: CLine[] | null = null, note = '';

/** Open the credits of a song in the inspector. */
export async function openCredits(song: number) {
  css();
  const b = inspector('Credits en rechten', () => { cur = null; draft = null });
  b.innerHTML = '<p class="small">Laden…</p>';
  const [r] = await Promise.all([api<SongRights>('GET', `/api/songs/${song}/credits`), loadMembers()]);
  if (!r.ok) { b.innerHTML = '<p class="small">Laden lukte niet.</p>'; return }
  cur = r.j; draft = null; note = '';
  b.onclick = click; b.oninput = input; b.onchange = change;
  draw();
}

function draw() {
  const s = cur, b = document.getElementById('inspB');
  if (!s || !b) return;
  const me = app.me?.id ?? 0, p = s.proposal, c = s.current;
  const waits = (x: CreditSet) => x.pending.map(id => members.find(m => m.id === id)?.name ?? 'oud lid').join(', ');
  b.innerHTML = `<div class="rt" id="rtBox" data-song="${s.song}">
    <p class="rthead"><b>${esc(s.title || 'Naamloos')}</b>${s.artist ? ` <span class="small">${esc(s.artist)}</span>` : ''}</p>
    <div class="seg" role="group" aria-label="Soort werk">${[true, false].map(o => `<button type="button" data-own="${o ? 1 : 0}" class="${s.is_own === o ? 'on' : ''}" aria-pressed="${s.is_own === o}">${ownLabel(o)}</button>`).join('')}</div>
    ${s.own === null ? `<p class="small">${s.artist ? 'Staat als cover, omdat er een artiest bij staat.' : 'Staat als eigen werk, omdat er geen artiest bij staat.'} Klopt dat niet? Kies hierboven.</p>` : ''}
    ${!s.is_own ? '<p class="small">Een cover: vul de oorspronkelijke componisten en tekstschrijvers in. Zo staan ze goed op de Buma-setlijst.</p>' : ''}
    <h3>Credits ${c ? pill('akkoord') : ''}</h3>
    ${c ? setHtml(c) + `<p class="small">${c.origin ? `Meegekomen uit ${esc(c.origin)}. ` : ''}${c.proposed_by ? `Voorgesteld door ${esc(c.proposed_by)}` : ''}${c.decided_at ? `, akkoord sinds ${esc(fmtDay(new Date(c.decided_at * 1000).toISOString().slice(0, 10)))}` : ''}.</p>` : (p ? '' : '<p class="small">Nog geen credits.</p>')}
    ${p ? `<section class="rtprop" id="rtProp"><h3>${c ? 'Wijziging' : 'Voorstel'} ${pill('voorstel')}</h3>${setHtml(p)}
      ${p.note ? `<p class="small">“${esc(p.note)}”</p>` : ''}
      <p class="small">Van ${esc(p.proposed_by || 'iemand')}. ${p.pending.length ? `Wacht op: <b>${esc(waits(p))}</b>.` : ''}</p>
      ${p.pending.includes(me) ? `<div class="row"><button class="pri" data-a="accept">${icon('check')} Akkoord</button><span class="small">Niet eens? Stel zelf een wijziging voor.</span></div>` : ''}</section>` : ''}
    ${draft ? editorHtml() : `<div class="row"><button data-a="edit">${icon('pencil')} ${c || p ? 'Wijziging voorstellen' : 'Credits invullen'}</button></div>`}
    ${s.is_own ? `<h3>Registratie</h3>
    <div class="rtreg">
      <label class="rtchk"><input type="checkbox" data-r="buma"${s.buma_at ? ' checked' : ''}> Aangemeld bij Buma/Stemra</label>
      <input type="date" data-r="buma_at" value="${esc(s.buma_at ?? '')}" aria-label="Aangemeld op"${s.buma_at ? '' : ' hidden'}>
      <input data-r="buma_work" maxlength="40" value="${esc(s.buma_work)}" placeholder="Werknummer" aria-label="Buma werknummer">
    </div>
    <h4>Opnames (Sena en ISRC)</h4>
    ${s.takes.length ? `<ul class="rttakes">${s.takes.map(t => `<li data-rec="${t.recording}"><span class="rttk"><a href="/opnames/${t.recording}">${esc(t.name || 'Take')}</a> <span class="small">${esc(fmtDay(t.day, { day: 'numeric', month: 'short', year: 'numeric' }))}</span></span>
      <input data-t="isrc" maxlength="15" value="${esc(t.isrc)}" placeholder="ISRC, bv. NL-A1B-26-00001" aria-label="ISRC">
      <label class="rtchk"><input type="checkbox" data-t="sena"${t.sena_at ? ' checked' : ''}> Sena</label>
      <input type="date" data-t="sena_at" value="${esc(t.sena_at ?? '')}" aria-label="Bij Sena aangemeld op"${t.sena_at ? '' : ' hidden'}></li>`).join('')}</ul>`
      : '<p class="small">Nog geen gepubliceerde takes van dit liedje. Een take die jullie uitbrengen krijgt hier een ISRC.</p>'}` : ''}
    <p class="small rtnote">${icon('lock')} Alleen voor leden en invallers: credits staan nooit in deellinks, ruimtes of bij aanhang. Indienen bij Buma, Stemra en Sena doe je zelf op hun site.</p>
  </div>`;
}

function editorHtml() {
  const d = draft!, sums = roleSums(d);
  const opts = (sel?: number) => members.map(m => `<option value="${m.id}"${m.id === sel ? ' selected' : ''}>${esc(m.name)}</option>`).join('') + `<option value="0"${sel ? '' : ' selected'}>Andere naam…</option>`;
  return `<form class="rted" id="rtEd" onsubmit="return false">
    ${ROLES.map(r => `<fieldset class="rtrole" data-role="${r}"><legend>${ROLE_NL[r]} <span class="rtsum${!d.some(l => l.role === r) ? '' : sums[r] === 10000 ? ' ok' : ' bad'}" data-sum="${r}">${d.some(l => l.role === r) ? fmtPct(sums[r] / 100) + '%' : ''}</span></legend>
      ${d.map((l, i) => l.role !== r ? '' : `<div class="rtline" data-i="${i}">
        <select data-f="who" aria-label="Wie">${opts(l.member)}</select>
        <input data-f="name" maxlength="80" value="${esc(l.member ? '' : l.name)}" placeholder="Naam" aria-label="Naam"${l.member ? ' hidden' : ''}>
        <span class="rtpct"><input data-f="share" inputmode="decimal" value="${esc(fmtPct(l.share))}" aria-label="Aandeel in procent">%</span>
        <button type="button" class="sm" data-a="rmline" aria-label="Weghalen">${icon('x')}</button></div>`).join('')}
      <div class="row"><button type="button" class="sm" data-a="addline" data-role="${r}">${icon('plus')} Naam</button>${d.filter(l => l.role === r).length > 1 ? `<button type="button" class="sm" data-a="even" data-role="${r}">Gelijk verdelen</button>` : ''}</div>
    </fieldset>`).join('')}
    <textarea data-f="note" maxlength="500" rows="2" placeholder="Toelichting (optioneel)" aria-label="Toelichting">${esc(note)}</textarea>
    <p class="rterr" id="rtErr" role="alert"></p>
    <div class="row"><button type="button" class="pri" data-a="propose">${icon('check')} Voorstellen</button><button type="button" data-a="noedit">Annuleren</button></div>
    <p class="small">Per rol samen 100%. De leden die je noemt zetten er akkoord onder; tot dan blijven de huidige credits staan.</p>
  </form>`;
}

/** Update the sums in place (typing a share does not redraw). */
function sums() {
  if (!draft) return;
  const s = roleSums(draft);
  for (const r of ROLES) {
    const el = document.querySelector<HTMLElement>(`[data-sum="${r}"]`);
    if (!el) continue;
    const has = draft.some(l => l.role === r);
    el.textContent = has ? fmtPct(s[r] / 100) + '%' : '';
    el.className = 'rtsum' + (!has ? '' : s[r] === 10000 ? ' ok' : ' bad');
  }
}

function lineOf(t: HTMLElement) { return draft?.[+(t.closest<HTMLElement>('[data-i]')?.dataset.i ?? -1)] }

function input(e: Event) {
  const t = e.target as HTMLInputElement;
  if (t.dataset.f === 'note') { note = t.value; return }
  const l = lineOf(t);
  if (!l) return;
  if (t.dataset.f === 'name') l.name = t.value;
  if (t.dataset.f === 'share') { const v = parsePct(t.value); l.share = Number.isNaN(v) ? 0 : v; sums() }
}

async function change(e: Event) {
  const t = e.target as HTMLInputElement, s = cur;
  if (!s) return;
  if (t.dataset.f === 'who') {
    const l = lineOf(t);
    if (!l) return;
    const id = +t.value;
    l.member = id || undefined; l.name = id ? members.find(m => m.id === id)?.name ?? '' : '';
    draw();
    if (!id) document.querySelector<HTMLInputElement>(`#rtEd [data-i="${draft!.indexOf(l)}"] [data-f=name]`)?.focus();
    return;
  }
  if (t.dataset.r) {
    const box = t.closest('.rtreg')!;
    const chk = box.querySelector<HTMLInputElement>('[data-r=buma]')!, at = box.querySelector<HTMLInputElement>('[data-r=buma_at]')!;
    if (t === chk) { at.hidden = !chk.checked; if (chk.checked && !at.value) at.value = new Date().toISOString().slice(0, 10); if (!chk.checked) at.value = '' }
    await saveRights({ own: s.own, buma_work: box.querySelector<HTMLInputElement>('[data-r=buma_work]')!.value, buma_at: chk.checked ? at.value : '' });
    return;
  }
  if (t.dataset.t) {
    const li = t.closest<HTMLElement>('[data-rec]')!, rec = +li.dataset.rec!;
    const chk = li.querySelector<HTMLInputElement>('[data-t=sena]')!, at = li.querySelector<HTMLInputElement>('[data-t=sena_at]')!;
    if (t === chk) { at.hidden = !chk.checked; if (chk.checked && !at.value) at.value = new Date().toISOString().slice(0, 10); if (!chk.checked) at.value = '' }
    const r = await api<SongRights>('PUT', `/api/songs/${s.song}/rights/takes/${rec}`, { isrc: li.querySelector<HTMLInputElement>('[data-t=isrc]')!.value, sena_at: chk.checked ? at.value : '' });
    if (r.status === 400) { toast('Dat is geen geldige ISRC (12 tekens, bv. NL-A1B-26-00001).', 5000, 'shake'); return }
    if (!r.ok) { toast('Bewaren lukte niet.', 5000, 'shake'); return }
    cur = r.j; toast('Bewaard.', 2000);
  }
}

async function saveRights(body: { own: boolean | null; buma_work: string; buma_at: string }) {
  const s = cur!;
  const r = await api<SongRights>('PUT', `/api/songs/${s.song}/rights`, body);
  if (r.status === 400) { toast('Werknummer of datum klopt niet.', 5000, 'shake'); return }
  if (!r.ok) { toast('Bewaren lukte niet.', 5000, 'shake'); return }
  cur = r.j; draw(); toast('Bewaard.', 2000);
}

async function click(e: MouseEvent) {
  const t = e.target as HTMLElement, s = cur;
  if (!s) return;
  const own = t.closest<HTMLElement>('[data-own]');
  if (own) { await saveRights({ own: own.dataset.own === '1', buma_work: s.buma_work, buma_at: s.buma_at ?? '' }); return }
  const b = t.closest<HTMLElement>('[data-a]');
  if (!b) return;
  switch (b.dataset.a) {
    case 'edit': {
      const from = s.proposal ?? s.current;
      draft = from ? from.lines.map(l => ({ role: l.role, member: l.member, name: l.name, share: l.share }))
        : [{ role: 'componist', member: app.me?.id, name: app.me?.name ?? '', share: 100 }, { role: 'tekst', member: app.me?.id, name: app.me?.name ?? '', share: 100 }];
      if (!s.is_own && !from) draft = [{ role: 'componist', name: '', share: 100 }];
      note = ''; draw();
      document.getElementById('rtEd')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    case 'noedit': draft = null; draw(); return;
    case 'addline': {
      const r = b.dataset.role as Role, left = 10000 - roleSums(draft!)[r];
      const has = new Set(draft!.filter(l => l.role === r && l.member).map(l => l.member));
      const who = members.find(m => !has.has(m.id));
      draft!.push({ role: r, member: s.is_own ? who?.id : undefined, name: s.is_own ? who?.name ?? '' : '', share: Math.max(0, left) / 100 });
      draw(); return;
    }
    case 'rmline': { const l = lineOf(b); if (l) draft!.splice(draft!.indexOf(l), 1); draw(); return }
    case 'even': {
      const r = b.dataset.role as Role, ls = draft!.filter(l => l.role === r), sh = evenSplit(ls.length);
      ls.forEach((l, i) => l.share = sh[i]); draw(); return;
    }
    case 'propose': {
      const err = checkLines(draft!);
      const box = document.getElementById('rtErr');
      if (err) { if (box) box.textContent = err; return }
      const r = await api<CreditSet>('POST', `/api/songs/${s.song}/credits`, { lines: draft!.map(l => ({ role: l.role, member: l.member ?? 0, name: l.member ? '' : l.name, share: l.share })), note });
      if (!r.ok) { if (box) box.textContent = r.status === 400 ? 'Dit voorstel klopt niet: kijk de namen en aandelen na.' : 'Voorstellen lukte niet.'; return }
      draft = null;
      toast(r.j.state === 'akkoord' ? 'Credits staan.' : 'Voorstel gedaan: de genoemde leden zien het.', 4000, 'nod');
      await reload(); return;
    }
    case 'accept': {
      if (!s.proposal) return;
      const r = await api<CreditSet>('POST', `/api/songs/${s.song}/credits/${s.proposal.id}/accept`);
      if (!r.ok) { toast(r.status === 409 ? 'Dit voorstel is intussen vervangen.' : 'Akkoord geven lukte niet.', 5000, 'shake'); await reload(); return }
      toast(r.j.state === 'akkoord' ? 'Iedereen akkoord: dit zijn nu de credits.' : 'Akkoord gegeven.', 4000, 'nod');
      await reload(); return;
    }
  }
}

async function reload() {
  const s = cur;
  if (!s) return;
  const r = await api<SongRights>('GET', `/api/songs/${s.song}/credits`, undefined, true);
  if (r.ok && cur?.song === s.song) { cur = r.j; draw() }
  rightsChanged();
}

// ---------- /band/rechten ----------
let host: HTMLElement | null = null, seq = 0;
const subs: Array<() => void> = [];
const rightsChanged = () => { for (const f of subs) f() };
subs.push(() => { if (host?.isConnected && !host.hidden) drawPage() });
on('me', () => { if (host?.isConnected && !host.hidden) drawPage() });

/** Show the rights page inside the Band view (like Statistiek). */
export async function showRights(el: HTMLElement) {
  css();
  let box = el.querySelector<HTMLElement>('#bRights');
  if (!box) { box = Object.assign(document.createElement('div'), { id: 'bRights', className: 'rtwrap' }); el.append(box) }
  host = box;
  for (const c of el.children) (c as HTMLElement).hidden = c !== box;
  document.title = 'Credits en Buma · Akkoord';
  await drawPage();
}

/** Open /band/rechten without a reload. */
export function goRights() { nav('/band/rechten') }

async function drawPage() {
  const box = host, my = ++seq;
  if (!box) return;
  if (!app.me) { box.innerHTML = '<p class="small">Laden…</p>'; return } // on('me') draws again
  if (!full()) { box.innerHTML = `<section class="rtcard"><h2>Credits en Buma</h2><p>Dit is voor leden en invallers van de band.</p></section>`; return }
  const r = await api<{ songs: SongRights[]; buma: BumaOpen[]; pending: CreditSet[] }>('GET', '/api/rights', undefined, true);
  if (my !== seq || !box.isConnected) return;
  if (!r.ok) { box.innerHTML = '<p class="small">Laden lukte niet.</p>'; return }
  const { songs, buma, pending } = r.j;
  const title = (id: number) => songs.find(s => s.song === id)?.title ?? 'Liedje';
  const status = (s: SongRights) => s.proposal ? pill('voorstel') : s.current ? pill('akkoord') : '<span class="small">geen</span>';
  const isrc = (s: SongRights) => s.takes.length ? `${s.takes.filter(t => t.isrc).length}/${s.takes.length}` : '';
  box.innerHTML = `
  <div class="rthd row"><button class="sm" data-rt="back">${icon('back')} Band</button><h2>Credits en Buma</h2><span class="sp"></span>
    <a class="btn" href="${esc(bp('/api/rights/credits.csv'))}" download data-rt="csv">${icon('download')} Alle credits (CSV)</a></div>
  <section class="rtcard" id="rtBuma"><h3>Buma-setlijsten</h3>
    ${buma.length ? `<ul class="rtlist">${buma.map(g => `<li data-played="${g.played}"><span>${esc(fmtDay(g.day))}${g.place ? ` · ${esc(g.place)}` : ''}</span><span class="sp"></span><span class="small">${g.left ? `nog ${g.left} dag${g.left === 1 ? '' : 'en'}` : 'vandaag de laatste dag'}</span><button class="sm" data-rt="gig">Openen</button></li>`).join('')}</ul>`
      : '<p class="small">Geen setlijsten open. Na een optreden in Gespeeld staat hier een week lang de Buma-setlijst klaar.</p>'}
    <p class="small">Buma/Stemra wil binnen een week na een optreden weten wat er gespeeld is. Download de setlijst bij het optreden in Gespeeld en dien hem in via MijnBumaStemra (Live).</p></section>
  <section class="rtcard" id="rtMine"><h3>Wacht op jou</h3>
    ${pending.length ? `<ul class="rtlist">${pending.map(c => `<li data-song="${c.song}"><span>${esc(title(c.song))}</span><span class="small">van ${esc(c.proposed_by)}</span><span class="sp"></span><button class="sm" data-rt="song">Bekijken</button></li>`).join('')}</ul>` : '<p class="small">Geen voorstellen voor jou.</p>'}</section>
  <section class="rtcard rtwide"><h3>Liedjes</h3>
    <table class="rttab"><thead><tr><th>Liedje</th><th>Soort</th><th>Credits</th><th>Buma</th><th>ISRC</th></tr></thead><tbody>
    ${songs.map(s => `<tr data-song="${s.song}"><td><button class="rtlink" data-rt="song">${esc(s.title || 'Naamloos')}</button>${s.artist ? ` <span class="small">${esc(s.artist)}</span>` : ''}</td>
      <td>${ownLabel(s.is_own)}</td><td>${status(s)}</td><td>${s.is_own ? (s.buma_at ? `${icon('check')} <span class="small">${esc(s.buma_work)}</span>` : '<span class="small">nog niet</span>') : ''}</td><td class="small">${isrc(s)}</td></tr>`).join('') || '<tr><td colspan="5" class="small">Nog geen liedjes.</td></tr>'}
    </tbody></table></section>`;
}

/** Clicks on the rights page. */
document.addEventListener('click', async e => {
  const t = e.target as HTMLElement, b = t.closest<HTMLElement>('#bRights [data-rt]');
  if (!b) return;
  const a = b.dataset.rt;
  if (a === 'back') { nav('/band'); return }
  if (a === 'song') { openCredits(+b.closest<HTMLElement>('[data-song]')!.dataset.song!); return }
  if (a === 'gig') {
    const id = +b.closest<HTMLElement>('[data-played]')!.dataset.played!;
    const r = await api<Played>('GET', `/api/played/${id}`);
    if (r.ok) markPlayed({ entry: r.j });
  }
});

onLive(e => {
  if (e.type !== 'changed') return;
  if (e.topic === 'songs' || e.topic === 'played' || e.topic === 'notices') {
    if (host?.isConnected && !host.hidden) drawPage();
    if (cur && inspectorOpen() && !draft && /\/credits|\/rights/.test(e.path ?? '') && (e.path ?? '').includes(`/songs/${cur.song}/`)) reload();
  }
});

/** Leave the page (the Band view shows its own content again). */
export function hideRights() { host = null }

const CSS = `
.rt{display:grid;gap:8px}.rt h3{margin:8px 0 0;display:flex;align-items:center;gap:8px}.rt h4{margin:6px 0 0;font-size:13px;color:var(--mut)}
.rthead{margin:0}.rt .seg{justify-self:start}
.rtst{font-size:11px;font-weight:600;border-radius:999px;padding:1px 8px;border:1px solid var(--line);color:var(--mut);text-transform:none}
.rtst[data-state=akkoord]{color:var(--ok, #2e7d32);border-color:currentColor}.rtst[data-state=voorstel]{color:var(--acc);border-color:currentColor}
.rtset{display:grid;grid-template-columns:max-content 1fr;gap:3px 12px;margin:0}.rtset dt{color:var(--mut);font-size:13px}.rtset dd{margin:0;display:flex;flex-wrap:wrap;gap:4px 10px}
.rtname .ic{width:13px;height:13px;color:var(--ok, #2e7d32);vertical-align:-2px}.rtname.wait{opacity:.75}
.rtprop{border:1px dashed var(--acc);border-radius:12px;padding:8px 12px;display:grid;gap:6px}.rtprop h3{margin:0}
.rted{display:grid;gap:8px}.rtrole{border:1px solid var(--line);border-radius:12px;padding:6px 10px 8px;margin:0;display:grid;gap:6px}
.rtrole legend{padding:0 4px;font-weight:600;display:flex;gap:8px;align-items:center}
.rtsum{font-size:12px;font-weight:600}.rtsum.ok{color:var(--ok, #2e7d32)}.rtsum.bad{color:var(--bad, #c62828)}
.rtline{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.rtline select{flex:1;min-width:8em}.rtline input[data-f=name]{flex:1;min-width:8em}
.rtpct{display:inline-flex;align-items:center;gap:2px}.rtpct input{width:5.5em;text-align:right}
.rted textarea{border:1px solid var(--line);border-radius:9px;background:var(--bg);padding:6px 10px;resize:vertical}
.rterr{margin:0;color:var(--bad, #c62828);font-size:13px}.rterr:empty{display:none}
.rtreg{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center}.rtchk{display:inline-flex;gap:6px;align-items:center}
.rttakes{list-style:none;margin:0;padding:0;display:grid;gap:6px}.rttakes li{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:6px 8px}
.rttk{flex:1 1 100%}.rttakes input[data-t=isrc]{width:13em;font-variant-numeric:tabular-nums}
.rtnote{display:flex;gap:6px;align-items:flex-start}.rtnote .ic{flex:none;width:14px;height:14px;margin-top:2px}
.rtwait{color:var(--acc)}
.rtwrap{padding:18px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:14px;max-width:1100px;align-content:start}
.rthd{grid-column:1/-1;gap:10px}.rthd h2{margin:0}
.rtcard{background:var(--card);border-radius:16px;padding:16px 18px;display:grid;gap:6px;align-content:start}.rtcard h3{margin:0 0 4px}.rtcard p{margin:0}
.rtwide{grid-column:1/-1;overflow-x:auto}
.rtlist{list-style:none;margin:0;padding:0;display:grid;gap:4px}.rtlist li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.rtlist .sp{flex:1}
.rttab{border-collapse:collapse;width:100%;font-size:14px}.rttab th{text-align:left;font-weight:600;color:var(--mut);font-size:12px;padding:4px 8px}
.rttab td{padding:5px 8px;border-top:1px solid var(--line)}.rttab .ic{width:14px;height:14px;color:var(--ok, #2e7d32);vertical-align:-2px}
.rtlink{border:0;background:none;padding:0;min-height:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit}
`;
