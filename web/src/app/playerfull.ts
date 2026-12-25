import { t as uiText, uiAttribute } from './i18n.ts';
// Full-screen Nu speelt. Move its actual controls into the dialog so the
// scrubber, transport, speed, A–B and volume keep the same playing context.
import { esc, toast } from './core.ts';
import { icon } from './icons.ts';
import * as P from './recplayer.ts';
import { markAt, onLine, toR, toV, type Line } from '../music/playline.ts';
import { watchTimedComments } from './reccomments.ts';
import { judged, loadJudge, ratingLine } from './judge.ts';
import { partsSlot } from './recparts.ts';
import { visualizer } from './recvisual.ts';

const narrow = matchMedia('(max-width: 980px)');
const chapter = (r: P.PRec, i: number) => r.chapters[i]?.title || `${uiText('uiLiedjes.nummer')} ${i + 1}`;
const title = (r: P.QItem) => (r.qs == null ? '' : r.chapters.find(c => c.start === r.qs)?.title) || r.name || uiText('firstcard.recording');

// A plain append disconnects mounted iframes, even within the same document.
// On older engines, only enter and leave full screen without a live embed.
export const canMovePlayer = () => typeof document.body.moveBefore === 'function';
function placePanel(host:HTMLElement,panel:HTMLElement) {
  if(canMovePlayer())host.moveBefore(panel,null);
  else host.append(panel);
}

export function fullscreen(panel: HTMLElement, bubble: HTMLElement, leave: () => void) {
  const box = document.createElement('dialog');
  box.id = 'playerFull';
  box.dataset.lvScope = '';
  box.setAttribute('aria-label', uiText('uiOpnames.nuSpeelt'));
  box.innerHTML = `<header class="pf-top">
    <div class="pf-context"></div>
    <button class="sm" data-n="visual" aria-keyshortcuts="V"></button>
    <button class="sm" data-panel aria-controls="pfPanel" aria-label="${uiAttribute('uiOpnames.wachtrijEnDetails')}">${icon('sidebar')} <span>${uiText('uiOpnames.wachtrij')}</span></button>
    <button class="sm" data-exit aria-label="${uiAttribute('uiOpnames.terugNaarNuSpeelt')}" title="${uiAttribute('uiOpnames.terugNaarNuSpeeltEsc')}" autofocus>${icon('x')}</button>
  </header>
  <div class="pf-body">
    <section class="pf-main">
      <canvas class="pf-art" aria-hidden="true"></canvas>
      <div class="pf-lane"></div>
      <div class="pf-next small"></div>
    </section>
    <aside id="pfPanel" aria-label="${uiAttribute('uiOpnames.wachtrijEnDetails')}">
      <header><h2>${uiText('uiOpnames.wachtrij')}</h2><button class="sm" data-fold aria-label="${uiAttribute('uiOpnames.wachtrijSluiten')}">${icon('x')}</button></header>
      <div class="pf-parts"></div>
      <div class="pf-rating" hidden></div>
      <div class="pf-queue"></div>
      <div class="pf-notes"></div>
    </aside>
  </div>`;
  const get = (sel: string) => box.querySelector<HTMLElement>(sel)!;
  const main = get('.pf-main'), side = get('#pfPanel'), toggle = get('[data-panel]');
  const lane = get('.pf-lane'), next = get('.pf-next'), top = get('.pf-context');
  const along=!!P.following();
  const restore: Array<()=>void>=[];
  // Only the controls travel to the side sheet. Keep the provider itself
  // on the main surface, and never reconstruct a source selector or fader.
  if(along){
    box.classList.add('pf-along');
    side.classList.add('np-along');
    for(const node of [side,toggle])node.setAttribute('aria-label',uiText('uiOpnames.meespelen'));
    get('#pfPanel h2').textContent=get('[data-panel] span').textContent=uiText('uiOpnames.meespelen');
    get('[data-fold]').setAttribute('aria-label',uiText('uiOpnames.terugNaarAfspelen'));
    for(const sel of ['#dkSources','.np-source','.np-song-tools']){
      const node=panel.querySelector<HTMLElement>(sel)!;
      const marker=document.createComment(sel);
      node.before(marker);
      side.append(node);
      restore.push(()=>marker.replaceWith(node));
    }
  }
  box.append(bubble);
  document.body.append(box);
  placePanel(main,panel);
  box.showModal();
  // Provider frames and manual clocks do not have an analysable audio node.
  let audio:HTMLAudioElement|null=null, art:ReturnType<typeof visualizer>|undefined;
  function syncVisual(){
    const next=along?document.querySelector<HTMLAudioElement>('#plAudio'):P.audioEl();
    get('[data-n=visual]').hidden=!next;
    if(next===audio)return;
    art?.close();
    audio=next;
    art=audio?visualizer(audio,box,P.mixBus()):undefined;
  }
  syncVisual();
  let current = -1, index = -2, activeChapter = -1;
  let notes: { t: number; label: string }[] = [];
  let stopComments: (() => void) | undefined;
  const rating = get('.pf-rating');
  let loaded = false;
  const recording = () => along ? P.following()?.bandSlot() : P.playing();
  function drawRating() {
    const r = recording(), selected = P.following()?.bandSlot();
    const chapter = selected ? selected.chapters.find(c => c.id === selected.chapter) : r?.chapters[activeChapter];
    // Never use the recording-wide lookup for an unmatched session chapter.
    // An unlinked stretch must not inherit another performance's notes.
    const take = loaded && r?.band && r.id === current
      ? r.take ? judged(r.id) : chapter?.song && chapter.id ? judged(r.id, chapter.id) : undefined
      : undefined;
    const html = ratingLine(take);
    rating.hidden = !html;
    rating.innerHTML = html ? `<h3>${uiText('uiOpnames.beoordeling')} ${esc(take!.title)}</h3>${html}` : '';
  }
  function syncRatings() {
    if (!box.open) return;
    loaded = true;
    drawRating();
  }
  function reload() {
    if (!document.hidden && recording()?.band) void loadJudge().then(syncRatings);
  }
  window.addEventListener('judgechange', syncRatings);
  document.addEventListener('visibilitychange', reload);
  function show(visible: boolean, focus = false) {
    side.hidden = !visible;
    toggle.setAttribute('aria-expanded', String(visible));
    const sheet = visible && narrow.matches;
    main.inert = sheet;
    get('.pf-top').inert = sheet;
    if (sheet) get('[data-fold]').focus();
    else if (focus) toggle.focus();
  }
  const layout = () => show(!narrow.matches);
  narrow.addEventListener('change', layout);
  layout();

  function moments(r: P.PRec, line: Line) {
    const source = along ? P.following()?.waveforms()[0]?.line : undefined;
    const points = [
      ...r.chapters.flatMap(c => (c.marks ?? []).map(m => ({ ...m, kind: 'flag' }))),
      ...notes.filter(m => !source || onLine(source, m.t)).map(m => ({ ...m, t:source ? toV(source,m.t) : m.t, kind:'chat' })),
    ].filter(m => onLine(line, m.t)).sort((a, b) => a.t - b.t);
    const pct = (v: number) => v * 100 / (line.length || 1);
    lane.innerHTML = (points.length ? `<div class="pf-points">${points.map(m => {
      const v = toV(line, m.t);
      return `<button data-seek="${v}" title="${P.clock(v)} · ${esc(m.label)}" aria-label="${P.clock(v)} · ${esc(m.label)}" style="left:clamp(0px,calc(${pct(v)}% - 13px),100% - 26px)">${icon(m.kind)}</button>`;
    }).join('')}</div>` : '') + (line.marks.length > 1 ? `<div class="pf-blocks">${line.marks.map(m => {
      const w = pct(toV(line, r.chapters[m.ch].end) - m.v), name = esc(chapter(r, m.ch));
      // Meespelen: a section's block repeats it (a second tap plays on). A recording's chapters are songs: a tap goes there.
      if (along) {
        const c = r.chapters[m.ch], loop = P.currentLoop(), on = !!loop && Math.abs(loop.start - c.start) < 0.05 && Math.abs(loop.end - Math.min(c.end, P.duration() || Infinity)) < 0.05;
        return `<button data-rep="${m.ch}" aria-pressed="${on}" style="left:${pct(m.v)}%;width:${w}%" title="${on ? `${name} ${uiText('uiOpnames.herhaaltTikOmDoorTe')}` : uiText('musicMsg.repeat',{name})}">${on ? icon('repeat') : ''}${name}</button>`;
      }
      return `<button data-seek="${m.v}" style="left:${pct(m.v)}%;width:${w}%" title="${name}">${name}</button>`;
    }).join('')}</div>` : '');
    lane.hidden = !lane.childElementCount;
    get('.pf-notes').innerHTML = points.length ? `<h3>${uiText('uiOpnames.markeringenEnReacties')}</h3>${points.map(m => {
      const v = toV(line, m.t);
      return `<button data-seek="${v}">${icon(m.kind)}<span>${esc(m.label)}</span><small>${P.clock(v)}</small></button>`;
    }).join('')}` : '';
  }
  function refresh(r: P.PRec, line: Line, context: string, links: string) {
    syncVisual();
    const item = recording();
    if (current !== (item?.id ?? -1)) {
      if (!loaded && item?.band) reload();
      if (!along) get('.pf-parts').innerHTML = partsSlot(r.id, 'pfParts');
      current = item?.id ?? -1;
      notes = [];
      stopComments?.();
      if (current > 0) stopComments = watchTimedComments(current, rows => {
        const rec = P.playing();
        if (rec && recording()?.id === current) { notes = rows; moments(rec, P.line()) }
      });
    }
    top.innerHTML = `<b>${context}${r.uploadedBy ? ' · ' + esc(r.uploadedBy) : ''}</b><nav>${links}</nav>`;
    const items = P.queueItems(), at = P.queueState().at;
    const rows = at < 0 ? (along ? [] : [r]) : items;
    get('.pf-queue').innerHTML = rows.map((item, i) => {
      const here = i === Math.max(0, at);
      const duration = here ? line.length : item.qe == null ? item.duration : item.qe - (item.qs || 0);
      return `<button data-item="${i}"${here ? ' aria-current="true" disabled' : ''}>
        ${here ? icon('wave') : `<small>${i + 1}</small>`}<span>${esc(title(item))}${item.via ? `<small>${esc(item.via)}</small>` : ''}</span>
        <small>${P.clock(duration)}</small></button>`;
    }).join('');
    moments(r, line);
    index = -2;
    if (!side.hidden) side.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  }
  function position(r: P.PRec, line: Line, v: number) {
    const i = markAt(line, v);
    // markAt keeps the previous marker through a gap. Ratings and song
    // links must stay within the actual chapter, even in Alles afspelen.
    const ch = line.marks[i]?.ch, span = r.chapters[ch], time = toR(line, v);
    const active = span && span.start <= time && time < span.end ? ch : -1;
    if (index === i && activeChapter === active) return;
    index = i;
    activeChapter = active;
    drawRating();
    const q = P.queueState(), item = q.at >= 0 ? P.queueItems()[q.at + 1] : undefined;
    const text = line.marks[i + 1] ? chapter(r, line.marks[i + 1].ch) : item ? title(item) : '';
    next.textContent = text ? `Hierna · ${text}` : '';
    next.hidden = !text;
    const song = P.following()?.bandSlot()?.song || r.chapters[activeChapter]?.song;
    const nav = get('.pf-context nav');
    nav.querySelector('.pf-song')?.remove();
    if (song && !nav.querySelector('a[href^="/liedjes/"]')) nav.insertAdjacentHTML('beforeend', `<a class="pf-song" data-np="go" href="/liedjes/${song}">${icon('note')} ${uiText('uiLiedjes.liedje')}</a>`);
  }
  box.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-np=go]')) { queueMicrotask(leave); return }
    const b = t.closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-exit')) leave();
    if (b.hasAttribute('data-panel') || b.hasAttribute('data-fold')) show(side.hidden, true);
    if (b.dataset.n === 'visual') art?.next();
    if (b.dataset.rep != null && P.repeatSection(+b.dataset.rep) === undefined) toast(uiText('uiOpnames.dezeSectieValtBuitenDe'), 2500);
    if (b.dataset.item != null || b.dataset.seek != null) {
      if (P.currentLoop()) P.setLoop(null);
      if (b.dataset.item != null) P.queueTo(+b.dataset.item);
      else P.seekLine(+b.dataset.seek!);
      if (narrow.matches && !side.hidden) show(false, true);
    }
  });
  const back = () => { if (narrow.matches && !side.hidden) show(false, true); else leave() };
  box.addEventListener('cancel', e => { e.preventDefault(); back() });
  return {
    refresh, position, back, cycle: () => art?.next(),
    close() {
      stopComments?.();
      window.removeEventListener('judgechange', syncRatings);
      document.removeEventListener('visibilitychange', reload);
      narrow.removeEventListener('change', layout);
      art?.close();
      box.close();
      for(const reset of restore)reset();
      placePanel(document.body,panel);
      document.body.append(bubble);
      box.remove();
    },
  };
}

export const FULL_CSS = `
#playerFull{position:fixed;inset:0;padding:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);margin:0;width:100%;height:100dvh;max-width:none;max-height:none;overflow:hidden;border:0;background:var(--bg);color:var(--ink);--pf-pad:clamp(12px,2.4vw,48px)}
#playerFull[open]{display:flex;flex-direction:column}
#playerFull .pf-top{display:flex;align-items:center;gap:8px;padding:12px var(--pf-pad);border-bottom:1px solid var(--line);background:var(--bg)}
#playerFull .pf-context{flex:1;min-width:0}
#playerFull .pf-context b,#playerFull .pf-next{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#playerFull .pf-context nav{display:flex;gap:16px}
#playerFull .pf-context a{display:inline-flex;align-items:center;gap:4px;color:var(--mut);font-size:13px}
#playerFull .pf-context a:hover{color:var(--ink)}
#playerFull .pf-top button,#pfPanel [data-fold]{min-height:44px;min-width:44px;flex-shrink:0}
#playerFull .pf-body{display:flex;flex:1;min-height:0}
#playerFull .pf-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:clamp(6px,1.3vh,16px);padding:var(--pf-pad);overflow:hidden auto;overscroll-behavior:contain}
#playerFull .pf-main>*{flex-shrink:0}
#playerFull .pf-art{display:block;flex:1 1 88px;width:100%;height:0;min-height:76px;color:var(--accent-text);border-top-color:var(--ink);border-left-color:var(--sup)}
#playerFull.pf-static .pf-art,#playerFull.pf-along:has([data-n=visual][hidden]) .pf-art{display:none}
#playerFull.pf-along .pf-main{justify-content:safe center}
#playerFull.pf-along #pfPanel{flex-shrink:0}
#playerFull.pf-along #pfPanel .np-source{margin:8px 0 16px}
#playerFull.pf-along #pfPanel .dk-tr{justify-content:start}
#playerFull.pf-along #pfPanel .dk-picks,#playerFull.pf-along #pfPanel .dk-stem{background:var(--bg)}
#playerFull.pf-along #pfPanel .dk-picks button{white-space:normal;height:auto}
#playerFull.pf-along #pfPanel button{min-height:44px}
#playerFull.pf-along #dkMedia{min-width:0}
#playerFull.pf-along #dkMedia .pl-yt{width:min(100%,max(65vh,560px))}
#playerFull.pf-along #dkMus .vc-s{display:flex}
#playerFull.pf-along .pf-body{min-width:0}
#playerFull #recNow{display:contents;animation:none}
#playerFull #recNow .np-grab,#playerFull #recNow .np-marks,#playerFull #recNow .np-h button,#playerFull #recNow .np-ctx,#playerFull #recNow .np-links,#playerFull #recNow .np-help{display:none}
#playerFull #recNow .np-wave{margin:0;height:clamp(52px,10vh,140px);touch-action:none;order:3}
#playerFull.pf-static #recNow .np-wave{flex:1 1 128px;min-height:80px}
#playerFull .pf-lane{order:2;margin-bottom:4px}
#playerFull .pf-points,#playerFull .pf-blocks{position:relative;height:32px}
#playerFull .pf-lane button{position:absolute;height:100%;min-height:0;min-width:0;overflow:hidden;text-overflow:ellipsis;border:none;border-radius:6px;padding:0 6px;font-size:13px}
#playerFull .pf-blocks button{background:color-mix(in srgb,var(--sup) 17%,var(--bg));border-right:2px solid var(--bg)}
#playerFull .pf-blocks button:nth-child(odd){background:color-mix(in srgb,var(--acc) 18%,var(--bg))}
#playerFull.pf-along .pf-blocks{height:44px}
#playerFull .pf-blocks button[aria-pressed=true]{background:var(--ink);color:var(--bg)}
#playerFull .pf-blocks button .ic{width:14px;height:14px;margin-right:4px;vertical-align:-2px}
#playerFull .pf-points button{width:26px;background:var(--bg);color:var(--accent-text);padding:0}
#playerFull .pf-lane button:is(:hover,:focus-visible){background:var(--ink);color:var(--bg);z-index:1}
#playerFull #recNow .np-ov{order:1;height:24px}
#playerFull #recNow .np-time{order:4}
#playerFull .pf-hint{margin-left:auto;font-size:12px}
#playerFull #recNow .np-h{order:5;text-align:center;touch-action:auto}
#playerFull #recNow .np-title{font:800 clamp(24px,3vw,54px)/1.15 Archivo,Inter,sans-serif}
#playerFull #recNow .np-pills .tpills{justify-content:center}
#playerFull .pf-next{order:6;text-align:center;font-size:15px}
#playerFull #recNow .np-ctl{order:7;gap:clamp(8px,1.4vw,28px)}
#playerFull #recNow .np-ctl button{min-width:58px;min-height:58px;justify-content:center;border-radius:50px}
#playerFull #recNow .np-ctl .ic{width:22px;height:22px}
#playerFull #recNow .np-ctl .np-play{min-width:80px;min-height:80px}
#playerFull #recNow .np-play .ic{width:34px;height:34px}
#playerFull #recNow .np-opts{order:8;justify-content:center}
#playerFull #recNow .np-opts button{min-height:42px}
#playerFull #recNow .vc{margin:0}
#playerFull #recNow .vc-s{width:clamp(120px,13vw,240px)}
#pfPanel{width:clamp(300px,26vw,480px);background:var(--card);border-left:1px solid var(--line);overflow:auto;overscroll-behavior:contain;padding:0 16px 16px}
#pfPanel header{position:sticky;top:0;background:var(--card);padding:12px 0;display:flex;align-items:center;justify-content:space-between;z-index:1}
#pfPanel h2{font-size:18px}
#pfPanel .pf-rating{margin:0 0 12px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--bg);overflow-wrap:anywhere}
#pfPanel .pf-rating h3{margin:0 0 8px}
#pfPanel .jline{padding:0;gap:8px}
#pfPanel .jline button{min-height:44px}
#pfPanel .jexcerpt{width:100%;white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}
#pfPanel [data-fold]{display:none}
#pfPanel button:is([data-item],[data-seek]){width:100%;display:grid;align-items:center;grid-template-columns:20px 1fr auto;gap:8px;padding:12px 8px;white-space:normal;text-align:left;background:none;border-color:transparent;overflow-wrap:anywhere}
#pfPanel small{color:var(--mut);font-size:12px;display:block;font-variant-numeric:tabular-nums}
#pfPanel button:is([data-item],[data-seek]):hover{border-color:var(--line)}
#pfPanel button[aria-current]{background:var(--bg);color:var(--accent-text);opacity:1;font-weight:650}
#pfPanel [data-seek] span{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
@media(max-width:980px){
  #pfPanel{position:absolute;inset:auto var(--safe-r) var(--safe-end) var(--safe-l);max-height:80%;width:auto;border:1px solid var(--line);border-radius:18px 18px 0 0;box-shadow:0 0 0 100vmax #0006;z-index:3}
  #pfPanel [data-fold]{display:inline-flex;justify-content:center;align-items:center}
}
@media(max-width:700px){
  #playerFull .pf-top{display:grid;grid-template-columns:1fr auto auto;gap:4px 8px;padding-block:6px}
  #playerFull .pf-context{display:contents}
  #playerFull .pf-context b{font-size:13px;white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
  #playerFull .pf-context nav{grid-row:2;grid-column:1/2;gap:4px 10px;flex-wrap:wrap}
  #playerFull .pf-context a{min-height:28px}
  #playerFull .pf-top [data-panel] span{display:none}
  #playerFull.pf-along .pf-top [data-panel] span{display:inline}
  #playerFull.pf-along .pf-top [data-panel] .ic{display:none}
  #playerFull.pf-along .pf-context nav:empty{display:none}
  #playerFull .pf-top [data-n=visual]{grid-row:2;grid-column:2/4;justify-self:end;min-height:36px}
  #playerFull .pf-context nav a{font-size:12px}
  #playerFull .pf-hint{font-size:11px}
  #playerFull #recNow .np-ctl{gap:clamp(0px,1vw,6px)}
  #playerFull #recNow .np-ctl button{min-width:0;min-height:44px;width:clamp(36px,11.4vw,52px);padding:0 2px}
  #playerFull #recNow .np-ctl .ic{width:16px;height:16px}
  #playerFull #recNow .np-ctl .np-play{min-width:54px;width:54px;min-height:54px}
  #playerFull #recNow .np-play .ic{width:26px;height:26px}
  #playerFull #recNow .vc-s{width:150px}
  #playerFull #recNow .np-opts{gap:6px}
}
@media (pointer:coarse){#playerFull #recNow .np-ctl button{min-height:44px}} /* COH-12: the same targets for a finger at any width */
@media(max-height:600px){
  #playerFull .pf-main{padding-block:8px;gap:6px}
  #playerFull .pf-top{padding-block:4px}
  #playerFull #recNow .np-ctl button{min-height:44px;min-width:40px}
  #playerFull #recNow .np-ctl .np-play{min-height:52px;min-width:52px}
  #playerFull #recNow .np-title{font-size:22px}
}`;
