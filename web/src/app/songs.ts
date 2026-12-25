import { DESK, NARROW, PHONE, isWide } from './widths.ts';
import { failGate } from './failgate.ts';
import { editShapesHint } from './settingsui.ts';
import { bandReadonly, bandWritable } from './bandgate.ts';
import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Liedjes: list + one song. A song is its text (source of truth) plus its own
// grepenset (chord -> grip, optionally per section). Read mode shows the chord
// strip and the sheet; tapping any chord opens the library for it in the inspector.

import { t as tr, tn, locale, inSpeech } from './i18n.ts';
import { speechOf } from './language.ts';
import { plan as setPlan, dayLines, localClock } from './settimes.ts';
import { parseSong, parseClock, arranged, sameHead, headRow, headerName, type Section, type Song } from '../song/parse.ts';
import { sectionPlan, placeAt, cueAt, startClock, songTime, withRate, correct, basisText, BETWEEN, type Plan, type Clock } from '../song/autoscroll.ts';
import { kantByRow, kantSpans, removeKant, onlyKantChanged, sectionRange, sheetLineCount } from '../song/kant.ts';
import { bindKant } from './kantbar.ts';
import { openSecBar, closeSecBar, secBarJustClosed, secMenu, type SecModel, type SecItem } from './secbar.ts';
import { renameSection, repeatSection, moveSection, duplicateSection } from '../song/sectionedit.ts';
import { stageFit, paperFit, type StageFrame } from '../song/stage.ts';
import { headRows, lineKeys, PRINT, pageLeft, contentWidth, hasKant, KANT_SIDE, kantMargin, type FitOptions, type Frame, type Fit, type Block } from '../song/layout.ts';
import { lyricsOnly, samenReading, sheetReading, type Reading } from '../song/reading.ts';
import { vormContext, vormPages, vormSections } from '../song/vorm.ts';
import { chordTones } from '../song/chordlook.ts';
import { showChord } from '../song/display.ts';
import { familyOf, instOf, partWord } from '../music/instruments.ts';
import { expandParts } from '../song/partview.ts';
import { visibleParts } from '../song/lanes.ts';
import { mergeLanes, type LaneMerge } from '../song/laneops.ts';
import { withoutSolo } from '../song/solo.ts';
import { renderPages, headInfo, notesSection, PAGE_CSS, type RenderOpts, type CueView } from '../song/render.ts';
import { myVoices, playsKeys, renameCueName } from '../song/cues.ts';
import { ownSounds, ownSoundScope, setOwnSound, onOwnSounds } from './ownsounds.ts';
import { nextOwn } from './nextown.ts';
import { midiSends, midiSound, midiFresh, midiNow } from './midi.ts';
import { soundAt } from './midimap.ts';
import { paperFrame, holes, setSheets, pageRule, bindingGutter } from '../song/paper.ts';
import { strokeFloor } from '../song/staff.ts';
import { transposeSource, NEW_SONG, STATUSES, statusLabel, statusFromText } from '../song/edit.ts';
export { STATUSES, statusLabel, statusFromText };
import { FILL } from '../song/anchor.ts';
import { chordStrip, renamedPicks, resolve, pick, transposeSheet, sectionChords, withOrn, type Grip, type StripItem } from '../song/resolve.ts';
import { queueGrips, rebaseGrips, keepTheirs, sameGrips, type GripQueue } from '../song/gripqueue.ts';
import { barState, oneGripEverywhere, readTrial, trialChanges, type StoredTrial, type TrialKind } from '../song/trial.ts';
import { netDown, onOfflineChange } from './offline.ts';
import { canPropose, canProposeKey, proposeChange } from './changeproposal.ts';
import { sheetStrip, ORN_LEGEND, planHead, SCREEN_DIA_MIN } from '../song/strip.ts';
import { songOrn, toggleOrn, ornGrip, ornKey, ornTitle } from '../song/versiering.ts';
import {coverQuery} from '../song/cover.ts';
import { bindImport, importDialog } from './import.ts';
import { bindChordProPaste, chordProButtons, chordProAction } from './chordpro.ts';
import { useTuning, parseTuning } from '../music/tuning.ts';
import { blankGrip } from '../music/instrument.ts';
import { findChord } from '../music/find.ts';
import { dia } from '../music/diagram.ts';
import { installStaffCss, motion } from './staff.ts';
import { beatNote, rhythmSvg, signatureSvg } from './songscore.ts';
import { nextDated } from './setcurve.ts';
import { today, onPlayed, playedRhythm, playedInto, staleChip, staleList, playedSummary, STALE_FILTER } from './played.ts';
import { originLine, copyTargets, otherBandSub } from './bands.ts';
import { EVENT_KIND } from './convcards.ts';
import { sheetTempo, songGroups, studyFirst, playsFrom, folded, type GroupId, type SongAct } from './songactions.ts';
import { assignSong, practiceLater } from './prepare.ts';
import { choose } from './choose.ts';
import { patternText, tempoText } from '../song/tempo.ts';
import { choosePattern } from './clicksettings.ts';
import { parseTempo, parseMeter } from '../music/beat.ts';
import { run as runClick } from './metronome.ts';
import { parseLayout, gripScale, GRIPS_OFF, pickLayout, withLayout, setLayoutLine, fmtLayout, stepLayout, isAuto, sameLayout, type SheetLayout } from '../song/sheetlayout.ts';
import { showGone, isGone } from './gone.ts';
import { overlay, modal, nav, pagePath, actToast, $, esc, api, app, owner, device, setDeviceOnly, clientId, removeStored, load, store, uid, settings, setSetting, look, notation, toast, stageToast, undoToast, on, inspector, type ModalChoice, inspTitle, closeInspector, inspectorOpen, arm, mascot, onCtx, ctxMenu, menu, band as bandSlug, full, type CtxItem, byPress, may, offTip } from './core.ts';
import { onLive, onPresence, setDoing, editingHere, memberName, memberNames } from './live.ts';
import { erasedList, restoreErased, type InkErased, inkAttach, inkPrint, inkPrintOn, inkPrintSongs, inkStop, inkTook, refitAfterInk, setInkPrint } from './ink.ts';
import { ownAttach, ownPrint, ownCount, ownList, ownHidden, setOwnHidden, onOwnChange, ownRemove, css as ownCss, type OwnCtx } from './ownmargin.ts';
import { attachRemarks, layerOf, loadRemarks, onRemarks, setMineParts, type RemarkCtx } from './remarkmarks.ts';
import { bindRemarks, closeRemark, landRemark, openCount, remarkList } from './remarkpop.ts';
import { stageFix } from './stagefix.ts';
import { library, gridHtml, Detail, FretEditor, cpGrip } from './picker.ts';
import { openOwnPart, refreshOwnPart, type OwnPartCtx } from './ownpart.ts';
import { myRows, laneName, ownLanes, type PartRow } from './ownpartpure.ts';
import { laneView, type LaneView } from '../song/ownpitch.ts';
import { initEditor, refreshFolds, refreshPartLabel, highlight, setDiff, closeEditorPop, addMeta, removeMetaValue, moveChordAt, applySource, applyNotes, insertBlock, editorHistory, editorNative, setToolMode, selectedRows, editTabAt, insertTab, caretAt } from './editor.ts';
import { openAlign, chordItems, type AlignHost } from './uitlijnen.ts';
import { openFill, closeFill, fillButton, fillBadge, tapSource, type FillCtl, type ToolRun } from './aanvullen.ts';
import { initTools, type ToolOptions, type ToolsCtl } from './gereedschap.ts';
import { chartFromProgression } from '../song/fill.ts';
import { alignRow, runTool, spotAt, spotName, TOOL_NAME, type ToolId } from '../song/tools.ts';
import type { Card as FillCard, Scope as FillScope, Sources as FillSources } from '../song/proposal.ts';
import { coverURL } from '../song/discovery.ts';
import { mediaOf } from '../song/media.ts';
import { bindSheetDrag, dividerItems } from './sheetdrag.ts';
import { leaveSheet, restoreSheet } from './nowplaying.ts';
import { objectHead, dropObjectHead, phoneWidth, withHelpItem } from './objectpage.ts';
import { lessonFrom, practicePart } from '../music/workplay.ts';
import { reportSkips } from './stageskips.ts';
import { initFollow, alongPlaying, alignTake, openSource, openLesson, playButton, playLink, embedsAllowed, stageSource, leaveStageRun, karaokeLink, onMeetikken, stageCarry, stageCarrying } from './follow.ts';
import { openSources } from './bronnen.ts';
import { openBulkSources, bareChip, bareList, bareBar, bareLoading, BARE_FILTER } from './bulkbronnen.ts';
import { reserveMarks, isReserve, toggleReserve, onReserve } from './reservemark.ts';
import { unprepared, type SubList } from './reserve.ts';
import { filterButton, mountFilters, drawFilters, passes, anyFilter, emptyFiltered, clearFilters, toggleOpen, closeFilters, onClear, labelHit } from './songfilterui.ts';
import { openSongTags, openTagManager } from './songtags.ts';
import { shareCard } from './spaceshare.ts';
import { listenInto, recSong, songTakeCounts, lastTake, lastTakeOn, playLastTake, onPlayerState, type LastTake } from './recordings.ts';
import { icon } from './icons.ts';
import { tokenize, transposeKey, transposeChord, fmtSteps } from '../song/chord.ts';
import { clearSight, readSight, showSight } from './stagesight.ts';
import { stageView, stopStageSession, holdCues, stageMoved, stageReflow, sheetRendered, samenRole, sharedViews, sessionScreens, screenOwner, reportScreen } from './bandsession.ts';
import { units as chunkUnits, cut as chunkCut, chordsIn, breaks as chunkBreaks, screens as chunkScreens, screenAt, fitScreen, head as chunkHead, encode as chunkEncode, decode as chunkDecode, screenOfSize, stageOpts, floorOf, READABLE, type Env as ChunkEnv, type Range as ChunkRange, type Screen as ChunkScreen, type Head as ChunkHeadT } from '../song/chunks.ts';
import { stageParts, stageAllParts, initStagePack, stageKey, stagePackOpen, stagePackClose, setLock, stageLocked, lockHint, showStageBar, toggleStageBar, stageMenuOpen, openPedal, nextCard, clockStart, clockEnter, clockStop, clockReplan } from './stagepack.ts';
import { suggestions as swapSuggest, findSongs, applyOp, type StageOp } from './stageswap.ts';
import { openTuner } from './tuner.ts';
import { facts } from './sethints.ts';
import { initSongFiles, showSongFiles, pickPdf } from './bulkimport.ts';
import { pdfFor, readingOf, readingsLoaded, loadReadings, pdfDoc, pdfDocNow, pagesHTML, failHTML, paintPages, toggleAsText, readsAsText, type Reading } from './pdfread.ts';
import type { PdfDoc } from '../pdf/pdf.ts';
import { shareScat } from './scat.ts';
import { practiceSong, practiceCtx, practiceTile } from './practice.ts';
import { sectionPanel, insertPanel, type SheetWrite } from './reeks.ts';
import { talkSong, talkDots, syncStatusLine } from './overleg.ts';
import { statusExtras, isManual, type StatusFrom } from './songstatus.ts';
import { drawKiezen, proposeSong, fromShare, initKiezen } from './kiezen.ts';
import { diffSong, diffGrips } from '../song/diff.ts';
import { suggestedKey, readMeta, writeMeta } from './songmeta.ts';
import { metadataPanel, chooseLines, type Attribution } from './songpanels.ts';
import { diffHtml, gripsHtml } from './histdiff.ts';
import { mountVideos } from './videos.ts';
import { initVersions, loadVersions, clearVersions, drawVersions, shownVersion, versionList, versionTabs, versionsPanel, pickMerge, undoMerge, dupeHint, dupeClick } from './versions.ts';

interface Info extends Partial<Attribution> { id: number; title: string; artist: string; key: string; capo: number; rev: number; updated_at: number; updated_by: string; status: string; status_from?: StatusFrom; voicing_sheet_id: number | null; origin?: string; origin_at?: number; sample?: boolean;
  versions?: number; band_version?: number; version_of?: number; version_name?: string;
  /** E87: tempo (bpm) and length (s) of the text, 0 without; the band's labels. */
  tempo?: number; duration?: number; tags?: string[] }
interface SheetDoc { id: number; rev: number; chords: Grip[] }
interface Doc extends Info { body: string; sheet: SheetDoc | null }
interface LocalSong { lid: string; body: string; t: number; grips?: Grip[] }
// from, fromT: a draft carried from the band's old server (conceptin.ts).
interface Draft { client?: string; sheet?: SheetDoc; body: string; base: number; t: number; from?: string; fromT?: number }
// v: the version shown (its own song row, DESIGN §4b); undefined: the Bandversie, read and saved through the song's id.
type Cur = { kind: 'band'; id: number; rev: number; v?: number; resolved?: number } | { kind: 'local'; lid: string };
/** The id that reads and saves what is on screen: the version's own, else the song's. */
const docId = (c: { id: number; v?: number }) => c.v || c.id;

/** Songs that are offered for setlists, practice and other pickers: every status but Niet meer. */
export const inPlay = <S extends { status?: string }>(s: S) => s.status !== 'nietmeer';
const STATUS_IC: Record<string, string> = { uitzoeken: 'search', suggestie: 'bulb', oefenen: 'repeat', klaar: 'check', nietmeer: 'archive' };
/** The statuses on screen, in the interface language (STATUSES stays Dutch: it is written into song text). */
const statusNames = (): Record<string, string> => ({ suggestie: tr('songs.stSuggestie'), uitzoeken: tr('songs.stUitzoeken'), oefenen: tr('songs.stOefenen'), klaar: tr('songs.stKlaar'), nietmeer: tr('songs.stNietmeer') });
export const statusName = (s: string) => statusNames()[s] ?? s;
const statusHints = (): Record<string, string> => ({
  suggestie: tr('songs.stSuggestieHint'),
  uitzoeken: tr('songs.stUitzoekenHint'),
  oefenen: tr('songs.stOefenenHint'),
  klaar: tr('songs.stKlaarHint'),
  nietmeer: tr('songs.stNietmeerHint'),
});
let setStatus: (v: string, undoable?: boolean) => void = () => {};
function statusMenu(b = $('sState')) {
  const hints = statusHints();
  const info = cur?.kind === 'band' ? band.find(x => x.id === (cur as { id: number }).id) : undefined;
  const extra = info ? statusExtras(info.status_from, statusName, () => void statusAuto(info.id), klaarRule()) : [];
  menu(b, [...STATUSES.map(([k]) => ({
    icon: STATUS_IC[k], label: statusName(k), hint: hints[k], on: b.dataset.v === k, run: () => setStatus(k),
  })), ...(extra.length ? ['-' as const, ...extra] : [])], tr('songs.status'), 'start', { statuses: STATUSES.map(([k]) => k), focus: STATUSES.findIndex(([k]) => k === b.dataset.v) });
}
/** Klaar na repetities (M24): a lid sets how many rehearsal evenings make a song Klaar, for the whole band. */
const klaarRule = () => may('beheer') && !bandReadonly() && full() ? (n: number) => void setKlaarAfter(n) : undefined;
async function setKlaarAfter(n: number) {
  const prev = band.find(b => b.status_from?.need !== undefined)?.status_from?.need;
  const r = await api<{ n: number }>('PUT', '/api/band/klaar-na', { n });
  if (!r.ok) { toast(uiText('uiLiedjes.statusOpslaanLukteNiet'), 5000, 'shake'); return }
  await refreshList();
  undoToast(n ? tr('songStatus.klaarAfterSetN', { n }) : tr('songStatus.klaarAfterSetGig'), () => { if (prev !== undefined && prev !== n) void setKlaarAfter(prev) });
}
/** Automatisch: hand a song's status back to the facts (DESIGN §4e). */
async function statusAuto(id: number) {
  const prev = band.find(b => b.id === id)?.status;
  const r = await api<Doc>('PATCH', `/api/songs/${id}`, { status: 'auto' });
  if (!r.ok) { toast(uiText('uiLiedjes.statusOpslaanLukteNiet'), 5000, 'shake'); return }
  const i = band.findIndex(b => b.id === id); if (i >= 0) band[i] = { ...band[i], ...r.j };
  // The open song keeps its own text (its next save compares the Status: line with its base).
  drawList(); if (cur?.kind === 'band' && cur.id === id) drawHead(); else void syncStatusLine(id, r.j.status);
  // Automatisch is a band choice like any status: one tap back to the chosen one (J11 row 27).
  undoToast(tr('bandEdit.forBand', { what: tr('bandEdit.statusAuto', { status: statusName(r.j.status) }) }), () => { if (prev) void setSongStatus(id, prev, false) });
}

const LS_LOCAL = 'akkoord.songs.v1', LS_VIEW = 'akkoord.songs.view';
// Offline edits of band songs wait per band and member:
// akkoord.songs.draft.{band}.{owner}.{id} (docs/BANDS.md §7), so a band you
// leave takes its drafts along and another member's drafts never mix in.
const DRAFTS = 'akkoord.songs.draft.';
const LS_DRAFT = () => `${DRAFTS}${bandSlug()}.${owner()}.`;
// Grip picks made offline wait the same way (S35), in a key of their own so a
// text draft never overwrites them: akkoord.songs.grips.{band}.{owner}.{id}.
const GRIPQ = 'akkoord.songs.grips.';
const LS_GRIPS = () => `${GRIPQ}${bandSlug()}.${owner()}.`;
// A trial kept on the device after Toepassen offline (J11): akkoord.songs.try.{band}.{owner}.{id}.
const TRIALS = 'akkoord.songs.try.';
const LS_TRY = () => `${TRIALS}${bandSlug()}.${owner()}.`;
/** Leaving (or removed from) a band: its drafts go. */
export function dropDrafts(slug: string) {
  for (const k of Object.keys(localStorage)) if (k.startsWith(DRAFTS + slug + '.') || k.startsWith(GRIPQ + slug + '.') || k.startsWith(TRIALS + slug + '.')) removeStored(k);
}
/** Drafts from before bands move to their song's band: akkoord.songs.draft.{id}
 *  (asked the server), and akkoord.songs.draft.{owner}.{id} (this member's). */
async function adoptOldDrafts() {
  if (!app.me || !bandSlug()) return;
  for (const k of Object.keys(localStorage)) {
    const o = /^akkoord\.songs\.draft\.(\d+\.\d+)\.(\d+)$/.exec(k);
    if (o) { if (o[1] === owner()) { localStorage.setItem(LS_DRAFT() + o[2], localStorage.getItem(k)!); removeStored(k) } continue }
    const m = /^akkoord\.songs\.draft\.(\d+)$/.exec(k);
    if (!m) continue;
    const r = await api<{ slug: string }>('GET', '/api/bands/resolve?song=' + m[1], undefined, true);
    if (r.ok && r.j.slug === bandSlug()) { localStorage.setItem(LS_DRAFT() + m[1], localStorage.getItem(k)!); removeStored(k) }
    else if (r.status === 404) removeStored(k); // gone, or not a band of mine
  }
}
let local: LocalSong[] = load(LS_LOCAL, []);
const saveLocal = () => store(LS_LOCAL, local);
const view = { strip: false, list: true, edit: false, prev: true, tab: 'text' as 'text' | 'grips', sheet: 'screen' as 'paper' | 'screen', fit: 'page' as 'page' | 'all' | 'width', split: 0.5, filter: '', focus: '' as string, ...load<any>(LS_VIEW, {}) };
if ('mode' in view) { view.edit = view.mode !== 'read'; view.tab = view.mode === 'grips' ? 'grips' : 'text'; delete (view as any).mode } // older layout setting
const narrow = () => matchMedia(NARROW).matches;
const saveView = () => store(LS_VIEW, view);

let band: Info[] = [];
let cur: Cur | null = null;
let saved = '', dirty = false, saving: Promise<void> | null = null, opening = 0;
let conflict: Doc | null = null;
/** ROB-6: the open song is gone (deleted by a bandmate, or no longer yours to edit) while you
 *  edited it. Saving stops; the note offers to keep the text. Your draft stays on the device. */
let gone: { id: number; denied: boolean } | null = null;
/** Who deleted a song, from the live stream (song id → name): the note can say who. */
const deletedBy = new Map<number, string>();
let laneConflict: LaneMerge | null = null;
// An old revision shown read-only (Geschiedenis); chords: its grips, null when unknown.
// trying: the Proberen bar is up (Terug / Terugzetten voor de band), the old grips on the sheet.
let viewing: { id: number; body: string; label: string; chords: Grip[] | null; trying?: { keep: typeof sheet } } | null = null;
let sheet: { id: number | null; rev: number; chords: Grip[] } = { id: null, rev: 0, chords: [] };
let song: Song = parseSong('');

const src = () => $<HTMLTextAreaElement>('src');
/** The song text as a host for alignment edits (uitlijnen.ts): each change is a normal editor edit, saved as a revision. */
const edHost: AlignHost = {
  text: () => src().value,
  apply: next => applySource(next),
  editable: () => !!cur && !viewing && !src().readOnly && !$('vSongs').classList.contains('transformed'),
};
/**
 * Whether a kanttekening may be written now: '' when it may, else why not in
 * plain Dutch. Unlike chord edits it works in a transposed, capo or notation
 * view: a note never touches chords or lyrics, and the rows stay the band's.
 */
function kantLock(): string {
  if (!cur) return uiText('uiLiedjes.openEerstEenLiedje');
  if (viewing) return uiText('uiLiedjes.jeBekijktEenOudeVersie');
  if (sheetGig()) return uiText('uiLiedjes.jeLeestHetBladUit');
  if (trying) return uiText('uiLiedjes.jeProbeertEenAndereToonsoort');
  if (bandLocked()) return uiText('uiAgenda.deBandIsAlleenLezen'); // the server refuses band and own notes alike (S47)
  return '';
}
/** The song page as a surface for my own kanttekeningen (ownmargin.ts): the version shown,
 *  its revision and text; none for an old revision, a gig's sheet or a song on this device only. */
function pageOwnCtx(): OwnCtx | null {
  if (cur?.kind !== 'band' || viewing || sheetGig()) return null;
  const t = text();
  return { song: cur.id, row: cur.v || cur.id, rev: cur.rev, text: t, saved: !dirty && t === saved };
}
/** The song page as a surface for opmerkingen (remarkmarks.ts): the band's song itself (not a
 *  named version, an old revision or a gig's sheet), its saved revision and the text shown. */
function pageRemarkCtx(): RemarkCtx | null {
  if (cur?.kind !== 'band' || cur.v || viewing || sheetGig() || !app.me || !full()) return null;
  const t = text();
  return { song: cur.id, rev: cur.rev, text: t, saved: !dirty && t === saved, savedText: saved };
}
/** Podium: the open song, or a set's song at the same revision; read only (G25 Q3). */
function stageRemarkCtx(e: SetEntry | undefined): RemarkCtx | null {
  if (!app.me || !full()) return null;
  if (!e) { const c = pageRemarkCtx(); return c && { ...c, stage: true } }
  if (e.kind !== 'song' || !e.id || !e.rev || e.version) return null;
  return { song: e.id, rev: e.rev, text: e.body, saved: true, savedText: e.body, stage: true };
}
/** Opmerkingen n ▾ in the song head: every remark of the song for me (open, without a place, Klaar). */
let remarkSong = 0;
function drawRemarkChip() {
  const b = document.getElementById('sRemarks');
  if (!b) return;
  const id = cur?.kind === 'band' && !cur.v && app.me && full() ? cur.id : 0, l = id ? layerOf(id) : null;
  if (id !== remarkSong) { remarkSong = id; closeRemark() }
  const any = !!l?.items.some(r => r.state !== 'talk' && !r.deleted);
  b.hidden = !any;
  if (!any) return;
  const n = openCount(id);
  const label = uiText('remark.chip', { n });
  b.setAttribute('aria-label', label);
  b.innerHTML = `${icon('chat')}<span class="rmw">${esc(uiText('remark.chipWord'))}</span>${n ? ` <span class="rmn">${n}</span>` : ''}${icon('down')}`;
}
/** Podium: the set's song (its own version and text), else the open song. Shown only, never re-anchored here. */
function stageOwnCtx(e: SetEntry | undefined): OwnCtx | null {
  if (!e) return pageOwnCtx();
  if (e.kind !== 'song' || !e.id || !e.rev) return null;
  return { song: e.id, row: e.version || e.id, rev: e.rev, text: e.body, saved: false };
}
let savedAt=0, saveFailed=false, fixStatusTimer=0, fixedKey='';
function paintQuickSave() {
  const b=$<HTMLButtonElement>('fixSaved'), source=$<HTMLButtonElement>('edSaved');
  b.hidden=!fixedKey||fixedKey!==docKey()||$('vSongs').dataset.edit==='1'||!!conflict;
  if(b.hidden)return;
  b.textContent=source.textContent;
  b.disabled=source.disabled;
  b.classList.toggle('warn',source.classList.contains('warn'));
  if(!dirty&&!fixStatusTimer)fixStatusTimer=window.setTimeout(()=>{
    b.hidden=true;fixedKey='';fixStatusTimer=0;
  },6000);
}
function editTime(seconds:number) {
  return new Date(seconds*1000).toLocaleTimeString(locale(),{hour:'2-digit',minute:'2-digit'});
}
function savedChip() {
  const b=$<HTMLButtonElement>('edSaved');
  // Grip picks that wait for the network (S35) are not saved for the band yet either.
  const waiting=!conflict&&!dirty&&gripsWaiting();
  // Back online with a clash (S35): the pick waits for the musician, not the network.
  const asking=waiting&&!!cur&&gripAsk?.doc===docId(cur);
  const label=conflict?tr('sheetUI.conflict'):asking?tr('gripQueue.waitChoice'):waiting?uiText('uiLiedjes.nietBewaardOffline'):dirty&&saveFailed?(cur?.kind==='local'||gone?uiText('uiLiedjes.nietBewaard'):uiText('uiLiedjes.nietBewaardOffline')):dirty?tr('songs.savingEdit'):
    cur?.kind==='local'?uiText('songs.onDevice'):cur?tr('sheetUI.saved')+(savedAt?' '+editTime(savedAt):''):uiText('uiLiedjes.nieuw2');
  if(b.textContent!==label)b.textContent=label;
  b.classList.toggle('warn',!!conflict||waiting||dirty&&saveFailed);
  b.disabled=cur?.kind!=='band';
  b.dataset.tip=conflict?uiText('uiLiedjes.conflictOplossen'):asking?tr('gripQueue.chooseTip'):b.disabled?uiText('set.deviceOnly'):uiText('uiLiedjes.geschiedenisBekijken');
  paintQuickSave();
}
function status(t: string, warn = false) {
  const s = $('sStatus'); s.textContent = t; s.classList.toggle('warn', warn);
  if(!dirty)saveFailed=false;
  savedChip();
}
const text = () => (viewing ? viewing.body : src().value);

// ---------- Bekijken and Proberen (docs/UX.md §4b3 (edit model)) ----------
/**
 * Bekijken: my own view of the open song, remembered per member per song in
 * the account (GET/PUT /api/songs/{id}/myview). semis moves the sounding pitch,
 * capo (optional) is the capo I play with. Never part of the band's song.
 */
interface MyView { semis: number; capo: number | null }
let mine: MyView = { semis: 0, capo: null };
const mineOn = () => !!mine.semis || mine.capo !== null;
/** Proberen: a band transpose being tried. The editor shows `after` (read-only) until Terug or Toepassen. */
// fill: the trial is an Aanvullen proposal (aanvullen.ts), saved with Selectie opslaan.
// job: any other band transformation (J11): what it is, how to make it again on a newer song, and whether it waits on this device.
let trying: { semis: number; before: string; after: string; chords: Grip[]; panes?: { edit: boolean; prev: boolean; tab: typeof view.tab }; fill?: FillCtl; selection?: { n: number; editing: boolean; blocked: boolean; available: boolean }; saving?: boolean; job?: TryJob } | null = null;
/**
 * A transformation tried before the band gets it (J11, docs/UX.md §4b3): the
 * same Proberen bar for every one. make: the change again on a newer text and
 * grepenset (after a stale Toepassen); absent for a trial read back from this
 * device, which then only offers Terug. stale: who saved the song meanwhile.
 * stored: Toepassen was tapped offline; the trial waits on this device and is
 * asked again online, never applied by itself (leader 23 Dec, J11 question 2).
 */
interface TryJob {
  kind: TrialKind; wat: string; label: string; base: number;
  chordsBefore: Grip[];
  make?: (body: string, chords: Grip[]) => { after: string; chords: Grip[] } | null;
  stale?: { name: string; current?: Doc };
  stored?: boolean;
  /** After Toepassen and after its undo (transpose: my view back to 0, and back). */
  done?: () => void; undone?: () => void;
  /** Als voorstel aan de band (transpose): the steps the proposal starts with. */
  propose?: number;
}
const fmtSemis = (n: number) => fmtSteps(n) || '±0';
const bandKind = () => cur?.kind === 'band' && !!app.me;


// ---------- measuring + pages ----------
const MONO = 'ui-monospace,Menlo,Consolas,"Courier New",monospace';
let CW = 0.6;
import { initSongRoles, songRoles, showMyParts, onSongParts, songPartsReady, setEntryWriter, type SongPart } from './songroles.ts';
import { setSongParts, playing, cueSinging, sheetGrips, sheetGripPlace, laneChoices, asPerson, personSettings, standIn, type PrintPerson } from './core.ts';
import { lineSel } from './searchlabel.ts';
/** The open song's Bezetting parts, and on stage each set song's (J57): the sheet plays my part. */
let openParts: readonly SongPart[] | null = null;
/** Jouw partij (G25 B9): the sheet behind the "Jij: …" chip, also from the section panel and the editor's Partijen. */
function ownPartCtx(): OwnPartCtx | null {
  if (cur?.kind !== 'band' || !full()) return null;
  const id = cur.id, parsed = parseSong(src().value, laneChoices(openParts).names);
  const sections = parsed.sections.flatMap(s => { const row = headRow.get(s); return row === undefined || !s.name ? [] : [{ name: s.name, row }] });
  const who = playing(openParts);
  const heads = [...document.querySelectorAll<HTMLElement>('#pages .ak-sh[data-hr]')];
  const top = heads.filter(h => h.getBoundingClientRect().top < innerHeight / 3).at(-1) ?? heads[0];
  const parts = (openParts ?? null) as PartRow[] | null;
  return {
    title: song.title || uiText('firstday.untitled'), parts,
    known: who.source === 'band' && who.inst ? who.inst.word : undefined,
    sections, inView: top ? +top.dataset.hr! : undefined,
    lanes: (name, word) => ownLanes(parseSong(src().value, [...laneChoices(openParts).names, name]).sections, name, word),
    locked: kantLock() || (ownWritable() ? '' : uiText('uiLiedjes.deTekstStaatNuOp2')),
    // Lies reads her alto part in E♭ (J85): her own view, not the band's text. She writes her
    // lane as she reads it; Akkoord converts it to the band's key (S92), and the sheet says so.
    concert: () => ownWritable() && !edHost.editable() ? uiText('own.concert') : '',
    open: (openParts ?? []).filter(p => p.state === 'open' && p.own_part !== false && !p.players.some(a => !a.offer)).length,
    write: (row, part) => void insertTab(row, undefined, part),
    editLane: (row, end) => { for (let i = row + 1; i < end; i++) if (editTabAt(i)) return; caretAt(row) },
    join: (key, part) => { if (cur?.kind === 'band' && cur.id === id) void songRoles(sheetRoles(id), undefined, false, { join: { key, part: part as SongPart } }) },
    lineup: () => { if (cur?.kind === 'band' && cur.id === id) void songRoles(sheetRoles(id)) },
  };
}
/** My own lane may be written: the band's text, not an old version, a gig's sheet or a try-out.
 *  Unlike chord edits on the sheet it also works in my own view (a written key, my transposition):
 *  the tab editor writes into the text at a row, which every view shares. */
/** Invoeren zoals je leest (S92; band leader's decision, 23 Dec 2026): the pitch my sheet shows
 *  (a written key, J85, or my transposition), which the tab editor speaks; null when it is the band's. */
function ownLaneView(): { view: LaneView; note: string } | null {
  if (cur?.kind !== 'band') return null;
  const v = makeView(), key = song.meta.key || '';
  const view = laneView(key, v.reading ? { reading: v.reading.notation ?? {} } : { semis: v.semis });
  if (!(view.notes % 12) && !view.tabs) return null;
  const nice = (k: string) => k.replace(/^([A-G])b/, '$1♭').replace(/^([A-G])#/, '$1♯');
  const seen = v.reading ? v.reading.key : key ? transposeKey(key, v.semis) : '';
  return { view, note: key && seen ? tr('own.asRead', { view: nice(seen), band: nice(key) }) : uiText('own.asReadPlain') };
}
const ownWritable = () => cur?.kind === 'band' && full() && !kantLock() && !viewing && !src().readOnly;
const openOwn = () => { const c = ownPartCtx(); if (c) openOwnPart(c) };
/** Mijn partij hier (section panel): my lane in this section, else a new one; without a part, the sheet to choose it. */
function ownHere(hr: number) {
  const c = ownPartCtx();
  if (!c) return;
  const rows = myRows(c.parts, app.me?.id ?? 0);
  const first = rows.find(p => instOf(p.instrument) || instOf(p.label));
  const word = first ? (instOf(first.instrument) ?? instOf(first.label))!.word : c.known;
  if (!word) { openOwnPart(c); return }
  const name = laneName(word, rows), next = c.sections.find(s => s.row > hr)?.row ?? Infinity;
  const lane = c.lanes(name, word).find(l => l.row > hr && l.row < next);
  if (lane) c.editLane(lane.row, lane.end); else c.write(hr, name);
}
const setParts = new Map<number, SongPart[]>();
/** The set's Bezetting for the stage: per song, so each song of a set shows my part with its grips. */
async function loadSetParts(set?: number, printing = false) {
  setParts.clear();
  if (!app.me || !full()) return;
  const r = await api<{ song: number; set?: number; parts: SongPart[] }[]>('GET', '/api/songroles' + (set ? '?set=' + set : ''), undefined, true);
  if (!r.ok || (!queue && !printing)) return;
  for (const row of r.j) if (!set || row.set === set || !setParts.has(row.song)) setParts.set(row.song, row.parts);
  if (!$('stage').hidden) stageRender();
}
/** "Jij: Bas" for the sheet's head on stage, when the song's Bezetting gives me a part. */
function partLine() {
  const p = playing();
  return p.source === 'song' && p.parts.length ? `${uiText('uiLiedjes.jij')} ` + p.parts.map(x => x.slice(0, 1).toLocaleUpperCase('nl') + x.slice(1)).join(', ') : '';
}
import { verb } from './touch.ts';
export function initSongs() {
  installStaffCss();
  onPlayed(() => {
    if (!$('vSongs').classList.contains('active')) return;
    if (view.filter === STALE_FILTER) drawList(); else drawMeta();
    drawFacts();
  });
  initSongRoles();
  // On Podium the stage draws its own sheet and the Volgende card (M43): they read my sounds too, which may come
  // in after the Bezetting that loadSetParts redraws for (M74).
  onOwnSounds(() => { if ($('vSongs').classList.contains('active') || !$('stage').hidden) render(); if (!$('stage').hidden) stageRender() });
  onSongParts(parts => {
    const changed = JSON.stringify(parts)!==JSON.stringify(openParts);
    openParts=parts;
    if (setSongParts(parts) || changed) {
      refreshPartLabel();
      if (!dirty && text().includes(':') && parseSong(text(),laneChoices(parts).names).sections.some(s=>s.lanes?.length)) refreshFolds();
      rerender();
      // A quick tap can open the chord before the song's player assignments arrive.
      if (inspectorOpen() && document.querySelector('#inspB #chordLook')) chordRedraw?.();
      refreshOwnPart(parts as PartRow[] | null);
      if (!$('stage').hidden && !queue) stageRender();
    }
  });
  // Away from the songs (Grepen, Oefenen): grips for my band's or account's instrument again.
  on('route', () => { if (!$('vSongs').classList.contains('active') && $('stage').hidden) setSongParts(null) });
  initKiezen();
  const c = document.createElement('canvas').getContext('2d')!;
  c.font = `100px ${MONO}`;
  CW = (c.measureText('M'.repeat(20)).width / 2000) * 1.01;
  $('pagecss').textContent = PAGE_CSS.replace('var(--mono,ui-monospace,Menlo,Consolas,"Courier New",monospace)', MONO);
  bind();
  initVersions({
    cur: () => (cur?.kind === 'band' ? cur : null),
    open: (id, v) => openBand(id, true, v),
    history: historyPanel,
    flush,
    songs: () => band,
    refresh: refreshList,
  });
}

// [smallest readable, largest] in pt. The fit keeps the fewest pages first and then
// grows the text, so a short song fills its page instead of a top-left corner.
const TEXT = { compact: [9, 18], normal: [10, 26], large: [12, 32], xl: [14, 40] } as const;
/** Room around the sheet on a screen and on stage (Opmaak → Scherm), in px. */
const SCREEN_MARGIN = { narrow: 8, normal: 18, wide: 36 } as const;
/** Paper fit options: my text size and page defaults, then the song's own layout (sheetlayout.ts). */
function printOpts(v: View): FitOptions {
  const [readable, maxFont] = TEXT[settings.textSize] ?? TEXT.normal;
  return withLayout({ ...PRINT, readable, maxFont, charWidth: CW, maxPages: settings.maxPages, columns: settings.columns === 'auto' ? [1, 2] : [+settings.columns] }, layOf(v), true);
}
/** My paper (Opmaak → Papier): size, margins, binder holes, double-sided. pageBase: pages before it in a set. */
const paperPrefs = () => ({ paper: settings.paper, margin: settings.margin, punch: settings.punch, duplex: settings.duplex });
const printFrame = (v: View, pageBase = 0) => paperFrame(paperPrefs(), headRows(v.song), pageBase);
/** Paper's footer and (in the preview) the binder holes. */
const paperRo = (v: View, preview: boolean): Pick<RenderOpts, 'foot' | 'holes'> => ({
  foot: settings.printFoot ? { title: v.song.title || tr('songs.untitled') } : false,
  holes: preview ? holes(settings.punch, printFrame(v).height) : null,
});
/** The @page rule follows my paper size (the pages carry their own margins and binding gutter). */
function usePaperRule() {
  let el = document.getElementById('pageRule');
  if (!el) { el = document.createElement('style'); el.id = 'pageRule'; document.head.append(el) }
  el.textContent = pageRule(settings.paper);
}
function strip(): StripItem[] { return chordStrip(song, sheet.chords) }

/**
 * What the sheet shows. Usually the song as written; with "klinkend" capo view
 * or a stage-only transpose it is a transposed copy (text and grips), never saved.
 */
const revealedParts = new Set<number>();
const viewNotation = (v: View) => ({ ...notation(), ...v.reading?.notation });
/** band: for a shortened reading (Alleen tekst, Vorm), the same reader's sheet with Akkoorden; Samen cuts chunks from it (W87). */
interface View { sid?: number; cues?: { sung: string[]; backing?: string[]; inst?: string }; reading?: Reading; band?: View; mine?: string[]; preview?: boolean; paper?: boolean; song: Song; chords: Grip[]; grips: 'top' | 'sections' | 'off'; semis: number; note: string; layout?: SheetLayout; part?: string }
/** The layout a view is shown with: a layout being tried in the bar, else the song's own line. */
const layOf = (v: View): SheetLayout => v.layout ?? parseLayout(v.song.meta.layout).layout;
/** Opmaak being tried for the open song (not saved yet), keyed to that song. */
let layDraft: { key: string; l: SheetLayout } | null = null;
const layHere = () => layDraft && layDraft.key === songKeyOpen() ? layDraft.l : null;
export let viewSemis = 0; // Podium ±: temporary, added to the set entry or my own view
const capoOf = (s: Song) => Math.max(0, Math.min(12, parseInt(s.meta.capo || '0', 10) || 0));
/**
 * The sheet for a song text: optionally transposed (t semitones of sounding
 * pitch) and played with capo g instead of the song's own capo. With "klinkend"
 * capo view the sounding chords are shown and guitar grips dropped.
 */
function viewOf(src: string, base: Song, chords: Grip[], t = 0, g = capoOf(base), plain = false): View {
  const c = capoOf(base), sounding = settings.capoView === 'sounding' && g > 0;
  const semis = sounding ? t + c : t + c - g;
  const { mine, names } = laneChoices();
  const place = sheetGripPlace(), part = partLine(); // none for zang, sax, drums; none for bas unless chosen (P59 B5)
  // Part cues (W79, W80): the Bezetting's labels name my voice (Zang 2; the part's instrument word zang would read as the lead).
  const pl = playing(), cues = cueSinging();
  const reading = plain ? undefined : sheetReading(settings.sheetReading, pl.inst, base.meta.key || '', t, c, base.meta.time);
  if (reading) {
    // Vorm names no chords, so the head leaves the key out: tempo, time and the count-in fit a phone.
    const meta = { ...base.meta, key: reading.vorm ? '' : reading.key, capo: '' };
    const band = reading.lyrics || reading.vorm ? viewOf(src, base, chords, t, g, true) : undefined;
    return { song: { ...base, meta }, chords: [], grips: 'off', semis: t + c, note: 'text' in reading.note ? reading.note.text : uiText(reading.note.key, reading.note.vars), part, mine, reading, band, cues };
  }
  if (!semis && g === c) return { song: base, chords, grips: place, semis: 0, note: '', part, mine, cues };
  const tabWarn: string[] = [];
  // View-only fill keeps every chord on its syllable, even inside a word (never saved).
  let txt = semis ? transposeSource(src, semis, tabWarn, { fill: FILL }) : src;
  const capoLine = /^(\s*capo\s*:\s*)\d+/im, show = sounding ? 0 : g;
  const hasLine = capoLine.test(txt);
  if (hasLine) txt = txt.replace(capoLine, '$1' + show);
  const vs = parseSong(txt, names);
  const notes: string[] = [];
  if (sounding) notes.push(tr('chart.sheetSounding', { n: g }));
  if (t) notes.push(tr('chart.sheetTransposed', { steps: fmtSteps(t) }));
  if (!sounding && g !== c && (!hasLine || !g)) notes.push(g ? tr('chart.sheetCapo', { n: g }) : uiText('uiLiedjes.zonderCapo'));
  if (tabWarn.length) notes.push(uiText('uiLiedjes.tabDeelsEenOctaafVerschoven'));
  return {
    song: vs, mine, semis, note: notes.join(' · '),
    // Grips are guitar shapes: with the capo gone they no longer apply.
    chords: sounding ? [] : semis ? transposeSheet(chords, base.chords, vs.chords, semis) : chords,
    grips: sounding ? 'off' : place, part, cues,
  };
}
// Apply gig settings only to this reader. Never write them to the
// musician's saved view or to the band's editable chart.
type SheetGig=Pick<Extract<SetEntry,{kind:'song'}>,'id'|'version'|'transpose'|'capo'|'occurrence'|'bpm'> & {index:number};
let readingGig:SheetGig|undefined;
function sheetGig(){
  if(readingGig && cur?.kind==='band' && cur.id===readingGig.id && cur.v===readingGig.version && !viewing && !trying)return readingGig;
}
export function followGig(entry?:SetEntry,index=0){
  const next=entry?.kind==='song'?{id:entry.id,version:entry.version,transpose:entry.transpose,capo:entry.capo,bpm:entry.bpm,occurrence:entry.occurrence,index}:undefined;
  if(JSON.stringify(readingGig)===JSON.stringify(next))return;
  readingGig=next;
  if($('stage').hidden && $('vSongs').classList.contains('active'))rerender();
}
function makeView(extra = 0): View {
  setSongParts(openParts);
  const gig=sheetGig(), l = layHere();
  const v = trying ? viewOf(text(), song, trying.chords, extra)
    : gigView(viewOf(text(), song, sheet.chords, (gig?.transpose ?? mine.semis) + extra, mine.capo ?? gig?.capo ?? capoOf(song)),gig?.bpm);
  const sid = cur?.kind === 'band' ? cur.id : undefined;
  return { ...v, ...(l ? { layout: l } : {}), ...(sid ? { sid } : {}) };
}

/**
 * Part cues for this reader (W79, W80): the voices I sing in this song (my
 * Bezetting parts and my name), whether I play keys, and my own sounds per
 * band cue. A print for a bandmate (Voor wie) reads their parts and name and
 * never carries my sounds.
 */
function cueView(v: View, edit: boolean): CueView {
  const who = standIn(), parts = v.mine ?? [];
  // Whose sound cues are mine (M68, every instrument): my parts in this song, else my instrument.
  const plays = parts.length ? parts : v.cues?.inst ? [v.cues.inst] : [];
  return {
    voices: myVoices(v.cues?.sung ?? parts, who ? who.name : app.me?.name ?? '', v.cues?.backing),
    plays,
    sounds: plays.length && !who ? ownSounds(v.sid) : {},
    edit: edit && plays.length > 0 && !who && !!v.sid && !bandLocked(),
    words: { own: tr('sounds.own'), add: tr('sounds.add') },
  };
}

/** Sections to show, with tab staves (all, or only a solo's) dropped when asked. */
function shownSections(v: View, source = arranged(v.song)) {
  const secs = source.map(s=>{
    if (v.paper ? settings.printAllParts : v.preview ? settings.otherParts === 'show' : stageAllParts()) return s;
    const shown=visibleParts(s,v.mine??[],v.preview && revealedParts.has(headRow.get(s)??-1));
    if (!v.preview && shown.hiddenParts) {
      // Keep the section in the running order, even during another part's solo.
      if (!v.paper && !shown.lines.length) {
        const hidden = tr('chart.partsHidden', { parts: shown.hiddenParts.join(', ') });
        shown.remark = [shown.remark, hidden].filter(Boolean).join(' · ');
      }
      delete shown.hiddenParts;
    }
    return shown;
  });
  if (!settings.hideTabs) return expandParts(settings.hideSolos ? secs.map(withoutSolo) : secs, v.song.sections);
  return secs.map(s => {
    const lines = s.lines.filter(l => l.kind !== 'tab')
      .filter((l, i, a) => !(l.kind === 'blank' && (i === 0 || a[i - 1].kind === 'blank')));
    return sameHead(s, { ...s, lines });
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
      // A chord without a grip still shows, once, as a placeholder (never left out).
      const k = r.grip ? r.grip.b + ':' + r.grip.f.join() : '-';
      if (shown.get(sym) !== k) { items.push(withOrn(v.song, { ...r, section: null })); shown.set(sym, k) }
    }
    out.set(sec.name, items);
  }
  return out;
}

/** Grips by the sections (Opmaak): a strip over the first occurrence of each section, as on the sheet and in Podium chunks. */
function sectionStrips(v: View, w: number, unit: 'pt' | 'px') {
  const per = sectionGrips(v), cache = new Map<string, { html: string; height: number }>(), n = notation();
  return (b: Block, colW: number) => {
    if (b.part !== 0 || b.occ !== 0) return { html: '', height: 0 };
    const k = (b.name ?? b.section.name) + '|' + colW.toFixed(1);
    // A screen keeps the diagrams at least SCREEN_DIA_MIN (M59), as the strip on top does.
    const dw = unit === 'px' ? Math.max(w * 0.85, SCREEN_DIA_MIN * settings.diaSize) : w * 0.85;
    if (!cache.has(k)) cache.set(k, sheetStrip((per.get(b.name ?? b.section.name) ?? []).map(i => ({ ...i, sym: showChord(i.sym, n) })), settings, colW, dw, unit, { make: unit === 'px' }));
    return cache.get(k)!;
  };
}
/** Pages for a frame, with grips on top / per section / not at all. */
function sightUnits(secs: ChunkEnv['secs'], offset: number) {
  // Ink and the session use the same whole-song anchors, including on
  // a continuation, a repeated section and a lyrics-only projection.
  const units = new Map<number, Map<string, number>>();
  let index = 0;
  secs.forEach((s, seq) => {
    const keys = new Map<string, number>();
    lineKeys(s.lines).forEach((key, li) => { if (s.lines[li].kind !== 'blank') keys.set(key, index++) });
    units.set(seq + offset, keys);
  });
  return units;
}
function layout(v: View, frame: Frame, o: FitOptions, unit: 'pt' | 'px', diaW: number, scroll = false, paperOpts: Pick<RenderOpts, 'foot' | 'holes'> = {}) {
  // The song's Akkoorden (Opmaak) sizes the grip diagrams, or leaves them off;
  // the strip's real height counts in the fit, so smaller diagrams free room for text.
  const k = gripScale(layOf(v)), place = k ? v.grips : 'off';
  const n = viewNotation(v), w = diaW * settings.diaSize * k;
  const named = (items: StripItem[]) => items.map(i => ({ ...i, sym: showChord(i.sym, n) }));
  let fr: StageFrame = frame, topHtml = '';
  let secStrip: ((b: Block, colW: number) => { html: string; height: number }) | undefined;
  if (place === 'top') {
    const items = named(chordStrip(v.song, v.chords)), cw = contentWidth(frame);
    if (unit === 'px') {
      // Screens place the strip themselves (planHead): beside the title in the right two
      // thirds on a wide screen, smaller or in two rows when there are many chords, else under it.
      const p = planHead(items.length, cw, w, items.some(i => i.section), SCREEN_DIA_MIN * settings.diaSize), st = sheetStrip(items, settings, p.inline ? p.width : cw, p.w, unit, { make: true });
      // A strip narrower than the page leaves the columns beside it free (stageHeader).
      fr = { ...frame, headExtra: st.height, stripWidth: p.inline ? p.width : 0, stripSpan: p.inline ? p.width : st.width }; topHtml = st.html;
    } else {
      const st = sheetStrip(items, settings, cw, w, unit, {});
      fr = { ...frame, headExtra: st.height, stripWidth: 0 }; topHtml = st.html;
    }
  } else if (place === 'sections') secStrip = sectionStrips(v, w, unit);
  const nsec = notesSection(v.song), body = shownSections(v);
  const projected = v.reading?.lyrics ? lyricsOnly(body) : body;
  const secs = nsec ? [nsec, ...projected] : projected;
  // Kanttekeningen get a margin beside every column: wide on paper and wide screens, a marker strip on a phone.
  if (hasKant(secs)) fr = { ...fr, kant: unit === 'pt' ? KANT_SIDE : kantMargin(fr.width) };
  const extra = secStrip && ((b: Block, colW: number) => secStrip!(b, colW).height);
  let screen = unit === 'px' ? stageFit(secs, fr, o, scroll, extra, n) : undefined;
  let f = screen ?? paperFit(secs, fr, o, extra, n);
  // Vorm (W78): the band's pages at the band's size, each with less text, so every turn falls on the band's
  // line. Scrolling has no turns: there the road map simply runs shorter.
  if (v.reading?.vorm) {
    const ctx = vormContext(secs), whole = fr;
    if (screen && scroll) f = screen = stageFit(vormSections(secs, ctx), fr, o, scroll, extra, n);
    else {
      const at = (p: number): StageFrame => p ? { ...whole, headRows: 0, headExtra: 0, stripWidth: 0 } : whole;
      const one: FitOptions = { ...o, minFont: f.font, readable: f.font, maxFont: f.font, columns: [f.columns], maxPages: undefined, fill: false };
      if (screen) f = screen = vormPages(screen, ctx, (pieces, p) => stageFit(pieces, at(p), one, false, extra, n));
      else f = vormPages(f, ctx, (pieces, p) => paperFit(pieces, at(p), one, extra, n));
    }
  }
  if (screen) fr = { ...fr, height: screen.height };
  // The head's words in the reader's language (inSpeech: a bandmate's, E33); the song itself never translates.
  const head = headInfo(v.song, { key: tr('chart.key'), capo: tr('musicMsg.capo'), tuning: tr('uiLiedjes.tuning') });
  head.title ||= tr('songs.untitled');
  if (v.note) head.sub = [head.sub, v.note].filter(Boolean).join(' · ');
  // On stage my part leads the line: if a narrow screen must cut it, the key goes first (S51).
  if (v.part && unit === 'px' && !$('stage').hidden) head.sub = [v.part, head.sub].filter(Boolean).join(' · ');
  // The leader may start Samen on an already mounted sheet.
  const units = cur?.kind === 'band' || samenRole() === 'follow' ? sightUnits(nsec ? [nsec, ...body] : body, nsec ? -1 : 0) : undefined;
  return { f, frame: fr, html: renderPages(v.song, f, fr, o, unit, { flow: f.flow, units, head, strip: topHtml, notation: n, sectionStrip: secStrip, seqBase: nsec ? -1 : 0, cues: cueView(v, unit === 'px'), ...paperOpts }) };
}

let last: { f: Fit; frame: Frame; o: FitOptions } | null = null;

/** Use the same layout for the stage and its preview, with a narrower frame in continuous mode. */
function stageSize() {
  // Same frame as #stage, including the bottom toolbar. The preview
  // needs these dimensions even while the actual stage is hidden.
  const css = getComputedStyle(document.documentElement);
  const px = (name: string) => parseFloat(css.getPropertyValue(name)) || 0;
  return {
    width: Math.max(160, innerWidth - px('--safe-l') - px('--safe-r')),
    height: Math.max(120, innerHeight - Math.max(px('--safe-t'), px('--vv-top')) - Math.max(px('--safe-b'), px('--vv-bottom')) - 56)
  };
}
function stageLayout(v: View, scroll: boolean, width: number, height: number) {
  const frame: Frame = { width, height, margin: SCREEN_MARGIN[settings.screenMargin] ?? 18, gutter: 32, headRows: headRows(v.song) };
  const k = settings.stageScale;
  // Pages: fill each screen (columns as needed). Scroll: one column at a steady size, read top to bottom.
  // The song's own text, chord and column choices apply; its page count is for paper only.
  const own = layOf(v);
  const o: FitOptions = withLayout(scroll
    ? { minFont: 10 * k, readable: 24 * k, maxFont: 24 * k, step: 1, columns: [1], charWidth: CW, lineHeight: 1.25 }
    : { minFont: 12 * k, readable: 20 * k, maxFont: 46 * k, step: 1, columns: [1, 2, 3], charWidth: CW, lineHeight: 1.2 }, scroll ? { ...own, columns: undefined } : own, false);
  return layout(v, frame, o, 'px', Math.min(width, height) / 11, scroll);
}
function pageNav(n: number) {
  const nav = document.createElement('div');
  nav.className = 'pnav';
  nav.innerHTML = `<button data-pg="-1" aria-label="${uiAttribute('firstmovie.prev')}"${prevPage ? '' : ' disabled'}>${icon('left')}</button><span>${prevPage + 1} / ${n}</span><button data-pg="1" aria-label="${uiAttribute('firstmovie.next')}"${prevPage < n - 1 ? '' : ' disabled'}>${icon('right')}</button>`;
  return nav;
}
/** Preview stage pages at screen aspect ratio, or flow down a narrow editor pane. */
/** Ask on the reader, without blocking editing, a performance or printing.
 * Save only an instrument word. A custom role from a band stays in that band. */
function partChoice(v: View) {
  const lanes = v.song.sections.flatMap(s => s.lanes ?? []);
  const available = !!lanes.length && laneChoices().fallback && cur?.kind === 'band';
  const ask = $('pPart');
  ask.hidden = !available || !!settings.sheetPart || settings.otherParts === 'show' || settings.hideTabs;
  $('pPartPref').hidden = !available;
  if (!available) return;
  const words = new Set(['bas', 'gitaar', 'toetsen', 'drums', 'zang']);
  for (const lane of lanes) {
    const inst = instOf(lane.part);
    if (inst) words.add(partWord(inst.word));
  }
  if (settings.sheetPart) words.add(settings.sheetPart);
  words.add('all');
  const label = (w: string) => esc(w === 'all' ? uiText('talk.all') : w.charAt(0).toUpperCase()+w.slice(1));
  const select = $<HTMLSelectElement>('pPartSelect');
  select.innerHTML = `<option value="">${uiText('uiLiedjes.nogGeenKeuze')}</option>` + [...words].map(w => `<option value="${esc(w)}">${label(w)}</option>`).join('');
  select.value = settings.sheetPart;
  const choose = (word: string) => {
    revealedParts.clear();
    layPref('sheetPart', word);
    render();
  };
  select.onchange = () => choose(select.value);
  if (!ask.hidden) {
    $('pPartChoices').innerHTML = [...words].map(w => `<button type="button" value="${esc(w)}">${label(w)}</button>`).join('');
    ask.onclick = e => {
      const button = (e.target as HTMLElement).closest('button');
      if (button) choose(button.value);
    };
  }
}
function renderScreen(v: View) {
  const box = $('pages');
  $<HTMLSelectElement>('pLayout').value = settings.stageLayout;
  // A portrait editor pane would reduce a landscape preview to a tiny strip.
  const tall = box.clientHeight > box.clientWidth * 1.1 && box.clientWidth > 0;
  // A phone-sized layout panel must not scale a landscape page to the remaining height.
  const reading = phoneWidth() && $('pLay').getAttribute('aria-expanded') === 'true';
  // On a phone the pane always reads as one scroll: a row above it (the study row, a last take) must not
  // turn the sheet into a page scaled to the leftover height (integ-91: 360 px showed a tiny page).
  const continuous = !!previewCaret || reading || stageMode() === 'scroll' || (settings.stageLayout === 'auto' && (tall || phoneWidth()));
  const size = stageSize();
  const width = continuous ? Math.max(180, box.clientWidth - 8) : size.width;
  const { f, html, frame } = stageLayout(v, continuous, width, size.height);
  const scroll = continuous || f.over;
  last = null;
  box.classList.remove('across', 'fitp', 'fita', 'fitw');
  box.classList.add('screen'); box.classList.toggle('scroll', scroll);
  // Pages: one whole screen fits the pane (like the stage, no scrolling), arrows flip.
  // Scroll: fit the width; the scrollbar gutter is always reserved so it can't change the width.
  const W = Math.max(1, box.clientWidth - 8), H = Math.max(35, box.clientHeight - 8);
  const pages = [...(() => { const t = document.createElement('div'); t.innerHTML = html; return t.children })()] as HTMLElement[];
  const n = pages.length;
  prevPage = Math.max(0, Math.min(n - 1, prevPage));
  const s = scroll ? Math.min(1, W / width) : Math.min(W / width, (H - (n > 1 ? 34 : 0)) / size.height);
  const top = box.scrollTop;
  box.replaceChildren(...pages.map((p, i) => {
    const w = document.createElement('div');
    w.className = 'pw';
    w.hidden = !scroll && i !== prevPage;
    w.style.cssText = `width:${Math.floor(width * s)}px;height:${Math.floor(frame.height * s)}px`;
    p.style.transform = `scale(${s})`;
    p.style.setProperty('--ak-px', strokeFloor(s));
    p.style.setProperty('--ak-s', String(s)); // a 44 px target inside the scaled page stays 44 px on screen (W88)
    w.append(p);
    return w;
  }));
  if (!scroll && n > 1) box.append(pageNav(n));
  box.scrollTop = top;
  // A second fit can follow as the editor tab and grip row settle.
  // Align again only if the reader has not scrolled away.
  if(previewCaret && box.clientHeight && (previewCaret.anchor===undefined || Math.abs(previewCaret.anchor-top)<2)){
    // Full expanded source rows are stable across line wrapping and folds.
    // The lyric below a chord line has the following source row.
    const row=previewCaret.row;
    const target=box.querySelector<HTMLElement>(`[data-r="${row}"],[data-hr="${row}"],[data-ln="${row}"],[data-ln="${row-1}"]+.ak-ly`);
    box.scrollTop=target?box.scrollTop+target.getBoundingClientRect().top-box.getBoundingClientRect().top-6:0;
    previewCaret.anchor=box.scrollTop;
  }
  inkAttach(box, cur?.kind === 'band' ? cur.id : null);
  ownAttach(box, pageOwnCtx());
  attachRemarks(box, pageRemarkCtx());
  layShown = { pages: layShown.pages, columns: f.columns, font: f.font, paper: false };
  const info = [`Scherm · ${scroll ? 'scrollen' : `${f.pages} scherm${f.pages > 1 ? 'en' : ''} · ${f.columns} kolom${f.columns > 1 ? 'men' : ''}`}`];
  if (f.over) info.push(uiText('uiLiedjes.teGrootVoorPaginaS'));
  for (const x of song.warnings) info.push(`<b>${esc(x)}</b>`);
  $('pInfo').innerHTML = sheetInfo(info);
  drawLayBar(v);
  highlight();
  drawMatrix();
  if (!$('stage').hidden) stageRender();
}

function render() {
  placeLayBar();
  song = parseSong(text(),laneChoices(openParts).names);
  useTuning(parseTuning(song.meta.tuning));
  drawHead();
  const v = makeView(), o = printOpts(v);
  drawStrip(v);
  const wasTransformed = $('vSongs').classList.contains('transformed');
  $('vSongs').classList.toggle('transformed', v.semis !== 0 || !!v.reading);
  // Joining a part in E♭ transforms the view only on the next render, after the open own-part
  // sheet drew: draw it again so it says the lane is converted to the band's key (S92).
  if (wasTransformed !== $('vSongs').classList.contains('transformed')) refreshOwnPart(openParts as PartRow[] | null);
  drawMine();
  partChoice(v);
  v.preview=view.sheet==='screen';
  v.paper=!v.preview;
  if (view.sheet === 'screen') return renderScreen(v);
  const who = paperWho();
  const { f, frame, html } = who ? asReader(who, () => { const pv = viewFor(who); return layout(pv, printFrame(pv), printOpts(pv), 'pt', 40, false, paperRo(pv, true)) })
    : layout(v, printFrame(v), o, 'pt', 40, false, paperRo(v, true));
  last = { f, frame, o };
  const box = $('pages');
  box.classList.remove('screen', 'scroll');
  const pageW = frame.width * 4 / 3, pageH = frame.height * 4 / 3;
  // Pagina: one whole page in view, flip with arrows / wheel. Alles: every page side by side
  // in view. Breedte: page width, scroll (gutter reserved so the scrollbar can't resize).
  const fit = view.fit, n = f.pages;
  const bw = Math.max(1, box.clientWidth - 24), bh = Math.max(1, box.clientHeight - 28);
  prevPage = Math.max(0, Math.min(n - 1, prevPage));
  const s = fit === 'width' ? Math.min(1.5, bw / pageW)
    : fit === 'all' ? Math.max(0, Math.min(bh / pageH, (bw - 14 * (n - 1)) / (n * pageW)))
    : Math.max(0, Math.min(bw / pageW, (bh - (n > 1 ? 40 : 0)) / pageH));
  box.classList.toggle('across', fit === 'all');
  box.classList.toggle('fitw', fit === 'width'); box.classList.toggle('fitp', fit === 'page'); box.classList.toggle('fita', fit === 'all');
  const top = box.scrollTop;
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  box.replaceChildren(...[...tmp.children].map((p, i) => {
    const w = document.createElement('div');
    w.className = 'pw';
    w.hidden = fit === 'page' && i !== prevPage;
    w.style.cssText = `width:${Math.floor(pageW * s)}px;height:${Math.floor(pageH * s)}px`;
    (p as HTMLElement).style.transform = `scale(${s})`;
    (p as HTMLElement).style.setProperty('--ak-px', strokeFloor(s));
    (p as HTMLElement).style.setProperty('--ak-s', String(s)); // a 44 px target inside the scaled page stays 44 px on screen (W88)
    w.append(p);
    return w;
  }));
  if (fit === 'page' && n > 1) box.append(pageNav(n));
  box.scrollTop = fit === 'width' ? top : 0;
  inkAttach(box, cur?.kind === 'band' ? cur.id : null, who ? who.id : 'me');
  ownAttach(box, who ? null : pageOwnCtx());
  attachRemarks(box, who ? null : pageRemarkCtx());
  layShown = { pages: f.pages, columns: f.columns, font: f.font, paper: true };
  const w: string[] = [`${f.pages} pagina${f.pages > 1 ? "'s" : ''} · ${f.columns} kolom${f.columns > 1 ? 'men' : ''} · ${+f.font.toFixed(2)}pt`];
  if (who) w.push(`<b>${esc(tr('chart.printForCover', { name: who.name }))}</b>`);
  if (f.over) w.push(`<b>${tn('uiLiedjes.pastNietOpPaginas', o.maxPages!)}</b>`);
  else if (f.split) w.push('lange secties verdeeld');
  else if (f.font < o.readable) w.push(uiText('uiLiedjes.kleineLettersDoorLangeRegels'));
  for (const x of song.warnings) w.push(`<b>${esc(x)}</b>`);
  $('pInfo').innerHTML = sheetInfo(w);
  drawLayBar(v);
  highlight();
  drawMatrix();
  if (!$('stage').hidden) stageRender();
}
/** The summary in Opmaak. On the other tabs the fit has its own line. Warnings stay on every tab. */
function sheetInfo(parts: string[]): string {
  const [sum, ...rest] = parts;
  return `<span class="psum">${sum}${rest.length ? ' · ' : ''}</span>${rest.join(' · ')}`;
}
// ---------- Opmaak: the song's own layout (sheetlayout.ts) ----------
// The bar next to the sheet tries a layout live; Bewaren writes the song's
// "Opmaak:" line as a normal revision (label "Opmaak"), so the band prints and
// plays it the same way. My own zoom (Instellingen) stays on top.
let layShown = { pages: 1, columns: 1, font: 0, paper: false };
/**
 * Where the Opmaak panel sits: beside the sheet in a wide pane, above it in
 * a narrow one, and docked under it on a phone. Only the paper tab fits
 * a whole printed page above the phone panel.
 */
function placeLayBar() {
  const prev = document.querySelector<HTMLElement>('#vSongs .prev')!;
  const mode = matchMedia(PHONE).matches ? 'sheet' : prev.clientWidth >= 820 ? 'side' : 'top';
  if (prev.dataset.lay !== mode) prev.dataset.lay = mode;
}
/**
 * Whether a versiering may be suggested now: '' when it may, else why not.
 * Like the layout it is band text, so whoever may edit the band's text may tick;
 * like a kanttekening it never touches chords or lyrics.
 */
function ornLock(): string {
  const why = layBlocked() || kantLock();
  if (why) return why;
  if (cur?.kind === 'band' && !edHost.editable() && $('vSongs').classList.contains('transformed')) return uiText('uiLiedjes.jeBekijktJeEigenWeergave');
  return '';
}
/** Who may save the open song's layout, or why not. */
function layBlocked(): string {
  if (!cur) return uiText('uiLiedjes.openEerstEenLiedje');
  if (viewing) return uiText('uiLiedjes.jeBekijktEenOudereVersie');
  if (trying) return uiText('uiLiedjes.jeProbeertEenAndereToonsoort2');
  if (conflict) return uiText('uiLiedjes.losEerstHetVerschilMet');
  if (cur.kind === 'band' && (!app.me || !full() || app.me.band_status?.state === 'readonly')) return uiText('uiLiedjes.alleenEenVoorbeeldJeKunt');
  return '';
}
const nPages = (n: number) => `${n} pagina${n > 1 ? "'s" : ''}`, nCols = (n: number) => `${n} kolom${n > 1 ? 'men' : ''}`;
const chordsShown = (l: SheetLayout) => l.chords === GRIPS_OFF ? '—' : `${l.chords ?? 100}%`;
function drawLayBar(v: View) {
  const bar = $('pLayBar'), saved = parseLayout(song.meta.layout).layout, l = layOf(v), draft = layHere();
  for (const b of bar.querySelectorAll<HTMLButtonElement>('[data-lp]')) {
    const want = b.dataset.n ? +b.dataset.n : undefined, have = l[b.dataset.lp as 'pages' | 'columns'];
    const on = have === want || (b.dataset.n === '4' && (have ?? 0) > 4);
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
  }
  bar.querySelector<HTMLElement>('[data-lv=text]')!.textContent = `${l.text ?? 100}%`;
  bar.querySelector<HTMLElement>('[data-lv=chords]')!.textContent = chordsShown(l);
  for (const b of bar.querySelectorAll<HTMLButtonElement>('[data-ly=chords],[data-ly=text]')) {
    const next = stepLayout(l, b.dataset.ly as 'text' | 'chords', +b.dataset.d!, layShown);
    b.disabled = sameLayout(next, l);
  }
  // What the sheet shows now, in plain words: what automatic chose, or what the own layout gives.
  const s = layShown, size = s.font ? `tekst ${String(+s.font.toFixed(1)).replace('.', ',')} ${s.paper ? 'pt' : 'px'}` : '';
  const what = [s.paper ? nPages(s.pages) : '', nCols(s.columns), size].filter(Boolean).join(', ');
  const grips = v.grips === 'off' ? uiText('uiLiedjes.geenGreepdiagrammenDitSchermGrepen') : l.chords === GRIPS_OFF ? uiText('uiLiedjes.geenDiagrammenInDeOpgeslagen') : '';
  $('pLayNow').textContent = `${isAuto(l) ? 'Automatisch koos' : uiText('firstday.now')}${s.paper ? '' : ` ${uiText('uiLiedjes.opDitScherm')}`}: ${[what, grips].filter(Boolean).join(', ')}.`;
  const changed = !!draft && !sameLayout(draft, saved), blocked = layBlocked();
  bar.querySelector<HTMLElement>('.lact')!.hidden = !changed;
  bar.querySelector<HTMLButtonElement>('[data-ly=save]')!.disabled = !!blocked;
  bar.querySelector<HTMLButtonElement>('[data-ly=auto]')!.disabled = isAuto(l);
  $('pLay').classList.toggle('own', !isAuto(saved));
  drawLayPrefs();
  $('pLayNote').textContent = changed
    ? (blocked || `${uiText('uiLiedjes.nogNietBewaardBewarenGeldt')}${cur?.kind === 'local' ? '' : ` ${uiText('uiLiedjes.eenNieuweVersie')}`}.`)
    : isAuto(saved) ? uiText('uiLiedjes.geenEigenOpmaakHetBlad') : `${uiText('uiLiedjes.bewaardVoorDeBand')} ${fmtLayout(saved)}.`;
}
// Opmaak always opens on this device. The paper preview is temporary.
type LayTab = 'screen' | 'song' | 'paper';
let layTab: LayTab = 'screen';
/** Steps of the two zoom steppers, with what they say. */
const STEPS = uiTable(() => ({
  stageScale: [[0.8, '80%'], [1, '100%'], [1.25, '125%'], [1.5, '150%']],
  textSize: [['compact', 'Compact'], ['normal', uiText('set.normal')], ['large', 'Groot'], ['xl', 'Extra groot']],
} as const));
/** Settings the Scherm group changes only on this device. */
const HERE_ONLY = new Set<string>(['screenMargin', 'stageScale', 'stageLayout', 'grips', 'hideTabs', 'hideSolos', 'otherParts', 'sheetPart']);
/**
 * The Papier rows: one implementation for the Opmaak panel and the setlist's
 * print dialog (`id` keeps their labels apart). Each choice is a setting of
 * my account, so the next print starts from it.
 */
export function paperRowsHtml(id: string, reserve = 0): string {
  // Voor wie (E33): print with a bandmate's part, key, capo and paper. Filled by fillWho.
  const who = app.me && full() ? `<div class="lg lwrap" data-pwhorow hidden><span class="ll" id="${id}Who">${uiText('chart.printFor')}<small>${uiText('chart.printForSmall')}</small></span><select data-pwho aria-labelledby="${id}Who"><option value="">${uiText('chart.printForMe')}</option></select></div><p class="small pwhohint" data-pwhohint role="status" hidden></p>` : '';
  const seg = (k: string, label: string, hint: string, opts: [string, string][], wrap = false) =>
    `<div class="lg${wrap ? ' lwrap' : ''}"><span class="ll" id="${id}${k}">${label}${hint ? `<small${k === 'duplex' ? ` data-sideshint` : ''}>${hint}</small>` : ''}</span><span class="seg" role="group" aria-labelledby="${id}${k}">${opts.map(([v, l]) => `<button type="button" data-ps="${k}" data-v="${v}">${l}</button>`).join('')}</span></div>`;
  return who + seg('paper', uiText('uiLiedjes.papierFormaat'), '', [['a4', 'A4'], ['letter', 'Letter']])
    + `<div class="lg"><span class="ll" id="${id}Size">${uiText('chart.text')}<small>${uiText('uiLiedjes.jouwGrootteOpPapier')}</small></span><span class="lstep" role="group" aria-labelledby="${id}Size"><button type="button" data-pstep="textSize" data-d="-1" aria-label="${uiAttribute('uiLiedjes.lettersKleiner')}">−</button><b data-pv="textSize"></b><button type="button" data-pstep="textSize" data-d="1" aria-label="${uiAttribute('uiLiedjes.lettersGroter')}">+</button></span></div>`
    + seg('maxPages', uiText('uiLiedjes.maxPaginaS'), uiText('uiLiedjes.tenzijHetLiedjeEenEigen'), [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4']])
    + seg('columns', uiText('uiLiedjes.kolommen'), uiText('uiLiedjes.tenzijHetLiedjeEenEigen2'), [['auto', 'Auto'], ['1', '1'], ['2', '2']])
    + seg('margin', 'Marges', 'rondom', [['narrow', 'Smal'], ['normal', uiText('set.normal')], ['wide', 'Ruim']])
    + seg('punch', uiText('uiLiedjes.map'), uiText('uiLiedjes.extraRuimteAanDeKant'), [['none', uiText('uiLiedjes.geenGaten')], ['2', tn('uiLiedjes.gatenAantal', 2)], ['4', tn('uiLiedjes.gatenAantal', 4)], ['23', tn('uiLiedjes.ringenAantal', 23)]], true)
    + seg('duplex', uiText('songs.print'), ' ', [['false', 'Enkelzijdig'], ['true', 'Dubbelzijdig']], true)
    + seg('printAllParts',uiText('uiLiedjes.allePartijenAfdrukken'),uiText('uiLiedjes.ookDePartijenDieOp'),[['false',uiText('firstday.no')],['true',uiText('firstday.yes')]])
    + seg('printFoot', uiText('uiLiedjes.onderaan'), uiText('uiLiedjes.paginanummerEnTitel'), [['true', uiText('common.on')], ['false', uiText('firstday.off')]])
    + seg('setIndex', uiText('agenda.setlist'), uiText('uiLiedjes.eerstEenPaginaMetDe'), [['true', uiText('common.on')], ['false', uiText('firstday.off')]])
    // Achter de hand (W84): only in the set's print dialog, and only when the evening has reserve songs.
    + (reserve ? seg('setReserve', tr('reserve.title'), tr('reserve.printHint'), [['off', uiText('firstday.off')], ['list', tr('reserve.printList')], ['sheets', tr('reserve.printSheets')]], true).replace('class="lg lwrap"', 'class="lg lwrap lfull"') : '')
    // Meeprinten (E32): the same choice as Lagen in the pen bar, for a song and a set alike.
    + (app.me ? seg('inkPrint', uiText('set.pen'), uiText('chart.inkPrint'), [['true', uiText('common.on')], ['false', uiText('firstday.off')]]).replaceAll('data-ps="inkPrint"', 'data-pink') : '');
}
function setLayTab(tab: LayTab) {
  layTab = tab;
  $('pLayBar').scrollTop = 0;
  prevPage = 0;
  drawPanes();
  drawLayPrefs();
  rerender();
}
function drawLayPrefs() {
  const bar = $('pLayBar');
  bar.dataset.tab = layTab;
  $('pScreenSync').hidden = !app.me || !('stageLayout' in device || 'stageScale' in device);
  for (const pane of bar.querySelectorAll<HTMLElement>('[data-lpane]')) pane.hidden = pane.dataset.lpane !== layTab;
  // Pen and Voor wie need the signed-in member: draw the rows again once that is known.
  const rows = $('pPaperRows'), who = `${!!app.me}${full()}`;
  if (!rows.firstChild || rows.dataset.who !== who) { rows.innerHTML = paperRowsHtml('pLp'); rows.dataset.who = who }
  for (const b of bar.querySelectorAll<HTMLElement>('[data-lt]')) { const on = b.dataset.lt === layTab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1 }
  drawPaperRows(bar);
  for (const d of document.querySelectorAll<HTMLElement>('dialog .paperrows')) drawPaperRows(d);
}
// ---------- Voor wie (E33): print for a bandmate ----------
// Their part (Bezetting, else their instrument and usual parts), their key and
// capo (their own view; in a set the gig's key with their capo) and their paper
// (their account's print settings, else the defaults) apply. A change in the
// rows holds for this print only: another person's settings are never written.
// The band's ink and their own layer print, never mine (ink.ts layerFor).
/** Who the Papier tab prints for, and who the set print dialog prints for (null: me). */
let paperFor: PrintPerson | null = null, setFor: PrintPerson | null = null;
const whoOf = (root: Element) => root.closest('dialog') ? setFor : paperFor;
type WhoMember = { id: number; name: string; tier?: string; memoriam?: boolean };
let whoList: Promise<WhoMember[]> | null = null, whoAt = 0;
/** The band's lids and invallers but me, for the Voor wie choice (fetched again after a minute, so a new bandmate shows; a failed load tries again). */
function whoMembers(): Promise<WhoMember[]> {
  if (Date.now() - whoAt > 60000) { whoList = null; whoAt = Date.now() }
  return whoList ??= api<WhoMember[]>('GET', '/api/members', undefined, true).then(r => {
    if (!r.ok) { whoList = null; return [] }
    return r.j.filter(m => m.id !== app.me?.id && (m.tier === 'lid' || m.tier === 'invaller') && !m.memoriam);
  });
}
/** Fill and show the Voor wie row in root once the band's members are known. */
async function fillWho(root: HTMLElement) {
  const sel = root.querySelector<HTMLSelectElement>('select[data-pwho]');
  if (!sel || !app.me || !full()) return;
  const row = sel.closest<HTMLElement>('[data-pwhorow]')!;
  // A device-only song has no bandmates to print for.
  if (!root.closest('dialog') && cur?.kind !== 'band') { row.hidden = true; return }
  const ms = await whoMembers();
  row.hidden = !ms.length;
  const want = String(whoOf(root)?.id ?? '');
  if (sel.options.length !== ms.length + 1) sel.innerHTML = `<option value="">${esc(uiText('chart.printForMe'))}</option>` + ms.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
  if (!whoLoading) sel.value = want;
}
async function loadWho(id: number, name: string): Promise<PrintPerson | null> {
  const r = await api<{ id: number; name: string; lang?: string; instrument: string; usual: string[]; settings: Record<string, unknown>; views: { song: number; semis: number; capo: number | null }[] }>('GET', `/api/members/${id}/print`, undefined, true);
  if (!r.ok) { toast(tr('chart.printForFailed', { name }), 6000, 'shake'); return null }
  return { id: r.j.id, name: r.j.name, instrument: r.j.instrument, usual: r.j.usual ?? [], settings: r.j.settings ?? {}, views: new Map(r.j.views.map(v => [v.song, { semis: v.semis, capo: v.capo }])),
    speech: await speechOf(r.j.lang ?? '') };
}
/**
 * Render what is printed for who: their part, key, paper (asPerson) and, on
 * the cover and the sheet's labels, their own language. My screen around it
 * (rows, hints, toasts) stays in mine. fn must not wait.
 */
function asReader<T>(who: PrintPerson | null, fn: () => T): T {
  return asPerson(who, () => inSpeech(who?.speech ?? null, fn));
}
/** The print tree's language, for hyphenation and screen readers. */
const printLang = (who: PrintPerson | null) => { $('print').lang = who?.speech?.lang ?? '' };
/** Voor wie changed in root: load that person (or back to me) and redraw. */
let whoLoading = 0;
async function pickWho(sel: HTMLSelectElement) {
  const inDialog = !!sel.closest('dialog'), id = +sel.value;
  const name = sel.selectedOptions[0]?.textContent ?? '';
  whoLoading++;
  const p = id ? await loadWho(id, name).finally(() => whoLoading--) : (whoLoading--, null);
  if (id && !p) sel.value = '';
  if (inDialog) setFor = p; else { paperFor = p; prevPage = 0; rerender() }
  drawLayPrefs();
}
/** The line under Voor wie: what applies, and that their paper is the default when they chose none. */
function drawWhoHint(root: HTMLElement, who: PrintPerson | null) {
  const h = root.querySelector<HTMLElement>('[data-pwhohint]');
  if (!h) return;
  h.hidden = !who;
  // "Voor jou, op al je apparaten" is about my own paper: the line above says whose applies.
  const note = root.closest('dialog') ? root.parentElement?.querySelector<HTMLElement>(':scope > .small') : $('pLpPaper').querySelector<HTMLElement>(':scope > .lsub');
  if (note) note.hidden = !!who;
  if (!who) return;
  const own = ['paper', 'margin', 'punch', 'duplex', 'textSize'].some(k => k in who.settings);
  h.textContent = tr('chart.printForHint', { name: who.name }) + (own ? '' : ' ' + tr('chart.printForDefault', { name: who.name }));
}
/** The chosen values of the Opmaak controls inside root (as the person they print for). */
function drawPaperRows(root: HTMLElement) {
  const who = whoOf(root);
  void fillWho(root);
  drawWhoHint(root, who);
  asPerson(who, () => drawPaperRowsAs(root, who));
}
function drawPaperRowsAs(root: HTMLElement, who: PrintPerson | null) {
  for (const b of root.querySelectorAll<HTMLElement>('[data-ps]')) {
    // Grepen shows what the sheet does: a bassist without an own choice reads Geen (P59 B5).
    const now = b.dataset.ps === 'grips' && sheetGrips() ? sheetGripPlace() : settings[b.dataset.ps as keyof typeof settings];
    const on = String(now) === b.dataset.v;
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    // With every tab hidden, Solonoten has nothing left to hide.
    if (b.dataset.ps === 'hideSolos') { (b as HTMLButtonElement).disabled = settings.hideTabs; b.title = settings.hideTabs ? uiText('uiLiedjes.alleTabsZijnAlVerborgen') : '' }
  }
  for (const b of root.querySelectorAll<HTMLElement>('[data-pink]')) { const on = String(inkPrintOn()) === b.dataset.v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)) }
  // For a bandmate the band's layer and theirs print.
  for (const l of root.querySelectorAll<HTMLElement>('[id$="inkPrint"] small')) l.textContent = who ? tr('chart.inkPrintBand', { name: who.name }) : uiText('chart.inkPrint');
  for (const [k, steps] of Object.entries(STEPS)) {
    const v = settings[k as keyof typeof STEPS];
    const out = root.querySelector<HTMLElement>(`[data-pv=${k}]`);
    if (out) out.textContent = (steps as readonly (readonly [unknown, string])[]).find(([x]) => x === v)?.[1] ?? String(v);
  }
  const g = bindingGutter(settings.margin, settings.punch), mm = Math.round(g * 25.4 / 72);
  const hint = settings.punch === 'none'
    ? (settings.duplex ? uiText('uiLiedjes.paginanummersBuitenElkLiedjeVan') : uiText('uiLiedjes.elkePaginaOpEenEigen'))
    : settings.duplex ? `${uiText('uiLiedjes.gatenLinksVoorRechtsAchter')}${mm ? ` (${mm} mm extra)` : ''}${uiText('uiLiedjes.elkLiedjeVanEenSetlijst')}`
    : `${uiText('uiLiedjes.gatenAltijdLinks')}${mm ? ` (${mm} mm extra)` : ''}`;
  for (const h of root.querySelectorAll<HTMLElement>('[data-sideshint]')) h.textContent = hint;
}
function layPref(k: string, raw: string, who: PrintPerson | null = null) {
  const was = settings[k as keyof typeof settings];
  const v = typeof was === 'boolean' ? raw === 'true' : typeof was === 'number' ? +raw : raw;
  // For a bandmate: this print only, never their account or mine.
  if (who) { (who.settings as Record<string, unknown>)[k] = v; prevPage = 0; drawLayPrefs(); if (who === paperFor) rerender(); return }
  if (HERE_ONLY.has(k) && !(k in device)) setDeviceOnly(k as keyof typeof settings, true);
  // Older versions allowed local overrides of personal printing defaults.
  if ((k === 'textSize' || k === 'columns' || k === 'maxPages') && k in device) setDeviceOnly(k, false);
  prevPage = 0;
  setSetting(k as keyof typeof settings, v as never);
  drawLayPrefs();
}
function layPrefStep(k: keyof typeof STEPS, d: number, who: PrintPerson | null = null) {
  const now = who ? personSettings(who)[k] : settings[k];
  const steps = STEPS[k] as readonly (readonly [unknown, string])[], i = steps.findIndex(([x]) => x === now) + d;
  if (i < 0 || i >= steps.length) {
    toast(d < 0 ? uiText('uiLiedjes.kleinerGaatNiet') : k === 'textSize' ? tr('set.printLimit') : uiText('uiLiedjes.groterGaatNiet'));
    return;
  }
  layPref(k, String(steps[i][0]), who);
}
function layTry(next: SheetLayout) { layDraft = { key: songKeyOpen(), l: next }; prevPage = 0; rerender() }
function layStep(what: 'text' | 'chords', d: number) {
  const base = layHere() ?? parseLayout(song.meta.layout).layout;
  const next = stepLayout(base, what, d, layShown);
  if (sameLayout(next, base)) { toast(d < 0 ? uiText('uiLiedjes.kleinerGaatNiet') : uiText('uiLiedjes.groterGaatNiet')); return }
  layTry(next);
}
async function laySave() {
  const l = layHere();
  if (!l || !cur) return;
  const why = layBlocked();
  if (why) { toast(why, 4000); return }
  const c = cur;
  if (saving) await saving;
  if (cur !== c) return;
  const next = setLayoutLine(src().value, l);
  layDraft = null;
  if (next === src().value) { rerender(); return }
  src().value = next;
  src().dispatchEvent(new Event('input'));
  await save({ label: uiText('talk.format') });
  if (cur === c && !dirty) toast(isAuto(l) ? uiText('uiLiedjes.opmaakWeerAutomatischVoorDe') : `${uiText('uiLiedjes.opmaakBewaard')} ${fmtLayout(l)}.`, 3500, 'nod');
}
function bindLayBar() {
  $('pLayBar').addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); $('pLay').click(); $('pLay').focus(); return }
    const target = e.target as HTMLElement;
    if (!target.matches('[data-lt]') || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const tabs = [...$('pLayBar').querySelectorAll<HTMLButtonElement>('[data-lt]')];
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
      : (tabs.indexOf(target as HTMLButtonElement) + (e.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length;
    tabs[next].click(); tabs[next].focus({ preventScroll: true });
  });
  $('pLayBar').addEventListener('click', e => {
    const t = e.target as HTMLElement, pick = t.closest<HTMLButtonElement>('button[data-lp]');
    if (pick) {
      const what = pick.dataset.lp as 'pages' | 'columns';
      layTry(pickLayout(layHere() ?? parseLayout(song.meta.layout).layout, what, pick.dataset.n ? +pick.dataset.n : undefined));
      return;
    }
    const scope = t.closest<HTMLElement>('[data-screen-default]')?.dataset.screenDefault;
    if (scope) {
      // Only a deliberate choice on the sheet changes another device.
      for (const key of ['stageScale', 'stageLayout'] as const) {
        if (!(key in device)) continue;
        const value = settings[key];
        setDeviceOnly(key, false);
        if (scope === 'save') setSetting(key, value);
      }
      $<HTMLDetailsElement>('pScreenSync').open = false;
      drawLayPrefs();
      $('pLayout').focus();
      toast(tr(scope === 'save' ? 'set.screenSaved' : 'set.screenRestored'));
      return;
    }
    const tab = t.closest<HTMLElement>('[data-lt]');
    if (tab) { setLayTab(tab.dataset.lt as LayTab); return }
    const ps = t.closest<HTMLElement>('[data-ps]');
    if (ps) { layPref(ps.dataset.ps!, ps.dataset.v!, paperFor); return }
    const pk = t.closest<HTMLElement>('[data-pink]');
    if (pk) { setInkPrint(pk.dataset.v === 'true'); drawLayPrefs(); return }
    const st = t.closest<HTMLElement>('[data-pstep]');
    if (st) { layPrefStep(st.dataset.pstep as keyof typeof STEPS, +(st.dataset.d || 0), paperFor); return }
    const b = t.closest<HTMLButtonElement>('button[data-ly]'); if (!b) return;
    const what = b.dataset.ly!;
    if (what === 'close') { $('pLay').click(); $('pLay').focus(); return }
    if (what === 'print') { doPrint(); return }
    if (what === 'save') { void laySave(); return }
    if (what === 'undo') { layDraft = null; rerender(); return }
    if (what === 'auto') { layTry({}); return }
    layStep(what as 'text' | 'chords', +(b.dataset.d || 0));
  });
  addEventListener('resize', () => placeLayBar());
  // The setlist's print dialog carries the same Papier rows.
  document.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    if (!t.closest?.('dialog .paperrows')) return;
    const ps = t.closest<HTMLElement>('[data-ps]'), st = t.closest<HTMLElement>('[data-pstep]'), pk = t.closest<HTMLElement>('[data-pink]');
    if (pk) { e.preventDefault(); setInkPrint(pk.dataset.v === 'true'); drawLayPrefs() }
    else if (ps) { e.preventDefault(); layPref(ps.dataset.ps!, ps.dataset.v!, setFor) }
    else if (st) { e.preventDefault(); layPrefStep(st.dataset.pstep as keyof typeof STEPS, +(st.dataset.d || 0), setFor) }
  });
  // Voor wie, in Opmaak → Papier and the set print dialog.
  document.addEventListener('change', e => {
    const sel = (e.target as HTMLElement).closest?.<HTMLSelectElement>('select[data-pwho]');
    if (sel) void pickWho(sel);
  });
}

// Next frame, or soon anyway: background tabs get no frames but must stay current.
let rq = 0, rt = 0;
const renderNow = () => {
  cancelAnimationFrame(rq); clearTimeout(rt); render(); markLanded();
  if ($('stage').hidden && $('vSongs').classList.contains('active')) sheetRendered();
};
export const rerender = () => { cancelAnimationFrame(rq); clearTimeout(rt); rq = requestAnimationFrame(renderNow); rt = window.setTimeout(renderNow, 120); fillBadge(() => src().value, !!cur && view.edit && !viewing && !trying && !sheetGig()) };

// A dated set resolves roles on its exact stored target. Unpinned rows use
// version zero here even when the song currently has a named Bandversie.
function sheetRoles(song: number) {
  const q = new URLSearchParams(location.search);
  const set = Number(q.get('set')), event = Number(q.get('event'));
  const version = cur?.kind === 'band' && cur.id === song ? cur.v : undefined;
  return set > 0 && event > 0 && location.pathname.endsWith('/liedjes/' + song)
    ? { song, set, event, version }
    : { song, version: version || shownVersion()?.id };
}

function drawHead() {
  const t = song.title || uiText('firstday.untitled');
  $('sTitle').textContent = t;
  const gig=sheetGig();
  // Key and tempo are chips in the facts strip (drawFacts); the subtitle keeps the rest.
  $('sSub').textContent = [gig?`Set · ${gig.index+1}`:'',gig?.transpose?fmtSemis(gig.transpose):'',gig?.capo!=null&&mine.capo===null?'capo '+gig.capo:'',headInfo({...song,meta:{...song.meta,key:'',tempo:''}}).sub].filter(Boolean).join(' · ');
  const links = (song.meta.link || '').split('\n').map(s => s.trim()).filter(l => /^https?:\/\//.test(l));
  const emb = embedsAllowed();
  // "Link: … · live": the label follows the service name on the chip.
  const chip = (l: string) => esc(linkName(l) + (song.linkLabels?.[l] ? ' · ' + song.linkLabels[l] : ''));
  $('sLinks').innerHTML = playButton();
  $('sourceLinks').innerHTML = links.map(l => mediaOf(l)
    ? `<a href="${esc(l)}" class="srcchip" data-link="${esc(l)}" data-inapp data-tip="${esc(uiText(emb ? 'copy.sourcePlay' : 'copy.sourceOpen', {name: linkName(l)}))} ${uiAttribute('uiLiedjes.rechtsklikInNieuwTabbladKopieren')}">${icon('listen')} ${chip(l)}${emb ? ' ▸' : ' ↗'}</a>`
    : `<a href="${esc(l)}" target="_blank" rel="noopener noreferrer" data-link="${esc(l)}" data-tip="${uiAttribute('uiLiedjes.opent')} ${esc(linkName(l))} ${uiText('uiLiedjes.inEenNieuwTabblad2')} ${verb('context')}${uiAttribute('uiLiedjes.meer')}">${icon('listen')} ${chip(l)} ↗</a>`).join(' ') +
    (coverURL(song.meta.cover||'')?`<a href="${esc(song.meta.cover)}" target="_blank" rel="noopener noreferrer">${uiText('uiLiedjes.hoes')}</a>`:'');
  // A band song keeps Bronnen while an older version is shown (Luisteren; Koppelen says why it is read-only).
  $('sRecBtn').hidden = !!viewing && !(cur?.kind === 'band' && app.me);
  $('sRoles').hidden = cur?.kind !== 'band' || !full();
  if ($('vSongs').classList.contains('active')) document.title = `${t} · Akkoord`;
  const st = $('sState');
  const info = cur?.kind === 'band' ? band.find(b => b.id === (cur as any).id) : null;
  st.hidden = !info;
  const man = isManual(info?.status_from);
  if (info && (st.dataset.v !== info.status || (st.dataset.manual === '1') !== man)) {
    st.dataset.v = info.status;
    st.dataset.manual = man ? '1' : '';
    st.setAttribute('aria-label', tr('songs.statusBand', { status: statusName(info.status) }) + (man ? ' ' + tr('songStatus.manualMark') + '.' : ''));
    st.innerHTML = `<span class="k">${tr('songs.status')}</span>${icon(STATUS_IC[info.status], '')}<span>${statusName(info.status)}</span>${man ? `<span class="stman" title="${esc(tr('songStatus.manualMark'))}">${icon('pencil', '')}</span>` : ''}${icon('down')}`;
    st.querySelector('.ic')!.classList.add('st');
  }
  void drawKiezen(info ? { id: info.id, status: info.status, title: info.title } : null, links);
  showMyParts(info ? sheetRoles(info.id) : undefined);
  void learnOf(info?.id);
  talkSong(info?.id ?? null, cur?.kind === 'band' ? cur.resolved : undefined);
  void drawLastTake(info?.id);
  void recSong(info?.id ?? null, info ? {
    version: cur?.kind === 'band' ? cur.v : undefined,
    key: song.meta.key, semis: trying ? 0 : (gig?.transpose ?? mine.semis), links, song,
  } : undefined);
  drawFacts();
  drawPanes();
  drawVersions();
  drawRemarkChip();
}

// ---------- the facts strip (U56) ----------
// What the song is, as chips that act: the key with −½/+½ around it (sTranspose),
// my part, the tempo (a tap starts the click) and the duration.
let metro: { stop(): void } | null = null;
let metroBpm = 0;
function reflectMetro() {
  for (const b of document.querySelectorAll('#vSongs [data-fact=bpm]')) b.setAttribute('aria-pressed', String(!!metro));
}
function stopMetro() {
  metro?.stop(); metro = null; metroBpm = 0;
  reflectMetro();
}
function canEditData(){ return edHost.editable()&&!conflict&&!trying&&!sheetGig() }
function editData() {
  if(!canEditData()){toast(uiText('uiLiedjes.deTekstStaatNuOp'));return}
  const original=src().value,target=cur;
  const song=target?.kind==='band'&&!target.v?band.find(x=>x.id===target.id):undefined;
  const base=target?.kind==='band'?target.rev:undefined;
  metadataPanel(original,laneChoices(openParts).names,(next,a)=>{
    if(target!==cur||original!==src().value||!canEditData())return false;
    // The modal releases keyboard focus before the native undoable edit.
    const apply=()=>{if(next!==original&&target===cur&&original===src().value)applySource(next)};
    if(a)return commitBand({body:next,kind:'text',base,attribution:a}).then(r=>{
      if(!r.ok)return false;
      setTimeout(apply,0);
      // Makers are the band's too: one tap back, text and makers as they were (J11 row 9).
      const c=target!, prev:Attribution={work:song?.work??'',makers:song?.makers??''}, rev=r.doc.rev;
      bandToast(uiText('bandEdit.data'),async()=>{
        if(cur!==c||c.kind!=='band'||dirty||saving||trying||c.rev!==rev){toast(uiText('uiLiedjes.kanNietMeerHetLiedje2'),6000,'shake');return}
        const u=await commitBand({body:original,kind:'text',attribution:prev,label:uiText('copy.undone',{label:uiText('bandEdit.data')})});
        if(!u.ok){if(u.status===409&&u.current)showConflict(u.current);else toast(uiText('firstday.undoFail'),5000,'shake');return}
        if(cur===c&&src().value!==original)applySource(original);
        toast(uiText('uiLiedjes.ongedaanGemaaktAlsNieuweVersie'),4000);
      });
      return true;
    });
    queueMicrotask(apply);
    return true;
  }, song?{work:song.work??'',makers:song.makers??''}:undefined);
}
function clickTempo() {
  const assigned = (openParts ?? []).filter(p => p.state === 'assigned' && p.players.some(a => a.id === app.me?.id && !a.offer));
  return sheetTempo(sheetGig()?.bpm || parseTempo(song.meta.tempo) || 0,
    assigned.map(p => p.instrument || p.label), [...(app.me?.roles ?? []), ...(app.me?.usual ?? [])]);
}
function factClick(e: MouseEvent) {
  const c = (e.target as Element).closest<HTMLElement>('[data-fact]');
  if((e.target===$('sFacts')||e.target===$('scoreTime')||c?.dataset.fact==='duur'||c?.dataset.fact==='gegevens')&&canEditData()){editData();return}
  if (!c || !cur) return;
  if (c.dataset.fact === 'key') {
    const info = inspector(uiText('chart.key'));
    info.innerHTML = `<p>${cur.kind === 'band' ? uiText('rail.band') : uiText('uiLiedjes.liedje')}: <b>${esc(song.meta.key || '')}</b></p>
      <p>${uiText('uiLiedjes.jij')} <b>${esc(c.querySelector('b')?.textContent || '')}</b></p>
      <p class="small">${uiText('uiLiedjes.met12En1')}</p>
      ${$('sApply').hidden || bandLocked() ? '' : `<button data-apply>${esc($('sApply').textContent!)}</button>`}
      ${$('sMine').hidden ? '' : `<button data-reset>${uiText('uiLiedjes.terugNaarDeOorspronkelijkeToonsoort')}</button>`}`;
    info.onclick = e => {
      const t = e.target as HTMLElement;
      if (!t.matches('[data-apply],[data-reset]')) return;
      closeInspector(); $(t.matches('[data-apply]') ? 'sApply' : 'sMineX').click();
    };
  } else if (c.dataset.fact === 'bpm') {
    if (metro) { stopMetro(); return }
    const bpm = clickTempo();
    if (!bpm) return;
    metro = runClick(0, bpm, parseMeter(song.meta.time, song.meta.tempo), { clicks: true });
    metroBpm = bpm;
    reflectMetro();
  }
}
function drawFacts() {
  const box = $('scoreTime');
  if (!cur) { stopMetro(); box.innerHTML = ''; $('sKeyT').textContent = ''; return }
  const gig = sheetGig(), key = song.meta.key || '';
  const shown = key ? transposeKey(key, trying ? 0 : (gig?.transpose ?? mine.semis)) : '';
  const signature = signatureSvg(shown);
  $('sKeyT').innerHTML = shown ? `<button class="fchip" data-fact="key" aria-haspopup="dialog" aria-label="${uiAttribute('chart.key')} ${esc(shown)}" data-tip="${uiAttribute('uiLiedjes.vergelijkJouwToonsoortMetDie')}">${signature || ''}<b>${esc(shown)}</b></button>` : '';
  const bpm = clickTempo();
  const practiceTempo = bpm && !gig?.bpm && !parseTempo(song.meta.tempo);
  if (metro && bpm !== metroBpm) stopMetro();
  const secs = Math.round(parseClock(song.meta.duration || '') ?? 0);
  const duration=secs?`<span class="fchip" data-fact="duur" aria-label="${uiAttribute('setlist.duration')} ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}">${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}</span>`:'';
  const html = [
    bpm ? `<button class="fchip" data-fact="bpm" data-bpm="${bpm}" data-motion="${motion()}" style="--beat:${60/bpm}s" aria-pressed="${!!metro}" aria-label="${uiAttribute('uiLiedjes.metronoom')} ${bpm} bpm" data-tip="${practiceTempo ? uiText('uiLiedjes.geenTempoIngevuldOefenklikOp') : uiText('uiLiedjes.tikKlikStartStop', { bpm })}">${signature ? beatNote : icon('metro', '')} ${bpm}<span class="bpm-unit">bpm</span><span class="bpm-on">${uiText('uiLiedjes.klikAan')}</span></button>` : '',
    canEditData() ? `<button type="button" class="fchip" data-fact="gegevens" aria-label="${uiAttribute('uiLiedjes.gegevens')}" aria-haspopup="dialog" data-tip="${uiAttribute('uiLiedjes.gegevensBewerken')}">${duration||icon('info','')}</button>` : duration,
  ].join('');
  if (box.innerHTML !== html) box.innerHTML = html;
  songHead();
}

// The last take of this song (S53, proposal 9): one line under the song's buttons, for the band's
// signed-in members. Bram at home wants last rehearsal's take of this song; one tap plays it here.
let lastT: LastTake | null = null, lastFor = 0;
async function drawLastTake(id?: number) {
  if (!id || cur?.kind !== 'band' || !app.me || !full()) { lastT = null; lastFor = 0; paintLastTake(); return }
  if (lastFor !== id) { lastT = null; lastFor = id; paintLastTake() }
  const t = await lastTake(id);
  if (cur?.kind !== 'band' || cur.id !== id) return;
  lastT = t; paintLastTake();
}
function paintLastTake() {
  const b = document.getElementById('sLastTake');
  if (!b) return;
  b.hidden = !lastT;
  if (!lastT) return;
  const on = lastTakeOn(lastT), what = `${lastT.origin} ${lastT.day}`;
  b.innerHTML = `${icon(on ? 'pause' : 'play')}<span><b>${esc(uiText('uiLiedjes.laatsteTake'))}</b> · ${esc(what)}</span>`;
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', `${uiText(on ? 'uiLiedjes.laatsteTakePauze' : 'uiLiedjes.laatsteTakeSpelen')}: ${what}`);
}

// The phone shares every control below the title with the desktop.
function songHead() {
  const host = document.querySelector<HTMLElement>('#vSongs .song');
  if (!host) return;
  const version = $('sVer');
  if (!cur || !$('vSongs').classList.contains('has-song')) {
    $('sTitle').after(version); dropObjectHead(host); return;
  }
  const id = cur.kind === 'band' ? cur.id : undefined;
  const info = band.find(b => b.id === id);
  const h = objectHead(host, {
    back: '/liedjes', backLabel: tr('rail.liedjes'), title: song.title || uiText('firstday.untitled'),
    sub: $('sSub').textContent!.trim(),
    chip: info ? { label: statusName(info.status), icon: STATUS_IC[info.status], tip: uiText('uiLiedjes.statusTikOmTeVeranderen'), run: statusMenu } : undefined,
    more: pageActions, menuTitle: tr('songs.actionsTip'), scroll: $('pages'),
  });
  const chip = h.querySelector<HTMLElement>('.objchip')!;
  chip.classList.add('stat');
  if (info) chip.dataset.v = info.status; else delete chip.dataset.v;
  // Up to 1099 the head stands in for the desk title row (S97 V3), so the version chip moves with it.
  if (matchMedia(NARROW).matches) chip.before(version); else $('sTitle').after(version);
  const more = h.querySelector<HTMLElement>('.objmore')!;
  const n = document.querySelector('#sTalk:not([hidden]) .tkn')?.textContent;
  if (n) more.dataset.count = n; else delete more.dataset.count;
}

function linkPop(anchor: HTMLElement) {
  startImport(true,undefined,undefined,true,anchor.id==='dkSrc'||!app.me);
}
function linkName(u: string) {
  const h = (() => { try { return new URL(u).hostname } catch { return '' } })();
  return /spotify/.test(h) ? 'Spotify' : /(^|\.)deezer\.com$/.test(h) ? 'Deezer' : /music\.youtube/.test(h) ? 'YouTube Music' : /youtu/.test(h) ? 'YouTube' : /soundcloud/.test(h) ? 'SoundCloud' : /apple/.test(h) ? 'Apple Music' : h.replace(/^www\./, '') || uiText('talk.fmtLink');
}
const SRC_LABEL: Record<string, string> = uiTable(() => ({ section: uiText('uiLiedjes.gekozenVoorSectie'), song: 'gekozen', text: uiText('uiLiedjes.uitDeTekst2'), library: 'voorstel', none: uiText('uiLiedjes.geenGreep') }));
/** A chord without a grip: its name, and the way to make one (the chord panel opens its fret editor). */
const noGrip = (name: string) => `<div class="nog"><b>${esc(name)}</b><span class="small">${uiText('learn.noGrip')}</span><span class="small make">${icon('pencil')} ${uiText('uiLiedjes.zelfEenGreepMaken')}</span></div>`;
/** ", vereenvoudigd: zonder kwint" for a library grip that leaves tones out. */
const simpleTip = (g: Grip | null) => (g?.dropped?.length ? ` ${uiText('uiLiedjes.vereenvoudigdZonder')} ${new Intl.ListFormat(locale(), { type: 'conjunction' }).format(g.dropped)}` : '') + (g?.nobass ? ` ${uiText('uiLiedjes.zonderBasnoot')} ${g.nobass}` : '');
function drawStrip(v?: View) {
  // My view (Bekijken) shows its own chords and grips; else the band's.
  const items = v && (mineOn()||sheetGig()) && !trying ? chordStrip(v.song, v.chords) : strip();
  $('strip').innerHTML = items.length ? items.map(i => {
    const g = i.grip ? dia({ ...i.grip, n: showChord(i.sym, notation()) }, { ...look(), ghost: i.ghost }) : noGrip(showChord(i.sym, notation()));
    const orn = i.ghost?.length ? ` · versiering: ${i.ghost.map(o => ornTitle(o)).join(', ')}` : '';
    const tip = `${i.sym}: ${i.grip ? SRC_LABEL[i.source] : uiText('uiLiedjes.geenGreepGevondenTikOm')}${simpleTip(i.grip)}${orn}`;
    return `<button class="sc src-${i.source}${i.grip?.dropped ? ' simpl' : ''}" data-sym="${esc(i.sym)}" data-sec="${esc(i.section ?? '')}"${i.ghost?.length ? ` data-orn="${i.ghost.length}"` : ''} title="${esc(tip)}">${g}<span class="cap">${i.section ? esc(i.section) : i.grip?.dropped ? 'vereenvoudigd' : SRC_LABEL[i.source]}</span></button>`;
  }).join('') + (items.some(i => i.ghost?.length) ? `<span class="ornleg small" style="flex:0 0 7em;align-self:center;color:var(--sup);white-space:normal">${ORN_LEGEND}</span>` : '') : `<p class="small">${uiText('uiLiedjes.nogGeenAkkoordenInDit')}</p>`;
}

/** The "−2 · alleen voor jou ×" chip, Toepassen voor de band, the Proberen bar and the paused editor. */
function drawSelection() {
  const state = trying?.selection;
  if (!state) return;
  const btn = $<HTMLButtonElement>('tryApply');
  btn.hidden = !state.available;
  btn.textContent = uiText('musicMsg.saveSelection', { n:state.n });
  btn.disabled = state.blocked || state.editing || !!trying?.saving;
  $('tryT').textContent = state.editing ? uiText('musicMsg.finishEdit')
    : !state.n && state.available ? uiText('musicMsg.previewNone')
    : uiText(cur?.kind === 'band' ? 'musicMsg.previewBand' : 'musicMsg.previewLocal');
}

function drawMine() {
  const gig = sheetGig();
  const semis = gig ? 0 : mine.semis;
  const on = (semis !== 0 || mine.capo !== null) && !trying && !!cur;
  const key = song.meta.key || '';
  $('sMine').hidden = !on;
  $('sMineT').textContent = `${[semis ? fmtSemis(semis) : '', mine.capo !== null ? `capo ${mine.capo}` : ''].filter(Boolean).join(' · ')} ${uiText('uiLiedjes.alleenVoorJou')}`;
  $('sMine').dataset.tip = `${uiText('uiLiedjes.jeBekijktDitLiedje')} ${semis ? `${fmtSemis(semis)}${key ? ` (${key} → ${transposeKey(key, semis)})` : ''}` : uiText('uiLiedjes.metEenEigenCapo')}${uiText('uiLiedjes.alleenJijZietDitOp')}`;
  $('sApply').hidden = !on || !mine.semis || !!viewing || !!gig;
  $('sApply').textContent = tr(cur?.kind === 'band' ? 'songs.applyBand' : 'songs.applySong');
  $('tryBar').hidden = !trying;
  $('vSongs').classList.toggle('trying', !!trying);
  if (!trying?.job) $('tryPropose').hidden = true;
  if (trying?.selection) drawSelection();
  else if (trying?.job) drawJob();
  else if (trying) {
    $('tryApply').hidden = false;
    $<HTMLButtonElement>('tryApply').disabled = false;
    $('tryT').textContent = `${uiText('uiLiedjes.jeProbeert')} ${fmtSemis(trying.semis)}${key ? ` (${transposeKey(key, -trying.semis)} → ${key})` : ''}${uiText('uiLiedjes.grepenSchuivenMeeNogNiets')}`;
    $('tryApply').textContent = tr(cur?.kind === 'band' ? 'songs.tryApplyBand' : 'songs.tryApplySong');
  }
  // The editor is paused while I look at another key: typing there would edit the band's key.
  const paused = (on || !!gig) && !viewing;
  $('mineNote').hidden = !paused;
  if (gig) $('mineNote').innerHTML = `${icon('lock')} ${uiText('uiLiedjes.jeLeestDitLiedjeIn')} <button class="sm" data-m="band">${uiText('uiLiedjes.bandbladBewerken')}</button>`;
  else if (paused) $('mineNote').innerHTML = `${icon('lock')} ${esc(uiText('uiLiedjes.tekstOpSlotZolangJe', { shift: fmtSemis(mine.semis) }))} <button class="sm" data-m="reset">${uiText('uiLiedjes.terugNaarDeBand')}</button>${mine.semis ? ` <button class="sm" data-m="apply">${uiText('songs.applyBand')}</button>` : ''}`;
  // A read-only band (S38): its song reads, the gate (bandgate.ts) hides the band's edit controls.
  $('vSongs').dataset.src = cur?.kind ?? '';
  src().readOnly = !!viewing || !!trying || paused || bandLocked();
  drawFacts();
}

/** −½/+½ in the song head: my view only. Remembered in the account for a band song. */
let mineT = 0;
function viewStep(d: number) {
  if (!cur || trying) return;
  let n = mine.semis + d;
  if (Math.abs(n) >= 12) n = 0;
  setMine({ ...mine, semis: n });
}
function setMine(v: MyView, remember = true, say = true, immediate = false) {
  mine = v;
  rerender(); drawMine();
  if (!remember) return;
  if (!bandKind() || bandReadonly()) { status(cur?.kind === 'local' ? uiText('uiLiedjes.alleenOpDitApparaat') : ''); return } // read-only band: this screen only
  const id = (cur as { id: number }).id, body = { semis: v.semis, capo: v.capo };
  clearTimeout(mineT);
  const saveKey = () => {
    // One PUT at a time, in order: a quick −½ then × must not land as −½.
    minePut = minePut.then(async () => {
      const r = await api('PUT', `/api/songs/${id}/myview`, body);
      if (cur?.kind === 'band' && cur.id === id && (say || !r.ok)) status(r.ok ? uiText('uiLiedjes.alleenVoorJouBewaard') : uiText('uiLiedjes.jeWeergaveBewarenLukteNiet'), !r.ok);
    }).catch(() => {});
  };
  // Closing Toon en mix can take the player straight into a setlist.
  // Commit that choice now, before navigation cancels a pending timer.
  if (immediate) saveKey();
  else mineT = window.setTimeout(saveKey, 350);
}
let minePut: Promise<void> = Promise.resolve();
async function loadMine(id: number): Promise<MyView> {
  if (!app.me) return { semis: 0, capo: null };
  const r = await api<MyView>('GET', `/api/songs/${id}/myview`, undefined, true);
  return r.ok ? { semis: r.j.semis || 0, capo: r.j.capo ?? null } : { semis: 0, capo: null };
}

/** Toepassen voor de band…: show the transposed text in the editor, changed chords marked. */
async function tryStart() {
  if (!cur || !mine.semis || viewing || trying) return;
  if (cur.kind === 'band') {
    const semis = mine.semis, keep = mine.capo, key = song.meta.key || '';
    const warn: string[] = [];
    transposeSource(src().value, semis, warn);
    if (warn.length) toast(warn.join(' · '), 8000);
    const label = uiText('copy.transposedBy', { amount: fmtSemis(semis) });
    await jobStart({ kind: 'transpose', wat: key ? `${label} (${key} → ${transposeKey(key, semis)})` : label, label, propose: semis,
      make: transposeMake(semis),
      done: () => setMine({ semis: 0, capo: keep }, true, false), undone: () => setMine({ semis, capo: keep }) });
    return;
  }
  if (!await flush() || dirty || conflict) return;
  const before = src().value, warn: string[] = [];
  const after = transposeSource(before, mine.semis, warn);
  if (warn.length) toast(warn.join(' · '), 8000);
  const chords = sheet.chords.length ? transposeSheet(sheet.chords, parseSong(before).chords, parseSong(after).chords, mine.semis) : sheet.chords;
  trying = { semis: mine.semis, before, after, chords };
  src().value = after;
  // The trial opens the editor; Terug and Toepassen give back the panes from before.
  if (!view.edit || view.tab !== 'text') { trying.panes = { edit: view.edit, prev: view.prev, tab: view.tab }; setPanes({ edit: true, tab: 'text' }) }
  setDiff(before); rerender(); drawMine();
  $('tryApply').focus({ preventScroll: true });
}
function tryEnd() {
  if (trying?.job) { jobEnd(); return }
  if (!trying || trying.saving) return;
  trying.fill?.close();
  const panes = trying.panes;
  src().value = trying.before; trying = null;
  setDiff(null); rerender(); drawMine();
  if (panes) setPanes(panes);
}
/** Toepassen: one labelled revision with text and grips, my view back to 0, and an undo toast. */
async function tryApply() {
  const t = trying, c = cur;
  if (!t || !c) return;
  if (t.job) return jobApply();
  if (t.fill) return fillApply();
  const label = uiText('copy.transposedBy', {amount: fmtSemis(t.semis)}), beforeChords = sheet.chords;
  trying = null; setDiff(null);
  if (t.panes) setPanes(t.panes);
  src().value = t.after; dirty = true;
  const keep = mine.capo;
  if (c.kind === 'local') {
    sheet.chords = t.chords; await save();
    setMine({ semis: 0, capo: keep });
    undoToast(`${label} ${uiText('uiLiedjes.opDitApparaat')}`, () => { if (cur !== c || src().value !== t.after) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje')); return } src().value = t.before; dirty = true; sheet.chords = beforeChords; void save(); setMine({ semis: t.semis, capo: keep }) });
    return;
  }
  // Text and grips as one revision (kind transpose), atomically (docs/UX.md §4b3 (edit model), decision 3).
  const r = await commitBand({ body: t.after, chords: t.chords, kind: 'transpose', label });
  if (!r.ok) { if (r.status === 409 && r.current) showConflict(r.current); else toast(uiText('uiLiedjes.opslaanLukteNietOffline'), 5000, 'shake'); drawMine(); return }
  // Saved for the band: my view is in the song now, so it goes back to 0 even
  // when typing went on meanwhile (that is saved on top as usual).
  if (cur !== c) return;
  setMine({ semis: 0, capo: keep }, true, false); // the band change is the news here
  status(uiText('setlist.saved'));
  undoToast(`${label} ${uiText('uiOpnames.voorDeBand')}`, async () => {
    if (cur !== c || dirty || src().value !== t.after) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje2'), 6000, 'shake'); return }
    src().value = t.before;
    const u = await commitBand({ body: t.before, chords: beforeChords, kind: 'transpose', label: uiText('copy.undone', {label}) });
    if (!u.ok) { src().value = t.after; if (u.status === 409 && u.current) showConflict(u.current); else toast(uiText('firstday.undoFail'), 5000, 'shake'); return }
    if (cur !== c) return;
    setMine({ semis: t.semis, capo: keep });
    toast(uiText('uiLiedjes.ongedaanGemaaktAlsNieuweVersie'), 4000);
  });
}

// ---------- Aanvullen (docs/AANVULLEN.md §5.2) ----------
/**
 * Open the proposal for the whole song, or the part in `scope`: the editor
 * shows the review (aanvullen.ts), the sheet the song as it would be saved.
 * Nothing is saved until Selectie opslaan (the Proberen bar); Terug or Esc
 * leaves it. A selection of lines in the editor is offered as a part.
 */
async function fillStart(scope: FillScope = {}, sources?: FillSources, tool?: ToolRun, focus?: FillCard | 'both') {
  if (!cur || trying) return;
  if (viewing || sheetGig() || !edHost.editable()) { toast(uiText('uiLiedjes.aanvullenWerktOpDeTekst'), 6000); return }
  if (!await flush() || dirty || conflict) return;
  if (trying || !cur) return;
  const t = src(), before = t.value;
  const selection = selectedRows();
  const trial: NonNullable<typeof trying> = { semis: 0, before, after: before, chords: sheet.chords };
  trying = trial;
  if (!view.edit || view.tab !== 'text') { trial.panes = { edit: view.edit, prev: view.prev, tab: view.tab }; setPanes({ edit: true, tab: 'text' }) }
  closeEditorPop();
  trial.fill = openFill($('textPane'), before, {
    scope, selection, sources, ...(cur.kind === 'band' ? { song: cur.id } : {}), ...(tool ? { tool } : {}),
    rowTap: row => tools?.tap(row) ?? false,
    ...(focus ? { focus } : {}),
    // The whole importer stays one tap away from the words' card (a file, audio, the full text).
    importer: () => { const t = trying; if (t?.fill) tryEnd(); if (!trying) startImport(true) },
    toSources: () => { const t = trying; if (t?.fill) tryEnd(); if (!trying) bronnenPanel('luisteren', () => void fillStart()) },
    selectionState: (n, editing, blocked, available) => {
      if (trying !== trial) return;
      trial.selection = { n, editing, blocked, available };
      drawSelection();
    },
    show: next => { if (trying !== trial) return; trial.after = next; src().value = next; rerender() },
  });
  rerender(); drawMine();
  // A hand-off lands on its card's search; otherwise on the first change.
  const card = tool?.repair?.kind ?? focus;
  const land = card ? $('fillPane')?.querySelector<HTMLElement>(card === 'both' ? '[data-card]' : `[data-card="${card}"]`) : null;
  if (land) { land.scrollIntoView({ block: 'nearest' }); land.querySelector<HTMLElement>('form[data-find] button,button')?.focus({ preventScroll: true }) }
  else $('fillPane')?.querySelector<HTMLElement>('[data-take],[data-nav],#fScope')?.focus({ preventScroll: true });
}
// ---------- Gereedschap (docs/AANVULLEN.md §5.3) ----------
let tools: ToolsCtl | null = null;
/**
 * A tool on a spot of the band's text: `row` (or the rows [row, end)) of the
 * base text. Its changes join an open proposal, or open the review for that
 * spot alone, where Overnemen saves them at once. Uitlijnen opens the line
 * view instead.
 */
function toolApply(tool: ToolId, row: number, end: number | undefined, o: ToolOptions) {
  if (!cur || !tools) return;
  if (trying && !trying.fill) { tools.say(uiText('uiLiedjes.rondEerstHetTransponerenAf')); return }
  if (!trying && (viewing || sheetGig() || !edHost.editable())) { tools.say(uiText('uiLiedjes.gereedschapWerktOpDeTekst')); return }
  const base = trying?.fill ? trying.before : src().value;
  const spot = spotAt(base, row, end);
  if (!spot) { tools.say(uiText('uiLiedjes.tikEenRegelMetAkkoorden')); return }
  if (tool === 'align') {
    if (trying) { tools.say(uiText('uiLiedjes.uitlijnenKanWeerNaOvernemen')); return }
    const r = alignRow(base, spot);
    if ('note' in r) tools.say(r.note); else openAlign(edHost, r.row);
    return;
  }
  if (tool === 'revoice' || tool === 'words') {
    if (spot.kind === 'tab') { tools.say(uiText('uiLiedjes.tikEenZangregelAkkoordregelOf')); return }
    const run: ToolRun = { title: `${TOOL_NAME[tool]} · ${spotName(spot)}`, changes: [], repair: { spot, kind: tool === 'revoice' ? 'chords' : 'lyrics' } };
    if (trying?.fill) trying.fill.tool(run); else void fillStart(spot.scope, undefined, run);
    return;
  }
  const r = runTool(base, spot, tool, o);
  // A staff that does not divide evenly: on to the tab editor, where its measures are set by hand.
  if (r.tabEditor !== undefined && !trying) { tools.say(r.note ?? ''); editTabAt(r.tabEditor); return }
  if (!r.changes.length) { tools.say(r.note ?? uiText('uiLiedjes.hierValtNietsTeDoen')); return }
  const run: ToolRun = { title: `${TOOL_NAME[tool]} · ${spotName(spot)}`, changes: r.changes };
  if (trying?.fill) trying.fill.tool(run); else void fillStart({}, undefined, run);
}
/** Selectie opslaan: the taken changes as one labelled revision, with one undo. A stale base keeps the proposal. */
async function fillApply() {
  const t = trying, c = cur;
  if (!t?.fill || !c || t.saving || t.selection?.blocked || t.selection?.editing) return;
  const label = t.fill.label(), after = t.fill.text();
  if (after === t.before) { toast(uiText('uiLiedjes.nietsOvergenomenTikOvernemenBij'), 5000); return }
  const done = () => { t.fill?.close(); if (trying === t) trying = null; if (t.panes) setPanes(t.panes); rerender(); drawMine() };
  if (c.kind === 'local') {
    done(); src().value = after; dirty = true; await save();
    undoToast(`${label} ${uiText('uiLiedjes.opDitApparaat')}`, () => { if (cur !== c || src().value !== after) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje')); return } src().value = t.before; dirty = true; void save(); rerender() });
    return;
  }
  // Offline (J11 Q2): the proposal becomes a kept trial, asked again online.
  const later = async () => { done(); src().value = t.before; if (await jobStart({ kind: 'text', wat: label, label, make: (_, chords) => ({ after, chords }) })) jobKeep() };
  if (netDown()) { await later(); return }
  t.saving = true;
  drawSelection();
  const pane = $('fillPane');
  pane.inert = true;
  const r = await commitBand({ body: after, kind: 'text', label }).finally(() => {
    t.saving = false;
    pane.inert = false;
    if (trying === t) drawSelection();
  });
  if (trying !== t) return;
  if (!r.ok) {
    if (r.status === 409 && r.current) { const current = r.current; t.fill.stale(() => fillRetry(current)) }
    else if (r.status === 0 || r.status >= 502) await later();
    else toast(uiText('uiLiedjes.opslaanLukteNietOfflineHet'), 5000, 'shake');
    return;
  }
  done();
  if (cur !== c) return;
  status(uiText('setlist.saved'));
  mascot('nod');
  undoToast(tr('bandEdit.forBand', { what: label }), async () => {
    if (cur !== c || dirty || src().value !== after) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje2'), 6000, 'shake'); return }
    src().value = t.before;
    const u = await commitBand({ body: t.before, kind: 'text', label: uiText('copy.undone', {label}) });
    if (!u.ok) { src().value = after; if (u.status === 409 && u.current) showConflict(u.current); else toast(uiText('firstday.undoFail'), 5000, 'shake'); return }
    toast(uiText('uiLiedjes.ongedaanGemaaktAlsNieuweVersie'), 4000);
  });
}
/** Someone saved meanwhile: load their version and make the proposal again on it. */
function fillRetry(current: Doc) {
  const t = trying;
  if (!t?.fill || cur?.kind !== 'band') return;
  const scope = t.fill.scope(), sources = t.fill.sources(), panes = t.panes, oneSpot = t.fill.isTool();
  sheet = current.sheet ?? { id: null, rev: 0, chords: [] };
  cur.rev = current.rev; savedAt=current.updated_at;
  setText(current.body); savedChip();
  if (panes) setPanes(panes);
  // A source row can name a different line after another member's edit.
  if (oneSpot) { toast(uiText('uiLiedjes.nieuwsteVersieGeladenKiesOpnieuw'), 5000); return }
  void fillStart(scope, sources);
}

// ---------- Proberen for every band transformation (J11) ----------
// Akkoorden in de tekst, Greep X in alle secties, Grepen terugzetten, Grepen van
// een collectie and a band transpose: the result shows on this device only (the
// editor read-only, the sheet with the amber edge, changed lines marked), nothing
// is saved, drafted or sent until Toepassen voor de band. A stale base never
// overwrites (AGENTS.md rule 4): the bar says who changed the song and offers the
// change again on their version. Offline, Toepassen keeps the trial on this device
// (akkoord.songs.try.{band}.{owner}.{id}) and asks again once online.
function storedTrial(id: number) { return readTrial(load<unknown>(LS_TRY() + id, null)) }
/** Start a trial of `make` on the open band song. */
async function jobStart(o: Omit<TryJob, 'base' | 'chordsBefore'> & { make: NonNullable<TryJob['make']> }) {
  if (!cur || cur.kind !== 'band' || trying || viewing || sheetGig()) return false;
  if (!await flush() || dirty || conflict || trying || cur?.kind !== 'band') return false;
  const before = src().value, chordsBefore = sheet.chords;
  const made = o.make(before, chordsBefore);
  if (!made) return false;
  if (made.after === before && sameGrips(made.chords, chordsBefore)) { toast(tr('try.nothing'), 4000); return false }
  const job: TryJob = { ...o, base: cur.rev, chordsBefore };
  trying = { semis: o.kind === 'transpose' ? o.propose ?? 0 : 0, before, after: made.after, chords: made.chords, job };
  jobShow(made.after !== before);
  $('tryApply').focus({ preventScroll: true });
  return true;
}
/** The trial on screen: the text in the editor (opened when the text changes), the grips on the sheet. */
function jobShow(textChanged: boolean) {
  const t = trying;
  if (!t?.job) return;
  src().value = t.after;
  sheet = { ...sheet, chords: t.chords };
  if (textChanged && (!view.edit || view.tab !== 'text') && !t.panes) { t.panes = { edit: view.edit, prev: view.prev, tab: view.tab }; setPanes({ edit: true, tab: 'text' }) }
  closeInspector();
  setDiff(textChanged ? t.before : null); rerender(); drawMine(); chordRedraw?.(); drawMatrix();
}
/** The bar of a job: Proberen: wat · n wijzigingen, and what Toepassen does now. */
function drawJob() {
  const t = trying, job = t?.job;
  if (!t || !job) return;
  const n = trialChanges({ before: t.before, after: t.after, chordsBefore: job.chordsBefore, chordsAfter: t.chords });
  const st = barState({ stored: !!job.stored, offline: netDown(), stale: !!job.stale });
  const changes = `<span class="tryN">${esc(tn('try.changes', n))}</span>`;
  const what = `<b>${esc(tr('sheetUI.try'))}</b><span class="tryWat">: ${esc(job.wat)}</span> · ${changes}`;
  $('tryT').innerHTML = st === 'stale' ? esc(tr('try.stale', { name: job.stale!.name }))
    : st === 'queued' ? esc(tr('try.queued', { what: job.wat }))
    : st === 'ask' ? `<b>${esc(tr('try.ask'))}</b> <span class="tryWat">${esc(job.wat)} · </span>${changes}`
    : what;
  const btn = $<HTMLButtonElement>('tryApply');
  btn.hidden = st === 'stale' && !job.make;
  btn.disabled = !!t.saving || st === 'queued';
  // The retry reads the same everywhere, on a phone too (it wraps): Opnieuw proberen op de nieuwe versie.
  btn.classList.toggle('tryRetry', st === 'stale');
  if (st === 'stale') btn.textContent = tr('setlist.tryRetry');
  else btn.textContent = st === 'offline' || st === 'queued' ? tr('try.applyOffline') : tr('songs.tryApplyBand');
  $('tryBar').dataset.state = st;
  const p = $('tryPropose');
  // A guest (invaller or coach, S66) proposes the tried key only, so a trial with a real step.
  p.hidden = job.propose === undefined || !canProposeKey() || (!canPropose() && !job.propose) || st !== 'try';
}
/** Toepassen voor de band (or, after a stale base, the change again on the newer song). */
async function jobApply() {
  const t = trying, c = cur, job = t?.job;
  if (!t || !job || c?.kind !== 'band' || t.saving) return;
  if (job.stale) { jobRetry(); return }
  if (netDown()) { jobKeep(); return }
  t.saving = true; drawJob();
  const grips = job.kind !== 'text' || !sameGrips(t.chords, job.chordsBefore);
  const r = await commitBand({ body: t.after, ...(grips ? { chords: t.chords } : {}), kind: job.kind, label: job.label, base: job.base });
  t.saving = false;
  if (trying !== t || cur !== c) return;
  if (!r.ok) {
    if (r.status === 409 && r.current) { job.stale = { name: r.current.updated_by || uiText('uiLiedjes.eenBandlid'), current: r.current }; drawJob(); mascot('shake'); return }
    if (offlineStatus(r.status)) { jobKeep(); return }
    drawJob(); toast(uiText('uiLiedjes.opslaanLukteNietOffline'), 5000, 'shake'); return;
  }
  removeStored(LS_TRY() + docId(c));
  const before = t.before, beforeChords = job.chordsBefore, after = r.doc.body, rev = r.doc.rev;
  jobClose();
  job.done?.();
  status(uiText('setlist.saved')); mascot('nod');
  undoToast(tr('bandEdit.forBand', { what: job.label }), async () => {
    if (cur !== c || dirty || trying || c.rev !== rev || src().value !== after) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje2'), 6000, 'shake'); return }
    src().value = before;
    const u = await commitBand({ body: before, chords: beforeChords, kind: job.kind, label: uiText('copy.undone', { label: job.label }) });
    if (!u.ok) { if (cur === c) src().value = after; if (u.status === 409 && u.current) showConflict(u.current); else toast(uiText('firstday.undoFail'), 5000, 'shake'); return }
    job.undone?.();
    toast(uiText('uiLiedjes.ongedaanGemaaktAlsNieuweVersie'), 4000);
  });
}
/** Offline: the trial waits on this device with its base; online again, the bar asks once more. */
function jobKeep() {
  const t = trying, c = cur, job = t?.job;
  if (!t || !job || c?.kind !== 'band') return;
  const kept: StoredTrial = { v: 1, doc: docId(c), base: job.base, kind: job.kind, wat: job.wat, label: job.label, before: t.before, after: t.after, chordsBefore: job.chordsBefore, chordsAfter: t.chords, ...(job.kind === 'transpose' ? { semis: job.propose } : {}), t: Date.now() };
  if (!store(LS_TRY() + kept.doc, kept)) { toast(uiText('uiLiedjes.lokaleOpslagVolKopieerJe'), 5000, 'shake'); return }
  job.stored = true;
  drawJob();
  toast(tr('try.kept'), 6000, 'nod');
}
/** Terug: the band's song as it was; a kept trial is dropped. */
function jobEnd() {
  const t = trying, job = t?.job;
  if (!t || !job || t.saving) return;
  if (job.stored && cur?.kind === 'band') removeStored(LS_TRY() + docId(cur));
  const stale = job.stale?.current;
  src().value = t.before; sheet = { ...sheet, chords: job.chordsBefore };
  jobClose();
  if (stale) adoptDoc(stale);
}
function jobClose() {
  const t = trying;
  if (!t) return;
  trying = null;
  delete $('tryBar').dataset.state;
  setDiff(null);
  if (t.panes) setPanes(t.panes);
  rerender(); drawMine(); chordRedraw?.(); drawMatrix();
}
/** Load a newer band version into the open song (nothing of mine is unsaved here). */
function adoptDoc(d: Doc) {
  if (cur?.kind !== 'band') return;
  sheet = d.sheet ? { id: d.sheet.id, rev: d.sheet.rev, chords: d.sheet.chords } : { id: null, rev: 0, chords: [] };
  cur.rev = d.rev; savedAt = d.updated_at; setText(d.body); savedChip();
  const i = cur.v ? -1 : band.findIndex(x => x.id === d.id); if (i >= 0) band[i] = d;
  drawList(); drawHead(); chordRedraw?.();
}
/** Opnieuw proberen: their version loaded, the same change made on it, the bar up again. */
function jobRetry() {
  const t = trying, job = t?.job;
  if (!t || !job?.stale || !job.make || cur?.kind !== 'band') return;
  const current = job.stale.current, make = job.make, panes = t.panes;
  if (job.stored) removeStored(LS_TRY() + docId(cur));
  // Their version: loaded now, or (a trial read back) already on screen under the trial.
  trying = null; setDiff(null);
  if (current) adoptDoc(current); else sheet = { ...sheet, chords: job.chordsBefore };
  const body = saved, made = make(body, sheet.chords);
  if (!made || (made.after === body && sameGrips(made.chords, sheet.chords))) { src().value = body; if (panes) setPanes(panes); rerender(); drawMine(); toast(tr('try.nothing'), 4000); return }
  trying = { semis: t.semis, before: body, after: made.after, chords: made.chords, panes, job: { ...job, stale: undefined, stored: false, base: cur.rev, chordsBefore: sheet.chords } };
  jobShow(made.after !== body);
  $('tryApply').focus({ preventScroll: true });
}
/** A trial kept on this device for the song that just opened: back on screen, asked again. */
function jobReopen() {
  const c = cur;
  if (c?.kind !== 'band' || trying || viewing) return;
  const k = storedTrial(docId(c));
  if (!k) return;
  // Saved by someone since it was tried: the song on screen is theirs, the trial only goes back.
  const name = band.find(x => x.id === c.id)?.updated_by || uiText('uiLiedjes.eenBandlid');
  const make = k.kind === 'transpose' && k.semis ? transposeMake(k.semis) : undefined;
  trying = { semis: k.semis ?? 0, before: saved, after: k.after, chords: k.chordsAfter, job: {
    kind: k.kind, wat: k.wat, label: k.label, base: k.base, chordsBefore: sheet.chords, stored: true, make,
    ...(k.base !== c.rev ? { stale: { name } } : {}),
    ...(k.kind === 'transpose' ? { propose: k.semis, done: () => setMine({ semis: 0, capo: mine.capo }, true, false), undone: () => setMine({ semis: k.semis ?? 0, capo: mine.capo }) } : {}),
  } };
  jobShow(k.after !== saved);
}
/** Online again: the open song's kept trial asks (or says who changed the song meanwhile); others say so with a way to them. */
async function jobsOnline() {
  const t = trying, c = cur;
  if (t?.job?.stored && c?.kind === 'band') {
    // One look at the band's song: it settles whether the network is back and whether the base still holds.
    const r = await api<Doc>('GET', `/api/songs/${docId(c)}`, undefined, true);
    if (trying !== t || cur !== c || !t.job) return;
    if (r.ok && r.status === 200 && r.j.rev !== t.job.base && !t.job.stale) t.job.stale = { name: r.j.updated_by || uiText('uiLiedjes.eenBandlid'), current: r.j };
    drawJob();
  }
  if (netDown() || !app.me || !bandSlug()) return;
  const prefix = LS_TRY();
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(prefix)) continue;
    const id = +k.slice(prefix.length), t = storedTrial(id);
    if (!t || (cur?.kind === 'band' && docId(cur) === id)) continue;
    const title = band.find(x => x.id === id)?.title || uiText('setlist.song');
    actToast(tr('try.askOther', { what: t.wat, title }), [{ label: tr('try.open'), icon: 'right', run: () => nav(`/liedjes/${id}`) }], 12000);
    return;
  }
}
/** A band transpose as a trial: text and grips moved by `semis`. */
const transposeMake = (semis: number) => (body: string, chords: Grip[]) => {
  const after = transposeSource(body, semis, []);
  return { after, chords: chords.length ? transposeSheet(chords, parseSong(body).chords, parseSong(after).chords, semis) : chords };
};
/** A grip change of many places at once tried first (J11 rows 21, 23, 24). */
function gripTrial(wat: string, label: string, change: (chords: Grip[]) => Grip[]) {
  if (cur?.kind !== 'band') { void saveSheet(change, label); return }
  void jobStart({ kind: 'grips', wat, label, make: (body, chords) => ({ after: body, chords: change(chords) }) });
}
/** A text transformation tried first (J11 row 16: chords into the text). */
function textTrial(wat: string, label: string, change: (body: string) => string) {
  return jobStart({ kind: 'text', wat, label, make: (body, chords) => ({ after: change(body), chords }) });
}

// ---------- list ----------
// The rows' quiet line (U56): status as icon and word, how often and when the
// band last played it, its takes and my own leerlijst tick. Takes and the
// leerlijst load once per list refresh; the played log through played.ts.
let rowExtra: { takes: Map<number, number>; learn: Map<number, boolean> } | null = null;
async function loadRowExtra() {
  const [takes, l] = await Promise.all([songTakeCounts(), api<{ items?: { song: number; done: boolean }[] }>('GET', '/api/leerlijst', undefined, true)]);
  rowExtra = { takes, learn: new Map((l.ok ? l.j?.items ?? [] : []).map(i => [i.song, i.done])) };
  drawMeta();
}
/** Late data (played log, takes, leerlijst) updates the rows' quiet lines in place, so a row's menu stays open. */
function drawMeta() {
  const played = app.me && full() ? playedSummary(drawMeta) : null;
  for (const m of $('sList').querySelectorAll<HTMLElement>('button[data-k^="b"] .sl-meta')) {
    const id = +m.parentElement!.dataset.k!.slice(1), st = band.find(b => b.id === id)?.status;
    if (!st) continue;
    const html = rowMeta(id, st, played, m.parentElement!.querySelector('b')?.firstChild?.textContent ?? '');
    if (m.outerHTML !== html) m.outerHTML = html;
  }
}
/** Labels and filters (E87): the labels dialog and Labels beheren read and update the list's songs. */
const tagCtx = { songs: () => band, changed: () => drawList() };
const tagsFor = (id: number) => openSongTags(id, tagCtx);
const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(d.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) });
function rowMeta(id: number, st: string, played: ReturnType<typeof playedSummary>, title: string) {
  const p = played?.get(id), takes = rowExtra?.takes.get(id) ?? 0, learn = rowExtra?.learn.get(id), tags = band.find(b => b.id === id)?.tags ?? [];
  const rhythm = played ? rhythmSvg(playedRhythm(id), title) : '';
  const day = p ? shortDay(p.last) : '';
  const from = band.find(b => b.id === id)?.status_from, man = isManual(from);
  // The next confirmed date whose set has the song (S53): Jules the night before, "is it on Saturday".
  const nx = from?.next, nxDay = nx ? new Date(nx.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\.$/, '') : '';
  const next = nx ? `<span class="sl-next" data-tip="${esc(uiText('uiLiedjes.volgendeDatum', { date: nxDay }))}">${icon('calendar', '')}${esc([EVENT_KIND[nx.kind] ?? EVENT_KIND.anders, nxDay].join(' '))}</span>` : '';
  return `<span class="sl-meta"><span class="stw" data-tour="status" data-st="${esc(st)}"${man ? ' data-manual="1"' : ''} data-tip="${tr('songs.status')}${man ? ' (' + esc(tr('songStatus.manualMark')) + ')' : ''}">${icon(STATUS_IC[st] ?? 'info', '')}${esc(statusName(st))}${man ? `<span class="stman" aria-label="${esc(tr('songStatus.manualMark'))}">${icon('pencil', '')}</span>` : ''}</span>${next}${
    rhythm ? `<span class="sl-played${p?.stale ? ' stale' : ''}">${rhythm}${p ? `<span title="${esc(tn('songs.playedOn', p.n, { day }))}">${esc(p.stale ? tr('songs.playedLong') : tr('songs.lastPlayed', { day }))}</span>` : ''}</span>` : ''}${
    takes ? `<span class="sl-takes" data-takes data-tip="${uiAttribute('uiLiedjes.luisterenDeTakesVanDe')}">${icon('wave', '')}${tn('songs.takes', takes)}</span>` : ''}${
    learn !== undefined ? `<span class="sl-learn${learn ? ' done' : ''}">${icon(learn ? 'check' : 'list', '')}${tr(learn ? 'songs.learnDone' : 'songs.learnTodo')}</span>` : ''}${
    isReserve(id) ? `<span class="sl-reserve" data-tip="${uiAttribute('reserve.markTip')}">${icon('list', '')}${tr('reserve.title')}</span>` : ''}${
    tags.length ? `<span class="sl-tags">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</span>` : ''}</span>`;
}
/** Achter de hand (M44, A2 BC-9): the band's reserve list as a Liedjes filter, shown once the band keeps one. */
const RESERVE_FILTER = 'reserve';
function reserveChip(filter: string) {
  const n = reserveMarks()?.length ?? 0;
  if (!n && filter !== RESERVE_FILTER) return '';
  return `<button class="sm${filter === RESERVE_FILTER ? ' on' : ''}" data-f="${RESERVE_FILTER}" data-tip="${uiAttribute('reserve.filterTip')}">${icon('list', '')}${tr('reserve.title')} <span class="small">${n}</span></button>`;
}
function drawList() {
  const raw=$<HTMLInputElement>('sFind').value.trim(), q=raw.toLowerCase();
  const cover=coverQuery(raw);
  const match = (t: string) => !q || t.toLowerCase().includes(q);
  const played = app.me && full() ? playedSummary(drawMeta) : null;
  const item = (key: string, title: string, sub: string, on: boolean, st = '', sample = false, versions = 0) =>
    `<li><button data-k="${key}" class="${on ? 'cur' : ''}"><b>${esc(title || tr('songs.untitled'))}${sample ? samplePill() : ''}${versions > 1 ? `<span class="vercount" title="${tn('songs.versionsOf', versions)}">${tn('songs.versions', versions)}</span>` : ''}</b><span class="small">${esc(sub)}</span>${st ? rowMeta(+key.slice(1), st, played, title) : ''}</button>${key.startsWith('b') ? `<button class="songMenu" data-song-menu="${key.slice(1)}" aria-haspopup="menu" aria-label="${tr('songs.actionsFor', { title: esc(title) })}">${icon('dots')}</button>` : ''}</li>`;
  let h = '';
  if (app.me) {
    // Niet meer is a status filter like the others (K38: the old archive of Overleg), shown once a song has it.
    // Alle leaves those songs out unless you search for one ("speelden we dat vroeger niet?").
    const retired = band.filter(b => b.status === 'nietmeer').length;
    // The status choice is the segmented filter (Pick a view); the Filters opener closes its frame, outside the group.
    $('sFilter').innerHTML = `<span class="seg sfstatus"><span class="sfgroup" role="group" aria-label="${esc(tr('songs.status'))}">` + [['', tr('songs.all')], ...STATUSES.filter(([k]) => k !== 'nietmeer' || retired || view.filter === k).map(([k]) => [k, statusName(k)])].map(([k, l]) => `<button class="sm${view.filter === k ? ' on' : ''}" data-f="${k}" aria-pressed="${view.filter === k}">${k ? `${icon(STATUS_IC[k], '')}` : ''}${l}${k ? ` <span class="small">${band.filter(b => b.status === k).length}</span>` : ''}</button>`).join('') + reserveChip(view.filter) + staleChip(view.filter) + bareChip(view.filter) + '</span>' + filterButton() + '</span>';
    // E87: the panel's filters narrow every list below (status, Lang niet gespeeld, Zonder bronnen, search).
    const inPlayAll = band.filter(inPlay), playing = inPlayAll.filter(passes);
    const stale = staleList(view.filter, playing.filter(s => match(s.title + ' ' + s.artist)), drawList);
    const bare = bareList(view.filter, playing.filter(s => match(s.title + ' ' + s.artist)), drawList);
    const matches=(s:Info)=>match(s.title+' '+s.artist)||labelHit(s.tags,q)||!!cover&&s.artist?.toLowerCase()===cover.artist.toLowerCase()&&s.title.toLowerCase()===cover.title.toLowerCase();
    const reserved = view.filter === RESERVE_FILTER ? playing.filter(s => isReserve(s.id) && matches(s)) : null;
    const bs = stale?.map(x => x.song) ?? bare ?? reserved ?? band.filter(s => passes(s) && matches(s) && (view.filter ? s.status === view.filter : q || inPlay(s)))
      .sort((a, b) => (a.title || '').localeCompare(b.title || '', locale()));
    if (!q && !view.filter) h += dupeHint();
    if (bare && full()) h += bareBar(bs.length);
    h += `<ul>` + (bs.map((s, i) => item('b' + s.id, s.title, [s.artist, s.key, s.tempo ? `${s.tempo} bpm` : '', stale?.[i].sub].filter(Boolean).join(' · '), cur?.kind === 'band' && cur.id === s.id, s.status, s.sample, s.versions ?? 0)).join('') ||
      (anyFilter() && band.length && !(bare && bareLoading()) ? emptyFiltered() : '') ||
      (bare && bareLoading() ? `<li class="small pad">${tr('songs.checking')}</li>` : band.length ? `<li class="small pad">${tr('songs.nothingFound')}</li>` : `<li class="emptyl"><akkoord-mascot follow></akkoord-mascot><span>${tr('songs.emptyFirst')}</span><span class="row"><button class="sm" data-empty="import" data-tip="${tr('songs.importTip')}">${icon('upload')} ${tr('songs.addPaste')}</button>${may('beheer') ? `<button class="sm" data-smp="add" data-tip="${tr('songs.samplesAddTip')}">${icon('plus')} ${tr('songs.samplesAdd')}</button>` : ''}</span></li>`)) + '</ul>';
    // A list filter never sends a query. Only an explicit artist and title
    // and a second action authorise lookup. Don't offer duplicates hidden by a filter.
    if(q&&!bs.length&&(!view.filter||!band.some(matches))&&full()&&app.me.band_status?.state!=='readonly'&&!local.some(s=>match(s.body.slice(0,200)))){
      h+=cover
        ? `<div class="coverFind"><b>${esc(cover.title)}</b><span>${esc(cover.artist)}</span>
            <button type="button" class="pri" data-find-cover>${icon('search')} ${tr('cover.search')}</button>
            <span class="small">${tr('cover.notice')}</span></div>`
        : `<p class="small pad">${tr('cover.pair')}</p>`;
    }
    // Samples: one click takes them all out again (lid only, like adding).
    // An empty band: no search or status filters over nothing; the empty state names the first step.
    $('sFilter').hidden = !band.length;
    drawFilters(inPlayAll, bs.length);
    $('sFind').hidden = !band.length && !local.length;
    if (band.some(s => s.sample) && may('beheer')) h += `<p class="small smp-row">${samplePill()} ${tr('songs.samplesNote')} <button class="sm" data-smp="remove" data-tip="${tr('songs.samplesRemoveTip')}">${tr('songs.samplesRemove')}</button></p>`;
  } else { $('sFilter').innerHTML = ''; $('sFind').hidden = false }
  const ls = local.filter(s => match(s.body.slice(0, 200)));
  if (ls.length || !app.me) {
    h += `<h3>${tr('songs.onDevice')}</h3><ul>` + (ls.map(s => {
      const p = parseSong(s.body);
      return item('l' + s.lid, p.title, p.artist, cur?.kind === 'local' && cur.lid === s.lid);
    }).join('') || `<li class="small pad">${tr('songs.none')}</li>`) + '</ul>';
  }
  $('sList').innerHTML = h;
  talkDots($('sList'));
}

async function refreshList() {
  if (!app.me || !full()) { band = []; drawList(); return } // aanhang never asks for songs (the server would refuse)
  // The library is every song, Niet meer included (the pickers ask /api/songs, which leaves it out).
  const r = await api<Info[]>('GET', '/api/songs?all=1');
  if (r.ok) { band = r.j; drawList(); drawHead(); void loadRowExtra() }
}

// ---------- open / save ----------
function sheetForEdit(before: string, after: string) {
  if (!sheet.id || !sheet.chords.some(g => g.s)) return;
  const chords = renamedPicks(parseSong(before), parseSong(after), sheet.chords);
  if (chords !== sheet.chords) return { id: sheet.id, rev: sheet.rev, chords };
}
function checkpoint() {
  if (trying) return true;
  if (cur?.kind === 'local' && dirty && !viewing) {
    const c = cur, doc = local.find(s => s.lid === c.lid);
    if (!doc) return false;
    doc.body = src().value; doc.t = Date.now();
    doc.grips = renamedPicks(parseSong(saved), parseSong(doc.body), sheet.chords);
    return saveLocal();
  }
  if (cur?.kind !== 'band' || !app.me || viewing) return true;
  const key = LS_DRAFT() + docId(cur);
  if (!dirty && !saving) {
    const draft = load<Draft | null>(key, null);
    if (draft?.base === cur.rev && draft.client === clientId) removeStored(key);
    return true;
  }
  return store(key, { client: clientId, body: src().value, base: cur.rev, t: Date.now(), sheet: sheetForEdit(saved,src().value) } satisfies Draft);
}
async function flush() {
  if (saving) await saving;
  if (dirty && !conflict) await save();
  if (dirty && !checkpoint()) { toast(uiText('uiLiedjes.opslaanMisluktHoudDitLiedje'), 8000, 'shake'); return false }
  return true;
}
/** A band song while the band is read-only (S38): its text reads, nothing types. */
const bandLocked = () => cur?.kind === 'band' && bandReadonly();
function setText(t: string) { revealedParts.clear(); src().value = t; saved = t; dirty = false; viewing = null; if (trying) { trying.fill?.close(); trying = null; setDiff(null) } $('histNote').hidden = true; src().readOnly = bandLocked(); rerender(); caretBack() }
// Akkoord/Regel aanpassen (P58 B12) opened the editor at a line. A load that lands after it (a slow
// GET of the song, a live reload) replaces the text and would put the caret at the top: the target
// line is kept until the person types or moves the caret themselves, and put back after each load
// (found again by its text when lines moved).
let caretGoal: { key: string; row: number; col: number; line: string; until: number } | null = null;
const docKey = () => !cur ? '' : cur.kind === 'band' ? `b${cur.id}:${cur.v ?? ''}` : `l${cur.lid}`;
function caretGo(row: number, col: number) {
  caretGoal = { key: docKey(), row, col, line: src().value.split('\n')[row] ?? '', until: performance.now() + 30_000 };
  caretAt(row, col);
}
/** After a load: back to the target line, or the top as before. */
function caretBack(): boolean {
  const g = caretGoal;
  if (!g || g.key !== docKey() || performance.now() > g.until) { caretGoal = null; return false }
  const lines = src().value.split('\n');
  let row = Math.min(g.row, lines.length - 1);
  if (lines[row] !== g.line) for (let d = 1; d < lines.length; d++) {
    if (lines[g.row - d] === g.line) { row = g.row - d; break }
    if (lines[g.row + d] === g.line) { row = g.row + d; break }
  }
  caretAt(Math.max(0, row), g.col);
  return true;
}
const caretHome = () => { if (!caretBack()) src().setSelectionRange(0, 0) };
function showSong(on: boolean) {
  const followup=document.getElementById('coverNext');
  if(followup&&(!on||followup.dataset.key!==docKey()))followup.remove();
  const view = $('vSongs');
  if (on) view.dataset.sheetKey = songKeyOpen() + ':' + (cur?.kind === 'band' ? cur.v ?? 0 : '');
  if (!on && view.matches('.active.has-song')) leaveSheet();
  view.classList.toggle('has-song', on);
  if (on) restoreSheet();
  songHead();
}

// The sheet stays on screen beside the library until the new chart,
// personal settings and versions arrive together. Before the first song
// is bound its menu would be empty. Later it still targets the old song
// and its inspector would close as the load commits.
// Keep the library usable, including choosing a different song meanwhile.
function switchingSheet(busy: boolean) {
  const panel = document.querySelector<HTMLElement>('#vSongs .song');
  if (!panel) return;
  panel.inert = busy;
  if (busy) panel.setAttribute('aria-busy', 'true');
  else panel.removeAttribute('aria-busy');
}

export async function openBand(id: number, push = true, v?: number, following?:()=>boolean) {
  const seq = ++opening;
  switchingSheet(push || cur?.kind !== 'band' || cur.id !== id || cur.v !== v);
  try {
    await loadSelectedSong(seq, id, push, v, following);
  } finally {
    if (seq === opening) switchingSheet(false);
  }
}

async function loadSelectedSong(seq: number, id: number, push: boolean, v?: number, following?:()=>boolean) {
  const who = owner();
  prevPage = 0;
  if (!await flush() || seq !== opening || who !== owner()) return;
  const [r, my, vs] = await Promise.all([api<Doc>('GET', `/api/songs/${v || id}`), loadMine(id), loadVersions(id)]);
  if ((following && !following()) || seq !== opening || who !== owner() || (dirty && !checkpoint())) return;
  // An explicit version is never an instruction to fall back to the band's
  // default, even if the requested version was deleted or the merge undone.
  if ((!r.ok && isGone(r.status)) || (r.ok && v && r.j.version_of !== id)) {
    if (push) history.pushState(null, '', `/liedjes/${id}${v ? '?versie=' + v : ''}`);
    showGone('song');
    return;
  }
  if (!r.ok) { status(uiText('uiLiedjes.liedjeLadenLukteNietControleer'), true); return }
  // A song that became a version of another (Samenvoegen als versies): its old link opens that version.
  if (r.j.version_of && !v) { history.replaceState(null, '', `/liedjes/${r.j.version_of}?versie=${id}`); return openBand(r.j.version_of, false, id) }
  if (!v && vs && vs.song !== id) clearVersions();
  cur = { kind: 'band', id, rev: r.j.rev, v, resolved: v || r.j.band_version };
  mine = my; clearTimeout(mineT);
  sheet = r.j.sheet ? { id: r.j.sheet.id, rev: r.j.sheet.rev, chords: r.j.sheet.chords } : { id: null, rev: 0, chords: [] };
  if (!v) { const i = band.findIndex(b => b.id === id); if (i >= 0) band[i] = r.j; else band.push(r.j) }
  conflict = null; closeConflict(); hideGoneNote();
  savedAt=r.j.updated_at; setText(r.j.body);
  caretHome();
  const url = `/liedjes/${id}${v ? `?versie=${v}` : ''}`;
  if (push) history.pushState(null, '', url);
  else if (location.pathname.endsWith(`/liedjes/${id}`)) {
    const current = new URL(location.href);
    if (v) current.searchParams.set('versie', String(v)); else current.searchParams.delete('versie');
    if (current.href !== location.href) history.replaceState(null,'',current);
  }
  const d = load<Draft | null>(LS_DRAFT() + (v || id), null);
  if (d && d.body !== r.j.body) {
    src().value = d.body; dirty = true; rerender();
    const carried = d.from ? uiText('mvp.carried', { host: d.from, date: d.fromT ? new Date(d.fromT).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : '' }) : '';
    if (d.base === r.j.rev) { status(carried || uiText('uiLiedjes.nietOpgeslagenWijzigingenHersteld')); queueSave() }
    else { showConflict(r.j); if (carried) status(carried) }
  } else { removeStored(LS_DRAFT() + (v || id)); status(`${uiText('uiLiedjes.opgeslagen')} ${v ? uiText('uiLiedjes.inVersie', { name: shownVersion()?.name || uiText('uiLiedjes.dezeVersie') }) : uiText('uiLiedjes.voorDeBand2')} ${uiText('uiAgenda.door')} ${r.j.updated_by || uiText('uiLiedjes.onbekend')}.`) }
  // Grip picks that wait for the network (S35) stay on the sheet and go when they can.
  const gq = load<GripQueue | null>(LS_GRIPS() + (v || id), null);
  if (gq) {
    const { chords, clash } = rebaseGrips(sheet.chords, gq);
    sheet = { ...sheet, chords: clash.length ? keepTheirs(sheet.chords, gq, clash) : chords }; rerender();
    status(uiText('uiLiedjes.greepWachtOpVerbinding'));
    void replayGrips(r.j.sheet);
  }
  drawVersions();
  closeInspector(); showSong(true); drawList();
  // A trial kept here while offline (J11): back on screen, asked again.
  if (!dirty && !conflict) jobReopen();
  practiceSong(id, () => song.sections.map(s => s.name));
  void showSongFiles(id);
}

function openLocal(lid: string, push = true) {
  const s = local.find(x => x.lid === lid);
  if (!s) return;
  ++opening; switchingSheet(false);
  if (dirty && !checkpoint()) return;
  clearVersions();
  void save();
  cur = { kind: 'local', lid };
  mine = { semis: 0, capo: null }; clearTimeout(mineT);
  sheet = { id: null, rev: 0, chords: s.grips ?? [] };
  conflict = null; closeConflict(); hideGoneNote();
  setText(s.body);
  caretHome();
  if (push) history.pushState(null, '', '/liedjes');
  status(uiText('uiLiedjes.alleenOpDitApparaat'));
  closeInspector(); showSong(true); drawList();
  void showSongFiles(null);
}

async function create(body: string) {
  if (!await flush()) return;
  if (app.me) {
    const r = await api<Doc>('POST', '/api/songs', { body });
    if (r.ok) { band.push(r.j); view.edit = true; view.tab = 'text'; saveView(); drawPanes(); await openBand(r.j.id); src().focus(); return }
    toast(uiText('uiLiedjes.aanmakenOpDeServerLukte'));
  }
  const s = { lid: uid(), body, t: Date.now() };
  local.unshift(s); saveLocal(); view.edit = true; view.tab = 'text'; saveView(); drawPanes(); openLocal(s.lid);
}

let saveT = 0;
// Autosave should never interrupt typing. Offer a correction once per open
// document and estimate, without replacing an existing action (such as Undo).
const offeredKeys = new WeakMap<Cur, string>();
function dismissKeyOffer() {
  const toast = $('toast');
  if (toast.querySelector('.use-song-key')) toast.hidden = true;
}
function offerKey(c: Cur, body: string) {
  const who = owner();
  const current = () => cur === c && owner() === who && !dirty && !saving && saved === body &&
    src().value === body && view.edit && view.tab === 'text' && $('vSongs').classList.contains('active') && canEditData();
  if (!current() || $('toast').matches('.act:not([hidden])')) return;
  const parts = laneChoices(openParts).names;
  const key = suggestedKey(body, parts);
  if (!key || offeredKeys.get(c) === key) return;
  offeredKeys.set(c, key);
  actToast(tr('songKey.guess', { key }), [{ cls: 'use-song-key', label: tr('songKey.use'), run: () => {
    if (!current()) return;
    const next = writeMeta(body, { ...readMeta(body, parts), key }, parts);
    applySource(next);
    // Accepting the suggestion is a separate decision. A plain autosave
    // could coalesce with the typing that triggered the suggestion.
    if (cur === c && src().value === next) void save({ label: `${tr('chart.key')} ${key}` }).then(() => {
      // Only the header line changed, but it is the band's: one tap back (J11 row 10).
      if (cur === c && c.kind === 'band' && !dirty && saved === next) bandToast(tr('bandEdit.key', { key }), textUndo(c, body, next, `${tr('chart.key')} ${key}`));
    });
  } }]);
}
function queueSave() {
  dismissKeyOffer();
  if (!checkpoint()) status(uiText('uiLiedjes.lokaleKopieMisluktHoudDit'), true);
  clearTimeout(saveT);
  const c = cur;
  saveT = window.setTimeout(() => { if (cur === c) void save() }, 1200);
}
/** A save that only reorders, repeats, duplicates or renames sections is labelled Volgorde in Geschiedenis (J11 row 3). */
function orderLabel(before: string, after: string) {
  if (before === after) return '';
  const names = (t: string) => parseSong(t).sections.map(x => x.name);
  const a = names(before), b = names(after);
  if (a.join('\n') === b.join('\n')) return '';
  // Only headers moved or changed: every other line of the new text was already there.
  const lines = (t: string) => t.split('\n').filter(l => !/^\s*\[.*\]\s*$/.test(l));
  const had = new Set(lines(before)), now = lines(after);
  return now.length >= had.size && now.every(l => had.has(l)) ? tr('bandEdit.order') : '';
}
async function save(opts: { rebased?: boolean; label?: string; sheet?: { id: number; rev: number; chords: Grip[] } } = {}) {
  clearTimeout(saveT);
  if (saving) return saving;
  if (!cur || !dirty || conflict || viewing || trying) return;
  if (gone && cur.kind === 'band' && gone.id === docId(cur)) return; // ROB-6: nothing to save to; the note offers the way out
  if (bandLocked()) return; // read-only band: the server refuses it, no retry loop (S47)
  const body = src().value;
  if (cur.kind === 'local') {
    const s = local.find(x => x.lid === (cur as any).lid);
    if (s) { s.body = body; s.t = Date.now(); s.grips = sheet.chords = renamedPicks(parseSong(saved), parseSong(body), sheet.chords); rerender(); if (!saveLocal()) { saveFailed=true; status(uiText('uiLiedjes.lokaleOpslagVolKopieerJe'), true); return } }
    saved = body; dirty = false; status(uiText('uiLiedjes.alleenOpDitApparaat')); drawList(); offerKey(cur, body); return;
  }
  const c = cur;
  if (!app.me) return;
  const stored = checkpoint(), key = LS_DRAFT() + docId(c);
  const before = load<Draft | null>(key, null);
  saveFailed=false; status(uiText('setlist.saving'));
  const updatedSheet = opts.sheet ?? sheetForEdit(saved, body);
  const baseText=saved, roleNames=laneChoices(openParts).names;
  const label=opts.label || orderLabel(baseText, body) || (body.includes(':') && mergeLanes(saved,body,saved,roleNames)?.labels.join(', ')) || '';
  const request = api<Doc>('PUT', `/api/songs/${docId(c)}`, { body, base: c.rev, sheet: updatedSheet, ...(label ? { label } : {}) });
  saving = request.then(() => {});
  const r = await request;
  saving = null;
  if (cur !== c) return;
  if (r.ok) {
    if (updatedSheet && r.j.sheet && sheet.rev === updatedSheet.rev) { sheet = r.j.sheet; rerender() }
    c.rev = r.j.rev; savedAt=r.j.updated_at; saved = body; dirty = src().value !== body;
    if (dirty) queueSave();
    else if (load<Draft | null>(key, null)?.t === before?.t) removeStored(key);
    const i = c.v ? -1 : band.findIndex(s => s.id === c.id); if (i >= 0) band[i] = r.j;
    status(dirty ? uiText('setlist.pending') : c.v ? `${uiText('uiLiedjes.opgeslagenIn')} ${shownVersion()?.name || uiText('uiLiedjes.dezeVersie')}.` : uiText('setlist.saved')); drawList();
    if (!opts.label && !opts.sheet && body !== baseText) offerKey(c, body);
    // "Status: Oefenen" written in the text moves the song in the funnel too:
    // only when that line changed, so a line from before a derived change
    // (DESIGN §4e) never sets the status back by hand.
    const want = statusFromText(parseSong(body).meta.status);
    if (want && i >= 0 && band[i].status !== want && want !== statusFromText(parseSong(baseText).meta.status)) {
      const p = await api<Doc>('PATCH', `/api/songs/${c.id}`, { status: want });
      if (p.ok && cur === c && band[i]?.id === c.id) { band[i] = p.j; drawList(); drawHead() }
    }
  } else if (r.status === 409) {
    // A retry is still a full snapshot on the server's latest revision.
    // Never rebase a separate sheet edit or overwrite another intervening save.
    const current=r.j.current, merge=!opts.rebased && !opts.sheet && current?.body && current.rev!==c.rev
      ? mergeLanes(baseText,src().value,current.body,roleNames) : null;
    if(!merge || merge.conflicts.length) {showConflict(current,merge||null);return}
    await applyLaneMerge(current,merge.mine,true);
    if(cur===c&&!dirty&&!conflict)toast(`${uiText('uiLiedjes.samengevoegdMetDeWijzigingVan')} ${current.updated_by||uiText('uiOpnames.eenBandlid')}.`);
  }
  else if (r.status === 401) {saveFailed=true; status(uiText('uiLiedjes.nietMeerAangemeldJeTekst'), true)}
  else if (r.status === 404 || r.status === 410 || r.status === 403) { saveFailed=true; showGoneNote(c, r.status === 403) }
  else if (r.status === 400 || r.status === 413) { saveFailed=true; status(tr('songs.saveRefused', { error: (r.j as any)?.error || r.status }), true); mascot('shake') }
  else { saveFailed=true; status(stored ? uiText('uiLiedjes.offlineJeTekstStaatVeilig') : uiText('uiLiedjes.opslaanMisluktHoudDezePagina'), true); mascot('shake'); saveT = window.setTimeout(() => { if (cur === c) void save() }, 5000) }
}

/** ROB-6: the open song is gone (deleted, or no longer yours to edit) while you edited it.
 *  Saving stops and the note says so plainly, with who deleted it when the live stream told
 *  this page, and two ways to keep the text. The draft stays on the device until one is chosen
 *  (and flushDrafts keeps it as a song on this device if none is). */
function showGoneNote(c: Extract<Cur, { kind: 'band' }>, denied: boolean) {
  if (cur !== c) return;
  clearTimeout(saveT);
  checkpoint();
  gone = { id: docId(c), denied };
  const by = deletedBy.get(docId(c)) ?? deletedBy.get(c.id);
  const n = $('goneNote');
  n.innerHTML = `<p>${esc(denied ? tr('songs.goneDenied') : by ? tr('songs.goneBy', { name: by }) : tr('songs.goneUnknown'))}</p>
    <div class="row"><button class="sm pri" data-gone="new">${esc(tr('songs.goneAsNew'))}</button><button class="sm" data-gone="device">${esc(tr('songs.goneDevice'))}</button><button class="sm" data-gone="copy">${esc(tr('songs.goneCopy'))}</button></div>`;
  n.hidden = false;
  status(tr('songs.goneStatus'), true); mascot('shake');
}
function hideGoneNote() {
  gone = null;
  const n = document.getElementById('goneNote');
  if (n && !n.hidden) { n.hidden = true; n.innerHTML = '' }
}
async function goneAction(what: string, b: HTMLButtonElement) {
  if (!gone || cur?.kind !== 'band') return;
  const c = cur, was = gone.id, body = src().value, key = LS_DRAFT() + was;
  if (what === 'copy') {
    try { await navigator.clipboard.writeText(body); toast(tr('songs.goneCopied'), 3000, 'nod') }
    catch { src().focus(); src().select(); toast(tr('songs.goneCopyHand'), 5000) }
    return;
  }
  if (what === 'device') {
    const lid = uid();
    local.unshift({ lid, body, t: Date.now(), grips: sheet.chords });
    if (!saveLocal()) { local.shift(); toast(uiText('uiLiedjes.lokaleOpslagVolKopieerEerst'), 6000, 'shake'); return }
    removeStored(key); band = band.filter(x => x.id !== c.id);
    dirty = false; hideGoneNote(); openLocal(lid, false); history.replaceState(null, '', '/liedjes');
    toast(tr('songs.goneKeptDevice'), 4000, 'nod');
    return;
  }
  b.disabled = true;
  const r = await api<Doc>('POST', '/api/songs', { body });
  b.disabled = false;
  if (cur !== c) return;
  if (!r.ok) { toast(uiText('firstday.failedAction'), 5000, 'shake'); return }
  removeStored(key);
  band = band.filter(x => x.id !== c.id); band.push(r.j);
  cur = { kind: 'band', id: r.j.id, rev: r.j.rev };
  saved = body; savedAt = r.j.updated_at; dirty = src().value !== body;
  sheet = r.j.sheet ? { id: r.j.sheet.id, rev: r.j.sheet.rev, chords: r.j.sheet.chords } : { id: null, rev: 0, chords: sheet.chords };
  hideGoneNote();
  history.replaceState(null, '', `/liedjes/${r.j.id}`);
  status(tr('songs.goneSavedNew')); toast(tr('songs.goneSavedNew'), 4000, 'nod'); drawList();
  if (dirty) queueSave();
}

let creating = false;
async function createFromTyping() {
  creating = true; dirty=true; savedChip();
  const body = src().value;
  if (app.me) {
    const r = await api<Doc>('POST', '/api/songs', { body });
    if (r.ok) { savedAt=r.j.updated_at; band.push(r.j); cur = { kind: 'band', id: r.j.id, rev: r.j.rev }; saved = body; history.replaceState(null, '', `/liedjes/${r.j.id}`) }
  }
  if (!cur) { const s = { lid: uid(), body, t: Date.now() }; local.unshift(s); saveLocal(); cur = { kind: 'local', lid: s.lid }; saved = body }
  creating = false;
  dirty = src().value !== saved;
  status(dirty ? uiText('setlist.pending') : cur?.kind === 'band' ? uiText('setlist.saved') : uiText('uiLiedjes.alleenOpDitApparaat')); drawList();
  if (dirty) queueSave();
}

// ---------- the song's grepenset ----------
/**
 * Change the song's grips. With an undo label it is a band change with an undo
 * toast: undo puts back the grips of the chords this change touched (a new
 * sheet rev; picks of other chords made meanwhile stay).
 */
async function saveSheet(change: (chords: Grip[]) => Grip[], undoLabel?: string) {
  if (viewing) { toast(uiText('uiLiedjes.gaEerstTerugNaarDe')); return }
  if (bandLocked()) { toast(uiText('uiAgenda.deBandIsAlleenLezen')); return } // never a pick on screen the server refused (S47)
  if (trying) { toast(tr('try.finishFirst'), 4000); return }
  const before = sheet.chords, c0 = cur;
  sheet.chords = change(sheet.chords);
  rerender();
  if (!cur) return;
  let undoAgain: ((label: string) => void) | undefined;
  if (undoLabel) {
    const of = (cs: Grip[], n: string) => JSON.stringify(cs.filter(g => g.n === n));
    const touched = new Set([...before, ...sheet.chords].map(g => g.n).filter(n => of(before, n) !== of(sheet.chords, n)));
    const scope = cur.kind === 'band' ? ` ${uiText('uiLiedjes.voorDeBand2')}` : '';
    const undo = () => {
      if (cur !== c0) { toast(uiText('uiLiedjes.kanNietMeerEenAnder')); return }
      void saveSheet(cs => [...cs.filter(g => !touched.has(g.n)), ...before.filter(g => touched.has(g.n))]);
      toast(uiText('setlist.undone'), 2500); chordRedraw?.();
    };
    const label = undoLabel.replace(/\.$/, '') + scope;
    undoToast(label + '.', undo);
    undoAgain = more => undoToast(`${label} ${more}.`, undo);
  }
  if (cur.kind === 'local') {
    const s = local.find(x => x.lid === (cur as any).lid);
    if (s) { s.grips = sheet.chords; saveLocal() }
    return;
  }
  // A grip change is a band revision too (kind "grips"), on the saved text.
  const id = cur.id, key = LS_GRIPS() + docId(cur);
  // Picks already wait for the network: this one joins them and they go together.
  if (load<GripQueue | null>(key, null)) { parkGrips(before, undoAgain); void replayGrips(); return }
  let base = before;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await commitBand({ body: saved, chords: sheet.chords, kind: 'grips' });
    if (cur?.kind !== 'band' || cur.id !== id) return;
    if (r.ok) return;
    if (r.status === 409 && r.current) { // someone else changed the song: apply my change on top of theirs
      const t = r.current;
      if (t.body !== saved) { if (dirty) { showConflict(t); return } setText(t.body) }
      cur.rev = t.rev; base = t.sheet?.chords ?? [];
      sheet = { id: t.sheet?.id ?? null, rev: t.sheet?.rev ?? 0, chords: change(base) }; rerender();
      continue;
    }
    // No connection: the pick waits on this device and goes to the band when it returns.
    if (offlineStatus(r.status) && parkGrips(base, undoAgain)) return;
    toast(uiText('uiLiedjes.greepOpslaanLukteNietOffline'), 5000, 'shake'); return;
  }
}
/** No answer, or the proxy in front of the server answers for it. */
const offlineStatus = (status: number) => !status || status >= 502;
/** Keep the open song's grips on this device until the network returns (S35). */
function parkGrips(base: Grip[], undoAgain?: (more: string) => void) {
  if (cur?.kind !== 'band') return false;
  const key = LS_GRIPS() + docId(cur);
  if (!store(key, queueGrips(load<GripQueue | null>(key, null), base, sheet.chords, { id: sheet.id ?? 0, rev: sheet.rev }))) return false;
  status(uiText('uiLiedjes.greepWachtOpVerbinding'));
  if (undoAgain) undoAgain(uiText('uiLiedjes.zodraJeOnlineBent')); else toast(uiText('uiLiedjes.greepWachtOpVerbinding'), 5000);
  return true;
}
function gripsWaiting() { return cur?.kind === 'band' && !!load<GripQueue | null>(LS_GRIPS() + docId(cur), null) }
let replaying: Promise<void> | null = null;
/** The open clash of waiting grips (S35), asked and not yet answered. */
let gripAsk: { doc: number; clash: string[] } | null = null;
/**
 * Send the open song's waiting grips (S35), on the band's current grips:
 * chords nobody else touched move along; a chord someone else changed
 * meanwhile is asked, never overwritten (AGENTS.md rule 4). from: the band's
 * grepenset as last loaded, when newer than the one the picks were made on.
 * choice: after a clash, 'mine' or the chords to keep as the band has them.
 */
function replayGrips(from?: SheetDoc | null, choice?: 'mine' | string[]): Promise<void> {
  if (replaying) return replaying;
  replaying = (async () => {
    const c = cur;
    if (c?.kind !== 'band' || !app.me || viewing || trying) return;
    const key = LS_GRIPS() + docId(c), q = load<GripQueue | null>(key, null);
    if (choice || !q) { gripAsk = null; savedChip() }
    if (!q) return;
    let ref = from ? { id: from.id, rev: from.rev } : q.sheet, theirs = from ? from.chords : q.before;
    for (let attempt = 0; attempt < 3; attempt++) {
      const { chords, clash } = rebaseGrips(theirs, q);
      if (clash.length && !choice) {
        sheet = { id: ref.id || null, rev: ref.rev, chords: keepTheirs(theirs, q, clash) }; rerender(); chordRedraw?.();
        askGrips(clash);
        return;
      }
      const next = choice && choice !== 'mine' ? keepTheirs(theirs, q, choice) : chords;
      sheet = { id: ref.id || null, rev: ref.rev, chords: next }; rerender(); chordRedraw?.();
      if (sameGrips(next, theirs)) { removeStored(key); status(uiText('setlist.saved')); return }
      const r = await commitBand({ body: saved, chords: next, kind: 'grips' });
      if (cur !== c) return;
      if (r.ok) {
        if (load<GripQueue | null>(key, null)?.t === q.t) removeStored(key);
        status(uiText('setlist.saved'));
        toast(uiText('copy.offlineSent', { title: song.title || uiText('setlist.song') }), 4000, 'nod');
        return;
      }
      if (r.status === 409 && r.current) {
        const t = r.current;
        if (t.body !== saved) { if (dirty) { showConflict(t); return } setText(t.body) }
        c.rev = t.rev; ref = { id: t.sheet?.id ?? 0, rev: t.sheet?.rev ?? 0 }; theirs = t.sheet?.chords ?? [];
        continue;
      }
      if (offlineStatus(r.status)) { status(uiText('uiLiedjes.greepWachtOpVerbinding')); return }
      toast(uiText('uiLiedjes.greepOpslaanLukteNietOffline'), 5000, 'shake'); return;
    }
  })().finally(() => { replaying = null });
  return replaying;
}
/** A waiting pick meets a different grip of the band for the same chord: the musician chooses. */
function askGrips(clash: string[]) {
  if (cur) gripAsk = { doc: docId(cur), clash };
  const chords = clash.map(n => showChord(n, notation())).join(', ');
  status(tr('gripQueue.clash', { chords }), true);
  actToast(tr('gripQueue.clash', { chords }), [
    { label: tr('gripQueue.mine'), cls: 'grip-mine', run: () => replayGrips(null, 'mine') },
    { label: tr('gripQueue.theirs'), cls: 'grip-theirs', run: () => replayGrips(null, clash) },
  ], 30000, 'shake');
}

/**
 * One band change: the text and (optionally) the grips as one revision of
 * the open band song, on its base (or base), with a kind and label
 * (docs/UX.md §4b3 (edit model), decision 3). Waits for a save in flight; typing not yet
 * saved stays pending and is saved after it.
 */
export async function commitBand(o: { attribution?: Attribution; body: string; chords?: Grip[]; kind: 'text' | 'transpose' | 'grips' | 'status' | 'restore' | 'import'; label?: string; base?: number }):
  Promise<{ ok: true; doc: Doc } | { ok: false; status: number; current?: Doc }> {
  const c = cur;
  if (c?.kind !== 'band' || !app.me) return { ok: false, status: 0 };
  while (saving) await saving;
  if (cur !== c) return { ok: false, status: 0 };
  const grips = o.chords && (sheet.id !== null || o.chords.length) ? { id: sheet.id ?? 0, rev: sheet.rev, chords: o.chords } : undefined;
  const request = api<Doc>('PUT', `/api/songs/${docId(c)}`, { ...o.attribution, body: o.body, base: o.base ?? c.rev, sheet: grips, kind: o.kind, label: o.label ?? '' });
  saving = request.then(() => {});
  const r = await request;
  saving = null;
  if (!r.ok) return { ok: false, status: r.status, current: r.status === 409 ? r.j?.current : undefined };
  if (cur === c) {
    c.rev = r.j.rev;
    if (r.j.sheet) sheet = { id: r.j.sheet.id, rev: r.j.sheet.rev, chords: r.j.sheet.chords };
    savedAt=r.j.updated_at; saved = r.j.body; dirty = src().value !== saved; savedChip();
    if (dirty) queueSave(); else if (!viewing) removeStored(LS_DRAFT() + docId(c));
    rerender(); chordRedraw?.();
  }
  const i = c.v ? -1 : band.findIndex(x => x.id === c.id); if (i >= 0) band[i] = r.j;
  drawList(); drawHead();
  return { ok: true, doc: r.j };
}
/** The shared undo toast for a change to the open song (J11): "… voor de band." on a band song (offline: once online), "…." on this device's own. */
function bandToast(what: string, undo: () => unknown, stage = false) {
  const label = cur?.kind === 'band' ? tr(netDown() ? 'bandEdit.forBandOffline' : 'bandEdit.forBand', { what }) : `${what}.`;
  undoToast(label, undo, 8000, 'nod', stage);
}
/** Undo of a saved text change as a new revision on the current state; "Kan niet meer" when the song moved on. */
function textUndo(c: Cur, before: string, after: string, label: string) {
  return async () => {
    if (cur !== c || c.kind !== 'band' || dirty || saving || trying || viewing || src().value !== after) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje2'), 6000, 'shake'); return }
    src().value = before;
    const u = await commitBand({ body: before, kind: 'text', label: uiText('copy.undone', { label }) });
    if (!u.ok) { if (cur === c && src().value === before) src().value = after; if (u.status === 409 && u.current) showConflict(u.current); else toast(uiText('firstday.undoFail'), 5000, 'shake'); rerender(); return }
    rerender();
    toast(uiText('uiLiedjes.ongedaanGemaaktAlsNieuweVersie'), 4000);
  };
}
/** A song's grepenset saved through the sheet API made a "grips" revision: the open song moves along. */
function followSongRev(id: number, j: { song_base?: number; song_rev?: number } | null) {
  if (cur?.kind === 'band' && cur.id === id && j?.song_rev && cur.rev === j.song_base) {
    cur.rev=j.song_rev; savedAt=Date.now()/1000; savedChip();
  }
}

// ---------- grips matrix: chords x (whole song, each section) ----------
function drawMatrix() {
  if (!view.edit || view.tab !== 'grips') return;
  const n = notation(), lk = look();
  const secs: { name: string; chords: Set<string> }[] = [];
  for (const sec of arranged(song)) {
    if (!sec.name || secs.some(x => x.name === sec.name)) continue;
    secs.push({ name: sec.name, chords: new Set(sectionChords(sec)) });
  }
  const syms = [...new Set(chordStrip(song, sheet.chords).map(i => i.sym))];
  if (!syms.length) { $('gm').innerHTML = `<p>${uiText('uiLiedjes.nogGeenAkkoordenInDit2')}</p>`; return }
  const cell = (sym: string, sec: string | null) => {
    const r = resolve(sym, sec, sheet.chords, song);
    const label = r.source === 'section' ? uiText('uiLiedjes.alleenHier2') : SRC_LABEL[r.source];
    const tip = r.source === 'section' ? `${sym} ${uiText('uiLiedjes.wordtIn')} ${sec} ${uiText('uiLiedjes.andersGespeeld')} ${verb('click')} ${uiText('uiLiedjes.omTeWijzigenHetKruisje')}`
      : r.source === 'library' ? `${sym}${uiText('uiLiedjes.voorstelUitDeBibliotheekNog')} ${verb('click')} ${uiText('uiLiedjes.omEenGreepTeKiezen')}`
      : r.source === 'text' ? `${sym}${uiText('uiLiedjes.uitDeGreeptabelInDe')} ${verb('click')} ${uiText('uiLiedjes.omEenAndereTeKiezen')}`
      : r.source === 'none' ? `${sym}${uiText('uiLiedjes.geenGreepGevonden')} ${verb('click')} ${uiText('uiLiedjes.omHemZelfTeMaken')}` : `${sym}${uiText('uiLiedjes.gekozenVoorHetHeleLiedje')} ${verb('click')} ${uiText('uiLiedjes.omTeWijzigen')}`;
    const g = r.grip ? dia({ ...r.grip, n: '' }, { ...lk, ghost: songOrn(song, sym, r.grip).fit }) : noGrip(showChord(sym, n));
    return `<button class="cell src-${r.source}" data-sym="${esc(sym)}" data-sec="${esc(sec ?? '')}" data-force="${sec ? 1 : ''}" data-tip="${esc(tip)}">${g}<span class="cap">${esc(label)}</span>` +
      (r.source === 'section' ? `<span class="x" role="button" data-reset aria-label="${uiAttribute('uiLiedjes.terugNaarHeleLiedje')}">${icon('x')}</span>` : '') + `</button>`;
  };
  gmModel = { syms, secs: secs.map(x => x.name) };
  const sugg = syms.filter(s => resolve(s, null, sheet.chords, song).source === 'library').length;
  const help = $('gm').querySelector<HTMLDetailsElement>('.gmHelp')?.open ?? matchMedia(DESK).matches;
  $('gm').innerHTML = `<details class="gmHelp"${help ? ' open' : ''}><summary>${uiText('firstday.help')}</summary><p>${uiText('uiLiedjes.linksStaatDeGreepVoor')} <b>${uiText('uiLiedjes.heleLiedje2')}</b>${uiText('uiLiedjes.tikOp')} <b>=</b> ${uiText('uiLiedjes.omInEenSectieEen')} <b>Shift</b> ${uiText('uiLiedjes.omMeerdereCellenTeKiezen')} <b>Alt</b> ${uiText('uiLiedjes.omEenGreepNaarEen')}</p></details><div id="gmSel" hidden></div>` +
    (sugg ? `<p><button id="gmFix" data-tip="${uiAttribute('uiLiedjes.zetAlleVoorstellenVastAls')}">${esc(tn('guess.pin', sugg))}</button></p>` : '') +
    `<table><thead><tr><th class="sym">${uiText('uiLiedjes.akkoord')}</th><th data-tip="${uiAttribute('uiLiedjes.greepDieOveralGeldtTenzij')}">${uiText('uiLiedjes.heleLiedje')}</th>` +
    secs.map(x => `<th class="${view.focus === x.name ? 'focus' : ''}" data-col="${esc(x.name)}" data-tip="${uiAttribute('uiLiedjes.grepenDieIn')} ${esc(x.name)} ${uiAttribute('uiLiedjes.andersZijn')}">${esc(x.name)}</th>`).join('') + `</tr></thead><tbody>` +
    syms.map((sym, ri) => `<tr><td class="sym">${esc(showChord(sym, n))}</td><td data-r="${ri}" data-c="0">${cell(sym, null)}</td>` + secs.map((x, ci) => {
      const f = (view.focus === x.name ? ' class="focus"' : '') + ` data-r="${ri}" data-c="${ci + 1}"`;
      if (!x.chords.has(sym)) return `<td${f.replace(/ data-r="\d+" data-c="\d+"/, '')}><span class="na" data-tip="${esc(sym)} ${uiText('uiLiedjes.komtNietVoorIn')} ${esc(x.name)}">·</span></td>`;
      if (sheet.chords.some(g => g.n === sym && g.s === x.name)) return `<td${f}>${cell(sym, x.name)}</td>`;
      const inherited=resolve(sym,x.name,sheet.chords,song);
      if (inherited.source==='section' && inherited.grip?.s!==x.name) {
        const from=esc(inherited.grip?.s);
        return `<td${f}><button class="inh" data-sym="${esc(sym)}" data-sec="${esc(x.name)}" data-force="1" data-tip="${uiAttribute('uiLiedjes.zelfdeGreepAlsIn')} ${from}. ${verb('click')} ${uiAttribute('uiLiedjes.voorEenEigenGreep')}">= ${from}</button></td>`;
      }
      return `<td${f}><button class="inh" data-sym="${esc(sym)}" data-sec="${esc(x.name)}" data-force="1" data-tip="${esc(uiText('uiLiedjes.zelfdeGreepAndereKiezen', { verb: verb('click'), section: x.name }))}">=</button></td>`;
    }).join('') + `</tr>`).join('') + `</tbody></table>`;
  if (gmSel && (gmSel.r1 >= syms.length || gmSel.c1 > secs.length)) gmSel = null;
  gmPaint();
}
let gmModel: { syms: string[]; secs: string[] } = { syms: [], secs: [] };
// Selection: a rectangle of cells (rows = chords, columns: 0 = whole song, 1.. = sections).
let gmSel: { r0: number; r1: number; c0: number; c1: number } | null = null;
let gmDragged = false;
const gmSec = (c: number) => (c === 0 ? null : gmModel.secs[c - 1]);
function gmCells(): HTMLElement[] { return [...document.querySelectorAll<HTMLElement>('#gm td[data-r]')] }
function gmPaint(copyFrom?: { r: number; c: number }, over?: { r: number; c: number }) {
  for (const td of gmCells()) {
    const r = +td.dataset.r!, c = +td.dataset.c!;
    const s = gmSel && r >= gmSel.r0 && r <= gmSel.r1 && c >= gmSel.c0 && c <= gmSel.c1;
    td.classList.toggle('sel', !!s);
    td.classList.toggle('drop', !!(copyFrom && over && r === copyFrom.r && c === over.c && c !== copyFrom.c));
    td.classList.toggle('nodrop', !!(copyFrom && over && r !== copyFrom.r && r === over.r && c === over.c));
  }
  const bar = document.getElementById('gmSel');
  if (!bar) return;
  const n = gmSel ? gmCells().filter(td => td.classList.contains('sel')).length : 0;
  bar.hidden = n < 2;
  if (n < 2) return;
  const one = gmSel!.r0 === gmSel!.r1, sym = gmModel.syms[gmSel!.r0];
  bar.innerHTML = `<b>${n} cellen</b>` +
    `<button class="pri" data-ga="pick"${offTip(!one)} data-tip="${one ? `${uiText('uiLiedjes.eenGreepVoor')} ${esc(sym)} ${uiText('uiLiedjes.inAlleGekozenKolommen')}` : uiText('uiLiedjes.kiesCellenInEenRij')}">${uiText('uiLiedjes.greepKiezen')}</button>` +
    `<button data-ga="reset" data-tip="${uiAttribute('uiLiedjes.afwijkendeGrepenInDezeCellen')}">${uiText('uiLiedjes.terugNaarHeleLiedje')}</button>` +
    `<button data-ga="fix" data-tip="${uiAttribute('uiLiedjes.voorstellenInDezeRijenVastzetten')}">${uiText('uiLiedjes.voorstellenVastzetten')}</button>` +
    `<button data-ga="x" aria-label="${uiAttribute('uiLiedjes.selectieOpheffen')}">${icon('x')}</button>`;
}
function gmApply(a: string) {
  if (!gmSel) return;
  const s = gmSel, rows = gmModel.syms.slice(s.r0, s.r1 + 1);
  const cols = Array.from({ length: s.c1 - s.c0 + 1 }, (_, i) => s.c0 + i);
  if (a === 'x') { gmSel = null; gmPaint(); return }
  if (a === 'pick') {
    const targets = cols.filter(c => document.querySelector(`#gm td[data-r="${s.r0}"][data-c="${c}"]`)).map(gmSec);
    chordPanel(rows[0], targets.find(t => t) ?? null, true, targets);
    return;
  }
  if (a === 'reset') {
    const change = (chords: Grip[]) => rows.reduce((ch, sym) => cols.filter(c => c > 0).reduce((c2, c) => pick(c2, sym, null, gmSec(c)), ch), chords);
    // More than one chord or section at once is tried first (J11 row 23); one cell saves with its undo.
    const n = diffGrips(sheet.chords, change(sheet.chords))?.length ?? 0;
    if (n > 1 && cur?.kind === 'band') { gmSel = null; gripTrial(tr('try.watReset', { n }), uiText('uiLiedjes.terugNaarDeGrepenVan').replace(/\.$/, ''), change); return }
    saveSheet(change, uiText('uiLiedjes.terugNaarDeGrepenVan'));
  }
  if (a === 'fix') {
    const fix = rows.map(sym => [sym, resolve(sym, null, sheet.chords, song)] as const).filter(([, r]) => r.source === 'library' && r.grip);
    saveSheet(chords => fix.reduce((c, [sym, r]) => pick(c, sym, r.grip!, null), chords), `${fix.length} ${uiText('uiLiedjes.grepenVastgezet')}`);
  }
  gmSel = null;
}
// The matrix is a 2-D canvas: a plain drag grabs and pans it (touch: one finger
// pans natively). Shift+drag selects a rectangle, Alt/Option+drag on a diagram
// copies it along its row; touch long-press starts a selection. While
// selecting or copying, the canvas scrolls when the pointer nears an edge.
function bindMatrixDrag() {
  const gm = $('gm');
  type Mode = 'pan' | 'select' | 'copy';
  let start: { r: number; c: number; x: number; y: number; sx: number; sy: number; mode: Mode; pid: number } | null = null;
  let over: { r: number; c: number } | null = null, lx = 0, ly = 0, edge = 0, press = 0;
  const at = (x: number, y: number) => {
    const td = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('#gm td[data-r]');
    return td ? { r: +td.dataset.r!, c: +td.dataset.c! } : null;
  };
  const track = (x: number, y: number) => {
    if (!start || start.mode === 'pan') return;
    const p = at(x, y);
    if (!p) return;
    over = p;
    if (start.mode === 'copy') gmPaint(start, p);
    else { gmSel = { r0: Math.min(start.r, p.r), r1: Math.max(start.r, p.r), c0: Math.min(start.c, p.c), c1: Math.max(start.c, p.c) }; gmPaint() }
  };
  const autoScroll = () => {
    edge = 0;
    if (!start || start.mode === 'pan' || !gmDragged) return;
    const b = gm.getBoundingClientRect(), m = 36, sp = (d: number) => Math.round(Math.max(0, m - d) / 3);
    const dx = lx < b.left + m ? -sp(lx - b.left) : lx > b.right - m ? sp(b.right - lx) : 0;
    const dy = ly < b.top + m ? -sp(ly - b.top) : ly > b.bottom - m ? sp(b.bottom - ly) : 0;
    if (dx || dy) { gm.scrollLeft += dx; gm.scrollTop += dy; track(lx, ly) }
    edge = requestAnimationFrame(autoScroll);
  };
  const begin = (mode: Mode) => {
    if (!start) return;
    gmDragged = true; start.mode = mode;
    gm.setPointerCapture(start.pid);
    gm.classList.add(mode === 'pan' ? 'panning' : mode === 'copy' ? 'copying' : 'selecting');
    if (mode !== 'pan') { track(lx, ly); if (!edge) edge = requestAnimationFrame(autoScroll) }
  };
  gm.addEventListener('pointerdown', e => {
    const t = e.target as HTMLElement;
    if (e.button === 2 || t.closest('button,a,input,select,[data-reset]')) return;
    const td = t.closest<HTMLElement>('td[data-r]');
    const touch = byPress(e); // a pencil pans natively like a finger
    const mode: Mode = e.button === 1 ? 'pan'
      : e.altKey && td && t.closest('.cell svg') ? 'copy'
      : e.shiftKey && td ? 'select' : 'pan';
    if (touch && mode === 'pan') { // native pan; a still long-press selects
      if (!td) return;
      start = { r: +td.dataset.r!, c: +td.dataset.c!, x: e.clientX, y: e.clientY, sx: gm.scrollLeft, sy: gm.scrollTop, mode, pid: e.pointerId };
      lx = e.clientX; ly = e.clientY; gmDragged = false;
      clearTimeout(press);
      press = window.setTimeout(() => { if (start && !gmDragged && gm.scrollLeft === start.sx && gm.scrollTop === start.sy) { gm.style.touchAction = 'none'; begin('select'); navigator.vibrate?.(15) } }, 450);
      return;
    }
    if (e.button === 1) e.preventDefault();
    start = { r: td ? +td.dataset.r! : -1, c: td ? +td.dataset.c! : -1, x: e.clientX, y: e.clientY, sx: gm.scrollLeft, sy: gm.scrollTop, mode, pid: e.pointerId };
    lx = e.clientX; ly = e.clientY; over = null; gmDragged = false;
  });
  gm.addEventListener('pointermove', e => {
    if (!start || e.pointerId !== start.pid) return;
    lx = e.clientX; ly = e.clientY;
    if (!gmDragged) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
      if (byPress(e) && start.mode === 'pan') { clearTimeout(press); start = null; return } // the browser pans
      begin(start.mode);
    }
    if (start.mode === 'pan') { gm.scrollLeft = start.sx - (e.clientX - start.x); gm.scrollTop = start.sy - (e.clientY - start.y) }
    else track(e.clientX, e.clientY);
  });
  const end = (e: PointerEvent) => {
    if (!start || e.pointerId !== start.pid) return;
    clearTimeout(press); cancelAnimationFrame(edge); edge = 0;
    const s = start; start = null;
    gm.style.touchAction = '';
    gm.classList.remove('copying', 'selecting', 'panning');
    if (!gmDragged || s.mode === 'pan') return;
    if (s.mode === 'copy' && over && over.r === s.r && over.c !== s.c) {
      const sym = gmModel.syms[s.r], g = resolve(sym, gmSec(s.c), sheet.chords, song).grip;
      const to = gmSec(over.c);
      if (g) saveSheet(chords => pick(chords, sym, g, to), `${sym}${uiText('uiLiedjes.greepGebruiktIn')} ${to ?? uiText('learn.whole')}.`);
    } else if (s.mode === 'copy' && over && over.r !== s.r) toast(uiText('uiLiedjes.eenGreepKanAlleenNaar'));
    gmPaint();
  };
  gm.addEventListener('pointerup', end);
  gm.addEventListener('pointercancel', end);
  gm.addEventListener('touchmove', e => { if (start && gmDragged && start.mode !== 'pan') e.preventDefault() }, { passive: false });
  gm.addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault() });
  gm.addEventListener('keydown', e => { if (e.key === 'Escape' && gmSel) { gmSel = null; gmPaint() } });
}

function bindMatrix() {
  bindMatrixDrag();
  $('gm').addEventListener('click', e => {
    const t = e.target as HTMLElement;
    if (gmDragged) { gmDragged = false; return } // the end of a drag, not a click
    const ga = t.closest<HTMLElement>('[data-ga]');
    if (ga) { gmApply(ga.dataset.ga!); return }
    if (t.closest('#gmFix')) {
      const fix = [...new Set(chordStrip(song, sheet.chords).map(i => i.sym))].map(s => [s, resolve(s, null, sheet.chords, song)] as const).filter(([, r]) => r.source === 'library' && r.grip);
      saveSheet(chords => fix.reduce((c, [s, r]) => pick(c, s, r.grip!, null), chords), `${fix.length} ${uiText('uiLiedjes.grepenVastgezet')}`); return;
    }
    const col = t.closest<HTMLElement>('th[data-col]');
    if (col) { view.focus = view.focus === col.dataset.col ? '' : col.dataset.col!; saveView(); drawMatrix(); scrollToSection(view.focus); return }
    const b = t.closest<HTMLElement>('[data-sym]'); if (!b) return;
    const sym = b.dataset.sym!, sec = b.dataset.sec || null;
    if (t.closest('[data-reset]') && sec) { saveSheet(chords => pick(chords, sym, null, sec), `${sym} in ${sec}${uiText('uiLiedjes.weerZoalsInHetHele')}`); return }
    chordPanel(sym, sec, !!b.dataset.force);
  });
}
function scrollToSection(name: string) {
  if (!name) return;
  const el = [...document.querySelectorAll<HTMLElement>('#pages [data-sec]')].find(x => x.dataset.sec === name);
  el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center', inline: 'center' });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) el?.animate([{ background: 'rgba(230,80,40,.18)' }, { background: 'transparent' }], { duration: 1400 });
}
/** Arriving at a section from a link: scrolled to and marked until the next tap.
 *  A search hit in the text also names its line (?regel=, the source row, W38): that line is marked
 *  inside the section and brought into view. */
let landed: { song: number; sec: string; o: string; row?: number } | null = null;
function markLanded() {
  const on = landed && cur?.kind === 'band' && cur.id === landed.song ? landed : null;
  // Its first occurrence, all columns of it; a later repeat stays plain.
  for (const x of document.querySelectorAll<HTMLElement>('#pages section.ak-b[data-sec]')) x.toggleAttribute('data-landed', !!on && !!on.sec && x.dataset.sec === on.sec && (x.dataset.o ?? '') === on.o);
  for (const x of document.querySelectorAll<HTMLElement>('#pages [data-landed-line]')) x.removeAttribute('data-landed-line');
  if (on?.row !== undefined) for (const x of document.querySelectorAll<HTMLElement>(lineSel(on.row))) x.setAttribute('data-landed-line', '');
}
function landSection(name: string, row?: number) {
  if (cur?.kind !== 'band') return;
  const el = name ? [...document.querySelectorAll<HTMLElement>('#pages section.ak-b[data-sec]')].find(x => x.dataset.sec === name) : undefined;
  const line = row !== undefined ? document.querySelector<HTMLElement>(lineSel(row)) : null;
  if (!el && !line) return;
  landed = { song: cur.id, sec: el ? name : '', o: el?.dataset.o ?? '', row: line ? row : undefined }; markLanded();
  el?.scrollIntoView({ behavior: 'instant', block: 'start', inline: 'center' });
  // The line in view too: a long section can hold it below the fold.
  if (line) { const r = line.getBoundingClientRect(); if (!el || r.bottom > innerHeight - 80 || r.top < 0) line.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' }) }
  document.addEventListener('pointerdown', () => { landed = null; markLanded() }, { once: true });
}
// ---------- panes: song list | editor (Tekst / Grepen) | sheet ----------
// Samen can temporarily expand the library and show the sheet. Never
// save a leader's layout to this member's preferences or open an editor.
let followedPane:'open'|'closed'|'only'|'auto'|undefined;
export function followPanes(pane?:typeof followedPane){
  if (pane===followedPane) return;
  followedPane=pane;
  drawPanes();
  if ($('vSongs').classList.contains('active') && $('stage').hidden) rerender();
}
// Peeking at the sheet is temporary. Keep the saved pane arrangement for the
// next song and for a desktop resize. Use source offsets, never screen rows.
let previewCaret: {key:string; row:number; from:number; to:number; direction:HTMLTextAreaElement['selectionDirection']; top:number; left:number; anchor?:number}|null=null;
function choosePane(tab:string,focusText:boolean) {
  const t=src(), back=previewCaret;
  if(tab==='blad'&&narrow()){
    if(!previewCaret)previewCaret={key:docKey(),row:t.value.slice(0,t.selectionStart).split('\n').length-1,
      from:t.selectionStart,to:t.selectionEnd,direction:t.selectionDirection,top:t.scrollTop,left:t.scrollLeft};
    $('pLay').setAttribute('aria-expanded','false');
    closeEditorPop();drawPanes();rerender();
    return;
  }
  setPanes({tab:tab==='grips'?'grips':'text'});
  if(view.tab!=='text')return;
  if(focusText)t.focus({preventScroll:true});
  if(back&&back.key===docKey()){
    t.setSelectionRange(back.from,back.to,back.direction);
    t.scrollTop=back.top;t.scrollLeft=back.left;
  }
}
function drawPanes() {
  const v = $('vSongs');
  // Narrow screens show one of editor and sheet at a time: only for display, so a
  // window that is narrow for a moment (or the stage resizing it) keeps your panes.
  if (!view.edit && !view.prev) view.prev = true;
  const showEdit = view.edit && !followedPane && !bandLocked(); // a read-only band song: the sheet only, also when the editor was left open (S47)
  if (!showEdit) $('pages').classList.remove('ak-movable');
  $('resolveSong').hidden=!conflict||showEdit||$<HTMLDialogElement>('conflict').open;
  if(!narrow()||!showEdit||previewCaret?.key!==docKey())previewCaret=null;
  const tab=previewCaret?'blad':view.tab;
  $('bladTab').hidden=!narrow();
  v.toggleAttribute('data-blad',!!previewCaret);
  if(previewCaret){
    $('pages').setAttribute('role','tabpanel');
    $('pages').setAttribute('aria-labelledby','bladTab');
  }else{
    $('pages').removeAttribute('role');$('pages').removeAttribute('aria-labelledby');
  }
  const showPrev = !!previewCaret || !!followedPane || (view.prev && !(narrow() && showEdit));
  const showList = !isWide() || (followedPane && followedPane!=='auto' ? followedPane!=='closed' : view.list);
  v.toggleAttribute('data-library-only',followedPane==='only');
  if (!showPrev) $('pLay').setAttribute('aria-expanded', 'false');
  view.sheet = layTab === 'paper' && $('pLay').getAttribute('aria-expanded') === 'true' ? 'paper' : 'screen';
  v.dataset.strip = view.strip ? '1' : '0'; v.dataset.list = showList ? '1' : '0'; v.dataset.edit = showEdit ? '1' : '0'; v.dataset.prev = showPrev ? '1' : '0'; v.dataset.tab = view.tab; v.dataset.sheet = view.sheet;
  paintQuickSave();
  v.style.setProperty('--sl', view.split + 'fr'); v.style.setProperty('--sr', (1 - view.split) + 'fr');
  for (const [id, on] of [['pStrip', view.strip], ['pList', showList], ['pEdit', showEdit], ['pPrev', showPrev]] as const) $(id).setAttribute('aria-pressed', String(on));
  // Blad hides the sheet beside the open editor at a desk (S72); narrower, the editor has its own Tekst · Blad tabs.
  $('pPrev').hidden = !showEdit || narrow();
  for (const b of document.querySelectorAll<HTMLElement>('.ptabs [data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const b of $('pFit').querySelectorAll<HTMLElement>('[data-pf]')) {
    const on = b.dataset.pf === view.fit;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
  // The window narrowed or widened, or the sheet pane went: the grip panel leaves the dock or takes the sheet's place again.
  if (chordRedraw && inspectorOpen()) dockInsp(true);
  for (const b of document.querySelectorAll<HTMLElement>('.ptabs [data-tab]')) b.tabIndex = b.dataset.tab === tab ? 0 : -1;
  // A tool works in the text editor: leaving it puts the tool away.
  if (!showEdit || tab !== 'text') tools?.off();
  $('split').setAttribute('aria-valuenow', String(Math.round(view.split * 100)));
}
function setPanes(p: Partial<Pick<typeof view, 'strip' | 'list' | 'edit' | 'prev' | 'tab'>>) {
  if(p.tab||p.edit!==undefined||p.prev!==undefined)previewCaret=null;
  Object.assign(view, p);
  if (narrow() && p.prev) view.edit = false;
  saveView(); closeEditorPop(); drawPanes(); rerender();
}
/** Open the editor on a tab (used by the editor's own popovers and tests). */
function setMode(m: 'edit' | 'grips' | 'read') {
  setPanes(m === 'read' ? { edit: false, prev: true } : { edit: true, tab: m === 'grips' ? 'grips' : 'text' });
  if (m === 'edit') src().focus();
}
function bindPanes() {
  $('pStrip').onclick = () => setPanes({ strip: !view.strip });
  $('pList').onclick = () => {
    const list=$('vSongs').dataset.list!=='1';
    stageMoved();
    setPanes({list});
  };
  $('pLayout').onchange = () => layPref('stageLayout', $<HTMLSelectElement>('pLayout').value);
  $('pFit').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pf]');
    if (!b) return;
    view.fit = b.dataset.pf as typeof view.fit; prevPage = 0; saveView(); drawPanes(); rerender();
  });
  // On a phone the keyboard waits for a tap in the text, so the editor's tools stay in view.
  $('pEdit').onclick = () => { setPanes({ edit: !view.edit, ...(view.edit ? { prev: true } : {}) }); if (view.edit && view.tab === 'text' && !phoneWidth()) src().focus() };
  $('pPrev').onclick = () => setPanes({ prev: !view.prev, ...(view.prev ? { edit: true } : {}) });
  $('pEditX').onclick = () => setPanes({ edit: false, prev: true });
  for (const b of document.querySelectorAll<HTMLElement>('.ptabs [data-tab]'))
    b.onclick = () => choosePane(b.dataset.tab!,true);
  document.querySelector('.ptabs')!.addEventListener('keydown', (event) => {
    const e = event as KeyboardEvent;
    if (!(e.target as HTMLElement).matches('[role=tab]') || !['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
    e.preventDefault();
    const tabs=[...document.querySelectorAll<HTMLElement>('.ptabs [data-tab]:not([hidden])')];
    const i=tabs.indexOf(e.target as HTMLElement);
    const target=tabs[e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+tabs.length+(e.key==='ArrowRight'?1:-1))%tabs.length];
    choosePane(target.dataset.tab!,false);target.focus();
  });
  const sp = $('split'), body = sp.parentElement!;
  const setSplit = (f: number) => { view.split = Math.max(0.2, Math.min(0.8, f)); drawPanes() };
  sp.onpointerdown = e => {
    sp.setPointerCapture(e.pointerId); sp.classList.add('drag');
    const r = body.getBoundingClientRect();
    sp.onpointermove = m => setSplit((m.clientX - r.left) / r.width);
    sp.onpointercancel = sp.onpointerup = () => { sp.onpointermove = null; sp.classList.remove('drag'); saveView(); rerender() };
  };
  sp.ondblclick = () => { setSplit(0.5); saveView(); rerender() };
  sp.onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setSplit(view.split + (e.key === 'ArrowLeft' ? -0.05 : 0.05)); saveView(); rerender() } };
  addEventListener('resize', () => { drawPanes() });
}

// ---------- chord inspector ----------
// The same symbol can mean different grips in different sections. Read
// the displayed key and the instrument for this particular song, even if
// the member normally plays something else. Looking never creates a pick.
function chordLook(sym: string, section: string | null, strip: boolean) {
  const body = inspector(showChord(sym, notation()), () => { chordRedraw = null });
  const draw = () => {
    const player = playing();
    const grips = sheetGrips(player) && (player.source === 'account'
      ? !folded({needs:'chords'}, myPlays()) : player.inst?.chordal);
    const personal = mineOn() || !!sheetGig();
    const transformed = $('vSongs').classList.contains('transformed');
    const chart = makeView();
    const nt = strip ? notation() : viewNotation(chart);
    const name = showChord(sym, nt);
    inspTitle(name);
    const tones = grips ? [] : chordTones(sym, nt);
    const current = strip && !personal ? {song, chords:sheet.chords} : chart;
    const r = grips ? resolve(sym, section, current.chords, current.song) : null;
    const marks = r?.grip ? songOrn(current.song, sym, r.grip).fit : [];
    const source = r && {
      section: `${uiText('uiLiedjes.gekozenVoor')} ` + section, song:uiText('uiLiedjes.gekozenVoorDitLiedje'), text:uiText('uiLiedjes.uitDeGreeptabelInDe2'),
      library:uiText('uiLiedjes.voorstelUitDeBibliotheek'), none:uiText('learn.noGrip')
    }[r.source];
    const canPick = grips && !personal && !transformed && !trying && !viewing && !followedPane && edHost.editable();
    body.innerHTML = `<div id="chordLook">
      ${r?.grip ? dia({ ...r.grip, n:name }, { ...look(), ghost:marks }) : `<strong>${esc(name)}</strong>`}
      ${tones.length ? `<span>${esc(tones.join(' · '))}</span>` : ''}
      ${source && r ? `<span class="small">${esc(source + simpleTip(r.grip))}</span>` : ''}
      ${marks.length ? `<span class="small">${marks.map(o => esc(ornTitle(o))).join(' · ')}</span>` : ''}
      ${canPick ? `<button type="button">${r?.grip ? uiText('uiLiedjes.andereGreepKiezen') : uiText('uiLiedjes.zelfEenGreepMaken2')}</button>` : ''}
      ${canPick && section ? `<button type="button" class="sm" data-section-grip data-tip="${uiAttribute('uiLiedjes.andereGreepAlleenIn')} ${esc(section)}">${uiText('uiLiedjes.alleenInDezeSectie')}</button>` : ''}
    </div>`;
    body.querySelectorAll<HTMLButtonElement>('#chordLook button').forEach(pick => {
      pick.onclick = () => {
        if (edHost.editable() && !mineOn() && !sheetGig() && !trying && !followedPane && !viewing)
          chordPanel(sym, section, pick.hasAttribute('data-section-grip'));
        else draw();
      };
    });
  };
  chordRedraw = draw;
  draw();
}
function chordPanel(sym: string, section: string | null, force = false, targets?: (string | null)[]) {
  const multi = targets && targets.length > 1 ? targets : null;
  let scope: string | null = section && (force || sheet.chords.some(g => g.n === sym && g.s === section)) ? section : null;
  let editing: FretEditor | null = null, draft: Grip | null = null;
  // A slash chord lists the shapes with its bass note lowest first.
  const fc = findChord(sym) ?? findChord(sym.replace(/\/[A-G][#b♯♭]?$/, ''));
  const lib = fc ? library(fc.r, fc.k, (fc as any).bass) : [];
  let fam = 'Alle';
  const body = inspector(sym, () => { chordRedraw = null; dockInsp(false) });
  dockInsp(true);
  const draw = () => {
    const r = resolve(sym, scope, sheet.chords, song);
    const picked = r.source === 'song' || r.source === 'section';
    const scopeLabel = multi ? tn('uiLiedjes.kolommenAantal', multi.length) : scope ? `${uiText('uiLiedjes.alleen')} ${scope}` : uiText('uiLiedjes.ditLiedje');
    const srcTxt = r.source === 'section' ? `${uiText('uiLiedjes.gekozenVoor')} ${esc(scope)}.` : r.source === 'song' ? uiText('uiLiedjes.gekozenVoorDitLiedje2')
      : r.source === 'text' ? uiText('uiLiedjes.uitDeGreeptabelInDe3') : r.source === 'library' ? uiText('uiLiedjes.voorstelNogNietGekozenTik')
      : fc ? uiText('uiLiedjes.geenGreepGevondenMaakHem') : uiText('uiLiedjes.ditAkkoordKenIkNiet');
    const simple = (r.grip?.dropped?.length ? ` ${uiText('uiLiedjes.vereenvoudigdZonder2')} ${esc(new Intl.ListFormat(locale(), { type: 'conjunction' }).format(r.grip.dropped))}.` : '') +
      (r.grip?.nobass ? ` ${uiText('uiLiedjes.zonderBasnoot2')} ${esc(r.grip.nobass)}${uiText('uiLiedjes.geenSpeelbareGreepMetDie')}` : '');
    inspTitle(showChord(sym, notation()) + (multi ? ` · ${tn('uiLiedjes.kolommenAantal', multi.length)}` : scope ? ` · ${scope}` : ''));
    body.innerHTML = (multi ? `<p class="small">${uiText('uiLiedjes.geldtVoor2')} ${multi.map(t => esc(t ?? uiText('uiLiedjes.heleLiedje2'))).join(', ')}.</p>` : section ? `<div class="seg" role="group" aria-label="${uiAttribute('uiLiedjes.geldtVoor')}"><button class="${!scope ? 'on' : ''}" data-scope="">${uiText('uiLiedjes.heleLiedje')}</button><button class="${scope ? 'on' : ''}" data-scope="1">${uiText('uiOpnames.alleen')} ${esc(section)}</button></div>` : '') +
      `<p class="small">${srcTxt}${simple}</p><div class="detail"></div>` +
      `<div class="row acts">${editing ? `<button class="pri" data-a="savedraft">${uiText('uiLiedjes.gebruikVoor')} ${esc(scopeLabel)}</button><button data-a="canceledit">${uiText('firstsub.cancel')}</button>`
        : `<button data-a="edit">${uiText('uiLiedjes.zelfAanpassen')}</button>${picked ? `<button data-a="clear">${uiText('uiLiedjes.keuzeWissen')}</button>` : ''}`}</div>` +
      // No Weergave fold here (S53): hand and dot labels live in Ik → Instellingen → Grepen en akkoorden.
      (lib.length && !editing ? `<h3>${uiText('uiLiedjes.bibliotheek')}</h3><p class="small">${uiText('uiLiedjes.tikEenGreepOmHem')} ${esc(scopeLabel)}.</p><div class="vgrid">${gridHtml(lib, fam, r.grip, showChord(sym, notation()))}</div>` : '');
    const det = body.querySelector<HTMLElement>('.detail')!;
    if (editing) { editing = new FretEditor(det, draft ?? r.grip ?? blankGrip(sym), g => { draft = g }) }
    else if (r.grip) {
      // Versieringen are optional extra notes on this chord, at most two, kept in the song text
      // (DESIGN §4). Nothing in that list changes the chord or its grip: choosing another grip is
      // the Bibliotheek and Zelf aanpassen below, a different chord is a change in the text.
      const grip = r.grip, now = () => parseSong(src().value);
      new Detail(det, { ...grip, n: showChord(sym, notation()) }, () => {}, {
        song: {
          saved: () => new Set(songOrn(now(), sym, grip).fit.map(ornKey)),
          stale: () => songOrn(now(), sym, grip).stale.map(n => ['E', 'A', 'D', 'G', 'B', 'e'][n.s] + n.f),
          lock: ornLock,
          toggle: n => {
            const before = src().value, cur0 = cur, after = toggleOrn(before, now(), sym, n);
            if (after === before) return;
            const on = after.length > before.length;
            textEdit(after); draw();
            undoToast(on ? `${uiText('uiLiedjes.versieringBij')} ${sym} ${uiText('uiLiedjes.staatAanVoorDeBand')}` : uiText('uiLiedjes.versieringWeggehaald', { chord: sym }), () => {
              if (cur !== cur0 || src().value !== after) { toast(uiText('uiLiedjes.kanNietMeerDeTekst')); return }
              textEdit(before); chordRedraw?.();
            }, 6000);
          },
        },
      });
    }
    else det.innerHTML = '';
  };
  const use = (g: Grip, label?: string) => {
    saveSheet(chords => (multi ?? [scope]).reduce((c, t) => pick(c, sym, g, t), chords), uiText('uiLiedjes.wijzigingIn', { what: label ?? `${sym}${uiText('uiLiedjes.greepGekozen')}`, where: multi ? tn('uiLiedjes.kolommenAantal', multi.length) : scope ? scope : uiText('uiLiedjes.ditLiedje') }));
    if (multi) { gmSel = null; gmPaint() }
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
    if (a === 'clear') { saveSheet(chords => pick(chords, sym, null, scope), `${sym}: keuze gewist.`); draw() }
  };
  // No grip anywhere: open straight in the fret editor (Zelf een greep maken).
  if (!resolve(sym, scope, sheet.chords, song).grip) editing = {} as any;
  draw();
  chordRedraw = draw;
}
let chordRedraw: (() => void) | null = null;
/** One edit of the band's text from a panel, in the sheet's and editor's undo history (set in init); the panel shows its own undo toast. */
let textEdit: (next: string) => void = next => applySource(next);

// While a chord is being edited the sheet isn't needed: the chord panel takes
// the sheet pane's place (wide screens, sheet pane shown); otherwise it stays a side panel.
let dockRO: ResizeObserver | null = null;
function dockInsp(on: boolean) {
  const insp = $('insp'), prev = document.querySelector<HTMLElement>('#vSongs .prev');
  const ok = on && !!prev && view.prev && !narrow() && $('vSongs').classList.contains('active');
  insp.classList.toggle('dock', ok);
  document.body.classList.toggle('insp-dock', ok);
  dockRO?.disconnect(); dockRO = null;
  if (!ok) { insp.style.cssText = ''; return }
  const place = () => { const r = prev!.getBoundingClientRect(); insp.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px` };
  dockRO = new ResizeObserver(place); dockRO.observe(prev!); dockRO.observe(document.body);
  place();
}
on('settings', () => { rerender(); if (inspectorOpen() && chordRedraw) chordRedraw() });

// ---------- conflicts ----------
async function applyLaneMerge(current:Doc, body:string, rebased=false) {
  if(cur?.kind!=='band')return;
  sheet=current.sheet??{id:null,rev:0,chords:[]};
  cur.rev=current.rev; savedAt=current.updated_at; saved=current.body;
  conflict=null; laneConflict=null; closeConflict();
  const pos=src().selectionStart;
  src().value=body; src().setSelectionRange(pos,pos); dirty=body!==saved;
  rerender(); highlight();
  if(dirty)await save({rebased});
  else {removeStored(LS_DRAFT()+docId(cur));status('Bandversie geladen.')}
}
function closeConflict() {
  const d=$<HTMLDialogElement>('conflict');
  if(d.open)d.close();
  d.hidden=true;
  $('confDiff').replaceChildren(); $('confLines').replaceChildren();
  $('resolveSong').hidden=true;
  laneConflict=null;
}
function showConflict(current: Doc, lanes:LaneMerge|null=null) {
  laneConflict=lanes;
  conflict=current;
  const d=$<HTMLDialogElement>('conflict'), mine=lanes?.mine??src().value, theirs=lanes?.theirs??current.body;
  $('conflictT').textContent=tr('songs.concurrentSave',{name:current.updated_by||uiText('uiLiedjes.eenBandlid'),time:editTime(current.updated_at)})+
    (lanes?' '+tr('songs.concurrentParts',{parts:lanes.conflicts.join(', ')}):'');
  $('cMine').textContent=lanes?uiText('uiLiedjes.mijnPartij'):tr('songs.conflictMine');
  $('cTheirs').textContent=lanes?tr('songs.theirPart'):tr('songs.conflictTheirs');
  $('confDiff').innerHTML=diffHtml(diffSong(mine,theirs));
  const lines=$('confLines'), toggle=$('cMerge');
  lines.hidden=true;
  toggle.hidden=mine===theirs;
  toggle.setAttribute('aria-expanded','false');
  toggle.onclick=()=>{
    lines.hidden=!lines.hidden;
    toggle.setAttribute('aria-expanded',String(!lines.hidden));
    if(!lines.hidden)chooseLines(lines,mine,theirs,body=>{
      if(conflict===current)void applyLaneMerge(current,body,true);
    });
  };
  $('resolveSong').hidden=true;
  d.hidden=false;
  if(!d.open){
    overlay({kind:'panel',root:d,head:d.querySelector<HTMLElement>('.confHead')!,focusHeading:true});
    d.onclose=()=>{
      if(d.open)return;
      d.hidden=true;
      $('resolveSong').hidden=!conflict||view.edit;
    };
  }
  status(uiText('uiLiedjes.nietOpgeslagenConflict'), true);
  mascot('shake');
}

// ---------- polling ----------
export async function poll() {
  if (document.hidden || !app.me || !$('vSongs').classList.contains('active')) return;
  refreshList();
  if (cur?.kind !== 'band' || dirty || saving || conflict || viewing || trying || replaying || gripsWaiting()) return;
  const c = cur, rev = c.rev, sheetRev = sheet.rev;
  const r = await api<Doc>('GET', `/api/songs/${docId(c)}`);
  if (!r.ok || cur !== c || dirty || saving || viewing || trying || c.rev !== rev || sheet.rev !== sheetRev) return;
  if (c.v && r.j.version_of !== c.id) return;
  c.resolved = c.v || r.j.band_version;
  const sh = r.j.sheet;
  const gripsMoved = !!sh && (sh.id !== sheet.id || sh.rev !== sheet.rev), textMoved = !(r.j.rev === c.rev && r.j.body === saved);
  // Played along or on Podium: the sheet never changes mid-song (J11 §5, leader 23 Dec).
  if ((gripsMoved || textMoved) && performingOpen()) { holdNews({ doc: r.j, take: () => takeDoc(c, r.j) }); return }
  if (held?.doc) dropNews();
  takeDoc(c, r.j);
}
/** A band version of the open song reaches the page: grips and text, as poll() found them. */
function takeDoc(c: Extract<Cur, { kind: 'band' }>, d: Doc) {
  if (cur !== c || dirty || saving || conflict || viewing || trying) return;
  const sh = d.sheet;
  if (sh && (sh.id !== sheet.id || sh.rev !== sheet.rev)) { sheet = { id: sh.id, rev: sh.rev, chords: sh.chords }; rerender(); chordRedraw?.() }
  if (d.rev === c.rev && d.body === saved) return;
  const sel = [src().selectionStart, src().selectionEnd];
  c.rev = d.rev; savedAt=d.updated_at; setText(d.body);
  if (!caretBack()) src().setSelectionRange(sel[0], sel[1]);
  status(`${uiText('uiLiedjes.bijgewerktDoor')} ${d.updated_by || uiText('uiLiedjes.iemandAnders')}.`);
  mascot('nod');
}

// ---------- a band change while the song is played (J11 §5) ----------
// Leader 23 Dec ("Rustige regel, wijziging pas na het nummer"): someone saves
// the song while this device plays it along (Meespelen) or performs it on
// Podium. The sheet does not reflow mid-song: a quiet line names who changed
// it, with Tonen. The change arrives on Tonen, when playback stops, when
// Podium closes, or at the next song of the set. Nothing is stored: a reload
// reads the band's version as usual.
/** The open song is on Podium (not a set entry) or Meespelen plays it. */
function performingOpen() { return (!$('stage').hidden && !curEntry()) || alongPlaying() }
/** The waiting change: the open song's doc (take), or a set entry on Podium (entry, at queue index i). */
let held: { doc?: Doc; take?: () => void; entry?: { i: number; from: SetEntry; next: SetEntry } } | null = null, heldT = 0;
function newsLine() {
  let el = document.getElementById('songNews');
  if (!el) {
    el = document.createElement('div');
    el.id = 'songNews'; el.className = 'note songnews'; el.setAttribute('role', 'status'); el.hidden = true;
    el.addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-news=show]')) showNews() });
  }
  // On Podium it sits in the status row above the sheet; on the song page above the sheet.
  const home = $('stage').hidden ? $('coEdit') : null;
  if (home) { if (el.nextElementSibling !== home) home.before(el) } else if (el.parentElement?.id !== 'stageStatus') $('stageStatus').prepend(el);
  return el;
}
function holdNews(h: NonNullable<typeof held>, by = h.doc?.updated_by ?? '') {
  held = h;
  const el = newsLine();
  el.innerHTML = `<span>${esc(tr('songs.changedBy', { name: by || uiText('uiLiedjes.eenBandlid') }))}</span> <span aria-hidden="true">·</span> <button type="button" class="sm lnk" data-news="show">${esc(tr('songs.changedShow'))}</button>`;
  el.hidden = false;
  // Playback stopped or Podium closed: the change comes in by itself.
  clearInterval(heldT);
  heldT = window.setInterval(() => {
    if (!held) return;
    // Another song opened meanwhile: that one is read as it is.
    if (held.doc && (cur?.kind !== 'band' || docId(cur) !== held.doc.id)) { dropNews(); return }
    if (held.take && !performingOpen()) { showNews(); return }
    newsLine(); // Podium opened or closed: the line moves along
  }, 400);
}
function dropNews() {
  held = null; clearInterval(heldT);
  const el = document.getElementById('songNews');
  if (el) el.hidden = true;
}
/** Tonen, the end of playback or the next song: the waiting change is shown now. */
function showNews() {
  const h = held;
  dropNews();
  if (h?.take) h.take();
  if (!h?.entry) return;
  const { i, from, next } = h.entry;
  if (i >= 0 && queue?.[i] === from) queue[i] = next;
  else if (i < 0 && soloEntry === from && next.kind === 'song') soloEntry = next;
  else return;
  if (!$('stage').hidden) stageRender();
}
/** A set on Podium (or a song presented in Samen): a song of it changed. The one on show waits; the others change now. */
async function entryNews(path?: string) {
  const id = +(/^\/api\/songs\/(\d+)$/.exec(path ?? '')?.[1] ?? 0);
  if (!id || $('stage').hidden) return;
  const list = queue ?? (soloEntry ? [soloEntry] : []);
  if (!list.some(x => x.kind === 'song' && (x.version || x.id) === id)) return;
  const r = await api<Doc>('GET', `/api/songs/${id}`, undefined, true);
  if (!r.ok || $('stage').hidden) return;
  const d = r.j;
  (queue ?? (soloEntry ? [soloEntry] : [])).forEach((x, i) => {
    if (x.kind !== 'song' || (x.version || x.id) !== id) return;
    const chords = d.sheet?.chords ?? x.chords;
    if (x.body === d.body && JSON.stringify(x.chords) === JSON.stringify(chords)) return;
    const next: SetEntry = { ...x, body: d.body, chords, rev: d.rev, title: d.title || x.title };
    if (x === curEntry()) {
      if (queue) holdNews({ entry: { i, from: x, next } }, d.updated_by);
      else if (soloEntry === x) holdNews({ entry: { i: -1, from: x, next } }, d.updated_by);
    } else if (queue) queue[i] = next;
  });
}

// ---------- info + history (inspector) ----------
function startImport(existing: boolean, file?: File, pasted?: string, search = false, linksOnly=false, cover?:ReturnType<typeof coverQuery>) {
  const target = cur, original = src().value, who = app.me;
  const revision = target?.kind === 'band' ? target.rev : null;
  const destination = who ? `${uiText('rail.band')} `+who.workspace.name : uiText('uiLiedjes.alleenDitApparaat');
  importDialog({
    destination, search, linksOnly, cover,
    karaoke:existing?karaokeLink(song.title,song.artist):undefined,
    attach:existing&&!viewing ? url=>{
      if(!target||target!==cur||src().value!==original||viewing||conflict||app.me?.id!==who?.id||
        target.kind==='band'&&target.rev!==revision)throw new Error(uiText('uiLiedjes.hetLiedjeIsGewijzigdOpen'));
      addMeta(uiText('talk.fmtLink'),url);
      toast(linkName(url)+' toegevoegd.',3000,'nod');
    }:undefined,
    current: existing && target && !viewing && original.trim() !== NEW_SONG.trim()
      ? { body: original, picks: sheet.chords, destination: target.kind==='band' ? destination : uiText('uiLiedjes.alleenDitApparaat') } : undefined,
    async apply(body, merge, fromSearch) {
      if (app.me?.id !== who?.id || app.me?.workspace.id !== who?.workspace.id) throw new Error(uiText('uiLiedjes.jeAanmeldingIsVeranderdOpen'));
      if (creating || saving || conflict || dirty) throw new Error(uiText('uiLiedjes.bewaarEerstJeWijzigingenOf'));
      if (!merge) {
        if (who) {
          const r = await api<Doc>('POST','/api/songs',{ body });
          if (!r.ok) throw new Error(uiText('uiLiedjes.aanmakenLukteNietControleerJe'));
          if(cover)$<HTMLInputElement>('sFind').value='';
          await openBand(r.j.id);
          if(fromSearch&&cur?.kind==='band'&&cur.id===r.j.id&&app.me?.id===who.id){
            renderNow();
            coverFollowup();
          }
        } else {
          const s = { lid: uid(), body, t: Date.now() };
          local.unshift(s);
          if (!saveLocal()) { local.shift(); throw new Error(uiText('uiLiedjes.lokaleOpslagVolKopieerJe')) }
          openLocal(s.lid);
        }
      } else {
        if (!target || target !== cur || viewing || src().value !== original || (target.kind==='band' && target.rev !== revision)) throw new Error(uiText('uiLiedjes.hetLiedjeIsGewijzigdOpen2'));
        if (target.kind === 'band') {
          const picks = sheet.chords;
          const r = await api<Doc>('PUT','/api/songs/'+target.id,{ body, base: revision, checkpoint: true, sheet: sheetForEdit(original,body) });
          if (r.status===409) throw new Error(uiText('uiLiedjes.iemandHeeftHetLiedjeGewijzigd'));
          if (!r.ok) throw new Error(uiText('uiLiedjes.bewarenLukteNietControleerJe'));
          await openBand(target.id,false);
          setPanes({edit:true,tab:'text'});
          // The import's own review came first; the save gets the band's one tap back (J11 row 17).
          const label = uiText('bandEdit.imported'), now = r.j.rev;
          bandToast(label, async () => {
            const c = cur;
            if (c?.kind !== 'band' || c.id !== target.id || c.rev !== now || dirty || saving || trying || viewing) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje2'), 6000, 'shake'); return }
            src().value = original;
            const u = await commitBand({ body: original, chords: picks, kind: 'text', label: uiText('copy.undone', { label }) });
            if (!u.ok) { if (cur === c) src().value = r.j.body; if (u.status === 409 && u.current) showConflict(u.current); else toast(uiText('firstday.undoFail'), 5000, 'shake'); rerender(); return }
            rerender(); toast(uiText('uiLiedjes.ongedaanGemaaktAlsNieuweVersie'), 4000);
          });
          return;
        } else {
          const s = local.find(x=>x.lid===target.lid);
          if (!s) throw new Error(uiText('uiLiedjes.ditLiedjeIsVerwijderd'));
          const grips = renamedPicks(parseSong(original), parseSong(body), sheet.chords);
          const old = { ...s };
          s.grips = grips; s.body = body; s.t = Date.now();
          if (!saveLocal()) { Object.assign(s,old); throw new Error(uiText('uiLiedjes.lokaleOpslagVolKopieerJe')) }
          openLocal(s.lid);
        }
      }
      setPanes({edit:true,tab:'text'});
      if(!fromSearch)toast(uiText('uiLiedjes.geimporteerdControleerDeTekstEn'),5000,'nod');
    }
  },file,pasted);
}

// Reuse the song's existing tools after a lookup. The prompt belongs to
// this sheet and disappears when dismissed or on leaving the sheet.
function coverFollowup(){
  document.getElementById('coverNext')?.remove();
  const bar=document.createElement('div');
  bar.id='coverNext';
  bar.dataset.key=docKey();
  bar.className='row';
  bar.innerHTML=`<span role="status">${tr('cover.saved')}</span>
    <button class="sm" data-cover-sources>${icon('link')} ${tr('songs.sources')}</button>
    <button class="sm" data-cover-fill>${icon('chords')} ${tr('cover.fill')}</button>
    <button class="sm" aria-label="${tr('cover.close')}">${icon('x')}</button>`;
  bar.onclick=e=>{
    const button=(e.target as Element).closest('button');
    if(!button||bar.dataset.key!==docKey())return;
    if(button.hasAttribute('data-cover-sources'))bronnenPanel('koppelen');
    else if(button.hasAttribute('data-cover-fill')){closeInspector();bar.remove();void fillStart({},undefined,undefined,'both')}
    else bar.remove();
  };
  $('songTitleRow').parentElement!.append(bar);
}

export type BronPart = 'luisteren' | 'koppelen';
/**
 * The one Bronnen panel (docs/UX.md): Luisteren (recordings.ts: links,
 * takes, tracks) above Koppelen (bronnen.ts: one slot per service). A song
 * on this device only, or someone signed out, keeps the import field.
 */
export function bronnenPanel(part: BronPart = 'luisteren', back?: () => void) {
  const c = cur;
  const chips = $('sourceChips');
  if (c?.kind !== 'band' || !app.me) {
    if (!$('sourceLinks').childElementCount) { linkPop($('sRecBtn')); return }
    const b = inspector(uiText('songs.sources'), () => $('sPrepare').append(chips));
    const add = document.createElement('button');
    add.textContent = uiText('uiLiedjes.linkToevoegen');
    add.onclick = () => { closeInspector(); linkPop($('sRecBtn')) };
    b.replaceChildren(chips, add);
    return;
  }
  const watch = new AbortController();
  const b = inspector(`${uiText('uiLiedjes.bronnenVan')} ${song.title || uiText('uiLiedjes.ditLiedje')}`, () => {
    watch.abort();
    $('sPrepare').append(chips);
  });
  b.innerHTML = `<nav class="bron-parts row" aria-label="${uiAttribute('uiLiedjes.delenVanBronnen')}">${back ? `<button class="sm" data-back-fill data-tip="${uiAttribute('uiLiedjes.terugNaarHetVoorstelIn')}">${uiText('uiLiedjes.aanvullen')}</button>` : ''}<button class="sm" data-part="luisteren">${icon('wave')} ${uiText('firstchannel.listen')}</button><button class="sm" data-part="koppelen">${icon('link')} ${uiText('invite.link')}</button></nav>
    <section class="bron-part" data-part="luisteren" aria-labelledby="bronPL"><h3 id="bronPL">${uiText('firstchannel.listen')}</h3><div id="sRecs" class="sRecs"></div><div id="songVideos"></div></section>
    <section class="bron-part" data-part="koppelen" aria-labelledby="bronPK"><h3 id="bronPK">${uiText('invite.link')}</h3><div class="bron-card"></div></section>`;
  // Videos, recordings and the link chips above Koppelen can settle in
  // any order. Keep the requested section in view through those changes,
  // stopping immediately when the reader takes over or the panel closes.
  const listen = b.querySelector<HTMLElement>('section[data-part=luisteren]')!;
  const link = b.querySelector<HTMLElement>('section[data-part=koppelen]')!;
  const align = () => link.scrollIntoView({ block: 'start' });
  const sizes = new ResizeObserver(align);
  const stop = () => sizes.disconnect();
  watch.signal.addEventListener('abort', stop, { once: true });
  for (const ev of ['wheel', 'touchmove', 'keydown', 'pointerdown']) {
    b.addEventListener(ev, stop, { passive: true, signal: watch.signal });
  }
  const go = (p: BronPart) => {
    stop();
    if (p === 'luisteren') { listen.scrollIntoView({ block: 'start' }); return }
    align();
    sizes.observe(listen);
  };
  b.querySelector('nav')!.addEventListener('click', e => {
    if ((e.target as Element).closest('[data-back-fill]')) { if (cur === c) { closeInspector(); back?.() } return }
    const t = (e.target as Element).closest<HTMLElement>('[data-part]');
    if (t) go(t.dataset.part as BronPart);
  });
  const card = b.querySelector<HTMLElement>('.bron-card')!;
  const info = band.find(x => x.id === c.id);
  card.insertAdjacentHTML('beforebegin', originLine(info?.origin, info?.origin_at));
  b.querySelector('#bronPL')!.after(chips);
  // A chart as PDF (M29): for the band, read on Podium by whoever picks it.
  if (full() && !bandReadonly()) {
    const add = document.createElement('button');
    add.className = 'sm'; add.id = 'pdfAdd';
    add.innerHTML = `${icon('file')} ${esc(tr('pdfRead.add'))}`;
    add.dataset.tip = tr('pdfRead.addHint');
    add.onclick = () => pickPdf(c.id);
    chips.after(add);
  }
  mountVideos(b.querySelector<HTMLElement>('#songVideos')!, c.id);
  void listenInto(b.querySelector<HTMLElement>('#sRecs')!);
  sourcesCard(card);
  if (part === 'koppelen') go(part);
}

/** Bronnen's Koppelen part for the open band song (bronnen.ts). */
function sourcesCard(into: HTMLElement) {
  const c = cur;
  if (c?.kind !== 'band' || !app.me) return;
  const who = owner();
  openSources({
    key: who + '.' + docId(c),
    body: () => cur === c ? src().value : '',
    readonly: () => cur !== c || owner() !== who ? uiText('uiLiedjes.openHetLiedjeOpnieuw') : viewing ? uiText('uiLiedjes.jeBekijktEenOudereVersie2') :
      !full() || app.me?.band_status?.state === 'readonly' ? uiText('uiLiedjes.jeKuntDeBronnenBekijken') : '',
    async commit(change, label) {
      if (cur !== c || owner() !== who || viewing) return uiText('uiLiedjes.openHetLiedjeOpnieuw');
      if (dirty || saving || conflict) return uiText('uiLiedjes.bewaarEerstJeWijzigingenAan');
      const from = src().value, to = change(from);
      if (to === from) return '';
      src().value = to;
      const r = await commitBand({ body: to, base: c.rev, kind: 'text', label });
      if (r.ok) return '';
      // Only source lines were at stake: undo them and load the newer song.
      if (cur === c && src().value === to) src().value = from;
      if (r.status === 409) {
        await poll();
        return uiText('uiLiedjes.iemandHeeftHetLiedjeIntussen');
      }
      return uiText('uiLiedjes.bewarenLukteNietControleerJe');
    },
    async tryText(change, wat, label) {
      if (cur !== c || owner() !== who || viewing) return false;
      return textTrial(wat, label, change);
    },
    async revisions() {
      const r = await api<RevInfo[]>('GET', `/api/songs/${docId(c)}/revisions`, undefined, true);
      return r.ok && Array.isArray(r.j) ? r.j : [];
    },
    // Tekst of akkoorden zoeken: the editor's proposal with both source cards (A11).
    importText() { closeInspector(); void fillStart({}, undefined, undefined, 'both') },
    // A chart from the catalogue, section by section in the editor's proposal.
    reviewChart(chart) { closeInspector(); void fillStart({}, { chords: { list: [{ id: `cat:${chart.source}:${chart.id}`, label: `${chart.source} · ${chart.id}`, chart: chartFromProgression(chart) }], pick: `cat:${chart.source}:${chart.id}` } }, undefined, 'chords') },
    karaoke: () => karaokeLink(song.title, song.artist),
    async rejections() {
      const r = await api<{ chart: string }[]>('GET', `/api/songs/${docId(c)}/chart-rejections`, undefined, true);
      return r.ok && Array.isArray(r.j) ? r.j.map(x => x.chart) : null;
    },
    async reject(chart, on) {
      if (cur !== c) return uiText('uiLiedjes.openHetLiedjeOpnieuw');
      const r = await api(on ? 'POST' : 'DELETE', `/api/songs/${docId(c)}/chart-rejections`, { chart }, true);
      return r.ok ? '' : uiText('uiLiedjes.bewarenLukteNietControleerJe');
    },
    typeChords() {
      if (cur !== c) return;
      closeInspector(); setMode('edit');
      // The cursor on the first line under the first section header: chords go above the lyrics there.
      const text = src().value, m = /^\[[^\]\n]*\][^\n]*\n?/m.exec(text);
      const at = m ? m.index + m[0].length : text.length;
      src().setSelectionRange(at, at); src().focus();
      toast(uiText('uiLiedjes.typDeAkkoordenOpEen'), 6000);
    },
  }, into);
}

// ---------- Op leerlijst van… (lids only) ----------
// Whose Leerlijst a song is on (GET /api/leerlijsten/liedjes, names only),
// on the song page next to Bezetting and in Liedacties. Kept for 30 s.
let learnOwners: Record<string, string[]> | null = null, learnAt = 0;
async function learnOwnersOf(id: number): Promise<string[]> {
  if (!learnOwners || Date.now() - learnAt > 30000) {
    learnAt = Date.now();
    const r = await api<Record<string, string[]>>('GET', '/api/leerlijsten/liedjes', undefined, true);
    learnOwners = r.ok ? r.j : {};
  }
  return learnOwners[id] ?? [];
}
// W30: a lid sees it on the page, in the study row: whose list the song is on, or
// *Op leerlijst…* when it is on nobody's; one tap opens the assign dialog (R1 with a stand-in).
function drawLearnOf(who: string[]) {
  const b = $('sLearnOf');
  b.innerHTML = who.length ? `${icon('people')}<span>${esc(uiText('songs.learnOf', { names: who.join(', ') }))}</span>` : `${icon('people')}<span>${esc(uiText('context.assign'))}</span>`;
  b.setAttribute('aria-label', who.length ? `${uiText('uiLiedjes.opLeerlijstVan')} ${who.join(', ')}` : uiText('context.assign'));
}
async function learnOf(id?: number) {
  const b = $('sLearnOf');
  if (!id || !may('beheer') || bandReadonly()) { b.hidden = true; return }
  // What is known now first, so the row does not jump when the names arrive.
  drawLearnOf(learnOwners?.[id] ?? []); b.hidden = false;
  const who = await learnOwnersOf(id);
  if (cur?.kind !== 'band' || cur.id !== id) return;
  drawLearnOf(who);
}
function assignHere(id: number) {
  void assignSong(id, band.find(s => s.id === id)?.title || uiText('uiLiedjes.liedje')).then(() => { learnOwners = null; void learnOf(cur?.kind === 'band' ? cur.id : undefined) });
}

/** Tekst importeren (AANVULLEN.md A11): the editor's proposal with the words' card; the whole importer is one tap from there. */
function importLyrics() { if (app.me && !viewing) { closeInspector(); void fillStart({}, undefined, undefined, 'lyrics') } else startImport(true) }
// One page menu at both widths. An action in the header does not recur here.
// Deel dit nummer on a phone (bandsession.ts): the phone's song header has no Samen button
// while no session runs, so the action heads the song's ⋯ sheet there.
let shareItem: (() => CtxItem | undefined) | undefined;
export const offerShare = (f: () => CtxItem | undefined) => { shareItem = f };
function pageActions(): CtxItem[] {
  const c = cur;
  if (!c) return [];
  const phone = phoneWidth(), id = c.kind === 'band' ? c.id : 0;
  // A verb the page shows is not repeated here (J99); one it hides (CSS at this width, a fold,
  // a closed row) is. Measured on screen, not from the hidden attribute (W30), so an audit
  // never counts a proxy nobody can see.
  const offered = (key: string) => {
    const b = document.getElementById(key);
    return !!b && !b.hidden;
  };
  const onPage = (key: string) => {
    const b = document.getElementById(key);
    return !!b && !b.hidden && b.checkVisibility() && b.getClientRects().length > 0;
  };
  const played = id && full() ? playedSummary(drawFacts)?.get(id) : undefined;
  const count = (key: string) => document.querySelector('#' + key + ' .tkn')?.firstChild?.textContent?.trim();
  const badge: Record<string, string | undefined> = {
    talk: count('sTalk'), sources: $('sRecBtn').querySelector('.tkn')?.textContent?.trim(), played: played ? played.n + '×' : undefined,
  };
  const has = (a: string) => {
    switch (a) {
      case 'print': return !onPage('sPrint');
      case 'talk': return offered('sTalk') && !onPage('sTalk');
      case 'sources': return offered('sRecBtn') && !onPage('sRecBtn');
      case 'mynotes': return !!id && ownCount(id) > 0;
      case 'played': return !!id && full();
      case 'practice': return !!id && !!app.me && !onPage('sPractice');
      case 'train': return !!id && !!app.me && !onPage('sTrain');
      case 'learn': return !!id && !onPage('sLearnOf');
      case 'toband': return !id && !!app.me;
      case 'otherband': return !!id && (!!copyTargets().length || full());
      case 'tags': case 'reserve': return !!id && full();
      case 'setlist': case 'merge': case 'versions': case 'scat': case 'link': return !!id;
      default: return true;
    }
  };
  const run: Record<string, () => unknown> = {
    print: doPrint, setlist: () => addToSetMenu(id), tags: () => tagsFor(id), reserve: () => toggleReserve(id, song.title || tr('songs.untitled')),
    played: () => {
      const b = inspector(song.title || uiText('chart.this'));
      b.innerHTML = '<div data-played></div>';
      void playedInto(b.firstElementChild as HTMLElement, id);
    },
    sources: () => bronnenPanel(), lyrics: importLyrics,
    mynotes: () => ownNotesPanel(), practice: () => $('sPractice').click(), train: () => nav(`/oefenen?bron=song:${id}`),
    learn: () => assignHere(id), tune: () => openTuner(song.meta.tuning || '', song.title),
    talk: () => $('sTalk').click(), merge: () => pickMerge(id), versions: versionsPanel,
    link: () => navigator.clipboard?.writeText(location.origin + pagePath('/liedjes/' + id)).then(() => toast(uiText('context.copied'))),
    scat: () => {
      if (c.kind !== 'band') return;
      const b = inspector(uiText('uiLiedjes.delenZonderTekst2'));
      b.innerHTML = `<p>${uiText('uiLiedjes.eenOpenbareLinkMetAkkoorden')}</p>
        <div class="row"><label>${uiText('uiLiedjes.geldig')} <select data-scat-days><option value="0">${uiText('live.always')}</option><option value="7">7 dagen</option><option value="30">${uiText('live.30d')}</option></select></label>
        <button data-a="scat">${uiText('uiAgenda.linkMaken')}</button></div><div id="scatOut" style="display:grid;gap:4px;overflow-wrap:anywhere" hidden></div>`;
      const btn = b.querySelector('button')!;
      btn.onclick = () => shareScat(c.id, btn, $('scatOut'), +b.querySelector('select')!.value, c.v);
    },
    chordpro: () => {
      const b = inspector('ChordPro');
      b.innerHTML = chordProButtons();
      b.onclick = e => { const t = (e.target as Element).closest<HTMLElement>('[data-a]'); if (t) chordProAction(t.dataset.a, src().value, create) };
    },
    toband: async () => {
      if (cur?.kind !== 'local') return;
      const lid = cur.lid, ls = local.find(x => x.lid === lid);
      const r = await api<Doc>('POST', '/api/songs', { body: src().value });
      if (!r.ok) { toast(uiText('uiLiedjes.delenMetDeBandLukte')); return }
      local = local.filter(s => s.lid !== lid); saveLocal(); dirty = false;
      band.push(r.j); await openBand(r.j.id);
      if (ls?.grips?.length) await saveSheet(() => ls.grips!);
      toast(uiText('musicMsg.sharedWithBand'), 5000, 'nod');
    },
    del: () => {
      const b = inspector(uiText('uiLiedjes.liedjeVerwijderen'));
      b.innerHTML = `<p>${esc(song.title || uiText('chart.this'))} ${uiText('uiLiedjes.verwijderen')}${id ? ` ${uiText('uiLiedjes.voorDeHeleBand')}` : ` ${uiText('uiLiedjes.vanDitApparaat')}`}?</p>
        <div class="row"><button data-cancel>${uiText('firstsub.cancel')}</button><button class="danger" data-a="del">${uiText('setlist.really')}</button></div>`;
      b.querySelector<HTMLElement>('[data-cancel]')!.onclick = closeInspector;
      b.querySelector<HTMLElement>('[data-a=del]')!.onclick = async () => {
        if (!cur || cur !== c) return;
        if (cur.kind === 'band') {
          const id = cur.id, r = await api('DELETE', `/api/songs/${id}`);
          // 404: already gone (another tab, a bandmate) or not this band's: drop it here too.
          if (!r.ok && r.status !== 404) { toast(uiText('uiLiedjes.verwijderenLukteNiet')); return }
          band = band.filter(s => s.id !== id); removeStored(LS_DRAFT() + id);
        } else { const lid = cur.lid; local = local.filter(s => s.lid !== lid); saveLocal() }
        cur = null; dirty = false; closeInspector(); showSong(false); history.pushState(null, '', '/liedjes');
        toast(uiText('musicMsg.deleted')); drawList(); openFirst();
      };
    },
  };
  const item = (a: SongAct): CtxItem => {
    const hint = a.id === 'learn' && learnOwners?.[id]?.length ? `${uiText('uiLiedjes.nu')} ` + learnOwners[id].join(', ') : a.hint;
    if (a.id === 'reserve') return { action: a.id, label: a.label, icon: a.icon, hint: tr(isReserve(id) ? 'reserve.menuOffHint' : 'reserve.menuOnHint'), on: isReserve(id), run: () => { if (cur === c) void run.reserve() } };
    return { action: a.id, label: a.label, icon: a.icon, hint, badge: badge[a.id], danger: a.danger,
      ...(a.id === 'otherband' ? { sub: otherBandSub(id, full() ? () => { if (cur === c) void shareCard(phone ? document.querySelector<HTMLElement>('#vSongs .objmore')! : $('sInfo'), 'song', id, song.title) } : undefined) }
        : { run: () => { if (cur === c) void run[a.id]() } }) };
  };
  const items: CtxItem[] = [];
  const groups = songGroups('page', { lid: !!id && may('beheer'), plays: myPlays(), has, readonly: !!id && bandReadonly() });
  // On a phone the study row is hidden (integ-92): its verbs head the sheet (studyFirst).
  const shown = phone && id ? studyFirst(groups) : groups;
  let afterStudy = 0;
  for (const g of shown) {
    if (items.length) items.push('-');
    if (g.id !== 'manage' && g.id !== 'study') items.push({ label: g.label });
    items.push(...g.acts.map(item));
    if (g.more.length) items.push({ label: uiText('firstday.more'), icon: 'dots', sub: g.more.map(item) });
    if (g.id === 'study') afterStudy = items.length;
  }
  const share = phone && id && !bandReadonly() ? shareItem?.() : undefined; // read-only band: no Samen, and no empty Samen heading (S47)
  // Deel dit nummer heads the sheet, after the study verbs when they lead it.
  if (share) items.splice(afterStudy, 0, ...(afterStudy ? ['-' as const] : []), { label: tr('object.together') }, share, ...(afterStudy ? [] : ['-' as const]));
  return items;
}

// ---------- history: labelled revisions, compare, restore (docs/UX.md §4b3 (edit model), decision 3) ----------
type RevInfo = { id: number; author: string; created_at: number; kind: string; label: string; grips: boolean };
type RevDoc = { body: string; chords: Grip[] | null };
const KIND_NL: Record<string, string> = uiTable(() => ({ text: uiText('songs.textTab'), transpose: uiText('copy.transposed'), grips: uiText('rail.grepen'), status: uiText('firstday.status'), restore: uiText('copy.restored'), import: 'Import', fork: uiText('uiLiedjes.nieuweVersie'), version: uiText('firstday.version'), merge: uiText('copy.merged') }));
const revWhen = (t: number) => new Date(t * 1000).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
const revWhat = (v: RevInfo) => v.label || KIND_NL[v.kind] || uiText('songs.textTab');

/** Back from an old version (and from the Proberen bar) to the current one. */
function leaveViewing() {
  if (!viewing) return;
  if (viewing.trying) sheet = viewing.trying.keep;
  viewing = null; src().readOnly = bandLocked(); src().value = saved;
  $('histNote').hidden = true; $('histNote').classList.remove('trybar');
  rerender();
}

/** Geschiedenis: the band layer's gummed strokes of others, with Terugzetten (S59). */
function inkGoneHtml(gone: InkErased[]): string {
  if (!gone.length) return '';
  const row = (g: InkErased, i: number) => `<li><span class="vn">${icon('eraser')}<span>${esc(g.name ? tn('inkErase.row', g.n, { name: g.name }) : tn('inkErase.rowUnknown', g.n))}</span></span>` +
    `<span class="small">${esc(tr('inkErase.by', { by: g.by || '?' }))} · ${esc(revWhen(Math.floor(g.at / 1000)))}</span>` +
    `<span class="vm"><button class="sm" data-inkback="${i}">${icon('undo')} ${uiText('inkErase.restore')}</button></span></li>`;
  return `<div class="inkgone" style="margin-bottom:18px"><h3>${uiText('inkErase.history')}</h3><p class="small">${uiText('inkErase.historyNote')}</p><ul class="verlist">${gone.map(row).join('')}</ul></div>`;
}

async function historyPanel() {
  if (cur?.kind !== 'band') { toast(uiText('uiLiedjes.geschiedenisIsErAlleenVoor')); return }
  if (!await flush()) return;
  const c = cur;
  // Gummed band strokes of others, kept 30 days (S59): Henk's paper needs Bram's marks back.
  const [r, gone] = await Promise.all([api<RevInfo[]>('GET', `/api/songs/${docId(c)}/revisions`), erasedList(c.id)]);
  if (!r.ok) return;
  const revs = r.j, docs = new Map<number, RevDoc>();
  const fetchRev = async (id: number): Promise<RevDoc | null> => {
    if (id === c.rev) return { body: saved, chords: sheet.chords };
    if (!docs.has(id)) { const v = await api<RevDoc>('GET', `/api/songs/${docId(c)}/revisions/${id}`); if (!v.ok) return null; docs.set(id, { body: v.j.body, chords: v.j.chords }) }
    return docs.get(id)!;
  };
  const sv = shownVersion();
  if (cur !== c) return;
  const b = inspector(uiText('uiLiedjes.geschiedenis'), () => { if (!viewing?.trying) leaveViewing() });
  const merges = (versionList()?.merges ?? []).filter(m => m.undoable);
  const opt = (v: RevInfo, i: number) => `<option value="${v.id}">${esc(tr('music.revision',{date:revWhen(v.created_at)}))}${i === 0 ? ' (' + uiText('copy.currentRev') + ')' : ''} · ${esc(revWhat(v))}</option>`;
  b.innerHTML = (sv ? `<p class="small">${uiText('uiLiedjes.deGeschiedenisVanDeVersie')} ${esc(sv.name)}${sv.band ? ` (${uiText('uiLiedjes.deBandversie')})` : ''}${uiText('uiLiedjes.elkeVersieHeeftZijnEigen')}</p>` : '') +
    inkGoneHtml(gone) +
    (merges.length ? `<ul class="verlist">${merges.map(m => `<li><span class="vn">${icon('merge')}<span>${esc(m.name)} samengevoegd</span></span><span class="small">${esc(m.by || '?')} · ${esc(revWhen(m.at))}</span><span class="vm"><button class="sm" data-unmerge="${m.id}">${icon('undo')} ${uiText('uiLiedjes.weerApartZetten')}</button></span></li>`).join('')}</ul>` : '') +
    `<ul class="hist">${revs.map((v, i) => `<li><button data-r="${v.id}" data-l="${esc(revWhen(v.created_at) + ' · ' + (v.author || '?'))}" data-kind="${esc(v.kind)}">` +
    `<span>${esc(tr('music.revision',{date:revWhen(v.created_at)}))}${i === 0 ? ' (' + uiText('copy.currentRev') + ')' : ''}</span><span class="small">${esc(v.author || '?')} · <span class="hk k-${esc(v.kind)}">${esc(revWhat(v))}</span></span></button></li>`).join('')}</ul>
    <div id="histCmp" hidden><h3>${uiText('uiLiedjes.vergelijken')}</h3>
      <div class="row small"><span id="histFrom"></span> <label>${uiText('uiLiedjes.vergelijkMet')} <select id="histTo">${revs.map(opt).join('')}</select></label></div>
      <div id="histDiff"></div><div id="histGrips"></div></div>`;
  versionTabs(b, 'history');
  const historyList = b.querySelector('ul.hist')!;
  let from = 0;
  const compare = async () => {
    const to = +$<HTMLSelectElement>('histTo').value;
    const [a, z] = await Promise.all([fetchRev(from), fetchRev(to)]);
    if (!a || !z || cur !== c || !historyList.isConnected) return;
    $('histDiff').innerHTML = from === to ? `<p class="small">${uiText('uiLiedjes.dezelfdeVersie')}</p>` : diffHtml(diffSong(a.body, z.body));
    $('histGrips').innerHTML = from === to ? '' : gripsHtml(diffGrips(a.chords, z.chords));
  };
  $('histTo').onchange = () => void compare();
  b.onclick = async e => {
    const back = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-inkback]');
    if (back) {
      const g = gone[+back.dataset.inkback!];
      back.disabled = true;
      if (g && await restoreErased(c.id, g.ids)) {
        back.closest('li')?.remove();
        const box = b.querySelector('.inkgone');
        if (box && !box.querySelector('li')) box.remove();
        toast(uiText('inkErase.restored'));
      } else back.disabled = false;
      return;
    }
    const um = (e.target as HTMLElement).closest<HTMLElement>('[data-unmerge]');
    if (um) { void undoMerge(+um.dataset.unmerge!); return }
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
    if (!t || cur !== c) return;
    if (viewing?.trying) leaveViewing();
    for (const x of b.querySelectorAll('.cur')) x.classList.remove('cur');
    t.classList.add('cur');
    const rid = +t.dataset.r!, info = revs.find(v => v.id === rid)!;
    from = rid;
    $('histFrom').textContent = `${revWhen(info.created_at)} · ${revWhat(info)}`;
    $('histCmp').hidden = rid === c.rev;
    if (rid === c.rev) { leaveViewing(); return }
    const v = await fetchRev(rid);
    if (!v || cur !== c) return;
    viewing = { id: rid, body: v.body, label: t.dataset.l!, chords: v.chords };
    src().value = v.body; src().readOnly = true;
    $('histNote').classList.remove('trybar');
    $('histNote').innerHTML = `${uiText('uiLiedjes.jeBekijktDeVersieVan')} ${esc(viewing.label)} (${esc(revWhat(info))}). <button class="pri sm" data-h="restore">${uiText('uiLiedjes.terugzetten2')}</button> <button class="sm" data-h="back">${uiText('uiLiedjes.terugNaarHuidig')}</button>`;
    $('histNote').hidden = false; rerender();
    $<HTMLSelectElement>('histTo').value = String(c.rev);
    void compare();
  };
}

/** Proberen: the old version on the sheet, with its grips when known; nothing is saved yet. */
function tryRestore() {
  if (!viewing || cur?.kind !== 'band') return;
  const keep = sheet;
  viewing.trying = { keep };
  if (viewing.chords) sheet = { ...keep, chords: viewing.chords };
  const note = $('histNote');
  note.classList.add('trybar');
  note.innerHTML = `<button class="sm" data-h="back">${icon('undo')} ${uiText('venue.back')}</button>
    <span class="tryt"><b>${uiText('uiLiedjes.proberen')}</b> ${uiText('uiLiedjes.deVersieVan')} ${esc(viewing.label)}${viewing.chords ? uiText('uiLiedjes.metDeGrepenVanToen') : uiText('uiLiedjes.deGrepenVanToenZijn')}.</span>
    <button class="pri sm" data-h="apply">${netDown() ? esc(tr('try.applyOffline')) : uiText('uiLiedjes.terugzettenVoorDeBand')}</button>`;
  note.hidden = false;
  closeInspector();
  rerender();
}

/** Offline, Terugzetten voor de band becomes a kept trial of that text and its grips (J11 Q2): asked again online, never applied by itself. */
async function restoreLater(v: NonNullable<typeof viewing>, label: string) {
  const keep = v.trying?.keep.chords ?? sheet.chords;
  leaveViewing();
  if (await jobStart({ kind: 'restore', wat: label, label, make: () => ({ after: v.body, chords: v.chords ?? keep }) })) jobKeep();
}

/** Save the old version as a new revision ("Teruggezet naar …"), with an undo toast. */
async function applyRestore() {
  const v = viewing, c = cur;
  if (!v?.trying || c?.kind !== 'band') return;
  const label = `${uiText('uiLiedjes.teruggezetNaar')} ${v.label}`;
  if (netDown()) { await restoreLater(v, label); return }
  if (!await flush() || cur !== c || viewing !== v) return;
  const prev = { body: saved, chords: v.trying.keep.chords };
  const r = await api<Doc & { grips_known: boolean }>('POST', `/api/songs/${docId(c)}/revisions/${v.id}/restore`, { base: c.rev, label });
  if (cur !== c) return;
  if (r.status === 409) {
    leaveViewing();
    toast(`${uiText('uiLiedjes.nietTeruggezet')} ${r.j.current?.updated_by || uiText('uiLiedjes.iemand')} ${uiText('uiLiedjes.heeftHetLiedjeIntussenGewijzigd')}`, 7000, 'shake');
    void openBand(c.id, false, c.v);
    return;
  }
  if (!r.ok) {
    if (r.status === 0 || r.status >= 502) { await restoreLater(v, label); return }
    toast(uiText('uiAgenda.terugzettenLukteNietOffline'), 5000, 'shake'); return
  }
  viewing = null;
  $('histNote').classList.remove('trybar');
  c.rev = r.j.rev;
  sheet = r.j.sheet ? { id: r.j.sheet.id, rev: r.j.sheet.rev, chords: r.j.sheet.chords } : { id: null, rev: 0, chords: [] };
  savedAt=r.j.updated_at; setText(r.j.body);
  const i = c.v ? -1 : band.findIndex(x => x.id === c.id); if (i >= 0) band[i] = r.j;
  drawList(); drawHead();
  const restored = r.j.rev;
  mascot('nod');
  undoToast(`${label}.${r.j.grips_known ? '' : ` ${uiText('uiLiedjes.deGrepenVanToenWaren')}`}`, async () => {
    if (cur !== c || viewing) return;
    if (c.rev !== restored || dirty) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje3'), 7000, 'shake'); return }
    // Undo is a new revision with the text and grips from before, on the restored one.
    src().value = prev.body;
    const u = await commitBand({ body: prev.body, chords: prev.chords, kind: 'restore', label: uiText('copy.undoRestore'), base: restored });
    if (!u.ok && cur === c) { src().value = saved; rerender() }
    if (u.ok) { if (cur === c) setText(u.doc.body); toast(uiText('uiLiedjes.ongedaanGemaaktAlsNieuweVersie'), 5000, 'nod') }
    else if (u.status === 409) toast(`${uiText('uiLiedjes.kanNietMeer')} ${u.current?.updated_by || uiText('uiLiedjes.iemand')} ${uiText('uiLiedjes.heeftIntussenGewijzigdBekijkDe')}`, 7000, 'shake');
    else toast(uiText('uiLiedjes.ongedaanMakenLukteNietOffline'), 5000, 'shake');
  });
}

// ---------- print + stage ----------
/** The kanttekening bar of the song page (bound once in initSongs). */
let kantApi: ReturnType<typeof bindKant> | null = null;
/** Mijn kanttekeningen (P61 A, E85): my own notes on the version shown, the ones that wait for a
 *  place after a band revision (Nog te plaatsen, with their former section and Plek kiezen), and
 *  whether this screen shows them. Only my own: nothing here is anyone else's. */
let ownPanelBound = false;
async function ownNotesPanel() {
  const c0 = pageOwnCtx();
  if (!c0) return;
  ownCss();
  const b = inspector(uiText('ownNotes.myNotes'));
  b.innerHTML = '<div id="ownNotes" class="ownNotes"></div>';
  const where = (src: string, at: { from: number; to: number; whole: boolean }) => {
    const sec = sectionRange(src, at.from)?.name || uiText('uiLiedjes.dezeSectie');
    if (at.whole) return `${sec} · ${uiText('ownNotes.wholeSection')}`;
    const n = sheetLineCount(src, at.from, at.to);
    return `${sec} · ${n <= 1 ? uiText('ownNotes.oneLine') : `${n} ${uiText('ownNotes.lines')}`}`;
  };
  const paint = async () => {
    const box = document.getElementById('ownNotes'), c = pageOwnCtx();
    if (!box || !c) return;
    const list = await ownList(c);
    const row = (p: (typeof list)[number]) => `<li data-own-item="${p.note.id}"><span class="on-t">${icon('lock')}<b>${esc(p.note.text)}</b></span>
      <span class="small">${p.at ? esc(where(c.text, p.at)) : `${uiText('ownNotes.waiting')}${p.was ? ` · ${uiText('ownNotes.was')} ${esc(p.was)}` : ''}`}</span>
      <span class="on-a">${p.at ? `<button type="button" class="sm" data-own-go="${p.note.id}">${uiText('ownNotes.show')}</button>` : `<button type="button" class="sm pri" data-own-place="${p.note.id}">${uiText('ownNotes.pickPlace')}</button>`}
      <button type="button" class="sm danger" data-own-rm="${p.note.id}">${uiText('firstbook.remove')}</button></span></li>`;
    const waiting = list.filter(p => !p.at), shown = list.filter(p => p.at);
    box.innerHTML = `<p class="small">${icon('lock')} ${uiText('ownNotes.onlyYouSeeLong')}</p>
      <label class="chk"><input type="checkbox" data-own-show${ownHidden() ? '' : ' checked'}> ${uiText('ownNotes.showHere')}</label>` +
      (waiting.length ? `<h4>${uiText('ownNotes.waiting')}</h4><ul class="ownList">${waiting.map(row).join('')}</ul>` : '') +
      (shown.length ? `<h4>${uiText('ownNotes.onThisVersion')}</h4><ul class="ownList">${shown.map(row).join('')}</ul>` : '') +
      (!list.length ? `<p class="small">${uiText('ownNotes.none')}</p>` : '');
  };
  if (!ownPanelBound) {
    ownPanelBound = true;
    onOwnChange(() => { void paint() });
    document.addEventListener('click', e => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('#ownNotes [data-own-go],#ownNotes [data-own-place],#ownNotes [data-own-rm]');
      const c = pageOwnCtx();
      if (!t || !c) return;
      if (t.dataset.ownRm) { void ownRemove(c.song, +t.dataset.ownRm).then(ok => ok && toast(uiText('ownNotes.removed'), 3000)); return }
      if (t.dataset.ownPlace) { if (phoneWidth()) closeInspector(); kantApi?.editOwn(c.song, +t.dataset.ownPlace, null); return }
      const id = +t.dataset.ownGo!;
      void ownList(c).then(list => {
        const p = list.find(x => x.note.id === id);
        document.querySelector(`#pages [data-own="${id}"]`)?.scrollIntoView({ block: 'center' });
        if (p?.at) { if (phoneWidth()) closeInspector(); kantApi?.editOwn(c.song, id, p.at) }
      });
    });
    document.addEventListener('change', e => {
      const i = (e.target as HTMLElement).closest<HTMLInputElement>('#ownNotes [data-own-show]');
      if (i) setOwnHidden(!i.checked);
    });
  }
  await paint();
}
async function doPrint() {
  render();
  const who = paperWho();
  asReader(who, () => {
    const v = who ? viewFor(who) : makeView(), o = printOpts(v);
    usePaperRule();
    v.paper=true;
    $('print').innerHTML = layout(v, printFrame(v), o, 'pt', 40, false, paperRo(v, false)).html;
  });
  printLang(who);
  inkPrint($('print'), cur?.kind === 'band' ? cur.id : null, who ? who.id : 'me');
  // My own kanttekeningen go on my own paper with the pen (Meeprinten), never on someone else's.
  const c = who || !inkPrintOn() ? null : pageOwnCtx();
  await ownPrint($('print'), c ? [{ ctx: c, pages: [...$('print').querySelectorAll<HTMLElement>('.ak-page:not(.ak-cover)')] }] : [], !!who);
  print();
}
/** The bandmate Opmaak → Papier prints the open band song for (shown in its preview), else null. */
function paperWho() { return view.sheet === 'paper' && cur?.kind === 'band' ? paperFor : null }
/**
 * The open song as who reads it (call inside asPerson): their part and their own
 * key and capo, or the gig's key when the sheet follows a gig. Never a try-out
 * (Proberen is the printing person's own).
 */
function viewFor(who: PrintPerson): View {
  setSongParts(openParts);
  const gig = sheetGig(), mv = cur?.kind === 'band' ? who.views.get(cur.id) : undefined;
  const base = parseSong(text(), laneChoices(openParts).names);
  const v = gigView(viewOf(text(), base, sheet.chords, gig?.transpose ?? mv?.semis ?? 0, mv?.capo ?? gig?.capo ?? capoOf(base)), gig?.bpm);
  const l = layHere();
  return { ...(l ? { ...v, layout: l } : v), paper: true };
}
let stagePage = 0, stagePages = 1, wake: any = null;
let prevPage = 0; // screen shown in the podium preview
// ---------- sets: a queue of songs (and breaks) on stage and in print ----------
/** A set entry: the gig's transpose/capo (band, "voor dit optreden"), and my own view of the song (mine) on stage. */
/** join: the song runs on from the entry before it, one medley slot (E88); medley: the medley's name, on its first song. */
/** gone: the name of a pinned version that was deleted (W69); the entry plays the Bandversie and says so. */
export type SetEntry = { bpm?:number; occurrence?:string; kind: 'song'; id?: number; version?:number; gone?: string; rev?:number; title: string; body: string; chords: Grip[]; transpose: number; capo: number | null; note: string; mine?: MyView; join?: boolean; medley?: string } | { kind: 'break'; note: string };
/** Where entry i sits among the set's slots on stage (E88): a medley is one slot; breaks count as before.
 *  skipped: entries skipped for tonight (E90); a slot whose every song is skipped is not counted. */
export function entrySlot(entries: SetEntry[], i: number, skipped?: (k: number) => boolean) {
  const runs = (k: number) => k > 0 && entries[k]?.kind === 'song' && !!(entries[k] as { join?: boolean }).join && entries[k - 1]?.kind === 'song';
  const gone = (k: number) => { if (!skipped) return false; let e = k; do { if (!skipped(e)) return false; e++ } while (e < entries.length && runs(e)); return true };
  let slot = 0, total = 0;
  entries.forEach((_, k) => { if (!runs(k) && !gone(k)) { total++; if (k <= i) slot++ } });
  let start = i, end = i + 1;
  while (start > 0 && runs(start)) start--;
  while (end < entries.length && runs(end)) end++;
  return { slot, total, pos: i - start + 1, size: end - start, runsOn: runs(i), lastInMedley: end - start > 1 && i === end - 1 };
}
let queue: SetEntry[] | null = null, qi = 0;
/** Songs skipped for tonight (E90, S43): indices in queue that Overslaan took out of this run only. The set
 *  itself is not changed, so the song is still there for the next gig. Samen carries them to followers. */
let skipped = new Set<number>();
const live = (i: number) => !skipped.has(i);
/** The next entry after i that plays tonight (a break or a song not skipped). */
function nextLive(i: number, songOnly = false) {
  if (queue) for (let k = i + 1; k < queue.length; k++) if (live(k) && (!songOnly || queue[k].kind === 'song')) return k;
  return -1;
}
/** The set clock's plan over the queue: a song skipped tonight takes no time (E90). */
const clockPlan = () => (queue ?? []).map((e, i) => e.kind === 'break' ? { song: false as const, note: e.note } : { song: true as const, title: e.title, seconds: facts(e.body).duration, skip: skipped.has(i) });
const skipCode = () => [...skipped].sort((a, b) => a - b).join(',');
let soloEntry:Extract<SetEntry,{kind:'song'}>|null=null;
const parsed = new Map<string, Song>();
/** A set entry supplies the sounding key even at zero. A standalone live
 * song keeps the personal key. Printing uses only the set. */
function entrySteps(e: Extract<SetEntry, {kind:'song'}>) {
  return e === soloEntry ? e.mine?.semis ?? 0 : e.transpose;
}
function gigView(v:View,bpm?:number):View {
  if (!bpm) return v;
  return {...v,song:{...v.song,meta:{...v.song.meta,tempo:String(bpm)}},band:v.band&&gigView(v.band,bpm)};
}
function entryView(e: Extract<SetEntry, { kind: 'song' }>, extra = 0, personal = true): View {
  let base = parsed.get(e.body);
  const names=laneChoices(e.id ? setParts.get(e.id) ?? null : null).names;
  if (names.length && e.body.includes(':')) base=parseSong(e.body,names);
  if (!base) { base = parseSong(e.body); parsed.set(e.body, base) }
  useTuning(parseTuning(base.meta.tuning));
  setSongParts(e.id ? setParts.get(e.id) ?? null : null);
  const m = personal ? e.mine : undefined;
  const v = gigView(viewOf(e.body, base, e.chords, (personal ? entrySteps(e) : e.transpose) + extra, m?.capo ?? e.capo ?? capoOf(base)),e.bpm);
  // A deleted pin (W69) is said in the sheet's head line, never played silently as the Bandversie.
  const w = e.id ? { ...v, sid: e.id } : v;
  return e.gone ? { ...w, note: [tr('verGone.tag', { name: e.gone }), w.note].filter(Boolean).join(' · ') } : w;
}
const curEntry = () => (queue ? queue[qi] : soloEntry);
// The explicit song arrows skip breaks. Page turns and the pedal still
// follow the running order, including each break and repeated occurrence.
function songDistance(step: number) {
  if (queue) for (let i = qi + step; queue[i]; i += step) {
    if (queue[i].kind === 'song' && live(i)) return i - qi;
  }
  return 0;
}
function stageQueueInfo() {
  const prev = $('stagePrev') as HTMLButtonElement, skip = $('stageSkip') as HTMLButtonElement;
  prev.hidden = skip.hidden = !queue;
  if (!queue) { $('stageQ').textContent = ''; nextCard(null); return }
  const next = queue[nextLive(qi, true)] as Extract<SetEntry, { kind: 'song' }> | undefined;
  prev.disabled = !songDistance(-1);
  skip.disabled = !next;
  // Slots, not entries: a medley counts once, and says where in it we are (E88).
  const at = entrySlot(queue, qi, k => skipped.has(k));
  $('stageQ').textContent = `${at.slot}/${at.total}` + (at.size > 1 ? ' · ' + tr('set.medleyPos', { pos: at.pos, size: at.size }) : '');
  $('stageNextTitle').textContent = next?.title || '';
  skip.dataset.tip = next ? tr('tour.next') + ' · ' + next.title : tr('chart.last');
  skip.setAttribute('aria-label', `${tr('learn.progress', {position:qi+1,total:queue.length})} · ${next ? tr('tour.next') + ': ' + next.title : tr('chart.last')}`);
  clockEnter(qi);
  nextShow();
  drawSwap();
}
/** The "volgende" card: the next song's title, key and first chord, on the last page (or a break, or scrolling). */
function nextShow() {
  const e = curEntry();
  const n = queue?.[nextLive(qi, true)] as Extract<SetEntry, { kind: 'song' }> | undefined;
  if (!queue || !n || $('stage').hidden || !(e?.kind === 'break' || scrolling || stagePage >= stagePages - 1)) { nextCard(null); return }
  const base = parsed.get(n.body) ?? parseSong(n.body), capo = Math.max(0, Math.min(12, parseInt(base.meta.capo || '0', 10) || 0));
  const g = n.capo ?? capo, t = parseTuning(base.meta.tuning || '');
  const first = base.chords[0] ? transposeChord(base.chords[0], n.transpose + capo - g) : '';
  // The reader's own line (M43): from the next song's Bezetting and cues, as its sheet will read them.
  const parts = n.id ? setParts.get(n.id) ?? null : null, pl = playing(parts), me = app.me?.id ?? 0;
  const keys = playsKeys(pl.parts, pl.inst?.id);
  const own = me ? nextOwn({ me, parts, mine: pl.source === 'song' ? pl.parts : [], keys, body: n.body, sounds: keys ? ownSounds(n.id) : {}, bpm: n.bpm }) : undefined;
  nextCard({ title: n.title, key: base.meta.key ? transposeKey(base.meta.key, n.transpose) : '', first, capo: g, tuning: t.id === 'std' ? '' : t.name, own });
}
let remoteTurn=false;
// The reader has state that never appears in history. Translate a position
// to the same musical section on another layout, including continuous paper.
export function sheetSelection(){
  if (!$('vSongs').classList.contains('has-song') || cur?.kind!=='band' || viewing || trying) return;
  return {id:cur.id,version:cur.v};
}
// Page numbers differ per layout. Within long sections keep a fraction
// of the section, so scrolling a single verse is also a meaningful cue.
function sectionScroll(box:HTMLElement,anchor?:HTMLElement){
  if(!anchor||!box.scrollTop)return;
  const r=anchor.getBoundingClientRect();
  if(r.height>0)return Math.round(10000*Math.max(0,Math.min(1,(box.getBoundingClientRect().top+12-r.top)/r.height)))||undefined;
}
export function sheetPoint(){
  const box=$('pages'), top=box.getBoundingClientRect().top+12;
  const first=[...box.querySelectorAll<HTMLElement>('.pw:not([hidden]) [data-seq]')]
    .find(el=>el.getBoundingClientRect().bottom>top);
  return {page:prevPage,section:Number(first?.dataset.seq??-1),scroll:sectionScroll(box,first)};
}
export function positionSheet(p:{page:number;section:number;scroll?:number}){
  const box=$('pages');
  const el=box.querySelector<HTMLElement>(`[data-seq="${p.section}"]`);
  if(box.querySelector('.pnav')){
    const i=el?[...box.children].indexOf(el.closest('.pw')!):p.page;
    if(i>=0 && prevPage!==i){prevPage=i;render()}
  }else if(!p.scroll && p.page===0 && p.section<=0){
    box.scrollTop=box.scrollLeft=0;
  }else if(el){
    const r=el.getBoundingClientRect(), parent=box.getBoundingClientRect();
    box.scrollTop+=r.top-parent.top-12+(p.scroll||0)*r.height/10000;
    if(r.left<parent.left||r.left>=parent.right)box.scrollLeft+=r.left-parent.left-12;
  }
}
// ---------- Samen on Podium: chunks (song/chunks.ts, docs/UX.md §4aq) ----------
// The leader's device cuts the song into chunks that fit every joined screen and
// shares the breaks with the cue. Every device lays out its own screens as the solo
// Podium does (one page of as many consecutive chunks as fit at about its solo text
// size, song/chunks.ts screens), so a tablet turns about as often as alone. The
// leader's turn moves one of the leader's screens; the shared position is the chunk
// at its start, and every follower shows its screen with that chunk. Breaks stay
// fixed for the song once the leader has turned; the next song is cut again.
interface ChunkSet { song: string; chunks: ChunkRange[]; code: string; binding: string; sizes: string; turned: boolean }
let chunkSet: ChunkSet | null = null, chunkCur = 0, chunkScr: ChunkRange[] = [[0, 1]];
let localTurn: { song: string; leader: number; row: number } | undefined;
const OVERLAP = 'akkoord.samen.overlap';
const chunkSong = () => `${qi}|${songKey()}`;
export const overlapOn = () => load<boolean>(OVERLAP, false);
/** This device's screen for the session (stage area, text scale, margin, character width, diagram size). */
export function podiumScreen(): ChunkScreen {
  const z = stageSize(), st = $('stage');
  // Before Podium opens, a set's head bar is not there yet: count it in.
  const h = !st.hidden && st.clientHeight ? st.clientHeight : z.height - 64;
  // On a following phone, keep the same allowance for the status row
  // as when joining. Reporting an extra line while that row mounts
  // can leave the next shared page taller than the actual viewport.
  const available = z.width < 600 && samenRole() === 'follow' ? Math.min(h, z.height - 64) : h;
  return screenOfSize(z.width, available, settings.stageScale, SCREEN_MARGIN[settings.screenMargin] ?? 18, CW, settings.diaSize);
}
interface ShowEnv { secs: Section[]; strips?: (b: Block, colW: number) => { html: string; height: number }; extra?: ChunkEnv['extra']; diagrams: ChunkEnv['diagrams'] }
function chunkEnv(v: View): ChunkEnv & { strips?: (b: Block, colW: number) => { html: string; height: number }; show?: (sections: Section[]) => Section[]; view?: ShowEnv } {
  // Alleen tekst and Vorm (W78, W87) only change what a screen shows: chunks and screens are cut from the
  // same reader's sheet with Akkoorden (its lines, grips and head), so they turn with the band.
  const b = v.band ?? v;
  // The song's notes lead, as on the sheet (data-seq -1); grips go over the chunk, or by the sections
  // (one diagram size on every screen, so the same breaks fit everywhere).
  // Use the same row numbers on every device. Different visible parts
  // must not move a follower's cue to another line or cut through a staff.
  const nsec = notesSection(b.song), body = arranged(b.song), lanes = body.some(s => s.lanes?.length);
  const rows = lanes ? body : shownSections(b);
  const secs = nsec ? [nsec, ...rows] : rows, us = chunkUnits(secs), gk = gripScale(layOf(b));
  const items = gk && b.grips === 'top' ? chordStrip(b.song, b.chords).filter(i => i.section === null) : [];
  const ss = gk && b.grips === 'sections' ? sectionStrips(b, 36 * settings.diaSize * gk, 'px') : undefined;
  // What this reader's screen shows: the reading's own lines (not transposed into the Akkoorden view), no grips.
  let view: ShowEnv | undefined;
  if (v.band) {
    const vn = notesSection(v.song), vb = lanes ? arranged(v.song) : shownSections(v), vs = vn ? [vn, ...vb] : vb;
    view = { secs: chunkUnits(vs).length === us.length ? vs : secs, diagrams: () => 0 };
  }
  const { project, show } = samenReading(v.reading, view?.secs ?? secs, lanes ? (sections => shownSections(b, sections)) : undefined);
  return { show, view, secs, us, notation: viewNotation(b), project, titleRows: headRows(b.song), gk: gk || 1, opts: o => withLayout(o, layOf(b), false), seqOff: nsec ? -1 : 0,
    extra: ss && ((bl, colW) => ss(bl, colW).height), strips: ss,
    diagrams: r => { const c = chordsIn(secs, us, r); return items.filter(i => c.includes(i.sym)).length } };
}
const sizeKey = (s: ChunkScreen) => [s.w, s.h, s.k, s.m, s.cw.toFixed(3), s.d].join();
function leaderScreens(): ChunkScreen[] {
  const out: ChunkScreen[] = [], seen = new Set<string>();
  for (const s of [{ ...podiumScreen(), who: app.me?.id }, ...sessionScreens().map(x => screenOfSize(x.w, x.h, x.k, x.m, x.cw, x.d, x.member))]) {
    const k = sizeKey(s);
    if (!seen.has(k)) { seen.add(k); out.push(s) }
  }
  return out;
}
function screenLabel(s: ChunkScreen) {
  const who = s.who === app.me?.id ? uiText('uiLiedjes.jouwScherm') : s.who ? screenOwner(s.who) : uiText('uiLiedjes.eenScherm');
  return `${who} (${s.w < 600 ? 'telefoon' : s.w < 1300 ? 'tablet' : 'groot scherm'})`;
}
/** Leader: cut the song for the screens in the session, unless this song's breaks are already in use. */
// The breaks freeze once the song starts: the first turn, Bladeren starting, or the leader opening
// the song in a running session. Before that (Samen started on an open song) joining screens count.
let roleRender = false;
function leadChunks(v: View, force = false) {
  const id = chunkSong(), ss = leaderScreens(), sizes = ss.map(sizeKey).sort().join('|');
  const same = chunkSet?.song === id;
  if (!force && same && (chunkSet!.turned || chunkSet!.sizes === sizes)) return;
  const keep = same ? chunkSet!.chunks[chunkCur]?.[0] ?? 0 : 0;
  const { chunks, binding } = chunkBreaks(chunkEnv(v), ss, overlapOn());
  chunkSet = { song: id, chunks, code: chunkEncode(chunks), binding: screenLabel(ss[binding]), sizes, turned: same ? chunkSet!.turned : !roleRender };
  chunkCur = same ? Math.max(0, chunks.findLastIndex(c => c[0] <= keep)) : 0;
}
// Paused (a dropped connection, or the reader stepped away) keeps the shared breaks of the
// song on screen: the page does not reflow, and Weer volgen finds the same lines again.
function chunkMode(): 'lead' | 'follow' | 'paused' | null {
  if ($('stage').hidden || curEntry()?.kind === 'break' || stagePdfEntry()) return null;
  const r = samenRole();
  if (chunkSet?.song !== chunkSong()) return null;
  return r === 'lead' || r === 'follow' || r === 'paused' ? r : null;
}
export function toggleOverlap() {
  store(OVERLAP, !overlapOn());
  if (chunkMode() !== 'lead') return;
  leadChunks(curView(), true); stageRender(); stageMoved(false);
  stageToast(overlapOn() ? tr('chart.overlap') : tr('chart.noOverlap'), 3500);
}
/** Leader: a joined screen the current breaks do not fit (it scrolls inside a chunk until the next song). */
export function chunkMisfit(): string | undefined {
  if (chunkMode() !== 'lead' || !chunkSet) return;
  const v = curView(), env = chunkEnv(v);
  for (const s of leaderScreens()) if (chunkSet.chunks.some((c, i) => !fitScreen(env, s, [c], i === 0).ok)) return tr('chart.misfit',{device:screenLabel(s)});
}
export function regroupChunks() { if (chunkMode() !== 'lead') return; leadChunks(curView(), true); stageRender(); stageMoved(false) }
/** Leader: the session's screens changed; before the first turn of a song the breaks follow them. */
/** Samen role changed (started, took over, followed, stopped): Podium switches between chunks and its own pages. */
export function stageRoleChanged() {
  if ($('stage').hidden) { clearSight(); updateSight(); return }
  // Weer volgen is an explicit return to the leader: a page read ahead before is let go.
  if (samenRole() === 'follow') localTurn = undefined;
  roleRender = true; try { stageRender() } finally { roleRender = false }
}
export function screensChanged() {
  if ($('stage').hidden) { updateSight(); return }
  if (chunkMode() === 'lead') updateSight();
  if (chunkMode() !== 'lead' || !chunkSet || chunkSet.turned) return;
  const sizes = leaderScreens().map(sizeKey).sort().join('|');
  if (sizes !== chunkSet.sizes) { stageRender(); stageMoved(false) }
}
function curView(): View { const e = curEntry(); return e && e.kind === 'song' ? entryView(e, viewSemis) : makeView(viewSemis) }
/** Render every screen of this device: one solo-style page of consecutive chunks each, with its head (title on the first, its chords). */
function chunkStage(v: View): number {
  const cs = chunkSet!.chunks, n = cs.length, env = chunkEnv(v), me = podiumScreen();
  const scroll = settings.stageLayout === 'scroll', nt = viewNotation(v);
  // Scrolling reads top to bottom, one chunk after another; pages group as many chunks as fit.
  const scr = scroll ? cs.map((_, i): ChunkRange => [i, i + 1]) : chunkScreens(env, me, cs);
  // Joining screens can change the breaks before the first leader turn.
  // Remember rows in the song so those layout updates keep our place.
  const m = chunkMode();
  const reading = !scroll && (m === 'follow' || m === 'paused') && localTurn?.song === chunkSet!.song &&
    localTurn.leader === cs[chunkCur]?.[0] ? screenAt(cs, localTurn.row) : undefined;
  if (reading === undefined) localTurn = undefined;
  chunkScr = scr;
  // One text size for every screen of the song: the largest each of them allows, as the solo Podium does.
  let font = Infinity;
  for (const [x, y] of scr) { const f = fitScreen(env, me, cs.slice(x, y), x === 0); font = Math.min(font, f.ok ? f.font : floorOf(me.k)) }
  const strip = chordStrip(v.song, v.chords).filter(i => i.section === null).map(i => ({ ...i, sym: showChord(i.sym, nt) }));
  const raw = chordStrip(v.song, v.chords).filter(i => i.section === null).map(i => i.sym);
  const gk = gripScale(layOf(v)), hi = headInfo(v.song);
  if (v.note) hi.sub = [hi.sub, v.note].filter(Boolean).join(' · ');
  const row = READABLE * me.k * 1.2, width = me.w;
  const headHtml = (h: ChunkHeadT, rs: ChunkRange[]) => {
    if (!h.height) return '';
    const used = chordsIn(env.secs, env.us, rs), items = gk && v.grips === 'top' ? strip.filter((_, j) => used.includes(raw[j])) : [];
    const st = items.length ? sheetStrip(items, settings, h.plan.inline ? h.plan.width : width - 2 * me.m, h.plan.w, 'px', { make: true }) : null;
    const title = h.title ? `<div class="ak-ct"><div class="ak-t" style="font-size:${(row * 1.7 / 1.2).toFixed(1)}px;line-height:${(row * 1.7).toFixed(1)}px">${esc(hi.title || uiText('firstday.untitled'))}</div><div class="ak-s" style="font-size:${(row / 1.2).toFixed(1)}px;line-height:${row.toFixed(1)}px">${esc(hi.sub)}</div></div>` : '';
    return `<div class="ak-chead${h.plan.inline ? ' inline' : ''}" style="height:${h.height.toFixed(1)}px;padding:${(me.m / 2).toFixed(1)}px ${me.m}px 0">${title}${st ? `<div class="ak-cs"${h.plan.inline ? ` style="width:${h.plan.width}px"` : ''}>${st.html}</div>` : ''}</div>`;
  };
  const units = sightUnits(env.view?.secs ?? env.secs, env.seqOff ?? 0);
  const screenHtml = (j: number) => {
    // A shortened reading shows its own lines without grips on the band's chunks and screens (W87).
    const shown = env.view ? { ...env, ...env.view, extra: env.view.extra, strips: env.view.strips } : env;
    const [x, y] = scr[j], rs = cs.slice(x, y), c = chunkCut(shown.secs, env.us, rs[0]?.[0] ?? 0, rs[rs.length - 1]?.[1] ?? 0), h = chunkHead(shown, me, width, rs, x === 0);
    if (env.project) c.sections = env.project(c.sections);
    if (env.show) c.sections = env.show(c.sections);
    const frame: StageFrame = { width, height: me.h - h.height, margin: me.m, gutter: 32, headRows: 0, ...(hasKant(c.sections) ? { kant: kantMargin(width) } : {}) };
    const base = stageOpts(me.k, CW, font / me.k), o: FitOptions = { ...withLayout(base, layOf(v), false), charWidth: CW, minFont: base.minFont, readable: base.readable, maxFont: base.maxFont };
    let f = stageFit(c.sections, frame, o, false, shown.extra, nt);
    // A screen smaller than the breaks were cut for: the smallest text first, then it scrolls inside this page.
    if (f.over || f.pages > 1) f = stageFit(c.sections, frame, { ...o, maxFont: floorOf(me.k) }, false, shown.extra, nt);
    const over = f.over || f.pages > 1;
    const page = renderPages(v.song, f, { ...frame, height: over ? Math.max(frame.height, f.height) : frame.height }, o, 'px', { flow: f.flow, notation: nt, seqBase: c.seqBase + (env.seqOff ?? 0), units, foot: false, sectionStrip: shown.strips, cues: cueView(v, false) })
      .replace(/class="ak-page/g, 'class="ak-cp ak-page').replace(/ data-page="\d+"/g, '');
    const cur = chunkCur >= x && chunkCur < y;
    return `<div class="ak-chunk${cur ? ' cur' : ''}${over ? ' over' : ''}" data-chunk="${x}" data-last="${y - 1}">${headHtml(h, rs)}<div class="ak-cb">${page}</div></div>`;
  };
  const pages = scr.length;
  const html = scr.map((_, j) => `<div class="ak-page ak-screen" data-page="${j + 1}" style="width:${me.w}px;height:${me.h}px;grid-template-columns:${width.toFixed(2)}px">${screenHtml(j)}</div>`).join('');
  const st = $('stage');
  scrolling = scroll;
  st.classList.toggle('scroll', scrolling);
  stopGlide(); off = 0; st.classList.remove('moving');
  st.innerHTML = html;
  st.dataset.chunkSong = String(chunkSet!.song);
  st.dataset.chunks = chunkSet!.code; st.dataset.cur = String(chunkCur); // the shared breaks and position, for tests and tools
  chunkCuts(env.view ? { ...env, secs: env.view.secs } : env); // the keys of the lines on show
  const e = curEntry();
  inkAttach(st, e ? e.id ?? null : cur?.kind === 'band' ? cur.id : null); // ink on the chunks, anchored to the whole song's lines
  ownAttach(st, stageOwnCtx(e));
  attachRemarks(st, stageRemarkCtx(e));
  stagePages = pages;
  stagePage = Math.max(0, Math.min(pages - 1, screenAt(scr, reading ?? chunkCur)));
  if (!scrolling) showStagePage(); else { chunkScroll(); showLabel() }
  return pages;
}
/**
 * Inside a screen of several chunks, a thin line marks where each next chunk starts (where a
 * smaller screen turns), and the chunk the leader is on reads "nu" when it is not the first.
 */
function chunkCuts(env: ChunkEnv) {
  if (!chunkSet) return;
  const st = $('stage'), cs = chunkSet.chunks;
  st.querySelectorAll('.ak-cut').forEach(el => { el.classList.remove('ak-cut', 'now'); el.removeAttribute('data-cut') });
  for (const box of st.querySelectorAll<HTMLElement>('.ak-chunk')) {
    const x = +box.dataset.chunk!, y = +box.dataset.last! + 1;
    for (let i = x + 1; i < y; i++) {
      const u = env.us[cs[i][0]];
      if (!u) continue;
      const k = lineKeys(env.secs[u.seq].lines)[u.li], seq = u.seq + (env.seqOff ?? 0);
      if (!k) continue;
      const q = CSS.escape(k);
      const el = [...box.querySelectorAll<HTMLElement>(`[data-seq="${seq}"]`)].map(s => s.querySelector<HTMLElement>(`[data-k2="${q}"],[data-k="${q}"]`)).find(Boolean);
      if (!el) continue;
      el.classList.add('ak-cut'); el.classList.toggle('now', i === chunkCur); el.dataset.cut = String(i + 1);
    }
  }
}
function chunkScroll() {
  const st = $('stage'), el = st.querySelector<HTMLElement>(`.ak-chunk[data-chunk="${chunkCur}"]`);
  if (el) st.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top - st.getBoundingClientRect().top + st.scrollTop), behavior: 'instant' });
}
/** Show the current chunk: outline it everywhere and bring its screen (the leader's turn, or Naar nu). */
function chunkShow() {
  localTurn = undefined;
  if (!chunkSet) return;
  chunkMark();
  if (scrolling) { chunkScroll(); showLabel(); return }
  turnTo(screenAt(chunkScr, chunkCur));
}
/** Mark the current chunk (outline, "nu", the stage's position) without turning this device's page. */
function chunkMark() {
  $('stage').querySelectorAll<HTMLElement>('.ak-chunk').forEach(el => el.classList.toggle('cur', chunkCur >= +el.dataset.chunk! && chunkCur <= +el.dataset.last!));
  $('stage').querySelectorAll<HTMLElement>('.ak-cut').forEach(el => el.classList.toggle('now', +el.dataset.cut! === chunkCur + 1));
  $('stage').dataset.cur = String(chunkCur);
}
/** A turn on this device. Leader: the next or previous screen of the leader's device, its first chunk for everyone. Follower: look ahead here, still following. */
function chunkGo(d: number): boolean {
  const m = chunkMode();
  if (!m || !chunkSet) return false;
  if (m === 'lead') {
    const to = screenAt(chunkScr, chunkCur) + d;
    if (to < 0 || to >= chunkScr.length) return false; // past the ends: the set's next or previous song
    chunkCur = chunkScr[to][0]; chunkSet.turned = true; chunkShow(); stageMoved(); return true;
  }
  if (scrolling) { $('stage').scrollBy({ top: d * 0.8 * innerHeight, behavior: 'instant' }); return true }
  const to = stagePage + d;
  if (m === 'paused' && (to < 0 || to >= stagePages)) return false; // not following: past the ends is the set's next song, as alone
  if (to >= 0 && to < stagePages) {
    // Anchor inside the page. A boundary row can move onto the preceding
    // page when a joining device changes the fit by a single line.
    const [start, end] = chunkScr[to], chunks = chunkSet.chunks;
    const row = Math.floor((chunks[start][0] + chunks[end - 1][1]) / 2);
    localTurn = to === screenAt(chunkScr, chunkCur) ? undefined :
      { song: chunkSet.song, leader: chunks[chunkCur][0], row };
    turnTo(to);
  }
  return true;
}
function chunkText(): string {
  if (!chunkSet) return '';
  // This device's own screens, as alone: the shared chunk is only how the band keeps in step.
  const base = `${stagePage + 1}/${stagePages}`;
  return chunkMode() === 'lead' && innerWidth >= 600 ? `${base} · ${tr('chart.size',{device:chunkSet.binding})}` : base;
}
/** Follower, on a cue that carries chunks: take the leader's breaks and current chunk. */
function chunkCue(p: { chunk?: number; chunks?: string }): boolean {
  const cs = chunkDecode(p.chunks);
  if (!cs) return false;
  const previous = chunkCur;
  const id = chunkSong(), changed = chunkSet?.song !== id || chunkSet.code !== p.chunks;
  chunkSet = { song: id, chunks: cs, code: p.chunks!, binding: '', sizes: '', turned: false };
  chunkCur = Math.max(0, Math.min(cs.length - 1, p.chunk ?? 0));
  // Reading ahead keeps Volgt (UX §4aq): a reader whose own page is past the leader keeps it
  // while the leader's turns stay behind that page, in either direction; the leader reaching
  // or passing it brings them along. Looking back, the leader's next turn brings them back.
  const ahead = !scrolling && localTurn?.song === id && localTurn.row > localTurn.leader ? localTurn : undefined;
  const leader = cs[chunkCur]?.[0] ?? 0;
  if (changed) {
    if (ahead && leader < ahead.row) ahead.leader = leader; else localTurn = undefined;
    stageRender();
    if (localTurn && stagePage <= screenAt(chunkScr, chunkCur)) { localTurn = undefined; chunkShow() }
    return true;
  }
  if (previous === chunkCur) return true;
  const mine = stagePage, theirs = screenAt(chunkScr, chunkCur);
  if (ahead && theirs < mine) { ahead.leader = leader; chunkMark(); showLabel(); return true }
  if (ahead && theirs === mine) { localTurn = undefined; chunkMark(); showLabel(); return true }
  chunkShow();
  return true;
}
function stagePosition() {
  if (pdfShown) return {index:qi, page:0, section:-1, ...skipOut()}; // a PDF reader's pages are their own (M29)
  if (chunkMode()==='lead' && chunkSet) {
    const env=chunkEnv(curView()), u=chunkSet.chunks[chunkCur]?.[0] ?? 0, seq=(env.us[u]?.seq ?? 0)+(env.seqOff ?? 0);
    const playing=auto && autoPlan && autoCue>=0 ? autoPlan.cues[autoCue].seq : seq; // Bladeren: a follower on the sheet gets the section that plays
    return {index:qi, page:chunkCur, section:playing, chunk:chunkCur, chunks:chunkSet.code, ...skipOut()};
  }
  const st=$('stage');
  const page=scrolling ? st : st.querySelector<HTMLElement>(`.ak-page[data-page="${stagePage+1}"]`);
  const sections=[...(page?.querySelectorAll<HTMLElement>('[data-seq]') ?? [])];
  const anchor=scrolling ? sections.find(el=>el.getBoundingClientRect().bottom>st.getBoundingClientRect().top+12) : sections[0];
  if (auto && autoPlan && autoCue >= 0 && !scrolling) return {index:qi, page:stagePage, section:autoPlan.cues[autoCue].seq, ...skipOut()}; // Bladeren: the section that plays
  return {index:qi, page:stagePage, section:Number(anchor?.dataset.seq ?? -1),scroll:scrolling?sectionScroll(st,anchor):undefined, ...skipOut()};
}
/** Tonight's skips travel with the cue (E90, S43), so a follower's Volgende skips them too. */
function skipOut(): { skip?: string } { return queue && skipped.size ? { skip: skipCode() } : {} }
function jumpToCue(p:{index:number;page:number;section:number;scroll?:number;chunk?:number;chunks?:string;skip?:string}) {
  if ((queue && !queue[p.index]) || $('stage').hidden) return;
  if (queue && samenRole() === 'follow' && (p.skip ?? '') !== skipCode()) {
    skipped = new Set((p.skip ?? '').split(',').filter(Boolean).map(Number).filter(i => Number.isInteger(i) && queue![i]?.kind === 'song'));
    clockReplan(clockPlan());
    stageQueueInfo();
  }
  remoteTurn=true;
  try {
    autoStop();
    if (queue && qi!==p.index) stageSong(p.index-qi);
    if (queue?.[qi].kind==='break' || pdfShown) return;
    if (p.chunks && samenRole()==='follow' && chunkCue(p)) return;
    if (scrolling && !p.scroll && p.page===0 && p.section<=0) $('stage').scrollTop=0;
    else if (p.section>=0 && $('stage').querySelector(`[data-seq="${p.section}"]`)) stageFollow(p.section,p.scroll);
    else if (!scrolling) turnTo(p.page);
  } finally {remoteTurn=false}
}
// A pedal with only a single sheet open can suggest the next set. Never
// change songs on that key alone, while locked, or during a shared run.
let stageSession = 0, pendingSet = 0;
function resetSetOffer() {
  stageSession++;
  if (document.querySelector('#toast.act .stage-offer')) $('toast').hidden = true;
}
async function offerStageSet() {
  const who = owner(), session = stageSession;
  const current = () => session === stageSession && owner() === who && !queue && !$('stage').hidden && !stageLocked() && samenRole() === 'watch';
  if (!who || !full() || !current()) { stageToast(tr('chart.noSet'), 3000); return }
  if (pendingSet === session) return;
  pendingSet = session;
  const day = today();
  type Offer = { id: number; rev: number; date: string };
  const r = navigator.onLine && await api<Offer | null>('GET', '/api/setlists?upcoming=' + day);
  let set = r && r.ok ? r.j : null;
  if ((!r || !r.status) && current()) {
    // Offline copies include the dated lists, but no upcoming query.
    const lists = await api<(Offer & {items:{song?:number}[]})[]>('GET', '/api/setlists');
    if (lists.ok) set = nextDated(lists.j.filter(s => s.items.some(i => i.song)), day) ?? null;
  }
  if (pendingSet === session) pendingSet = 0;
  if (!current()) return;
  if (!set) { stageToast(tr('chart.noSet'), 3000); return }
  const { id, rev, date } = set;
  const weekday = new Date(date + 'T12:00').toLocaleDateString(locale(), { weekday: 'short' });
  actToast(tr('chart.noSet'), [{ label: tr('chart.playSetDay', { day: weekday }), icon: 'play', cls: 'stage-offer', run: async () => {
    if (!current() || pendingSet === session) return;
    pendingSet = session;
    const { liveEntries } = await import('./setlists.ts');
    const entries = current() && await liveEntries(id, rev, current);
    if (pendingSet === session) pendingSet = 0;
    if (!current()) return;
    if (!entries || !entries.length) { stageToast(tr('chart.setUnavailable'), 5000); return }
    playSet(entries, 0, undefined, { id, rev });
  } }], 10000, undefined, true);
}

/** Next or previous song of the set (a pedal or the card), from any page. */
function stageSong(d: number) {
  if (!queue) { void offerStageSet(); return }
  const to = qi + d;
  if (to < 0 || to >= queue.length) return;
  const st = $('stage');
  if (!remoteTurn) stageMoved();
  localTurn = undefined;
  qi = to; viewSemis = 0; autoStop(); autoP = 0; stagePage = 0; st.scrollTop = 0;
  stageRender(); drawAuto(); autoResume();
  if (!scrolling && !reducedMotion.matches) { off = d * pageW() * 0.35; placePages(); settle() }
}
// ---------- quick swaps on stage (E90) ----------
// While a set runs on this device (alone, or leading Samen), Meer (on a wide
// screen the strip's Wissel) offers the next song's section: swap it for a
// suggestion near its key and tempo, push it later or skip it. Each change is
// a revision of the set (setlists.ts stageChange); Samen then carries the new
// revision to everyone following. A follower gets no controls.
let stageSrc: { id: number; rev: number } | undefined, swapBusy = false;
const swapOcc = (e?: SetEntry) => e?.kind === 'song' && e.occurrence ? Number(e.occurrence.split(':')[2]) : NaN;
function swapNext() {
  if (!queue) return;
  for (let i = qi + 1; i < queue.length; i++) {
    const e = queue[i];
    if (e.kind !== 'song' || !live(i)) continue;
    const at = swapOcc(e);
    return Number.isInteger(at) ? { e, at, i } : undefined;
  }
}
function swapSection(): HTMLElement {
  let sec = document.getElementById('stageSwap');
  if (sec) return sec;
  if (!document.getElementById('stageSwapCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'stageSwapCss', textContent: SWAP_CSS }));
  sec = document.createElement('section');
  sec.id = 'stageSwap'; sec.hidden = true;
  sec.innerHTML = `<button type="button" class="swbtn" aria-expanded="false" aria-controls="stageSwapBody">${icon('repeat')}<span>${esc(tr('stageSwap.open'))}</span></button>
    <div class="swbody" id="stageSwapBody" role="group"><div class="swnext"><h3></h3><div class="swacts"><button type="button" data-sw="later">${icon('down')} ${esc(tr('stageSwap.later'))}</button><button type="button" data-sw="skip">${icon('x')} ${esc(tr('stageSwap.skip'))}</button></div>
    <p class="swhint">${esc(tr('stageSwap.instead'))}</p><div class="swlist"></div></div>
    <div class="swsearch"><label class="swfind"><span class="vh">${esc(tr('stageSwap.find'))}</span><input id="swFind" type="search" autocomplete="off" placeholder="${esc(tr('stageSwap.findHint'))}"></label><div class="swfound" hidden></div></div>
    <div class="swres" hidden><p class="swhint"><b>${esc(tr('reserve.title'))}</b> · <span class="swreswhen"></span></p><div class="swlist swreslist"></div></div></div>`;
  $('stageToolsHead').after(sec);
  sec.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    if (t.closest('.swbtn')) { swapOpen(!sec!.classList.contains('open')); return }
    const song = t.closest<HTMLElement>('[data-sw-song]')?.dataset.swSong;
    if (song) { void stageOp({ kind: 'swap', song: +song }); return }
    const extra = t.closest<HTMLElement>('[data-sw-add]')?.dataset.swAdd;
    if (extra) { void stageOp({ kind: 'insert', song: +extra }); return }
    const a = t.closest<HTMLElement>('[data-sw]')?.dataset.sw;
    if (a === 'later') void stageOp({ kind: a });
    if (a === 'skip') skipTonight();
  });
  sec.querySelector('#swFind')!.addEventListener('input', () => drawSwap(true));
  document.addEventListener('pointerdown', e => { if (sec!.classList.contains('open') && !sec!.contains(e.target as Node)) swapOpen(false) }, true);
  return sec;
}
/* The swap section: inline at the top of Meer on a narrow screen; on a wide screen a Wissel button in the strip opening a panel above it. */
const SWAP_CSS = `
#stageTools #stageSwap[hidden]{display:none}
#stageSwap .swbody{display:none;flex-direction:column;gap:8px;text-align:left}
#stageSwap :is(.swnext,.swres){display:flex;flex-direction:column;gap:8px}
#stageSwap :is(.swnext,.swres)[hidden]{display:none}
#stageSwap .swres{padding-top:6px;border-top:1px dashed var(--border)}
#stageSwap .swres .swhint b{font-weight:800;opacity:1}
#stageSwap h3{display:block;margin:0;font:700 14px/1.3 Archivo,Inter,system-ui,sans-serif}
#stageSwap h3 b{font-weight:800}
#stageSwap h3 small{display:inline;font:500 12.5px/1.2 Inter,system-ui,sans-serif;opacity:.8}
#stageSwap .swacts{display:flex;gap:6px}
#stageSwap .swacts button{flex:1 1 0;min-height:44px}
#stageSwap .swhint,#stageSwap .swnone{margin:2px 0 0;font:500 12.5px/1.3 Inter,system-ui,sans-serif;opacity:.8}
#stageSwap .swlist{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px}
#stageSwap .swlist .swnone{grid-column:1/-1}
#stageSwap .swlist button{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:2px;min-height:48px;padding:4px 10px;white-space:normal;text-align:left}
#stageSwap .swlist button b{font:700 14px/1.2 Inter,system-ui,sans-serif}
#stageSwap .swlist button small{font:500 12px/1.2 Inter,system-ui,sans-serif;opacity:.85}
#stageSwap .swlist .swro{display:flex;flex-direction:column;justify-content:center;gap:2px;min-height:44px;padding:4px 10px;border:1px dashed var(--border);border-radius:10px}
#stageSwap .swlist .swro b{font:700 14px/1.2 Inter,system-ui,sans-serif}
#stageSwap .swlist .swro small{font:500 12px/1.2 Inter,system-ui,sans-serif;opacity:.85}
#stageSwap .swlist button.swmiss small{display:flex;align-items:center;gap:3px}
#stageSwap .swlist button.swmiss small .ic{width:13px;height:13px;flex:none}
#stageSwap.ro .swres{padding-top:0;border-top:0}
#stageSwap .swsearch[hidden]{display:none}
#stageSwap .swsearch{display:flex;flex-direction:column;gap:6px}
#stageSwap .swfound[hidden]{display:none}
#stageSwap .swfound{display:flex;flex-direction:column;gap:6px}
#stageSwap .swrow{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
#stageSwap .swrow>span{flex:1 1 9em;min-width:0;display:flex;flex-direction:column}
#stageSwap .swrow>span b{font:700 14px/1.2 Inter,system-ui,sans-serif;overflow-wrap:anywhere}
#stageSwap .swrow>span small{font:500 12px/1.2 Inter,system-ui,sans-serif;opacity:.85}
#stageSwap .swrow button{min-height:44px;padding:0 10px;white-space:nowrap}
#stageSwap .swfind input{width:100%;min-height:44px;box-sizing:border-box;padding:0 10px;font:500 15px Inter,system-ui,sans-serif;color:var(--type);background:var(--pad);border:1px solid var(--border);border-radius:10px}
@media(min-width:1280px){
 #stageSwap{position:relative}
 #stageSwap.open .swbody{display:flex;position:fixed;right:12px;bottom:calc(var(--safe-end,0px) + 60px);width:min(440px,calc(100vw - 24px));max-height:calc(100vh - 90px);overflow:auto;padding:12px 14px 14px;background:var(--paper);color:var(--type);border:1px solid var(--border);border-radius:16px;box-shadow:0 10px 36px #0004;font-size:14px;z-index:30}
 #stageSwap.open .swbtn{background:var(--chosen);color:var(--contrast)}
 #stageSwap .swbtn{flex-direction:column;gap:1px;padding-inline:6px}
}
@media(max-width:1279px){
 #stageTools #stageToolsHead{order:-2}
 #stageTools #stageSwap{order:-1}
 #stageSwap .swbtn{display:none}
 #stageSwap .swbody{display:flex;flex:1 0 100%}
}
`;
function swapOpen(on: boolean) {
  const sec = document.getElementById('stageSwap');
  if (!sec) return;
  sec.classList.toggle('open', on);
  sec.querySelector('.swbtn')?.setAttribute('aria-expanded', String(on));
  if (on) drawSwap(true);
}
function swapClose() {
  swapOpen(false);
  const tools = $('stageTools');
  if (tools.matches(':popover-open')) tools.hidePopover();
}
function swapLine(c: { key?: string; tempo?: number }) {
  return [c.key, c.tempo ? c.tempo + ' bpm' : ''].filter(Boolean).join(' · ');
}
// The evening's Achter de hand songs of the set on stage (W74), read once per revision.
let reserveFor = '', reserveIds: number[] = [], bandAsked = false;
const swapFailed = failGate();
// On a sub night (M44): the invallers on the gig's line-up and their werklijst, read once per set (a lid's route).
let subsFor = 0, subLists: SubList[] = [];
function drawSwap(list = false) {
  const sec = swapSection(), n = swapNext(), src = stageSrc;
  const onStage = !!(queue && src && !$('stage').hidden);
  const lead = onStage && samenRole() !== 'follow';
  // Followers read the evening's reserve (M44, A2 BC-9): what could come, without the controls (the leader decides).
  const follow = onStage && !lead;
  if (onStage && src && reserveFor !== `${src.id}:${src.rev}`) {
    const at = reserveFor = `${src.id}:${src.rev}`;
    void import('./setlists.ts').then(m => m.stageReserve(src.id, src.rev)).then(ids => { if (reserveFor === at) { reserveIds = ids; drawSwap(true) } }, () => {});
  }
  if (lead && src && may('beheer') && subsFor !== src.id) {
    const at = subsFor = src.id;
    void api<{ subs: SubList[] }>('GET', `/api/setlists/${at}/reserve-subs`, undefined, true).then(r => { if (subsFor === at) { subLists = r.ok ? r.j.subs ?? [] : []; drawSwap(true) } });
  }
  // ROB-0: a failed list read waits a while, so each keystroke in the search does not ask again.
  if (!band.length && onStage && !bandAsked && swapFailed.mayTry('band')) { bandAsked = true; void loadBandSongs().then(() => { bandAsked = false; if (band.length) { swapFailed.ok('band'); drawSwap(true) } else swapFailed.fail('band') }) }
  const onSet = new Set((queue ?? []).flatMap(e => e.kind === 'song' && e.id ? [e.id] : []));
  const cands = band.filter(b => !b.version_of).map(b => ({ id: b.id, title: b.title || tr('songs.untitled'), artist: b.artist, key: b.key, tempo: b.tempo || undefined, status: b.status }));
  const keep = new Set(reserveIds.filter(id => !onSet.has(id)));
  const extra = cands.filter(c => keep.has(c.id));
  // The set runs short or someone calls a song: Achter de hand and the search stay at the last song too (I15 moments 1 and 4).
  const can = lead && (!!n || extra.length > 0 || cands.length > 0) || follow && extra.length > 0;
  sec.hidden = !can;
  if (!can || !queue) { sec.classList.remove('open'); return }
  sec.classList.toggle('ro', follow);
  sec.querySelector('.swbtn span')!.textContent = tr(follow ? 'reserve.title' : 'stageSwap.open');
  sec.querySelector<HTMLElement>('.swsearch')!.hidden = follow;
  const miss = unprepared(extra.map(c => c.id), lead ? subLists : []);
  const missLine = (id: number) => miss.has(id) ? tr('reserve.notWorked', { names: miss.get(id)!.join(', ') }) : '';
  const ref = n ? n.e : curEntry();
  const refSong = ref?.kind === 'song' ? ref : undefined;
  const base = refSong ? parsed.get(refSong.body) ?? parseSong(refSong.body) : null;
  const key = base?.meta.key ? transposeKey(base.meta.key, refSong!.transpose) : '', tempo = refSong ? refSong.bpm ?? facts(refSong.body).tempo ?? undefined : undefined;
  const next = sec.querySelector<HTMLElement>('.swnext')!;
  next.hidden = !n || follow;
  const res = sec.querySelector<HTMLElement>('.swres')!;
  res.hidden = !extra.length;
  sec.querySelector('.swreswhen')!.textContent = follow ? tr('reserve.stageFollow') : tr(n ? 'reserve.stageBefore' : 'reserve.stageEnd', { title: n?.e.title || '' });
  const rbox = sec.querySelector<HTMLElement>('.swreslist')!, rshown = swapSuggest(extra.map(c => ({ ...c, status: c.status === 'oefenen' ? 'oefenen' : 'klaar' })), { key, tempo }, onSet, follow ? 12 : 6);
  const rsig = (follow ? 'ro|' : '') + rshown.map(c => c.id + missLine(c.id)).join();
  if (list || rbox.dataset.sig !== rsig) {
    rbox.dataset.sig = rsig;
    // A follower's rows read (no button); a reserve song an invaller has not on their werklijst says so (sub night).
    rbox.innerHTML = rshown.map(c => {
      const sub = [swapLine(c) || tr('stageSwap.unknown'), missLine(c.id)].filter(Boolean).join(' · ');
      return follow ? `<div class="swro"><b>${esc(c.title)}</b><small>${esc(sub)}</small></div>`
        : `<button type="button" data-sw-add="${c.id}"${miss.has(c.id) ? ' class="swmiss"' : ''}><b>${icon('plus')} ${esc(c.title)}</b><small>${miss.has(c.id) ? icon('warn', '') : ''}${esc(sub)}</small></button>`;
    }).join('');
    if (!follow) void import('./setlists.ts').then(m => m.prefetchSwap(rshown.map(c => c.id)));
  }
  // A request from the room (M43, A2 BC-13): any song found goes in as Erbij (before the next song, or after the
  // last one) or In plaats van the next song, also when it is not on Achter de hand.
  const q = (sec.querySelector('#swFind') as HTMLInputElement).value;
  const found = sec.querySelector<HTMLElement>('.swfound')!;
  found.hidden = !q.trim();
  const fsig = q.trim() ? q + '|' + (n?.e.title ?? '') + '|' + [...onSet].join() : '';
  if (list || found.dataset.sig !== fsig) {
    found.dataset.sig = fsig;
    const hits = q.trim() ? findSongs(cands, q, onSet) : [];
    found.innerHTML = !q.trim() ? '' : hits.length
      ? `<p class="swhint">${esc(tr(n ? 'stageSwap.foundHint' : 'stageSwap.foundEnd', { title: n?.e.title || '' }))}</p>` + hits.map(c => `<div class="swrow"><span><b>${esc(c.title)}</b><small>${esc([swapLine(c) || tr('stageSwap.unknown'), keep.has(c.id) ? tr('reserve.title') : ''].filter(Boolean).join(' · '))}</small></span><button type="button" data-sw-add="${c.id}">${icon('plus')} ${esc(tr('stageSwap.add'))}</button>${n ? `<button type="button" data-sw-song="${c.id}">${icon('repeat')} ${esc(tr('stageSwap.insteadOf'))}</button>` : ''}</div>`).join('')
      : `<p class="swnone">${esc(tr('stageSwap.noMatch'))}</p>`;
    if (hits.length) void import('./setlists.ts').then(m => m.prefetchSwap(hits.map(c => c.id)));
  }
  if (!n) return;
  sec.querySelector('h3')!.innerHTML = `${esc(tr('stageSwap.next'))}: <b>${esc(n.e.title || tr('songs.untitled'))}</b>${swapLine({ key, tempo }) ? ` <small>${esc(swapLine({ key, tempo }))}</small>` : ''}`;
  const later = sec.querySelector<HTMLButtonElement>('[data-sw=later]')!;
  later.disabled = !applyOp(queueItemsForSwap(), n.at, { kind: 'later' });
  const shown = swapSuggest(cands, { key, tempo }, onSet, 4, keep);
  const box = sec.querySelector<HTMLElement>('.swnext .swlist')!, sig = shown.map(c => c.id).join();
  if (list || box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.innerHTML = shown.length ? shown.map(c => `<button type="button" data-sw-song="${c.id}"><b>${esc(c.title)}</b><small>${esc([swapLine(c) || tr('stageSwap.unknown'), keep.has(c.id) ? tr('reserve.title') : ''].filter(Boolean).join(' · '))}</small></button>`).join('')
      : `<p class="swnone">${esc(tr('stageSwap.none'))}</p>`;
    void import('./setlists.ts').then(m => m.prefetchSwap(shown.map(c => c.id)));
  }
}
/** The set's items as the stage knows them, enough to tell whether Later applies (songs, breaks, medley marks). */
function queueItemsForSwap() {
  const out: { song?: number; break?: boolean; join?: boolean }[] = [];
  for (const e of queue ?? []) {
    if (e.kind === 'break') { out.push({ break: true }); continue }
    const at = swapOcc(e);
    if (!Number.isInteger(at)) continue;
    while (out.length < at) out.push({ break: true });
    out[at] = { song: e.id, ...(e.join ? { join: true } : {}) };
  }
  return out;
}
/** Overslaan (E90, changed by S43): the next song (the whole medley when it starts one) is skipped for tonight
 *  only. Nothing is saved to the set (a gig has its own set since M18, but an unlinked set may still be played on many nights); the toast undoes it. Works offline. */
function skipTonight(undo?: number[]) {
  const n = swapNext();
  if (!queue || (!undo && !n)) return;
  swapClose();
  let idx = undo ?? [];
  if (!undo && n) {
    const at = entrySlot(queue, n.i);
    idx = at.pos === 1 && at.size > 1 ? Array.from({ length: at.size }, (_, k) => n.i + k) : [n.i];
    idx.forEach(i => skipped.add(i));
  } else idx.forEach(i => skipped.delete(i));
  // S55: the band learns the night's skips (and their undo), so Gespeeld afterwards does not propose them as played.
  if (stageSrc) reportSkips(stageSrc.id, idx.flatMap(i => { const e = queue![i]; return e?.kind === 'song' && e.id ? [e.id] : [] }), !!undo);
  clockReplan(clockPlan());
  stageQueueInfo();
  stageMoved(false); // followers get the skips with the next cue
  if (undo) { actToast(tr('stageSwap.undone'), [], 4000, undefined, true); return }
  actToast(tr('stageSwap.skipped', { title: n!.e.title }), [{ label: tr('firstday.undo'), icon: 'undo', run: () => skipTonight(idx) }], 10000, undefined, true);
}
/** After a swap or Later the stage plays a new revision: tonight's skips follow their songs there. */
function carrySkips(from: SetEntry[], to: SetEntry[]) {
  if (!skipped.size) return;
  const ids = [...skipped].map(i => (from[i] as { id?: number })?.id).filter((x): x is number => !!x), next = new Set<number>();
  for (const id of ids) { const k = to.findIndex((e, j) => e.kind === 'song' && e.id === id && !next.has(j)); if (k >= 0) next.add(k) }
  skipped = next;
}
type SwapItems = Parameters<typeof applyOp>[0];
async function stageOp(op: StageOp | { kind: 'undo'; items: SwapItems; label: string }) {
  const src = stageSrc, n = swapNext(), entries = queue;
  if (!entries || !src || swapBusy || (op.kind !== 'undo' && op.kind !== 'insert' && !n)) return;
  swapBusy = true;
  swapClose();
  const keep = swapOcc(curEntry() ?? undefined);
  let before: SwapItems | undefined;
  const label = op.kind === 'undo' ? op.label : op.kind === 'insert'
    ? tr(n ? 'reserve.inserted' : 'reserve.insertedEnd', { title: band.find(b => b.id === op.song)?.title || tr('songs.untitled'), next: n?.e.title || '' })
    : op.kind === 'swap'
    ? tr('stageSwap.swapped', { title: band.find(b => b.id === op.song)?.title || tr('songs.untitled'), old: n!.e.title })
    : tr(op.kind === 'later' ? 'stageSwap.laterDone' : 'stageSwap.skipped', { title: n!.e.title });
  try {
    const { stageChange } = await import('./setlists.ts');
    const res = await holdCues(stageChange(src.id, src.rev, entries, items => {
      before = items.map(x => ({ ...x }));
      return op.kind === 'undo' ? op.items.map(x => ({ ...x })) : applyOp(items, op.kind === 'insert' ? (n ? n.at : items.length) : n!.at, op);
    }));
    if (stageSrc !== src || queue !== entries) return;
    if ('error' in res) { stageToast(tr(res.error === 'conflict' ? 'stageSwap.conflict' : res.error === 'song' ? 'stageSwap.noSong' : 'stageSwap.fail'), 6000); return }
    const i = Number.isInteger(keep) ? res.entries.findIndex(e => swapOcc(e) === keep) : -1;
    carrySkips(entries, res.entries);
    queue = res.entries; qi = i >= 0 ? i : Math.min(qi, queue.length - 1);
    stageSrc = { id: src.id, rev: res.rev };
    // Samen carries the new revision; everyone following loads it.
    if (res.rev !== src.rev) stageView(stageReader(stageSrc));
    clockReplan(clockPlan());
    stageQueueInfo();
    const undo = before;
    const acts = undo && op.kind !== 'undo' ? [{ label: tr('firstday.undo'), icon: 'undo', run: () => void stageOp({ kind: 'undo', items: undo, label: tr('stageSwap.undone') }) }] : [];
    actToast(res.queued ? `${label} · ${tr('stageSwap.queued')}` : label, acts, 10000, undefined, true);
  } finally { swapBusy = false }
}
/** A change kept on this device reached the band (setlists.ts flushStageChanges): the stage plays that revision now. */
addEventListener('akkoord-stage-saved', e => {
  const d = (e as CustomEvent<{ id: number; base: number; rev: number }>).detail;
  if (!queue || !stageSrc || stageSrc.id !== d.id || stageSrc.rev !== d.base) return;
  stageSrc = { id: d.id, rev: d.rev };
  queue = queue.map(x => x.kind === 'song' && x.occurrence ? { ...x, occurrence: x.occurrence.replace(/^(\d+):\d+:/, `$1:${d.rev}:`) } : x);
  stageView(stageReader(stageSrc));
});
/** Play a set on stage, starting at entry i. */
export function playSet(entries: SetEntry[], i = 0, anchor?: number, source?: { id:number; rev:number }, remote=false) {
  if (!entries.length) return;
  soloEntry=null;skipped=new Set();queue = entries; qi = Math.max(0, Math.min(entries.length - 1, i)); stageSrc = source ? { id: source.id, rev: source.rev } : undefined; // a copy: the set page's own object moves on with its saves
  // The set: its source, else the occurrence of its songs ("set:rev:index").
  const occ = entries.find((x): x is Extract<SetEntry, { kind: 'song' }> => x.kind === 'song' && !!x.occurrence)?.occurrence;
  void loadSetParts(source?.id ?? (occ ? +occ.split(':')[0] || undefined : undefined));
  stageOpen(source,remote);
  clockStart(entries.map(e => e.kind === 'break' ? { song: false as const, note: e.note } : { song: true as const, title: e.title, seconds: facts(e.body).duration }), qi, anchor);
}
/**
 * Print a set with my paper (Opmaak → Papier): the running order first (unless
 * switched off), then every song with its own layout and its gig transpose and
 * capo. Double-sided, every song starts on a new sheet (a blank back fills in),
 * so songs can be moved in the binder, and the punched side follows the sheet.
 * gig: the gig the set is for; its times (draaiboek) go on the running order.
 * sub: the line under the title; a function formats it in the reader's language.
 */
export async function printSet(name: string, sub: string | (() => string), entries: SetEntry[], set?: number, gig?: GigTimes | null, reserve: Extract<SetEntry, { kind: 'song' }>[] = []) {
  // My paper first, the same rows as Opmaak → Papier: the binder is set up here too.
  // Voor wie starts at me every time (E33).
  setFor = null;
  const asked = modal({ title: tr('chart.setPrint'), icon: 'page', ok: tr('songs.print'),
    note: `<span class="small">${tr('chart.paperNote')}</span><div class="laybar paperrows" id="setPaper">${paperRowsHtml('sp', reserve.length)}</div>` });
  drawLayPrefs();
  if (!await asked) { setFor = null; return }
  const who = setFor;
  setFor = null;
  // Achter de hand (W84): the reader's choice; with Met bladen its sheets follow the set's songs.
  const shown = asPerson(who, () => settings.setReserve);
  const res = shown === 'off' ? [] : reserve;
  const songs = [...entries.filter((e): e is Extract<SetEntry, { kind: 'song' }> => e.kind === 'song'), ...(shown === 'sheets' ? reserve : [])];
  if (songs.some(e => e.id && e.body.includes(':'))) await loadSetParts(set, true);
  // The band's paper for me (the gig's key and capo); for a bandmate the gig's
  // key with their own capo, their part and their paper.
  const box = $('print'), inked = new Map<number, HTMLElement[]>();
  asReader(who, () => setPages(box, inked, name, typeof sub === 'string' ? sub : sub(), entries, songs, who, gig ?? null, res, shown === 'sheets'));
  printLang(who);
  render(); // back to this device's open song (tuning etc.)
  asPerson(who, usePaperRule); // their paper size
  await inkPrintSongs(box, inked, who ? who.id : 'me');
  const own = who || !inkPrintOn() ? [] : [...inked].flatMap(([id, pages]) => {
    const e = songs.find(x => x.id === id), ctx = e && stageOwnCtx(e);
    return ctx ? [{ ctx, pages }] : [];
  });
  await ownPrint(box, own, !!who);
  print();
}
/** The set's sheets into box (call inside asPerson for a bandmate); inked gets each song's pages. */
/** A gig's times for the set's running order (E33): the event's start and its draaiboek. */
export interface GigTimes { start?: string; details?: { load_in?: string; soundcheck?: string; doors?: string; set_start?: string; set_end?: string; curfew?: string } }
/**
 * The gig's day on the running order, "charts plus times": arrival, soundcheck,
 * doors, each set and break from the set start (songs' Duur:, a break's
 * minutes), the end and the curfew, as on the draaiboek, in the reader's locale.
 * Empty without a gig or without any time.
 */
function coverTimes(gig: GigTimes | null, entries: SetEntry[]): string {
  if (!gig) return '';
  const p = setPlan(entries.map(e => e.kind === 'break' ? { song: false as const, note: e.note } : { song: true as const, title: e.title, seconds: facts(e.body).duration ?? 0 }));
  const lines = dayLines({ ...gig.details, set_start: gig.details?.set_start || gig.start || undefined }, p.items.length ? p : null);
  const rows = lines.map(l => [localClock(l.at, locale()), l.what, l.sub ?? ''] as const).filter(([at]) => at);
  return rows.length ? `<dl class="times">${rows.map(([at, what, sub]) => `<dt>${esc(at)}</dt><dd>${esc(what)}${sub ? ` <span>${esc(sub)}</span>` : ''}</dd>`).join('')}</dl>` : '';
}
/**
 * The evening's Achter de hand under the running order (W84, I15 R4: on the
 * paper set, at the bottom): by title, with key, tempo and length for a swap
 * or a request; not numbered and not counted in the set's length.
 */
function coverReserve(reserve: Extract<SetEntry, { kind: 'song' }>[], sheets: boolean): string {
  if (!reserve.length) return '';
  const rows = reserve.map(e => {
    const f = facts(e.body), key = (parsed.get(e.body) ?? parseSong(e.body)).meta.key;
    const meta = [key, (e.bpm ?? f.tempo) ? `${e.bpm ?? f.tempo} bpm` : '', f.duration ? `${Math.floor(f.duration / 60)}:${String(f.duration % 60).padStart(2, '0')}` : ''].filter(Boolean).join(' · ');
    return `<li><b>${esc(e.title || tr('songs.untitled'))}</b>${meta ? ` <span>${esc(meta)}</span>` : ''}</li>`;
  }).join('');
  return `<section class="res"><h2>${esc(tr('reserve.title'))} <span>· ${esc(tr('reserve.printNote'))}</span></h2><ul>${rows}</ul>${sheets ? `<p class="resnote">${esc(tr('reserve.printBack'))}</p>` : ''}</section>`;
}
function setPages(box: HTMLElement, inked: Map<number, HTMLElement[]>, name: string, sub: string, entries: SetEntry[], songs: Extract<SetEntry, { kind: 'song' }>[], who: PrintPerson | null, gig: GigTimes | null, reserve: Extract<SetEntry, { kind: 'song' }>[] = [], sheets = false) {
  const pp = paperPrefs();
  // Their own capo, else the gig's (the cover row says what their pages show).
  const capoAt = (e: Extract<SetEntry, { kind: 'song' }>) => (who && e.id ? who.views.get(e.id)?.capo : undefined) ?? e.capo;
  const views = songs.map(e => who ? entryView({ ...e, mine: e.id ? who.views.get(e.id) : undefined }, 0, true) : entryView(e, 0, false));
  for(const v of views)v.paper=true;
  const fits = views.map(v => layout(v, printFrame(v), printOpts(v), 'pt', 40, false, paperRo(v, false)).f.pages);
  const parts = settings.setIndex ? [1, ...fits] : fits;
  const { base, blankAfter } = setSheets(parts, pp.duplex);
  const fr0 = paperFrame(pp, 0, 0);
  const blank = `<div class="ak-page ak-blank" style="width:${fr0.width}pt;height:${fr0.height}pt"></div>`;
  let html = '', k = 0;
  if (settings.setIndex) {
    let n = 0;
    const facts1 = (e: Extract<SetEntry, { kind: 'song' }>) => `${(e.bpm ?? facts(e.body).tempo) ? ` <span>${e.bpm ?? facts(e.body).tempo} bpm</span>` : ''}${e.transpose ? ` <span>${fmtSteps(e.transpose)}</span>` : ''}${capoAt(e) ? ` <span>${esc(tr('musicMsg.capo'))} ${capoAt(e)}</span>` : ''}${e.note ? ` <i>${esc(e.note)}</i>` : ''}${e.gone ? ` <i class="vgone">${esc(tr('verGone.tag', { name: e.gone }))}</i>` : ''}`;
    // A medley is one numbered slot with its songs under it, each with its own facts (E88).
    const rows = entries.map((e, i) => {
      if (e.kind === 'break') return `<li class="brk">${tr('context.pause')}${e.note ? ' · ' + esc(e.note) : ''}</li>`;
      const at = entrySlot(entries, i), title = esc(e.title || tr('songs.untitled'));
      if (at.size < 2) return `<li><b>${++n}. ${title}</b>${facts1(e)}</li>`;
      const head = at.pos === 1 ? `<li class="med"><b>${++n}. ${esc(tr('setlist.medley'))}${e.medley ? ' · ' + esc(e.medley) : ''}</b><ol type="a">` : '';
      return `${head}<li><b>${title}</b>${facts1(e)}</li>${at.pos === at.size ? '</ol></li>' : ''}`;
    }).join('');
    const pad = `padding:${fr0.margin}pt ${fr0.width - pageLeft(fr0, 0) - contentWidth(fr0)}pt ${fr0.margin}pt ${pageLeft(fr0, 0)}pt`;
    const forLine = who ? `<p class="for">${esc(tr('chart.printForCover', { name: who.name }))}</p>` : '';
    const times = coverTimes(gig, entries), res = coverReserve(reserve, sheets);
    // A long set with its reserve and times reads smaller, so the cover stays one page.
    const dense = entries.length * 28.5 + (reserve.length ? 44 + Math.ceil(reserve.length / 2) * 17.6 : 0) + (times.match(/<dt>/g)?.length ?? 0) * 16.5 > fr0.height - 2 * fr0.margin - 110;
    html += `<div class="ak-page ak-cover${dense ? ' dense' : ''}" style="width:${fr0.width}pt;height:${fr0.height}pt;${pad}"><h1>${esc(name || uiText('agenda.setlist'))}</h1><p>${esc(sub)}</p>${forLine}${times}<ol>${rows}</ol>${res}</div>`;
    if (blankAfter[k++]) html += blank;
  }
  // Each song with its own layout (Opmaak), so every song keeps its own fit.
  // Its pages carry the song, so its ink lands on them in the same paper frame (E32).
  box.innerHTML = html;
  views.forEach((v, i) => {
    const t = document.createElement('template');
    t.innerHTML = layout(v, printFrame(v, base[k]), printOpts(v), 'pt', 40, false, paperRo(v, false)).html + (blankAfter[k++] ? blank : '');
    const id = songs[i].id;
    if (id) for (const pg of t.content.querySelectorAll<HTMLElement>('.ak-page:not(.ak-blank)')) inked.set(id, [...inked.get(id) ?? [], pg]);
    box.append(t.content);
  });
}

function stageRender() {
  clearSight();
  pdfGen++;
  // The next song of the set: a change that waited for the one on show comes in now (J11 §5).
  if (held?.entry && held.entry.i >= 0 && held.entry.i !== qi) { const h = held.entry; dropNews(); if (queue?.[h.i] === h.from) queue[h.i] = h.next }
  const e = curEntry();
  // Reserve the same space across page turns. The clock and next-song
  // cue must never obscure a chord even when the last page is full.
  $('stage').classList.toggle('in-set', !!queue);
  $('stage').classList.toggle('has-next', !!queue?.slice(qi + 1).some(x => x.kind === 'song'));
  for (const id of ['stageSongTools', 'stageDeskSong']) { const g = document.getElementById(id); if (g) g.hidden = e?.kind === 'break' }
  $('stageNow').hidden = true;
  $('stagePlay').hidden = false;
  $('stageScale').textContent = Math.round(settings.stageScale * 100) + '%';
  ($('stageSmaller') as HTMLButtonElement).disabled = settings.stageScale <= .8;
  ($('stageBigger') as HTMLButtonElement).disabled = settings.stageScale >= 1.5;
  const scrollMode = stageMode() === 'scroll';
  $('stageLay').textContent = scrollMode ? tr('set.scroll') : tr('set.pages');
  $('stageLay').setAttribute('aria-label', scrollMode ? tr('set.stagePages') : tr('set.stageScroll'));
  if (e?.kind === 'break') {
    stageParts(false, stageRender);
    scrolling = false; stagePage = 0;
    const st = $('stage'); st.classList.remove('scroll');
    stopGlide(); off = 0; st.classList.remove('moving');
    delete st.dataset.chunks; delete st.dataset.cur;
    st.innerHTML = `<div class="ak-pause"><b>${tr('context.pause')}</b>${e.note ? `<span>${esc(e.note)}</span>` : ''}</div>`;
    $('stageP').textContent = ''; stagePages = 1; drawDots(); stageQueueInfo(); stageSource(); return 1;
  }
  const pr = stagePdfEntry();
  stagePdfTools(pr);
  if (pr) return stagePdf(pr);
  const v = e ? entryView(e, viewSemis) : makeView(viewSemis);
  stageParts(!!v.mine?.length && !settings.hideTabs && v.song.sections.some(s => visibleParts(s, v.mine!).hiddenParts?.length), stageRender);
  if (samenRole() === 'lead') leadChunks(v);
  // The sounding key comes from the original, before personal capo or
  // written sax notation, and includes the temporary stage shift.
  const own = (e ? entrySteps(e) : trying ? 0 : sheetGig()?.transpose ?? mine.semis) + viewSemis;
  const key = (e ? parsed.get(e.body) ?? parseSong(e.body) : song).meta.key;
  $('stageT').textContent = fmtSemis(own);
  $('stageKeyName').textContent = key ? tr('chart.sounds',{key:transposeKey(key,own)}) : '';
  if (chunkMode()) {
    const n = chunkStage(v);
    stageQueueInfo(); stageSource();
    if (!remoteTurn) stageReflow();
    return n;
  }
  scrolling = stageMode() === 'scroll';
  const size = stageSize();
  const { f, html } = stageLayout(v, scrolling, size.width, Math.max(100, $('stage').clientHeight));
  scrolling ||= f.over;
  stagePage = Math.min(stagePage, f.pages - 1);
  const st = $('stage'), top = st.scrollTop;
  delete st.dataset.chunks; delete st.dataset.cur;
  st.classList.toggle('scroll', scrolling);
  stopGlide(); off = 0; st.classList.remove('moving');
  st.innerHTML = html;
  inkAttach(st, e ? e.id ?? null : cur?.kind === 'band' ? cur.id : null);
  ownAttach(st, stageOwnCtx(e));
  attachRemarks(st, stageRemarkCtx(e));
  if (scrolling) st.scrollTop = top;
  stagePages = f.pages;
  if (!scrolling) showStagePage();
  else { $('stageP').textContent = tr('set.scroll'); drawDots(); midiHere() }
  fitStageHead(st);
  stageQueueInfo(); stageSource();
  if (!remoteTurn) stageReflow();
  return f.pages;
}
// ---------- a PDF as the reading view (M29) ----------
// A member who reads this song as one of its PDFs sees its pages as the
// song's stage pages. Pedal, swipe, dots and the set's next song work as on
// the band's sheet; in Samen the song follows, the pages are the reader's own.
let pdfGen = 0, pdfShown: { doc: PdfDoc | null; file: number } | null = null;
const stageSongId = (e = curEntry()): number | null => e ? (e.kind === 'song' ? e.id ?? null : null) : cur?.kind === 'band' ? cur.id : null;
function stagePdfEntry(): Reading | undefined {
  const e = curEntry();
  if (e?.kind === 'break' || $('stage').hidden) return;
  const id = stageSongId(e);
  if (!readingsLoaded()) {
    const gen = pdfGen;
    void loadReadings().then(() => { if (gen === pdfGen && !$('stage').hidden && pdfFor(stageSongId())) stageRender() });
    return;
  }
  return pdfFor(id);
}
/** Dit liedje on stage: Bandtekst lezen / PDF lezen, and no text tools on a PDF page. */
function stagePdfTools(pr: Reading | undefined) {
  if (!pr) { pdfShown = null; delete $('stage').dataset.pdf }
  const id = stageSongId(), saved = readingOf(id);
  const b = document.getElementById('stageRead');
  if (b) {
    b.hidden = !saved;
    const text = !!id && readsAsText(id);
    b.setAttribute('aria-pressed', String(text));
    b.innerHTML = `${icon(text ? 'file' : 'page')}<span>${esc(tr(text ? 'pdfRead.pdfText' : 'pdfRead.bandText'))}</span>`;
  }
  for (const el of [$('stageDn').parentElement, $('stageSmaller').parentElement, $('stageLay')]) if (el) el.hidden = !!pr;
}
function stagePdf(r: Reading): number {
  stageParts(false, stageRender);
  const st = $('stage'), want = stagePage, gen = pdfGen;
  scrolling = false; st.classList.remove('scroll');
  stopGlide(); off = 0; st.classList.remove('moving');
  delete st.dataset.chunks; delete st.dataset.cur;
  st.dataset.pdf = '1';
  $('stageT').textContent = ''; $('stageKeyName').textContent = '';
  const show = (html: string, n: number, doc: PdfDoc | null) => {
    pdfShown = { doc, file: r.file };
    st.innerHTML = html;
    stagePages = n; stagePage = Math.max(0, Math.min(want, n - 1));
    showStagePage();
    inkAttach(st, r.song); // the own pen on the pages (M30), sized by showStagePage
    stageQueueInfo(); stageSource();
  };
  const now = pdfDocNow(r);
  if (now && 'doc' in now) { show(pagesHTML(r, now.doc), now.doc.pages.length, now.doc); return stagePages }
  show(failHTML(r, 'loading'), 1, null);
  void pdfDoc(r).then(x => {
    if (gen !== pdfGen || st.hidden) return;
    if ('error' in x) show(failHTML(r, x.error), 1, null);
    else show(pagesHTML(r, x.doc), x.doc.pages.length, x.doc);
  });
  return 1;
}
export function stageReadToggle() {
  const id = stageSongId();
  if (!id) return;
  toggleAsText(id); stagePage = 0; stageRender();
}
/**
 * The stage head is one line of title and one of facts ("Jij: Bas · Toonsoort C").
 * On a narrow screen each line shrinks to its width rather than cut a word off,
 * so a stand-in reads the whole title and her part at a glance (S51). Below about
 * half its size a line keeps the ellipsis and names itself in full in its tooltip.
 */
function fitStageHead(root: HTMLElement) {
  const lines = root.querySelectorAll<HTMLElement>('.ak-head>.ak-t,.ak-head>.ak-s');
  const fit = () => {
    for (const el of lines) {
      if (!el.isConnected) return;
      const base = parseFloat(el.dataset.fs ??= el.style.fontSize);
      if (!base) continue;
      el.style.fontSize = base + 'px';
      el.removeAttribute('title');
      if (el.scrollWidth <= el.clientWidth + 1 || !el.clientWidth) continue;
      const floor = el.classList.contains('ak-t') ? .5 : .6;
      const k = Math.max(floor, Math.floor(el.clientWidth / el.scrollWidth * 100) / 100 - .01);
      el.style.fontSize = (base * k).toFixed(2) + 'px';
      if (el.scrollWidth > el.clientWidth + 1) el.title = el.textContent ?? '';
    }
  };
  fit();
  void document.fonts?.ready.then(fit);
}
// ---------- stage page carousel ----------
// Every page of the song stays in #stage, stacked in one grid cell (off-screen ones
// [hidden] but laid out, so ink lands right on every page). The strip is
// positioned by stagePage (where it is going) plus off (px, how far the strip still
// is from there). Page i sits at (i - stagePage) * width + off; a page is shown only
// while it overlaps the screen, so at rest only the current page is (and the
// neighbours ride along, attached, while the strip moves). A drag moves off with the
// finger; every turn (release, key, pedal, tap, dot, auto) rebases stagePage and
// glides off back to 0 with an ease-out that starts at the release speed.
// Chosen over CSS scroll-snap: that cannot be grabbed with a mouse, needs pointer
// code anyway for the set queue past the last page, and loses its scroll position
// on each re-render. View transitions animate snapshots and cannot follow a finger.
let off = 0, glide = 0, glideGen = 0;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const pageW = () => $('stage').clientWidth || innerWidth;
function stopGlide() { if (glide) cancelAnimationFrame(glide); glide = 0; glideGen++ }
function placePages() {
  const st = $('stage'), W = pageW();
  st.classList.toggle('moving', off !== 0);
  [...st.children].forEach((p, i) => {
    const el = p as HTMLElement, x = (i - stagePage) * W + off, show = Math.abs(x) < W - 0.5;
    el.hidden = !show;
    el.style.translate = show && x ? `${x.toFixed(1)}px 0` : '';
  });
  if (pdfShown?.doc) paintPages(st, pdfShown.doc, stagePage);
}
/** Glide off back to 0; v (px/ms) is the release speed, so a flick keeps its momentum. */
function settle(v = 0) {
  stopGlide();
  if (!off || reducedMotion.matches) { off = 0; placePages(); return }
  placePages(); // show the moving strip now, not a frame later
  const from = off, t0 = performance.now();
  const dur = Math.max(160, Math.min(420, Math.abs(v) > 0.05 ? 3 * Math.abs(from) / Math.abs(v) : 300));
  const step = (now: number) => {
    const k = Math.max(0, Math.min(1, (now - t0) / dur));
    off = k >= 1 ? 0 : from * (1 - k) ** 3;
    placePages();
    glide = off ? requestAnimationFrame(step) : 0;
  };
  glide = requestAnimationFrame(step);
  const gen = glideGen;
  setTimeout(() => { if (gen === glideGen && glide && off) { stopGlide(); off = 0; placePages() } }, dur + 250); // no frames (hidden tab): land anyway
}
/** Make page `to` the reference page without moving anything on screen. */
function rebase(to: number) { off += (to - stagePage) * pageW(); stagePage = to }
/** Turn to page `to`, sliding the strip there (instant with reduced motion). */
function turnTo(to: number, v = 0) {
  to = Math.max(0, Math.min(stagePages - 1, to));
  if (to !== stagePage) { if (!remoteTurn && chunkMode() !== 'follow' && !pdfShown) stageMoved(); rebase(to) }
  showLabel();
  settle(v);
}
/** Show stagePage among the rendered pages without rebuilding them (no flicker). */
function showStagePage() {
  placePages();
  showLabel();
}
// Do not measure the sliding strip. Its two transient pages are not a
// follower's reading position. A late small screen can scroll inside a page.
let sightTimer = 0;
function updateSight() {
  const st = $('stage');
  const role = st.hidden ? samenRole() : chunkMode();
  if (role === 'follow') { reportScreen(); return }
  if (role !== 'lead' || sightTimer) return;
  sightTimer = window.setTimeout(() => {
    sightTimer = 0;
    if (st.hidden) {
      showSight($('pages'), samenRole() === 'lead' && $('vSongs').classList.contains('active') ? sharedViews() : undefined);
      return;
    }
    if (chunkMode() !== 'lead') return;
    if (st.classList.contains('moving')) { clearSight(); updateSight(); return }
    showSight(st, sharedViews());
  }, 50);
}
// A drawing cue points to a line, never a pixel or a leader's page
// number. Keep the follower's own columns, zoom and reading mode.
export function lookAtInk(unit: number) {
  if (!Number.isInteger(unit) || unit < 0 || unit > 9999 || samenRole() !== 'follow') return;
  const st = $('stage'), root = st.hidden ? $('pages') : st;
  const find = () => {
    const rows = [...root.querySelectorAll<HTMLElement>(`[data-unit="${unit}"]`)];
    return rows.find(r => !r.closest('[hidden]')) ?? rows[0];
  };
  let row = find();
  if (!row) return;
  if (st.hidden && root.querySelector('.pnav')) {
    const page = [...root.children].indexOf(row.closest('.pw')!);
    if (page >= 0 && prevPage !== page) {
      prevPage = page; render();
      row = find();
      if (!row) return;
    }
  } else if (!st.hidden && !scrolling) {
    const to = Number(row.closest<HTMLElement>('.ak-page[data-page]')?.dataset.page) - 1;
    if (to >= 0 && to < stagePages && to !== stagePage) {
      if (chunkMode() === 'follow' && chunkSet) {
        localTurn = to === screenAt(chunkScr, chunkCur) ? undefined :
          { song: chunkSet.song, leader: chunkSet.chunks[chunkCur][0], row: unit };
      }
      remoteTurn = true;
      try { turnTo(to) } finally { remoteTurn = false }
    }
  }
  for (const box of [row.closest<HTMLElement>('.ak-cb'), root]) {
    if (!box) continue;
    const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (box.scrollHeight > box.clientHeight) box.scrollTop += r.top + r.height / 2 - b.top - b.height / 2;
    if (st.hidden && (r.left < b.left || r.right > b.right)) box.scrollLeft += r.left - b.left - 12;
  }
  const mark = row;
  mark.dataset.inkLook = '1';
  const flash = mark.animate([{backgroundColor:'#f5c40088'}, {backgroundColor:'transparent'}], 4200);
  flash.onfinish = () => { delete mark.dataset.inkLook };
  reportScreen();
}
export function visibleUnits() {
  const st = $('stage');
  if (st.hidden) return readSight($('pages'));
  if (chunkMode() !== 'follow') return;
  if (st.classList.contains('moving')) { reportScreen(); return }
  return readSight(st);
}
function showLabel() {
  const cm = chunkMode();
  if (cm) updateSight();
  $('stageP').textContent = cm ? chunkText() : `${stagePage + 1}/${stagePages}`;
  $('stageP').title = cm === 'lead' && chunkSet ? tr('chart.bound',{device:chunkSet.binding}) : '';
  const away = cm === 'follow' && !!chunkSet && !scrolling && stagePage !== screenAt(chunkScr, chunkCur);
  $('stageNow').hidden = !away;
  $('stagePlay').hidden = away;
  drawDots();
  nextShow();
  midiHere();
}
/**
 * MIDI out (M61): my own sound (W80) in effect at the section I read, as a
 * program change on my keyboard. Called after every turn and render, mine or
 * the Samen leader's; costs nothing unless this device sends MIDI.
 */
function midiHere(seq?: number) {
  const st = $('stage');
  if (!midiSends() || st.hidden || curEntry()?.kind === 'break') return;
  const items = [...st.querySelectorAll<HTMLElement>('[data-seq],.ak-cue[data-cue="keys"]')].map(el => el.classList.contains('ak-cue')
    ? { patch: el.querySelector('.ak-patch:not(.ak-patchadd)')?.textContent ?? '' } : { seq: Number(el.dataset.seq) });
  midiSound(qi + ':' + songKey(), soundAt(items, seq ?? stagePosition().section));
}
/** Page indicator: one dot per page, the current one filled; tap a dot to go there. */
function drawDots() {
  const el = $('stageDots'), n = scrolling || $('stage').hidden || chunkMode() ? 0 : stagePages;
  el.hidden = n < 2;
  if (n < 2) return;
  if (el.childElementCount !== n + 1) el.innerHTML = Array.from({ length: n }, (_, i) => `<button data-pg="${i}" aria-label="${tr('chart.page',{n:i+1})}"></button>`).join('') + '<span role="status"></span>';
  el.querySelector('span')!.textContent = `${stagePage + 1} / ${n}`;
  el.querySelectorAll('button').forEach((b, i) => {
    b.classList.toggle('on', i === stagePage);
    if (i === stagePage) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');
  });
  const selected = el.querySelector<HTMLButtonElement>('.on');
  if (selected) el.scrollLeft = selected.offsetLeft - (el.clientWidth - selected.offsetWidth) / 2;
}
// Auto page-turn: the song's length (Duur:/Length: m:ss, else 3:30) spread over
// the pages, scaled by a speed you can change live. Per device, per song.
let auto = 0, autoP = 0, autoLast = 0, stageFull = false;
// Bladeren chosen for this Podium session: it carries on into every next song of the set until switched off.
// This device remembers the choice: the next Podium starts with it as left (P54b, hands-free on stage).
let autoSet = false;
const AUTO_KEY = 'akkoord.stage.auto';
const speeds = load<Record<string, number>>('akkoord.stage.speed', {});
const songKey = () => { const e = curEntry(); return e?.kind === 'song' ? (e.id?'b'+e.id:'q'+e.title) : songKeyOpen() };
const songKeyOpen = () => cur?.kind === 'band' ? 'b' + cur.id : cur?.kind === 'local' ? 'l' + cur.lid : '-';

// ---------- play-along hooks (follow.ts) ----------
/** The song on screen: the stage's set entry, else the open song. */
async function saveTempo(value:number, pattern=false) {
  const c=cur;
  if (!app.me || !full() || c?.kind!=='band' || app.me.band_status?.state==='readonly' || !shownSong()?.editable) return;
  if (dirty || conflict || saving) {toast(uiText('uiLiedjes.bewaarEerstJeWijzigingenAan')); return}
  const before=src().value, rev=c.rev, id=docId(c), who=owner();
  const version=shownVersion()?.name || (c.v ? `${uiText('firstday.version')} `+c.v : 'Bandversie');
  const meter=pattern && await choosePattern((song.title || uiText('firstday.untitled'))+' · '+version,song.meta.time,song.meta.tempo);
  if (pattern && !meter) return;
  const after=meter ? patternText(before,meter) : tempoText(before,value);
  if (!after) {toast(uiText('uiLiedjes.erStaanDubbeleTempoOf'),5000);return}
  if (before===after) {toast(pattern?uiText('uiLiedjes.ditIsAlHetKlikpatroon'):uiText('uiLiedjes.ditIsAlHetLiedtempo'));return}
  const label=pattern ? 'Klikpatroon' : `${uiText('setlist.songTempo')} ${value} bpm`;
  const draftKey=`akkoord.tempo.${who}.${id}`;
  const ok=pattern || await modal({title:uiText('uiLiedjes.alsLiedtempoBewaren'),icon:'metro',ok:uiText('uiLiedjes.bewarenVoorDeBand'),
    note:`<b>${esc(song.title || uiText('firstday.untitled'))} · ${esc(version)}</b><br>${esc(song.meta.tempo || uiText('uiLiedjes.geenTempo'))} → <b>${value} bpm</b><br>${uiText('uiLiedjes.deBandKrijgtEenNieuwe2')}`});
  if (!ok || cur!==c || owner()!==who) return;
  const apply=async (from:string,to:string,base:number,name:string) => {
    if (cur!==c || owner()!==who || !shownSong()?.editable || c.rev!==base || dirty || saving || conflict || src().value!==from) {
      toast(uiText('uiLiedjes.hetLiedjeIsIntussenGewijzigd')); return;
    }
    src().value=to;
    const r=await commitBand({body:to,base,kind:'text',label:name});
    if (cur!==c || owner()!==who) return;
    if (r.ok) return r.doc.rev;
    if (r.status===409 && r.current) {
      dirty=true; checkpoint(); rerender(); showConflict(r.current);
    } else {
      if (src().value===to) src().value=from;
      if (pattern) { toast(uiText('uiLiedjes.klikpatroonNietOpgeslagenProbeerHet'),5000); return }
      if (!r.status && name===label && store(draftKey,{value,base})) {
        toast(uiText('uiLiedjes.tempoLokaalBewaardControleerHet'),5000);
      } else toast(uiText('uiLiedjes.tempoNietOpgeslagenProbeerHet'),5000);
    }
  };
  const committed=await apply(before,after,rev,label);
  if (!committed) return;
  if (!pattern) removeStored(draftKey);
  undoToast(label+` ${uiText('uiOpnames.voorDeBand')}`,async()=>{
    if(await apply(after,before,committed,'Ongedaan: '+label)) toast(pattern?'Klikpatroon teruggezet.':'Liedtempo teruggezet.');
  });
}

// Temporary matching for an embed never writes the member's saved view.
// Leave a later song or a subsequent manual change alone on restoration.
function playerKey(value: number, temporary = false) {
  if (!$('stage').hidden) {
    const before = viewSemis, entry = curEntry();
    viewSemis = value;
    stageRender();
    return () => {
      if (!$('stage').hidden && entry === curEntry() && viewSemis === value) {
        viewSemis = before; stageRender();
      }
    };
  }
  const before = mine, chart = cur;
  const next = { ...mine, semis: value };
  setMine(next, !temporary, true, true);
  return () => { if (chart === cur && mine === next) setMine(before, false) };
}
function shownSong() {
  const e = !$('stage').hidden ? curEntry() : null;
  if (e?.kind === 'break') return null;
  const stage = $('stage').hidden ? undefined : viewSemis;
  if (e) return { key: songKey(), bpm:e.bpm, occurrence:e.occurrence, body: e.body, editable: false, song: e.id, version:e.version,rev:e.rev, semis: e.mine?.semis, transpose: e === soloEntry ? undefined : e.transpose, stage, segue: e !== soloEntry && runsOnHere() };
  return { key: songKeyOpen(), bpm:sheetGig()?.bpm, occurrence:sheetGig()?.occurrence, body: text(), editable: !viewing && !trying && !sheetGig(), tap: !viewing && !sheetGig() && (!trying || !!trying.fill), version:cur?.kind==='band'?cur.v:undefined,rev:cur?.kind==='band'?cur.rev:undefined,dirty,song: cur?.kind === 'band' ? cur.id : undefined, semis: trying ? 0 : mine.semis, transpose: sheetGig()?.transpose, stage };
}
/** Show section seq (play order) on stage: turn to its page, or scroll it near the top. */
function stageFollow(seq: number, progress=0) {
  const st = $('stage'), el = st.querySelector<HTMLElement>(`[data-seq="${seq}"]`);
  if (st.hidden || !el) return;
  if (auto) autoStop();
  if (chunkMode() === 'follow') return;
  if (chunkMode() === 'lead' && chunkSet) {
    const env = chunkEnv(curView()), us = env.us, u = us.findIndex(x => x.seq === seq - (env.seqOff ?? 0));
    const i = u < 0 ? -1 : chunkSet.chunks.findLastIndex(c => c[0] <= u);
    if (i >= 0 && i !== chunkCur) { chunkCur = i; chunkSet.turned = true; chunkShow(); stageMoved() }
    return;
  }
  if (scrolling) { st.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top - st.getBoundingClientRect().top + st.scrollTop - (remoteTurn ? 12 - el.getBoundingClientRect().height*progress/10000 : innerHeight * 0.15)), behavior: remoteTurn || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); return }
  const pg = +(el.closest<HTMLElement>('.ak-page')?.dataset.page ?? 1) - 1;
  if (pg !== stagePage) { autoP = 0; turnTo(pg); drawAuto() }
}
const speed = () => speeds[songKey()] ?? 1;
/** The section plan of the song on stage (song/autoscroll.ts): stamps, bars x tempo, Duur, or 3:30. */
function stagePlan(): Plan {
  const e = curEntry(), s = e?.kind === 'song' ? (parsed.get(e.body) ?? parseSong(e.body)) : song;
  const bpm = (e?.kind === 'song' ? e.bpm : sheetGig()?.bpm) || parseTempo(s.meta.tempo);
  return sectionPlan(s, { bpm, beats: parseMeter(s.meta.time).beats });
}
function stageBasis(plan: Plan) {
  return basisText(plan, {
    estimate: tr('chart.guess'), sections: tr('chart.stamps'), length: tr('chart.length'),
    bars: bpm => tr('chart.bars', { bpm }),
    follow: parts => tr('chart.follows', { sources: parts.join(` ${tr('chart.and')} `) }),
  });
}
function drawAuto() {
  const turn = $('stagePlay');
  const on = !!auto || autoSet;
  if (turn.getAttribute('aria-pressed') !== String(on)) {
    // Reserve playback symbols for the source player beside this action.
    turn.textContent = on ? tr('context.pause') : tr('chart.turn');
    turn.setAttribute('aria-pressed', String(on));
    showStageBar();
  }
  $('stageSpd').textContent = Math.round(speed() * 100) + '%';
  $('stageBar').hidden = !auto;
  ($('stageBar').firstElementChild as HTMLElement).style.width = (autoP * 100).toFixed(1) + '%';
}
let scrolling = false;
// Podium turns pages on every screen by default; scrolling is a choice (Ik → Instellingen, or Indeling).
const stageMode = () => settings.stageLayout === 'auto' ? 'pages' : settings.stageLayout;
// Bladeren (K76): a clock runs through the song's section plan. The page, the
// band's chunk or the scroll position follows the section that plays; the
// pedal (next/previous section, or a page turn while it runs) re-anchors it.
let autoPlan: Plan | null = null, autoClock: Clock | null = null, autoCue = -1, autoWait = 0, autoLeadIn = false;
const nowS = () => performance.now() / 1000;
/** Song time now. Before the song starts (between songs) it stays at 0. */
const autoT = (now = nowS()) => autoClock && !autoWait ? songTime(autoClock, now) : 0;
/** Seconds to look ahead for a page turn: the next page shows just before its first line is due. */
const TURN_AHEAD = 1.5;
/** The sheet parts of section seq on stage (a section can continue over pages or columns), and where p (0..1) falls. */
function sectionPart(seq: number, p: number): { el: HTMLElement; f: number } | null {
  const parts = [...$('stage').querySelectorAll<HTMLElement>(`[data-seq="${seq}"]`)];
  if (!parts.length) return null;
  const hs = parts.map(el => el.offsetHeight || 1), sum = hs.reduce((a, b) => a + b, 0);
  let at = p * sum;
  for (let i = 0; i < parts.length; i++) { if (at <= hs[i] || i === parts.length - 1) return { el: parts[i], f: Math.min(1, at / hs[i]) }; at -= hs[i] }
  return null;
}
/** The chunk (P54b) that holds section seq, leading. */
function chunkOfSeq(seq: number): number {
  if (!chunkSet) return -1;
  const env = chunkEnv(curView()), u = env.us.findIndex(x => x.seq === seq - (env.seqOff ?? 0));
  return u < 0 ? -1 : chunkSet.chunks.findLastIndex(c => c[0] <= u);
}
/** Mark the section that plays (a quiet bar beside it), on every part of it. */
function markNow(seq: number | null) {
  const st = $('stage'), was = st.querySelector<HTMLElement>('.ak-now');
  if (was && seq !== null && was.dataset.seq === String(seq)) return;
  st.querySelectorAll('.ak-now').forEach(el => el.classList.remove('ak-now'));
  if (seq !== null) { st.querySelectorAll(`[data-seq="${seq}"]`).forEach(el => el.classList.add('ak-now')); midiHere(seq) }
}
/** Bring the section at song time t into view: its page, the band's chunk, or the scroll position. */
function autoShow(t: number, dt: number) {
  const plan = autoPlan!, now = placeAt(plan, t), ahead = placeAt(plan, Math.min(plan.total - 0.01, t + TURN_AHEAD * (autoClock?.rate ?? 1)));
  if (now.i < 0) return;
  const seq = plan.cues[now.i].seq;
  markNow(seq);
  const moved = now.i !== autoCue;
  autoCue = now.i;
  const st = $('stage');
  if (chunkMode() === 'lead' && chunkSet) {
    // The leader's own screens (J45): the clock turns to the screen that holds the coming section,
    // as one turn by hand does; the shared position stays that screen's first chunk.
    const c = chunkOfSeq(plan.cues[ahead.i].seq), to = c >= 0 ? screenAt(chunkScr, c) : -1;
    if (to >= 0 && to !== screenAt(chunkScr, chunkCur)) { chunkCur = chunkScr[to][0]; chunkSet.turned = true; chunkShow(); stageMoved() }
    return;
  }
  if (scrolling) {
    const part = sectionPart(seq, now.p);
    if (!part) return;
    const top = part.el.getBoundingClientRect().top - st.getBoundingClientRect().top + st.scrollTop;
    const target = Math.max(0, Math.min(st.scrollHeight - st.clientHeight, top + part.f * part.el.offsetHeight - st.clientHeight * 0.3));
    const d = target - st.scrollTop;
    if (Math.abs(d) > st.clientHeight * 0.8 || reducedMotion.matches) st.scrollTop = target; // a correction: go there
    else if (Math.abs(d) >= 1) st.scrollTop += d * Math.min(1, dt * 2.5);
  } else if (pdfShown) {
    // A PDF has no sections to find: its pages share the song's planned time evenly (a guess, M29).
    const at = Math.min(plan.total - 0.01, t + TURN_AHEAD * (autoClock?.rate ?? 1));
    const pg = Math.min(stagePages - 1, Math.floor(at / (plan.total || 1) * stagePages));
    if (pg !== stagePage) turnTo(pg);
  } else {
    const part = sectionPart(plan.cues[ahead.i].seq, ahead.p);
    const pg = part ? +(part.el.closest<HTMLElement>('.ak-page')?.dataset.page ?? 1) - 1 : stagePage;
    if (pg !== stagePage) turnTo(pg);
  }
  if (moved) stageMoved(false); // followers in Samen get the new section, as with a turn by hand
}
function autoTick() {
  if (!autoPlan || !autoClock) { autoStop(); return }
  const now = nowS(), dt = Math.min(1, now - autoLast); autoLast = now;
  if (autoWait) { // between two songs of a set: the next one starts by itself
    const left = autoWait - now;
    autoP = 1 - Math.max(0, left) / BETWEEN;
    if (left > 0) { markNow(autoPlan.cues[0].seq); drawAuto(); return }
    songBegins(now);
  }
  const t = autoT(now);
  if (t >= autoPlan.total) { autoEnd(); return }
  autoShow(t, dt);
  autoP = Math.min(1, t / (autoPlan.total || 1));
  drawAuto();
}
/**
 * The next song of the set begins (the wait is over, or the pedal cut it
 * short). While the set's audio runs (E34) its ready source starts with the
 * count-in and the sheet's clock starts with the music; once the music plays
 * it leads the sheet. Without a ready source the clock starts now and the
 * stage says why: the sheet never waits for the audio.
 */
function songBegins(now: number) {
  autoWait = 0; autoClock = startClock(now, 0, autoClock?.rate ?? speed());
  carryOn(now);
}
function carryOn(now: number) {
  const lead = stageCarry(why => stageToast(tr(why === 'missing' ? 'chart.audioMissing' : 'chart.audioLate'), 5000));
  if (lead > 0 && autoClock) autoClock = startClock(now + lead, autoClock.at, autoClock.rate);
}
/** The stage's source played to its end (follow.ts): with Bladeren on, the set goes on as at the end of the sheet's own clock. */
function sourceEnded() {
  if (!autoSet || !queue || $('stage').hidden || samenRole() === 'follow' || autoWait) return;
  if (qi < queue.length - 1) { autoLeadIn = true; try { stageSong(1) } finally { autoLeadIn = false } }
}
/** The song is over: in a set, on to the next song after a short wait; else stop at the end. */
function autoEnd() {
  if (queue && qi < queue.length - 1) {
    autoLeadIn = true;
    try { stageSong(1) } finally { autoLeadIn = false }
    return;
  }
  autoP = 1; drawAuto(); autoStop();
}
/** Where Bladeren starts: the section at the top of what is on screen (the start of the song on its first page). */
function autoFrom(plan: Plan): number {
  const st = $('stage'), top = scrolling ? st.scrollTop < 8 : chunkMode() === 'lead' ? chunkCur === 0 : stagePage === 0;
  if (top) return 0;
  const seq = stagePosition().section, c = plan.cues.find(x => x.seq === seq);
  return c ? c.start : 0;
}
function autoStart(wait = false, song = false) {
  if (chunkMode() === 'lead' && chunkSet) chunkSet.turned = true;
  autoStop();
  const plan = stagePlan();
  if (!plan.cues.length) return;
  autoPlan = plan; autoCue = -1;
  const now = nowS();
  autoClock = startClock(now, wait ? 0 : autoFrom(plan), speed());
  autoWait = wait ? now + BETWEEN : 0;
  if (wait) stageToast(tr(stageCarrying() ? 'chart.nextDelayAudio' : 'chart.nextDelay',{n:BETWEEN}), BETWEEN * 1000);
  else if (song) carryOn(now);
  autoLast = now; auto = window.setInterval(autoTick, scrolling ? 50 : 200);
  $('stagePlay').dataset.tip = tr('chart.autoHint',{basis:stageBasis(plan)});
  autoTick();
}
function autoStop() { clearInterval(auto); auto = 0; autoPlan = null; autoClock = null; autoWait = 0; autoCue = -1; markNow(null); drawAuto() }
/** The Bladeren button, P and the pedal's mapping: on for this Podium session, or off. */
function autoToggle() {
  if (auto || autoSet) { autoSet = false; autoStop(); store(AUTO_KEY, false); return }
  autoSet = true; autoStart(); store(AUTO_KEY, true);
  if (autoPlan) stageToast(tr('chart.autoOn',{basis:stageBasis(autoPlan)}), 3500);
}
/** A new song of the set started: Bladeren carries on when chosen (not while following, the leader turns). */
/** Inside a medley (E88) the next song follows at once: no wait, and its source starts without a count-in. */
const runsOnHere = () => !!queue && entrySlot(queue, qi).runsOn;
function autoResume() { if (autoSet && samenRole() !== 'follow' && !auto && queue?.[qi]?.kind !== 'break') autoStart(autoLeadIn && !runsOnHere(), true) }
/**
 * Next or previous section (the pedal, or a turn while Bladeren runs). Running,
 * it re-anchors the clock (song/autoscroll.ts correct): pressing is a
 * correction, never required. Past the last section: the next song.
 */
function sectionStep(d: number) {
  if (!auto || !autoPlan || !autoClock) { // not running: show the next or previous section
    const seq = stagePosition().section, plan = stagePlan(), last = plan.cues.length - 1;
    const to = Math.max(0, seq) + d;
    if (to > last || to < 0) { stageGo(d); return }
    if (!$('stage').querySelector(`[data-seq="${to}"]`)) { stageGo(d); return }
    stageFollow(to); stageMoved(); midiHere(to);
    return;
  }
  const now = nowS();
  if (autoWait) { // waiting for the next song: next starts it now, previous goes back
    if (d > 0) { songBegins(now); autoTick() } else stageSong(-1);
    return;
  }
  const i = cueAt(autoPlan, autoT(now)), to = i + d;
  if (to >= autoPlan.cues.length) { autoEnd(); return }
  autoClock = correct(autoPlan, autoClock, now, Math.max(0, to));
  autoCue = -1; autoTick();
}
/** A page turned by hand while Bladeren runs: the clock jumps to that page's first section. */
function autoToPage() {
  if (!autoPlan || !autoClock) return;
  const pg = $('stage').querySelector<HTMLElement>(`.ak-page[data-page="${stagePage + 1}"]`);
  const seq = Number(pg?.querySelector<HTMLElement>('[data-seq]')?.dataset.seq ?? -1), i = autoPlan.cues.findIndex(c => c.seq === seq);
  if (i < 0) return;
  autoWait = 0; autoClock = correct(autoPlan, autoClock, nowS(), i); autoCue = -1;
}
function setSpeed(f: number) {
  const before = speed();
  speeds[songKey()] = Math.max(0.3, Math.min(3, Math.round(speed() * f * 20) / 20)); store('akkoord.stage.speed', speeds);
  if (autoClock) autoClock = withRate(autoClock, nowS(), autoClock.rate * speed() / before);
  drawAuto();
}

let stageReturn: HTMLElement | null = null;
const stageBackground = new Set<HTMLElement>();
async function keepAwake() {
  if (document.hidden || $('stage').hidden || (wake && !wake.released)) return;
  try {
    const lock = await navigator.wakeLock?.request('screen');
    if ($('stage').hidden || (wake && !wake.released)) await lock?.release(); else wake = lock;
  } catch { /* optional */ }
}
/** Deel dit nummer (bandsession.ts): the song Podium shows now, and whether it is part of an open set. */
export function stageChoice(){
  if($('stage').hidden)return;
  const e=curEntry();
  if(e?.kind==='song'&&e.id)return {id:e.id,version:e.version,title:e.title,set:!!queue};
  // Podium opened from the sheet shows that sheet without an entry of its own.
  const sheet=queue?undefined:sheetSelection();
  return sheet?{...sheet,title:song.title,set:false}:undefined;
}
/** Deel dit nummer, received on Podium: go to that song in the open set as a turn of one's own would; false when the set does not have it. */
export const stageHasSong=(id:number,version?:number)=>!$('stage').hidden&&!!queue&&queue.some(e=>e.kind==='song'&&e.id===id&&(e.version??0)===(version??0));
export function stageToSong(id:number,version?:number){
  if(!queue||$('stage').hidden)return false;
  const i=queue.findIndex(e=>e.kind==='song'&&e.id===id&&(e.version??0)===(version??0));
  if(i<0)return false;
  if(i!==qi)stageSong(i-qi);
  return true;
}
export const openStage=()=>void stageOpen();
export const closeStage=()=>stageClose();
// Present a saved song without routing the editor, applying a draft or
// synthesizing a one-item set. The document is loaded for this member.
export function presentSong(entry:Extract<SetEntry,{kind:'song'}>, remote:boolean){
  soloEntry=entry;queue=null;qi=0;
  clockStop();
  void stageOpen(undefined,remote);
}
/** This stage as Samen reads it: the set and revision it plays (or the one song), its position. */
function stageReader(source?:{id:number;rev:number}, solo?:{id:number;version?:number}) {
  return {id:source?.id, rev:source?.rev,next:()=>{
    const e=queue?.[nextLive(qi)];
    return e?.kind==='break'?uiText('uiLiedjes.pauze'):e?.title;
  },song:source?undefined:solo,position:stagePosition,jump:jumpToCue};
}
async function stageOpen(source?:{id:number;rev:number}, remote=false) {
  resetSetOffer();
  const replacing=!$('stage').hidden;
  if(replacing){autoStop();inkStop();viewSemis=0}
  $('stage').scrollTop=0;
  stagePage = 0; autoP = 0; drawAuto(); midiFresh(); $('stage').hidden = false; $('stageNav').hidden = false; stageRender();
  // Another device of mine may have changed a reading view (M29): read the list again, redraw if it moved.
  { const id = stageSongId(), was = pdfFor(id)?.file + ':' + pdfFor(id)?.rev;
    void loadReadings(true).then(() => { if (!$('stage').hidden && id === stageSongId() && pdfFor(id)?.file + ':' + pdfFor(id)?.rev !== was) stageRender() }) }
  const e=curEntry();
  const solo=queue ? undefined : e?.kind==='song' && e.id ? {id:e.id,version:e.version} : sheetSelection();
  stageView(stageReader(source,solo));
  if(replacing){$('stage').focus({preventScroll:true});return}
  stageReturn = document.activeElement as HTMLElement;
  stagePackOpen();
  for (const el of document.querySelectorAll<HTMLElement>('body > main,body > header,body > nav,body > #insp,body > #inbox')) {
    if (!el.inert) { stageBackground.add(el); el.inert = true }
  }
  $('stage').focus({ preventScroll: true });
  stageFull = false;
  // Bladeren as this device left it: the first song starts turning by itself, as every next song does.
  if (!remote && load<boolean>(AUTO_KEY, false)) { autoSet = true; requestAnimationFrame(() => { if (!$('stage').hidden) { autoResume(); drawAuto() } }) }
  if(!remote)try { await document.documentElement.requestFullscreen?.() } catch { /* not allowed */ }
  await keepAwake();
}
// A host can leave full screen and keep leading on the ordinary sheet.
// Stopping the session is a separate, explicit choice.
function requestStageClose() {
  if (stageLocked()) { lockHint(); return }
  if ($('stage').hidden || document.getElementById('stageLeave')) return;
  if (samenRole() !== 'lead') { stageClose(); return }
  const d = document.createElement('dialog');
  d.id = 'stageLeave';
  d.innerHTML = `<h2>${uiText('uiLiedjes.samenStoppen2')}</h2><p>${uiText('uiLiedjes.jeKuntOokOpHet')}</p>
    <div class="dlga"><button data-action="stay">${uiText('uiLiedjes.opPodiumBlijven')}</button>
    <button data-action="sheet">${uiText('uiLiedjes.verderOpHetBlad')}</button>
    <button data-action="stop">${uiText('uiLiedjes.samenStoppen')}</button></div>`;
  d.addEventListener('close', () => d.remove());
  d.onclick = e => {
    const action = (e.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
    if (!action) return;
    d.close();
    if (action === 'stay' || $('stage').hidden || stageLocked()) return;
    if (action === 'stop') stopStageSession();
    stageClose();
  };
  overlay({kind:'ask', root:d, focusHeading:true});
}
function stageClose() {
  resetSetOffer();
  clearSight();
  localTurn = undefined;
  (document.getElementById('stageLeave') as HTMLDialogElement | null)?.close();
  leaveStageRun();
  stageView();
  stagePackClose();
  if (held?.entry) dropNews(); // the set is closed: it reads the band's version when it opens again
  autoSet = false; autoStop(); viewSemis = 0; queue = null; soloEntry=null; stageSrc = undefined; swapOpen(false); inkStop(); render();
  $('stage').hidden = true; $('stageNav').hidden = true; $('stageDots').hidden = true; drawCoEdit();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  wake?.release?.(); wake = null;
  stageBackground.forEach(el => { el.inert = false }); stageBackground.clear();
  stageReturn?.focus({ preventScroll: true }); stageReturn = null;
}
function stageGo(d: number) {
  if (auto && autoPlan) { sectionStep(d); return } // Bladeren runs: a turn is a correction by one section
  if (chunkGo(d)) return;
  if (!pdfShown) stageMoved();
  const st = $('stage');
  if (queue) { // past the end of a song: next/previous song in the set
    const lead = chunkMode() === 'lead' && !!chunkSet; // chunkGo declined: the leader is past the first or last chunk
    const atEnd = lead || (scrolling ? st.scrollTop >= st.scrollHeight - st.clientHeight - 2 : stagePage >= stagePages - 1);
    const atStart = lead || (scrolling ? st.scrollTop <= 2 : stagePage === 0);
    let to = qi + d;
    while (to > 0 && to < queue.length - 1 && skipped.has(to)) to += d; // a song skipped tonight is passed over
    if (skipped.has(to)) to = qi;
    if (to !== qi && ((d > 0 && atEnd && to < queue.length) || (d < 0 && atStart && to >= 0))) {
      if (pdfShown) stageMoved();
      qi = to; viewSemis = 0; autoStop(); autoP = 0; stagePage = d > 0 ? 0 : 999; st.scrollTop = d > 0 ? 0 : 1e6;
      stageRender(); drawAuto(); autoResume();
      if (!scrolling && !reducedMotion.matches) { off = d * pageW() * 0.35; placePages(); settle() } // the next song slides in
      return;
    }
  }
  if (scrolling) { st.scrollBy({ top: d * 0.8 * innerHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); return }
  const to = Math.max(0, Math.min(stagePages - 1, stagePage + d));
  if (to === stagePage) return;
  autoP = 0;
  if (st.childElementCount === stagePages) turnTo(to); else { stagePage = to; stageRender() }
  drawAuto();
}

// ---------- context menus ----------
/** "Op setlijst…": pick a setlist, the song is appended to it (a rev-checked save). */
async function addToSetMenu(id: number) {
  const r = await api<{ id: number; name: string; date: string }[]>('GET', '/api/setlists');
  if (!r.ok) { toast(uiText('uiLiedjes.setlijstenNietGeladen')); return }
  const sets = [...r.j].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const picked = await choose(uiText('uiLiedjes.opSetlijst2'), sets.map(s => ({id:s.id, name:s.name || uiText('firstday.untitled'), detail:s.date})), uiText('tour.newSet'));
  if (!picked) return;
  const done = (sid:number) => actToast(`${uiText('uiLiedjes.toegevoegdAan2')} ${picked.name}.`, [{ label:uiText('set.open'), run: () => nav('/setlijsten/' + sid) }]);
  if (!picked.id) {
    const created = await api('POST','/api/setlists',{name:picked.name,items:[{song:id}]});
    if (created.ok) done(created.j.id); else toast(uiText('uiLiedjes.setlijstMakenLukteNiet'));
    return;
  }
  const add = async (sid: number, name: string) => {
    for (let tries = 0; tries < 2; tries++) {
      const g = await api<any>('GET', `/api/setlists/${sid}`); if (!g.ok) break;
      const s = g.j;
      if (s.items.some((it: any) => it.song === id)) { toast(`${uiText('uiLiedjes.staatAlOp')} ${name || uiText('uiLiedjes.dezeSetlijst')}.`); return }
      const p = await api<any>('PUT', `/api/setlists/${sid}`, { name: s.name, date: s.date, place: s.place, items: [...s.items, { song: id }], rev: s.rev });
      if (p.ok) { done(sid); return }
      if (p.status !== 409) break;
    }
    toast(uiText('uiLiedjes.toevoegenMislukt'));
  };
  await add(picked.id, picked.name);
}
// ---------- song actions (songactions.ts, UX §4ah): one model for the row menu and Liedacties ----------
/** What this member plays (Ik → Profiel), for folding grips and the tuner under Meer. */
const myPlays = () => playsFrom([...(app.me?.roles ?? []), ...(app.me?.usual ?? [])]);
/** Set a song's status from the list or the song page. The open song goes
 *  through setStatus (it keeps the text in step); any other song in place. */
async function setSongStatus(id: number, value: string, undoable = true) {
  if (cur?.kind === 'band' && cur.id === id) { setStatus(value, undoable); return }
  const prev = band.find(b => b.id === id)?.status;
  const r = await api<Doc>('PATCH', `/api/songs/${id}`, { status: value });
  if (!r.ok) { toast(uiText('uiLiedjes.statusOpslaanLukteNiet'), 5000, 'shake'); return }
  const i = band.findIndex(b => b.id === id); if (i >= 0) band[i] = r.j;
  drawList();
  void syncStatusLine(id, r.j.status);
  if (undoable && prev && prev !== r.j.status) undoToast(tr('songs.statusBand', { status: statusName(r.j.status) }), () => void setSongStatus(id, prev, false));
  else toast(tr('songs.statusSet', { status: statusName(r.j.status) }), 4000, 'nod');
}
type MenuFrom = HTMLElement | { x: number; y: number };
function showSongMenu(id: number, from: MenuFrom, wide: ReadonlySet<GroupId> = new Set(), focus?: number) {
  const items = songCtx(id, from, wide);
  if (from instanceof HTMLElement) menu(from, items, tr('songs.actionsTip'), 'end', { sheet: true, focus });
  else ctxMenu(from.x, from.y, items, tr('songs.actionsTip'), { sheet: true, focus });
}
/** The row menu of a song in Liedjes: grouped by what you want to do, status first (one tap). */
function songCtx(id: number, from: MenuFrom, wide: ReadonlySet<GroupId> = new Set(),
  o: { skip?: GroupId[]; omit?: string[]; reopen?: (wide: ReadonlySet<GroupId>, at: number) => void } = {}): CtxItem[] {
  const open = () => cur?.kind === 'band' && cur.id === id ? Promise.resolve() : openBand(id);
  const here = () => cur?.kind === 'band' && cur.id === id;
  const info = band.find(s => s.id === id);
  const run: Record<string, () => unknown> = {
    stage: () => open().then(openStage),
    along: () => open().then(() => document.querySelector<HTMLElement>('#sLinks [data-play]')?.click()),
    practice: () => practiceLater(id),
    train: () => nav('/oefenen?bron=song:' + id),
    tune: () => open().then(() => openTuner(song.meta.tuning || '', song.title)),
    edit: () => open().then(() => setPanes({ edit: true, tab: 'text' })),
    sources: () => open().then(() => { if (here()) { renderNow(); bronnenPanel() } }),
    fill: () => open().then(() => { if (here()) void fillStart() }),
    roles: () => void songRoles({ song: id }),
    setlist: () => addToSetMenu(id),
    learn: () => assignHere(id),
    link: () => navigator.clipboard?.writeText(location.origin + pagePath('/liedjes/' + id)).then(() => toast(uiText('context.copied'))),
    print: () => open().then(doPrint),
    merge: () => void pickMerge(id),
    versions: () => open().then(() => { if (here()) void versionsPanel() }),
    tags: () => tagsFor(id),
    reserve: () => toggleReserve(id, info?.title || tr('songs.untitled')),
  };
  const items: CtxItem[] = [];
  const row = (a: SongAct): CtxItem => {
    if (a.id === 'reserve') return { label: a.label, icon: a.icon, hint: tr(isReserve(id) ? 'reserve.menuOffHint' : 'reserve.menuOnHint'), on: isReserve(id), run: run.reserve };
    const st = a.id.startsWith('st:') ? a.id.slice(3) : '';
    if (st) return { label: statusName(st), icon: a.icon, hint: a.hint, on: info?.status === st, run: () => void setSongStatus(id, st) };
    const now = a.id === 'learn' && learnOwners?.[id]?.length ? `${uiText('uiLiedjes.nu')} ` + learnOwners[id].join(', ') : '';
    // From the list only a copy (a shared space needs the song page, where its card is made).
    if (a.id === 'otherband') return { label: a.label, icon: a.icon, hint: uiText('uiBand.eenEigenKopieMetEigen'), sub: otherBandSub(id) };
    return { label: a.label, icon: a.icon, hint: now || a.hint, danger: a.danger, run: run[a.id] };
  };
  for (const g of songGroups('row', { lid: may('beheer'), plays: myPlays(), status: info?.status, readonly: bandReadonly(), has: a => !o.omit?.includes(a) && (a === 'otherband' ? !!copyTargets().length : a.startsWith('st:') ? !!info && full() : (a !== 'roles' && a !== 'tags' && a !== 'reserve') || full()) })) {
    if (o.skip?.includes(g.id)) continue;
    if (items.length) items.push('-');
    items.push({ label: g.label });
    items.push(...g.acts.map(row));
    if (g.id === 'status' && info) items.push(...statusExtras(info.status_from, statusName, () => void statusAuto(id), klaarRule()));
    if (!g.more.length) continue;
    if (wide.has(g.id)) { items.push(...g.more.map(row)); continue }
    const at = items.length;
    const w = new Set([...wide, g.id]);
    items.push({ label: uiText('firstday.more'), icon: 'dots', hint: g.more.map(a => a.label).join(', '), run: () => o.reopen ? o.reopen(w, at) : showSongMenu(id, from, w, at) });
  }
  return items;
}
/** A chord on the sheet. Without a chord instrument (songactions.ts) the
 *  grip choices fold under one Meer: one tap further, never gone. */
function chordCtx(sym: string, sec: string | null, fold = true): CtxItem[] {
  const items = gripCtx(sym, sec);
  if (bandLocked()) return items; // read-only band: the one Details row, nothing folded (S47)
  return fold && folded({ needs: 'chords' }, myPlays()) ? [items[0], { label: uiText('firstday.more'), icon: 'dots', hint: uiText('uiLiedjes.greepKiezenVoorGitaar'), sub: items.slice(1) }] : items;
}
function gripCtx(sym: string, sec: string | null): CtxItem[] {
  const own = sec && sheet.chords.some(g => g.n === sym && g.s === sec);
  const r = resolve(sym, sec, sheet.chords, song);
  const head: CtxItem = { label: showChord(sym, notation()) + (sec ? ` · ${sec}` : '') };
  // Read-only band (S47): the grip shows on a tap (chordLook); nothing to choose, pin or reset.
  // W30: Grepen from the song: the library opens on this chord (a slash bass has no library page of its own).
  const library: CtxItem[] = /^[A-H]/.test(sym) && !sym.includes('/') ? [{ label: uiText('songs.allGrips', { chord: showChord(sym, notation()) }), icon: 'search', run: () => nav(`/grepen?akkoord=${encodeURIComponent(sym)}`) }] : [];
  if (bandLocked()) return [head, { label: uiText('sheetUI.details'), icon: 'chords', run: () => chordLook(sym, sec, false) }, ...library];
  const items: CtxItem[] = [head,
    { label: uiText('uiLiedjes.greepKiezenVoorHetHele'), icon: 'chords', run: () => chordPanel(sym, null) }, ...library];
  if (sec) items.push({ label: `${uiText('uiLiedjes.andereGreepAlleenIn')} ${sec}`, icon: 'pencil', run: () => chordPanel(sym, sec, true) });
  if (own) items.push({ label: `${uiText('uiLiedjes.terugNaarHeleLiedje')}`, icon: 'undo', run: () => { saveSheet(c => pick(c, sym, null, sec), `${sym} in ${sec}${uiText('uiLiedjes.weerZoalsInHetHele')}`) } });
  if (r.source === 'library' && r.grip) items.push({ label: uiText('copy.pin'), icon: 'check', run: () => { saveSheet(c => pick(c, sym, r.grip!, null), `${sym}: vastgezet.`) } });
  // One tap, every section of this chord: tried first (J11 row 21).
  if (r.grip && sec && !own) items.push({ label: `${uiText('uiLiedjes.dezeGreepInAlleSecties')}`, hint: uiText('copy.clearSections'), icon: 'repeat', run: () => gripTrial(tr('try.watEverywhere', { chord: showChord(sym, notation()) }), `${sym}${uiText('uiLiedjes.overalDezelfdeGreep')}`.replace(/\.$/, ''), c => oneGripEverywhere(c, sym)) });
  if (sec) items.push('-', { label: `${sec} ${uiText('uiLiedjes.inDeGrepenTabel')}`, icon: 'layout', run: () => { view.focus = sec; saveView(); setPanes({ edit: true, tab: 'grips' }); drawMatrix() } });
  return items;
}
function matrixCtx(t: HTMLElement): CtxItem[] | null {
  if (bandLocked()) return null;
  const td = t.closest<HTMLElement>('#gm td[data-r]');
  if (!td) return null;
  const r = +td.dataset.r!, c = +td.dataset.c!;
  const inSel = gmSel && r >= gmSel.r0 && r <= gmSel.r1 && c >= gmSel.c0 && c <= gmSel.c1 && (gmSel.r0 !== gmSel.r1 || gmSel.c0 !== gmSel.c1);
  if (inSel) return [{ label: uiText('copy.selection') },
    { label: uiText('uiLiedjes.greepKiezen'), icon: 'chords', off: gmSel!.r0 !== gmSel!.r1, hint: gmSel!.r0 !== gmSel!.r1 ? uiText('uiLiedjes.kanAlleenBinnenEenRij') : '', run: () => gmApply('pick') },
    { label: uiText('uiLiedjes.terugNaarHeleLiedje'), icon: 'undo', run: () => gmApply('reset') },
    { label: uiText('copy.pins'), icon: 'check', run: () => gmApply('fix') },
    { label: uiText('uiLiedjes.selectieOpheffen'), icon: 'x', run: () => gmApply('x') }];
  const sym = gmModel.syms[r], sec = gmSec(c);
  const row: CtxItem[] = [{ label: uiText('copy.row'), icon: 'layout', run: () => { gmSel = { r0: r, r1: r, c0: 0, c1: gmModel.secs.length }; gmPaint() } }];
  if (c > 0) row.push({ label: uiText('copy.column'), icon: 'layout', run: () => { gmSel = { r0: 0, r1: gmModel.syms.length - 1, c0: c, c1: c }; gmPaint() } });
  return [...chordCtx(sym, sec, false).filter(x => x === '-' || !x.label.endsWith(uiText('uiLiedjes.inDeGrepenTabel'))), '-', ...row];
}

// ---------- wiring ----------
function chordFromEvent(e: Event): { sym: string; sec: string | null } | null {
  const t = e.target as HTMLElement;
  const s = t.closest<HTMLElement>('[data-sym]');
  if (s) return { sym: s.dataset.sym!, sec: s.dataset.sec || null };
  const c = t.closest<HTMLElement>('.ak-c[data-c]');
  if (c) return { sym: c.dataset.c!, sec: c.closest<HTMLElement>('[data-sec]')?.dataset.sec || null };
  return null;
}

/** The + Liedje menu: the four ways to add a song. Each runs the button it
 *  stands for, so availability (signed in: lookup and bulk) stays theirs. */
function addItems(): CtxItem[] {
  const via = (id: string) => () => $(id).click();
  return [
    // Kiezen (K38): propose a song to the band, the same form as from Overleg or a shared link.
    ...(may('beheer') ? [{ label: tr('songs.addPropose'), icon: 'bulb', hint: tr('songs.addProposeHint'), run: () => void proposeSong() }] : []),
    ...($('sLookup').hidden ? [] : [{ label: tr('songs.addLookup'), icon: 'search', hint: tr('songs.addLookupHint'), run: via('sLookup') }]),
    { label: tr('songs.addBlank'), icon: 'pencil', hint: tr('songs.addBlankHint'), run: via('sNew') },
    { label: tr('songs.addPaste'), icon: 'page', hint: tr('songs.addPasteHint'), run: via('sImport') },
    ...($('sBulk').hidden ? [] : [{ label: tr('songs.addFolder'), icon: 'archive', hint: tr('songs.addFolderHint'), run: via('sBulk') }]),
  ];
}
const samplePill = () => `<span class="smp" data-tip="${tr('songs.sampleTip')}">${tr('songs.sample')}</span>`;
/** Voorbeeldliedjes: add the curated public-domain set (POST /api/songs/samples) or remove all of them. */
function samples(what: 'add' | 'remove', btn: HTMLButtonElement) {
  if (what === 'remove') arm(btn, tr('songs.samplesSure'), () => void runSamples(what, btn));
  else void runSamples(what, btn);
}
async function runSamples(what: 'add' | 'remove', btn: HTMLButtonElement) {
  btn.disabled = true;
  const r = await api<{ added?: number; tracks?: number; session?: boolean; songs?: number; recordings?: number }>(what === 'add' ? 'POST' : 'DELETE', '/api/songs/samples');
  btn.disabled = false;
  if (!r.ok) { toast(tr(r.status === 403 ? 'songs.samplesOnlyLid' : 'songs.failedRetry'), 4000, 'shake'); return }
  await refreshList();
  if (what === 'add') toast(`${tn('songs.samplesAdded', r.j.added ?? 0)}${r.j.tracks ? tr('songs.samplesTracks') : ''}${r.j.session ? tr('songs.samplesSession') : ''}.`, 5000, 'strum');
  else toast(tr('songs.samplesGone'), 3000, 'nod');
}

function bind() {
  $('sList').addEventListener('click', e => {
    const actions = (e.target as Element).closest<HTMLElement>('[data-song-menu]');
    if (actions) { showSongMenu(Number(actions.dataset.songMenu), actions); return }
    // The status word on a row is a quiet label (S53): the status works itself out (P0-24), so a change
    // is deliberate, from the row's ⋯ (Status first) or the song's own status chip. A tap opens the song.
    // The row's takes: a tap opens the song with its takes in Bronnen (listen, pick the one to learn from).
    const tk = (e.target as Element).closest<HTMLElement>('.sl-takes'), tkk = tk?.closest<HTMLElement>('[data-k]')?.dataset.k;
    if (tk && tkk?.[0] === 'b') { e.preventDefault(); e.stopPropagation(); const id = +tkk.slice(1); void openBand(id).then(() => { if (cur?.kind === 'band' && cur.id === id) { renderNow(); bronnenPanel() } }); return }
    const sb = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-smp]');
    if (sb) { samples(sb.dataset.smp as 'add' | 'remove', sb); return }
    if((e.target as Element).closest('[data-find-cover]')){
      const pair=coverQuery($<HTMLInputElement>('sFind').value);
      if(pair&&app.me&&full()&&app.me.band_status?.state!=='readonly')startImport(false,undefined,undefined,true,false,pair);
      return;
    }
    if ((e.target as HTMLElement).closest('[data-empty=import]')) { $('sImport').click(); return }
    if ((e.target as HTMLElement).closest('.sfEmpty [data-fa=clear]')) { clearFilters(); return }
    if (dupeClick(e.target as HTMLElement)) return;
    if ((e.target as Element).closest('[data-bulk-sources]')) {
      const q = $<HTMLInputElement>('sFind').value.trim().toLowerCase();
      const ids = (bareList(view.filter, band.filter(s => !q || (s.title + ' ' + s.artist).toLowerCase().includes(q)), drawList) || []).map(s => s.id);
      void openBulkSources({ title: uiText('uiLiedjes.zonderBronnen'), ids, onSaved: () => void refreshList() });
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-k]');
    if (!b) return;
    const k = b.dataset.k!;
    closeFilters(); // a song picked from the filtered list: the panel folds away
    if (k[0] === 'b') openBand(+k.slice(1)); else openLocal(k.slice(1));
  });
  $('sFilter').addEventListener('click', e => {
    if ((e.target as HTMLElement).closest('[data-ff]')) { toggleOpen(); return }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-f]');
    if (b) { view.filter = b.dataset.f!; saveView(); drawList() }
  });
  // E87: the filter panel and the line of active filters (songfilterui.ts). On a phone the panel also
  // holds Lang niet gespeeld and Zonder bronnen (the row hides them there), as toggles.
  mountFilters({ redraw: drawList, played: () => reserveChip(view.filter) + staleChip(view.filter) + bareChip(view.filter), manage: () => openTagManager(tagCtx) });
  onClear(() => { if (view.filter === STALE_FILTER || view.filter === BARE_FILTER || view.filter === RESERVE_FILTER) { view.filter = ''; saveView() } });
  $('sfPanel').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-f]');
    if (b) { view.filter = view.filter === b.dataset.f ? '' : b.dataset.f!; saveView(); drawList() }
  });
  $('sFind').addEventListener('input', drawList);
  // Enter opens the first song the search leaves (typing a name is enough to open it, UX §4ae).
  $('sFind').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || !$<HTMLInputElement>('sFind').value.trim()) return;
    const first = $('sList').querySelector<HTMLElement>('[data-k]');
    if (first) { e.preventDefault(); first.click() }
  });
  $('sNew').onclick = () => create(NEW_SONG);
  $('sAdd').onclick = () => menu($('sAdd'), addItems(), tr('songs.addLabel'));
  $('sBack').onclick = () => { showSong(false); history.pushState(null, '', '/liedjes') };
  bindPanes(); bindLayBar(); drawPanes();
  bindMatrix();
  initFollow({ shown: shownSong, playerKey, saveTempo, stageFollow, stageEnded: sourceEnded, addLink: linkPop });
  initEditor({
    metadata: editData,
    remarks: pageRemarkCtx,
    parts: () => laneChoices(openParts),
    ownPart: () => {
      const c = ownPartCtx();
      if (!c) return null;
      const rows = myRows(c.parts, app.me?.id ?? 0), first = rows.find(p => instOf(p.instrument) || instOf(p.label));
      const word = first ? (instOf(first.instrument) ?? instOf(first.label))!.word : c.known;
      return { name: word ? laneName(word, rows) : '', open: () => openOwnPart(c) };
    },
    laneView: ownLaneView,
    partsReady: async () => {
      const song = cur;
      return await songPartsReady() && song === cur && $('vSongs').matches('.active.has-song');
    },
    tabEdit: next => sheetEdit(next, uiText('bandEdit.tabChanged')),
    tabGrip: (sym,sec) => resolve(sym,sec||null,sheet.chords,song).grip?.f ?? null,
    grip(sym, sec) {
      const r = resolve(sym, sec, sheet.chords, song);
      const orn = songOrn(song, sym, r.grip).fit;
      return r.grip ? { svg: dia({ ...r.grip, n: showChord(sym, notation()) }, { ...look(), ghost: orn }), label: (r.source === 'section' ? `${uiText('uiLiedjes.gekozenVoor2')} ${sec}` : SRC_LABEL[r.source]) + simpleTip(r.grip) + (orn.length ? ` · ${uiText('uiLiedjes.blauwIsVersiering')}` : '') } : null;
    },
    pick: (sym, sec, force) => chordPanel(sym, sec, force),
    chords: () => song.chords,
    warnings: () => song.warnings,
    cueSingers: () => [...new Set((openParts ?? []).filter(p => p.state === 'assigned' && (familyOf(p.instrument || p.label) === 'vocals' || /^zang \d+$/i.test(p.label)))
      .flatMap(p => p.players.filter(a => !a.offer).map(a => memberName(a.id)?.split(' ')[0] ?? '')).filter(Boolean))],
    bandNames: () => cur?.kind === 'band' ? memberNames() : [],
    renameCue: (name, anchor) => void renameCueEverywhere(name, anchor),
    chordMenu: (row, tok, x, y, extra) => ctxMenu(x, y, [{ label: tokenize(src().value.split('\n')[row])[tok]?.text ?? '' }, ...chordItems(edHost, row, tok), ...(extra.length ? ['-' as const, ...extra] : [])]),
    fromCollectie: () => insertPanel({ names: song.sections.map(x => x.name).filter(Boolean), insert: insertBlock, addPicks: change => { void saveSheet(change) } }),
    sectionMenu: (row, rect) => {
      const name = headerName((/\[([^\]]+)\]/.exec(src().value.split('\n')[row] ?? '') ?? [])[1] ?? '').name;
      if (document.body.classList.contains('tooling')) return true; // an editing tool owns the tap
      if (!name || kant.open) return false;
      if (secBarJustClosed(`ed|${row}`)) return true; // the second click closes it
      const find = () => document.querySelector<HTMLElement>(`#pages .ak-sh[data-hr="${row}"]`)?.closest<HTMLElement>('[data-sec]') ?? null;
      openSecBar(editingSections() ? editModel(row, name, dividerItems(() => src().value, { kind: 'head', row }, next => sheetEdit(next, uiText('bandEdit.boundaryMoved')))) : readModel(row,name), find, `ed|${row}`, rect);
      return true;
    },
    toolTap: (row, end) => { tools?.tap(row, end) },
  });
  // Inzet (M46): the Bezetting writes "> Bas: valt in" through the editor when this song is open for editing.
  setEntryWriter((id, edit) => {
    if (cur?.kind !== 'band' || (cur.v || cur.id) !== id || src().readOnly) return false;
    const next = edit(src().value);
    if (next !== src().value) applySource(next);
    return true;
  });
  // Aanvullen (AANVULLEN.md §5.2): the proposal for the whole song; a second tap leaves it.
  const fillBtn = fillButton();
  fillBtn.onmousedown = e => e.preventDefault();
  fillBtn.onclick = () => { if (trying?.fill) tryEnd(); else void fillStart() };
  $('edField').after(fillBtn);
  // Gereedschap (AANVULLEN.md §5.3): the palette next to the Aanvullen icon; a tool, then a tap on a line or header.
  tools = initTools({
    align: () => { const t=src(); openAlign(edHost,t.value.slice(0,t.selectionStart).split('\n').length-1) },
    apply: toolApply,
    selection: selectedRows,
    mode: on => { setToolMode(on); $('vSongs').classList.toggle('tooling', on) },
    leave: () => { if (trying?.fill?.isTool()) tryEnd(); else trying?.fill?.cancelRepair() },
  });
  // A tap on the sheet names the spot while a tool is active (the sheet shows the text as it would be saved).
  const sheetRow = (t: HTMLElement): number | undefined => {
    const h = t.closest<HTMLElement>('.ak-sh[data-hr]')?.dataset.hr;
    if (h !== undefined) return +h;
    const el = t.closest<HTMLElement>('.ak-b > div');
    if (!el) return undefined;
    const own = el.dataset.r ?? el.dataset.ln ?? (el.classList.contains('ak-ly') ? (el.previousElementSibling as HTMLElement | null)?.dataset.ln : undefined);
    return own !== undefined ? +own : undefined;
  };
  // While a tool is active the sheet does not drag chords or bars.
  for (const ev of ['pointerdown', 'mousedown', 'touchstart'] as const) $('pages').addEventListener(ev, e => { if (tools?.active()) e.stopPropagation() }, { capture: true, passive: true });
  $('pages').addEventListener('click', e => {
    // My own sound beside the band's keys cue (W80): personal, never in the song.
    const cue=(e.target as Element).closest<HTMLElement>('.ak-cue[data-sound]');
    if(cue && !tools?.active() && cur?.kind==='band' && (cue.querySelector('.ak-patchadd') || cue.querySelector('.ak-patch'))) {
      e.preventDefault(); e.stopImmediatePropagation();
      void editSound(cur.id, cue.dataset.sound!, cue.querySelector('span')?.textContent ?? cue.dataset.sound!);
      return;
    }
    const chip=(e.target as Element).closest<HTMLElement>('[data-showparts]');
    if(chip) {
      e.preventDefault(); e.stopImmediatePropagation();
      revealedParts.add(+chip.dataset.showparts!);
      render();return;
    }
    if (!tools?.active()) return;
    e.preventDefault(); e.stopPropagation();
    const r = sheetRow(e.target as HTMLElement);
    if (r === undefined) { tools.say(uiText('uiLiedjes.tikEenRegelOfSectiekop5')); return }
    tools.tap(trying?.fill ? trying.fill.baseRow(r) : r);
  }, true);
  $('pLay').onclick = () => {
    const expand = $('pLay').getAttribute('aria-expanded') !== 'true';
    $('pLay').setAttribute('aria-expanded', String(expand));
    if (expand && $('vSongs').dataset.prev !== '1') setPanes({ prev: true, ...(narrow() ? { edit: false } : {}) });
    setLayTab('screen');
  };
  $('sState').onclick = () => { if (!bandLocked()) statusMenu() }; // read-only band: a display, also from the keyboard (S47)
  setStatus = async (value: string, undoable = true) => {
    if (cur?.kind !== 'band') return;
    const id = cur.id, prev = band.find(b => b.id === id)?.status;
    const r = await api<Doc>('PATCH', `/api/songs/${id}`, { status: value });
    // Keep a Status: line in the text in step (a normal edit, so it is a revision too).
    const m = /^(\s*(?:status|stand)\s*:\s*)(.*)$/im.exec(src().value);
    if (r.ok && m && statusFromText(m[2]) !== r.j.status && !viewing) {
      const t = src().value, at = m.index + m[1].length;
      src().value = t.slice(0, at) + statusLabel(r.j.status) + t.slice(at + m[2].length);
      src().dispatchEvent(new Event('input'));
      void commitBand({ body: src().value, kind: 'status' }).then(c => { if (!c.ok && c.status === 409 && c.current) showConflict(c.current) });
    }
    if (r.ok) {
      const i = band.findIndex(b => b.id === id); if (i >= 0) band[i] = r.j; drawList(); drawHead();
      if (undoable && prev && prev !== r.j.status) undoToast(tr('songs.statusBand', { status: statusName(r.j.status) }), () => { if (cur?.kind === 'band' && cur.id === id) setStatus(prev, false) });
      else toast(tr('songs.statusSet', { status: statusName(r.j.status) }), 4000, 'nod');
    }
    else toast(uiText('uiLiedjes.statusOpslaanLukteNiet'), 5000, 'shake');
  };
  $('sDn').onmousedown = $('sUp').onmousedown = e => e.preventDefault();
  // The header always changes my view. Selected rows use Transponeren hier and its preview.
  $('sDn').onclick = () => viewStep(-1);
  $('sUp').onclick = () => viewStep(1);
  $('sMineX').onclick = () => setMine({ semis: 0, capo: null });
  $('sApply').onclick = () => void tryStart();
  $('tryBack').onclick = tryEnd;
  $('tryApply').onclick = () => void tryApply();
  // Als voorstel aan de band (J11): the polite route, the change proposal with this trial in it.
  $('tryPropose').onclick = () => { const job = trying?.job, c = cur; if (!job || c?.kind !== 'band') return; const steps = job.propose; jobEnd(); void proposeChange({ song: c.id, ...(steps ? { steps } : {}) }) };
  $('mineNote').addEventListener('click', e => {
    const m = (e.target as HTMLElement).closest<HTMLElement>('[data-m]')?.dataset.m;
    if(m==='band'){stageMoved();followGig();return}
    if (m === 'reset') setMine({ semis: 0, capo: null }); else if (m === 'apply') void tryStart();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && trying && $('stage').hidden && !document.querySelector('dialog[open],.ctx')) { e.preventDefault(); tryEnd() } });
  $('sInfo').onclick = () => menu($('sInfo'), withHelpItem(pageActions()), tr('songs.actionsTip'), 'end');
  $('sLastTake').onclick = () => { if (lastT) void playLastTake(lastT) };
  onPlayerState(paintLastTake);
  // A desktop preview beside the library is not a request to open the
  // song on a phone. Keep deliberate navigation and ongoing work intact.
  matchMedia(NARROW).addEventListener('change', e => {
    if (!$('vSongs').classList.contains('active') || !/\/liedjes\/?$/.test(location.pathname)) return;
    if (cur?.kind !== 'band' || dirty || trying || followedPane || view.edit || !$('stage').hidden || $('pLay').getAttribute('aria-expanded') === 'true') return;
    showSong(!e.matches);
  });
  matchMedia(PHONE).addEventListener('change', songHead);
  matchMedia(NARROW).addEventListener('change', songHead);
  $('sFacts').onclick = factClick;
  $('sMineParts').addEventListener('chip', drawFacts);
  on('route', stopMetro);
  on('route', dismissKeyOffer);
  $('sStage').onclick = openStage;
  $('sPrint').onclick = doPrint;
  const mineHint = () => toast(sheetGig()?uiText('uiLiedjes.jeLeestDitLiedjeIn2'):trying ? uiText('uiLiedjes.jeProbeertEenAndereToonsoort3') : `${uiText('uiLiedjes.jeBekijktJeEigenWeergave2')}${fmtSemis(mine.semis)}${uiText('uiLiedjes.alleenVoorJouGrepenKies')}`, 6000);
  const chordTap = (e: Event) => {
    const c = chordFromEvent(e); if (!c) return;
    if (!view.edit || followedPane || viewing || bandLocked()) { chordLook(c.sym, c.sec, e.currentTarget === $('strip')); return }
    if (mineOn() || trying || sheetGig()) { mineHint(); return }
    if ($('vSongs').classList.contains('transformed')) { toast(editShapesHint()); return }
    chordPanel(c.sym, c.sec);
  };
  $('strip').addEventListener('click', chordTap);
  const chordOf = (t: HTMLElement) => chordFromEvent({ target: t } as any);
  onCtx($('strip'), t => { const c = chordOf(t); return c ? chordCtx(c.sym, c.sec) : null });
  // Bars and section boundaries (sheetdrag.ts) add their own items; a long press on them opens the same menu.
  let sheetItems: (t: HTMLElement, at: { x: number; y: number }) => CtxItem[] = () => [];
  let sheetEdit: (next: string, what?: string) => void = next => applySource(next);
  // Kanttekeningen (kantbar.ts): "+ Kanttekening" in the margin, the section menu, a line's
  // menu or a tap on one. They write the band's text even in a
  // transposed, capo or notation view: a note never touches chords or lyrics.
  const canFix=()=>!kantLock()&&!followedPane&&!conflict&&edHost.editable()&&!document.body.matches('.inking,.tooling');
  const kant = kantApi = bindKant({ text: () => src().value, edit: next => sheetEdit(next, uiText(kantSpans(next).length < kantSpans(src().value).length ? 'bandEdit.noteRemoved' : 'bandEdit.noteSaved')), lock: kantLock, box: $('pages'), own: pageOwnCtx,
    canFix, documentKey:docKey, fix:t=>{
      const line=fixLine(t);
      if(!line||!canFix())return;
      const original=src().value,target=cur;
      void stageFix({title:song.title||uiText('uiLiedjes.liedje'),text:original,...line,save:async next=>{
        if(target!==cur||!canFix()||src().value!==original)
          return uiText('uiLiedjes.hetLiedjeIsIntussenVeranderd2');
        clearTimeout(fixStatusTimer);fixStatusTimer=0;fixedKey=docKey();
        applySource(next);
        if(src().value!==next)return uiText('uiLiedjes.aanpassenLukteNietKopieerEerst');
        void save();
        return '';
      }});
    },
  });
  // Opmerkingen at the words (G25 B5, remarkpop.ts): the selection bar, the popover at a mark,
  // Op het blad zetten as one band revision, and the head's list.
  // My parts for the song shown: on Podium a set's song has its own Bezetting (G25 B8, Q3), else the open song's.
  setMineParts(() => {
    const e = !$('stage').hidden ? curEntry() : undefined;
    const parts = e?.kind === 'song' && e.id ? setParts.get(e.id) ?? (cur?.kind === 'band' && e.id === cur.id ? openParts : null) : openParts;
    return [...laneChoices(parts).mine, ...(parts ?? []).filter(p => p.state === 'assigned' && p.players.some(a => a.id === app.me?.id && !a.offer)).flatMap(p => [p.label, p.instrument]).filter(Boolean)];
  });
  bindRemarks({
    box: $('pages'), ctx: pageRemarkCtx, kantLock,
    promote: async next => {
      const c = cur;
      if (c?.kind !== 'band' || kantLock()) return null;
      sheetEdit(next, uiText('bandEdit.noteSaved'));
      await save();
      return cur === c && !dirty && src().value === next ? c.rev : null;
    },
    kant: (row, o) => kant.start(row, o),
    ownable: () => !!pageOwnCtx(),
    busy: () => document.body.matches('.inking,.tooling') || !!document.querySelector('#kantBar:not([hidden])'),
  });
  onRemarks(drawRemarkChip);
  $('sRemarks').addEventListener('click', e => { if (cur?.kind === 'band') remarkList(e.currentTarget as HTMLElement, cur.id) });
  const kantRow = (t: HTMLElement): number | undefined => {
    const el = t.closest<HTMLElement>('.ak-b > div');
    if (!el) return undefined;
    if (el.matches('.ak-sh[data-hr]')) return +el.dataset.hr!;
    const own = el.dataset.r ?? el.dataset.ln ?? (el.classList.contains('ak-ly') ? (el.previousElementSibling as HTMLElement | null)?.dataset.ln : undefined);
    return own !== undefined ? +own : undefined;
  };
  /** Kanttekening items for a header or line: add, or edit and remove the one it has. Locked: one line that says why. */
  const kantItems = (row: number, head: boolean): CtxItem[] => {
    if (bandLocked()) return []; // read-only band (S47): no note to add, edit or remove, the bar says why
    const why = kantLock(), has = head ? kant.ofHead(row) : kant.ofLine(row);
    if (why) return [{ label: uiText('uiLiedjes.kanttekening'), icon: 'pencil', hint: why, off: true }];
    if (has) return [{ label: uiText('uiLiedjes.kanttekeningBewerken'), icon: 'pencil', hint: has.text, run: () => kant.edit(has.row) },
      { label: uiText('copy.removeNote'), icon: 'x', danger: true, run: () => sheetEdit(removeKant(src().value, has.row), uiText('bandEdit.noteRemoved')) }];
    // Kanttekening is the band's text, Mijn notitie the private one (W41): each opens the bar on its own reader.
    return [{ label: uiText('uiLiedjes.kanttekening'), icon: 'pencil', hint: head ? uiText('uiLiedjes.eenNotitieInDeKantlijn2') : uiText('uiLiedjes.eenNotitieInDeKantlijn3'), run: () => kant.start(row, { aud: 'band' }) },
      ...(kant.ownable() ? [{ label: uiText('remark.myNote'), icon: 'lock', hint: uiText('ownNotes.lineTip'), run: () => kant.start(row, { aud: 'me' }) }] : [])];
  };
  const titleAt = (name:string, row:number) => ({
    name, remark: song.sections.find(x => headRow.get(x) === row)?.remark,
  });
  const tabItem = (row:number): SecItem => ({label: uiText('copy.tab'), icon:'plus', run:()=>insertTab(row)});
  const ownItem = (row:number): SecItem => ({label: uiText('own.here'), icon:'pencil', hint: uiText('own.hereHint'), run:()=>ownHere(row)});
  const readModel = (hr:number, s:string): SecModel => {
    const [work0, drill] = practiceCtx(s) as SecItem[];
    const work = bandLocked() ? undefined : work0; // read-only band: the work list takes nothing (S47)
    const current = playing(openParts);
    const part = practicePart(...laneChoices(openParts).mine);
    const practice = sheetGrips(current) && part !== 'no-drums' && part !== 'no-vocals' ? drill : {
      label:tr('lesson.repeat'), icon:'repeat', hint:tr('lesson.open'),
      run: () => openLesson({ section:s, part }),
    };
    const [note] = kantItems(hr,true) as SecItem[];
    return { ...titleAt(s,hr), note:kant.ofHead(hr)?.text, groups:[{label:'',items:[
      ...(drill ? [{...practice, top:practice===drill?tr('learn.sequence'):tr('lesson.repeat')}] : []),
      ...(work ? [{...work, top:uiText('uiOpnames.werklijst'), ...practiceTile(s,openParts ?? [])}] : []),
      ...(note ? [{...note, top:uiText('uiLiedjes.kanttekening')}] : []),
      ...(ownWritable() ? [{...ownItem(hr),top:uiText('own.here')}] : []),
      ...(edHost.editable() ? [{...tabItem(hr),top:uiText('copy.tab')}] : []),
    ]}] };
  };
  const editModel = (hr:number, s:string, extra:CtxItem[]): SecModel => {
    const own: SecItem[] = [
        ...(cur?.kind === 'band' && full() ? [ownItem(hr)] : []),
        tabItem(hr),
        { label: uiText('uiLiedjes.herhalen'), icon: 'repeat', hint: uiText('uiLiedjes.directErnaNogEenKeer'), run: () => { const n = repeatSection(src().value, hr); if (n) sheetEdit(n, tr('bandEdit.sectionRepeated', { name: s })); else toast(uiText('uiLiedjes.dezeSectieKanHierNiet'), 4000) } },
        { label: uiText('copy.duplicate'), icon: 'copy', hint: uiText('uiLiedjes.eenKopieEronderOmAan'), run: () => { const n = duplicateSection(src().value, hr); if (n) sheetEdit(n, tr('bandEdit.sectionDuplicated', { name: s })) } },
    ];
    const move = (dir: -1 | 1): SecItem[] => moveSection(src().value, hr, dir) !== null
      ? [{ label: dir < 0 ? uiText('uiLiedjes.sectieOmhoog') : uiText('uiLiedjes.sectieOmlaag'), icon: dir < 0 ? 'up' : 'down', hint: dir < 0 ? uiText('uiLiedjes.dezeSectieVoorDeVorige') : uiText('uiLiedjes.dezeSectieNaDeVolgende'), run: () => { const n = moveSection(src().value, hr, dir); if (n) sheetEdit(n, tr(dir < 0 ? 'bandEdit.sectionUp' : 'bandEdit.sectionDown', { name: s })) } }] : [];
    return {
      ...titleAt(s,hr),
      groups:[{label:'',items:own},{label:uiText('setlist.move'),items:[...move(-1),...move(1),...extra.filter((x):x is SecItem=>x!=='-'&&!!x.run)]}],
      rename:(name,remark)=>{const n=renameSection(src().value,hr,name,remark);if(n)sheetEdit(n,tr('bandEdit.sectionRenamed',{name}))},
    };
  };
  const editingSections = () => view.edit && !followedPane && edHost.editable();
  const headerPanel = (sh:HTMLElement, at:{x:number;y:number;keyboard?:boolean}, toggle=false) => {
    const box=sh.closest<HTMLElement>('[data-sec]'), s=box?.dataset.sec, hr=sh.dataset.hr!;
    if(!box || !s || document.body.classList.contains('tooling')) return null;
    const key=`${hr}|${box.dataset.o??''}`;
    if(toggle && secBarJustClosed(key)) return null;
    const model = editingSections() ? editModel(+hr,s,sheetItems(sh,at)) : readModel(+hr,s);
    if(at.keyboard) return secMenu(model);
    const find = () => [...document.querySelectorAll<HTMLElement>('#pages [data-sec]')].find(x => x.dataset.sec === s && x.dataset.o === box.dataset.o && x.querySelector(`.ak-sh[data-hr="${hr}"]`)) ?? null;
    openSecBar(model,find,key);
    return true as const;
  };
  // A line keeps its own menu, including the collection action for its section.
  const lineMenu = (s:string, extra:CtxItem[], kt:CtxItem[]):CtxItem[] => {
    // Read-only band (S47): reading the section, the drill and its own menu items; no grips to choose, no work list.
    if (bandLocked()) return [{label:s},...kt,...practiceCtx(s).slice(1),...(extra.length ? ['-' as const, ...extra] : [])];
    const grips: SecItem[] = [
      { label: uiText('uiLiedjes.grepenInDeTabel'), icon: 'layout', hint: uiText('uiLiedjes.perAkkoordEenAndereGreep'), run: () => { view.focus = s; saveView(); setPanes({ edit: true, tab: 'grips' }); drawMatrix() } },
      { label: uiText('uiLiedjes.grepenUitCollectie'), icon: 'layers', hint: uiText('uiLiedjes.grepenUitEenEigenCollectie'), run: () => sectionPanel({ title: song.title, song, section: s, write: openSheetWrite(),
        // The band's song: a collection's grips for a whole section are tried first (J11 row 24).
        ...(cur?.kind === 'band' ? { tryIt: (change: (c: Grip[]) => Grip[], name: string, section: string) => gripTrial(tr('try.watFrom', { name }), `${uiText('uiAgenda.grepenGebruiktIn')} ${section}`, change) } : {}) }) },
    ];
    const fold = folded({ needs: 'chords' }, myPlays());
    return [{label:s},...kt,...practiceCtx(s),'-',{label:uiText('rail.grepen')},
      ...(fold ? [{label:uiText('firstday.more'),icon:'dots',hint:uiText('uiLiedjes.grepenKiezenVoorGitaar'),sub:grips}] : grips),...extra];
  };
  // Verbeteren from the sheet (P58 B12): a long press (pen or finger) on a chord or a line, one
  // tap on Akkoord/Regel aanpassen, and the editor is open with the caret on that line, the
  // chord's own column for a chord. The text stays the source of truth; Scribble writes there.
  const fixAt = (row: number, col: number) => { closeSecBar(); setMode('edit'); requestAnimationFrame(() => caretGo(row, col)) };
  // The person takes over the caret: no load puts it back at the target any more.
  for (const t of ['input', 'pointerdown', 'keydown']) src().addEventListener(t, () => { caretGoal = null });
  const fixLine = (t: HTMLElement): { row: number; col: number } | null => {
    const el = t.closest<HTMLElement>('.ak-b > div');
    if (!el || el.matches('.ak-sh')) return null;
    if (el.dataset.r !== undefined) return { row: +el.dataset.r, col: 0 };
    if (el.dataset.ln !== undefined) return { row: +el.dataset.ln, col: 0 }; // a chord row over a lyric
    const ln = el.classList.contains('ak-ly') ? (el.previousElementSibling as HTMLElement | null)?.dataset.ln : undefined;
    return ln !== undefined ? { row: +ln + 1, col: 0 } : null; // the lyric under it
  };
  const pagesCtx = (t: HTMLElement, at: { x: number; y: number; keyboard?:boolean }): CtxItem[] | true | null => {
    if (document.body.classList.contains('inking') || kant.open) return null; // drawing, or picking lines
    const sh = t.closest<HTMLElement>('.ak-sh[data-hr]');
    if (sh) return headerPanel(sh, at);
    const extra = sheetItems(t, at);
    if (extra[0] && !('run' in extra[0])) return extra; // a bar: its own menu
    const row = kantRow(t);
    const s = t.closest<HTMLElement>('[data-sec]')?.dataset.sec;
    const kt: CtxItem[] = row !== undefined ? kantItems(row, false) : [];
    const ed = edHost.editable(), fl = ed ? fixLine(t) : null;
    // A transposing instrument changes the displayed pitches, not the
    // source row for a new part. The grid works on the original text.
    if (row !== undefined && cur && !viewing && !src().readOnly) kt.push(tabItem(row));
    const c = chordOf(t); if (c && !$('vSongs').classList.contains('transformed')) {
      // A chord over a lyric: also move it, rename it, remove it, or open Uitlijnen.
      const el = t.closest<HTMLElement>('.ak-c[data-t]'), ln = el?.closest<HTMLElement>('.ak-cl[data-ln],.ak-cl[data-r]');
      const crow = ln ? +(ln.dataset.ln ?? ln.dataset.r!) : undefined;
      const col = el && crow !== undefined ? tokenize(src().value.split('\n')[crow] ?? '')[+el.dataset.t!]?.col ?? 0 : 0;
      const fix: CtxItem[] = ed && crow !== undefined ? [{ label: uiText('uiLiedjes.akkoordAanpassen'), icon: 'pencil', hint: uiText('uiLiedjes.opentDeTekstMetDe'), run: () => fixAt(crow, col) }] : [];
      const [head, ...rest] = chordCtx(c.sym, c.sec);
      return [head, ...fix, ...rest, ...(el && ln?.dataset.ln !== undefined && ed && view.edit && !followedPane ? ['-' as const, ...chordItems(edHost, +ln.dataset.ln, +el.dataset.t!)] : []), ...(extra.length ? ['-' as const, ...extra] : []), '-', ...kt];
    }
    if (fl) kt.unshift({ label: uiText('uiLiedjes.regelAanpassen'), icon: 'pencil', hint: uiText('uiLiedjes.opentDeTekstMetDe2'), run: () => fixAt(fl.row, fl.col) });
    if (!s) return null;
    return lineMenu(s, extra, kt);
  };
  onCtx($('pages'), pagesCtx, uiText('songs.sheetLabel'), { sheet: true });
  onCtx($('gm'), matrixCtx);
  // The one Bronnen button: Luisteren first, Koppelen below; a song on this device keeps the link field.
  $('sRecBtn').onclick = () => bronnenPanel();
  $('sRoles').onclick = openOwn;
  $('sLearnOf').onclick = () => { if (cur?.kind === 'band') assignHere(cur.id) };
  // After choosing a source, make room for the player. A foreground
  // inspector folds the dock as soon as the screen becomes narrow.
  const listenLink = (url:string) => {
    if ($('inspB').contains($('sourceLinks'))) closeInspector();
    void playLink(url);
  };
  $('sourceLinks').addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-inapp]');
    if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); listenLink(a.dataset.link!) }
  });
  onCtx($('sourceLinks'), t => {
    const a = t.closest<HTMLAnchorElement>('[data-link]'); if (!a) return null;
    const url = a.dataset.link!, md = mediaOf(url);
    const items: CtxItem[] = [{ label: linkName(url) }, { label: uiText('context.newTab'), icon: 'open', run: () => open(url, '_blank', 'noopener') }];
    if (md) items.splice(1, 0, embedsAllowed() ? { label: uiText('uiLiedjes.hierAfspelenMeespelen'), icon: 'play', run: () => listenLink(url) } : { label: uiText('uiLiedjes.externOpenenMetVolgklok'), icon: 'play', run: () => playLink(url) });
    items.push({ label: uiText('context.copyLink'), icon: 'copy', run: () => navigator.clipboard?.writeText(url).then(() => toast(uiText('context.copied'))) });
    if (!viewing && !bandLocked()) items.push('-', { label: uiText('uiLiedjes.linkVerwijderen'), icon: 'x', danger: true, run: () => { if (removeMetaValue(url)) toast(uiText('uiLiedjes.linkVerwijderd')) } });
    return items;
  });
  onCtx($('sList'), (t, at) => { const k = t.closest<HTMLElement>('[data-k]')?.dataset.k; return k && k[0] === 'b' ? songCtx(+k.slice(1), at) : null }, tr('songs.actionsTip'), { sheet: true });
  $('pages').addEventListener('click', chordTap);
  bindImport(startImport);
  // Meetikken (follow.ts) hands its taps to Aanvullen: an open proposal takes them
  // as its bar-line source, else the proposal opens with them.
  onMeetikken(r => {
    if (cur?.kind !== 'band' || r.song !== cur.id) return;
    if (trying?.fill) { trying.fill.taps(r); return }
    if (trying) return;
    void fillStart({}, { bars: tapSource(r) });
  });
  // Drag a chord on the sheet to another syllable: rewrites the text (a normal edit).
  // Bar lines and section headers move the same way (sheetdrag.ts, bars.ts).
  // Tapping a kanttekening opens it in the bar (edit, other lines, remove); read-only: its text and why.
  // Tapping a section header opens its panel (UX §4ai): tiles for the common steps, never over the section.
  document.addEventListener('click', e => {
    const t = e.target as HTMLElement, o = t.closest<HTMLElement>('#pages [data-own], #stage [data-own]');
    if (o) {
      // My own note: open it in the bar on the song page; on Podium or where the text is locked, read it.
      e.preventDefault(); e.stopPropagation();
      const c = o.closest('#stage') ? stageOwnCtx(curEntry()) : pageOwnCtx(), id = +o.dataset.own!;
      if (!c) return;
      void ownList(c).then(list => {
        const p = list.find(x => x.note.id === id);
        if (!p) return;
        if (o.closest('#pages') && !kantLock()) { kant.editOwn(c.song, id, p.at); return }
        const r = o.getBoundingClientRect();
        ctxMenu(r.left, r.bottom + 4, [{ label: p.note.text, icon: 'lock', hint: uiText('ownNotes.onlyYouSee') }], uiText('ownNotes.ownNote'));
      });
      return;
    }
    const k = t.closest<HTMLElement>('#pages [data-kr], #pages [data-kh], #stage [data-kr], #stage [data-kh]');
    if (k) {
      e.preventDefault(); e.stopPropagation();
      const sp = k.dataset.kr !== undefined ? kantByRow(text0(), +k.dataset.kr) : kant.ofHead(+k.dataset.kh!);
      if (!sp) return;
      const why = kantLock();
      if (k.closest('#pages') && !why) { kant.edit(sp.row); return }
      const r = k.getBoundingClientRect();
      ctxMenu(r.left, r.bottom + 4, [{ label: sp.text, icon: 'pencil', hint: k.closest('#stage') ? '' : why }], 'Kanttekening');
      return;
    }
    const fret = t.closest<HTMLElement>('#pages .ak-sf[data-fret-row]');
    if (fret && !kant.open && !e.defaultPrevented && !document.body.matches('.inking,.tooling') && edHost.editable()) {
      e.preventDefault(); editTabAt(+fret.dataset.fretRow!, +fret.dataset.col!); return;
    }
    const sh = t.closest<HTMLElement>('#pages .ak-sh[data-hr]');
    // An editing tool (body.tooling) takes a header tap as its target: no panel then.
    if (!sh || kant.open || e.defaultPrevented || document.body.classList.contains('inking') || document.body.classList.contains('tooling')) return;
    if (trying?.fill && !trying.fill.isTool()) {
      trying.fill.sectionAt(+sh.dataset.hr!);
      return;
    }
    headerPanel(sh,{x:e.clientX,y:e.clientY},true);
  });
  on('route', closeSecBar);
  on('me', closeSecBar);
  const text0 = () => text();
  const drag = bindSheetDrag($('pages'), {
    can: () => view.edit && !followedPane && edHost.editable(),
    canHeader: editingSections,
    move: (row, tok, to) => { moveChordAt(row, tok, to) },
    text: () => src().value,
    // A kanttekening (and its undo) also lands while the editor is paused for my own key view.
    apply: next => (!kantLock() && onlyKantChanged(src().value, next) ? applyNotes : applySource)(next),
    menu: (t, x, y) => { const items = pagesCtx(t, { x, y }); if (Array.isArray(items)) ctxMenu(x, y, items, uiText('songs.sheetLabel'), { sheet: true }) },
    // One undo history with the editor when it is shown: Ctrl+Z on the sheet or in the text undoes either.
    native: editorNative,
    history: editorHistory,
    // One undo toast for every band change, naming for whom (J11 rows 2-4).
    toast: (what, undo) => bandToast(what, undo),
  });
  sheetItems = drag.items; sheetEdit = (next, what) => drag.edit(next, false, what); textEdit = next => drag.edit(next, true);
  bindChordProPaste(src());
  onPresence(drawCoEdit);
  src().addEventListener('input', () => {
    if (conflict && laneConflict) laneConflict=mergeLanes(saved,src().value,conflict.body,laneChoices(openParts).names)??null;
    if (viewing || trying) return;
    if (!cur) { if (!creating) createFromTyping(); rerender(); return }
    if (cur.kind === 'band') typing();
    dirty = !!saving || src().value !== saved;
    status(dirty ? uiText('setlist.pending') : uiText('livepub.saved'));
    rerender(); queueSave();
  });
  $('fixSaved').onclick=$('edSaved').onclick=$('resolveSong').onclick=()=>conflict?showConflict(conflict,laneConflict):gripAsk&&cur&&gripAsk.doc===docId(cur)&&gripsWaiting()?askGrips(gripAsk.clash):void historyPanel();
  $('cMine').onclick = async () => {
    if (!conflict || cur?.kind !== 'band') return;
    if(laneConflict)return applyLaneMerge(conflict,laneConflict.mine);
    sheet = conflict.sheet ?? { id: null, rev: 0, chords: [] };
    saved = conflict.body;
    cur.rev = conflict.rev; conflict = null; closeConflict();
    dirty = true; await save();
  };
  $('cTheirs').onclick = () => {
    if (!conflict || cur?.kind !== 'band') return;
    local.unshift({ lid: uid(), body: src().value, t: Date.now(), grips: sheet.chords });
    if (!saveLocal()) { local.shift(); toast(uiText('uiLiedjes.lokaleOpslagVolKopieerEerst'), 6000, 'shake'); return }
    if(laneConflict){void applyLaneMerge(conflict,laneConflict.theirs);return}
    removeStored(LS_DRAFT() + docId(cur));
    const theirs = conflict; conflict = null; closeConflict();
    sheet = theirs.sheet ?? { id: null, rev: 0, chords: [] };
    cur.rev = theirs.rev; savedAt=theirs.updated_at; setText(theirs.body);
    status(uiText('uiLiedjes.hunVersieGeladenJouwVersie')); drawList();
  };
  $('goneNote').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-gone]');
    if (b) void goneAction(b.dataset.gone!, b);
  });
  $('histNote').addEventListener('click', async e => {
    const h = (e.target as HTMLElement).closest<HTMLElement>('[data-h]')?.dataset.h;
    if (h === 'back') leaveViewing();
    if (h === 'restore' && viewing) tryRestore();
    if (h === 'apply' && viewing?.trying) void applyRestore();
  });
  $('stageX').onclick = requestStageClose;
  $('stagePrev').onclick = () => stageSong(songDistance(-1));
  $('stageSkip').onclick = () => stageSong(songDistance(1));
  const scale = (step:number) => {
    layPrefStep('stageScale', step);
    stageRender();
    reportScreen();
  };
  $('stageBigger').onclick = () => scale(1);
  $('stageSmaller').onclick = () => scale(-1);
  addEventListener('popstate', () => { if (!$('stage').hidden) stageClose() });
  $('stageDn').onclick = () => { viewSemis = Math.max(-11, viewSemis - 1); stageRender() };
  $('stageRead').onclick = () => { if (!stageLocked()) stageReadToggle() };
  $('stageUp').onclick = () => { viewSemis = Math.min(11, viewSemis + 1); stageRender() };
  $('stageLay').onclick = () => {
    layPref('stageLayout', stageMode() === 'scroll' ? 'pages' : 'scroll');
    const was = !!auto; autoStop(); stagePage = 0; autoP = 0; $('stage').scrollTop = 0; stageRender(); reportScreen(); if (was) autoStart();
    stageToast({ auto: tr('chart.autoPages'), pages: tr('chart.pagesHint'), scroll: tr('chart.scrollHint') }[settings.stageLayout], 3500);
  };
  $('stagePlay').onclick = autoToggle;
  initSongFiles({ body: () => src().value, set: (b: string) => { if (viewing || cur?.kind !== 'band') return false; src().value = b; src().dispatchEvent(new Event('input')); return true }, title: () => song.title });
  addEventListener('akkoord:songs', () => { void refreshList() });
  $('stage').addEventListener('scroll', () => stageMoved(false), {passive:true});
  $('stage').addEventListener('scroll', updateSight, { passive:true, capture:true });
  for (const event of ['wheel','touchmove']) $('stage').addEventListener(event, () => { if (scrolling && chunkMode() !== 'follow') stageMoved() }, {passive:true});
  $('stageNow').onclick = () => { remoteTurn = true; try { chunkShow() } finally { remoteTurn = false } };
  initStagePack({ page: stageGo, section: sectionStep, song: stageSong, auto: autoToggle, open: () => !$('stage').hidden });
  $('stageLockBtn').onclick = () => setLock(!stageLocked());
  $('stagePedal').onclick = openPedal;
  $('stageTune').onclick = () => { const e = curEntry(); const b = e?.kind === 'song' ? parsed.get(e.body) ?? parseSong(e.body) : song; openTuner(b.meta.tuning || '', b.title) };
  $('stageSlow').onclick = () => setSpeed(1 / 1.1);
  $('stageFast').onclick = () => setSpeed(1.1);
  // Verbeteren on Podium (P58 B12): a still hold (500 ms, pen or finger; onCtx) on a chord or a
  // line opens Akkoord/Regel aanpassen. A move cancels the hold, so a swipe stays a swipe and a
  // pen stroke a stroke; locked Podium and Tekenen open nothing. The text opens in a dialog over
  // Podium (stagefix.ts): Podium stays on its page or chunk and a Samen session goes on; saving
  // makes a revision the usual way and Podium redraws with the fix.
  const stageFixAt = async (row: number, col: number) => {
    const e = curEntry(), song0 = e?.kind === 'song' ? e : null;
    const mineHere = !song0 || (cur?.kind === 'band' && song0.id === cur.id && (song0.version ?? undefined) === cur.v);
    const shifted = song0 ? !!(entrySteps(song0) || viewSemis) : !!((sheetGig()?.transpose ?? mine.semis) || viewSemis || trying);
    const note = shifted ? uiText('uiLiedjes.podiumToontEenAndereToonsoort') : undefined;
    if (mineHere && cur?.kind === 'band') {
      if (!edHost.editable() || viewing || sheetGig()) { toast(uiText('uiLiedjes.deTekstStaatNuOp3'), 5000); return }
      const ok = await stageFix({ title: song.title || uiText('uiLiedjes.liedje'), text: src().value, row, col, note, save: async next => {
        applySource(next); // the editor's own path: undo, revision, live
        if (song0) song0.body = next;
        return '';
      } });
      if (ok) setTimeout(() => { if (!$('stage').hidden) stageRender() }, 160); // after the sheet has parsed the new text
      return;
    }
    if (!song0?.id) return;
    const sid = song0.version || song0.id;
    const r = await api<Doc>('GET', `/api/songs/${sid}`, undefined, true);
    if (!r.ok) { toast(uiText('uiLiedjes.hetLiedjeLadenLukteNiet'), 5000, 'shake'); return }
    let base = r.j.rev;
    const before = r.j.body;
    const ok = await stageFix({ title: song0.title, text: r.j.body, row, col, note, save: async next => {
      const u = await api<Doc>('PUT', `/api/songs/${sid}`, { body: next, base }, true);
      if (u.status === 409) return uiText('uiLiedjes.iemandAndersHeeftDitLiedje2');
      if (!u.ok) return u.status === 403 ? uiText('uiLiedjes.jeMagDitLiedjeNiet') : uiText('uiLiedjes.opslaanLukteNietControleerJe');
      base = u.j.rev; song0.body = u.j.body; song0.rev = u.j.rev;
      const i = band.findIndex(b => b.id === song0.id); if (i >= 0 && !song0.version) band[i] = u.j;
      return '';
    } });
    if (ok && !$('stage').hidden) stageRender();
    // A gig-night fix: one tap back on Podium itself, never only through Geschiedenis (J11 row 18).
    if (ok && base !== r.j.rev) {
      const fixed = base, label = tr('bandEdit.stageFix', { title: song0.title || uiText('uiLiedjes.liedje') });
      undoToast(tr('bandEdit.forBand', { what: label }), async () => {
        const u = await api<Doc>('PUT', `/api/songs/${sid}`, { body: before, base: fixed, label: uiText('copy.undone', { label }) }, true);
        if (u.status === 409) { toast(uiText('uiLiedjes.kanNietMeerHetLiedje2'), 6000, 'shake'); return }
        if (!u.ok) { toast(uiText('firstday.undoFail'), 5000, 'shake'); return }
        song0.body = u.j.body; song0.rev = u.j.rev; base = u.j.rev;
        const i = band.findIndex(b => b.id === song0.id); if (i >= 0 && !song0.version) band[i] = u.j;
        if (!$('stage').hidden) stageRender();
      }, 8000, 'nod', true);
    }
  };
  const stageCtx = (t0: HTMLElement, at: { x: number; y: number }): CtxItem[] | null => {
    // What is under the tip when the hold fires (the strip may still have been gliding when it began).
    const t = (document.elementFromPoint(at.x, at.y) as HTMLElement | null)?.closest('#stage') ? document.elementFromPoint(at.x, at.y) as HTMLElement : t0;
    if (!app.me || document.body.classList.contains('stage-locked') || document.body.classList.contains('inking')) return null;
    if (bandReadonly()) return null; // read-only band (S47): Podium fixes save to the band
    if (t.closest('button,a,input,select,.stbar,#inkBar,.ak-chead')) return null;
    if (curEntry()?.kind === 'break' || !t.closest('.ak-page')) return null;
    const el = t.closest<HTMLElement>('.ak-c[data-t]'), cl = el?.closest<HTMLElement>('.ak-cl[data-ln],.ak-cl[data-r]');
    if (el && cl) {
      const row = +(cl.dataset.ln ?? cl.dataset.r!), tok = +el.dataset.t!;
      return [{ label: el.textContent?.trim() || 'Akkoord' }, { label: uiText('uiLiedjes.akkoordAanpassen'), icon: 'pencil', hint: uiText('uiLiedjes.opentDeTekstMetDe'), run: () => {
        const e = curEntry(), text = e?.kind === 'song' ? e.body : src().value;
        void stageFixAt(row, tokenize(text.split('\n')[row] ?? '')[tok]?.col ?? 0);
      } }];
    }
    const fl = fixLine(t);
    return fl ? [{ label: uiText('uiLiedjes.regelAanpassen'), icon: 'pencil', hint: uiText('uiLiedjes.opentDeTekstMetDe2'), run: () => void stageFixAt(fl.row, fl.col) }] : null;
  };
  onCtx($('stage'), stageCtx, uiText('songs.stage'));
  // Page turns: grab the page strip and swipe (finger, pen or mouse); the neighbouring
  // page comes along. A tap only turns at the outer thirds. The pen (ink) owns the
  // pointer while drawing, so no swipe then; nor for a pen stroke outside Tekenen or a
  // two-finger tap (undo): those pointers and their clicks are ink's (inkTook).
  {
    const st = $('stage');
    let x0 = 0, y0 = 0, t0 = 0, pid = -1, dragging = false, swiped = false, base = 0, trail: [number, number][] = [], tapped = 0;
    // A tap turns at the outer thirds: on the click for a mouse, on the release for a finger or pen
    // (a touch tap's click can be late or missing), never twice.
    const tapTurn = (x: number) => { const f = x / innerWidth; if (f > 2/3) stageGo(1); else if (f < 1/3) stageGo(-1); else toggleStageBar() };
    // With MIDI out, my own sound on the page is a key: a tap sends it now (M61), and never turns.
    const ownPatch = (t: EventTarget | null) => midiSends() ? (t as HTMLElement)?.closest?.<HTMLElement>('#stage .ak-patch:not(.ak-patchadd)') ?? null : null;
    const busy = (t: EventTarget | null) => stageLocked() || !!(t as HTMLElement)?.closest?.('button,a,input,select,.stbar,#inkBar') || !!ownPatch(t) || document.body.classList.contains('inking');
    st.addEventListener('click', e => { const b = ownPatch(e.target); if (b && !stageLocked() && midiNow(b.textContent ?? '')) stageToast(tr('midi.sent', { sound: b.textContent ?? '' }), 1800) });
    st.addEventListener('pointerdown', e => {
      if (scrolling || busy(e.target) || e.button > 0 || inkTook(e)) return;
      x0 = e.clientX; y0 = e.clientY; t0 = performance.now(); pid = e.pointerId; dragging = false; swiped = false;
      trail = [[performance.now(), e.clientX]];
      stopGlide(); // catch a strip that is still gliding
    });
    st.addEventListener('pointermove', e => {
      // Nothing pressed (a hovering pen or mouse): its release went elsewhere, e.g. onto the menu a
      // long press opened under it. It is over; it never drags the strip.
      if (e.pointerId === pid && !e.buttons) { pid = -1; st.classList.remove('grabbing'); if (off) settle(); return }
      if (e.pointerId !== pid || inkTook(e)) return;
      const dx = e.clientX - x0, dy = e.clientY - y0;
      if (!dragging && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        dragging = true; st.setPointerCapture(pid); st.classList.add('grabbing');
        rebase(Math.max(0, Math.min(stagePages - 1, Math.round(stagePage - off / pageW()))));
        base = off; // the page stays under the finger from where it was grabbed
      }
      if (!dragging) return;
      let o = base + dx;
      if ((o > 0 && stagePage === 0) || (o < 0 && stagePage === stagePages - 1)) o /= 3; // rubber band past the ends
      off = o; placePages();
      const now = performance.now();
      trail.push([now, e.clientX]);
      while (trail.length > 2 && now - trail[0][0] > 100) trail.shift();
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      pid = -1; st.classList.remove('grabbing');
      if (!dragging) {
        if (off) settle();
        if (e.type === 'pointerup' && e.pointerType !== 'mouse' && !busy(e.target) && !inkTook(e) && performance.now() - t0 < 450 && !document.querySelector('.ctx') && Math.hypot(e.clientX - x0, e.clientY - y0) < 12) { tapped = performance.now(); tapTurn(e.clientX) }
        return;
      }
      swiped = true;
      const [ta, xa] = trail[0], v = (e.clientX - xa) / Math.max(16, performance.now() - ta); // px/ms over the last 0.1 s, + = rightwards
      const W = pageW();
      let d = off < -0.18 * W || (v < -0.4 && off < -20) ? 1 : off > 0.18 * W || (v > 0.4 && off > 20) ? -1 : 0;
      if (d && v * d > 0.3) d = 0; // flung back the other way: stay
      const to = stagePage + d;
      if (chunkMode()) { settle(v); if (d) stageGo(d); return } // Samen: a swipe is the same turn as a tap or a pedal
      if (d && (to < 0 || to >= stagePages)) { stageGo(d); if (off) settle(v); return } // past the ends: the set's next/previous song
      if (d && auto) { turnTo(to, v); autoToPage(); return } // Bladeren runs: the page swiped to is where the player is
      if (d) { autoP = 0; turnTo(to, v); drawAuto() } else settle(v);
    };
    st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
    st.addEventListener('click', e => {
      if (swiped) { swiped = false; return }
      if (busy(e.target) || inkTook(e as PointerEvent) || performance.now() - tapped < 800) return;
      tapTurn(e.clientX);
    });
  }
  addEventListener('keydown', e => {
    if ($('stage').hidden || e.defaultPrevented || document.querySelector('dialog[open]')) return;
    if ((e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable]') || (e.key === ' ' && (e.target as HTMLElement)?.closest?.('button,a'))) return;
    if (stageKey(e)) return; // the pedal's mapping and the lock (stagepack.ts)
    if (e.key === 'Escape') { if (!stageMenuOpen()) requestStageClose() }
    else if (e.key === 'p' || e.key === 'P') autoToggle();
    else if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); stageGo(1) }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); stageGo(-1) }
  });
  addEventListener('resize', () => { rerender(); if (!$('stage').hidden) stageRender(); reportScreen() });
  // Fit to the actual status and active source rows. A pulse changing
  // beat, the clock ticking or a time label updating must not reflow.
  const rows = new ResizeObserver(() => {
    const st = $('stage');
    if (st.hidden) return;
    const before = st.clientHeight;
    const status = $('stageStatus').offsetHeight;
    st.style.setProperty('--stage-top', (status ? status + 10 : 0) + 'px');
    st.style.setProperty('--stage-source', $('stageTransport').offsetHeight + 'px');
    if (before !== st.clientHeight) { stageRender(); reportScreen() }
  });
  rows.observe($('stageStatus')); rows.observe($('stageTransport')); rows.observe($('stageNav'));
  // The podium preview scales with the pane (split drag, panes opening/closing).
  let boxSz = '';
  new ResizeObserver(() => {
    const b = $('pages'), k = `${b.clientWidth}x${b.clientHeight}`;
    if (k === boxSz) return;
    boxSz = k; refitAfterInk(b, rerender);
  }).observe($('pages'));
  $('pages').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.pnav [data-pg]');
    if (b) { e.stopPropagation(); stageMoved(); prevPage += +b.dataset.pg!; rerender() }
  }, true);
  for(const event of ['touchmove','wheel'])$('pages').addEventListener(event,()=>{
    if($('stage').hidden && !$('pages').querySelector('.pnav'))stageMoved();
  },{passive:true});
  $('pages').addEventListener('scroll',()=>{if($('stage').hidden){ stageMoved(false); updateSight() }},{passive:true});
  // Wheel / swipe over the preview flips screens too.
  let wheelT = 0;
  $('pages').addEventListener('wheel', e => {
    if (!$('pages').querySelector('.pnav')) return;
    e.preventDefault();
    if (Date.now() - wheelT < 350 || Math.abs(e.deltaY) < 10) return;
    wheelT = Date.now(); stageMoved(); prevPage += e.deltaY > 0 ? 1 : -1; rerender();
  }, { passive: false });
  // Esc in fullscreen is taken by the browser (it leaves fullscreen, no keydown reaches us):
  // leaving fullscreen while the stage is open closes the stage in one go.
  document.addEventListener('fullscreenchange', () => {
    if ($('stage').hidden) return;
    if (!document.fullscreenElement && stageFull) { stageFull = false; requestStageClose(); return }
    stageFull = !!document.fullscreenElement; stageRender();
  });
  $('stageDots').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pg]');
    if (b) { e.stopPropagation(); autoP = 0; turnTo(+b.dataset.pg!); drawAuto() }
  });
  addEventListener('beforeunload', e => { if (dirty) { save(); if (cur?.kind === 'local') return; e.preventDefault() } });
  addEventListener('visibilitychange', () => { if (document.hidden) save(); else { keepAwake(); poll() } });
  setInterval(poll, 20000);
  let identity = '';
  on('me', () => {
    if (identity && identity !== owner() && cur?.kind === 'band') {
      ++opening; switchingSheet(false); clearTimeout(saveT); conflict = null; hideGoneNote(); cur = null; sheet = { id: null, rev: 0, chords: [] };
      document.querySelector<HTMLDialogElement>('#edData')?.close();
      document.querySelector<HTMLDialogElement>('#stageFix')?.close();
      fixedKey=''; previewCaret=null;
      closeConflict(); setText(''); showSong(false); if (!$('stage').hidden) stageClose();
    }
    identity = owner(); refreshList(); adoptOldDrafts();
  });
  addEventListener('online', () => { save(); void replayGrips(); flushDrafts(); void jobsOnline() });
  let wasDown = false;
  onOfflineChange(() => { const down = netDown(); if (wasDown && !down) void jobsOnline(); else if (trying?.job) drawJob(); wasDown = down });
  onLive(e => {
    if (e.type !== 'changed' || e.topic !== 'songs' || !e.deleted) return;
    const id = +(e.path?.match(/\/songs\/(\d+)$/)?.[1] ?? 0);
    if (!id) return;
    if (e.by) deletedBy.set(id, e.by);
    if (cur?.kind === 'band' && docId(cur) === id && dirty && e.client !== clientId) { clearTimeout(saveT); saveFailed = true; showGoneNote(cur, false) }
  });
  onLive(e => { if (e.type === 'changed' && (e.topic === 'songs' || e.topic === 'sheets')) poll() });
  onReserve(() => { if (app.me && full()) drawList() }); // Achter de hand (M44): the row mark and the filter follow the band's list
  onLive(e => { if (e.type === 'changed' && e.topic === 'songs' && !$('stage').hidden && curEntry()) void entryNews(e.path) });
}

/** Back online: send edits of songs that were left while offline. A song changed
 *  by someone else in the meantime keeps its draft; opening it shows the conflict. */
async function flushDrafts() {
  if (!app.me || !bandSlug()) return;
  const prefix = LS_DRAFT();
  for (let i = 0; i < localStorage.length && prefix === LS_DRAFT(); i++) {
    const k = localStorage.key(i);
    if (!k?.startsWith(prefix)) continue;
    const id = +k.slice(prefix.length);
    if (!id || (cur?.kind === 'band' && cur.id === id)) continue;
    const d = load<Draft | null>(k, null);
    if (!d) continue;
    const r = await api<Doc>('PUT', `/api/songs/${id}`, { body: d.body, base: d.base, sheet: d.sheet }, true);
    if (r.ok) {
      if (prefix !== LS_DRAFT()) return;
      if (load<Draft | null>(k, null)?.t === d.t) { removeStored(k); i-- }
      const j = band.findIndex(s => s.id === id); if (j >= 0) band[j] = r.j;
      toast(uiText('copy.offlineSent', {title: r.j.title || uiText('setlist.song')}));
    } else if (r.status === 409) toast(uiText('uiLiedjes.eenOfflineWijzigingBotstMet'), 7000, 'shake');
    else if (r.status === 404 || r.status === 410 || r.status === 403) {
      // ROB-6: the song is gone (or no longer yours): the edit can never land. Keep it as a
      // song on this device, then drop the draft, so it is neither lost nor retried forever.
      if (prefix !== LS_DRAFT()) return;
      local.unshift({ lid: uid(), body: d.body, t: Date.now(), grips: d.sheet?.chords ?? [] });
      if (!saveLocal()) { local.shift(); continue }
      removeStored(k); i--;
      const by = deletedBy.get(id);
      toast(tr(by ? 'songs.goneFlushedBy' : 'songs.goneFlushed', { title: parseSong(d.body).title || uiText('setlist.song'), name: by ?? '' }), 8000, 'shake');
    }
  }
  await flushGrips();
  drawList();
}
/** Back online: grip picks of songs that are not open (S35), each on the band's
 *  current grips. A chord someone else changed meanwhile waits; opening the song asks. */
async function flushGrips() {
  const prefix = LS_GRIPS();
  const keys = Object.keys(localStorage).filter(k => k.startsWith(prefix));
  for (const k of keys) {
    const id = +k.slice(prefix.length);
    if (!id || (cur?.kind === 'band' && docId(cur) === id) || prefix !== LS_GRIPS()) continue;
    const q = load<GripQueue | null>(k, null);
    if (!q) continue;
    const g = await api<Doc>('GET', `/api/songs/${id}`, undefined, true);
    if (!g.ok || g.status !== 200) continue;
    const theirs = g.j.sheet?.chords ?? [], { chords, clash } = rebaseGrips(theirs, q);
    if (clash.length) { toast(uiText('uiLiedjes.eenOfflineWijzigingBotstMet'), 7000, 'shake'); continue }
    if (sameGrips(chords, theirs)) { removeStored(k); continue }
    const r = await api<Doc>('PUT', `/api/songs/${id}`, { body: g.j.body, base: g.j.rev, sheet: { id: g.j.sheet?.id ?? 0, rev: g.j.sheet?.rev ?? 0, chords }, kind: 'grips' }, true);
    if (r.ok) {
      if (load<GripQueue | null>(k, null)?.t === q.t) removeStored(k);
      const j = band.findIndex(s => s.id === id); if (j >= 0) band[j] = r.j;
      toast(uiText('copy.offlineSent', { title: r.j.title || uiText('setlist.song') }));
    } else if (r.status === 409) toast(uiText('uiLiedjes.eenOfflineWijzigingBotstMet'), 7000, 'shake');
  }
}

function openFirst(forLayout = false) {
  if (forLayout || isWide()) {
    if (app.me && band.length) return openBand([...band].sort((a, b) => b.updated_at - a.updated_at)[0].id, false);
    if (local.length) return openLocal(local[0].lid, !forLayout);
  }
  if (cur || creating) return; // typed before loading finished: keep it
  setText(NEW_SONG); showSong(isWide());
  status(uiText('uiLiedjes.beginMetTypenOmEen'));
}

/** Route entry: /liedjes or /liedjes/<id>. */
// Presence: the band sees "Anna bewerkt Maybe in Time" while someone types
// (and half a minute after, or as long as it isn't saved), and this editor
// says so when a bandmate does it on the same song, before it conflicts.
let typingT = 0;
function typing() {
  setDoing('edit', true);
  clearTimeout(typingT);
  const idle = () => { if (dirty || saving) typingT = window.setTimeout(idle, 5000); else setDoing('edit', false) };
  typingT = window.setTimeout(idle, 30_000);
}
function drawCoEdit() {
  // Not while on stage (no DOM writes outside the header's dots there). The note floats and takes no space,
  // so it never changes the sheet's size either way (that would lay the stage's pages out again).
  if (!$('stage').hidden) return;
  const el = $('coEdit');
  const names = cur?.kind === 'band' && $('vSongs').classList.contains('active') ? editingHere(`/liedjes/${cur.id}`) : [];
  const html = names.length ? `${icon('pencil')}<span>${tn('uiLiedjes.bewerkenDitLiedjeOok', names.length, { names: `<b>${esc(new Intl.ListFormat(locale(), { type: 'conjunction' }).format(names))}</b>` })}</span>` : '';
  if (el.dataset.html === html) return;
  el.dataset.html = html; el.innerHTML = html; el.hidden = !html;
}

export function songBusy(id?:number){
  return !!(dirty || saving || conflict || trying || viewing || (id && (load<Draft|null>(LS_DRAFT()+id,null) || load<GripQueue|null>(LS_GRIPS()+id,null))));
}
export async function showSongs(id: number | null, following?:()=>boolean) {
  const q0 = new URL(location.href);
  // /liedjes?status=nietmeer (Overleg points here): open the list on that status filter.
  const stq = q0.searchParams.get('status');
  if (stq && STATUSES.some(([k]) => k === stq)) { view.filter = stq; saveView(); q0.searchParams.delete('status'); history.replaceState(null, '', q0) }
  // A link shared from another app (manifest share_target): the Voorstellen form, filled in.
  // ?voorstel=1 (Begin hier's Stel een liedje voor, E57): the same form, empty.
  if (q0.searchParams.has('vtitle') || q0.searchParams.has('vtext') || q0.searchParams.has('vurl') || q0.searchParams.has('voorstel')) {
    const pre = fromShare({ title: q0.searchParams.get('vtitle'), text: q0.searchParams.get('vtext'), url: q0.searchParams.get('vurl') });
    for (const k of ['vtitle', 'vtext', 'vurl', 'voorstel']) q0.searchParams.delete(k);
    history.replaceState(null, '', q0);
    if (app.me) setTimeout(() => void proposeSong(pre), 0);
  }
  // ?toevoegen=1 (search's Nieuw liedje, W38): the + Liedje menu, the ways to add a song.
  const addNow = q0.searchParams.has('toevoegen');
  if (addNow) { q0.searchParams.delete('toevoegen'); history.replaceState(null, '', q0) }
  // The preloaded rows are already usable while the library refreshes.
  // A tap can start a chart request before cur is set. Do not let this
  // older route (including the desktop default) supersede that choice.
  const atEntry = opening;
  await refreshList();
  if (atEntry !== opening || (following && !following())) return;
  // ?status=klaar (Vandaag's Muziek maken): the list opens on that status's filter.
  const want = new URLSearchParams(location.search).get('status');
  if (want !== null && !id) {
    view.filter = STATUSES.some(([k]) => k === want) ? want : ''; saveView();
    const u = new URL(location.href); u.searchParams.delete('status'); history.replaceState(history.state, '', u);
  }
  drawList();
  // The menu opens from its own button, so a read-only band (bandgate.ts hides it) gets nothing.
  if (addNow && !id && full()) requestAnimationFrame(() => { const b = $('sAdd'); if (b.getClientRects().length && !b.closest('[hidden]')) b.click() });
  const v = +(new URLSearchParams(location.search).get('versie') ?? 0) || undefined;
  if (id && app.me) {
    const current = cur;
    const same = current?.kind === 'band' && current.id === id && current.v === v;
    // The band may have switched defaults or removed a pin while this
    // sheet was hidden. Never replace a live editing or reviewing session.
    const recheck = same && !following && !songBusy(v || id) && (v || current.rev !== band.find(s => s.id === id)?.rev);
    if (!same || recheck) await openBand(id, false, v, following); else showSong(true);
    if (!$('vSongs').classList.contains('active') || cur?.kind !== 'band' || cur.id !== id || cur.v !== v) return;
  }
  else if (!cur && !following) await openFirst(q0.searchParams.get('opmaak') === 'scherm');
  // On desktop the existing sheet stays visible next to the library.
  // Keep the selection in sync with what a leader is actually reading.
  else showSong(!!cur && !following && isWide());
  if(following){
    if(!following())return;
    // The first cue can include a panel. Bind its song before opening it.
    renderNow();
  }else rerender();
  if (id && cur?.kind === 'band' && cur.id === id) practiceSong(id, () => song.sections.map(s => s.name));
  drawCoEdit();
  const route=new URL(location.href), align=/^(\d+):([a-z0-9]+)$/.exec(route.searchParams.get('uitlijnen')??'');
  // A settings link should open the actual sheet on a phone too.
  if (!following && route.searchParams.get('opmaak') === 'scherm' && $('vSongs').classList.contains('active')) {
    route.searchParams.delete('opmaak');
    history.replaceState(history.state, '', route);
    showSong(true);
    if ($('pLay').getAttribute('aria-expanded') !== 'true') $('pLay').click();
    else setLayTab('screen');
    $('pTabScreen').focus({ preventScroll: true });
  }
  const lesson = lessonFrom(route.searchParams);
  if (lesson && !following && id && cur?.kind === 'band' && cur.id === id && $('vSongs').classList.contains('active')) {
    route.searchParams.delete('oefenmix');
    route.searchParams.delete('settempo');
    history.replaceState(history.state, '', route);
    renderNow();
    openLesson(lesson);
    return;
  }
  const part = route.searchParams.get('bronnen');
  if (part && id && cur?.kind === 'band' && cur.id === id) {
    route.searchParams.delete('bronnen'); history.replaceState(null, '', route);
    // The usual render runs next frame. Bind Bronnen to this version
    // before opening, even when arriving directly from a different song.
    renderNow();
    bronnenPanel(part === 'koppelen' ? 'koppelen' : 'luisteren');
  }
  if(align && id && cur?.kind==='band' && cur.id===id){
    route.searchParams.delete('uitlijnen');history.replaceState(null,'',route);
    alignTake(+align[1],align[2]);
  }
  // Meespelen with one take, from the growth line in Opnames (/liedjes/5?meespelen=12:ch3).
  const along=/^(\d+):([A-Za-z0-9_-]*)$/.exec(route.searchParams.get('meespelen')??'');
  if(along && id && cur?.kind==='band' && cur.id===id){
    route.searchParams.delete('meespelen');history.replaceState(null,'',route);
    openSource('take:'+along[1]+':'+along[2]);
  }
  // A thread's section chip, Oefenen's way back or a hit in the song text
  // (/liedjes/5?sectie=Refrein): the sheet open at that section, marked.
  // A search hit in the text adds its line (&regel=9, the source row; W38).
  const sectie = route.searchParams.get('sectie'), regel = /^\d{1,5}$/.test(route.searchParams.get('regel') ?? '') ? +route.searchParams.get('regel')! : undefined;
  if ((sectie || regel !== undefined) && !following && id && cur?.kind === 'band' && cur.id === id && $('vSongs').classList.contains('active')) {
    route.searchParams.delete('sectie'); route.searchParams.delete('regel'); history.replaceState(history.state, '', route);
    showSong(true); renderNow(); landSection(sectie ?? '', regel);
  }
  // A remark's notice or its chip in Overleg (/liedjes/5?opmerking=12, G25 B10): the sheet at
  // that remark, its popover open, a take's stretch ready in the dock.
  const remark = +(route.searchParams.get('opmerking') ?? 0);
  if (remark > 0 && !following && id && cur?.kind === 'band' && cur.id === id && $('vSongs').classList.contains('active')) {
    route.searchParams.delete('opmerking'); history.replaceState(history.state, '', route);
    showSong(true); renderNow(); void landRemark(id, remark);
  }
  if (id && cur?.kind === 'band' && cur.id === id && new URLSearchParams(location.search).get('delen')==='1') {
    history.replaceState(null,'','/liedjes/'+id);
    void shareCard($('sInfo'), 'song', id, song.title);
  }
}

/** For other views ("toevoegen aan liedje"): band songs list, Niet meer included
 *  (for names of songs already on a set); pickers filter with inPlay. */
export const bandSongs = () => band;
export async function loadBandSongs() { await refreshList(); return band }
export type SheetBase = { id: number | null; rev: number; chords: Grip[] };
/**
 * Change a band song's grepenset from a known copy (reeks.ts). On a 409 the
 * change goes onto the newer copy only when ok(newer) says it still holds;
 * otherwise nothing is written ('conflict', with the newer copy). The open
 * song follows.
 */
export async function changeSongSheet(id: number, base: SheetBase, change: (c: Grip[]) => Grip[], ok: (c: Grip[]) => boolean): Promise<{ status: 'ok' | 'conflict' | 'fail'; sheet: SheetBase | null }> {
  let sh = base;
  for (let i = 0; i < 3; i++) {
    const res = sh.id !== null ? await api<any>('PUT', `/api/sheets/${sh.id}`, { name: '', chords: change(sh.chords), rev: sh.rev })
      : await api<any>('POST', `/api/songs/${id}/sheet`, { name: '', chords: change(sh.chords) });
    if (res.ok) {
      followSongRev(id, res.j);
      const now = { id: res.j.id, rev: res.j.rev, chords: res.j.chords };
      if (cur?.kind === 'band' && cur.id === id) { sheet = { ...now }; rerender(); drawMatrix() }
      return { status: 'ok', sheet: now };
    }
    if (res.status !== 409 || !res.j?.current) return { status: 'fail', sheet: null };
    sh = { id: res.j.current.id, rev: res.j.current.rev, chords: res.j.current.chords };
    if (cur?.kind === 'band' && cur.id === id) { sheet = { ...sh }; rerender() }
    if (!ok(sh.chords)) return { status: 'conflict', sheet: sh };
  }
  return { status: 'fail', sheet: null };
}
/** The open song's grepenset write for reeks.ts: band songs rev-checked, local ones saved on the device. */
function openSheetWrite(): SheetWrite {
  return async (change, ok) => {
    if (cur?.kind !== 'band') { await saveSheet(change); return 'ok' }
    return (await changeSongSheet(cur.id, sheet, change, ok)).status;
  };
}
/** One grip into a band song (Grepen → Aan liedje). On success, its undo: the grip from before, unless someone changed that chord since (J11 row 24). */
export async function addGripToSong(id: number, g: Grip): Promise<(() => Promise<boolean>) | null> {
  const r = await api<Doc>('GET', `/api/songs/${id}`);
  if (!r.ok) return null;
  const whole = (c: Grip[]) => c.find(x => x.n === g.n && !x.s && !x.i) ?? null;
  const put = async (change: (c: Grip[]) => Grip[], sh: SheetDoc | null): Promise<{ j: any } | null> => {
    for (let i = 0; i < 3; i++) {
      const res = sh ? await api<any>('PUT', `/api/sheets/${sh.id}`, { name: '', chords: change(sh.chords), rev: sh.rev })
        : await api<any>('POST', `/api/songs/${id}/sheet`, { name: '', chords: change([]) });
      if (res.ok) { followSongRev(id, res.j); if (cur?.kind === 'band' && cur.id === id) { sheet = { id: res.j.id, rev: res.j.rev, chords: res.j.chords }; rerender() } return res }
      if (res.status !== 409) return null;
      sh = res.j.current;
    }
    return null;
  };
  const prev = whole(r.j.sheet?.chords ?? []);
  const done = await put(c => pick(c, g.n, g, null), r.j.sheet);
  if (!done) return null;
  const mine = whole(done.j.chords);
  return async () => {
    const now = await api<Doc>('GET', `/api/songs/${id}`);
    if (!now.ok || !now.j.sheet || JSON.stringify(whole(now.j.sheet.chords)) !== JSON.stringify(mine)) return false;
    return !!await put(c => pick(c, g.n, prev, null), now.j.sheet);
  };
}

/**
 * "Vervang in alle liedjes" (M46): a cue names a singer who is no longer in
 * the band. Pick who sings it now (a singer of this song, a bandmate, or a
 * role word), see how many songs change, then each changes as its own
 * revision. The open song changes in the editor (its own undo and save), the
 * rest on the server.
 */
async function renameCueEverywhere(name: string, anchor: HTMLElement) {
  if (cur?.kind !== 'band' || bandLocked()) return;
  const open = cur.id, people = memberNames().map(n => n.split(' ')[0]);
  const pick = (to: string) => async () => {
    const dry = await api<{ songs: number; lines: number }>('POST', '/api/songs/cuename', { from: name, to, dry: true, skip: open });
    if (!dry.ok) { toast(uiText('cues.renameFailed'), 5000, 'sad'); return }
    const here = renameCueName(src().value, name, to);
    const total = dry.j.songs + (here.lines ? 1 : 0);
    const ok = await modal({ title: uiText('cues.renameTitle', { from: name, to }), icon: 'users', note: esc(uiText('cues.renameNote', { n: String(total) })), ok: uiText('cues.renameOk') });
    if (ok !== true) return;
    if (here.lines && cur?.kind === 'band' && cur.id === open) applySource(here.text);
    const r = dry.j.songs ? await api<{ songs: number }>('POST', '/api/songs/cuename', { from: name, to, skip: open }) : { ok: true, j: { songs: 0 } };
    if (!r.ok) { toast(uiText('cues.renameFailed'), 5000, 'sad'); return }
    toast(uiText('cues.renamed', { n: String(r.j.songs + (here.lines ? 1 : 0)) }), 4000, 'nod');
  };
  menu(anchor, [
    { label: uiText('cues.renameWho', { name }) },
    ...[...new Set(people)].map(p => ({ label: p, icon: 'user', run: pick(p) })),
    '-',
    { label: uiText('cues.lead'), run: pick('lead') },
    { label: uiText('cues.second'), run: pick('2e stem') },
    { label: uiText('cues.together'), run: pick('samen') },
  ], uiText('cues.renameAll'));
}

/**
 * Ask for my own sound for a band cue (W80, M68) and keep it: once for the
 * word in all my songs (leader 25 Dec, R2-14 "Per woord, elk instrument"),
 * or for this song only, where the band's word means something else here.
 */
async function editSound(song: number, key: string, word: string) {
  const now = ownSounds(song)[key] ?? '', scope = ownSoundScope(song, key);
  const choice: ModalChoice = { label: tr('sounds.where'), value: scope === 'song' ? 'song' : 'all', options: [
    { value: 'all', label: tr('sounds.allSongs'), hint: tr('sounds.allSongsHint', { word }) },
    { value: 'song', label: tr('sounds.thisSong'), hint: tr('sounds.thisSongHint') },
  ] };
  const got = await modal({ title: tr('sounds.title', { word }), icon: 'sliders', note: esc(tr('sounds.note')),
    field: { label: tr('sounds.field'), value: now, optional: true }, choice, ok: tr('sounds.save') });
  if (typeof got !== 'string') return;
  const all = choice.value === 'all', patch = got.trim();
  if (patch === now && (all ? scope !== 'song' : scope === 'song')) return;
  if (await setOwnSound(song, key, patch, all)) toast(patch ? tr(all ? 'sounds.savedAll' : 'sounds.saved') : tr('sounds.cleared'));
  else toast(tr('sounds.failed'), 5000, 'sad');
}
