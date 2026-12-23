// The one page for "bestaat niet / niet meer / niet voor jou" (UX §4an).
// An unknown address under /b/{band}/, and every object page whose object the
// server does not give this member (404/403), draw this page instead of a
// list or a toast. The words are in goneinfo.ts. The address stays in the bar,
// so the person sees what was asked; the one way back is the list the object
// belongs to. When the object is in another band of this person, the server
// says which (GET /api/bands/resolve answers only for what you may see), and
// the page offers to open it there.

import { t as uiText, locale } from './i18n.ts';
import { $, esc, api, app, band, here, mascot } from './core.ts';
import { icon } from './icons.ts';
import { goneCopy, bareObject, type GoneKind } from './goneinfo.ts';

export { goneLine, isGone } from './goneinfo.ts';

let drawn = 0;

/** Show the gone page for this kind of object (or 'page' for an unknown address). */
export function showGone(kind: GoneKind) {
  const seq = ++drawn, asked = location.href;
  for (const v of document.querySelectorAll('.view.active')) v.classList.remove('active');
  const view = $('vGone');
  view.classList.add('active');
  view.dataset.kind = kind;
  const c = goneCopy(kind);
  $('goneBox').innerHTML = `<h2 id="goneH">${icon('search')} ${esc(c.title)}</h2>
    <p id="goneWhy">${esc(c.line)}</p>
    <p class="small">${uiText('adminMsg.asked')} <code id="goneAsked">${esc(here() + location.search)}</code></p>
    <div class="row" id="goneWays"><a class="btn pri" id="goneBack" href="${esc(c.back)}">${icon('back')} ${esc(c.backLabel)}</a></div>`;
  document.title = c.title + ' · Akkoord';
  mascot('shake');
  if (kind !== 'page') void elsewhere(seq, asked);
}

// The same object in another band of yours: one more way, above the list.
async function elsewhere(seq: number, asked: string) {
  const o = bareObject(here(), location.search);
  if (!o || !app.me || (app.me.bands?.length ?? 0) < 2) return;
  const r = await api<{ slug: string }>('GET', `/api/bands/resolve?${o.kind}=${o.id}`, undefined, true);
  if (!r.ok || r.j.slug === band() || seq !== drawn || location.href !== asked) return;
  const other = app.me.bands?.find(b => b.slug === r.j.slug);
  if (!other) return;
  const a = document.createElement('a');
  a.className = 'btn pri'; a.id = 'goneOther'; a.setAttribute('data-band-link', '');
  a.href = '/b/' + other.slug + here() + location.search + location.hash;
  a.innerHTML = `${icon('users')} ${uiText('adminMsg.openIn', {name:esc(other.name)})}`;
  const back = $('goneBack');
  back.classList.remove('pri');
  back.before(a);
  $('goneWhy').textContent = uiText('adminMsg.other', {name:other.name});
}

// ---------- a band that moved to another server (V10, DESIGN §9f) ----------
// The old server answers a former member's band request with 410 and where
// the band went. The page names it, sends them there and lists what is still
// on this device (song drafts), so nothing they typed is lost. The drafts
// stay: bandGone would drop them.

export interface Moved { move: string; target?: string; resolver?: string; band?: string; own?: number; own_until?: number }

const DRAFTS = 'akkoord.songs.draft.';
const draftTitle = (body: string) => (/^\s*(?:title|titel)\s*:\s*(.+)$/im.exec(body)?.[1] ?? body.split('\n').find(l => l.trim()) ?? '').trim().slice(0, 60);

/** Show where this band went (a 410 with moved), with the drafts still on this device. */
export function showMoved(m: Moved) {
  ++drawn;
  for (const v of document.querySelectorAll('.view.active')) v.classList.remove('active');
  const view = $('vGone');
  view.classList.add('active');
  view.dataset.kind = 'moved';
  let host = '';
  try { host = m.target ? new URL(m.target).host : '' } catch { /* no target named */ }
  const name = m.band || uiText('moved.theBand');
  const drafts: { key: string; title: string; t: number; body: string; base: number }[] = [];
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(DRAFTS + band() + '.')) continue;
    try { const d = JSON.parse(localStorage.getItem(k) ?? 'null'); if (d?.body) drafts.push({ key: k, title: draftTitle(d.body), t: d.t || 0, body: d.body, base: d.base || 0 }) } catch { /* not a draft */ }
  }
  drafts.sort((a, b) => b.t - a.t);
  const title = host ? uiText('moved.head', { band: name, host }) : uiText('moved.headNoHost', { band: name });
  $('goneBox').innerHTML = `<h2 id="goneH">${icon('move')} ${esc(title)}</h2>
    <p id="goneWhy">${esc(uiText('moved.line'))}</p>
    ${host ? `<div class="row" id="goneWays"><a class="btn pri" id="movedGo" href="${esc(m.target!)}/" rel="noopener">${icon('newtab')} ${esc(uiText('moved.go', { host }))}</a></div>` : ''}
    ${drafts.length ? `<h3 id="movedDraftsH">${esc(uiText('moved.drafts'))}</h3>
    <p class="small">${esc(uiText('moved.draftsLine'))}</p>
    <ul id="movedDrafts">${drafts.map((d, i) => `<li data-draft="${i}"><span>${esc(d.title || uiText('moved.untitled'))}${d.t ? ` · ${esc(new Date(d.t).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }))}` : ''}</span>
      <span class="row">${host ? `<button type="button" class="pri" data-carry="${i}">${icon('newtab')} ${esc(uiText('mvp.carry'))}</button>` : ''}
      <button type="button" data-copy="${i}">${icon('copy')} ${esc(uiText('moved.copy'))}</button>
      <button type="button" data-file="${i}">${icon('download')} ${esc(uiText('mvp.saveFile'))}</button></span></li>`).join('')}</ul>` : ''}
    ${m.own ? `<h3 id="movedOwnH">${esc(uiText('mvp.ownHead'))}</h3><p class="small" id="movedOwn">${esc(uiText('mvp.ownLine', { n: String(m.own), date: m.own_until ? new Date(m.own_until * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long' }) : '' }))}
      <a href="/ik/instellingen#personal">${esc(uiText('mvp.myData'))}</a></p>` : ''}`;
  for (const b of $('goneBox').querySelectorAll<HTMLButtonElement>('[data-copy]')) b.onclick = async () => {
    try { await navigator.clipboard.writeText(drafts[+b.dataset.copy!].body); b.textContent = uiText('moved.copied') } catch { b.textContent = uiText('moved.copyFailed') }
  };
  for (const b of $('goneBox').querySelectorAll<HTMLButtonElement>('[data-file]')) b.onclick = () => saveFile(drafts[+b.dataset.file!]);
  for (const b of $('goneBox').querySelectorAll<HTMLButtonElement>('[data-carry]')) b.onclick = () => void carry(drafts[+b.dataset.carry!], m, b);
  document.title = title + ' · Akkoord';
  if (localStorage.getItem('akkoord.band') === band()) localStorage.removeItem('akkoord.band');
}

/** Bewaren als bestand: the draft as a .txt in the song format, to open in the new editor. */
function saveFile(d: { title: string; body: string; t: number }) {
  const head = `# ${uiText('mvp.fileHead', { host: location.host, date: d.t ? new Date(d.t).toLocaleDateString(locale()) : '' })}\n`;
  const url = URL.createObjectURL(new Blob([head + d.body], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${(d.title || 'liedje').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'liedje'}.txt`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Meenemen (V09 design §6.2): this server names the song and base as the
 *  move's ids, the new server's page asks for the draft, and only that
 *  origin receives it. */
async function carry(d: { key: string; title: string; body: string; t: number; base: number }, m: Moved, b: HTMLButtonElement) {
  const id = +(d.key.split('.').pop() ?? 0);
  let origin = '';
  try { origin = new URL(m.target!).origin } catch { return }
  b.disabled = true;
  // The tab opens on the tap itself (a browser blocks a window opened after a wait), then goes to the song.
  const w = window.open('about:blank', '_blank');
  if (!w) { b.disabled = false; b.textContent = uiText('mvp.carryBlocked'); return }
  // The 410 for this draft's song: the move's ids (a plain fetch, so the page is not drawn again).
  const r = await fetch(`/api/b/${encodeURIComponent(band())}/songs/${id}${d.base ? `?base=${d.base}` : ''}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  const song = j?.moved?.song as number | undefined, base = (j?.moved?.base as number | undefined) ?? 0;
  if (!song) { w.close(); b.disabled = false; b.textContent = uiText('mvp.carryNone'); return }
  w.location.href = `${origin}/verhuisd/${encodeURIComponent(m.move)}/song/${song}?concept=1`;
  const onMsg = (e: MessageEvent) => {
    if (e.origin !== origin || e.source !== w) return;
    if (e.data?.type === 'akkoord-concept-ready') w.postMessage({ type: 'akkoord-concept', move: m.move, song, base, body: d.body, t: d.t, from: location.host }, origin);
    if (e.data?.type === 'akkoord-concept-taken') { removeEventListener('message', onMsg); b.innerHTML = `${icon('check')} ${esc(uiText('mvp.carryDone'))}` }
    if (e.data?.type === 'akkoord-concept-missing') { removeEventListener('message', onMsg); b.disabled = false; b.textContent = uiText('mvp.carryNone') }
  };
  addEventListener('message', onMsg);
  setTimeout(() => { removeEventListener('message', onMsg); if (b.disabled && !b.textContent?.includes(uiText('mvp.carryDone'))) { b.disabled = false; b.textContent = uiText('mvp.carryLate') } }, 60000);
}
