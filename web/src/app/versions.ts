import { locale, t as uiText, tn } from './i18n.ts';
// Song versions (DESIGN §4b): one song, several named versions, each with
// its own text, grips and history. One is the Bandversie: what the song's
// id reads (setlists, Podium and Meespelen from a setlist, share links). The
// switcher next to the title, Nieuwe versie, Maak dit de bandversie, Oude
// versies and Samenvoegen als versies live here; songs.ts opens and saves.

import { overlay, $, esc, api, toast, undoToast, inspector, closeInspector, modal, arm, load, store, band as bandSlug, may } from './core.ts';
import { icon } from './icons.ts';
import { dupeGroups, dupeKey, type DupeGroup } from './dupes.ts';
import { verb } from './touch.ts';
import { onLive } from './live.ts';

export interface Version { id: number; name: string; band: boolean; old?: number; rev: number; title: string; key: string; updated_at: number; updated_by: string; fork_of?: number; fork_rev?: number; created_at: number }
export interface Merge { id: number; song: number; from: number; name: string; by: string; at: number; undoable: boolean }
/** gone: deleted versions, by id and name, for a set pin that still names one (W69). */
export interface VerList { song: number; band: number; versions: Version[]; merges: Merge[]; gone?: { id: number; name: string }[] }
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
const bandName = () => vl?.versions.find(v => v.band)?.name ?? uiText('setlist.versionGig');
const when = (t: number) => new Date(t * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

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
    chip.innerHTML = `${icon('branch')}<span><span class="k">${uiText('uiLiedjes.versie')} </span>${esc(v.name)}</span>${icon('down')}`;
    chip.setAttribute('aria-label', uiText('musicMsg.version',{ name:v.name }));
    chip.dataset.tip = alt ? `${uiText('musicMsg.preview',{name:v.name,band:bandName()})} ${verb('click')} ${uiText('uiLiedjes.voorDeAndereVersies')}` : `${uiText('musicMsg.bandVersion',{name:v.name})} ${verb('click')} ${uiText('uiLiedjes.voorDeAndereVersies')}`;
  }
  let html = '';
  // A set or date chose this version (?set&event&versie): no offer to go elsewhere over it (W70);
  // the chip still names it. Opened from a set whose pin was deleted (?weg): say so (W69).
  const q = new URLSearchParams(location.search), set = +(q.get('set') ?? 0), event = +(q.get('event') ?? 0);
  const setPinned = alt && set > 0 && event > 0 && +(q.get('versie') ?? 0) === c?.v;
  const gone = c && !c.v && vl?.song === c.id ? vl.gone?.find(g => g.id === +(q.get('weg') ?? 0)) : undefined;
  if (gone) {
    html = `${icon('warn')}<span class="vt">${uiText('verGone.sheet', { name: `<b>${esc(gone.name)}</b>`, band: `<b>${esc(bandName())}</b>` })}</span>
      ${set > 0 ? `<a class="btn sm pri" href="/setlijsten/${set}${event > 0 ? `?event=${event}` : ''}">${uiText('verGone.toSet')}</a>` : ''}`;
  } else if (setPinned) {
    // One quiet line, no buttons: the chip is cut short on a phone, so the version is still named.
    html = `${icon('branch')}<span class="vt">${uiText('verSet.line', { name: `<b>${esc(v!.name)}</b>` })}</span>`;
  } else if (alt) {
    html = `${icon('branch')}<span class="vt">${uiText('uiLiedjes.jeBekijkt')} <b>${esc(v!.name)}</b>${v!.old ? ` ${uiText('uiLiedjes.eenOudeVersie')}` : ''}${uiText('musicMsg.defaultVersion',{band:`<b>${esc(bandName())}</b>`})}</span>
      <button class="sm" data-vn="back">${uiText('uiLiedjes.naarDeBandversie')}</button><button class="pri sm" data-vn="band">${uiText('uiLiedjes.maakDitDeBandversie')}</button>`;
  } else if (c) {
    const g = dupeOf(c.id);
    if (g) {
      const n = g.ids.length - 1;
      html = `${icon('merge')}<span class="vt">${uiText(n === 1 ? 'musicMsg.duplicate' : 'musicMsg.duplicates',{n,title:`<b>${esc(g.title)}</b>`})}${g.how === 'title' ? ` ${uiText('uiLiedjes.andereArtiest2')}` : ''}${uiText('uiLiedjes.eenLiedjeMetVersies')}</span>
        <button class="sm" data-vn="nodupe">${uiText('uiLiedjes.nietHetzelfde')}</button><button class="pri sm" data-vn="merge">${uiText('uiLiedjes.samenvoegenAlsVersies')}</button>`;
    }
  }
  if (note.dataset.html !== html) { note.dataset.html = html; note.innerHTML = html }
  note.hidden = !html;
}

export function versionTabs(panel: HTMLElement, active: 'versions' | 'history') {
  const tabs = document.createElement('div');
  tabs.className = 'seg vtabs';
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', uiText('musicMsg.versions'));
  tabs.innerHTML = `<button data-va="versions" aria-pressed="${active === 'versions'}">${uiText('uiLiedjes.versies')}</button>
    <button data-va="history" aria-pressed="${active === 'history'}">${uiText('uiLiedjes.geschiedenis')}</button>`;
  tabs.onclick = e => {
    const next = (e.target as HTMLElement).dataset.va;
    if (next === active) return;
    if (next === 'history') void host.history();
    if (next === 'versions') void versionsPanel();
  };
  panel.prepend(tabs);
}

export function initVersions(h: VerHost) {
  host = h;
  onLive(e => { if (e.type === 'changed' && e.topic === 'songs') versionsLive(e.path) });
  $('sVer').onclick = () => void versionsPanel();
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
  const name = await modal({ title: uiText('uiLiedjes.nieuweVersie'), icon: 'branch', field: { label: uiText('uiLiedjes.naamVanDeNieuweVersie'), value: `${uiText('firstday.version')} ${n}` },
    note: `${uiText('uiLiedjes.eenKopieVan')} ${from ? `<b>${esc(from.name)}</b>` : uiText('uiLiedjes.ditLiedje')} ${uiText('uiLiedjes.tekstEnGrepenOmMee')}`,
    ok: uiText('uiLiedjes.versieMaken') });
  if (typeof name !== 'string') return;
  const now = host.cur();
  if (now?.id !== c.id || now.v !== c.v) return;
  const r = await api<Version>('POST', `/api/songs/${c.id}/versions`, { from: c.v ?? 0, base: c.rev, name });
  if (r.status === 409) { toast(uiText('uiLiedjes.nietGemaaktHetLiedjeIs'), 7000, 'shake'); await host.open(c.id, c.v); return }
  if (!r.ok) { toast(uiText('uiLiedjes.nieuweVersieMakenLukteNiet'), 5000, 'shake'); return }
  const made = r.j;
  await host.refresh();
  await host.open(c.id, made.id);
  undoToast(`${uiText('uiLiedjes.nieuweVersie')} ${made.name}${uiText('uiLiedjes.deBandversieIsNietVeranderd')}`, async () => {
    let u = await api('DELETE', `/api/songs/${c.id}/versions/${made.id}`, undefined, true);
    if (u.status === 403) u = await api('PATCH', `/api/songs/${c.id}/versions/${made.id}`, { old: true });
    if (!u.ok) { toast(uiText('firstday.undoFail'), 5000, 'shake'); return }
    await host.refresh(); await host.open(c.id, c.v);
    toast(u.status === 200 && may('beheer') ? uiText('setlist.undone') : uiText('musicMsg.oldVersion'), 4000, 'nod');
  });
}

// ---------- Maak dit de bandversie ----------
export async function makeBand(vid: number) {
  const c = host.cur();
  if (!c || !vl) return;
  if (!await host.flush()) return;
  const prev = vl.band, prevName = nameOf(prev), name = nameOf(vid);
  const r = await api<VerList & { was_old: boolean }>('PUT', `/api/songs/${c.id}/band`, { version: vid, base: prev });
  if (r.status === 409) { toast(uiText('uiLiedjes.nietGeluktIemandHeeftNet'), 7000, 'shake'); await host.open(c.id, c.v); return }
  if (!r.ok) { toast(uiText('uiLiedjes.bandversieKiezenLukteNietOffline'), 5000, 'shake'); return }
  vl = r.j;
  await host.refresh();
  await host.open(c.id);
  undoToast(uiText('uiLiedjes.isNuDeBandversie', {name, prevName}), async () => {
    const u = await api('PUT', `/api/songs/${c.id}/band`, { version: prev, base: vid, retire: r.j.was_old });
    if (u.status === 409) { toast(uiText('uiLiedjes.kanNietMeerIntussenIs'), 7000, 'shake'); return }
    if (!u.ok) { toast(uiText('uiLiedjes.ongedaanMakenLukteNietOffline'), 5000, 'shake'); return }
    await host.refresh(); await host.open(c.id);
    toast(uiText('musicMsg.restored',{name:prevName}), 4000, 'nod');
  });
}

// ---------- all versions and Oude versies ----------
export async function versionsPanel() {
  const c = host.cur();
  if (!c) return;
  await loadVersions(c.id);
  if (host.cur()?.id !== c.id) return;
  const b = inspector(uiText('musicMsg.versions'));
  // A bandmate's version change redraws the open panel (versionsLive), while it shows this song's Versies.
  panelDraw = () => { if (b.isConnected && host.cur()?.id === c.id && b.querySelector('.vtabs [data-va="versions"][aria-pressed="true"]')) draw() };
  const draw = () => {
    const shown = shownVersion();
    const row = (v: Version) => `<li data-ver="${v.id}" class="${shown?.id === v.id ? 'on' : ''}">
      <span class="vn">${icon(v.old ? 'archive' : 'branch')}<span>${esc(v.name)}</span>${v.band ? `<span class="badge-band">${uiText('uiLiedjes.bandversie')}</span>` : ''}</span>
      <span class="small">${esc([v.key && `in ${v.key}`, v.updated_by && `${uiText('uiLiedjes.laatstDoor')} ${v.updated_by}`, when(v.updated_at)].filter(Boolean).join(' · '))}</span>
      <span class="vm">${shown?.id === v.id ? '' : `<button class="sm" data-va="open">${icon('eye')} ${uiText('set.view')}</button>`}
        ${v.band ? '' : `<button class="sm" data-va="band">${icon('check')} ${uiText('uiLiedjes.maakDitDeBandversie')}</button>`}
        <button class="sm" data-va="rename">${icon('pencil')} ${uiText('talk.rename')}</button>
        ${v.band ? '' : v.old ? `<button class="sm" data-va="back">${icon('undo')} ${uiText('talk.restore')}</button>${may('beheer') ? `<button class="sm" data-va="del">${icon('x')} ${uiText('firstday.delete')}</button>` : ''}` : `<button class="sm" data-va="old">${icon('archive')} ${uiText('uiLiedjes.naarOudeVersies')}</button>`}</span></li>`;
    const live = liveVersions(), old = oldVersions(), merges = (vl?.merges ?? []).filter(m => m.undoable);
    b.innerHTML = `<p class="small">${uiText('uiLiedjes.eenLiedjeMeerdereVersiesElke')}</p>
      ${live.length ? `<ul class="verlist">${live.map(row).join('')}</ul>` : `<p class="small">${uiText('uiLiedjes.ditLiedjeHeeftNogMaar')}</p>`}
      <div class="row"><button data-va="fork">${icon('plus')} ${uiText('uiLiedjes.nieuweVersie')}</button><button data-va="merge">${icon('merge')} ${uiText('uiLiedjes.samenvoegenMet')}</button></div>
      <h3>${uiText('uiLiedjes.oudeVersies')}</h3>
      ${old.length ? `<ul class="verlist">${old.map(row).join('')}</ul>` : `<p class="small">${uiText('uiLiedjes.geenOudeVersiesAlsJe')}</p>`}
      ${merges.length ? `<h3>${uiText('uiLiedjes.samengevoegd')}</h3><ul class="verlist">${merges.map(m => `<li data-merge="${m.id}"><span class="vn">${icon('merge')}<span>${esc(m.name)}</span></span>
        <span class="small">${uiText('uiLiedjes.wasEenEigenLiedjeSamengevoegd')}${m.by ? ` ${uiText('musicMsg.by')} ${esc(m.by)}` : ''} ${uiText('musicMsg.on')} ${when(m.at)}</span>
        <span class="vm"><button class="sm" data-va="split">${icon('undo')} ${uiText('uiLiedjes.weerApartZetten')}</button></span></li>`).join('')}</ul>` : ''}`;
    versionTabs(b, 'versions');
  };
  draw();
  b.onclick = async e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-va]');
    const now = host.cur();
    if (!t || !now || now.id !== c.id) return;
    const a = t.dataset.va, id = +(t.closest<HTMLElement>('[data-ver]')?.dataset.ver ?? 0), v = vl?.versions.find(x => x.id === id);
    const patch = async (body: object) => {
      const r = await api<VerList>('PATCH', `/api/songs/${c.id}/versions/${id}`, body);
      if (r.ok) { vl = r.j; draw(); void host.refresh() } else toast(uiText('uiLiedjes.lukteNietOffline'), 5000, 'shake');
      return r.ok;
    };
    if (a === 'fork') { closeInspector(); void forkVersion(); return }
    if (a === 'merge') { closeInspector(); void pickMerge(c.id); return }
    if (a === 'split') { void undoMerge(+t.closest<HTMLElement>('[data-merge]')!.dataset.merge!); return }
    if (!v) return;
    if (a === 'open') { await host.open(c.id, v.band ? undefined : v.id); draw() }
    else if (a === 'band') { closeInspector(); void makeBand(v.id) }
    else if (a === 'rename') {
      const n = await modal({ title: uiText('copy.rename'), icon: 'pencil', field: { label: uiText('set.name'), value: v.name }, ok: uiText('firstday.save') });
      // A version name is the band's: one tap back (J11 row 28).
      const was = v.name;
      if (typeof n === 'string' && n !== was && await patch({ name: n })) { drawVersions(); undoToast(uiText('bandEdit.forBand', { what: uiText('bandEdit.renamed', { name: n }) }), async () => {
        const now = vl?.versions.find(x => x.id === id);
        if (now && now.name !== n) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje2'), 6000, 'shake'); return }
        if (await patch({ name: was })) drawVersions();
      }) }
    } else if (a === 'old') {
      if (await patch({ old: true })) {
        if (now.v === v.id) await host.open(c.id);
        undoToast(`${v.name} staat onder Oude versies.`, async () => { await patch({ old: false }); drawVersions() });
      }
    } else if (a === 'back') { if (await patch({ old: false })) { drawVersions(); toast(`${v.name} ${uiText('uiLiedjes.isTerugBijDeVersies')}`, 3000, 'nod') } }
    else if (a === 'del') arm(t, uiText('setlist.really'), async () => {
      let r = await api<VerList & { sets?: { id: number; name: string }[] }>('DELETE', `/api/songs/${c.id}/versions/${id}`);
      // A set still plays it (W69): say which, then delete only on a yes. The set keeps the pin as gone.
      if (r.status === 409 && r.j?.sets?.length) {
        const names = r.j.sets.map(s => `<b>${esc(s.name)}</b>`), shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ' ' + uiText('verGone.more', { n: names.length - 3 }) : '');
        const yes = await modal({ title: uiText('verGone.askTitle', { name: v.name }), icon: 'warn',
          note: uiText(names.length === 1 ? 'verGone.askOne' : 'verGone.askMany', { sets: shown, name: `<b>${esc(v.name)}</b>` }),
          ok: uiText('verGone.askOk'), cancel: uiText('verGone.askKeep') });
        if (yes !== true) return;
        r = await api('DELETE', `/api/songs/${c.id}/versions/${id}?confirm=1`);
      }
      if (!r.ok) { toast(r.status === 403 ? uiText('uiLiedjes.alleenEenLidVerwijdertEen') : uiText('uiLiedjes.verwijderenLukteNiet'), 5000, 'shake'); return }
      vl = r.j; draw();
      if (now.v === id) await host.open(c.id);
      toast(uiText('musicMsg.removed',{name:v.name}), 4000);
    });
  };
}

// ---------- live (W39) ----------
// A bandmate makes, renames, retires or picks a version of the open song, or
// merges it: the switcher, the note under the bar and an open Versies panel
// follow. The open text itself follows through songs.ts poll(); a version
// being edited here is never swapped (songs.ts opens only on a tap).
let panelDraw: (() => void) | null = null, liveT = 0;
function versionsLive(path?: string) {
  const c = host?.cur(), m = /^\/api\/(?:songs\/(\d+)\/(?:versions|band|merge)|merges\/\d+)/.exec(path ?? '');
  if (!c || !m || (m[1] && +m[1] !== c.id)) return;
  clearTimeout(liveT);
  liveT = window.setTimeout(async () => {
    if (host.cur()?.id !== c.id) return;
    const was = JSON.stringify(vl);
    await loadVersions(c.id);
    if (host.cur()?.id !== c.id || JSON.stringify(vl) === was) return;
    drawVersions();
    panelDraw?.();
  }, 250);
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
  toast(uiText('uiLiedjes.okeZeBlijvenApartSamenvoegen'), 5000);
}

/** The Liedjes list's suggestion: the first likely duplicate, with a merge. */
export function dupeHint(): string {
  const gs = dupes();
  if (!gs.length) return '';
  const g = gs[0], n = g.ids.length;
  return `<div class="dupehint" data-dupe="${dupeKey(g.ids)}"><span class="dh">${icon('merge')}<span>${n === 2 ? uiText('musicMsg.two') : n === 3 ? uiText('musicMsg.three') : n} ${uiText('musicMsg.times')} <b>${esc(g.title)}</b>${g.how === 'title' ? uiText('uiLiedjes.bijVerschillendeArtiesten') : ''}${uiText('uiLiedjes.eenLiedjeMetVersies')}</span></span>
    <span class="row"><button class="sm pri" data-dupe-a="merge">${uiText('uiLiedjes.samenvoegenAlsVersies')}</button><button class="sm" data-dupe-a="no">${uiText('uiLiedjes.nietHetzelfde')}</button>${gs.length > 1 ? `<span class="small">${uiText('uiLiedjes.enNog')} ${gs.length - 1}</span>` : ''}</span></div>`;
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
  if (!others.length) { toast(uiText('uiLiedjes.erIsGeenAnderLiedje')); return }
  const d = document.createElement('dialog');
  d.className = 'dlg mergedlg'; d.setAttribute('aria-labelledby', 'mpT');
  d.innerHTML = `<form method="dialog"><h2 id="mpT">${icon('merge')}<span>${uiText('uiLiedjes.samenvoegenMet')}</span></h2>
    <p class="small">${uiText('uiLiedjes.kiesHetLiedjeDatEigenlijk')} <b>${esc(me.title || uiText('firstday.untitled'))}</b>${uiText('uiLiedjes.jeZietEerstWatEr')}</p>
    <label class="dlgf"><span>${uiText('uiLiedjes.anderLiedje')}</span><select name="o">${others.map(s => `<option value="${s.id}">${esc(s.title || uiText('firstday.untitled'))}${s.artist ? ` · ${esc(s.artist)}` : ''}${likely.has(s.id) ? ' ' + uiText('musicMsg.sameTitle') : ''}</option>`).join('')}</select></label>
    <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri" value="ok">${uiText('uiAgenda.verder')}</button></div></form>`;
  document.body.append(d);
  const end = () => { if (d.open) d.close(); d.remove() };
  const cancel = d.querySelector<HTMLButtonElement>('[type=button]')!;
  d.onclose = () => d.remove();
  d.querySelector('form')!.onsubmit = e => {
    e.preventDefault();
    const other = +d.querySelector<HTMLSelectElement>('select')!.value;
    end();
    const o = host.songs().find(s => s.id === other);
    // A song with versions stays the song; otherwise the one open now does.
    void ((o?.versions ?? 0) > 1 && (me.versions ?? 0) < 2 ? mergeDialog(other, id) : mergeDialog(id, other));
  };
  const surface = overlay({ kind: 'ask', root: d, onDismiss: end });
  cancel.onclick = () => { void surface.dismiss() };
}

/** What moves, as [icon, text] lines (only what there is). */
function countLines(c: Counts): [string, string][] {
  const n = (ic: string, k: number, one: string, many: string): [string, string][] => (k ? [[ic, `${k} ${k === 1 ? one : many}`]] : []);
  return [
    ...n('listen', c.chapters + c.takes, uiText('uiLiedjes.opnameOfTake'), uiText('uiLiedjes.opnamesEnTakes')),
    ...(c.tracks ? [['layers', tn('uiLiedjes.partijenAantal', c.tracks)] as [string, string]] : []),
    ...n('chat', c.threads, uiText('uiLiedjes.gesprekInOverleg'), uiText('uiLiedjes.gesprekkenInOverleg')),
    ...n('list', c.setlist_items, uiText('uiLiedjes.plekOpEenSetlijst'), uiText('musicMsg.slots')),
    ...n('check', c.played, uiText('musicMsg.logged'), uiText('musicMsg.logged')),
    ...(c.favourites ? [['star', tn('uiLiedjes.favorieteTakesAantal', c.favourites)] as [string, string]] : []),
    ...(c.refs ? [['flag', uiText('uiLiedjes.deReferentieOpname')] as [string, string]] : []),
    ...(c.share_links ? [['link', tn('uiLiedjes.deellinksAantal', c.share_links)] as [string, string]] : []),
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
    toast(uiText('uiLiedjes.dezeTweeKunnenNietSamen'), 6000, 'shake'); return;
  }
  if (!r.ok) { toast(uiText('uiLiedjes.samenvoegenKanNuNietOffline'), 5000, 'shake'); return }
  const p = r.j, lines = countLines(p.counts);
  const sub = (s: Brief) => esc([s.artist, s.key].filter(Boolean).join(' · ') || ' ');
  const d = document.createElement('dialog');
  d.className = 'dlg mergedlg'; d.setAttribute('aria-labelledby', 'mgT');
  d.innerHTML = `<form method="dialog"><h2 id="mgT">${icon('merge')}<span>${uiText('uiLiedjes.samenvoegenAlsVersies2')}</span></h2>
    <p class="small">${uiText('uiLiedjes.eenLiedjeMetVersiesNiets')}</p>
    <div class="mpair"><div><span class="small">${uiText('uiLiedjes.blijftHetLiedje')}</span><b>${esc(p.into.title || uiText('firstday.untitled'))}</b><span class="small">${sub(p.into)}</span></div>${icon('left')}
      <div><span class="small">${uiText('uiLiedjes.wordtEenVersieErvan')}</span><b>${esc(p.from.title || uiText('firstday.untitled'))}</b><span class="small">${sub(p.from)}</span></div></div>
    ${p.from.versions > 1 ? '' : `<div class="row"><button type="button" class="sm" data-m="swap">${icon('repeat')} ${uiText('uiLiedjes.andersom')}</button></div>`}
    <div class="mnames">
      <label class="dlgf"><span>${uiText('uiLiedjes.naamVanDeVersieUit')} <b>${esc(p.into.title || uiText('firstday.untitled'))}</b>${p.into.versions > 1 ? ' ' + uiText('musicMsg.currentVersion') : ''}</span><input name="a" required maxlength="60" value="${esc(p.into_name)}"></label>
      <label class="dlgf"><span>${uiText('uiLiedjes.naamVanDeVersieUit')} <b>${esc(p.from.title || uiText('firstday.untitled'))}</b></span><input name="b" required maxlength="60" value="${esc(p.from_name)}"></label>
    </div>
    <div><b class="small">${uiText('uiLiedjes.gaatMeeNaar')} ${esc(p.into.title || uiText('uiLiedjes.hetLiedje'))}${uiText('uiLiedjes.gemerktAls')}<span data-m="bn">${esc(p.from_name)}</span>»:</b>
    ${lines.length ? `<ul class="mcounts">${lines.map(([ic, l]) => `<li>${icon(ic)}${esc(l)}</li>`).join('')}</ul>` : `<p class="small">${uiText('uiLiedjes.erHangtNogNietsAan')}</p>`}</div>
    <p class="small">${uiText('uiLiedjes.deBandversieBlijft')} ${p.into.versions > 1 ? uiText('musicMsg.asIs') : `${uiText('uiLiedjes.dieVan')} ${esc(p.into.title || uiText('uiLiedjes.hetLiedje'))}`}${uiText('uiLiedjes.oudeLinksNaar')} ${esc(p.from.title || uiText('uiLiedjes.hetAndereLiedje'))} ${uiText('uiLiedjes.openenVoortaanDezeVersieOngedaan')}</p>
    <div class="dlga"><button type="button" value="" data-m="cancel">${uiText('firstsub.cancel')}</button><button class="pri" value="ok">${uiText('uiOpnames.samenvoegen')}</button></div></form>`;
  document.body.append(d);
  const end = () => { if (d.open) d.close(); d.remove() };
  const f = d.querySelector('form')!;
  d.onclose = () => d.remove();
  f.elements.namedItem('b')!.addEventListener('input', e => { d.querySelector('[data-m=bn]')!.textContent = (e.target as HTMLInputElement).value });
  d.querySelector<HTMLButtonElement>('[data-m=swap]')?.addEventListener('click', () => { void surface.dismiss(() => { end(); void mergeDialog(from, into) }) });
  f.onsubmit = async e => {
    e.preventDefault();
    const a = (f.elements.namedItem('a') as HTMLInputElement).value.trim(), b = (f.elements.namedItem('b') as HTMLInputElement).value.trim();
    if (!a || !b) return;
    end();
    const m = await api<{ id: number; version: number; counts: Counts }>('POST', `/api/songs/${into}/merge`, { with: from, into_name: a, from_name: b });
    if (!m.ok) { toast(m.status === 409 ? uiText('uiLiedjes.samenvoegenLukteNietEenVan') : uiText('uiLiedjes.samenvoegenLukteNietOffline'), 6000, 'shake'); return }
    await host.refresh();
    await host.open(into);
    undoToast(uiText('musicMsg.merged', { title:p.into.title || uiText('uiLiedjes.hetLiedje'), a, b }), () => undoMerge(m.j.id), 10000);
  };
  const surface = overlay({ kind: 'panel', root: d, onDismiss: end });
  d.querySelector<HTMLButtonElement>('[data-m=cancel]')!.onclick = () => { void surface.dismiss() };
}

/** Split a merge back: two songs again, every link where it was. */
export async function undoMerge(id: number) {
  const r = await api<{ song: number; from: number }>('POST', `/api/merges/${id}/undo`);
  if (r.status === 409) { toast(uiText('uiLiedjes.kanNietDieVersieIs'), 8000, 'shake'); return }
  if (!r.ok) { toast(uiText('uiLiedjes.weerApartZettenLukteNiet'), 5000, 'shake'); return }
  closeInspector();
  await host.refresh();
  await host.open(r.j.song);
  toast(uiText('uiLiedjes.weerTweeAparteLiedjesAlles'), 5000, 'nod');
}
