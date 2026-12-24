import { MISMATCH, UNCHECKABLE } from '../song/plausible.ts';
import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Aanvullen: the review of one proposal for the whole song (docs/AANVULLEN.md
// §5.2, A2). It takes the place of the text field in the editor while it is
// open: the song as a diff, every change inline (old struck through, new in the
// suggestion colour, a bar to check dashed with a "?"), with Kiezen and Overslaan
// per change and per section, filter chips per kind, Vorige and Volgende, and
// Alleen een deel. The sheet beside it shows the song as it would be saved.
// Saving (Selectie opslaan in the Proberen bar), undo and a stale base belong
// to songs.ts; this module only keeps the choices.
//
// Source cards (A8, A9): when sheetGaps says chords or words are missing, a
// card on top offers them: *Akkoorden erbij* from the server's chord catalogue
// (artist, title and the song's Spotify id, the importer's search) or a pasted
// chart; *Tekst erbij* from LRCLIB (the importer's signed-in request: artist
// and title, then the record id) or pasted words. Everything is worked out in
// this browser (fill.ts); nothing is saved before Selectie opslaan. A group's
// source can be swapped per section (Bron), a chart in capo shapes is one
// switch away, and a change can be edited in place (Aanpassen).
//
// Gereedschap (A5, gereedschap.ts, song/tools.ts): a tool's changes for one
// spot join an open proposal (they replace what they overlap, with a margin
// marker), or open this review on their own: then the Proberen bar's
// Selectie opslaan saves the chosen changes as one revision with undo.

import { t as labelText } from './i18n.ts';
import { esc } from './core.ts';
import { icon } from './icons.ts';
import {
  applyProposal, baseRow, buildProposal, counts, dropping, editedRows, overlaps, proposalLabel, reviewOrder, taken, toolProposal, unsure, withTool, written,
  type Card, type Change, type ChordSource, type Proposal, type Scope, type Sources,
} from '../song/proposal.ts';
import { fmtClock, headRow, parseClock, parseSong } from '../song/parse.ts';
import { repeatedGrid } from '../song/pairedBars.ts';
import { sheetGaps } from '../song/gaps.ts';
import { sourceHere, spotName, type Spot } from '../song/tools.ts';
import { chartFromPaste, chartFromProgression } from '../song/fill.ts';
import { plausibility, VERDICT_RANK, type Plausibility } from '../song/plausible.ts';
import { chartParts, partLabel } from '../song/progression.ts';
import { trackURL, type Progression } from '../song/discovery.ts';
import { discover, progressionBody } from './songfind.ts';
import { lrclibGet, lrclibSearch, type LrcRecord } from './lookup.ts';
import { madeBy, verdictHtml } from './bronnen.ts';
import { analyseTake, practiceTakes, type PracticeTake } from './takeanalysis.ts';
import { meetikken, meetikkenFor, type DockTaps } from './follow.ts';
import { USED_LABEL } from '../song/takeinputs.ts';

export interface FillOptions {
  scope?: Scope;
  /** Source rows [from, to) selected in the editor when it opened: offered as a part. */
  selection?: [number, number] | null;
  /** Show the text as it would be saved now (the sheet and the read-only editor). */
  show(text: string): void;
  selectionState(n: number, editing: boolean, blocked: boolean, available: boolean): void;
  /** Sources brought in earlier (the proposal made again on the newest version). */
  sources?: Sources;
  /** The band song (and personal version), for bar lines from a take or Meetikken. */
  song?: number;
  version?: number;
  /** A tool's changes on their own (Gereedschap used outside a proposal). */
  tool?: ToolRun;
  /** A row of the review was tapped (base row): true when a tool took the tap. */
  rowTap?(row: number): boolean;
  /**
   * A hand-off from elsewhere (A11): Tekst importeren opens with the words'
   * card, Bronnen with both cards, a catalogue chart with the chords: those
   * cards show also when nothing is missing, and the list is filtered to that kind.
   */
  focus?: Card | 'both';
  /** The whole importer (a file, audio, the full text), from the words' card. */
  importer?(): void;
  /** Bronnen, to link a take or a recording; the proposal comes back from there. */
  toSources?(): void;
}

/** One run of a tool on one spot: its title ("Wissen · Brug") and its changes on the base. */
export interface ToolRun {
  title: string;
  changes: Change[];
  /** A source card for one spot, then the spot that produced the changes. */
  repair?: { kind: Card; spot: Spot };
  fromSource?: { kind: Card; spot: Spot };
}

export interface FillCtl {
  /** The text with the taken changes. */
  text(): string;
  /** The revision label ("Aangevuld: …"), empty when nothing is taken. */
  label(): string;
  scope(): Scope;
  /** A header on the preview sheet, in the coordinates of the proposed text. */
  sectionAt(row: number): void;
  /** The sources brought in, to make the proposal again on another base. */
  sources(): Sources;
  /** Bar lines from a Meetikken result (follow.ts onMeetikken). */
  taps(r: DockTaps): void;
  /** The base changed on the server: say so, offer to start again on the newest version. */
  stale(retry: () => void): void;
  /** Whether this review holds a tool's changes alone (Overnemen saves them at once). */
  isTool(): boolean;
  cancelRepair(): void;
  /** A tool ran on a spot: its changes join the proposal, or replace the tool's earlier run. */
  tool(run: ToolRun): void;
  /** The base row of a row of the text as shown now. */
  baseRow(row: number): number;
  close(): void;
}

type Filter = 'all' | 'bars' | 'chords' | 'lyrics' | 'field' | 'check';
const WHAT: Record<Change['kind'], string> = uiTable(() => ({ bars: 'Maatstrepen', field: 'Veld', chords: uiText('cover.chords'), lyrics: uiText('songs.textTab') }));
const LEVEL: Record<string, string> = { Zeker: 'Zeker', Waarschijnlijk: 'Waarschijnlijk', Nakijken: 'Nakijken' };
const CONTEXT = 2; // unchanged rows shown around a change
let open: FillCtl | null = null;

/** Close a proposal that is still open (another song, a reload of the text). */
export function closeFill() { open?.close() }

/** The editor toolbar button: icon, label, badge with what the proposal would offer. */
export function fillButton(): HTMLButtonElement {
  const b = document.createElement('button');
  b.id = 'edFill';
  b.setAttribute('aria-pressed', 'false');
  b.setAttribute('aria-label', uiText('uiLiedjes.aanvullenOntbrekendeAkkoordenMaatstrepenTekst'));
  b.dataset.tip = uiText('uiLiedjes.aanvullenOntbrekendeAkkoordenMaatstrepenTekst2');
  b.innerHTML = `${icon('fill')}<span class="efl"> ${uiText('cover.fill')}</span><span class="fbadge" id="edFillN" hidden></span>`;
  return b;
}

let badgeT = 0;
/** Count what the proposal would offer, a moment after the text settles. */
export function fillBadge(text: () => string, on: boolean) {
  clearTimeout(badgeT);
  const n = document.getElementById('edFillN');
  if (!n) return;
  if (!on) { n.hidden = true; return }
  badgeT = window.setTimeout(() => {
    let k = 0;
    // Changes from the text, plus a source card per missing piece (chords, words).
    try { const p = buildProposal(text()); k = p.changes.length + p.cards.length + (p.pairedOffer ?? 0) } catch { k = 0 }
    n.hidden = !k;
    n.textContent = String(k);
    document.getElementById('edFill')?.setAttribute('aria-label', `${uiText('uiLiedjes.aanvullenOntbrekendeAkkoordenMaatstrepenTekst')}${k ? ` (${k} voorstel${k > 1 ? 'len' : ''})` : ''}`);
  }, 500);
}

const levelChip = (c: { level: string }) =>
  `<span class="flv lv-${c.level}">${c.level === 'Nakijken' ? '<b class="fq" aria-hidden="true">?</b> ' : ''}${LEVEL[c.level] ?? c.level}</span>`;

/** A changed row: the bars to check get a dashed "?" mark on their "|". */
function newLine(c: Change, i: number, line: string): string {
  const cols = unsure(c).get(i);
  if (!cols?.size) return esc(line);
  let out = '';
  for (let k = 0; k < line.length; k++) out += cols.has(k) ? `<span class="fqb" title="${uiAttribute('uiLiedjes.nakijken')}">${esc(line[k])}</span>` : esc(line[k]);
  return out;
}

interface CardState { open: boolean; tab: 'find' | 'paste'; artist: string; title: string; paste: string; msg: string; busy: boolean }
const CARD: Record<Card, { title: string; ic: string; find: string; none: string; note: string; paste: string }> = uiTable(() => ({
  chords: {
    title: uiText('uiLiedjes.akkoordenErbij'), ic: 'chords', find: 'Catalogus', none: uiText('uiLiedjes.nogZonderAkkoorden'),
    note: uiText('uiLiedjes.zoektInDeAkkoordencatalogusVan'), paste: uiText('uiLiedjes.plakEenAkkoordschemaAkkoordenBoven'),
  },
  lyrics: {
    title: uiText('uiLiedjes.tekstErbij'), ic: 'file', find: 'LRCLIB', none: uiText('uiLiedjes.nogZonderTekst'),
    note: uiText('uiLiedjes.stuurtAlleenArtiestEnTitel'), paste: uiText('uiLiedjes.plakDeTekstMetLege'),
  },
}));

/** Bar-line source from a Meetikken result. */
export const tapSource = (r: DockTaps): NonNullable<Sources['bars']> => ({ inputs: r.inputs, used: r.used.map(u => USED_LABEL[u]), label: `${uiText('landing.hTap')} · ${r.source}` });
const takeName = (t: PracticeTake) => [t.reference ? uiText('learn.reference') : '', t.title || t.name, t.day].filter(Boolean).join(' · ');

/** Open the review in the editor pane. */
export function openFill(pane: HTMLElement, base: string, o: FillOptions): FillCtl {
  open?.close();
  let scope: Scope = o.scope ?? {};
  let sources: Sources = o.sources ?? {};
  // Gereedschap: the tool's changes, merged into every proposal made on this base.
  const toolOnly = !!o.tool;
  let repair = o.tool?.repair;
  let lastRepair: ToolRun['repair'];
  function target(next: ToolRun['repair']) {
    // A selected record may still be loading when the person taps another
    // spot. Never attach that reply to the new spot or the whole proposal.
    lrc?.abort();
    cs.lyrics.busy = false;
    repair = next;
    if (repair) cs[repair.kind].msg = '';
  }
  let extra: Change[] = o.tool?.changes ?? [];
  let toolTitle = o.tool?.title ?? '';
  const make = (sc: Scope, so: Sources = {}) => toolOnly ? toolProposal(base, extra) : withTool(buildProposal(base, sc, so), extra);
  let p: Proposal;
  try { p = make(scope, sources) } catch { sources = {}; p = make(scope) }
  // Direct edits are preselected. Source repairs keep their confidence defaults.
  let chosen = new Map<string, boolean>(toolOnly ? extra.map(c => [c.id, !c.paired] as [string, boolean]) : []);
  /** Aanpassen: the person's own version of a change (rows as they go into the text). */
  let edited = new Map<string, string[]>();
  let editing: string | null = null;
  let filter: Filter = o.focus === 'chords' ? 'chords' : o.focus === 'lyrics' ? 'lyrics' : 'all';
  let shown = new Set<number>(); // collapsed runs opened by the person
  let staleNote: { retry: () => void } | null = null;
  const song = parseSong(base);
  const secAt = new Map(song.sections.flatMap((s, i) => headRow.has(s) ? [[headRow.get(s)!, i] as [number, number]] : []));
  const rows = base.split('\n').map(l => l.replace(/\r$/, ''));
  // Context rows: a long field (Word times) is cut short, the sheet shows it all.
  const ctxRow = (i: number) => { const l = rows[i]; return esc(l.length > 56 && /^\s*[\p{L} ]+:/u.test(l) ? l.slice(0, 52) + ' …' : l) || ' ' };
  // The song's Spotify track, for the catalogue search (Chordonomicon by Spotify id).
  const spotify = (song.meta.link || '').split('\n').map(l => trackURL(l.split(/\s+·\s+/)[0].trim())).find(l => l.startsWith('https://open.spotify.com/track/'));
  const card = (): Record<Card, CardState> => ({
    chords: { open: !sources.chords, tab: 'find', artist: song.artist, title: song.title, paste: '', msg: '', busy: false },
    lyrics: { open: !sources.text, tab: 'find', artist: song.artist, title: song.title, paste: '', msg: '', busy: false },
  });
  const cs = card();
  let chartMiss = false;
  let chartHits: { chart: Progression; pl: Plausibility }[] = [];
  let recHits: LrcRecord[] = [];
  let lrc: AbortController | null = null;
  // Bar lines from a take or Meetikken (A6, A7): the takes once loaded, the one picked, what the card says.
  const bt = { takes: null as PracticeTake[] | null, pick: 0, msg: '', busy: false, link: false };

  const root = document.createElement('div');
  root.id = 'fillPane';
  root.className = 'fillpane';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', uiText('firstday.proposal'));
  pane.querySelector('.edwrap')?.before(root);
  pane.classList.add('filling');
  document.getElementById('edFill')?.setAttribute('aria-pressed', 'true');

  const matches = (c: Change) => filter === 'all' || (filter === 'check' ? c.level === 'Nakijken' : c.kind === filter);
  const now = () => applyProposal(p, chosen, edited);
  const push = () => o.show(now());

  /** A new proposal on the same base (other sources): choices stay for the changes that stayed the same. */
  function adopt(q: Proposal) {
    const same = (id: string) => { const a = p.changes.find(c => c.id === id), b = q.changes.find(c => c.id === id); return !!a && !!b && a.after.join('\n') === b.after.join('\n') && (a.withoutBars ?? []).join('\n') === (b.withoutBars ?? []).join('\n') };
    for (const k of [...chosen.keys()]) if (!same(k.replace(/^drop:/, ''))) chosen.delete(k);
    for (const k of [...edited.keys()]) if (!same(k)) edited.delete(k);
    if (editing && !same(editing)) editing = null;
    p = q; cursor = -1;
    draw(); push();
  }
  /** A spot owns its source. It must not change the rest of the proposal. */
  function acceptSource(next: Sources, kind: Card) {
    if (!repair) {
      if (use(next, kind)) { cs[kind].open = false; draw(); landOn(kind) }
      return;
    }
    const group = kind === 'chords' ? next.chords : next.text;
    const source = group?.list.find(s => s.id === group.pick);
    if (!source || kind !== repair.kind) return;
    let result;
    try { result = sourceHere(base, repair.spot, source) }
    catch (e) { cs[kind].msg = (e as Error).message || uiText('uiLiedjes.dezeBronIsNietTe'); draw(); return }
    if (result.changes.length) {
      ctl.tool({ changes: result.changes, title: toolTitle, fromSource: repair });
    } else {
      cs[kind].msg = result.note ?? uiText('uiLiedjes.geenVerschil');
      draw();
    }
  }

  /** Use other sources; a source that cannot be read says why on its card. */
  function use(next: Sources, kind: Card): boolean {
    let q: Proposal;
    try { q = make(scope, next) } catch (e) { cs[kind].msg = (e as Error).message || uiText('uiLiedjes.dezeBronIsNietTe'); draw(); return false }
    sources = next; cs[kind].msg = '';
    adopt(q);
    return true;
  }

  // The Deel selector, review headings and sheet headings all narrow the
  // same proposal. Keep sources and decisions on unchanged rows in scope.
  function setScope(next: Scope) {
    if (editing) {
      // Do not discard unfinished typing when someone taps the sheet.
      const selector = root.querySelector<HTMLSelectElement>('#fScope');
      if (selector) selector.innerHTML = scopeOptions();
      root.querySelector<HTMLTextAreaElement>('.fedit')?.focus();
      return;
    }
    scope = next;
    shown = new Set(); filter = 'all';
    let q: Proposal;
    try { q = make(scope, sources) } catch { q = make(scope) }
    adopt(q);
    root.querySelector<HTMLSelectElement>('#fScope')?.focus();
  }
  function scopeOptions(): string {
    const cur = scope.sections?.length === 1 ? `s${scope.sections[0]}` : scope.rows ? 'sel' : '';
    const opts = [`<option value="">${uiText('uiLiedjes.heleLiedje')}</option>`];
    song.sections.forEach((s, i) => { if (s.name) opts.push(`<option value="s${i}"${cur === `s${i}` ? ' selected' : ''}>${esc(s.name)}</option>`) });
    const sel = o.selection ?? scope.rows;
    if (sel) opts.push(`<option value="sel"${cur === 'sel' ? ' selected' : ''}>${uiText('uiLiedjes.selectieRegel')} ${sel[0] + 1}${sel[1] - 1 > sel[0] ? `–${sel[1]}` : ''})</option>`);
    return opts.join('');
  }

  function plan(): string {
    if (toolOnly) return uiText('uiLiedjes.alleenDezePlekOvernemenBewaart');
    const m = p.meter, used = p.used.join(' · ');
    const bars = p.changes.some(c => c.kind === 'bars' && !c.paired);
    const meter = bars || m.given ? ` ${uiText('musicMsg.meter')} ${m.given ? uiText('uiLiedjes.uitTime') : uiText('musicMsg.estimated')}: ${m.beats}/${m.unit}${m.given ? '' : ` (${m.conf >= 0.8 ? uiText('musicMsg.certain') : m.conf >= 0.5 ? uiText('musicMsg.likely') : uiText('musicMsg.review')})`}.` : '';
    const counted = p.source === 'count' && bars ? ` ${uiText('uiLiedjes.zonderTijdenGeteldElkeMaat')}` : '';
    const paired = p.changes.some(c => c.paired) ? uiText('musicMsg.pairCheck') : '';
    const skipped = p.pairedSkipped ? uiText('musicMsg.pairSkip') : '';
    if (paired && !bars && !used) return [paired, skipped].filter(Boolean).join(' ');
    const later = p.later.length ? ` ${uiText('uiLiedjes.nietInDitVoorstel')} ${esc(p.later.join(', '))}.` : '';
    return `${used ? uiText('musicMsg.used', { sources:esc(used) }) : ''}${meter}${counted}${later} ${paired} ${skipped}`.trim();
  }

  function summary(): string {
    const n = counts(p), on = p.changes.filter(c => taken(c, chosen)).length;
    if (!n.all && p.pairedOffer) return uiText('musicMsg.pairReason');
    if (!n.all && p.pairedSkipped && !p.cards.length) return uiText('uiLiedjes.nakijken');
    if (!n.all) return repair || p.cards.length ? uiText('uiLiedjes.kiesEenBron') : uiText('uiLiedjes.nietsAanTeVullen');
    return `${uiText(n.all > 1 ? 'musicMsg.changes' : 'musicMsg.change', {n:n.all,on})}${n.check ? ` · ${uiText('musicMsg.check', { n:n.check })}` : ''}`;
  }

  function chip(f: Filter, label: string, n: number): string {
    return n || f === 'all' || f === filter ? `<button class="sm${filter === f ? ' on' : ''}" data-ff="${f}" aria-pressed="${filter === f}">${label} <span class="small">${n}</span></button>` : '';
  }

  // ---------- source cards ----------

  /** The sections in scope that lack a piece, for the card's first line. */
  function lacking(kind: Card): string {
    const piece = kind === 'chords' ? 'chords' : 'lyrics';
    const names = sheetGaps(base, scope).sections.filter(g => ['missing', 'partial'].includes(g.pieces[piece].state)).map(g => g.name || uiText('learn.unnamed'));
    return names.length ? `${CARD[kind].none}: ${names.length > 4 ? names.slice(0, 4).join(', ') + ` +${names.length - 4}` : names.join(', ')}.` : '';
  }

  function inUse(kind: Card): string {
    if (kind === 'chords') {
      const info = p.chords, s = sources.chords;
      if (!s || !info) return '';
      const label = s.list.find(x => x.id === s.pick)?.label ?? '';
      const checks = info.checks.map(c => `<p class="small fverdict" data-verdict="${c.verdict===MISMATCH?'mismatch':esc(c.verdict)}">${verdictHtml({ verdict: c.verdict, text: c.text } as Plausibility, `${c.source}: ${c.text}`)}${c.doubt ? ` <b>${uiText('uiLiedjes.elkeWijzigingIsNakijken')}</b>` : ''}</p>`).join('');
      const shapes = info.shapes ? `<button class="sm" data-shapes aria-pressed="${info.shapes.on}" data-tip="${uiAttribute('uiLiedjes.zetDeAkkoordenInDe')} ${info.shapes.capo} ${uiAttribute('uiLiedjes.toeZonderDeKlinkendeAkkoorden')}">${icon('key')} ${esc(info.shapes.label)}</button>` : '';
      const unused = info.unused.length ? `<p class="small">${uiText('uiLiedjes.nietGebruiktUitDeBron')} ${esc(info.unused.join(', '))}.</p>` : '';
      return `<div class="fused"><p class="small">${uiText('firstday.off')} <b>${esc(label)}</b>${counts(p).chords ? '' : ` ${uiText('uiLiedjes.geenSectieKonAkkoordenKrijgen')}`}.</p>${checks}${shapes ? `<div class="fopt">${shapes}</div>` : ''}${unused}</div>`;
    }
    const s = sources.text, info = p.text;
    if (!s || !info) return '';
    const label = s.list.find(x => x.id === s.pick)?.label ?? '';
    const drops = p.changes.filter(c => c.dropsBars && !edited.has(c.id));
    const kept = drops.filter(c => !dropping(c, chosen)).length;
    const group = drops.length && !editing ? `<div class="fopt fdropg"><span class="small"><b>${uiText('uiLiedjes.maatstrepenBovenTekst')}</b> (${drops.length}) ${uiText('uiLiedjes.maatstrepenStandaard')}</span>` +
      `<span class="seg" role="group" aria-label="${uiAttribute('uiLiedjes.maatstrepenBovenTekst')}"><button class="sm" data-dropall="0" aria-pressed="${kept === drops.length}">${uiText('uiLiedjes.houden')}</button><button class="sm" data-dropall="1" aria-pressed="${!kept}">${uiText('firstbook.remove')}</button></span></div>` : '';
    const unused = info.unused.length ? `<p class="small">${uiText('uiLiedjes.nieuwUitDeBronNiet')} ${esc(info.unused.join(', '))}.</p>` : '';
    return `<div class="fused"><p class="small">${uiText('firstday.off')} <b>${esc(label)}</b>${counts(p).lyrics ? '' : ` ${uiText('uiLiedjes.geenSectieKonTekstKrijgen')}`}.</p>${group}${unused}</div>`;
  }

  function hitsHtml(kind: Card): string {
    if (kind === 'chords') return chartHits.length ? `<ul class="fhits">${chartHits.slice(0, 6).map((h, i) => `<li><div><strong>${esc(h.chart.source)} · ${esc(h.chart.artist)} · ${esc(h.chart.title)}</strong>` +
      `<div class="small" data-fit>${verdictHtml(h.pl)}</div><div class="small">${chartParts(h.chart).map(x => esc(partLabel(x))).join(', ')} · ${esc(madeBy(h.chart))} · ${esc(h.chart.license)}</div></div>` +
      `<button type="button" class="sm pri" data-use-hit="${i}">${uiText('uiLiedjes.gebruiken')}</button></li>`).join('')}</ul>` : '';
    return recHits.length ? `<ul class="fhits">${recHits.slice(0, 5).map((r, i) => `<li><div><strong>${esc(r.trackName)} · ${esc(r.artistName)}</strong>` +
      `<div class="small">${esc([r.albumName, r.duration > 0 ? fmtClock(r.duration) : '', r.instrumental ? 'Instrumentaal' : r.hasSyncedLyrics ? uiText('uiLiedjes.metTijdcodes') : r.hasPlainLyrics ? uiText('uiLiedjes.zonderTijdcodes') : uiText('uiLiedjes.geenTekst')].filter(Boolean).join(' · '))}</div></div>` +
      `<button type="button" class="sm pri" data-use-rec="${i}"${r.instrumental || !(r.hasSyncedLyrics || r.hasPlainLyrics) ? ' disabled' : ''}>${uiText('uiLiedjes.gebruiken')}</button></li>`).join('')}</ul>` : '';
  }

  const forced = (kind: Card) => o.focus === kind || o.focus === 'both';
  function cardHtml(kind: Card): string {
    const st = cs[kind], c = CARD[kind], used = kind === 'chords' ? !!sources.chords : !!sources.text;
    const none = repair ? spotName(repair.spot) : lacking(kind);
    const title = repair ? (kind === 'chords' ? uiText('uiLiedjes.akkoordenHierOpnieuw') : uiText('uiLiedjes.tekstHierOphalen')) : c.title;
    // Brought here on purpose while nothing is missing: say what a source would do.
    const full = !repair && forced(kind) && !none && !used ? `<p class="small" data-full>${kind === 'chords' ? uiText('uiLiedjes.overalStaanAlAkkoorden') : uiText('uiLiedjes.overalStaatAlTekst')} ${uiText('uiLiedjes.eenBronVultAlleenAan')}</p>` : '';
    const more = !repair && kind === 'lyrics' && o.importer && forced(kind) ? `<div class="fopt"><button type="button" class="sm" data-importer data-tip="${uiAttribute('uiLiedjes.deImporterEenBestandAudio')}">${icon('upload')} ${uiText('uiLiedjes.bestandAudioOfHeleTekst')}</button></div>` : '';
    const note = kind === 'chords' ? `${c.note}${spotify ? ` ${uiText('uiLiedjes.enDeSpotifyCodeVan')}` : ''}${uiText('uiLiedjes.erGaatGeenTekstMee')}` : c.note;
    const retry = kind === 'chords' && chartMiss && st.tab === 'find' && !st.busy
      ? `<div class="fopt" data-no-chart>
          <button type="button" class="sm pri" data-card-tab="paste">${uiText('uiLiedjes.zelfTypenOfPlakken')}</button>
          <button type="button" class="sm" data-retry-chart>${uiText('uiLiedjes.andereVersieZoeken')}</button>
        </div>` : '';
    const body = !st.open && !repair ? '' :
      `<div class="seg ftabs" role="group" aria-label="${uiAttribute('uiLiedjes.bron')}"><button type="button" class="sm" data-card-tab="find" aria-pressed="${st.tab === 'find'}">${c.find}</button><button type="button" class="sm" data-card-tab="paste" aria-pressed="${st.tab === 'paste'}">${uiText('uiLiedjes.plakken')}</button></div>` +
      (st.tab === 'find'
        ? `<form class="fsrcf" data-find="${kind}"><input name="artist" placeholder="${uiAttribute('firstbook.artist')}" aria-label="${uiAttribute('firstbook.artist')}" value="${esc(st.artist)}" maxlength="200"><input name="title" placeholder="${uiAttribute('firstbook.title')}" aria-label="${uiAttribute('firstbook.title')}" value="${esc(st.title)}" maxlength="200"><button class="sm pri"${st.busy ? ' disabled' : ''}>${icon('search')} ${uiText('search.label')}</button></form><p class="small fnote">${esc(note)}</p>`
        : `<textarea class="fpaste" data-paste="${kind}" rows="6" aria-label="${esc(c.paste)}" placeholder="${esc(c.paste)}">${esc(st.paste)}</textarea><div class="fopt"><button type="button" class="sm pri" data-use-paste="${kind}">${uiText('uiLiedjes.voorbeeld')}</button><span class="small">${uiText('uiLiedjes.blijftInDezeBrowserTot')}</span></div>`) +
      `<p class="small fmsg" role="status">${esc(st.msg)}</p>` + retry + (st.tab === 'find' ? hitsHtml(kind) : '');
    return `<section class="fsrc" data-card="${kind}" aria-label="${title}"><div class="fsrch">${icon(c.ic)}<b>${title}</b><span class="small">${esc(none)}</span><span class="sp"></span>` +
      (repair ? toolOnly ? '' : `<button type="button" class="sm" data-cancel-repair>${uiText('firstsub.cancel')}</button>` : used ? `<button type="button" class="sm" data-card-toggle aria-expanded="${st.open}">${st.open ? 'Dicht' : uiText('uiLiedjes.andereBron')}</button>` : '') + `</div>${full}${repair ? '' : inUse(kind)}${body}${more}</section>`;
  }

  /** Maatstrepen uit tellen: bar lines from the band's take or from Meetikken instead of the text's times. */
  function barsCard(): string {
    if (!o.song) return '';
    const open = sheetGaps(base, scope).open.includes('bars') || p.changes.some(c => c.kind === 'bars' && !c.paired) || p.kept.some(k => k.level !== 'Zeker');
    if (!open && !sources.bars) return '';
    const last = meetikkenFor(o.song);
    const lastOk = last && !sources.bars?.inputs.taps?.length ? last : null;
    const takes = bt.takes && bt.takes.length > 1 ? `<label class="fbron"><span class="small">${uiText('context.take')}</span><select data-take-pick aria-label="${uiAttribute('uiLiedjes.welkeTake')}">${bt.takes.map((t, i) => `<option value="${i}"${i === bt.pick ? ' selected' : ''}>${esc(takeName(t))}</option>`).join('')}</select></label>` : '';
    return `<section class="fsrc" data-card="bars" aria-label="${uiAttribute('uiLiedjes.maatstrepenUitTellen')}"><div class="fsrch">${icon('metro')}<b>${uiText('uiLiedjes.maatstrepenUitTellen')}</b><span class="small">${uiText('uiLiedjes.nu')} ${esc(sources.bars?.label ?? uiText('uiLiedjes.uitDeTekstTempoMaat'))}.</span></div>` +
      `<div class="fopt"><button type="button" class="sm" data-bars="take"${bt.busy ? ' disabled' : ''} data-tip="${uiAttribute('uiLiedjes.deTellenSectiesEnAkkoordwissels')}">${icon('listen')} ${bt.takes && bt.takes.length > 1 ? uiText('uiLiedjes.dezeTakeGebruiken') : uiText('uiLiedjes.uitDeOpname')}</button>${takes}` +
      `<button type="button" class="sm" data-bars="tap" data-tip="${uiAttribute('uiLiedjes.speelHetLiedjeAfIn')}">${icon('metro')} ${uiText('landing.hTap')}</button>` +
      (lastOk ? `<button type="button" class="sm" data-bars="last">${uiText('uiLiedjes.getikteMatenGebruiken')}${Math.max(0, lastOk.taps.length - 1)})</button>` : '') +
      (sources.bars ? `<button type="button" class="sm" data-bars="text">${uiText('uiLiedjes.uitDeTekst')}</button>` : '') + `</div>` +
      `<p class="small fmsg" role="status" id="fBarsMsg">${esc(bt.msg)}</p>` +
      (bt.link && o.toSources ? `<div class="fopt"><button type="button" class="sm" data-to-sources data-tip="${uiAttribute('uiLiedjes.bronnenEenTakeUploadenOf')}">${icon('wave')} ${uiText('uiLiedjes.naarBronnen')}</button></div>` : '') + `</section>`;
  }

  function patternGroup() {
    if (!p.changes.some(c => c.paired)) return;
    const group = repeatedGrid(song, p.changes.filter(c => !edited.has(c.id)));
    if (!group) return;
    const all = group.ids.every(id => chosen.get(id));
    const label = uiText(all ? 'musicMsg.clearPattern' : 'musicMsg.choosePattern', { n:group.ids.length });
    const html = `<div class="fopt"><span class="small">${uiText('musicMsg.samePattern')}</span><code>${esc(group.grid)} × ${group.repeats}</code> <button type="button" class="sm" data-pattern>${label}</button></div>`;
    return { ...group, all, html };
  }

  function cardsHtml(): string {
    if (repair) return `<div class="fsrcs">${cardHtml(repair.kind)}</div>`;
    if (toolOnly && lastRepair) return `<div class="fsrcs"><button type="button" class="sm" data-change-repair>${uiText('uiLiedjes.andereBron')}</button></div>`;
    if (toolOnly) return '';
    const bars = (patternGroup()?.html ?? '') + barsCard() + (p.pairedOffer ? `<div class="fopt"><button type="button" class="sm" data-paired>${uiText('musicMsg.pairOffer', { n:p.pairedOffer })}</button></div>` : '');
    const list = p.cards.filter(k => k === 'chords' || k === 'lyrics');
    // A card stays while its source is in use, also when the piece is no longer missing in this part.
    if (sources.chords && !list.includes('chords')) list.push('chords');
    if (sources.text && !list.includes('lyrics')) list.push('lyrics');
    // A hand-off (Tekst importeren, Bronnen) shows its cards also when nothing is missing.
    for (const k of ['chords', 'lyrics'] as Card[]) if (forced(k) && !list.includes(k)) list.push(k);
    if (o.focus === 'lyrics') list.sort((a, b) => (a === 'lyrics' ? -1 : 0) - (b === 'lyrics' ? -1 : 0));
    return list.length || bars ? `<div class="fsrcs">${list.map(cardHtml).join('')}${bars}</div>` : '';
  }

  /** The Bron select of one section's group: another source for that section only. */
  function bronSelect(kind: Card, sec: number): string {
    const s = kind === 'chords' ? sources.chords : sources.text;
    if (!s || s.list.length < 2) return '';
    const cur = s.bySection?.[sec] ?? s.pick, name = song.sections[sec]?.name ?? '';
    return `<label class="fbron"><span class="small">${kind === 'chords' ? uiText('cover.chords') : uiText('songs.textTab')} ${uiText('uiLiedjes.uit')}</span><select data-bron="${kind}:${sec}" aria-label="${uiAttribute('uiLiedjes.bronVoor')} ${kind === 'chords' ? 'akkoorden' : 'tekst'} in ${esc(name)}">` +
      s.list.map(x => `<option value="${esc(x.id)}"${x.id === cur ? ' selected' : ''}>${esc(x.label)}</option>`).join('') + `</select></label>`;
  }

  // ---------- the changes ----------

  // A new divider is the only difference on these rows. Keep the words
  // directly under the chords so the player can check the anchor by eye.
  function compactPair(c: Change) {
    return c.paired && editing !== c.id && !edited.has(c.id);
  }

  function block(c: Change): string {
    const on = taken(c, chosen), decided = chosen.has(c.id), own = edited.get(c.id);
    const old = c.before.map(l => `<del>${esc(l.replace(/\r$/, ''))}</del>`).join('\n');
    const lines = written(c, chosen, edited);
    const gone = !lines.length;
    const neu = own ? lines.map(l => `<ins>${esc(l.replace(/\r$/, ''))}</ins>`).join('\n') : lines.map((l, i) => `<ins>${lines === c.after ? newLine(c, i, l.replace(/\r$/, '')) : esc(l.replace(/\r$/, ''))}</ins>`).join('\n');
    const what = WHAT[c.kind] + (c.section < 0 && c.kind === 'lyrics' ? ` ${uiText('uiLiedjes.nieuw')}` : '');
    if (compactPair(c)) {
      const cls = `fch fpair ${on ? 'on' : 'off'}${decided ? ' decided' : ''}${matches(c) ? '' : ' dim'}${c.tool ? ' ftool' : ''} lv-Nakijken k-bars`;
      const label = `${what} · ${c.where} · ${uiText('align.line')} ${c.from+1}`;
      return `<div class="${cls}" data-id="${esc(c.id)}" data-row="${c.from}">
        <button type="button" class="fpick" role="checkbox" aria-checked="${on}" ${on ? 'data-leave' : 'data-take'}>
          <span class="fbox" aria-hidden="true">${on ? icon('check') : ''}</span>
          <span class="fpairlines"><span class="fnew">${newLine(c, 0, lines[0].replace(/\r$/, ''))}</span>${esc(rows[c.to].replace(/\r$/, ''))}</span>
        </button>
        <button type="button" class="sm" data-adjust aria-label="${uiAttribute('setlist.edit')} · ${esc(label)}">${icon('pencil')}</button></div>`;
    }
    const from = c.source ? ` ${uiText('uiLiedjes.uit2')} ${esc(c.source)}` : '';
    const edit = editing === c.id
      ? `<textarea class="fedit" rows="${Math.min(12, lines.length + 1)}" aria-label="${esc(what)} aanpassen" spellcheck="false">${esc(lines.map(l => l.replace(/\r$/, '')).join('\n'))}</textarea><div class="fopt"><button type="button" class="sm pri" data-edit-done>${labelText('runband.finish')}</button><button type="button" class="sm" data-edit-cancel>${uiText('firstsub.cancel')}</button>${own ? `<button type="button" class="sm" data-edit-reset>${uiText('uiLiedjes.voorstelTerug')}</button>` : ''}</div>`
      : gone ? `<p class="small fgone">${icon('eraser')} ${uiText('uiLiedjes.deRegelGaatWeg')}</p>` : `<pre class="fnew" aria-label="${uiAttribute('uiLiedjes.wordt')}">${neu}</pre>`;
    const drop = c.dropsBars && !own && !editing ? `<p class="small fdrop">${dropping(c, chosen) ? uiText('uiLiedjes.deMaatstrepenBovenDezeZang') : uiText('uiLiedjes.deMaatstrepenBlijvenStaan')} <button type="button" class="sm" data-keepbars>${dropping(c, chosen) ? uiText('uiLiedjes.maatstrepenHouden') : uiText('uiLiedjes.maatstrepenWeghalen')}</button></p>` : '';
    return `<div class="fch ${on ? 'on' : 'off'}${decided ? ' decided' : ''}${matches(c) ? '' : ' dim'}${c.tool ? ' ftool' : ''} lv-${c.level} k-${c.kind}" id="fc-${esc(c.id.replace(/[:+]/g, '-'))}" data-id="${esc(c.id)}" data-row="${c.from}" tabindex="-1">` +
      `<div class="fbar">${c.tool ? `<span class="ftl" title="${uiAttribute('chart.tools')}">${icon('brush')} ${esc(c.tool)}</span>` : ''}${levelChip(c)}<span class="fwhat">${what}${c.where ? ` · ${esc(c.where)}` : ''}${from}</span>${own ? '<span class="flv">aangepast</span>' : ''}<span class="fwhy small">${c.paired ? uiText('musicMsg.pairReason') : esc(c.why)}</span><span class="sp"></span>` +
      `<span class="seg" role="group" aria-label="${esc(what)}${c.where ? ' in ' + esc(c.where) : ''}"><button class="sm" data-take aria-pressed="${on}">${icon('check')} ${uiText('musicMsg.select')}</button><button class="sm" data-leave aria-pressed="${!on}">${icon('x')} ${uiText('musicMsg.leave')}</button>` +
      `<button class="sm" data-adjust aria-label="${uiAttribute('setlist.edit')}" data-tip="${uiAttribute('uiLiedjes.aanpassenZelfDeNieuweRegels')}">${icon('pencil')}<span class="fel"> ${uiText('setlist.edit')}</span></button></span></div>` +
      (old ? `<pre class="fold" aria-label="${uiAttribute('uiLiedjes.was')}">${old}</pre>` : '') + edit + drop + `</div>`;
  }

  function doc(): string {
    if (repair && !p.changes.length) return `<p class="fnone">${uiText('uiLiedjes.kiesEenBronVoorDeze')}</p>`;
    if (!p.changes.length && p.pairedOffer) return '';
    if (!p.changes.length && p.pairedSkipped && !p.cards.length) return '';
    if (!p.changes.length) return p.cards.length && !sources.chords && !sources.text
      ? `<p class="fnone">${icon('fill')} ${uiText('uiLiedjes.kiesHierbovenEenBronHet')}</p>`
      : `<p class="fnone">${icon('check')} ${uiText('uiLiedjes.nietsAanTeVullen2')}${scope.sections || scope.rows ? ` ${uiText('uiLiedjes.inDitDeel')}` : ''}.</p>`;
    const at = new Map<number, Change[]>();
    for (const c of p.changes) at.set(c.from, [...(at.get(c.from) ?? []), c]);
    // Rows worth showing: headers, and a few rows around each change.
    const near = new Set<number>();
    for (const c of p.changes) for (let i = c.from - CONTEXT; i < c.to + CONTEXT; i++) near.add(i);
    const perSection = new Map<number, Change[]>();
    for (const c of p.changes) if (c.section >= 0) perSection.set(c.section, [...(perSection.get(c.section) ?? []), c]);
    let h = '', gap: number[] = [];
    const flush = () => {
      if (!gap.length) return;
      const key = gap[0];
      if (shown.has(key) || gap.length <= 2) h += gap.map(i => `<pre class="fctx" data-row="${i}">${ctxRow(i)}</pre>`).join('');
      else h += `<button class="fgap" data-gap="${key}">${icon('dots')} ${gap.length} ${uiText('uiLiedjes.regelsZonderWijziging')}</button>`;
      gap = [];
    };
    for (let i = 0; i <= rows.length; i++) {
      // Insertions at this row first, then the change that replaces it.
      const here = (at.get(i) ?? []).sort((a, b) => (a.from === a.to ? 0 : 1) - (b.from === b.to ? 0 : 1));
      for (const c of here) { flush(); h += block(c) }
      const repl = here.find(c => c.to > c.from);
      if (repl) { i = compactPair(repl) ? repl.to : repl.to - 1; continue }
      if (i === rows.length) break;
      const sec = secAt.get(i);
      if (sec !== undefined) {
        flush();
        const mine = perSection.get(sec) ?? [];
        const bron = (mine.some(c => c.kind === 'chords') ? bronSelect('chords', sec) : '') + (mine.some(c => c.kind === 'lyrics') ? bronSelect('lyrics', sec) : '');
        h += `<div class="fhdr"><button type="button" class="sm fctx" data-row="${i}" data-scope-section="${sec}">${esc(rows[i])}</button>${mine.length > 1 ? `<span class="seg" role="group" aria-label="${uiAttribute('uiLiedjes.allesIn')} ${esc(song.sections[sec]?.name ?? '')}"><button class="sm" data-sec-take="${sec}">${uiText('uiLiedjes.sectieOvernemen')}</button><button class="sm" data-sec-leave="${sec}">${uiText('uiLiedjes.laten')}</button></span>` : ''}${bron}</div>`;
        continue;
      }
      if (near.has(i)) { flush(); h += `<pre class="fctx" data-row="${i}">${ctxRow(i)}</pre>` } else gap.push(i);
    }
    flush();
    return h;
  }

  function keptList(): string {
    if (toolOnly) return '';
    const k = p.kept.filter(x => x.level !== 'Zeker');
    if (!k.length) return '';
    return `<details class="fkept"><summary>${uiText('uiLiedjes.latenStaan')}${k.length})</summary><ul>${k.map(x => `<li>${esc(x.where || `${uiText('align.line')} ` + (x.row + 1))} · regel ${x.row + 1}: ${esc(x.why)}</li>`).join('')}</ul></details>`;
  }

  function draw() {
    const n = counts(p);
    const selected = p.changes.filter(c => taken(c, chosen)).length;
    o.selectionState(selected, !!editing, !!staleNote || !selected || now() === base, n.all > 0);
    root.innerHTML =
      (toolOnly ? `<div class="fhd"><div class="fttl">${icon('brush')}<b>${esc(toolTitle)}</b><span class="small" id="fSum">${summary()}</span></div>`
        : `<div class="fhd"><div class="fttl">${icon('fill')}<b>${uiText('firstday.proposal')}</b><span class="small" id="fSum">${summary()}</span><span class="sp"></span>` +
      `<label class="fscope"><span class="small">${uiText('uiLiedjes.deel')}</span><select id="fScope" aria-label="${uiAttribute('uiLiedjes.alleenEenDeel')}">${scopeOptions()}</select></label></div>`) +
      (staleNote ? `<div class="banner fstale" role="alert">${icon('warn')} ${uiText('uiLiedjes.iemandAndersHeeftDitLiedje')} <button class="sm pri" data-retry>${uiText('uiLiedjes.opnieuwOpDeNieuwsteVersie')}</button></div>` : '') +
      `<p class="small fplan">${plan()}</p>` +
      (n.all && !toolOnly && !p.changes.every(c => c.paired) ? `<div class="fnav"><span class="fchips" role="group" aria-label="${uiAttribute('uiLiedjes.soortWijziging')}">${chip('all', uiText('talk.all'), n.all)}${chip('bars', uiText('aanvullen.bars'), n.bars)}${chip('chords', uiText('cover.chords'), n.chords)}${chip('lyrics', uiText('songs.textTab'), n.lyrics)}${chip('field', uiText('aanvullen.fields'), n.field)}${chip('check', uiText('uiLiedjes.nakijken'), n.check)}</span><span class="sp"></span>` +
        `<button class="sm fstep" data-nav="-1" aria-label="${uiAttribute('uiLiedjes.vorigeWijziging')}" data-tip="${uiAttribute('uiLiedjes.vorigeWijzigingK')}">${icon('up')}</button><button class="sm fstep" data-nav="1" aria-label="${uiAttribute('uiLiedjes.volgendeWijziging')}" data-tip="${uiAttribute('uiLiedjes.volgendeWijzigingEerstWatJe')}">${icon('down')}</button></div>` : '') +
      `</div>${cardsHtml()}<div class="fdoc">${doc()}</div>${keptList()}`;
  }

  function decide(ids: string[], v: boolean) {
    for (const id of ids) chosen.set(id, v);
    draw(); push();
  }

  let cursor = -1;
  function step(d: number) {
    const list = p.changes.filter(matches);
    if (!list.length) return;
    // Undecided first (Nakijken before the rest); when all are decided, walk them all.
    const open = reviewOrder(p, chosen).filter(matches);
    const seq = open.length ? open : list;
    cursor = cursor < 0 ? (d > 0 ? 0 : seq.length - 1) : (((cursor + d) % seq.length) + seq.length) % seq.length;
    const c = seq[cursor];
    const el = root.querySelector<HTMLElement>(`[data-id="${CSS.escape(c.id)}"]`);
    el?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    el?.querySelector<HTMLElement>(compactPair(c) ? '.fpick' : taken(c, chosen) ? '[data-take]' : '[data-leave]')?.focus({ preventScroll: true });
  }
  const focusIn = (id: string, sel: string) => root.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] :is(${sel},.fpick)`)?.focus({ preventScroll: true });
  /** After a source came in: the first change of it, else its card. */
  function landOn(kind: Card) {
    const first = p.changes.find(c => c.kind === kind);
    if (first) { const el = root.querySelector<HTMLElement>(`[data-id="${CSS.escape(first.id)}"]`); el?.scrollIntoView({ block: 'nearest' }); focusIn(first.id, taken(first, chosen) ? '[data-take]' : '[data-leave]') }
    else root.querySelector<HTMLElement>(`[data-card="${kind}"] button`)?.focus();
  }

  // ---------- sources ----------

  async function findChords(artist: string, title: string) {
    const st = cs.chords;
    chartMiss = false;
    st.busy = true; st.msg = uiText('uiLiedjes.zoekenInDeAkkoordencatalogus'); chartHits = []; draw();
    const r = await discover({ artist, title, ...(spotify ? { spotify } : {}), wide: true }, true);
    if (open !== ctl) return;
    st.busy = false;
    if (st.tab !== 'find') return;
    if (artist !== st.artist.trim() || title !== st.title.trim()) {
      // Preserve focus and the new query while discarding a stale answer.
      st.msg = '';
      const card = root.querySelector('[data-card=chords]');
      card?.querySelector('form button')?.removeAttribute('disabled');
      const status = card?.querySelector('.fmsg');
      if (status) status.textContent = '';
      return;
    }
    // Ranked as in Bronnen: what fits first, then by how well it fits the song.
    chartHits = (r.charts || []).filter(c => progressionBody(c)).map(c => ({ chart: c, pl: plausibility(c, base) }))
      .sort((a, b) => VERDICT_RANK[a.pl.verdict] - VERDICT_RANK[b.pl.verdict] || b.pl.score - a.pl.score);
    chartMiss = !chartHits.length;
    st.msg = chartMiss ? (r.chart_note || r.warnings?.join(' ') || uiText('uiLiedjes.geenAkkoordschemaGevondenVoorDeze'))
      : uiText('uiLiedjes.kiesEenSchemaJeZiet');
    draw();
    root.querySelector<HTMLElement>('[data-card=chords] :is([data-use-hit],[data-no-chart] button)')?.focus();
  }

  async function findText(artist: string, title: string) {
    const st = cs.lyrics;
    lrc?.abort();
    const ac = lrc = new AbortController();
    const timeout = setTimeout(() => ac.abort(), 18000);
    st.busy = true; st.msg = uiText('uiLiedjes.zoekenBijLRCLIB'); recHits = []; draw();
    try {
      recHits = await lrclibSearch(artist, title, parseClock(song.meta.duration || '') ?? null, ac.signal);
      st.msg = recHits.length ? uiText('uiLiedjes.kiesEenOpnameOpBasis') : uiText('uiLiedjes.nietsGevondenBijLRCLIBProbeer');
    } catch (e) {
      st.msg = e instanceof TypeError || e instanceof DOMException || e instanceof SyntaxError ? uiText('uiLiedjes.verbindingMetLRCLIBMisluktProbeer') : (e as Error).message;
    } finally { clearTimeout(timeout); if (lrc === ac) lrc = null }
    if (open !== ctl) return;
    st.busy = false; draw();
    root.querySelector<HTMLElement>('[data-card=lyrics] [data-use-rec]:not([disabled])')?.focus();
  }

  async function useRecord(r: LrcRecord) {
    const st = cs.lyrics, pending = repair;
    lrc?.abort();
    const ac = lrc = new AbortController();
    st.busy = true; st.msg = 'Tekst ophalen…'; draw();
    let json = '';
    try { json = await lrclibGet(r.id, ac.signal) }
    catch (e) { st.msg = e instanceof TypeError || e instanceof DOMException ? uiText('uiLiedjes.verbindingMetLRCLIBMisluktProbeer') : (e as Error).message }
    finally { if (lrc === ac) lrc = null }
    if (open !== ctl || repair !== pending || ac.signal.aborted) return;
    st.busy = false;
    if (!json) { draw(); return }
    const list = (sources.text?.list ?? []).filter(x => !x.id.startsWith('lrclib:'));
    const id = `lrclib:${r.id}`;
    list.unshift({ id, label: `LRCLIB · ${r.trackName} (${r.duration > 0 ? fmtClock(r.duration) : '#' + r.id})`, lyrics: json });
    acceptSource({ ...sources, text: { list, pick: id, bySection: {} } }, 'lyrics');
  }

  function useChart(i: number) {
    const hit = chartHits[i];
    if (!hit) return;
    // Every chart found can serve as a section's Bron; the picked one is the group's.
    const keep = (sources.chords?.list ?? []).filter(x => x.id === 'paste');
    const found: ChordSource[] = chartHits.map(h => ({ id: `cat:${h.chart.source}:${h.chart.id}`, label: `${h.chart.source} · ${h.chart.id}`, chart: chartFromProgression(h.chart) }));
    const id = found[i].id;
    acceptSource({ ...sources, chords: { list: [...found, ...keep], pick: id, bySection: {} } }, 'chords');
  }

  function usePaste(kind: Card) {
    const st = cs[kind], text = st.paste;
    if (!text.trim()) { st.msg = kind === 'chords' ? uiText('uiLiedjes.plakEerstEenAkkoordschema') : uiText('uiLiedjes.plakEerstDeTekst'); draw(); return }
    if (kind === 'chords') {
      let chart;
      try { chart = chartFromPaste(text) } catch (e) { st.msg = (e as Error).message; draw(); return }
      const list = [...(sources.chords?.list ?? []).filter(x => x.id !== 'paste'), { id: 'paste', label: uiText('copy.pasted'), chart }];
      acceptSource({ ...sources, chords: { list, pick: 'paste', bySection: {}, shapes: false } }, 'chords');
      return;
    }
    const list = [...(sources.text?.list ?? []).filter(x => x.id !== 'paste'), { id: 'paste', label: uiText('copy.pasted'), lyrics: text }];
    acceptSource({ ...sources, text: { list, pick: 'paste', bySection: {} } }, 'lyrics');
  }

  /** Bar lines from a source (a take, taps), or back to the text's own (null). */
  function useBars(b: Sources['bars'] | null, msg = '') {
    const next = { ...sources };
    if (b) next.bars = b; else delete next.bars;
    bt.msg = msg;
    use(next, 'chords');
    const first = p.changes.find(c => c.kind === 'bars');
    if (first) focusIn(first.id, taken(first, chosen) ? '[data-take]' : '[data-leave]');
    else root.querySelector<HTMLElement>('[data-card=bars] button')?.focus();
  }
  async function fromTake() {
    if (!o.song || bt.busy) return;
    bt.busy = true; bt.msg = 'Takes ophalen…'; draw();
    try {
      bt.takes ??= await practiceTakes(o.song);
      if (open !== ctl) return;
      const take = bt.takes[bt.pick] ?? bt.takes[0];
      if (!take) { bt.msg = uiText('uiLiedjes.koppelEerstEenOpnameDit'); bt.link = true; return }
      const say = (what: string) => { const m = root.querySelector('#fBarsMsg'); if (m) m.textContent = what };
      const r = await analyseTake({ song: o.song, ...(o.version ? { version: o.version } : {}), take, audio: 'ask',
        progress: (f, what) => say(what ? `${what} ${Math.round(f * 100)}%` : ''), cancelled: () => open !== ctl });
      if (open !== ctl) return;
      if (!r || !r.used.length) { bt.msg = [uiText('uiLiedjes.uitDezeTakeKwamNiets'), ...(r?.notes ?? [])].join(' '); return }
      bt.busy = false;
      useBars({ inputs: r.inputs, used: r.used.map(u => USED_LABEL[u]), label: `${uiText('uiLiedjes.uitDeOpname2')} ${takeName(take)}` }, r.notes.join('. ') + (r.notes.length ? '.' : ''));
      return;
    } catch { bt.msg = uiText('uiLiedjes.deTakeKonNietWorden') }
    finally { if (bt.busy) { bt.busy = false; if (open === ctl) draw() } }
  }

  root.addEventListener('submit', e => {
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('form[data-find]');
    if (!f) return;
    e.preventDefault();
    const kind = f.dataset.find as Card, st = cs[kind];
    if (st.busy) return;
    st.artist = f.querySelector<HTMLInputElement>('[name=artist]')!.value.trim();
    st.title = f.querySelector<HTMLInputElement>('[name=title]')!.value.trim();
    if (kind === 'chords') chartMiss = false;
    if (!st.title) { st.msg = uiText('firstbook.titleNeed'); draw(); return }
    void (kind === 'chords' ? findChords(st.artist, st.title) : findText(st.artist, st.title));
  });
  root.addEventListener('input', e => {
    const t = e.target as HTMLInputElement | HTMLTextAreaElement;
    const f = t.closest<HTMLElement>('[data-find]');
    if (f && (t.name === 'artist' || t.name === 'title')) cs[f.dataset.find as Card][t.name] = t.value;
    if (t.dataset.paste) cs[t.dataset.paste as Card].paste = t.value;
  });

  root.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-pattern]')) {
      const group = patternGroup();
      if (group && !editing) decide(group.ids, !group.all);
      root.querySelector<HTMLElement>('[data-pattern]')?.focus({ preventScroll:true });
      return;
    }
    if (t.closest('[data-paired]')) {
      const next = { ...sources, includePaired: true };
      const q = make(scope, next);
      sources = next; filter = 'all'; adopt(q);
      const first = p.changes.find(c => c.paired);
      if (first) focusIn(first.id, '[data-take]');
      return;
    }
    // A tool is active: a tap on a row of the review names that spot.
    const heading = t.closest<HTMLElement>('[data-scope-section]');
    if (heading) {
      if (!o.rowTap?.(+heading.dataset.row!) && !toolOnly) setScope({ sections: [+heading.dataset.scopeSection!] });
      return;
    }
    const rowEl = o.rowTap && !t.closest('button,select,input,textarea,a,label,summary') ? t.closest<HTMLElement>('[data-row]') : null;
    if (rowEl && o.rowTap!(+rowEl.dataset.row!)) return;
    const ch = t.closest<HTMLElement>('[data-id]');
    const pick = t.closest<HTMLButtonElement>('.fpick');
    if (pick && ch) {
      if (!toolOnly && o.rowTap?.(+ch.dataset.row!)) return;
      decide([ch.dataset.id!], pick.dataset.take !== undefined);
      focusIn(ch.dataset.id!, '.fpick');
      return;
    }
    if (t.closest('[data-take]') && ch) { decide([ch.dataset.id!], true); focusIn(ch.dataset.id!, '[data-take]'); return }
    if (t.closest('[data-leave]') && ch) { decide([ch.dataset.id!], false); focusIn(ch.dataset.id!, '[data-leave]'); return }
    if (t.closest('[data-adjust]') && ch) { editing = ch.dataset.id!; draw(); root.querySelector<HTMLTextAreaElement>('.fedit')?.focus(); return }
    if (t.closest('[data-edit-cancel]') && ch) { editing = null; draw(); focusIn(ch.dataset.id!, '[data-adjust]'); return }
    if (t.closest('[data-edit-reset]') && ch) { edited.delete(ch.dataset.id!); editing = null; draw(); push(); focusIn(ch.dataset.id!, '[data-adjust]'); return }
    if (t.closest('[data-edit-done]') && ch) {
      const id = ch.dataset.id!, c = p.changes.find(x => x.id === id), ta = ch.querySelector<HTMLTextAreaElement>('.fedit');
      if (c && ta) {
        const typed = editedRows(c, ta.value);
        if (typed.join('\n') !== written(c, chosen).join('\n')) edited.set(id, typed); else edited.delete(id);
        chosen.set(id, true);
      }
      editing = null; draw(); push(); focusIn(id, '[data-adjust]');
      return;
    }
    if (t.closest('[data-keepbars]') && ch) { const c = p.changes.find(x => x.id === ch.dataset.id); if (c) { chosen.set('drop:' + c.id, !dropping(c, chosen)); draw(); push(); focusIn(c.id, '[data-keepbars]') } return }
    const da = t.closest<HTMLElement>('[data-dropall]');
    if (da) { for (const c of p.changes) if (c.dropsBars && !edited.has(c.id)) chosen.set('drop:' + c.id, da.dataset.dropall === '1'); draw(); push(); root.querySelector<HTMLElement>(`[data-dropall="${da.dataset.dropall}"]`)?.focus(); return }
    const st = t.closest<HTMLElement>('[data-sec-take],[data-sec-leave]');
    if (st) {
      const sec = +(st.dataset.secTake ?? st.dataset.secLeave!);
      decide(p.changes.filter(c => c.section === sec).map(c => c.id), st.dataset.secTake !== undefined);
      return;
    }
    const bb = t.closest<HTMLElement>('[data-bars]');
    if (bb) {
      const a = bb.dataset.bars;
      if (a === 'take') void fromTake();
      else if (a === 'tap') { bt.msg = uiText('uiLiedjes.speelHetLiedjeAfIn2'); draw(); meetikken() }
      else if (a === 'last' && o.song) { const r = meetikkenFor(o.song); if (r) useBars(tapSource(r)) }
      else if (a === 'text') useBars(null);
      return;
    }
    if (t.closest('[data-to-sources]')) { o.toSources?.(); return }
    if (t.closest('[data-importer]')) { o.importer?.(); return }
    // Source cards.
    if (t.closest('[data-cancel-repair]')) { ctl.cancelRepair(); return }
    if (t.closest('[data-change-repair]') && lastRepair) {
      ctl.tool({ title: toolTitle, changes: [], repair: lastRepair }); return;
    }
    const cardEl = t.closest<HTMLElement>('[data-card]'), kind = cardEl?.dataset.card as Card | undefined;
    if (kind && t.closest('[data-card-toggle]')) { cs[kind].open = !cs[kind].open; draw(); root.querySelector<HTMLElement>(`[data-card="${kind}"] [data-card-toggle]`)?.focus(); return }
    if (kind === 'chords' && t.closest('[data-retry-chart]')) {
      const field = cardEl!.querySelector<HTMLInputElement>('[name=title]')!;
      cardEl!.querySelector('.fmsg')!.textContent = uiText('uiLiedjes.probeerDeTitelZonderLive');
      field.focus(); field.select();
      return;
    }
    const tab = t.closest<HTMLElement>('[data-card-tab]');
    if (kind && tab) { cs[kind].tab = tab.dataset.cardTab as 'find' | 'paste'; cs[kind].msg = ''; draw(); root.querySelector<HTMLElement>(`[data-card="${kind}"] ${cs[kind].tab === 'paste' ? 'textarea' : 'input[name=title]'}`)?.focus(); return }
    const hit = t.closest<HTMLElement>('[data-use-hit]');
    if (hit) { useChart(+hit.dataset.useHit!); return }
    const rec = t.closest<HTMLElement>('[data-use-rec]');
    if (rec) { const r = recHits[+rec.dataset.useRec!]; if (r && !cs.lyrics.busy) void useRecord(r); return }
    const up = t.closest<HTMLElement>('[data-use-paste]');
    if (up) { usePaste(up.dataset.usePaste as Card); return }
    if (t.closest('[data-shapes]') && sources.chords) {
      use({ ...sources, chords: { ...sources.chords, shapes: !sources.chords.shapes } }, 'chords');
      root.querySelector<HTMLElement>('[data-shapes]')?.focus();
      return;
    }
    const f = t.closest<HTMLElement>('[data-ff]');
    if (f) { filter = f.dataset.ff as Filter; cursor = -1; draw(); return }
    const nv = t.closest<HTMLElement>('[data-nav]');
    if (nv) { step(+nv.dataset.nav!); return }
    const g = t.closest<HTMLElement>('[data-gap]');
    if (g) { shown.add(+g.dataset.gap!); draw(); return }
    if (t.closest('[data-retry]') && staleNote) { const r = staleNote.retry; staleNote = null; r() }
  });
  root.addEventListener('change', e => {
    const s = e.target as HTMLSelectElement;
    if (s.matches('[data-take-pick]')) { bt.pick = +s.value; return }
    if (s.dataset.bron) {
      // Bron: one section's group from another source.
      const [kind, sec] = s.dataset.bron.split(':'), k = kind === 'chords' ? 'chords' : 'text';
      const cur = sources[k];
      if (!cur) return;
      use({ ...sources, [k]: { ...cur, bySection: { ...cur.bySection, [+sec]: s.value } } }, kind as Card);
      root.querySelector<HTMLElement>(`[data-bron="${CSS.escape(s.dataset.bron)}"]`)?.focus();
      return;
    }
    if (s.id !== 'fScope') return;
    const v = s.value;
    setScope(v.startsWith('s') ? { sections: [+v.slice(1)] } : v === 'sel' && (o.selection ?? scope.rows) ? { rows: (o.selection ?? scope.rows)! } : {});
  });
  // J/K and the arrow keys step through the changes at a keyboard.
  root.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches('select,input,textarea')) return;
    const d = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
    if (d) { e.preventDefault(); step(d) }
  });

  draw(); push();
  const ctl: FillCtl = {
    text: now,
    label: () => proposalLabel(p, chosen),
    scope: () => scope,
    sectionAt(row) {
      const i = secAt.get(baseRow(p, chosen, row, edited));
      if (i !== undefined && !toolOnly) setScope({ sections: [i] });
    },
    sources: () => sources,
    taps(r) { useBars(tapSource(r), `${Math.max(0, r.taps.length - 1)} maten getikt.`) },
    stale(retry) { staleNote = { retry }; draw(); root.querySelector<HTMLElement>('[data-retry]')?.focus() },
    isTool: () => toolOnly,
    cancelRepair() { if (repair) { target(undefined); draw() } },
    tool(run) {
      if (repair || run.repair) target(run.repair);
      lastRepair = run.fromSource;
      filter = 'all';
      if (toolOnly) {
        // Another spot: the earlier run was not taken, so this one takes its place.
        extra = run.changes; toolTitle = run.title;
        chosen = new Map(run.fromSource ? [] : extra.map(c => [c.id, !c.paired] as [string, boolean])); edited = new Map(); editing = null; shown = new Set();
        p = make(scope, sources);
      } else {
        extra = [...extra.filter(x => !run.changes.some(r => overlaps(r, x))), ...run.changes];
        for (const c of run.changes) { chosen.delete(c.id); chosen.delete('drop:' + c.id); edited.delete(c.id) }
        let q: Proposal;
        try { q = make(scope, sources) } catch { q = make(scope) }
        // Choices stay for the changes that are still there.
        for (const k of [...chosen.keys()]) if (!q.changes.some(c => c.id === k.replace(/^drop:/, ''))) chosen.delete(k);
        p = q;
      }
      cursor = -1; draw(); push();
      if (repair) root.querySelector<HTMLElement>('[data-card-tab][aria-pressed=true]')?.focus();
      const first = run.changes[0];
      const el = first && root.querySelector<HTMLElement>(`[data-id="${CSS.escape(first.id)}"]`);
      el?.scrollIntoView({ block: 'nearest' });
      if (first) focusIn(first.id, taken(first, chosen) ? '[data-take]' : '[data-leave]');
    },
    baseRow: row => baseRow(p, chosen, row, edited),
    close() {
      if (open !== ctl) return;
      open = null;
      lrc?.abort();
      root.remove();
      pane.classList.remove('filling');
      document.getElementById('edFill')?.setAttribute('aria-pressed', 'false');
    },
  };
  open = ctl;
  return ctl;
}
