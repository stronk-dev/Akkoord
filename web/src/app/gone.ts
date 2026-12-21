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
