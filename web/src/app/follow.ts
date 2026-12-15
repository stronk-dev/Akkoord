// Play along: a small dock with one transport (play/pause, ±5 s, count-in,
// tempo, metronome) over whatever plays (local file, YouTube, Spotify, or the
// metronome alone). While it runs, the section being played is highlighted on
// the sheet and on stage, and the stage turns its pages to follow it.

import { $, esc, load, store, toast } from './core.ts';
import { icon } from './icons.ts';
import { parseSong, arranged, fmtClock, type Song } from '../song/parse.ts';
import { timeline, spanAt, headerRows, stampHeader, type Span } from '../song/timeline.ts';
import { mediaOf, type Media } from '../song/media.ts';
import { parseMeter, parseTempo, tapTempo, clampBpm, type Meter } from '../music/beat.ts';
import { audio, run, countInOnly, setVolume, getVolume, type Run } from './metronome.ts';
import { audioSource, youtubeSource, spotifySource, urlSource, type Source } from './player.ts';
import { songReference } from './recordings.ts';

export interface Shown { key: string; body: string; editable: boolean; song?: number } // song: the band song's id (for its reference take)
export interface FollowHooks {
  /** The song on screen (the open song, or the stage's set entry); null on a set break. */
  shown(): Shown | null;
  /** Show this section (index in play order) on stage: page turn or scroll. */
  stageFollow(seq: number): void;
}

let hooks: FollowHooks;
let dock: HTMLElement | null = null;
let mode: 'none' | 'media' | 'metro' = 'none';
let media: Source | null = null, mediaId = '';
let metro: Run | null = null, metroPos = 0;
let countOn = load('akkoord.play.countin', true);
let bpm = 100, bpmSet = false, meter: Meter = { beats: 4, unit: 4 }, taps: number[] = [];
let key = '', body = '', song: Song = parseSong(''), tl: Span[] = [];
let cur = -1, staged = -1, timer = 0, busy = false;
// The band's reference take of the shown song (else its newest take), as a play-along source.
let ref: Awaited<ReturnType<typeof songReference>> = null, refFor = 0;

const stageOpen = () => !$('stage').hidden;

// ---------- clock ----------
function now(): number {
  if (mode === 'metro') return metro ? metro.time() : metroPos;
  if (mode === 'media' && media) return media.time();
  return 0;
}
const playing = () => (mode === 'metro' ? !!metro : mode === 'media' && !!media && media.playing());

/** Current position for "Tijd vastleggen", or null when nothing is playing along. */
export function transportTime(): number | null {
  return dock && mode !== 'none' ? Math.max(0, now()) : null;
}

async function play() {
  if (busy) return;
  if (mode === 'none') { toast('Kies eerst wat er speelt: een opname, een bestand of de metronoom.'); return }
  audio(); // unlock audio inside the click
  if (mode === 'metro') { metro = run(metroPos, bpm, meter, { countIn: countOn, clicks: true }); draw(); return }
  if (!media) return;
  if (countOn) { busy = true; draw(); await countInOnly(bpm, meter); busy = false }
  media.play(); draw();
}
function pause() {
  if (mode === 'metro' && metro) { metroPos = Math.max(0, metro.time()); metro.stop(); metro = null }
  if (mode === 'media') media?.pause();
  draw();
}
function seek(t: number) {
  t = Math.max(0, t);
  if (mode === 'metro') {
    const was = !!metro; if (metro) { metro.stop(); metro = null }
    metroPos = t; if (was) metro = run(t, bpm, meter, { clicks: true });
  } else media?.seek(t);
  tick();
}

function stopAll() {
  if (metro) { metro.stop(); metro = null }
  media?.destroy(); media = null; mediaId = ''; metroPos = 0; mode = 'none';
  if (dock) $('dkMedia').replaceChildren();
}

// ---------- the song ----------
function sync(): boolean {
  const s = hooks.shown();
  if (!s) return false;
  if (s.key !== key) { // another song: start over
    stopAll(); key = s.key; cur = -1; staged = -1; bpmSet = false;
    ref = null; refFor = s.song ?? 0;
    if (refFor) { const want = refFor; songReference(want).then(r => { if (refFor === want) { ref = r; if (dock) drawSources() } }).catch(() => {}) }
    if (dock) drawSources();
  }
  if (s.body !== body) {
    body = s.body; song = parseSong(body); meter = parseMeter(song.meta.time);
    if (!bpmSet) bpm = parseTempo(song.meta.tempo) ?? 100;
    if (dock) drawSources(); // the links may have changed
  }
  // Without stamps, section lengths follow the tempo: the metronome's own, or the song's Tempo:.
  tl = timeline(song, { bpm: mode === 'metro' ? bpm : parseTempo(song.meta.tempo), beats: meter.beats });
  return true;
}
function mediaLinks(): { m: Media; label: string }[] {
  return (song.meta.link || '').split('\n').map(l => l.trim()).flatMap(l => {
    const m = mediaOf(l);
    return m ? [{ m, label: m.kind === 'spotify' ? 'Spotify' : /music\.youtube/.test(l) ? 'YouTube Music' : 'YouTube' }] : [];
  });
}

// ---------- highlight + stage ----------
function paint() {
  for (const el of document.querySelectorAll('.ak-b.ak-now')) el.classList.remove('ak-now');
  if (!dock || cur < 0) return;
  for (const el of document.querySelectorAll(`#pages [data-seq="${cur}"], #stage [data-seq="${cur}"]`)) el.classList.add('ak-now');
}
const watch = new MutationObserver(() => { if (dock) paint() });

function tick() {
  if (!dock) return;
  if (!sync()) { $('dkSec').textContent = 'Pauze'; return }
  const t = now(), i = mode === 'none' ? -1 : spanAt(tl, t);
  if (i !== cur) { cur = i; paint() }
  if (stageOpen() && cur >= 0 && staged !== cur) { staged = cur; hooks.stageFollow(cur) }
  if (!stageOpen()) staged = -1;
  const d = mode === 'media' ? media?.duration() : null;
  $('dkTime').textContent = `${fmtClock(Math.max(0, t))}${d ? ' / ' + fmtClock(d) : ''}`;
  const sp = tl[cur];
  $('dkSec').textContent = sp ? sp.name + (sp.occ ? ` (${sp.occ + 1}e keer)` : '') + (sp.timed ? '' : ' ~') : '·';
  $('dkSec').title = sp && !sp.timed ? 'Geschat uit de akkoorden en het tempo; zet tijden met Markeer of [Sectie @m:ss].' : '';
  const mi = tl.findIndex(x => !x.timed);
  $('dkMark').textContent = mi >= 0 ? tl[mi].name : '';
  const p = playing() || busy;
  const pb = $('dkPlay');
  if (pb.dataset.on !== String(p)) { pb.dataset.on = String(p); pb.innerHTML = icon(p ? 'pause' : 'play'); pb.setAttribute('aria-label', p ? 'Pauze' : 'Afspelen') }
}

// ---------- marking: stamp the first section without a time with the current time ----------
function markNext() {
  const s = hooks.shown(), ta = $<HTMLTextAreaElement>('src');
  if (!s?.editable || ta.readOnly) { toast('Markeren kan in het geopende liedje, niet op een setlijst of in een oude versie.'); return }
  const secs = arranged(song), mark = tl.findIndex(x => !x.timed);
  if (mark < 0) { toast('Alle secties hebben een tijd. Klik op een [sectie] in de tekst om er een te verzetten.'); return }
  const sec = secs[mark], occ = tl[mark].occ;
  const rows = headerRows(body), idx = song.sections.indexOf(sec);
  if (rows.length !== song.sections.length || idx < 0) { toast('Markeren werkt met koppen tussen haken: [Refrein].'); return }
  const lines = ta.value.split('\n');
  lines[rows[idx]] = stampHeader(lines[rows[idx]], Math.max(0, now()), occ);
  const a = ta.selectionStart, b = ta.selectionEnd;
  ta.value = lines.join('\n'); ta.setSelectionRange(a, b);
  ta.dispatchEvent(new Event('input'));
  toast(`${sec.name} begint op ${fmtClock(Math.max(0, now()))}.`, 2500, 'nod');
  tick();
}

// ---------- dock ----------
function drawSources() {
  const links = mediaLinks();
  $('dkSrc').innerHTML = links.map(({ m, label }, i) =>
    `<button class="sm" data-src="m${i}" aria-pressed="${mediaId === 'm' + i}" data-tip="Laadt de ${label}-speler hier (pas nu, niet eerder). ${label} ziet dan dat je dit afspeelt.">${icon('listen')} ${esc(label)}: speel hier af</button>`).join('') +
    (ref ? `<button class="sm" data-src="ref" aria-pressed="${mediaId === 'ref'}" data-tip="${ref.reference ? `De referentie van de band${ref.by ? `, gekozen door ${esc(ref.by)}` : ''}` : 'Er is nog geen referentie gekozen: dit is de nieuwste take'} (${esc(ref.rec.day)})">${icon('wave')} ${ref.reference ? 'Referentie-take' : 'Nieuwste take'}</button>` : '') +
    `<button class="sm" data-src="file" aria-pressed="${mediaId === 'file'}" data-tip="Een opname van dit apparaat. Blijft hier, wordt niet geüpload.">${icon('file')} Bestand…</button>` +
    `<button class="sm" data-src="metro" aria-pressed="${mode === 'metro'}" data-tip="Klik in het tempo van het liedje; werkt zonder internet">${icon('metro')} Metronoom</button>`;
}
function draw() {
  if (!dock) return;
  drawSources();
  $('dkCount').setAttribute('aria-pressed', String(countOn));
  $('dkBpm').textContent = String(Math.round(bpm));
  $('dkMeter').textContent = `${meter.beats}/${meter.unit}`;
  $('dkHint').hidden = !(mode === 'media' && media && !media.synced);
  tick();
}

async function choose(id: string) {
  if (id === 'file') { $<HTMLInputElement>('dkFile').click(); return }
  if (id === 'ref') {
    if (!ref || mediaId === 'ref') return;
    stopAll(); mediaId = 'ref';
    const r = ref, c = r.chapter;
    media = r.rec.take ? urlSource(`/api/recordings/${r.rec.id}/audio`, r.reference ? 'Referentie-take' : 'Nieuwste take', $('dkMedia'))
      : urlSource(`/api/recordings/${r.rec.id}/audio`, 'Opname', $('dkMedia'), c.start, c.end);
    mode = 'media';
    $('plAudio').addEventListener('seeked', tick);
    draw(); return;
  }
  if (id === 'metro') {
    if (mode === 'metro') { pause(); mode = 'none'; metroPos = 0 }
    else { const t = Math.max(0, now()); stopAll(); mode = 'metro'; metroPos = t }
    draw(); return;
  }
  const l = mediaLinks()[+id.slice(1)];
  if (!l || mediaId === id) return;
  stopAll(); mediaId = id; draw();
  $('dkMedia').innerHTML = `<span class="small">${esc(l.label)} laden…</span>`;
  try {
    media = l.m.kind === 'youtube' ? await youtubeSource(l.m, l.label, $('dkMedia')) : await spotifySource(l.m, l.label, $('dkMedia'));
    mode = 'media';
  } catch {
    mediaId = ''; $('dkMedia').innerHTML = `<span class="small">${esc(l.label)} laden lukte niet (geen internet?). <a href="${esc(l.m.url)}" target="_blank" rel="noopener noreferrer">Open in een nieuw tabblad</a>, of kies een bestand of de metronoom.</span>`;
  }
  draw();
}
function useFile(f: File) {
  stopAll(); mediaId = 'file';
  media = audioSource(f, f.name, $('dkMedia')); mode = 'media';
  $('plAudio').addEventListener('seeked', tick);
  draw();
}

function setBpm(b: number) {
  bpm = clampBpm(b); bpmSet = true;
  if (metro) { const t = metro.time(); metro.stop(); metro = run(t, bpm, meter, { clicks: true }) }
  draw();
}

export function openDock() {
  if (dock) { dock.querySelector<HTMLElement>('#dkPlay')?.focus(); return }
  dock = document.createElement('div'); dock.id = 'dock'; dock.setAttribute('role', 'region'); dock.setAttribute('aria-label', 'Meespelen');
  dock.innerHTML = `<div class="dk-row"><b class="dk-t">${icon('listen')} Meespelen</b><span id="dkSrc" class="dk-src"></span><span class="sp"></span>
      <button class="sm" data-a="close" aria-label="Meespelen sluiten" data-tip="Sluiten (stopt het afspelen)">${icon('x')}</button></div>
    <input type="file" id="dkFile" accept="audio/*,video/*" hidden>
    <div id="dkMedia" class="dk-media"></div>
    <div id="dkHint" class="small" hidden>Deze speler geeft geen positie door: druk hier en in de speler tegelijk op afspelen.</div>
    <div class="dk-row dk-tr">
      <button class="sm" data-a="back" aria-label="5 seconden terug">−5</button><button class="pri" id="dkPlay" data-a="play" aria-label="Afspelen">${icon('play')}</button><button class="sm" data-a="fwd" aria-label="5 seconden vooruit">+5</button>
      <span id="dkTime" class="dk-time">0:00</span><b id="dkSec" class="dk-sec">·</b>
      <button class="sm" data-a="mark" data-tip="Zet de huidige tijd in de tekst bij de eerste sectie zonder tijd ([Refrein @1:02]); druk telkens als een sectie begint">${icon('flag')} Markeer <span id="dkMark"></span></button>
      <span class="sp"></span>
      <button class="sm" id="dkCount" data-a="count" data-tip="Eén maat aftellen voor het begint">Aftellen</button>
      <span class="dk-grp" data-tip="Tempo (uit Tempo:) en maatsoort (uit Maat:)"><button class="sm" data-a="slower" aria-label="Langzamer">−</button><b id="dkBpm"></b><span class="small">bpm <span id="dkMeter"></span></span><button class="sm" data-a="faster" aria-label="Sneller">+</button><button class="sm" data-a="tap" data-tip="Tik een paar keer mee in de maat">Tik</button></span>
      <input type="range" id="dkVol" min="0" max="1" step="0.05" aria-label="Volume van de klik" data-tip="Volume van de klik">
    </div>`;
  document.body.append(dock);
  $<HTMLInputElement>('dkVol').value = String(getVolume());
  $('dkVol').oninput = e => setVolume(+(e.target as HTMLInputElement).value);
  $('dkFile').onchange = e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) useFile(f) };
  dock.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-src]');
    if (!b) return;
    if (b.dataset.src) { choose(b.dataset.src); return }
    switch (b.dataset.a) {
      case 'close': closeDock(); break;
      case 'play': playing() || busy ? pause() : play(); break;
      case 'back': seek(now() - 5); break;
      case 'fwd': seek(now() + 5); break;
      case 'mark': markNext(); break;
      case 'count': countOn = !countOn; store('akkoord.play.countin', countOn); draw(); break;
      case 'slower': setBpm(bpm - 1); break;
      case 'faster': setBpm(bpm + 1); break;
      case 'tap': {
        const t = performance.now() / 1000; taps = [...taps.slice(-8), t];
        const b2 = tapTempo(taps); if (b2) setBpm(b2);
        break;
      }
    }
  });
  watch.observe($('pages'), { childList: true }); watch.observe($('stage'), { childList: true, subtree: true });
  key = ''; body = ''; sync(); draw();
  timer = window.setInterval(tick, 100);
}
/** Plays one of the song's links in the dock right away (opens the dock if needed). */
export async function playLink(url: string) {
  if (!dock) openDock();
  const i = (song.meta.link || '').split('\n').map(l => l.trim()).filter(l => mediaOf(l)).indexOf(url.trim());
  if (i < 0) return false;
  await choose('m' + i);
  return true;
}
export function closeDock() {
  if (!dock) return;
  stopAll(); clearInterval(timer); watch.disconnect();
  dock.remove(); dock = null; cur = -1; paint();
}
export const dockOpen = () => !!dock;

/** The "Meespelen" button next to the song's links. */
export const playButton = () => `<button class="sm lnk" data-play data-tip="Meespelen met een opname of de metronoom; de secties lichten mee op">${icon('metro')} Meespelen</button>`;

export function initFollow(h: FollowHooks) {
  hooks = h;
  $('sLinks').addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-play]')) openDock() });
  // Tapping a section title while playing along jumps there.
  document.addEventListener('click', e => {
    if (!dock || mode === 'none') return;
    const sh = (e.target as HTMLElement).closest('.ak-sh'), b = sh?.closest<HTMLElement>('[data-seq]');
    if (!b || !b.closest('#pages,#stage')) return;
    const sp = tl[+b.dataset.seq!];
    if (!sp) return;
    e.stopPropagation(); e.preventDefault();
    seek(sp.start);
  }, true);
  // On stage: a button to open the dock.
  const sb = document.createElement('button');
  sb.id = 'stagePlayAlong'; sb.innerHTML = icon('metro'); sb.setAttribute('aria-label', 'Meespelen');
  sb.dataset.tip = 'Meespelen: opname of metronoom, het blad volgt';
  sb.onclick = e => { e.stopPropagation(); dock ? closeDock() : openDock() };
  $('stageNav').prepend(sb);
}
