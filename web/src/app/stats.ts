import { t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
// Statistiek (/band/statistiek): what the band played, the year in short with
// the mascot, gigs per month, repertoire keys and chords, and the played log
// itself (edit / delete). Everything is derived from band data in the browser.

import { esc, app, arm, api, toast } from './core.ts';
import { icon } from './icons.ts';
import {
  mostPlayed, leastPlayed, neverLive, gigsPerMonth, averageSet, repertoire, yearSummary, achievements, type Played,
} from './playlog.ts';
import { playedLog, bandSongs, songBodies, markPlayed, onPlayed, refreshPlayed, factsOfBody, fmtDay, today, KIND_NL, type BandSong } from './played.ts';

let host: HTMLElement | null = null;
let seq = 0;
const STATUS: Record<string, string> = uiTable(() => ({ suggestie: uiText('songs.stSuggestie'), uitzoeken: uiText('songs.stUitzoeken'), oefenen: uiText('songs.stOefenen'), klaar: uiText('uiOverleg.klaar'), nietmeer: uiText('songs.stNietmeer') }));
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

/** Show the stats page inside `el` (the Band view); hides the view's other content. */
export async function showStats(el: HTMLElement) {
  if (!document.getElementById('statsCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'statsCss', textContent: CSS }));
  let box = el.querySelector<HTMLElement>('#bStats');
  if (!box) { box = Object.assign(document.createElement('div'), { id: 'bStats', className: 'stwrap' }); el.append(box) }
  host = box;
  for (const c of el.children) (c as HTMLElement).hidden = c !== box;
  await draw();
}
/** Leave the stats page: the Band view shows its normal content again. */
export function hideStats(el: HTMLElement) {
  host = null;
  for (const c of el.children) (c as HTMLElement).hidden = c.id === 'bStats';
}
onPlayed(() => { if (host?.isConnected && !host.hidden) draw() });

async function draw() {
  const box = host, my = ++seq;
  if (!box) return;
  if (!app.me) { box.innerHTML = `<section class="stcard"><h2>${uiText('bandset.stats')}</h2><p>${uiText('uiBand.statistiekIsVanDeBand')}</p></section>`; return }
  const [log, songs] = await Promise.all([playedLog(), bandSongs()]);
  if (my !== seq) return;
  document.title = 'Statistiek · Akkoord';
  box.innerHTML = page(log, songs);
  bind(box, log);
  box.querySelector<any>('.styear akkoord-mascot')?.play?.('sing', 2500);
  // Song texts (for keys, chords and set minutes) come in after the first paint.
  const bs = await songBodies(songs.map(s => s.id));
  if (my !== seq || !box.isConnected) return;
  box.querySelector('#stRep')!.outerHTML = repHtml([...bs.entries()].filter(([id]) => songs.some(s => s.id === id)).map(([, b]) => b));
  const avg = averageSet(log, id => bs.has(id) ? factsOfBody(bs.get(id)!).duration : 0);
  box.querySelector('#stAvg')!.innerHTML = avgHtml(avg);
}

function page(log: Played[], songs: BandSong[]) {
  const year = +today().slice(0, 4), y = yearSummary(log, year), ach = achievements(log, songs.length);
  const most = mostPlayed(log, 10), least = leastPlayed(log, songs, 5), never = neverLive(songs, log);
  const ck = (c: { song: number; title: string }) => c.song ? `#${c.song}` : `t:${c.title.trim().toLowerCase()}`;
  const live = new Map(mostPlayed(log, 1e6, 'optreden').map(c => [ck(c), c.n]));
  const months = gigsPerMonth(log, today(), 12);
  const songLink = (id: number, title: string) => !id ? `<span>${esc(title)}</span> <span class="small">los nummer</span>` : songs.some(s => s.id === id) ? `<a href="/liedjes/${id}">${esc(title || uiText('firstday.untitled'))}</a>` : `<span>${esc(title || uiText('firstday.untitled'))}</span> <span class="small">(verwijderd)</span>`;
  return `
  <div class="sthead row"><button class="sm stback" data-st="back">${icon('back')} ${uiText('rail.band')}</button><h2>${uiText('bandset.stats')}</h2><span class="sp"></span>
    <button class="pri" data-st="mark" data-tip="${uiAttribute('uiBand.eenRepetitieOfOptredenVastleggen')}">${icon('plus')} ${uiText('uiBand.gespeeldMarkeren')}</button></div>
  <section class="stcard styear">
    <akkoord-mascot follow></akkoord-mascot>
    <div><h3>${uiText('musicMsg.year',{year})}</h3>
    ${y.gigs || y.rehearsals ? `<p>${uiText('musicMsg.yearStats', { gigs:tn('uiReview.gigs',y.gigs), rehearsals:tn('uiReview.sessions',y.rehearsals), songs:y.songs, plays:y.plays })}${y.places ? uiText(y.places === 1 ? 'musicMsg.place' : 'musicMsg.places', { n:y.places }) : ''}.${y.top ? ` ${uiText('uiBand.meestGespeeld')} <b>${esc(y.top.title)}</b> (${y.top.n}×).` : ''}${y.firstGig ? ` ${uiText('uiBand.eersteOptredenVanHetJaar')} ${esc(fmtDay(y.firstGig, { day: 'numeric', month: 'long' }))}.` : ''}</p>`
      : `<p>${uiText('uiBand.nogNietsVastgelegdDitJaar')} <b>${uiText('uiBand.gespeeldMarkeren')}</b> ${uiText('uiBand.inDeSetlijstOfDe')}</p>`}
    <ul class="stach">${ach.map(a => `<li class="${a.done ? 'done' : ''}">${icon(a.done ? 'check' : 'open')} ${esc(a.label)}${a.done && a.day ? ` <span class="small">${esc(fmtDay(a.day, { day: 'numeric', month: 'short', year: 'numeric' }))}</span>` : ''}</li>`).join('')}</ul></div>
  </section>
  <section class="stcard stwide"><h3 id="stGigsT">${uiText('uiBand.optredensPerMaand')}</h3>${barChart(months)}</section>
  <section class="stcard"><h3>${uiText('uiBand.meestGespeeld2')}</h3>${most.length ? `<ol class="stlist">${most.map(c => `<li>${songLink(c.song, c.title)}<span class="sp"></span><b>${c.n}×</b> <span class="small">${c.nights < c.n ? `${uiText('uiBand.op')} ${c.nights} ${c.nights === 1 ? 'avond' : 'avonden'} · ` : ''}${live.get(ck(c)) ?? 0}× live</span></li>`).join('')}</ol>` : `<p class="small">${uiText('uiBand.nogNietsGespeeld2')}</p>`}</section>
  <section class="stcard"><h3>${uiText('uiBand.minstGespeeldLive')}</h3>${least.length ? `<ol class="stlist">${least.map(c => `<li>${songLink(c.song, c.title)}<span class="sp"></span><b>${c.n}×</b> <span class="small">laatst ${esc(fmtDay(c.last, { day: 'numeric', month: 'short', year: 'numeric' }))}</span></li>`).join('')}</ol>` : `<p class="small">${uiText('uiBand.nogGeenOptredens')}</p>`}
    <h3>${uiText('uiBand.nogNooitLive')}</h3>${never.length ? `<p class="stnever">${never.slice(0, 30).map(s => `<a href="/liedjes/${s.id}" class="stchip"><i class="sd st-${s.status}" title="${STATUS[s.status] ?? ''}"></i>${esc(s.title || uiText('firstday.untitled'))}</a>`).join('')}${never.length > 30 ? ` <span class="small">${uiText('uiLiedjes.enNog')} ${never.length - 30}</span>` : ''}</p>` : `<p class="small">${uiText('uiBand.allesIsAlEensLive')}</p>`}</section>
  <section class="stcard"><h3>${uiText('uiBand.gemiddeldeSet')}</h3><p id="stAvg">${avgHtml(averageSet(log, () => 0))}</p></section>
  <section class="stcard stwide" id="stRep"><h3>${uiText('uiBand.toonsoortenEnAkkoorden')}</h3><p class="small">${uiText('uiLiedjes.liedjesLaden')}</p></section>
  <section class="stcard stwide"><h3>${uiText('uiOverleg.logboek')}</h3>${log.length ? `<ul class="stlog">${log.map(p => `<li data-id="${p.id}">
      <span class="stlday">${esc(fmtDay(p.day))}</span><b>${KIND_NL[p.kind]}</b><span class="small">${esc([p.place, p.setlist_name, `${p.items.length} ${uiText('setlist.song')}${p.items.length === 1 ? '' : 's'}`, p.auto ? uiText('uiBand.uitDeOpname') : ''].filter(Boolean).join(' · '))}</span>
      <span class="sp"></span><button class="sm" data-st="edit" data-tip="${uiAttribute('uiBand.datumPlaatsOfLiedjesAanpassen')}">${icon('pencil')}<span class="sr"> ${uiText('setlist.edit')}</span></button><button class="sm" data-st="del">${uiText('firstday.delete')}</button>
      ${p.note ? `<div class="small stnote">${esc(p.note)}</div>` : ''}</li>`).join('')}</ul>` : `<p class="small">${uiText('uiBand.leegMarkeerEenSetlijstAls')}</p>`}</section>`;
}

function avgHtml(a: ReturnType<typeof averageSet>) {
  if (!a.gigs) return `<span class="small">${uiText('uiBand.nogGeenOptredensVastgelegd')}</span>`;
  return `<b>${a.songs.toFixed(1).replace('.', ',')}</b> ${uiText('uiBand.liedjesPerOptreden')}${a.minutes !== null ? `, ongeveer <b>${Math.round(a.minutes)}</b> minuten` : ''} <span class="small">(${a.gigs} ${uiText('uiBand.optreden')}${a.gigs === 1 ? '' : 's'}${a.minutes === null ? uiText('uiBand.minutenZodraElkLiedjeEen') : ''})</span>`;
}

function repHtml(bodies: string[]) {
  const r = repertoire(bodies);
  const chips = (t: { name: string; n: number }[], max: number) => t.slice(0, max).map(x => `<span class="stchip"><b>${esc(x.name)}</b> <span class="small">${x.n}</span></span>`).join('');
  return `<section class="stcard stwide" id="stRep"><h3>${uiText('uiBand.toonsoortenEnAkkoorden')}</h3>
    <p class="small">${uiText('uiOverleg.over')} ${bodies.length} ${uiText('uiBand.liedjesElkLiedjeTeltEen')}</p>
    <h4>${uiText('uiBand.toonsoorten')}</h4><p class="stnever">${chips(r.keys, 24) || `<span class="small">${uiText('uiBand.nogGeenKeyIngevuld')}</span>`}</p>
    ${r.noKey ? `<p class="small">${r.noKey} ${uiText('setlist.song')}${r.noKey === 1 ? '' : 's'} ${uiText('uiBand.zonderKey')}</p>` : ''}
    <h4>${uiText('cover.chords')}</h4><p class="stnever">${chips(r.chords, 30) || `<span class="small">${uiText('uiBand.nogGeenAkkoorden')}</span>`}</p></section>`;
}

/** Gigs per month: one hue, labeled axes, a tooltip per bar, and a table view. */
export function barChart(data: { month: string; n: number }[]): string {
  const W = 600, H = 210, L = 34, R = 8, T = 18, B = 40, pw = W - L - R, ph = H - T - B;
  const max = Math.max(1, ...data.map(d => d.n)), step = Math.max(1, Math.ceil(max / 4)), top = Math.ceil(max / step) * step;
  const y = (v: number) => T + ph - (v / top) * ph, slot = pw / data.length, bw = Math.min(30, slot * 0.62);
  const label = (m: string) => { const [yy, mm] = m.split('-').map(Number); return { short: MONTHS[mm - 1], long: `${MONTHS[mm - 1]} ${yy}`, year: mm === 1 ? String(yy) : '' } };
  const peak = data.findIndex(d => d.n === max); // label only the highest bar
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  const bars = data.map((d, i) => {
    const x = L + i * slot + (slot - bw) / 2, l = label(d.month), y0 = T + ph, h = y0 - y(d.n), r = Math.min(4, h, bw / 2);
    const path = h > 0 ? `<path d="M${x},${y0}V${y(d.n) + r}Q${x},${y(d.n)} ${x + r},${y(d.n)}H${x + bw - r}Q${x + bw},${y(d.n)} ${x + bw},${y(d.n) + r}V${y0}Z"/>` : '';
    const tip = `${l.long}: ${d.n} optreden${d.n === 1 ? '' : 's'}`;
    return `<g class="stbar" tabindex="0" role="listitem" aria-label="${tip}"><title>${tip}</title><rect class="hit" x="${L + i * slot}" y="${T}" width="${slot}" height="${ph}"/>${path}
      ${i === peak && d.n > 0 ? `<text class="val" x="${x + bw / 2}" y="${y(d.n) - 5}" text-anchor="middle">${d.n}</text>` : ''}
      <text class="ax" x="${x + bw / 2}" y="${T + ph + 15}" text-anchor="middle">${l.short}</text>${l.year || i === 0 ? `<text class="ax yr" x="${x + bw / 2}" y="${T + ph + 28}" text-anchor="middle">${d.month.slice(0, 4)}</text>` : ''}</g>`;
  }).join('');
  return `<figure class="stchart"><div class="stmonths"><svg viewBox="0 0 ${W} ${H}" role="list" aria-labelledby="stGigsT">
    ${ticks.map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    <text class="ax ttl" transform="translate(10 ${T + ph / 2}) rotate(-90)" text-anchor="middle">optredens</text>
    ${bars}</svg></div>
    <output class="stread small" aria-live="polite">${uiText('uiBand.tikOpEenMaandVoor')}</output>
    <figcaption class="small">${uiText('uiBand.perMaandDeLaatste')} ${data.length} ${uiText('uiBand.maandenRepetitiesTellenNietMee')}</figcaption>
    <details><summary class="small">${uiText('uiBand.alsTabel')}</summary><table class="sttable"><thead><tr><th scope="col">${uiText('agenda.month')}</th><th scope="col">${uiText('firstday.gigs')}</th></tr></thead>
      <tbody>${data.map(d => `<tr><td>${label(d.month).long}</td><td>${d.n}</td></tr>`).join('')}</tbody></table></details></figure>`;
}

function bind(box: HTMLElement, log: Played[]) {
  const showMonth = (event: Event) => {
    const month = (event.target as Element).closest('.stbar');
    const readout = box.querySelector('.stread');
    if (month && readout) readout.textContent = month.getAttribute('aria-label');
  };
  // A month bar is tapped for its readout on a phone (its title on a desk): pointer, hover, focus and Enter (W57).
  box.querySelectorAll<SVGElement>('.stbar').forEach(bar => { bar.onfocus = showMonth; bar.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showMonth(e) } } });
  box.onclick = async e => {
    showMonth(e);
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-st]');
    if (!b) return;
    const p = log.find(x => x.id === +(b.closest<HTMLElement>('[data-id]')?.dataset.id ?? 0));
    if (b.dataset.st === 'back') { history.pushState(null, '', '/band'); dispatchEvent(new PopStateEvent('popstate')) }
    if (b.dataset.st === 'mark') markPlayed();
    if (b.dataset.st === 'edit' && p) markPlayed({ entry: p });
    if (b.dataset.st === 'del' && p) arm(b, p.items.some(i=>i.performance) ? uiText('uiAgenda.ookDeDetailsPerLiedje') : uiText('setlist.really'), async () => {
      const r = await api('DELETE', `/api/played/${p.id}?rev=${p.rev}`);
      if (r.status === 409) { toast(uiText('uiBand.deAvondIsGewijzigdControleer')); refreshPlayed(); return }
      if (!r.ok && r.status !== 404) { toast(uiText('uiBand.verwijderenLukteNiet'), 5000, 'shake'); return }
      toast(uiText('uiBand.uitHetLogboekGehaald')); refreshPlayed();
    });
  };
}

const CSS = `
.stwrap{padding:18px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:14px;max-width:1100px;align-content:start}
.sthead{grid-column:1/-1;gap:10px}.stback{display:inline-flex;align-items:center;gap:4px}
.stcard{background:var(--card);border-radius:16px;padding:16px 18px;display:grid;gap:6px;align-content:start}
.stcard h3{margin:0 0 4px}.stcard h4{margin:8px 0 2px;font-size:13px;color:var(--mut);font-weight:600}.stcard p{margin:0}
.stwide{grid-column:1/-1}
.styear{grid-column:1/-1;grid-template-columns:auto 1fr;align-items:start;gap:16px}.styear akkoord-mascot{width:84px}
.stach{list-style:none;padding:0;margin:8px 0 0;display:flex;flex-wrap:wrap;gap:6px}
.stach li{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);border-radius:999px;padding:2px 10px;font-size:13px;color:var(--mut)}
.stach li.done{color:var(--ink);border-color:var(--ink)}.stach .ic{width:15px;height:15px}
.stlist{margin:0;padding-left:22px;display:grid;gap:3px}.stlist li>*{vertical-align:baseline}.stlist li{display:list-item}
.stlist li{position:relative}.stlist li .sp{display:inline-block;width:8px}
.stlist a,.stnever a{color:inherit;min-height:28px}
.stnever{display:flex;flex-wrap:wrap;gap:5px}
.stchip{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);border-radius:8px;padding:1px 8px;font-size:13px;text-decoration:none;background:var(--bg)}
.stchip .sd{width:8px;height:8px;border-radius:50%}
.stread{display:none}.stchart{margin:0;min-width:0}.stchart svg{width:100%;height:auto;max-height:260px;display:block;overflow:visible}
.stchart .grid{stroke:var(--line);stroke-width:1}.stchart .ax{fill:var(--mut);font-size:11px}.stchart .yr{font-size:10px}
.stchart .ttl{font-size:11px}.stchart .val{fill:var(--ink);font-size:12px;font-weight:600}
.stchart path{fill:var(--acc)}.stchart .hit{fill:transparent}
.stchart .stbar{cursor:pointer}.stchart .stbar:hover .hit{fill:color-mix(in srgb,var(--ink) 7%,transparent)}.stchart .stbar:hover path,.stchart .stbar:focus path{fill:var(--ink)}.stchart .stbar:focus{outline:none}.stchart .stbar:focus .hit{stroke:var(--sup);stroke-width:2}
.sttable{border-collapse:collapse;font-size:13px;margin-top:4px}.sttable td,.sttable th{padding:2px 10px;border-bottom:1px solid var(--line);text-align:left}
.stlog{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.stlog li{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--line);border-radius:10px;background:var(--bg)}
.stlday{font-variant-numeric:tabular-nums;min-width:9em}.stnote{flex-basis:100%;white-space:pre-wrap}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@media (max-width:700px){
  .stwrap{padding:10px;gap:10px}
  .stcard{grid-template-columns:minmax(0,1fr);padding:12px;min-width:0;overflow-wrap:anywhere}
  .styear{grid-template-columns:1fr}.styear akkoord-mascot{width:52px}
  .stmonths .ax,.stmonths .val{font-size:16px}
  .stmonths .yr{font-size:14px}
  .stread{display:block;color:var(--ink);font-weight:600;margin:6px 0}
  .stchart summary,.stnever a{min-height:36px}
  .stchart summary{padding:8px 0;cursor:pointer}
  .stchip .sd{flex:none}
}
`;
