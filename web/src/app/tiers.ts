// Tiers in the client (docs/UX.md §4i). The server decides what each tier
// may see (internal/server/tiers.go). What a lid and an invaller may do is
// one table, the server's tierRules (internal/server/tierrules.go; DESIGN
// §10.2 "Lid and invaller"): /api/me sends the member's rules as `may`, and
// every control asks may(rule) (core.ts, re-exported here):
//   - muziek (lid, invaller): full musical access;
//   - oefenruimte (lid, invaller): booking a slot in the shared rehearsal room;
//   - bandnaam, bandagenda, beheer (lid): the band name and logo, the band's
//     calendar feed, and all other band management.
// Beyond that this module only shapes the shell:
//   - body[data-tier] slims the rail (CSS in app.html): aanhang gets
//     Overleg, Scene (its agenda), Agenda, Opnames and Ik; someone waiting only Ik;
//   - Agenda (/agenda): aanhang's list of gigs with the setlist's titles;
//   - the waiting screen for a member whose invite still needs a second lid;
//   - an oud-lid gets their farewell page (/afscheid, lineup.ts), Ik and
//     their home without a band: Scene → Prikbord and Muzikanten, and
//     Overleg → Gesprekken (the server's homeRoutes);
//   - someone in no band at all (geen) keeps Ik and Overleg → Gesprekken
//     (the server's gesprekRoutes), and the no-band start page (Vandaag,
//     today.ts) for anything else; ever let in (me.home), the whole home as
//     an oud-lid has it: Scene → Prikbord and Muzikanten, the pleinen open
//     to everyone, Ik → Muzikantkaart (body[data-home]);
//   - Vandaag, the start page, is in every rail but the waiting one;
//   - on a phone the rail is the bottom bar, arranged around the band's loop
//     (CSS in app.html, U85): lid and invaller Vandaag, Liedjes, Scene or
//     Oefenen (body[data-bar3], SC16), Agenda (/agenda, the Planner and
//     Setlijsten as one place) and Overleg, with Meer for Terugluisteren
//     (Opnames, Sessies), the other of Scene and Oefenen, and Band; aanhang
//     Vandaag, Agenda, Opnames, Overleg and Scene, without Meer. The third
//     slot is the account's choice (settings.bar3, under Meer "… in de balk
//     zetten" or Ik → Instellingen), by default Scene, and Oefenen for an
//     invaller. Ik is the avatar, Grepen is reached from the song and from
//     Oefenen. Meer gets a dot when a tab inside it has a badge, and an
//     invaller's Oefenen counts the leerlijst songs to go (a dot on Meer when
//     Oefenen sits there);
//   - a badge counts only what needs you (open answers in the planner),
//     never changes since your last visit;
//   - when my tier changes (live), the page reloads into the new shape.
import { $, api, app, esc, on, tier, bar3, type Me, type Tier } from './core.ts';
export { may, type TierRule } from './core.ts';
import { icon } from './icons.ts';
import { askLine } from './askline.ts';
import { onLive } from './live.ts';
import { t, locale } from './i18n.ts';

const AS: Partial<Record<Tier, string>> = { lid: 'invite.asLid', invaller: 'invite.asInvaller', aanhang: 'invite.asAanhang' };
const HINT: Partial<Record<Tier, string>> = { lid: 'tier.lid', invaller: 'tier.invaller', aanhang: 'tier.aanhang' };
import { crewButton } from './crew.ts';
import { leaveCurrent } from './bands.ts';

interface Gig { id: number; state: string; kind?: string; day: string; part: string; start: string; place: string; setlist?: number; setlist_name?: string; setlist_titles?: string[] }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const longDay = (s: string) => new Date(s + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** Views aanhang may open; anything else goes to Overleg (a planner link to Agenda). */
export function tierView<V extends string>(v: V): V | 'overleg' | 'agenda' | 'wacht' | 'afscheid' {
  if (!app.me || v === 'beheer' || v === 'aanvragen' || v === 'aanhang' || v === 'over' || v === 'avond' || v === 'bemiddeling') return v; // the account's, not the band's (the server checks)
  const t = tier();
  // geen: the no-band start page (Vandaag), Ik and their own Gesprekken; ever let in, also Scene (the home, UX §4q3).
  if (t === 'geen') return v === 'ik' || v === 'overleg' || v === 'vandaag' || (v === 'scene' && !!app.me.home) ? v : 'vandaag' as V;
  if (t === 'wacht') return v === 'ik' ? v : 'wacht';
  if (t === 'oud-lid') return v === 'ik' || v === 'scene' || v === 'overleg' || v === 'vandaag' ? v : 'afscheid';
  if (t === 'aanhang') {
    if (v === 'planner' || v === 'repetitie') return 'agenda';
    return ['vandaag', 'overleg', 'scene', 'opnames', 'agenda', 'ik'].includes(v) ? v : 'overleg';
  }
  return v;
}

function gigHTML(g: Gig, past: boolean) {
  const titles = g.setlist_titles ?? [];
  return `<li class="gig${past ? ' past' : ''}" data-gig="${g.id}"><h3>${esc(g.place || t('agenda.gig'))}</h3>
    <span class="small">${esc(longDay(g.day))} · ${esc(g.start || t(g.part === 'middag' ? 'agenda.afternoon' : 'agenda.evening'))}</span>
    ${crewButton(g)}
    ${titles.length ? `<div class="small">${g.setlist_name ? t('agenda.setlistNamed', { name: esc(g.setlist_name) }) : t('agenda.setlist')}:</div><ol>${titles.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`
      : g.setlist_name ? `<div class="small">${t('agenda.setlistNamed', { name: esc(g.setlist_name) })}</div>` : ''}</li>`;
}

const PART_ORDER: Record<string, number> = { ochtend: 0, middag: 1, avond: 2 };
const ANSWERS: [string, string][] = [['kan', 'agenda.can'], ['misschien', 'agenda.maybe'], ['niet', 'agenda.cannot']];
const answerWord = (a: string) => t(ANSWERS.find(x => x[0] === a)?.[1] ?? 'agenda.maybe').toLowerCase();

/** Agenda as one place for a lid or invaller (U85): Komend, Maand (the
 *  Planner) and Setlijsten. The views keep their own URLs; this strip
 *  switches between them on a phone and on /agenda. */
export function agendaTabs(active: 'komend' | 'maand' | 'sets') {
  const tab = (k: typeof active, href: string, label: string) => `<a href="${href}" data-agseg="${k}" role="tab" aria-selected="${k === active}"${k === active ? ' aria-current="page"' : ''}>${esc(label)}</a>`;
  return `<nav class="agseg" role="tablist" aria-label="${esc(t('rail.agenda'))}">${tab('komend', '/agenda', t('agenda.upcoming'))}${tab('maand', '/planner', t('agenda.month'))}${tab('sets', '/setlijsten', t('rail.setlijsten'))}</nav>`;
}

interface BandPlan { events?: Gig[]; availability?: { member: number; day: string; part: string; answer: string }[] }
/** What asks, in words, for the line's tip: "Repetitie (voorstel), avond". */
const askWhat = (a: OpenAsk) => `${a.kind === 'optreden' ? t('agenda.gig') : t('agenda.rehearsal')}${a.state !== 'bevestigd' ? ` (${t(a.state === 'optie' ? 'agenda.option' : 'agenda.proposal').toLowerCase()})` : ''}, ${a.part}`;
/** Agenda's first screen for a lid or invaller: what is next and its set.
 *  Each rehearsal and gig in the coming months with its setlist. Kom je? is
 *  answered on the day sheet only (UX §4ad): a row that needs your answer
 *  says so and opens the day, and one line on top ("Nog jouw antwoord: do
 *  24, za 26", the same as in Maand) lists those days, one tap each. */
async function showBandAgenda() {
  const box = $('agWrap');
  if (!box.querySelector('#agList')) box.innerHTML = `${agendaTabs('komend')}<p class="small">${t('common.loading')}</p>`;
  const now = new Date(), to = new Date(now);
  to.setDate(to.getDate() + 120);
  const today = iso(now), target = Number(new URLSearchParams(location.search).get('event'));
  const [r, open] = await Promise.all([api<BandPlan>('GET', `/api/planner?from=${today}&to=${iso(to)}`), askBadge()]);
  if (!$('vAgenda').classList.contains('active')) return;
  if (!r.ok) { box.innerHTML = `${agendaTabs('komend')}<p class="small">${t('agenda.unavailable')}</p>`; return }
  const me = app.me?.id ?? 0;
  const mine = new Map((r.j.availability ?? []).filter(a => a.member === me).map(a => [a.day + ' ' + a.part, a.answer]));
  const asking = new Set(open.map(a => a.day + ' ' + a.part));
  const evs = (r.j.events ?? []).filter(e => e.state !== 'geschrapt' && e.day >= today)
    .sort((a, b) => a.day.localeCompare(b.day) || (PART_ORDER[a.part] ?? 1) - (PART_ORDER[b.part] ?? 1) || (a.start || '').localeCompare(b.start || ''));
  // One entry per day for the line, the first part that asks opens.
  const days = [...new Map(open.map(a => [a.day, a])).values()];
  const line = askLine(days.map(a => ({ day: a.day, what: open.filter(x => x.day === a.day).map(askWhat).join('; '), href: `/planner/${a.day.slice(0, 7)}?event=${a.event}` })), { head: t('agenda.asksHead'), more: n => t('agenda.asksMore', { n }), locale: locale() });
  const row = (e: Gig) => {
    const kind = e.kind === 'optreden' ? t('agenda.gig') : t('agenda.rehearsal');
    const state = e.state !== 'bevestigd' ? ` · ${t(e.state === 'optie' ? 'agenda.option' : 'agenda.proposal')}` : '';
    const when = `${longDay(e.day)} · ${e.start || t(e.part === 'middag' ? 'agenda.afternoon' : e.part === 'ochtend' ? 'agenda.morning' : 'agenda.evening')}${state}`;
    const ans = mine.get(e.day + ' ' + e.part);
    const set = e.setlist ? `<a class="agset" href="/setlijsten/${e.setlist}" data-setlist="${e.setlist}">${icon('list')}<span>${esc(e.setlist_name ? t('agenda.setlistNamed', { name: e.setlist_name }) : t('agenda.setlist'))}</span></a>`
      : e.kind === 'optreden' ? `<span class="small agnoset">${t('agenda.noSet')}</span>` : '';
    const you = ans ? `<span class="small agmine">${t('agenda.youAnswered', { answer: answerWord(ans) })}</span>`
      : asking.has(e.day + ' ' + e.part) ? `<span class="small agopen">${icon('open')} ${t('agenda.yourAnswer')}</span>` : '';
    return `<li class="gig agrow${e.kind === 'optreden' ? ' aggig' : ''}" data-gig="${e.id}"><a class="agwhen" href="/planner/${e.day.slice(0, 7)}?event=${e.id}"><h3>${esc(kind)}${e.place ? ' · ' + esc(e.place) : ''}</h3><span class="small">${esc(when)}</span>${you}</a>${set}</li>`;
  };
  box.innerHTML = `${agendaTabs('komend')}
    <h2 id="agTitle">${t('agenda.nextTitle')}</h2>
    ${line ? `<nav class="plask" id="agAsks" aria-label="${esc(t('agenda.asksLabel'))}">${icon('open')} ${line}</nav>` : ''}
    ${evs.length ? `<ul class="gigs" id="agList">${evs.slice(0, 24).map(row).join('')}</ul>` : `<p id="agNone">${t('agenda.nothing')} <a href="/planner">${t('agenda.planInMonth')}</a></p>`}`;
  if (target > 0) {
    const selected = box.querySelector<HTMLElement>(`[data-gig="${target}"]`);
    if (selected) { selected.tabIndex = -1; selected.focus({ preventScroll: true }); selected.scrollIntoView({ block: 'center' }) }
  }
}

/** Agenda: for aanhang the band's gigs, upcoming first; for a lid or invaller the band's agenda. */
export async function showAgenda() {
  document.title = t('rail.agenda') + ' · Akkoord';
  if (tier() !== 'aanhang') return showBandAgenda();
  const box = $('agWrap');
  if (!box.innerHTML) box.innerHTML = `<p class="small">${t('common.loading')}</p>`;
  const now = new Date(), from = new Date(now), to = new Date(now);
  from.setDate(from.getDate() - 30); to.setDate(to.getDate() + 365); // within the planner's 400 days
  const query = new URLSearchParams(location.search);
  const target = Number(query.get('event')), day = query.get('dag') || '';
  if (target > 0 && /^\d{4}-\d{2}-\d{2}$/.test(day) && (day < iso(from) || day > iso(to))) {
    const when = new Date(day+'T12:00');
    if (Number.isFinite(when.getTime())) { from.setTime(+when); to.setTime(+when); from.setDate(from.getDate()-30); to.setDate(to.getDate()+90) }
  }
  const r = await api<{ events: Gig[] }>('GET', `/api/planner?from=${iso(from)}&to=${iso(to)}&seen=1`);
  if (!r.ok) { box.innerHTML = `<p class="small">${t('agenda.unavailable')}</p>`; return }
  const today = iso(now), gigs = r.j.events ?? [];
  const next = gigs.filter(g => g.day >= today).sort((a, b) => a.day.localeCompare(b.day));
  const past = gigs.filter(g => g.day < today).sort((a, b) => b.day.localeCompare(a.day));
  box.innerHTML = `<h2>${t('agenda.gigsOf', { band: esc(app.me?.workspace.name ?? t('wait.theBand')) })}</h2>
    <p class="small">${t('agenda.aanhangIntro')}</p>
    ${next.length ? `<ul class="gigs" id="gigsNext">${next.map(g => gigHTML(g, false)).join('')}</ul>` : `<p id="gigsNone">${t('agenda.noGigs')}</p>`}
    ${past.length ? `<h3>${t('agenda.earlier')}</h3><ul class="gigs">${past.map(g => gigHTML(g, true)).join('')}</ul>` : ''}`;
  if (target > 0) {
    const selected = box.querySelector<HTMLElement>(`[data-gig="${target}"]`);
    if (selected) { selected.tabIndex = -1; selected.focus({preventScroll:true}); selected.scrollIntoView({block:'center'}) }
  }
}

/** The waiting screen: in the band, but a second lid has not approved yet. */
export async function showWait() {
  document.title = t('wait.docTitle');
  if (tier() === 'geen') { // signed in, in no band: Ik, and how to get back
    $('waitWrap').innerHTML = `<akkoord-mascot follow></akkoord-mascot>
      <h2 id="waitTitle" data-none>${t('wait.noneTitle')}</h2>
      <p>${t('wait.noneBody')}</p>
      <p class="small" id="waitBack">${t('wait.noneBack')}</p>
      <p><a class="btn pri" href="/ik" id="waitIk">Ik</a></p>`;
    return;
  }
  const r = await api<{ tier: Tier; asker?: string; via?: string }[]>('GET', '/api/approvals');
  const q = r.ok ? r.j[0] : undefined;
  const band = esc(app.me?.workspace.name ?? t('wait.theBand'));
  $('waitWrap').innerHTML = `<akkoord-mascot follow></akkoord-mascot>
    <h2 id="waitTitle">${t('wait.title')}</h2>
    <p>${q?.via === 'page' ? t('wait.bodyAsked', { band }) : t('wait.body', { band, as: q ? t(AS[q.tier] ?? 'invite.asLid') : '', by: q?.asker ? t('wait.by', { name: esc(q.asker) }) : '' })}</p>
    ${q && HINT[q.tier] ? `<p class="small">${esc(t(HINT[q.tier]!))}</p>` : ''}
    <p class="small">${t('wait.leave')}</p>
    <p><button type="button" id="waitWithdraw">${t('wait.withdraw')}</button></p>`;
  $('waitWithdraw').onclick = () => leaveCurrent();
}

/** One day part that needs my answer (store.OpenAsk, the server's one rule). */
export interface OpenAsk { event: number; day: string; part: string; kind: string; state: string; start?: string }
let asks: OpenAsk[] = [];
/** The day parts that need my answer, as the last askBadge read them. */
export const openAsks = () => asks;
/** The bar badge (Planner in the rail, Agenda on a phone): the day parts in
 *  the coming 30 days that still need my answer. Only what needs you counts,
 *  never changes since a visit; aanhang are never asked. Keeps the list for
 *  Komend's line and the day sheet's Volgende. */
export async function askBadge(): Promise<OpenAsk[]> {
  const set = (n: number) => { for (const id of ['planBadge', 'gigBadge']) { const b = $(id); b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n) } };
  if (!app.me || !['lid', 'invaller'].includes(tier())) { set(0); asks = []; return asks }
  const r = await api<{ count: number; asks?: OpenAsk[] }>('GET', `/api/planner/open?today=${iso(new Date())}`, undefined, true);
  if (r.ok) { set(r.j.count); asks = r.j.asks ?? [] }
  return asks;
}

/** The Oefenen tab of anyone with a leerlijst (an invaller, a new lid): its
 *  songs still to tick off in the one list (shown on a phone only). Oefenen
 *  keeps it current while ticking. */
async function learnBadge() {
  const b = $('learnBadge');
  if (!['lid', 'invaller'].includes(tier())) { b.hidden = true; return }
  const r = await api<{ items?: { done: boolean }[] }>('GET', '/api/leerlijst', undefined, true);
  const n = r.ok ? (r.j.items ?? []).filter(i => !i.done).length : 0;
  b.hidden = !n; b.textContent = String(n);
}

/** Tabs never listed under Meer: Ik is the avatar, and the Planner and
 *  Setlijsten are Agenda. (Grepen has no tab: a tool reached from the song
 *  and Oefenen.) */
const NOT_IN_MORE = ['ik', 'planner', 'setlijsten', 'agenda'];
/** The tabs the phone bar folds into Meer, only those the tier opens (an
 *  aanhang's Liedjes or a lid's Sessies on another tier are no tab of theirs). */
export function moreTabs() {
  const t = document.body.dataset.tier ?? '', full = ['lid', 'invaller'].includes(t);
  // Signed out, the bar is the old one: Meer keeps Ik (Ik → Instellingen for this device).
  const skip = full || t === 'aanhang' ? NOT_IN_MORE : ['agenda'];
  return [...document.querySelectorAll<HTMLAnchorElement>('nav.rail a[data-nav]')].filter(a => {
    const n = a.dataset.nav!;
    return !a.offsetWidth && !a.hidden && !skip.includes(n) && tierView(n) === n && (n !== 'sessies' || full) && (n !== 'vandaag' || !!app.me);
  });
}

/** Meer on a phone: a dot when a tab folded into it has something new (a
 * badge, or Overleg's unread dot). Watches the rail, so every badge counts. */
function moreDot() {
  const nav = document.querySelector<HTMLElement>('nav.rail')!, more = $('railMore');
  const draw = () => {
    const on = moreTabs().some(a => a.classList.contains('tkunread') || !!a.querySelector('span[id]:not([hidden])'));
    if (more.classList.contains('unread') !== on) more.classList.toggle('unread', on);
  };
  new MutationObserver(draw).observe(nav, { subtree: true, attributes: true, attributeFilter: ['hidden', 'class'], childList: true });
  matchMedia('(max-width:700px)').addEventListener('change', draw);
  on('me', () => requestAnimationFrame(draw));
  // The third slot moved (SC16): Meer's dot, and Meer lit when the page's own tab went in or out.
  on('settings', () => requestAnimationFrame(() => { draw(); more.classList.toggle('on', moreTabs().some(a => a.classList.contains('on'))) }));
}

/** My tier may have changed (a lid changed it, or approved me): reload into the new shape. */
async function recheck() {
  const was = app.me?.tier;
  if (!app.me) return;
  const r = await api<Me>('GET', '/api/me', undefined, true);
  if (r.ok && r.j.tier !== was && r.j.id === app.me?.id) location.reload();
}

export function initTiers() {
  on('me', () => {
    document.body.dataset.tier = app.me ? tier() : '';
    document.body.toggleAttribute('data-home', !!app.me?.home);
    document.body.dataset.bar3 = bar3();
    learnBadge();
  });
  on('settings', () => { if (document.body.dataset.bar3 !== bar3()) document.body.dataset.bar3 = bar3() });
  moreDot();
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'members' || e.topic === 'bands') { recheck(); learnBadge() }
    if (e.topic === 'planner') {
      if ($('vAgenda').classList.contains('active')) showAgenda();
    }
  });
  // Someone waiting has no member list to watch: look now and then as well.
  setInterval(() => { if (!document.hidden && tier() === 'wacht') recheck() }, 10000);
  // A hidden tab may miss the live event (the stream rests): look on return.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck() });
}
