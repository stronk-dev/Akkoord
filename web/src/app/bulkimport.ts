// Verhuizen naar Akkoord (bulk import, docs/UX.md §4a2): drop a folder or a
// zip (read in the browser, zip.ts) of ChordPro, OnSong, plain text and PDFs.
// A review list marks each file nieuw / mogelijk dubbel (title match) /
// overgeslagen, with a preview; one button imports the chosen ones, each song
// saved as its first revision. A PDF becomes a song with the PDF attached and
// an "overtypen" view: the PDF beside a text box, written back into the song.
// Everything is parsed on this device; only the chosen songs go to the band.

import { $, esc, api, app, bp, clientId, owner, toast, full, mascot } from './core.ts';
import { icon } from './icons.ts';
import { unzip } from './zip.ts';
import { kindOf, readBulk, pdfSong, verdicts, titleKey, type BulkKind, type BulkSong, type Verdict } from '../song/bulk.ts';

interface Row {
  name: string; kind: BulkKind; why?: string;
  song?: BulkSong; pdf?: Uint8Array;
  verdict: Verdict; take: boolean; dup?: { id: number; title: string };
  open: boolean; done?: 'ok' | 'fail';
}
interface Found { name: string; data: Uint8Array }

const MAX_FILES = 1000;

/** Read a text file: UTF-8, else Windows-1252 (old OnSong and Word exports). */
function text(b: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('windows-1252').decode(b) }
}

// ---------- gathering files ----------

async function entryFiles(entry: any, path: string, out: File[], names: string[]) {
  if (out.length >= MAX_FILES) return;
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
    for (const f of list) { files.push(f); names.push((f as any).webkitRelativePath || f.name) }
  }
  const found: Found[] = [], skipped: { name: string; why: string }[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i], name = names[i];
    if (/(^|\/)\./.test(name)) continue;
    if (/\.zip$/i.test(name)) {
      try {
        const z = await unzip(new Uint8Array(await f.arrayBuffer()));
        for (const e of z.entries) found.push({ name: e.name, data: e.data });
        skipped.push(...z.skipped);
      } catch (e) { skipped.push({ name, why: (e as Error).message }) }
    } else if (f.size > 25 * 1024 * 1024) skipped.push({ name, why: 'groter dan 25 MB' });
    else found.push({ name, data: new Uint8Array(await f.arrayBuffer()) });
  }
  return { found: found.slice(0, MAX_FILES), skipped };
}

// ---------- the dialog ----------

let rows: Row[] = [];
let busy = false;

export function openBulkImport(drop?: DataTransfer | FileList) {
  if (!app.me || !full()) { toast('Verhuizen naar Akkoord is voor bandleden: meld je eerst aan.'); return }
  let d = document.getElementById('bulkImport') as HTMLDialogElement | null;
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'bulkImport'; d.className = 'bulk';
    d.setAttribute('aria-labelledby', 'biTitle');
    d.innerHTML = `<div class="row"><h2 id="biTitle">${icon('upload')} Verhuizen naar Akkoord</h2><span class="sp"></span><button data-b="x" aria-label="Sluiten">${icon('x')}</button></div>
      <div id="biStart">
        <label class="bi-drop" id="biDrop">Sleep een map of een zip hierheen
          <span class="small">ChordPro (.cho, .chopro, .crd), OnSong (.onsong), tekst met akkoorden boven de regels (.txt) en PDF’s. Alles wordt eerst op dit apparaat gelezen; jij kiest wat de band in gaat.</span>
          <span class="row"><button type="button" data-b="files">${icon('file')} Bestanden of zip kiezen</button><button type="button" data-b="dir">Map kiezen</button></span>
        </label>
        <input type="file" id="biFiles" multiple hidden accept=".zip,.cho,.chopro,.chordpro,.crd,.pro,.onsong,.txt,.pdf">
        <input type="file" id="biDir" hidden webkitdirectory multiple>
        <p class="small">Een OnSong-back-up (.backup) kan niet: exporteer in OnSong de liedjes als .onsong of ChordPro (of zip die).</p>
      </div>
      <div id="biReview" hidden>
        <p id="biSum" role="status"></p>
        <ul id="biList" class="bi-list"></ul>
        <div class="row"><button data-b="again">Andere bestanden</button><span class="sp"></span><button class="pri" data-b="go" id="biGo"></button></div>
      </div>
      <div id="biProgress" role="status" class="small"></div>`;
    document.body.append(d);
    bind(d);
  }
  rows = []; draw();
  if (!d.open) d.showModal();
  if (drop) void take(drop);
}

function bind(d: HTMLDialogElement) {
  const q = <T extends HTMLElement = HTMLElement>(s: string) => d.querySelector<T>(s)!;
  d.addEventListener('click', e => {
    const t = e.target as HTMLElement, b = t.closest<HTMLElement>('[data-b]');
    if (b?.dataset.b === 'x') { if (!busy) d.close(); return }
    if (b?.dataset.b === 'files') { e.preventDefault(); q<HTMLInputElement>('#biFiles').click() }
    if (b?.dataset.b === 'dir') { e.preventDefault(); q<HTMLInputElement>('#biDir').click() }
    if (b?.dataset.b === 'again') { rows = []; draw() }
    if (b?.dataset.b === 'go') void run();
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
  d.addEventListener('cancel', e => { if (busy) e.preventDefault() });
}

async function take(src: DataTransfer | FileList) {
  const prog = $('biProgress');
  prog.textContent = 'Bestanden lezen…';
  const [{ found, skipped }, existing] = await Promise.all([gather(src), api<{ id: number; title: string }[]>('GET', '/api/songs')]);
  const songs = existing.ok ? existing.j : [];
  const next: Row[] = [];
  for (const f of found) {
    const { kind, why } = kindOf(f.name);
    const r: Row = { name: f.name, kind, why, verdict: 'overslaan', take: false, open: false };
    if (kind === 'pdf') {
      if (String.fromCharCode(...f.data.subarray(0, 5)) !== '%PDF-') { r.kind = 'skip'; r.why = 'geen geldige PDF' }
      else { r.song = pdfSong(f.name); r.pdf = f.data }
    } else if (kind !== 'skip') {
      try { r.song = readBulk(f.name.split('/').pop()!, text(f.data)) } catch (e) { r.kind = 'skip'; r.why = (e as Error).message }
    }
    next.push(r);
  }
  for (const s of skipped) next.push({ name: s.name, kind: 'skip', why: s.why, verdict: 'overslaan', take: false, open: false });
  const v = verdicts(next.map(r => r.song ? r.song.title : null), songs.map(s => s.title));
  const byKey = new Map(songs.map(s => [titleKey(s.title), s] as const));
  next.forEach((r, i) => {
    r.verdict = v[i]; r.take = v[i] === 'nieuw';
    if (v[i] === 'dubbel') { const s = byKey.get(titleKey(r.song!.title)); if (s) r.dup = s }
  });
  rows = next.sort((a, b) => +(a.kind === 'skip') - +(b.kind === 'skip') || a.name.localeCompare(b.name, 'nl'));
  prog.textContent = '';
  draw();
}

const FORMAT: Record<BulkKind, string> = { chordpro: 'ChordPro', onsong: 'OnSong', text: 'Tekst', pdf: 'PDF', skip: 'overgeslagen' };

function draw() {
  const d = document.getElementById('bulkImport');
  if (!d) return;
  const review = rows.length > 0;
  (d.querySelector('#biStart') as HTMLElement).hidden = review;
  (d.querySelector('#biReview') as HTMLElement).hidden = !review;
  if (!review) return;
  const count = (k: BulkKind) => rows.filter(r => r.kind === k).length;
  const kinds = (['chordpro', 'onsong', 'text', 'pdf'] as BulkKind[]).filter(k => count(k)).map(k => `${count(k)} ${FORMAT[k]}`);
  const dups = rows.filter(r => r.verdict === 'dubbel').length, skip = count('skip');
  $('biSum').innerHTML = `<b>${rows.length} bestand${rows.length === 1 ? '' : 'en'} gevonden</b>: ${kinds.join(', ') || 'geen liedjes'}${skip ? `, ${skip} overgeslagen` : ''}.` +
    (dups ? ` ${dups} mogelijk dubbel (zelfde titel): die staan op overslaan, zet ze aan als het toch een ander liedje is.` : '');
  $('biList').innerHTML = rows.map((r, i) => {
    const badge = r.kind === 'skip' ? `<span class="bi-badge skip">Overgeslagen</span>` : r.verdict === 'dubbel' ? `<span class="bi-badge dup">Mogelijk dubbel</span>` : `<span class="bi-badge new">Nieuw</span>`;
    const sub = r.kind === 'skip' ? esc(r.why ?? '') : [FORMAT[r.kind], r.song?.key && 'toonsoort ' + r.song.key, r.song?.sections.length ? `${r.song.sections.length} secties` : '',
      r.kind === 'pdf' ? 'PDF wordt bijlage, tekst overtypen' : ''].filter(Boolean).map(x => esc(x)).join(' · ');
    const dup = r.dup ? ` · zelfde titel als <a href="/liedjes/${r.dup.id}" target="_blank" rel="noopener">${esc(r.dup.title)}</a>` : '';
    const ctl = r.kind === 'skip' || r.done ? '' : `<span class="seg" role="group" aria-label="Importeren of overslaan"><button class="${r.take ? 'on' : ''}" data-r="take" aria-pressed="${r.take}">Importeren</button><button class="${r.take ? '' : 'on'}" data-r="skip" aria-pressed="${!r.take}">Overslaan</button></span>`;
    const done = r.done === 'ok' ? `<span class="bi-badge new">${icon('check')} Geïmporteerd</span>` : r.done === 'fail' ? `<span class="bi-badge skip">Mislukt</span>` : '';
    return `<li class="bi-row" data-i="${i}" data-verdict="${r.kind === 'skip' ? 'overslaan' : r.verdict}">
      <div class="bi-main">${badge}<b class="bi-t">${esc(r.song?.title ?? r.name.split('/').pop())}</b>${r.song?.artist ? ` <span class="small">${esc(r.song.artist)}</span>` : ''}
        <div class="small">${sub}${dup} · <span class="bi-file">${esc(r.name)}</span></div></div>
      <div class="bi-ctl">${done}${ctl}${r.song ? `<button class="sm" data-r="pre" aria-expanded="${r.open}">Voorbeeld</button>` : ''}</div>
      ${r.open && r.song ? `<pre class="bi-pre">${esc(r.song.body)}</pre>` : ''}</li>`;
  }).join('');
  const n = rows.filter(r => r.take && !r.done && r.song).length;
  const go = $<HTMLButtonElement>('biGo');
  go.textContent = n ? `${n} liedje${n === 1 ? '' : 's'} importeren` : 'Niets gekozen';
  go.disabled = !n || busy;
}

async function upload(song: number, name: string, data: Uint8Array) {
  const r = await fetch(`/api/songs/${song}/files?name=${encodeURIComponent(name)}`, { method: 'POST', credentials: 'same-origin',
    headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': owner(), 'Content-Type': 'application/pdf' }, body: data as BodyInit });
  return r.ok;
}

async function run() {
  if (busy) return;
  busy = true; draw();
  const todo = rows.filter(r => r.take && !r.done && r.song);
  let ok = 0;
  for (const [k, r] of todo.entries()) {
    $('biProgress').textContent = `Importeren ${k + 1} van ${todo.length}: ${r.song!.title}`;
    const c = await api<{ id: number }>('POST', '/api/songs', { body: r.song!.body });
    r.done = c.ok && (!r.pdf || await upload(c.j.id, r.name.split('/').pop()!, r.pdf)) ? 'ok' : 'fail';
    if (r.done === 'ok') ok++;
    draw();
  }
  busy = false;
  $('biProgress').textContent = `${ok} van ${todo.length} geïmporteerd.${todo.length - ok ? ' Probeer de mislukte later opnieuw.' : ''}`;
  draw();
  if (ok) { toast(`${ok} liedje${ok === 1 ? '' : 's'} verhuisd naar Akkoord.`, 5000, 'nod'); mascot('sing', 2000) }
  window.dispatchEvent(new Event('akkoord:songs'));
}

// ---------- files on a song: the PDF chip and overtypen ----------

interface FileInfo { id: number; name: string; size: number }
let host: { body: () => string; set: (b: string) => boolean; title: () => string } | null = null;
let shown: number | null = null;

export function initSongFiles(h: typeof host) { host = h }

/** The open song's files as chips next to its links (none for a local song). */
export async function showSongFiles(id: number | null) {
  shown = id;
  const el = document.getElementById('sFiles');
  if (!el) return;
  if (!id || !app.me || !full()) { el.innerHTML = ''; return }
  const r = await api<FileInfo[]>('GET', `/api/songs/${id}/files`, undefined, true);
  if (shown !== id) return;
  el.innerHTML = r.ok ? r.j.map(f => `<button class="sm lnk" data-file="${f.id}" data-tip="De PDF naast een tekstvak: typ het liedje over">${icon('file')} ${esc(f.name)}</button>`).join(' ') : '';
  el.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-file]');
    const f = b && r.j.find(x => x.id === +b.dataset.file!);
    if (f) openOvertypen(id, f);
  };
}

/** The PDF beside a text box with the song's text; Bewaren writes it back as a new revision. */
export function openOvertypen(song: number, f: FileInfo) {
  if (!host) return;
  document.getElementById('pdfSplit')?.remove();
  const d = document.createElement('dialog');
  d.id = 'pdfSplit'; d.className = 'pdfsplit';
  d.setAttribute('aria-label', 'Overtypen naast de PDF');
  d.innerHTML = `<div class="row"><h2>${icon('file')} Overtypen: ${esc(host.title() || f.name)}</h2><span class="sp"></span>
      <a class="btn sm" href="${esc(bp(`/api/songs/${song}/files/${f.id}`))}" target="_blank" rel="noopener">PDF apart openen</a>
      <button data-o="del" class="sm">Bijlage verwijderen</button><button data-o="x" aria-label="Sluiten">${icon('x')}</button></div>
    <div class="ps-panes">
      <iframe id="psPdf" title="${esc(f.name)}" src="${esc(bp(`/api/songs/${song}/files/${f.id}`))}"></iframe>
      <div class="ps-ed"><label class="small" for="psText">Akkoorden boven de regels, secties tussen [haken]. Bewaren maakt een nieuwe versie.</label>
        <textarea id="psText" spellcheck="false" wrap="off"></textarea>
        <div class="row"><span class="small" id="psState"></span><span class="sp"></span><button class="pri" data-o="save">Bewaren</button></div></div>
    </div>`;
  document.body.append(d);
  const ta = d.querySelector<HTMLTextAreaElement>('#psText')!;
  ta.value = host.body();
  let base = ta.value;
  const save = () => {
    if (ta.value === base) return true;
    if (!host!.set(ta.value)) { toast('Bewaren lukte niet: open het liedje van de band.', 4000, 'shake'); return false }
    base = ta.value; d.querySelector('#psState')!.textContent = 'Bewaard.';
    return true;
  };
  d.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-o]');
    if (b?.dataset.o === 'save') { if (save()) toast('Bewaard als nieuwe versie.', 2500, 'nod') }
    if (b?.dataset.o === 'x') { save(); d.close() }
    if (b?.dataset.o === 'del') {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Echt verwijderen?'; return }
      const r = await api('DELETE', `/api/songs/${song}/files/${f.id}`);
      if (r.ok) { d.close(); toast('Bijlage verwijderd.'); void showSongFiles(song) } else toast('Verwijderen lukte niet.');
    }
  });
  d.addEventListener('close', () => d.remove());
  d.showModal();
  ta.focus();
}
