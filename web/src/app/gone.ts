// The one page for "bestaat niet / niet meer / niet voor jou" (UX §4an).
// An unknown address under /b/{band}/, and every object page whose object the
// server does not give this member (404/403), draw this page instead of a
// list or a toast. The words are in goneinfo.ts. The address stays in the bar,
// so the person sees what was asked; the one way back is the list the object
// belongs to. When the object is in another band of this person, the server
// says which (GET /api/bands/resolve answers only for what you may see), and
// the page offers to open it there.

import { t as uiText } from './i18n.ts';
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

export interface Moved { move: string; target?: string; resolver?: string; band?: string }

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
  const drafts: { key: string; title: string; t: number; body: string }[] = [];
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(DRAFTS + band() + '.')) continue;
    try { const d = JSON.parse(localStorage.getItem(k) ?? 'null'); if (d?.body) drafts.push({ key: k, title: draftTitle(d.body), t: d.t || 0, body: d.body }) } catch { /* not a draft */ }
  }
  drafts.sort((a, b) => b.t - a.t);
  const title = host ? uiText('moved.head', { band: name, host }) : uiText('moved.headNoHost', { band: name });
  $('goneBox').innerHTML = `<h2 id="goneH">${icon('move')} ${esc(title)}</h2>
    <p id="goneWhy">${esc(uiText('moved.line'))}</p>
    ${host ? `<div class="row" id="goneWays"><a class="btn pri" id="movedGo" href="${esc(m.target!)}/" rel="noopener">${icon('newtab')} ${esc(uiText('moved.go', { host }))}</a></div>` : ''}
    ${drafts.length ? `<h3 id="movedDraftsH">${esc(uiText('moved.drafts'))}</h3>
    <p class="small">${esc(uiText('moved.draftsLine'))}</p>
    <ul id="movedDrafts" class="plain">${drafts.map((d, i) => `<li data-draft="${i}"><span>${esc(d.title || uiText('moved.untitled'))}${d.t ? ` · ${esc(new Date(d.t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))}` : ''}</span>
      <button type="button" data-copy="${i}">${icon('copy')} ${esc(uiText('moved.copy'))}</button></li>`).join('')}</ul>` : ''}`;
  for (const b of $('goneBox').querySelectorAll<HTMLButtonElement>('[data-copy]')) b.onclick = async () => {
    try { await navigator.clipboard.writeText(drafts[+b.dataset.copy!].body); b.textContent = uiText('moved.copied') } catch { b.textContent = uiText('moved.copyFailed') }
  };
  document.title = title + ' · Akkoord';
  if (localStorage.getItem('akkoord.band') === band()) localStorage.removeItem('akkoord.band');
}
