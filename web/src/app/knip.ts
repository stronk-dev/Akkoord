import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Knip aanpassen (docs/UX.md §4ak): fix where one take starts or ends, from
// the take itself. Bram hears that a take stops 20 s early; under ⋯ on that
// take he opens this, sees only that take with what comes before and after
// it in the night's recording, drags the end (or taps +1 s), listens to the
// transition and taps Klaar. Only that take is made again (the server's
// republish of one chapter with a new source revision, takes.go); its
// comments, ratings and favourites stay. The whole editor stays one link away.
//
//   GET  /api/recordings/{take}/recut  -> the source's edges for this chapter (the source's uploader only)
//   POST /api/recordings/{take}/recut  {rev, start, end} -> {state: done|queued|browser, render?, rev, take}
//
// The source id never reaches anyone who may not see it: the server answers
// 403 with the uploader's name, and the dialog offers to tell them.

import { t as labelText } from './i18n.ts';
import { formDialog, api, esc, toast, modal, bp } from './core.ts';
import { icon } from './icons.ts';
import { claimPlayback } from './playback.ts';
import { envelope } from './recpeaks.ts';
import { snapQuiet, type Envelope } from '../music/recedit.ts';

export interface KnipTake { id: number; name: string; day: string }
export interface KnipHost {
  /** Without ffmpeg on the server: cut the chapter of the source in this browser and upload it as the take. */
  browser(src: number, chapter: string, progress: (f: number, msg: string) => void): Promise<void>;
  /** The take was made again (or will be, by the server). */
  done(): void;
}
interface Recut {
  source: number; rev: number; duration: number; proxy?: boolean;
  chapter: { id: string; start: number; end: number; title?: string; song?: number };
  prev_end: number; next_start: number;
}

const clock = (s: number) => {
  const t = Math.max(0, Math.round(s)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), x = t % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(x).padStart(2, '0');
};
const ms = (n: number) => Math.round(n * 1000) / 1000;

/** The window around a take: the take and at least 30 s on each side (within the recording). */
export function knipWindow(start: number, end: number, duration: number): [number, number] {
  const pad = Math.max(30, (end - start) * 0.15);
  return [Math.max(0, start - pad), Math.min(duration, end + pad)];
}
/** Keep the edges inside the neighbours, at least a second apart. */
export function clampEdges(start: number, end: number, lo: number, hi: number): [number, number] {
  const s = Math.min(Math.max(lo, start), hi - 1);
  return [ms(s), ms(Math.max(s + 1, Math.min(hi, end)))];
}

/** Open Knip aanpassen for a take. */
export async function openKnip(take: KnipTake, host: KnipHost) {
  const g = await api<Recut & { uploader?: string; error?: string }>('GET', `/api/recordings/${take.id}/recut`, undefined, true);
  if (g.status === 403) {
    const who = g.j?.uploader || uiText('knip.whoRecorded');
    const ok = await modal({ title: uiText('context.trim'), icon: 'scissors', note: `<p>${uiText('uiOpnames.alleen')} <b>${esc(who)}</b> ${uiText('uiOpnames.kanDezeTakeOpnieuwKnippen')} ${esc(who)}${uiText('uiOpnames.sOpnameVanDeAvond')}</p><p class="small">${uiText('uiOpnames.laatHetWetenMetEen')}</p>`,
      field: { label: uiText('copy.reaction'), value: uiText('uiOpnames.deKnipKloptNietDeze') }, ok: uiText('uiOpnames.reactiePlaatsen') });
    if (typeof ok === 'string' && ok.trim()) {
      const r = await api('POST', `/api/recordings/${take.id}/comments`, { body: ok.trim(), at: 0 });
      toast(r.ok ? `${uiText('uiOpnames.reactieGeplaatst')} ${who} ${uiText('uiOpnames.krijgtEenMelding')}` : uiText('uiOpnames.plaatsenLukteNiet'), 4000, r.ok ? 'nod' : 'shake');
    }
    return;
  }
  if (g.status === 410) { toast(uiText('uiOpnames.deOpnameWaarDezeTake')); return }
  if (!g.ok) { toast(uiText('uiOpnames.knipAanpassenLuktNuNiet')); return }
  const rc = g.j;
  // The waveform of the window: the server's fine peaks, else the recording's overview.
  const [w0, w1] = knipWindow(rc.chapter.start, rc.chapter.end, rc.duration);
  let env: Envelope | null = await envelope(rc.source, w0, w1);
  if (!env) {
    const s = await api<{ peaks?: number[]; duration: number }>('GET', `/api/recordings/${rc.source}`, undefined, true);
    const pk = s.ok ? s.j.peaks : undefined;
    if (pk?.length && s.j.duration) { const n = pk.length / 2; env = { start: 0, step: s.j.duration / n, values: Array.from({ length: n }, (_, i) => Math.max(Math.abs(pk[2 * i]), Math.abs(pk[2 * i + 1])) / 128) } }
  }
  let [start, end] = [rc.chapter.start, rc.chapter.end];
  const lo = Math.max(0, rc.prev_end), hi = Math.min(rc.duration, rc.next_start || rc.duration);
  let snap = true, busy = false, playT = 0, raf = 0;
  const audio = new Audio(bp(`/api/recordings/${rc.source}/audio`) + (rc.proxy ? '?v=proxy' : ''));
  audio.preload = 'none';

  const { dialog: d, show: showForm } = formDialog('panel');
  d.className = 'dlg knip';
  d.setAttribute('aria-label', uiText('context.trim'));
  d.innerHTML = `<header class="jhead"><h2>${icon('scissors')} ${uiText('context.trim')}</h2><button data-k="x" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></header>
    <p class="kn-kick small">${esc(take.name)} · ${esc(new Date(take.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }))}</p>
    <p class="small">${uiText('uiOpnames.uitDeOpnameVanDe')}${clock(rc.chapter.start)}–${clock(rc.chapter.end)}${uiText('uiOpnames.jeZietAlleenDezeTake')}</p>
    <div class="kn-wave" id="knWave"><canvas aria-hidden="true"></canvas><span class="kn-old" data-e="s" title="${uiAttribute('uiOpnames.oudeBegin')}"></span><span class="kn-old" data-e="e" title="${uiAttribute('uiOpnames.oudeEind')}"></span>
      <span class="kn-sel"></span><span class="kn-head" hidden></span>
      <button class="kn-grip" data-g="s" role="slider" aria-label="${uiAttribute('uiOpnames.beginVanDeTake')}" aria-valuemin="${lo}" aria-valuemax="${hi}">${icon('left')}</button>
      <button class="kn-grip" data-g="e" role="slider" aria-label="${uiAttribute('uiOpnames.eindVanDeTake')}" aria-valuemin="${lo}" aria-valuemax="${hi}">${icon('right')}</button></div>
    <p class="small kn-times" aria-live="polite"></p>
    <label class="chk small"><input type="checkbox" id="knSnap" checked> ${icon('magnet')} ${uiText('uiOpnames.naarStilteEenLosgelatenGreep')}</label>
    <div class="kn-nudge">
      <span class="g"><span class="small">${uiText('live.from')}</span><button class="sm" data-k="s-">−1 s</button><button class="sm" data-k="s+">+1 s</button><button class="sm" data-k="ps" data-tip="${uiAttribute('uiOpnames.beluisterDeOvergangNaarHet')}">${icon('play')} ${uiText('uiOpnames.overgang')}</button></span>
      <span class="g"><span class="small">${uiText('live.to')}</span><button class="sm" data-k="e-">−1 s</button><button class="sm" data-k="e+">+1 s</button><button class="sm" data-k="pe" data-tip="${uiAttribute('uiOpnames.beluisterDeOvergangNaHet')}">${icon('play')} ${uiText('uiOpnames.overgang')}</button></span>
    </div>
    <p class="small kn-prog" aria-live="polite" hidden></p>
    <div class="kn-foot"><button class="pri" data-k="ok">${icon('check')} ${labelText('runband.finish')}</button>
      <span class="small">${uiText('uiOpnames.alleenDezeTakeWordtOpnieuw')}</span>
      <a class="small" href="/opnames/${rc.source}/bewerken" data-k="full">${uiText('uiOpnames.heleOpnameBewerken')}</a></div>`;
  document.body.append(d);
  const wave = d.querySelector<HTMLElement>('#knWave')!, cv = wave.querySelector('canvas')!;
  const pct = (t: number) => `${((t - w0) / (w1 - w0) * 100).toFixed(3)}%`;
  const tOf = (x: number) => { const b = wave.getBoundingClientRect(); return w0 + Math.max(0, Math.min(1, (x - b.left) / b.width)) * (w1 - w0) };
  const drawWave = () => {
    const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const c = cv.getContext('2d')!; c.scale(dpr, dpr);
    c.fillStyle = getComputedStyle(wave).color;
    const n = Math.floor(W / 3);
    for (let i = 0; i < n; i++) {
      const a = w0 + (i / n) * (w1 - w0), b = w0 + ((i + 1) / n) * (w1 - w0);
      let v = 0.04;
      if (env) {
        const i0 = Math.max(0, Math.floor((a - env.start) / env.step)), i1 = Math.min(env.values.length, Math.ceil((b - env.start) / env.step));
        for (let k = i0; k < i1; k++) v = Math.max(v, env.values[k]);
      }
      const h = Math.max(1, Math.min(1, v) * (H - 8));
      c.fillRect(i * 3, (H - h) / 2, 2, h);
    }
  };
  const draw = () => {
    const sel = wave.querySelector<HTMLElement>('.kn-sel')!;
    sel.style.left = pct(start); sel.style.width = `${((end - start) / (w1 - w0) * 100).toFixed(3)}%`;
    const gs = wave.querySelector<HTMLElement>('[data-g=s]')!, ge = wave.querySelector<HTMLElement>('[data-g=e]')!;
    gs.style.left = pct(start); ge.style.left = pct(end);
    gs.setAttribute('aria-valuenow', String(start)); gs.setAttribute('aria-valuetext', clock(start));
    ge.setAttribute('aria-valuenow', String(end)); ge.setAttribute('aria-valuetext', clock(end));
    for (const o of wave.querySelectorAll<HTMLElement>('.kn-old')) { const t = o.dataset.e === 's' ? rc.chapter.start : rc.chapter.end; o.style.left = pct(t); o.hidden = Math.abs(t - (o.dataset.e === 's' ? start : end)) < 0.05 }
    const was = rc.chapter.end - rc.chapter.start, now = end - start, diff = now - was;
    d.querySelector('.kn-times')!.textContent = `${uiText('live.from')} ${clock(start)} · eind ${clock(end)} · ${clock(now)} lang${Math.abs(diff) >= 0.5 ? ` (${diff > 0 ? '+' : '−'}${clock(Math.abs(diff))})` : ''}`;
    d.querySelector<HTMLButtonElement>('[data-k=ok]')!.disabled = busy;
  };
  const set = (which: 's' | 'e', t: number) => {
    [start, end] = which === 's' ? clampEdges(t, end, lo, hi) : clampEdges(start, t, lo, hi);
    if (which === 'e' && end - start < 1) end = ms(start + 1);
    draw();
  };
  const settle = (which: 's' | 'e') => {
    if (!snap || !env) return;
    set(which, snapQuiet(which === 's' ? start : end, env));
  };
  // Overgang is one source on the shared transport: it stops the dock, and the dock stops it.
  let release: (() => void) | undefined;
  const stop = () => { audio.pause(); release?.(); release = undefined; clearTimeout(playT); cancelAnimationFrame(raf); wave.querySelector<HTMLElement>('.kn-head')!.hidden = true };
  const audition = (from: number, to: number) => {
    stop();
    const head = wave.querySelector<HTMLElement>('.kn-head')!;
    audio.currentTime = Math.max(0, from);
    release = claimPlayback('audition', stop);
    void audio.play().catch(() => toast(uiText('uiOpnames.afspelenLuktNietInDeze')));
    head.hidden = false;
    const tick = () => { head.style.left = pct(audio.currentTime); if (!audio.paused) raf = requestAnimationFrame(tick) };
    raf = requestAnimationFrame(tick);
    playT = window.setTimeout(stop, (to - from) * 1000 + 150);
  };
  // Dragging a grip: pointer capture, the time follows the finger; Naar stilte on release.
  wave.addEventListener('pointerdown', e => {
    const g = (e.target as Element).closest<HTMLElement>('[data-g]');
    if (!g) return;
    e.preventDefault(); g.setPointerCapture(e.pointerId);
    const which = g.dataset.g as 's' | 'e';
    const move = (ev: PointerEvent) => set(which, tOf(ev.clientX));
    const up = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); settle(which) };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  });
  wave.addEventListener('keydown', e => {
    const g = (e.target as Element).closest<HTMLElement>('[data-g]');
    if (!g || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const which = g.dataset.g as 's' | 'e', step = (e.shiftKey ? 1 : 0.1) * (e.key === 'ArrowLeft' ? -1 : 1);
    set(which, (which === 's' ? start : end) + step);
  });
  const finish = async () => {
    if (busy) return;
    if (Math.abs(start - rc.chapter.start) < 0.001 && Math.abs(end - rc.chapter.end) < 0.001) { d.close(); return }
    busy = true; draw(); stop();
    const prog = d.querySelector<HTMLElement>('.kn-prog')!;
    prog.hidden = false; prog.textContent = uiText('setlist.saving');
    const r = await api<{ state: 'done' | 'queued' | 'browser'; render?: string[]; rev: number }>('POST', `/api/recordings/${take.id}/recut`, { rev: rc.rev, start, end });
    if (!r.ok) {
      busy = false; prog.hidden = true; draw();
      toast(r.status === 409 ? uiText('uiOpnames.deOpnameIsIntussenGewijzigd') : r.status === 403 ? uiText('uiOpnames.alleenWieDeAvondOpnam') : uiText('firstday.failedSave'), 6000, 'shake');
      return;
    }
    try {
      if (r.j.state === 'browser') {
        await host.browser(rc.source, rc.chapter.id, (f, msg) => { prog.textContent = `${msg} ${Math.floor(f * 100)}%` });
        toast(uiText('uiOpnames.deTakeIsOpnieuwGeknipt'), 5000, 'nod');
      } else if (r.j.state === 'queued') toast(uiText('uiOpnames.deServerKniptDeTake'), 5000, 'nod');
      else toast(uiText('uiOpnames.bijgewerktPunt'), 3000, 'nod');
    } catch (err) {
      toast((err as Error).message || uiText('uiOpnames.opnieuwMakenLukteNiet'), 6000, 'shake');
    }
    d.close();
    host.done();
  };
  d.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-k]');
    if (!b) return;
    switch (b.dataset.k) {
      case 'x': d.close(); break;
      case 's-': set('s', start - 1); break;
      case 's+': set('s', start + 1); break;
      case 'e-': set('e', end - 1); break;
      case 'e+': set('e', end + 1); break;
      case 'ps': audition(start - 2, start + 4); break;
      case 'pe': audition(end - 4, end + 2); break;
      case 'ok': void finish(); break;
      case 'full': d.close(); break;
    }
  });
  d.querySelector<HTMLInputElement>('#knSnap')!.onchange = e => { snap = (e.target as HTMLInputElement).checked };
  d.addEventListener('close', () => { stop(); audio.removeAttribute('src'); d.remove() });
  showForm({head:d.querySelector<HTMLElement>('header')!});
  drawWave(); draw();
  addEventListener('resize', drawWave);
  d.addEventListener('close', () => removeEventListener('resize', drawWave));
}

export const KNIP_CSS = `
dialog.knip{width:min(980px,calc(100vw - 16px));max-width:none}
.knip .jhead h2{display:flex;gap:8px;align-items:center}.knip .jhead h2 .ic{width:20px;height:20px}
.knip .kn-kick{font-weight:700;color:var(--ink);margin:0}
.kn-wave{position:relative;height:150px;margin:10px 0 6px;border-radius:10px;background:var(--card);color:color-mix(in srgb,var(--mut) 70%,transparent);touch-action:none;user-select:none}
.kn-wave canvas{position:absolute;inset:0;width:100%;height:100%}
.kn-sel{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--acc) 16%,transparent);border-left:3px solid var(--acc);border-right:3px solid var(--acc);pointer-events:none}
.kn-old{position:absolute;top:0;bottom:0;border-left:2px dashed var(--mut);pointer-events:none}
.kn-head{position:absolute;top:0;bottom:0;border-left:2px solid var(--ink);pointer-events:none}
.kn-grip{position:absolute;top:50%;width:30px;height:56px;margin:-28px 0 0 -15px;padding:0;border:0;border-radius:8px;background:var(--action);color:#fff;display:grid;place-items:center;cursor:ew-resize;touch-action:none;z-index:1}
.kn-grip .ic{width:16px;height:16px}.kn-grip:focus-visible{outline:3px solid var(--sup);outline-offset:2px}
@media (pointer:fine){.kn-grip{width:24px;height:46px;margin:-23px 0 0 -12px}}
.kn-nudge{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}
.kn-nudge .g{display:flex;gap:4px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:4px 6px;flex-wrap:wrap}
.kn-nudge .g .sm{min-height:40px;min-width:48px}
.kn-foot{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:12px}.kn-foot .small{flex:1 1 200px}
@media (max-width:600px){.kn-wave{height:120px}.kn-nudge .g{flex:1 1 100%;justify-content:space-between}}
`;
