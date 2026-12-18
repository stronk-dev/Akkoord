// The landing page (docs/UX.md §3): a signed-out visitor at `/` sees what
// Akkoord is, its promises and three doors (an invitation opens the Inloggen
// dialog, Band aanvragen, Zelf draaien). Static: no data, no external
// requests. The pictures are made here from markup; the sheet is scat (made-up
// syllables), never real lyrics.
import { $ } from './core.ts';
import { icon } from './icons.ts';
import { t } from './i18n.ts';
import { languageSelect, chooseLanguage } from './language.ts';

export const REPO = 'https://github.com/stronk-dev/Akkoord';

const CSS = `
body.landing{grid-template-columns:minmax(0,1fr)!important}
body.landing nav.rail{display:none}
#vLanding{overflow:auto;width:100%;display:none}
#vLanding.active{display:block}
.lnd{max-width:1080px;margin:0 auto;padding:32px 20px 24px;display:grid;gap:36px}
.lnd h2,.lnd h3,.lnd p{margin:0}
.lndHero{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:32px;align-items:center}
.lndHero h2{font-size:clamp(30px,4.4vw,48px);line-height:1.08;letter-spacing:-.01em}
.lndHero h2 em{font-style:normal;color:var(--accent-text)}
.lndLead{font-size:18px;color:var(--mut);margin-top:14px!important;max-width:34em}
.lndDoors{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.lndDoors>*{min-height:48px;font-size:16px;padding:0 18px;display:inline-flex;align-items:center;gap:8px;border-radius:12px;text-decoration:none}
.lndDoors a{border:1px solid var(--line);color:var(--ink);background:var(--card)}
.lndDoors .ic{width:18px;height:18px}
.lndSheet{background:light-dark(#fff,#1c1a18);border:1px solid var(--line);border-radius:14px;box-shadow:0 18px 50px #0002;padding:22px 24px;font:14px/1.35 ui-monospace,Menlo,Consolas,monospace;color:var(--ink);transform:rotate(1.2deg)}
.lndSheet b{display:block;font:800 22px/1.2 Inter,system-ui,sans-serif;margin-bottom:2px}
.lndSheet small{display:block;font:13px Inter,system-ui,sans-serif;color:var(--mut);margin-bottom:12px}
.lndSheet .s{font:700 13px Inter,system-ui,sans-serif;color:var(--mut);margin:10px 0 2px}
.lndSheet .c{color:var(--accent-text);font-weight:700;white-space:pre}
.lndSheet .l{white-space:pre}
.lndFeat{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.lndFeat section{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px;display:grid;gap:8px;align-content:start}
.lndFeat h3{font-size:17px;display:flex;gap:8px;align-items:center}.lndFeat h3 .ic{color:var(--accent-text);width:20px;height:20px}
.lndFeat p{color:var(--mut)}
.lndMini{display:grid;gap:6px;margin-top:6px}
.lndMini span{display:flex;gap:8px;align-items:center;font-size:13px;padding:6px 8px;border-radius:8px;background:var(--bg);border:1px solid var(--line)}
.lndMini i{font-style:normal;color:var(--mut);margin-left:auto;font-variant-numeric:tabular-nums}
.lndWave{height:26px;display:flex;align-items:center;gap:2px;flex:1}.lndWave u{flex:1;background:var(--accent-text);opacity:.55;border-radius:2px;text-decoration:none}
.lndPromise{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px;display:grid;gap:10px}
.lndPromise h3{font-size:20px}
.lndPromise ul{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 20px}
.lndPromise li{display:flex;gap:8px;align-items:flex-start}.lndPromise li .ic{color:var(--accent-text);flex:none;width:20px;height:20px;margin-top:1px}
.lndFoot{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center;border-top:1px solid var(--line);padding-top:16px;color:var(--mut);font-size:14px}
.lndFoot a{color:var(--mut)}
.lndFoot .sp{flex:1}
.langSel{display:inline-flex;align-items:center;gap:6px;color:var(--mut)}.langSel .ic{width:16px;height:16px}.langSel select{min-height:36px;font-size:14px}
@media(max-width:820px){.lndHero{grid-template-columns:minmax(0,1fr)}.lndSheet{transform:none}.lndFeat{grid-template-columns:minmax(0,1fr)}.lndPromise ul{grid-template-columns:minmax(0,1fr)}}
@media(max-width:700px){.lnd{padding:20px 14px;gap:24px}.lndDoors>*{flex:1 1 100%;justify-content:center}.lndLead{font-size:16px}}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

// A made-up song in scat: syllables only, never words of a real text.
const sheet = () => `<div class="lndSheet" aria-label="${t('landing.sheetLabel')}" translate="no">
  <b>${t('landing.sheetTitle')}</b><small>${t('landing.sheetKey', { key: 'G', bpm: 96 })}</small>
  <div class="s">${t('landing.verse')}</div>
  <div class="c">G          Em</div><div class="l">da da dum, ba da da</div>
  <div class="c">C          D</div><div class="l">na na na, du-wa dei</div>
  <div class="s">${t('landing.chorus')}</div>
  <div class="c">C     G    D    Em</div><div class="l">oh oh, la la di da</div>
  <div class="c">C     D    G</div><div class="l">ba-da ba-da dum</div>
</div>`;
const wave = [5, 9, 14, 8, 18, 22, 12, 7, 16, 24, 19, 10, 6, 13, 20, 15, 9, 5, 11, 17].map(h => `<u style="height:${h}px"></u>`).join('');

export function landingHtml(): string {
  return `<div class="lnd">
  <div class="lndHero"><div>
    <h2 id="lndH">${t('landing.title')}</h2>
    <p class="lndLead">${t('landing.lead')}</p>
    <div class="lndDoors">
      <button class="pri" id="lndInvite">${icon('key')} ${t('landing.login')}</button>
      <a href="/aanvragen" id="lndAanvraag">${icon('users')} ${t('landing.request')}</a>
      <a href="${REPO}" id="lndSelf" target="_blank" rel="noopener noreferrer">${icon('download')} ${t('landing.selfHost')}</a>
    </div>
  </div>${sheet()}</div>
  <div class="lndFeat">
    <section><h3>${icon('page')} ${t('landing.songsH')}</h3><p>${t('landing.songsP')}</p></section>
    <section><h3>${icon('calendar')} ${t('landing.setsH')}</h3><p>${t('landing.setsP')}</p>
      <div class="lndMini"><span>${icon('check')} ${t('landing.rehearsal')}<i>${t('landing.rehearsalWhen')}</i></span><span>${icon('star')} ${t('landing.gig')}<i>${t('landing.gigWhen')}</i></span></div></section>
    <section><h3>${icon('wave')} ${t('landing.recH')}</h3><p>${t('landing.recP')}</p>
      <div class="lndMini"><span>${icon('play')}<span class="lndWave">${wave}</span><i>3:12</i></span></div></section>
  </div>
  <section class="lndPromise" aria-labelledby="lndAfspraken"><h3 id="lndAfspraken">${t('landing.promiseH')}</h3><ul>
    <li>${icon('check')} ${t('landing.promiseAds')}</li>
    <li>${icon('check')} ${t('landing.promiseTracking')}</li>
    <li>${icon('check')} ${t('landing.promiseAi')}</li>
    <li>${icon('check')} ${t('landing.promiseLyrics')}</li>
  </ul></section>
  <footer class="lndFoot"><span>${t('landing.foot')}</span><span class="sp"></span>
    ${languageSelect('lndLang')}
    <a href="/afspraken">${t('landing.footTerms')}</a><a href="/privacy">${t('common.privacy')}</a><a href="/over">${t('landing.footAbout')}</a><a href="${REPO}" target="_blank" rel="noopener noreferrer">${t('landing.footSource')}</a></footer>
</div>`;
}

/** Show the landing page; open() opens the Inloggen dialog over it. */
export function showLanding(open: () => void) {
  style();
  const v = $('vLanding');
  if (!v.querySelector('.lnd')) {
    v.innerHTML = landingHtml();
    $('lndInvite').addEventListener('click', open);
    $('lndLang').addEventListener('change', e => chooseLanguage((e.target as HTMLSelectElement).value));
  }
  v.classList.add('active');
  document.body.classList.add('landing');
  document.title = t('landing.docTitle');
}
export function hideLanding() {
  document.getElementById('vLanding')?.classList.remove('active');
  document.body.classList.remove('landing');
}
