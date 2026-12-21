import { t as uiText, uiAttribute } from './i18n.ts';
// Condensed export of a recording: the whole thing or one chapter, with the
// skipped parts cut out and 20 ms fades at every cut, made in the browser.
//
// - WAV (16-bit, mono or stereo, 22.05 or 44.1 kHz): decoded piece by piece
//   (recdecode.ts), cut and faded (music/export.ts Condenser), written as it
//   goes into a Blob. Fast (a few times faster than real time) but large:
//   ~150 MB per hour at 22.05 kHz mono.
// - Opus in WebM (only where MediaRecorder can record audio/webm;codecs=opus):
//   the same decoded audio is played into a MediaStreamDestination and
//   recorded. MediaRecorder only works in real time, so this takes as long as
//   the result is long, but it is ~10x smaller (96 kbit/s, ~43 MB per hour).
//   Rendering through an OfflineAudioContext is faster but gives raw PCM, and
//   there is no Opus encoder in the browser outside MediaRecorder
//   (WebCodecs' AudioEncoder could do it, but needs a muxer we would have to write).
//
// "Ook voor de band" uploads the condensed whole recording as the recording's
// "ingekorte versie" (a hidden child recording with the cut list, DESIGN §9):
// bandmates then stream the short file unless they turn on "Alles afspelen".
//
// With ffmpeg on the server, "Op de server maken" renders instead (Opus,
// loudness-normalised, chapter gains applied, much faster than real time):
// the whole recording becomes the band's condensed version, a chapter a file
// to download. The browser paths stay as the fallback.

import { esc, api, toast, clientId, load, store, bp } from './core.ts';
import { icon } from './icons.ts';
import { pcm, fileBytes, urlBytes } from './recdecode.ts';
import { keepSpans, lengthOf, cutsOf, Condenser, toPCM16, wavHeader, wavBytes, exportName, type Span } from '../music/export.ts';

export interface ExShort { id: number; duration: number; cuts?: Span[]; type: string; size: number; uploaded_by: string; created_at: number; probed?: boolean }
export interface ExRec { id: number; name: string; day: string; size: number; type: string; duration: number; chapters: (Span & { title: string; id?: string })[]; skips: Span[]; short: ExShort | null; file?: File; srv?: boolean }

// A render asked of the server: waiting for its job; ready when a chapter file can be fetched.
let srvJob: { rec: number; chapter: string; ready: boolean } | null = null;
/** The server finished rendering a chapter of the open recording. */
export function exportJobDone(chapter: string) {
  if (!srvJob || srvJob.chapter !== chapter) return;
  srvJob.ready = true;
  toast(uiText('uiOpnames.hetHoofdstukStaatKlaarOm'), 4000, 'nod');
  const el = document.getElementById('rExport'); if (el) el.querySelector<HTMLElement>('[data-srv]')?.replaceWith(Object.assign(document.createElement('span'), { innerHTML: srvLink(srvJob.rec, chapter) }));
}
const srvLink = (rec: number, chapter: string) => `<a class="btn sm" id="rExSrv" href="${bp(`/api/recordings/${rec}/render/${chapter}`)}" download>${icon('download')} ${uiText('uiOpnames.hoofdstukDownloadenOpus')}</a>`;

const OPUS = 'audio/webm;codecs=opus';
const canOpus = () => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(OPUS);
interface Opts { what: number; fmt: 'wav' | 'opus'; ch: 1 | 2; rate: number; band: boolean }
let o: Opts = { what: -1, fmt: 'wav', ch: 1, rate: 22050, band: false, ...load<Partial<Opts>>('akkoord.rec.export', {}) };
let job: { id: number; frac: number; msg: string; cancel: boolean; running: boolean; url?: string; name?: string; bytes?: number; seconds?: number } | null = null;

const clock = (s: number) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
const mb = (n: number) => n >= 1 << 30 ? (n / (1 << 30)).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(n / (1 << 20))) + ' MB';
const range = (r: ExRec): Span => o.what >= 0 && r.chapters[o.what] ? { start: r.chapters[o.what].start, end: r.chapters[o.what].end } : { start: 0, end: r.duration };
const keepsOf = (r: ExRec) => { const g = range(r); return keepSpans(r.skips, g.start, g.end) };
/** The condensed version is out of date when the skips changed since. */
export const shortStale = (r: ExRec) => !!r.short && JSON.stringify(r.short.cuts ?? []) !== JSON.stringify(cutsOf(keepSpans(r.skips, 0, r.duration), r.duration));

export function exportHtml(r: ExRec): string {
  if (o.what >= r.chapters.length) o.what = -1;
  if (o.fmt === 'opus' && !canOpus()) o.fmt = 'wav';
  const keeps = keepsOf(r), secs = lengthOf(keeps), all = o.what < 0;
  const size = o.fmt === 'wav' ? wavBytes(secs, o.rate, o.ch) : Math.round(secs * 96000 / 8);
  const busy = !!job && job.id === r.id && job.running;
  const sh = r.short;
  const ch = o.what >= 0 ? r.chapters[o.what] : null;
  const srvBusy = !!srvJob && srvJob.rec === r.id && !srvJob.ready && srvJob.chapter === (ch?.id ?? '');
  const srvReady = !!srvJob && srvJob.rec === r.id && srvJob.ready && !!ch && srvJob.chapter === ch.id;
  const server = r.srv ? `<div class="row rexsrv">
      <button class="pri sm" data-a="exsrv"${keeps.length && (!ch || ch.id) ? '' : ' disabled'} data-tip="${all ? uiText('uiOpnames.deServerMaaktDeIngekorte') : uiText('uiOpnames.deServerMaaktDitHoofdstuk')}">${icon('auto')} ${uiText('uiOpnames.opDeServerMaken')}</button>
      ${srvBusy ? `<span class="small" data-srv>${uiText('uiOpnames.deServerIsBezigZie')}</span>` : srvReady ? srvLink(r.id, ch!.id!) : ''}
      <span class="small">${uiText('uiOpnames.opusGelijkmatigVolumeSnel')}${all ? ` ${uiText('uiOpnames.wordtDeIngekorteVersieVoor')}` : ''}</span>
    </div><p class="small"><b>${uiText('uiOpnames.ofInDezeBrowser')}</b> ${uiText('uiOpnames.wavOfOpus')}</p>` : '';
  return `<h3>${icon('download')} ${uiText('uiOpnames.ingekortDownloaden')}</h3>
    <p class="small">${uiText('uiOpnames.zonderDeOvergeslagenStukkenPraten')}${r.srv ? '' : ` ${uiText('uiOpnames.gemaaktInDezeBrowser')}${r.file ? ` ${uiText('uiOpnames.vanHetBestandOpDit')}` : uiText('uiOpnames.vanDeOpnameOpDe')}.`}</p>
    <div class="row">
      <select data-ex="what" aria-label="${uiAttribute('uiAgenda.wat')}">
        <option value="-1"${all ? ' selected' : ''}>${uiText('uiOpnames.heleOpname2')}${clock(lengthOf(keepSpans(r.skips, 0, r.duration)))} ${uiText('uiAgenda.van')} ${clock(r.duration)})</option>
        ${r.chapters.map((c, i) => `<option value="${i}"${o.what === i ? ' selected' : ''}>${i + 1}. ${esc(c.title || uiText('firstday.untitled'))} (${clock(lengthOf(keepSpans(r.skips, c.start, c.end)))})</option>`).join('')}
      </select>
      <span class="seg" role="group" aria-label="${uiAttribute('uiOpnames.formaat')}">
        <button class="sm" data-a="exfmt" data-v="wav" aria-pressed="${o.fmt === 'wav'}" data-tip="${uiAttribute('uiOpnames.wavSnelKlaarOveralAf')}">WAV</button>
        ${canOpus() ? `<button class="sm" data-a="exfmt" data-v="opus" aria-pressed="${o.fmt === 'opus'}" data-tip="${uiAttribute('uiOpnames.opusWebMOngeveerTienKeer')}">${uiText('uiOpnames.opus')}</button>` : ''}
      </span>
      <select data-ex="ch" aria-label="${uiAttribute('talk.channels')}"><option value="1"${o.ch === 1 ? ' selected' : ''}>${uiText('uiOpnames.mono')}</option><option value="2"${o.ch === 2 ? ' selected' : ''}>${uiText('uiOpnames.stereo')}</option></select>
      ${o.fmt === 'wav' ? `<select data-ex="rate" aria-label="${uiAttribute('uiOpnames.kwaliteit')}"><option value="22050"${o.rate === 22050 ? ' selected' : ''}>22,05 kHz</option><option value="44100"${o.rate === 44100 ? ' selected' : ''}>44,1 kHz</option></select>` : ''}
    </div>
    ${server}
    ${all ? `<label class="chk small" data-tip="${uiAttribute('uiOpnames.deBandLuistertDanNaar')}"><input type="checkbox" data-ex="band"${o.band ? ' checked' : ''}> ${uiText('uiOpnames.ookAlsIngekorteVersieVoor')}</label>` : ''}
    <p class="small">${clock(secs)} · ongeveer ${mb(size)}${o.fmt === 'opus' ? ` ${uiText('uiOpnames.makenDuurt')} ${clock(secs)}${uiText('uiOpnames.laatDitTabbladOpen')}` : ''}</p>
    <div class="row">
      ${busy ? `<button class="sm" data-a="excancel">${uiText('learn.stop')}</button>` : `<button class="pri sm" data-a="exgo"${keeps.length ? '' : ' disabled'}>${icon('download')} ${uiText('uiOpnames.maken')}</button>`}
      ${job?.url && job.id === r.id ? `<a class="btn sm" id="rExLink" href="${job.url}" download="${esc(job.name!)}">${icon('download')} ${esc(job.name!)} (${mb(job.bytes ?? 0)})</a>` : ''}
    </div>
    ${busy || (job && job.id === r.id && job.msg) ? `<div class="rprog an"><i id="rExBar" style="width:${Math.floor((job!.frac) * 100)}%"></i></div><p class="small" id="rExTxt">${esc(job!.msg)}</p>` : ''}
    ${sh ? `<p class="small">${icon('hop')} ${uiText('uiOpnames.ingekorteVersieVoorDeBand')} ${clock(sh.duration)} · ${mb(sh.size)}${sh.probed ? ` ${uiText('uiOpnames.gemaaktDoorDeServer')}` : sh.uploaded_by ? ` ${uiText('uiOpnames.door2')} ${esc(sh.uploaded_by)}` : ''}.
      <a class="lnk" id="rExShort" href="${bp(`/api/recordings/${sh.id}/audio`)}" download="${esc(exportName([r.name, 'ingekort'], sh.type === 'audio/wav' ? 'wav' : 'webm'))}">${uiText('account.download')}</a>
      ${shortStale(r) ? `<b>${uiText('uiOpnames.verouderd')}</b> ${uiText('uiOpnames.watErOvergeslagenWordtIs')}` : ''}
      <button class="lnk" data-a="exshortdel">${uiText('firstbook.remove')}</button></p>` : ''}`;
}

function redraw(r: ExRec) { const el = document.getElementById('rExport'); if (el) el.innerHTML = exportHtml(r) }
function progress(frac: number, msg: string) {
  if (!job) return;
  job.frac = frac; job.msg = msg;
  const bar = document.getElementById('rExBar'), txt = document.getElementById('rExTxt');
  if (bar) bar.style.width = Math.floor(frac * 100) + '%';
  if (txt) txt.textContent = msg;
}

export function exportChange(t: HTMLInputElement, r: ExRec) {
  const k = t.dataset.ex;
  if (!k) return;
  if (k === 'what') o.what = +t.value;
  if (k === 'ch') o.ch = +t.value === 2 ? 2 : 1;
  if (k === 'rate') o.rate = +t.value === 44100 ? 44100 : 22050;
  if (k === 'band') o.band = t.checked;
  store('akkoord.rec.export', { ...o, what: -1 });
  redraw(r);
}

/** Clicks inside the export panel; true when handled. onShort: the recording got (or lost) its condensed version. */
export async function exportAction(b: HTMLElement, r: ExRec, onShort: (r: { id: number; short: ExShort | null }) => void): Promise<boolean> {
  switch (b.dataset.a) {
    case 'exfmt': o.fmt = b.dataset.v === 'opus' ? 'opus' : 'wav'; store('akkoord.rec.export', { ...o, what: -1 }); redraw(r); return true;
    case 'excancel': if (job) job.cancel = true; return true;
    case 'exshortdel': {
      if (!r.short) return true;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Echt weghalen?'; return true }
      const res = await api('DELETE', `/api/recordings/${r.short.id}`);
      if (!res.ok && res.status !== 404) { toast(uiText('uiOpnames.weghalenLukteNiet')); return true }
      onShort({ id: r.id, short: null }); toast(uiText('uiOpnames.deBandLuistertWeerNaar'));
      return true;
    }
    case 'exgo': await run(r, onShort); return true;
    case 'exsrv': {
      const ch = o.what >= 0 ? r.chapters[o.what] : null;
      const res = await api('POST', `/api/recordings/${r.id}/render`, ch ? { kind: 'chapter', chapter: ch.id } : { kind: 'short' });
      if (!res.ok) { toast(res.status === 503 ? uiText('uiOpnames.deServerKanDitNiet') : uiText('firstsub.failed')); return true }
      srvJob = { rec: r.id, chapter: ch?.id ?? '', ready: false };
      toast(ch ? uiText('uiOpnames.deServerMaaktHetHoofdstuk') : uiText('uiOpnames.deServerMaaktDeIngekorte2'), 4000, 'nod');
      redraw(r); return true;
    }
  }
  return false;
}

async function run(r: ExRec, onShort: (r: { id: number; short: ExShort | null }) => void) {
  if (job?.running) { toast(uiText('uiOpnames.erWordtAlIetsGemaakt')); return }
  if (job?.url) URL.revokeObjectURL(job.url);
  const keeps = keepsOf(r), opts = { ...o };
  const band = opts.band && opts.what < 0;
  job = { id: r.id, frac: 0, msg: 'Voorbereiden…', cancel: false, running: true };
  redraw(r);
  const src = r.file ? fileBytes(r.file) : urlBytes(`/api/recordings/${r.id}/audio`, r.size);
  const rate = opts.fmt === 'opus' ? 48000 : opts.rate;
  const cond = new Condenser(keeps, rate, opts.ch, r.duration);
  const secs = cond.total / rate;
  try {
    let blob: Blob;
    if (opts.fmt === 'wav') {
      const parts: BlobPart[] = [];
      let pend: Uint8Array[] = [], pendBytes = 0;
      for await (const blk of pcm(src, rate, opts.ch, cond.from, cond.to)) {
        if (job.cancel) throw new Error('cancelled');
        for (const p of cond.push(blk.chs, blk.t0)) { const b = toPCM16(p); pend.push(b); pendBytes += b.length }
        if (pendBytes > 16 << 20) { parts.push(new Blob(pend as BlobPart[])); pend = []; pendBytes = 0 } // big blobs may go to disk
        progress(cond.emitted / cond.total, `${uiText('uiOpnames.maken2')} ${clock(cond.emitted / rate)} ${uiText('uiAgenda.van')} ${clock(secs)}`);
        if (cond.done) break;
      }
      const pad = cond.finish();
      if (pad) pend.push(toPCM16(pad));
      parts.push(new Blob(pend as BlobPart[]));
      blob = new Blob([wavHeader(cond.emitted, rate, opts.ch) as BlobPart, ...parts], { type: 'audio/wav' });
    } else blob = await opusOf(src, cond, rate, opts.ch, secs);
    const ext = opts.fmt === 'wav' ? 'wav' : 'webm';
    const what = opts.what >= 0 ? `${opts.what + 1} ${r.chapters[opts.what]?.title ?? ''}` : '';
    job.running = false;
    job.url = URL.createObjectURL(blob); job.name = exportName([r.name, what, 'ingekort'], ext); job.bytes = blob.size; job.seconds = secs;
    progress(1, `${uiText('uiOpnames.klaar2')} ${clock(secs)}.`);
    redraw(r);
    (document.getElementById('rExLink') as HTMLAnchorElement | null)?.click();
    if (band) await uploadShort(r, blob, cutsOf(keepSpans(r.skips, 0, r.duration), r.duration), secs, onShort);
  } catch (e) {
    const m = (e as Error).message;
    job.msg = m === 'cancelled' ? 'Gestopt.' : m === 'too large' ? uiText('uiOpnames.ditBestandIsTeGroot') : uiText('uiOpnames.datLukteNietInDeze');
    job.frac = 0; job.running = false;
    redraw(r);
  }
}

/** Real-time: play the condensed audio into MediaRecorder (Opus in WebM). */
async function opusOf(src: ReturnType<typeof fileBytes>, cond: Condenser, rate: number, ch: number, secs: number): Promise<Blob> {
  const ctx = new AudioContext({ sampleRate: rate });
  await ctx.resume().catch(() => {});
  const dest = ctx.createMediaStreamDestination();
  dest.channelCount = ch;
  const mr = new MediaRecorder(dest.stream, { mimeType: OPUS, audioBitsPerSecond: 96000 });
  const chunks: Blob[] = [];
  mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data) };
  const stopped = new Promise<void>(res => { mr.onstop = () => res() });
  mr.start(1000);
  const t0 = ctx.currentTime + 0.3;
  let at = t0;
  const play = (piece: Float32Array[]) => {
    const n = piece[0].length;
    if (!n) return;
    const b = ctx.createBuffer(piece.length, n, rate);
    piece.forEach((c, k) => b.copyToChannel(c as Float32Array<ArrayBuffer>, k));
    const s = ctx.createBufferSource();
    s.buffer = b; s.connect(dest); s.start(at);
    at += n / rate;
  };
  try {
    for await (const blk of pcm(src, rate, ch, cond.from, cond.to)) {
      for (const p of cond.push(blk.chs, blk.t0)) play(p);
      // stay a few seconds ahead of the clock, not more (memory)
      while (at - ctx.currentTime > 8) {
        if (job?.cancel) throw new Error('cancelled');
        await new Promise(r => setTimeout(r, 250));
        progress(Math.min(1, (ctx.currentTime - t0) / secs), `Opnemen in Opus: ${clock(ctx.currentTime - t0)} ${uiText('uiAgenda.van')} ${clock(secs)}`);
      }
      if (cond.done) break;
    }
    const pad = cond.finish(); if (pad) play(pad);
    while (ctx.currentTime < at + 0.2) {
      if (job?.cancel) throw new Error('cancelled');
      await new Promise(r => setTimeout(r, 250));
      progress(Math.min(1, (ctx.currentTime - t0) / secs), `Opnemen in Opus: ${clock(ctx.currentTime - t0)} ${uiText('uiAgenda.van')} ${clock(secs)}`);
    }
  } finally {
    if (mr.state !== 'inactive') mr.stop();
    await stopped;
    ctx.close();
  }
  return new Blob(chunks, { type: 'audio/webm' });
}

/** Upload the condensed whole recording as its "ingekorte versie". */
async function uploadShort(r: ExRec, blob: Blob, cuts: Span[], secs: number, onShort: (r: { id: number; short: ExShort | null }) => void) {
  progress(0, uiText('uiOpnames.uploadenVoorDeBand'));
  const c = await api<{ id: number }>('POST', '/api/recordings', { parent: r.id, cuts, duration: Math.round(secs * 1000) / 1000, size: blob.size, name: r.name, day: r.day });
  if (!c.ok) { progress(0, c.status === 413 ? uiText('uiOpnames.teGrootVoorDeServer') : uiText('uiLiedjes.uploadenLukteNiet')); return }
  const CH = 16 << 20;
  let sent = 0, tries = 0;
  while (sent < blob.size) {
    let res: Response | null = null, j: any = null;
    try {
      res = await fetch(`/api/recordings/${c.j.id}/chunk?offset=${sent}`, { method: 'PUT', credentials: 'same-origin', body: blob.slice(sent, Math.min(blob.size, sent + CH)), headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'Content-Type': 'application/octet-stream' } });
      j = await res.json().catch(() => null);
    } catch { res = null }
    if (res && typeof j?.received === 'number' && (res.ok || res.status === 409)) { sent = j.received; tries = 0; progress(sent / blob.size, `${uiText('uiOpnames.uploadenVoorDeBand2')} ${Math.floor((sent / blob.size) * 100)}%`); continue }
    if (++tries > 5 || (res && res.status >= 400 && res.status < 500 && res.status !== 409)) { progress(0, uiText('uiLiedjes.uploadenLukteNiet')); return }
    await new Promise(res2 => setTimeout(res2, 2000 * tries));
  }
  const done = await api('POST', `/api/recordings/${c.j.id}/complete`, undefined, true);
  if (!done.ok) { progress(0, uiText('uiOpnames.afrondenLukteNiet')); return }
  const g = await api<{ short: ExShort | null }>('GET', `/api/recordings/${r.id}`);
  progress(1, uiText('uiOpnames.deBandLuistertNuNaar'));
  toast(uiText('uiOpnames.ingekorteVersieStaatKlaarVoor'), 5000, 'nod');
  if (g.ok) onShort({ id: r.id, short: g.j.short });
}

export const EXPORT_CSS = `
.rexport{display:grid;gap:6px;max-width:820px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.rexport h3{margin:0}.rexport .seg [aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
a.btn{display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:0 10px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:inherit;text-decoration:none;font-weight:500}`;
