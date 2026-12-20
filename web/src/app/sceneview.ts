// Scene: the rail item for what happens beyond the band (UX §4n, §4v;
// band leader, 16 Dec 2026).
// Tabs Agenda | Prikbord | Muzikanten | Bands over one pane:
//
//   /scene                      the hub agenda (scene.ts)
//   /scene/{id}                 an event page (scene.ts)
//   /scene/prikbord…            the prikbord (prikbord.ts)
//   /scene/muzikanten           the Muzikantkaart directory (muzikant.ts)
//   /scene/muzikanten/{id}      a musician's page (muzikant.ts)
//   /scene/bands                the band directory (talkview.ts)
//   /scene/bands/{id}           another band's card (talkview.ts)
//   /scene/bands/{id}/r/{rid}   a band's release (releases.ts)
//   /scene/bands/{id}/bericht/{pid}  a post on a band's channel (kanaal.ts)
//
// Aanhang get the Agenda, the Prikbord and Muzikanten; a former member
// (oud-lid) the Prikbord and Muzikanten: their home without a band (the
// server's homeRoutes). The band directory is for lids and invallers; a
// band's page shows aanhang and former members only its releases, and a
// release page is anyone's who may see it (the server decides). The old routes under
// /overleg redirect here (scenePath), so links in old notices keep working.

import { $, esc, app, full, fitTabs, here, tier, homeOnly } from './core.ts';
import { icon } from './icons.ts';
import { showScene } from './scene.ts';
import { showPrikbord, prikRoute, type PrikRoute } from './prikbord.ts';
import { musicianList, showMusician } from './muzikant.ts';
import { convCss } from './convcss.ts';
import { showDirectory, type DirRoute } from './talkview.ts';
import { showRelease } from './releases.ts';
import { showPost } from './kanaal.ts';
import { settingsReady } from './prefs.ts';

type Tab = 'agenda' | 'prikbord' | 'muzikanten' | 'bands';
type Route = { kind: 'scene' } | { kind: 'sceneEvent'; id: number } | PrikRoute | { kind: 'muzikanten' } | { kind: 'muzikant'; id: number } | DirRoute | { kind: 'release'; band: number; id: number } | { kind: 'post'; band: number; id: number };

const TABS: [Tab, string, string, string][] = [
  ['agenda', '/scene', 'calendar', 'Agenda'],
  ['prikbord', '/scene/prikbord', 'flag', 'Prikbord'],
  ['muzikanten', '/scene/muzikanten', 'user', 'Muzikanten'],
  ['bands', '/scene/bands', 'people', 'Bands'],
];

/** An old Overleg path of the scene, as its new /scene path (null: not one). */
export function scenePath(p: string): string | null {
  let m: RegExpExecArray | null;
  if ((m = /^\/overleg\/scene(\/\d+)?\/?$/.exec(p))) return '/scene' + (m[1] ?? '');
  if ((m = /^\/overleg\/prikbord(\/.*)?$/.exec(p))) return '/scene/prikbord' + (m[1] ?? '').replace(/\/$/, '');
  if (/^\/overleg\/banden\/?$/.test(p)) return '/scene/bands';
  if ((m = /^\/overleg\/band\/(\d+)\/?$/.exec(p))) return '/scene/bands/' + m[1];
  return null;
}

function parse(p: string): Route {
  let m: RegExpExecArray | null;
  const pk = prikRoute(p);
  if (pk) return pk;
  if ((m = /^\/scene\/(\d+)\/?$/.exec(p))) return { kind: 'sceneEvent', id: +m[1] };
  if (/^\/scene\/muzikanten\/?$/.test(p)) return { kind: 'muzikanten' };
  if ((m = /^\/scene\/muzikanten\/(\d+)\/?$/.exec(p))) return { kind: 'muzikant', id: +m[1] };
  if (/^\/scene\/bands\/?$/.test(p)) return { kind: 'bands' };
  if ((m = /^\/scene\/bands\/(\d+)\/?$/.exec(p))) return { kind: 'band', id: +m[1] };
  if ((m = /^\/scene\/bands\/(\d+)\/r\/(\d+)\/?$/.exec(p))) return { kind: 'release', band: +m[1], id: +m[2] };
  if ((m = /^\/scene\/bands\/(\d+)\/bericht\/(\d+)\/?$/.exec(p))) return { kind: 'post', band: +m[1], id: +m[2] };
  return { kind: 'scene' };
}

const tabOf = (r: Route): Tab => r.kind === 'prikbord' || r.kind === 'prikPost' ? 'prikbord' : r.kind === 'muzikanten' || r.kind === 'muzikant' ? 'muzikanten' : r.kind === 'bands' || r.kind === 'band' || r.kind === 'release' || r.kind === 'post' ? 'bands' : 'agenda';

const CSS = `
#vScene{overflow:auto;width:100%}
.scpage{padding:14px 18px 40px;display:grid;gap:12px;max-width:900px;width:100%;margin:0 auto;align-content:start}
#scTabs[hidden]{display:none}
#vScene .tkmain{overflow:visible;padding:0;gap:12px}
#vScene .tkmain>header{position:static;margin:0;padding:2px 0 8px}
#vScene .tkmain>header .tkback{display:inline-flex;justify-content:center;min-height:34px;min-width:34px}
#vScene .tkpanel,#vScene .pkwrap{max-width:none}
.mkintro{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.mkintro p{margin:0;flex:1 1 320px}
@media (max-width:700px){
  .scpage{padding:8px 10px 32px;gap:8px}
  #vScene .tkmain>header{padding-bottom:6px}
  #vScene .tkmain>header>.ic{display:none}
}
`;
function css() {
  if (document.getElementById('sceneViewCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'sceneViewCss', textContent: CSS }));
}

const go = (path: string) => { history.replaceState(null, '', path); dispatchEvent(new PopStateEvent('popstate')) };

/** Show the Scene area for the current URL. */
export async function showSceneView() {
  convCss(); css();
  const v = $('vScene');
  document.title = 'Scene · Akkoord';
  if (!app.me) { v.innerHTML = '<div class="scpage"><p>De scene is er voor wie in een band zit. Vraag een bandlid om een uitnodigingslink.</p></div>'; return }
  if (!v.querySelector('#scMain')) v.innerHTML = `<div class="scpage"><nav class="tabs" id="scTabs" aria-label="Scene">${TABS.map(([k, href, ic, label]) => `<a href="${href}" data-tab="${k}">${icon(ic)} ${esc(label)}</a>`).join('')}<a href="/overleg/pleinen">${icon('globe')} Pleinen</a></nav><section class="tkmain" id="scMain"></section></div>`;
  let r = parse(here());
  // Aanhang: the agenda, the prikbord and the cards; a former member, or someone in no band with a home: the prikbord and the cards.
  const oud = homeOnly(), home = ['prikbord', 'prikPost', 'muzikanten', 'muzikant', 'band', 'release', 'post'].includes(r.kind);
  if (oud && !home) { go('/scene/prikbord'); return }
  if (!full() && !oud && !home && r.kind !== 'scene' && r.kind !== 'sceneEvent') { go('/scene'); return }
  const tab = tabOf(r), bar = $('scTabs');
  for (const a of bar.querySelectorAll<HTMLAnchorElement>('a')) {
    const k = a.dataset.tab;
    a.hidden = !full() && (!k || k === 'bands' || oud && k === 'agenda'); // Pleinen and Bands: lid and invaller
  }
  for (const a of bar.querySelectorAll<HTMLAnchorElement>('a')) {
    const on = a.dataset.tab === tab;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  fitTabs(bar);
  // A fresh pane per page: no handlers of the previous page linger.
  const old = $('scMain'), main = old.cloneNode(false) as HTMLElement;
  old.replaceWith(main);
  v.scrollTop = 0;
  // The last view and filters follow the account (J42): on a new device wait for its settings once.
  await settingsReady();
  if (!main.isConnected) return;
  switch (r.kind) {
    case 'scene': case 'sceneEvent': return showScene(main, r);
    case 'prikbord': case 'prikPost': return showPrikbord(main, r);
    case 'muzikanten': return showMusicians(main);
    case 'muzikant': return showMusician(main, r.id);
    case 'bands': case 'band': return showDirectory(main, r);
    case 'release': return showRelease(main, r.band, r.id);
    case 'post': return showPost(main, r.band, r.id);
  }
}

/** Scene → Muzikanten: every Muzikantkaart that is on. */
async function showMusicians(main: HTMLElement) {
  document.title = 'Muzikanten · Scene · Akkoord';
  main.innerHTML = `<header>${icon('user')}<h2>Muzikanten</h2></header>
    <div class="tkpanel">
      <div class="mkintro"><p class="small">Muzikanten op deze server die hun Muzikantkaart aanzetten: wat ze spelen, waar en wanneer. Je eigen kaart zet je aan onder Ik.</p>
        <a class="btn sm" href="/ik/muzikantkaart" id="scMyCard">${icon('pencil')} Mijn Muzikantkaart</a></div>
      <div id="tMuz"><p class="small">Laden…</p></div>
    </div>`;
  await musicianList($('tMuz'));
}
