import { t as uiText } from './i18n.ts';
import { t as tx } from './i18n.ts';
import { showSceneDoor } from './scenedoor.ts';
import { openLogin } from './login.ts';
// Scene: the rail item for what happens beyond the band (UX §4n, §4v;
// band leader, 16 Dec 2026).
// Tabs Voor jou | Luisteren | Pleinen | Prikbord | Uitagenda | Gids over one pane:
//
//   /scene                      personal overview (scenevoorjou.ts)
//   /scene/spelen               the hub agenda (scene.ts)
//   /scene/{id}                 an event page (scene.ts)
//   /scene/pleinen              the forum's pleinen (pleinen.ts)
//   /scene/plein/{id}           a plein (pleinen.ts)
//   /scene/prikbord…            the prikbord (prikbord.ts)
//   /scene/muzikanten           the Muzikantkaart directory (muzikant.ts)
//   /scene/muzikanten/{id}      a musician's page (muzikant.ts)
//   /scene/bands                the band directory (talkview.ts)
//   /scene/bands/{id}           another band's card (talkview.ts)
//   /scene/bands/{id}/r/{rid}   a band's release (releases.ts)
//   /scene/bands/{id}/bericht/{pid}  a post on a band's channel (kanaal.ts)
//
// The forum (Pleinen), the Prikbord and Muzikanten are for musicians (UX
// §4n): a lid or invaller, or anyone let in whose Muzikantkaart is on
// (musician(); the server's store.PleinReader). Aanhang start on Luisteren,
// with Uitagenda alongside until their card is on; a former member (oud-lid) or
// someone in no band keeps Uitagenda, the Prikbord and Muzikanten (their home, the
// server's homeRoutes), and the Pleinen with the card on. The band directory
// is for lids and invallers; a band's page shows aanhang and former members
// only its releases, and a release page is anyone's who may see it (the
// server decides). The old routes under /overleg redirect here (scenePath),
// so links in old notices keep working.

import { startRelease, bindReleaseDrop } from './releases.ts';
import { $, esc, app, may, full, fitTabs, here, homeOnly, musician, tier } from './core.ts';
import { icon } from './icons.ts';
import { showListening } from './luisteren.ts';
import { showForYou } from './scenevoorjou.ts';
import { showScene } from './scene.ts';
import { showPrikbord, prikRoute, type PrikRoute } from './prikbord.ts';
import { musicianList, showMusician } from './muzikant.ts';
import { convCss } from './convcss.ts';
import { showDirectory, type DirRoute } from './talkview.ts';
import { showRelease } from './releases.ts';
import { showPost } from './kanaal.ts';
import { settingsReady } from './prefs.ts';
import { showPleinen, showPlein, showTopic, markPleinTab, loadPleinen } from './pleinen.ts';

type Tab = 'luisteren' | 'voorjou' | 'agenda' | 'pleinen' | 'prikbord' | 'gids';
type Route = { kind: 'luisteren' } | { kind: 'voorjou' } | { kind: 'scene' } | { kind: 'sceneEvent'; id: number } | { kind: 'pleinen' } | { kind: 'plein'; id: number } | { kind: 'topic'; id: number } | PrikRoute | { kind: 'muzikanten' } | { kind: 'muzikant'; id: number } | DirRoute | { kind: 'release'; band: number; id: number; card?: number } | { kind: 'post'; band: number; id: number; card?: number };

const TABS: [Tab, string, string, string][] = [
  ['voorjou', '/scene', 'user', 'firstguide.forYou'],
  ['luisteren', '/scene/luisteren', 'play', 'scene.tabReleased'], // M54: Uitgebracht, so Luisteren stays the song mode
  ['pleinen', '/scene/pleinen', 'globe', 'talk.pleinen'],
  ['prikbord', '/scene/prikbord', 'flag', 'landing.ss2H'],
  ['agenda', '/scene/spelen', 'calendar', 'landing.ss1H'],
  ['gids', '/scene/muzikanten', 'people', 'firstguide.browse'],
];

/** An old Overleg path of the scene, as its new /scene path (null: not one). */
export function scenePath(p: string): string | null {
  let m: RegExpExecArray | null;
  if (/^\/scene\/agenda\/?$/.test(p)) return '/scene/spelen';
  if ((m = /^\/overleg\/scene(\/\d+)?\/?$/.exec(p))) return '/scene' + (m[1] ?? '');
  if ((m = /^\/overleg\/prikbord(\/.*)?$/.exec(p))) return '/scene/prikbord' + (m[1] ?? '').replace(/\/$/, '');
  if (/^\/overleg\/banden\/?$/.test(p)) return '/scene/bands';
  if ((m = /^\/overleg\/band\/(\d+)\/?$/.exec(p))) return '/scene/bands/' + m[1];
  // The pleinen left Overleg for the Scene (SC01).
  if (/^\/overleg\/pleinen\/?$/.test(p)) return '/scene/pleinen';
  if ((m = /^\/overleg\/plein\/(\d+)\/?$/.exec(p))) return '/scene/plein/' + m[1];
  return null;
}

function parse(p: string): Route {
  let m: RegExpExecArray | null;
  if (/^\/scene\/?$/.test(p)) return { kind: tier() !== 'aanhang' && allowed('voorjou') ? 'voorjou' : 'luisteren' };
  if (/^\/scene\/luisteren\/?$/.test(p)) return { kind: 'luisteren' };
  const pk = prikRoute(p);
  if (pk) return pk;
  if ((m = /^\/scene\/(\d+)\/?$/.exec(p))) return { kind: 'sceneEvent', id: +m[1] };
  if (/^\/scene\/pleinen\/?$/.test(p)) return { kind: 'pleinen' };
  if ((m = /^\/scene\/onderwerp\/(\d+)\/?$/.exec(p))) return { kind: 'topic', id: +m[1] };
  if ((m = /^\/scene\/plein\/(\d+)\/?$/.exec(p))) return { kind: 'plein', id: +m[1] };
  if (/^\/scene\/muzikanten\/?$/.test(p)) return { kind: 'muzikanten' };
  if ((m = /^\/scene\/muzikanten\/(\d+)\/?$/.exec(p))) return { kind: 'muzikant', id: +m[1] };
  if ((m = /^\/scene\/muzikanten\/(\d+)\/(r|bericht)\/(\d+)\/?$/.exec(p))) return { kind: m[2] === 'r' ? 'release' : 'post', card: +m[1], band: 0, id: +m[3] };
  if (/^\/scene\/bands\/?$/.test(p)) return { kind: 'bands' };
  if ((m = /^\/scene\/bands\/(\d+)\/?$/.exec(p))) return { kind: 'band', id: +m[1] };
  if ((m = /^\/scene\/bands\/(\d+)\/r\/(\d+)\/?$/.exec(p))) return { kind: 'release', band: +m[1], id: +m[2] };
  if ((m = /^\/scene\/bands\/(\d+)\/bericht\/(\d+)\/?$/.exec(p))) return { kind: 'post', band: +m[1], id: +m[2] };
  return { kind: 'scene' };
}

const tabOf = (r: Route): Tab => r.kind === 'luisteren' || r.kind === 'release' ? 'luisteren' : r.kind === 'voorjou' ? 'voorjou' : r.kind === 'pleinen' || r.kind === 'plein' || r.kind === 'topic' ? 'pleinen' : r.kind === 'prikbord' || r.kind === 'prikPost' ? 'prikbord' : r.kind === 'muzikanten' || r.kind === 'muzikant' ? 'gids' : r.kind === 'bands' || r.kind === 'band' || r.kind === 'post' ? 'gids' : 'agenda';

const CSS = `
/* Content decides the shell's height. Stretching a grid inside the flex
   view used to shrink its scrollable tab tracks to their 1px borders. */
#vScene{overflow:auto;width:100%;align-items:flex-start}
.scpage{padding:14px 18px 40px;display:grid;grid-template-columns:minmax(0,1fr);grid-auto-rows:max-content;gap:12px;max-width:1380px;min-width:0;width:100%;margin:0 auto;align-content:start}
#scMain{width:100%;min-width:0;grid-template-columns:minmax(0,1fr)}
#scMain:not(:has(#scForYou,#scListening,#plAll,#pkBoard,#scAgenda,#tMuz,#tDir)){max-width:864px;justify-self:center}
#vScene{scrollbar-gutter:stable}
#scTabs{display:flex;flex-wrap:wrap;overflow:visible;mask-image:none}
#scTabs>a{flex:none}
@media(max-width:700px){
  #scTabs>a{flex:1 0 auto;padding-inline:3px;font-size:13px;min-width:44px;min-height:44px}
}
@media (pointer:coarse){#scTabs>a{min-width:44px;min-height:44px}} /* COH-12: the same targets for a finger at any width */
@media(max-width:420px){
  #scTabs{margin-inline:-6px;gap:0}
}
@media(max-width:370px){
  /* Six compact targets in the first row. Keep the first complete result
     above the bottom bar (Uitgebracht, M54, is the longest Dutch label). Longer translations may still wrap as needed. */
  #scTabs>a{font-size:11.5px;letter-spacing:-.3px;padding-inline:1px;max-width:100%;white-space:normal;overflow-wrap:anywhere;text-align:center}
}
#scForYou{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr);gap:18px}
#scForYou:has(>div[hidden]){display:block}
#scForum .fyaction{max-width:38%;overflow-wrap:anywhere}
#scForYou section[hidden],#scForYou section:has(>#scTip:empty){display:none}
#scForYou h2{margin:0 0 10px;font-size:19px}
#scForYou section{margin-bottom:20px;min-width:0}
#scForYou .fyrow{display:flex;gap:12px;padding:12px;align-items:center;color:inherit;text-decoration:none;background:var(--card);border:1px solid var(--line);border-radius:12px;margin:6px 0}
#scForYou .fyrow:hover{border-color:var(--acc)}
#scForYou .fyrow>span:first-child{min-width:0;flex:1;overflow-wrap:anywhere}
#scForYou .fyrow .small{display:block;margin-top:3px}
#scWeek p a{color:var(--accent-text);text-underline-offset:3px}
#scWelcome summary,#scWelcomeDone{min-height:44px}
#scWelcome summary{padding:10px 0;cursor:pointer}
#scWelcome .fyaction{max-width:45%;text-align:right}
#scWelcome h2{overflow-wrap:anywhere;min-width:0;margin:0}
#scWelcome .row{margin-bottom:8px}
#scWeek .row{margin-top:14px}
#scWeek{min-width:0;container-type:inline-size}
#scWeek h2 a{display:flex;align-items:center;min-height:44px;color:inherit}
.scene-score{margin:12px 0;overflow-x:auto}
.scene-score>div{display:grid;grid-template-columns:repeat(auto-fit,minmax(308px,1fr));gap:12px}
.scene-measure>b{font-size:13px}
.scene-measure>div{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));text-align:center;align-items:start;background:repeating-linear-gradient(to bottom,var(--st-line) 0 1px,transparent 1px 5px) left 32px/100% 21px no-repeat}
.scene-measure time{display:block;color:var(--mut);font-size:11px;line-height:20px;white-space:nowrap}
.scene-measure time[aria-current]{color:var(--accent-text);font-weight:750}
.scene-measure a{display:flex;align-items:center;justify-content:center;flex-direction:column;min-height:44px;border-radius:8px;color:var(--sup)}
.scene-measure a:is(:hover,:focus-visible){outline:2px solid currentColor;outline-offset:-2px;background:var(--bg)}
.scene-measure small{display:none;max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:10px;color:var(--ink)}
.scene-score .spot{color:var(--ok)}.scene-score .going{color:var(--accent-text)}
@container (min-width:482px){.scene-measure small{display:block;height:16px}.scene-measure>div{background-position:left 48px}.scene-measure>div>div>svg{margin-top:16px}}

#scForYou .fyaction{color:var(--accent-text);font-weight:600;font-size:13px}
@media (max-width:760px){
  #scForYou{display:flex;flex-direction:column;gap:0}
  #scForYou>div:not([hidden]){display:contents}
  #scLive{order:-2}
  #scWeek{order:-1}
}
#scTabs[hidden]{display:none}
#scTabs [data-tab=pleinen]{position:relative}
#scTabs .udot{display:inline-block;position:absolute;right:2px;top:3px;width:8px;height:8px;margin:0;border-radius:50%;background:var(--acc);flex:none}
#vScene .tkmain{overflow:visible;padding:0;gap:12px}
#vScene .tkmain>header{position:static;margin:0;padding:2px 0 8px}
#vScene .tkmain>header .tkback{display:inline-flex;justify-content:center;min-height:34px;min-width:34px}
#vScene .tkpanel,#vScene .pkwrap{max-width:none}
.mkintro{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.mkintro p{margin:0;flex:1 1 320px}
.guidefilters{display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap;margin-top:12px}
.guidefilters select{flex:1 1 135px;min-width:0;max-width:100%;min-height:44px}
.guidefilters .check,.guidefilters button{min-height:44px;display:inline-flex;align-items:center;gap:6px}
.guidefilters button{margin-left:auto}
.guidefilters .guidefree{min-height:44px;display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--mut)}
.guidefilters .guidefree input{min-height:44px;color:var(--ink);min-width:0}
.mkfree b{font-weight:600;color:var(--ink)}
.guideboard.tkcards{grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:12px}
.guideboard.tkcards>li{align-items:flex-start;padding:14px;border-top:3px solid var(--acc)}
.guideboard .mkcard{flex-wrap:wrap}
@media(min-width:1100px){
  /* Compare the instrument, region and availability at the same positions
     down a list. The board and the musician's full page keep their cards. */
  #mkList:not(.guideboard) .mkcard{align-items:center}
  #mkList:not(.guideboard) .mkcard>.grow{grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);grid-auto-flow:row dense;column-gap:16px;align-items:center}
  #mkList:not(.guideboard) .mkcard>.grow>*{grid-column:1}
  #mkList:not(.guideboard) .mkcard>.grow>.mkline{grid-column:2}
  #mkList:not(.guideboard) .mkcard>.acts{flex:0 0 33%;min-width:0}
  #mkList:not(.guideboard) .mkcard>.acts button{max-width:100%;white-space:normal}
  #plAll .tkcards:has(>li:nth-child(2)){grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:10px}
  #plAll:has(#plJoined+#plOthers){grid-template-columns:minmax(0,1fr) minmax(0,2fr);column-gap:18px}
  #plAll>*{grid-column:1/-1}
  #plAll:has(#plJoined+#plOthers) #plJoined{grid-column:1}
  #plAll:has(#plJoined+#plOthers) #plOthers{grid-column:2}
  #plAll #plJoined .tkcards{grid-template-columns:minmax(0,1fr)}
  #plAll :is(.plkind,h3){margin:0 0 8px}
  #plAll .tkcards+.plkind{margin-top:16px}
  #plAll .plcard p{margin:4px 0}
  #plAll .plcard .acts{margin-inline-start:auto}
  #plAll .plcard .grow>a{display:inline-flex;min-height:32px;align-items:center}
}
.guideboard.tkcards>li .acts{flex-basis:100%;align-self:end;justify-content:flex-start}
.guideboard.tkcards>li .grow{flex-basis:145px}
/* A desk: a Scene page's own head is as tall as its 44 px controls whether Hoe werkt dit? stands at its end or
   not, so the page never shifts between Scene pages when the button comes or goes (F23). */
@media (min-width:701px){#vScene #scMain>header::after{content:"";flex:none;width:0;height:44px}}
@media (max-width:700px){
  .scpage{padding:8px 10px 32px;gap:8px}
  #vScene .tkmain>header{padding-bottom:6px}
  #vScene .tkmain>header>.ic{display:none}
  /* Gids already names the active musician list in the second tab row. */
  #scGuide+#scMain:has(#tMuz)>header{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);padding:0}
  #vScene #mkList .mkcard .acts{padding-inline-start:0;margin-inline-start:0}
  #mkViews .guidefilters{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:2px 6px}
  #mkViews .guidefilters select{padding-inline:6px}
  #mkViews .guidefilters .guidefree{grid-column:1/-1;order:1}
  #mkViews .guidefilters .guidefree input{flex:1}
  #tDir .tknsb{display:block;max-width:100%;overflow-wrap:anywhere}
  #plAll .plcard .grow{flex-basis:144px}
  #plAll h3,#plAll .plkind{margin-block:4px}
  #vScene #scAgenda,#vScene #pkBoard{row-gap:6px}
  #pkViews .rmtools,#mkViews .rmtools{margin-block:4px}
  #scMain:has(#pkBoard,#scAgenda,#plAll){gap:8px}
  #scAgenda .sctacts:not(:has(>:not([hidden]))){display:none}
}
@media (max-width:360px) {
  #vScene #scMain:has(#pkBoard) .pkintro{gap:4px}
  #vScene #pkBoard #pkSum{row-gap:4px}
  #vScene #pkBoard #pkViews .rmtools{margin-block:0}
  #mkList .mkcard{gap:6px}
  #mkList .mkcard .acts button{padding-inline:6px}
  #mkViews .guidefilters,#tMuz .rmtools{margin-block:4px}
  #vScene .tkmain:has(#tMuz) .tkpanel{gap:4px}
  #scAgenda #scList h3{margin-block:6px 4px}
  #plAll .plcard{padding-block:6px}
  #plAll .plcard .grow>a{display:block}
  #plAll.tkpanel{gap:6px}
}
`;
function css() {
  if (document.getElementById('sceneViewCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'sceneViewCss', textContent: CSS }));
}

const go = (path: string) => { history.replaceState(null, '', path); dispatchEvent(new PopStateEvent('popstate')) };

/** May this person open a Scene page of this kind (UX §4n)? The server decides what each one holds. */
function allowed(k: Route['kind']): boolean {
  if (full()) return true;
  const oud = homeOnly(); // a former member, or someone in no band with a home
  if (k === 'pleinen' || k === 'plein' || k === 'topic') return musician(); // the forum: musicians only
  if (k === 'voorjou' || k === 'prikbord' || k === 'prikPost' || k === 'muzikanten') return oud || musician();
  if (k === 'muzikant' || k === 'band' || k === 'release' || k === 'post') return true; // a band's page and releases (the server trims them)
  if (k === 'luisteren' || k === 'scene' || k === 'sceneEvent') return true;
  return false; // the band directory: lids and invallers
}

/** Show the Scene area for the current URL. */
export async function showSceneView() {
  convCss(); css();
  const v = $('vScene');
  document.title = tx('rail.scene') + ' · Akkoord';
  if (!app.me) { await showSceneDoor(v, openLogin); return } // signed out: the place's public door (scenedoor.ts)
  if (!v.querySelector('#scMain')) v.innerHTML = `<div class="scpage"><div class="rsSceneHead"><nav class="tabs" id="scTabs" aria-label="${esc(tx('rail.scene'))}">${TABS.map(([k, href, ic, label]) => `<a href="${href}" data-tab="${k}">${icon(ic)} ${esc(tx(label))}</a>`).join('')}</nav>${may('beheer')||musician()||homeOnly()?`<button type="button" class="pri" data-release-start>${icon('send')}<span class="rsLbl"> ${uiText('rs.start')}</span></button>`:''}</div><section class="tkmain" id="scMain"></section></div>`;
  const r = parse(here());
  if (!allowed(r.kind)) { go(homeOnly() ? '/scene/prikbord' : '/scene'); return }
  const launch=v.querySelector<HTMLButtonElement>('[data-release-start]');
  if(launch&&!launch.onclick){
    launch.onclick=()=>void startRelease(launch,!may('beheer'));
    bindReleaseDrop(v,launch,!may('beheer'));
  }
  const tab = here().startsWith('/scene/spelen/') && allowed('scene') ? 'agenda' : !allowed('muzikanten') && tabOf(r) === 'gids' ? 'luisteren' : tabOf(r), bar = $('scTabs');
  const TAB_KIND: Record<Tab, Route['kind']> = { voorjou: 'voorjou', luisteren: 'luisteren', agenda: 'scene', pleinen: 'pleinen', prikbord: 'prikbord', gids: 'muzikanten' };
  for (const a of bar.querySelectorAll<HTMLAnchorElement>('a')) a.hidden = !allowed(TAB_KIND[a.dataset.tab as Tab]);
  bar.hidden = [...bar.querySelectorAll('a')].filter(a => !a.hidden).length < 2;
  for (const a of bar.querySelectorAll<HTMLAnchorElement>('a')) {
    const on = a.dataset.tab === tab;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  fitTabs(bar);
  v.querySelector('#scGuide')?.remove();
  if (tab === 'gids' && allowed('bands')) {
    const bands = r.kind !== 'muzikanten' && r.kind !== 'muzikant' && !('card' in r && r.card);
    // Its own row below the Scene tabs and the release action, right before #scMain.
    (bar.closest('.rsSceneHead') ?? bar).insertAdjacentHTML('afterend', `<nav class="tabs" aria-label="${esc(tx('firstguide.browse'))}" id="scGuide"><a class="${bands ? '' : 'on'}" ${bands ? '' : 'aria-current="page"'} data-tab="muzikanten" href="/scene/muzikanten">${tx('firstcard.people')}</a><a class="${bands ? 'on' : ''}" ${bands ? 'aria-current="page"' : ''} data-tab="bands" href="/scene/bands">${tx('firstguide.bands')}</a></nav>`);
  }
  // A fresh pane per page: no handlers of the previous page linger.
  const old = $('scMain'), main = old.cloneNode(false) as HTMLElement;
  old.replaceWith(main);
  v.scrollTop = 0;
  // The last view and filters follow the account (J42): on a new device wait for its settings once.
  await settingsReady();
  if (!main.isConnected) return;
  // The dot on Pleinen when a plein I joined has something new (never a number).
  if (musician() && r.kind !== 'pleinen' && r.kind !== 'plein') void loadPleinen().then(markPleinTab);
  switch (r.kind) {
    case 'luisteren': return showListening(main);
    case 'voorjou': return showForYou(main);
    case 'scene': case 'sceneEvent': return showScene(main, r);
    case 'pleinen': await showPleinen(main, markPleinTab); return markPleinTab();
    case 'topic': await showTopic(main, r.id, markPleinTab); return markPleinTab();
    case 'plein': await showPlein(main, r.id, markPleinTab); return markPleinTab();
    case 'prikbord': case 'prikPost': return showPrikbord(main, r);
    case 'muzikanten': return showMusicians(main);
    case 'muzikant': return showMusician(main, r.id);
    case 'bands': case 'band': return showDirectory(main, r);
    case 'release': return showRelease(main, r.band, r.id, r.card);
    case 'post': return showPost(main, r.band, r.id, r.card);
  }
}

/** Scene → Muzikanten: every Muzikantkaart that is on. */
async function showMusicians(main: HTMLElement) {
  document.title = tx('firstguide.title');
  main.innerHTML = `<header>${icon('user')}<h2>${tx('firstcard.people')}</h2></header>
    <div class="tkpanel">
      <div class="mkintro"><p class="small">${tx('firstguide.intro')}</p>
        <a class="btn sm" href="/ik/muzikantkaart" id="scMyCard">${icon('pencil')} ${tx('firstcard.mine')}</a></div>
      <div id="tMuz"><p class="small">${tx('firstguide.loading')}</p></div>
    </div>`;
  await musicianList($('tMuz'));
}
