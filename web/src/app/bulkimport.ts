// Verhuizen naar Akkoord (bulk import, docs/UX.md §4s): drop a folder or a
// zip (read in the browser, zip.ts) of ChordPro, OnSong, plain text and PDFs.
// A review list marks each file nieuw / mogelijk dubbel (title match) /
// overgeslagen, with a preview; one button imports the chosen ones, each song
// saved as its first revision. A PDF becomes a song with the PDF attached and
// an "overtypen" view: the PDF beside a text box, written back into the song.
// Everything is parsed on this device; only the chosen songs go to the band.

import { $, esc, api, app, bp, clientId, owner, toast, full, mascot } from './core.ts';
import { icon } from './icons.ts';
import { readTable, textSet, readSets, matches, type Ref, type List } from '../song/library.ts';
import { unzip } from './zip.ts';
import { kindOf, readBulk, pdfSong, verdicts, titleKey, type BulkKind, type BulkSong, type Verdict } from '../song/bulk.ts';

interface Row {
  name: string; kind: BulkKind; why?: string;
  song?: BulkSong; pdf?: Uint8Array;
  verdict: Verdict; take: boolean; dup?: { id: number; title: string };
  table?: boolean; verify?: boolean; id?: number;
  open: boolean; done?: 'ok' | 'fail';
}
interface SetRow extends List { name: string; take: boolean; open: boolean; duplicate: boolean; done?: 'ok' | 'fail' }
interface Target extends Ref { id?: number; row?: Row }
interface Found { name: string; data: Uint8Array; backup?: boolean }

const MAX_FILES = 1000;
const MB = 1024 * 1024;
const TOO_MANY = 'Meer dan 1000 bestanden. Kies een kleinere selectie.';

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
  const found: Found[] = [], skipped: { name: string; why: string }[] = [];
  // Check sizes before allocating, including across multiple archives. A
  // forged ZIP entry cannot inflate past its declaration (zip.ts).
  let total = 0, texts = 0, count = 0;
  function accept(name: string, bytes: number) {
    if (++count > MAX_FILES) throw new Error(TOO_MANY);
    const kind = kindOf(name);
    const tabular = /\.(csv|tsv|txt|text)$/i.test(name);
    if (kind.kind === 'skip' && !tabular && !/\.(json|plist|setlist)$/i.test(name)) {
      skipped.push({name,why:kind.why!});
      return false;
    }
    const pdf = kind.kind === 'pdf';
    const max = pdf ? 25 : tabular ? 8 : 1;
    if (bytes > max * MB) {
      skipped.push({name,why:`groter dan ${max} MB`});
      return false;
    }
    total += bytes;
    if (!pdf) texts += bytes;
    if (total > 400 * MB || texts > 32 * MB) throw new Error('Meer dan 400 MB aan bestanden of 32 MB aan tekst. Kies een kleinere selectie.');
    return true;
  }
  for (let i = 0; i < files.length; i++) {
    const f = files[i], name = names[i];
    if (/(^|\/)\./.test(name)) continue;
    if (/\.(?:zip|backup)$/i.test(name)) {
      try {
        if (f.size > 400 * MB) throw new Error('Meer dan 400 MB. Pak het bestand uit en kies alleen de liedjes en setlijsten.');
        const backup = /\.backup$/i.test(name);
        let db = false;
        const z = await unzip(new Uint8Array(await f.arrayBuffer()), (n,bytes) => {
          if (!backup) return accept(n,bytes);
          if (/\.sqlite3?$/i.test(n)) db = true;
          return !/(^|\/)(?:help|preferences|media|settings)(?:\/|\.)/i.test(n) &&
            /\.(?:onsong|cho|chopro|chordpro|crd|pro|txt|text|csv|tsv|pdf|json|plist|setlist)$/i.test(n) && accept(n,bytes);
        });
        for (const e of z.entries) found.push({ ...e, backup });
        skipped.push(...z.skipped);
        if (db || !z.entries.length) skipped.push({name,why:backup ?
          'OnSong-database en media overgeslagen. Ontbreekt er iets? Exporteer de liedjes als OnSong-tekst en de setlijsten als titellijsten.' : 'Geen leesbare bestanden gevonden.'});
      } catch (e) {
        if (count > MAX_FILES || total > 400 * MB || texts > 32 * MB) throw e;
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
          <span class="small">BandHelper, OnSong, ChordPro, tekst en pdf’s. Je bekijkt alles eerst op dit apparaat en kiest wat je met de band deelt.</span>
          <span class="row"><button type="button" data-b="files">${icon('file')} Bestanden of zip kiezen</button><button type="button" data-b="dir">Map kiezen</button></span>
        </label>
        <input type="file" id="biFiles" multiple hidden accept=".zip,.cho,.chopro,.chordpro,.crd,.pro,.onsong,.txt,.pdf,.backup,.csv,.tsv,.setlist,.json,.plist">
        <input type="file" id="biDir" hidden webkitdirectory multiple>
        <details class="small"><summary>Exporteren uit BandHelper of OnSong</summary>
          <p><b>BandHelper</b> Kies Export op de pagina Songs. Bewaar het werkblad als CSV of tabbestand met kolomnamen. Gebruik de kolommen Title, Artist, Key, Tempo, Lyrics, Chords en Notes. Alleen Title is verplicht.</p>
          <p><b>OnSong</b> Kies een .backup voor de losse liedbestanden. Liedjes en sets die alleen in de database staan, kun je apart exporteren als OnSong-tekst en titellijsten.</p>
          <p><b>Setlijsten</b> Voeg een tabel met Set List, Title en eventueel Artist toe, of een bestand met één titel per regel, bijvoorbeeld Zaterdag.setlist.</p>
        </details>
      </div>
      <div id="biReview" hidden>
        <p id="biSum" role="status"></p>
        <div class="bi-list"><div id="biSets"></div><ul id="biList"></ul></div>
        <div class="row"><button data-b="again">Andere bestanden</button><span class="sp"></span><button class="pri" data-b="go" id="biGo"></button></div>
      </div>
      <div id="biProgress" role="status" class="small"></div>`;
    document.body.append(d);
    bind(d);
  }
  if (busy) return;
  resetReview();
  if (!d.open) d.showModal();
  if (drop) void take(drop);
}

function bind(d: HTMLDialogElement) {
  const q = <T extends HTMLElement = HTMLElement>(s: string) => d.querySelector<T>(s)!;
  d.addEventListener('click', e => {
    const t = e.target as HTMLElement, b = t.closest<HTMLElement>('[data-b]');
    if (busy) return;
    if (b?.dataset.b === 'x') { if (!busy) d.close(); return }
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
  if (/<!ENTITY/i.test(source)) throw new Error('Onleesbare plist.');
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  function value(el: Element, depth: number): unknown {
    if (depth > 12) throw new Error('Te veel niveaus in plist.');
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
  if (!el) throw new Error('Alleen leesbare XML-plists met setlijsten.');
  return value(el,0);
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
    if (!existing.ok || !sets.ok || reviewedBy !== owner()) throw new Error('De band kon niet worden gecontroleerd. Probeer het opnieuw.');
    review(found, skipped, existing.j, sets.j);
    prog.textContent = rows.length || lists.length ? '' : 'Geen bestanden gevonden.';
  } catch(e) { prog.textContent = (e as Error).message }
  finally { busy = false; draw() }
}

function review(found: Found[], skipped: {name:string; why:string}[], songs: (Ref & {id:number})[], existing: {name:string}[]) {
  const next: Row[] = [], sets: List[] = [];
  for (const f of found) {
    if (sets.length > MAX_FILES || skipped.length > 2000 || sets.reduce((n,s)=>n+s.items.length,0)>5000) throw new Error('Te veel setlijsten of overgeslagen regels. Kies een kleinere selectie.');
    if (next.length >= MAX_FILES) throw new Error('Meer dan 1000 liedjes. Kies een kleinere selectie.');
    if (/\.(csv|tsv|txt|text|json|plist|setlist)$/i.test(f.name)) {
      try {
        const name = f.name, raw = text(f.data);
        if (raw.includes('\0')) throw new Error('Geen leesbaar tekstbestand.');
        if (/\.(json|plist)$/i.test(name)) {
          const data = /\.json$/i.test(name) ? JSON.parse(raw) : plist(raw);
          const parsed = readSets(name,data);
          if (!parsed.length) throw new Error('Geen leesbare setlijst gevonden.');
          sets.push(...parsed);
          continue;
        }
        const data = /\.setlist$/i.test(name) ? null : readTable(name,raw);
        if (data) {
          for (const song of data.songs) next.push({ name, song, kind:'text', table:true, verdict:'nieuw', take:true, open:false });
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
      if (String.fromCharCode(...f.data.subarray(0, 5)) !== '%PDF-') { r.kind = 'skip'; r.why = 'geen geldige PDF' }
      else { r.song = pdfSong(f.name); r.pdf = f.data }
    } else if (kind !== 'skip') {
      try { r.song = readBulk(f.name.split('/').pop()!, text(f.data)) } catch (e) { r.kind = 'skip'; r.why = (e as Error).message }
    }
    // A backup may contain personal notes and unrelated documents. Plain
    // text and PDFs inside one always require explicit per-file consent.
    r.verify = f.backup && (r.kind === 'text' || r.kind === 'pdf');
    next.push(r);
  }
  if (next.length > MAX_FILES || sets.length > MAX_FILES || sets.reduce((n,s)=>n+s.items.length,0)>5000) throw new Error('Te veel liedjes of setlijsten tegelijk. Splits de selectie op.');
  for (const s of skipped) next.push({ name: s.name, kind: 'skip', why: s.why, verdict: 'overslaan', take: false, open: false });
  const v = verdicts(next.map(r => r.song ? r.song.title : null), songs.map(s => s.title));
  const byKey = new Map(songs.map(s => [titleKey(s.title), s] as const));
  next.forEach((r, i) => {
    r.verdict = v[i]; r.take = v[i] === 'nieuw' && !r.verify;
    if (v[i] === 'dubbel') { const s = byKey.get(titleKey(r.song!.title)); if (s) r.dup = s }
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
  const index = new Map<string,Target[]>();
  for (const s of [...bandSongs,...rows.flatMap(row=>row.song && row.take ? [{title:row.song.title,artist:row.song.artist,row}] : [])]) {
    const k=titleKey(s.title);
    if (!index.has(k)) index.set(k,[]);
    index.get(k)!.push(s);
  }
  return (list:List) => list.items.map(ref=>{
    const group = index.get(titleKey(ref.title)) ?? [];
    const artist = ref.artist && titleKey(ref.artist);
    const selected = group.filter(s=>s.row && (!artist || titleKey(s.artist ?? '') === artist));
    return matches(ref,selected.length ? selected : group);
  });
}

function drawSets(resolve: ReturnType<typeof choices>) {
  let total = 0;
  $('biSets').innerHTML = lists.map((s,i)=>{
    const targets = resolve(s), missing = targets.filter(t=>!t).length;
    const existing = targets.filter(t=>t?.id).length;
    const blocked = missing || s.items.length>200;
    if (s.take && !blocked && !s.done) total++;
    const desc = s.items.length>200 ? 'Maximaal 200 nummers per setlijst' : missing ? `${missing} niet eenduidig gekoppeld. Bekijk de volgorde.` :
      `${existing} uit de band · ${targets.length-existing} uit deze import`;
    const details = s.open ? `<ol class="bi-order">${s.items.map((r,j)=>`<li>${esc(r.title || 'Geen titel')} <span>${!targets[j] ? 'Geen unieke match' : targets[j]?.id ? 'Uit de band' : 'Nieuwe import'}</span></li>`).join('')}</ol>` : '';
    const controls = s.done ? (s.done === 'ok' ? 'Geïmporteerd' : 'Mislukt') : blocked ? 'Overgeslagen' :
      `<span class="seg" role="group" aria-label="Setlijst importeren of overslaan"><button class="${s.take?'on':''}" data-r="take" aria-pressed="${s.take}">Importeren</button><button class="${!s.take?'on':''}" data-r="skip" aria-pressed="${!s.take}">Overslaan</button></span>`;
    return `<section class="bi-row" data-set-row="${i}"><div class="bi-main"><span class="bi-badge ${blocked || s.duplicate ? 'dup':'new'}">${s.duplicate?'Mogelijk dubbel':'Setlijst'}</span><b>${esc(s.name)}</b><div class="small">${desc}</div></div>
      <div class="bi-ctl">${controls}<button class="sm" data-r="pre" aria-expanded="${s.open}">Volgorde (${s.items.length})</button></div>${details}</section>`;
  }).join('');
  return total;
}

const FORMAT: Record<BulkKind, string> = { chordpro: 'ChordPro', onsong: 'OnSong', text: 'Tekst', pdf: 'PDF', skip: 'overgeslagen' };

function draw() {
  const d = document.getElementById('bulkImport');
  if (!d) return;
  const review = rows.length > 0 || lists.length > 0;
  (d.querySelector('#biStart') as HTMLElement).hidden = review;
  (d.querySelector('#biReview') as HTMLElement).hidden = !review;
  if (!review) return;
  const setCount = drawSets(choices());
  const count = (k: BulkKind) => rows.filter(r => r.kind === k).length;
  const kinds = (['chordpro', 'onsong', 'text', 'pdf'] as BulkKind[]).filter(k => count(k)).map(k => `${count(k)} ${FORMAT[k]}`);
  const dups = rows.filter(r => r.verdict === 'dubbel').length, skip = count('skip');
  $('biSum').innerHTML = `<b>${rows.length} bestand${rows.length === 1 ? '' : 'en'} gevonden</b>: ${kinds.join(', ') || 'geen liedjes'}${skip ? `, ${skip} overgeslagen` : ''}.` +
    (dups ? ` ${dups} mogelijk dubbel (zelfde titel): die staan op overslaan, zet ze aan als het toch een ander liedje is.` : '');
  if (lists.length) $('biSum').textContent = `${rows.filter(r=>r.song).length} liedjes · ${lists.length} setlijst${lists.length===1?'':'en'}${dups?' · '+dups+' mogelijk dubbel':''}${skip?' · '+skip+' overgeslagen':''}`;
  $('biList').innerHTML = rows.map((r, i) => {
    const badge = r.kind === 'skip' ? `<span class="bi-badge skip">Overgeslagen</span>` : r.verdict === 'dubbel' ? `<span class="bi-badge dup">Mogelijk dubbel</span>` : `<span class="bi-badge new">Nieuw</span>`;
    const sub = r.kind === 'skip' ? esc(r.why ?? '') : [r.table ? 'Tabel' : FORMAT[r.kind], r.verify && 'Controleer dit bestand voor je het deelt', r.song?.key && 'toonsoort ' + r.song.key, r.song?.sections.length ? `${r.song.sections.length} sectie${r.song.sections.length===1?'':'s'}` : '',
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
  const selection = [n && `${n} liedje${n===1?'':'s'}`, setCount && `${setCount} setlijst${setCount===1?'':'en'}`].filter(Boolean).join(' en ');
  go.textContent = selection ? selection+' importeren' : 'Niets gekozen';
  go.disabled = !selection || busy;
}

async function upload(song: number, name: string, data: Uint8Array) {
  const r = await fetch(`/api/songs/${song}/files?name=${encodeURIComponent(name)}`, { method: 'POST', credentials: 'same-origin',
    headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': owner(), 'Content-Type': 'application/pdf' }, body: data as BodyInit }).catch(()=>null);
  return !!r?.ok;
}

async function run() {
  if (busy) return;
  if (!app.me || !full() || reviewedBy !== owner()) { toast('Open de bestanden opnieuw in de juiste band.'); return }
  busy = true; draw();
  const resolve = choices();
  const wanted = lists.filter(s=>s.take && !s.done && s.items.length<=200 && resolve(s).every(Boolean));
  const todo = rows.filter(r => r.take && !r.done && r.song);
  let ok = 0;
  for (const [k, r] of todo.entries()) {
    if (owner() !== reviewedBy) break;
    $('biProgress').textContent = `Importeren ${k + 1} van ${todo.length}: ${r.song!.title}`;
    const c = await api<{ id: number }>('POST', '/api/songs', { body: r.song!.body });
    r.done = c.ok && (!r.pdf || await upload(c.j.id, r.name.split('/').pop()!, r.pdf)) ? 'ok' : 'fail';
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
  $('biProgress').textContent = `${ok} van ${todo.length} geïmporteerd.${wanted.length ? ' Setlijsten: '+sets+' van '+wanted.length+'.' : ''}${todo.length - ok ? ' Probeer de mislukte later opnieuw.' : ''}`;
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
