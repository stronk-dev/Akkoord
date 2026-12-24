import { t as uiText, uiAttribute } from './i18n.ts';
import { t as musicText } from './i18n.ts';
// Stemmen: a tuner on this device's microphone (Web Audio, pitch.ts; nothing
// recorded or sent), a reference pitch (A4 adjustable, stored per device), the
// strings of the song's tuning as targets, and a needle. A string chip plays
// its note as a reference tone.

import { t as labelText } from './i18n.ts';
import { overlay, esc, load, store, toast } from './core.ts';
import { icon } from './icons.ts';
import { detectPitch, noteOf, nearestString, noteName, hzOf } from '../music/pitch.ts';
import { parseTuning } from '../music/tuning.ts';

const LS_A4 = 'akkoord.a4';

/** Open the tuner; tuning is a song's Tuning: field (empty: standard). */
export function openTuner(tuning = '', song = '') {
  if (document.getElementById('tunerDlg')) return;
  const t = parseTuning(tuning), strings = t.midi;
  let a4 = Math.max(415, Math.min(466, +load<number>(LS_A4, 440) || 440));
  const d = document.createElement('dialog');
  d.id = 'tunerDlg';
  d.setAttribute('aria-labelledby', 'tuT');
  d.innerHTML = `<h2 id="tuT">${icon('note')} ${musicText('set.tune')}</h2><div class="ovBody">
    <p class="small">${uiText('uiLiedjes.doel')} <b>${esc(t.id === 'std' ? 'standaard' : t.name)}</b>${song ? ` ${uiText('uiLiedjes.uit4')} ${esc(song)})` : ''}${uiText('uiLiedjes.tikOpEenSnaarVoor')}</p>
    <div class="tu-strings" role="group" aria-label="${uiAttribute('tabsheet.strings')}">${strings.map((m, i) => `<button class="sm" data-s="${i}">${esc(noteName(m))}</button>`).join('')}</div>
    <div id="tuAsk" class="tu-ask">
      <p>${icon('mic')} ${musicText('set.tune')} ${uiText('uiLiedjes.luistertViaJe')} <b>microfoon</b>${uiText('uiLiedjes.hetGeluidBlijftOpDit')}</p>
      <button class="pri" id="tuStart">${icon('mic')} ${uiText('uiLiedjes.microfoonAanzetten')}</button>
    </div>
    <div id="tuLive" hidden>
      <svg class="tu-dial" viewBox="0 0 200 120" aria-hidden="true">
        <path d="M20 110 A80 80 0 0 1 180 110" fill="none" stroke="currentColor" stroke-opacity=".2" stroke-width="10"/>
        <path d="M93 32 A80 80 0 0 1 107 32" fill="none" stroke="#2e9d57" stroke-width="10"/>
        <line id="tuNeedle" x1="100" y1="110" x2="100" y2="36" stroke="var(--acc)" stroke-width="4" stroke-linecap="round"/>
        <circle cx="100" cy="110" r="6" fill="currentColor"/>
      </svg>
      <div class="tu-read"><b id="tuNote">–</b> <span id="tuCents" class="small"></span></div>
      <div class="small" id="tuHz" aria-live="polite">${uiText('uiLiedjes.speelEenSnaar')}</div>
    </div>
    <div id="tuErr" role="alert" class="small"></div>
    </div><div class="ovFoot row"><label class="small">${uiText('uiLiedjes.stemtoonA4')} <input type="number" id="tuA4" min="415" max="466" step="1" value="${a4}" style="width:70px"> Hz</label><span class="sp"></span><button class="pri" data-t="x">${labelText('runband.finish')}</button></div>`;
  document.body.append(d);
  const q = <T extends HTMLElement = HTMLElement>(s: string) => d.querySelector<T>(s)!;
  let ctx: AudioContext | null = null, stream: MediaStream | null = null, timer = 0, smooth = 0, heard = 0;
  const stop = () => {
    clearInterval(timer); timer = 0;
    stream?.getTracks().forEach(tr => tr.stop()); stream = null;
    ctx?.close().catch(() => {}); ctx = null;
  };
  async function start() {
    q('#tuErr').textContent = '';
    if (!navigator.mediaDevices?.getUserMedia) { q('#tuErr').textContent = uiText('uiLiedjes.dezeBrowserGeeftGeenToegang'); return }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) {
      q('#tuErr').textContent = (e as DOMException)?.name === 'NotAllowedError'
        ? uiText('uiLiedjes.geenToegangTotDeMicrofoon')
        : uiText('uiLiedjes.deMicrofoonKonNietStarten');
      return;
    }
    if (!d.open) { stop(); return }
    ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser();
    an.fftSize = 4096; src.connect(an);
    const buf = new Float32Array(an.fftSize);
    q('#tuAsk').hidden = true; q('#tuLive').hidden = false;
    timer = window.setInterval(() => {
      an.getFloatTimeDomainData(buf);
      const p = detectPitch(buf, ctx!.sampleRate);
      if (!p) { if (Date.now() - heard > 1500) { q('#tuHz').textContent = uiText('uiLiedjes.speelEenSnaar'); d.dataset.state = '' } return }
      heard = Date.now();
      smooth = smooth && Math.abs(Math.log2(p.hz / smooth)) < 0.03 ? smooth * 0.7 + p.hz * 0.3 : p.hz;
      draw(smooth);
    }, 60);
  }
  function draw(hz: number) {
    const n = noteOf(hz, a4), s = nearestString(hz, strings, a4);
    // Near a target string (within three semitones): aim at it; else the nearest note.
    const aim = s && Math.abs(s.cents) <= 300 ? { name: noteName(s.midi), cents: s.cents, i: s.i } : { name: n.name + n.octave, cents: n.cents, i: -1 };
    const c = Math.max(-50, Math.min(50, aim.cents));
    q('#tuNeedle').setAttribute('transform', `rotate(${(c / 50) * 60} 100 110)`);
    q('#tuNote').textContent = aim.name;
    q('#tuCents').textContent = Math.abs(aim.cents) <= 3 ? 'zuiver' : `${aim.cents > 0 ? '+' : ''}${aim.cents} cent · ${aim.cents > 0 ? uiText('tune.tooHigh') : uiText('tune.tooLow')}`;
    q('#tuHz').textContent = `${hz.toFixed(1)} Hz · ${n.name}${n.octave} ${n.cents >= 0 ? '+' : ''}${n.cents}`;
    d.dataset.state = Math.abs(aim.cents) <= 3 ? 'ok' : aim.cents > 0 ? 'high' : 'low';
    d.querySelectorAll<HTMLElement>('[data-s]').forEach(b => b.classList.toggle('on', +b.dataset.s! === aim.i));
  }
  function tone(midi: number) {
    const ac = new AudioContext(), o = ac.createOscillator(), g = ac.createGain();
    o.type = 'triangle'; o.frequency.value = hzOf(midi, a4);
    g.gain.setValueAtTime(0.0001, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 1.6);
    o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 1.7);
    o.onended = () => ac.close().catch(() => {});
  }
  q('#tuStart').onclick = start;
  q<HTMLInputElement>('#tuA4').onchange = e => {
    const v = Math.round(+(e.target as HTMLInputElement).value);
    if (!(v >= 415 && v <= 466)) { (e.target as HTMLInputElement).value = String(a4); toast(uiText('tune.pitchRange')); return }
    a4 = v; store(LS_A4, a4);
  };
  d.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-t],[data-s]');
    if (b?.dataset.t === 'x') d.close();
    if (b?.dataset.s) tone(strings[+b.dataset.s]);
  });
  d.addEventListener('close', () => { stop(); d.remove() });
  overlay({ kind: 'panel', root: d, focusHeading: true });
}
