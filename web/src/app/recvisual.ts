import { t as uiText, uiTable } from './i18n.ts';
// Read a copy of the recording, never reroute its speakers. A media element
// source cannot be undone, even with disconnect(). Without captureStream we
// keep Nu speelt's own seekable waveform and moving head instead.
import { load, store } from './core.ts';

const modes = ['bars', 'scope', 'ring', 'echo', 'meter', 'off'] as const;
type Mode = typeof modes[number];
const labels = uiTable(() => ({ bars: uiText('uiOpnames.spectrum'), scope: uiText('uiOpnames.oscilloscoop'), ring: uiText('uiOpnames.cirkel'), echo: uiText('uiOpnames.nabeeld'), off: uiText('firstday.off'), meter: uiText('uiOpnames.niveaumeter') }));
const key = 'akkoord.rec.visual';
const motion = matchMedia('(prefers-reduced-motion: reduce)');

export function visualizer(audio: HTMLAudioElement, root: HTMLElement, mix: AudioNode | null = null) {
  const button = root.querySelector<HTMLButtonElement>('[data-n=visual]')!;
  const canvas = root.querySelector<HTMLCanvasElement>('.pf-art')!;
  const g = canvas.getContext('2d');
  const saved = load<Mode | null>(key, null);
  let choice = saved && modes.includes(saved) ? saved : null;
  const current = (): Mode => choice ?? (motion.matches ? 'meter' : 'bars');
  let ctx: AudioContext | undefined, stream: MediaStream | undefined, source: MediaStreamAudioSourceNode | undefined;
  let analyser: AnalyserNode | undefined, frame = 0, last = 0;
  let activeSrc = '';
  const spectrum = new Uint8Array(1024), samples = new Uint8Array(2048), caps = new Float32Array(96);

  function release() {
    cancelAnimationFrame(frame);
    source?.disconnect();
    if (mix && analyser) mix.disconnect(analyser);
    analyser?.disconnect();
    stream?.getTracks().forEach(t => t.stop());
    ctx?.close().catch(() => {});
    source = analyser = stream = ctx = undefined;
    activeSrc = '';
  }
  function fallback() {
    release();
    canvas.dataset.mode = 'wave';
    root.classList.add('pf-static');
    const mode = current();
    button.textContent = mode === 'off' ? uiText('uiOpnames.beeldUit') : uiText('copy.waveform');
    button.title = mode === 'off' ? uiText('uiOpnames.beeldAanV') : uiText('uiOpnames.geenLivebeeldInDezeBrowser');
    button.disabled = mode !== 'off';
  }
  function update() {
    const kind = current();
    if (document.hidden || !canvas.isConnected) { release(); return }
    if (kind === 'off' || !g) { fallback(); return }
    const a = audio as HTMLAudioElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream };
    const capture = a.captureStream ?? a.mozCaptureStream;
    if (!mix && (!capture || !window.AudioContext)) { fallback(); return }
    if (activeSrc !== audio.src || (stream && !stream.active)) release();
    button.disabled = false;
    button.textContent = labels[kind];
    button.title = !choice && motion.matches
      ? uiText('uiOpnames.jeApparaatVraagtOmMinder')
      : uiText('uiOpnames.wisselBeeld');
    // When jumping to another take, loadedmetadata can still precede the
    // new audio track. Capture only once this source has decoded samples.
    const waiting = audio.paused || audio.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || audio.currentSrc !== audio.src;
    root.classList.toggle('pf-static', waiting);
    canvas.dataset.mode = kind;
    cancelAnimationFrame(frame);
    if (waiting) { release(); return }
    if (!analyser) {
      try {
        activeSrc = audio.src;
        if (!mix) {
          stream = capture!.call(audio);
          if (!stream.active || !stream.getAudioTracks().length) { fallback(); return }
          ctx = new AudioContext();
          source = ctx.createMediaStreamSource(stream);
        }
        // The mixer is already routed. Tap the sum, never just its clock.
        const input = mix ?? source!;
        analyser = input.context.createAnalyser();
        analyser.fftSize = samples.length;
        analyser.smoothingTimeConstant = 0.78;
        input.connect(analyser); // no destination, no second sound
        const c = ctx;
        if (c?.state === 'suspended') c.resume().catch(() => { if (ctx === c) fallback() });
      } catch { fallback(); return }
    }
    const css = getComputedStyle(canvas);
    const accent = css.color, ink = css.borderTopColor, alt = css.borderLeftColor;
    caps.fill(0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const paint = (now: number) => {
      if (!analyser || !canvas.isConnected || document.hidden) { release(); return }
      // An ended capture need not pause the underlying element. Reattach
      // to the current track without touching the listener's transport.
      if (stream && !stream.active) { update(); return }
      frame = requestAnimationFrame(paint);
      if (now - last < (kind === 'meter' ? 140 : 15)) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      // Cap the bitmap size for high-density phones and wide screens.
      const d = Math.min(2, devicePixelRatio || 1, 1800 / canvas.clientWidth);
      const w = Math.round(canvas.clientWidth * d), h = Math.round(canvas.clientHeight * d);
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      if (kind !== 'echo') g.clearRect(0, 0, w, h);
      if (kind !== 'scope' && kind !== 'meter') analyser.getByteFrequencyData(spectrum);
      if (kind !== 'bars' && kind !== 'ring') analyser.getByteTimeDomainData(samples);
      if (kind === 'meter') {
        let power = 0;
        for (const x of samples) power += ((x - 128) / 128) ** 2;
        const level = Math.max(0, 1 + Math.log10(power / samples.length) / 6);
        for (let i = 0; i < 36; i++) {
          g.fillStyle = i < 36 * level ? accent : ink;
          g.globalAlpha = i < 36 * level ? 1 : .16;
          g.fillRect((.1 + i / 45) * w, h * .42, w / 57, .16 * h);
        }
        g.globalAlpha = 1;
        return;
      }
      const grad = g.createLinearGradient(0, h, 0, 0);
      grad.addColorStop(0, alt); grad.addColorStop(.58, accent); grad.addColorStop(1, ink);
      if (kind === 'echo') {
        // Fade, rotate and gently expand the previous frame. Downsampling
        // then upsampling softens it without a costly full-screen filter.
        const fg = feedback.getContext('2d')!;
        fg.clearRect(0, 0, 480, 240);
        fg.drawImage(canvas, 0, 0, 480, 240);
        g.clearRect(0, 0, w, h);
        g.save();
        g.translate(w / 2, h / 2);
        g.rotate(.22 * dt);
        g.globalAlpha = Math.exp(-2.2 * dt);
        const size = 1 + .85 * dt;
        g.drawImage(feedback, -w * size / 2, -h * size / 2, w * size, h * size);
        g.restore();
      }
      if (kind !== 'scope') {
        const n = kind === 'ring' ? 96 : Math.min(88, Math.floor(w / (10 * d)));
        const step = w / n, radius = Math.min(w, h) * .19;
        g.fillStyle = grad;
        let lo = 1;
        for (let i = 0; i < n; i++) {
          // Log bands, with at least one bin per band at the bass end.
          const hi = Math.max(lo + 1, Math.round(900 ** ((i + 1) / n)));
          let amp = 0;
          while (lo < hi) amp = Math.max(amp, spectrum[lo++] / 255);
          if (kind === 'ring') {
            g.save(); g.translate(w / 2, h / 2); g.rotate(i * 2 * Math.PI / n);
            g.fillRect(-radius * .02, radius, radius * .04, 3 * d + radius * amp * 1.4);
            g.restore();
          } else {
            const bar = Math.max(2 * d, amp * h * (kind === 'echo' ? .35 : .88));
            const x = step * (i + .12);
            g.fillRect(x, kind === 'echo' ? h / 2 - bar : h - bar, step * .76, kind === 'echo' ? 2 * bar : bar);
            if (kind === 'bars') {
              caps[i] = Math.max(amp, caps[i] - dt * .34);
              g.fillStyle = ink;
              g.fillRect(x, h - caps[i] * h * .88 - 6 * d, step * .76, 2 * d);
              g.fillStyle = grad;
            }
          }
        }
      }
      if (kind === 'scope' || kind === 'echo') {
        g.beginPath();
        g.lineWidth = 2 * d; g.strokeStyle = kind === 'scope' ? accent : ink;
        for (let i = 0; i < samples.length; i++) g.lineTo(i * w / (samples.length - 1), h * (.5 + (samples[i] - 128) / 260));
        g.stroke();
      }
    };
    frame = requestAnimationFrame(paint);
  }
  const feedback = document.createElement('canvas');
  feedback.width = 480; feedback.height = 240;
  const events = ['loadeddata', 'playing', 'pause', 'emptied'];
  for (const ev of events) audio.addEventListener(ev, update);
  motion.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  update();
  return {
    next() {
      if (button.disabled) return;
      choice = modes[(modes.indexOf(current()) + 1) % modes.length];
      store(key, choice);
      update();
    },
    close() {
      for (const ev of events) audio.removeEventListener(ev, update);
      motion.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
      release();
    },
  };
}
