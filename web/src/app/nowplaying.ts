import { PHONE } from './widths.ts';
import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { TAKEDOCK_CSS } from './takedock.ts';
import { REFLANE_CSS } from './reflane.ts';
import { t as musicText } from './i18n.ts';
import { t as pubText } from './i18n.ts';
import { partsSlot } from './recparts.ts';
// "Nu speelt": the mini player, expanded. Tap the mini player's chevron (or,
// on a phone, the mini player itself) and it grows into a panel docked where
// the mini player was (desktop) or a bottom sheet (phone, swipe down or Esc to
// collapse). It works on every page; the one <audio> element (recplayer.ts)
// keeps playing while you navigate.
//
// Everything here works on the playing context's *line* (playline.ts): one
// chapter's line is only that chapter (an overview strip above shows the whole
// recording; tap another chapter to make it the context), a whole session's
// line has its skips taken out (chapter marks with names; ±s crosses chapter
// edges, never into a skip), a take is its own timeline, the condensed
// version its own. The time shown is line time; the recording's own time is in
// the tooltip.
//
// Also here: the mini player's bar (a real scrubber), the player keys that
// work anywhere (space, ←/→, J/K/L, [ ], , .) and double-tap ±10 s on the
// expanded waveform.

import { followButton } from './volgen.ts';
import { $, esc, inspectorOpen, tipHide, toast, onTheme, full as playerTier } from './core.ts';
import { pedalPractice, onPedalPractice } from './stagepack.ts';
import { slowerRate } from '../music/recmarks.ts';
import { icon } from './icons.ts';
import * as P from './recplayer.ts';
import { toV, toR, markAt, type Line } from '../music/playline.ts';
import { drawPeaks, loadOverview, onPeaks } from './recpeaks.ts';
import { nightKey, nightHref } from './mediapure.ts';
import { studioOpen } from './recstudio.ts';
import { volHtml } from './listen.ts';
import { audioClickSlot } from './audioClick.ts';
import { pitchSlot } from './playstate.ts';
import { speedPicker, audioRates } from './speed.ts';
import { waveGestures, waveHint } from './wavegesture.ts';
import { transport } from './playercontrols.ts';
import { PRESETS } from '../music/parts.ts';
import { fullscreen, FULL_CSS, canMovePlayer } from './playerfull.ts';
import { byPointer } from './touch.ts';

const clock = P.clock;
/** The keys, for the help in the panel (and docs/UX.md). */
export const NP_KEYS: [string, string][] = uiTable(() => ([
  [uiText('chart.space'), uiText('uiOpnames.afspelenPauzeren')],
  ['← / →', uiText('uiOpnames.n5SecondenTerugVooruit')],
  [uiText('uiOpnames.shift'), uiText('uiOpnames.n15SecondenTerugVooruit')],
  [uiText('uiOpnames.jL'), uiText('uiOpnames.n10SecondenTerugVooruit')],
  ['K', uiText('learn.pause')],
  [', / .', uiText('uiOpnames.n1SecondeTerugVooruit')],
  ['[ / ]', uiText('uiOpnames.vorigVolgendHoofdstuk')],
  ['R', uiText('uiOpnames.herhaalHetHoofdstukOfDe')],
  [uiText('uiOpnames.shiftR'), uiText('uiOpnames.eenStapLangzamerDeToonhoogte')],
  ['↑ / ↓', uiText('uiOpnames.volume5HarderZachterMet')],
  ['Esc', uiText('uiOpnames.nuSpeeltKleinerMaken')],
  [uiText('uiOpnames.fV'), uiText('uiOpnames.vergrotenOfTerugWisselBeeld')],
  ['Golfvorm', waveHint],
  ['Dubbeltik', uiText('uiOpnames.opDeGolfvormLinks10')],
]));

let open = false, help = false;
let full: ReturnType<typeof fullscreen> | null = null;
let contextKey = '';
// The waveform node is replaced on a player state event (including pause).
// Keep touch gestures for the lifetime of the displayed chapter instead.
let taps: { at: number; side: number; acc: number; from: number; item: ReturnType<typeof P.playing> } | null = null;
let single = 0;
function resetTaps() {
  clearTimeout(single);
  taps = null;
}
let el: HTMLElement, wave: HTMLElement, cv: HTMLCanvasElement, bub: HTMLElement;
let drag: { v: number; host: 'wave' | 'mini'; from?: number } | null = null;
let bubT = 0;
let abA: number | null = null; // A set (recording time), waiting for B
let waveKey = '';
const phone = matchMedia(PHONE);


// ---------- the context, in words ----------
const dayText = (d: string) => { const x = new Date(d + 'T12:00'); return isNaN(+x) ? d : x.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }) };
const chTitle = (r: P.PRec, i: number) => r.chapters[i]?.title || `${uiText('uiLiedjes.nummer')} ${i + 1}`;
const recName = (r: P.PRec) => r.name || (r.day ? `${uiText('firstcard.recording')} ${dayText(r.day)}` : uiText('firstcard.recording'));

/** The context line ("Hoofdstuk 7 van Repetitie vr 12 dec"), the title and the links (take or recording, sessie, song). */
function describe(r: P.PRec, l: Line): { ctx: string; title: string; links: string } {
  const kind = P.ctxKind(), v = toV(l, P.pos()), mk = l.marks[markAt(l, v)], here = mk ? chTitle(r, mk.ch) : '';
  const q = P.queueState(), inQ = q.at >= 0 && q.items.length > 1;
  const recLink = !full && r.id > 0 ? `<a href="/opnames/${r.id}" data-np="go">${esc(recName(r))}</a>` : esc(recName(r));
  let ctx = '', title = recName(r);
  switch (kind) {
    case 'take': ctx = `${uiText('context.take')}${r.day ? ` · ${esc(dayText(r.day))}` : ''}`; break;
    case 'chapter': {
      const i = P.boundChapter();
      ctx = i >= 0 ? uiText('musicMsg.chapter',{ n:i+1, recording:recLink }) : `${uiText('uiOpnames.eenStukVan')} ${recLink}`;
      title = i >= 0 ? chTitle(r, i) : here || title;
      break;
    }
    case 'session': ctx = full ? `${uiText('uiOpnames.heleOpnamePunt')} ${recLink}` : `${uiText('uiOpnames.heleOpnameZonderOvergeslagenStukken')} ${recLink}`; title = here || title; break;
    case 'short': ctx = `Ingekorte versie · ${recLink}`; title = here || title; break;
    default: ctx = `${r.skips.length ? uiText('uiOpnames.heleOpnameOokDeOvergeslagen') : uiText('uiOpnames.heleOpname')}${r.chapters.length ? ` · ${recLink}` : ''}`; title = here && here !== title ? here : title;
  }
  const preview = P.currentPreview();
  if (r.release) ctx = esc(r.release.owner);
  if (preview) ctx = esc(preview.context);
  if (inQ) ctx = `${q.at + 1} ${uiText('uiAgenda.van')} ${q.items.length} in de rij · ` + ctx;
  const links: string[] = [];
  if (r.release) {
    const x = r.release;
    links.push(`<a href="${esc(x.page)}" data-np="go">${pubText('firstcard.goRelease')}</a>`);
    if (x.followed === false) links.push(followButton(x.card ? 'card' : 'band', x.card || x.band, false, x.owner));
  }
  if (r.id > 0) links.push(`<a href="/opnames/${r.id}" data-np="go">${icon('wave')} ${kind === 'take' ? uiText('uiOpnames.naarDeTake') : uiText('uiOpnames.naarDeOpname')}</a>`);
  if (r.id > 0 && r.day && (full || kind !== 'take')) links.push(`<a href="${nightHref(nightKey(r.day, r.part, r.event), playerTier())}" data-np="go">${icon('calendar')} ${uiText('uiOpnames.avond')}</a>`);
  const song = kind === 'chapter' ? (r.chapters[P.boundChapter()] as { song?: number } | undefined)?.song : kind === 'take' ? r.song : undefined;
  if (song) links.push(`<a href="/liedjes/${song}" data-np="go">${icon('note')} ${uiText('uiLiedjes.liedje')}</a>`);
  return { ctx, title, links: links.join('') };
}

function timelineBar(chapter: boolean, r?: P.PRec, l?: Line) {
  return `<div class="np-wave" role="slider" tabindex="0" aria-label="${uiAttribute('live.position')}${chapter ? ` ${uiText('uiOpnames.inHetHoofdstuk')}` : ''}" aria-description="${waveHint}" aria-valuemin="0">
      <canvas></canvas><i class="np-played"></i><i class="np-loop" hidden></i><div class="np-marks">${l?.marks.map(m => `<span class="np-mk" style="left:${l!.length ? (m.v / l!.length) * 100 : 0}%" data-ch="${m.ch}"><b>${esc(chTitle(r!, m.ch))}</b></span>`).join('') || ''}</div><i class="np-head"></i>
    </div>`;
}

function loopButtons(l: Line) {
  const loop = P.currentLoop();
  return `<span class="np-ab">${loop ? `<button class="sm on" data-n="abx" aria-pressed="true" data-tip="${uiAttribute('uiOpnames.herhalenUitzetten')}">${icon('repeat')} ${clock(toV(l, loop.start))}–${clock(toV(l, loop.end))} ${uiText('uiOpnames.lusUit')}</button>`
        : `<button class="sm" data-n="ab" aria-pressed="${abA !== null}" data-tip="${abA === null ? uiText('uiOpnames.herhalenZetAOpDeze') : uiText('uiOpnames.zetBHerhaalVanA')}">${icon('repeat')} ${abA === null ? 'A–B' : uiText('musicMsg.setB',{time:clock(toV(l, abA))})}</button>${abA !== null ? `<button class="sm" data-n="abx" aria-label="${uiAttribute('uiOpnames.aWissen')}">${icon('x')}</button>` : ''}`}</span>`;
}

// Keep the order identical. Practice preserves these nodes during source
// changes, updating the available rates and the loop label in place.
function audioOptions(line?: Line) {
  return speedPicker(line ? 'npRate' : 'dkRate', line ? P.playSpeed() : 1)
    + pitchSlot() + audioClickSlot() + (line ? loopButtons(line) : '<span id="dkAB"></span>');
}

/** Both modes use the same direct children of #recNow. Recording state
 * changes can rebuild them. A song session keeps them mounted until close
 * because recreating a provider iframe would restart the performance. */
type Panel = {
  context:string; title:string; pills?:string; overview?:string; lanes?:string; time:string;
  unit:string; options:string; extra?:string; song?:boolean; chapter?:boolean;
  recording?:P.PRec; line?:Line;
};
function markup(p:Panel) {
  return `<div class="np-grab" aria-hidden="true"></div>
    <header class="np-h">
      <button type="button" class="sm np-move" aria-label="${uiAttribute('uiOpnames.spelerVerplaatsen')}" aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home" data-tip="${byPointer(uiText('uiOpnames.sleepOfGebruikDePijltjestoetsen'), uiText('uiOpnames.sleepOmTeVerplaatsenTik'))}">${icon('move')}</button>
      <div class="np-t">${p.context}<b class="np-title">${esc(p.title)}</b>${p.pills?`<span class="np-pills">${p.pills}</span>`:''}</div>
      <button class="sm" data-n="full" aria-keyshortcuts="F" aria-label="${uiAttribute('uiOpnames.vergroten')}" data-tip="${uiAttribute('uiOpnames.vergrotenF')}">${icon('fullscreen')}<span>${uiText('uiOpnames.vergroten')}</span></button>
      ${p.song?'':`<button class="sm np-q" data-n="keys" aria-label="${uiAttribute('uiOpnames.sneltoetsen')}" aria-expanded="${help}" data-tip="${uiAttribute('uiOpnames.sneltoetsen')}">?</button>`}
      <button class="sm" ${p.song?'id="dkMin"':''} data-n="collapse" aria-label="${uiAttribute('uiOpnames.nuSpeeltKleinerMaken')}" data-tip="${uiAttribute('uiOpnames.kleinerEsc')}">${icon('down')}</button>
      <button class="sm" data-n="close" data-a="close" aria-label="${uiAttribute('uiOpnames.stoppenEnSluiten')}" data-tip="${uiAttribute('uiOpnames.stoppenEnSluiten')}">${icon('x')}</button>
    </header>
    ${p.song?'<section id="dkReview" hidden></section>':''}
    ${p.overview||''}
    ${timelineBar(!!p.chapter,p.recording,p.line)}
    ${p.lanes||''}
    <div class="np-time">${p.time}</div>
    ${transport(p.unit,P.isPlaying(),p.song ? 'along' : 'recording')}
    <div class="np-opts" ${p.song?'id="dkOpts"':''}>${p.options}</div>
    ${p.extra||''}`;
}
function attachTimeline() {
  if (drag?.host === 'wave' && !wave.isConnected) { drag = null; hideBubble() }
  bindPosition(el.querySelector<HTMLButtonElement>('.np-move')!);
  wave = el.querySelector('.np-wave')!;
  cv = wave.querySelector('canvas')!;
  sizeWatch.disconnect(); sizeWatch.observe(wave);
  bindWave();
  waveKey = '';
}

// Only the handle takes pointer capture. Seeking, source selection and the
// phone's swipe gesture never initiate a move. CSS clamps the offset when
// the panel grows, the inspector opens or the viewport changes.
function bindPosition(handle: HTMLButtonElement) {
  function position() {
    const rect = el.getBoundingClientRect();
    return { x: rect.left - el.offsetLeft, y: rect.top - el.offsetTop };
  }
  function move(x: number, y: number) {
    el.style.setProperty('--move-x', Math.round(x) + 'px');
    el.style.setProperty('--move-y', Math.round(y) + 'px');
  }
  let moved = false;
  handle.onpointerdown = e => {
    if (e.button !== 0 || !e.isPrimary || phone.matches) return;
    const start = position();
    moved = false;
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove = m => {
      if (m.pointerId !== e.pointerId) return;
      const dx = m.clientX - e.clientX, dy = m.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      move(start.x + dx, start.y + dy);
    };
    handle.onpointercancel = () => move(start.x, start.y);
    handle.onlostpointercapture = () => {
      handle.onpointermove = handle.onpointercancel = handle.onlostpointercapture = null;
    };
  };
  handle.onclick = e => {
    if (moved && e.detail) return;
    const {x, y} = position();
    move(x < -1 ? 0 : -el.offsetLeft, y);
  };
  handle.onkeydown = e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const {x, y} = position(), step = e.shiftKey ? 80 : 24;
    switch (e.key) {
      case 'Home': move(0, 0); break;
      case 'ArrowLeft': move(x - step, y); break;
      case 'ArrowRight': move(x + step, y); break;
      case 'ArrowUp': move(x, y - step); break;
      case 'ArrowDown': move(x, y + step); break;
      default: return;
    }
    e.stopPropagation();
    e.preventDefault();
  };
}

let actions:AbortController|undefined;
export function mountAlong(folded:boolean) {
  el.classList.add('np-along');
  el.classList.remove('np-preview');
  el.classList.toggle('np-folded',folded);
  open=!folded;
  el.innerHTML=markup({
    song:true, title:uiText('uiOpnames.meespelen'), unit:'sectie',
    // G25 B3: Takes ▾ beside the source chip opens the picker on the song's takes (follow.ts shows it when there are any).
    context:`<span class="dk-ctxrow"><button id="dkSources" data-a="sources" aria-controls="dkSrc" aria-expanded="true" data-tip="${uiAttribute('uiOpnames.geluidsbronKiezen')}"><span class="np-ctx"></span>${icon('down')}</button><button type="button" id="dkTakes" class="sm dk-takesbtn" data-a="takes" aria-controls="dkSrc" aria-expanded="false" aria-label="${uiAttribute('takeReach.chip')}" data-tip="${uiAttribute('takeReach.chipTip')}" hidden>${icon('wave')}<span class="dk-takesl"> ${uiText('takeReach.chip')}</span>${icon('down')}</button></span>`,
    overview:`<div class="np-source">
        <div id="dkSrc" class="dk-src" role="group" aria-label="${uiAttribute('uiOpnames.geluidsbron')}"></div>
        <input type="file" id="dkFile" accept="audio/*,video/*" hidden>
        <div id="dkTakeInfo" class="small" hidden></div>
        <div class="dk-row np-timing">
          <span id="dkTiming" class="small" hidden></span>
          <button class="sm" data-a="align" id="dkAlign" hidden>${uiText('uiOpnames.timing')}</button>
          <button class="sm" data-a="copyTiming" id="dkCopyTiming" hidden>${uiText('uiOpnames.beginVanaf')}</button>
          <button class="sm" id="dkOrig" data-a="orig" data-tip="${uiAttribute('uiOpnames.naarDeOrigineleOpname')}" hidden>${icon('flag')} ${uiText('uiOpnames.origineelAlsKlok')}</button>
        </div>
      </div>
      <div id="dkMedia" class="dk-media"></div>
      <div id="dkNote" class="dk-note small" role="status" hidden></div>
      <div id="dkHint" class="small" hidden>${uiText('uiOpnames.dezeSpelerGeeftGeenPositie')}</div>
      <div id="dkNoFollow" class="small" hidden>${uiText('uiOpnames.spotifyLooptNietMee')}</div>`,
    // G25 B3: a take picked under Takes shows its lane and composer right under the waveform (takedock.ts);
    // G25 B7: the song's YouTube or Spotify original its reference lane, with the band's remarks on it (reflane.ts).
    lanes:`<div id="dkLanes" class="dk-lanes" hidden></div>`,
    time:`<span id="dkTime" class="dk-time"></span><button class="sm dk-sec" id="dkSec" data-a="loop" aria-pressed="false" aria-keyshortcuts="R" disabled>${icon('repeat')}<span class="dk-secn">·</span><span class="dk-secr" hidden></span></button><button class="sm" id="dkSlow" data-a="slower" aria-keyshortcuts="Shift+R" data-tip="${uiAttribute('uiOpnames.eenStapLangzamerDeToonhoogte2')}" hidden>${uiText('learn.slower')} <b>100%</b></button><button class="sm" id="dkMore" data-n="more" aria-label="${uiAttribute('uiOpnames.meerAfspeelopties')}" aria-controls="dkOpts dkTools" aria-expanded="false">${uiText('firstday.more')}</button>`,
    options:`<div id="dkPrac" class="dk-row" hidden>
        ${audioOptions()}
      </div>
      <button class="sm" id="dkSing" data-a="sing" data-tip="${uiAttribute('uiOpnames.deTekstGrootInBeeld')}" hidden>${icon('mic')} ${uiText('uiOpnames.meezingen')}</button>
      <button class="sm" id="dkTap" data-a="meetikken" data-tip="${uiAttribute('uiOpnames.tikDe1VanElke')}" hidden>${icon('metro')} ${uiText('landing.hTap')}</button>
      <span id="dkMus"></span>`,
    extra:`<div id="dkTools" class="np-song-tools">
      <div class="dk-row dk-tr">
        <button class="sm" id="dkCount" data-a="count" data-tip="${uiAttribute('uiOpnames.eenMaatAftellenVoorHet')}">${uiText('uiOpnames.aftellen')}</button>
        <span class="dk-grp" data-tip="${uiAttribute('uiOpnames.tempoEnMaatsoort')}"><button class="sm" data-a="slower" aria-label="${uiAttribute('learn.slower')}">−</button><b id="dkBpm"></b><span class="small">bpm <span id="dkMeter"></span></span><button class="sm" data-a="faster" aria-label="${uiAttribute('learn.faster')}">+</button><button class="sm" data-a="tap" data-tip="${uiAttribute('uiOpnames.tikEenPaarKeerMee')}">${uiText('uiOpnames.tik')}</button></span>
        <span id="dkTempoActions" class="dk-grp">
          <span id="dkTempoFrom" class="small"></span>
          <span id="dkPattern" class="small" hidden></span>
          <button class="sm" data-a="pattern" hidden>${uiText('uiOpnames.klikInstellen')}</button>
          <span id="dkLatency" class="small" hidden></span>
          <button class="sm" data-a="tempo-reset" hidden>${uiText('uiOpnames.herstel')}</button>
          <button class="sm" data-a="tempo-save" hidden>${uiText('uiOpnames.alsLiedtempoBewaren')}</button>
          <button class="sm" data-a="tempo-forget" hidden>${uiText('uiOpnames.conceptWeg')}</button>
        </span>
        <span class="dk-klik"><span class="vc-l" aria-hidden="true">${uiText('landing.laneClick')}</span><input type="range" id="dkVol" min="0" max="1" step="0.05" aria-label="${uiAttribute('uiOpnames.volumeVanDeKlik')}" data-tip="${uiAttribute('uiOpnames.volumeVanDeKlikDe')}"></span>
      </div>
      <label id="dkPartLabel" hidden>${musicText('music.stems')} <select id="dkTakePart">${Object.entries(PRESETS).map(([k, label]) => `<option value="${k}">${label}</option>`).join('')}</select></label>
      <div class="dk-row dk-mix" id="dkMix" hidden></div>
    </div>`,
  });
  attachTimeline();
  el.scrollTop=0;
  resetTaps(); contextKey=''; abA=null;
  return el;
}

/** Full screen puts the existing song tools in its side panel. Delegate to
 * the same handlers in both places, only for this playback session. */
export function listenAlong(run:(e:MouseEvent)=>void) {
  actions?.abort();
  actions=new AbortController();
  document.addEventListener('click',e=>{
    const t=e.target as HTMLElement;
    if(!t.closest('#recNow.np-along,#playerFull.pf-along #pfPanel'))return;
    if(full&&(t.closest('[data-a=align],[data-a=copyTiming],[data-a=sing],[data-src=addlink]')||
      (!canMovePlayer()&&t.closest('[data-src^=m]:not([data-src=metro])'))))toggleFull();
    run(e);
  },{signal:actions.signal});
}
export function unmountAlong() {
  actions?.abort(); actions=undefined;
  closeFull();
  sheetReturn = undefined;
  resetTaps(); sizeWatch.disconnect();
  el.replaceChildren();
  el.hidden=true;
  document.body.classList.remove('np-open');
  delete el.dataset.choice;
  el.style.removeProperty('--move-x');
  el.style.removeProperty('--move-y');
  el.inert=false;
  el.classList.remove('np-along','np-folded','np-more','dk-emb','np-clock');
}

function drawAlong(r: P.PRec) {
  const collapsed = !open;
  el.inert = collapsed;
  el.hidden = collapsed && !el.querySelector('iframe');
  el.classList.toggle('np-folded', collapsed);
  document.body.classList.toggle('np-open', open);
  syncMiniBtn();
  const finite = P.duration() > 0;
  wave.hidden = !finite;
  el.classList.toggle('np-clock', !sources(r).length);
  el.querySelector<HTMLButtonElement>('[data-n=full]')!.hidden = !canMovePlayer() && !!el.querySelector('iframe');
  if (!open) closeFull();
  if (!open) return;
  const l = P.line(), marks = wave.querySelector('.np-marks')!;
  const choice = el.dataset.choice || '';
  if (choice !== contextKey) { abA = null; contextKey = choice }
  // The section repeat button already clears any active loop.
  const ab = $('dkAB');
  ab.hidden = !finite || !!P.currentLoop();
  if (!ab.hidden) ab.innerHTML = loopButtons(l);
  // Estimated section spans may change with a tap-tempo or text edit.
  marks.innerHTML = l.marks.map((m, i) => {
    const end = l.marks[i+1]?.v ?? l.length;
    return `<span class="np-mk" style="left:${m.v / l.length * 100}%;width:${(end-m.v)/l.length*100}%" data-ch="${m.ch}"><b>${esc(m.title)}</b></span>`;
  }).join('');
  waveKey = '';
  const source=P.following()!.source();
  full?.refresh(r,l,source==='Meespelen'?source:uiText('uiShell.meespelen2')+' '+esc(source),'');
  drawWave(); tick();
}

// ---------- drawing ----------
/** Shown: expanded, and the mini player would show (including on the recording's own page). */
const wanted = () => open && !!P.playing() && P.loaded() && !$('recMini').hidden;
function draw() {
  const r = P.playing();
  if (!el) return;
  if (r && P.following() && el.classList.contains('np-along')) { drawAlong(r); return }
  el.inert = false;
  el.classList.remove('np-along', 'np-folded');
  if (!r) {
    el.style.removeProperty('--move-x');
    el.style.removeProperty('--move-y');
  }
  if (!r || !wanted()) { resetTaps(); closeFull(); el.hidden = true; document.body.classList.remove('np-open'); syncMiniBtn(); return }
  el.classList.toggle('np-preview', !!P.currentPreview());
  el.hidden = false; document.body.classList.add('np-open');
  if (!drag) { clearTimeout(bubT); bub.hidden = true }
  const l = P.line(), kind = P.ctxKind(), d = describe(r, l), q = P.queueState(), inQ = q.at >= 0 && q.items.length > 1;
  const key = `${r.id}:${l.lo}:${l.hi}:${q.at}`;
  if (contextKey !== key) { resetTaps(); abA = null; drag = null; contextKey = key }
  const ov = kind === 'chapter' && r.chapters.length > 1 && P.duration() > 0;
  const unit = P.currentPreview() ? '' : r.release ? (inQ ? pubText('publish.releaseItem') : '') : inQ ? 'take' : kind === 'take' ? '' : 'hoofdstuk';
  // A redraw keeps the keyboard focus on the same control.
  const f = document.activeElement as HTMLElement | null;
  const fk = f && el.contains(f) ? (f.id === 'npRate' ? '#npRate' : f.classList.contains('np-wave') ? '.np-wave' : f.dataset.n ? `[data-n="${f.dataset.n}"]${f.dataset.i ? `[data-i="${f.dataset.i}"]` : ''}${f.dataset.v ? `[data-v="${f.dataset.v}"]` : ''}` : '') : '';
  el.innerHTML=markup({
    context:`<span class="np-ctx">${d.ctx}</span>`, title:d.title, pills:r.pills,
    unit, chapter:kind==='chapter', recording:r, line:l,
    overview:ov ? `<div class="np-ov" role="group" aria-label="${uiAttribute('uiOpnames.hoofdstukkenVan')} ${esc(recName(r))}">${r.chapters.map((c, i) => {
      const D = P.duration(), a = (c.start / D) * 100, w = Math.max(0.8, ((c.end - c.start) / D) * 100), cur = i === P.boundChapter();
      return `<button class="np-ovc${cur ? ' on' : ''}" data-n="ch" data-i="${i}" style="left:${a}%;width:${w}%" aria-label="${uiAttribute('uiOpnames.hoofdstuk')} ${i + 1}: ${esc(chTitle(r, i))}"${cur ? ' aria-current="true"' : ''} data-tip="${i + 1}. ${esc(chTitle(r, i))}"></button>`;
    }).join('')}<i class="np-ovh"></i></div>` : '',
    time:`<span class="np-pos" data-tip=""></span><span class="np-len"></span>${full ? `<span class="pf-hint">${uiText('uiOpnames.sleepOmTeHerhalen')}</span>` : ''}<span class="np-rem"></span>`,
    options:`${audioOptions(l)}
      ${full || r.release ? '' : partsSlot(r.id, 'npParts')}
      ${volHtml({ id: 'npVol', kind: full ? 'inline' : 'auto' })}
      ${r.skips.length || r.short ? `<label class="chk small" data-tip="${uiAttribute('uiOpnames.ookDeOvergeslagenStukkenPraten')}"><input type="checkbox" data-n="all"${P.playAll() ? ' checked' : ''}> ${uiText('firstchannel.play')}</label>` : ''}`,
    extra:`${d.links ? `<nav class="np-links small" aria-label="${uiAttribute('uiOpnames.gaNaar')}">${d.links}</nav>` : ''}
    ${help ? `<dl class="np-help small">${NP_KEYS.map(([k, t]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(t)}</dd>`).join('')}</dl>` : ''}`,
  });
  attachTimeline();
  if (fk) el.querySelector<HTMLElement>(fk)?.focus({ preventScroll: true });
  full?.refresh(r, l, d.ctx, d.links);
  drawWave();
  tick();
  syncMiniBtn();
}

function syncMiniBtn() { document.querySelector('#recMini [data-m=expand]')?.setAttribute('aria-expanded', String(open)) }

// Every uploaded source uses the same server peaks. Never use a follow
// session's temporary player ID, or a stale response for an earlier track.
function sources(r: P.PRec): P.WaveSource[] {
  return P.following()?.waveforms() ?? (r.id > 0 ? [r] : []);
}
async function overview(source: P.WaveSource) {
  const current = () => open && !!P.playing() && sources(P.playing()!).includes(source);
  if (await loadOverview(source, current)) {
    waveKey = '';
    drawWave();
  }
}

/** The waveform of the line (static; the played part, head and loop are elements on top). */
function drawWave() {
  const r = P.playing();
  if (!open || !r || !cv?.isConnected) return;
  const l = P.line(), W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1;
  if (!W || !H) return;
  const audio = sources(r);
  const key = `${audio.map(s => s.id + ':' + s.duration + ':' + s.peaks?.length)}|${r.id}|${l.lo}|${l.hi}|${l.length}|${l.gaps.length}|${W}x${H}|${r.peaks?.length ?? 0}`;
  if (key === waveKey) return;
  waveKey = key;
  if (l.length) for (const source of audio) void overview(source);
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  if (!l.length) return;
  const cs = getComputedStyle(cv), ink = cs.color, x = (v: number) => (v / l.length) * W;
  // chapters on the line: alternating bands
  l.marks.forEach((m, k) => {
    const a = x(m.v), b = x(l.marks[k + 1]?.v ?? l.length);
    g.fillStyle = m.ch % 2 ? '#2f6fd6' : '#e2462c'; g.globalAlpha = 0.08; g.fillRect(a, 0, b - a, H);
  });
  g.globalAlpha = 1;
  g.fillStyle = ink;
  const step = l.length / W;
  for (const source of audio) {
    // A chapter played on the sheet has two clocks. Project the displayed
    // second back through the same cuts the audio uses before sampling.
    const raw = source.line ?? l;
    drawPeaks(g, { id: source.id, peaks: source.peaks, duration: source.duration || P.duration(),
      W, mid: H / 2, amp: H / 2 - 4, seconds: l.length,
      at: c => { const t0 = toR(raw, c * step); return [t0, Math.min(t0 + step, raw.hi)] } });
  }
  // where skips were taken out: a short dotted seam
  g.fillStyle = cs.borderTopColor || ink; g.globalAlpha = 0.7;
  const raw = audio[0]?.line ?? l;
  for (const gp of raw.gaps) { const sx = Math.round(x(toV(raw, gp.start))); if (sx <= 0 || sx >= W) continue; for (let y = 2; y < H; y += 6) g.fillRect(sx, y, 1, 3) }
  g.globalAlpha = 1;
}

/** Position, time, head, played part, the mini bar: every tick. */
function tick() {
  const r = P.playing();
  if (!r) return;
  const l = P.line(), v = drag ? drag.v : toV(l, P.pos()), L = l.length || 0, f = L ? Math.max(0, Math.min(1, v / L)) : 0;
  const mk = l.marks[markAt(l, v)], name = mk ? chTitle(r, mk.ch) : '';
  const text = `${clock(v)} ${uiText('uiAgenda.van')} ${clock(L)}${name ? `, ${name}` : ''}`;
  const real = toR(l, v);
  // the mini player's bar
  const mb = document.querySelector<HTMLElement>('#recMini .rmbar');
  if (mb) {
    mb.hidden = !L;
    mb.style.setProperty('--f', String(f));
    mb.setAttribute('aria-valuemin', '0'); mb.setAttribute('aria-valuemax', String(Math.round(L))); mb.setAttribute('aria-valuenow', String(Math.round(v)));
    mb.setAttribute('aria-valuetext', text);
  }
  if (!open || el.hidden || !wave?.isConnected) return;
  full?.position(r, l, v);
  wave.style.setProperty('--f', String(f));
  wave.setAttribute('aria-valuemax', String(Math.round(L))); wave.setAttribute('aria-valuenow', String(Math.round(v))); wave.setAttribute('aria-valuetext', text);
  const loop = P.currentLoop(), lp = el.querySelector<HTMLElement>('.np-loop')!;
  if (drag?.from != null && L) {
    lp.hidden = false;
    lp.style.left = Math.min(drag.from, drag.v) / L * 100 + '%';
    lp.style.width = Math.abs(drag.from - drag.v) / L * 100 + '%';
  }
  else if (loop && L) { lp.hidden = false; lp.style.left = (toV(l, loop.start) / L) * 100 + '%'; lp.style.width = ((toV(l, loop.end) - toV(l, loop.start)) / L) * 100 + '%' }
  else if (abA !== null && L) { lp.hidden = false; lp.style.left = (toV(l, abA) / L) * 100 + '%'; lp.style.width = '2px' }
  else lp.hidden = true;
  if (P.following()) {
    if (drag) $('dkTime').textContent = `${clock(v)} / ${clock(L)}`;
    el.querySelectorAll<HTMLElement>('.np-mk').forEach(m => m.classList.toggle('on', !!mk && +m.dataset.ch! === mk.ch));
    return;
  }
  const pe = el.querySelector<HTMLElement>('.np-pos')!;
  pe.textContent = clock(v);
  const tip = `${uiText('uiOpnames.inDeOpname')} ${clock(real)} ${uiText('uiAgenda.van')} ${clock(P.duration())}`;
  pe.dataset.tip = tip; pe.title = tip;
  el.querySelector('.np-len')!.textContent = ` ${uiText('uiAgenda.van')} ${clock(L)}`;
  el.querySelector('.np-rem')!.textContent = `−${clock(L - v)}`;
  const t = el.querySelector('.np-title');
  if (t && P.ctxKind() !== 'chapter' && P.ctxKind() !== 'take') { const want = name || recName(r); if (t.textContent !== want) t.textContent = want }
  const pb = el.querySelector('.np-play');
  if (pb && pb.getAttribute('data-p') !== String(P.isPlaying())) { pb.setAttribute('data-p', String(P.isPlaying())); pb.innerHTML = icon(P.isPlaying() ? 'pause' : 'play') }
  const oh = el.querySelector<HTMLElement>('.np-ovh');
  if (oh && P.duration()) oh.style.left = (P.pos() / P.duration()) * 100 + '%';
  el.querySelectorAll<HTMLElement>('.np-mk').forEach(m => m.classList.toggle('on', !!mk && +m.dataset.ch! === mk.ch));
}

// ---------- scrubbing ----------
function bubble(text: string, x: number, y: number) {
  bub.textContent = text; bub.hidden = false;
  const w = bub.offsetWidth;
  bub.style.left = Math.max(6, Math.min(innerWidth - w - 6, x - w / 2)) + 'px';
  bub.style.top = Math.max(6, y - 40) + 'px';
}
const hideBubble = (ms = 0) => { clearTimeout(bubT); bubT = window.setTimeout(() => { bub.hidden = true }, ms) };

/** Show a preview during the drag. Seek or repeat on release. */
function scrubber(host: HTMLElement, kind: 'wave' | 'mini') {
  function seek(v: number) {
    if (kind === 'wave' && P.currentLoop()) P.setLoop(null);
    P.seekLine(v);
    tick();
  }
  waveGestures(host, (e, box) => {
    const l = P.line(), touch = e.pointerType !== 'mouse';
    if (!l.length) return;
    if (!touch || kind === 'mini') resetTaps();
    const vAt = (x: number) => x / box.width * l.length;
    const start = vAt(Math.max(0, Math.min(box.width, e.clientX - box.left)));
    return {
      head: kind === 'mini' ? null : toV(l, P.pos()) / l.length * box.width,
      preview(x, mode) {
        if (mode !== 'tap') resetTaps();
        drag = { v: vAt(x), host: kind, from: mode === 'loop' ? start : undefined };
        const mk = l.marks[markAt(l, drag.v)], r = P.playing();
        bubble(`${clock(drag.v)}${mk && r ? ` · ${chTitle(r, mk.ch)}` : ''}`, box.left + x, box.top);
        tick();
      },
      cancel() { drag = null; resetTaps(); hideBubble(); tick() },
      finish(x, mode, u) {
        const v = vAt(x);
        drag = null;
        if (touch && mode === 'tap' && kind === 'wave') { tap(u.clientX, box, v, u.timeStamp); return }
        resetTaps(); hideBubble(500);
        const range = mode === 'loop' && rangeIn(l, toR(l, start), toR(l, v));
        if (range) { abA = null; P.setLoop(range); P.seekLine(Math.min(start, v)); tick() }
        else seek(v);
      },
    };
  });
  // Double-tap (touch): left half −10 s, right half +10 s; more taps add up. A single tap seeks there
  // (after a moment; a second tap counts from where the first one found the player).
  function tap(cx: number, box: DOMRect, v: number, now: number) {
    const item = P.playing(), side = cx < box.left + box.width / 2 ? -1 : 1;
    if (taps && taps.item === item && now - taps.at < 500 && taps.side === side) {
      clearTimeout(single);
      taps = { ...taps, at: now, acc: taps.acc + 10 };
      const l = P.line();
      seek(toV(l, taps.from) + side * taps.acc);
      bubble(`${side < 0 ? '−' : '+'}${taps.acc} s`, box.left + box.width * (side < 0 ? 0.25 : 0.75), box.top + box.height / 2);
      hideBubble(800); tick();
      return;
    }
    taps = { at: now, side, acc: 0, from: P.pos(), item };
    clearTimeout(single);
    single = window.setTimeout(() => {
      if (item === P.playing() && open && wave?.isConnected) seek(v);
    }, 300);
  }
  host.onkeydown = e => {
    const l = P.line();
    const go: Record<string, () => void> = {
      ArrowLeft: () => P.skipBy(e.shiftKey ? -15 : -5), ArrowDown: () => P.skipBy(e.shiftKey ? -15 : -5),
      ArrowRight: () => P.skipBy(e.shiftKey ? 15 : 5), ArrowUp: () => P.skipBy(e.shiftKey ? 15 : 5),
      PageDown: () => P.skipBy(-30), PageUp: () => P.skipBy(30),
      Home: () => P.seekLine(0), End: () => P.seekLine(Math.max(0, l.length - 0.01)),
    };
    if (!go[e.key] || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    go[e.key](); tick();
  };
}
function bindWave() { if (wave) scrubber(wave, 'wave') }
const sizeWatch = new ResizeObserver(() => drawWave());
// The waveform takes the theme's ink when it draws: a theme switch draws it again (S78).
onTheme(() => { waveKey = ''; drawWave() });

function closeFull() {
  if (!full) return;
  full.close();
  full = null;
  drag = null;
}
function toggleFull() {
  resetTaps();
  if (!wanted() || (!full && !canMovePlayer() && el.querySelector('iframe'))) return;
  if (full) {
    closeFull(); draw();
    const trigger = el.querySelector<HTMLElement>('[data-n=full]');
    (trigger?.offsetWidth ? trigger : el.querySelector<HTMLElement>('#dkMore'))?.focus({ preventScroll: true });
  } else {
    help = false;
    full = fullscreen(el, bub, toggleFull);
    draw();
  }
}

// ---------- open / close ----------
export function expand(fromMini = false) {
  if (!P.loaded()) return;
  open = true; draw();
  const compact = phone.matches && P.following() && !el.classList.contains('np-more');
  if (fromMini && compact) act('more', $('dkMore'));
  el.scrollTop = 0;
  el.querySelector<HTMLElement>(compact && !fromMini ? '#dkPlay' : '[data-n=collapse]')?.focus({ preventScroll: true });
  tipHide(); // moving focus should not leave a bubble over the waveform
}
// A large sheet would hide the destination on a phone. Desktop users
// keep the panel where they placed it. Full screen owns its own navigation.
let sheetReturn: {player: ReturnType<typeof P.following>; path:string; choice?:string; top:number; sources:number; picker:boolean; more:boolean} | undefined;
export function leaveSheet() {
  if (!open || !P.following() || !$('stage').hidden) return;
  sheetReturn = {player:P.following(), path:$('vSongs').dataset.sheetKey || '', choice:el.dataset.choice,
    top:el.scrollTop, sources:$('dkSrc').scrollTop, picker:!$('dkSrc').hidden, more:el.classList.contains('np-more')};
  collapse();
}
export function restoreSheet() {
  if (!$('vSongs').matches('.active.has-song')) return;
  const saved = sheetReturn;
  sheetReturn = undefined;
  if (!saved || saved.player !== P.following() || !saved.path || saved.path !== $('vSongs').dataset.sheetKey || inspectorOpen()) return;
  if (saved.choice === el.dataset.choice) {
    $('dkSrc').hidden = !saved.picker;
    $('dkSources').setAttribute('aria-expanded', String(saved.picker));
    el.classList.toggle('np-more',saved.more);
    $('dkMore').setAttribute('aria-expanded',String(saved.more));
  }
  expand();
  el.scrollTop = saved.top;
  $('dkSrc').scrollTop = saved.sources;
}
export function enteringView() {
  if (phone.matches && open && !full && $('stage').hidden) collapse();
}
export function collapse() {
  const had = el.contains(document.activeElement);
  resetTaps(); open = false; help = false; abA = null; draw();
  if (had) document.querySelector<HTMLElement>('#recMini [data-m=expand]')?.focus({ preventScroll: true });
  tipHide();
}

function act(n: string, b: HTMLElement) {
  const l = P.line();
  switch (n) {
    case 'close': P.closePlayer(); return;
    case 'collapse': collapse(); return;
    case 'full': toggleFull(); return;
    case 'more': {
      const shown = el.classList.toggle('np-more');
      b.setAttribute('aria-expanded', String(shown));
      b.textContent = shown ? uiText('setlist.less') : uiText('firstday.more');
      b.setAttribute('aria-label', shown ? uiText('uiOpnames.minderAfspeelopties') : uiText('uiOpnames.meerAfspeelopties'));
      el.scrollTop = 0;
      return;
    }
    case 'keys': help = !help; draw(); return;
    case 'play': P.toggle(); break;
    case 'b5': P.skipBy(-5); break;
    case 'b15': P.skipBy(-15); break;
    case 'f5': P.skipBy(5); break;
    case 'f15': P.skipBy(15); break;
    case 'prev': P.stepCtx(-1); break;
    case 'next': P.stepCtx(1); break;
    case 'ch': P.playChapter(+b.dataset.i!); break;
    case 'ab':
      if (abA === null) abA = P.pos();
      else { const a = abA, z = P.pos(); abA = null; P.setLoop(rangeIn(l, a, z)) }
      draw(); return;
    case 'abx': abA = null; P.setLoop(null); draw(); return;
  }
  tick();
}
/** A loop from two points on the line, kept inside the context. */
function rangeIn(l: Line, a: number, b: number) {
  const s = Math.min(a, b), e = Math.max(a, b);
  if (toV(l, e) - toV(l, s) < 1) return null;
  return { start: Math.max(l.lo, s), end: Math.min(l.hi, e) };
}

// ---------- Herhaal sectie: R, Shift+R and the pedal ----------
// Meespelen repeats the song's sections (follow.ts registers its handlers);
// a recording repeats the chapter that plays. One action, no precise hands.
let along: { repeat(): void; slower(): void } | null = null;
export const alongRepeat = (h: typeof along) => { along = h };
function repeatNow() {
  if (P.following()) { along?.repeat(); return }
  const r = P.repeatSection(), rec = P.playing();
  if (r === undefined) toast(uiText('uiOpnames.sleepOverDeGolfvormOm'), 3000);
  else if (r < 0) toast(uiText('uiOpnames.herhalenStaatUitHetSpeelt'), 2200);
  else if (rec) toast(`${chTitle(rec, r)} ${uiText('uiOpnames.herhaaltNogEensROf')}`, 2500, 'nod');
}
function slowerNow() {
  if (P.following()) { along?.slower(); return }
  const next = slowerRate(P.recordingSpeed(), audioRates);
  P.setSpeed(next);
  toast(next === 1 ? uiText('musicMsg.normal') : uiText('musicMsg.speed',{n:Math.round(next*100)}), 1800);
}
/** A pedal key mapped to a practice action (Ik → Instellingen → Pedaal) works wherever something plays, also on stage. */
function pedalKey(e: KeyboardEvent) {
  const a = pedalPractice(e);
  if (!a || e.repeat || !P.loaded() || document.querySelector('#pedalDlg[open]')) return;
  const t = e.target as HTMLElement;
  if (t?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable=false])')) return;
  e.preventDefault(); e.stopPropagation();
  if (a === 'loop') repeatNow(); else slowerNow();
  tick();
}

// ---------- keys anywhere ----------
/**
 * The player keys, anywhere something is loaded. They come after every other
 * handler (registered last, and only when nothing took the key): never while
 * typing (song editor, fields), on a focused slider, tab or menu, in a dialog,
 * on the stage (it pages with these keys), in the recording editor or on the
 * Opnames page of a recording (both have their own keys for the same player).
 */
function globalKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !P.loaded()) return;
  if (document.querySelector('dialog[open]:not(#playerFull),.pop.ctx') || !$('stage').hidden || studioOpen() || (!full && P.viewingRec())) return;
  const t = e.target as HTMLElement;
  if (t?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=slider],[role=tab],[role=menu],[role=menuitem],[role=listbox],[role=option],[role=radiogroup],[role=separator],.vgrip')) return;
  if ((e.key === ' ' || e.key === 'Enter') && t?.closest?.('button,a,summary,label,[role=button]')) return;
  const k = e.key;
  const run = (f: () => void) => { e.preventDefault(); f(); tick() };
  if (k === 'Escape' && full) run(() => full?.back());
  else if (!e.repeat && k.toLowerCase() === 'f' && wanted()) run(toggleFull);
  else if (!e.repeat && k.toLowerCase() === 'v' && full) run(() => full?.cycle());
  else if (k === ' ') run(() => P.toggle());
  else if (k === 'ArrowLeft' || k === 'ArrowRight') run(() => P.skipBy((k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 15 : 5)));
  else if (k === 'j' || k === 'J') run(() => P.skipBy(-10));
  else if (k === 'l' || k === 'L') run(() => P.skipBy(10));
  else if (k === 'k' || k === 'K') run(() => P.pause());
  else if (k === ',' || k === '.') run(() => P.skipBy(k === ',' ? -1 : 1));
  else if (k === '[' || k === ']') run(() => { P.stepCtx(k === '[' ? -1 : 1) });
  else if (!e.repeat && (k === 'r' || k === 'R')) run(() => e.shiftKey ? slowerNow() : repeatNow());
  else if (k === 'Escape' && open && !inspectorOpen()) run(() => collapse()); // one Esc closes one thing: the side panel first
  else if (k === '?' && open && !P.following()) run(() => { help = !help; draw() });
}

const CSS = `
#recNow{position:fixed;right:calc(var(--safe-r) + 12px);z-index:53;width:min(580px,calc(var(--safe-w) - 24px));max-height:max(72px,min(var(--panel-limit,48dvh),calc(var(--safe-h) - var(--fixed-bars,0px) - min(32dvh,240px))));overflow:hidden auto;scrollbar-gutter:stable;overscroll-behavior:contain;
  background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:16px;box-shadow:0 14px 44px rgba(0,0,0,.28);padding:10px 14px 14px;display:grid;grid-template-columns:minmax(0,1fr);gap:6px;animation:npIn .16s ease-out}
@keyframes npIn{from{transform:translateY(14px);opacity:0}to{transform:none;opacity:1}}
body.np-open #recMini{display:none!important}
/* Keep the selected iframe mounted when Meespelen is folded. */
#dkReview:not([hidden]){display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;grid-column:1/-1;background:var(--card);border-radius:12px;padding:4px 8px;min-width:0;order:0}
#dkReview :is(.tr-line,.tr-position){display:flex;align-items:center;gap:6px;flex:1 0 100%;min-width:0}
#dkReview .tr-line b{flex:1;min-width:0;overflow-wrap:anywhere;line-height:1.35;max-height:3em;overflow:auto}
#dkReview .tr-position output{font-variant-numeric:tabular-nums}
#dkReview input{min-width:0;flex:1;height:44px;touch-action:pan-y}
#dkReview button{min-height:44px;min-width:44px;justify-content:center;white-space:normal}
#dkReview button[data-trial=save]{background:var(--ink);color:var(--bg)}
#dkReview small{flex:1 1 92px}
#dkReview .tr-notice:empty{display:none}
#dkReview .tr-notice{flex-basis:100%}
#pages .ak-ly.ak-singing{background:color-mix(in srgb,var(--ink) 12%,transparent);box-shadow:inset 3px 0 currentColor}
body>#recNow.np-folded{left:-10000px;right:auto;pointer-events:none;opacity:0;animation:none}
body>#recNow.np-clock .np-wave{height:28px}
/* W65, leader 24 Dec: on a short screen the dock grows about 30 px while it holds a video, so YouTube's whole frame shows, its link row too (1024×768). */
@media (min-width:701px) and (max-height:829px){#recNow.np-along:has(.pl-yt){--panel-limit:max(48dvh,400px)}}
#recNow.np-along .np-mk{container-type:inline-size}
@container (max-width:32px){#recNow.np-along .np-mk b{display:none}}
body>#recNow .np-h{container:player-header / inline-size;position:sticky;top:-10px;padding-block:4px;align-items:center;background:var(--bg);z-index:2}
body>#recNow .np-h button{min-width:40px;min-height:40px}
body>#recNow #dkSources,#playerFull #dkSources{display:flex;align-items:center;justify-content:start;min-width:0;max-width:100%;min-height:28px;padding:0;gap:4px;background:none;border:0}
#playerFull #dkSources .np-ctx{font-weight:600;color:var(--accent-text);white-space:normal;overflow-wrap:anywhere;text-align:left}
.np-source,.np-song-tools{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;font-size:13.5px}
.np-timing:not(:has(>:not([hidden]))),.np-source:not(:has(>:not([hidden],.np-timing),.np-timing>:not([hidden]))){display:none!important}
#recNow.np-along .np-opts{gap:6px;min-width:0}
#recNow.np-along .np-opts button{min-height:40px}
#recNow.np-along #dkPrac:not([hidden]){display:contents}
#recNow #dkPrac.tmOnly>:not([data-pitch]){display:none!important}
#recNow [data-pitch]{max-width:100%;overflow-wrap:anywhere;white-space:normal}
body>#recNow #dkMus{margin-left:auto}
body>#recNow #dkSing,body>#recNow #dkTap{order:1}
/* Timing details can wrap to several rows. Keep them out of the way
   of the waveform and play button once the source has been chosen. */
body>#recNow .np-source:has(#dkSrc[hidden]){order:1}
body>#recNow .np-song-tools{order:2}
#recNow .np-time .dk-time{flex-shrink:0}
body>#recNow.np-along .np-time{justify-content:space-between}
#dkMore{display:none}
@media(max-width:700px){
  body>#recNow.np-along{gap:4px}
  body>#recNow.np-along #dkMore{display:inline-flex;min-height:44px;flex-shrink:0;align-items:center}
  body>#recNow.np-along .dk-sec{flex:1;text-align:center}
  body>#recNow.np-along:not(.np-more) :is(.np-song-tools,.np-timing,#dkTakeInfo){display:none}
  body>#recNow.np-along:not(.np-more) .np-opts{display:contents}
  body>#recNow.np-along:not(.np-more) .np-opts>:not(#dkPrac),body>#recNow.np-along:not(.np-more) #dkPrac>:not([data-pitch]){display:none!important}
  body>#recNow.np-along:not(.np-more) #dkPrac [data-pitch]{grid-area:1/3;max-width:min(26vw,112px);min-height:44px;padding-inline:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  body>#recNow.np-along:not(.np-more) .np-source:has(#dkSrc[hidden]){display:none}
  /* The same buttons form a single transport row. Keep the mounted
     provider and full control set intact for Meer and full screen. */
  body>#recNow.np-along:not(.np-more){
    grid-template-columns:46px minmax(0,1fr) auto auto 44px;align-items:center;padding:6px 10px
  }
  body>#recNow.np-along:not(.np-more) :is(.np-h,.np-ctl,.np-time){display:contents}
  body>#recNow.np-along:not(.np-more) :is(.np-grab,.np-wave,.np-title,[data-n=full],#dkMin,#dkTime,#dkSec,.np-ctl button:not(#dkPlay)){display:none}
  body>#recNow.np-along:not(.np-more) #dkPlay{grid-area:1/1;min-width:44px;min-height:44px}
  body>#recNow.np-along:not(.np-more) .np-t{grid-area:1/2}
  body>#recNow.np-along:not(.np-more) #dkSources{min-height:44px}
  body>#recNow.np-along:not(.np-more) #dkMore{grid-area:1/4}
  body>#recNow.np-along:not(.np-more) [data-n=close]{grid-area:1/5}
  body>#recNow.np-along:not(.np-more) :is(.np-source,#dkMedia,#dkHint,#dkNoFollow,#dkNote,#dkLanes){grid-column:1/-1;min-width:0}
  body>#recNow.np-along:not(.np-more) #dkMedia:has(iframe){position:absolute;left:-10000px;visibility:hidden;width:100%}
  body>#recNow.np-along:not(.np-more) #dkSources .np-ctx{font-size:14px}
  /* Repeating: a second row says what repeats (tap to play on) with the slower step beside it.
     .np-time> outweighs the hide rule above (its :is() counts .np-ctl button:not(#dkPlay)). */
  body>#recNow.np-along.np-rep:not(.np-more) .np-time>#dkSec{display:inline-flex;grid-row:2;grid-column:1/3;min-height:44px}
  body>#recNow.np-along.np-rep:not(.np-more) #dkSlow:not([hidden]){display:inline-flex;align-items:center;gap:4px;grid-row:2;grid-column:3/6;min-height:44px}
  body>#recNow.np-along.np-rep:not(.np-more):has(#dkSlow[hidden]) .np-time>#dkSec{grid-column:1/-1}
}
@media (pointer:coarse){body>#recNow.np-along #dkMore{min-height:44px}body>#recNow.np-along:not(.np-more) #dkPrac [data-pitch]{min-height:44px}body>#recNow.np-along:not(.np-more) #dkPlay{min-width:44px;min-height:44px}body>#recNow.np-along:not(.np-more) #dkSources{min-height:44px}body>#recNow.np-along.np-rep:not(.np-more) .np-time>#dkSec{min-height:44px}body>#recNow.np-along.np-rep:not(.np-more) #dkSlow:not([hidden]){min-height:44px}} /* COH-12: the same targets for a finger at any width */
#recNow.np-along #dkMedia{min-width:0}
#recNow.np-along .dk-tr{gap:8px}
@media(max-width:700px){
  body>#recNow .np-h{top:-4px}
  body>#recNow .np-h button,body>#recNow .np-opts button{min-height:44px}
  body>#recNow #dkSources{min-height:32px}
}
@media (pointer:coarse){body>#recNow .np-h button,body>#recNow .np-opts button{min-height:44px}} /* COH-12: the same targets for a finger at any width */
#dkSources .ic{width:16px;height:16px;flex:none;color:var(--accent-text)}
#dkSources[aria-expanded=true] .ic{transform:rotate(180deg)}
.np-along .dk-row,.np-along .dk-src{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.np-along .dk-row button,.np-along .dk-src :is(button,a),.np-along #dkRate{min-height:36px}
.np-along .dk-src [aria-pressed=true],.np-along .dk-row button[aria-pressed=true]:not([data-lvb]){background:var(--ink);color:var(--bg);border-color:var(--ink)}
.np-along .dk-picks{display:flex;flex-wrap:wrap;gap:6px;min-width:0;width:100%;padding:8px;background:var(--card);border-radius:10px}
.np-along .dk-picks button{flex:1 1 auto;white-space:normal;height:auto}
.np-along #dkTakePart{min-width:0;max-width:100%;min-height:44px;padding:4px 8px;text-overflow:ellipsis}
/* G25 B3: Takes ▾ beside the source chip; the song's takes, newest first, each a row with its remarks. */
.dk-ctxrow{display:flex;align-items:center;flex-wrap:wrap;gap:2px 10px;min-width:0}
.dk-ctxrow>#dkSources{flex:0 1 auto}
.dk-takesbtn{display:inline-flex;align-items:center;gap:4px;min-height:32px;padding:0 10px;border-radius:16px;flex:none}
.dk-takesbtn .ic{width:15px;height:15px}.dk-takesbtn[aria-expanded=true] .ic:last-child{transform:rotate(180deg)}
/* The phone's compact dock keeps one row (play, source, Takes, Meer): Takes shows its icon, the source chip gives way. */
@media (max-width:700px){.dk-takesbtn{min-height:44px;min-width:44px;justify-content:center;padding:0 6px}
  body>#recNow.np-along:not(.np-more) .dk-ctxrow{flex-wrap:nowrap}
  body>#recNow.np-along:not(.np-more) .dk-ctxrow>#dkSources{min-width:0;overflow:hidden}
  body>#recNow.np-along:not(.np-more) .dk-takesl{display:none}}
@media (pointer:coarse){.dk-takesbtn{min-height:44px;min-width:44px}} /* COH-12: the same targets for a finger at any width */
.dk-takes{display:grid;gap:2px;width:100%;min-width:0;max-height:min(40vh,260px);overflow-y:auto;padding:6px 8px;background:var(--card);border-radius:10px}
.dk-takes>b{color:var(--mut);font-weight:600;padding:0 2px 2px}
.dk-take{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:2px 10px;width:100%;min-height:44px;height:auto;padding:6px 8px;text-align:left;white-space:normal;border:1px solid transparent;border-radius:8px;background:none;color:var(--ink)}
.dk-take:hover{background:color-mix(in srgb,var(--sup) 8%,transparent)}
.dk-take[aria-pressed=true]{border-color:var(--sup);background:var(--bg)}
.dk-taked{min-width:0;overflow-wrap:anywhere}
.dk-takecm{display:inline-flex;align-items:center;gap:3px;font-size:12px;color:var(--mut);white-space:nowrap}.dk-takecm .ic{width:13px;height:13px}
.np-along #dkTakeInfo{overflow-wrap:anywhere;line-height:1.35}
.np-along #dkPartLabel{display:flex;gap:6px;align-items:center;min-width:0;max-width:100%}
.np-along .dk-media:empty{display:none}
.np-along .dk-media iframe{display:block;margin:auto;border:0;border-radius:10px}
/* W65: YouTube needs a frame of at least about 540 px wide: below it its small mode drops the volume
   slider from the top-right speaker over the play button, the seek bar and Bekijken op YouTube. */
.np-along .pl-yt{width:100%;aspect-ratio:16/9;height:auto;min-height:200px}
@media(min-width:701px){body>#recNow.np-along .dk-media>.pl-yt{width:calc(100% + 28px);max-width:none;margin-inline:-14px;border-radius:0}}
.np-along .dk-media>iframe:not(.pl-yt){width:100%;height:80px}
.np-along .sp-line{display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0}
.np-along .sp-devs{margin-top:6px;padding:6px 8px;border-radius:10px;background:var(--card)}.np-along .sp-devs[hidden]{display:none}
.np-along .sp-devlist{list-style:none;margin:6px 0;padding:0;display:grid;gap:4px}
.np-along .sp-dev{display:flex;flex-wrap:wrap;gap:2px 6px;align-items:center;width:100%;min-height:44px;justify-content:flex-start;text-align:left}
.np-along .sp-dev[aria-pressed=true]{border-color:var(--acc)}.np-along .sp-devname{font-weight:600;overflow-wrap:anywhere}.np-along .sp-devsub{opacity:.75}
.np-along .sp-devs-acts{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.np-along .np-time{justify-content:space-between;align-items:center}
.np-along .dk-time{font-variant-numeric:tabular-nums}
.np-along .dk-sec{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:0;max-width:100%;min-height:40px;color:var(--accent-text);font-weight:600}
.np-along .dk-sec .dk-secn{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.np-along .dk-sec .ic{flex:none;width:16px;height:16px}
.np-along .dk-sec[disabled]{opacity:1;cursor:default;background:none;border-color:transparent}
.np-along .dk-sec[disabled] .ic{display:none}
.np-along .dk-sec[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.np-along .dk-secr{font-variant-numeric:tabular-nums;font-weight:400}
.np-along #dkSlow b{font-variant-numeric:tabular-nums}
/* On the sheet: the repeating section says so by its name, where the next tap goes. */
#pages .ak-b.ak-rep{outline:.18em solid var(--ak-chord,#2f9e44);outline-offset:.25em;border-radius:.2em}
#pages .ak-b.ak-rep .ak-sh::after{content:"herhaalt";margin-left:.6em;padding:.05em .5em;border-radius:1em;background:var(--ak-chord,#2f9e44);color:var(--st-paper,#fff);font:600 .7em/1.4 Inter,system-ui,sans-serif;vertical-align:.15em;letter-spacing:.02em}
@media print{#pages .ak-b.ak-rep{outline:0}#pages .ak-b.ak-rep .ak-sh::after{content:none}}
.np-along .dk-grp,.np-along .dk-klik{display:inline-flex;align-items:center;gap:4px}
.np-along #dkTempoActions{flex-wrap:wrap;max-width:100%}
.np-along .dk-grp b{min-width:2em;text-align:center;font-variant-numeric:tabular-nums}
.np-along .dk-grp button{min-width:36px;padding:0 6px}
.np-along .dk-tr{border-top:1px solid var(--line);padding-top:10px;justify-content:space-between}
.np-along .dk-klik .vc-l{font-size:13px;color:var(--mut)}
.np-along #dkVol{width:80px;min-height:0;padding:0}
.np-along input[type=range]{accent-color:var(--ink)}
.np-along .vc .vc-s{width:96px}
.np-along #dkRate{padding:3px 6px;width:auto}
.np-along .dk-mix{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(224px,100%),1fr));gap:6px}
.np-along .dk-mixt{display:inline-flex;gap:4px;align-items:center;grid-column:1/-1}
.np-along .dk-stem{display:flex;gap:4px;align-items:center;padding:4px 8px;border-radius:8px;background:var(--card)}
.np-along .dk-stem b{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.np-along .dk-stem.off b{opacity:.55;text-decoration:line-through}
.np-along .dk-stem input[type=range]{width:30%;min-height:0;padding:0}
.np-along .dk-stem button{min-width:36px;padding-inline:4px}
@media(max-width:700px){
  .np-along .dk-row button,.np-along .dk-src :is(button,a),.np-along #dkRate{min-height:44px}
}
@media (pointer:coarse){.np-along .dk-row button,.np-along .dk-src :is(button,a),.np-along #dkRate{min-height:44px}} /* COH-12: the same targets for a finger at any width */
.np-along .dk-fail,.np-along .dk-note{display:flex;gap:6px;align-items:flex-start;padding:6px 8px;border-radius:10px;background:var(--card);line-height:1.35}.np-along .dk-note[hidden]{display:none}
.np-along .dk-fail .ic,.np-along .dk-note .ic{flex:none;color:var(--acc)}.np-along .dk-fail a,.np-along .dk-note a{white-space:nowrap;font-weight:600}
body:has(#stage:not([hidden]))>#recNow.np-along{z-index:65}


#recNow .np-grab{display:none}
#recNow [data-n=full] .ic{display:none}
@container player-header (max-width:410px){
  #recNow [data-n=full] .ic{display:block}
  #recNow [data-n=full] span{display:none}
}
#recNow .np-h{display:flex;align-items:flex-start;gap:6px}
#recNow .np-t{flex:1;display:grid;gap:1px;min-width:0}
#recNow .np-ctx{color:var(--accent-text);font-weight:600;font-size:12px;letter-spacing:.02em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#recNow .np-ctx a{color:inherit}
#recNow .np-title{font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#recNow .np-pills .tpills{flex-wrap:nowrap;overflow:hidden}
#recNow .np-h button{min-height:34px;padding:0 9px}
#recNow .np-ov{position:relative;height:16px;border-radius:5px;background:var(--card);border:1px solid var(--line)}
#recNow .np-ovc{position:absolute;top:2px;bottom:2px;min-height:0;padding:0;border:0;border-radius:3px;background:var(--mut);opacity:.45;cursor:pointer}
#recNow .np-ovc:hover,#recNow .np-ovc:focus-visible{opacity:.8}#recNow .np-ovc.on{background:var(--acc);opacity:1}
#recNow .np-ov::before{content:"";position:absolute;inset:-8px 0}
#recNow .np-ovh{position:absolute;top:-3px;bottom:-3px;width:2px;margin-left:-1px;background:var(--ink);pointer-events:none}
#recNow .np-wave{position:relative;height:clamp(64px,9dvh,104px);margin:14px 0 0;touch-action:none;cursor:pointer;border-radius:8px;background:var(--card);outline-offset:3px}
#recNow.np-preview .np-wave{height:20px;margin-top:8px}
#recNow .np-wave canvas{position:absolute;inset:0;width:100%;height:100%;color:var(--ink);border-color:var(--mut)}
#recNow .np-played{position:absolute;left:0;top:0;bottom:0;width:calc(var(--f,0)*100%);background:var(--acc);opacity:.2;border-radius:8px 0 0 8px;pointer-events:none}
#recNow .np-head{position:absolute;top:-6px;bottom:-6px;left:calc(var(--f,0)*100%);width:2px;margin-left:-1px;background:var(--acc);cursor:grab;touch-action:none}
#recNow .np-head::after{content:"";position:absolute;top:-5px;left:-5px;width:12px;height:12px;border-radius:50%;background:var(--acc)}
#recNow .np-loop{position:absolute;top:0;bottom:0;background:rgba(47,158,68,.22);border-left:2px solid #2f9e44;border-right:2px solid #2f9e44;pointer-events:none}
#recNow .np-marks{position:absolute;inset:0;pointer-events:none}
#recNow .np-mk{position:absolute;top:-15px;bottom:0;border-left:1px solid var(--mut);padding-left:3px;font-size:11px;line-height:13px;color:var(--mut);max-width:30%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
#recNow .np-mk b{font-weight:600}#recNow .np-mk.on{color:var(--ink);border-color:var(--ink)}
#recNow .np-time{display:flex;gap:4px;font-variant-numeric:tabular-nums;font-size:13px;color:var(--mut)}
#recNow .np-pos{color:var(--ink);font-weight:600;cursor:help}#recNow .np-rem{margin-left:auto}
:is(#recNow,.rtrans) .np-ctl{display:flex;justify-content:center;align-items:center;gap:6px}
:is(#recNow,.rtrans) .np-ctl button{min-height:44px;min-width:44px;padding:0 8px;display:inline-flex;align-items:center;gap:2px;border-radius:22px}
:is(#recNow,.rtrans) .np-ctl small{font-size:11px;font-weight:700;font-variant-numeric:tabular-nums}
:is(#recNow,.rtrans) .np-ctl .np-play{min-width:56px;min-height:56px;border-radius:28px}
#recNow .np-opts{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
#recNow .np-speed{width:auto;min-height:40px;padding:4px 8px}#recNow .np-opts .vc{margin-left:auto}#recNow .np-opts button{min-height:32px}
#recNow .np-ab .on{background:rgba(47,158,68,.16);border-color:#2f9e44}
#recNow .np-links{display:flex;flex-wrap:wrap;gap:4px 14px}#recNow .np-links a{display:inline-flex;align-items:center;gap:4px;color:var(--mut)}
#recNow .np-links a:hover{color:var(--ink)}
#recNow .np-help{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0;padding:8px 10px;background:var(--card);border-radius:8px}#recNow .np-help dd{margin:0}
#recMini .rmbar{position:absolute;left:10px;right:10px;bottom:0;height:16px;cursor:pointer;touch-action:none}
#recMini .rmbar::before{content:"";position:absolute;left:0;right:0;bottom:5px;height:3px;border-radius:2px;background:var(--line)}
#recMini .rmfill{position:absolute;left:0;bottom:5px;height:3px;border-radius:2px;width:calc(var(--f,0)*100%);background:var(--acc)}
#recMini .rmknob{position:absolute;bottom:2px;left:calc(var(--f,0)*100%);width:9px;height:9px;margin-left:-4.5px;border-radius:50%;background:var(--acc);opacity:0;transition:opacity .1s}
#recMini .rmbar:focus-visible .rmknob{opacity:1}@media not all and (hover:none) and (pointer:coarse){#recMini .rmbar:hover .rmknob{opacity:1}}
#recMini .rmup{border:0;background:none;color:var(--mut)}
#npBub{position:fixed;z-index:70;pointer-events:none;background:var(--ink);color:var(--bg);font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;padding:4px 9px;border-radius:8px;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.25)}
@media (max-width:700px){
  #recNow{left:var(--safe-l);right:var(--safe-r);width:auto;border-radius:16px;padding:4px 14px 12px;z-index:62;animation-name:npUp}

  #recNow .np-grab{display:block;width:44px;height:5px;border-radius:3px;background:var(--line);margin:4px auto 2px;touch-action:none}
  #recNow .np-h{touch-action:none}
  body>#recNow{--panel-limit:38dvh;gap:4px;padding-inline:10px}
  body>#recNow .np-wave{height:clamp(48px,8dvh,72px)}
  body>#recNow .np-opts{gap:4px 6px}
  body>#recNow .np-ctl .np-play{min-width:48px;min-height:48px}
  body>#recNow .np-h{padding-block:2px}
  :is(#recNow,.rtrans) .np-ctl{gap:4px}:is(#recNow,.rtrans) .np-ctl button{min-width:42px;padding:0 6px}
}
:is(#recNow,.rtrans) .np-ctl button{justify-content:center}
.rtrans .np-ctl{flex:1 0 100%;min-width:0}
body>#recNow .np-ctl,.rtrans .np-ctl{container-type:inline-size;container-name:transport}
@container transport (max-width:350px){
  :is(#recNow,.rtrans) .np-ctl :is([data-n=b15],[data-n=f15],[data-a=b15],[data-a=f15]){display:none}
}
@container transport (max-width:240px){
  :is(#recNow,.rtrans) .np-ctl :is([data-n=prev],[data-n=next],[data-a=prev],[data-a=next]){display:none}
}
#recNow .np-move{display:none}
@media(min-width:701px){
  body:has(#insp:not([hidden]):not(.dock))>#recNow{
    right:calc(var(--safe-r) + var(--panel-side) + 12px);
    width:min(580px,calc(var(--safe-w) - var(--panel-side) - 112px))
  }
  /* Keep the timeline and transport side by side when an object and its
     inspector share the desktop. The resizable inspector can still squeeze
     the player back to one column. No change to play-along or fullscreen. */
  body:has(:is(#vSongs.has-song,#vRec.has-rec,#vSets.has-set,#vAfspraak).active)>#recNow:not(.np-along):not(.np-folded){
    container:object-player / inline-size;
    width:min(820px,calc(var(--safe-w) - var(--panel-side,0px) - 112px));
    grid-template-columns:repeat(2,minmax(0,1fr));column-gap:16px
  }
  :where(body:has(:is(#vSongs.has-song,#vRec.has-rec,#vSets.has-set,#vAfspraak).active))>#recNow:where(:not(.np-along):not(.np-folded))>*{grid-column:1/-1}
  @container object-player (min-width:756px){
    #recNow>.np-h{grid-area:1/1}
    #recNow>.np-ov{grid-area:2/1}
    #recNow>.np-wave{grid-area:3/1}
    #recNow>.np-time{grid-area:4/1}
    #recNow>.np-ctl{grid-area:1/2;gap:4px}
    #recNow>.np-opts{grid-area:2/2/4/3;align-content:center;gap:6px;min-width:0}
    #recNow>.np-links{grid-area:4/2}
    #recNow .np-h [data-n=full] .ic{display:block}
    #recNow .np-h [data-n=full] span{display:none}
  }
  body>#recNow:not(.np-folded){
    translate:clamp(min(0px,calc(100% + 112px + var(--panel-side,0px) - var(--safe-w))),var(--move-x,0px),0px)
              clamp(min(0px,calc(100% + 8px + var(--below,8px) - var(--safe-h))),var(--move-y,0px),0px)
  }
  body>#recNow .np-move{display:inline-flex;align-items:center;justify-content:center;cursor:grab;touch-action:none;user-select:none;flex:none}
  body>#recNow .np-move:active{cursor:grabbing}
}
@keyframes npUp{from{transform:translateY(40%)}to{transform:none}}
@media (prefers-reduced-motion:reduce){#recNow{animation:none}}
@media print{#recNow,#npBub{display:none!important}}`;

export function initNowPlaying() {
  document.addEventListener('ak-follow', e => {
    const { kind, id, on } = (e as CustomEvent).detail;
    for (const { release: x } of P.queueItems()) {
      if (x && (x.card ? 'card' : 'band') === kind && (x.card || x.band) === id) x.followed = on;
    }
  });
  el = Object.assign(document.createElement('section'), { id: 'recNow', hidden: true });
  el.setAttribute('aria-label', uiText('uiOpnames.nuSpeelt'));
  el.dataset.lvScope = ''; // ↑/↓ (not on the scrubber, which seeks with them): the volume (listen.ts)
  $('recMini').dataset.lvScope = '';
  bub = Object.assign(document.createElement('div'), { id: 'npBub', hidden: true });
  bub.setAttribute('aria-hidden', 'true');
  document.body.append(el, bub);
  document.head.append(Object.assign(document.createElement('style'), { id: 'recNowCss', textContent: CSS + FULL_CSS + TAKEDOCK_CSS + REFLANE_CSS }));
  el.addEventListener('click', e => {
    const t = e.target as HTMLElement, b = t.closest<HTMLElement>('[data-n]');
    if (t.closest('[data-np=go]') && phone.matches) { open = false; queueMicrotask(draw) } // a link on the phone: the sheet steps aside
    if (!b || b.matches('input,select')) return;
    act(b.dataset.n!, b);
  });
  el.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'npRate') P.setSpeed(+t.value);
    if (t.dataset.n === 'all') { P.setAll(t.checked); draw() }
  });
  el.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); if (full) full.back(); else collapse() } });
  // Swipe down on the sheet's handle or header (phone) collapses it.
  el.addEventListener('pointerdown', e => {
    if (full || !phone.matches || !(e.target as HTMLElement).closest('.np-grab,.np-h') || (e.target as HTMLElement).closest('button,a')) return;
    const y0 = e.clientY;
    const mv = (m: PointerEvent) => { const dy = Math.max(0, m.clientY - y0); el.style.transform = dy ? `translateY(${dy}px)` : '' };
    const up = (u: PointerEvent) => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); el.style.transform = ''; if (u.type === 'pointerup' && u.clientY - y0 > 60) collapse() };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
  // The mini player: its chevron expands; on a phone the whole bar does (the panel has the links).
  const mini = $('recMini');
  // A phone inspector takes the foreground, including after rotation.
  const inspect = () => { if (inspectorOpen()) enteringView() };
  new MutationObserver(inspect).observe($('insp'), { attributes: true, attributeFilter: ['hidden'] });
  phone.addEventListener('change', inspect);
  mini.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    if (P.following()?.livePage) return;
    if (t.closest('[data-m=expand]') || (phone.matches && t.closest('.rmt') && !t.closest('.tpill'))) { e.preventDefault(); e.stopPropagation(); expand(true) }
  }, true);
  P.setMiniHook(shown => {
    const bar = mini.querySelector<HTMLElement>('.rmbar');
    if (bar && !bar.onpointerdown) scrubber(bar, 'mini');
    if (!P.playing()) { open = false; help = false; abA = null }
    if (!P.following() && (open && shown) === el.hidden) draw(); else tick();
  });
  P.onPlayer(ev => { if (ev === 'state') { if (open || P.following()) draw(); else tick() } else { tick(); if (open) drawWave() } });
  onPeaks(() => { waveKey = ''; drawWave() });
  addEventListener('resize', () => { waveKey = ''; drawWave() });
  addEventListener('keydown', globalKey);
  addEventListener('keydown', pedalKey, true);
  onPedalPractice(a => { if (!P.loaded()) return false; if (a === 'loop') repeatNow(); else slowerNow(); tick(); return true }); // a MIDI pedal (midi.ts)
}
