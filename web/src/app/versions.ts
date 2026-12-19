// Song versions (DESIGN §4b): one song, several named versions, each with
// its own text, grips and history. One is the Bandversie: what the song's
// id reads (setlists, Podium and Meespelen from a setlist, share links). The
// switcher next to the title, Nieuwe versie, Maak dit de bandversie, Oude
// versies and Samenvoegen als versies live here; songs.ts opens and saves.

import { $, esc, api, toast, undoToast, menu, inspector, closeInspector, modal, arm, load, store, tier, band as bandSlug, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { dupeGroups, dupeKey, type DupeGroup } from './dupes.ts';
import { verb } from './touch.ts';

export interface Version { id: number; name: string; band: boolean; old?: number; rev: number; title: string; key: string; updated_at: number; updated_by: string; fork_of?: number; fork_rev?: number; created_at: number }
export interface Merge { id: number; song: number; from: number; name: string; by: string; at: number; undoable: boolean }
export interface VerList { song: number; band: number; versions: Version[]; merges: Merge[] }
type Counts = { chapters: number; takes: number; tracks: number; threads: number; setlist_items: number; played: number; favourites: number; refs: number; share_links: number; versions: number };
type Brief = { id: number; title: string; artist: string; key: string; versions: number; status: string };

export interface VerHost {
  /** The open band song: its id, the version shown (undefined: the Bandversie) and the head revision shown. */
  cur(): { id: number; v?: number; rev: number } | null;
  open(id: number, v?: number): Promise<void>;
  flush(): Promise<boolean>;
  history(): Promise<void>;
  songs(): { id: number; title: string; artist: string; updated_at: number; versions?: number }[];
  refresh(): Promise<void>;
}

let host: VerHost;
let vl: VerList | null = null;

export const versionList = () => vl;
export const liveVersions = () => (vl?.versions ?? []).filter(v => !v.old);
const oldVersions = () => (vl?.versions ?? []).filter(v => v.old);
const nameOf = (id: number) => vl?.versions.find(v => v.id === id)?.name ?? '';
const bandName = () => vl?.versions.find(v => v.band)?.name ?? 'de bandversie';
const when = (t: number) => new Date(t * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });

/** The version on screen (null: the song has no versions). */
export function shownVersion(): Version | null {
  const c = host?.cur();
  if (!c || !vl || vl.song !== c.id || !vl.versions.length) return null;
  return vl.versions.find(v => (c.v ? v.id === c.v : v.band)) ?? null;
}

export async function loadVersions(id: number): Promise<VerList | null> {
  const r = await api<VerList>('GET', `/api/songs/${id}/versions`, undefined, true);
  vl = r.ok ? r.j : null;
  return vl;
}
export function clearVersions() { vl = null; drawVersions() }

// ---------- the switcher and the note under the bar ----------
export function drawVersions() {
  if (!host) return;
  const chip = $('sVer'), note = $('verNote'), c = host.cur();
  const v = shownVersion(), alt = !!v && !v.band;
  chip.hidden = !v || (liveVersions().length < 2 && !alt && !oldVersions().length);
  if (v) {
    chip.classList.toggle('alt', alt);
    chip.innerHTML = `${icon('branch')}<span><span class="k">Versie: </span>${esc(v.name)}</span>${icon('down')}`;
    chip.setAttribute('aria-label', `Versie: ${v.name}. Andere versie kiezen`);
    chip.dataset.tip = alt ? `Je bekijkt ${v.name}; de bandversie is ${bandName()}. ${verb('click')} voor de andere versies.` : `${v.name} is de bandversie. ${verb('click')} voor de andere versies.`;
  }
  $('edFork').hidden = !c;
  let html = '';
  if (alt) {
    html = `${icon('branch')}<span class="vt">Je bekijkt <b>${esc(v!.name)}</b>${v!.old ? ' (een oude versie)' : ''}. De bandversie is <b>${esc(bandName())}</b>: die opent standaard en gaat mee in setlijsten en deellinks.</span>
      <button class="sm" data-vn="back">Naar de bandversie</button><button class="pri sm" data-vn="band">Maak dit de bandversie</button>`;
  } else if (c) {
    const g = dupeOf(c.id);
    if (g) {
      const n = g.ids.length - 1;
      html = `${icon('merge')}<span class="vt">Er ${n === 1 ? 'staat nog een' : `staan nog ${n} keer`} <b>${esc(g.title)}</b> in de lijst${g.how === 'title' ? ' (andere artiest)' : ''}. Eén liedje met versies?</span>
        <button class="sm" data-vn="nodupe">Niet hetzelfde</button><button class="pri sm" data-vn="merge">Samenvoegen als versies…</button>`;
    }
  }
  if (note.dataset.html !== html) { note.dataset.html = html; note.innerHTML = html }
  note.hidden = !html;
}

function versionMenu() {
  const c = host.cur(), cur = shownVersion();
  if (!c || !cur) return;
  const items: CtxItem[] = [...liveVersions().map((v): CtxItem => ({
    label: v.name, icon: 'branch', hint: v.band ? 'bandversie' : '', on: v.id === cur.id,
    run: () => { if (v.id !== cur.id) void host.open(c.id, v.band ? undefined : v.id) },
  }))];
  if (cur.old) items.push({ label: cur.name, icon: 'archive', hint: 'oude versie', on: true, run: () => {} });
  items.push('-');
  if (!cur.band) items.push({ label: 'Maak dit de bandversie', icon: 'check', run: () => void makeBand(cur.id) });
  items.push({ label: 'Geschiedenis van deze versie', icon:'list', run: () => void host.history() },
    { label: 'Nieuwe versie…', icon: 'plus', run: () => void forkVersion() },
    { label: 'Alle versies' + (oldVersions().length ? ` en oude versies (${oldVersions().length})` : ''), icon: 'layers', run: () => void versionsPanel() });
  menu($('sVer'), items, 'Versies');
}

export function initVersions(h: VerHost) {
  host = h;
  $('sVer').onclick = () => versionMenu();
  $('edFork').onclick = () => void forkVersion();
  $('verNote').onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-vn]'), c = host.cur();
    if (!b || !c) return;
    const a = b.dataset.vn;
    if (a === 'back') void host.open(c.id);
    else if (a === 'band' && c.v) void makeBand(c.v);
    else if (a === 'merge') { const g = dupeOf(c.id); if (g) void mergeDialog(c.id, g.ids.find(x => x !== c.id)!) }
    else if (a === 'nodupe') { const g = dupeOf(c.id); if (g) dismissDupe(g) }
  };
}

// ---------- Nieuwe versie ----------
/** A copy of the version on screen (text and grips) as a new named version; the Bandversie stays. */
export async function forkVersion() {
  const c = host.cur();
  if (!c) return;
  if (!await host.flush()) return;
  const from = shownVersion();
  const n = (vl?.versions.length || 1) + 1;
  const name = await modal({ title: 'Nieuwe versie', icon: 'branch', field: { label: 'Naam van de nieuwe versie', value: `Versie ${n}` },
    note: `Een kopie van ${from ? `<b>${esc(from.name)}</b>` : 'dit liedje'} (tekst en grepen) om mee te spelen, met een eigen geschiedenis. De bandversie blijft zoals hij is; je kunt de nieuwe later de bandversie maken. Opnames, Overleg en Gespeeld blijven bij het liedje.`,
    ok: 'Versie maken' });
  if (typeof name !== 'string') return;
  const now = host.cur();
  if (now?.id !== c.id || now.v !== c.v) return;
  const r = await api<Version>('POST', `/api/songs/${c.id}/versions`, { from: c.v ?? 0, base: c.rev, name });
  if (r.status === 409) { toast('Niet gemaakt: het liedje is net gewijzigd. Er is niets veranderd; probeer het nog eens.', 7000, 'shake'); await host.open(c.id, c.v); return }
  if (!r.ok) { toast('Nieuwe versie maken lukte niet (offline?).', 5000, 'shake'); return }
  const made = r.j;
  await host.refresh();
  await host.open(c.id, made.id);
  undoToast(`Nieuwe versie ${made.name}. De bandversie is niet veranderd.`, async () => {
    let u = await api('DELETE', `/api/songs/${c.id}/versions/${made.id}`, undefined, true);
    if (u.status === 403) u = await api('PATCH', `/api/songs/${c.id}/versions/${made.id}`, { old: true });
    if (!u.ok) { toast('Ongedaan maken lukte niet.', 5000, 'shake'); return }
    await host.refresh(); await host.open(c.id, c.v);
    toast(u.status === 200 && tier() === 'lid' ? 'Ongedaan gemaakt.' : 'Ongedaan gemaakt: de versie staat onder Oude versies.', 4000, 'nod');
  });
}

// ---------- Maak dit de bandversie ----------
export async function makeBand(vid: number) {
  const c = host.cur();
  if (!c || !vl) return;
  if (!await host.flush()) return;
  const prev = vl.band, prevName = nameOf(prev), name = nameOf(vid);
  const r = await api<VerList & { was_old: boolean }>('PUT', `/api/songs/${c.id}/band`, { version: vid, base: prev });
  if (r.status === 409) { toast('Niet gelukt: iemand heeft net een andere bandversie gekozen. Er is niets veranderd.', 7000, 'shake'); await host.open(c.id, c.v); return }
  if (!r.ok) { toast('Bandversie kiezen lukte niet (offline?).', 5000, 'shake'); return }
  vl = r.j;
  await host.refresh();
  await host.open(c.id);
  undoToast(`${name} is nu de bandversie. ${prevName} staat onder Oude versies.`, async () => {
    const u = await api('PUT', `/api/songs/${c.id}/band`, { version: prev, base: vid, retire: r.j.was_old });
    if (u.status === 409) { toast('Kan niet meer: intussen is er een andere bandversie gekozen.', 7000, 'shake'); return }
    if (!u.ok) { toast('Ongedaan maken lukte niet (offline?).', 5000, 'shake'); return }
    await host.refresh(); await host.open(c.id);
    toast(`${prevName} is weer de bandversie.`, 4000, 'nod');
  });
}

// ---------- all versions and Oude versies ----------
export async function versionsPanel() {
  const c = host.cur();
  if (!c) return;
  await loadVersions(c.id);
  const b = inspector('Versies');
  const draw = () => {
    const shown = shownVersion();
    const row = (v: Version) => `<li data-ver="${v.id}" class="${shown?.id === v.id ? 'on' : ''}">
      <span class="vn">${icon(v.old ? 'archive' : 'branch')}<span>${esc(v.name)}</span>${v.band ? '<span class="badge-band">Bandversie</span>' : ''}</span>
      <span class="small">${esc([v.key && `in ${v.key}`, v.updated_by && `laatst door ${v.updated_by}`, when(v.updated_at)].filter(Boolean).join(' · '))}</span>
      <span class="vm">${shown?.id === v.id ? '' : `<button class="sm" data-va="open">${icon('eye')} Bekijken</button>`}
        ${v.band ? '' : `<button class="sm" data-va="band">${icon('check')} Maak dit de bandversie</button>`}
        <button class="sm" data-va="rename">${icon('pencil')} Hernoemen</button>
        ${v.band ? '' : v.old ? `<button class="sm" data-va="back">${icon('undo')} Terughalen</button>${tier() === 'lid' ? `<button class="sm" data-va="del">${icon('x')} Verwijderen</button>` : ''}` : `<button class="sm" data-va="old">${icon('archive')} Naar oude versies</button>`}</span></li>`;
    const live = liveVersions(), old = oldVersions(), merges = (vl?.merges ?? []).filter(m => m.undoable);
    b.innerHTML = `<p class="small">Eén liedje, meerdere versies. Elke versie heeft zijn eigen tekst, grepen en geschiedenis. Opnames, Overleg, favorieten en Gespeeld horen bij het liedje en kunnen een versie noemen.</p>
      ${live.length ? `<ul class="verlist">${live.map(row).join('')}</ul>` : '<p class="small">Dit liedje heeft nog maar één versie.</p>'}
      <div class="row"><button data-va="fork">${icon('plus')} Nieuwe versie</button><button data-va="merge">${icon('merge')} Samenvoegen met…</button></div>
      <h3>Oude versies</h3>
      ${old.length ? `<ul class="verlist">${old.map(row).join('')}</ul>` : '<p class="small">Geen oude versies. Als je een andere versie de bandversie maakt, komt de vorige hier: leesbaar en terug te halen.</p>'}
      ${merges.length ? `<h3>Samengevoegd</h3><ul class="verlist">${merges.map(m => `<li data-merge="${m.id}"><span class="vn">${icon('merge')}<span>${esc(m.name)}</span></span>
        <span class="small">was een eigen liedje; samengevoegd${m.by ? ` door ${esc(m.by)}` : ''} op ${when(m.at)}</span>
        <span class="vm"><button class="sm" data-va="split">${icon('undo')} Weer apart zetten</button></span></li>`).join('')}</ul>` : ''}`;
  };
  draw();
  b.onclick = async e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-va]');
    const now = host.cur();
    if (!t || !now || now.id !== c.id) return;
    const a = t.dataset.va, id = +(t.closest<HTMLElement>('[data-ver]')?.dataset.ver ?? 0), v = vl?.versions.find(x => x.id === id);
    const patch = async (body: object) => {
      const r = await api<VerList>('PATCH', `/api/songs/${c.id}/versions/${id}`, body);
      if (r.ok) { vl = r.j; draw(); void host.refresh() } else toast('Lukte niet (offline?).', 5000, 'shake');
      return r.ok;
    };
    if (a === 'fork') { closeInspector(); void forkVersion(); return }
    if (a === 'merge') { closeInspector(); void pickMerge(c.id); return }
    if (a === 'split') { void undoMerge(+t.closest<HTMLElement>('[data-merge]')!.dataset.merge!); return }
    if (!v) return;
    if (a === 'open') { await host.open(c.id, v.band ? undefined : v.id); draw() }
    else if (a === 'band') { closeInspector(); void makeBand(v.id) }
    else if (a === 'rename') {
      const n = await modal({ title: 'Versie hernoemen', icon: 'pencil', field: { label: 'Naam', value: v.name }, ok: 'Opslaan' });
      if (typeof n === 'string' && n !== v.name && await patch({ name: n })) { drawVersions(); toast(`Hernoemd naar ${n}.`, 3000, 'nod') }
    } else if (a === 'old') {
      if (await patch({ old: true })) {
        if (now.v === v.id) await host.open(c.id);
        undoToast(`${v.name} staat onder Oude versies.`, async () => { await patch({ old: false }); drawVersions() });
      }
    } else if (a === 'back') { if (await patch({ old: false })) { drawVersions(); toast(`${v.name} is terug bij de versies.`, 3000, 'nod') } }
    else if (a === 'del') arm(t, 'Echt verwijderen?', async () => {
      const r = await api<VerList>('DELETE', `/api/songs/${c.id}/versions/${id}`);
      if (!r.ok) { toast(r.status === 403 ? 'Alleen een lid verwijdert een oude versie.' : 'Verwijderen lukte niet.', 5000, 'shake'); return }
      vl = r.j; draw();
      if (now.v === id) await host.open(c.id);
      toast(`${v.name} is verwijderd.`, 4000);
    });
  };
}

// ---------- duplicates ----------
const DISMISS = () => `akkoord.dupes.no.${bandSlug()}`;
function dupes(): DupeGroup[] {
  const no = new Set(load<string[]>(DISMISS(), []));
  return dupeGroups(host.songs().map(s => ({ id: s.id, title: s.title, artist: s.artist }))).filter(g => !no.has(dupeKey(g.ids)));
}
const dupeOf = (id: number) => dupes().find(g => g.ids.includes(id));
function dismissDupe(g: DupeGroup) {
  store(DISMISS(), [...load<string[]>(DISMISS(), []), dupeKey(g.ids)]);
  drawVersions(); $('sList').querySelector('.dupehint')?.remove();
  toast('Oké, ze blijven apart. Samenvoegen kan altijd nog via ⋯ › Samenvoegen met…', 5000);
}

/** The Liedjes list's suggestion: the first likely duplicate, with a merge. */
export function dupeHint(): string {
  const gs = dupes();
  if (!gs.length) return '';
  const g = gs[0], n = g.ids.length;
  return `<div class="dupehint" data-dupe="${dupeKey(g.ids)}"><span class="dh">${icon('merge')}<span>${n === 2 ? 'Twee' : n === 3 ? 'Drie' : n} keer <b>${esc(g.title)}</b>${g.how === 'title' ? ', bij verschillende artiesten' : ''}. Eén liedje met versies?</span></span>
    <span class="row"><button class="sm pri" data-dupe-a="merge">Samenvoegen als versies…</button><button class="sm" data-dupe-a="no">Niet hetzelfde</button>${gs.length > 1 ? `<span class="small">en nog ${gs.length - 1}</span>` : ''}</span></div>`;
}
/** Clicks inside the list's suggestion; true when handled. */
export function dupeClick(t: HTMLElement): boolean {
  const b = t.closest<HTMLElement>('[data-dupe-a]');
  if (!b) return false;
  const key = b.closest<HTMLElement>('[data-dupe]')!.dataset.dupe!, g = dupes().find(x => dupeKey(x.ids) === key);
  if (!g) return true;
  if (b.dataset.dupeA === 'no') dismissDupe(g);
  else {
    // The one that stays: one that has versions already, else the most recently edited.
    const songs = g.ids.map(id => host.songs().find(s => s.id === id)!).filter(Boolean);
    songs.sort((a, b) => (b.versions ?? 0) - (a.versions ?? 0) || b.updated_at - a.updated_at);
    void mergeDialog(songs[0].id, songs[1].id);
  }
  return true;
}

// ---------- Samenvoegen als versies ----------
/** Samenvoegen met…: pick the other song (likely duplicates first). */
export async function pickMerge(id: number) {
  const me = host.songs().find(s => s.id === id);
  if (!me) return;
  const likely = new Set(dupes().filter(g => g.ids.includes(id)).flatMap(g => g.ids));
  const others = host.songs().filter(s => s.id !== id)
    .sort((a, b) => +likely.has(b.id) - +likely.has(a.id) || (a.title || '').localeCompare(b.title || '', 'nl'));
  if (!others.length) { toast('Er is geen ander liedje om mee samen te voegen.'); return }
  const back = document.activeElement as HTMLElement | null;
  const d = document.createElement('dialog');
  d.className = 'dlg mergedlg'; d.setAttribute('aria-labelledby', 'mpT');
  d.innerHTML = `<form method="dialog"><h2 id="mpT">${icon('merge')}<span>Samenvoegen met…</span></h2>
    <p class="small">Kies het liedje dat eigenlijk hetzelfde is als <b>${esc(me.title || 'Naamloos')}</b>. Je ziet eerst wat er gebeurt.</p>
    <label class="dlgf"><span>Ander liedje</span><select name="o">${others.map(s => `<option value="${s.id}">${esc(s.title || 'Naamloos')}${s.artist ? ` · ${esc(s.artist)}` : ''}${likely.has(s.id) ? ' (zelfde titel)' : ''}</option>`).join('')}</select></label>
    <div class="dlga"><button type="button" value="">Annuleren</button><button class="pri" value="ok">Verder</button></div></form>`;
  document.body.append(d);
  const end = () => { if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }) };
  d.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  d.onclose = () => d.remove();
  d.querySelector('form')!.onsubmit = e => {
    e.preventDefault();
    const other = +d.querySelector<HTMLSelectElement>('select')!.value;
    end();
    const o = host.songs().find(s => s.id === other);
    // A song with versions stays the song; otherwise the one open now does.
    void ((o?.versions ?? 0) > 1 && (me.versions ?? 0) < 2 ? mergeDialog(other, id) : mergeDialog(id, other));
  };
  d.showModal();
  d.querySelector('select')!.focus();
}

/** What moves, as [icon, text] lines (only what there is). */
function countLines(c: Counts): [string, string][] {
  const n = (ic: string, k: number, one: string, many: string): [string, string][] => (k ? [[ic, `${k} ${k === 1 ? one : many}`]] : []);
  return [
    ...n('listen', c.chapters + c.takes, 'opname of take', 'opnames en takes'),
    ...n('layers', c.tracks, 'spoor', 'sporen'),
    ...n('chat', c.threads, 'gesprek in Overleg', 'gesprekken in Overleg'),
    ...n('list', c.setlist_items, 'plek op een setlijst', 'plekken op setlijsten'),
    ...n('check', c.played, 'keer in Gespeeld', 'keer in Gespeeld'),
    ...n('star', c.favourites, 'favoriete take', 'favoriete takes'),
    ...(c.refs ? [['flag', 'de referentie-opname'] as [string, string]] : []),
    ...n('link', c.share_links, 'deellink', 'deellinks'),
  ];
}

/** The preview and the merge: from becomes a version of into. */
export async function mergeDialog(into: number, from: number) {
  if (!await host.flush()) return;
  const r = await api<{ into: Brief; from: Brief; counts: Counts; into_name: string; from_name: string }>('GET', `/api/songs/${into}/merge?with=${from}`);
  if (r.status === 409 && into !== from) {
    // from has versions of its own: it stays the song instead.
    const back = await api('GET', `/api/songs/${from}/merge?with=${into}`, undefined, true);
    if (back.ok) return mergeDialog(from, into);
    toast('Deze twee kunnen niet samen: allebei hebben ze al versies.', 6000, 'shake'); return;
  }
  if (!r.ok) { toast('Samenvoegen kan nu niet (offline?).', 5000, 'shake'); return }
  const p = r.j, lines = countLines(p.counts);
  const sub = (s: Brief) => esc([s.artist, s.key].filter(Boolean).join(' · ') || ' ');
  const back = document.activeElement as HTMLElement | null;
  const d = document.createElement('dialog');
  d.className = 'dlg mergedlg'; d.setAttribute('aria-labelledby', 'mgT');
  d.innerHTML = `<form method="dialog"><h2 id="mgT">${icon('merge')}<span>Samenvoegen als versies</span></h2>
    <p class="small">Eén liedje met versies. Niets gaat verloren: elke versie houdt zijn eigen tekst, grepen en geschiedenis.</p>
    <div class="mpair"><div><span class="small">Blijft het liedje</span><b>${esc(p.into.title || 'Naamloos')}</b><span class="small">${sub(p.into)}</span></div>${icon('left')}
      <div><span class="small">Wordt een versie ervan</span><b>${esc(p.from.title || 'Naamloos')}</b><span class="small">${sub(p.from)}</span></div></div>
    ${p.from.versions > 1 ? '' : `<div class="row"><button type="button" class="sm" data-m="swap">${icon('repeat')} Andersom</button></div>`}
    <div class="mnames">
      <label class="dlgf"><span>Naam van de versie uit <b>${esc(p.into.title || 'Naamloos')}</b>${p.into.versions > 1 ? ' (de huidige bandversie)' : ''}</span><input name="a" required maxlength="60" value="${esc(p.into_name)}"></label>
      <label class="dlgf"><span>Naam van de versie uit <b>${esc(p.from.title || 'Naamloos')}</b></span><input name="b" required maxlength="60" value="${esc(p.from_name)}"></label>
    </div>
    <div><b class="small">Gaat mee naar ${esc(p.into.title || 'het liedje')}, gemerkt als «<span data-m="bn">${esc(p.from_name)}</span>»:</b>
    ${lines.length ? `<ul class="mcounts">${lines.map(([ic, l]) => `<li>${icon(ic)}${esc(l)}</li>`).join('')}</ul>` : '<p class="small">Er hangt nog niets aan dit liedje.</p>'}</div>
    <p class="small">De bandversie blijft ${p.into.versions > 1 ? 'zoals hij is' : `die van ${esc(p.into.title || 'het liedje')}`}. Oude links naar ${esc(p.from.title || 'het andere liedje')} openen voortaan deze versie. Ongedaan maken kan meteen, of later onder Versies.</p>
    <div class="dlga"><button type="button" value="" data-m="cancel">Annuleren</button><button class="pri" value="ok">Samenvoegen</button></div></form>`;
  document.body.append(d);
  const end = () => { if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }) };
  const f = d.querySelector('form')!;
  d.querySelector<HTMLButtonElement>('[data-m=cancel]')!.onclick = end;
  d.onclose = () => d.remove();
  f.elements.namedItem('b')!.addEventListener('input', e => { d.querySelector('[data-m=bn]')!.textContent = (e.target as HTMLInputElement).value });
  d.querySelector<HTMLButtonElement>('[data-m=swap]')?.addEventListener('click', () => { end(); void mergeDialog(from, into) });
  f.onsubmit = async e => {
    e.preventDefault();
    const a = (f.elements.namedItem('a') as HTMLInputElement).value.trim(), b = (f.elements.namedItem('b') as HTMLInputElement).value.trim();
    if (!a || !b) return;
    end();
    const m = await api<{ id: number; version: number; counts: Counts }>('POST', `/api/songs/${into}/merge`, { with: from, into_name: a, from_name: b });
    if (!m.ok) { toast(m.status === 409 ? 'Samenvoegen lukte niet: een van de twee heeft intussen zelf versies.' : 'Samenvoegen lukte niet (offline?).', 6000, 'shake'); return }
    await host.refresh();
    await host.open(into);
    undoToast(`Samengevoegd: ${p.into.title || 'het liedje'} heeft nu de versies ${a} en ${b}.`, () => undoMerge(m.j.id), 10000);
  };
  d.showModal();
  f.querySelector<HTMLButtonElement>('.pri')!.focus();
}

/** Split a merge back: two songs again, every link where it was. */
export async function undoMerge(id: number) {
  const r = await api<{ song: number; from: number }>('POST', `/api/merges/${id}/undo`);
  if (r.status === 409) { toast('Kan niet: die versie is nu de bandversie, of het is al teruggedraaid. Maak eerst een andere versie de bandversie.', 8000, 'shake'); return }
  if (!r.ok) { toast('Weer apart zetten lukte niet (offline?).', 5000, 'shake'); return }
  closeInspector();
  await host.refresh();
  await host.open(r.j.song);
  toast('Weer twee aparte liedjes; alles staat weer waar het stond.', 5000, 'nod');
}
