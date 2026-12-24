// Hulp (/hulp; I20 F18, design §5.2): everything that explains Akkoord in one
// place, opened from Hulp in the avatar menu, the footer of Ik and Zoeken.
//   1. Rondleiding: Verder waar je was, Voor jou with ticks, Alle hoofdstukken;
//      a tap starts the chapter (tour.ts).
//   2. Hoe werkt …: every explanation of Hoe werkt dit? (help.ts, hulppure.ts),
//      per domain, with a search field; Ga erheen and Laat het zien.
//   3. Begin hier weer tonen, per band where it was hidden (beginhier.ts).
//   4. Uitleg bij het eerste bezoek: the same setting as in Ik → Instellingen.
//   5. Wat is nieuw, Probleem melden, Over Akkoord.
// 390: one column; 1440: two. ?hoofdstuk=<id> and ?uitleg=<id> (from Zoeken)
// point at one chapter or one explanation. Nothing here starts by itself.
import { $, api, app, esc, nav, tier } from './core.ts';
import { locale, t, tn } from './i18n.ts';
import { icon } from './icons.ts';
import { CATALOGUE, DOMAINS, chapter } from './tourbook.ts';
import { chapterName, myChapters, startNumber, startTour, tourEligible, tourParts, goOnParts, goOnHtml, wireGoOn, GOON_CSS } from './tour.ts';
import { helpBody, helpSwitchHtml, loadHelpSwitch, onShowMe, wireHelpSwitch } from './help.ts';
import { chapterOfHelp, helpIds } from './helppure.ts';
import { GROUPS, matches, placesFor, type HulpPlace } from './hulppure.ts';
import { beginHidden, beginStyle, onHowTo } from './beginhier.ts';
import { reportProblem } from './datarights.ts';
import { registerPlaces, type Place } from './places.ts';
import nl from '../../i18n/nl.json' with { type: 'json' };

const DOMAIN: Record<string, string> = { begin: 'tour.domBegin', muziek: 'tour.domMuziek', band: 'tour.domBand', praten: 'tour.domPraten', rollen: 'tour.domRollen' };
const GROUP: Record<string, string> = { begin: 'tour.domBegin', muziek: 'tour.domMuziek', band: 'tour.domBand', praten: 'tour.domPraten', ik: 'rail.ik', beheer: 'firstday.admin' };

/** A place's name as the app shows it ("Band → Geld"). */
export const placeName = (p: HulpPlace) => p.name.map(k => t(k)).join(' → ');
const mine = () => placesFor(tier(), !!app.me?.admin);

let turn = 0;
export async function showHulp() {
  css();
  document.title = t('hulp.title') + ' · Akkoord';
  const root = $('hulpWrap'), my = ++turn;
  const active = () => my === turn && $('vHulp').classList.contains('active');
  const q = new URLSearchParams(location.search), want = q.get('hoofdstuk') ?? '', open = q.get('uitleg') ?? '';
  root.innerHTML = `<header class="hulphead"><h1 id="hulpH">${icon('help')} ${esc(t('hulp.title'))}</h1><p class="small">${esc(t('hulp.lead'))}</p></header>
    <div class="hulpcols">
      <div class="hulpcol">
        <section class="jcard" id="hulpTour" aria-labelledby="hulpTourH"><h2 id="hulpTourH">${icon('compass')} ${esc(t('tour.bookTitle'))}</h2><p class="small">${esc(t('common.loading'))}</p></section>
        <section class="jcard" id="hulpBegin" hidden></section>
        <section class="jcard" id="hulpSetting" aria-labelledby="hulpSettingH"><h2 id="hulpSettingH">${esc(t('help.setting'))}</h2><div class="hulpset">${helpSwitchHtml()}</div></section>
        <section class="jcard" id="hulpMore" aria-labelledby="hulpMoreH"><h2 id="hulpMoreH">${esc(t('hulp.more'))}</h2>
          <div class="hulplinks"><a href="/nieuw">${icon('star')} ${esc(t('menu.news'))}</a>
          <button type="button" data-hulp="problem">${icon('flag')} ${esc(t('menu.problem'))}</button>
          <a href="/over">${icon('info')} ${esc(t('landing.footAbout'))}</a></div></section>
        <section class="jcard" id="hulpMine" aria-labelledby="hulpMineH" hidden></section>
      </div>
      <div class="hulpcol">
        <section class="jcard" id="hulpPlaces" aria-labelledby="hulpPlacesH"><h2 id="hulpPlacesH">${icon('info')} ${esc(t('hulp.places'))}</h2>
          <label class="hulpq"><span class="vh">${esc(t('hulp.search'))}</span>${icon('search')}<input type="search" id="hulpQ" placeholder="${esc(t('hulp.search'))}" autocomplete="off"></label>
          <div id="hulpList">${placesHtml(open)}</div><p class="small" id="hulpNone" hidden>${esc(t('hulp.none'))}</p></section>
      </div>
    </div>`;
  bind(root);
  const melding = Number(q.get('melding')) || 0;
  void drawMine(root.querySelector<HTMLElement>('#hulpMine')!, melding, active);
  beginStyle();
  void beginHidden(root.querySelector<HTMLElement>('#hulpBegin')!);
  void loadHelpSwitch(() => { const b = root.querySelector('.hulpset'); if (b) b.innerHTML = helpSwitchHtml() });
  await drawTour(root.querySelector<HTMLElement>('#hulpTour')!, want, active);
  if (!active()) return;
  // After Nu echt (F22): Verder met de rondleiding at the top of Hulp.
  const goOn = await goOnParts();
  if (!active()) return;
  root.querySelector('#hulpGoOn')?.remove();
  if (goOn) {
    root.querySelector('.hulphead')!.insertAdjacentHTML('afterend', goOnHtml('hulpGoOn', goOn)); wireGoOn(root.querySelector<HTMLElement>('#hulpGoOn')!);
    // The bar carries the paused chapter: one Verder on the page, not two.
    if (goOn.resume) root.querySelector('#hulpResume')?.remove();
  }
  const target = want ? root.querySelector<HTMLElement>(`#hulpTour [data-chapter="${CSS.escape(want)}"]`) : open ? root.querySelector<HTMLElement>(`#hulpPlace-${CSS.escape(open)}`) : null;
  if (target) {
    target.closest('details')?.setAttribute('open', '');
    target.scrollIntoView({ block: 'center' });
    target.classList.add('plflash');
    (target.matches('details') ? target.querySelector<HTMLElement>('summary') : target)?.focus({ preventScroll: true });
    setTimeout(() => target.classList.remove('plflash'), 2200);
  }
}

async function drawTour(box: HTMLElement, want: string, active: () => boolean) {
  const head = box.querySelector('h2')!.outerHTML;
  if (!tourEligible()) { box.innerHTML = head + `<p class="small">${esc(t('hulp.noTour'))}</p>`; return }
  const { top, rest, done, resume } = await tourParts();
  if (!active()) return;
  const row = (id: string) => {
    const c = CATALOGUE.find(x => x.id === id)!, ch = chapter(id)!, ok = done.has(id);
    return `<button type="button" class="tbRow${ok ? ' done' : ''}" id="hulpCh-${id}" data-chapter="${id}">${icon(c.icon)}<span class="tbName">${esc(chapterName(id))}</span>`
      + `<span class="tbSteps small">${esc(tn('tour.bookSteps', ch.steps.length))}</span>`
      + `${ok ? `<span class="tbDone">${icon('check')}<span class="vh">${esc(t('tour.bookDone'))}</span></span>` : ''}<span class="tbGo" aria-hidden="true">${icon('right')}</span></button>`;
  };
  box.innerHTML = head + `<p class="small">${esc(t('tour.bookIntro'))}</p>
    ${resume ? `<button type="button" class="pri tbResume" id="hulpResume" data-resume>${icon('start')} ${esc(t('tour.bookResume', { chapter: chapterName(resume.chapter), n: resume.shown || resume.step + 1 }))}</button>` : ''}
    ${top.length ? `<h3>${esc(t('tour.bookForYou'))}</h3><div class="tbList" data-list="voor-jou">${top.map(row).join('')}</div>` : ''}
    ${rest.length ? `<h3>${esc(t(top.length ? 'tour.bookAll' : 'tour.bookChapters'))}</h3>${DOMAINS.map(dm => {
      const part = rest.filter(c => c.domain === dm);
      const has = part.some(c => c.id === want);
      return part.length ? `<details class="tbDomain"${top.length && !has ? '' : ' open'}><summary>${esc(t(DOMAIN[dm]))} <span class="small">${part.length}</span></summary><div class="tbList">${part.map(c => row(c.id)).join('')}</div></details>` : '';
    }).join('')}` : ''}`;
  box.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-resume') && resume) void startTour(resume.chapter, resume.step, b);
    else if (b.dataset.chapter) void startTour(b.dataset.chapter, 0, b);
  };
}

function placesHtml(open: string): string {
  const list = mine();
  return GROUPS.map(g => {
    const part = list.filter(p => p.group === g);
    if (!part.length) return '';
    return `<div class="hulpgroup" data-group="${g}"><h3>${esc(t(GROUP[g]))}</h3>${part.map(p => {
      const ch = chapterOfHelp(p.id);
      const show = ch && CATALOGUE.some(c => c.n === ch) ? `<button type="button" class="sm" data-show="${ch}">${icon('play')} ${esc(t('help.showMe'))}</button>` : '';
      const go = p.href ? `<a class="btn sm" href="${esc(p.href)}" data-go>${icon('right')} ${esc(t('hulp.go'))}</a>` : '';
      return `<details class="hulpplace" id="hulpPlace-${p.id}" data-place="${p.id}"${p.id === open ? ' open' : ''}><summary>${esc(placeName(p))}</summary>
        <div class="hulpbody">${helpBody(p.id)}<div class="row">${go}${show}</div></div></details>`;
    }).join('')}</div>`;
  }).join('');
}

function bind(root: HTMLElement) {
  root.querySelector<HTMLButtonElement>('[data-hulp=problem]')!.onclick = () => reportProblem();
  wireHelpSwitch(root.querySelector<HTMLElement>('#hulpSetting')!, () => { const b = root.querySelector('.hulpset'); if (b) b.innerHTML = helpSwitchHtml() });
  const input = root.querySelector<HTMLInputElement>('#hulpQ')!;
  input.addEventListener('input', () => {
    const q = input.value.trim();
    let any = false;
    const all = [...root.querySelectorAll<HTMLDetailsElement>('.hulpplace')];
    // A place found by its name or its words wins; only when none is, the explanations' text decides.
    const named = (d: HTMLDetailsElement) => matches(q, `${d.querySelector('summary')!.textContent} ${wordsOf(d.dataset.place!)}`);
    const byName = !!q && all.some(named);
    all.forEach(d => {
      const hit = !q || (byName ? named(d) : matches(q, d.querySelector('.hulpbody')!.textContent ?? ''));
      d.hidden = !hit;
      if (q && hit && !any) d.open = true;
      any ||= hit;
    });
    root.querySelectorAll<HTMLElement>('.hulpgroup').forEach(g => { g.hidden = !g.querySelector('.hulpplace:not([hidden])') });
    root.querySelector<HTMLElement>('#hulpNone')!.hidden = any;
  });
  root.querySelector('#hulpList')!.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-show]');
    if (b && !startNumber(+b.dataset.show!, b)) {
      const go = b.closest('.hulpplace')?.querySelector<HTMLAnchorElement>('[data-go]');
      if (go) nav(go.getAttribute('href')!);
    }
  });
}
/** The words a place is found by, in the person's language and in Dutch (like places.ts keywords). */
const wordsOf = (id: string) => [t(`hulp.w.${id}`), (nl as Record<string, string>)[`hulp.w.${id}`] ?? ''].join(' ');

/** Zoeken finds the chapters and the explanations (design §5.2): "pot", "podiumplan", "invallen". */
export function hulpPlaces(): Place[] {
  if (!app.me) return [];
  const where = t('hulp.title'), hulp = (s: string) => `${where} → ${s}`;
  // Titles of their own ("Band → Geld · Hoe werkt dit?", "Rondleiding: Geld"), so a page's exact name still wins on Enter.
  const explain = mine().map(p => ({ title: `${placeName(p)} · ${t('help.button')}`, where: hulp(t('hulp.places')), href: `/hulp?uitleg=${p.id}`, words: `${wordsOf(p.id)} ${t('help.button')} ${wordsOf('hulp')}` }));
  const chapters = myChapters().map(id => ({ title: `${t('tour.start')}: ${chapterName(id)}`, where: hulp(t('tour.bookTitle')), href: `/hulp?hoofdstuk=${id}`, words: `${t('tour.bookTitle')} ${wordsOf('hulp')}` }));
  return [{ title: where, where: t('places.page'), href: '/hulp', words: wordsOf('hulp') }, ...chapters, ...explain];
}
export function initHulp() {
  registerPlaces(hulpPlaces, 'hulp');
  const opener = () => document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  // Laat het zien on a place's card starts its chapter (F17's registry).
  onShowMe(n => { startNumber(n, opener()) });
  // Hoe? in Begin hier: the row's chapter, or else the place's explanation on Hulp.
  onHowTo(n => startNumber(n, opener()));
  onHowTo((_n, place) => { if (!place || !helpIds().includes(place)) return false; nav(`/hulp?uitleg=${place}`); return true });
}

const HULP_CSS = `
.hulpmine{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.hulpmine li{display:grid;gap:4px;padding:10px 12px;border:1px solid var(--line);border-radius:12px}
.hulpmine li.on{border-color:var(--accent,var(--ink));box-shadow:0 0 0 2px var(--accent,var(--ink))}
.hulpmine p{margin:0}
.hulpmine .hulpnote{white-space:pre-wrap;overflow-wrap:anywhere}
.hulpmine blockquote{margin:0;padding:6px 10px;border-inline-start:3px solid var(--accent,var(--ink));white-space:pre-wrap;overflow-wrap:anywhere}.hulpwrap{max-width:1200px;width:100%;box-sizing:border-box;align-self:flex-start;margin:0 auto;padding:12px 16px 32px;display:grid;gap:12px}
.hulphead h1{display:flex;align-items:center;gap:8px;margin:0;font-size:24px}.hulphead h1 .ic{width:24px;height:24px}
.hulphead p{margin:4px 0 0}
.hulpcols{display:grid;gap:12px}.hulpcol{display:grid;gap:12px;align-content:start;min-width:0}
@media (min-width:1000px){.hulpcols{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}
.hulpwrap h2{display:flex;align-items:center;gap:8px;font-size:17px;margin:0 0 6px}.hulpwrap h2 .ic{width:20px;height:20px}
.hulpwrap h3{font-size:14px;margin:12px 0 4px;color:var(--mut)}
#hulpTour .tbList{display:grid;gap:4px}
#hulpTour .tbRow{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto auto;gap:10px;align-items:center;min-height:48px;text-align:left;width:100%}#hulpTour .tbGo{grid-column:5}
#hulpTour .tbRow.done .tbName{color:var(--mut)}
#hulpTour .tbResume{min-height:44px;margin:6px 0}
#hulpTour .tbDomain>summary{min-height:44px;display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:600}
.hulpq{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:12px;padding:0 10px;min-height:44px}
.hulpq input{flex:1;min-width:0;border:0;background:none;min-height:42px;font:inherit;color:inherit}.hulpq input:focus{outline:none}
.hulpq:focus-within{outline:2px solid var(--accent-text,var(--ink));outline-offset:1px}
.hulpplace{border-bottom:1px solid var(--line)}
.hulpplace>summary{min-height:44px;display:flex;align-items:center;cursor:pointer;font-weight:600;overflow-wrap:anywhere}
.hulpbody{padding:0 0 10px}.hulpbody p{margin:6px 0}.hulpbody .row{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.hulpbody .row>*{min-height:44px;display:inline-flex;align-items:center;gap:6px}
.hulplinks{display:grid;gap:4px;justify-items:start}
.hulplinks>*{min-height:44px;display:inline-flex;align-items:center;gap:8px;background:none;border:0;padding:0 4px;color:var(--ink);font:inherit;text-decoration:none}
.hulplinks .ic{width:18px;height:18px}
#hulpBegin{display:grid;gap:6px;justify-items:start}#hulpBegin[hidden]{display:none}#hulpBegin h3{margin:0;font-size:15px;color:var(--ink)}
#hulpBegin p{margin:0}#hulpBegin .row{display:flex;flex-wrap:wrap;gap:8px}#hulpBegin button{min-height:44px}`;
interface MyProblem { id: number; note: string; created: number; done?: number; reply?: string; reply_at?: number }
/** Jouw meldingen (S86): what you reported, whether it was handled and the
 *  admin's answer. Hidden while you have none. From the answer's notice it
 *  stands on top of the page with that report marked. */
async function drawMine(box: HTMLElement, melding: number, active: () => boolean) {
  if (!app.me) return;
  const r = await api<MyProblem[]>('GET', '/api/problems', undefined, true);
  if (!active() || !r.ok || !r.j.length) return;
  const day = (s?: number) => s ? new Date(s * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  box.innerHTML = `<h2 id="hulpMineH">${icon('flag')} ${esc(t('adminCalls.mineTitle'))}</h2>
    <ul class="hulpmine">${r.j.map(p => `<li id="hulpMine-${p.id}" tabindex="-1"${p.id === melding ? ' class="on"' : ''}>
      <p class="small">${esc(day(p.created))} · <b>${esc(t(p.done ? 'adminCalls.mineDone' : 'adminCalls.mineOpen'))}</b></p>
      <p class="hulpnote">${esc(p.note)}</p>
      ${p.reply ? `<p class="small">${esc(t('adminCalls.mineAnswer'))}, ${esc(day(p.reply_at))}</p><blockquote>${esc(p.reply)}</blockquote>` : ''}</li>`).join('')}</ul>`;
  box.hidden = false;
  const target = melding ? box.querySelector<HTMLElement>('#hulpMine-' + melding) : null;
  if (target) {
    // Opened from the answer: the reports first in the first column.
    box.parentElement!.prepend(box);
    target.scrollIntoView({ block: 'center' });
    target.focus({ preventScroll: true });
  }
}

function css() {
  if (!document.getElementById('hulpCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'hulpCss', textContent: HULP_CSS + GOON_CSS }));
}
