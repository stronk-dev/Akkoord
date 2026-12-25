import { t as uiText, tn, lang, uiAttribute, uiTable } from './i18n.ts';
// Muziek maken on Vandaag (UX §4ao, the Spoor): the band's song loop as a
// metro line. Six stations (an invaller's three) with the band's own songs
// as chips above them, the count and the member's hint below, the set and
// its readiness at Spelen, a dashed return from Terugluisteren to Oefenen,
// and *Jouw volgende stap* on top. The server builds it (startloop.go);
// this is a pure HTML builder plus its CSS, so a unit test can pin it.
// At 1440 the line runs across; on a phone (≤ 700 px) the same stations run
// down. Motion (the waiting station breathes, one song travels Oefenen →
// Klaar now and then) is decoration only and off with reduced motion.
import { dayText, eventName } from './firstday.ts';
import { icon } from './icons.ts';

interface LoopPrompt { kind: string; title?: string; part?: string; day?: string; titles?: string[]; n?: number }
export interface LoopSong { recording_day?: string; id?: number; title: string; status?: string; me?: boolean; done?: boolean; href?: string }
export interface LoopGig { day: string; set?: string; set_id?: number; klaar: number; oefenen: number; total: number; kan: number; open: number }
export interface LoopStep { prompt?: LoopPrompt; details?: { day?: string; kind?: string }; id: string; count: number; unit: string; hint: string; href: string; label: string; songs: LoopSong[]; more?: number; mine?: boolean; gig?: LoopGig }
export interface LoopNext { prompt?: LoopPrompt; step: string; title: string; line?: string; href: string; label: string; waits?: boolean }
export interface LoopCalm { details?: { kind?: string; n?: number; ready?: number }; key: string; title: string; line?: string; href?: string; label?: string }
export interface Loop { slug: string; band: string; mode: 'full' | 'invaller' | 'explain' | 'ghost'; multi?: boolean; alts?: Loop[]; steps: LoopStep[]; next?: LoopNext; calm?: LoopCalm }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const STEP_NAME: Record<string, string> = uiTable(() => ({ kiezen: uiText('firstsub.pick'), uitzoeken: uiText('songs.stUitzoeken'), oefenen: uiText('songs.stOefenen'), klaar: uiText('songs.stKlaar'), spelen: uiText('uiOpnames.spelen'), terug: uiText('rail.terugluisteren') }));

// Use the step identity and original counts, never infer them from the
// visible song chips (capped, with possible overlaps) or the Dutch text.
function station(s: LoopStep) {
  switch (s.id) {
    case 'kiezen': return {
      hint: uiText('journeyToday.choose'),
      label: `${uiText('rail.overleg')} · ${uiText('talk.topics')}`,
      count: tn('journeyToday.proposals', s.count),
    };
    case 'uitzoeken':
    case 'klaar': return {
      hint: s.id === 'klaar' ? uiText('journeyToday.ready') : uiText('journeyToday.arrange'),
      label: `${uiText('rail.liedjes')} · ${STEP_NAME[s.id]}`,
      count: tn('firstday.song', s.count),
    };
    case 'oefenen': {
      const list = s.href === '/oefenen?lijst=1';
      return {
        hint: uiText('journeyToday.practice', { along: uiText('songs.playAlong') }),
        label: uiText('rail.oefenen') + (list ? ' · ' + uiText('firstday.learn') : ''),
        count: list ? uiText('journeyToday.learn', { n: s.count }) : tn('firstday.song', s.count),
      };
    }
    case 'spelen': return {
      hint: uiText('journeyToday.perform', { stage: uiText('songs.stage') }),
      label: s.gig ? `${uiText('agenda.setlist')} · ${s.gig.set ?? ''}` : uiText('rail.agenda'),
      count: uiText('journeyToday.inSet', { n: s.count }),
    };
    case 'terug': return {
      hint: uiText('journeyToday.listen', { practice: uiText('rail.oefenen') }),
      label: s.href.startsWith('/afspraak/') ? `${uiText('rail.agenda')} · ${uiText('agenda.past')}` :
        s.details?.day ? [uiText('rail.opnames'), eventName(s.details.kind ?? ''), dayText(s.details.day)].filter(Boolean).join(' · ') :
        s.href === '/opnames' ? uiText('rail.opnames') : s.label,
      count: tn('firstday.takes', s.count),
    };
    default: return { hint: s.hint, label: s.label, count: `${s.count} ${s.unit}` };
  }
}

// Names stay opaque. A list includes only the two names in the original
// prompt, independent of the station's chips or the band's total song count.
function names(p: LoopPrompt) {
  const [a = '', b] = p.titles ?? [];
  if (!b) return a;
  return (p.n ?? 0) > 2 ? uiText('journeyToday.more', { a, b, n: p.n! - 2 }) : uiText('journeyToday.both', { a, b });
}
const vote = (n: number) => uiText('journeyToday.vote', { proposals: tn('journeyToday.proposals', n) });
const recording = (day?: string) => day ? uiText('journeyToday.recorded', { day: dayText(day) }) : uiText('firstday.take');

function nextAction(n: LoopNext) {
  const p = n.prompt;
  if (!p || lang() === 'nl') return n;
  const title = p.title ?? '', count = p.n ?? 0, day = p.day ? dayText(p.day) : '';
  switch (p.kind) {
    case 'vote': return { ...n, title: vote(count), line: names(p), label: uiText('uiOverleg.stemmen') };
    case 'part': return { ...n, title: uiText('journeyToday.part', { title }),
      line: uiText('journeyToday.available', { part: p.part ?? '' }), label: uiText('journeyToday.openSong') };
    case 'learnTake':
    case 'setTake': return { ...n, title: uiText('journeyToday.hear', { title }),
      line: recording(p.day) + ' · ' + (p.kind === 'learnTake' ? uiText('learn.learning') : uiText('journeyToday.incomplete')),
      label: uiText('set.listen') };
    case 'learn': return { ...n, title: uiText('journeyToday.learnSong', { title: p.titles?.[0] ?? '' }),
      line: uiText('journeyToday.remaining', { songs: names(p) }), label: uiText('rail.oefenen') };
    case 'set': return { ...n, title: uiText('journeyToday.review', { day }),
      line: [title, tn('firstday.song', count)].filter(Boolean).join(' · '), label: uiText('journeyToday.openSet') };
    case 'setSong':
    case 'work': return { ...n, title: uiText('journeyToday.practiceSong', { title }),
      line: p.kind === 'setSong' ? uiText('journeyToday.notReady', { day }) : uiText('learn.bar'), label: uiText('rail.oefenen') };
    case 'recording': return { ...n, title: day ? uiText('journeyToday.hearDate', { day }) : uiText('journeyToday.hearNew'),
      line: tn('firstday.takes', count), label: uiText('set.listen') };
    default: return n;
  }
}

function memberHint(s: LoopStep, fallback: string) {
  if (lang() === 'nl') return s.hint;
  const p = s.prompt, n = p?.n ?? 0, d = s.details;
  switch (p?.kind) {
    case 'vote': return n ? vote(n) : s.count ? uiText('journeyToday.voted') : uiText('journeyToday.propose', { talk: uiText('rail.overleg') });
    case 'part': return uiText('journeyToday.openPart', { title: p.title ?? '', part: p.part ?? '' });
    case 'arrange': return s.count ? fallback : uiText('journeyToday.noArrangement');
    case 'work': return n ? tn('journeyToday.items', n) : fallback;
    case 'setSong': return uiText('journeyToday.setHint', { title: p.title ?? '', day: p.day ? dayText(p.day) : '' });
    case 'learn': return uiText('journeyToday.learned', { done: s.count - n, total: s.count })
      + (n ? ' · ' + uiText('journeyToday.left', { songs: names(p) }) : '');
  }
  if (s.id === 'klaar') return uiText('journeyToday.repertoireCount', { n: s.count });
  if (s.id === 'spelen') {
    if (!s.gig) return uiText('journeyToday.noSet');
    const status = s.mine ? uiText('journeyToday.notOpened') : uiText('journeyToday.progress', { ready: s.gig.klaar, total: s.gig.total });
    return (d?.day ? dayText(d.day) : s.gig.day) + ' · ' + status;
  }
  if (s.id === 'terug') {
    const first = s.songs[0];
    if (first?.me) return uiText('journeyToday.hear', { title: first.title });
    if (s.count) return tn('firstday.takes', s.count);
    if (d?.day) {
      const event = [eventName(d.kind ?? ''), dayText(d.day)].filter(Boolean).join(' · ');
      return s.href.startsWith('/afspraak/') ? uiText('journeyToday.lastNight', { event }) : uiText('firstday.last') + ' · ' + event;
    }
    if (s.href === '/opnames') return uiText('journeyToday.noRecordings');
  }
  return s.hint;
}

/** One link; another band's loop keeps its band in the path (data-band-link). */
const A = (l: Loop, href: string, inner: string, cls = '', extra = '') =>
  `<a href="${esc(l.multi ? `/b/${l.slug}${href}` : href)}"${l.multi ? ' data-band-link' : ''}${cls ? ` class="${cls}"` : ''}${extra}>${inner}</a>`;

/** A song chip: its status dot (an open circle when ticked), ringed when it waits for you. */
function chip(l: Loop, s: LoopSong, step: string): string {
  const st = step === 'terug' ? 'take' : s.status || ({ kiezen: 'suggestie', uitzoeken: 'uitzoeken', oefenen: 'oefenen', klaar: 'klaar' } as Record<string, string>)[step] || 'klaar';
  const href = s.href ?? (s.id ? `/liedjes/${s.id}` : '');
  if (!href) return '';
  const title = s.recording_day ? recording(s.recording_day) :
    href === '/agenda/geweest' ? uiText('journeyToday.nights', { past: uiText('agenda.past') }) : s.title;
  return A(l, href, `<i class="lpsd lp-${esc(st)}${s.done ? ' done' : ''}" aria-hidden="true"></i><span>${esc(title)}</span>`, `lpchip${s.me ? ' me' : ''}`,
    ` title="${esc(title)}${s.me ? ` ${uiText('uiOpnames.wachtOpJou')}` : ''}${s.done ? ` · ${uiAttribute('songs.learnDone')}` : ''}"`);
}

/** What sits above a station: up to two songs and the rest as a count; the set card at Spelen; a small wave at Terugluisteren. */
function top(l: Loop, s: LoopStep): string {
  if (l.mode === 'ghost') return '';
  if (s.id === 'spelen' && s.gig) {
    const g = s.gig, pct = (n: number) => g.total ? (n / g.total * 100).toFixed(1) : '0';
    const progress = uiText('journeyToday.progress', { ready: g.klaar, total: g.total });
    const attending = g.kan || g.open ? ' · ' + uiText('journeyToday.yes', { n: g.kan })
      + (g.open ? ', ' + uiText('journeyToday.pending', { n: g.open }) : '') : '';
    return A(l, s.href, `<b>${uiText('uiAgenda.set')} ${esc(s.details?.day ? dayText(s.details.day) : g.day)}</b><span class="lpgs">${esc(g.set ?? '')}</span>
      <span class="lpbar" aria-hidden="true"><i class="lp-klaar" style="width:${pct(g.klaar)}%"></i><i class="lp-oefenen" style="width:${pct(g.oefenen)}%"></i></span>
      <span class="lpgs">${esc(progress + attending)}</span>`, 'lpgig', ` aria-label="${esc(`${uiText('agenda.setlist')} ${g.set ?? ''}: ${progress}`)}"`);
  }
  const max = s.id === 'terug' ? 1 : 2, shown = s.songs.slice(0, max), rest = s.songs.length - shown.length + (s.more ?? 0);
  const wave = s.id === 'terug' && s.songs.length ? `<span class="lpwave" aria-hidden="true">${[6, 12, 18, 9, 15, 20, 11, 7, 14, 19, 10, 6, 13, 8].map(h => `<i style="height:${h}px"></i>`).join('')}</span>` : '';
  return wave + shown.map(x => chip(l, x, s.id)).join('') + (rest > 0 ? A(l, s.href, `+${rest}`, 'lpchip more', ` aria-label="${uiAttribute('uiOpnames.nog')} ${rest} ${uiText('uiLiedjes.bij')} ${esc(STEP_NAME[s.id])}"`) : '');
}

/** The call-out: Jouw volgende stap (a button to it), or the quiet box. */
function callout(l: Loop): string {
  const n = l.next && nextAction(l.next);
  if (n) return `<div class="lpcall${n.waits ? ' waits' : ''}" data-step="${esc(n.step)}"><div class="lpct"><small>${uiText('uiOpnames.jouwVolgendeStap')}</small><b>${esc(n.title)}</b>${n.line ? `<span>${esc(n.line)}</span>` : ''}</div>
    ${A(l, n.href, `${esc(n.label)} ${icon('right')}`, 'btn pri lpgo', ` data-next="${esc(n.step)}"`)}</div>`;
  if (!l.calm) return '';
  const d = l.calm.details;
  const c: LoopCalm = l.mode === 'explain' && d ? {
    key: uiText('journeyToday.band'),
    title: uiText('firstday.readySongs', { songs: tn('firstday.song', d.n ?? 0), n: d.ready ?? 0 }),
    line: uiText('journeyToday.first', { band: l.band, start: uiText('tour.begin') }),
    href: l.calm.href,
    label: uiText('journeyToday.songs'),
  } : l.mode === 'ghost' && d ? {
    key: uiText('journeyToday.loop'),
    title: uiText('journeyToday.empty'),
    line: d.kind === 'founder' ? uiText('journeyToday.founder', { start: uiText('tour.begin') })
      : uiText('journeyToday.suggest', { talk: uiText('rail.overleg') }),
  } : d?.kind === 'done' ? {
    key: uiText('uiOpnames.jouwVolgendeStap'), title: uiText('ov.waitsNone'),
    line: l.calm.href ? tn('journeyToday.playable', d.n ?? 0) : undefined,
    href: l.calm.href, label: uiText('journeyToday.repertoire'),
  } : l.calm;
  return `<div class="lpcall calm"><div class="lpct"><small>${esc(c.key)}</small><b>${esc(c.title)}</b>${c.line ? `<span>${esc(c.line)}</span>` : ''}</div>
    ${c.href ? A(l, c.href, `${esc(c.label ?? '')} ${icon('right')}`, 'btn lpgo') : ''}</div>`;
}

/** The dashed return under the line (1440): from Terugluisteren back to Oefenen. */
function back(l: Loop): string {
  const ids = l.steps.map(s => s.id), o = ids.indexOf('oefenen'), t = ids.indexOf('terug'), n = ids.length;
  if (o < 0 || t < 0) return '';
  const x = (i: number) => ((i + .5) / n * 1000).toFixed(0);
  return `<svg class="lpret" viewBox="0 0 1000 34" preserveAspectRatio="none" aria-hidden="true"><path d="M${x(t)} 0 C ${x(t)} 30, ${x(o)} 30, ${x(o)} 0"/></svg>
    <p class="lpback" style="--x:${(((t + o) / 2 + .5) / n * 100).toFixed(1)}%">${icon('undo')} ${uiText('uiOpnames.takesGaanTerugNaarInstuderen')}</p>`;
}

export interface SpoorOpts { badge?: string; attrs?: string; id?: string }

/** One band's view: the call-out, the line and the return. */
function view(l: Loop, shown: boolean): string {
  const n = l.steps.length, ghost = l.mode === 'ghost', ids = l.steps.map(s => s.id);
  const you = l.next?.step;
  const oi = ids.indexOf('oefenen'), ki = ids.indexOf('klaar');
  const trav = !ghost && oi >= 0 && ki >= 0 ? `<span class="lptrav" aria-hidden="true" style="--a:${((oi + .5) / n * 100).toFixed(2)}%;--b:${((ki + .5) / n * 100).toFixed(2)}%"></span>` : '';
  const st = l.steps.map(s => {
    const st = station(s);
    const me = s.id === you, hint = `${s.mine && !me && !ghost && l.mode !== 'explain' ? `<span class="lpmine">${uiText('uiLiedjes.jij')} </span>` : ''}${esc(ghost || l.mode === 'explain' ? st.hint : memberHint(s, st.hint))}`;
    const name = `${esc(STEP_NAME[s.id] ?? s.id)}${me ? ` <span class="lpjij">${uiText('uiOpnames.jij')}</span>` : ''}`;
    const count = ghost ? '—' : String(s.count);
    return `<div role="listitem" class="lpst${me ? ' you' : ''}" data-step="${esc(s.id)}">
      <div class="lptop">${top(l, s)}</div>
      ${A(l, s.href, '', `lpdot${ghost ? ' dim' : ''}`, ` aria-label="${esc(`${STEP_NAME[s.id]}: ${st.label}`)}"`)}
      ${A(l, s.href, `<b class="lpn">${count}</b><span class="lpnm">${name}</span>`, 'lpname', ` title="${esc(st.label)}" aria-label="${esc(`${STEP_NAME[s.id]}, ${ghost ? '' : `${st.count}, `}${st.label}`)}"`)}
      <p class="lphint">${hint}</p></div>`;
  }).join('');
  return `<div class="lpview" data-band="${esc(l.slug)}" data-mode="${esc(l.mode)}"${shown ? '' : ' hidden'}>
    ${callout(l)}
    <div class="lptrack" style="--n:${n}" role="list" aria-label="${uiAttribute('uiOpnames.deLusVan')} ${esc(l.band)}">${trav}${st}</div>
    ${back(l)}</div>`;
}

/** The tile. Every station, count, song and the call-out is one link to its
 *  home. A member of more bands gets one tile with a band switcher, the tab's
 *  band first (U96b): never two tall tiles. */
export function spoor(l: Loop, o: SpoorOpts = {}): string {
  const all = [l, ...(l.alts ?? [])];
  const title = `${uiText('uiOpnames.muziekMaken')}${l.multi && all.length === 1 ? ' · ' + l.band : ''}${o.badge ? ' · ' + o.badge : ''}`;
  const sw = all.length > 1 ? `<div class="lpbands" role="group" aria-label="${uiAttribute('rail.band')}">${all.map((x, i) =>
    `<button type="button" class="lpband" data-band="${esc(x.slug)}" aria-pressed="${i === 0}">${esc(x.band)}${x.next?.waits ? `<i class="lpwait" aria-label="${uiAttribute('uiOpnames.wachtOpJe')}"></i>` : ''}</button>`).join('')}</div>` : '';
  return `<section class="tile tloop" id="${esc(o.id ?? 'wLoop')}" data-mode="${esc(l.mode)}" data-band="${esc(l.slug)}"${o.attrs ? ' ' + o.attrs : ''}>
    <div class="lphead"><span class="tq">${esc(title)}</span>${sw}</div>
    ${all.map((x, i) => view(x, i === 0)).join('')}
  </section>`;
}

/** The band switcher: show that band's view; the tile carries its band and mode. */
export function switchLoop(tile: HTMLElement, slug: string) {
  const v = tile.querySelector<HTMLElement>(`.lpview[data-band="${CSS.escape(slug)}"]`);
  if (!v) return;
  tile.querySelectorAll<HTMLElement>('.lpview').forEach(x => { x.hidden = x !== v });
  tile.querySelectorAll<HTMLElement>('.lpband').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.band === slug)));
  tile.dataset.band = slug;
  tile.dataset.mode = v.dataset.mode ?? '';
}
if (typeof document !== 'undefined') document.addEventListener('click', e => {
  const b = (e.target as Element | null)?.closest?.<HTMLElement>('.tloop .lpband');
  const t = b?.closest<HTMLElement>('.tloop');
  if (b && t) switchLoop(t, b.dataset.band ?? '');
});

/** The status colours of Liedjes (app.html .st-*), and a take colour. */
export const SPOOR_CSS = `
.tloop{--lp-sug:#d9a400;--lp-uit:var(--mut);--lp-oef:var(--sup);--lp-kl:#2f9e44;--lp-take:light-dark(#7b4bb5,#b893e6);gap:10px}
.tloop .lp-suggestie{background:var(--lp-sug)}.tloop .lp-uitzoeken{background:var(--lp-uit)}.tloop .lp-oefenen{background:var(--lp-oef)}.tloop .lp-klaar{background:var(--lp-kl)}.tloop .lp-take{background:var(--lp-take)}
.tloop a{color:var(--ink);text-decoration:none}
.lpcall{display:flex;align-items:center;gap:14px;padding:10px 12px;border-radius:12px;background:var(--bg);border:1px solid var(--line);box-shadow:inset 3px 0 0 var(--acc)}
.lpcall.calm{box-shadow:none}
.lpct{display:grid;gap:1px;flex:1;min-width:0}
.lpct small{font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--accent-text)}
.lpcall.calm .lpct small{color:var(--mut)}
.lpct b{font:800 19px/1.2 Archivo,Inter,sans-serif}
.lpct span{font-size:13.5px;color:var(--mut)}
.tloop a.btn.lpgo{flex:none;white-space:nowrap}
.tloop a.btn.pri.lpgo{background:var(--action);border-color:var(--action);color:#fff}
.lpgo svg{width:16px;height:16px;vertical-align:-3px}
.lptrack{position:relative;display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));margin-top:4px}
.lptrack::before{content:'';position:absolute;top:83px;height:4px;margin-top:-2px;left:calc(50% / var(--n));right:calc(50% / var(--n));background:var(--ink);border-radius:2px;opacity:.85}
.lpst{display:grid;grid-template-rows:70px 26px auto auto;justify-items:center;text-align:center;padding:0 6px;min-width:0;position:relative}
.lpview{display:contents}.lpview[hidden]{display:none}
.lphead{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px}
.lpbands{display:flex;flex-wrap:wrap;gap:6px}
.lpband{font:inherit;font-size:13px;font-weight:650;padding:4px 12px;border-radius:999px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.lpband[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:var(--bg)}
.lpband:focus-visible{outline:2px solid var(--accent-text);outline-offset:2px}
.lpwait{width:7px;height:7px;border-radius:50%;background:var(--acc)}
.lpview[data-mode=ghost] .lpst{grid-template-rows:0 26px auto auto}.lpview[data-mode=ghost] .lptrack::before{top:13px}
.lptop{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:3px;width:100%;min-width:0}
.lpchip{display:inline-flex;align-items:center;gap:5px;max-width:100%;border:1px solid var(--line);border-radius:999px;padding:1px 8px 1px 6px;font-size:11.5px;font-weight:550;background:var(--bg);white-space:nowrap;overflow:hidden}
.lpchip span{overflow:hidden;text-overflow:ellipsis}
.lpchip.me{border-color:var(--accent-text);box-shadow:0 0 0 1px var(--accent-text) inset}
.lpchip.more{color:var(--mut);border-style:dashed}
.lpchip:hover span,.lpname:hover .lpnm,.lpgig:hover b{text-decoration:underline}
.lpsd{flex:none;width:8px;height:8px;border-radius:50%}
.lpsd.done{background:transparent!important;border:1.5px solid var(--lp-oef)}
.lpdot{align-self:center;width:18px;height:18px;border-radius:50%;background:var(--bg);border:3.5px solid var(--ink);position:relative;z-index:1;box-sizing:border-box}
.lpdot:focus-visible,.lpname:focus-visible,.lpchip:focus-visible{outline:2px solid var(--accent-text);outline-offset:2px}
.lpdot.dim{border-style:dashed;border-color:var(--mut)}
.lpst.you .lpdot{border-color:var(--acc)}
.lpst.you .lpdot::after{content:'';position:absolute;inset:-8px;border-radius:50%;border:2px solid var(--acc);opacity:.7}
.lpname{display:grid;justify-items:center;margin-top:3px;font-weight:700;font-size:13.5px}
.lpn{font:800 22px/1.05 Archivo,Inter,sans-serif}
.lpst.you .lpname{color:var(--accent-text)}
.lpjij{display:inline-block;font-size:10.5px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;padding:0 5px;border-radius:4px;background:var(--action);color:#fff;vertical-align:1px}
.lphint{margin:2px 0 0;font-size:12px;color:var(--mut);line-height:1.3;max-width:200px;overflow-wrap:anywhere}
.lpmine{color:var(--accent-text);font-weight:700}
.lpgig{display:grid;gap:1px;border:1px solid var(--line);border-radius:10px;padding:5px 8px;font-size:11.5px;text-align:left;width:100%;max-width:180px;background:var(--bg)}
.lpgig b{font-size:12.5px}.lpgs{color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lpbar{display:flex;height:6px;border-radius:3px;overflow:hidden;background:var(--line);margin:3px 0 1px}.lpbar i{display:block;height:100%}
.lpwave{display:flex;align-items:center;gap:2px;height:22px}.lpwave i{display:block;width:3px;border-radius:2px;background:var(--lp-take);opacity:.55}
.lpret{display:block;width:100%;height:30px;overflow:visible;margin-top:-2px}
.lpret path{fill:none;stroke:var(--mut);stroke-width:1.5;stroke-dasharray:5 5;vector-effect:non-scaling-stroke}
.lpback{position:relative;margin:-8px 0 0;left:var(--x);transform:translateX(-50%);width:max-content;max-width:100%;font-size:11.5px;color:var(--mut);background:inherit;padding:0 6px;display:flex;gap:5px;align-items:center}
.lpback svg{width:14px;height:14px}
.lptrav{position:absolute;top:83px;width:9px;height:9px;margin:-4.5px 0 0 -4.5px;border-radius:50%;background:var(--lp-kl);z-index:2;opacity:0;left:var(--a)}
[data-motion=on] .lptrav{animation:lptravel 14s ease-in-out 1.2s infinite}
[data-motion=on] .lpst.you .lpdot::after{animation:lpbreathe 3.2s ease-in-out infinite}
[data-motion=on] .lpchip{animation:lpfade .5s ease-out both}
@keyframes lptravel{0%{left:var(--a);opacity:0}4%{opacity:1}22%{left:var(--b);opacity:1}27%,100%{left:var(--b);opacity:0}}
@keyframes lpbreathe{0%,100%{opacity:.18}50%{opacity:.85}}
@keyframes lpfade{from{opacity:0}to{opacity:1}}
@media(prefers-reduced-motion:reduce){.tloop *{animation:none!important}.lptrav{display:none}}
@media(max-width:700px){
  .lpcall{flex-wrap:wrap}.tloop a.btn.lpgo{flex:1 1 100%;justify-content:center;text-align:center}
  .lptrack{grid-template-columns:1fr;margin-top:2px}
  .lptrack::before,.lptrav,.lpret{display:none}
  .lpst{grid-template-columns:30px minmax(0,1fr);grid-template-rows:auto;grid-template-areas:"dot name" "dot hint" "dot top";justify-items:start;text-align:left;column-gap:8px;padding:0 0 12px}
  .lpst::before{content:'';position:absolute;top:0;bottom:0;left:13px;width:4px;background:var(--ink);opacity:.85}
  .lpst:first-of-type::before{top:12px}.lpst:last-of-type::before{bottom:auto;height:14px}
  .lpdot{grid-area:dot;align-self:start;justify-self:center;margin-top:3px}
  .lpname{grid-area:name;display:flex;align-items:baseline;gap:8px;width:100%;margin:0;font-size:14.5px}
  .lpn{order:2;margin-left:auto;font-size:18px}
  .lphint{grid-area:hint;max-width:none;margin:1px 0 0}
  .lptop{grid-area:top;flex-direction:row;flex-wrap:wrap;justify-content:flex-start;margin-top:4px}
  .lptop:empty{display:none}
  .lpview[data-mode=ghost] .lpst{grid-template-rows:auto}
  .lpgig{max-width:none}
  .lpwave{display:none}
  .lpback{left:0;transform:none;margin:-4px 0 0 4px;padding:0}
  /* A phone tap needs 44 px of its own: the name is the station's link (the dot repeats it and
     takes no taps), and a chip keeps its pill drawn inside a 44 px tall, 44 px wide hit box. */
  .lpdot{pointer-events:none;margin-top:13px}
  .lpname{min-height:44px;align-items:center}
  .lptop{margin-top:0;column-gap:6px;row-gap:0}
  .lpchip{min-height:44px;min-width:44px;justify-content:center;border:0;box-shadow:none;background:none;position:relative;isolation:isolate}
  .lpchip::before{content:'';position:absolute;inset:11px 0;border:1px solid var(--line);border-radius:999px;background:var(--bg);z-index:-1}
  .lpchip.me::before{border-color:var(--accent-text);box-shadow:0 0 0 1px var(--accent-text) inset}
  .lpchip.more::before{border-style:dashed}
}
@media (pointer:coarse){.lpname{min-height:44px}.lpchip{min-height:44px;min-width:44px}} /* COH-12: the same targets for a finger at any width */
`;
