// Keep a private local copy until the server confirms the final size. A
// crash can leave an unsealed prefix, which must never look like a full take.
import { app, arm, esc, api, toast, clientId, owner, on } from './core.ts';
import { icon } from './icons.ts';
import { setClock, shotButton } from './media.ts';
import { setDoing } from './live.ts';
import { Analyzer, Resampler, type Analysis } from '../music/segment.ts';
import { accepted, prefix, ready, type Draft, type Piece } from './capture.ts';
import { append, createDraft, drafts, pieces, removeDraft } from './capturestore.ts';
import { CHUNK, verifyPrefix } from './recupload.ts';

interface Host { opened(id: number): Promise<void>; analysed(id: number, a: Analysis, duration: number): void; complete(id: number): Promise<void>; redraw(id: number): void }
interface Meta { name: string; day: string; part: string; event: number; setlist: number; started?: string }
interface Pending {
  d: Draft; sent: number; error: string; volatile: Piece[]; busy: boolean;
}
interface Live {
  p: Pending; mr: MediaRecorder; stream: MediaStream; ctx: AudioContext; meter: AnalyserNode; proc: ScriptProcessorNode;
  an: Analyzer; rs: Resampler; started: number; bytes: number; level: number; peak: number;
  unlock(): void; stopping: boolean; interrupted?: boolean; writing: Promise<void>; pumping?: Promise<void>; wake: any; timer: number;
}

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus'];
const SLICE = 5000, UPLOAD_EVERY = 30000;
let host: Host;
let live: Live | null = null, starting = false;
const pending = new Map<number, Pending>();
const identity = () => app.me ? `${app.me.account ?? 0}.${owner()}` : '';
const mine = (p: Pending) => p.d.who === identity() && pending.get(p.d.id) === p;
const LOCAL = 'Opslag op dit apparaat mislukt. Houd deze pagina open en download nu een kopie.';
const GAP = 'Er ontbreken stukken. De opname wordt niet afgerond. Bewaar wat er nog is.';
const LOGIN = 'Geen toegang meer. Log opnieuw in met hetzelfde account en open dezelfde band.';
const NETWORK = 'Geen verbinding. Probeer het opnieuw zodra je online bent.';
const failure = (status: number) => new Error(
  status === 401 || status === 403 ? LOGIN :
  status === 404 ? 'Deze opname is niet bereikbaar. Controleer je band en account. Je lokale kopie blijft bewaard.' :
  status === 415 ? 'De server neemt dit formaat niet aan.' :
  status === 507 ? 'Er is te weinig ruimte op de server.' :
  status === 413 ? 'De opname is te groot voor de server.' :
  status === 409 || status === 422 ? 'De serverkopie wijkt af. Controleer de opname voor je verdergaat.' :
  status ? 'Uploaden mislukt. Probeer het later opnieuw.' : NETWORK);

function remember(d: Draft) {
  const p: Pending = { d, sent: 0, error: '', volatile: [], busy: false };
  pending.set(d.id, p);
  return p;
}

// Do not let a second tab discard an in-progress recording or race its
// final upload. The browser releases the lock automatically on tab close.
async function claim(id: number): Promise<() => void> {
  if (!navigator.locks) return () => {};
  return new Promise((resolve, reject) => {
    navigator.locks.request('akkoord-rec-' + id, { ifAvailable: true }, lock => {
      if (!lock) { reject(new Error('Deze opname is in een ander tabblad bezig.')); return }
      return new Promise<void>(release => resolve(release));
    }).catch(reject);
  });
}

export async function withRecorderLock(id: number, run: () => Promise<void>) {
  const who = identity();
  let release: () => void;
  try { release = await claim(id) }
  catch (e) { toast((e as Error).message, 6000, 'shake'); return }
  try { if (who && who === identity()) await run() }
  finally { release() }
}

export async function loadRecorder() {
  const who = identity();
  if (!who) return;
  try {
    const local = await drafts(who);
    if (who !== identity()) return;
    for (const d of local) {
      const current = pending.get(d.id);
      if (!current) remember(d);
      else if (current !== live?.p && !current.busy) current.d = d;
    }
    for (const [id,p] of pending) {
      if (p !== live?.p && !p.busy && !p.volatile.length && !local.some(d => d.id === id)) pending.delete(id);
    }
  } catch { /* a blocked database must not prevent ordinary file uploads */ }
}

// Only move the server cursor on explicit, forward acknowledgements. Keep
// the previous batch boundary on error. The server verifies overlapping bytes.
async function send(p: Pending, blob: Blob, start: number) {
  const end = start + blob.size;
  let sent = start;
  while (sent < end) {
    if (!mine(p)) throw failure(401);
    const part = blob.slice(sent - start, sent - start + CHUNK);
    const r = await fetch(`/api/recordings/${p.d.id}/chunk?offset=${sent}`, {
      method: 'PUT', credentials: 'same-origin', body: part, signal: AbortSignal.timeout(60000),
      headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': owner(), 'Content-Type': 'application/octet-stream' },
    }).catch(() => { throw failure(0) });
    if (!r.ok) throw failure(r.status);
    const j = await r.json().catch(() => null);
    if (!accepted(sent, part.size, j?.received)) throw failure(409);
    sent = j.received;
  }
  p.sent = sent;
}

function pump(l: Live) {
  const p = l.p;
  if (l.stopping || l.pumping || !mine(p) || p.sent >= p.d.saved) return;
  l.pumping = (async () => {
    try {
      const expected = p.d.saved, start = p.sent;
      const data = prefix(await pieces(p.d, start), start);
      if (start + data.size < expected) throw new Error(GAP);
      await send(p, data, start);
      p.error = '';
    } catch (e) { p.error = (e as Error).message }
    finally { l.pumping = undefined; draw(l) }
  })();
}

async function finish(p: Pending) {
  if (!mine(p) || p.busy) return;
  const d = p.d;
  p.busy = true;
  p.error = '';
  host.redraw(d.id);
  try {
    if (!d.sealed) throw new Error(GAP);
    const data = prefix(await pieces(d));
    if (!ready(d, data.size)) throw new Error(GAP);
    if (!mine(p)) return;
    const path = `/api/recordings/${d.id}`;
    const g = await api('GET', path, undefined, true);
    if (!mine(p)) return;
    if (!g.ok) throw failure(g.status);
    if (g.j.uploader !== app.me?.id) throw failure(403);
    let result = g.j;
    if (result.state === 'uploading') {
      const n = result.received;
      if (!Number.isSafeInteger(n) || n < 0 || n > data.size) throw failure(409);
      if (n && n !== p.sent) {
        const checked = await verifyPrefix(d.id, data, n);
        if (!checked.ok) throw failure(checked.status);
      }
      await send(p, data.slice(n), n);
      if (!mine(p)) return;
      if (!ready(d, p.sent)) throw new Error(GAP);
      const c = await api('POST', path + '/complete', { size: d.saved }, true);
      if (!c.ok) throw failure(c.status);
      result = c.j;
    }
    if (!mine(p)) return;
    if (result.state !== 'draft' || result.size !== d.saved || result.received !== d.saved || result.uploader !== app.me?.id) throw failure(409);
    await removeDraft(d);
  } catch (e) {
    p.error = (e as Error).message;
    p.busy = false;
    if (mine(p)) host.redraw(d.id);
    return;
  }
  if (!mine(p)) return;
  pending.delete(d.id);
  toast('Opname staat op de server. Alleen jij ziet hem, tot je hem deelt met de band.', 6000, 'nod');
  await host.complete(d.id);
}
// ---------- recording ----------
const clock = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
const amount = (n: number) => n < 1024 ? n + ' B' : n < 1 << 20 ? Math.round(n / 1024) + ' kB' : (n / (1 << 20)).toFixed(1).replace('.', ',') + ' MB';
export const recorderBusy = (id?: number) => !!live && (id === undefined || live.p.d.id === id);
const supported = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

async function wakeLock(l: Live) {
  try { const lock = await (navigator as any).wakeLock?.request("screen"); if (l.stopping) lock?.release(); else l.wake = lock } catch { l.wake = null }
}

async function start(meta: Meta) {
  const who = identity();
  if (!who || starting) return;
  if (!supported()) { toast('Deze browser kan niet opnemen.', 6000, 'shake'); return }
  if (live) { if (mine(live.p)) await host.opened(live.p.d.id); return }
  starting = true;
  let stream: MediaStream | undefined, ctx: AudioContext | undefined, id = 0;
  let unlock: (() => void) | undefined, created = false;
  try {
    try { await drafts(who) }
    catch { throw new Error('Lokale opslag niet beschikbaar. Sluit andere Akkoord-tabbladen en controleer de opslagruimte.') }
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } }) }
    catch { throw new Error('Geen toegang tot de microfoon. Sta het toe in de browser en probeer het opnieuw.') }
    if (identity() !== who) throw failure(401);
    const mime = TYPES.find(t => MediaRecorder.isTypeSupported(t)) ?? '';
    const name = meta.name || `Opname ${new Date().toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined);
    ctx = new AudioContext();
    await ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(stream), meter = ctx.createAnalyser(), proc = ctx.createScriptProcessor(4096, 1, 1);
    meter.fftSize = 2048;
    src.connect(meter); src.connect(proc); proc.connect(ctx.destination);
    if (identity() !== who) throw failure(401);
    const create = (size: number) => api('POST', '/api/recordings', { ...meta, name, size, type: mime });
    let r = await create(1 << 30);
    if (identity() === who && r.status === 413 && r.j?.max) r = await create(r.j.max);
    if (!r.ok) throw failure(r.status);
    if (identity() !== who) throw failure(401);
    id = r.j.id;
    const d: Draft = { who, id, name, saved: 0, sealed: false, mime: mr.mimeType || mime };
    unlock = await claim(id);
    try { await createDraft(d); created = true }
    catch { throw new Error('Geen ruimte voor een veilige lokale kopie. Maak ruimte vrij en probeer het opnieuw.') }
    if (identity() !== who) throw failure(401);
    const p = remember(d);
    const l: Live = {
      p, mr, stream, ctx, meter, proc, unlock, an: new Analyzer(), rs: new Resampler(ctx.sampleRate), started: performance.now(), bytes: 0,
      level: 0, peak: 0, stopping: false, writing: Promise.resolve(), wake: null, timer: 0,
    };
    proc.onaudioprocess = e => { if (!l.stopping) l.an.push(l.rs.push(Float32Array.from(e.inputBuffer.getChannelData(0)))) };
    mr.ondataavailable = e => {
      if (!e.data.size) return;
      const piece = { off: l.bytes, blob: e.data };
      l.bytes += e.data.size;
      l.writing = l.writing.then(async () => {
        if (p.volatile.length) { p.volatile.push(piece); return }
        try { await append(d, piece) }
        catch {
          p.volatile.push(piece);
          p.error = LOCAL;
          if (!l.stopping) stop(l);
        }
        draw(l);
      });
    };
    mr.onerror = () => { p.error = GAP; stop(l, true) };
    mr.onstop = () => void drain(l).finally(l.unlock);
    mr.start(SLICE);
    live = l;
    setDoing('record', true);
    setClock(id, Date.now(), 'start');
    l.timer = window.setInterval(() => pump(l), UPLOAD_EVERY);
    void wakeLock(l);
    meterLoop();
  } catch (e) {
    unlock?.();
    stream?.getTracks().forEach(t => t.stop());
    void ctx?.close();
    if (id && identity() === who) {
      await api('DELETE', `/api/recordings/${id}`, undefined, true);
      if (created) await recorderForget(id);
    }
    toast((e as Error).message, 7000, 'shake');
    return;
  } finally { starting = false }
  if (who === identity()) await host.opened(id);
}

function stop(l: Live, interrupted = false) {
  if (interrupted) l.interrupted = true;
  if (l.stopping) return;
  l.stopping = true;
  clearInterval(l.timer);
  setDoing('record', false);
  if (l.mr.state !== 'inactive') l.mr.stop();
  if (mine(l.p)) host.redraw(l.p.d.id);
}

// MediaRecorder dispatches its final dataavailable before stop. The write
// chain can still be waiting for IndexedDB, and the last pump for the server.
async function drain(l: Live) {
  if (!l.stopping) stop(l, true);
  const duration = (performance.now() - l.started) / 1000, p = l.p, d = p.d;
  l.stream.getTracks().forEach(t => t.stop());
  l.proc.disconnect(); void l.ctx.close();
  void l.wake?.release();
  await l.writing;
  if (!l.interrupted && l.bytes && l.bytes === d.saved) {
    try { await append(d) } catch { p.error = LOCAL }
  }
  await l.pumping;
  if (live === l) live = null;
  if (!mine(p)) return;
  if (!d.sealed) {
    p.error = p.volatile.length || p.error === LOCAL ? LOCAL : GAP;
    host.redraw(d.id);
    toast(p.error, 9000, 'shake');
    return;
  }
  try { host.analysed(d.id, l.an.finish(), Math.round(duration * 1000) / 1000) }
  catch { /* the audio can still be uploaded and analysed again later */ }
  await finish(p);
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
function progress(l: Live) {
  const { p } = l;
  return `${amount(l.bytes)} opgenomen · ${amount(p.d.saved)} lokaal · ${amount(p.sent)} op de server${p.error ? ' — ' + p.error : ''}`;
}
function draw(l: Live) {
  if (!mine(l.p)) return;
  const el = document.getElementById('rRecInfo');
  if (el) el.textContent = progress(l);
}

function recovery(p: Pending, inForm: boolean) {
  const { d, busy } = p;
  const partial = !d.sealed || p.error === GAP;
  const button = (action: string, label: string, primary = false) =>
    `<button type="button" data-a="${action}" data-id="${d.id}"${primary ? ' class="pri"' : ''}${busy ? ' disabled' : ''}>${label}</button>`;
  const warning = p.error || (partial ? 'De opname is onderbroken. Een deel kan ontbreken.' : '');
  return `<section class="rform rec-recovery">
    <strong>${esc(d.name)} · ${partial ? 'Onvolledig' : 'Opname afmaken'}</strong>
    <p class="small">${amount(d.saved)} lokaal bewaard${p.volatile.length ? ' · ' + amount(p.volatile.reduce((n, c) => n + c.blob.size, 0)) + ' alleen in dit tabblad' : ''}.</p>
    ${warning ? `<p role="alert">${esc(warning)}</p>` : ''}
    <p class="small">${partial ? 'De losse stukken zijn mogelijk niet afspeelbaar. Controleer je download voordat je iets wist.' : 'Je kunt later verder op dit apparaat bij Opnames → Opname toevoegen. Wis de browsergegevens niet.'}</p>
    <div class="row">${partial ? '' : button('recresume', busy ? 'Afronden…' : 'Verder uploaden', true)}
      ${button('recdownload', partial ? 'Beschikbare audio bewaren' : 'Kopie downloaden', partial)}
      ${inForm ? button('recdiscard', 'Lokale kopie wissen') : button('del', 'Weggooien')}</div>
    <div class="rec-files"></div></section>`;
}

// Recovery remains reachable even if the server draft is no longer listed.
export function recoveryList() {
  return [...pending.values()].filter(p => mine(p) && live?.p !== p).map(p => recovery(p, true)).join('');
}

export function recorderHtml(id: number, night = ''): string {
  const p = pending.get(id);
  if (!p || !mine(p)) return '';
  if (live?.p !== p) return recovery(p, false);
  return `<div class="rform rrec"><h2>${icon('rec')} Opnemen</h2>
    <b class="rrect rtime" id="rRecT">${clock((performance.now() - live.started) / 1000)}</b>
    <div class="rlvl" aria-hidden="true"><i id="rRecLvl"></i><span id="rRecPk"></span></div>
    <p class="small" id="rRecInfo">${esc(progress(live))}</p>
    <p class="small">Houd deze pagina open tot de opname lokaal is bewaard. Alleen jij kunt de opname delen.</p>
    <div class="row"><button class="pri" data-a="recstop"${live.stopping ? ' disabled' : ''}>${icon('stop')} ${live.stopping ? 'Afronden…' : 'Stoppen'}</button>${night ? shotButton(night) : ''}</div></div>`;
}

async function rescue(p: Pending, b: HTMLElement) {
  const { d } = p;
  const cs = [...await pieces(d), ...p.volatile];
  if (!mine(p) || !b.isConnected) return;
  if (!cs.length) { toast('Geen audiostukken gevonden.'); return }
  // Preserve offsets at every gap. Never splice unrelated ranges together.
  const ranges: Piece[][] = [];
  let end = -1;
  for (const c of cs) {
    if (c.off !== end) ranges.push([]);
    ranges[ranges.length - 1].push(c);
    end = c.off + c.blob.size;
  }
  const box = b.closest('.rec-recovery')!.querySelector('.rec-files')!;
  box.replaceChildren();
  const ext = d.mime.includes('wav') ? 'wav' : d.mime.includes('mp4') ? 'm4a' : d.mime.includes('ogg') ? 'ogg' : 'webm';
  for (const group of ranges) {
    const off = group[0].off, blob = prefix(group, off);
    const complete = !off && ready(d, blob.size) && ranges.length === 1;
    const link = document.createElement('a');
    link.textContent = complete ? 'Download kopie' : `Download vanaf byte ${off} (onvolledig)`;
    link.download = `opname-${d.id}${complete ? '' : '-onvolledig-' + off}.${off ? 'bin' : ext}`;
    link.href = '#';
    const download = () => {
      if (!mine(p)) return;
      const a = document.createElement('a');
      a.download = link.download;
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    };
    if (ranges.length === 1) download();
    else {
      link.onclick = e => { e.preventDefault(); download() };
      box.append(link);
    }
  }
}

export async function recorderAction(a: string, meta: Meta, b: HTMLElement) {
  if (a === 'start') return start(meta);
  if (a === 'recstop' && live && mine(live.p)) return stop(live);
  const p = pending.get(Number(b.dataset.id));
  if (!p || !mine(p) || p.busy || live?.p === p) return;
  if (a === 'recresume') await withRecorderLock(p.d.id, () => finish(p));
  if (a === 'recdownload') {
    try { await rescue(p, b) } catch { toast('De lokale kopie kon niet worden gelezen.', 6000, 'shake') }
  }
  if (a === 'recdiscard') arm(b, 'Lokale kopie echt wissen?', () => withRecorderLock(p.d.id, async () => {
    if (!mine(p)) return;
    await recorderForget(p.d.id);
    host.redraw(p.d.id);
  }));
}

export async function recorderForget(id: number) {
  const p = pending.get(id);
  if (!p || !mine(p)) return;
  try { await removeDraft(p.d); if (mine(p)) pending.delete(id) }
  catch { toast('De lokale kopie kon niet worden gewist.', 6000, 'shake') }
}

export function initRecorder(h: Host) {
  host = h;
  addEventListener('beforeunload', e => { if ([...pending.values()].some(p => mine(p) && p.volatile.length)) e.preventDefault() });
  on('me', () => {
    if (live && !mine(live.p)) stop(live, true);
    for (const [id,p] of pending) if (!mine(p)) pending.delete(id);
  });
  document.addEventListener('visibilitychange', () => { if (live && !live.stopping && document.visibilityState === 'visible') void wakeLock(live) });
  addEventListener('pagehide', () => { if (live) pump(live) });
  addEventListener('online', () => {
    for (const p of pending.values()) if (p.error === NETWORK && p.d.sealed && live?.p !== p) void withRecorderLock(p.d.id, () => finish(p));
  });
}

export const RECORD_CSS = `
.rec-recovery{border:1px solid var(--line);border-radius:12px;padding:14px;min-width:0;overflow-wrap:anywhere}
.rec-recovery .row{flex-wrap:wrap}
@container (max-width:460px){.rec-recovery .row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.rec-recovery .row .pri{grid-column:1/-1}.rec-recovery button{padding-inline:6px}.rec-recovery .row button:last-child:nth-child(2){grid-column:1/-1}}
.rec-recovery{container-type:inline-size}
.rec-recovery button{min-height:44px;white-space:normal}.rec-files{display:grid;gap:8px}.rec-files:empty{display:none}
.rrec .rrect{font-size:44px;font-weight:800;font-family:Archivo,Inter,sans-serif}
.rlvl{position:relative;height:14px;border-radius:7px;background:var(--card);border:1px solid var(--line);overflow:hidden;max-width:520px}
.rlvl i{display:block;height:100%;width:0;background:linear-gradient(90deg,#2f9e44 0 70%,#d9a400 70% 90%,#e2462c 90%);transition:width .08s}
.rlvl span{position:absolute;top:0;bottom:0;width:2px;background:var(--ink)}.rlvl span.hot{background:#e2462c}`;
