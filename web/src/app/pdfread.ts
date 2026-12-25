// A PDF as a member's own reading view of a song (M29, DESIGN §13). The
// member picks one of the song's PDF attachments; Podium and the set then
// show its pages, drawn by our own reader (web/src/pdf) on a canvas per page,
// so the pedal, swipe, dots, the set's next song and the own pen work as on
// the band's sheet. The band's text stays the song's source for everyone.
import { t as uiText } from './i18n.ts';
import { api, app, bp, clientId, esc, owner } from './core.ts';
import { openPdf, drawPage, pageSize, PdfError, type PdfDoc } from '../pdf/pdf.ts';
import { CanvasGfx } from '../pdf/canvas.ts';

export interface Reading { song: number; file: number; name: string; size: number; rev: number }

let list = new Map<number, Reading>(), listOwner = '', loading: Promise<void> | null = null;
/** Songs this device reads as the band's text tonight (Bandtekst lezen): not saved. */
const asText = new Set<string>();

/** The member's reading views (GET /api/readings; the service worker keeps it offline). */
export function loadReadings(force = false): Promise<void> {
  const who = owner();
  if (!who) { list = new Map(); listOwner = ''; return Promise.resolve() }
  if (!force && listOwner === who && !loading) return Promise.resolve();
  if (loading && !force) return loading;
  const p = api<Reading[]>('GET', '/api/readings', undefined, true).then(r => {
    if (owner() !== who) return;
    if (r.ok && Array.isArray(r.j)) { list = new Map(r.j.map(x => [x.song, x])); listOwner = who }
  }).finally(() => { if (loading === p) loading = null });
  loading = p;
  return p;
}
/** The PDF this member reads song as, or undefined (the band's text). */
export const readingOf = (song: number | null | undefined): Reading | undefined =>
  song && listOwner === owner() ? list.get(song) : undefined;
/** The reading view in force on this device now: the saved one, unless Bandtekst lezen is on for it. */
export const pdfFor = (song: number | null | undefined): Reading | undefined => {
  const r = readingOf(song);
  return r && !asText.has(owner() + ':' + song) ? r : undefined;
};
/** Bandtekst lezen / PDF lezen on stage: this device, this session. */
export function toggleAsText(song: number) {
  const k = owner() + ':' + song;
  if (asText.has(k)) asText.delete(k); else asText.add(k);
}
export const readsAsText = (song: number) => asText.has(owner() + ':' + song);

/** Read song as file (0: the band's text again). Returns whether it was saved. */
export async function setReading(song: number, file: number, f?: { name: string; size: number; rev?: number }): Promise<boolean> {
  const r = await api('PUT', `/api/songs/${song}/reading`, { file });
  if (!r.ok) return false;
  if (file && f) list.set(song, { song, file, name: f.name, size: f.size, rev: f.rev ?? 1 });
  else list.delete(song);
  asText.delete(owner() + ':' + song);
  dispatchEvent(new Event('akkoord-readings'));
  return true;
}
/** After Vervangen or Verwijderen: the list follows the server. */
export function forgetFile(song: number, file: number, rev?: number) {
  const r = list.get(song);
  if (!r || r.file !== file) return;
  if (rev) list.set(song, { ...r, rev }); else list.delete(song);
  dispatchEvent(new Event('akkoord-readings'));
}

/** Send a PDF to the song: POST (add) or PUT on a file (Vervangen). */
export async function sendPdf(song: number, data: Uint8Array, name: string, file?: number): Promise<{ ok: boolean; status: number; j: any }> {
  const r = await fetch(`/api/songs/${song}/files${file ? '/' + file : ''}?name=${encodeURIComponent(name)}`, {
    method: file ? 'PUT' : 'POST', credentials: 'same-origin',
    headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': owner(), 'Content-Type': 'application/pdf' }, body: data as BodyInit,
  }).catch(() => null);
  if (!r) return { ok: false, status: 0, j: null };
  let j: any = null;
  try { j = await r.json() } catch { /* empty */ }
  return { ok: r.ok, status: r.status, j };
}

// ---------- the documents ----------
type Loaded = { doc: PdfDoc } | { error: 'encrypted' | 'broken' | 'offline' };
const docs = new Map<string, Promise<Loaded>>(), ready = new Map<string, Loaded>();
const docKey = (r: Reading) => `${owner()}:${r.song}:${r.file}:${r.rev}`;
export const fileURL = (r: Reading) => bp(`/api/songs/${r.song}/files/${r.file}`);

/** The parsed PDF of a reading view; fetched with the owner header so the service worker keeps it. */
export function pdfDoc(r: Reading): Promise<Loaded> {
  const k = docKey(r);
  let p = docs.get(k);
  if (p) return p;
  p = (async (): Promise<Loaded> => {
    const res = await fetch(`/api/songs/${r.song}/files/${r.file}`, { credentials: 'same-origin', headers: { 'X-Akkoord': '1', 'X-Akkoord-Owner': owner() } }).catch(() => null);
    if (!res || !res.ok || res.headers.get('X-Akkoord-Offline')) return { error: 'offline' };
    const bytes = new Uint8Array(await res.arrayBuffer());
    try {
      const doc = openPdf(bytes);
      if (!doc.pages.length) return { error: 'broken' };
      return { doc };
    } catch (e) {
      return { error: e instanceof PdfError && e.code === 'encrypted' ? 'encrypted' : 'broken' };
    }
  })();
  docs.set(k, p);
  void p.then(x => { if ('error' in x) docs.delete(k); else ready.set(k, x) });
  // Keep the last few documents: a set rarely has more PDF songs in a row.
  while (docs.size > 4) { const old = docs.keys().next().value!; docs.delete(old); ready.delete(old) }
  return p;
}
/** The document if it is already parsed (no loading page between two songs). */
export const pdfDocNow = (r: Reading): Loaded | undefined => ready.get(docKey(r));
/** Whether the reading list for this member has been read. */
export const readingsLoaded = () => listOwner === owner();

// ---------- the stage ----------
/** The page markup for a loaded document: one stage page per PDF page. */
// The own pen (M30) anchors to one section per page: "pdf:<file>" with the
// page index as its occurrence and the page count as its one line key, so a
// replacement with another page count sets the strokes aside (ink.ts).
export const pdfAnchor = (file: number) => 'pdf:' + file;
export function pagesHTML(r: Reading, doc: PdfDoc): string {
  const n = doc.pages.length;
  return doc.pages.map((_, i) => `<div class="ak-page ak-pdf" data-page="${i + 1}" data-pdf="${r.file}"><canvas aria-label="${esc(r.name)} · ${i + 1}/${n}" role="img"></canvas>`
    + `<div class="ak-b ak-pdfanchor" data-s="${pdfAnchor(r.file)}" data-o="${i}"><div data-k="p${n}"></div></div>`
    + `<p class="ak-pdfgap" hidden>${esc(uiText('pdfRead.gap'))} <a href="${esc(fileURL(r))}" target="_blank" rel="noopener">${esc(uiText('copy.separatePDF'))}</a></p></div>`).join('');
}
/** A page saying why the PDF is not shown, with the native viewer as the way out. */
export function failHTML(r: Reading, why: 'encrypted' | 'broken' | 'offline' | 'loading'): string {
  const text = uiText(why === 'loading' ? 'pdfRead.loading' : why === 'encrypted' ? 'pdfRead.locked' : why === 'offline' ? 'pdfRead.offline' : 'pdfRead.broken');
  return `<div class="ak-page ak-pdf ak-pdfmsg" data-page="1"><p>${esc(text)}</p>${why === 'loading' ? '' : `<p><a class="btn" href="${esc(fileURL(r))}" target="_blank" rel="noopener">${esc(uiText('copy.separatePDF'))}</a></p>`}</div>`;
}

const drawn = new WeakMap<HTMLCanvasElement, string>();
let painting: Promise<void> = Promise.resolve();
/**
 * Draw the shown page and its neighbours onto their canvases, fitted to the
 * stage; release the others (a canvas at screen size costs megabytes).
 * Drawing runs one page at a time: the reader's gap list is per document.
 */
export function paintPages(st: HTMLElement, doc: PdfDoc, at: number) {
  const pages = [...st.querySelectorAll<HTMLElement>('.ak-page.ak-pdf[data-pdf]')];
  const W = st.clientWidth, H = st.clientHeight, dpr = Math.min(3, devicePixelRatio || 1);
  if (!W || !H) return;
  const want = new Set([at, at + 1, at - 1]);
  pages.forEach((el, i) => {
    const c = el.querySelector('canvas')!;
    // Every page gets its size (the pen's overlay measures it); only the near ones get pixels.
    const s = pageSize(doc, i), k = Math.min(W / s.w, H / s.h);
    const w = Math.max(1, Math.floor(s.w * k)), h = Math.max(1, Math.floor(s.h * k));
    const key = `${w}x${h}@${dpr}`;
    el.style.width = w + 'px'; el.style.height = h + 'px';
    c.style.width = w + 'px'; c.style.height = h + 'px';
    el.style.fontSize = (w / 48).toFixed(3) + 'px'; // the pen's row: 1/48 of the page width
    if (!want.has(i)) { if (drawn.has(c)) { c.width = c.height = 0; drawn.delete(c) } return }
    if (drawn.get(c) === key) return;
    drawn.set(c, key);
    painting = painting.then(async () => {
      if (!c.isConnected || drawn.get(c) !== key) return;
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      let gaps: string[] = [];
      try { gaps = await drawPage(doc, i, new CanvasGfx(ctx), k * dpr, () => !c.isConnected || drawn.get(c) !== key) }
      catch { gaps = ['page'] }
      const gap = el.querySelector<HTMLElement>('.ak-pdfgap');
      if (gap) gap.hidden = !gaps.length;
    });
  });
}

/** Whether the signed-in member may read PDFs at all (lid or invaller in a band). */
export const mayRead = () => !!app.me;
