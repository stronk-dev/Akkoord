import { agendaAnswerPath, type AgendaAsk, commitmentLabel, commitmentPath, type Commitment } from './destinations.ts';
// One person, several bands (docs/BANDS.md): the band chip in the top bar and
// its menu, switching (a full page load into /b/{slug}/…), starting a band,
// joining another one with a code, the personal agenda over all bands,
// linking two accounts, and copying a song to another band of yours.

import { switchPath } from './bandswitch.ts';
import { afterJoin } from './secondway.ts';
import { $, esc, api, app, band, here, musician, menu, modal, toast, mascot, account, setSetting, tier, TIER_NAME, arm, copy, type CtxItem, type MyBand } from './core.ts';
import { t, tn, locale } from './i18n.ts';
import { icon } from './icons.ts';
import { codePath } from './links.ts';
import { clearOffline } from './offline.ts';
import { dropDrafts } from './songs.ts';
import { dropBandCollecties } from './grepen.ts';
import { refusedText } from './badges.ts';

const CSS = `
#bandBtn{display:flex;align-items:center;gap:6px;background:#ffffff14;border:1px solid #ffffff26;color:#f4ece4;border-radius:18px;padding:3px 10px 3px 4px;min-height:0;font-weight:600;font-size:13px;max-width:min(42vw,260px)}
#bandBtn:hover,#bandBtn[aria-expanded=true]{background:#ffffff24}
#bandBtn .bn{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#bandBtn .ic{width:14px;height:14px;flex:none;opacity:.8}
#bandBtn .bdot{min-width:16px;height:16px;border-radius:8px;background:var(--acc);color:#fff;font-size:10px;line-height:16px;text-align:center;padding:0 4px}
.bmark{--s:22px;width:var(--s);height:var(--s);border-radius:6px;flex:none;display:inline-grid;place-items:center;background:#6b645c;color:#fff;font-size:11px;font-weight:700;object-fit:cover}
.agFeed{margin:8px 0 12px}.agFeed summary{cursor:pointer;font-weight:600;display:flex;gap:6px;align-items:center}.agFeed textarea{width:100%;min-height:3.2em}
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
.agViews{gap:4px;justify-content:flex-end;display:none}
@media (min-width:1100px){.agViews{display:flex}}
.agViews [aria-pressed=true]{background:color-mix(in srgb,var(--sup) 14%,var(--card));border-color:color-mix(in srgb,var(--sup) 45%,var(--line))}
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
.agList .agst{font-size:11px;font-weight:700;border-radius:6px;padding:1px 6px;background:#2f9e44;color:#fff;flex:none}
.agList .agst.st-voorstel{background:transparent;color:var(--sup);outline:1.5px dashed var(--sup);outline-offset:-1.5px}
.agList .agst.st-optie{background-color:#b88a00;background-image:repeating-linear-gradient(135deg,transparent 0 4px,rgba(255,255,255,.3) 4px 7px)}
.agList .agst.st-geschrapt{background:var(--mut)}.agList li.st-geschrapt .agw{text-decoration:line-through;opacity:.65}
.agList .agclash{color:var(--acc);font-weight:600;font-size:12px;display:inline-flex;gap:3px;align-items:center}
.agList .agfx{color:var(--mut)}
.agHow .ic{vertical-align:-.2em}
@media (max-width:700px){.agList li{flex-wrap:wrap;gap:4px 8px}.agList .agd{min-width:0}.agList .agb{margin-left:0}}
.origin{font-size:12px;color:var(--mut)}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

export const bands = (): MyBand[] => app.me?.bands ?? [];
export const otherBands = () => bands().filter(b => b.slug !== band());
/** Bands a song may be copied to: where I see songs (lid or invaller; the server checks too). */
export const copyTargets = () => otherBands().filter(b => !b.tier || b.tier === 'lid' || b.tier === 'invaller');
const mark = (b: MyBand, s = 22) => b.logo
  ? `<img class="bmark" src="/api/b/${esc(b.slug)}/band/logo?v=${b.logo}" alt="" style="--s:${s}px">`
  : `<span class="bmark" style="--s:${s}px" aria-hidden="true">${esc((b.name.trim()[0] ?? '?').toLocaleUpperCase('nl'))}</span>`;

/** Go to another band of mine: a fresh page, so nothing of this band stays in memory. */
export function switchTo(slug: string, path?: string) {
  const target = bands().find(b => b.slug === slug);
  const next = path ?? (target ? switchPath(here(), location.search, target.tier, musician()) : '/vandaag');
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
  const cur = { ...(bands().find(b => b.slug === band()) ?? { id: me.workspace.id, slug: band(), member: me.id, unread: 0 }), name: me.workspace.name };
  const elsewhere = otherBands().reduce((n, b) => n + b.unread, 0);
  el.innerHTML = `${mark(cur)}<span class="bn">${esc(cur.name)}</span>${elsewhere ? `<span class="bdot" aria-label="${elsewhere} ongelezen in je andere bands">${elsewhere}</span>` : ''}${icon('down')}`;
  el.setAttribute('aria-label', `Band: ${cur.name}${bands().length > 1 ? ` (een van je ${bands().length} bands)` : ''}. Menu`);
  el.dataset.tip = bands().length > 1 ? 'Wissel van band (Alt+1…9)' : 'Je band; hier begin je ook een nieuwe of sluit je je bij een andere aan';
}

export function bandMenu(anchor: HTMLElement) {
  const items: CtxItem[] = [{ label: 'Mijn bands' }];
  bands().forEach((b, i) => items.push({
    label: b.name, lead: mark(b, 20), on: b.slug === band(),
    badge: b.slug !== band() && b.unread ? (b.unread > 99 ? '99+' : b.unread) : undefined,
    kbd: i < 9 ? `Alt+${i + 1}` : undefined,
    hint: b.tier && b.tier !== 'lid' ? TIER_NAME[b.tier] : undefined,
    run: () => { if (b.slug !== band()) switchTo(b.slug) },
  }));
  items.push('-',
    { label: 'Agenda van al je bands', icon: 'calendar', run: () => { history.pushState(null, '', '/ik/agenda'); dispatchEvent(new PopStateEvent('popstate')) } },
    { label: 'Bij een andere band aansluiten', icon: 'link', hint: 'Met een uitnodigingscode', run: joinWithCode });
  if (app.me?.band_start === 'direct') items.push({ label: t('bandStart.title'), icon: 'plus', hint: t('bandStart.direct'), run: newBand });
  // Aanhang stop following; someone waiting withdraws (lid and invaller leave through Overdracht).
  if (tier() === 'aanhang') items.push('-', { label: `${app.me?.workspace.name ?? 'Deze band'} niet meer volgen…`, icon: 'leave', danger: true, run: leaveCurrent });
  if (tier() === 'wacht') items.push('-', { label: t('wait.withdraw') + '…', icon: 'x', danger: true, run: leaveCurrent });
  menu(anchor, items, 'Je bands');
}

/** A small modal with one field (core.ts modal). Resolves with the value, or null. */
export async function askDialog(title: string, label: string, opts: { value?: string; ok?: string; note?: string; ic?: string; type?: string } = {}): Promise<string | null> {
  const v = await modal({ title, icon: opts.ic, note: opts.note, ok: opts.ok ?? 'OK', field: { label, value: opts.value, type: opts.type } });
  return typeof v === 'string' ? v : null;
}

/** Bij een andere band aansluiten: a code or link (the chip's menu, and Vandaag without a band). */
export async function joinWithCode() {
  const v = await askDialog('Bij een andere band aansluiten', 'Uitnodigingscode of -link', { ic: 'link', ok: 'Verder',
    note: 'Je blijft lid van je huidige band(s). Vraag een bandlid van de andere band om een uitnodiging (Band → Leden).' });
  if (!v) return;
  const p = codePath(v);
  if (!p || !p.startsWith('/i/')) { toast('Dat is geen uitnodiging. Gebruik bij een code ook de bandnaam.', 6000, 'shake'); return }
  location.assign(p);
}

export async function newBand() {
  const name = await askDialog(t('bandStart.title'), t('bandStart.name'), { ic: 'plus', ok: t('bandStart.create'),
    note: t('bandStart.note', { name: esc(app.me?.name ?? '') }) });
  if (!name) return;
  const r = await api<{ slug: string }>('POST', '/api/bands', { name });
  if (!r.ok) { toast(refusedText(r.j) ?? 'Band beginnen lukte niet.', 8000, 'shake'); return }
  sessionStorage.setItem('akkoord.hello', `Welkom in ${name}! Nodig je bandleden uit onder Leden.`);
  sessionStorage.setItem('akkoord.joined', '1');
  switchTo(r.j.slug, '/band/leden');
}

/** Niet meer volgen (aanhang) or Verzoek intrekken (waiting): out of this band
 *  only, after a confirmation. With no band left, the devices are signed out. */
export async function leaveCurrent() {
  const name = app.me?.workspace.name ?? 'deze band', waiting = tier() === 'wacht';
  const others = otherBands().length;
  const ok = await modal(waiting
    ? { title: t('wait.withdrawAsk', { band: name }), icon: 'x', note: t('wait.withdrawNote'), ok: t('wait.withdraw') }
    : { title: `${name} niet meer volgen?`, icon: 'leave', ok: 'Niet meer volgen',
      note: `Je ziet dan niets meer van ${esc(name)}: geen optredens, kanaal of opnames. ${others ? 'Je andere bands blijven zoals ze zijn.' : 'Je zit verder in geen band. Je blijft ingelogd en houdt Ik: je account, instellingen en gegevens.'} Terugkomen kan met een nieuwe uitnodiging of via de bandpagina.` });
  if (!ok) return;
  const r = await api<{ bandless: boolean }>('POST', '/api/band/leave');
  if (!r.ok) { toast(r.status === 409 ? 'Uit de band gaan doe je met Overdracht (Band → Leden).' : 'Dat lukte niet. Probeer het zo opnieuw.', 6000, 'shake'); return }
  const slug = band();
  if (localStorage.getItem('akkoord.band') === slug) localStorage.removeItem('akkoord.band');
  clearOffline(slug); dropDrafts(slug); dropBandCollecties(slug);
  sessionStorage.setItem('akkoord.hello', waiting ? t('wait.withdrawn') : `Je volgt ${name} niet meer.`);
  location.replace('/liedjes'); // bare: the server picks a band of mine, or the empty home
}

/** This tab's band is not mine (any more): wipe what this device kept of it, go to another. */
export function bandGone(slug: string) {
  if (localStorage.getItem('akkoord.band') === slug) localStorage.removeItem('akkoord.band');
  clearOffline(slug);
  dropDrafts(slug);
  dropBandCollecties(slug);
  sessionStorage.setItem('akkoord.hello', 'Je bent geen lid (meer) van die band. Wat dit apparaat ervan bewaarde is gewist.');
  location.replace('/liedjes'); // bare: the server picks a band of mine (or none)
}

/** Shows a message left by the page before a band switch. */
export function hello() {
  const m = sessionStorage.getItem('akkoord.hello');
  if (m) { sessionStorage.removeItem('akkoord.hello'); toast(m, 7000, 'nod') }
  // Just joined or started a band: ask once for a second way in (secondway.ts).
  if (sessionStorage.getItem('akkoord.joined') && app.me) { sessionStorage.removeItem('akkoord.joined'); void afterJoin() }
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
const autoEffect = (e: MyEvent) => e.state === 'optie' || e.state === 'bevestigd' ? (e.kind === 'optreden' && e.state === 'bevestigd' ? 'kan niet' : 'misschien') : '';
const parts = (): Record<string, string> => ({ ochtend: t('agenda.morning'), middag: t('agenda.afternoon'), avond: t('agenda.evening'), dag: t('agenda.allDay') });
const states = (): Record<string, string> => ({ voorstel: t('agenda.proposal'), optie: t('agenda.option'), bevestigd: t('agenda.confirmed'), geschrapt: t('agenda.cancelled') });
const effects = (): Record<string, string> => ({ 'kan niet': t('agenda.fxNo'), misschien: t('agenda.fxMaybe') });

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
    <details id="agFeed" class="agFeed"><summary>${icon('calendar')} Abonneren in je agenda-app</summary><div id="agFeedB" class="small">${t('common.loading')}</div></details><div id="agBody" class="small">${t('common.loading')}</div>`;
  void agendaQuestions(root.querySelector<HTMLElement>('#agOpen')!, iso(from));
  feedPanel(root.querySelector<HTMLDetailsElement>('#agFeed')!);
  const r = await api<MyEvent[]>('GET', `/api/me/agenda?from=${iso(from)}&to=${iso(to)}`);
  const body = root.querySelector('#agBody')!;
  if (!r.ok) { body.textContent = t('agenda.loadFailed'); return }
  if (!r.j.length) { body.textContent = t('agenda.nothing'); return }
  const PARTS = parts(), STATE = states(), FX = effects();
  // A clash: something of another band on the same day part. A cancelled
  // event never clashes; a proposal clashes softly (nothing is held yet).
  const busy = new Map<string, Set<string>>();
  for (const e of r.j) if (e.state !== 'geschrapt') { const k = e.day + e.part; (busy.get(k) ?? busy.set(k, new Set()).get(k)!).add(bookingKey(e)) }
  const othersOf = (e: MyEvent) => [...(busy.get(e.day + e.part) ?? [])].filter(s => s !== bookingKey(e));
  const clashOf = (e: MyEvent) => e.state !== 'geschrapt' && othersOf(e).length > 0;
  const clashBands = (e: MyEvent) => { const o = othersOf(e); return r.j.filter(x => o.includes(bookingKey(x)) && x.day === e.day && x.part === e.part && x.state !== 'geschrapt').map(x => x.band).filter((v, i, a) => a.indexOf(v) === i).join(', ') };
  const item = (e: MyEvent) => {
    const clash = clashOf(e);
    const day = new Date(e.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
    const fx = e.source ? '' : autoEffect(e), st = e.state ?? 'bevestigd';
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
  const weekName = (w: string) => w === thisWeek ? t('agenda.thisWeek') : w === nextWeek ? t('agenda.nextWeek')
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
  const view = () => matchMedia('(min-width:1100px)').matches && localStorage.getItem('akkoord.agendaView') === 'week' ? 'week' : 'list';
  const draw = () => {
    const v = view();
    root.querySelector('#agWeeks')!.innerHTML = [...weeks].map(([w, es]) => {
      const n = es.filter(clashOf).length;
      return `<section class="agWeek"><h3 class="agwh">${esc(weekName(w))} <span class="small">${tn('agenda.count', es.length)}${n ? ` · <span class="agwclash">${icon('warn')} ${tn('agenda.clashes', n)}</span>` : ''}</span></h3>
        ${v === 'week' ? lanes(w, es) : `<ul class="agList">${es.map(item).join('')}</ul>`}</section>`;
    }).join('');
    root.querySelectorAll<HTMLButtonElement>('[data-agview]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.agview === v)));
  };
  body.outerHTML = `<div class="row agViews" role="group" aria-label="${esc(t('agenda.view'))}"><button class="sm" data-agview="list">${icon('list')} ${t('agenda.asList')}</button><button class="sm" data-agview="week">${icon('calendar')} ${t('agenda.asWeek')}</button></div><div id="agWeeks"></div>`;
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
    b.innerHTML = `<p>Met deze geheime link zet je de afspraken van al je bands in je eigen agenda-app: per band wat je daar mag zien (als aanhang alleen bevestigde optredens, nooit voorstellen), plus de scene-afspraken waar je bij bent en je invalbeurten. Wie de link heeft, ziet die afspraken (geen liedteksten).</p>
      ${url ? `<textarea class="code" readonly id="agFeedUrl" aria-label="Agenda-link">${esc(url)}</textarea>
        <div class="row"><button class="pri" data-af="copy">${icon('copy')} Kopiëren</button><a href="webcal://${esc(location.host + path)}">Openen in agenda-app</a></div>
        <p>Bewaar hem nu: we tonen hem maar één keer. Kwijt? Maak een nieuwe; de oude stopt dan.</p>`
        : on ? `<p>${icon('check')} Er is een actieve agenda-link.</p>` : `<p>Er is nog geen agenda-link.</p>`}
      <div class="row"><button data-af="new"${on ? '' : ' class="pri"'}>${on ? 'Nieuwe link maken' : 'Link maken'}</button>${on ? `<button data-af="revoke" data-tip="Elke agenda die deze link gebruikt, krijgt niets meer">Intrekken</button>` : ''}</div>`;
  };
  d.addEventListener('toggle', async () => {
    if (!d.open || d.dataset.loaded) return;
    const r = await api<{ on: boolean }>('GET', '/api/me/agenda/feed');
    if (!r.ok) { b.textContent = 'Laden lukte niet.'; return }
    d.dataset.loaded = '1'; on = r.j.on; draw();
  });
  b.onclick = async e => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-af]');
    if (!el) return;
    const make = async () => {
      const r = await api<{ url: string }>('POST', '/api/me/agenda/feed');
      if (!r.ok) { toast('Link maken lukte niet.', 5000, 'shake'); return }
      on = true; url = r.j.url; draw();
    };
    if (el.dataset.af === 'copy') toast((await copy(url)) ? 'Gekopieerd.' : 'Kopiëren lukte niet; selecteer de link.');
    if (el.dataset.af === 'new') { if (on && !url) arm(el, 'Oude link stopt. Zeker?', make); else make() }
    if (el.dataset.af === 'revoke') arm(el, 'Echt intrekken?', async () => {
      const r = await api('DELETE', '/api/me/agenda/feed');
      if (r.ok) { on = false; url = ''; draw(); toast('Agenda-link ingetrokken.') } else toast('Intrekken lukte niet.');
    });
  };
}

// ---------- Ik → Account: link two accounts ----------
export const linkHtml = () => `<p class="small" id="linkHead">Twee accounts die allebei van jou zijn (bijvoorbeeld omdat je met een ander apparaat bij een tweede band kwam)? Koppel ze: daarna log je één keer in en zie je al je bands. In een band waar je twee keer lid bent, worden de twee leden één. Alles van beide accounts blijft: je Muzikantkaart, opnames, berichten, gesprekken en instellingen.</p>
  <div class="row"><button data-b="linkMake">${icon('key')} Koppelcode maken</button><button data-b="linkUse" data-tip="Een koppelcode, of de 12 woorden van het andere account">${icon('link')} Code invullen</button></div>
  <div id="linkMsg" class="msgbox" role="status" hidden></div>`;

export async function linkClick(a: string) {
  const msg = $('linkMsg');
  if (a === 'linkMake') {
    const r = await api<{ code: string }>('POST', '/api/account/link-code');
    if (!r.ok) { toast('Koppelcode maken lukte niet.'); return }
    msg.hidden = false;
    msg.innerHTML = `<p>Vul deze code binnen 5 minuten in op een apparaat dat met je <b>andere</b> account is ingelogd (Ik → Instellingen → Account → Accounts koppelen). Dit account gaat daarin op.</p><p><code class="plate">${esc(r.j.code)}</code></p>`;
    return;
  }
  const v = await askDialog('Accounts koppelen', 'Koppelcode, of de 12 woorden van het andere account', { ic: 'link', ok: 'Koppelen',
    note: 'Het andere account gaat op in dit account: zijn bands, persoonlijke collecties en apparaten komen hierbij.' });
  if (!v) return;
  const words = v.trim().split(/[\s-]+/).length >= 12;
  const r = await api<{ bands: MyBand[]; merged: number }>('POST', '/api/account/link', words ? { phrase: v } : { code: v });
  if (!r.ok) { toast(r.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : r.status === 400 ? 'Dat is dit account zelf.' : 'Code onbekend of verlopen.', 6000, 'shake'); return }
  if (app.me) app.me.bands = r.j.bands;
  drawChip();
  msg.hidden = false;
  msg.textContent = `Gekoppeld. Je bands: ${r.j.bands.map(b => b.name).join(', ')}.${r.j.merged ? ` ${r.j.merged} dubbel lid samengevoegd.` : ''}`;
  mascot('nod');
}

// ---------- songs: copy to another band of mine ----------
const RIGHTS = 'rightsSeen';
/** Shows the rights notice once per account (kept in the account's settings). */
async function rightsOnce(): Promise<boolean> {
  if ((account as any)[RIGHTS]) return true;
  const ok = await modal({ title: 'Liedjes delen tussen bands', icon: 'warn', ok: 'Begrepen',
    note: 'Een kopie gaat met tekst en akkoorden naar de andere band. Akkoord weet niet van wie een liedje is: <b>je bent zelf verantwoordelijk voor de rechten</b> op wat je deelt.' }) === true;
  if (ok) setSetting(RIGHTS as any, true as any);
  return ok;
}
export { rightsOnce };

/** Menu items "Kopie naar <band>" for a band song. */
export function copyItems(songId: number): CtxItem[] {
  return copyTargets().map(b => ({ label: `Kopie naar ${b.name}`, icon: 'copy', hint: 'Een eigen kopie met eigen geschiedenis', run: () => copySong(songId, b) }));
}
/** "Kopie naar ▸ <band>" for a song's context menu (a submenu), or nothing with one band. */
export function copyMenu(songId: number): CtxItem[] {
  const o = copyTargets();
  return o.length ? [{ label: 'Kopie naar', icon: 'copy', sub: [{ label: 'Een eigen kopie voor' }, ...o.map(b => ({ label: b.name, lead: mark(b, 20), run: () => copySong(songId, b) }))] }] : [];
}
async function copySong(id: number, to: MyBand) {
  if (!(await rightsOnce())) return;
  const r = await api<{ song: { id: number }; slug: string }>('POST', `/api/songs/${id}/copy`, { to: to.slug });
  if (!r.ok) { toast('Kopiëren lukte niet.', 5000, 'shake'); return }
  toast(`Gekopieerd naar ${to.name}.`, 5000, 'nod');
}

/** "Gekopieerd uit X, 3 dec 2026" (at: unix seconds; display only, never a link to the original). */
export function originLine(origin?: string, at?: number) {
  if (!origin) return '';
  const d = at ? ', ' + new Date(at * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return `<div class="origin">${icon('copy')} Gekopieerd uit ${esc(origin)}${d}</div>`;
}
