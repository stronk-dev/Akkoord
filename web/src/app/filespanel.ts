import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// "Bestanden": what Akkoord made from one recording or photo or video, where
// it is kept (in plain words, never a machine name), how big it is, and for
// the uploader and helpers: make a derived file again or clean up the
// chapter downloads now. The original is listed but never touched here.
// The server decides who may see this (GET …/files answers 403/404).
import { api, esc, toast } from './core.ts';
import { icon } from './icons.ts';

export interface FileRow { kind:string; count?:number; bytes:number; where:'server'|'server+storage'|'storage'; verified?:boolean; action?:'regenerate'|'clean'; expires?:number; busy?:boolean }
interface Files { files:FileRow[]; total:number }

const names:Record<string,string> = uiTable(() => ({
  original:uiText('copy.original'), proxy:uiText('copy.listening'), rlow:uiText('copy.compactAudio'), peaks:uiText('copy.waveform'), short:uiText('copy.shortVersion'), chapter:uiText('copy.chapters'),
  parts:uiText('uiOverleg.partijen'), takes:uiText('copy.publishedTakes'), display:uiText('agenda.view'), thumb:uiText('copy.thumbnail'), poster:'Poster', stream:uiText('copy.videoCopy'), low:uiText('copy.compactVideo'),
}));
// What each file is for, as a tooltip.
const tips:Record<string,string> = uiTable(() => ({
  original:uiText('uiOverleg.hetBestandZoalsHetIs'),
  rlow:uiText('uiOverleg.kleinereKopieVoorOnderwegOpus'), proxy:uiText('uiOverleg.eenLichteGelijkmatigLuideKopie'),
  peaks:uiText('uiOverleg.deGolfvormBovenDeOpname'),
  short:uiText('uiOverleg.deVersieZonderStiltesEn'),
  chapter:uiText('uiOverleg.losseNummersDieIemandDownloadde'),
  parts:uiText('uiOverleg.zangDrumsBasEnDe'),
  takes:uiText('uiOverleg.nummersUitDezeOpnameDie'),
  display:uiText('uiOverleg.eenKleinereVersieOmIn'),
  thumb:uiText('uiOverleg.hetKleinePlaatjeInHet'),
  poster:uiText('uiOverleg.hetStilstaandeBeeldVoordatEen'),
  stream:uiText('uiOverleg.eenKopieDieOpElke'),
  low:uiText('uiOverleg.eenKleinereKopieVoorTrage'),
}));
const places:Record<FileRow['where'],string> = uiTable(() => ({
  server:uiText('uiOverleg.opDezeServer'), 'server+storage':uiText('uiOverleg.opDezeServerEnIn'), storage:uiText('uiOverleg.inDeOpslag'),
}));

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
    <summary>${icon('archive')} ${uiText('uiOverleg.bestanden')}</summary><div class="rfiles-b" aria-live="polite">${opened.has(base) ? uiText('firstguide.loading') : ''}</div></details>`;
}

function rowHtml(f:FileRow) {
  const name = names[f.kind] || f.kind;
  const label = f.count && f.kind !== 'peaks' ? `${name} (${f.count})` : name;
  const where = places[f.where] + (f.verified ? ' · kopie gecontroleerd' : '');
  const note = f.busy ? uiText('uiOverleg.wordtNuGemaakt') : f.kind === 'chapter' ? uiText('uiOverleg.gaatNaEenDagVanzelf') : '';
  const act = f.busy ? '' : f.action === 'regenerate' ? `<button type="button" class="sm" data-files-act="remake" data-kind="${esc(f.kind)}" data-tip="${uiAttribute('uiOverleg.maaktDitBestandOpnieuwUit')}">${uiText('uiOverleg.opnieuwMaken')}</button>`
    : f.action === 'clean' ? `<button type="button" class="sm" data-files-act="clean" data-kind="${esc(f.kind)}" data-tip="${uiAttribute('uiOverleg.ruimtDezeDownloadsNuOp')}">${uiText('uiOverleg.nuOpruimen')}</button>` : '';
  return `<li data-file="${esc(f.kind)}"><span class="rfiles-n" data-tip="${esc(tips[f.kind] || '')}">${esc(label)}</span><span class="rfiles-s">${esc(fileBytes(f.bytes))}</span>
    <span class="rfiles-w small">${esc(where)}${note ? ` · ${esc(note)}` : ''}</span>${act}</li>`;
}

async function load(d:HTMLDetailsElement) {
  const base = d.dataset.files!, body = d.querySelector<HTMLElement>('.rfiles-b')!;
  d.dataset.loaded = '1';
  const r = await api<Files>('GET', base + '/files', undefined, true);
  if (!d.isConnected) return;
  if (!r.ok) { body.textContent = r.status === 403 ? uiText('uiOverleg.alleenDeUploaderEnWie') : uiText('firstday.load'); return }
  d.querySelector('summary')!.innerHTML = `${icon('archive')} Bestanden · ${esc(fileBytes(r.j.total))}`;
  body.innerHTML = `<ul>${r.j.files.map(rowHtml).join('')}</ul>
    <p class="small">${uiText('uiOverleg.afgeleideBestandenMaaktAkkoordUit')}</p>`;
}

async function act(d:HTMLDetailsElement, b:HTMLButtonElement) {
  const base = d.dataset.files!, kind = b.dataset.kind!;
  b.disabled = true;
  const remake = b.dataset.filesAct === 'remake';
  const r = await api<any>(remake ? 'POST' : 'DELETE', `${base}/files/${encodeURIComponent(kind)}`, undefined, true);
  if (r.ok) toast(remake ? uiText('uiOverleg.wordtOpnieuwGemaaktHetHuidige') : 'Opgeruimd.', 4000, 'nod');
  else toast(r.status === 429 ? uiText('uiOverleg.datDeedJeNetAl') : r.status === 503 ? uiText('uiOverleg.dezeServerKanDitBestand') : uiText('firstsub.failed'), 5000);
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
