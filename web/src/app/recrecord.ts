import { locale, localizeLabel, t as uiText } from './i18n.ts';
// Keep a private local copy until the server confirms the final size. A
// crash can leave an unsealed prefix, which must never look like a full take.
import type { Rec } from './recordings.ts';
import { app, arm, esc, api, toast, clientId, owner, on } from './core.ts';
import { icon } from './icons.ts';
import { setClock, shotButton } from './media.ts';
import { setDoing } from './live.ts';
import { Analyzer, Resampler, type Analysis } from '../music/segment.ts';
import { accepted, prefix, ready, type Draft, type Piece } from './capture.ts';
import { append, createDraft, drafts, pieces, receipt, removeDraft } from './capturestore.ts';
import { chooseInput, closeMicCheck, inputSummary, meterHtml, watchMeter } from './miccheck.ts';
import { MAX_MARKS } from '../music/recmarks.ts';
import { CHUNK, verifyPrefix } from './recupload.ts';

interface Host { opened(id: number): Promise<void>; analysed(r: Rec, a: Analysis|undefined, marks:number[]): Promise<boolean>; complete(id: number, ended:boolean): Promise<void>; redraw(id: number): void }
interface Meta { name: string; broadcast?:number; day: string; part: string; event: number; setlist: number; started?: string; kind?:string; song?:number; own_work?:boolean; continuation_of?:number; continuation_client_id?:string }
interface Pending {
  d: Draft; analysis?:Analysis; binding?:Promise<number>; sent: number; error: string; volatile: Piece[]; busy: boolean;
}
interface Live {
  p: Pending; mr: MediaRecorder; stream: MediaStream; ctx: AudioContext; releaseMeter():void; proc: ScriptProcessorNode;
  an: Analyzer; rs: Resampler; started: number; bytes: number; seconds:number; muted:boolean;
  unlock(): void; stopping: boolean; interrupted?: boolean; writing: Promise<void>; pumping?: Promise<void>; wake: any; timer: number;
}

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus'];
const SLICE = 5000, UPLOAD_EVERY = 30000;
let host: Host;
let live: Live | null = null, starting = false;
const pending = new Map<number, Pending>();
const identity = () => app.me ? `${app.me.account ?? 0}.${owner()}` : '';
const mine = (p: Pending) => p.d.who === identity() && pending.get(p.d.id) === p;
let LOCAL: string;
localizeLabel(() => { LOCAL = uiText('uiOpnames.opslagOpDitApparaatMislukt') });
let GAP: string;
localizeLabel(() => { GAP = uiText('uiOpnames.erOntbrekenStukkenDeOpname') });
let LOGIN: string;
localizeLabel(() => { LOGIN = uiText('uiOpnames.geenToegangMeerLogOpnieuw') });
const idOf = (d:Draft) => d.remote || d.id;
const find = (id:number) => pending.get(id) ?? [...pending.values()].find(p=>p.d.remote===id);
const continuations=new Map<number,Meta>();
let NETWORK: string;
localizeLabel(() => { NETWORK = uiText('uiOpnames.geenVerbindingProbeerHetOpnieuw') });
const failure = (status: number) => new Error(
  status === 425 ? uiText('uiOpnames.uploadEerstDeVoorgaandeOpname') :
  status === 401 || status === 403 ? LOGIN :
  status === 404 ? uiText('uiOpnames.dezeOpnameIsNietBereikbaar') :
  status === 415 ? uiText('uiOpnames.deServerNeemtDitFormaat') :
  status === 507 ? uiText('musicMsg.serverSpace') :
  status === 413 ? uiText('uiOpnames.deOpnameIsTeGroot') :
  status === 409 || status === 422 ? uiText('uiOpnames.deServerkopieWijktAfControleer') :
  status ? uiText('uiOpnames.uploadenMisluktProbeerHetLater') : NETWORK);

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
      if (!lock) { reject(new Error(uiText('uiOpnames.dezeOpnameIsInEen'))); return }
      return new Promise<void>(release => resolve(release));
    }).catch(reject);
  });
}

export async function withRecorderLock(id: number, run: () => Promise<void>) {
  const who = identity();
  let release: () => void;
  try { release = await claim(find(id)?.d.id ?? id) }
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
    bulletin();
    if(navigator.onLine)void retryLocal();
  } catch { /* a blocked database must not prevent ordinary file uploads */ }
}

// The request, including the client token, is committed before the first
// sample. A dropped response can be replayed without creating another source.
async function register(p:Pending):Promise<number>{
  if(idOf(p.d)>0)return idOf(p.d);
  if(p.binding)return p.binding;
  const d=p.d;
  p.binding=(async()=>{
    if(!mine(p)||!d.request)throw failure(401);
    if(!navigator.onLine)throw failure(0);
    const post=()=>api('POST','/api/recordings',d.request,true,d.request!.client_id);
    let r=await post();
    if(r.status===413 && r.j?.max>0 && mine(p)){
      d.request={...d.request,size:r.j.max};
      await receipt(d,{request:d.request});
      if(!mine(p))throw failure(401);
      r=await post();
    }
    if(!r.ok)throw failure(r.status);
    if(!mine(p)||!(r.j?.id>0)||r.j.uploader!==app.me?.id)throw failure(403);
    d.remote=r.j.id;
    await receipt(d,{remote:d.remote});
    return d.remote!;
  })();
  try{return await p.binding}finally{p.binding=undefined}
}

let retrying=false;
async function retryLocal(){
  if(retrying || !navigator.onLine)return;
  retrying=true;
  const who=identity();
  try{
    // Oldest first, so an offline continuation can reference its parent.
    for(const p of [...pending.values()].sort((a,b)=>(a.d.created??0)-(b.d.created??0))){
      if(who!==identity())return;
      if(!mine(p)||!p.d.sealed||p.busy||live?.p===p||p.volatile.length||
        (p.error && p.error!==NETWORK && !p.error.includes('voorgaande'))||
        (!p.d.auto && !p.error))continue;
      let release;
      try{release=await claim(p.d.id)}catch{continue}
      try{if(mine(p))await finish(p)}finally{release()}
    }
  }finally{retrying=false}
}

// Only move the server cursor on explicit, forward acknowledgements. Keep
// the previous batch boundary on error. The server verifies overlapping bytes.
async function send(p: Pending, blob: Blob, start: number) {
  const end = start + blob.size;
  let sent = start;
  while (sent < end) {
    if (!mine(p)) throw failure(401);
    const part = blob.slice(sent - start, sent - start + CHUNK);
    const r = await fetch(`/api/recordings/${idOf(p.d)}/chunk?offset=${sent}`, {
      method: 'PUT', credentials: 'same-origin', body: part, signal: AbortSignal.timeout(60000),
      headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': owner(), ...(p.d.request?{'X-Akkoord-Capture':p.d.request.client_id}:{}), 'Content-Type': 'application/octet-stream' },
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
      await register(p);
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
  host.redraw(idOf(d));
  try {
    if (!d.sealed) throw new Error(GAP);
    const data = prefix(await pieces(d));
    if (!ready(d, data.size)) throw new Error(GAP);
    if (!mine(p)) return;
    const remote=await register(p);
    if(!mine(p))return;
    const path = `/api/recordings/${remote}`;
    const g = await api('GET', path, undefined, true, d.request?.client_id);
    if (!mine(p)) return;
    if (!g.ok) throw failure(g.status);
    if (g.j.uploader !== app.me?.id) throw failure(403);
    let result = g.j;
    if (result.state === 'uploading') {
      const n = result.received;
      if (!Number.isSafeInteger(n) || n < 0 || n > data.size) throw failure(409);
      if (n && n !== p.sent) {
        const checked = await verifyPrefix(remote, data, n, d.request?.client_id);
        if (!checked.ok) throw failure(checked.status);
      }
      await send(p, data.slice(n), n);
      if (!mine(p)) return;
      if (!ready(d, p.sent)) throw new Error(GAP);
      if(!d.duration)d.duration=(await measured(data,d.mime))||p.analysis?.duration||0;
      if(!mine(p))return;
      const c = await api('POST', path + '/complete', { size: d.saved, duration:d.duration||0 }, true,d.request?.client_id);
      if (!c.ok) throw failure(c.status);
      result = c.j;
    }
    if (!mine(p)) return;
    if (result.state !== 'draft' || result.visibility !== 'private' || result.size !== d.saved || result.received !== d.saved || result.uploader !== app.me?.id) throw failure(409);
    // Markers are part of the take. If the revision write fails or its
    // acknowledgement is lost, keep the same receipt and timestamps.
    if (p.analysis || d.marks?.length) {
      if (!await host.analysed(result, p.analysis, d.marks ?? []))
        throw new Error(uiText('uiOpnames.jeAudioStaatPriveOp'));
      if (!mine(p)) return;
    }
    await removeDraft(d);
  } catch (e) {
    p.error = (e as Error).message;
    p.busy = false;
    if (mine(p)) host.redraw(idOf(d));
    return;
  }
  if (!mine(p)) return;
  pending.delete(d.id);
  bulletin();
  const id=idOf(d);
  if(d.ended && d.request)continuations.set(id,continuation(d));
  toast(d.ended?uiText('uiOpnames.microfoonGestoptJeOpnameIs'):uiText('uiOpnames.opnameStaatOpDeServer'), 6000, 'nod');
  await host.complete(id,!!d.ended);
}
// ---------- recording ----------
const clock = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
const amount = (n: number) => n < 1024 ? n + ' B' : n < 1 << 20 ? Math.round(n / 1024) + ' kB' : (n / (1 << 20)).toFixed(1).replace('.', ',') + ' MB';
export const recorderBusy = (id?: number) => !!live && (id === undefined || idOf(live.p.d) === id);
const supported = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

export function bulletin(){
  const el=document.getElementById('rDraftStatus');
  if(!el)return;
  const count=[...pending.values()].filter(mine).length;
  el.hidden=!count;
  el.textContent=live && mine(live.p)?uiText('uiOpnames.opnameBezigTerugNaarOpname'):
    count===1?uiText('uiOpnames.n1LokaleOpnameBekijkVoortgang'):`${count} ${uiText('uiOpnames.lokaleOpnamesBekijkVoortgang')}`;
}

// Measure the finished file without decoding an entire rehearsal in RAM.
// Some WebM encoders omit duration. A seek past the end lets a supporting
// browser discover it. The analyser's frame clock is the fallback.
async function measured(blob:Blob,mime:string):Promise<number>{
  const url=URL.createObjectURL(blob.slice(0,blob.size,mime));
  const audio=new Audio();
  try{
    return await new Promise(resolve=>{
      const end=(n:number)=>{clearTimeout(timer);resolve(Number.isFinite(n)&&n>0?Math.round(n*1000)/1000:0)};
      const timer=setTimeout(()=>end(0),2500);
      audio.preload='metadata';
      audio.onerror=()=>end(0);
      audio.ondurationchange=()=>{if(Number.isFinite(audio.duration)&&audio.duration>0)end(audio.duration)};
      audio.onloadedmetadata=()=>{
        if(Number.isFinite(audio.duration))end(audio.duration);
        else try{audio.currentTime=1e9}catch{end(0)}
      };
      audio.src=url;
    });
  }finally{audio.onerror=audio.onloadedmetadata=audio.ondurationchange=null;audio.removeAttribute('src');audio.load();URL.revokeObjectURL(url)}
}

export function captureToken(id:number){return find(id)?.d.request?.client_id}
function continuation(d:Draft):Meta {
  const {name,day,part,event,setlist,kind,song,own_work}=d.request!;
  return {name:name.replace(/ · vervolg$/,'').slice(0,106)+' · vervolg',day,part,event,setlist,kind,song,own_work,
    continuation_client_id:d.request!.client_id};
}

async function wakeLock(l: Live) {
  if(l.wake||l.stopping)return;
  try {
    const lock=await (navigator as any).wakeLock?.request("screen");
    if (l.stopping||l.wake) lock?.release();
    else {
      l.wake=lock;
      lock?.addEventListener('release',()=>{if(l.wake===lock){l.wake=null;draw(l)}});
    }
  } catch { l.wake=null }
  draw(l);
}

// Keep the capture independent of the video sender. Switching cameras or
// losing the uplink must not stop or change the device recording.
export async function recordBroadcast(meta: Meta, source: MediaStream) {
  if (live || starting || !supported()) return;
  const audio = new MediaStream(source.getAudioTracks().map(t => t.clone()));
  await start(meta, audio);
  const own = activeRecording();
  if (!own || own.stream !== audio) { audio.getTracks().forEach(t => t.stop()); return }
  return {
    active: () => live === own && !own.stopping,
    receipt: () => {
      const {d,error,sent}=own.p;
      return {id:d.remote&&!pending.has(d.id)?d.remote:0,seconds:own.seconds,
        progress:d.sealed&&d.saved?sent/d.saved:undefined,error};
    },
    mark: (btn:HTMLElement) => { if (live === own) void recorderAction('recmark',meta,btn) },
    stop: () => { if (live === own) stop(own) },
  };
}
function activeRecording(): Live | null { return live }
async function start(meta: Meta, broadcast?: MediaStream) {
  const who = identity();
  if (!who || starting) return;
  if (!supported()) { toast(uiText('uiOpnames.dezeBrowserKanNietOpnemen'), 6000, 'shake'); return }
  if (live) { if (mine(live.p)) await host.opened(idOf(live.p.d)); return }
  starting = true;
  let stream: MediaStream | undefined, ctx: AudioContext | undefined, draft:Draft|undefined;
  let unlock: (() => void) | undefined, releaseMeter:(()=>void)|undefined;
  try {
    const selected=broadcast ?? await chooseInput();
    if(!selected)return;
    stream=selected;
    const track=stream.getAudioTracks()[0];
    if (identity() !== who) throw failure(401);
    const mime = TYPES.find(t => MediaRecorder.isTypeSupported(t)) ?? '';
    const name = meta.name || `${uiText('firstcard.recording')} ${new Date().toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined);
    ctx = new AudioContext();
    await ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(4096, 1, 1);
    src.connect(proc); proc.connect(ctx.destination);
    if (identity() !== who) throw failure(401);
    const channels=track.getSettings?.().channelCount||0;
    const client_id=crypto.randomUUID();
    const id=-1-parseInt(client_id.replaceAll('-','').slice(0,13),16);
    const d:Draft={who,id,name,saved:0,sealed:false,mime:mr.mimeType||mime,created:Date.now(),auto:!navigator.onLine,marks:[],
      request:{...meta,name,size:1<<30,type:mime,channels,client_id}};
    unlock=await claim(id);
    try { await createDraft(d); draft=d }
    catch { throw new Error(uiText('uiOpnames.geenRuimteVoorEenVeilige')) }
    if (identity() !== who) throw failure(401);
    if(track.readyState!=='live')throw new Error(uiText('uiOpnames.microfoonNietMeerBeschikbaarKies'));
    const p = remember(d);
    releaseMeter=watchMeter(()=>document.querySelector('.rrec'),src,channels);
    const l: Live = {
      p, mr, stream, ctx, releaseMeter, proc, unlock, an: new Analyzer(), rs: new Resampler(ctx.sampleRate), started: performance.now(), bytes: 0,
      muted:track.muted, seconds:0, stopping:false,writing:Promise.resolve(),wake:null,timer:0,
    };
    proc.onaudioprocess = e => {
      if(l.stopping)return;
      l.seconds+=e.inputBuffer.duration;
      l.an.push(l.rs.push(Float32Array.from(e.inputBuffer.getChannelData(0))));
    };
    track.onmute=()=>{l.muted=true;draw(l)};
    track.onunmute=()=>{l.muted=false;draw(l)};
    // A real ended event and MediaRecorder.onstop can arrive in either
    // order. Only an encoder error or a hole invalidates a final flush.
    track.onended=()=>{if(!l.stopping){d.ended=true;stop(l)}};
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
    bulletin();
    host.redraw(d.id);
    // Recording already runs. Registration can wait for connectivity.
    void register(p).then(async remote=>{
      if(!broadcast&&live===l&&!l.stopping&&mine(p))await host.opened(remote);
    }).catch(e=>{
      if(!d.remote)d.auto=true;
      p.error=e.message;
      draw(l);
    });
  } catch (e) {
    unlock?.();releaseMeter?.();
    stream?.getTracks().forEach(t => t.stop());
    void ctx?.close();
    if(draft && live?.p.d!==draft){
      pending.delete(draft.id);
      await removeDraft(draft).catch(()=>{});
    }
    toast((e as Error).message, 7000, 'shake');
  } finally { starting = false }
}

function stop(l: Live, interrupted = false) {
  if (interrupted) l.interrupted = true;
  if (l.stopping) return;
  l.stopping = true;
  clearInterval(l.timer);
  setDoing('record', false);
  if (l.mr.state !== 'inactive') l.mr.stop();
  if (mine(l.p)) host.redraw(idOf(l.p.d));
}

// MediaRecorder dispatches its final dataavailable before stop. The write
// chain can still be waiting for IndexedDB, and the last pump for the server.
async function drain(l: Live) {
  const p=l.p,d=p.d;
  if (!l.stopping) { d.ended=true; stop(l) }
  l.stream.getTracks().forEach(t=>{t.onended=t.onmute=t.onunmute=null;t.stop()});
  l.releaseMeter();l.proc.disconnect();void l.ctx.close();
  void l.wake?.release();
  await l.writing;
  if (!l.interrupted && l.bytes && l.bytes === d.saved) {
    try {
      // Seal promptly, before waiting for a hanging network or duration probe.
      if(!d.remote || !navigator.onLine)d.auto=true;
      await append(d);
    } catch { p.error = LOCAL }
  }
  await l.pumping;
  if (live === l) live = null;
  if (!mine(p)) return;
  bulletin();
  if (!d.sealed) {
    p.error = p.volatile.length || p.error === LOCAL ? LOCAL : GAP;
    host.redraw(idOf(d));
    toast(p.error, 9000, 'shake');
    return;
  }
  try { p.analysis=l.an.finish() }catch{ /* audio is independent of analysis */ }
  await finish(p);
}
// ---------- UI ----------
function meterLoop() {
  const l = live;
  if (!l || l.stopping) return;
  const t = document.getElementById('rRecT');
  if(t)t.textContent=clock(l.seconds);
  requestAnimationFrame(meterLoop);
}
function progress(l: Live) {
  const { p } = l;
  const info=l.bytes ? uiText('musicMsg.uploaded',{total:amount(l.bytes),local:amount(p.d.saved),sent:amount(p.sent)}) :
    uiText('uiOpnames.eersteAudiostukWordtOpgenomen');
  const warning=p.error===NETWORK?uiText('uiOpnames.offlineDeUploadGaatVanzelf'):p.error;
  return warning ? info+' — '+warning : info;
}
function draw(l: Live) {
  if (!mine(l.p)) return;
  const el = document.getElementById('rRecInfo');
  if (el) el.textContent = progress(l);
  const mute=document.getElementById('rRecMute'),wake=document.getElementById('rRecWake');
  if(mute)mute.hidden=!l.muted;
  if(wake)wake.hidden=!!l.wake;
}

function recovery(p: Pending, inForm: boolean) {
  const { d, busy } = p;
  const partial = !d.sealed || p.error === GAP;
  const button = (action: string, label: string, primary = false) =>
    `<button type="button" data-a="${action}" data-id="${d.id}"${primary ? ' class="pri"' : ''}${busy ? ' disabled' : ''}>${label}</button>`;
  const warning = p.error || (partial ? uiText('uiOpnames.deOpnameIsOnderbrokenEen') : '');
  return `<section class="rform rec-recovery">
    <strong>${esc(d.name)} · ${partial ? 'Onvolledig' : busy ? uiText('uiOpnames.bezigMetUploaden') : !d.remote && d.id<0 ? uiText('songs.onDevice') : uiText('uiOpnames.opnameAfmaken')}</strong>
    ${d.ended && d.sealed ? `<p>${uiText('uiOpnames.deMicrofoonStopteJeKunt')}</p>`+button('reccontinue',uiText('uiOpnames.verderOpnemen')) : ''}
    <p class="small">${amount(d.saved)} lokaal bewaard${p.volatile.length ? ' · ' + amount(p.volatile.reduce((n, c) => n + c.blob.size, 0)) + ` ${uiText('uiOpnames.alleenInDitTabblad')}` : ''}.</p>
    ${warning ? `<p role="alert">${esc(warning)}</p>` : ''}
    <p class="small">${partial ? uiText('uiOpnames.deLosseStukkenZijnMogelijk') : uiText('uiOpnames.jeKuntLaterVerderOp')}</p>
    <div class="row">${partial ? '' : button('recresume', busy ? 'Afronden…' : uiText('uiOpnames.verderUploaden'), true)}
      ${button('recdownload', partial ? 'Beschikbare audio bewaren' : 'Kopie downloaden', partial)}
      ${inForm ? button('recdiscard', 'Lokale kopie wissen') : button('del', uiText('firstday.throw'))}</div>
    <div class="rec-files"></div></section>`;
}

// Recovery remains reachable even if the server draft is no longer listed.
export function recoveryList() {
  return [...pending.values()].filter(p => mine(p) && live?.p !== p).map(p => recovery(p, true)).join('');
}

export function liveId(){return live && mine(live.p)?idOf(live.p.d):0}
export function continueHtml(id:number){
  return continuations.has(id)?`<section class="recContinue"><span>${uiText('uiOpnames.microfoonGestoptJeOpnameIs2')}</span>
    <button class="pri" data-a="reccontinue" data-id="${id}">${icon('rec')} ${uiText('uiOpnames.verderOpnemen')}</button></section>`:'';
}
export function recorderHtml(id: number, night = ''): string {
  const p = find(id);
  if (!p || !mine(p)) return '';
  if (live?.p !== p) return recovery(p, false);
  const count=p.d.marks?.length||0;
  return `<div class="rform rrec"><h2>${icon('rec')} ${uiText('firstday.record')}</h2>
    <p class="small">${esc(inputSummary(live.stream.getAudioTracks()[0]))}</p>
    <b class="rrect rtime" id="rRecT">${clock(live.seconds)}</b>
    <div id="rRecMute" role="alert"${live.muted?'':' hidden'}>${uiText('uiOpnames.microfoonOnderbrokenMogelijkHoorJe')}</div>
    ${meterHtml(true)}
    <div class="row"><button type="button" data-a="recmark"${live.stopping||count>=MAX_MARKS?' disabled':''}>${icon('flag')} Markering${count?' · '+count:''}</button>
      <button type="button" class="pri" data-a="recstop"${live.stopping?' disabled':''}>${icon('stop')} ${live.stopping ? 'Afronden…' : uiText('learn.stop')}</button>${night ? shotButton(night) : ''}</div>
    <p id="rRecWake" role="status"${live.wake?' hidden':''}>${uiText('uiOpnames.voorkomDatJeSchermVergrendelt')}</p>
    <p class="small" id="rRecInfo">${esc(progress(live))}</p>
    <p class="small">${uiText('uiOpnames.houdDezePaginaOpenTot')}</p></div>`;
}

async function rescue(p: Pending, b: HTMLElement) {
  const { d } = p;
  const cs = [...await pieces(d), ...p.volatile];
  if (!mine(p) || !b.isConnected) return;
  if (!cs.length) { toast(uiText('uiOpnames.geenAudiostukkenGevonden')); return }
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
    link.textContent = complete ? uiText('musicMsg.copy') : uiText('musicMsg.incomplete',{off});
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
  if (a==='recstop' && live && mine(live.p)){
    const l=live;
    return arm(b,uiText('uiBeheer.echtStoppen'),()=>{if(live===l)stop(l)});
  }
  if(a==='recmark' && live && mine(live.p) && !live.stopping){
    const l=live,d=l.p.d;
    if(!d.marks||d.marks.length>=MAX_MARKS)return;
    d.marks.push(Math.round(l.seconds*1000)/1000);
    const marks=d.marks.slice();
    l.writing=l.writing.then(()=>receipt(d,{marks})).catch(()=>{toast(uiText('uiOpnames.markeringKonNietLokaalWorden'),5000,'shake')});
    b.innerHTML=icon('flag')+' Markering · '+marks.length;
    if(marks.length>=MAX_MARKS)b.setAttribute('disabled','');
    return;
  }
  const id=Number(b.dataset.id), p=find(id);
  if(a==='reccontinue'){
    const next=p&&mine(p)&&p.d.request&&p.d.ended?continuation(p.d):continuations.get(id);
    if(next)await start(next);
    return;
  }
  if (!p || !mine(p) || p.busy || live?.p === p) return;
  if (a === 'recresume') await withRecorderLock(p.d.id, () => finish(p));
  if (a === 'recdownload') {
    try { await rescue(p, b) } catch { toast(uiText('uiOpnames.deLokaleKopieKonNiet'), 6000, 'shake') }
  }
  if (a === 'recdiscard') arm(b, 'Lokale kopie echt wissen?', () => withRecorderLock(p.d.id, async () => {
    if (!mine(p)) return;
    await recorderForget(p.d.id);
    host.redraw(p.d.id);
  }));
}

export async function recorderForget(id: number) {
  const p = find(id);
  if (!p || !mine(p)) return;
  try { await removeDraft(p.d); if (mine(p)) pending.delete(p.d.id); bulletin() }
  catch { toast(uiText('uiOpnames.deLokaleKopieKonNiet2'), 6000, 'shake') }
}

export function initRecorder(h: Host) {
  host = h;
  addEventListener('beforeunload', e => { if ([...pending.values()].some(p => mine(p) && p.volatile.length)) e.preventDefault() });
  let user=identity();
  on('me', () => {
    if(user===identity())return;
    user=identity(); closeMicCheck(); continuations.clear();
    if (live && !mine(live.p)) {live.p.d.ended=true;stop(live)}
    for (const [id,p] of pending) if (!mine(p)) pending.delete(id);
    bulletin();
    if(user)void loadRecorder();
  });
  document.addEventListener('visibilitychange', () => { if (live && !live.stopping && document.visibilityState === 'visible') void wakeLock(live) });
  addEventListener('pagehide', () => { if (live) pump(live) });
  addEventListener('online', () => {
    if(live && mine(live.p))pump(live);
    void retryLocal();
  });
}

export const RECORD_CSS = `
.rec-recovery{border:1px solid var(--line);border-radius:12px;padding:14px;min-width:0;overflow-wrap:anywhere}
.rec-recovery .row{flex-wrap:wrap}
@container (max-width:460px){.rec-recovery .row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.rec-recovery .row .pri{grid-column:1/-1}.rec-recovery button{padding-inline:6px}.rec-recovery .row button:last-child:nth-child(2){grid-column:1/-1}}
.rec-recovery{container-type:inline-size}
.rec-recovery button{min-height:44px;white-space:normal}.rec-files{display:grid;gap:8px}.rec-files:empty{display:none}
.rrec .rrect{font-size:clamp(44px,9vw,76px);line-height:1.04;font-weight:800;font-family:Archivo,Inter,sans-serif;font-variant-numeric:tabular-nums}
.rrec{min-width:0;overflow-wrap:anywhere}
.rrec .row{flex-wrap:wrap}
.rrec .row button{min-height:50px;flex:auto;justify-content:center}
#rRecMute,#rRecWake,.recContinue{padding:10px 12px;color:var(--ink);background:var(--card);border-radius:10px;border:1px solid var(--line)}
#rRecMute{color:var(--accent-text);font-weight:700}
.recContinue{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px}
#rDraftStatus{margin:6px 12px;min-height:42px;white-space:normal;color:var(--accent-text);flex:none}
`;
