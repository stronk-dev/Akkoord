// Tiers in the client (docs/UX.md §4i). The server decides what each tier
// may see (internal/server/tiers.go); this module only shapes the shell:
//   - body[data-tier] slims the rail (CSS in app.html): aanhang gets
//     Overleg, Scene (its agenda), Agenda, Opnames and Ik; someone waiting only Ik;
//   - Agenda (/agenda): aanhang's list of gigs with the setlist's titles;
//   - the waiting screen for a member whose invite still needs a second lid;
//   - an oud-lid gets their farewell page (/afscheid, lineup.ts), Ik and
//     their home without a band: Scene → Prikbord and Muzikanten, and
//     Overleg → Gesprekken (the server's homeRoutes);
//   - someone in no band at all (geen) keeps Ik and Overleg → Gesprekken
//     (the server's gesprekRoutes), and the no-band start page (Vandaag,
//     today.ts) for anything else;
//   - Vandaag, the start page, is in every rail but the waiting one;
//   - on a phone the rail is the bottom bar: four tabs per tier, the rest in
//     Meer (CSS in app.html, U50); Meer gets a dot when a folded tab has a
//     badge, and an invaller's Oefenen counts the leerlijst songs to go;
//   - when my tier changes (live), the page reloads into the new shape.
import { $, api, app, esc, on, tier, type Me, type Tier } from './core.ts';
import { onLive } from './live.ts';
import { t, locale } from './i18n.ts';

const AS: Partial<Record<Tier, string>> = { lid: 'invite.asLid', invaller: 'invite.asInvaller', aanhang: 'invite.asAanhang' };
const HINT: Partial<Record<Tier, string>> = { lid: 'tier.lid', invaller: 'tier.invaller', aanhang: 'tier.aanhang' };
import { crewButton } from './crew.ts';
import { leaveCurrent } from './bands.ts';

interface Gig { id: number; state: string; day: string; part: string; start: string; place: string; setlist_name?: string; setlist_titles?: string[] }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const longDay = (s: string) => new Date(s + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** Views aanhang may open; anything else goes to Overleg (a planner link to Agenda). */
export function tierView<V extends string>(v: V): V | 'overleg' | 'agenda' | 'wacht' | 'afscheid' {
  if (!app.me || v === 'beheer' || v === 'aanvragen' || v === 'aanhang' || v === 'over' || v === 'avond' || v === 'bemiddeling') return v; // the account's, not the band's (the server checks)
  const t = tier();
  // geen: the no-band start page (Vandaag), Ik and their own Gesprekken.
  if (t === 'geen') return v === 'ik' || v === 'overleg' || v === 'vandaag' ? v : 'vandaag' as V;
  if (t === 'wacht') return v === 'ik' ? v : 'wacht';
  if (t === 'oud-lid') return v === 'ik' || v === 'scene' || v === 'overleg' || v === 'vandaag' ? v : 'afscheid';
  if (t === 'aanhang') {
    if (v === 'planner' || v === 'repetitie') return 'agenda';
    return ['vandaag', 'overleg', 'scene', 'opnames', 'agenda', 'ik'].includes(v) ? v : 'overleg';
  }
  return v === 'agenda' ? 'planner' as V : v;
}

function gigHTML(g: Gig, past: boolean) {
  const titles = g.setlist_titles ?? [];
  return `<li class="gig${past ? ' past' : ''}" data-gig="${g.id}"><h3>${esc(g.place || t('agenda.gig'))}</h3>
    <span class="small">${esc(longDay(g.day))} · ${esc(g.start || t(g.part === 'middag' ? 'agenda.afternoon' : 'agenda.evening'))}</span>
    ${crewButton(g)}
    ${titles.length ? `<div class="small">${g.setlist_name ? t('agenda.setlistNamed', { name: esc(g.setlist_name) }) : t('agenda.setlist')}:</div><ol>${titles.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`
      : g.setlist_name ? `<div class="small">${t('agenda.setlistNamed', { name: esc(g.setlist_name) })}</div>` : ''}</li>`;
}

/** Agenda for aanhang: the band's gigs, upcoming first. */
export async function showAgenda() {
  document.title = t('rail.agenda') + ' · Akkoord';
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
  $('gigBadge').hidden = true;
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

async function gigBadge() {
  if (tier() !== 'aanhang' || $('vAgenda').classList.contains('active')) return;
  const r = await api<{ count: number }>('GET', '/api/planner/unseen', undefined, true);
  const b = $('gigBadge');
  b.hidden = !(r.ok && r.j.count);
  if (r.ok) b.textContent = String(r.j.count);
}

/** An invaller's Oefenen tab: the leerlijst songs still to learn (shown on a phone only). */
async function learnBadge() {
  const b = $('learnBadge');
  if (tier() !== 'invaller') { b.hidden = true; return }
  const r = await api<{ items?: { done: boolean }[] }>('GET', '/api/leerlijst', undefined, true);
  const n = r.ok ? (r.j.items ?? []).filter(i => !i.done).length : 0;
  b.hidden = !n; b.textContent = String(n);
}

/** Meer on a phone: a dot when a tab folded into it has something new (a
 * badge, or Overleg's unread dot). Watches the rail, so every badge counts. */
function moreDot() {
  const nav = document.querySelector<HTMLElement>('nav.rail')!, more = $('railMore');
  const draw = () => {
    const folded = [...nav.querySelectorAll<HTMLElement>('a[data-nav]')].filter(a => !a.hidden && !a.offsetWidth && tierView(a.dataset.nav!) === a.dataset.nav);
    const on = folded.some(a => a.classList.contains('tkunread') || !!a.querySelector('span[id]:not([hidden])'));
    if (more.classList.contains('unread') !== on) more.classList.toggle('unread', on);
  };
  new MutationObserver(draw).observe(nav, { subtree: true, attributes: true, attributeFilter: ['hidden', 'class'], childList: true });
  matchMedia('(max-width:700px)').addEventListener('change', draw);
  on('me', () => requestAnimationFrame(draw));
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
    gigBadge();
    learnBadge();
  });
  moreDot();
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'members' || e.topic === 'bands') { recheck(); learnBadge() }
    if (e.topic === 'planner') {
      gigBadge();
      if (tier() === 'aanhang' && $('vAgenda').classList.contains('active')) showAgenda();
    }
  });
  // Someone waiting has no member list to watch: look now and then as well.
  setInterval(() => { if (!document.hidden && tier() === 'wacht') recheck() }, 10000);
  // A hidden tab may miss the live event (the stream rests): look on return.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck() });
}
