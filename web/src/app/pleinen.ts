// Pleinen (/overleg/pleinen, /overleg/plein/{id}): signed-in channels for the
// scene, inside Overleg. The conversation is conv.ts's (composer, reactions,
// replies, unread, live); this file adds the plein around it:
//
//   - the overview: pleinen by kind, joining (explicit, per person), the
//     weekly digest "Uit je pleinen" (optional), quiet hours, and a lid's
//     proposal for a new plein (an admin approves it in /beheer);
//   - a plein: who it is for, its owner band and moderators, the hat you post
//     as ("Naam · Band", or the band itself: lids only), with the band-member
//     picture of that hat (the band logo als band), else initials;
//     moderators hide messages with a reason and set slow mode; the log;
//     Bewerken (the owner band's lids: title and description; admins also
//     kind, region, who it is for and open/gesloten);
//   - a pending proposal: its band's lids change it until an admin decides.
//
// The server decides everything (server/pleinen.go); this only draws it.

import { $, esc, api, app, toast, inspector, closeInspector, full, tier, here, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { reauth } from './security.ts';
import { onLive } from './live.ts';
import { ago } from './quorum.ts';
import { mountConv, type Msg } from './conv.ts';
import { PLEIN_KINDS, AUDIENCE, SLOW, slowLabel, byKind, hat } from './pleinregions.ts';
import type { Region } from './regions.ts';

export interface Plein {
  id: number; conv: number; title: string; kind: string; region?: string; about?: string; audience: string; state: string; owner: string; owner_id: number;
  slow: number; moderators: { id: number; name: string; band: string }[]; note?: string; created_at: number;
  joined?: boolean; unread?: boolean; moderator?: boolean; manager?: boolean;
}
interface Prefs { quiet: boolean; from: number; to: number; tz: number; digest: boolean }
interface Data { pleinen: Plein[]; proposals: Plein[]; regions: Region[]; prefs: Prefs; admin: boolean }

let data: Data | null = null;
let view: { sync(): void } | null = null; // the open plein's conversation
let redrawSide: () => void = () => {};
const go = (path: string) => { if (here() !== path) history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')) };

/** Load the pleinen this person may see (false: failed or not signed in). */
export async function loadPleinen(): Promise<boolean> {
  if (!app.me || tier() === 'wacht') { data = null; return false }
  const r = await api<Data>('GET', '/api/pleinen', undefined, true);
  if (r.ok) data = r.j;
  return r.ok;
}

/** The Pleinen part of the Overleg sidebar: joined pleinen (a dot when new), and "Alle pleinen". */
export const joinedPleinen = () => data?.pleinen.filter(p=>p.joined) ?? [];
export function pleinSide(cur: { plein?: number; all?: boolean }): string {
  if (!data || (!full() && !data.pleinen.length)) return ''; // aanhang: only when a plein is open to them
  const joined = data.pleinen.filter(p => p.joined);
  return `<h4>Pleinen</h4>
    ${joined.map(p => `<a class="tch${cur.plein === p.id ? ' on' : ''}${p.unread ? ' unread' : ''}" href="/overleg/plein/${p.id}" data-plein="${p.id}">${icon('globe')}<span class="grow">${esc(p.title)}</span>${p.unread ? '<i class="udot" title="Nieuw"></i>' : ''}</a>`).join('')}
    <a class="tch${cur.all ? ' on' : ''}" href="/overleg/pleinen" id="tPleinen">${icon('globe')}<span class="grow">${joined.length ? 'Alle pleinen' : 'Pleinen: de scene'}</span></a>`;
}

const audLabel = (p: Plein) => `<span class="small plaud" data-tip="${esc(AUDIENCE[p.audience]?.[1] ?? '')}">${icon(p.audience === 'iedereen' ? 'people' : 'users')} ${esc(AUDIENCE[p.audience]?.[0] ?? p.audience)}</span>`;
const mods = (p: Plein) => p.moderators.map(m => hat(m.name, m.band)).join(', ');
const infoLine = (p: Plein) => `${p.about ? `${esc(p.about)} · ` : ''}Van ${esc(p.owner)} · moderatie: ${esc(mods(p))}${p.slow ? ` · langzame modus: ${esc(slowLabel(p.slow))}` : ''}${p.state === 'gesloten' ? ' · gesloten (alleen-lezen)' : ''}`;

// ---------- the overview ----------

/** /overleg/pleinen: every plein I may see, joining, the digest, prefs, proposing. */
export async function showPleinen(main: HTMLElement, onSide: () => void) {
  redrawSide = onSide;
  openPlein = 0;
  if (!data && !(await loadPleinen())) { main.innerHTML = '<p>Pleinen laden lukte niet.</p>'; return }
  const d = data!, lid = tier() === 'lid';
  const digest = d.prefs.digest ? await api<{ on: boolean; pleinen: { id: number; title: string; lines: { by: string; text: string }[] }[] }>('GET', '/api/pleinen/digest', undefined, true) : null;
  const card = (p: Plein) => `<li class="plcard" data-plein="${p.id}">
      <div class="grow"><a href="/overleg/plein/${p.id}"><b>${esc(p.title)}</b></a> ${audLabel(p)}${p.state === 'gesloten' ? ' <span class="small">(gesloten)</span>' : ''}
        ${p.about ? `<p class="small">${esc(p.about)}</p>` : ''}<span class="small">Van ${esc(p.owner)} · moderatie: ${esc(mods(p) || 'nog niemand')}</span></div>
      <span class="acts">${p.joined ? `<button class="sm on" data-pa="join" data-id="${p.id}" data-on="0" aria-pressed="true" data-tip="Je doet mee: een stip bij nieuwe berichten. Klik om te verlaten.">${icon('check')} Meegedaan</button>`
        : `<button class="sm" data-pa="join" data-id="${p.id}" data-on="1" aria-pressed="false" data-tip="Meedoen: dit plein in je lijst, met een stip bij nieuwe berichten">${icon('plus')} Meedoen</button>`}</span></li>`;
  main.innerHTML = `<header><a class="sm btn tkback" href="/overleg" data-a="side" aria-label="Terug">${icon('back')}</a>${icon('globe')}<h2>Pleinen</h2></header>
    <div class="tkpanel" id="plAll">
      <p class="small">Pleinen zijn de kanalen van de scene: per regio, genre, instrument of onderwerp. Alleen voor wie is ingelogd. Je praat als <b>${esc(hat(app.me!.name, app.me!.workspace.name))}</b> (de band van dit tabblad), met je foto uit die band (of het bandlogo als je als band post); je andere bands blijven onzichtbaar.${full() ? '' : ' Als aanhang zie je de pleinen die ook voor de aanhang open staan.'}</p>
      ${digest?.ok && digest.j.on ? `<section class="pldigest" id="plDigest"><h3>Uit je pleinen, deze week</h3>${digest.j.pleinen.length ? digest.j.pleinen.map(x => `<div><a href="/overleg/plein/${x.id}"><b>${esc(x.title)}</b></a><ul>${x.lines.map(l => `<li class="small"><b>${esc(l.by)}</b>: ${esc(l.text)}</li>`).join('')}</ul></div>`).join('') : '<p class="small">Deze week niets nieuws in de pleinen waar je meedoet.</p>'}</section>` : ''}
      ${d.pleinen.length ? byKind(d.pleinen).map(([g, ps]) => `<h3>${esc(g)}</h3><ul class="tkcards">${ps.map(card).join('')}</ul>`).join('') : '<p>Nog geen pleinen. De beheerder zet de eerste klaar.</p>'}
      ${lid ? proposeHtml(d) : ''}
      ${prefsHtml(d.prefs)}
    </div>`;
  const root = $('plAll');
  root.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pa]');
    if (!b) return;
    if (b.dataset.pa === 'join') await join(+b.dataset.id!, b.dataset.on === '1', () => showPleinen(main, onSide));
    if (b.dataset.pa === 'editprop') { const x = d.proposals.find(y => y.id === +b.dataset.id!); if (x) showEdit(x, async () => { await loadPleinen(); showPleinen(main, onSide) }, true) }
  };
  root.onchange = e => {
    const t = e.target as HTMLElement;
    if (t.matches('#plKind')) { const reg = document.getElementById('plRegion'); if (reg) reg.hidden = (t as HTMLSelectElement).value !== 'regio' }
    if (t.closest('#plPrefs')) savePrefs();
  };
  root.onsubmit = async e => {
    const f = e.target as HTMLFormElement;
    if (f.id !== 'plPropose') return;
    e.preventDefault();
    const v = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
    const kind = v('kind');
    const r = await api<Plein>('POST', '/api/pleinen/propose', { title: v('title'), kind, region: kind === 'regio' ? v('region') : '', about: v('about'), audience: (f.elements.namedItem('aud') as RadioNodeList).value });
    if (!r.ok) { toast(r.j?.error && /[a-z] [a-z]/.test(r.j.error) && !r.j.error.includes('required') ? r.j.error : 'Voorstellen lukte niet: geef een naam (en bij een regio de regio).', 5000, 'shake'); return }
    toast('Voorgesteld. Een beheerder kijkt ernaar.', 5000, 'nod');
    await loadPleinen();
    showPleinen(main, onSide);
  };
}

function proposeHtml(d: Data): string {
  return `<h3>Een plein voorstellen</h3>
    ${d.proposals.length ? `<ul class="tkcards" id="plMine">${d.proposals.map(p => `<li data-prop="${p.id}"><span class="grow"><b>${esc(p.title)}</b> <span class="small">${p.state === 'voorgesteld' ? 'wacht op de beheerder' : `afgewezen${p.note ? `: ${esc(p.note)}` : ''}`}</span>${p.about ? `<br><span class="small">${esc(p.about)}</span>` : ''}</span>
      ${p.state === 'voorgesteld' ? `<span class="acts"><button class="sm" data-pa="editprop" data-id="${p.id}">${icon('pencil')} Bewerken</button></span>` : ''}</li>`).join('')}</ul>` : ''}
    <form class="form" id="plPropose">
      <p class="small">Namens je band. Een beheerder keurt het goed; jouw band beheert het plein en jij bent de eerste moderator.</p>
      <div class="field-pair">
        <label class="field"><span>Naam</span><input name="title" maxlength="60" placeholder="bv. Drummers, Oefenruimtes, Wie heeft een PA"></label>
        <label class="field"><span>Soort</span><select name="kind" id="plKind">${PLEIN_KINDS.map(([k, l]) => `<option value="${k}"${k === 'onderwerp' ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <label class="field" id="plRegion" hidden><span>Regio</span><select name="region">${d.regions.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Waarover (kort)</span><input name="about" maxlength="280"></label>
      <fieldset class="field"><legend>Voor wie</legend><div class="checks">
        ${Object.entries(AUDIENCE).map(([k, [l, tip]], i) => `<label class="check"><input type="radio" name="aud" value="${k}"${i ? '' : ' checked'}><span>${esc(l)}<span class="small">${esc(tip)}</span></span></label>`).join('')}</div></fieldset>
      <div class="actions"><button class="pri">Voorstellen</button></div></form>`;
}

function prefsHtml(p: Prefs): string {
  const hours = (sel: number) => Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === sel ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
  return `<h3>Rust</h3><form class="form" id="plPrefs" onsubmit="return false">
    <label class="check"><input type="checkbox" name="quiet"${p.quiet ? ' checked' : ''}><span>Stille uren<span class="small">Noemt of antwoordt iemand je in een plein, dan hoor je het pas daarna.</span></span></label>
    <div class="field-pair hours"><label class="field"><span>Van</span><select name="from">${hours(p.from)}</select></label><label class="field"><span>Tot</span><select name="to">${hours(p.to)}</select></label></div>
    <label class="check"><input type="checkbox" name="digest"${p.digest ? ' checked' : ''}><span>Weekoverzicht “Uit je pleinen”<span class="small">Bovenaan deze pagina: wat er deze week gezegd is in de pleinen waar je meedoet. Zonder getallen.</span></span></label>
  </form>`;
}

async function savePrefs() {
  const f = document.getElementById('plPrefs') as HTMLFormElement | null;
  if (!f) return;
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement;
  const body: Prefs = { quiet: el('quiet').checked, from: +el('from').value, to: +el('to').value, tz: -new Date().getTimezoneOffset(), digest: el('digest').checked };
  const r = await api<Prefs>('PUT', '/api/pleinen/prefs', body);
  if (!r.ok) { toast('Bewaren lukte niet.'); return }
  const had = data?.prefs.digest;
  if (data) data.prefs = r.j;
  toast('Bewaard.', 2000, 'nod');
  if (had !== r.j.digest) { const main = document.querySelector<HTMLElement>('#vTalk .tkmain'); if (main) showPleinen(main, redrawSide) }
}

async function join(id: number, on: boolean, then: () => void) {
  const r = await api<Plein>('POST', `/api/pleinen/${id}/join`, { on });
  if (!r.ok) { toast('Dat lukte niet.'); return }
  if (data) data.pleinen = data.pleinen.map(p => p.id === id ? r.j : p);
  toast(on ? `Je doet mee met ${r.j.title}.` : `${r.j.title} verlaten.`, 2500, on ? 'nod' : undefined);
  redrawSide();
  then();
}

// ---------- one plein ----------

/** /overleg/plein/{id}: the plein's conversation with its rules around it. */
export async function showPlein(main: HTMLElement, id: number, onSide: () => void) {
  redrawSide = onSide;
  await loadPleinen();
  const found = data?.pleinen.find(p => p.id === id);
  if (!found) { main.innerHTML = '<p>Dit plein bestaat niet (meer) of is niet voor jou.</p>'; return }
  const p = found, me = app.me!, lid = tier() === 'lid';
  openPlein = p.id;
  document.title = `${p.title} · Pleinen · Akkoord`;
  main.innerHTML = `<header><a class="sm btn tkback" href="/overleg" data-a="side" aria-label="Terug">${icon('back')}</a>${icon('globe')}<h2 class="tkh">${esc(p.title)}</h2>
      ${audLabel(p)}<span class="sp"></span>
      <span class="tkacts" id="plActs">
        <button class="sm${p.joined ? ' on' : ''}" data-pa="join" data-on="${p.joined ? 0 : 1}" aria-pressed="${!!p.joined}">${icon(p.joined ? 'check' : 'plus')}<span class="lbl"> ${p.joined ? 'Meegedaan' : 'Meedoen'}</span></button>
        ${p.moderator ? `<label class="sm plslow" data-tip="Langzame modus: zo lang wacht iedereen (behalve moderators) tussen twee berichten">${icon('repeat')}<span class="lbl"> Langzaam</span>
          <select data-pa="slow" aria-label="Langzame modus">${SLOW.map(([s, l]) => `<option value="${s}"${s === p.slow ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <button class="sm" data-pa="log">${icon('list')}<span class="lbl"> Logboek</span></button>` : ''}
        ${p.manager ? `<button class="sm" data-pa="edit" id="plEdit" data-tip="Naam en omschrijving van dit plein">${icon('pencil')}<span class="lbl"> Bewerken</span></button>` : ''}
        ${p.manager && me.workspace.id === p.owner_id ? `<button class="sm" data-pa="mods">${icon('users')}<span class="lbl"> Moderatoren</span></button>` : ''}
      </span></header>
    <p class="small plinfo" id="plInfo">${infoLine(p)}</p>
    <div class="tkpanel" id="tConv"></div>`;
  const acts = $('plActs');
  acts.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pa]');
    if (!b || b.tagName === 'SELECT') return;
    if (b.dataset.pa === 'join') await join(p.id, b.dataset.on === '1', () => showPlein(main, id, onSide));
    if (b.dataset.pa === 'log') showLog(p);
    if (b.dataset.pa === 'mods') showMods(p, () => showPlein(main, id, onSide));
    if (b.dataset.pa === 'edit') showEdit(p, () => showPlein(main, id, onSide));
  };
  acts.onchange = async e => {
    const s = (e.target as HTMLElement).closest<HTMLSelectElement>('select[data-pa=slow]');
    if (!s) return;
    const x = await api<Plein>('PUT', `/api/pleinen/${p.id}/slow`, { secs: +s.value });
    if (!x.ok) { toast('Dat lukte niet.'); return }
    p.slow = +s.value;
    toast(p.slow ? `Langzame modus: ${slowLabel(p.slow)}.` : 'Langzame modus uit.', 2500, 'nod');
    $('plInfo').innerHTML = infoLine(p);
  };
  const hatSel = () => document.getElementById('plHat') as HTMLSelectElement | null;
  view = mountConv($('tConv'), p.conv, {
    scopedPics: true,
    share: 'plein',
    placeholder: `Bericht in ${p.title}`,
    empty: 'Nog niets gezegd in dit plein. Begin maar.',
    composerTop: () => `<div class="row plhat small">${icon('user')} Je post als ${lid
      ? `<select id="plHat" aria-label="Posten als"><option value="me">${esc(hat(me.name, me.workspace.name))}</option><option value="band">${esc(me.workspace.name)} (als band)</option></select>`
      : `<b>${esc(hat(me.name, me.workspace.name))}</b>`}</div>`,
    postExtra: () => ({ as_band: hatSel()?.value === 'band' }),
    failText: (status, j) => {
      if (status === 429 && j?.slow) return `Langzame modus: nog ${j.wait ?? j.slow} seconden wachten.`;
      if (j?.promo || j?.everyone || j?.as_band || j?.probation || j?.blocked || j?.minor || j?.reach) return j.error;
      if (status === 400 && typeof j?.error === 'string' && /^[A-Z]/.test(j.error) && j.error.endsWith('.')) return j.error;
      return null;
    },
    menu: (m: Msg): CtxItem[] => {
      const out: CtxItem[] = [];
      if (p.moderator && !m.deleted) out.push(m.hidden
        ? { label: 'Weer tonen', icon: 'eye', run: () => { hide(p, m, false, '') } }
        : { label: 'Verbergen…', icon: 'eye', danger: true, run: () => askHide(p, m) });
      // Melden… (report.ts) comes from conv.ts's menu for every message of someone else.
      return out;
    },
    seen: () => { p.unread = false; const x = data?.pleinen.find(y => y.id === p.id); if (x) x.unread = false; redrawSide() },
  });
}

function askHide(p: Plein, m: Msg) {
  const b = inspector('Bericht verbergen');
  b.innerHTML = `<form class="form" id="plHide"><p class="small">Van <b>${esc(m.author_name)}</b>${m.band && !m.as_band ? ` · ${esc(m.band)}` : ''}: “${esc(m.body.slice(0, 160))}”</p>
    <label class="field"><span>Reden (de schrijver ziet dit)</span><input name="reason" maxlength="200" required placeholder="bv. Geen reclame buiten de promo-kaart"></label>
    <div class="actions"><button class="pri danger">Verbergen</button><button type="button" data-x>Annuleren</button></div></form>`;
  const f = b.querySelector<HTMLFormElement>('#plHide')!;
  f.querySelector<HTMLInputElement>('[name=reason]')!.focus();
  f.querySelector<HTMLButtonElement>('[data-x]')!.onclick = () => closeInspector();
  f.onsubmit = async e => {
    e.preventDefault();
    const reason = (f.elements.namedItem('reason') as HTMLInputElement).value.trim();
    if (!reason) return;
    if (await hide(p, m, true, reason)) closeInspector();
  };
}

async function hide(p: Plein, m: Msg, on: boolean, reason: string): Promise<boolean> {
  const r = await api('POST', `/api/pleinen/${p.id}/messages/${m.id}/hide`, { hide: on, reason });
  if (!r.ok) { toast('Dat lukte niet.'); return false }
  toast(on ? 'Verborgen. De schrijver ziet waarom.' : 'Het bericht is weer zichtbaar.', 3000, 'nod');
  view?.sync(); // live skips this tab
  return true;
}

async function showLog(p: Plein) {
  const b = inspector(`Logboek · ${p.title}`);
  const r = await api<{ at: number; actor: string; action: string; reason?: string; snapshot?: string }[]>('GET', `/api/pleinen/${p.id}/log`);
  b.innerHTML = r.ok ? `<ul class="ntl" id="plLog">${r.j.map(e => `<li><b>${esc(e.actor || 'Beheer')}</b> ${esc(e.action)}${e.reason ? `: ${esc(e.reason)}` : ''} <span class="small">${esc(ago(Date.now() - e.at))}</span>${e.snapshot ? `<blockquote class="small">${esc(e.snapshot.slice(0, 300))}</blockquote>` : ''}</li>`).join('') || '<li class="small">Nog niets.</li>'}</ul>` : '<p class="small">Laden lukte niet.</p>';
}

/** Bewerken: the owner band's lids change the title and the description; an
 *  admin also the kind, region, who it is for and open/gesloten (through the
 *  admin route, which asks for a fresh sign-in). A pending proposal: its
 *  band's lids change all of it. */
function showEdit(p: Plein, then: () => void, proposal = false) {
  const admin = !!data?.admin && !proposal, all = admin || proposal;
  const b = inspector(proposal ? `Voorstel bewerken · ${p.title}` : `Plein bewerken · ${p.title}`);
  b.innerHTML = `<form class="form" id="plEditF">
    ${proposal ? '<p class="small">Je voorstel wacht op een beheerder; tot dan kan je band het nog aanpassen.</p>' : `<p class="small">Wat iedereen die het plein ziet bovenaan leest. De wijziging komt in het logboek.${admin ? '' : ' Voor wie het is en of het open is, regelt de beheerder.'}</p>`}
    <label class="field"><span>Naam</span><input name="title" maxlength="60" required value="${esc(p.title)}"></label>
    <label class="field"><span>Waarover (kort)</span><textarea name="about" maxlength="280" rows="3">${esc(p.about ?? '')}</textarea></label>
    ${all ? `<label class="field"><span>Soort</span><select name="kind">${PLEIN_KINDS.map(([k, l]) => `<option value="${k}"${k === p.kind ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field" data-region${p.kind === 'regio' ? '' : ' hidden'}><span>Regio</span><select name="region">${(data?.regions ?? []).map(x => `<option value="${esc(x.id)}"${x.id === p.region ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <fieldset class="field"><legend>Voor wie</legend><div class="checks">
        ${Object.entries(AUDIENCE).map(([k, [l, tip]]) => `<label class="check"><input type="radio" name="aud" value="${k}"${k === p.audience ? ' checked' : ''}><span>${esc(l)}<span class="small">${esc(tip)}</span></span></label>`).join('')}</div></fieldset>` : ''}
    ${admin ? `<label class="check"><input type="checkbox" name="closed"${p.state === 'gesloten' ? ' checked' : ''}><span>Gesloten<span class="small">Alleen-lezen: niemand kan er nog in schrijven.</span></span></label>` : ''}
    <div class="actions"><button class="pri">Bewaren</button><button type="button" data-x>Annuleren</button></div></form>`;
  const f = b.querySelector<HTMLFormElement>('#plEditF')!;
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement | null;
  el('title')!.focus();
  f.querySelector<HTMLButtonElement>('[data-x]')!.onclick = () => closeInspector();
  f.onchange = () => { const r = f.querySelector<HTMLElement>('[data-region]'); if (r) r.hidden = el('kind')?.value !== 'regio' };
  f.onsubmit = async e => {
    e.preventDefault();
    const body: Record<string, unknown> = { title: el('title')!.value.trim(), about: el('about')!.value.trim() };
    if (all) {
      body.kind = el('kind')!.value;
      body.region = body.kind === 'regio' ? el('region')!.value : '';
      body.audience = (f.elements.namedItem('aud') as RadioNodeList).value;
    }
    if (admin) body.state = el('closed')!.checked ? 'gesloten' : 'open';
    const path = admin ? `/api/admin/pleinen/${p.id}` : `/api/pleinen/${p.id}`;
    let r = await api<Plein>('PUT', path, body, true);
    if (admin && r.status === 403 && r.j?.reauth) { if (!await reauth()) return; r = await api<Plein>('PUT', path, body, true) }
    if (!r.ok) { toast(r.status === 400 ? 'Dat klopt niet: geef het plein een naam.' : r.status === 403 ? 'Alleen leden van de band die het plein beheert.' : 'Bewaren lukte niet.', 5000, 'shake'); return }
    closeInspector(); toast('Bewaard.', 2000, 'nod');
    if (data) { data.pleinen = data.pleinen.map(x => x.id === p.id ? { ...x, ...r.j } : x) }
    then();
  };
}

async function showMods(p: Plein, then: () => void) {
  const b = inspector(`Moderatoren · ${p.title}`);
  const r = await api<{ id: number; name: string; tier?: string }[]>('GET', '/api/members');
  const ms = (r.ok ? r.j : []).filter(m => !m.tier || m.tier === 'lid' || m.tier === 'invaller');
  const on = new Set(p.moderators.map(m => m.id));
  b.innerHTML = `<form class="form" id="plMods"><p class="small">1 tot 3 leden of invallers van ${esc(p.owner)}. Zij kunnen berichten verbergen en de langzame modus zetten.</p>
    <div class="checks">${ms.map(m => `<label class="check"><input type="checkbox" name="m" value="${m.id}"${on.has(m.id) ? ' checked' : ''}><span>${esc(m.name)}</span></label>`).join('')}</div>
    <div class="actions"><button class="pri">Bewaren</button></div></form>`;
  b.querySelector<HTMLFormElement>('#plMods')!.onsubmit = async e => {
    e.preventDefault();
    const ids = [...b.querySelectorAll<HTMLInputElement>('[name=m]:checked')].map(x => +x.value);
    const x = await api('PUT', `/api/pleinen/${p.id}/moderators`, { members: ids });
    if (!x.ok) { toast('Kies 1 tot 3 mensen.', 4000, 'shake'); return }
    closeInspector(); toast('Bewaard.', 2000, 'nod'); then();
  };
}

// ---------- live ----------

let liveTimer = 0;
let openPlein = 0; // the plein whose page is showing (0: none)

/** The open plein changed elsewhere (a new title, description, state): its header follows, without remounting the conversation. */
function refreshOpen() {
  const p = data?.pleinen.find(x => x.id === openPlein);
  const h = document.querySelector<HTMLElement>('#vTalk .tkmain h2.tkh'), info = document.getElementById('plInfo');
  if (!p || !h || !info) return;
  h.textContent = p.title;
  info.innerHTML = infoLine(p);
  document.title = `${p.title} · Pleinen · Akkoord`;
}
/** Keep the dots and the list current: a plein changed, or a message came in a joined plein. */
export function initPleinen(onChange: () => void) {
  onLive(e => {
    if (e.type !== 'changed' || e.topic !== 'talk' || !data) return;
    const conv = /^\/api\/convs\/(\d+)$/.exec(e.path ?? '')?.[1];
    if (e.path !== '/api/pleinen' && !(conv && data.pleinen.some(p => p.conv === +conv && p.joined))) return;
    clearTimeout(liveTimer);
    liveTimer = window.setTimeout(async () => { if (await loadPleinen()) { refreshOpen(); onChange() } }, 400);
  });
}

/** The plein of a conversation id (a notice's link), if it is one I can see. */
export const pleinOfConv = (conv: number) => data?.pleinen.find(p => p.conv === conv)?.id ?? 0;

/** Open a plein by its conversation (a notice, a copied message link). */
export function goPlein(id: number) { go(`/overleg/plein/${id}`) }
