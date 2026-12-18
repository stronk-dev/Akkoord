// Vandaag, the start page (UX §4ad): `/` for everyone signed in, now and
// next for you across all your bands. One route and one set of parts
// (tiles.ts); the server picks the blocks per band tier and account role
// (GET /api/me/start, internal/server/start.go). The order never changes:
// role lines, the Kop, the tiles, Te doen, Afronden, Gemist. A block
// without data is left out. Opening the page marks nothing read.
import { $, api, app, esc, full, toast, band, mascot, load, store } from './core.ts';
import { wrapUp } from './sessies.ts';
import { songRoles } from './songroles.ts';
import { icon } from './icons.ts';
import { ago, addMonths, isoLocal } from './quorum.ts';
import { commitmentPath, commitmentLabel, eventPath, type Commitment } from './destinations.ts';
import { askHtml, bindAsks, type BandAsk } from './boekbaar.ts';
import { switchTo, joinWithCode } from './bands.ts';
import { onLive } from './live.ts';
import { nextEvents, plannerPath, type PEvent } from './offlineplan.ts';
import { kop, dateBlock, tiles, row, list, foot, style, bindList, type Tile, type Kind } from './tiles.ts';

type Shape = 'full' | 'aanhang' | 'home' | 'mixed' | 'wacht';
/** One Te doen row. group: '' for Voor jou, else the band's slug. */
export interface Todo {
  kind: string; group: string; band?: string; decide?: boolean; icon: string; title: string; hint?: string; href: string;
  vote?: { thread: number };
  ask?: { ask: BandAsk; may: boolean };
  rsvp?: { event: number };
}
interface Gig { slug: string; band: string; id: number; day: string; start?: string; place?: string; songs?: number }
export interface Start {
  shape: Shape;
  context: string;
  summary: { text: string; kind: Kind };
  bands: { slug: string; name: string; tier: string }[];
  roles: { role: 'admin' | 'mediator'; text: string; href: string }[];
  next: Commitment[];
  todo: Todo[];
  practice: { title: string; hint?: string; href: string }[];
  learn?: Learn;
  gigs: Gig[];
  new_takes?: { slug: string; band: string; count: number; titles: string[] };
  channel?: { slug: string; band: string; count: number; href: string };
  home?: { card?: { visible: boolean; lines: string[] }; wanted?: number; prikbord?: boolean; afscheid?: { band: string; since: string } };
  missed: { slug: string; name: string; count: number }[];
}

/** The tab band's Leerlijst while songs on it are open (start.go startLearn). */
export interface Learn { slug: string; day?: string; place?: string; total: number; done: number; items: { song: number; title: string; done: boolean; reference?: number }[] }

let render = 0;
const date = new Intl.DateTimeFormat('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
const dayText = (day: string) => {
  const d = new Date(day + 'T12:00'), t = new Date(); t.setHours(12, 0, 0, 0);
  const n = Math.round((+d - +t) / 864e5);
  return n === 0 ? 'vandaag' : n === 1 ? 'morgen' : date.format(d);
};
const empty = (text: string) => `<p class="small">${esc(text)}</p>`;
const ROLE_ICON = { admin: 'lock', mediator: 'calendar' } as const;
const RSVP: [string, string][] = [['ja', 'Ja, ik kom'], ['nee', 'Nee']];
/** "Nee" to a Kom je? is kept on this device only: the scene RSVP has no "not coming". */
const noKey = (id: number) => 'akkoord.rsvp.nee.' + id;

/** The Straks tile: the next commitment large, two more on small lines. */
function straks(next: Commitment[]): Tile {
  const [first, ...rest] = next;
  if (!first) return { id: 'tStraks', title: 'Straks', lines: [] };
  const sub = (e: Commitment) => `<a class="tsub" href="${esc(commitmentPath(e))}" data-band-link>${esc(dayText(e.day))} · ${esc(commitmentLabel(e))}<small> · ${esc(e.band)}</small></a>`;
  const rehearsal = first.slug === band() && !first.source && first.kind === 'repetitie' && full();
  return {
    id: 'tStraks', title: 'Straks', wide: true, accent: true, band: true,
    value: dayText(first.day) + (first.start ? ' · ' + first.start : ''),
    lines: [[commitmentLabel(first), first.place, first.band].filter(Boolean).join(' · ')],
    href: commitmentPath(first),
    extra: (rest.length ? `<span class="tl">Daarna:</span>${rest.slice(0, 2).map(sub).join('')}` : '') +
      (rehearsal ? `<a class="btn sm" href="/repetitie/${first.id}">Repetitie voorbereiden</a>` : ''),
    more: { href: '/ik/agenda', label: 'Hele agenda' },
  };
}

/** Leren voor {gig}: first for whoever has songs to learn (an invaller, a
 * new member), with a tick box per open song (UX §4ae). Ticking is the same
 * private tick as on Oefenen and Band → Leden. */
export function learnTile(l: Learn, when: (day: string) => string = dayText): Tile {
  const open = l.items.filter(i => !i.done), max = 4;
  return {
    id: 'tLeren', title: l.day ? `Leren voor ${when(l.day)}` : 'Mijn leerlijst', wide: true, accent: true,
    value: open.length === 1 ? '1 liedje te gaan' : `${open.length} liedjes te gaan`,
    lines: [[`${l.done} van ${l.total} afgevinkt`, l.place].filter(Boolean).join(' · ')],
    href: '/oefenen?lijst=1',
    extra: `<ul class="tlearn" data-slug="${esc(l.slug)}">${open.slice(0, max).map(it => `<li><label class="chk"><input type="checkbox" data-learn-tick="${it.song}"> <span>${esc(it.title)}</span></label>
      <a class="btn sm" href="/oefenen?bron=song:${it.song}&oefening=reeks" aria-label="Oefenen: ${esc(it.title)}" data-tip="De grepen als reeks oefenen">${icon('repeat')}</a></li>`).join('')}</ul>`,
    more: { href: '/oefenen?lijst=1', label: open.length > max ? `Nog ${open.length - max} · Oefenen` : 'Oefenen' },
  };
}

function todoRow(t: Todo): string {
  const data: Record<string, string> = { kind: t.kind };
  if (t.group && t.group !== band()) { data.switch = t.group; data['band-link'] = '' } // fixHref leaves it: the band switch adds the prefix
  let inline: string | undefined;
  if (t.vote) { data.vote = String(t.vote.thread); inline = `<button class="sm" data-v="ja">${icon('check')} Ja</button><button class="sm" data-v="nee">Nee</button>` }
  if (t.rsvp) { data.rsvp = String(t.rsvp.event); inline = RSVP.map(([v, l], i) => `<button class="sm${i ? '' : ' pri'}" data-r="${v}">${l}</button>`).join('') }
  // Answered in place in the tab's band; another band's ask opens there (its answer call is that band's).
  if (t.ask && !data.switch) return `<div class="jdrow trow" data-kind="ask">${askHtml(t.ask.ask, t.ask.may)}</div>`;
  return row({ icon: t.icon, title: t.title, hint: [t.hint, t.group && t.group !== band() ? t.band : ''].filter(Boolean).join(' · '), href: t.href, inline, data });
}

/** Te doen: Voor jou first, then one group per band (the tab's band first),
 * with the Beslissen rows on top of each band's group. */
export function todoGroups(todo: Todo[], tab: string): { name?: string; decide?: boolean; rows: Todo[] }[] {
  const mine = todo.filter(t => !t.group);
  const slugs = [...new Set(todo.filter(t => t.group).map(t => t.group))].sort((a, b) => +(b === tab) - +(a === tab));
  const out: { name?: string; decide?: boolean; rows: Todo[] }[] = [];
  if (mine.length) out.push({ name: slugs.length ? 'Voor jou' : undefined, rows: mine });
  for (const s of slugs) {
    const rows = todo.filter(t => t.group === s), name = rows[0].band ?? s;
    const decide = rows.filter(t => t.decide), rest = rows.filter(t => !t.decide);
    if (decide.length) out.push({ name: name + ' · Beslissen', decide: true, rows: decide });
    if (rest.length) out.push({ name, rows: rest });
  }
  return out;
}

function tilesFor(s: Start): Tile[] {
  const out: Tile[] = [];
  if (s.learn) out.push(learnTile(s.learn));
  if (s.shape === 'full' || s.shape === 'mixed') out.push({ ...straks(s.next), accent: !s.learn });
  if (s.shape === 'aanhang' || (s.shape === 'mixed' && s.gigs.length)) {
    const [g, ...more] = s.gigs;
    if (g) out.push({
      id: 'tGigs', title: 'Optredens', wide: true, accent: s.shape === 'aanhang', band: true,
      value: dayText(g.day) + (g.start ? ' · ' + g.start : ''),
      lines: [[g.place, g.songs ? g.songs + (g.songs === 1 ? ' liedje' : ' liedjes') : '', s.bands.length > 1 ? g.band : ''].filter(Boolean).join(' · '),
        ...more.slice(0, 2).map(x => 'Daarna: ' + date.format(new Date(x.day + 'T12:00')) + (x.place ? ' · ' + x.place : ''))],
      href: `/b/${g.slug}/agenda?event=${g.id}&dag=${g.day}`,
      more: { href: `/b/${g.slug}/agenda`, label: 'Alle optredens' },
    });
  }
  if (s.practice.length) out.push({
    id: 'tOefenen', title: 'Oefenen', value: s.practice[0].title, href: '/oefenen?lijst=1',
    lines: [s.practice[0].hint ?? '', ...s.practice.slice(1, 3).map(p => p.title + (p.hint ? ' · ' + p.hint : ''))].filter(Boolean),
    more: { href: '/oefenen?lijst=1', label: 'Werklijst' },
  });
  if (s.new_takes?.count) out.push({
    id: 'tTakes', title: 'Nieuw om te horen', value: s.new_takes.count === 1 ? '1 nieuwe take' : s.new_takes.count + ' nieuwe takes',
    lines: s.new_takes.titles.slice(0, 2), href: `/b/${s.new_takes.slug}/opnames`, band: true,
  });
  if (s.shape === 'full' || s.shape === 'mixed') {
    const others = s.missed.filter(m => m.count);
    out.push({ id: 'tGemist', title: 'Gemist', value: '…', lines: others.map(m => `${m.name} · ${m.count}`), href: '#jdCatchup' });
  }
  if (s.shape === 'home') {
    const h = s.home ?? {};
    out.push({
      id: 'tErbij', title: 'Erbij komen', wide: true, accent: true,
      extra: `<div class="row"><button class="pri" data-code>${icon('link')} Code invullen</button><a class="btn" href="/aanvragen">${icon('plus')} Band aanvragen</a></div>` +
        (h.prikbord ? `<a class="tsub" href="/scene/prikbord">${esc(h.wanted ? `Prikbord: ${h.wanted} ${h.wanted === 1 ? 'band zoekt' : 'bands zoeken'} iemand zoals jij` : 'Prikbord: bands die iemand zoeken')} ›</a>` : ''),
      lines: ['Met een code kom je erbij, of vraag een band aan.'],
    });
    if (h.card) out.push({ id: 'tKaart', title: 'Muzikantkaart', value: h.card.visible ? 'Zichtbaar' : 'Uit', lines: h.card.lines, href: '/ik/muzikantkaart' });
    if (h.afscheid) out.push({ id: 'tAfscheid', title: 'Afscheid', value: h.afscheid.band, lines: ['sinds ' + date.format(new Date(h.afscheid.since + 'T12:00')), 'Je afscheidsmap'], href: '/afscheid' });
  }
  return out;
}

function draw(root: HTMLElement, s: Start) {
  s.todo = s.todo.filter(t => !t.rsvp || !load(noKey(t.rsvp.event), false));
  const groups = todoGroups(s.todo, band());
  const roles = s.roles.length ? `<div class="troles">${s.roles.map(r => row({ icon: ROLE_ICON[r.role], title: r.text, href: r.href, data: { role: r.role } })).join('')}</div>` : '';
  const channel = s.channel?.count ? row({ icon: 'chat', title: `Aanhang-kanaal · ${s.channel.count === 1 ? '1 nieuw bericht' : s.channel.count + ' nieuwe berichten'}`, hint: s.bands.length > 1 ? s.channel.band : '', href: s.channel.href, data: { channel: s.channel.slug } }) : '';
  const tab = s.bands.find(b => b.slug === band());
  const bandFull = !!tab && (tab.tier === 'lid' || tab.tier === 'invaller');
  root.innerHTML = `<div class="jdwrap">
    ${roles}
    ${kop({ pic: dateBlock(new Date()), title: 'Vandaag', context: s.context, summary: s.summary.text, kind: s.summary.kind })}
    ${tiles(tilesFor(s))}
    ${list('jdTodo', 'Te doen', groups.map(g => ({ name: g.name, rows: g.rows.map(todoRow) })))}
    ${channel ? `<div class="tchannel">${channel}</div>` : ''}
    ${bandFull ? `<section id="jdWrapUp" class="jcard" aria-live="polite" hidden></section>
    <section id="jdCatchup" aria-live="polite"></section>
    ${foot(s.missed.filter(m => m.count).map(m => ({ href: `/b/${m.slug}/vandaag#jdCatchup`, label: `${m.name} · ${m.count} nieuw` })))}` : ''}
  </div>`;
  root.querySelectorAll<HTMLElement>('.tlist .tgroup').forEach(h => h.classList.toggle('decide', h.textContent!.endsWith('· Beslissen')));
  bindList(root);
}

/** Offline: the Kop, Straks from the offline planner copy (§4ab) and one line. */
async function offline(root: HTMLElement, active: () => boolean) {
  const now = new Date(), today = isoLocal(now), month = today.slice(0, 7);
  const months = await Promise.all([month, addMonths(month, 1)].map(m => full() && band() ? api<{ events: (PEvent & { place?: string; part?: string })[] }>('GET', plannerPath(m), undefined, true) : null));
  if (!active()) return;
  const seen = new Set<number>(), events: (PEvent & { place?: string })[] = [];
  for (const r of months) for (const e of r?.ok ? r.j.events ?? [] : []) if (!seen.has(e.id)) { seen.add(e.id); events.push(e) }
  const next: Commitment[] = nextEvents(events, today).slice(0, 3).map(e => ({ id: e.id, day: e.day, part: (e as { part?: string }).part ?? '', kind: e.kind, start: e.start, place: e.place, band: app.me?.workspace.name ?? '', slug: band(), state: e.state ?? '' } as Commitment));
  root.innerHTML = `<div class="jdwrap">
    ${kop({ pic: dateBlock(now), title: 'Vandaag', context: app.me?.workspace.name ?? '', kind: 'calm' })}
    <p class="toff" id="jdOffline">${icon('device')} <span>Offline. Te doen en Gemist komen terug zodra je verbinding hebt. <a href="/liedjes">Je liedjes staan klaar ›</a></span></p>
    ${tiles([next.length ? { ...straks(next), href: eventPath(next[0].day, next[0].id), band: false } : { id: 'tStraks', title: 'Straks' }])}
  </div>`;
  root.querySelectorAll<HTMLAnchorElement>('#tStraks a[data-band-link]').forEach(a => { a.removeAttribute('data-band-link') });
  bindList(root);
}

/** Only read personal data while the signed-in person has this view open.
 * Opening the start page must not mark the planner, messages or notices seen. */
export async function showToday() {
  style();
  const turn = ++render, root = $('vToday'), who = app.me?.id;
  document.title = 'Vandaag · Akkoord';
  if (!app.me) { root.innerHTML = empty('Log in om je overzicht te bekijken.'); return }
  const active = () => turn === render && who === app.me?.id && root.classList.contains('active');
  if (!root.querySelector('.jdwrap')) root.innerHTML = `<div class="jdwrap">${empty('Laden…')}</div>`;
  const r = await api<Start>('GET', '/api/me/start', undefined, true);
  if (!active()) return;
  if (!r.ok) {
    if (r.status === 0 || !navigator.onLine) { await offline(root, active); return }
    root.innerHTML = `<div class="jdwrap">${empty('Vandaag is nu niet bereikbaar. Probeer het zo opnieuw.')}</div>`;
    return;
  }
  const focus = document.activeElement?.closest('#vToday') ? (document.activeElement as HTMLElement).id : '';
  draw(root, r.j);
  if (focus) document.getElementById(focus)?.focus();
  bind(root, r.j, active);
  const wrap = root.querySelector<HTMLElement>('#jdWrapUp'), gem = root.querySelector<HTMLElement>('#jdCatchup');
  await Promise.all([wrap ? wrapUp(wrap) : null, gem ? catchup(gem, active) : null]);
}

function bind(root: HTMLElement, s: Start, active: () => boolean) {
  // A row of another band: switch to that band first, with its home path.
  root.querySelectorAll<HTMLAnchorElement>('a.trow[data-switch]').forEach(a => a.onclick = e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); e.stopPropagation();
    const slug = a.dataset.switch!, name = s.bands.find(b => b.slug === slug)?.name ?? slug;
    sessionStorage.setItem('akkoord.hello', `Naar ${name}.`);
    toast(`Naar ${name}.`);
    switchTo(slug, a.getAttribute('href')!);
  });
  root.querySelector<HTMLButtonElement>('[data-code]')?.addEventListener('click', () => void joinWithCode());
  // Leren voor {gig}: tick a song in place; the tile's counts follow.
  root.querySelectorAll<HTMLInputElement>('#tLeren [data-learn-tick]').forEach(c => c.onchange = async () => {
    const slug = c.closest<HTMLElement>('[data-slug]')?.dataset.slug ?? '';
    c.disabled = true;
    const res = await api<{ total: number; items?: { done: boolean }[] }>('PUT', `${slug && slug !== band() ? '/api/b/' + slug : '/api'}/leerlijst/items/${c.dataset.learnTick}`, { done: c.checked }, true);
    if (!active()) return;
    c.disabled = false;
    if (!res.ok) { c.checked = !c.checked; toast('Afvinken lukte niet.', 6000, 'shake'); return }
    c.closest('li')?.classList.toggle('done', c.checked);
    const done = (res.j.items ?? []).filter(i => i.done).length, left = res.j.total - done;
    const tv = root.querySelector('#tLeren .tv'), tl = root.querySelector('#tLeren .tl');
    if (tv) tv.textContent = !left ? 'Alles geleerd' : left === 1 ? '1 liedje te gaan' : `${left} liedjes te gaan`;
    if (tl) tl.textContent = tl.textContent!.replace(/^\d+ van \d+/, `${done} van ${res.j.total}`);
    if (!left && c.checked) { mascot('nod'); toast('Alles afgevinkt. Klaar voor de gig!', 4000, 'nod') }
  });
  // Votes: Ja / Nee in place, with the thread's own vote call.
  root.querySelectorAll<HTMLElement>('.trow[data-vote]').forEach(r => r.querySelectorAll<HTMLButtonElement>('[data-v]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const res = await api('POST', `${r.dataset.switch ? '/api/b/' + r.dataset.switch : '/api'}/threads/${r.dataset.vote}/vote`, { choice: b.dataset.v }, true);
    if (!active()) return;
    if (!res.ok) { b.disabled = false; toast('Stemmen lukte niet.', 6000, 'shake'); return }
    mascot('nod'); toast('Je stem is bewaard.');
    void showToday();
  }));
  // RSVP (aanhang): Ja / Misschien / Nee in place.
  root.querySelectorAll<HTMLElement>('.trow[data-rsvp]').forEach(r => r.querySelectorAll<HTMLButtonElement>('[data-r]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const id = +r.dataset.rsvp!, no = b.dataset.r === 'nee';
    const ok = no ? store(noKey(id), true) || true : await rsvp(id, r.dataset.switch);
    if (!active()) return;
    if (!ok) { b.disabled = false; toast('Antwoorden lukte niet.', 6000, 'shake'); return }
    mascot('nod'); toast(no ? 'Genoteerd: je komt niet.' : 'Leuk! Je staat op de lijst.');
    void showToday();
  }));
  const asks = root.querySelector<HTMLElement>('#jdTodo');
  if (asks?.querySelector('.bkreq')) bindAsks(asks, () => void showToday());
  root.querySelector<HTMLAnchorElement>('#tGemist a.tmain')?.addEventListener('click', e => {
    e.preventDefault(); root.querySelector('#jdCatchup')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

/** Kom je? Ja: the scene RSVP as publiek (social.go), as on the event page. */
async function rsvp(event: number, slug?: string): Promise<boolean> {
  const r = await api('PUT', (slug ? `/api/b/${slug}` : '/api') + `/scene/events/${event}/rsvp`, { category: 'publiek' }, true);
  return r.ok;
}

interface BandChange {
  kind: 'role' | 'add' | 'drop' | 'reference' | 'recording';
  at: number; title: string; label?: string; mine?: boolean;
  thread?: number; recording?: number; start?: number;
  song: number; version?: number; set?: number; event?: number; day?: string;
}
interface Catchup { items: BandChange[]; receipt?: string; since?: number }

/** Wat heb ik gemist? for the tab's band, in full; its explicit Alles als gelezen. */
async function catchup(box: HTMLElement, active: () => boolean) {
  const res = await api<Catchup>('GET', '/api/catchup', undefined, true);
  if (!active() || !box.isConnected) return;
  const title = 'Wat heb ik gemist?';
  const tileValue = (v: string) => { const t = document.querySelector('#tGemist .tv'); if (t) t.textContent = v };
  if (!res.ok) {
    box.innerHTML = empty(title + ' Het overzicht is nu niet bereikbaar.');
    tileValue('—');
    return;
  }
  const { items, receipt, since } = res.j;
  const when = since ? ' sinds ' + new Date(since).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  tileValue(items.length ? items.length + ' nieuw' : 'Niets nieuws');
  const tl = document.querySelector('#tGemist .tl') ?? document.querySelector('#tGemist .tq');
  if (tl && !document.querySelector('#tGemist .tband')) tl.insertAdjacentHTML('afterend', `<span class="tl tband">in ${esc(app.me?.workspace.name ?? '')}</span>`);
  if (!items.length) {
    box.className = '';
    box.innerHTML = empty('Geen nieuwe bandafspraken of opnames voor jouw partijen' + when + '.');
    return;
  }
  box.className = 'jcard';
  const describe = (it: BandChange) => {
    const day = it.day ? date.format(new Date(it.day + 'T12:00')) : '';
    const action = { role: it.mine ? 'Jouw partij' : 'Bezetting gewijzigd', add: 'Toegevoegd aan het repertoire', drop: 'Uit het repertoire', recording: 'Nieuwe opname', reference: 'Nieuwe referentie' }[it.kind];
    const context = day || (it.set ? 'Setlijst' : it.version ? 'Versie' : '');
    return [action, it.label, context, ago(Date.now() - it.at)].filter(Boolean).join(' · ');
  };
  const link = (href: string, label: string, hint: string) => `<a class="jdrow" href="${esc(href)}"><span><b>${esc(label)}</b><small>${esc(hint)}</small></span>${icon('right')}</a>`;
  const rowHtml = (it: BandChange, i: number) => {
    const hint = describe(it), name = it.title || 'Naamloos';
    if (it.kind === 'role') return `<button type="button" class="jdrow" data-change="${i}"><span><b>${esc(name)}</b><small>${esc(hint)}</small></span>${icon('right')}</button>`;
    return link(it.thread ? '/overleg/' + it.thread : '/opnames/' + it.recording + '?t=' + (it.start || 0), name, hint);
  };
  // Do not mark unseen rows below a collapsed disclosure as read.
  const drawList = (all: boolean) => {
    const n = all ? items.length : Math.min(items.length, 3);
    box.innerHTML = `<div class="jhead"><h3>${title}</h3><span class="small">${items.length} nieuw${esc(when)}</span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));column-gap:20px">${items.slice(0, n).map(rowHtml).join('')}</div>
      <div class="row"><button class="sm" data-catchup="${n < items.length ? 'more' : 'read'}">${n < items.length ? 'Nog ' + (items.length - n) + ' tonen' : 'Alles als gelezen markeren'}</button></div>`;
    box.querySelectorAll<HTMLButtonElement>('[data-change]').forEach(b => b.onclick = () => {
      if (active()) void songRoles(items[+b.dataset.change!]);
    });
    const button = box.querySelector<HTMLButtonElement>('[data-catchup]')!;
    button.onclick = async () => {
      if (!active()) return;
      if (n < items.length) {
        drawList(true);
        box.querySelectorAll<HTMLElement>('.jdrow')[n]?.focus();
        return;
      }
      button.disabled = true;
      const mark = await api('POST', '/api/catchup', { receipt }, true);
      if (!active()) return;
      if (!mark.ok && mark.status !== 409) { button.disabled = false; toast('Opslaan lukte niet. Je overzicht blijft staan.'); return }
      if (mark.status === 409) toast('Er is iets veranderd. Bekijk het bijgewerkte overzicht.');
      await catchup(box, active);
    };
  };
  drawList(false);
}

// Live: reload on the events that change what waits, at most once per 5 s,
// never while focus sits in a field of the page.
let liveT = 0, liveAt = 0;
onLive(e => {
  if (e.type !== 'changed' || !$('vToday').classList.contains('active')) return;
  if (!['notices', 'band', 'members', 'planner', 'setlists', 'played', 'bands', 'threads', 'gear', 'crew', 'wbw'].includes(e.topic ?? '')) return;
  clearTimeout(liveT);
  liveT = window.setTimeout(() => {
    if (document.activeElement?.closest('#vToday input,#vToday textarea')) return;
    liveAt = Date.now(); void showToday();
  }, Math.max(0, 5000 - (Date.now() - liveAt)));
});
