// Liedjes: list + one song. A song is its text (source of truth) plus its own
// grepenset (chord -> grip, optionally per section). Read mode shows the chord
// strip and the sheet; tapping any chord opens the library for it in the inspector.

import { parseSong, arranged, type Song } from '../song/parse.ts';
import { fit, paper, headRows, PRINT, type FitOptions, type Frame, type Fit, type Block } from '../song/layout.ts';
import { showChord } from '../song/display.ts';
import { renderPages, headInfo, PAGE_CSS } from '../song/render.ts';
import { transposeSource, NEW_SONG } from '../song/edit.ts';
import { chordStrip, resolve, pick, transposeSheet, sectionChords, type Grip, type StripItem } from '../song/resolve.ts';
import { sheetStrip } from '../song/strip.ts';
import { useTuning, parseTuning } from '../music/tuning.ts';
import { findChord } from '../music/find.ts';
import { dia } from '../music/diagram.ts';
import { $, esc, api, app, load, store, uid, settings, setSetting, look, notation, toast, on, inspector, inspTitle, closeInspector, inspectorOpen, arm, mascot } from './core.ts';
import { library, gridHtml, Detail, FretEditor, cpGrip, lookControls, bindLook } from './picker.ts';

interface Info { id: number; title: string; artist: string; key: string; capo: number; rev: number; updated_at: number; updated_by: string; status: string; voicing_sheet_id: number | null }
interface SheetDoc { id: number; rev: number; chords: Grip[] }
interface Doc extends Info { body: string; sheet: SheetDoc | null }
interface LocalSong { lid: string; body: string; t: number; grips?: Grip[] }
interface Draft { body: string; base: number; t: number }
type Cur = { kind: 'band'; id: number; rev: number } | { kind: 'local'; lid: string };

export const STATUSES: [string, string][] = [['uitzoeken', 'Uitzoeken'], ['suggestie', 'Suggestie'], ['oefenen', 'Oefenen'], ['klaar', 'Klaar']];
const statusLabel = (s: string) => STATUSES.find(x => x[0] === s)?.[1] ?? s;

const LS_LOCAL = 'akkoord.songs.v1', LS_DRAFT = 'akkoord.songs.draft.', LS_VIEW = 'akkoord.songs.view';
let local: LocalSong[] = load(LS_LOCAL, []);
const saveLocal = () => store(LS_LOCAL, local);
const view = { mode: 'read' as 'read' | 'edit', filter: '', ...load<any>(LS_VIEW, {}) };
const saveView = () => store(LS_VIEW, view);

let band: Info[] = [];
let cur: Cur | null = null;
let saved = '', dirty = false, saving = false;
let conflict: Doc | null = null;
let viewing: { id: number; body: string; label: string } | null = null;
let sheet: { id: number | null; rev: number; chords: Grip[] } = { id: null, rev: 0, chords: [] };
let song: Song = parseSong('');

const src = () => $<HTMLTextAreaElement>('src');
function status(t: string, warn = false) { const s = $('sStatus'); s.textContent = t; s.classList.toggle('warn', warn) }
const text = () => (viewing ? viewing.body : src().value);

// ---------- measuring + pages ----------
const MONO = 'ui-monospace,Menlo,Consolas,"Courier New",monospace';
let CW = 0.6;
export function initSongs() {
  const c = document.createElement('canvas').getContext('2d')!;
  c.font = `100px ${MONO}`;
  CW = (c.measureText('M'.repeat(20)).width / 2000) * 1.01;
  $('pagecss').textContent = PAGE_CSS.replace('var(--mono,ui-monospace,Menlo,Consolas,"Courier New",monospace)', MONO);
  bind();
}

const TEXT = { compact: [9, 14], normal: [10, 16], large: [12, 18], xl: [14, 22] } as const;
const MARGIN = { narrow: 24, normal: 36, wide: 54 } as const;
const DIA = { s: 0.75, m: 1, l: 1.3 } as const;
function printOpts(): FitOptions {
  const [readable, maxFont] = TEXT[settings.textSize] ?? TEXT.normal;
  return { ...PRINT, readable, maxFont, charWidth: CW, maxPages: settings.maxPages, columns: settings.columns === 'auto' ? [1, 2] : [+settings.columns] };
}
const printFrame = (v: View) => paper(settings.paper, MARGIN[settings.margin] ?? 36, headRows(v.song));
function strip(): StripItem[] { return chordStrip(song, sheet.chords) }

/**
 * What the sheet shows. Usually the song as written; with "klinkend" capo view
 * or a stage-only transpose it is a transposed copy (text and grips), never saved.
 */
interface View { song: Song; chords: Grip[]; grips: 'top' | 'sections' | 'off'; semis: number; note: string }
export let viewSemis = 0; // stage-only transpose
const capoOf = (s: Song) => Math.max(0, Math.min(12, parseInt(s.meta.capo || '0', 10) || 0));
function makeView(extra = 0): View {
  const capo = capoOf(song), sounding = settings.capoView === 'sounding' && capo > 0;
  const semis = (sounding ? capo : 0) + extra;
  if (!semis) return { song, chords: sheet.chords, grips: settings.grips, semis: 0, note: '' };
  let t = transposeSource(text(), semis);
  if (sounding) t = t.replace(/^(\s*capo\s*:\s*)\d+/im, '$10');
  const vs = parseSong(t);
  const notes: string[] = [];
  if (sounding) notes.push(`klinkend (capo ${capo} niet nodig)`);
  if (extra) notes.push(`${extra > 0 ? '+' : ''}${extra} getransponeerd`);
  return {
    song: vs, semis, note: notes.join(' · '),
    // Grips are guitar shapes: with the capo gone they no longer apply.
    chords: sounding ? [] : transposeSheet(sheet.chords, song.chords, vs.chords, extra),
    grips: sounding ? 'off' : settings.grips,
  };
}

/** Sections to show, with tab staves dropped when asked. */
function shownSections(v: View) {
  const secs = arranged(v.song);
  if (!settings.hideTabs) return secs;
  return secs.map(s => {
    const lines = s.lines.filter(l => l.kind !== 'tab')
      .filter((l, i, a) => !(l.kind === 'blank' && (i === 0 || a[i - 1].kind === 'blank')));
    return { ...s, lines };
  }).filter(s => s.lines.some(l => l.kind !== 'blank') || s.name);
}

/**
 * Grips per section (placement "sections"): a chord's grip is shown where the
 * chord first appears, and again wherever its grip changes (section overrides).
 */
function sectionGrips(v: View): Map<string, StripItem[]> {
  const out = new Map<string, StripItem[]>(), shown = new Map<string, string>();
  for (const sec of arranged(v.song)) {
    if (out.has(sec.name)) continue;
    const items: StripItem[] = [];
    for (const sym of sectionChords(sec)) {
      const r = resolve(sym, sec.name || null, v.chords, v.song);
      const k = r.grip ? r.grip.b + ':' + r.grip.f.join() : '-';
      if (shown.get(sym) !== k && r.grip) { items.push({ ...r, section: null }); shown.set(sym, k) }
    }
    out.set(sec.name, items);
  }
  return out;
}

/** Pages for a frame, with grips on top / per section / not at all. */
function layout(v: View, frame: Frame, o: FitOptions, unit: 'pt' | 'px', diaW: number) {
  const n = notation(), w = diaW * (DIA[settings.diaSize] ?? 1);
  const named = (items: StripItem[]) => items.map(i => ({ ...i, sym: showChord(i.sym, n) }));
  let fr: Frame = frame, topHtml = '';
  let secStrip: ((b: Block, colW: number) => { html: string; height: number }) | undefined;
  if (v.grips === 'top') {
    const st = sheetStrip(named(chordStrip(v.song, v.chords)), settings, frame.width - 2 * frame.margin, w, unit);
    fr = { ...frame, headExtra: st.height }; topHtml = st.html;
  } else if (v.grips === 'sections') {
    const per = sectionGrips(v), cache = new Map<string, { html: string; height: number }>();
    secStrip = (b, colW) => {
      if (b.part !== 0 || b.occ !== 0) return { html: '', height: 0 };
      const k = b.section.name + '|' + colW.toFixed(1);
      if (!cache.has(k)) cache.set(k, sheetStrip(named(per.get(b.section.name) ?? []), settings, colW, w * 0.85, unit));
      return cache.get(k)!;
    };
  }
  const f = fit(shownSections(v), fr, o, secStrip && ((b, colW) => secStrip!(b, colW).height));
  const head = headInfo(v.song);
  if (v.note) head.sub = [head.sub, v.note].filter(Boolean).join(' · ');
  return { f, frame: fr, html: renderPages(v.song, f, fr, o, unit, { head, strip: topHtml, notation: n, sectionStrip: secStrip }) };
}

let last: { f: Fit; frame: Frame; o: FitOptions } | null = null;
function render() {
  song = parseSong(text());
  useTuning(parseTuning(song.meta.tuning));
  drawHead();
  drawStrip();
  const o = printOpts(), v = makeView();
  const { f, frame, html } = layout(v, printFrame(v), o, 'pt', 40);
  last = { f, frame, o };
  $('vSongs').classList.toggle('transformed', v.semis !== 0);
  const pageW = frame.width * 4 / 3, pageH = frame.height * 4 / 3;
  const box = $('pages');
  const s = Math.min(view.mode === 'read' ? 1.25 : 1, (box.clientWidth - 24) / pageW);
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  box.replaceChildren(...[...tmp.children].map(p => {
    const w = document.createElement('div');
    w.className = 'pw';
    w.style.cssText = `width:${pageW * s}px;height:${pageH * s}px`;
    (p as HTMLElement).style.transform = `scale(${s})`;
    w.append(p);
    return w;
  }));
  const w: string[] = [`${f.pages} pagina${f.pages > 1 ? "'s" : ''} · ${f.columns} kolom${f.columns > 1 ? 'men' : ''} · ${f.font}pt`];
  if (f.over) w.push(`<b>past niet op ${o.maxPages} pagina${o.maxPages! > 1 ? "'s" : ''}</b>`);
  else if (f.split) w.push('lange secties bij witregels gesplitst');
  else if (f.font < PRINT.readable) w.push('kleine letters door lange regels');
  for (const x of song.warnings) w.push(`<b>${esc(x)}</b>`);
  $('pInfo').innerHTML = w.join(' · ');
  if (!$('stage').hidden) stageRender();
}
// Next frame, or soon anyway: background tabs get no frames but must stay current.
let rq = 0, rt = 0;
const renderNow = () => { cancelAnimationFrame(rq); clearTimeout(rt); render() };
export const rerender = () => { cancelAnimationFrame(rq); clearTimeout(rt); rq = requestAnimationFrame(renderNow); rt = window.setTimeout(renderNow, 120) };

function drawHead() {
  const t = song.title || 'Naamloos';
  $('sTitle').textContent = t;
  $('sSub').textContent = headInfo(song).sub;
  const links = (song.meta.link || '').split('\n').map(s => s.trim()).filter(l => /^https?:\/\//.test(l));
  $('sLinks').innerHTML = links.map(l => `<a href="${esc(l)}" target="_blank" rel="noopener noreferrer" data-tip="Opent ${esc(linkName(l))} in een nieuw tabblad">▶ ${esc(linkName(l))}</a>`).join(' ');
  document.title = `${t} · Akkoord`;
  const st = $<HTMLSelectElement>('sState');
  const info = cur?.kind === 'band' ? band.find(b => b.id === (cur as any).id) : null;
  st.hidden = !info;
  if (info) st.value = info.status;
  for (const b of document.querySelectorAll<HTMLElement>('button[data-mode]')) b.classList.toggle('on', b.dataset.mode === view.mode);
  $('vSongs').dataset.mode = view.mode;
}

function linkName(u: string) {
  const h = (() => { try { return new URL(u).hostname } catch { return '' } })();
  return /spotify/.test(h) ? 'Spotify' : /music\.youtube/.test(h) ? 'YouTube Music' : /youtu/.test(h) ? 'YouTube' : /soundcloud/.test(h) ? 'SoundCloud' : /apple/.test(h) ? 'Apple Music' : h.replace(/^www\./, '') || 'Link';
}
const SRC_LABEL: Record<string, string> = { section: 'gekozen voor sectie', song: 'gekozen', text: 'uit de tekst', library: 'voorstel', none: 'onbekend' };
function drawStrip() {
  const items = strip();
  $('strip').innerHTML = items.length ? items.map(i => {
    const g = i.grip ? dia({ ...i.grip, n: showChord(i.sym, notation()) }, { ...look() }) : `<div class="nog">${esc(i.sym)}<br><span class="small">geen greep</span></div>`;
    return `<button class="sc src-${i.source}" data-sym="${esc(i.sym)}" data-sec="${esc(i.section ?? '')}" title="${esc(i.sym)}: ${SRC_LABEL[i.source]}">${g}<span class="cap">${i.section ? esc(i.section) : SRC_LABEL[i.source]}</span></button>`;
  }).join('') : '<p class="small">Nog geen akkoorden in dit liedje.</p>';
}

// ---------- list ----------
function drawList() {
  const q = $<HTMLInputElement>('sFind').value.trim().toLowerCase();
  const match = (t: string) => !q || t.toLowerCase().includes(q);
  const item = (key: string, title: string, sub: string, on: boolean, st = '') =>
    `<li><button data-k="${key}" class="${on ? 'cur' : ''}">${st ? `<i class="dot st-${st}" title="${statusLabel(st)}"></i>` : ''}<b>${esc(title || 'Naamloos')}</b><span class="small">${esc(sub)}</span></button></li>`;
  let h = '';
  if (app.me) {
    $('sFilter').innerHTML = [['', 'Alle'], ...STATUSES].map(([k, l]) => `<button class="sm${view.filter === k ? ' on' : ''}" data-f="${k}">${l}${k ? ` <span class="small">${band.filter(b => b.status === k).length}</span>` : ''}</button>`).join('');
    const bs = band.filter(s => match(s.title + ' ' + s.artist) && (!view.filter || s.status === view.filter))
      .sort((a, b) => (a.title || '').localeCompare(b.title || '', 'nl'));
    h += `<ul>` + (bs.map(s => item('b' + s.id, s.title, [s.artist, s.key].filter(Boolean).join(' · '), cur?.kind === 'band' && cur.id === s.id, s.status)).join('') ||
      (band.length ? '<li class="small pad">Niets gevonden.</li>' : '<li class="emptyl"><akkoord-mascot follow></akkoord-mascot><span>Nog geen liedjes. Maak de eerste!</span></li>')) + '</ul>';
  } else $('sFilter').innerHTML = '';
  const ls = local.filter(s => match(s.body.slice(0, 200)));
  if (ls.length || !app.me) {
    h += `<h3>Op dit apparaat</h3><ul>` + (ls.map(s => {
      const p = parseSong(s.body);
      return item('l' + s.lid, p.title, p.artist, cur?.kind === 'local' && cur.lid === s.lid);
    }).join('') || '<li class="small pad">Nog geen liedjes.</li>') + '</ul>';
  }
  $('sList').innerHTML = h;
  $('sAnon').hidden = !!app.me;
}

async function refreshList() {
  if (!app.me) { band = []; drawList(); return }
  const r = await api<Info[]>('GET', '/api/songs');
  if (r.ok) { band = r.j; drawList(); drawHead() }
}

// ---------- open / save ----------
async function flush() { if (dirty) await save() }
function setText(t: string) { src().value = t; saved = t; dirty = false; viewing = null; $('histNote').hidden = true; src().readOnly = false; rerender() }
function showSong(on: boolean) { $('vSongs').classList.toggle('has-song', on) }

export async function openBand(id: number, push = true) {
  await flush();
  const r = await api<Doc>('GET', `/api/songs/${id}`);
  if (!r.ok) { status('Liedje niet gevonden.', true); return }
  cur = { kind: 'band', id, rev: r.j.rev };
  sheet = r.j.sheet ? { id: r.j.sheet.id, rev: r.j.sheet.rev, chords: r.j.sheet.chords } : { id: null, rev: 0, chords: [] };
  const i = band.findIndex(b => b.id === id); if (i >= 0) band[i] = r.j; else band.push(r.j);
  conflict = null; $('conflict').hidden = true;
  setText(r.j.body);
  if (push) history.pushState(null, '', `/liedjes/${id}`);
  const d = load<Draft | null>(LS_DRAFT + id, null);
  if (d && d.body !== r.j.body) {
    src().value = d.body; dirty = true; rerender();
    if (d.base === r.j.rev) { status('Niet-opgeslagen wijzigingen hersteld.'); queueSave() }
    else showConflict(r.j);
  } else { localStorage.removeItem(LS_DRAFT + id); status(`Bewaard door ${r.j.updated_by || 'onbekend'}`) }
  closeInspector(); showSong(true); drawList();
}

function openLocal(lid: string) {
  const s = local.find(x => x.lid === lid);
  if (!s) return;
  flush();
  cur = { kind: 'local', lid };
  sheet = { id: null, rev: 0, chords: s.grips ?? [] };
  conflict = null; $('conflict').hidden = true;
  setText(s.body);
  history.pushState(null, '', '/liedjes');
  status('Staat alleen op dit apparaat.');
  closeInspector(); showSong(true); drawList();
}

async function create(body: string) {
  await flush();
  if (app.me) {
    const r = await api<Doc>('POST', '/api/songs', { body });
    if (r.ok) { band.push(r.j); view.mode = 'edit'; saveView(); await openBand(r.j.id); src().focus(); return }
    toast('Aanmaken op de server lukte niet; het liedje staat nu op dit apparaat.');
  }
  const s = { lid: uid(), body, t: Date.now() };
  local.unshift(s); saveLocal(); view.mode = 'edit'; saveView(); openLocal(s.lid);
}

let saveT = 0;
function queueSave() { clearTimeout(saveT); saveT = window.setTimeout(save, 1200) }
async function save() {
  clearTimeout(saveT);
  if (!cur || !dirty || conflict || saving || viewing) return;
  const body = src().value;
  if (cur.kind === 'local') {
    const s = local.find(x => x.lid === (cur as any).lid);
    if (s) { s.body = body; s.t = Date.now(); saveLocal() }
    saved = body; dirty = false; status('Bewaard op dit apparaat.'); drawList(); return;
  }
  const c = cur;
  store(LS_DRAFT + c.id, { body, base: c.rev, t: Date.now() } satisfies Draft);
  saving = true; status('Opslaan…');
  const r = await api<any>('PUT', `/api/songs/${c.id}`, { body, base: c.rev });
  saving = false;
  if (cur !== c) return;
  if (r.ok) {
    c.rev = r.j.rev; saved = body; dirty = src().value !== body;
    if (!dirty) localStorage.removeItem(LS_DRAFT + c.id);
    const i = band.findIndex(s => s.id === c.id); if (i >= 0) band[i] = r.j;
    status('Opgeslagen.'); drawList();
    if (dirty) queueSave();
  } else if (r.status === 409) showConflict(r.j.current);
  else if (r.status === 401) status('Niet meer aangemeld; je tekst staat veilig op dit apparaat.', true);
  else { status('Offline? Je tekst staat veilig op dit apparaat; ik probeer het zo opnieuw.', true); mascot('shake'); saveT = window.setTimeout(save, 5000) }
}

let creating = false;
async function createFromTyping() {
  creating = true;
  const body = src().value;
  if (app.me) {
    const r = await api<Doc>('POST', '/api/songs', { body });
    if (r.ok) { band.push(r.j); cur = { kind: 'band', id: r.j.id, rev: r.j.rev }; saved = body; history.replaceState(null, '', `/liedjes/${r.j.id}`) }
  }
  if (!cur) { const s = { lid: uid(), body, t: Date.now() }; local.unshift(s); saveLocal(); cur = { kind: 'local', lid: s.lid }; saved = body }
  creating = false;
  dirty = src().value !== saved;
  status(dirty ? 'Niet opgeslagen…' : 'Opgeslagen.'); drawList();
  if (dirty) queueSave();
}

// ---------- the song's grepenset ----------
async function saveSheet(change: (chords: Grip[]) => Grip[]) {
  sheet.chords = change(sheet.chords);
  rerender();
  if (!cur) return;
  if (cur.kind === 'local') {
    const s = local.find(x => x.lid === (cur as any).lid);
    if (s) { s.grips = sheet.chords; saveLocal() }
    return;
  }
  const id = cur.id;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = sheet.id === null
      ? await api<any>('POST', `/api/songs/${id}/sheet`, { name: '', chords: sheet.chords })
      : await api<any>('PUT', `/api/sheets/${sheet.id}`, { name: '', chords: sheet.chords, rev: sheet.rev });
    if (cur?.kind !== 'band' || cur.id !== id) return;
    if (r.ok) { sheet.id = r.j.id; sheet.rev = r.j.rev; return }
    if (r.status === 409) { // someone else changed the grips: apply my change on top of theirs
      sheet.id = r.j.current.id; sheet.rev = r.j.current.rev; sheet.chords = change(r.j.current.chords); rerender(); continue;
    }
    toast('Greep opslaan lukte niet (offline?).', 5000, 'shake'); return;
  }
}

// ---------- chord inspector ----------
function chordPanel(sym: string, section: string | null) {
  let scope: string | null = section && sheet.chords.some(g => g.n === sym && g.s === section) ? section : null;
  let editing: FretEditor | null = null, draft: Grip | null = null;
  const fc = findChord(sym.replace(/\/[A-G][#b♯♭]?$/, ''));
  const lib = fc ? library(fc.r, fc.k) : [];
  let fam = 'Alle';
  const body = inspector(sym, () => { chordRedraw = null });
  const draw = () => {
    const r = resolve(sym, scope, sheet.chords, song);
    const picked = r.source === 'song' || r.source === 'section';
    const scopeLabel = scope ? `alleen ${scope}` : 'dit liedje';
    const srcTxt = r.source === 'section' ? `Gekozen voor ${scope}.` : r.source === 'song' ? 'Gekozen voor dit liedje.'
      : r.source === 'text' ? 'Uit de greeptabel in de tekst. Kies hieronder om hem vast te leggen.' : r.source === 'library' ? 'Voorstel: nog niet gekozen. Tik hieronder een greep.' : 'Dit akkoord ken ik niet; teken hem zelf.';
    inspTitle(showChord(sym, notation()) + (scope ? ` · ${scope}` : ''));
    body.innerHTML = (section ? `<div class="seg" role="group" aria-label="Geldt voor"><button class="${!scope ? 'on' : ''}" data-scope="">Hele liedje</button><button class="${scope ? 'on' : ''}" data-scope="1">Alleen ${esc(section)}</button></div>` : '') +
      `<p class="small">${srcTxt}</p><div class="detail"></div>` +
      `<div class="row acts">${editing ? `<button class="pri" data-a="savedraft">Gebruik voor ${esc(scopeLabel)}</button><button data-a="canceledit">Annuleren</button>`
        : `<button data-a="edit">Zelf aanpassen</button>${picked ? `<button data-a="clear">Keuze wissen</button>` : ''}`}</div>` +
      (lib.length && !editing ? `<h3>Bibliotheek</h3><p class="small">Tik een greep om hem te gebruiken voor ${esc(scopeLabel)}.</p><div class="vgrid">${gridHtml(lib, fam, r.grip, showChord(sym, notation()))}</div>` : '') +
      `<details class="lookc"><summary>Weergave</summary>${lookControls()}</details>`;
    const det = body.querySelector<HTMLElement>('.detail')!;
    if (editing) { editing = new FretEditor(det, draft ?? r.grip ?? { n: sym, b: 1, f: [0, 0, 0, 0, 0, 0], g: [0, 0, 0, 0, 0, 0] }, g => { draft = g }) }
    else if (r.grip) new Detail(det, { ...r.grip, n: showChord(sym, notation()) }, g => use({ ...g, n: sym }));
    else det.innerHTML = '';
  };
  const use = (g: Grip) => {
    saveSheet(chords => pick(chords, sym, g, scope));
    toast(`${sym}: greep gekozen voor ${scope ? scope : 'dit liedje'}.`, 5000, 'nod');
    editing = null; draft = null; draw();
  };
  body.onclick = e => {
    const t = e.target as HTMLElement;
    const sc = t.closest<HTMLElement>('[data-scope]');
    if (sc) { scope = sc.dataset.scope ? section : null; editing = null; draw(); return }
    const fm = t.closest<HTMLElement>('[data-fm]');
    if (fm) { fam = fm.dataset.fm!; draw(); return }
    const gi = t.closest<HTMLElement>('[data-i]');
    if (gi) { use(cpGrip(lib[+gi.dataset.i!].c)); return }
    const a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'edit') { editing = {} as any; draft = null; draw() }
    if (a === 'canceledit') { editing = null; draft = null; draw() }
    if (a === 'savedraft') use(draft ?? editing!.ed);
    if (a === 'clear') { saveSheet(chords => pick(chords, sym, null, scope)); toast(`${sym}: keuze gewist.`); draw() }
  };
  bindLook(body);
  draw();
  chordRedraw = draw;
}
let chordRedraw: (() => void) | null = null;
on('settings', () => { rerender(); if (inspectorOpen() && chordRedraw) chordRedraw() });

// ---------- conflicts ----------
function showConflict(current: Doc) {
  conflict = current;
  $('conflictT').textContent = `${current.updated_by || 'Iemand anders'} heeft dit liedje intussen aangepast. Wat wil je doen?`;
  $('conflict').hidden = false;
  status('Niet opgeslagen: conflict.', true);
  mascot('shake');
}

// ---------- polling ----------
export async function poll() {
  if (document.hidden || !app.me || !$('vSongs').classList.contains('active')) return;
  refreshList();
  if (cur?.kind !== 'band' || dirty || saving || conflict || viewing) return;
  const c = cur;
  const r = await api<Doc>('GET', `/api/songs/${c.id}`);
  if (!r.ok || cur !== c || dirty) return;
  const sh = r.j.sheet;
  if (sh && (sh.id !== sheet.id || sh.rev !== sheet.rev)) { sheet = { id: sh.id, rev: sh.rev, chords: sh.chords }; rerender(); chordRedraw?.() }
  if (r.j.rev === c.rev && r.j.body === saved) return;
  const sel = [src().selectionStart, src().selectionEnd];
  c.rev = r.j.rev; setText(r.j.body);
  src().setSelectionRange(sel[0], sel[1]);
  status(`Bijgewerkt door ${r.j.updated_by || 'iemand anders'}.`);
  mascot('nod');
}

// ---------- transpose ----------
function transpose(d: number) {
  if (viewing || !cur) return;
  const before = parseSong(src().value).chords;
  src().value = transposeSource(src().value, d);
  const after = parseSong(src().value).chords;
  src().dispatchEvent(new Event('input'));
  if (sheet.chords.length) saveSheet(chords => transposeSheet(chords, before, after, d));
}

// ---------- info + history (inspector) ----------
function infoPanel() {
  const b = inspector('Meer');
  const isBand = cur?.kind === 'band';
  b.innerHTML = `${isBand ? '<button data-a="hist">Geschiedenis</button>' : ''}<h3>Blad</h3>
    <div class="row"><label class="small">Max. pagina's <select data-v="maxPages">${[1, 2, 3, 4].map(v => `<option${settings.maxPages === v ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="small">Kolommen <select data-v="columns">${[['auto', 'Automatisch'], ['1', '1'], ['2', '2']].map(([v, l]) => `<option value="${v}"${settings.columns === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="small">Grepen <select data-v="grips">${[['top', 'Bovenaan'], ['sections', 'Per sectie'], ['off', 'Uit']].map(([v, l]) => `<option value="${v}"${settings.grips === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <p class="small">Meer opties (lettergrootte, papier, notatie…) onder <a href="/band" data-nav="band">Band → Weergave</a>. Ze gelden op dit apparaat voor alle liedjes.</p>
    <h3>Delen</h3>
    ${!isBand && app.me ? '<button class="pri" data-a="toband">Naar de band</button>' : ''}
    ${isBand ? '<p class="small">Dit liedje is van de band: iedereen ziet de nieuwste versie.</p>' : '<p class="small">Dit liedje staat alleen op dit apparaat.</p>'}
    <h3>Verwijderen</h3><button data-a="del">Liedje verwijderen</button>`;
  b.onchange = e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.v === 'maxPages') setSetting('maxPages', +t.value);
    else if (t.dataset.v) setSetting(t.dataset.v as any, t.value as any);
  };
  b.onclick = async e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (!t || !cur) return;
    if (t.dataset.a === 'hist') { historyPanel(); return }
    if (t.dataset.a === 'toband' && cur.kind === 'local') {
      const lid = cur.lid, ls = local.find(x => x.lid === lid);
      const r = await api<Doc>('POST', '/api/songs', { body: src().value });
      if (!r.ok) { toast('Delen met de band lukte niet.'); return }
      local = local.filter(s => s.lid !== lid); saveLocal(); dirty = false;
      band.push(r.j); await openBand(r.j.id);
      if (ls?.grips?.length) await saveSheet(() => ls.grips!);
      toast('Gedeeld met de band.', 5000, 'nod');
    }
    if (t.dataset.a === 'del') arm(t, 'Echt verwijderen?', async () => {
      if (!cur) return;
      if (cur.kind === 'band') {
        const id = cur.id, r = await api('DELETE', `/api/songs/${id}`);
        if (!r.ok) { toast('Verwijderen lukte niet.'); return }
        band = band.filter(s => s.id !== id); localStorage.removeItem(LS_DRAFT + id);
      } else { const lid = cur.lid; local = local.filter(s => s.lid !== lid); saveLocal() }
      cur = null; dirty = false; closeInspector(); showSong(false); history.pushState(null, '', '/liedjes');
      toast('Verwijderd.'); drawList(); openFirst();
    });
  };
}

async function historyPanel() {
  if (cur?.kind !== 'band') { toast('Geschiedenis is er alleen voor bandliedjes.'); return }
  await flush();
  const c = cur;
  const r = await api<{ id: number; author: string; created_at: number }[]>('GET', `/api/songs/${c.id}/revisions`);
  if (!r.ok) return;
  const fmt = (t: number) => new Date(t * 1000).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' });
  const b = inspector('Geschiedenis', () => { if (viewing) { viewing = null; src().readOnly = false; src().value = saved; $('histNote').hidden = true; rerender() } });
  b.innerHTML = `<ul class="hist">${r.j.map((v, i) => `<li><button data-r="${v.id}" data-l="${esc(fmt(v.created_at) + ' · ' + (v.author || '?'))}"><span>${esc(fmt(v.created_at))}${i === 0 ? ' (huidig)' : ''}</span><span class="small">${esc(v.author || '?')}</span></button></li>`).join('')}</ul>`;
  b.onclick = async e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
    if (!t || cur !== c) return;
    for (const x of b.querySelectorAll('.cur')) x.classList.remove('cur');
    t.classList.add('cur');
    const rid = +t.dataset.r!;
    if (rid === c.rev) { viewing = null; src().readOnly = false; src().value = saved; $('histNote').hidden = true; rerender(); return }
    const v = await api<{ body: string }>('GET', `/api/songs/${c.id}/revisions/${rid}`);
    if (!v.ok) return;
    viewing = { id: rid, body: v.j.body, label: t.dataset.l! };
    src().value = v.j.body; src().readOnly = true;
    $('histNote').innerHTML = `Je bekijkt de versie van ${esc(viewing.label)}. <button class="pri sm" data-h="restore">Deze versie terugzetten</button> <button class="sm" data-h="back">Terug naar huidig</button>`;
    $('histNote').hidden = false; rerender();
  };
}

// ---------- print + stage ----------
function doPrint() {
  render();
  const o = printOpts(), v = makeView();
  $('print').innerHTML = layout(v, printFrame(v), o, 'pt', 40).html;
  print();
}
let stagePage = 0, stagePages = 1, wake: any = null;
function stageRender() {
  const v = makeView(viewSemis);
  const frame: Frame = { width: innerWidth, height: innerHeight, margin: 18, gutter: 32, headRows: headRows(v.song) };
  const k = settings.stageScale;
  const o: FitOptions = { minFont: 12 * k, readable: 20 * k, maxFont: 46 * k, step: 1, columns: [1, 2, 3], charWidth: CW, lineHeight: 1.2 };
  const { f, html } = layout(v, frame, o, 'px', Math.max(56, Math.min(90, innerWidth / 14)));
  $('stageT').textContent = viewSemis ? `${viewSemis > 0 ? '+' : ''}${viewSemis}` : '±0';
  stagePage = Math.min(stagePage, f.pages - 1);
  $('stage').innerHTML = html;
  [...$('stage').children].forEach((p, i) => ((p as HTMLElement).hidden = i !== stagePage));
  $('stageP').textContent = f.pages > 1 ? `${stagePage + 1}/${f.pages}` : '';
  stagePages = f.pages;
  return f.pages;
}
// Auto page-turn: the song's length (Duur:/Length: m:ss, else 3:30) spread over
// the pages, scaled by a speed you can change live. Per device, per song.
let auto = 0, autoP = 0, autoLast = 0;
const speeds = load<Record<string, number>>('akkoord.stage.speed', {});
const songKey = () => cur?.kind === 'band' ? 'b' + cur.id : cur?.kind === 'local' ? 'l' + cur.lid : '-';
const speed = () => speeds[songKey()] ?? 1;
function songSeconds(): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec((song.meta.duration || '').trim());
  return m ? +m[1] * 60 + +m[2] : 210;
}
function drawAuto() {
  $('stagePlay').textContent = auto ? '❚❚' : '▶';
  $('stageSpd').textContent = Math.round(speed() * 100) + '%';
  $('stageBar').hidden = !auto;
  ($('stageBar').firstElementChild as HTMLElement).style.width = (autoP * 100).toFixed(1) + '%';
}
function autoTick() {
  const now = performance.now(), dt = (now - autoLast) / 1000; autoLast = now;
  autoP += dt * speed() / (songSeconds() / stagePages);
  if (autoP >= 1) {
    if (stagePage >= stagePages - 1) { autoP = 1; drawAuto(); autoStop(); return }
    autoP = 0; stagePage++; stageRender();
  }
  drawAuto();
}
function autoStart() { autoStop(); autoLast = performance.now(); auto = window.setInterval(autoTick, 200); drawAuto() }
function autoStop() { clearInterval(auto); auto = 0; drawAuto() }
function setSpeed(f: number) { speeds[songKey()] = Math.max(0.3, Math.min(3, Math.round(speed() * f * 20) / 20)); store('akkoord.stage.speed', speeds); drawAuto() }

async function stageOpen() {
  stagePage = 0; autoP = 0; drawAuto(); $('stage').hidden = false; $('stageNav').hidden = false; stageRender();
  ($('stageMascot') as any).play?.('sing');
  try { await document.documentElement.requestFullscreen?.() } catch { /* not allowed */ }
  try { wake = await (navigator as any).wakeLock?.request('screen') } catch { /* unsupported */ }
}
function stageClose() {
  autoStop(); viewSemis = 0;
  $('stage').hidden = true; $('stageNav').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  wake?.release?.(); wake = null;
}
function stageGo(d: number) { const n = stageRender(); stagePage = Math.max(0, Math.min(n - 1, stagePage + d)); autoP = 0; stageRender(); drawAuto() }

// ---------- wiring ----------
function chordFromEvent(e: Event): { sym: string; sec: string | null } | null {
  const t = e.target as HTMLElement;
  const s = t.closest<HTMLElement>('[data-sym]');
  if (s) return { sym: s.dataset.sym!, sec: s.dataset.sec || null };
  const c = t.closest<HTMLElement>('.ak-c[data-c]');
  if (c) return { sym: c.dataset.c!, sec: c.closest<HTMLElement>('[data-sec]')?.dataset.sec || null };
  return null;
}

function bind() {
  $('sList').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-k]');
    if (!b) return;
    const k = b.dataset.k!;
    if (k[0] === 'b') openBand(+k.slice(1)); else openLocal(k.slice(1));
  });
  $('sFilter').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-f]');
    if (b) { view.filter = b.dataset.f!; saveView(); drawList() }
  });
  $('sFind').addEventListener('input', drawList);
  $('sNew').onclick = () => create(NEW_SONG);
  $('sBack').onclick = () => { showSong(false); history.pushState(null, '', '/liedjes') };
  for (const b of document.querySelectorAll<HTMLElement>('button[data-mode]'))
    b.onclick = () => { view.mode = b.dataset.mode as any; saveView(); rerender(); if (view.mode === 'edit') src().focus() };
  $('sState').onchange = async () => {
    if (cur?.kind !== 'band') return;
    const id = cur.id, r = await api<Doc>('PATCH', `/api/songs/${id}`, { status: $<HTMLSelectElement>('sState').value });
    if (r.ok) { const i = band.findIndex(b => b.id === id); if (i >= 0) band[i] = r.j; drawList(); toast(`Status: ${statusLabel(r.j.status)}.`, 5000, 'nod') }
    else toast('Status opslaan lukte niet.', 5000, 'shake');
  };
  $('sDn').onclick = () => transpose(-1);
  $('sUp').onclick = () => transpose(1);
  $('sInfo').onclick = infoPanel;
  $('sStage').onclick = stageOpen;
  $('sPrint').onclick = doPrint;
  $('strip').addEventListener('click', e => { const c = chordFromEvent(e); if (c) chordPanel(c.sym, c.sec) });
  $('pages').addEventListener('click', e => {
    const c = chordFromEvent(e); if (!c) return;
    if ($('vSongs').classList.contains('transformed')) { toast('Je ziet de klinkende akkoorden. Kies grepen in de strook hierboven.'); return }
    chordPanel(c.sym, c.sec);
  });
  src().addEventListener('input', () => {
    if (viewing) return;
    if (!cur) { if (!creating) createFromTyping(); rerender(); return }
    dirty = src().value !== saved;
    status(dirty ? 'Niet opgeslagen…' : 'Opgeslagen.');
    rerender(); queueSave();
  });
  $('cMine').onclick = async () => {
    if (!conflict || cur?.kind !== 'band') return;
    cur.rev = conflict.rev; conflict = null; $('conflict').hidden = true;
    dirty = true; await save();
  };
  $('cTheirs').onclick = () => {
    if (!conflict || cur?.kind !== 'band') return;
    local.unshift({ lid: uid(), body: src().value, t: Date.now(), grips: sheet.chords }); saveLocal();
    localStorage.removeItem(LS_DRAFT + cur.id);
    const theirs = conflict; conflict = null; $('conflict').hidden = true;
    cur.rev = theirs.rev; setText(theirs.body);
    status('Hun versie geladen. Jouw versie staat onder “Op dit apparaat”.'); drawList();
  };
  $('histNote').addEventListener('click', async e => {
    const h = (e.target as HTMLElement).closest<HTMLElement>('[data-h]')?.dataset.h;
    if (h === 'back') { viewing = null; src().readOnly = false; src().value = saved; $('histNote').hidden = true; rerender() }
    if (h === 'restore' && viewing) {
      const body = viewing.body; viewing = null; $('histNote').hidden = true; src().readOnly = false; closeInspector();
      src().value = body; dirty = body !== saved; rerender(); await save();
      toast('Oude versie teruggezet (als nieuwe versie; niets is weg).', 5000, 'nod');
    }
  });
  $('stageX').onclick = stageClose;
  $('stageDn').onclick = () => { viewSemis = Math.max(-11, viewSemis - 1); stageRender() };
  $('stageUp').onclick = () => { viewSemis = Math.min(11, viewSemis + 1); stageRender() };
  $('stagePlay').onclick = () => auto ? autoStop() : autoStart();
  $('stageSlow').onclick = () => setSpeed(1 / 1.1);
  $('stageFast').onclick = () => setSpeed(1.1);
  $('stage').addEventListener('click', e => stageGo(e.clientX > innerWidth / 2 ? 1 : -1));
  addEventListener('keydown', e => {
    if ($('stage').hidden) return;
    if (e.key === 'Escape') stageClose();
    else if (e.key === 'p' || e.key === 'P') auto ? autoStop() : autoStart();
    else if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); stageGo(1) }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); stageGo(-1) }
  });
  addEventListener('resize', () => { rerender(); if (!$('stage').hidden) stageRender() });
  document.addEventListener('fullscreenchange', () => { if (!$('stage').hidden) stageRender() });
  addEventListener('beforeunload', e => { if (dirty) { save(); if (cur?.kind === 'local') return; e.preventDefault() } });
  addEventListener('visibilitychange', () => { if (document.hidden) save(); else poll() });
  setInterval(poll, 20000);
  on('me', () => { refreshList() });
}

function openFirst() {
  if (innerWidth > 900) {
    if (app.me && band.length) return openBand([...band].sort((a, b) => b.updated_at - a.updated_at)[0].id, false);
    if (local.length) return openLocal(local[0].lid);
  }
  if (cur || creating) return; // typed before loading finished: keep it
  setText(NEW_SONG); showSong(innerWidth > 900);
  status('Begin met typen om een liedje te maken.');
}

/** Route entry: /liedjes or /liedjes/<id>. */
export async function showSongs(id: number | null) {
  await refreshList();
  drawList();
  if (id && app.me) { if (cur?.kind !== 'band' || cur.id !== id) await openBand(id, false); else showSong(true) }
  else if (!cur) await openFirst();
  else showSong(false);
  rerender();
}

/** For other views ("toevoegen aan liedje"): band songs list. */
export const bandSongs = () => band;
export async function loadBandSongs() { await refreshList(); return band }
export async function addGripToSong(id: number, g: Grip) {
  const r = await api<Doc>('GET', `/api/songs/${id}`);
  if (!r.ok) return false;
  const change = (c: Grip[]) => pick(c, g.n, g, null);
  let sh = r.j.sheet;
  for (let i = 0; i < 3; i++) {
    const res = sh ? await api<any>('PUT', `/api/sheets/${sh.id}`, { name: '', chords: change(sh.chords), rev: sh.rev })
      : await api<any>('POST', `/api/songs/${id}/sheet`, { name: '', chords: change([]) });
    if (res.ok) { if (cur?.kind === 'band' && cur.id === id) { sheet = { id: res.j.id, rev: res.j.rev, chords: res.j.chords }; rerender() } return true }
    if (res.status !== 409) return false;
    sh = res.j.current;
  }
  return false;
}
