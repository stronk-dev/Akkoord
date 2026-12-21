// A calendar bar runs Monday–Sunday, including across DST and year changes.
// Both views show the same score, with the longer side facing the selected tab.
import { accent, esc, head, INK, installStaffCss, motion, MUT, playhead, restWhole, staffSvg, statusColour, stem } from './staff.ts';
import { afspraakPath } from './afspraakpure.ts';
import { locale, t } from './i18n.ts';
import { upcomingCoverage, type UpcomingDate, type UpcomingPlan } from './upcoming.ts';

const shift = (day: string, days: number) => new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);
const beat = (day: string) => (new Date(day).getUTCDay() + 6) % 7;
export function maatRange(today: string, past: boolean) {
  const before = past ? 12 : 4;
  const from = shift(today, -beat(today) - 7 * before);
  return { before, from, to: shift(from, 16 * 7 - 1) };
}

interface DateNote extends UpcomingDate {
  id: number; kind?: string; start: string; state: string; place: string; setlist_name?: string; recorded?: boolean;
}
interface Options {
  today: string; past: boolean; me: number; canPlan: boolean;
  asking: Set<string>; tick?: Set<string>;
}

const dayPart = (e: DateNote) => e.day + ' ' + e.part;
const fmt = (day: string, fields: Intl.DateTimeFormatOptions) => new Date(day + 'T12:00').toLocaleDateString(locale(), fields).replace('.', '');
const full = (day: string) => fmt(day, { weekday:'short', day:'numeric', month:'short', year:'numeric' });
const label = (words: string) => `aria-label="${esc(words)}" title="${esc(words)}"`;
const orange = 'var(--st-missing)';

export function deMaat(plan: UpcomingPlan & { events?: DateNote[] }, o: Options) {
  const { before, from, to } = maatRange(o.today, o.past);
  const check = upcomingCoverage(plan, o.today, o.me);
  const dates = (plan.events ?? []).filter(e => e.day >= from && e.day <= to && e.state !== 'geschrapt')
    .sort((a,b) => a.day.localeCompare(b.day) || b.part.localeCompare(a.part) || a.start.localeCompare(b.start));

  function note(e: DateNote, position: number) {
    const { coverage } = check(e), past = e.day < o.today, muted = past !== o.past;
    const gig = e.kind === 'optreden', studio = e.kind === 'studio', open = e.state !== 'bevestigd';
    const name = gig ? e.setlist_name || e.place || t('agenda.gig') : '';
    const missing = coverage.missing.length > 0;
    const color = muted ? MUT : missing ? orange : open ? INK : coverage.green ? statusColour('klaar') : INK;
    const waits = !past && o.asking.has(dayPart(e));
    const words = [full(e.day), t(gig ? 'agenda.gig' : studio ? 'agenda.studio' : 'agenda.rehearsal'),
      e.start || t(e.part === 'middag' ? 'agenda.afternoon' : e.part === 'ochtend' ? 'agenda.morning' : 'agenda.evening'),
      gig && e.setlist_name, e.place, t(open ? e.state === 'optie' ? 'agenda.option' : 'agenda.proposal' : 'agenda.confirmed'),
      missing ? t('agenda.missing', { parts:coverage.missing.join(', ') }) : t(coverage.green ? 'agenda.complete' : 'agenda.noParts'),
      waits && t('agenda.yourAnswer'), e.recorded && t('agenda.recorded')].filter(Boolean).join(' · ');
    const rx = gig || studio ? 8 : 6;
    const mark = (gig ? accent(12, 4, color) : '') + stem(12 + rx - .5, 28, 17, color)
      + head(12, 30, { rx, ry:gig ? 6 : 4.5, fill:color, open })
      + (e.recorded ? `<path stroke="${MUT}" stroke-width="2" d="M4 42v4m4-7v10m4-8v6m4-9v12m4-9v6"/>` : '');
    return `<a class="dmNote${waits ? ' dmWait' : ''}${o.tick?.has(dayPart(e)) ? ' dmTick' : ''}" data-note="${e.id}" data-slot="${esc(dayPart(e))}" href="${afspraakPath(e.id,past?'erna':undefined)}" ${label(words)} style="--beat:${position}">
      ${staffSvg(24, 50, words, mark)}<span>${esc(fmt(e.day, {weekday:'short', day:'numeric'}))}${waits ? ' ?' : missing ? ' !' : ''}</span>${name ? `<b>${esc(name)}</b>` : ''}</a>`;
  }

  function rest(day: string, beforeGig: boolean) {
    const planDay = day < o.today ? o.today : day;
    const planHere = o.canPlan && shift(day, 6) >= o.today;
    const words = [t('agenda.weekOf', { day:full(day) }), t(beforeGig ? 'agenda.restBeforeGig' : 'agenda.rest'),
      planHere && t('agenda.planRest', {day:full(planDay)})].filter(Boolean).join(' · ');
    const sign = staffSvg(24, 50, words, restWhole(12, 30, beforeGig ? orange : MUT));
    return planHere
      ? `<a class="dmRest" href="/planner/${planDay.slice(0, 7)}?dag=${planDay}&amp;plannen=avond" ${label(words)}>${sign}</a>`
      : `<span class="dmRest">${sign}</span>`;
  }

  const weeks = Array.from({length:16}, (_, i) => {
    const monday = shift(from, 7 * i), next = shift(monday, 7);
    const events = dates.filter(e => e.day >= monday && e.day < next);
    // Share the week at the midpoints between occupied beats. Two meetings
    // on the same day still get separate targets, never overlaid links.
    const beats = events.map(e => beat(e.day));
    const edges = [0, ...beats.slice(1).map((b, n) => (b + beats[n]) / 2), 6];
    const widths = beats.map((_, n) => edges[n + 1] - edges[n]);
    const columns = widths.map(w => `minmax(44px,${w}fr)`).join(' ') || '1fr';
    const now = i === before, compact = i >= before - (o.past ? 6 : 2) && i < before + (o.past ? 2 : 6);
    const gig = dates.some(e => e.kind === 'optreden' && e.day >= next && e.day < shift(next,7));
    return `<li class="dmWeek${compact ? '' : ' dmWide'}${now ? ' dmNow' : ''}" data-week="${monday}" style="--slots:${Math.max(events.length,1)};grid-template-columns:${columns}">
      <time datetime="${monday}">${esc(fmt(monday, {day:'numeric',month:'short'}))}</time>
      ${now ? `<span class="dmCursor" style="--beat:${beat(o.today) / 6}">${staffSvg(12, 50, t('agenda.today'), playhead(6,7,48))}</span>` : ''}
      ${events.length ? events.map((e, n) => note(e, widths[n] ? (beats[n] - edges[n]) / widths[n] : .5)).join('') : rest(monday, gig)}</li>`;
  });
  return `<div class="dmRow">
    <button class="dmBack" hidden type="button" ${label(t('agenda.weeksBack'))}>‹</button>
    <ol class="deMaat" role="list" data-motion="${motion()}" aria-label="${esc(t('agenda.rhythm'))}">${weeks.join('')}</ol>
    <button class="dmNext" hidden type="button" ${label(t('agenda.weeksNext'))}>›</button>
  </div>`;
}

// Centre the present in the swipeable window. Do not scroll the page.
export function positionMaat(box: HTMLElement, offset?: number) {
  installStaffCss();
  if (!document.getElementById('deMaatCss')) document.head.append(Object.assign(document.createElement('style'), {id:'deMaatCss',textContent:css}));
  const strip = box.querySelector<HTMLElement>('.deMaat'), now = strip?.querySelector<HTMLElement>('.dmNow');
  if (!strip || !now) return;
  const centre = () => {
    // When the current week alone fills the phone, keep today's beat
    // visible even on Monday or Sunday. Scrolling still reaches every note.
    const cursor = now.querySelector<HTMLElement>('.dmCursor');
    if (cursor && now.offsetWidth >= strip.clientWidth) {
      return now.offsetLeft + Math.min(now.offsetWidth - strip.clientWidth, Math.max(0, cursor.offsetLeft - strip.clientWidth / 2));
    }
    return now.offsetLeft - (strip.clientWidth - now.offsetWidth) / 2;
  };
  const row = strip.parentElement!;
  const back = row.querySelector<HTMLButtonElement>('.dmBack')!;
  const next = row.querySelector<HTMLButtonElement>('.dmNext')!;
  const edges = () => {
    back.disabled = strip.scrollLeft <= 0;
    next.disabled = strip.scrollWidth - strip.clientWidth - strip.scrollLeft <= 1;
  };
  const page = (direction: number) => {
    // One target of overlap lets a clipped edge note come fully into view.
    strip.scrollLeft += direction * Math.max(44, strip.clientWidth - 44);
    edges();
  };
  back.onclick = () => page(-1);
  next.onclick = () => page(1);
  strip.onscroll = edges;
  strip.onkeydown = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    page(e.key === 'ArrowLeft' ? -1 : 1);
  };
  let width = row.clientWidth;
  const arrange = (saved?: number) => {
    // Measure the full row first, before reserving room for both buttons.
    back.hidden = next.hidden = true;
    const fits = strip.scrollWidth <= strip.clientWidth;
    back.hidden = next.hidden = fits;
    strip.tabIndex = fits ? -1 : 0;
    strip.scrollLeft = saved ?? centre();
    edges();
  };
  arrange(offset);
  const sizing = new ResizeObserver(() => {
    if (!strip.isConnected) { sizing.disconnect(); return }
    if (row.clientWidth && row.clientWidth !== width) {
      width = row.clientWidth;
      arrange();
    }
  });
  sizing.observe(row);
}

const css = `
.dmRow{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;margin-bottom:8px;min-width:0}
.dmRow>button{width:44px;height:44px;font-size:24px;padding:0;justify-content:center;border:none;background:none}
.dmRow>.dmNext{grid-column:3}
.deMaat{grid-column:2;position:relative;display:flex;list-style:none;padding:0;margin:0;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;max-width:100%;font-size:11px;text-align:center;font-variant-numeric:tabular-nums}
.dmWeek{position:relative;display:grid;min-width:0;grid-template-rows:18px 78px;flex:1 0 max(60px,44px * var(--slots));background:linear-gradient(to bottom,transparent 47px,var(--st-line) 47px 49px,transparent 49px)}
.dmWeek:before{content:'';position:absolute;top:38px;left:0;height:20px;border-left:1px solid var(--st-mut)}
.dmWeek time{grid-column:1/-1;color:var(--st-mut);white-space:nowrap;line-height:18px}
.dmNow time{color:var(--accent-text);font-weight:750}
.dmWeek :is(a,.dmRest){position:relative;padding-top:50px;box-sizing:border-box;line-height:14px;color:var(--st-ink);text-decoration:none;border-radius:6px;min-width:0}
.dmWeek :is(a,.dmRest) svg,.dmCursor{position:absolute;top:0;left:calc(12px + (100% - 24px) * var(--beat,.5));transform:translateX(-50%);pointer-events:none}
.dmWeek a:is(:hover,:focus-visible){background:color-mix(in srgb,var(--st-ink) 7%,transparent);outline:2px solid var(--accent-text);outline-offset:-2px}
.dmWeek :is(b,a span){display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.dmCursor{top:18px;opacity:.65}
@media(max-width:1099px){.deMaat .dmWide{display:none}.dmWeek{flex-basis:max(86px,52px * var(--slots))}}
/* An odd number of full weeks keeps the edge dates readable when the
   current week is centred. Crowded weeks retain a full target per note. */
@media(max-width:700px){.dmWeek{flex-basis:max(20%,44px * var(--slots))}}
@media(max-width:349px){.dmWeek{flex-basis:max(calc(100% / 3),44px * var(--slots))}}
@media(prefers-reduced-motion:no-preference){
 .deMaat[data-motion=on] .dmCursor svg{animation:dmBar .45s ease-out}
 .deMaat[data-motion=on] .dmWait ellipse,.deMaat[data-motion=on] .dmTick ellipse{animation:dmBeat 2.4s ease-in-out infinite}
 .deMaat[data-motion=on] .dmTick ellipse{animation:dmBeat .65s ease-out}
}
@keyframes dmBar{from{transform:translateX(-66px)}}
@keyframes dmBeat{20%{stroke-width:4}40%{stroke-width:1.8}}
`;
