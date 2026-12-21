// Pleinen (/scene/pleinen, /scene/plein/{id}): the Scene's forum, for
// musicians only (a lid or invaller, or anyone let in with the Muzikantkaart
// on: store.PleinReader). The Scene draws them in its Pleinen tab
// (sceneview.ts); the old /overleg/plein… paths redirect there. The
// conversation is conv.ts's (composer, reactions, replies, unread, live);
// this file adds the plein around it:
//
//   - the overview: Jouw pleinen (joined, a dot when new), then all pleinen
//     by kind as rows with their activity in words (never a count; the last
//     line once joined), joining (explicit, per person), the weekly digest "Uit je pleinen" (optional), and a musician's
//     proposal for a new plein behind *Plein voorstellen* (an admin approves
//     it in /beheer); quiet hours and the digest switch live in Ik →
//     Instellingen → Meldingen (drawPleinRust);
//   - a plein: who it is for, its moderators, the hat you post
//     as ("Naam · Band", or the band itself: lids only), with the band-member
//     picture of that hat (the band logo als band), else initials;
//     moderators hide messages with a reason and set slow mode; the log;
//     Bewerken (moderators: title and description; admins also
//     kind, region, who it is for and open/gesloten);
//   - a pending proposal: the proposer edits it until the admin decides;
//   - up to five people moderate together. A moderator may offer the plein
//     to someone who wrote in it. The team changes only on acceptance.
//
// The server decides everything (server/pleinen.go); this only draws it.

import { t } from './i18n.ts';
import { $, esc, api, app, owner, musician, toast, menu, inspector, closeInspector, full, tier, here, settings, setSetting, type CtxItem, may } from './core.ts';
import { icon } from './icons.ts';
import { reauth } from './security.ts';
import { onLive } from './live.ts';
import { ago } from './quorum.ts';
import { activity } from './threads.ts';
import { row } from './settingsui.ts';
import { mountConv, type Msg } from './conv.ts';
import { PLEIN_KINDS, SLOW, slowLabel, byKind, hat } from './pleinregions.ts';
import type { Region } from './regions.ts';
import { reportItem } from './report.ts';
import { verb } from './touch.ts';

export interface Plein {
  id: number; conv: number; title: string; kind: string; region?: string; about?: string; audience: string; state: string;
  slow: number; moderators: { id: number; name: string; band: string }[]; note?: string; created_at: number;
  muted?: boolean; joined?: boolean; unread?: boolean; moderator?: boolean; manager?: boolean;
  last_at?: number; last_by?: string; last_body?: string; // activity: never a count; the preview only once joined
  orphan?: boolean; orphan_why?: string; offer_to?: string; offer_by?: string; offer_mine?: boolean;
}
interface Prefs { quiet: boolean; from: number; to: number; tz: number; digest: boolean }
interface ForumItem { id: number; plein: number; title: string; at: number; by: string; reply: boolean }
interface Data { pleinen: Plein[]; news: ForumItem[]; proposals: Plein[]; regions: Region[]; prefs: Prefs; admin: boolean }

let data: Data | null = null, loadedFor = '';
let view: { sync(): void } | null = null; // the open plein's conversation
let redrawSide: () => void = markPleinTab; // the Pleinen tab's dot (sceneview.ts)
const go = (path: string) => { if (here() !== path) history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')) };

/** Load the pleinen this person may see (false: failed or not signed in). */
export async function loadPleinen(): Promise<boolean> {
  const who = owner();
  if (loadedFor !== who) data = null;
  if (!app.me || tier() === 'wacht') { data = null; return false }
  const r = await api<Data>('GET', '/api/pleinen', undefined, true);
  if (who !== owner()) return false;
  if (r.ok) {
    data = r.j; loadedFor = who;
    document.getElementById('scForum')?.dispatchEvent(new Event('refresh'));
  }
  return r.ok;
}

/** The pleinen I joined (Overleg's inbox lists them, with a dot when new). */
export const joinedPleinen = () => data?.pleinen.filter(p=>p.joined) ?? [];
/** One account's unread topics, with the same direct link on both lists. */
export function forumNews() {
  if (!musician() || !data || loadedFor !== owner()) return [];
  const names = new Map(data.pleinen.map(p => [p.id, p.title]));
  return (data.news ?? []).map(n => ({
    ...n, path: '/scene/onderwerp/' + n.id,
    audience: [names.get(n.plein), t(n.reply ? 'talk.newReply' : 'talk.newTopic')].filter(Boolean).join(' · '),
  }));
}
/** Something new in a plein I joined: the dot on the Scene's Pleinen tab (never a number). */
export function markPleinTab() {
  const a = document.querySelector<HTMLElement>('#scTabs a[data-tab=pleinen]');
  if (!a) return;
  const news = joinedPleinen().some(p => p.unread) || forumNews().length > 0;
  a.classList.toggle('unread', news);
  let dot = a.querySelector('.udot');
  if (news && !dot) { dot = document.createElement('i'); dot.className = 'udot'; dot.setAttribute('title', 'Nieuw'); a.append(dot) }
  if (!news) dot?.remove();
}

const muteButton = (p: Plein) => `<button class="sm" data-pa="join" data-id="${p.id}" data-on="${p.muted ? 1 : 0}">${p.muted ? 'Dempen opheffen' : 'Dempen'}</button>`;
const mods = (p: Plein) => p.kind==='cafe' ? 'beheer' : p.moderators.map(m => hat(m.name, m.band)).join(', ');
const infoLine = (p: Plein) => `${p.about ? `${esc(p.about)} · ` : ''}${p.orphan ? '<b>Geen moderator</b>' : `moderatie: ${esc(mods(p))}`}${p.slow ? ` · langzame modus: ${esc(slowLabel(p.slow))}` : ''}${p.state === 'gesloten' ? ' · gesloten (alleen-lezen)' : ''}`;
/** The plein's state above the conversation: no moderator (for everyone), a
 *  hand-over offered to you, or one you offered. */
function stateHtml(p: Plein): string {
  const out: string[] = [];
  if (p.orphan) out.push(`<p>${icon('warn')} <b>Geen moderator</b>. Je kunt blijven schrijven. De beheerder kan een nieuwe moderator kiezen.</p>`);
  if (p.offer_mine) out.push(`<p>${icon('share')} <b>${esc(p.offer_by ?? '')}</b> wil het beheer van dit plein aan jou overdragen. Als je het aanneemt, vervang je de huidige moderatoren. Je kunt daarna anderen toevoegen.</p>
    <div class="row"><button class="sm pri" data-pa="accept">${icon('check')} Aannemen</button><button class="sm" data-pa="decline">Afslaan</button></div>`);
  else if (p.offer_to) out.push(`<p class="small">${icon('share')} Overdracht aangeboden aan <b>${esc(p.offer_to)}</b>; wacht op antwoord.</p>
    <div class="row"><button class="sm" data-pa="withdraw">Intrekken</button></div>`);
  return out.join('');
}

interface Topic {
  id: number; title: string; region?: string; guide?: string; pinned?: boolean; locked?: boolean;
  locked_by?: string; lock_reason?: string; question?: number;
  following?: boolean; unread?: boolean; starter: string; last_by: string; last_at: number;
}
interface Topics { topics: Topic[]; region: string }
const topicsIn = (id: number) => api<Topics>('GET', `/api/pleinen/${id}/topics`);
const regionChip = (d: Data, region?: string) => region ? `<span class="plregion">${esc(d.regions.find(x => x.id === region)?.name ?? region)}</span>` : '';
const newButton = (d: Data) => d.pleinen.some(p => p.state === 'open')
  ? `<button class="pri sm" id="plNew">${icon('plus')} Nieuw onderwerp</button>` : '';
let updateList: (() => Promise<void>) | null = null;

export async function showTopic(main: HTMLElement, id: number, onSide: () => void) {
  const r = await api<{ plein: number; topic: Topic }>('GET', '/api/topics/' + id);
  if (here() !== '/scene/onderwerp/' + id && here() !== '/scene/onderwerp/' + id + '/') return;
  if (!r.ok) { main.innerHTML = '<p>Onderwerp niet beschikbaar.</p><a href="/scene/pleinen">Naar Pleinen</a>'; return }
  await showPlein(main, r.j.plein, onSide, r.j.topic);
}

function followControl(el: HTMLElement, t: Topic) {
  const draw = () => {
    el.setAttribute('aria-pressed', String(!!t.following));
    el.innerHTML = t.following ? `${icon('check')} Gevolgd` : 'Volgen';
    el.title = t.following ? 'Geen meldingen meer van nieuwe reacties' : 'Een melding bij nieuwe reacties';
  };
  draw();
  el.onclick = async () => {
    const on = !t.following;
    const r = await api('PUT', `/api/topics/${t.id}/follow`, { on });
    if (!r.ok) { toast('Volgen aanpassen lukte niet.'); return }
    t.following = on;
    draw();
  };
}

function topicList(root: HTMLElement, d: Data, p: Plein) {
  root.innerHTML = `<div class="row"><input type="search" aria-label="Zoeken in onderwerpen" placeholder="Zoek in dit plein">
    <select aria-label="Regiofilter"><option value="">Alles</option><option value="mine">Mijn regio's</option></select></div>
    <ul class="tkcards" aria-live="polite"></ul>`;
  const q = root.querySelector('input')!, filter = root.querySelector('select')!, list = root.querySelector('ul')!;
  filter.value = settings.topicMine ? 'mine' : '';
  let items: Topics | undefined, seq = 0;
  function draw() {
    if (!items) return;
    const regions = new Set(d.pleinen.filter(x => x.joined && x.region).map(x => x.region));
    if (items.region) regions.add(items.region);
    const mine = filter.value === 'mine';
    const rows = items.topics.filter(t => (!mine || t.pinned || t.region && regions.has(t.region)) && t.title.toLowerCase().includes(q.value.trim().toLowerCase()));
    list.innerHTML = rows.map(t => `<li><a href="/scene/onderwerp/${t.id}">
      <b>${t.unread ? '<i class="udot" aria-label="Nieuw"></i> ' : ''}${esc(t.title)}</b> ${regionChip(d, t.region)}
      <span class="small">${t.pinned ? 'Vastgezet · ' : ''}${t.locked ? 'Gesloten · ' : ''}${t.starter ? 'Door ' + esc(t.starter) + ' · ' : ''}${t.last_by ? 'Laatste bericht van ' + esc(t.last_by) + ', ' : ''}${esc(ago(Date.now() - t.last_at))}</span></a></li>`).join('')
      || `<li class="small">${mine && !regions.size ? 'Kies een regio op je <a href="/ik/muzikantkaart">Muzikantkaart</a>.' : q.value || mine ? 'Geen onderwerpen gevonden.' : 'Nog geen onderwerpen.'}</li>`;
  }
  q.oninput = draw;
  filter.onchange = () => { setSetting('topicMine', filter.value === 'mine'); draw() };
  return async () => {
    const n = ++seq, r = await topicsIn(p.id);
    if (!root.isConnected || seq !== n) return;
    if (!r.ok) { list.innerHTML = '<li>Onderwerpen laden lukte niet.</li>'; return }
    items = r.j;
    draw();
  };
}

function newTopic(d: Data, current?: Plein) {
  const open = d.pleinen.filter(x => x.state === 'open');
  const pick = current ?? open.find(x => /^caf[eé]$/i.test(x.title)) ?? open.find(x => !x.region) ?? open[0];
  if (!pick) return;
  const sheet = inspector('Nieuw onderwerp');
  sheet.innerHTML = `<form id="plStart">
    <label class="field"><span>Plein</span><select name="plein">${open.map(x => `<option value="${x.id}"${x.id === pick.id ? ' selected' : ''}>${esc(x.title)}</option>`).join('')}</select></label>
    <label class="field"><span>Titel</span><input name="title" maxlength="120" required placeholder="Een vraag of korte zin"></label>
    <div id="plSimilar" class="small" aria-live="polite"></div>
    <label class="field"><span>Bericht</span><textarea rows="5" name="text" maxlength="4000" required></textarea></label>
    <label class="field"><span>Regio (optioneel)</span><select name="region"><option value="">Geen regio</option>${d.regions.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label>
    <p class="small">Iedereen op Akkoord die muzikant is kan dit lezen.</p>
    <p role="alert"></p><div class="actions"><button class="pri">Plaatsen</button></div></form>`;
  const form = sheet.querySelector('form')!, title = form.querySelector('input')!, similar = $('plSimilar');
  const plein = form.querySelector('select')!, region = form.querySelector<HTMLSelectElement>('[name=region]')!;
  let topics: Topic[] = [];
  const suggest = () => {
    const words = title.value.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
    const matches = topics.map(t => ({ t, score: words.filter(w => t.title.toLowerCase().includes(w)).length }))
      .filter(x => x.score).sort((a, b) => b.score - a.score).slice(0, 3);
    similar.innerHTML = matches.length ? 'Bedoel je een van deze?' + matches.map(({ t }) => `<a href="/scene/onderwerp/${t.id}">${esc(t.title)}</a>`).join('') : '';
  };
  similar.onclick = e => { if ((e.target as HTMLElement).closest('a')) closeInspector() };
  title.oninput = suggest;
  const load = async () => {
    topics = []; suggest();
    const id = +plein.value, r = await topicsIn(id);
    if (!form.isConnected || +plein.value !== id || !r.ok) return;
    topics = r.j.topics;
    for (const opt of region.options) if (opt.value === r.j.region && opt.value) {
      opt.textContent = d.regions.find(x => x.id === opt.value)?.name + ' (jouw regio)';
    }
    suggest();
  };
  plein.onchange = load; void load();
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = form.querySelector('button')!;
    if (btn.disabled) return;
    btn.disabled = true;
    const r = await api('POST', `/api/pleinen/${plein.value}/topics`, { title: title.value, text: form.querySelector('textarea')!.value, region: region.value });
    btn.disabled = false;
    if (!form.isConnected) return;
    if (!r.ok) { form.querySelector('[role=alert]')!.textContent = r.j?.message || r.j?.error || 'Plaatsen lukte niet.'; return }
    closeInspector();
    go('/scene/onderwerp/' + r.j.id);
  };
}

// ---------- the overview ----------

/** /scene/pleinen: every plein I may see, joining, the digest, prefs, proposing. */
export async function showPleinen(main: HTMLElement, onSide: () => void) {
  redrawSide = onSide;
  document.title = 'Pleinen · Scene · Akkoord';
  openPlein = 0;
  if (!data && !(await loadPleinen())) { main.innerHTML = '<p>Pleinen laden lukte niet.</p>'; return }
  const d = data!;
  const digest = d.prefs.digest ? await api<{ on: boolean; pleinen: { id: number; title: string; lines: { by: string; text: string }[] }[] }>('GET', '/api/pleinen/digest', undefined, true) : null;
  // One row per plein (U56 #20): how lively it is in words (never a count),
  // a "Nieuw" mark and the last line for a joined plein, then who runs it.
  const now = Date.now();
  const card = (p: Plein) => `<li class="plcard${p.joined && p.unread ? ' unread' : ''}" data-plein="${p.id}" data-kind="${p.kind}">
      <div class="grow"><a href="/scene/plein/${p.id}"><b>${esc(p.title)}</b></a>${p.state === 'gesloten' ? ' <span class="small">(gesloten)</span>' : ''}
        <p class="small"><span class="plact">${p.joined && p.unread ? `${icon('chat')} Nieuw · ` : ''}${esc(activity(p.last_at, now))}${p.last_at ? ` <time>(${esc(ago(now - p.last_at))})</time>` : ''}</span></p>
        ${p.joined && p.last_body ? `<span class="small tklast">${esc(p.last_by || '?')}: ${esc(p.last_body)}</span>` : p.about ? `<span class="small tklast">${esc(p.about)}</span>` : ''}
        <span class="small">${p.orphan ? '<b>geen moderator</b>' : `moderatie: ${esc(mods(p) || 'nog niemand')}`}</span>${p.offer_mine ? ` <span class="small"><b>Aan jou overgedragen: neem je het aan?</b></span>` : ''}</div>
      <span class="acts">${p.kind==='cafe' ? muteButton(p) : p.joined ? `<button class="sm on" data-pa="join" data-id="${p.id}" data-on="0" aria-pressed="true" data-tip="Je doet mee: een stip bij nieuwe berichten. ${verb('click')} om te verlaten.">${icon('check')} Meegedaan</button>`
        : `<button class="sm" data-pa="join" data-id="${p.id}" data-on="1" aria-pressed="false" data-tip="Meedoen: dit plein in je lijst, met een stip bij nieuwe berichten">${icon('plus')} Meedoen</button>`}</span></li>`;
  // Joined pleinen first, then the liveliest: within each kind.
  const order = (ps: Plein[]) => [...ps].sort((a, b) => Number(b.kind==='cafe') - Number(a.kind==='cafe') || Number(!!b.joined) - Number(!!a.joined) || (b.last_at ?? 0) - (a.last_at ?? 0));
  const joined = order(d.pleinen.filter(p => p.joined)), rest = d.pleinen.filter(p => !p.joined);
  const speaker = full() ? hat(app.me!.name, app.me!.workspace.name) : app.me!.name;
  main.innerHTML = `<header>${icon('globe')}<h2>Pleinen</h2>${newButton(d)}</header>
    <div class="tkpanel" id="plAll">
      <p class="small">Pleinen zijn het forum van de scene: per regio, genre, instrument of onderwerp. Alleen voor muzikanten. Je praat als <b>${esc(speaker)}</b>${full() ? ' (de band van dit tabblad), met je foto uit die band (of het bandlogo als je als band post); je andere bands blijven onzichtbaar' : ''}.</p>
      ${digest?.ok && digest.j.on ? `<section class="pldigest" id="plDigest"><h3>Uit je pleinen, deze week</h3>${digest.j.pleinen.length ? digest.j.pleinen.map(x => `<div><a href="/scene/plein/${x.id}"><b>${esc(x.title)}</b></a><ul>${x.lines.map(l => `<li class="small"><b>${esc(l.by)}</b>: ${esc(l.text)}</li>`).join('')}</ul></div>`).join('') : '<p class="small">Deze week niets nieuws in de pleinen waar je meedoet.</p>'}</section>` : ''}
      ${joined.length ? `<section id="plJoined"><h3>Jouw pleinen</h3><ul class="tkcards">${joined.map(card).join('')}</ul></section>` : ''}
      ${rest.length ? `<section id="plOthers">${joined.length ? '<h3>Alle pleinen</h3>' : ''}${byKind(rest).map(([g, ps]) => `<h4 class="plkind">${esc(g)}</h4><ul class="tkcards">${order(ps).map(card).join('')}</ul>`).join('')}</section>` : ''}
      ${d.pleinen.length ? '' : '<p>Nog geen pleinen. De beheerder zet de eerste klaar.</p>'}
      ${proposeHtml(d)}
      <p class="small" id="plRustLink">${icon('bell')} Stille uren en het weekoverzicht “Uit je pleinen”: <a href="/ik/instellingen#plRustH">Ik → Instellingen → Meldingen</a>.</p>
    </div>`;
  main.querySelector('#plNew')?.addEventListener('click', () => newTopic(d));
  const root = $('plAll');
  root.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pa]');
    if (!b) return;
    if (b.dataset.pa === 'join') await join(+b.dataset.id!, b.dataset.on === '1', () => showPleinen(main, onSide));
    if (b.dataset.pa === 'editprop') { const x = d.proposals.find(y => y.id === +b.dataset.id!); if (x) showEdit(x, async () => { await loadPleinen(); showPleinen(main, onSide) }, true) }
  };

  root.onsubmit = async e => {
    const f = e.target as HTMLFormElement;
    if (f.id !== 'plPropose') return;
    e.preventDefault();
    const v = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
    const kind = v('kind');
    const r = await api<Plein>('POST', '/api/pleinen/propose', { title: v('title'), kind, about: v('about') });
    if (!r.ok) { toast(r.j?.error && /[a-z] [a-z]/.test(r.j.error) && !r.j.error.includes('required') ? r.j.error : 'Vul een naam in voor het plein.', 5000, 'shake'); return }
    toast('Voorgesteld. Een beheerder kijkt ernaar.', 5000, 'nod');
    await loadPleinen();
    showPleinen(main, onSide);
  };
}

/** A musician's proposals, then the form behind *Plein voorstellen* (folded). */
function proposeHtml(d: Data): string {
  return `${d.proposals.length ? '<h3>Mijn voorstellen</h3>' : ''}
    ${d.proposals.length ? `<ul class="tkcards" id="plMine">${d.proposals.map(p => `<li data-prop="${p.id}"><span class="grow"><b>${esc(p.title)}</b> <span class="small">${p.state === 'voorgesteld' ? 'wacht op de beheerder' : `afgewezen${p.note ? `: ${esc(p.note)}` : ''}`}</span>${p.about ? `<br><span class="small">${esc(p.about)}</span>` : ''}</span>
      ${p.state === 'voorgesteld' ? `<span class="acts"><button class="sm" data-pa="editprop" data-id="${p.id}">${icon('pencil')} Bewerken</button></span>` : ''}</li>`).join('')}</ul>` : ''}
    <details id="plProposeBox"><summary>${icon('plus')} Plein voorstellen</summary>
    <form class="form" id="plPropose">
      <p class="small">Na je proeftijd kun je een plein voorstellen. Na goedkeuring door de beheerder ben jij de eerste moderator. Je kunt er nog vier bij vragen.</p>
      <div class="field-pair">
        <label class="field"><span>Naam</span><input name="title" maxlength="60" placeholder="bv. Drummers, Oefenruimtes, Wie heeft een PA"></label>
        <label class="field"><span>Soort</span><select name="kind" id="plKind">${PLEIN_KINDS.map(([k, l]) => `<option value="${k}"${k === 'onderwerp' ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <label class="field"><span>Waarover (kort)</span><input name="about" maxlength="280"></label>
      <div class="actions"><button class="pri">Voorstellen</button></div></form></details>`;
}

function prefsHtml(p: Prefs): string {
  const hours = (sel: number) => Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === sel ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
  return `<form class="form" id="plPrefs" onsubmit="return false">
    <label class="check"><input type="checkbox" name="quiet"${p.quiet ? ' checked' : ''}><span>Stille uren<span class="small">Noemt of antwoordt iemand je in een plein, dan hoor je het pas daarna.</span></span></label>
    <div class="field-pair hours"><label class="field"><span>Van</span><select name="from">${hours(p.from)}</select></label><label class="field"><span>Tot</span><select name="to">${hours(p.to)}</select></label></div>
    <label class="check"><input type="checkbox" name="digest"${p.digest ? ' checked' : ''}><span>Weekoverzicht “Uit je pleinen”<span class="small">Bovenaan Scene → Pleinen: wat er deze week gezegd is in de pleinen waar je meedoet. Zonder getallen.</span></span></label>
  </form>`;
}

const pad = (h: number) => String(h).padStart(2, '0') + ':00';
const rustValue = (p: Prefs) => esc([p.quiet ? `Stil ${pad(p.from)}–${pad(p.to)}` : 'Geen stille uren', p.digest ? 'weekoverzicht' : ''].filter(Boolean).join(' · '));
/** Ik → Instellingen → Meldingen: the pleinen's quiet hours and weekly
 *  overview, as one settings row (they used to sit under the pleinen list). */
export async function drawPleinRust() {
  const box = document.getElementById('ikPleinRow');
  if (!box) return;
  if (!data && !(await loadPleinen())) return;
  const d = data;
  if (!d || !box.isConnected || (!full() && !d.pleinen.length)) return; // aanhang without a plein open to them: nothing to quiet
  const p = d.prefs;
  const html = row({ id: 'pleinrust', label: 'Pleinen: stille uren en weekoverzicht', labelId: 'plRustH', value: rustValue(p), valueId: 'plRustV', words: 'pleinen rust stille uren weekoverzicht uit je pleinen digest', editor: prefsHtml(p) });
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
  box.onchange = e => { if ((e.target as HTMLElement).closest('#plPrefs')) void savePrefs() };
}

async function savePrefs() {
  const f = document.getElementById('plPrefs') as HTMLFormElement | null;
  if (!f) return;
  const el = (n: string) => f.elements.namedItem(n) as HTMLInputElement;
  const body: Prefs = { quiet: el('quiet').checked, from: +el('from').value, to: +el('to').value, tz: -new Date().getTimezoneOffset(), digest: el('digest').checked };
  const r = await api<Prefs>('PUT', '/api/pleinen/prefs', body);
  if (!r.ok) { toast('Bewaren lukte niet.'); return }
  if (data) data.prefs = r.j;
  toast('Bewaard.', 2000, 'nod');
  const v = document.getElementById('plRustV'); // the row's value follows; the open editor stays as it is
  if (v) v.innerHTML = rustValue(r.j);
}

async function join(id: number, on: boolean, then: () => void) {
  const r = await api<Plein>('POST', `/api/pleinen/${id}/join`, { on });
  if (!r.ok) { toast('Dat lukte niet.'); return }
  if (data) data.pleinen = data.pleinen.map(p => p.id === id ? r.j : p);
  toast(r.j.kind==='cafe' ? (on ? 'Dempen opgeheven.' : 'Café gedempt.') : on ? `Je doet mee met ${r.j.title}.` : `${r.j.title} verlaten.`, 2500, on ? 'nod' : undefined);
  redrawSide();
  then();
}

// ---------- one plein ----------

/** /scene/plein/{id}: the plein's conversation with its rules around it. */
export async function showPlein(main: HTMLElement, id: number, onSide: () => void, topic?: Topic) {
  redrawSide = onSide;
  await loadPleinen();
  const found = data?.pleinen.find(p => p.id === id);
  if (!found) { main.innerHTML = '<p>Dit plein bestaat niet (meer) of is niet voor jou.</p>'; return }
  const p = found;
  openPlein = p.id;
  document.title = `${topic?.title ?? p.title} · Pleinen · Akkoord`;
  main.innerHTML = topic ? `<header><a class="btn sm tkback" href="/scene/plein/${id}">${icon('back')} ${esc(p.title)}</a>
    <span class="sp"></span><span class="tkacts"><button class="sm" id="plFollow"></button>
      <button class="sm" id="plTopicMenu" aria-haspopup="menu" aria-label="Acties voor dit onderwerp">${icon('dots')}</button></span></header>
    ${topic.pinned || topic.region ? `<div class="small">${topic.pinned ? 'Vastgezet ' : ''}${regionChip(data!, topic.region)}</div>` : ''}
    <h2 class="pltitle">${esc(topic.title)}</h2>
    ${topic.guide==='rules' ? '<p>Behandel elkaar met respect. Vraag toestemming voor je iets van een ander deelt. Houd privégegevens voor jezelf en meld ongewenste berichten via het berichtmenu.</p>' : ''}
    ${topic.guide==='intro' ? '<p>Wat speel je en met wie zou je graag muziek maken? Vertel het hieronder.</p>' : ''}
    ${topic.locked ? `<p class="small" id="plLock">${topic.lock_reason ? `Op slot gezet door ${esc(topic.locked_by || 'een moderator')}: ${esc(topic.lock_reason)}` : 'Dit onderwerp is gesloten. Je kunt het alleen lezen.'}</p>` : ''}
    <div class="tkpanel" id="tConv"></div>` : `<header><a class="sm btn tkback" href="/scene/pleinen" aria-label="Terug naar Pleinen">${icon('back')}</a>${icon('globe')}<h2 class="tkh">${esc(p.title)}</h2>
      <span class="sp"></span>
      <span class="tkacts" id="plActs">
        ${p.kind==='cafe' ? muteButton(p) : `<button class="sm${p.joined ? ' on' : ''}" data-pa="join" data-on="${p.joined ? 0 : 1}" aria-pressed="${!!p.joined}">${icon(p.joined ? 'check' : 'plus')}<span class="lbl"> ${p.joined ? 'Meegedaan' : 'Meedoen'}</span></button>`}
        ${p.moderator ? `<label class="sm plslow" data-tip="Langzame modus: zo lang wacht iedereen (behalve moderators) tussen twee berichten">${icon('repeat')}<span class="lbl"> Langzaam</span>
          <select data-pa="slow" aria-label="Langzame modus">${SLOW.map(([s, l]) => `<option value="${s}"${s === p.slow ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <button class="sm" data-pa="log">${icon('list')}<span class="lbl"> Beheerlogboek</span></button>` : ''}
        ${p.kind!=='cafe' && p.manager ? `<button class="sm" data-pa="edit" id="plEdit" data-tip="Naam en omschrijving van dit plein">${icon('pencil')}<span class="lbl"> Bewerken</span></button>` : ''}
        ${p.kind!=='cafe' && p.manager ? `<button class="sm" data-pa="mods">${icon('users')}<span class="lbl"> Moderatoren</span></button>` : ''}
        ${p.kind!=='cafe' && (p.moderator || p.manager) && !p.orphan && p.state === 'open' ? `<button class="sm" data-pa="handover" id="plHandover" data-tip="Het beheer aan iemand anders aanbieden">${icon('share')}<span class="lbl"> Overdragen</span></button>` : ''}
      </span></header>
    <div class="small plinfo"><span id="plInfo">${infoLine(p)}</span> <button class="sm" id="plPublicLog">Logboek</button></div>
    <div class="plstate" id="plState"${stateHtml(p) ? '' : ' hidden'}>${stateHtml(p)}</div>
    <section class="pltopics"><div class="row"><h3>Onderwerpen</h3>${p.state === 'open' ? newButton(data!) : ''}</div>
      <div id="plTopics"></div></section>
    <h3 class="plgeneral">Algemeen</h3><div class="tkpanel" id="tConv"></div>`;
  updateList = null;
  if (topic) {
    followControl($('plFollow'), topic);
    const tools = $('plTopicMenu');
    tools.onclick = () => topicMenu(tools, p, topic, () => showTopic(main, topic.id, onSide));
    updateList = async () => {
      const current = await api<{ topic: Topic; plein: number }>('GET', '/api/topics/' + topic.id, undefined, true);
      if (!current.ok || !tools.isConnected) return;
      const t = current.j.topic;
      if (current.j.plein !== p.id || t.title !== topic.title || t.pinned !== topic.pinned || t.locked !== topic.locked || t.lock_reason !== topic.lock_reason)
        await showPlein(main, current.j.plein, onSide, t);
      else topic.question = t.question;
    };
  } else {
    main.querySelector('#plNew')?.addEventListener('click', () => newTopic(data!, p));
    updateList = topicList($('plTopics'), data!, p);
    void updateList();
    setupActions(p, main, onSide);
    $('plPublicLog').onclick = () => showReaderLog(p);
  }
  mountDiscussion(p, topic);
}

function setupActions(p: Plein, main: HTMLElement, onSide: () => void) {
  const id = p.id;
  const acts = $('plActs');
  const again = () => showPlein(main, id, onSide);
  acts.onclick = $('plState').onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pa]');
    if (!b || b.tagName === 'SELECT') return;
    if (b.dataset.pa === 'join') await join(p.id, b.dataset.on === '1', again);
    if (b.dataset.pa === 'log') showLog(p);
    if (b.dataset.pa === 'mods') showMods(p, again);
    if (b.dataset.pa === 'edit') showEdit(p, again);
    if (b.dataset.pa === 'handover') showHandover(p, again);
    if (b.dataset.pa === 'withdraw') { if ((await api('POST', `/api/pleinen/${p.id}/handover`, { member: 0 })).ok) { toast('Overdracht ingetrokken.', 2500); again() } else toast('Dat lukte niet.') }
    if (b.dataset.pa === 'accept' || b.dataset.pa === 'decline') {
      const accept = b.dataset.pa === 'accept';
      const r = await api('POST', `/api/pleinen/${p.id}/handover/answer`, { accept });
      if (!r.ok) { toast(r.status === 409 ? 'Je kunt dit plein nu niet overnemen.' : 'Dat lukte niet.', 4000, 'shake'); again(); return }
      toast(accept ? `Jij beheert nu ${p.title}.` : 'Afgeslagen.', 4000, accept ? 'nod' : undefined);
      again();
    }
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
}

function mountDiscussion(p: Plein, topic?: Topic) {
  const me = app.me!, lid = may('beheer');
  const hatSel = () => document.getElementById('plHat') as HTMLSelectElement | null;
  view = mountConv($('tConv'), topic?.id ?? p.conv, {
    changed: async () => {
      if (!topic) return;
      const btn = document.getElementById('plFollow');
      const r = await api<{ topic: Topic }>('GET', '/api/topics/' + topic.id);
      if (btn?.isConnected && r.ok) followControl(btn, r.j.topic);
    },
    scopedPics: true,
    share: 'plein',
    placeholder: topic?.guide === 'intro' ? 'Ik ben …, ik speel … in … en ik zoek …' : topic ? 'Schrijf je reactie' : `Bericht in ${p.title}`,
    empty: 'Nog niets gezegd in dit plein. Begin maar.',
    composerTop: () => `<div class="row plhat small">${icon('user')} Je post als ${lid
      ? `<select id="plHat" aria-label="Posten als"><option value="me">${esc(hat(me.name, me.workspace.name))}</option><option value="band">${esc(me.workspace.name)} (als band)</option></select>`
      : `<b>${esc(full() ? hat(me.name, me.workspace.name) : me.name)}</b>`}</div>`,
    postExtra: () => ({ as_band: hatSel()?.value === 'band' }),
    failText: (status, j) => {
      if (status === 429 && j?.slow) return `Langzame modus: nog ${j.wait ?? j.slow} seconden wachten.`;
      if (j?.promo || j?.everyone || j?.as_band || j?.probation || j?.blocked || j?.reach) return j.error;
      if (status === 400 && typeof j?.error === 'string' && /^[A-Z]/.test(j.error) && j.error.endsWith('.')) return j.error;
      return null;
    },
    action: (a, m) => {
      if (a !== 'appeal' || !m?.mine || !m.hidden_reason || m.moderated) return false;
      appeal(p, m, topic);
      return true;
    },
    menu: (m: Msg): CtxItem[] => {
      const out: CtxItem[] = [];
      if (p.moderator && !m.deleted) out.push(m.hidden
        ? { label: 'Weer tonen', icon: 'eye', run: () => { hide(p, m, false, '') } }
        : { label: 'Verbergen…', icon: 'eye', danger: true, run: () => askHide(p, m) });
      // Melden… (report.ts) comes from conv.ts's menu for every message of someone else.
      return out;
    },
    seen: () => { void loadPleinen().then(redrawSide) },
  });
}

function topicMenu(btn: HTMLElement, p: Plein, t: Topic, refresh: () => void) {
  const items: CtxItem[] = [];
  if (p.moderator && p.state === 'open' && !t.guide && (!t.locked || t.lock_reason)) {
    const targets = data?.pleinen.filter(x => x.moderator && x.id !== p.id && x.state === 'open') ?? [];
    const item = (action: string, label: string, icon: string) => items.push({
      label, icon, run: () => changeTopic(p, t, action, label, targets, refresh)
    });
    if (t.locked) item('unlock', 'Heropenen', 'reply');
    else item('lock', 'Op slot', 'lock');
    if (targets.length) item('move', 'Verplaatsen', 'move');
    if (t.pinned) item('unpin', 'Losmaken', 'x');
    else item('pin', 'Vastzetten', 'star');
    item('rename', 'Titel aanpassen', 'pencil');
    items.push('-');
  }
  items.push({ label: 'Logboek van het plein', icon: 'list', run: () => showReaderLog(p) });
  if (t.question) items.push(reportItem('message', t.question, { label: 'eerste bericht van ' + t.title }));
  menu(btn, items, 'Onderwerp', 'end');
}

function changeTopic(p: Plein, t: Topic, action: string, label: string, targets: Plein[], refresh: () => void) {
  const b = inspector(label);
  b.innerHTML = `<form id="plModerate" class="form"><p>${esc(t.title)}</p>
    ${action === 'rename' ? `<label class="field"><span>Nieuwe titel</span><input name="rename" maxlength="120" required value="${esc(t.title)}"></label>` : ''}
    ${action === 'move' ? `<label class="field"><span>Naar welk plein?</span><select name="target" required>
      <option value="">Kies een plein</option>${targets.map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('')}</select></label>
      <p class="small">Reacties en volgers verhuizen mee. De link blijft werken.${t.pinned ? ' Het onderwerp staat daar niet meer vast.' : ''}</p>` : ''}
    ${action === 'lock' ? '<p class="small">Iedereen kan het onderwerp blijven lezen. Reageren kan pas weer na heropening.</p>' : ''}
    ${action === 'pin' ? '<p class="small">Bovenaan het plein is ruimte voor drie vastgezette onderwerpen.</p>' : ''}
    <label class="field"><span>Reden</span><input name="reason" maxlength="200" required></label>
    <p class="small">Iedereen die ${action === 'move' ? 'een van beide pleinen' : 'dit plein'} kan lezen, ziet je naam en reden in het logboek. Noem geen melder of privégegevens.</p>
    <p role="alert"></p><div class="actions"><button class="pri">${esc(label)}</button><button type="button" data-x>Annuleren</button></div></form>`;
  const f = b.querySelector<HTMLFormElement>('#plModerate')!;
  f.querySelector<HTMLElement>('input,select')!.focus();
  f.querySelector<HTMLButtonElement>('[data-x]')!.onclick = () => closeInspector();
  f.onsubmit = async e => {
    e.preventDefault();
    const submit = f.querySelector<HTMLButtonElement>('.pri')!, error = f.querySelector<HTMLElement>('[role=alert]')!;
    const fields = new FormData(f);
    const reason = String(fields.get('reason') ?? '').trim(), rename = String(fields.get('rename') ?? '').trim();
    if (!reason) { error.textContent = 'Geef een reden.'; return }
    if (action === 'rename' && (!rename || rename === t.title)) { error.textContent = 'Vul een andere titel in.'; return }
    submit.disabled = true;
    const r = await api<{ error?: string }>('PUT', `/api/topics/${t.id}/moderation`, {
      plein: p.id, title: t.title, locked: !!t.locked, pinned: !!t.pinned, action, reason, rename, target: Number(fields.get('target')),
    }, true);
    submit.disabled = false;
    if (!r.ok && r.status !== 409) {
      error.textContent = r.status === 403 ? 'Je kunt dit onderwerp hier niet beheren.' : 'Aanpassen lukte niet. Controleer je invoer en probeer opnieuw.';
      return;
    }
    if (f.isConnected) closeInspector();
    if (!r.ok) toast(r.j?.error?.startsWith('Er staan') ? r.j.error : 'Het onderwerp is intussen gewijzigd. Controleer de nieuwe gegevens.', 5000);
    else toast('Onderwerp aangepast.', 2000, 'nod');
    refresh();
  };
}

async function showReaderLog(p: Plein) {
  const b = inspector(`Logboek · ${p.title}`);
  b.innerHTML = '<ul class="ntl" id="plReaderLog" aria-live="polite"><li>Laden…</li></ul>';
  const list = $('plReaderLog');
  const r = await api<{ at: number; actor: string; action: string; reason?: string; topic?: number }[]>('GET', `/api/pleinen/${p.id}/moderation`);
  if (!r.ok) { list.innerHTML = '<li>Laden lukte niet.</li>'; return }
  list.innerHTML = r.j.map(e => {
    const subject = e.topic ? `<a href="/scene/onderwerp/${e.topic}">Onderwerp #${e.topic}</a> ` : '';
    const action = e.action === 'slow' ? 'Langzame modus' : e.action === 'verborgen' ? 'Bericht verborgen' : e.action === 'teruggezet' ? 'Bericht teruggezet' : e.action;
    const reason = e.action === 'slow' ? slowLabel(Number(e.reason)) : e.reason;
    return `<li><div>${subject}${esc(action)}${reason ? ` · ${esc(reason)}` : ''}
      <div class="small">${esc(e.actor || 'Beheer')} · ${esc(new Date(e.at).toLocaleString('nl-NL'))}</div></div></li>`;
  }).join('') || '<li class="small">Nog geen ingrepen.</li>';
}

// An appeal is a private note to the administrators. Never report the author
// for their own message or send the hidden text with the appeal.
function appeal(p: Plein, m: Msg, t?: Topic) {
  const b = inspector('Bezwaar maken');
  const ref = `Bezwaar tegen het verbergen van bericht #${m.id} in plein #${p.id}.`;
  const route = t ? `/scene/onderwerp/${t.id}` : `/scene/plein/${p.id}`;
  b.innerHTML = `<form class="form" id="plAppeal"><p>${esc(ref)}</p>
    <label class="field"><span>Waarom wil je dat de beheerder dit opnieuw bekijkt?</span>
      <textarea name="note" rows="4" maxlength="1700" required></textarea></label>
    <p class="small">Alleen de beheerders ontvangen je naam, de verwijzing hierboven en je toelichting. Het verborgen bericht sturen we niet mee.</p>
    <p role="alert"></p><div class="actions"><button class="pri">Naar beheer sturen</button><button type="button" data-x>Annuleren</button></div></form>`;
  const f = b.querySelector<HTMLFormElement>('#plAppeal')!, note = f.querySelector('textarea')!;
  note.focus();
  f.querySelector<HTMLButtonElement>('[data-x]')!.onclick = () => closeInspector();
  f.onsubmit = async e => {
    e.preventDefault();
    const submit = f.querySelector<HTMLButtonElement>('.pri')!, error = f.querySelector<HTMLElement>('[role=alert]')!;
    if (!note.value.trim()) { error.textContent = 'Geef een toelichting.'; return }
    submit.disabled = true;
    const r = await api('POST', '/api/problems', { note: ref + ' ' + note.value.trim(), route }, true);
    submit.disabled = false;
    if (!r.ok) { error.textContent = r.status === 429 ? 'Je hebt vandaag al vijf meldingen verstuurd. Probeer het morgen opnieuw.' : 'Versturen lukte niet. Probeer opnieuw.'; return }
    if (f.isConnected) closeInspector();
    toast('Je bezwaar is naar beheer gestuurd.', 3000, 'nod');
  };
}

function askHide(p: Plein, m: Msg) {
  const b = inspector('Bericht verbergen');
  b.innerHTML = `<form class="form" id="plHide"><p class="small">Van <b>${esc(m.author_name)}</b>${m.band && !m.as_band ? ` · ${esc(m.band)}` : ''}: “${esc(m.body.slice(0, 160))}”</p>
    <label class="field"><span>Reden voor de schrijver en alle lezers van dit plein. Noem geen melder of privégegevens.</span><input name="reason" maxlength="200" required placeholder="bv. Geen reclame buiten de promo-kaart"></label>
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
  const r = await api('POST', `/api/pleinen/${p.id}/messages/${m.id}/hide`, { hide: on, reason, publish_reason: on });
  if (!r.ok) { toast('Dat lukte niet.'); return false }
  toast(on ? 'Verborgen. De schrijver ziet waarom.' : 'Het bericht is weer zichtbaar.', 3000, 'nod');
  view?.sync(); // live skips this tab
  return true;
}

async function showLog(p: Plein) {
  const b = inspector(`Beheerlogboek · ${p.title}`);
  const r = await api<{ at: number; actor: string; action: string; reason?: string; snapshot?: string }[]>('GET', `/api/pleinen/${p.id}/log`);
  b.innerHTML = r.ok ? `<ul class="ntl" id="plLog">${r.j.map(e => `<li><b>${esc(e.actor || 'Beheer')}</b> ${esc(e.action)}${e.reason ? `: ${esc(e.reason)}` : ''} <span class="small">${esc(ago(Date.now() - e.at))}</span>${e.snapshot ? `<blockquote class="small">${esc(e.snapshot.slice(0, 300))}</blockquote>` : ''}</li>`).join('') || '<li class="small">Nog niets.</li>'}</ul>` : '<p class="small">Laden lukte niet.</p>';
}

/** Moderators edit the title and description. Until approval the proposal
 *  belongs to its author. Admins may also change the kind or close a plein. */
function showEdit(p: Plein, then: () => void, proposal = false) {
  const admin = !!data?.admin && !proposal, all = admin || proposal;
  const b = inspector(proposal ? `Voorstel bewerken · ${p.title}` : `Plein bewerken · ${p.title}`);
  b.innerHTML = `<form class="form" id="plEditF">
    ${proposal ? '<p class="small">Je kunt je voorstel nog aanpassen totdat de beheerder beslist.</p>' : `<p class="small">Wat iedereen die het plein ziet bovenaan leest. De wijziging komt in het logboek.${admin ? '' : ' Of het open is, regelt de beheerder.'}</p>`}
    <label class="field"><span>Naam</span><input name="title" maxlength="60" required value="${esc(p.title)}"></label>
    <label class="field"><span>Waarover (kort)</span><textarea name="about" maxlength="280" rows="3">${esc(p.about ?? '')}</textarea></label>
    ${all ? `<label class="field"><span>Soort</span><select name="kind">${PLEIN_KINDS.map(([k, l]) => `<option value="${k}"${k === p.kind ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field" data-region${p.kind === 'regio' ? '' : ' hidden'}><span>Regio</span><select name="region">${(data?.regions ?? []).map(x => `<option value="${esc(x.id)}"${x.id === p.region ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
` : ''}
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
    }
    if (admin) body.state = el('closed')!.checked ? 'gesloten' : 'open';
    const path = admin ? `/api/admin/pleinen/${p.id}` : `/api/pleinen/${p.id}`;
    let r = await api<Plein>('PUT', path, body, true);
    if (admin && r.status === 403 && r.j?.reauth) { if (!await reauth()) return; r = await api<Plein>('PUT', path, body, true) }
    if (!r.ok) { toast(r.status === 400 ? 'Dat klopt niet: geef het plein een naam.' : r.status === 403 ? 'Alleen een moderator kan dit plein aanpassen.' : 'Bewaren lukte niet.', 5000, 'shake'); return }
    closeInspector(); toast('Bewaard.', 2000, 'nod');
    if (data) { data.pleinen = data.pleinen.map(x => x.id === p.id ? { ...x, ...r.j } : x) }
    then();
  };
}

/** Overdragen: only people who wrote in this plein may take over. */
async function showHandover(p: Plein, then: () => void) {
  const b = inspector(`Overdragen · ${p.title}`);
  const r = await api<{ people: { id: number; name: string; band: string }[] }>('GET', `/api/pleinen/${p.id}/handover`);
  if (!r.ok) { b.textContent = 'De deelnemers konden niet worden geladen.'; return }
  const people = r.j.people ?? [];
  b.innerHTML = `<form class="form" id="plHandF"><p class="small">Kies iemand die hier schreef. Als diegene het aanbod aanneemt, vervangt die alle huidige moderatoren.</p>
    ${people.length ? `<div class="checks">${people.map((x, i) => `<label class="check"><input type="radio" name="to" value="${x.id}"${i ? '' : ' checked'}><span>${esc(hat(x.name, x.band))}</span></label>`).join('')}</div>
    <div class="actions"><button class="pri">Aanbieden</button><button type="button" data-x>Annuleren</button></div>`
    : `<p>Er is nog niemand om het plein aan over te dragen. De beheerder kan ook een moderator kiezen.</p><div class="actions"><button type="button" data-x>Sluiten</button></div>`}</form>`;
  const f = b.querySelector<HTMLFormElement>('#plHandF')!;
  f.querySelector<HTMLButtonElement>('[data-x]')!.onclick = () => closeInspector();
  f.onsubmit = async e => {
    e.preventDefault();
    const to = +((f.elements.namedItem('to') as RadioNodeList | null)?.value ?? 0);
    if (!to) return;
    const x = await api('POST', `/api/pleinen/${p.id}/handover`, { member: to });
    if (!x.ok) { toast('Aanbieden lukte niet.', 4000, 'shake'); return }
    closeInspector(); toast('Aangeboden. Je hoort het als die het aanneemt.', 4000, 'nod'); then();
  };
}

async function showMods(p: Plein, then: () => void) {
  const b = inspector(`Moderatoren · ${p.title}`);
  const r = await api<{ people: Plein['moderators'] }>('GET', `/api/pleinen/${p.id}/handover?for=moderators`);
  if (!r.ok) { b.textContent = 'De deelnemers konden niet worden geladen.'; return }
  const ms = [...new Map([...p.moderators, ...r.j.people].map(m => [m.id, m])).values()];
  const on = new Set(p.moderators.map(m => m.id));
  b.innerHTML = `<form class="form" id="plMods"><p class="small">Kies één tot vijf moderatoren. Zij kunnen berichten verbergen, de langzame modus instellen en andere moderatoren kiezen. Vink jezelf uit om het beheer op te geven.</p>
    <div class="checks">${ms.map(m => `<label class="check"><input type="checkbox" name="m" value="${m.id}"${on.has(m.id) ? ' checked' : ''}><span>${esc(hat(m.name, m.band))}</span></label>`).join('')}</div>
    <div class="actions"><button class="pri">Bewaren</button></div></form>`;
  b.querySelector<HTMLFormElement>('#plMods')!.onsubmit = async e => {
    e.preventDefault();
    const ids = [...b.querySelectorAll<HTMLInputElement>('[name=m]:checked')].map(x => +x.value);
    if (!ids.length || ids.length > 5) { toast('Kies één tot vijf moderatoren.', 4000, 'shake'); return }
    const x = await api('PUT', `/api/pleinen/${p.id}/moderators`, { members: ids });
    if (!x.ok) { toast('Kies één tot vijf verschillende personen.', 4000, 'shake'); return }
    closeInspector(); toast('Bewaard.', 2000, 'nod'); then();
  };
}

// ---------- live ----------

let liveTimer = 0;
let openPlein = 0; // the plein whose page is showing (0: none)

/** The open plein changed elsewhere (a new title, description, state): its header follows, without remounting the conversation. */
function refreshOpen() {
  const p = data?.pleinen.find(x => x.id === openPlein);
  const h = document.querySelector<HTMLElement>('#vScene .tkmain h2.tkh'), info = document.getElementById('plInfo');
  if (document.getElementById('plTopicMenu')) { void updateList?.(); return }
  if (!p || !h || !info) return;
  h.textContent = p.title;
  info.innerHTML = infoLine(p);
  void updateList?.();
  const st = document.getElementById('plState');
  if (st) { const html = stateHtml(p); st.innerHTML = html; st.hidden = !html }
  document.title = `${p.title} · Pleinen · Akkoord`;
}
/** Keep the dots and the list current: a plein changed, or a message came in a joined plein. */
export function initPleinen(onChange: () => void) {
  onLive(e => {
    if (e.type !== 'changed' || e.topic !== 'talk' || !data) return;
    const conv = /^\/api\/convs\/(\d+)$/.exec(e.path ?? '')?.[1];
    if (e.path !== '/api/pleinen' && !(conv && data.pleinen.some(p => p.conv === +conv && p.joined))) return;
    clearTimeout(liveTimer);
    liveTimer = window.setTimeout(async () => { if (await loadPleinen()) { refreshOpen(); markPleinTab(); onChange() } }, 400);
  });
}

/** The plein of a conversation id (a notice's link), if it is one I can see. */
export const pleinOfConv = (conv: number) => data?.pleinen.find(p => p.conv === conv)?.id ?? 0;

/** Open a plein by its conversation (a notice, a copied message link). */
export function goPlein(id: number) { go(`/scene/plein/${id}`) }
