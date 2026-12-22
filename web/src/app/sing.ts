import { t as uiText, uiAttribute } from './i18n.ts';
// Meezingen: sing along with the karaoke or instrumental track. Full screen,
// big text, the line being sung highlighted and the next one dimmed, scrolled
// to the middle; made for the stage or a big screen. The clock is the
// Meespelen dock's (follow.ts), so the source, loop and slow-down apply here
// too. Line times come from the song's anchors (song/linetime.ts): section
// stamps, and the cues of a timed lyric import (LRCLIB) when the original plays
// or the song has no stamps.
//
// Lyrics are band-only (AGENTS rule 1): this view only renders text the
// member already has (the song's body from /api/songs/{id}), and follow.ts only
// offers it to signed-in members of the full tiers (never aanhang or guests).

import { esc, app, full } from './core.ts';
import { icon } from './icons.ts';
import { fmtClock, type Song } from '../song/parse.ts';
import { lineTimeline, sungAt, lineProgress, takeTimeline, type TakePoint, type LineTime } from '../song/linetime.ts';
import { keyStep } from './listen.ts';

export interface SingHost {
  song(): Song;
  bpm(): number | null;
  beats(): number;
  time(): number;
  playing(): boolean;
  toggle(): void;
  seek(t: number): void;
  source(): string;
  /** Source generation, only for the band's reference or newest take. */
  takeSession(): number | null;
  /** The original recording plays (its YouTube/Spotify link or the Origineel track): imported line times then always apply. */
  original(): boolean;
  timing():unknown;
  lines():LineTime[]|undefined;
  status():string;
  canSave():boolean;
  correct(lines:LineTime[]):void;
  /** What the listening volume can do for the source (player.ts Source.volume), and its control (listen.ts). */
  volume(): string;
  volHtml(): string;
}

let el: HTMLElement | null = null, host: SingHost | null = null, timer = 0;
let lines: LineTime[] = [], forSong: Song | null = null, forOrig = false, cur = -2, back: HTMLElement | null = null;
let sheet: LineTime[] = [], session: number | null = null, upcoming = -1;
let binding:unknown;
let points: TakePoint[] = [], picking = false, rest: number | undefined;

/** How many lines there are to sing (0: nothing to offer). */
export const sungLines = (song: Song) => song.sections.reduce((n, s) => n + s.lines.filter(l => (l.kind === 'pair' || l.kind === 'lyric') && l.lyric.trim()).length, 0);
export const singOpen = () => !!el;

function build() {
  const h = host!, song = h.song();
  forSong = song; forOrig = h.original();
  session = h.takeSession(); points = []; picking = false; rest = undefined;
  binding=h.timing();
  sheet = lines = h.lines() ?? lineTimeline(song, { bpm: h.bpm(), beats: h.beats(), cues: forOrig ? 'always' : 'fallback' });
  cur = -2;
  const body = el!.querySelector<HTMLElement>('.sg-lines')!;
  body.innerHTML = lines.length
    ? lines.map((l, i) => `${i === 0 || lines[i - 1].seq !== l.seq ? `<h3 class="sg-sec">${esc(l.sec)}</h3>` : ''}<p class="sg-l${l.timed ? '' : ' est'}" role="button" tabindex="0" data-i="${i}">${esc(l.text.trim())}</p>`).join('')
    : `<p class="sg-empty">${uiText('uiLiedjes.ditLiedjeHeeftGeenTekst')}</p>`;
  el!.querySelector('.sg-title')!.textContent = song.title || uiText('uiOpnames.meezingen');
  el!.querySelector<HTMLElement>('.sg-hint')!.hidden = session !== null || !lines.length || lines.some(l => l.timed);
  el!.querySelector<HTMLElement>('.sg-sync')!.hidden = session === null;
  showSync();
}

function showSync(error?: string) {
  const box = el!;
  box.classList.toggle('sg-picking', picking);
  box.querySelector('.sg-status')!.textContent = error ?? (picking
    ? rest === undefined ? uiText('uiLiedjes.tikOpDeRegelDie') : uiText('uiLiedjes.tussenspelTikOpDeEerste')
    : points.length ? `${uiText('uiLiedjes.geschat')} ${points.length} ${points.length === 1 ? 'correctie' : 'correcties'} ${uiText('uiLiedjes.voorDezeSessie')}` : host!.status()===uiText('uiLiedjes.sectiesGeschat')?uiText('uiLiedjes.timingGeschatVoorDezeTake'):host!.status());
  const save=box.querySelector<HTMLElement>('[data-sg=save]')!;
  save.hidden=picking||!points.length||!host!.canSave();
  box.querySelector('[data-sg=align]')!.textContent = picking ? uiText('firstsub.cancel') : 'Gelijkzetten';
  box.querySelector<HTMLElement>('[data-sg=rest]')!.hidden = picking;
  box.querySelector<HTMLElement>('[data-sg=reset]')!.hidden = picking || !points.length;
  cur = -2;
}

function align(i: number) {
  if (!host || session === null || host.takeSession() !== session || host.song() !== forSong) return;
  const gap = rest ?? points.find(p => p.line === i)?.rest;
  const next = [...points.filter(p => p.line !== i), { line: i, at: host.time(), rest: gap }];
  const mapped = takeTimeline(sheet, next);
  if (!mapped) { showSync(uiText('uiLiedjes.ditPastNietBijDe')); return }
  points = next; lines = mapped; picking = false; rest = undefined;
  showSync();
}

function tick() {
  if (!el || !host) return;
  if (host.timing()!==binding || host.song() !== forSong || host.original() !== forOrig || host.takeSession() !== session) build();
  const t = host.time();
  el.querySelector('.sg-time')!.textContent = fmtClock(t);
  el.querySelector('.sg-src')!.textContent = host.source();
  const vb = el.querySelector<HTMLElement>('.sg-vol')!, vk = host.volume() + host.source();
  if (vb.dataset.k !== vk) { vb.dataset.k = vk; vb.innerHTML = host.volHtml() }
  const pb = el.querySelector<HTMLElement>('[data-sg=play]')!, p = host.playing();
  if (pb.dataset.on !== String(p)) { pb.dataset.on = String(p); pb.innerHTML = icon(p ? 'pause' : 'play'); pb.setAttribute('aria-label', p ? uiText('uiLiedjes.pauze') : uiText('context.play')) }
  if (picking) return; // Hold the scroll position while the singer chooses an entrance.
  const { active: i, next } = sungAt(lines, t);
  if (i !== cur || next !== upcoming) {
    cur = i; upcoming = next;
    for (const x of el.querySelectorAll('.sg-l.on,.sg-l.nx,.sg-l.past')) x.classList.remove('on', 'nx', 'past');
    const ps = el.querySelectorAll<HTMLElement>('.sg-l');
    ps.forEach((x, k) => { if (k < next && k !== i) x.classList.add('past') });
    const on = ps[i], nx = ps[next];
    on?.classList.add('on'); nx?.classList.add('nx');
    const focus = on ?? nx;
    if (focus) {
      const box = el.querySelector<HTMLElement>('.sg-lines')!;
      const top = focus.offsetTop - box.clientHeight * 0.38;
      box.scrollTo({ top: Math.max(0, top), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
  }
  const on = i >= 0 ? el.querySelector<HTMLElement>(`.sg-l[data-i="${i}"]`) : null;
  on?.style.setProperty('--p', String(lineProgress(lines, i, t)));
}

const keys = (e: KeyboardEvent) => {
  if (!el || !host) return;
  const line = (e.target as HTMLElement).closest?.('.sg-l') as HTMLElement | null;
  if (line && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (!e.repeat) line.click() }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSing() }
  else if (e.key === ' ' && !(e.target as HTMLElement).closest('button,input,select,textarea')) { e.preventDefault(); host.toggle(); tick() }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); host.seek(host.time() - 5); tick() }
  else if (e.key === 'ArrowRight') { e.preventDefault(); host.seek(host.time() + 5); tick() }
  else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as HTMLElement).closest('input,select,textarea')) { e.preventDefault(); keyStep(e.key === 'ArrowUp' ? 1 : -1, el) } // the music's volume (listen.ts)
};

/** Open Meezingen over the page. Refuses for anyone who may not read lyrics. */
export function openSing(h: SingHost) {
  if (!app.me || !full()) return;
  host = h;
  if (!el) {
    back = document.activeElement as HTMLElement | null;
    el = document.createElement('div');
    el.id = 'sing'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', uiText('uiOpnames.meezingen'));
    el.innerHTML = `<div class="sg-bar"><b class="sg-title"></b><span class="sg-src small"></span><span class="sp"></span>
        <button class="sm" data-sg="back" aria-label="${uiAttribute('uiOpnames.n5SecondenTerug2')}">−5</button><button class="pri" data-sg="play" aria-label="${uiAttribute('context.play')}"></button><button class="sm" data-sg="fwd" aria-label="5 seconden vooruit">+5</button>
        <span class="sg-time"></span><span class="sg-vol"></span>
        <button class="sm" data-sg="close" aria-label="${uiAttribute('uiLiedjes.meezingenSluiten')}" data-tip="${uiAttribute('uiLiedjes.sluitenEscDeMuziekSpeelt')}">${icon('x')}</button></div>
      <p class="sg-hint small" hidden>${uiText('uiLiedjes.deRegelsZijnGeschatUit')}</p>
      <div class="sg-sync" hidden><span class="sg-status" role="status"></span>
        <button class="sm" data-sg="align">${uiText('uiLiedjes.gelijkzetten')}</button>
        <button class="sm" data-sg="rest">${uiText('uiLiedjes.tussenspel')}</button>
        <button class="sm" data-sg="reset" hidden>${uiText('uiOpnames.herstel')}</button><button class="sm" data-sg="save" hidden>${uiText('uiLiedjes.bekijkenEnOpslaan')}</button></div>
      <div class="sg-lines"></div>`;
    el.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-sg]'), l = (e.target as HTMLElement).closest<HTMLElement>('.sg-l');
      if (b) {
        if (b.dataset.sg === 'close') closeSing();
        else if (b.dataset.sg === 'play') host?.toggle();
        else if (b.dataset.sg === 'back') host?.seek((host?.time() ?? 0) - 5);
        else if (b.dataset.sg === 'fwd') host?.seek((host?.time() ?? 0) + 5);
        else if (b.dataset.sg === 'save') host?.correct(lines);
        else if (b.dataset.sg === 'align' || b.dataset.sg === 'rest') {
          picking = !picking; rest = b.dataset.sg === 'rest' ? host?.time() : undefined;
          showSync();
        } else if (b.dataset.sg === 'reset') {
          points = []; lines = sheet; showSync();
        }
      } else if (l) {
        const i = Number(l.dataset.i);
        if (picking) align(i);
        else host?.seek(lines[i].start);
      }
      tick();
    });
    document.body.append(el);
    addEventListener('keydown', keys, true);
    timer = window.setInterval(tick, 100);
  }
  build(); tick();
  el.querySelector<HTMLElement>('[data-sg=play]')?.focus();
}

export function closeSing() {
  if (!el) return;
  clearInterval(timer); removeEventListener('keydown', keys, true);
  el.remove(); el = null; host = null; sheet = lines = []; points = []; forSong = null; session = null;
  back?.focus?.(); back = null;
}
