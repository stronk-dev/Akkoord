// Recording a rehearsal in the browser: MediaRecorder (Opus in WebM; AAC in
// MP4 on Safari) from the microphone, with a level meter and a running timer.
// It is uploaded while it records (the chunked upload, every 30 s), and every
// piece MediaRecorder hands over is kept in IndexedDB until the server has it:
// when the tab or the device crashes, opening the recording again on the same
// device uploads what is left and finishes it. The screen is kept awake (Wake
// Lock API). The analysis runs live on the microphone signal, so chapters and
// skips are proposed the moment you stop, without decoding anything.

import { esc, api, toast, clientId, here } from './core.ts';
import { icon } from './icons.ts';
import { setClock, shotButton } from './media.ts';
import { setDoing } from './live.ts';
import { Analyzer, Resampler, type Analysis } from '../music/segment.ts';

interface Host { opened(id: number): Promise<void>; analysed(id: number, a: Analysis, duration: number): void; complete(id: number): Promise<void>; redraw(): void }
interface Meta { name: string; day: string; part: string; event: number; setlist: number; started?: string }
interface Live {
  id: number; mr: MediaRecorder; stream: MediaStream; ctx: AudioContext; meter: AnalyserNode; proc: ScriptProcessorNode;
  an: Analyzer; rs: Resampler; started: number; bytes: number; sent: number; seq: number; level: number; peak: number;
  stopping: boolean; uploading: boolean; err: string; wake: any; mime: string; timer: number;
}

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus'];
const SLICE = 5000, UPLOAD_EVERY = 30000;
let host: Host;
let live: Live | null = null;
let leftovers = new Set<number>(); // recordings with pieces in IndexedDB that the server does not have yet
let resuming = 0;

// ---------- IndexedDB: the pieces until the server has them ----------
let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('akkoord-rec', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('chunks', { keyPath: ['id', 'seq'] });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) });
interface Chunk { id: number; seq: number; off: number; blob: Blob; mime: string }
async function putChunk(c: Chunk) { const d = await db(); await req(d.transaction('chunks', 'readwrite').objectStore('chunks').put(c)) }
async function chunksOf(id: number): Promise<Chunk[]> {
  const d = await db();
  return req(d.transaction('chunks').objectStore('chunks').getAll(IDBKeyRange.bound([id, 0], [id, Infinity]))) as Promise<Chunk[]>;
}
async function dropChunks(id: number, below = Infinity) {
  const d = await db(), st = d.transaction('chunks', 'readwrite').objectStore('chunks');
  for (const c of await req(st.getAll(IDBKeyRange.bound([id, 0], [id, Infinity]))) as Chunk[]) if (c.off + c.blob.size <= below) st.delete([c.id, c.seq]);
}
async function allIds(): Promise<number[]> {
  const d = await db(), keys = await req(d.transaction('chunks').objectStore('chunks').getAllKeys()) as [number, number][];
  return [...new Set(keys.map(k => k[0]))];
}

// ---------- upload ----------
/** Send what the server does not have yet, from the pieces in IndexedDB. */
async function sendFrom(id: number, received: number): Promise<number> {
  const cs = (await chunksOf(id)).sort((a, b) => a.seq - b.seq);
  const end = cs.length ? cs[cs.length - 1].off + cs[cs.length - 1].blob.size : received;
  if (end <= received) return received;
  const blob = new Blob(cs.filter(c => c.off + c.blob.size > received).map(c => c.off >= received ? c.blob : c.blob.slice(received - c.off)));
  let sent = received;
  for (let o = 0; o < blob.size;) {
    const part = blob.slice(o, Math.min(blob.size, o + (16 << 20)));
    const r = await fetch(`/api/recordings/${id}/chunk?offset=${sent}`, { method: 'PUT', credentials: 'same-origin', body: part, headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'Content-Type': 'application/octet-stream' } });
    const j = await r.json().catch(() => null);
    if (typeof j?.received !== 'number') throw new Error(r.status === 415 ? 'type' : 'upload ' + r.status);
    if (j.received <= sent && !r.ok) throw new Error('upload ' + r.status);
    o += j.received - sent; sent = j.received;
  }
  await dropChunks(id, sent);
  return sent;
}
async function pump(force = false) {
  const l = live;
  if (!l || l.uploading || (!force && l.bytes - l.sent < 1)) return;
  l.uploading = true;
  try { l.sent = await sendFrom(l.id, l.sent); l.err = '' }
  catch (e) { l.err = (e as Error).message === 'type' ? 'De server neemt dit formaat niet aan.' : 'Geen verbinding: alles blijft op dit apparaat bewaard en gaat later mee.' }
  finally { l.uploading = false }
  draw();
}

// ---------- recording ----------
const clock = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
const mb = (n: number) => (n / (1 << 20)).toFixed(1).replace('.', ',') + ' MB';
export const recorderBusy = (id?: number) => !!live && (id === undefined || live.id === id);
const supported = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

async function wakeLock(l: Live) {
  try { l.wake = await (navigator as any).wakeLock?.request('screen') } catch { l.wake = null }
}

async function start(meta: Meta) {
  if (!supported()) { toast('Deze browser kan niet opnemen.', 6000, 'shake'); return }
  if (live) { toast('Er loopt al een opname.'); await host.opened(live.id); return }
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } }) }
  catch { toast('Geen toegang tot de microfoon. Sta het toe in de browser en probeer het opnieuw.', 7000, 'shake'); return }
  const mime = TYPES.find(t => MediaRecorder.isTypeSupported(t)) ?? '';
  const name = meta.name || `Opname ${new Date().toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  // The size is not known yet: declare a generous one (the server's maximum, if smaller) and the real one at the end.
  let size = 1 << 30;
  let r = await api<any>('POST', '/api/recordings', { ...meta, name, size, type: mime });
  if (r.status === 413 && r.j?.max) { size = r.j.max; r = await api<any>('POST', '/api/recordings', { ...meta, name, size, type: mime }) }
  if (!r.ok) { stream.getTracks().forEach(t => t.stop()); toast(r.status === 507 ? 'Er is niet genoeg ruimte op de server.' : 'Opnemen starten lukte niet.', 7000, 'shake'); return }
  const id: number = r.j.id;
  const ctx = new AudioContext();
  await ctx.resume().catch(() => {});
  const srcN = ctx.createMediaStreamSource(stream), meter = ctx.createAnalyser(), proc = ctx.createScriptProcessor(4096, 1, 1);
  meter.fftSize = 2048;
  srcN.connect(meter); srcN.connect(proc); proc.connect(ctx.destination); // the processor writes nothing: no feedback
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined);
  const l: Live = {
    id, mr, stream, ctx, meter, proc, an: new Analyzer(), rs: new Resampler(ctx.sampleRate), started: performance.now(), bytes: 0, sent: 0, seq: 0,
    level: 0, peak: 0, stopping: false, uploading: false, err: '', wake: null, mime: mr.mimeType || mime, timer: 0,
  };
  live = l; setDoing('record', true); // presence: "Anna neemt op"
  proc.onaudioprocess = e => { if (!l.stopping) l.an.push(l.rs.push(Float32Array.from(e.inputBuffer.getChannelData(0)))) };
  mr.ondataavailable = async e => {
    if (!e.data.size) return;
    const c: Chunk = { id, seq: l.seq++, off: l.bytes, blob: e.data, mime: l.mime };
    l.bytes += e.data.size;
    try { await putChunk(c) } catch { l.err = 'Bewaren op dit apparaat lukte niet; de upload gaat gewoon door.' }
  };
  mr.start(SLICE);
  setClock(id, Date.now(), 'start'); // photos of the night land on this recording's waveform
  l.timer = window.setInterval(() => pump(), UPLOAD_EVERY);
  await wakeLock(l);
  leftovers.add(id);
  meterLoop();
  toast('Opnemen gestart. Laat deze pagina open; het scherm blijft aan.', 5000, 'nod');
  await host.opened(id);
}

async function stop() {
  const l = live;
  if (!l || l.stopping) return;
  l.stopping = true; draw(); setDoing('record', false);
  const duration = (performance.now() - l.started) / 1000;
  await new Promise<void>(res => { l.mr.onstop = () => res(); l.mr.stop() });
  await new Promise(r => setTimeout(r, 300)); // the last ondataavailable stores its piece
  clearInterval(l.timer);
  l.stream.getTracks().forEach(t => t.stop());
  l.proc.disconnect(); l.ctx.close();
  try { l.wake?.release() } catch { /* gone */ }
  host.analysed(l.id, l.an.finish(), Math.round(duration * 1000) / 1000);
  await finishUpload(l.id, l.bytes);
}

/** Upload the rest, tell the server the real size, forget the local pieces. */
async function finishUpload(id: number, total: number) {
  for (let wait = 2000; ; wait = Math.min(30000, wait * 2)) {
    try {
      const g = await api<{ received: number; state: string }>('GET', `/api/recordings/${id}`, undefined, true);
      if (!g.ok && g.status === 404) { await dropChunks(id); leftovers.delete(id); live = null; setDoing('record', false); toast('Deze opname bestaat niet meer.'); host.redraw(); return }
      if (g.ok && g.j.state !== 'uploading') break;
      const have = await sendFrom(id, g.ok ? g.j.received : 0);
      const size = total || have;
      const c = await api('POST', `/api/recordings/${id}/complete`, { size }, true);
      if (c.ok) break;
    } catch { /* offline: try again */ }
    if (live) { live.err = 'Geen verbinding: alles staat op dit apparaat, ik probeer het zo opnieuw…'; draw() }
    await new Promise(r => setTimeout(r, wait));
  }
  await dropChunks(id);
  leftovers.delete(id);
  live = null; resuming = 0; setDoing('record', false);
  toast('Opname staat op de server. Alleen jij ziet hem, tot je hem deelt met de band.', 6000, 'nod');
  await host.complete(id);
}

/** A recording that crashed: upload what this device still has and finish it. */
async function resume(id: number) {
  if (resuming) return;
  resuming = id; host.redraw();
  const cs = await chunksOf(id);
  const total = cs.reduce((n, c) => Math.max(n, c.off + c.blob.size), 0);
  await finishUpload(id, total);
}

// ---------- UI ----------
function meterLoop() {
  const l = live;
  if (!l || l.stopping) return;
  const buf = new Float32Array(l.meter.fftSize);
  l.meter.getFloatTimeDomainData(buf);
  let s = 0, pk = 0;
  for (const v of buf) { s += v * v; pk = Math.max(pk, Math.abs(v)) }
  const db = 20 * Math.log10(Math.sqrt(s / buf.length) + 1e-9);
  l.level = Math.max(0, Math.min(1, (db + 60) / 60));
  l.peak = Math.max(pk, l.peak * 0.97);
  const bar = document.getElementById('rRecLvl'), pkEl = document.getElementById('rRecPk'), t = document.getElementById('rRecT');
  if (bar) bar.style.width = `${Math.round(l.level * 100)}%`;
  if (pkEl) { pkEl.style.left = `${Math.round(Math.max(0, Math.min(1, (20 * Math.log10(l.peak + 1e-9) + 60) / 60)) * 100)}%`; pkEl.classList.toggle('hot', l.peak > 0.98) }
  if (t) t.textContent = clock((performance.now() - l.started) / 1000);
  requestAnimationFrame(meterLoop);
}
function draw() {
  const el = document.getElementById('rRecInfo');
  if (el && live) el.textContent = live.err || `${mb(live.bytes)} opgenomen · ${mb(live.sent)} op de server`;
  if (!el) host.redraw();
}

/** The panel for an unfinished recording made in the browser, or '' when it is not one. night: its night's key, for *Foto/video*. */
export function recorderHtml(id: number, night = ''): string {
  if (live?.id === id) {
    return `<div class="rform rrec"><h2>${icon('rec')} Opnemen</h2>
      <b class="rrect rtime" id="rRecT">${clock((performance.now() - live.started) / 1000)}</b>
      <div class="rlvl" aria-hidden="true"><i id="rRecLvl"></i><span id="rRecPk"></span></div>
      <p class="small" id="rRecInfo">${esc(live.err || `${mb(live.bytes)} opgenomen · ${mb(live.sent)} op de server`)}</p>
      <p class="small">Laat deze pagina open; het scherm blijft aan. Gaat de verbinding weg, dan bewaart dit apparaat alles en gaat het later mee. Het formaat is ${esc(live.mime.split(';')[0] || 'het standaardformaat van de browser')}.</p>
      <div class="row"><button class="pri" data-a="recstop"${live.stopping ? ' disabled' : ''}>${icon('stop')} ${live.stopping ? 'Afronden…' : 'Stoppen'}</button>${night ? shotButton(night) : ''}</div></div>`;
  }
  if (leftovers.has(id)) {
    return `<div class="rform"><h2>${icon('rec')} Opname afmaken</h2>
      <p>Deze opname is in deze browser gemaakt en niet helemaal op de server aangekomen (de pagina of het apparaat stopte).</p>
      <p class="small">Wat dit apparaat nog heeft, gaat nu mee; daarna kun je hem bewerken. De hoofdstukken stel je voor met “Opnieuw voorstellen”.</p>
      <div class="row"><button class="pri" data-a="recresume"${resuming ? ' disabled' : ''}>${icon('upload')} ${resuming ? 'Bezig…' : 'Verder uploaden'}</button><button data-a="del">Weggooien</button></div></div>`;
  }
  return '';
}

/** Actions from the view: start (with the form's details), recstop, recresume. */
export async function recorderAction(a: string, meta: Meta) {
  if (a === 'start') await start(meta);
  else if (a === 'recstop') await stop();
  else if (a === 'recresume') { const m = /\/opnames\/(\d+)/.exec(here()); if (m) await resume(+m[1]) }
}

/** The recording was thrown away: forget what this device kept of it. */
export async function recorderForget(id: number) {
  leftovers.delete(id);
  try { await dropChunks(id) } catch { /* no IndexedDB */ }
}

export async function initRecorder(h: Host) {
  host = h;
  document.addEventListener('visibilitychange', () => { if (live && !live.stopping && document.visibilityState === 'visible') wakeLock(live) });
  addEventListener('pagehide', () => { if (live) pump(true) });
  try { leftovers = new Set(await allIds()) } catch { /* no IndexedDB */ }
}

export const RECORD_CSS = `
.rrec .rrect{font-size:44px;font-weight:800;font-family:Archivo,Inter,sans-serif}
.rlvl{position:relative;height:14px;border-radius:7px;background:var(--card);border:1px solid var(--line);overflow:hidden;max-width:520px}
.rlvl i{display:block;height:100%;width:0;background:linear-gradient(90deg,#2f9e44 0 70%,#d9a400 70% 90%,#e2462c 90%);transition:width .08s}
.rlvl span{position:absolute;top:0;bottom:0;width:2px;background:var(--ink)}.rlvl span.hot{background:#e2462c}`;
