// Attachments in a conversation (DESIGN §10 "Attachments", UX §4f): photos
// and videos, files and voice messages, sent like in a group app. A message
// with attachments goes through a small outbox on this device: the bubble
// appears at once with its progress, the files go up with the media chunk
// protocol (POST /api/convs/{id}/attachments, PUT /api/media/{id}/chunk,
// POST …/complete) and the message follows. Without a connection the entry
// waits in IndexedDB and is sent when the device is online again, also after
// a reload. The server decides who may read them (the conversation's
// readers); nothing here hides anything.

import { api, owner, clientId, esc, bp } from './core.ts';
import { previewHtml } from './preview.ts';
import { icon } from './icons.ts';
import { t as tr, tn, locale } from './i18n.ts';

export interface Att {
  id: number; kind: 'photo' | 'video' | 'voice' | 'file' | ''; state: string; name: string; ext?: string; size: number; received?: number;
  duration?: number; width?: number; height?: number; src: Record<string, string>; mine?: boolean; can_delete?: boolean;
  uploader?: number; uploaded_by?: string; taken_at?: number; taken_src?: string; shared_at?: number; night?: { day: string };
}

/** One file of an outbox entry. */
export interface OutItem { name: string; type: string; size: number; blob: Blob; voice?: boolean; duration?: number; id?: number }
/** A message waiting in the outbox. state: sending | waiting (no connection) | failed (err says why). */
export interface OutEntry {
  who: string; key: string; conv: number; text: string; parent?: number; card?: Record<string, unknown>; created: number; items: OutItem[];
  state?: 'sending' | 'waiting' | 'failed'; err?: string; sent?: number; total?: number;
}

const CHUNK = 8 << 20;
export const MAX_ITEMS = 10;
export const VOICE_MAX = 15 * 60; // seconds

/** A media URL as the browser loads it: API paths go to this tab's band. */
export const attSrc = (u?: string) => !u ? '' : u.startsWith('/api/') ? bp(u) : u;
export const fmtSize = (n: number) => n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1).replace('.', locale().startsWith('en') ? '.' : ',')} MB` : `${Math.max(1, Math.round(n / 1024))} kB`;
export const fmtDur = (s: number) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` };

// ---------- the outbox, kept in IndexedDB (memory when that is unavailable) ----------

let conn: Promise<IDBDatabase | null> | undefined;
const mem = new Map<string, OutEntry>();
function db(): Promise<IDBDatabase | null> {
  if (!conn) conn = new Promise<IDBDatabase | null>(resolve => {
    try {
      const r = indexedDB.open('akkoord-outbox', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('msgs', { keyPath: ['who', 'key'] });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch { resolve(null) }
  });
  return conn;
}
function req<T>(r: IDBRequest<T>): Promise<T> { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) }) }
async function put(e: OutEntry) {
  mem.set(e.who + '|' + e.key, e);
  const d = await db();
  if (!d) return;
  try { const { state: _s, err: _e, sent: _n, total: _t, ...keep } = e; await req(d.transaction('msgs', 'readwrite').objectStore('msgs').put(keep)) } catch { /* memory only */ }
}
async function drop(e: OutEntry) {
  mem.delete(e.who + '|' + e.key);
  const d = await db();
  if (d) try { await req(d.transaction('msgs', 'readwrite').objectStore('msgs').delete([e.who, e.key])) } catch { /* gone */ }
}
/** This person's waiting messages (of one conversation when conv is given). */
export async function outbox(conv?: number): Promise<OutEntry[]> {
  const who = owner(), d = await db();
  if (d) {
    try {
      const all: OutEntry[] = await req(d.transaction('msgs').objectStore('msgs').getAll(IDBKeyRange.bound([who, ''], [who, '\uffff'])));
      for (const e of all) { const k = e.who + '|' + e.key; if (!mem.has(k)) mem.set(k, { ...e, state: 'waiting' }) }
    } catch { /* memory only */ }
  }
  return [...mem.values()].filter(e => e.who === who && (conv == null || e.conv === conv)).sort((a, b) => a.created - b.created);
}

type Listener = (conv: number) => void;
const listeners = new Set<Listener>();
/** Called when an entry of conv changed (progress, sent, waiting, failed). */
export function onOutbox(f: Listener) { listeners.add(f); return () => listeners.delete(f) }
const tell = (conv: number) => listeners.forEach(f => f(conv));

/** Puts a message with files in the outbox and starts sending it. */
export async function queue(conv: number, text: string, items: OutItem[], parent?: number, card?: Record<string, unknown>): Promise<OutEntry> {
  const e: OutEntry = { who: owner(), key: `${Date.now().toString(36)}-${clientId}-${Math.random().toString(36).slice(2, 6)}`, conv, text, parent, card, created: Date.now(), items, state: 'sending' };
  await put(e);
  tell(conv);
  void send(e);
  return e;
}

const running = new Set<string>();
const MSG: Record<string, string> = {
  heic: 'talk.attachHeic', webm: 'talk.attachWebm', photo_size: 'talk.attachTooBig', file_size: 'talk.attachTooBig',
  video: 'talk.attachNoVideo', type: 'talk.attachVoiceType', unreadable: 'talk.attachUnreadable', meta: 'talk.attachMeta',
};
const why = (code?: string) => tr(MSG[code ?? ''] ?? 'talk.attachFailed');

async function send(e: OutEntry) {
  const k = e.who + '|' + e.key;
  if (running.has(k) || e.who !== owner()) return;
  running.add(k);
  try {
    e.state = 'sending'; e.err = ''; e.total = e.items.reduce((n, i) => n + i.size, 0); e.sent = 0; tell(e.conv);
    for (const [i, it] of e.items.entries()) {
      const r = await upload(e, i, it);
      if (r === 'offline') { e.state = 'waiting'; tell(e.conv); return }
      if (typeof r === 'string') { e.state = 'failed'; e.err = r; tell(e.conv); return }
      it.id = r; await put(e);
    }
    const body: Record<string, unknown> = { text: e.text, attachments: e.items.map(i => i.id) };
    if (e.parent) body.parent = e.parent;
    if (e.card) body.card = e.card;
    const p = await api('POST', `/api/convs/${e.conv}/messages`, body, true);
    if (e.who !== owner()) return;
    if (p.status === 0) { e.state = 'waiting'; tell(e.conv); return }
    if (!p.ok) {
      if (p.status === 409 && p.j?.code === 'gone') e.items.forEach(i => { delete i.id }); // the uploads went: send them again
      e.state = 'failed'; e.err = p.status === 409 && p.j?.code === 'meta' ? why('meta') : p.status === 409 && p.j?.error === 'archived' ? tr('talk.attachArchived') : tr('talk.attachFailed');
      await put(e); tell(e.conv); return;
    }
    await drop(e);
    dispatchEvent(new CustomEvent('akkoord-outbox-sent', { detail: { conv: e.conv, message: p.j } }));
    tell(e.conv);
  } finally { running.delete(k) }
}

/** One file up: its id, 'offline', or the reason it cannot go. */
async function upload(e: OutEntry, i: number, it: OutItem): Promise<number | string> {
  const key = `o-${e.key}-${i}`.slice(0, 80);
  const base = e.items.slice(0, i).reduce((n, x) => n + x.size, 0);
  if (it.id) { e.sent = base + it.size; return it.id }
  const c = await api<any>('POST', `/api/convs/${e.conv}/attachments`, { name: it.name, size: it.size, type: it.type, voice: !!it.voice, duration: it.duration ?? 0, client_key: key }, true);
  if (c.status === 0) return 'offline';
  if (!c.ok) {
    if (c.status === 413) return tr('talk.attachTooBig');
    if (c.status === 507) return tr('talk.attachFull');
    if (c.status === 409) return tr('talk.attachArchived');
    if (c.status === 403 && c.j?.capability === 'video') return why('video');
    return tr('talk.attachFailed');
  }
  const id: number = c.j.id;
  let sent: number = c.j.received ?? 0;
  if (c.j.state === 'uploading') {
    for (let stuck = 0; sent < it.size;) {
      let res: Response | null = null, j: any = null;
      try {
        res = await fetch(`/api/media/${id}/chunk?offset=${sent}`, { method: 'PUT', credentials: 'same-origin', body: it.blob.slice(sent, Math.min(it.size, sent + CHUNK)),
          headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': e.who, 'Content-Type': 'application/octet-stream' } });
        j = await res.json().catch(() => null);
      } catch { res = null }
      if (!res) return 'offline';
      if (typeof j?.received === 'number' && (res.ok || res.status === 409)) {
        if (res.status === 409 && j.error === 'complete') break;
        stuck = j.received > sent ? 0 : stuck + 1;
        if (stuck > 3) return tr('talk.attachFailed');
        sent = j.received; e.sent = base + sent; tell(e.conv); continue;
      }
      if (res.status === 415) return why(j?.code);
      if (res.status === 413) return tr('talk.attachTooBig');
      if (res.status === 507) return tr('talk.attachFull');
      return tr('talk.attachFailed');
    }
    const done = await api<any>('POST', `/api/media/${id}/complete`, undefined, true);
    if (done.status === 0) return 'offline';
    if (!done.ok) return why(done.j?.code);
    if (done.j?.warn) return why('meta');
  }
  e.sent = base + it.size; tell(e.conv);
  return id;
}

/** Try every waiting message again (online again, a conversation opened). */
export async function flush() {
  for (const e of await outbox()) if (e.state !== 'failed' && e.state !== 'sending') void send(e);
}
export async function retry(conv: number, key: string) {
  const e = (await outbox(conv)).find(x => x.key === key);
  if (e) void send(e);
}
export async function discard(conv: number, key: string) {
  const e = (await outbox(conv)).find(x => x.key === key);
  if (e) { await drop(e); tell(conv) }
}
let hooked = false;
export function hookOutbox() {
  if (hooked) return;
  hooked = true;
  addEventListener('online', () => void flush());
  setInterval(() => { if (navigator.onLine) void flush() }, 30000);
  void flush();
}

// ---------- the voice recorder ----------

export interface Rec { stop(send: boolean): Promise<OutItem | null>; seconds(): number; cancel(): void }
/** Starts recording from the microphone; null with a reason when it cannot. */
export async function record(onTick: (s: number) => void): Promise<Rec | string> {
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return tr('talk.voiceUnsupported');
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }) }
  catch { return tr('talk.voiceDenied') }
  const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t));
  const mr = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 48000 } : undefined);
  const parts: Blob[] = [];
  const start = performance.now();
  const secs = () => (performance.now() - start) / 1000;
  mr.ondataavailable = ev => { if (ev.data.size) parts.push(ev.data) };
  const timer = setInterval(() => { onTick(secs()); if (secs() >= VOICE_MAX) void rec.stop(true) }, 250);
  const end = () => { clearInterval(timer); stream.getTracks().forEach(t => t.stop()) };
  let done: Promise<OutItem | null> | null = null;
  const rec: Rec = {
    seconds: secs,
    cancel() { end(); try { mr.stop() } catch { /* stopped */ } done = Promise.resolve(null) },
    stop(_send: boolean) {
      if (done) return done;
      const dur = secs();
      done = new Promise(res => {
        mr.onstop = () => {
          end();
          const type = (mr.mimeType || mimeType || 'audio/webm').split(';')[0];
          const blob = new Blob(parts, { type });
          if (!blob.size || dur < 0.5) { res(null); return }
          const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
          res({ name: `${tr('talk.voiceName')}.${ext}`, type, size: blob.size, blob, voice: true, duration: Math.round(dur * 10) / 10 });
        };
        try { mr.requestData(); mr.stop() } catch { end(); res(null) }
      });
      return done;
    },
  };
  mr.start(1000);
  return rec;
}

// ---------- drawing ----------

/** The attachments of a sent message. */
export function attachmentsHtml(list: Att[]): string {
  const vis = list.filter(a => a.kind === 'photo' || a.kind === 'video');
  const grid = vis.length ? `<div class="cvatt-g n${Math.min(vis.length, 4)}">${vis.map((a, i) => {
    const thumb = attSrc(a.src.t || a.src.p || a.src.d);
    const label = a.kind === 'video' ? tr('talk.attachVideo') : tr('talk.attachPhoto');
    return thumb && a.state === 'ready'
      ? `<button type="button" class="cvatt-t" data-a="attview" data-i="${i}" aria-label="${esc(`${label}: ${a.name}`)}"><img src="${esc(thumb)}" alt="" loading="lazy">${a.kind === 'video' ? `<span class="cvatt-play">${icon('play')}</span>` : ''}</button>`
      : `<span class="cvatt-t wait" role="img" aria-label="${esc(tr('talk.attachProcessing'))}">${icon(a.kind === 'video' ? 'video' : 'image')}<span class="small">${esc(tr('talk.attachProcessing'))}</span></span>`;
  }).join('')}</div>` : '';
  const rest = list.filter(a => a.kind === 'voice' || a.kind === 'file').map(a => a.kind === 'voice'
    ? `<div class="cvvoice" role="group" aria-label="${esc(tr('talk.voiceMessage'))}">${icon('mic')}${previewHtml(attSrc(a.src.o), tr('talk.voiceMessage'), tr('talk.voiceMessage'), a.duration ?? 0, true)}<span class="small">${fmtDur(a.duration ?? 0)}</span></div>`
    : `<a class="cvfile" href="${esc(attSrc(a.src.o))}" download="${esc(a.name)}">${icon('file')}<span class="cvfn">${esc(a.name || tr('talk.attachFile'))}</span><span class="small">${fmtSize(a.size)}</span>${icon('download')}</a>`).join('');
  return grid || rest ? `<div class="cvatt">${grid}${rest}</div>` : '';
}

/** The chips of files picked or recorded for the next message. */
export function pickedHtml(items: (OutItem & { url?: string })[]): string {
  return items.map((it, i) => {
    const what = it.voice ? `${icon('mic')} <span>${tr('talk.voiceMessage')} · ${fmtDur(it.duration ?? 0)}</span>`
      : it.type.startsWith('image/') && it.url ? `<img src="${esc(it.url)}" alt=""> <span>${esc(it.name)}</span>`
      : `${icon(it.type.startsWith('video/') ? 'video' : 'file')} <span>${esc(it.name)} · ${fmtSize(it.size)}</span>`;
    const play = it.voice && it.url ? previewHtml(it.url, tr('talk.voiceMessage'), tr('talk.voiceMessage'), it.duration ?? 0) : '';
    return `<span class="cvchip cvpick" data-pick="${i}">${what}${play} <button type="button" class="lnk" data-a="unpick" data-i="${i}" aria-label="${esc(tr('talk.attachRemove', { name: it.name }))}">${icon('x')}</button></span>`;
  }).join('');
}

/** A message in the outbox, drawn as my own bubble with its state. */
export function outboxHtml(e: OutEntry, avatarHtml: string): string {
  const pct = e.total ? Math.floor(((e.sent ?? 0) / e.total) * 100) : 0;
  const line = e.state === 'failed' ? `<span class="cvout-e" role="alert">${esc(e.err || tr('talk.attachFailed'))}</span> <button type="button" class="sm" data-a="outretry" data-k="${esc(e.key)}">${tr('talk.attachRetry')}</button> <button type="button" class="sm" data-a="outdrop" data-k="${esc(e.key)}">${tr('talk.attachDiscard')}</button>`
    : e.state === 'waiting' ? `<span>${icon('device')} ${tr('talk.attachWaiting')}</span> <button type="button" class="sm" data-a="outdrop" data-k="${esc(e.key)}">${tr('talk.attachDiscard')}</button>`
    : `<span class="cvout-b" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></span> <span>${tr('talk.attachSending', { pct })}</span>`;
  const names = e.items.map(i => i.voice ? `${tr('talk.voiceMessage')} · ${fmtDur(i.duration ?? 0)}` : i.name);
  return `<li class="cvm mine cvout ${e.state ?? 'sending'}" data-out="${esc(e.key)}">${avatarHtml}<div class="cvmb">
    ${e.text ? `<div class="tkbody cvbody">${esc(e.text)}</div>` : ''}
    <div class="cvatt"><span class="small">${icon(e.items.some(i => i.voice) ? 'mic' : 'file')} ${esc(tn('talk.attachCount', e.items.length))}: ${esc(names.join(', '))}</span></div>
    <p class="small cvout-l" role="status">${line}</p></div></li>`;
}

/** The preview line of a conversation whose last message is an attachment. */
export function lastAttachText(kind?: string): string {
  return kind === 'photo' ? tr('talk.attachPhoto') : kind === 'video' ? tr('talk.attachVideo') : kind === 'voice' ? tr('talk.voiceMessage') : kind === 'file' ? tr('talk.attachFile') : '';
}
