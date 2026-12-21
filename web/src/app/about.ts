// Over Akkoord (/over), Huisregels van de server (/afspraken) and Wat is nieuw (/nieuw):
// one page with tabs, readable signed out (docs/UX.md §4k). Also the bars that
// /api/status drives: the server-wide message from /beheer (or deploy.sh), and
// "Nieuwe versie beschikbaar" when the server serves another bundle than this
// page loaded. And "Nieuw in Akkoord" once after an update with new entries in
// web/changelog.json. Nothing here is fetched from anywhere but this server;
// the Steun links are plain links.
import { t as labelText } from './i18n.ts';
import { $, api, app, esc, on, nav, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { onLive, onLiveOpen } from './live.ts';

export type OverTab = 'over' | 'afspraken' | 'nieuw';
interface Link { label: string; url: string }
interface About { version: string; source: string; operator?: { name: string; contact: string } | null; support: Link[]; support_custom: boolean; shutdown: string; catalog: boolean; contributors: string[] }
interface Entry { id: string; date: string; title: string; items: string[] }
interface Broadcast { message: string; until?: number }
interface Shutdown { notice: string; readonly: string; final: string; phase: 'announced' | 'readonly' | 'closed' }
interface Status { version: string; build: string; news: string; notice?: Broadcast | null; shutdown?: Shutdown | null }

const SEEN = 'akkoord.nieuw';             // the newest Wat is nieuw entry this device has seen
const CLOSED = 'akkoord.notice.closed';    // the message (and end) the person closed
const SD_CLOSED = 'akkoord.shutdown.closed'; // the shutdown bar the person closed (per phase and dates)
const TITLES: Record<OverTab, string> = { over: 'Over Akkoord', get afspraken() { return labelText('invite.age16Terms') }, nieuw: 'Wat is nieuw' };

const CSS = `
.ovbody{display:grid;gap:14px}
.ovbody>section{background:var(--card);border-radius:16px;padding:18px;display:grid;gap:8px;align-content:start}
.ovbody h2{margin:0;display:flex;gap:10px;align-items:center}
.ovbody h2 .ic{color:var(--accent-text)}
.ovbody h3{margin:6px 0 0;font-size:16px}
.ovbody p{margin:0;max-width:68ch}
.ovhead{display:flex;gap:16px;align-items:center}
.ovhead img{width:64px;height:64px;flex:none}
.ovlead{font:600 18px/1.35 Archivo,Inter,system-ui,sans-serif}
.ovver{font-variant-numeric:tabular-nums}
.ovlinks{display:flex;gap:8px;flex-wrap:wrap}
.ovlinks a{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border:1px solid var(--line);border-radius:10px;text-decoration:none;color:var(--ink);font-weight:600;min-height:40px;box-sizing:border-box}
.ovlinks a:hover{border-color:var(--accent-text)}
.ovlinks a.pri{background:var(--acc);border-color:var(--acc);color:#fff}
.ovlist{margin:0;padding-left:20px;display:grid;gap:4px}
.ovpromises{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.ovpromises li{display:grid;grid-template-columns:24px 1fr;gap:10px;align-items:start}
.ovpromises li .ic{color:var(--accent-text);margin-top:2px}
.ovnews article{display:grid;gap:4px;padding:10px 0;border-top:1px solid var(--line)}
.ovnews article:first-of-type{border-top:0;padding-top:0}
.ovpill{font-size:11px;font-weight:700;padding:2px 7px;border-radius:9px;background:var(--acc);color:#fff;margin-left:6px;vertical-align:middle}
#topBars{position:fixed;z-index:58;top:calc(var(--safe-top,0px) + 8px);left:50%;transform:translateX(-50%);display:grid;gap:6px;width:max-content;max-width:min(640px,calc(100vw - 24px));pointer-events:none}
#topBars>div{pointer-events:auto;display:flex;gap:10px;align-items:center;padding:8px 8px 8px 14px;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.25);font-weight:600;font-size:14px}
#topBars>div[hidden]{display:none}
#topBars span{flex:1;min-width:0;overflow-wrap:anywhere}
#noticeBar{background:var(--acc);color:#fff}
#shutdownBar{background:var(--ink);color:var(--bg)}
#shutdownBar button{background:transparent;color:var(--bg);border-color:transparent;min-height:32px;padding:4px}
#shutdownBar button.pri{background:var(--acc);border-color:var(--acc);color:#fff;padding:4px 10px}
#noticeBar button{background:transparent;color:#fff;border-color:transparent;min-height:32px;padding:4px}
#reloadBar,#newsCard{background:var(--ink);color:var(--bg)}
#reloadBar button.pri,#newsCard button.pri{background:var(--acc);border-color:var(--acc);color:#fff}
#reloadBar button:not(.pri),#newsCard button:not(.pri){background:transparent;color:var(--bg);border-color:transparent}
.admabout textarea{min-height:150px;font:inherit}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const store = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch { /* storage off */ } };
const stored = (k: string) => { try { return localStorage.getItem(k) } catch { return null } };
const outLink = (href: string, label: string, ic = 'open', cls = '') => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer"${cls ? ` class="${cls}"` : ''}>${icon(ic)} ${esc(label)}</a>`;
const longDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
/** Text the operator typed: escaped; http(s) addresses become links. */
const linkify = (t: string) => esc(t).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
/** Plain text with "- " lines as a list. */
function textBlock(t: string) {
  const out: string[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) out.push(`<ul class="ovlist">${list.map(x => `<li>${linkify(x)}</li>`).join('')}</ul>`); list = [] };
  for (const line of t.split('\n')) {
    const l = line.trim();
    if (/^[-*]\s+/.test(l)) { list.push(l.replace(/^[-*]\s+/, '')); continue }
    flush();
    if (l) out.push(`<p>${linkify(l)}</p>`);
  }
  flush();
  return out.join('');
}

let about: About | null = null, log: Entry[] | null = null;
async function loadAbout() { const r = await api<About>('GET', '/api/about', undefined, true); if (r.ok) about = r.j; return about }
async function loadLog() { if (log) return log; const r = await api<Entry[]>('GET', '/api/changelog', undefined, true); if (r.ok) log = r.j; return log ?? [] }

export async function showOver(t: OverTab, following=false) {
  style();
  for (const a of document.querySelectorAll<HTMLAnchorElement>('#ovTabs a')) { const on = a.dataset.tab === t; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current') }
  document.title = TITLES[t] + ' · Akkoord';
  const body = $('ovBody');
  if (!about) body.innerHTML = '<section><p class="small">Laden…</p></section>';
  const a = await loadAbout();
  if (!a) { body.innerHTML = '<section><p>Geen verbinding. Probeer het zo opnieuw.</p></section>'; return }
  if (t === 'over') drawOver(body, a);
  if (t === 'afspraken') drawAfspraken(body, a);
  if (t === 'nieuw') await drawNieuw(body, following);
}

function drawOver(body: HTMLElement, a: About) {
  const op = a.operator;
  body.innerHTML = `<section id="ovAbout">
      <div class="ovhead"><img src="/brand/akkoord-logo.svg" alt="">
        <div><h2>Akkoord</h2><p class="ovlead">Waar muziek samenkomt.</p></div></div>
      <p>Een akkoord is twee dingen: noten die samen klinken, en het samen eens worden. Akkoord helpt met allebei: grepen, liedjes en setlijsten, en de planning, opnames en het overleg van je band.</p>
      <p class="small">Versie <b class="ovver" id="ovVersion">${esc(a.version)}</b></p>
    </section>
    ${op ? `<section id="ovOperator"><h2>${icon('users')} Wie deze server draait</h2>
      ${op.name ? `<p>Deze server wordt beheerd door <b>${esc(op.name)}</b>.</p>` : ''}
      ${op.contact ? `<p>Contact: ${linkify(op.contact)}</p>` : ''}
      <p class="small">Vragen over deze server, je account of je band stel je aan de beheerder, niet aan de makers van Akkoord.</p></section>` : ''}
    <section><h2>${icon('globe')} Vrij van rechten</h2>
      <p>Akkoord is vrijgegeven in het publieke domein (Unlicense). Iedereen mag het gebruiken, veranderen, verspreiden en zelf draaien.</p>
      <div class="ovlinks">${outLink(a.source, 'Broncode op GitHub', 'open')}${outLink('/licenties', 'Licenties van gebruikte software', 'file')}<a href="/afspraken">${icon('check')} ${labelText('invite.age16Terms')}</a></div>
    </section>
    ${a.support.length ? `<section id="ovSupport"><h2>${icon('heart')} Steun Akkoord</h2>
      <p>${a.support_custom ? 'De beheerder van deze server wijst je hierheen als je wilt bijdragen.' : 'Akkoord is gratis en van iedereen. Wil je bijdragen aan de ontwikkeling? Dat kan hier. Het gaat naar de makers van de software, niet naar deze server.'}</p>
      <div class="ovlinks">${a.support.map((l, i) => outLink(l.url, l.label, 'heart', i ? '' : 'pri')).join('')}</div></section>` : ''}
    <section id="ovThanks"><h2>${icon('star')} Met dank aan</h2>
      <ul class="ovlist">
        <li>De bandgenoot die de eerste akkoordkaart maakte: één HTML-bestand vol grepen, waar Akkoord uit gegroeid is.</li>
        ${a.contributors.length ? `<li>Gemaakt door ${esc(a.contributors.join(', '))}.</li>` : ''}
        <li>Go, SQLite (via modernc.org) en esbuild, en de andere software op de <a href="/licenties" target="_blank" rel="noopener">licentielijst</a>.</li>
        <li>De lettertypes Archivo en Inter (SIL Open Font License).</li>
        ${a.catalog ? '<li>De akkoordencatalogus: lmd_chords van Oliver Holloway (CC BY-SA 4.0), op basis van de Lakh MIDI Dataset van Colin Raffel.</li>' : ''}
        <li>LRCLIB voor songteksten. MusicBrainz, iTunes en optionele zoekdiensten voor opnames en links. Alleen als je zelf zoekt.</li>
        <li>En iedereen die meedenkt, test, fouten meldt en meespeelt.</li>
      </ul>
      <div class="ovlinks"><a href="/nieuw">${icon('star')} Wat is nieuw</a></div>
    </section>`;
}

function drawAfspraken(body: HTMLElement, a: About) {
  const promise = (title: string, text: string) => `<li>${icon('check')}<div><b>${title}</b> ${text}</div></li>`;
  body.innerHTML = `<section id="ovPromises"><h2>${icon('check')} ${labelText('invite.age16Terms')}</h2>
      <ul class="ovpromises">
        ${promise('Geen advertenties.', 'Nu niet en later niet.')}
        ${promise('Geen tracking.', 'We volgen niet wat je doet en houden geen statistieken over je bij. Het enige cookie houdt je ingelogd.')}
        ${promise('Geen AI-training.', 'We trainen geen AI op jullie liedjes, teksten, opnames of foto\'s, en we verkopen niets door.')}
        ${promise('Teksten zijn nooit openbaar.', 'Alleen je band ziet ze. Een gedeelde link toont de scat-versie: de vorm van het liedje, zonder de woorden.')}
        ${promise('Vanaf 16 jaar.', 'Akkoord is voor mensen van 16 jaar en ouder. Wie een account maakt, vinkt dat aan; we bewaren alleen dat en de datum. Is iemand jonger, meld het dan (Melden → Jonger dan 16): de beheerder kan dat account verwijderen.')}
        ${promise('Jullie data is van jullie.', 'Elk liedje is gewoon tekst, ook over twintig jaar nog leesbaar. Wat je uploadt, kun je weer downloaden.')}
      </ul></section>
    <section id="ovShutdown"><h2>${icon('archive')} Als het stopt</h2>${textBlock(a.shutdown)}
      ${a.operator?.name ? `<p class="small">Afgesproken door ${esc(a.operator.name)}, de beheerder van deze server.</p>` : ''}</section>`;
}

async function drawNieuw(body: HTMLElement, following:boolean) {
  const entries = await loadLog();
  const seen = stored(SEEN);
  // New since this device last looked: the entries above the last seen one
  // (none on a first visit). An entry no longer listed (merged or dropped)
  // falls back to its date prefix: everything from that day on is new.
  const at = entries.findIndex(e => e.id === seen), day = /^\d{4}-\d{2}-\d{2}/.exec(seen ?? '')?.[0];
  const older = day ? entries.findIndex(e => e.date < day) : -1;
  const cut = !seen ? 0 : at >= 0 ? at : older >= 0 ? older : entries.length;
  body.innerHTML = `<section class="ovnews" id="ovNews"><h2>${icon('star')} Wat is nieuw</h2>
    ${entries.map((e, i) => `<article data-entry="${esc(e.id)}"><h3>${esc(e.title)}${i < cut ? '<span class="ovpill">Nieuw</span>' : ''}</h3>
      <span class="small">${esc(longDate(e.date))}</span><ul class="ovlist">${e.items.map(x => `<li>${esc(x)}</li>`).join('')}</ul></article>`).join('') || '<p>Nog niets.</p>'}</section>`;
  if (!following && entries[0]) markSeen(entries[0].id);
}

// ---------- the dot on your picture: a Wat is nieuw entry this device has not seen ----------
let latest = '';
const newsFns: (() => void)[] = [];
/** A newer changelog entry than this device saw (never on a first visit, never signed out). */
export const hasNews = () => { const s = stored(SEEN); return !!app.me && !!latest && !!s && s !== latest };
export function onNews(f: () => void) { newsFns.push(f) }
const newsChanged = () => { for (const f of newsFns) f() };

function markSeen(id: string) {
  store(SEEN, id);
  newsChanged();
  document.getElementById('newsCard')?.setAttribute('hidden', '');
}

// ---------- the bars ----------
function bars() {
  style();
  let el = document.getElementById('topBars');
  if (!el) {
    el = document.createElement('div'); el.id = 'topBars';
    el.innerHTML = `<div id="shutdownBar" role="status" hidden>${icon('archive')}<span id="shutdownText"></span><button class="pri sm" id="shutdownGo">Downloaden</button><button id="shutdownX" aria-label="Melding sluiten" data-tip="Sluiten">${icon('x')}</button></div>
      <div id="noticeBar" role="status" hidden>${icon('bell')}<span id="noticeText"></span><button id="noticeX" aria-label="Melding sluiten" data-tip="Sluiten">${icon('x')}</button></div>
      <div id="reloadBar" role="status" hidden>${icon('download')}<span>Nieuwe versie beschikbaar.</span><button class="pri sm" id="reloadGo">Herladen</button></div>
      <div id="newsCard" role="status" hidden>${icon('star')}<span id="newsText"></span><button class="pri sm" id="newsGo">Bekijken</button><button class="sm" id="newsX" aria-label="Sluiten">${icon('x')}</button></div>`;
    document.body.append(el);
    $('noticeX').onclick = () => { store(CLOSED, $('noticeBar').dataset.key ?? ''); $('noticeBar').hidden = true };
    $('shutdownX').onclick = () => { store(SD_CLOSED, $('shutdownBar').dataset.key ?? ''); $('shutdownBar').hidden = true };
    $('shutdownGo').onclick = () => nav('/ik/account'); // Mijn gegevens downloaden; lids also find Exporteren in Band → Bandinstellingen
    $('reloadGo').onclick = () => location.reload();
    $('newsGo').onclick = () => { $('newsCard').hidden = true; nav('/nieuw') }; // the page marks what is new, then remembers
    $('newsX').onclick = () => markSeen($('newsCard').dataset.id ?? '');
  }
  return el;
}

let endT = 0;
function drawNotice(n: Broadcast | null | undefined) {
  bars();
  const bar = $('noticeBar');
  clearTimeout(endT);
  const key = n ? n.message + '|' + (n.until ?? 0) : '';
  if (!n || (n.until && n.until * 1000 <= Date.now()) || stored(CLOSED) === key) { bar.hidden = true; return }
  bar.dataset.key = key;
  $('noticeText').textContent = n.message + (n.until ? ` (tot ${new Date(n.until * 1000).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})` : '');
  bar.hidden = false;
  if (n.until) endT = window.setTimeout(() => { bar.hidden = true }, Math.min(n.until * 1000 - Date.now(), 2 ** 31 - 1));
}

// The server stops (Beheer → Inrichten → Server overdragen of stoppen): a bar for
// everyone with the dates and the admin's notice. Closing it hides it until
// the next phase or new dates. Reaching read-only or closed reloads the page,
// so the band's read-only state (or the closing page) shows at once.
let sdPhase: string | null | undefined;
function drawShutdown(sd: Shutdown | null | undefined) {
  bars();
  const phase = sd?.phase ?? null;
  if (sdPhase !== undefined && phase !== sdPhase && (phase === 'readonly' || phase === 'closed')) { location.reload(); return }
  sdPhase = phase;
  const bar = $('shutdownBar');
  const key = sd ? [sd.phase, sd.readonly, sd.final, sd.notice].join('|') : '';
  if (!sd || sd.phase === 'closed' || stored(SD_CLOSED) === key) { bar.hidden = true; return }
  bar.dataset.key = key;
  $('shutdownText').textContent = (sd.phase === 'readonly'
    ? `Deze server is alleen-lezen en stopt na ${longDate(sd.final)}. Download wat je wilt bewaren.`
    : `Deze server stopt. Vanaf ${longDate(sd.readonly)} alleen-lezen, ${longDate(sd.final)} is de laatste dag.`) + ` “${sd.notice}”`;
  $('shutdownGo').hidden = !app.me;
  bar.hidden = false;
}

const loadedBuild = () => document.querySelector<HTMLMetaElement>('meta[name=akkoord-build]')?.content ?? '';

/** "Nieuw in Akkoord" once per new changelog entry, for members (not on a first visit). */
async function drawNews(latest: string) {
  if (!app.me || !latest) return;
  const seen = stored(SEEN);
  if (!seen) { store(SEEN, latest); return } // a new device or person: no backlog
  if (seen === latest || /^\/(nieuw|over|afspraken)\/?$/.test(location.pathname.replace(/^\/b\/[^/]+/, ''))) return;
  const entries = await loadLog();
  const e = entries[0];
  if (!e || e.id !== latest) return;
  bars();
  const card = $('newsCard');
  card.dataset.id = e.id;
  $('newsText').textContent = `Nieuw in Akkoord: ${e.title}`;
  card.hidden = false;
}

let checking: Promise<void> | null = null;
/** Ask the server for its build, the message and the newest changelog entry. */
export function checkStatus() {
  checking ??= (async () => {
    const r: ApiRes<Status> = await api<Status>('GET', '/api/status', undefined, true);
    checking = null;
    if (!r.ok) return;
    drawNotice(r.j.notice);
    drawShutdown(r.j.shutdown);
    const mine = loadedBuild();
    bars();
    $('reloadBar').hidden = !mine || mine === '__BUILD__' || mine === r.j.build;
    if (r.j.news !== (log?.[0]?.id ?? r.j.news)) log = null; // a new changelog behind the same page
    latest = r.j.news;
    await drawNews(r.j.news);
    newsChanged();
  })();
  return checking;
}

export function initAbout() {
  style();
  on('me', () => { checkStatus() });
  onLive(e => { if (e.type === 'changed' && e.topic === 'status') checkStatus() });
  onLiveOpen(() => checkStatus()); // back after a restart: maybe a new version
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkStatus() });
  window.setInterval(() => { if (!document.hidden) checkStatus() }, 120_000);
}

// ---------- /beheer → Over deze server ----------
type Adm = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;
interface AdminAbout { about: { operator_name: string; operator_contact: string; support_mode: '' | 'hidden' | 'custom'; support_links: Link[]; shutdown_terms: string }; default_support: Link[]; default_shutdown: string; notice: Broadcast | null }

const localInput = (unix: number) => { const d = new Date(unix * 1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16) };

export async function drawServerTab(body: HTMLElement, adm: Adm, saved: (r: ApiRes, ok?: string) => boolean) {
  style();
  const r = await adm<AdminAbout>('GET', '/api/admin/about');
  if (!body.isConnected) return;
  if (!r.ok) { body.innerHTML = '<section><p>Laden lukte niet.</p></section>'; return }
  const { about: a, default_support: defs, default_shutdown: defText, notice } = r.j;
  const links = [...a.support_links, { label: '', url: '' }, { label: '', url: '' }].slice(0, Math.max(2, a.support_links.length));
  body.innerHTML = `<div class="admabout">
    <form class="admcard form" id="admNotice"><h3>${icon('bell')} Mededeling</h3>
      <p class="small">Een balk bovenin op elke pagina, voor iedereen (ook wie niet is ingelogd). Bijvoorbeeld: “Zondag 22:00 onderhoud, opnames uploaden kan dan even niet.” Tijdens een deploy zet deploy.sh hier zelf “Akkoord wordt bijgewerkt”.</p>
      <div class="field-pair">
        <div class="field"><label class="small" for="admNoticeMsg">Bericht</label><input id="admNoticeMsg" name="message" maxlength="200" value="${esc(notice?.message ?? '')}" placeholder="Leeg: geen mededeling"></div>
        <div class="field"><label class="small" for="admNoticeUntil">Tot (leeg: tot je hem weghaalt)</label><input id="admNoticeUntil" name="until" type="datetime-local" value="${notice?.until ? localInput(notice.until) : ''}"></div>
      </div>
      <div class="admrow"><button class="pri sm" id="admNoticeSave">Tonen</button><button type="button" class="sm" id="admNoticeClear"${notice ? '' : ' disabled'}>Weghalen</button>
        <span class="small" role="status">${notice ? 'Nu zichtbaar.' : 'Er staat nu niets.'}</span></div>
    </form>
    <form class="admcard form" id="admAbout"><h3>${icon('info')} Over deze server</h3>
      <p class="small">${labelText('runband.about')}</p>
      <div class="field-pair">
        <div class="field"><label class="small" for="admOpName">Wie draait deze server (naam of bijnaam)</label><input id="admOpName" name="operator_name" maxlength="80" value="${esc(a.operator_name)}"></div>
        <div class="field"><label class="small" for="admOpContact">Hoe bereik je de beheerder</label><input id="admOpContact" name="operator_contact" maxlength="200" value="${esc(a.operator_contact)}" placeholder="Bijvoorbeeld: via Overleg in De Wolven, of een webadres"></div>
      </div>
      <h3>${icon('heart')} Steun Akkoord</h3>
      <div class="checks" role="radiogroup" aria-label="Steun Akkoord">
        <label class="check"><input type="radio" name="support_mode" value=""${a.support_mode === '' ? ' checked' : ''}><span>De links van Akkoord (${esc(defs.map(l => l.label).join(' en '))})</span></label>
        <label class="check"><input type="radio" name="support_mode" value="hidden"${a.support_mode === 'hidden' ? ' checked' : ''}><span>Verbergen</span></label>
        <label class="check"><input type="radio" name="support_mode" value="custom"${a.support_mode === 'custom' ? ' checked' : ''}><span>Eigen links (bijvoorbeeld de kosten van deze server)</span></label>
      </div>
      <div id="admLinks"${a.support_mode === 'custom' ? '' : ' hidden'}>${links.map((l, i) => `<div class="field-pair">
        <label class="field"><span>Naam van link ${i + 1}</span><input name="label${i}" maxlength="40" value="${esc(l.label)}"></label>
        <label class="field"><span>Adres van link ${i + 1}</span><input name="url${i}" maxlength="300" placeholder="https://…" value="${esc(l.url)}"></label>
      </div>`).join('')}</div>
      <h3>${icon('archive')} Als het stopt</h3>
      <p class="small">Wat je belooft als deze server ooit stopt. Regels die met “- ” beginnen worden een lijst.</p>
      <textarea id="admShutdown" name="shutdown_terms" maxlength="3000" aria-label="Als het stopt">${esc(a.shutdown_terms)}</textarea>
      <div class="actions"><button class="pri sm" id="admAboutSave">Opslaan</button><button type="button" class="sm" id="admShutdownReset">Standaardtekst terugzetten</button><a href="/over" class="small">Over Akkoord bekijken</a></div>
    </form></div>`;
  const nf = $<HTMLFormElement>('admNotice'), af = $<HTMLFormElement>('admAbout');
  const sendNotice = async (message: string, until: number) => {
    if (saved(await adm('PUT', '/api/admin/notice', { message, until }), message ? 'De mededeling staat erop.' : 'De mededeling is weg.')) {
      if (!message) for (const i of nf.querySelectorAll('input')) i.value = '';
      nf.querySelector<HTMLButtonElement>('#admNoticeClear')!.disabled = !message;
      nf.querySelector('[role=status]')!.textContent = message ? 'Nu zichtbaar.' : 'Er staat nu niets.';
      checkStatus();
    }
  };
  nf.onsubmit = e => {
    e.preventDefault();
    const v = (nf.elements.namedItem('until') as HTMLInputElement).value;
    sendNotice((nf.elements.namedItem('message') as HTMLInputElement).value.trim(), v ? Math.floor(new Date(v).getTime() / 1000) : 0);
  };
  $('admNoticeClear').onclick = () => sendNotice('', 0);
  af.addEventListener('change', e => { if ((e.target as HTMLInputElement).name === 'support_mode') $('admLinks').hidden = (e.target as HTMLInputElement).value !== 'custom' });
  $('admShutdownReset').onclick = () => { $<HTMLTextAreaElement>('admShutdown').value = defText };
  af.onsubmit = async e => {
    e.preventDefault();
    const f = (n: string) => (af.elements.namedItem(n) as HTMLInputElement | null)?.value.trim() ?? '';
    const mode = (af.querySelector<HTMLInputElement>('[name=support_mode]:checked')?.value ?? '') as AdminAbout['about']['support_mode'];
    const support_links = links.map((_, i) => ({ label: f('label' + i), url: f('url' + i) })).filter(l => l.label || l.url);
    const res = await adm('PUT', '/api/admin/about', { operator_name: f('operator_name'), operator_contact: f('operator_contact'), support_mode: mode, support_links: mode === 'custom' ? support_links : [], shutdown_terms: $<HTMLTextAreaElement>('admShutdown').value });
    if (saved(res)) about = null;
  };
}
