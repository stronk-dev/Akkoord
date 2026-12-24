// The pupil's recorder on /lesbrief/{token}/stuur (S98 P4, DESIGN §13a).
// Loaded only on the file form, after the device consented. It records in
// the page with the browser's own MediaRecorder, shows a level meter and a
// clock that stops at 15 minutes, plays the take back, and sends it to this
// server with a progress bar, to the same form route the page works with
// without script. It talks to nothing but this server; the file picker
// below it stays as it is (and also gets the progress bar).
import { MAX_SECONDS, clock, pickType, fileName, level, percent, fill, refusal, receiptOf } from './pure.ts';

const main = document.getElementById('lessonSend') as HTMLElement | null;
const form = document.getElementById('lbSend') as HTMLFormElement | null;
if (main && form) start(main, form);

function start(main: HTMLElement, form: HTMLFormElement) {
  let W: Record<string, string> = {};
  try { W = JSON.parse(main.dataset.text || '{}') } catch { /* the words stay keys */ }
  const say = (k: string, p: Record<string, string | number> = {}) => fill(W[k] ?? k, p);
  const base = new URL(form.action).pathname.replace(/\/stuur$/, '');
  const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const BARS = 28;

  const box = document.createElement('section');
  box.className = 'card rec';
  box.id = 'lbRec';
  box.setAttribute('aria-labelledby', 'lbRecGo');
  form.before(box);
  const or = document.createElement('p');
  or.className = 'or';
  or.textContent = say('or');
  form.before(or);

  let state: 'idle' | 'asking' | 'recording' | 'done' | 'sending' = 'idle';
  let stream: MediaStream | undefined, rec: MediaRecorder | undefined, ctx: AudioContext | undefined;
  let chunks: Blob[] = [], take: Blob | undefined, url = '', seconds = 0, started = 0, timer = 0, wake: any;
  const history: number[] = new Array(BARS).fill(0);

  const supported = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
  if (!supported) {
    box.innerHTML = `<p class="hint" id="lbRecNote">${esc(say('noRecorder'))}</p>`;
    or.hidden = true;
    progressOnFile();
    return;
  }

  const meterHTML = () => `<div class="meter" role="meter" aria-label="${esc(say('level'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">${'<i></i>'.repeat(BARS)}</div>`;
  function draw(note = '', err = '') {
    const rd = state === 'recording', done = state === 'done' || (state === 'sending' && !!take);
    const hint = note || (state === 'idle' ? say('recHint') : state === 'asking' ? say('asking') : state === 'recording' ? say('recording') : '');
    box.dataset.state = state;
    box.innerHTML =
      (done ? '' : `<div class="recrow">
        <button type="button" id="lbRecGo" class="recbtn${rd ? ' on' : ''}" ${state === 'asking' ? 'disabled' : ''} aria-label="${esc(rd ? say('stop') : say('rec'))}">
          <span class="dot" aria-hidden="true"></span><span class="lbl">${esc(rd ? say('stop') : say('rec'))}</span></button>
        <div class="recside"><span class="clock" id="lbClock" aria-live="off">${clock(seconds)} / ${clock(MAX_SECONDS)}</span>${meterHTML()}</div>
      </div>`) +
      (done ? `<p class="recgot"><b id="lbRecGo" tabindex="-1">${esc(say('listen'))}</b> <span class="meta">${clock(seconds)}</span></p>
        <audio id="lbTake" controls preload="metadata" src="${esc(url)}"></audio>
        <div class="recacts"><button type="button" class="alt" id="lbAgain" ${state === 'sending' ? 'disabled' : ''}>${esc(say('again'))}</button>
          <button type="button" id="lbGo" ${state === 'sending' ? 'disabled' : ''}>${esc(say('send'))}</button></div>` : '') +
      (state === 'sending' ? `<div class="up"><progress id="lbProg" max="100" value="0"></progress><span id="lbPct" class="meta" aria-live="polite">${esc(say('sending', { pct: 0 }))}</span></div>` : '') +
      (err ? `<p class="err" role="alert">${esc(err)}</p>` : '') +
      `<p class="hint" id="lbRecNote" aria-live="polite"${hint ? '' : ' hidden'}>${esc(hint)}</p>`;
    box.querySelector<HTMLButtonElement>('button.recbtn')?.addEventListener('click', () => rd ? stop() : record());
    box.querySelector('#lbAgain')?.addEventListener('click', again);
    box.querySelector('#lbGo')?.addEventListener('click', () => { if (take) upload(takeForm(take), true) });
    paintMeter();
  }

  function paintMeter() {
    const m = box.querySelector('.meter');
    if (!m) return;
    const bars = m.children;
    for (let i = 0; i < bars.length; i++) (bars[i] as HTMLElement).style.height = `${Math.max(8, Math.round(history[i] * 100))}%`;
    m.setAttribute('aria-valuenow', String(Math.round(history[BARS - 1] * 100)));
  }

  async function record() {
    state = 'asking'; draw();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch {
      stream = undefined;
      release();
      denied();
      return;
    }
    const type = pickType(t => MediaRecorder.isTypeSupported(t));
    try {
      rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    } catch {
      release();
      denied(say('noRecorder'));
      return;
    }
    chunks = [];
    rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data) };
    rec.onstop = finished;
    rec.start(1000);
    started = performance.now(); seconds = 0;
    history.fill(0);
    state = 'recording'; draw();
    try { wake = await (navigator as any).wakeLock?.request('screen') } catch { wake = undefined }
    let sample = () => {};
    try {
      // Made once the microphone is granted (a context made before it may
      // read silence); resumed in case the browser started it suspended.
      ctx = new AudioContext();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      sample = () => { an.getByteTimeDomainData(buf); history.push(level(buf)); history.shift(); paintMeter() };
    } catch { /* no meter, the recording still runs */ }
    let n = 0;
    timer = window.setInterval(() => {
      sample();
      if (n++ % 3) return;
      seconds = (performance.now() - started) / 1000;
      const c = box.querySelector('#lbClock');
      if (c) c.textContent = `${clock(seconds)} / ${clock(MAX_SECONDS)}`;
      if (seconds >= MAX_SECONDS) stop(say('maxReached'));
    }, 80);
  }

  let stopNote = '';
  function stop(note = '') {
    if (state !== 'recording' || !rec) return;
    stopNote = note;
    seconds = Math.min(MAX_SECONDS, (performance.now() - started) / 1000);
    clearInterval(timer);
    rec.stop();
  }

  function finished() {
    const type = rec?.mimeType || chunks[0]?.type || 'audio/webm';
    take = new Blob(chunks, { type });
    chunks = [];
    release();
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(take);
    state = 'done'; draw(stopNote);
    box.querySelector<HTMLElement>('#lbRecGo')?.focus();
  }

  function release() {
    stream?.getTracks().forEach(t => t.stop()); stream = undefined;
    ctx?.close().catch(() => {}); ctx = undefined;
    wake?.release?.().catch?.(() => {}); wake = undefined;
  }

  function denied(line = say('micDenied')) {
    state = 'idle';
    box.dataset.state = 'denied';
    box.innerHTML = `<p class="hint" id="lbRecNote" role="status">${esc(line)}</p>`;
    or.hidden = true;
    form.querySelector<HTMLInputElement>('#lbFile')?.focus();
  }

  function again() {
    if (url) URL.revokeObjectURL(url);
    take = undefined; url = ''; seconds = 0; history.fill(0);
    state = 'idle'; draw();
  }

  function takeForm(blob: Blob): FormData {
    const fd = new FormData();
    // The fields before the file: the server reads them first.
    fd.append('f', (form.elements.namedItem('f') as HTMLInputElement).value);
    fd.append('taak', (form.elements.namedItem('taak') as HTMLInputElement).value);
    fd.append('len', seconds.toFixed(1));
    fd.append('opname', blob, fileName(blob.type));
    return fd;
  }

  // upload sends to the form's own route; the server answers with the
  // receipt page (a redirect the request follows) or the form with its
  // refusal, which is shown here while the take stays in the page.
  function upload(fd: FormData, fromRecorder: boolean) {
    const host = fromRecorder ? box : form;
    if (fromRecorder) { state = 'sending'; draw() } else fileSending(true);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', form.action);
    xhr.upload.onprogress = e => {
      if (!e.lengthComputable) return;
      const pct = percent(e.loaded, e.total);
      const p = host.querySelector<HTMLProgressElement>('#lbProg, #lbFileProg'), l = host.querySelector('#lbPct, #lbFilePct');
      if (p) p.value = pct;
      if (l) l.textContent = say('sending', { pct });
    };
    const fail = (msg: string) => {
      if (fromRecorder) { state = 'done'; draw('', msg) } else { fileSending(false, msg) }
    };
    xhr.onload = () => {
      const to = receiptOf(xhr.responseURL, base);
      if (xhr.status === 200 && to) {
        if (url) URL.revokeObjectURL(url);
        state = 'idle'; // sent: leaving the page needs no question
        location.replace(to);
        return;
      }
      fail(refusal(xhr.responseText) || say('failed'));
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => fail(say('failed'));
    xhr.send(fd);
  }

  // The file picker gets the same progress bar; without script it posts as a plain form.
  function progressOnFile() {
    form.addEventListener('submit', async e => {
      const input = form.querySelector<HTMLInputElement>('#lbFile');
      const file = input?.files?.[0];
      if (!file || typeof XMLHttpRequest === 'undefined') return;
      e.preventDefault();
      const fd = new FormData();
      fd.append('f', (form.elements.namedItem('f') as HTMLInputElement).value);
      fd.append('taak', (form.elements.namedItem('taak') as HTMLInputElement).value);
      const len = await fileLength(file);
      if (len > 0) fd.append('len', len.toFixed(1));
      fd.append('opname', file, file.name || 'opname');
      upload(fd, false);
    });
  }

  function fileSending(on: boolean, err = '') {
    form.querySelector('.up')?.remove();
    form.querySelector('.err')?.remove();
    const btn = form.querySelector<HTMLButtonElement>('button[type=submit]');
    if (btn) btn.disabled = on;
    if (on) btn?.insertAdjacentHTML('beforebegin', `<div class="up"><progress id="lbFileProg" max="100" value="0"></progress><span id="lbFilePct" class="meta" aria-live="polite">${esc(say('sending', { pct: 0 }))}</span></div>`);
    if (err) btn?.insertAdjacentHTML('beforebegin', `<p class="err" role="alert">${esc(err)}</p>`);
  }

  // The browser's own reading of a picked file's length (0 when it cannot tell).
  function fileLength(file: File): Promise<number> {
    return new Promise(done => {
      const a = new Audio(), u = URL.createObjectURL(file);
      const end = (v: number) => { clearTimeout(t); URL.revokeObjectURL(u); a.removeAttribute('src'); done(Number.isFinite(v) && v > 0 ? v : 0) };
      const t = setTimeout(() => end(0), 3000);
      a.preload = 'metadata';
      a.onloadedmetadata = () => end(a.duration);
      a.onerror = () => end(0);
      a.src = u;
    });
  }

  draw();
  progressOnFile();
  // A take not yet sent stays in the page; closing it while recording or sending asks first.
  addEventListener('beforeunload', e => { if (state === 'recording' || state === 'sending') e.preventDefault() });
}
