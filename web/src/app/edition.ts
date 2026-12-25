import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// "Selectie publiceren" (DESIGN §9): pick the chapters of a recording and
// publish them for the band, one recording per song: every selected chapter
// becomes its own take with its own file. The source stays where it is
// (usually the uploader's own round). Publishing again adds new chapters and
// replaces the audio of changed ones in place; unchanged ones stay as they are.
//
// The choice is saved with the edit document (chapter flag `omit`, rev-checked
// like any edit); the server plans each take from that saved revision itself.
// With ffmpeg the server renders the audio; without it the browser renders the
// same spans of one chapter (music/edition.ts) to WAV and uploads that. Either
// way a take holds only its chapter's audio: no skipped parts, nothing else.

import { formDialog, esc, api, clientId, owner } from './core.ts';
import { icon } from './icons.ts';
import { pcm, fileBytes, urlBytes } from './recdecode.ts';
import { Condenser, toPCM16, wavHeader } from '../music/export.ts';
import { selection, chapterLengths, PeakBins, type SelChapter } from '../music/edition.ts';
import type { Span } from '../music/export.ts';

export interface EdRec { id: number; rev: number; duration: number; size: number; visibility: string; chapters: (SelChapter & { title: string; id?: string })[]; skips: Span[] }
/** A chapter's publication state at the source (no entry: not published). */
export interface ChapterPub { chapter: string; state: 'published' | 'changed' | 'withdrawn'; take?: number; parts_ready?: boolean }
export const PUB_NL: Record<ChapterPub['state'] | 'none', string> = uiTable(() => ({ none: uiText('uiLiedjes.nietGepubliceerd'), published: uiText('uiLiedjes.gepubliceerd'), changed: uiText('uiLiedjes.gewijzigdSindsPublicatie'), withdrawn: uiText('uiLiedjes.uitDeBandGehaald') }));
export interface Selection { omit: boolean[]; publish: boolean; text?: string; post?: boolean }

/** The review dialog: which chapters go in. Resolves null when cancelled. */
export function reviewEdition(r: EdRec, pubs: ChapterPub[], clock: (t: number) => string,
  name: (c: EdRec['chapters'][number]) => { title: string; subtitle: string } = c => ({ title: c.title || uiText('firstday.untitled'), subtitle: '' })): Promise<Selection | null> {
  const pubOf = (id?: string) => pubs.find(p => p.chapter === id)?.state ?? 'none';
  const lengths = chapterLengths(r.chapters, r.skips, r.duration);
  const { dialog, show: showForm } = formDialog('ask');
  dialog.id = 'rReview';
  dialog.setAttribute('aria-labelledby', 'rReviewTitle');
  dialog.innerHTML = `<header><h2 id="rReviewTitle">${icon('share')} ${uiText('uiLiedjes.selectiePubliceren')}</h2>
      <button class="ovClose" data-pick="cancel" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></header>
    <div class="rReviewBody ovBody">
    <p class="small">${uiText('uiLiedjes.elkAangevinktHoofdstukWordtEen')} ${r.visibility === 'private' ? uiText('uiLiedjes.ditOrigineelBlijftInJe') : uiText('uiLiedjes.ditOrigineelBlijftZoalsHet')} ${uiText('uiLiedjes.alGepubliceerdEnDaarnaGewijzigd')}</p>
    <div class="row"><button class="sm" data-pick="all">${uiText('uiLiedjes.allesKiezen')}</button><button class="sm" data-pick="none">${uiText('uiLiedjes.nietsKiezen')}</button></div>
    <div class="rReviewList">${r.chapters.map((c, i) => `<label>
      <input type="checkbox" ${lengths[i] ? (c.omit ? '' : 'checked') : 'disabled'}>
      <span>${i + 1}. ${esc(name(c).title)}${name(c).subtitle ? ` <span class="tsub">${esc(name(c).subtitle)}</span>` : ''}<small>${clock(c.start)}–${clock(c.end)} · ${PUB_NL[pubOf(c.id)]}</small></span>
      <span class="rtime">${lengths[i] ? clock(lengths[i]) : 'Overgeslagen'}</span>
    </label>`).join('')}</div>
    <strong id="rSummary" aria-live="polite"></strong>
    ${pubs.some(p => p.take) ? '' : `<label class="rtxt small">${uiText('uiLiedjes.eenRegelVoorDeBand')}<textarea id="rPubText" rows="2" maxlength="500" placeholder="${uiAttribute('uiLiedjes.bvDeTweedeSetLiep')}"></textarea></label>
    <label class="chk small"><input type="checkbox" id="rPubPost" checked> ${uiText('uiLiedjes.ookInAlgemeenPlaatsenEen')}</label>`}
    <div class="row"><button class="pri" data-pick="publish">${icon('share')} ${uiText('uiLiedjes.publicerenVoorDeBand')}</button>
    <button data-pick="save">${uiText('uiLiedjes.selectieBewaren')}</button></div>
  </div>`;
  document.body.append(dialog);
  const boxes = Array.from(dialog.querySelectorAll<HTMLInputElement>('.rReviewList input'));
  const update = () => {
    const n = boxes.filter(b => b.checked).length;
    const total = boxes.reduce((s, b, i) => s + (b.checked ? lengths[i] : 0), 0);
    dialog.querySelector('#rSummary')!.textContent = `${n} ${uiText('uiAgenda.van')} ${boxes.length} hoofdstukken · ${clock(total)}`;
    dialog.querySelector<HTMLButtonElement>('[data-pick=publish]')!.disabled = !n;
  };
  return new Promise(resolve => {
    let choice: Selection | null = null;
    dialog.onchange = update;
    dialog.onclick = e => {
      const action = (e.target as HTMLElement).closest('button')?.dataset.pick;
      if (!action) return;
      if (action === 'all' || action === 'none') {
        boxes.forEach(b => { b.checked = !b.disabled && action === 'all' });
        update();
        return;
      }
      if (action !== 'cancel') {
        const txt = dialog.querySelector<HTMLTextAreaElement>('#rPubText'), post = dialog.querySelector<HTMLInputElement>('#rPubPost');
        choice = { omit: boxes.map(b => !b.checked), publish: action === 'publish', ...(txt ? { text: txt.value.trim(), post: !!post?.checked } : {}) };
      }
      dialog.close();
    };
    dialog.onclose = () => { dialog.remove(); resolve(choice) };
    update();
    showForm({head:dialog.querySelector('header')!});
  });
}

const RATE = 44100, CH = 2, CHUNK = 16 << 20;

/**
 * Without ffmpeg on the server: render chapter i of the saved selection in
 * this browser (44.1 kHz stereo WAV, 20 ms fades at every cut) and upload it
 * as that chapter's take. Returns the take's id (a new one, or the chapter's
 * existing take that got the new audio), or throws with a Dutch message.
 */
export async function browserTake(r: EdRec, i: number, file: File | undefined, progress: (frac: number, msg: string) => void): Promise<number> {
  const identity = owner(), rev = r.rev;
  const checkOwner = () => {
    if (!identity || owner() !== identity) throw new Error(uiText('uiLiedjes.jeBentVanAccountOf'));
  };
  const c = r.chapters[i];
  const keeps = selection([{ ...c, omit: false }], r.skips, r.duration).all;
  if (!keeps.length) throw new Error(uiText('uiLiedjes.nietsTeHorenInDit'));
  const src = file ? fileBytes(file) : urlBytes(`/api/recordings/${r.id}/audio`, r.size);
  const cond = new Condenser(keeps, RATE, CH, r.duration);
  const peaks = new PeakBins(cond.total);
  const parts: BlobPart[] = [];
  let pend: Uint8Array[] = [], pendBytes = 0;
  const take = (p: Float32Array[]) => { peaks.add(p); const b = toPCM16(p); pend.push(b); pendBytes += b.length };
  for await (const blk of pcm(src, RATE, CH, cond.from, cond.to)) {
    for (const p of cond.push(blk.chs, blk.t0)) take(p);
    if (pendBytes > 16 << 20) { parts.push(new Blob(pend as BlobPart[])); pend = []; pendBytes = 0 } // big blobs may go to disk
    progress(0.6 * cond.emitted / cond.total, uiText('uiLiedjes.makenInDezeBrowser'));
    if (cond.done) break;
  }
  const pad = cond.finish();
  if (pad) take(pad);
  if (!cond.done) throw new Error(uiText('uiLiedjes.deOpnameKonNietHelemaal'));
  parts.push(new Blob(pend as BlobPart[]));
  const blob = new Blob([wavHeader(cond.emitted, RATE, CH) as BlobPart, ...parts], { type: 'audio/wav' });

  checkOwner();
  const u = await api<{ id: number; take?: number }>('POST', '/api/recordings', { take_of: r.id, chapter: c.id, rev, size: blob.size, type: 'audio/wav', peaks: peaks.pairs() });
  if (u.status === 409 && u.j?.take) return u.j.take; // unchanged meanwhile
  if (!u.ok) throw new Error(u.status === 409 ? uiText('uiLiedjes.deOpnameIsIntussenGewijzigd') : u.status === 413 ? uiText('uiLiedjes.teGrootVoorDeServer') : u.status === 507 ? uiText('uiLiedjes.nietGenoegRuimteOpDe') : uiText('uiLiedjes.publicerenLukteNiet'));
  let sent = 0, tries = 0;
  while (sent < blob.size) {
    checkOwner();
    let res: Response | null = null, j: any = null;
    try {
      res = await fetch(`/api/recordings/${u.j.id}/chunk?offset=${sent}`, { method: 'PUT', credentials: 'same-origin', body: blob.slice(sent, Math.min(blob.size, sent + CHUNK)), headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': identity, 'Content-Type': 'application/octet-stream' } });
      j = await res.json().catch(() => null);
    } catch { res = null }
    if (res && typeof j?.received === 'number' && (res.ok || res.status === 409)) { sent = j.received; tries = 0; progress(0.6 + 0.38 * sent / blob.size, 'uploaden'); continue }
    if (++tries > 5 || (res && res.status >= 400 && res.status < 500 && res.status !== 409)) throw new Error(uiText('uiLiedjes.uploadenLukteNiet'));
    await new Promise(ok => setTimeout(ok, 2000 * tries));
  }
  // A committed replacement consumes its upload ID. If the reply is lost,
  // confirm the exact source revision and chapter before retrying.
  for (let attempt = 0; attempt < 2; attempt++) {
    checkOwner();
    const done = await api<{ id: number }>('POST', `/api/recordings/${u.j.id}/complete`, undefined, true);
    if (done.ok && done.j?.id) { progress(1, 'klaar'); return done.j.id }
    if (done.status === 409) throw new Error(uiText('uiLiedjes.deOpnameOfTakeIs'));
    if (done.status >= 400 && done.status < 500 && done.status !== 404) break;
    checkOwner();
    progress(0.99, 'publicatie controleren');
    const current = await api<{ rev: number; published?: ChapterPub[] }>('GET', `/api/recordings/${r.id}`);
    if (!current.ok || current.j?.rev !== rev) break;
    const pub = current.j.published?.find(p => p.chapter === c.id);
    if (pub?.state === 'published' && pub.take) { progress(1, 'klaar'); return pub.take }
    if (done.status === 404 || pub?.state === 'withdrawn') break;
  }
  throw new Error(uiText('uiLiedjes.publicatieNietBevestigdOpenDe'));
}

/**
 * The editor (recstudio.ts) asks to publish its chosen songs with the
 * cancelable window event `akkoord:edition` ({recording, chapters: chapter
 * ids in time order}); this takes it (preventDefault, so the editor does not
 * say "not available") and runs the publishing flow.
 */
export function onEditionRequest(run: (d: { recording: number; chapters: string[] }) => void | Promise<void>) {
  addEventListener('akkoord:edition', e => {
    const d = (e as CustomEvent).detail;
    if (!d || typeof d.recording !== 'number' || !Array.isArray(d.chapters)) return;
    e.preventDefault();
    void run(d);
  });
}

export const EDITION_CSS = `
#rReview{width:min(580px,94vw);padding:0;border:1px solid var(--line);border-radius:16px;background:var(--card);color:var(--ink)}
#rReview::backdrop{background:#12141d88}
.rReviewBody{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;padding:0 16px 16px}
.rReviewBody header{position:sticky;top:0;display:grid;grid-template-columns:1fr auto;align-items:center;gap:8px;padding-block:10px;background:var(--card);z-index:1}
.rReviewBody button{white-space:normal}
.rReviewList{max-height:min(42dvh,350px)}
@media(max-height:500px){.rReviewList{max-height:none}}
.rReviewBody h2,.rReviewBody p{margin:0}.rReviewBody h2 .ic{vertical-align:-3px}
.rReviewList{overflow:auto;border-block:1px solid var(--line);overscroll-behavior:contain}
.rReviewList label{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:12px;padding:8px 4px;cursor:pointer;overflow-wrap:anywhere}
.rReviewList label+label{border-top:1px solid var(--line)}
.rReviewList small{display:block;color:var(--mut)}
.rReviewList input{width:18px;height:18px;accent-color:var(--acc)}
.rReviewList label:has(input:not(:checked)){color:var(--mut)}
.rtxt{display:grid;gap:4px}.rtxt textarea{font:inherit;min-height:2.6em;resize:vertical}
.reds{display:grid;gap:4px;min-width:0}.reds a{color:var(--sup)}.reds button{white-space:normal;max-width:100%;height:auto;min-height:34px;text-align:left}
.rpub{font-size:12px;color:var(--mut);white-space:nowrap}.rpub a{color:var(--sup)}.rpub.changed{color:#b35c00}
.rchaps .romit{color:var(--mut);font-size:12px}
.rchaps>li.omit .rt,.rchaps>li.omit input[data-f=title]{opacity:.55}
.rarch{margin-top:8px}.rarch summary{cursor:pointer;font-size:13px;color:var(--mut);padding:4px 10px}
`;
