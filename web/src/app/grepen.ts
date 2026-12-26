import { keepThrough } from './keepview.ts';
import { t as uiText, uiAttribute } from './i18n.ts';
// Grepen: the chord library and collecties (loose grepensets, formerly "sets").
// Collecties keep the original app's storage key and sync protocol, so existing
// sets on a device and on the server carry over unchanged.

import { t as labelText } from './i18n.ts';
import { NOTES, QUAL } from '../music/theory.ts';
import { voicing, VO } from '../music/grips.ts';
import { dia } from '../music/diagram.ts';
import { findChord } from '../music/find.ts';
import { codePath } from './links.ts';
import { icon } from './icons.ts';
import { objectHead } from './objectpage.ts';
import { useTuning, TUNINGS } from '../music/tuning.ts';
import { blankGrip, instById, instOf, instrument } from '../music/instrument.ts';
import { clean, enc2, dec2 } from '../music/share.ts';
import { type CtxItem, $, esc, api, app, emit, band, uid, look, settings, toast, undoToast, on, inspector, closeInspector, inspectorOpen, arm, copy, onCtx, nav, full } from './core.ts';
import { onLive } from './live.ts';
import { chooserHtml, gridHtml, library, Detail, FretEditor, cpGrip, sameShape, lookControls, bindLook, type LibItem } from './picker.ts';
import { loadBandSongs, addGripToSong } from './songs.ts';
import { findPanel, seedPanel } from './reeks.ts';
import type { Grip } from '../song/resolve.ts';
import { verb } from './touch.ts';
import { bandReadonly } from './bandgate.ts';

// loc: only on this device (signed out, or from before joining). own: a
// personal collectie, synced to the account but seen by nobody else (docs/
// PRACTICE.md); otherwise the band's. src: where a snapshot came from.
export interface Coll { id: string; sid?: number | null; loc?: boolean; own?: boolean; src?: { kind: string; id: number }; name: string; chords: Grip[] }
interface St { sets: Coll[]; cur: string; revs: Record<string, { rev: number; sv: string }>; ws?: number | null; view?: any }

// The collecties tab is kept per band (akkoordkaart.v1.{band}): the band's
// collecties are that band's, local ones stay on the device. The unkeyed store
// (before bands) seeds each band once with the collecties that lived only on
// this device.
const OLD = 'akkoordkaart.v1';
const LS = band() ? OLD + '.' + band() : OLD;
/** Leaving (or removed from) a band: its collecties go from this device. */
export const dropBandCollecties = (slug: string) => { try { localStorage.removeItem(OLD + '.' + slug) } catch { /* */ } };
const cp = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const STD = [4, 9, 2, 7, 11, 4]; // the sample is guitar, whatever the instrument
function sample(): Coll { return { id: uid(), name: 'ii–V–I in C', chords: [voicing(2, 1, VO[1][2][2], 0, STD), voicing(7, 0, VO[0][2][1], 0, STD), voicing(0, 1, VO[1][2][0], 0, STD), voicing(9, 0, VO[0][2][1], 0, STD)] } }
/** Another instrument's grip says so under its diagram. */
/** Read-only band (S38, S47): a collectie that lives on the server (the band's or
 *  the member's own, both under this band's /api/sheets) takes no change, the
 *  server refuses it. One kept only on this device (loc) stays editable. */
const synced = (c: Coll) => !!app.me && !c.loc;
const fixed = (c: Coll = cur()) => bandReadonly() && synced(c);
const instNote = (c: Grip) => instOf(c) === instrument().id ? '' : `<span class="small inst" style="display:block">${esc(instById(c.i).name)}</span>`;

let st: St = (() => {
  try {
    const d = JSON.parse(localStorage.getItem(LS) || 'null'); if (d?.sets?.length) return d;
    const o = LS !== OLD && JSON.parse(localStorage.getItem(OLD) || 'null');
    // Only what lived on this device: band collecties come back from the server.
    const mine = o?.sets?.filter((s: Coll) => s.loc || !s.sid) ?? [];
    if (mine.length) return { ...o, sets: mine, revs: {}, ws: o.ws };
  } catch { /* */ }
  return { sets: [sample()], cur: '', revs: {} };
})();
if (!st.sets.length) st.sets.push(sample());
st.revs ||= {};
// Family IDs are also used by data-fm and stored across language changes.
const lv = { root: 9, q: 'm7', fam: 'Alle', tab: 'lib' as 'lib' | 'coll', ...(st.view || {}) };
if (!QUAL.some((q: any) => q[0] === lv.q)) lv.q = 'maj';
if (!(lv.root >= 0 && lv.root < 12)) lv.root = 0;
if (!st.sets.some(s => s.id === st.cur)) st.cur = st.sets[0].id;
const cur = () => st.sets.find(s => s.id === st.cur) || st.sets[0];
const saveLS = () => { try { localStorage.setItem(LS, JSON.stringify({ ...st, view: { ...(st.view || {}), root: lv.root, q: lv.q, fam: lv.fam, tab: lv.tab, lefty: settings.lefty, lab: settings.lab } })) } catch { /* */ } };
const undoStack: string[] = [];
const snap = () => { undoStack.push(JSON.stringify(st.sets)); if (undoStack.length > 50) undoStack.shift() };
const persist = () => { saveLS(); queueSync() };

let items: LibItem[] = [];
let sel: Grip | null = null;

// ---------- drawing ----------
function drawTabs() {
  for (const b of document.querySelectorAll<HTMLElement>('[data-gtab]')) b.classList.toggle('on', b.dataset.gtab === lv.tab);
  $('gLib').hidden = lv.tab !== 'lib';
  $('gColl').hidden = lv.tab !== 'coll';
}
function drawLib() {
  $('gChooser').innerHTML = chooserHtml(lv.root, lv.q);
  items = library(lv.root, lv.q);
  $('gGrid').innerHTML = gridHtml(items, lv.fam, sel);
}
function drawColl() {
  $('gSets').innerHTML = st.sets.map(s => `<option value="${s.id}"${s.id === st.cur ? ' selected' : ''}>${esc(s.name || uiText('firstday.untitled'))}${app.me && s.loc ? ` ${uiText('uiLiedjes.alleenHier')}` : app.me && s.own ? ` ${uiText('uiLiedjes.vanMij')}` : ''}</option>`).join('');
  if (document.activeElement !== $('gName')) $<HTMLInputElement>('gName').value = cur().name;
  $('gColl').toggleAttribute('data-sync', synced(cur())); // bandgate.ts hides its changes while the band is read-only
  $<HTMLInputElement>('gName').readOnly = fixed();
  const cs = cur().chords;
  $('gCards').innerHTML = cs.length ? cs.map((c, i) => `<div class="cd"><button class="cdb" data-e="${i}" aria-label="${uiAttribute('firstday.open')} ${esc(c.n)}">${dia(c, look())}${instNote(c)}</button>
    <div class="row"><button class="sm" data-m="${i}" data-d="-1" aria-label="${uiAttribute('uiLiedjes.naarLinks')}">${icon('left')}</button><button class="sm" data-m="${i}" data-d="1" aria-label="${uiAttribute('uiLiedjes.naarRechts')}">${icon('right')}</button><button class="sm" data-x="${i}" aria-label="${uiAttribute('uiLiedjes.verwijder')} ${esc(c.n)}">×</button></div></div>`).join('')
    : `<div class="empty"><akkoord-mascot follow></akkoord-mascot><p>${uiText('uiLiedjes.dezeCollectieIsNogLeeg')}</p></div>`;
  $('gUndo').toggleAttribute('disabled', !undoStack.length);
  const c = cur(), share = `<button class="sm" id="gUp" data-tip="${c.own && c.sid ? uiText('uiLiedjes.deBandKrijgtEenEigen') : uiText('uiLiedjes.iedereenInDeBandZiet')}">${icon('users')} ${uiText('uiLiedjes.deelMetDeBand')}</button>`;
  $('gOwn').innerHTML = !app.me ? '' : c.loc
    ? `${uiText('uiLiedjes.dezeCollectieStaatAlleenOp')} <button class="sm" id="gMine" data-tip="${uiAttribute('uiLiedjes.inJeAccountOpAl')}">${uiText('uiLiedjes.bewarenInMijnAccount')}</button> ${share}`
    : c.own ? `${icon('lock')} ${uiText('uiLiedjes.alleenJijZietDezeCollectie')} ${share}` : `${icon('users')} ${uiText('uiLiedjes.vanDeBandIedereenZiet')}`;
}
function drawAll() { drawTabs(); drawLib(); drawColl() }

// ---------- inspector: one grip ----------
async function gripPanel(g: Grip, from: { lib?: number; coll?: number }) {
  sel = cpGrip(g);
  const b = inspector(g.n || uiText('uiLiedjes.greep'), () => { redrawPanel = null; if (from.lib !== undefined) { sel = null; $('gGrid').querySelector('.cur')?.classList.remove('cur') } });
  let editing: FretEditor | null = null;
  const songs = app.me ? (await loadBandSongs()).slice().sort((a, x) => (a.title || '').localeCompare(x.title || '', 'nl')) : [];
  const draw = () => {
    const where = from.coll !== undefined ? `<p class="small">${uiText('uiLiedjes.akkoord')} ${from.coll + 1} ${uiText('uiLiedjes.uit3')}${esc(cur().name || uiText('firstday.untitled'))}”.</p>` : from.lib !== undefined ? `<p class="small">${esc(items[from.lib].grp)} · ${esc(items[from.lib].cap)}</p>` : `<p class="small">${uiText('uiLiedjes.eigenGreep')}</p>`;
    const ro = bandReadonly(), into = st.sets.filter(s => !ro || !synced(s)), keep = from.coll !== undefined && fixed();
    const adds = (into.length ? `<div class="row"><select data-to="coll" aria-label="${uiAttribute('learn.collection')}">${into.map(s => `<option value="${s.id}"${s.id === st.cur ? ' selected' : ''}>${esc(s.name || uiText('firstday.untitled'))}</option>`).join('')}</select><button class="pri" data-a="addcoll">${uiText('uiLiedjes.aanCollectie')}</button></div>` : '') +
      (songs.length && !ro ? `<div class="row"><select data-to="song" aria-label="${uiAttribute('uiLiedjes.liedje')}">${songs.map(s => `<option value="${s.id}">${esc(s.title || uiText('firstday.untitled'))}</option>`).join('')}</select><button data-a="addsong">${uiText('uiLiedjes.aanLiedje')}</button></div>
        <p class="small">${uiText('uiLiedjes.inHetLiedjeGeldtHij')}${esc(sel!.n)}”.</p>` : '');
    b.innerHTML = where + `<div class="detail"></div>` +
      (keep ? '' : editing ? `<div class="row acts">${from.coll !== undefined ? `<button class="pri" data-a="savecoll">${uiText('uiLiedjes.opslaanInCollectie')}</button>` : ''}<button data-a="done">${labelText('runband.finish')}</button></div>`
        : `<div class="row acts"><button data-a="edit">${uiText('firstchannel.edit')}</button>${from.coll !== undefined ? `<button data-a="rm">${uiText('uiLiedjes.uitCollectieHalen')}</button>` : ''}</div>`) +
      (adds ? `<h3>${uiText('uiLiedjes.toevoegenAan')}</h3>${adds}` : '') +
      `<details class="lookc"><summary>${uiText('agenda.view')}</summary>${lookControls()}</details>`;
    const det = b.querySelector<HTMLElement>('.detail')!;
    if (editing) editing = new FretEditor(det, sel!, x => { sel = x });
    else new Detail(det, sel!, x => { sel = x; from = {}; draw() });
  };
  b.onclick = async e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (!a || !sel) return;
    if ((a === 'savecoll' || a === 'rm') && fixed() || a === 'addsong' && bandReadonly()) return; // read-only band: drawn without them
    if (a === 'edit') { editing = {} as any; draw() }
    if (a === 'done') { editing = null; draw() }
    if (a === 'savecoll' && from.coll !== undefined) { snap(); cur().chords[from.coll] = cpGrip(sel); persist(); drawColl(); editing = null; draw(); toast(uiText('uiLiedjes.opgeslagenInCollectie')) }
    if (a === 'rm' && from.coll !== undefined) { snap(); cur().chords.splice(from.coll, 1); persist(); drawColl(); closeInspector() }
    if (a === 'addcoll') {
      const id = b.querySelector<HTMLSelectElement>('[data-to="coll"]')!.value, s = st.sets.find(x => x.id === id);
      if (!s || fixed(s)) return;
      snap(); s.chords.push(cpGrip(sel)); persist(); drawColl();
      toast(`${uiText('uiLiedjes.toegevoegdAan')}${s.name || uiText('firstday.untitled')}${uiText('uiLiedjes.nu3')} ${uiText('copy.chordCount', {n: s.chords.length})}`, 5000, 'nod');
    }
    if (a === 'addsong') {
      const id = +b.querySelector<HTMLSelectElement>('[data-to="song"]')!.value, s = songs.find(x => x.id === id);
      const undo = await addGripToSong(id, cpGrip(sel));
      if (!undo) { toast(uiText('uiLiedjes.toevoegenAanHetLiedjeLukte'), 5000, 'shake'); return }
      // One grip into the band's song: one tap back (J11 row 24).
      undoToast(uiText('bandEdit.forBand', { what: uiText('bandEdit.gripAdded', { chord: sel.n, title: s?.title || uiText('uiLiedjes.liedje') }) }), async () => {
        if (!await undo()) toast(uiText('uiLiedjes.kanNietMeerHetLiedje2'), 6000, 'shake');
      });
    }
  };
  bindLook(b);
  draw();
  redrawPanel = draw;
}
let redrawPanel: (() => void) | null = null;

// ---------- sync (protocol unchanged from the original app) ----------
let syncing = false, again = false, syncT = 0, pollT = 0;
const sbody = (s: Coll) => JSON.stringify({ name: String(s.name || '').slice(0, 60), chords: clean(s).chords, personal: !!s.own });
function queueSync() { if (!app.me || !full()) return; clearTimeout(syncT); syncT = window.setTimeout(() => sync(false), 700) }
async function sync(withPull: boolean) {
  if (!app.me || !full()) return; // aanhang has no band collecties
  if (syncing) { again = true; return }
  syncing = true; let ch = false, redraw = false;
  try {
    if (withPull) {
      const r = await api<any[]>('GET', '/api/sheets'); if (!r.ok) return;
      const srv = new Set(r.j.map(x => x.id));
      for (const x of r.j) {
        const k = st.revs[x.id], s = st.sets.find(s => s.sid === x.id);
        if (!k) { if (s) continue; const n: Coll = { id: uid(), sid: x.id, name: x.name, chords: x.chords, own: !!x.personal }; st.sets.push(n); st.revs[x.id] = { rev: x.rev, sv: sbody(n) }; ch = redraw = true; continue }
        if (!s) continue;
        if (x.rev !== k.rev && sbody(s) === k.sv) { s.name = x.name; s.chords = x.chords; s.own = !!x.personal; st.revs[x.id] = { rev: x.rev, sv: sbody(s) }; ch = redraw = true }
      }
      for (const sid of Object.keys(st.revs)) {
        if (srv.has(+sid)) continue;
        const s = st.sets.find(s => s.sid === +sid);
        if (s) { if (sbody(s) === st.revs[sid].sv) st.sets = st.sets.filter(x => x !== s); else s.sid = null }
        delete st.revs[sid]; ch = redraw = true;
      }
      if (!st.sets.length) st.sets.push({ id: uid(), name: uiText('uiLiedjes.nieuweCollectie'), chords: [] });
      if (!st.sets.some(s => s.id === st.cur)) st.cur = st.sets[0].id;
    }
    const live = new Set(st.sets.map(s => s.sid).filter(Boolean));
    for (const sid of Object.keys(st.revs)) {
      if (live.has(+sid)) continue;
      const r = await api('DELETE', `/api/sheets/${sid}?rev=${st.revs[sid].rev}`);
      if (r.status === 409) toast(uiText('uiLiedjes.eenVerwijderdeCollectieWasNet'));
      // 404: already gone (or not this band's), so nothing is left to delete.
      if (r.ok || r.status === 404 || r.status === 409) { delete st.revs[sid]; ch = true; if (r.status === 409) again = true } else return;
    }
    for (const s of [...st.sets]) {
      if (s.loc) continue;
      if (s.sid && !st.revs[s.sid]) s.sid = null;
      const b = sbody(s);
      if (!s.sid) {
        if (!s.chords.length) continue;
        const r = await api('POST', '/api/sheets', { ...JSON.parse(b), ...(s.src ? { source: s.src } : {}) }); if (!r.ok) return;
        s.sid = r.j.id; st.revs[s.sid!] = { rev: r.j.rev, sv: b }; ch = true; continue;
      }
      const k = st.revs[s.sid]; if (b === k.sv) continue;
      const r = await api('PUT', '/api/sheets/' + s.sid, { ...JSON.parse(b), rev: k.rev });
      if (r.ok) st.revs[s.sid] = { rev: r.j.rev, sv: b };
      else if (r.status === 409) {
        const c = r.j.current, mine: Coll = { id: uid(), name: (s.name || uiText('firstday.untitled')) + ` ${uiText('uiLiedjes.mijnVersie')}`, chords: cp(s.chords), own: s.own };
        s.name = c.name; s.chords = c.chords; s.own = !!c.personal; st.revs[s.sid] = { rev: c.rev, sv: sbody(s) }; st.sets.splice(st.sets.indexOf(s) + 1, 0, mine);
        if (st.cur === s.id) st.cur = mine.id;
        redraw = again = true;
        toast(`“${c.name || uiText('firstday.untitled')}${uiText('uiLiedjes.isTegelijkDoorIemandAnders')}${mine.name}”.`, 10000, 'shake');
      } else if (r.status === 404) { delete st.revs[s.sid]; s.sid = null; again = true }
      else return;
      ch = true;
    }
  } finally {
    syncing = false;
    if (ch) saveLS();
    if (redraw) drawColl();
    if (pendingCollection && $('vGrepen').classList.contains('active')) revealCollection();
    if (again) { again = false; queueSync() }
  }
}
let liveBound = false;
async function onMe() {
  clearInterval(pollT);
  if (!app.me) { // logged out: band collecties leave the device
    if (st.ws) { st.sets = st.sets.filter(s => s.loc); st.revs = {}; st.ws = null; if (!st.sets.length) st.sets.push({ id: uid(), name: uiText('uiLiedjes.nieuweCollectie'), chords: [] }); st.cur = st.sets[0].id; saveLS(); drawColl() }
    return;
  }
  if (st.ws !== app.me.workspace.id) { for (const s of st.sets) { s.sid = null; s.loc = true } st.revs = {}; st.ws = app.me.workspace.id; saveLS() }
  drawColl(); // the band may have become read-only (or writable again): the name field follows
  await sync(true);
  pollT = window.setInterval(() => { if (!document.hidden) { keepThrough(); sync(true) } }, 30000);
  if (!liveBound) { liveBound = true; onLive(e => { if (e.type === 'changed' && e.topic === 'sheets' && app.me) sync(true) }) }
}
export const flushCollections = () => sync(false);

// ---------- share (inspector) ----------
function sheetSvg(s: Coll) {
  const cs = s.chords, cols = Math.min(5, Math.max(1, cs.length)), cw = 160, ch = 200, pad = 24, hd = 62;
  const W = pad * 2 + cols * cw, rows = Math.ceil(cs.length / cols) || 1, H = hd + rows * ch + pad + 16;
  const o = { lefty: settings.lefty, lab: settings.lab, ink: '#141210', bg: '#ffffff', acc: '#e2462c', ff: 'Arial, Helvetica, sans-serif' };
  let h = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Arial, Helvetica, sans-serif"><rect width="${W}" height="${H}" fill="#fff"/>`;
  h += `<text x="${pad}" y="40" font-size="26" font-weight="700" fill="#141210">${esc(s.name || uiText('learn.collection'))}</text>`;
  h += `<text x="${W - pad}" y="40" font-size="13" text-anchor="end" fill="#6b645c">${settings.lefty ? uiText('set.leftHanded') : uiText('set.rightHanded')}</text>`;
  cs.forEach((c, i) => {
    const x = pad + (i % cols) * cw, y = hd + Math.floor(i / cols) * ch;
    h += `<svg x="${x + 5}" y="${y}" width="150" height="190" viewBox="0 0 ${28 + 20 * c.f.length} 182">${dia(c, o).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</svg>`;
  });
  return { svg: h + '</svg>', W, H };
}
function sharePanel() {
  const s = cur();
  const b = inspector(`${uiText('uiLiedjes.delen')} ${s.name || uiText('firstday.untitled')}`);
  b.innerHTML = `<h3>${uiText('uiLiedjes.alsAfbeelding')}</h3><p class="small">${uiText(settings.lefty ? 'uiLiedjes.collectiePngLinkshandig' : 'uiLiedjes.collectiePngRechtshandig')}</p>
    <button class="pri" data-a="png">${uiText('uiLiedjes.pngMaken')}</button><div class="imgout"></div>
    <h3>${uiText('uiLiedjes.metEenLinkOfCode')}</h3><p class="small">${uiText('uiLiedjes.wieDeLinkOpentKrijgt')}</p>
    <div class="row"><button class="pri" data-a="link">${uiText('uiLiedjes.kopieerDeellink')}</button><button data-a="code">${uiText('uiLiedjes.alleenCode')}</button></div>
    <textarea class="code" aria-label="${uiAttribute('uiLiedjes.deelcode')}" placeholder="${uiAttribute('uiLiedjes.plakHierEenDeellinkOf')}"></textarea>
    <div class="row" data-write><button data-a="imp">${uiText('uiLiedjes.importeerCode')}</button></div><p class="small msg"></p>`;
  const msg = (t: string) => { b.querySelector('.msg')!.textContent = t };
  const out = async (t: string, ok: string) => { b.querySelector<HTMLTextAreaElement>('.code')!.value = t; msg(await copy(t) ? ok : uiText('uiLiedjes.staatInHetVakKopieer')) };
  b.onclick = async e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'png') {
      if (!s.chords.length) { msg(uiText('uiLiedjes.deCollectieIsLeeg')); return }
      const { svg, W, H } = sheetSvg(s), img = new Image();
      img.onload = () => {
        const cv = document.createElement('canvas'); cv.width = W * 2; cv.height = H * 2;
        const x = cv.getContext('2d')!; x.scale(2, 2); x.drawImage(img, 0, 0);
        b.querySelector('.imgout')!.innerHTML = `<img alt="${uiAttribute('uiLiedjes.collectieAlsAfbeelding')}" src="${cv.toDataURL('image/png')}"><p class="small">${uiText('uiLiedjes.houdDeAfbeeldingIngedruktOf')}</p>`;
      };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }
    if (a === 'code') out(await enc2(s), uiText('adminMsg.copied'));
    if (a === 'link') {
      if (app.me && s.sid && st.revs[s.sid] && !bandReadonly()) { // read-only band: the server makes no link, the code link below works
        const r = await api('POST', `/api/sheets/${s.sid}/share`);
        if (!r.ok) { msg(uiText('uiLiedjes.deellinkMakenLukteNietProbeer')); return }
        out(location.origin + r.j.path, `${uiText('uiLiedjes.linkGekopieerdIedereenMetDe')} ${r.j.ref.slice(0, 4)}).`);
        return;
      }
      out(location.origin + '/#' + await enc2(s), uiText('uiLiedjes.linkGekopieerdDezeLokaleKopie'));
    }
    if (a === 'imp' && !bandReadonly()) {
      const value = b.querySelector<HTMLTextAreaElement>('.code')!.value;
      const path = codePath(value);
      if (path.startsWith('/s/')) {
        const r = await api('GET', '/api' + path);
        if (!r.ok || r.j.kind !== 'voicing_sheet') { msg(r.status === 429 ? uiText('uiLiedjes.wachtEenMinuutEnProbeer') : uiText('uiLiedjes.deDeellinkIsOngeldigOf')); return }
        addCollection(clean(r.j.sheet)); msg(uiText('uiLiedjes.collectieToegevoegd')); return;
      }
      try { const x = await dec2(value); addCollection(x); msg(uiText('copy.addedCount', {name: cur().name, n: cur().chords.length})) }
      catch { msg(uiText('uiLiedjes.datLijktGeenGeldigeDeellink')) }
    }
  };
}

export function addCollection(s: any) {
  snap();
  const n: Coll = { id: uid(), ...clean(s), ...(app.me ? { own: true } : { loc: true }) };
  st.sets.push(n); st.cur = n.id; lv.tab = 'coll'; persist(); drawAll();
}

/** Every collectie on this device (the band's, the member's own, device-only ones). */
export const collecties = (): readonly Coll[] => st.sets;

/**
 * "Bewaar als collectie": a personal snapshot of a song's, setlist's or
 * gig's grips (chord names and shapes only; never text). Returns its local id.
 */
export function saveSnapshot(name: string, chords: Grip[], src: { kind: string; id: number }): string {
  const n: Coll = { id: uid(), name: name.slice(0, 60), chords: chords.slice(0, 200).map(g => cpGrip(g)), ...(app.me ? { own: true, src } : { loc: true }) };
  snap(); st.sets.push(n); st.cur = n.id; lv.tab = 'coll'; persist(); drawAll();
  return n.id;
}

// ---------- wiring ----------
export function initGrepen() {
  for (const b of document.querySelectorAll<HTMLElement>('[data-gtab]')) b.onclick = () => { lv.tab = b.dataset.gtab as any; saveLS(); drawTabs(); emit('destination') };
  $('gFind').addEventListener('submit', e => {
    e.preventDefault();
    const f = findChord($<HTMLInputElement>('gQ').value);
    if (!f) { toast(uiText('uiLiedjes.datAkkoordKenIkNog')); return }
    lv.root = f.r; lv.q = f.k; lv.fam = 'Alle'; saveLS(); drawLib();
  });
  $('gChooser').addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const r = t.closest<HTMLElement>('[data-r]'), q = t.closest<HTMLElement>('[data-q]');
    if (r) lv.root = +r.dataset.r!;
    else if (q) lv.q = q.dataset.q!;
    else return;
    saveLS(); drawLib();
  });
  $('gGrid').addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const fm = t.closest<HTMLElement>('[data-fm]');
    if (fm) { lv.fam = fm.dataset.fm!; saveLS(); drawLib(); return }
    const g = t.closest<HTMLElement>('[data-i]');
    if (!g) return;
    const i = +g.dataset.i!;
    gripPanel(items[i].c, { lib: i });
    for (const x of $('gGrid').querySelectorAll('.cur')) x.classList.remove('cur');
    g.classList.add('cur');
  });
  $('gBlank').onclick = () => gripPanel(blankGrip(), {});
  $('gSets').onchange = () => { pendingCollection = 0; st.cur = $<HTMLSelectElement>('gSets').value; saveLS(); drawColl(); emit('destination') };
  $('gName').addEventListener('input', () => { if (fixed()) return; cur().name = $<HTMLInputElement>('gName').value; persist() });
  $('gName').addEventListener('change', drawColl);
  $('gNew').onclick = () => { if (bandReadonly()) return; snap(); const s: Coll = { id: uid(), name: uiText('uiLiedjes.nieuweCollectie'), chords: [], ...(app.me ? { own: true } : { loc: true }) }; st.sets.push(s); st.cur = s.id; persist(); drawColl(); $<HTMLInputElement>('gName').select() };
  $('gDel').onclick = () => fixed() ? undefined : arm($('gDel'), uiText('setlist.really'), () => {
    const s = cur(); snap();
    st.sets = st.sets.filter(x => x.id !== s.id);
    if (!st.sets.length) st.sets.push({ id: uid(), name: uiText('uiLiedjes.nieuweCollectie'), chords: [] });
    st.cur = st.sets[0].id; persist(); drawColl();
    toast(uiText('uiLiedjes.isVerwijderdOngedaan', {name: s.name || uiText('firstday.untitled'), verb: verb('click')}), 8000);
  });
  $('gUndo').onclick = () => {
    if (bandReadonly() && st.sets.some(synced)) return; // the undo could reach a collectie the server keeps
    const h = undoStack.pop(); if (!h) return;
    const cid = st.cur; st.sets = JSON.parse(h); st.cur = st.sets.some(s => s.id === cid) ? cid : st.sets[0].id; persist(); drawColl();
  };
  $('gShare').onclick = sharePanel;
  $('gOwn').addEventListener('click', e => {
    const t = e.target as HTMLElement;
    if (bandReadonly()) return; // both buttons save to the server
    if (t.closest('#gMine')) { cur().loc = false; cur().own = true; persist(); drawColl(); toast(uiText('uiLiedjes.bewaardInJeAccountAlleen')) }
    if (t.closest('#gUp')) {
      const c = cur();
      // Personal (in the account): the band gets its own copy, yours stays yours (docs/BANDS.md Q5).
      if (c.own && c.sid) {
        api('POST', `/api/sheets/${c.sid}/band`).then(r => { if (r.ok) { toast(uiText('uiLiedjes.eenKopieStaatNuBij'), 5000, 'nod'); sync(true) } else toast(uiText('uiLiedjes.delenLukteNiet'), 5000, 'shake') });
      } else { c.loc = false; c.own = false; persist(); drawColl(); toast(uiText('uiLiedjes.deCollectieWordtGedeeldMet')) }
    }
  });
  $('gTrain').onclick = () => nav(`/oefenen?bron=coll:${cur().id}`);
  $('gFindSequence').onclick = () => findPanel(cur());
  $('gSeed').onclick = () => seedPanel(cur());
  $('gCards').addEventListener('click', e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-e],[data-m],[data-x]');
    if (!t) return;
    const cs = cur().chords;
    if (t.dataset.e !== undefined) { const i = +t.dataset.e; gripPanel(cs[i], { coll: i }); return }
    if (fixed()) return;
    snap();
    if (t.dataset.m !== undefined) { const i = +t.dataset.m, j = i + +t.dataset.d!; if (j < 0 || j >= cs.length) { undoStack.pop(); return }[cs[i], cs[j]] = [cs[j], cs[i]] }
    if (t.dataset.x !== undefined) cs.splice(+t.dataset.x, 1);
    persist(); drawColl();
  });
  onCtx($('gCards'), t => {
    const b = t.closest<HTMLElement>('.cd'); if (!b) return null;
    const i = +b.querySelector<HTMLElement>('[data-e]')!.dataset.e!, cs = cur().chords;
    const edit = (f: () => void) => () => { snap(); f(); persist(); drawColl() };
    const head: CtxItem[] = [{ label: cs[i].n || uiText('uiLiedjes.greep') },
      { label: uiText('set.open'), icon: 'open', run: () => gripPanel(cs[i], { coll: i }) }];
    if (fixed()) return head; // read-only band: open it, nothing that changes the collectie
    return [...head,
      { label: uiText('copy.duplicate'), icon: 'copy', run: edit(() => cs.splice(i + 1, 0, cpGrip(cs[i]))) },
      { label: uiText('uiLiedjes.naarHetBegin'), icon: 'left', off: i === 0, run: edit(() => cs.unshift(...cs.splice(i, 1))) },
      { label: uiText('uiLiedjes.naarHetEind'), icon: 'right', off: i === cs.length - 1, run: edit(() => cs.push(...cs.splice(i, 1))) },
      '-', { label: uiText('firstday.delete'), icon: 'x', danger: true, run: edit(() => cs.splice(i, 1)) }];
  });
  onCtx($('gGrid'), t => {
    const g = t.closest<HTMLElement>('[data-i]'); if (!g) return null;
    const it = items[+g.dataset.i!];
    const open: CtxItem = { label: uiText('sheetUI.details'), icon: 'open', run: () => gripPanel(it.c, { lib: +g.dataset.i! }) };
    if (fixed()) return [open];
    return [open,
      { label: `${uiText('uiLiedjes.toevoegenAan')} ${cur().name || 'collectie'}`, icon: 'plus', run: () => { snap(); cur().chords.push(cpGrip(it.c)); persist(); drawColl(); toast(uiText('uiLiedjes.toegevoegd')) } }];
  });
  addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && $('vGrepen').classList.contains('active') && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) { e.preventDefault(); $('gUndo').click() }
  });
  addEventListener('visibilitychange', () => { if (!document.hidden && app.me) sync(true) });
  on('me', onMe);
  on('settings', () => { saveLS(); drawLib(); drawColl(); if (inspectorOpen() && redrawPanel) redrawPanel() });
  drawAll();
}
let pendingCollection = 0;
function revealCollection() {
  const match = st.sets.find(s => s.sid === pendingCollection);
  if (!match || !app.me || st.ws !== app.me.workspace.id) return;
  pendingCollection = 0;
  st.cur = match.id; lv.tab = 'coll'; saveLS(); drawTabs(); drawColl();
}
export function sharedCollection(){
  if(lv.tab!=='coll')return 0;
  const c=cur();
  return c.own||c.loc||!c.sid?undefined:c.sid;
}
/** Only link to a single library chord. A separate slash bass would be lost. */
export function libraryChord(q: string) {
  if (!q || q.length > 32 || /\s/.test(q)) return null;
  const f = findChord(q);
  return f && typeof f.k === 'string' && f.bass == null ? f : null;
}

export function showGrepen(following=false) {
  // A tool of Oefenen (U85): on a phone the object header, back to Oefenen (U93).
  objectHead(document.querySelector<HTMLElement>('#vGrepen .gwrap')!, { back: '/oefenen', backLabel: uiText('rail.oefenen'), title: uiText('rail.grepen') });
  const params = new URLSearchParams(location.search);
  const q = params.get('akkoord') || '', chord = libraryChord(q);
  pendingCollection = Number(params.get('collectie'));
  if (pendingCollection > 0) revealCollection();
  else if (chord) {
    $<HTMLInputElement>('gQ').value = q;
    lv.tab = 'lib'; lv.root = chord.r; lv.q = chord.k; lv.fam = 'Alle'; sel = null;
  } else if (following) lv.tab = 'lib';
  useTuning(TUNINGS[0]); // the library is standard tuning; songs set their own
  drawAll();
}
export { sameShape, NOTES };
