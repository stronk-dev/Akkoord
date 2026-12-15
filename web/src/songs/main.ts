// Songs page: list, text editor with live A4 preview, print, stage, history.
// Song text is the source of truth; everything shown is derived from it.

import { parseSong, arranged, type Song } from '../song/parse.ts';
import { fit, a4, headRows, PRINT, type FitOptions, type Frame, type Fit } from '../song/layout.ts';
import { renderPages, PAGE_CSS } from '../song/render.ts';
import { transposeSource, NEW_SONG } from '../song/edit.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const src = $<HTMLTextAreaElement>('src');
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface Me { id: number; name: string; workspace: { id: number; name: string } }
interface Info { id: number; title: string; artist: string; key: string; capo: number; rev: number; updated_at: number; updated_by: string }
interface Doc extends Info { body: string }
interface LocalSong { lid: string; body: string; t: number }
interface Draft { body: string; base: number; t: number }
type Cur = { kind: 'band'; id: number; rev: number } | { kind: 'local'; lid: string };

async function api<T = any>(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; j: T }> {
  try {
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json', 'X-Akkoord': '1' } : { 'X-Akkoord': '1' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let j: any = null;
    try { j = await r.json() } catch { /* empty */ }
    return { ok: r.ok, status: r.status, j };
  } catch { return { ok: false, status: 0, j: null as T } }
}

// ---------- local storage (device-only songs, unsaved drafts) ----------
const LS_LOCAL = 'akkoord.songs.v1', LS_DRAFT = 'akkoord.songs.draft.', LS_VIEW = 'akkoord.songs.view';
const loadJSON = <T>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? '') ?? d } catch { return d } };
const saveJSON = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* full */ } };
let local: LocalSong[] = loadJSON(LS_LOCAL, []);
const saveLocal = () => saveJSON(LS_LOCAL, local);
const view = loadJSON(LS_VIEW, { maxp: '2', cols: 'auto' });

// ---------- state ----------
let me: Me | null = null;
let band: Info[] = [];
let cur: Cur | null = null;
let saved = ''; // text last confirmed saved (band) / stored (local)
let dirty = false, saving = false;
let conflict: Doc | null = null;
let viewing: { id: number; body: string; label: string } | null = null;

function status(t: string, warn = false) { const s = $('status'); s.textContent = t; s.classList.toggle('warn', warn) }

// ---------- layout & preview ----------
const MONO = 'ui-monospace,Menlo,Consolas,"Courier New",monospace';
const CW = (() => {
  const c = document.createElement('canvas').getContext('2d')!;
  c.font = `100px ${MONO}`;
  return (c.measureText('M'.repeat(20)).width / 2000) * 1.01; // tiny safety margin
})();
$('pagecss').textContent = PAGE_CSS.replace('var(--mono,ui-monospace,Menlo,Consolas,"Courier New",monospace)', MONO);

function printOpts(): FitOptions {
  const c = $<HTMLSelectElement>('cols').value;
  return { ...PRINT, charWidth: CW, maxPages: +$<HTMLSelectElement>('maxp').value, columns: c === 'auto' ? [1, 2] : [+c] };
}

let last: { song: Song; f: Fit; frame: Frame; o: FitOptions } | null = null;
function render() {
  const text = viewing ? viewing.body : src.value;
  const song = parseSong(text);
  const frame = a4(headRows(song)), o = printOpts();
  const f = fit(arranged(song), frame, o);
  last = { song, f, frame, o };
  const pageW = frame.width * 4 / 3, pageH = frame.height * 4 / 3; // pt -> CSS px
  const box = $('pages');
  const s = Math.min(1, (box.clientWidth - 32) / pageW);
  const html = renderPages(song, f, frame, o, 'pt');
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  box.replaceChildren(...[...tmp.children].map(p => {
    const w = document.createElement('div');
    w.style.cssText = `width:${pageW * s}px;height:${pageH * s}px;flex:none`;
    (p as HTMLElement).classList.add('pw');
    (p as HTMLElement).style.transform = `scale(${s})`;
    w.append(p);
    return w;
  }));
  $('info').textContent = `${f.pages} pagina${f.pages > 1 ? "'s" : ''} · ${f.columns} kolom${f.columns > 1 ? 'men' : ''} · ${f.font}pt`;
  const w: string[] = [];
  if (f.over) w.push(`past niet op ${o.maxPages} pagina${o.maxPages! > 1 ? "'s" : ''}`);
  if (f.split) w.push('lange secties zijn bij witregels gesplitst');
  else if (f.font < PRINT.readable) w.push('kleine letters door lange regels');
  w.push(...song.warnings);
  $('warn').textContent = w.length ? ' · ' + w.join(' · ') : '';
  document.title = `${song.title || 'Liedjes'} · Akkoord`;
}
let rq = 0;
const rerender = () => { cancelAnimationFrame(rq); rq = requestAnimationFrame(render) };
addEventListener('resize', rerender);
for (const id of ['maxp', 'cols']) {
  const el = $<HTMLSelectElement>(id);
  el.value = (view as any)[id];
  el.onchange = () => { (view as any)[id] = el.value; saveJSON(LS_VIEW, view); rerender() };
}

// ---------- list ----------
function drawList() {
  const q = $<HTMLInputElement>('find').value.trim().toLowerCase();
  const match = (t: string) => !q || t.toLowerCase().includes(q);
  const item = (key: string, title: string, sub: string, on: boolean) =>
    `<li><button data-k="${key}" class="${on ? 'cur' : ''}"><b>${esc(title || 'Naamloos')}</b><span class="small">${esc(sub)}</span></button></li>`;
  let h = '';
  if (me) {
    const bs = band.filter(s => match(s.title + ' ' + s.artist));
    h += `<h3>${esc(me.workspace.name)}</h3><ul>` + (bs.map(s => item('b' + s.id, s.title, [s.artist, s.key].filter(Boolean).join(' · '),
      cur?.kind === 'band' && cur.id === s.id)).join('') || '<li class="small">Nog geen liedjes.</li>') + '</ul>';
  }
  const ls = local.filter(s => match(s.body.slice(0, 200)));
  if (ls.length || !me) {
    h += `<h3>Op dit apparaat</h3><ul>` + (ls.map(s => {
      const p = parseSong(s.body);
      return item('l' + s.lid, p.title, p.artist, cur?.kind === 'local' && cur.lid === s.lid);
    }).join('') || '<li class="small">Nog geen liedjes.</li>') + '</ul>';
  }
  $('lists').innerHTML = h;
  $('anon').hidden = !!me;
  $('toBand').hidden = !(me && cur?.kind === 'local');
  $('who').textContent = me ? `${me.name} · ${me.workspace.name}` : 'Niet aangemeld';
}
$('lists').addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-k]');
  if (!b) return;
  const k = b.dataset.k!;
  if (k[0] === 'b') openBand(+k.slice(1)); else openLocal(k.slice(1));
});
$('find').addEventListener('input', drawList);

async function refreshList() {
  if (!me) return;
  const r = await api<Info[]>('GET', '/api/songs');
  if (r.status === 401) { me = null; drawList(); return }
  if (r.ok) { band = r.j; drawList() }
}

// ---------- open / save ----------
async function flush() { if (dirty) await save() }

function setText(t: string) { src.value = t; saved = t; dirty = false; viewing = null; closeHistory(); rerender() }

async function openBand(id: number) {
  await flush();
  const r = await api<Doc>('GET', `/api/songs/${id}`);
  if (!r.ok) { status('Liedje niet gevonden.', true); return }
  cur = { kind: 'band', id, rev: r.j.rev };
  conflict = null; $('conflict').hidden = true;
  setText(r.j.body);
  history.replaceState(null, '', `/songs/${id}`);
  // Unsaved text from an earlier visit (offline, closed tab)?
  const d = loadJSON<Draft | null>(LS_DRAFT + id, null);
  if (d && d.body !== r.j.body) {
    src.value = d.body; dirty = true; rerender();
    if (d.base === r.j.rev) { status('Niet-opgeslagen wijzigingen hersteld.'); queueSave() }
    else showConflict(r.j);
  } else { localStorage.removeItem(LS_DRAFT + id); status(`Laatst bewaard door ${r.j.updated_by || 'onbekend'}`) }
  drawList();
}

async function openLocal(lid: string) {
  await flush();
  const s = local.find(x => x.lid === lid);
  if (!s) return;
  cur = { kind: 'local', lid };
  conflict = null; $('conflict').hidden = true;
  setText(s.body);
  history.replaceState(null, '', '/songs');
  status('Staat alleen op dit apparaat.');
  drawList();
}

async function create(body: string) {
  await flush();
  if (me) {
    const r = await api<Doc>('POST', '/api/songs', { body });
    if (r.ok) { band.push(r.j); await openBand(r.j.id); return }
    status('Aanmaken op de server lukte niet; het liedje staat nu op dit apparaat.', true);
  }
  const s = { lid: Math.random().toString(36).slice(2, 10), body, t: Date.now() };
  local.unshift(s); saveLocal(); await openLocal(s.lid);
}
$('new').onclick = () => create(NEW_SONG);

let saveT = 0;
function queueSave() { clearTimeout(saveT); saveT = window.setTimeout(save, 1200) }

async function save() {
  clearTimeout(saveT);
  if (!cur || !dirty || conflict || saving || viewing) return;
  const body = src.value;
  if (cur.kind === 'local') {
    const s = local.find(x => x.lid === cur!.lid);
    if (s) { s.body = body; s.t = Date.now(); saveLocal() }
    saved = body; dirty = false; status('Bewaard op dit apparaat.'); drawList(); return;
  }
  const c = cur;
  saveJSON(LS_DRAFT + c.id, { body, base: c.rev, t: Date.now() } satisfies Draft);
  saving = true; status('Opslaan…');
  const r = await api<any>('PUT', `/api/songs/${c.id}`, { body, base: c.rev });
  saving = false;
  if (cur !== c) return; // switched songs meanwhile; draft keeps the text
  if (r.ok) {
    c.rev = r.j.rev; saved = body; dirty = src.value !== body;
    if (!dirty) localStorage.removeItem(LS_DRAFT + c.id);
    const i = band.findIndex(s => s.id === c.id);
    if (i >= 0) band[i] = r.j;
    status('Opgeslagen.'); drawList();
    if (dirty) queueSave();
  } else if (r.status === 409) showConflict(r.j.current);
  else if (r.status === 401) { status('Niet meer aangemeld; je tekst staat veilig op dit apparaat.', true); me = null; drawList() }
  else { status('Offline? Je tekst staat veilig op dit apparaat; ik probeer het zo opnieuw.', true); saveT = window.setTimeout(save, 5000) }
}

// First keystroke in an empty editor creates the song; keep typing meanwhile.
let creating = false;
async function createFromTyping() {
  creating = true;
  const body = src.value;
  if (me) {
    const r = await api<Doc>('POST', '/api/songs', { body });
    if (r.ok) {
      band.push(r.j); cur = { kind: 'band', id: r.j.id, rev: r.j.rev }; saved = body;
      history.replaceState(null, '', `/songs/${r.j.id}`);
    }
  }
  if (!cur) {
    const s = { lid: Math.random().toString(36).slice(2, 10), body, t: Date.now() };
    local.unshift(s); saveLocal(); cur = { kind: 'local', lid: s.lid }; saved = body;
  }
  creating = false;
  dirty = src.value !== saved;
  status(dirty ? 'Niet opgeslagen…' : 'Opgeslagen.'); drawList();
  if (dirty) queueSave();
}

src.addEventListener('input', () => {
  if (viewing) return;
  if (!cur) { if (!creating) createFromTyping(); rerender(); return }
  dirty = src.value !== saved;
  status(dirty ? 'Niet opgeslagen…' : 'Opgeslagen.');
  rerender(); queueSave();
});
addEventListener('beforeunload', e => { if (dirty) { save(); if (cur?.kind === 'local') return; e.preventDefault() } });
addEventListener('visibilitychange', () => { if (document.hidden) save(); else poll() });

// ---------- conflicts ----------
function showConflict(current: Doc) {
  conflict = current;
  $('conflictT').textContent = `${current.updated_by || 'Iemand anders'} heeft dit liedje intussen aangepast. Wat wil je doen?`;
  $('conflict').hidden = false;
  status('Niet opgeslagen: conflict.', true);
}
$('cMine').onclick = async () => {
  if (!conflict || cur?.kind !== 'band') return;
  cur.rev = conflict.rev; conflict = null; $('conflict').hidden = true; // theirs stays in history
  dirty = true; await save();
};
$('cTheirs').onclick = async () => {
  if (!conflict || cur?.kind !== 'band') return;
  const mine = src.value, id = cur.id;
  local.unshift({ lid: Math.random().toString(36).slice(2, 10), body: mine, t: Date.now() }); saveLocal();
  localStorage.removeItem(LS_DRAFT + id);
  const theirs = conflict; conflict = null; $('conflict').hidden = true;
  cur.rev = theirs.rev; setText(theirs.body);
  status('Hun versie geladen. Jouw versie staat onder “Op dit apparaat”.'); drawList();
};

// ---------- polling for others' edits ----------
async function poll() {
  if (document.hidden || !me) return;
  refreshList();
  if (cur?.kind !== 'band' || dirty || saving || conflict || viewing) return;
  const c = cur;
  const r = await api<Doc>('GET', `/api/songs/${c.id}`);
  if (!r.ok || cur !== c || dirty || r.j.rev === c.rev && r.j.body === saved) return;
  const sel = [src.selectionStart, src.selectionEnd];
  c.rev = r.j.rev; setText(r.j.body);
  src.setSelectionRange(sel[0], sel[1]);
  status(`Bijgewerkt door ${r.j.updated_by || 'iemand anders'}.`);
}
setInterval(poll, 20000);

// ---------- transpose / band / delete ----------
function transpose(d: number) {
  if (viewing) return;
  src.value = transposeSource(src.value, d);
  src.dispatchEvent(new Event('input'));
}
$('tdn').onclick = () => transpose(-1);
$('tup').onclick = () => transpose(1);

$('toBand').onclick = async () => {
  if (!me || cur?.kind !== 'local') return;
  const lid = cur.lid;
  const r = await api<Doc>('POST', '/api/songs', { body: src.value });
  if (!r.ok) { status('Delen met de band lukte niet.', true); return }
  local = local.filter(s => s.lid !== lid); saveLocal(); dirty = false;
  band.push(r.j); await openBand(r.j.id); status('Gedeeld met de band.');
};

let delArm = 0;
$('del').onclick = async () => {
  if (!cur) return;
  if (!delArm) { $('del').textContent = 'Echt verwijderen?'; delArm = window.setTimeout(() => { delArm = 0; $('del').textContent = 'Verwijderen' }, 4000); return }
  clearTimeout(delArm); delArm = 0; $('del').textContent = 'Verwijderen';
  if (cur.kind === 'band') {
    const id = cur.id;
    const r = await api('DELETE', `/api/songs/${id}`);
    if (!r.ok) { status('Verwijderen lukte niet.', true); return }
    band = band.filter(s => s.id !== id); localStorage.removeItem(LS_DRAFT + id);
  } else { const lid = cur.lid; local = local.filter(s => s.lid !== lid); saveLocal() }
  cur = null; dirty = false; setText(''); history.replaceState(null, '', '/songs');
  status('Verwijderd.'); drawList(); openFirst();
};

// ---------- history ----------
function closeHistory() {
  $('hist').hidden = true; $('histNote').hidden = true; $('histB').classList.remove('on'); $('histB').setAttribute('aria-pressed', 'false');
  src.readOnly = false;
}
$('histB').onclick = async () => {
  if (!$('hist').hidden) { viewing = null; closeHistory(); rerender(); return }
  if (cur?.kind !== 'band') { status('Geschiedenis is er alleen voor bandliedjes.'); return }
  await flush();
  const r = await api<{ id: number; author: string; created_at: number; size: number }[]>('GET', `/api/songs/${cur.id}/revisions`);
  if (!r.ok) return;
  const fmt = (t: number) => new Date(t * 1000).toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' });
  $('histL').innerHTML = r.j.map((v, i) =>
    `<li><button data-r="${v.id}" data-l="${esc(fmt(v.created_at) + ' · ' + (v.author || '?'))}" class="${i === 0 ? 'cur' : ''}"><span>${esc(fmt(v.created_at))}${i === 0 ? ' (huidig)' : ''}</span><span class="small">${esc(v.author || '?')}</span></button></li>`).join('');
  $('hist').hidden = false; $('histB').classList.add('on'); $('histB').setAttribute('aria-pressed', 'true');
};
$('histL').addEventListener('click', async e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
  if (!b || cur?.kind !== 'band') return;
  const rid = +b.dataset.r!;
  if (rid === cur.rev) { viewing = null; src.readOnly = false; src.value = saved; $('histNote').hidden = true; rerender(); return }
  const r = await api<{ body: string }>('GET', `/api/songs/${cur.id}/revisions/${rid}`);
  if (!r.ok) return;
  viewing = { id: rid, body: r.j.body, label: b.dataset.l! };
  src.value = r.j.body; src.readOnly = true;
  $('histNote').innerHTML = `Je bekijkt de versie van ${esc(viewing.label)}. <button id="restore" class="pri">Deze versie terugzetten</button> <button id="back">Terug naar huidig</button>`;
  $('histNote').hidden = false; rerender();
});
$('histNote').addEventListener('click', async e => {
  const id = (e.target as HTMLElement).id;
  if (id === 'back') { viewing = null; src.readOnly = false; src.value = saved; $('histNote').hidden = true; rerender() }
  if (id === 'restore' && viewing) {
    const body = viewing.body; viewing = null; closeHistory();
    src.value = body; dirty = body !== saved; rerender(); await save();
    status('Oude versie teruggezet (als nieuwe versie; niets is weg).');
  }
});

// ---------- print ----------
$('printB').onclick = () => {
  render();
  if (!last) return;
  $('print').innerHTML = renderPages(last.song, last.f, last.frame, last.o, 'pt');
  print();
};

// ---------- stage ----------
let stagePage = 0, wake: any = null;
function stageRender() {
  const song = parseSong(viewing ? viewing.body : src.value);
  const frame: Frame = { width: innerWidth, height: innerHeight, margin: 18, gutter: 32, headRows: song.title ? 3.2 : 0 };
  const o: FitOptions = { minFont: 12, readable: 20, maxFont: 46, step: 1, columns: [1, 2, 3], charWidth: CW, lineHeight: 1.2 };
  const f = fit(arranged(song), frame, o);
  stagePage = Math.min(stagePage, f.pages - 1);
  $('stage').innerHTML = renderPages(song, f, frame, o, 'px');
  [...$('stage').children].forEach((p, i) => ((p as HTMLElement).hidden = i !== stagePage));
  $('stageP').textContent = f.pages > 1 ? `${stagePage + 1}/${f.pages}` : '';
  return f.pages;
}
async function stageOpen() {
  stagePage = 0; $('stage').hidden = false; $('stageNav').hidden = false; stageRender();
  try { await document.documentElement.requestFullscreen?.() } catch { /* not allowed */ }
  try { wake = await (navigator as any).wakeLock?.request('screen') } catch { /* unsupported */ }
}
function stageClose() {
  $('stage').hidden = true; $('stageNav').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  wake?.release?.(); wake = null;
}
function stageGo(d: number) { const n = stageRender(); stagePage = Math.max(0, Math.min(n - 1, stagePage + d)); stageRender() }
$('stageB').onclick = stageOpen;
$('stageX').onclick = stageClose;
$('stage').addEventListener('click', e => stageGo(e.clientX > innerWidth / 2 ? 1 : -1));
addEventListener('keydown', e => {
  if ($('stage').hidden) return;
  if (e.key === 'Escape') stageClose();
  else if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); stageGo(1) }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); stageGo(-1) }
});
addEventListener('resize', () => { if (!$('stage').hidden) stageRender() });
document.addEventListener('fullscreenchange', () => { if (!$('stage').hidden) stageRender() });

// ---------- start ----------
function openFirst() {
  if (me && band.length) return openBand(band[0].id);
  if (local.length) return openLocal(local[0].lid);
  cur = null; setText(NEW_SONG); status('Begin met typen om een liedje te maken.');
}

(async () => {
  const r = await api<Me>('GET', '/api/me');
  if (r.ok) { me = r.j; await refreshList() }
  drawList();
  const m = /^\/songs\/(\d+)$/.exec(location.pathname);
  if (m && me) await openBand(+m[1]); else await openFirst();
})();
