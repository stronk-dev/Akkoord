import { locale, t as uiText, tn, uiTable } from './i18n.ts';
import { batch } from './batch.ts';
// "Gebruik in liedje" (docs/PRACTICE.md §9, options B and C).
//  B: "Waar zit deze reeks?" finds a collectie's chord order in song sections
//     and writes its grips as section picks (only the chords that match).
//  C: seed a new song, or a new section in the editor, from a collectie.
// Only the grepenset and chord-only lines are written: lyrics and anchors are
// never touched. Every write is rev-checked; a stale base never overwrites.

import { $, esc, api, app, look, toast, inspector, nav, mascot } from './core.ts';
import { icon } from './icons.ts';
import { dia } from '../music/diagram.ts';
import { parseSong, type Song } from '../song/parse.ts';
import { parseChord } from '../song/chord.ts';
import { instOf, instrument } from '../music/instrument.ts';
import type { Grip } from '../song/resolve.ts';
import { findReeks, matchSection, sectionSeq, applyMatch, matchBefore, untouched, undoMatch, seedSong, seedSection, seedPicks, freeName, type Match } from '../music/match.ts';
import { collecties } from './grepen.ts';
import { changeSongSheet, loadBandSongs, type SheetBase } from './songs.ts';

type Coll = { id?: string; name: string; chords: Grip[] };
/** Writes a change to a song's grepenset: ok(newer) decides whether it still applies after a 409. */
export type SheetWrite = (change: (c: Grip[]) => Grip[], ok: (c: Grip[]) => boolean) => Promise<'ok' | 'conflict' | 'fail'>;

/** The collectie's grips for my instrument that have a chord name (only those can be found in text). */
function reeksOf(c: Coll): { reeks: Grip[]; left: number } {
  const reeks = c.chords.filter(g => instOf(g) === instrument().id && parseChord(g.n || ''));
  return { reeks, left: c.chords.length - reeks.length };
}
const leftNote = (n: number) => n ? `${n === 1 ? uiText('uiAgenda.eenGreepDoet') : n + ` ${uiText('uiAgenda.grepenDoen')}`} ${uiText('uiAgenda.nietMeeGeenAkkoordnaamOf')}` : '';

function kindLabel(m: Match): string {
  if (m.kind === 'partial') return `${m.hits} ${uiText('uiAgenda.van')} ${m.total}`;
  if (m.kind === 'exact') return 'precies';
  const d = m.semis > 6 ? m.semis - 12 : m.semis;
  return `verschoven, ${d > 0 ? '+' : '−'}${Math.abs(d)} ${Math.abs(d) === 1 ? 'halve toon' : 'halve tonen'}`;
}

// ---------- one match: preview, use, undo ----------
interface Card { key: string; title: string; href?: string; m: Match; write: SheetWrite; done?: { before: ReturnType<typeof matchBefore> }; note?: string; check?: () => Promise<Match | null>;
  /** The open band song (J11 row 24): Gebruiken opens Proberen on the sheet instead of saving. */
  tryIt?: () => void }

function cardHtml(c: Card, i: number): string {
  const m = c.m, lk = look();
  const cells = m.cells.map(x => {
    const cls = x.ok ? (x.grip ? 'ok' : 'open') : 'no';
    const tip = !x.have ? uiText('musicMsg.shortSection') : x.ok ? (x.grip ? `${x.have}${uiText('uiAgenda.greepUitDeCollectie')}` : `${x.have}${uiText('uiAgenda.openGreepVerschuiftNietMee')}`) : uiText('uiAgenda.hierStaat', {current: x.have, wanted: x.want});
    return `<span class="rkx ${cls}" data-tip="${esc(tip)}">${x.ok && x.grip ? dia({ ...x.grip, n: '' }, { ...lk }) : ''}<b>${esc(x.have ?? '–')}</b>${x.ok ? '' : `<small>${esc(x.want)}</small>`}</span>`;
  }).join('');
  const skip = m.skipped.length ? `<p class="small">${uiText('uiAgenda.blijftZoalsHetWas')} ${m.skipped.map(s => `${esc(s.sym)} (${s.why === 'open' ? uiText('uiAgenda.openGreep') : uiText('uiAgenda.andersDanDeCollectie')})`).join(', ')}.</p>` : '';
  const head = c.href ? `<a href="${c.href}">${esc(c.title)}</a>` : `<b>${esc(c.title)}</b>`;
  const act = c.done
    ? `<p class="rkdone">${icon('check')} ${uiText('uiAgenda.gebruiktIn')} ${esc(m.section)}. <button class="sm" data-rk="undo" data-i="${i}">${uiText('uiAgenda.ongedaanMaken')}</button></p>`
    : m.writes.length ? `<button class="sm pri" data-rk="use" data-i="${i}">${uiText('uiAgenda.gebruikDezeGrepenIn')} ${esc(m.section)}</button>` : `<p class="small">${uiText('uiAgenda.geenGreepDieMeeKan')}</p>`;
  return `<div class="rkm" data-k="${esc(c.key)}"><div class="rkh">${head} · ${esc(m.section)} <span class="badge">${esc(kindLabel(m))}</span>${m.rotate ? ` <span class="small">${uiText('uiAgenda.begintBij')} ${esc(m.cells[0].have ?? '')}</span>` : ''}</div>
    <div class="rkc">${cells}</div>${skip}${c.note ? `<p class="rknote">${esc(c.note)}</p>` : ''}${act}</div>`;
}

async function onCard(cards: Card[], t: HTMLElement, redraw: () => void) {
  const b = t.closest<HTMLElement>('[data-rk]');
  if (!b) return;
  const c = cards[+b.dataset.i!];
  if (!c) return;
  (b as HTMLButtonElement).disabled = true;
  c.note = '';
  if (b.dataset.rk === 'use') {
    if (c.tryIt) { (b as HTMLButtonElement).disabled = false; c.tryIt(); return }
    if (c.check) { // the song text may have changed since the preview
      const now = await c.check();
      const same = (a: Match | null) => !!a && a.writes.map(w => w.sym + ':' + w.grip.f.join('.')).join() === c.m.writes.map(w => w.sym + ':' + w.grip.f.join('.')).join();
      if (!same(now)) { if (now) c.m = now; c.note = now ? uiText('uiAgenda.hetLiedjeIsIntussenVeranderd') : uiText('uiAgenda.hetLiedjeIsIntussenVeranderd2'); redraw(); return }
    }
    const st: { before: ReturnType<typeof matchBefore> | null } = { before: null };
    const r = await c.write(sheet => { st.before = matchBefore(sheet, c.m); return applyMatch(sheet, c.m) },
      sheet => !st.before || untouched(sheet, c.m.section, st.before));
    if (r === 'ok' && st.before) { c.done = { before: st.before }; toast(`${uiText('uiAgenda.grepenGebruiktIn')} ${c.m.section}.`, 5000, 'nod') }
    else if (r === 'conflict') { c.note = `${uiText('uiAgenda.iemandHeeftNetDeGrepen')} ${c.m.section} ${uiText('uiAgenda.gewijzigdErIsNietsOverschreven')}`; mascot('shake') }
    else toast(uiText('uiAgenda.grepenOpslaanLukteNietOffline'), 5000, 'shake');
  } else if (b.dataset.rk === 'undo' && c.done) {
    const st: { kept: string[] } = { kept: [] };
    const before = c.done.before;
    const r = await c.write(sheet => { const u = undoMatch(sheet, c.m, before); st.kept = u.kept; return u.sheet }, () => true);
    if (r === 'ok') { c.done = undefined; c.note = st.kept.length ? uiText('uiAgenda.teruggezetBehalve', { list: new Intl.ListFormat(locale(), { type: 'conjunction' }).format(st.kept) }) : uiText('uiAgenda.teruggezet') }
    else toast(uiText('uiAgenda.terugzettenLukteNietOffline'), 5000, 'shake');
  }
  redraw();
}

function bindCards(host: HTMLElement, cards: Card[]) {
  const redraw = () => { host.innerHTML = cards.map(cardHtml).join('') };
  redraw();
  host.onclick = e => { void onCard(cards, e.target as HTMLElement, redraw) };
}

/** A band song's write: rev-checked against the copy the preview was made from. */
function bandWrite(id: number, base: SheetBase): SheetWrite {
  let sh = base;
  return async (change, ok) => {
    const r = await changeSongSheet(id, sh, change, ok);
    if (r.sheet) sh = r.sheet;
    return r.status;
  };
}

// ---------- B from a collectie: every song ----------
export async function findPanel(c: Coll) {
  const b = inspector(`${uiText('uiAgenda.waarZit')}${c.name || uiText('firstday.untitled')}”?`);
  if (!app.me) { b.innerHTML = `<p class="small">${uiText('uiAgenda.meldJeAanOmDe')}</p>`; return }
  const { reeks, left } = reeksOf(c);
  const seed = `<p class="rkseed"><button class="sm" data-rk="seed">${icon('plus')} ${uiText('uiAgenda.nieuwLiedjeVanDezeReeks')}</button></p>`;
  if (reeks.length < 2) { b.innerHTML = `<p class="small">${uiText('uiAgenda.eenReeksHeeftMinstensTwee')} ${leftNote(left)}</p>`; return }
  b.innerHTML = `<p class="small">${uiText('uiAgenda.liedjesDoorzoeken')}</p>`;
  const pending = b.firstChild, who = app.me;
  const current = () => b.firstChild === pending && app.me === who;
  const list = await api<any[]>('GET', '/api/songs');
  if (!current()) return;
  if (!list.ok) { b.innerHTML = `<p class="small">${uiText('uiAgenda.liedjesLadenLukteNiet')}</p>`; return }
  const docs = await batch(list.j, s => api<any>('GET', `/api/songs/${s.id}`), current);
  if (!docs) return;
  const cards: Card[] = [];
  for (const d of docs) {
    if (!d.ok) continue;
    const id = d.j.id as number, title = (d.j.title as string) || uiText('firstday.untitled');
    const base: SheetBase = d.j.sheet ? { id: d.j.sheet.id, rev: d.j.sheet.rev, chords: d.j.sheet.chords } : { id: null, rev: 0, chords: [] };
    const write = bandWrite(id, base);
    for (const m of findReeks(parseSong(d.j.body), reeks))
      cards.push({ key: `${id}:${m.section}`, title, href: `/liedjes/${id}`, m, write, check: async () => {
        const r = await api<any>('GET', `/api/songs/${id}`);
        return r.ok ? matchSection(sectionSeq(parseSong(r.j.body), m.section), reeks, m.section) : m;
      } });
  }
  const order = { exact: 0, transposed: 1, partial: 2 };
  cards.sort((p, q) => order[p.m.kind] - order[q.m.kind] || q.m.hits / q.m.total - p.m.hits / p.m.total);
  const n = (k: Match['kind']) => cards.filter(x => x.m.kind === k).length;
  b.innerHTML = `<p class="small">${uiText('musicMsg.order')} ${reeks.map(g => `<b>${esc(g.n)}</b>`).join(' → ')} ${uiText('uiAgenda.alsLusInDeAkkoorden')} ${leftNote(left)}</p>
    <p class="small" id="rkSum">${cards.length ? uiText('uiAgenda.reeksTelling', { exact: n('exact'), moved: n('transposed'), near: n('partial') }) : uiText('uiAgenda.dezeReeksZitNogIn')}</p>
    <div id="rkList"></div>${seed}`;
  bindCards($('rkList'), cards);
  b.querySelector<HTMLElement>('[data-rk=seed]')!.onclick = () => seedPanel(c);
}

// ---------- B from a song's section ----------
export interface SectionHost { title: string; song: Song; section: string; write: SheetWrite;
  /** Try the grips on the sheet first (Proberen, J11): the change, the collectie's name, the section. */
  tryIt?: (change: (c: Grip[]) => Grip[], name: string, section: string) => void }
export function sectionPanel(h: SectionHost) {
  const b = inspector(`${uiText('uiAgenda.grepenUitCollectie')} ${h.section}`);
  const seq = sectionSeq(h.song, h.section);
  const cards: Card[] = [];
  let none = 0;
  for (const c of collecties()) {
    const { reeks } = reeksOf(c);
    const m = reeks.length >= 2 ? matchSection(seq, reeks, h.section) : null;
    if (m) cards.push({ key: c.id, title: c.name || uiText('firstday.untitled'), m, write: h.write,
      ...(h.tryIt ? { tryIt: () => h.tryIt!(sheet => applyMatch(sheet, m), c.name || uiText('firstday.untitled'), h.section) } : {}) });
    else none++;
  }
  const order = { exact: 0, transposed: 1, partial: 2 };
  cards.sort((p, q) => order[p.m.kind] - order[q.m.kind] || q.m.hits / q.m.total - p.m.hits / p.m.total);
  b.innerHTML = `<p class="small">${esc(uiText('uiAgenda.collectiesInSectie', { section: h.section, chords: seq.join(' → ') || uiText('uiAgenda.geenAkkoorden') }))}</p>
    <div id="rkList"></div>${!cards.length ? `<p class="small">${uiText('uiAgenda.geenCollectiePast')}${none ? ` (${tn('uiAgenda.bekekenAantal', none)})` : ''}${uiText('uiAgenda.maakErEenInGrepen')}</p>` : ''}`;
  bindCards($('rkList'), cards);
}

// ---------- C: a new song from a collectie ----------
const SECS = uiTable(() => (['Intro', uiText('landing.verse'), uiText('landing.chorus'), 'Brug', 'Solo', 'Outro']));
function seedForm(names: string[], want: string): string {
  return `<div class="rkform"><label>${uiText('align.section')} <input id="rkSec" maxlength="40" list="rkSecs" value="${esc(freeName(want, names))}"></label><datalist id="rkSecs">${SECS.map(s => `<option value="${s}">`).join('')}</datalist>
    <label>${uiText('uiAgenda.matenPerAkkoord')} <select id="rkBars">${[1, 2, 4].map(n => `<option${n === 1 ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    <label>${uiText('uiOpnames.tellenPerMaat')} <select id="rkBeats">${[2, 3, 4, 6].map(n => `<option${n === 4 ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div>
    <pre class="rkpre" id="rkPre"></pre>`;
}
const formOpts = (names: string[]) => ({ section: freeName(($('rkSec') as HTMLInputElement).value.replace(/[[\]\n]/g, '').trim() || 'Intro', names), bars: +($('rkBars') as HTMLSelectElement).value, beats: +($('rkBeats') as HTMLSelectElement).value });

export function seedPanel(c: Coll) {
  const b = inspector(`${uiText('uiAgenda.nieuwLiedjeVan')}${c.name || uiText('firstday.untitled')}”`);
  if (!app.me) { b.innerHTML = `<p class="small">${uiText('uiAgenda.meldJeAanOmEen')}</p>`; return }
  const { reeks, left } = reeksOf(c);
  if (!reeks.length) { b.innerHTML = `<p class="small">${uiText('uiAgenda.geenGrepenMetEenAkkoordnaam')} ${leftNote(left)}</p>`; return }
  b.innerHTML = `<p class="small">${uiText('uiAgenda.eenLiedjeMetAlleenAkkoorden')} ${leftNote(left)}</p>
    <label class="rkt">${uiText('firstbook.title')} <input id="rkTitle" maxlength="80" value="${esc(c.name || '')}"></label>${seedForm([], uiText('landing.verse'))}
    <button class="pri" id="rkMake">${icon('plus')} ${uiText('uiAgenda.maakLiedje')}</button>`;
  const draw = () => { $('rkPre').textContent = seedSong(($('rkTitle') as HTMLInputElement).value, reeks, formOpts([])).body };
  b.oninput = draw; draw();
  $('rkMake').onclick = async () => {
    ($('rkMake') as HTMLButtonElement).disabled = true;
    const s = seedSong(($('rkTitle') as HTMLInputElement).value, reeks, formOpts([]));
    const r = await api<any>('POST', '/api/songs', { body: s.body });
    if (!r.ok) { toast(uiText('uiAgenda.liedjeMakenLukteNiet'), 5000, 'shake'); ($('rkMake') as HTMLButtonElement).disabled = false; return }
    const sh = await api<any>('POST', `/api/songs/${r.j.id}/sheet`, { name: '', chords: s.picks });
    if (!sh.ok) toast(uiText('uiAgenda.hetLiedjeStaatErMaar'), 6000, 'shake');
    else toast(uiText('uiAgenda.liedjeGemaaktMetDeGrepen'), 5000, 'nod');
    await loadBandSongs();
    nav(`/liedjes/${r.j.id}`);
  };
}

// ---------- C: a section in the editor ----------
export interface InsertHost { names: string[]; insert(text: string): void; addPicks(change: (c: Grip[]) => Grip[]): void }
export function insertPanel(h: InsertHost) {
  const b = inspector(uiText('uiAgenda.sectieUitCollectie'));
  const colls = collecties().filter(c => reeksOf(c).reeks.length);
  if (!colls.length) { b.innerHTML = `<p class="small">${uiText('uiAgenda.nogGeenCollectieMetGrepen')}</p>`; return }
  b.innerHTML = `<p class="small">${uiText('uiAgenda.eenNieuweSectieMetAlleen')}</p>
    <label class="rkt">${uiText('learn.collection')} <select id="rkColl">${colls.map((c, i) => `<option value="${i}">${esc(c.name || uiText('firstday.untitled'))}</option>`).join('')}</select></label>${seedForm(h.names, uiText('landing.verse'))}
    <p class="small" id="rkLeft"></p><button class="pri" id="rkIns">${icon('plus')} ${uiText('uiAgenda.invoegen')}</button>`;
  const pickd = () => reeksOf(colls[+($('rkColl') as HTMLSelectElement).value]);
  const draw = () => { const p = pickd(); $('rkPre').textContent = seedSection(p.reeks.map(g => g.n), formOpts(h.names)); $('rkLeft').textContent = leftNote(p.left) };
  b.oninput = draw; draw();
  $('rkIns').onclick = () => {
    const { reeks } = pickd(), o = formOpts(h.names);
    h.insert(seedSection(reeks.map(g => g.n), o));
    h.addPicks(sheet => seedPicks(sheet, reeks, o.section));
    b.innerHTML = `<p class="rkdone">${icon('check')} ${esc(o.section)} ${uiText('uiAgenda.ingevoegdOngedaanMakenKanIn')}</p>`;
  };
}
