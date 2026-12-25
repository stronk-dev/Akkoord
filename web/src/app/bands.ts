import { WIDE } from './widths.ts';
import { t as uiText, uiAttribute } from './i18n.ts';
import { bandReadonly } from './bandgate.ts';
import { agendaAnswerPath, type AgendaAsk, commitmentLabel, commitmentPath, type Commitment, holdsYou } from './destinations.ts';
// One person, several bands (docs/BANDS.md): the band chip in the top bar and
// its menu, switching (a full page load into /b/{slug}/…), starting a band,
// joining another one with a code, the personal agenda over all bands,
// linking two accounts, and copying a song to another band of yours.

import { switchPath } from './bandswitch.ts';
import { askAfterFirstAnswer } from './secondway.ts';
import { $, esc, api, app, band, here, homeOnly, musician, menu, modal, toast, mascot, account, setSetting, tier, TIER_NAME, tierLabel, arm, copy, type CtxItem, type MyBand } from './core.ts';
import { t, tn, locale } from './i18n.ts';
import { icon } from './icons.ts';
import { codePath } from './links.ts';
import { clearOffline } from './offline.ts';
import { dropDrafts } from './songs.ts';
import { dropInkWaiting } from './ink.ts';
import { dropBandCollecties } from './grepen.ts';
import { refusedText } from './badges.ts';
import { objectBand } from './objectpage.ts';
import { awayPanel, AWAY_CSS } from './agendaaway.ts';

const CSS = `
#bandBtn{display:flex;align-items:center;gap:6px;background:#ffffff14;border:1px solid #ffffff26;color:#f4ece4;border-radius:18px;padding:3px 10px 3px 4px;min-height:0;font-weight:600;font-size:13px;max-width:min(42vw,260px)}
#bandBtn.no-band{border-color:transparent;background:transparent;border-radius:6px;min-height:44px;padding-inline:8px}
#bandBtn:hover,#bandBtn[aria-expanded=true]{background:#ffffff24}
#bandBtn .bn{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#bandBtn .ic{width:14px;height:14px;flex:none;opacity:.8}
#bandBtn .bdot{min-width:16px;height:16px;border-radius:8px;background:var(--action);color:#fff;font-size:10px;line-height:16px;text-align:center;padding:0 4px}
.bmark{--s:22px;width:var(--s);height:var(--s);border-radius:6px;flex:none;display:inline-grid;place-items:center;background:#6b645c;color:#fff;font-size:11px;font-weight:700;object-fit:cover}
.agFeed{margin:8px 0 12px}.agFeed summary{cursor:pointer;font-weight:600;display:flex;gap:6px;align-items:center;min-height:40px;border-radius:8px}.agFeed summary:hover{text-decoration:underline}.agFeed summary:focus-visible{outline:3px solid var(--sup);outline-offset:2px}.agFeed summary .agFeedChev{transition:transform .15s}.agFeed[open] summary .agFeedChev{transform:rotate(180deg)}.agFeed textarea{width:100%;min-height:3.2em}
#agOpen:empty{display:none}
#agOpen{margin:12px 0}
#agOpen summary{cursor:pointer;min-height:44px;padding-block:10px;color:var(--accent-text)}
#agOpen .agQuestions{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:6px}
#agOpen a{display:flex;align-items:center;gap:8px;min-height:48px;padding:8px 12px;color:var(--ink);border:1px solid var(--line);border-radius:10px;background:var(--card);text-decoration:none}
#agOpen a:hover,#agOpen a:focus-visible{border-color:var(--accent-text)}
#agOpen a>span{display:grid;min-width:0;overflow-wrap:anywhere}
#agOpen a>.ic{margin-left:auto;color:var(--accent-text);flex:none}
.agList{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.agList li{display:flex;gap:10px;align-items:center;padding:8px 10px;border-radius:10px;background:var(--card)}
.agList .agd{font-variant-numeric:tabular-nums;min-width:92px;font-weight:600}
.agList .agb{margin-left:auto;font-size:12px;padding:2px 8px;border-radius:10px;background:var(--line,#0001)}
.agList li.clash{outline:2px solid var(--acc)}
.agWeek{margin:14px 0 0}.agwh{margin:0 0 6px;font-size:15px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.agwh .small{font-weight:400}.agwclash{color:var(--accent-text);display:inline-flex;gap:3px;align-items:center;font-weight:600}.agwclash .ic,.agclash .ic{width:14px;height:14px}
.agclash{display:inline-flex;gap:3px;align-items:center;color:var(--accent-text);font-weight:600;font-size:13px}
.agViews{display:none;width:max-content;margin-inline-start:auto}
@media (min-width:1100px){.agViews{display:flex}}
.aglanes{display:grid;grid-template-columns:minmax(90px,auto) repeat(7,minmax(0,1fr));gap:3px;font-size:12.5px}
.agld{font-weight:600;color:var(--mut);text-transform:capitalize;padding:2px 4px}
.agln{font-weight:600;padding:6px 4px;align-self:start}
.aglc{min-height:40px;background:var(--card);border-radius:8px;padding:3px;display:grid;gap:3px;align-content:start}
.aglchip{display:block;min-width:0;border-radius:6px;padding:2px 5px;background:color-mix(in srgb,#2f9e44 14%,var(--card));color:inherit;text-decoration:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border-left:3px solid #2f9e44}
.aglchip b{margin-right:4px}.aglchip .ic{vertical-align:-2px;margin-right:3px}
.aglchip.st-voorstel{background:transparent;border:1.5px dashed var(--sup)}
.aglchip.st-optie{border-left-color:#b88a00;background:color-mix(in srgb,#b88a00 12%,var(--card))}
.aglchip.st-geschrapt{opacity:.6;text-decoration:line-through;border-left-color:var(--mut)}
.aglchip.clash{outline:2px solid var(--acc);outline-offset:-1px}.aglchip .ic{width:13px;height:13px;color:var(--accent-text)}
.agList .agw{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;min-width:0}
.agList .agst{font-size:11px;font-weight:700;border-radius:6px;padding:1px 6px;background:var(--ok-fill);color:#fff;flex:none}
.agList .agst.st-voorstel{background:transparent;color:var(--sup);outline:1.5px dashed var(--sup);outline-offset:-1.5px}
.agList .agst.st-optie{background-color:#8a6700;background-image:repeating-linear-gradient(135deg,transparent 0 4px,rgba(0,0,0,.28) 4px 7px)}
.agList .agst.st-geschrapt{background:#6b645c}.agList li.st-geschrapt .agw{text-decoration:line-through;color:var(--mut)}
.agList .agclash{color:var(--accent-text);font-weight:600;font-size:12px;display:inline-flex;gap:3px;align-items:center}
.agList .agfx{color:var(--mut)}
.agHow .ic{vertical-align:-.2em}
@media (max-width:700px){.agList li{flex-wrap:wrap;gap:4px 8px}.agList .agd{min-width:0}.agList .agb{margin-left:0}}
.origin{font-size:12px;color:var(--mut)}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS + AWAY_CSS; document.head.append(s) }

export const bands = (): MyBand[] => app.me?.bands ?? [];
export const otherBands = () => bands().filter(b => b.slug !== band());
/** Bands a song may be copied to: where I see songs (lid or invaller; the server checks too). */
export const copyTargets = () => bandReadonly() ? [] : otherBands() // the copy is made from this band, refused while it is read-only (S47)
  .filter(b => !b.tier || b.tier === 'lid' || b.tier === 'invaller');
const mark = (b: MyBand, s = 22) => b.logo
  ? `<img class="bmark" src="/api/b/${esc(b.slug)}/band/logo?v=${b.logo}" alt="" style="--s:${s}px">`
  : `<span class="bmark" style="--s:${s}px" aria-hidden="true">${esc((b.name.trim()[0] ?? '?').toLocaleUpperCase('nl'))}</span>`;

/** Go to another band of mine: a fresh page, so nothing of this band stays in memory. */
export function switchTo(slug: string, path?: string) {
  const target = bands().find(b => b.slug === slug);
  const next = path ?? (target ? switchPath(here(), location.search, target.tier, musician(), target.coach) : '/vandaag');
  location.assign('/b/' + slug + next);
}

// ---------- the chip ----------
export function drawChip() {
  style();
  let el = document.getElementById('bandBtn');
  const me = app.me;
  if (!me || !band()) { el?.remove(); return }
  if (!el) {
    el = document.createElement('button');
    el.id = 'bandBtn'; el.setAttribute('aria-haspopup', 'menu');
    el.addEventListener('click', () => bandMenu(el!));
    $('logo').after(el);
  }
  // A musician with no band can join or start one from the menu.
  // Never draw an empty workspace name or a question-mark avatar.
  el.classList.toggle('no-band',homeOnly());
  if(homeOnly()){
    el.innerHTML=`${icon('plus')} ${esc(t('ov.bands'))} ${icon('down')}`;
    el.setAttribute('aria-label',t('ov.bands'));
    delete el.dataset.tip;
    return;
  }
  const cur = { ...(bands().find(b => b.slug === band()) ?? { id: me.workspace.id, slug: band(), member: me.id, unread: 0 }), name: me.workspace.name };
  const elsewhere = otherBands().reduce((n, b) => n + b.unread, 0);
  el.innerHTML = `${mark(cur)}<span class="bn">${esc(cur.name)}</span>${elsewhere ? `<span class="bdot" aria-label="${elsewhere} ${uiAttribute('uiBand.ongelezenInJeAndereBands')}">${elsewhere}</span>` : ''}${icon('down')}`;
  el.setAttribute('aria-label', bands().length > 1 ? uiText('socialMsg.bandMenuMany', {name: cur.name, count: bands().length}) : uiText('socialMsg.bandMenu', {name: cur.name}));
  el.dataset.tip = bands().length > 1 ? uiText('uiBand.wisselVanBandAlt1') : uiText('uiBand.jeBandHierBeginJe');
}

export function bandMenu(anchor: HTMLElement) { menu(anchor, bandItems(), uiText('uiBand.jeBands')) }

/** The band chip's menu: your bands to switch to, the shared agenda, join or start one, leave. */
function bandItems(): CtxItem[] {
  const items: CtxItem[] = [{ label: uiText('ov.bands') }];
  bands().forEach((b, i) => items.push({
    label: b.name, lead: mark(b, 20), on: b.slug === band(),
    badge: b.slug !== band() && b.unread ? (b.unread > 99 ? '99+' : b.unread) : undefined,
    kbd: i < 9 ? `Alt+${i + 1}` : undefined,
    hint: b.tier && b.tier !== 'lid' ? TIER_NAME[tierLabel(b.tier, b.coach)] : undefined,
    run: () => { if (b.slug !== band()) switchTo(b.slug) },
  }));
  items.push('-',
    { label: uiText('uiBand.agendaVanAlJeBands'), icon: 'calendar', run: () => { history.pushState(null, '', '/ik/agenda'); dispatchEvent(new PopStateEvent('popstate')) } },
    { label: t('firstday.join'), icon: 'link', hint: t('terms.joinHint'), run: joinWithCode });
  if (app.me?.band_start === 'direct') items.push({ label: t('bandStart.title'), icon: 'plus', hint: t('bandStart.direct'), run: () => newBand() });
  // Entourage members leave the band; someone waiting withdraws (lid and invaller leave through Vertrek).
  if (tier() === 'aanhang') items.push('-', { label: t('set.unfollow', { band: app.me!.workspace.name }), icon: 'leave', danger: true, run: leaveCurrent });
  if (tier() === 'wacht') items.push('-', { label: t('wait.withdraw') + '…', icon: 'x', danger: true, run: leaveCurrent });
  return items;
}

// On a phone an object page hides the top bar: its ⋯ sheet carries the band
// chip as one row that opens the same menu (P0-22).
objectBand(() => {
  const me = app.me;
  if (!me || !band() || !document.getElementById('bandBtn')) return null;
  const elsewhere = otherBands().reduce((n, b) => n + b.unread, 0);
  if (homeOnly()) return { label: t('ov.bands'), icon: 'plus', sub: bandItems() };
  const cur = { ...(bands().find(b => b.slug === band()) ?? { id: me.workspace.id, slug: band(), member: me.id, unread: 0 }), name: me.workspace.name };
  return { label: cur.name, lead: mark(cur, 20), hint: uiText('uiBand.jeBands'), badge: elsewhere ? (elsewhere > 99 ? '99+' : elsewhere) : undefined, sub: bandItems() };
});

/** A small modal with one field (core.ts modal). Resolves with the value, or null. */
export async function askDialog(title: string, label: string, opts: { value?: string; ok?: string; note?: string; ic?: string; type?: string } = {}): Promise<string | null> {
  const v = await modal({ title, icon: opts.ic, note: opts.note, ok: opts.ok ?? 'OK', field: { label, value: opts.value, type: opts.type } });
  return typeof v === 'string' ? v : null;
}

/** Join a band: a code or link (the chip's menu, and Vandaag without a band). */
export async function joinWithCode() {
  const v = await askDialog(t('firstday.join'), t('terms.joinCode'), { ic: 'link', ok: t('terms.continue'),
    note: t('terms.joinNote') });
  if (!v) return;
  const p = codePath(v);
  if (!p || !p.startsWith('/i/')) { toast(uiText('uiBand.datIsGeenUitnodigingGebruik'), 6000, 'shake'); return }
  location.assign(p);
}

/** Nieuwe band beginnen; kind 'solo' starts a solo act or duo (E95: the
 *  invite then opens on Invaller; changeable in Band → Instellingen). */
export async function newBand(kind: 'band' | 'solo' = 'band') {
  const solo = kind === 'solo';
  const name = await askDialog(solo ? uiText('small.startSolo') : t('bandStart.title'), solo ? uiText('small.nameSolo') : t('bandStart.name'), { ic: 'plus', ok: t('bandStart.create'),
    note: t('bandStart.note', { name: esc(app.me?.name ?? '') }) });
  if (!name) return;
  const r = await api<{ slug: string }>('POST', '/api/bands', { name, kind });
  if (!r.ok) { toast(refusedText(r.j) ?? uiText('uiBand.bandBeginnenLukteNiet'), 8000, 'shake'); return }
  sessionStorage.setItem('akkoord.hello', uiText('socialMsg.welcome', {band: name}));
  // A2 M47: the second way in waits for the founder's first answer, as after Meedoen (M28).
  askAfterFirstAnswer();
  switchTo(r.j.slug, '/band/leden');
}

/** Uit de aanhang or Verzoek intrekken (waiting): out of this band
 *  only, after a confirmation. The account stays signed in. */
export async function leaveCurrent() {
  const name = app.me?.workspace.name ?? uiText('uiBand.dezeBand'), waiting = tier() === 'wacht';
  const others = otherBands().length;
  const ok = await modal(waiting
    ? { title: t('wait.withdrawAsk', { band: name }), icon: 'x', note: t('wait.withdrawNote'), ok: t('wait.withdraw') }
    : { title: t('publish.leaveAsk', { band: name }), icon: 'leave', ok: t('publish.leave'),
      note: t('publish.leaveNote', { band: esc(name) }) + ' ' + t(others ? 'publish.leaveOthers' : 'publish.leaveLast') });
  if (!ok) return;
  const r = await api<{ bandless: boolean }>('POST', '/api/band/leave');
  if (!r.ok) { toast(r.status === 409 ? t('terms.leavePath') : uiText('uiAgenda.datLukteNietProbeerHet'), 6000, 'shake'); return }
  const slug = band();
  if (localStorage.getItem('akkoord.band') === slug) localStorage.removeItem('akkoord.band');
  clearOffline(slug); dropDrafts(slug); dropInkWaiting(slug); dropBandCollecties(slug);
  sessionStorage.setItem('akkoord.hello', waiting ? t('wait.withdrawn') : `${uiText('uiBand.jeVolgt')} ${name} ${uiText('uiBand.nietMeer')}`);
  location.replace('/liedjes'); // bare: the server picks a band of mine, or the empty home
}

/** This tab's band is not mine (any more): wipe what this device kept of it, go to another. */
export function bandGone(slug: string) {
  if (localStorage.getItem('akkoord.band') === slug) localStorage.removeItem('akkoord.band');
  clearOffline(slug);
  dropDrafts(slug);
  dropInkWaiting(slug);
  dropBandCollecties(slug);
  sessionStorage.setItem('akkoord.hello', uiText('uiBand.jeBentGeenLidMeer'));
  location.replace('/liedjes'); // bare: the server picks a band of mine (or none)
}

/** M20: Toch weigeren after a personal or founding group link let this person in: one line, once on this device. */
function refusedLine() {
  const r = app.me?.refused;
  if (!r) return;
  const key = 'akkoord.refusedSeen', mark = r.band + '@' + r.at;
  try { if (localStorage.getItem(key) === mark) return; localStorage.setItem(key, mark) } catch { /* private mode: say it each visit */ }
  toast(uiText('refused.line', { band: r.band }), 12000);
}

// A2 M36: the band waited as a draft and the admin approved it: say so once per device.
function liveLine() {
  const at = app.me?.band_live, ws = app.me?.workspace;
  if (!at || !ws) return false;
  const key = 'akkoord.bandLiveSeen', mark = ws.id + '@' + at;
  try { if (localStorage.getItem(key) === mark) return false; localStorage.setItem(key, mark) } catch { return false }
  toast(uiText('draft.live', { band: ws.name }), 10000, 'sing');
  return true;
}

/** Shows a message left by the page before a band switch. */
export function hello() {
  const m = sessionStorage.getItem('akkoord.hello');
  if (m) { sessionStorage.removeItem('akkoord.hello'); toast(m, 7000, 'nod') }
  else if (!liveLine()) refusedLine();
}

// Alt+1…9: the n-th band.
addEventListener('keydown', e => {
  if (!e.altKey || e.ctrlKey || e.metaKey || !/^Digit[1-9]$/.test(e.code)) return;
  const b = bands()[+e.code.slice(5) - 1];
  if (!b || (e.target as HTMLElement).closest?.('input,textarea,[contenteditable]')) return;
  e.preventDefault();
  if (b.slug !== band()) switchTo(b.slug);
});

// ---------- Ik → Agenda: all my bands ----------
type MyEvent = Commitment;
const bookingKey = (e: MyEvent) => e.slug || e.source + ':' + (e.request || e.id);
/** What a booking does to your answer in your other bands (docs/BANDS.md §13). */
const autoEffect = (e: MyEvent) => e.state === 'optie' || e.state === 'bevestigd' ? (e.kind === 'optreden' && e.state === 'bevestigd' ? 'no' : 'maybe') : '';
const parts = (): Record<string, string> => ({ ochtend: t('agenda.morning'), middag: t('agenda.afternoon'), avond: t('agenda.evening'), dag: t('agenda.allDay') });
const states = (): Record<string, string> => ({ voorstel: t('agenda.proposal'), optie: t('agenda.option'), bevestigd: t('agenda.confirmed'), geschrapt: t('agenda.cancelled') });
const effects = (): Record<string, string> => ({ no: t('agenda.fxNo'), maybe: t('agenda.fxMaybe') });

async function agendaQuestions(host: HTMLElement, today: string) {
  const r = await api<AgendaAsk[]>('GET', '/api/me/agenda?open=' + today, undefined, true);
  if (!r.ok) { host.textContent = t('agenda.asksHead') + ' ' + t('agenda.loadFailed'); return }
  if (!r.j.length) return;
  const labels = parts();
  const links = r.j.map(e => {
    const day = new Date(e.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
    const kind = e.kind === 'optreden' ? t('agenda.gig') : e.kind === 'repetitie' ? t('agenda.rehearsal') : e.kind;
    return `<a data-band-link data-askday="${e.day}" href="${esc(agendaAnswerPath(e))}"><span><strong>${esc(e.band)}</strong><span class="small">${esc([day, labels[e.part], e.start, kind].filter(Boolean).join(' · '))}</span></span>${icon('right')}</a>`;
  });
  const more = links.length > 4 ? `<details><summary>${t('agenda.asksMore', { n: links.length - 4 })}</summary><div class="agQuestions">${links.slice(4).join('')}</div></details>` : '';
  host.innerHTML = `<h3 class="agwh">${icon('open')} ${t('agenda.asksHead')}</h3><nav aria-label="${esc(t('agenda.asksLabel'))}"><div class="agQuestions">${links.slice(0, 4).join('')}</div>${more}</nav>`;
}

export async function showAgenda(root: HTMLElement) {
  style();
  const from = new Date(), to = new Date(); to.setDate(to.getDate() + 90);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  root.innerHTML = `<h2>${t('agenda.mine')}</h2><div id="agOpen"></div><p class="small">${t('agenda.mineIntro')}</p>
    <p class="small agHow">${icon('auto')} ${t('agenda.mineHow')}</p>
    <section id="agAway" aria-labelledby="agAwayH"></section>
    <details id="agFeed" class="agFeed"><summary>${icon('calendar')} ${t('firstday.subscribe')} <span class="agFeedChev" aria-hidden="true">${icon('down')}</span></summary><div id="agFeedB" class="small">${t('common.loading')}</div></details><div id="agBody" class="small">${t('common.loading')}</div>`;
  void agendaQuestions(root.querySelector<HTMLElement>('#agOpen')!, iso(from));
  feedPanel(root.querySelector<HTMLDetailsElement>('#agFeed')!);
  void awayPanel(root.querySelector<HTMLElement>('#agAway')!).then(() => { if (location.hash === '#agAway') root.querySelector('#agAway')?.scrollIntoView({ block: 'start' }) });
  const r = await api<MyEvent[]>('GET', `/api/me/agenda?from=${iso(from)}&to=${iso(to)}`);
  const body = root.querySelector('#agBody')!;
  if (!r.ok) { body.textContent = t('agenda.loadFailed'); return }
  if (!r.j.length) { body.textContent = t('agenda.nothing'); return }
  const PARTS = parts(), STATE = states(), FX = effects();
  // A clash: something of another band on the same day part. A cancelled
  // event never clashes; a proposal clashes softly (nothing is held yet).
  // Only dates that hold you count (G26 Q4): a coached band's rehearsal or
  // a gig you are not booked for never clashes.
  const busy = new Map<string, Set<string>>();
  for (const e of r.j) if (e.state !== 'geschrapt' && holdsYou(e)) { const k = e.day + e.part; (busy.get(k) ?? busy.set(k, new Set()).get(k)!).add(bookingKey(e)) }
  const othersOf = (e: MyEvent) => holdsYou(e) ? [...(busy.get(e.day + e.part) ?? [])].filter(s => s !== bookingKey(e)) : [];
  const clashOf = (e: MyEvent) => e.state !== 'geschrapt' && othersOf(e).length > 0;
  const clashBands = (e: MyEvent) => { const o = othersOf(e); return r.j.filter(x => o.includes(bookingKey(x)) && x.day === e.day && x.part === e.part && x.state !== 'geschrapt').map(x => x.band).filter((v, i, a) => a.indexOf(v) === i).join(', ') };
  const item = (e: MyEvent) => {
    const clash = clashOf(e);
    const day = new Date(e.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
    const fx = e.source || !holdsYou(e) ? '' : autoEffect(e), st = e.state ?? 'bevestigd';
    return `<li class="st-${st}${clash ? ' clash' : ''}"${clash ? ` title="${esc(t('agenda.clashTitle'))}"` : ''}><span class="agd">${esc(day)}</span><span class="agst st-${st}">${esc(STATE[st] ?? st)}</span><span class="agw">${esc(commitmentLabel(e))} · ${esc(e.start || PARTS[e.part] || e.part)}${e.place ? ' · ' + esc(e.place) : ''}
      ${clash ? `<span class="agclash">${icon('warn')} ${t('agenda.clashWith', { bands: esc(clashBands(e)) })}</span>` : ''}
      ${fx ? `<span class="small agfx">${t('agenda.elsewhere', { fx: FX[fx] ?? fx })}</span>` : ''}</span>
      <a class="agb" href="${esc(commitmentPath(e))}" ${e.source ? '' : 'data-band-link'}>${esc(e.band)}</a></li>`;
  };
  // Grouped by week (Monday first): "Deze week", "Volgende week", "Week van ma 4 jan".
  const monday = (d: string) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return iso(x) };
  const thisWeek = monday(iso(from)), nextWeek = (() => { const x = new Date(thisWeek + 'T12:00'); x.setDate(x.getDate() + 7); return iso(x) })();
  const weeks = new Map<string, MyEvent[]>();
  for (const e of r.j) (weeks.get(monday(e.day)) ?? weeks.set(monday(e.day), []).get(monday(e.day))!).push(e);
  const weekName = (w: string) => w === thisWeek ? t('agenda.weekThis') : w === nextWeek ? t('agenda.nextWeek')
    : t('agenda.weekOf', { day: new Date(w + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }) });
  // The week as lanes (wide screens, by choice): a row per band, a column per day.
  const lanes = (w: string, es: MyEvent[]) => {
    const days = Array.from({ length: 7 }, (_, i) => { const x = new Date(w + 'T12:00'); x.setDate(x.getDate() + i); return iso(x) });
    const names = [...new Set(es.map(e => e.band))];
    const head = days.map(d => `<span class="agld" role="columnheader">${esc(new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric' }))}</span>`).join('');
    const rows = names.map(n => `<span class="agln" role="rowheader">${esc(n)}</span>${days.map(d => `<span class="aglc" role="cell">${es.filter(e => e.band === n && e.day === d).map(e => {
      const st = e.state ?? 'bevestigd', clash = clashOf(e);
      return `<a class="aglchip st-${st}${clash ? ' clash' : ''}" href="${esc(commitmentPath(e))}" ${e.source ? '' : 'data-band-link'} title="${esc(`${commitmentLabel(e)} · ${STATE[st] ?? st}${clash ? ' · ' + t('agenda.clashWith', { bands: clashBands(e) }) : ''}`)}">${clash ? icon('warn') : ''}<b>${esc(commitmentLabel(e))}</b> ${esc(e.start || PARTS[e.part] || e.part)}</a>`;
    }).join('')}</span>`).join('')}`).join('');
    return `<div class="aglanes" role="table" aria-label="${esc(weekName(w))}" style="--n:${names.length}"><span role="columnheader"></span>${head}${rows}</div>`;
  };
  const view = () => matchMedia(WIDE).matches && localStorage.getItem('akkoord.agendaView') === 'week' ? 'week' : 'list';
  const draw = () => {
    const v = view();
    root.querySelector('#agWeeks')!.innerHTML = [...weeks].map(([w, es]) => {
      const n = es.filter(clashOf).length;
      return `<section class="agWeek"><h3 class="agwh">${esc(weekName(w))} <span class="small">${tn('agenda.count', es.length)}${n ? ` · <span class="agwclash">${icon('warn')} ${tn('agenda.clashes', n)}</span>` : ''}</span></h3>
        ${v === 'week' ? lanes(w, es) : `<ul class="agList">${es.map(item).join('')}</ul>`}</section>`;
    }).join('');
    root.querySelectorAll<HTMLButtonElement>('[data-agview]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.agview === v)));
  };
  body.outerHTML = `<div class="seg agViews" role="group" aria-label="${esc(t('agenda.view'))}"><button class="sm" data-agview="list">${icon('list')} ${t('agenda.asList')}</button><button class="sm" data-agview="week">${icon('calendar')} ${t('agenda.asWeek')}</button></div><div id="agWeeks"></div>`;
  root.querySelector('.agViews')!.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-agview]');
    if (!b) return;
    localStorage.setItem('akkoord.agendaView', b.dataset.agview!);
    draw();
  });
  draw();
}

// Ik → Agenda → Abonneren: one secret .ics link for all my bands
// (internal/server/agendafeed.go). Shown once; a new link stops the old one.
function feedPanel(d: HTMLDetailsElement) {
  let on = false, url = '';
  const b = d.querySelector<HTMLElement>('#agFeedB')!;
  const draw = () => {
    const path = url ? new URL(url).pathname : '';
    b.innerHTML = `<p>${uiText('uiBand.metDezeGeheimeLinkZet')}</p>
      ${url ? `<textarea class="code" readonly id="agFeedUrl" aria-label="Agenda-link">${esc(url)}</textarea>
        <div class="row"><button class="pri" data-af="copy">${icon('copy')} ${uiText('gigsub.copy')}</button><a href="webcal://${esc(location.host + path)}">${uiText('firstday.launch')}</a></div>
        <p>${uiText('firstday.storeLink')}</p>`
        : on ? `<p>${icon('check')} ${uiText('firstday.active')}</p>` : `<p>${uiText('firstday.noFeed')}</p>`}
      <div class="row"><button data-af="new"${on ? '' : ' class="pri"'}>${on ? uiText('firstday.newFeed') : uiText('uiBand.linkMaken')}</button>${on ? `<button data-af="revoke" data-tip="${uiAttribute('firstday.stopFeed')}">${uiText('firstchannel.withdraw')}</button>` : ''}</div>`;
  };
  d.addEventListener('toggle', async () => {
    if (!d.open || d.dataset.loaded) return;
    const r = await api<{ on: boolean }>('GET', '/api/me/agenda/feed');
    if (!r.ok) { b.textContent = uiText('firstday.load'); return }
    d.dataset.loaded = '1'; on = r.j.on; draw();
  });
  // The panel's buttons, delegated from the fold itself: the text around them is no control (W27, affordance).
  d.onclick = async e => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('#agFeedB [data-af]');
    if (!el) return;
    const make = async () => {
      const r = await api<{ url: string }>('POST', '/api/me/agenda/feed');
      if (!r.ok) { toast(uiText('firstday.noLink'), 5000, 'shake'); return }
      on = true; url = r.j.url; draw();
    };
    if (el.dataset.af === 'copy') toast((await copy(url)) ? uiText('firstday.copied') : uiText('firstday.copyFailed'));
    if (el.dataset.af === 'new') { if (on && !url) arm(el, uiText('firstday.replace'), make); else make() }
    if (el.dataset.af === 'revoke') arm(el, uiText('uiBand.echtIntrekken'), async () => {
      const r = await api('DELETE', '/api/me/agenda/feed');
      if (r.ok) { on = false; url = ''; draw(); toast(uiText('firstday.removedLink')) } else toast(uiText('uiBand.intrekkenLukteNiet'));
    });
  };
}

// ---------- Ik → Account: link two accounts ----------
export const linkHtml = () => `<p class="small" id="linkHead">${uiText('uiBand.tweeAccountsDieAllebeiVan')}</p>
  <div class="row"><button data-b="linkMake">${icon('key')} ${uiText('uiBand.koppelcodeMaken')}</button><button data-b="linkUse" data-tip="${uiAttribute('uiBand.eenKoppelcodeOfDe12')}">${icon('link')} ${uiText('firstday.code')}</button></div>
  <div id="linkMsg" class="msgbox" role="status" hidden></div>`;

export async function linkClick(a: string) {
  const msg = $('linkMsg');
  if (a === 'linkMake') {
    const r = await api<{ code: string }>('POST', '/api/account/link-code');
    if (!r.ok) { toast(uiText('uiBand.koppelcodeMakenLukteNiet')); return }
    msg.hidden = false;
    msg.innerHTML = `<p>${uiText('uiBand.vulDezeCodeBinnen5')} <b>${uiText('uiBand.andere')}</b> ${uiText('uiBand.accountIsIngelogdIkInstellingen')}</p><p><code class="plate">${esc(r.j.code)}</code></p>`;
    return;
  }
  const v = await askDialog(uiText('set.linkRow'), uiText('uiBand.koppelcodeOfDe12Woorden'), { ic: 'link', ok: uiText('invite.link'),
    note: uiText('uiBand.hetAndereAccountGaatOp') });
  if (!v) return;
  const words = v.trim().split(/[\s-]+/).length >= 12;
  const r = await api<{ bands: MyBand[]; merged: number }>('POST', '/api/account/link', words ? { phrase: v } : { code: v });
  if (!r.ok) { toast(r.status === 429 ? uiText('uiBand.teVeelPogingenWachtEen') : r.status === 400 ? uiText('uiBand.datIsDitAccountZelf') : uiText('uiBand.codeOnbekendOfVerlopen'), 6000, 'shake'); return }
  if (app.me) app.me.bands = r.j.bands;
  drawChip();
  msg.hidden = false;
  msg.textContent = `${uiText('uiBand.gekoppeldJeBands')} ${r.j.bands.map(b => b.name).join(', ')}.${r.j.merged ? ` ${tn('uiBand.dubbelLidSamengevoegd', r.j.merged)}` : ''}`;
  mascot('nod');
}

// ---------- songs: copy to another band of mine ----------
const RIGHTS = 'rightsSeen';
/** Shows the rights notice once per account (kept in the account's settings). */
async function rightsOnce(): Promise<boolean> {
  if ((account as any)[RIGHTS]) return true;
  const ok = await modal({ title: uiText('uiBand.liedjesDelenTussenBands'), icon: 'warn', ok: uiText('uiIk.begrepen'),
    note: `${uiText('uiBand.eenKopieGaatMetTekst')} <b>${uiText('uiBand.jeBentZelfVerantwoordelijkVoor')}</b> ${uiText('uiBand.opWatJeDeelt')}` }) === true;
  if (ok) setSetting(RIGHTS as any, true as any);
  return ok;
}
export { rightsOnce };

/** Naar een andere band… (S53): the one way a band song goes to another band. A copy of its own
 *  for each band where you are lid or invaller, and, on the song page, showing the band's version
 *  in a space you share with another band (space). Empty when neither applies. */
export function otherBandSub(songId: number, space?: () => void): CtxItem[] {
  const o = copyTargets();
  const out: CtxItem[] = o.length ? [{ label: uiText('uiBand.eenEigenKopieVoor') }, ...o.map(b => ({ label: b.name, lead: mark(b, 20), hint: uiText('uiBand.eenEigenKopieMetEigen'), run: () => copySong(songId, b) }))] : [];
  // Its own heading, so the space never reads as one more copy.
  if (space) out.push(...(out.length ? [{ label: uiText('uiLiedjes.zonderKopie') }] : []), { label: uiText('uiLiedjes.inEenGedeeldeRuimte'), icon: 'space', hint: uiText('uiLiedjes.inEenGedeeldeRuimteHint'), run: space });
  return out;
}
async function copySong(id: number, to: MyBand) {
  if (!(await rightsOnce())) return;
  const r = await api<{ song: { id: number }; slug: string }>('POST', `/api/songs/${id}/copy`, { to: to.slug });
  if (!r.ok) { toast(uiText('uiBand.kopierenLukteNiet'), 5000, 'shake'); return }
  toast(`${uiText('uiBand.gekopieerdNaar')} ${to.name}.`, 5000, 'nod');
}

/** "Gekopieerd uit X, 3 dec 2026" (at: unix seconds; display only, never a link to the original). */
export function originLine(origin?: string, at?: number) {
  if (!origin) return '';
  const d = at ? ', ' + new Date(at * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return `<div class="origin">${icon('copy')} ${uiText('uiBand.gekopieerdUit')} ${esc(origin)}${d}</div>`;
}
