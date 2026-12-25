import { t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
// Verhuizen naar Akkoord (bulk import, docs/UX.md §4s): drop a folder or a
// zip (read in the browser, zip.ts) of ChordPro, OnSong, plain text and PDFs.
// A review list marks each file nieuw / mogelijk dubbel (title match) /
// overgeslagen, with a preview; one button imports the chosen ones, each song
// saved as its first revision. A PDF becomes a song with the PDF attached and
// an "overtypen" view: the PDF beside a text box, written back into the song.
// Everything is parsed on this device; only the chosen songs go to the band.

import { formDialog, $, esc, api, app, bp, clientId, owner, toast, full, mascot, openMenu } from './core.ts';
import { loadReadings, readingOf, setReading, forgetFile, sendPdf } from './pdfread.ts';
import { icon } from './icons.ts';
import { readTable, textSet, readSets, referenceResolver, type Ref, type List } from '../song/library.ts';
import { unzip } from './zip.ts';
import { docEntry, docxText, odtText, docFormat } from '../song/doctext.ts';
import { pdfText, hasTextLayer } from '../song/pdftext.ts';
import { openPdf, pageText } from '../pdf/pdf.ts';
import { kindOf, isDatabase, bulkSelection, SelectionLimit, verifyBackup, MAX_FILES, TOO_MANY, readBulk, readDocument, pdfSong, verdicts, titleKey, type BulkKind, type BulkSong, type Verdict } from '../song/bulk.ts';

interface Row {
  name: string; kind: BulkKind; why?: string;
  song?: BulkSong; pdf?: Uint8Array; file?: Uint8Array; read?: boolean; // pdf: still to retype; file: the original kept as attachment; read: text taken from it (M48)
  verdict: Verdict; take: boolean; dup?: { id: number; title: string };
  table?: boolean; verify?: boolean; id?: number;
  open: boolean; done?: 'ok' | 'fail';
}
interface SetRow extends List { name: string; take: boolean; open: boolean; duplicate: boolean; done?: 'ok' | 'fail' }
interface Target extends Ref { id?: number; row?: Row }
interface Found { name: string; data: Uint8Array; backup?: boolean }

const MB = 1024 * 1024;

/** Read a text file: UTF-8, else Windows-1252 (old OnSong and Word exports). */
function text(b: Uint8Array): string {
  if (b[0] === 255 && b[1] === 254) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 254 && b[1] === 255) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('windows-1252').decode(b) }
}

// ---------- gathering files ----------

async function entryFiles(entry: any, path: string, out: File[], names: string[]) {
  if (out.length >= MAX_FILES) throw new Error(TOO_MANY);
  if (entry.isFile) {
    const f: File = await new Promise((ok, no) => entry.file(ok, no));
    out.push(f); names.push(path + f.name);
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    for (;;) {
      const batch: any[] = await new Promise((ok, no) => reader.readEntries(ok, no));
      if (!batch.length) break;
      for (const e of batch) await entryFiles(e, path + entry.name + '/', out, names);
    }
  }
}

/** Files of a drop (folders walked) or a file input; zips opened. */
async function gather(src: DataTransfer | FileList): Promise<{ found: Found[]; skipped: { name: string; why: string }[] }> {
  const files: File[] = [], names: string[] = [];
  const entries = src instanceof DataTransfer ? [...(src.items ?? [])].map(i => (i as any).webkitGetAsEntry?.()).filter(Boolean) : [];
  if (entries.length) {
    for (const e of entries) await entryFiles(e, '', files, names);
  } else {
    const list = src instanceof DataTransfer ? src.files : src;
    if (list.length > MAX_FILES) throw new Error(TOO_MANY);
    for (const f of list) { files.push(f); names.push((f as any).webkitRelativePath || f.name) }
  }
  const found: Found[] = [];
  const { accept, skipped } = bulkSelection();
  for (let i = 0; i < files.length; i++) {
    const f = files[i], name = names[i];
    if (/(^|\/)\./.test(name)) continue;
    if (/\.(?:zip|backup)$/i.test(name)) {
      try {
        if (f.size > 400 * MB) throw new Error(uiText('uiLiedjes.meerDan400MBPak'));
        const backup = /\.backup$/i.test(name);
        let db = false;
        const z = await unzip(new Uint8Array(await f.arrayBuffer()), (n,bytes) => {
          if (!backup) return accept(n,bytes);
          if (isDatabase(n)) db = true;
          return !/(^|\/)(?:help|preferences|media|settings)(?:\/|\.)/i.test(n) &&
            /\.(?:onsong|cho|chopro|chordpro|crd|pro|txt|text|csv|tsv|pdf|json|plist|setlist)$/i.test(n) && accept(n,bytes);
        });
        for (const e of z.entries) found.push({ ...e, backup });
        skipped.push(...z.skipped);
        if (db || !z.entries.length) skipped.push({name,why:backup ?
          uiText('uiLiedjes.onsongDatabaseEnMediaOvergeslagen') : uiText('uiLiedjes.geenLeesbareBestandenGevonden')});
      } catch (e) {
        if (e instanceof SelectionLimit) throw e;
        skipped.push({ name, why: (e as Error).message });
      }
    } else if (accept(name,f.size)) found.push({ name, data: new Uint8Array(await f.arrayBuffer()) });
    if (found.length + skipped.length > 2000) throw new Error(TOO_MANY);
  }
  return {found,skipped};
}

// ---------- the dialog ----------

let rows: Row[] = [], lists: SetRow[] = [], bandSongs: Target[] = [];
let reviewedBy = '';
function resetReview() {
  rows = []; lists = []; bandSongs = []; reviewedBy = '';
  for (const id of ['biProgress','biSets','biList','biSum']) $(id).replaceChildren();
  draw();
}
let busy = false;
let move: ReturnType<typeof formDialog> | undefined;

export function openBulkImport(drop?: DataTransfer | FileList) {
  if (!app.me || !full()) { toast(uiText('uiLiedjes.verhuizenNaarAkkoordIsVoor')); return }
  let d = document.getElementById('bulkImport') as HTMLDialogElement | null;
  if (!d) {
    move = formDialog('panel');
    d = move.dialog;
    d.id = 'bulkImport'; d.className = 'bulk';
    d.setAttribute('aria-labelledby', 'biTitle');
    d.innerHTML = `<div class="row"><h2 id="biTitle">${icon('upload')} ${uiText('songs.bulk')}</h2><span class="sp"></span><button data-b="x" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></div>
      <div id="biStart">
        <label class="bi-drop" id="biDrop">Sleep een map of een zip hierheen
          <span class="small">${uiText('uiLiedjes.bandhelperOnSongChordProTekstEn')}</span>
          <span class="row"><button type="button" data-b="files">${icon('file')} ${uiText('uiLiedjes.bestandenOfZipKiezen')}</button><button type="button" data-b="dir">${uiText('uiLiedjes.mapKiezen')}</button></span>
        </label>
        <input type="file" id="biFiles" multiple hidden accept=".zip,.cho,.chopro,.chordpro,.crd,.pro,.onsong,.txt,.pdf,.docx,.odt,.backup,.csv,.tsv,.setlist,.json,.plist">
        <input type="file" id="biDir" hidden webkitdirectory multiple>
        <details class="small"><summary>${uiText('uiLiedjes.exporterenUitBandHelperOfOnSong')}</summary>
          <p><b>${uiText('uiLiedjes.bandhelper')}</b> ${uiText('uiLiedjes.kiesExportOpDePagina')}</p>
          <p><b>${uiText('uiLiedjes.onsong')}</b> ${uiText('uiLiedjes.kiesEenBackupVoorDe')}</p>
          <p><b>${uiText('rail.setlijsten')}</b> Voeg een tabel met Set List, Title en eventueel Artist toe, of een bestand met één titel per regel, bijvoorbeeld Zaterdag.setlist.</p>
        </details>
      </div>
      <div id="biReview" hidden>
        <p id="biSum" role="status"></p>
        <div class="bi-list"><div id="biSets"></div><ul id="biList"></ul></div>
        <div class="row"><button data-b="again">${uiText('uiLiedjes.andereBestanden')}</button><span class="sp"></span><button class="pri" data-b="go" id="biGo"></button></div>
      </div>
      <div id="biProgress" role="status" class="small"></div>`;
    document.body.append(d);
    bind(d);
  }
  if (busy) return;
  resetReview();
  if (!d.open) move!.show({head:d.querySelector<HTMLElement>('.row')!,busy:()=>busy});
  if (drop) void take(drop);
}

function bind(d: HTMLDialogElement) {
  const q = <T extends HTMLElement = HTMLElement>(s: string) => d.querySelector<T>(s)!;
  d.addEventListener('click', e => {
    const t = e.target as HTMLElement, b = t.closest<HTMLElement>('[data-b]');
    if (busy) return;
    if (b?.dataset.b === 'x') return;
    if (b?.dataset.b === 'files') { e.preventDefault(); q<HTMLInputElement>('#biFiles').click() }
    if (b?.dataset.b === 'dir') { e.preventDefault(); q<HTMLInputElement>('#biDir').click() }
    if (b?.dataset.b === 'again') { resetReview() }
    if (b?.dataset.b === 'go') void run();
    const set = t.closest<HTMLElement>('[data-set-row]');
    if (set) {
      const row = lists[Number(set.dataset.setRow)];
      const a = t.closest<HTMLElement>('[data-r]')?.dataset.r;
      if (a === 'take' || a === 'skip') row.take = a === 'take';
      if (a === 'pre') row.open = !row.open;
      if (a) draw();
      return;
    }
    const r = t.closest<HTMLElement>('[data-i]'), i = r ? +r.dataset.i! : -1;
    if (i < 0) return;
    const a = t.closest<HTMLElement>('[data-r]')?.dataset.r;
    if (a === 'take' || a === 'skip') { rows[i].take = a === 'take'; draw() }
    if (a === 'pre') { rows[i].open = !rows[i].open; draw() }
  });
  for (const id of ['#biFiles', '#biDir']) q<HTMLInputElement>(id).addEventListener('change', e => {
    const inp = e.target as HTMLInputElement;
    if (inp.files?.length) void take(inp.files);
    inp.value = '';
  });
  const drop = q('#biDrop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over') });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer) void take(e.dataTransfer) });
  d.addEventListener('close', () => { if (!busy && !d.open) resetReview() });
  d.addEventListener('cancel', e => { if (busy) e.preventDefault() });
}

// Only XML property lists, with a small type whitelist. Preferences and
// binary blobs are never interpreted as song texts.
function plist(source: string): unknown {
  if (/<!ENTITY/i.test(source)) throw new Error(uiText('uiLiedjes.plistOnleesbaar'));
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  function value(el: Element, depth: number): unknown {
    if (depth > 12) throw new Error(uiText('uiLiedjes.plistTeDiep'));
    if (el.tagName === 'string') return el.textContent;
    const children = [...el.children];
    if (el.tagName === 'array') return children.map(x => value(x,depth+1));
    if (el.tagName === 'dict') {
      const o: Record<string,unknown> = Object.create(null);
      for (let i=0;i+1<children.length;i+=2) if (children[i].tagName === 'key') o[children[i].textContent!] = value(children[i+1],depth+1);
      return o;
    }
  }
  const el = doc.querySelector('plist > *');
  if (!el) throw new Error(uiText('uiLiedjes.alleenLeesbareXMLPlistsMet'));
  return value(el,0);
}

/** The text of a .docx or .odt (M48); throws a reason for the row. */
async function docText(name: string, data: Uint8Array): Promise<string> {
  const want = docEntry(name)!;
  const z = await unzip(data, n => n === want).catch(() => null);
  const e = z?.entries.find(x => x.name === want);
  if (!e) throw new Error(uiText('bulkimport.docUnreadable'));
  const xml = new TextDecoder().decode(e.data);
  const t = /\.odt$/i.test(name) ? odtText(xml) : docxText(xml);
  if (!t.trim()) throw new Error(uiText('bulkimport.docEmpty'));
  return t;
}

/** A PDF's text layer as lines, or '' for a scan or a file the reader cannot open. */
async function pdfLayer(data: Uint8Array): Promise<string> {
  try {
    const doc = openPdf(data);
    const pages = [];
    for (let i = 0; i < Math.min(doc.pages.length, 30); i++) pages.push(await pageText(doc, i));
    const t = pdfText(pages);
    return hasTextLayer(t) ? t : '';
  } catch { return '' }
}

async function take(src: DataTransfer | FileList) {
  if (busy) return;
  busy = true;
  const prog = $('biProgress');
  prog.textContent = 'Bestanden lezen…';
  reviewedBy = owner();
  try {
    const [{ found, skipped }, existing, sets] = await Promise.all([gather(src),
      api<(Ref & {id:number})[]>('GET', '/api/songs'), api<{name:string}[]>('GET','/api/setlists')]);
    if (!existing.ok || !sets.ok || reviewedBy !== owner()) throw new Error(uiText('uiLiedjes.deBandKonNietWorden'));
    await review(found, skipped, existing.j, sets.j);
    prog.textContent = rows.length || lists.length ? '' : uiText('uiLiedjes.geenBestandenGevonden');
  } catch(e) { prog.textContent = (e as Error).message }
  finally { busy = false; draw() }
}

async function review(found: Found[], skipped: {name:string; why:string}[], songs: (Ref & {id:number})[], existing: {name:string}[]) {
  const next: Row[] = [], sets: List[] = [];
  for (const f of found) {
    if (sets.length > MAX_FILES || skipped.length > 2000 || sets.reduce((n,s)=>n+s.items.length,0)>5000) throw new Error(uiText('uiLiedjes.teVeelSetlijstenOfOvergeslagen'));
    if (next.length > MAX_FILES) throw new Error(uiText('uiLiedjes.meerDan1000LiedjesKies'));
    if (/\.(csv|tsv|txt|text|json|plist|setlist)$/i.test(f.name)) {
      try {
        const name = f.name, raw = text(f.data);
        if (raw.includes('\0')) throw new Error(uiText('uiLiedjes.geenLeesbaarTekstbestand'));
        if (/\.(json|plist)$/i.test(name)) {
          const data = /\.json$/i.test(name) ? JSON.parse(raw) : plist(raw);
          const parsed = readSets(name,data);
          if (!parsed.length) throw new Error(uiText('uiLiedjes.geenLeesbareSetlijstGevonden'));
          sets.push(...parsed);
          continue;
        }
        const data = /\.setlist$/i.test(name) ? null : readTable(name,raw);
        if (data) {
          for (const song of data.songs) next.push({ name, song, kind:'text', table:true, verify:verifyBackup(name,f.backup), verdict:'nieuw', take:false, open:false });
          sets.push(...data.lists);
          for (const why of data.errors) skipped.push({name,why});
          continue;
        }
        const list = textSet(name,raw);
        if (list) { sets.push(list); continue }
      } catch(e) { skipped.push({name:f.name, why:(e as Error).message}); continue }
    }
    const { kind, why } = kindOf(f.name);
    const r: Row = { name: f.name, kind, why, verdict: 'overslaan', take: false, open: false };
    if (kind === 'pdf') {
      if (String.fromCharCode(...f.data.subarray(0, 5)) !== '%PDF-') { r.kind = 'skip'; r.why = uiText('uiLiedjes.geenGeldigePDF') }
      else {
        // A PDF with a text layer gives the band its text; a scan stays a PDF to retype (or to read on Podium, M29).
        const t = await pdfLayer(f.data);
        if (t) { r.song = readDocument(f.name, t, 'PDF'); r.file = f.data; r.read = true }
        else { r.song = pdfSong(f.name); r.pdf = f.data }
      }
    } else if (kind === 'doc') {
      try {
        const t = await docText(f.name, f.data);
        r.song = readDocument(f.name, t, docFormat(f.name)); r.file = f.data; r.read = true;
      } catch (e) { r.kind = 'skip'; r.why = (e as Error).message }
    } else if (kind !== 'skip') {
      try { r.song = readBulk(f.name.split('/').pop()!, text(f.data)) } catch (e) { r.kind = 'skip'; r.why = (e as Error).message }
    }
    // A backup may contain personal notes and unrelated documents. Plain
    // text and PDFs inside one always require explicit per-file consent.
    r.verify = r.song && verifyBackup(f.name,f.backup);
    next.push(r);
  }
  if (next.length > MAX_FILES || sets.length > MAX_FILES || skipped.length > 2000 || sets.reduce((n,s)=>n+s.items.length,0)>5000) throw new Error(uiText('uiLiedjes.teVeelLiedjesOfSetlijsten'));
  for (const s of skipped) next.push({ name: s.name, kind: 'skip', why: s.why, verdict: 'overslaan', take: false, open: false });
  const v = verdicts(next.map(r => r.song ? r.song.title : null), songs.map(s => s.title));
  const existingSong = referenceResolver(songs);
  next.forEach((r, i) => {
    r.verdict = v[i]; r.take = v[i] === 'nieuw' && !r.verify;
    if (v[i] === 'dubbel') { const s = existingSong({title:r.song!.title}); if (s) r.dup = s }
  });
  rows = next.sort((a, b) => +(a.kind === 'skip') - +(b.kind === 'skip') || a.name.localeCompare(b.name, 'nl'));
  bandSongs = songs;
  const names = new Set(existing.map(s=>titleKey(s.name)));
  lists = sets.map(s=>{
    const duplicate = names.has(titleKey(s.name));
    names.add(titleKey(s.name));
    return {...s, duplicate, take: !duplicate, open:false};
  });
}

function choices() {
  const find = referenceResolver<Target>([...bandSongs, ...rows.flatMap(row =>
    row.song && row.take ? [{title:row.song.title,artist:row.song.artist,row}] : [])]);
  return (list: List) => list.items.map(find);
}

function drawSets(resolve: ReturnType<typeof choices>) {
  let total = 0;
  $('biSets').innerHTML = lists.map((s,i)=>{
    const targets = resolve(s), missing = targets.filter(t=>!t).length;
    const existing = targets.filter(t=>t?.id).length;
    const blocked = missing || s.items.length>200;
    if (s.take && !blocked && !s.done) total++;
    const desc = s.items.length>200 ? uiText('uiLiedjes.maximaal200NummersPerSetlijst') : missing ? `${missing} ${uiText('uiLiedjes.nietEenduidigGekoppeldBekijkDe')}` :
      `${existing} ${uiText('uiLiedjes.uitDeBand')} ${targets.length-existing} ${uiText('uiLiedjes.uitDezeImport')}`;
    const details = s.open ? `<ol class="bi-order">${s.items.map((r,j)=>`<li>${esc(r.title || uiText('uiLiedjes.geenTitel'))}${r.artist ? ' · '+esc(r.artist) : ''} <span>${!targets[j] ? uiText('uiLiedjes.geenUniekeMatch') : targets[j]?.id ? uiText('uiLiedjes.uitDeBand2') : uiText('uiLiedjes.nieuweImport')}</span></li>`).join('')}</ol>` : '';
    const controls = s.done ? (s.done === 'ok' ? 'Geïmporteerd' : uiText('uiLiedjes.mislukt')) : blocked ? 'Overgeslagen' :
      `<span class="seg" role="group" aria-label="${uiAttribute('uiLiedjes.setlijstImporterenOfOverslaan')}"><button class="${s.take?'on':''}" data-r="take" aria-pressed="${s.take}">${uiText('songs.import')}</button><button class="${!s.take?'on':''}" data-r="skip" aria-pressed="${!s.take}">${uiText('tour.skip')}</button></span>`;
    return `<section class="bi-row" data-set-row="${i}"><div class="bi-main"><span class="bi-badge ${blocked || s.duplicate ? 'dup':'new'}">${s.duplicate?uiText('uiLiedjes.mogelijkDubbel'):uiText('agenda.setlist')}</span><b>${esc(s.name)}</b><div class="small">${desc}</div></div>
      <div class="bi-ctl">${controls}<button class="sm" data-r="pre" aria-expanded="${s.open}">${uiText('uiLiedjes.volgorde')}${s.items.length})</button></div>${details}</section>`;
  }).join('');
  return total;
}

const FORMAT: Record<BulkKind, string> = uiTable(() => ({ chordpro: 'ChordPro', onsong: 'OnSong', text: uiText('songs.textTab'), pdf: 'PDF', doc: uiText('bulkimport.docKind'), skip: uiText('bulkimport.skippedKind') }));

function draw() {
  const d = document.getElementById('bulkImport');
  if (!d) return;
  const review = rows.length > 0 || lists.length > 0;
  (d.querySelector('#biStart') as HTMLElement).hidden = review;
  (d.querySelector('#biReview') as HTMLElement).hidden = !review;
  if (!review) return;
  const setCount = drawSets(choices());
  const count = (k: BulkKind) => rows.filter(r => r.kind === k).length;
  const kinds = (['chordpro', 'onsong', 'text', 'doc', 'pdf'] as BulkKind[]).filter(k => count(k)).map(k => `${count(k)} ${FORMAT[k]}`);
  const dups = rows.filter(r => r.verdict === 'dubbel').length, skip = count('skip');
  $('biSum').innerHTML = `<b>${rows.length} bestand${rows.length === 1 ? '' : 'en'} gevonden</b>: ${kinds.join(', ') || uiText('uiLiedjes.geenLiedjes')}${skip ? `, ${skip} overgeslagen` : ''}.` +
    (dups ? ` ${dups} ${uiText('uiLiedjes.mogelijkDubbelZelfdeTitelDie')}` : '');
  if (lists.length) $('biSum').textContent = `${rows.filter(r=>r.song).length} ${uiText('uiLiedjes.liedjes')} ${tn('bulkimport.setlists', lists.length)}${dups?' · '+tn('bulkimport.maybeDupes', dups):''}${skip?' · '+tn('bulkimport.skipped', skip):''}`;
  $('biList').innerHTML = rows.map((r, i) => {
    const badge = r.kind === 'skip' ? `<span class="bi-badge skip">${uiText('uiLiedjes.overgeslagen')}</span>` : r.verdict === 'dubbel' ? `<span class="bi-badge dup">${uiText('uiLiedjes.mogelijkDubbel')}</span>` : `<span class="bi-badge new">${uiText('uiLiedjes.nieuw2')}</span>`;
    const sub = r.kind === 'skip' ? esc(r.why ?? '') : [r.table ? 'Tabel' : r.kind === 'doc' ? r.song?.format : FORMAT[r.kind], r.verify && uiText('uiLiedjes.controleerDitBestandVoorJe'), r.song?.key && 'toonsoort ' + r.song.key, r.song?.sections.length ? `${r.song.sections.length} sectie${r.song.sections.length===1?'':'s'}` : '',
      r.read ? uiText('bulkimport.textRead') : r.kind === 'pdf' ? uiText('uiLiedjes.pdfWordtBijlageTekstOvertypen') : ''].filter(Boolean).map(x => esc(x)).join(' · ');
    const dup = r.dup ? ` ${uiText('uiLiedjes.zelfdeTitelAls')} <a href="/liedjes/${r.dup.id}" target="_blank" rel="noopener">${esc(r.dup.title)}</a>` : '';
    const ctl = r.kind === 'skip' || r.done ? '' : `<span class="seg" role="group" aria-label="${uiAttribute('uiLiedjes.importerenOfOverslaan')}"><button class="${r.take ? 'on' : ''}" data-r="take" aria-pressed="${r.take}">${uiText('songs.import')}</button><button class="${r.take ? '' : 'on'}" data-r="skip" aria-pressed="${!r.take}">${uiText('tour.skip')}</button></span>`;
    const done = r.done === 'ok' ? `<span class="bi-badge new">${icon('check')} Geïmporteerd</span>` : r.done === 'fail' ? `<span class="bi-badge skip">${uiText('uiLiedjes.mislukt')}</span>` : '';
    return `<li class="bi-row" data-i="${i}" data-verdict="${r.kind === 'skip' ? 'overslaan' : r.verdict}">
      <div class="bi-main">${badge}<b class="bi-t">${esc(r.song?.title ?? r.name.split('/').pop())}</b>${r.song?.artist ? ` <span class="small">${esc(r.song.artist)}</span>` : ''}
        <div class="small">${sub}${dup} · <span class="bi-file">${esc(r.name)}</span></div></div>
      <div class="bi-ctl">${done}${ctl}${r.song ? `<button class="sm" data-r="pre" aria-expanded="${r.open}">${uiText('uiLiedjes.voorbeeld')}</button>` : ''}</div>
      ${r.open && r.song ? `<pre class="bi-pre">${esc(r.song.body)}</pre>` : ''}</li>`;
  }).join('');
  const n = rows.filter(r => r.take && !r.done && r.song).length;
  const go = $<HTMLButtonElement>('biGo');
  const songPart = n ? tn('bulkimport.songs', n) : '', listPart = setCount ? tn('bulkimport.setlists', setCount) : '';
  const selection = songPart && listPart ? uiText('bulkimport.songsAndSetlists', { songs: songPart, lists: listPart }) : songPart || listPart;
  go.textContent = selection ? uiText('bulkimport.importSelection', { selection }) : uiText('uiLiedjes.nietsGekozen');
  go.disabled = !selection || busy;
}

async function upload(song: number, name: string, data: Uint8Array) {
  const r = await fetch(`/api/songs/${song}/files?name=${encodeURIComponent(name)}`, { method: 'POST', credentials: 'same-origin',
    headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': owner(), 'Content-Type': 'application/octet-stream' }, body: data as BodyInit }).catch(()=>null);
  return !!r?.ok;
}

async function run() {
  if (busy) return;
  if (!app.me || !full() || reviewedBy !== owner()) { toast(uiText('uiLiedjes.openDeBestandenOpnieuwIn')); return }
  busy = true; draw();
  const resolve = choices();
  const wanted = lists.filter(s=>s.take && !s.done && s.items.length<=200 && resolve(s).every(Boolean));
  const todo = rows.filter(r => r.take && !r.done && r.song);
  let ok = 0;
  for (const [k, r] of todo.entries()) {
    if (owner() !== reviewedBy) break;
    $('biProgress').textContent = `${uiText('songs.import')} ${k + 1} ${uiText('uiAgenda.van')} ${todo.length}: ${r.song!.title}`;
    const c = await api<{ id: number }>('POST', '/api/songs', { body: r.song!.body });
    const kept = r.pdf ?? r.file; // the original stays on the song as its attachment
    r.done = c.ok && (!kept || await upload(c.j.id, r.name.split('/').pop()!, kept)) ? 'ok' : 'fail';
    if (r.done === 'ok') { ok++; r.id = c.j.id }
  }
  let sets = 0;
  for (const list of wanted) {
    if (owner() !== reviewedBy) break;
    const ids = resolve(list).map(t=>t?.id ?? t?.row?.id);
    const saved = ids.every(Boolean) && (await api('POST','/api/setlists',{name:list.name,items:ids.map(song=>({song}))})).ok;
    list.done = saved ? 'ok' : 'fail';
    if (saved) sets++;
  }
  busy = false;
  $('biProgress').textContent = `${uiText('bulkimport.progress', { ok, total: todo.length })}${wanted.length ? ' '+uiText('bulkimport.setlistProgress', { done: sets, total: wanted.length }) : ''}${todo.length - ok ? ` ${uiText('uiLiedjes.probeerDeMislukteLaterOpnieuw')}` : ''}`;
  draw();
  if (ok) { toast(tn('bulkimport.moved', ok), 5000, 'nod'); mascot('sing', 2000) }
  window.dispatchEvent(new Event('akkoord:songs'));
}

// ---------- files on a song: the PDF chip and overtypen ----------

interface FileInfo { id: number; name: string; size: number; rev?: number; mime?: string }
/** A Word or OpenDocument original kept from an import (M48): only a download, never a reading view. */
const isOriginal = (f: FileInfo) => !!f.mime && f.mime !== 'application/pdf';
let host: { body: () => string; set: (b: string) => boolean; title: () => string } | null = null;
let shown: number | null = null;

export function initSongFiles(h: typeof host) { host = h }

/**
 * The open song's PDFs as chips next to its links (none for a local song).
 * A chip opens its menu (M29): read it on Podium (the member's own choice),
 * open it in the browser's viewer, retype it, replace it, remove it.
 */
export async function showSongFiles(id: number | null) {
  shown = id;
  const el = document.getElementById('sFiles');
  if (!el) return;
  if (!id || !app.me || !full()) { el.innerHTML = ''; return }
  const [r] = await Promise.all([api<FileInfo[]>('GET', `/api/songs/${id}/files`, undefined, true), loadReadings()]);
  if (shown !== id) return;
  const mine = readingOf(id)?.file;
  el.innerHTML = r.ok ? r.j.map(f => `<button class="sm lnk" data-file="${f.id}" aria-haspopup="menu" data-tip="${uiAttribute(isOriginal(f) ? 'bulkimport.originalTip' : mine === f.id ? 'pdfRead.chipOn' : 'pdfRead.chipTip')}">${icon('file')} ${esc(f.name)}${mine === f.id ? ` <span class="pdf-mine">${esc(uiText('pdfRead.marker'))}</span>` : ''}${isOriginal(f) ? ` <span class="pdf-mine">${esc(uiText('bulkimport.original'))}</span>` : ''}</button>`).join(' ') : '';
  el.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-file]');
    const f = b && r.j.find(x => x.id === +b.dataset.file!);
    if (f) fileMenu(id, f, b);
  };
}
addEventListener('akkoord-readings', () => { if (shown) void showSongFiles(shown) });

function fileMenu(song: number, f: FileInfo, at: HTMLElement) {
  const on = readingOf(song)?.file === f.id;
  const remove = { label: uiText('uiLiedjes.bijlageVerwijderen'), icon: 'x', danger: true, sub: [
    { label: uiText('setlist.really'), icon: 'x', danger: true, run: async () => {
      const r = await api('DELETE', `/api/songs/${song}/files/${f.id}`);
      if (r.ok) { forgetFile(song, f.id); toast(uiText('uiLiedjes.bijlageVerwijderd')); void showSongFiles(song) } else toast(uiText('uiLiedjes.verwijderenLukteNiet'), 4000, 'shake');
    } }] };
  if (isOriginal(f)) {
    openMenu([{ label: uiText('account.download'), icon: 'download', run: () => { location.assign(bp(`/api/songs/${song}/files/${f.id}`)) } }, remove], { anchor: at }, f.name);
    return;
  }
  openMenu([
    { label: uiText('pdfRead.read'), lead: icon('eye'), on, hint: uiText('pdfRead.readHint'), run: async () => {
      const ok = await setReading(song, on ? 0 : f.id, f);
      toast(uiText(ok ? (on ? 'pdfRead.off' : 'pdfRead.on') : 'pdfRead.failed'), 4000, ok ? 'nod' : 'shake');
    } },
    { label: uiText('copy.separatePDF'), icon: 'newtab', run: () => { open(bp(`/api/songs/${song}/files/${f.id}`), '_blank', 'noopener') } },
    { label: uiText('pdfRead.retype'), icon: 'pencil', run: () => openOvertypen(song, f) },
    { label: uiText('pdfRead.replace'), icon: 'upload', hint: uiText('pdfRead.replaceHint'), run: () => pickPdf(song, f) },
    remove,
  ], { anchor: at }, f.name);
}

/** PDF toevoegen (Bronnen) or Vervangen (a chip): pick a file, send it. */
export function pickPdf(song: number, f?: FileInfo) {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'application/pdf,.pdf';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 25 << 20) { toast(uiText('pdfRead.tooBig'), 5000, 'shake'); return }
    const data = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...data.subarray(0, 5)) !== '%PDF-') { toast(uiText('pdfRead.onlyPdf'), 5000, 'shake'); return }
    const r = await sendPdf(song, data, file.name, f?.id);
    if (!r.ok) { toast(uiText(r.status === 409 || r.status === 400 ? 'pdfRead.limit' : 'pdfRead.failed'), 5000, 'shake'); return }
    if (f) forgetFile(song, f.id, r.j?.rev);
    toast(uiText(f ? 'pdfRead.replaced' : 'pdfRead.added'), 4000, 'nod');
    void showSongFiles(song);
  };
  input.click();
}

/** The PDF beside a text box with the song's text; Bewaren writes it back as a new revision. */
export function openOvertypen(song: number, f: FileInfo) {
  if (!host) return;
  document.getElementById('pdfSplit')?.remove();
  const { dialog: d, show: showForm } = formDialog('panel');
  d.id = 'pdfSplit'; d.className = 'pdfsplit';
  d.setAttribute('aria-label', uiText('bulkimport.retypeLabel'));
  d.innerHTML = `<div class="row"><h2>${icon('file')} ${esc(uiText('bulkimport.retypeTitle', { title: host.title() || f.name }))}</h2><span class="sp"></span>
      <a class="btn sm" href="${esc(bp(`/api/songs/${song}/files/${f.id}`))}" target="_blank" rel="noopener">${uiText('copy.separatePDF')}</a>
      <button data-o="del" class="sm">${uiText('uiLiedjes.bijlageVerwijderen')}</button><button data-o="x" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></div>
    <div class="ps-panes">
      <iframe id="psPdf" title="${esc(f.name)}" src="${esc(bp(`/api/songs/${song}/files/${f.id}`))}"></iframe>
      <div class="ps-ed"><label class="small" for="psText">${uiText('uiLiedjes.akkoordenBovenDeRegelsSecties')}</label>
        <textarea id="psText" spellcheck="false" wrap="off"></textarea>
        <div class="row"><span class="small" id="psState"></span><span class="sp"></span><button class="pri" data-o="save">${uiText('firstcard.save')}</button></div></div>
    </div>`;
  document.body.append(d);
  const ta = d.querySelector<HTMLTextAreaElement>('#psText')!;
  ta.value = host.body();
  let base = ta.value;
  const save = () => {
    if (ta.value === base) return true;
    if (!host!.set(ta.value)) { toast(uiText('uiLiedjes.bewarenLukteNietOpenHet'), 4000, 'shake'); return false }
    base = ta.value; d.querySelector('#psState')!.textContent = uiText('firstsub.saved');
    return true;
  };
  d.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-o]');
    if (b?.dataset.o === 'save') { if (save()) toast(uiText('uiLiedjes.bewaardAlsNieuweVersie'), 2500, 'nod') }
    if (b?.dataset.o === 'x') return;
    if (b?.dataset.o === 'del') {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = uiText('setlist.really'); return }
      const r = await api('DELETE', `/api/songs/${song}/files/${f.id}`);
      if (r.ok) { d.close(); toast(uiText('uiLiedjes.bijlageVerwijderd')); void showSongFiles(song) } else toast(uiText('uiLiedjes.verwijderenLukteNiet'));
    }
  });
  d.addEventListener('close', () => d.remove());
  showForm({head:d.querySelector<HTMLElement>('.row')!,onDismiss:()=>{save();d.close()}});
  ta.focus();
}
