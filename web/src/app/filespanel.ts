// "Bestanden": what Akkoord made from one recording or photo or video, where
// it is kept (in plain words, never a machine name), how big it is, and for
// the uploader and helpers: make a derived file again or clean up the
// chapter downloads now. The original is listed but never touched here.
// The server decides who may see this (GET …/files answers 403/404).
import { api, esc, toast } from './core.ts';
import { icon } from './icons.ts';

export interface FileRow { kind:string; count?:number; bytes:number; where:'server'|'server+storage'|'storage'; verified?:boolean; action?:'regenerate'|'clean'; expires?:number; busy?:boolean }
interface Files { files:FileRow[]; total:number }

const names:Record<string,string> = {
  original:'Origineel', proxy:'Luisterkopie', rlow:'Zuinige luisterkopie', peaks:'Golfvorm', short:'Ingekorte versie', chapter:'Hoofdstuk-downloads',
  parts:'Partijen', takes:'Gepubliceerde takes', display:'Weergave', thumb:'Miniatuur', poster:'Poster', stream:'Videokopie', low:'Zuinige videokopie',
};
// What each file is for, as a tooltip.
const tips:Record<string,string> = {
  original:'Het bestand zoals het is geüpload. Dit blijft altijd bewaard; hier verandert niets aan.',
  rlow:'Kleinere kopie voor onderweg (Opus, 48 kbit/s).', proxy:'Een lichte, gelijkmatig luide kopie om snel te beluisteren.',
  peaks:'De golfvorm boven de opname, in drie zoomniveaus.',
  short:'De versie zonder stiltes en gepraat, waar de band naar luistert.',
  chapter:'Losse nummers die iemand downloadde. Ze worden na een dag vanzelf opgeruimd en opnieuw gemaakt als iemand ze weer downloadt.',
  parts:'Zang, drums, bas en de rest, los van elkaar.',
  takes:'Nummers uit deze opname die als eigen opname zijn gepubliceerd.',
  display:'Een kleinere versie om in het album te bekijken.',
  thumb:'Het kleine plaatje in het overzicht.',
  poster:'Het stilstaande beeld voordat een video speelt.',
  stream:'Een kopie die op elke telefoon en browser afspeelt.',
  low:'Een kleinere kopie voor trage verbindingen, tot 480p.',
};
const places:Record<FileRow['where'],string> = {
  server:'Op deze server', 'server+storage':'Op deze server en in de opslag', storage:'In de opslag',
};

/** Sizes down to kilobytes: waveforms are small. */
export function fileBytes(n:number) {
  if (n >= 1 << 30) return (n / (1 << 30)).toFixed(1).replace('.', ',') + ' GB';
  if (n >= 1 << 20) return (n / (1 << 20)).toFixed(n < 10 << 20 ? 1 : 0).replace('.', ',') + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' kB';
}

const opened = new Set<string>(); // panels the member opened, kept open across redraws

/** A closed panel for base (/api/recordings/ID or /api/media/ID); it loads when opened. */
export function filesHtml(base:string) {
  // Redrawn while open: load again once the host has put the panel in place.
  if (opened.has(base)) setTimeout(() => {
    for (const d of document.querySelectorAll<HTMLDetailsElement>('details.rfiles[open]')) if (d.dataset.files === base && !d.dataset.loaded) void load(d);
  });
  return `<details class="rfiles" data-files="${esc(base)}"${opened.has(base) ? ' open' : ''}>
    <summary>${icon('archive')} Bestanden</summary><div class="rfiles-b" aria-live="polite">${opened.has(base) ? 'Laden…' : ''}</div></details>`;
}

function rowHtml(f:FileRow) {
  const name = names[f.kind] || f.kind;
  const label = f.count && f.kind !== 'peaks' ? `${name} (${f.count})` : name;
  const where = places[f.where] + (f.verified ? ' · kopie gecontroleerd' : '');
  const note = f.busy ? 'Wordt nu gemaakt…' : f.kind === 'chapter' ? 'Gaat na een dag vanzelf weg' : '';
  const act = f.busy ? '' : f.action === 'regenerate' ? `<button type="button" class="sm" data-files-act="remake" data-kind="${esc(f.kind)}" data-tip="Maakt dit bestand opnieuw uit het origineel. Het huidige blijft werken tot het nieuwe klaar is.">Opnieuw maken</button>`
    : f.action === 'clean' ? `<button type="button" class="sm" data-files-act="clean" data-kind="${esc(f.kind)}" data-tip="Ruimt deze downloads nu op. Ze worden opnieuw gemaakt als iemand ze downloadt.">Nu opruimen</button>` : '';
  return `<li data-file="${esc(f.kind)}"><span class="rfiles-n" data-tip="${esc(tips[f.kind] || '')}">${esc(label)}</span><span class="rfiles-s">${esc(fileBytes(f.bytes))}</span>
    <span class="rfiles-w small">${esc(where)}${note ? ` · ${esc(note)}` : ''}</span>${act}</li>`;
}

async function load(d:HTMLDetailsElement) {
  const base = d.dataset.files!, body = d.querySelector<HTMLElement>('.rfiles-b')!;
  d.dataset.loaded = '1';
  const r = await api<Files>('GET', base + '/files', undefined, true);
  if (!d.isConnected) return;
  if (!r.ok) { body.textContent = r.status === 403 ? 'Alleen de uploader en wie meehelpt zien de bestanden.' : 'Laden lukte niet.'; return }
  d.querySelector('summary')!.innerHTML = `${icon('archive')} Bestanden · ${esc(fileBytes(r.j.total))}`;
  body.innerHTML = `<ul>${r.j.files.map(rowHtml).join('')}</ul>
    <p class="small">Afgeleide bestanden maakt Akkoord uit het origineel. Opnieuw maken of opruimen verandert niets aan het origineel.</p>`;
}

async function act(d:HTMLDetailsElement, b:HTMLButtonElement) {
  const base = d.dataset.files!, kind = b.dataset.kind!;
  b.disabled = true;
  const remake = b.dataset.filesAct === 'remake';
  const r = await api<any>(remake ? 'POST' : 'DELETE', `${base}/files/${encodeURIComponent(kind)}`, undefined, true);
  if (r.ok) toast(remake ? 'Wordt opnieuw gemaakt. Het huidige bestand blijft werken tot het nieuwe klaar is.' : 'Opgeruimd.', 4000, 'nod');
  else toast(r.status === 429 ? 'Dat deed je net al. Probeer het over een paar minuten nog eens.' : r.status === 503 ? 'Deze server kan dit bestand nu niet maken.' : 'Dat lukte niet.', 5000);
  await load(d);
}

let bound = false;
/** Install the panel's handlers once, for every panel on the page. */
export function bindFilesPanels() {
  if (bound) return;
  bound = true;
  document.head.append(Object.assign(document.createElement('style'), { id: 'filesCss', textContent: filesCSS }));
  document.addEventListener('toggle', e => {
    const d = e.target as HTMLDetailsElement;
    if (!d.classList?.contains('rfiles') || !d.isConnected) return;
    if (d.open) { opened.add(d.dataset.files!); void load(d) } else opened.delete(d.dataset.files!);
  }, true);
  document.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-files-act]');
    const d = b?.closest<HTMLDetailsElement>('details.rfiles');
    if (b && d) { e.stopPropagation(); void act(d, b) }
  }, true);
}

export const filesCSS = `
.rfiles{margin:6px 0;border:1px solid var(--line);border-radius:8px;padding:4px 10px;max-width:560px}
.rfiles summary{cursor:pointer;font-weight:600;padding:2px 0;min-height:32px;line-height:28px}
.rfiles ul{list-style:none;margin:4px 0;padding:0}
.rfiles li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;align-items:center;padding:6px 0;border-top:1px solid var(--line)}
.rfiles .rfiles-s{font-variant-numeric:tabular-nums;justify-self:end}
.rfiles .rfiles-w{color:var(--sub);min-width:0;overflow-wrap:anywhere}
.rfiles li button{justify-self:end;min-height:36px}
.rfiles .ic{vertical-align:-3px}
`;
