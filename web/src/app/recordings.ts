import { PHONE } from './widths.ts';
import { locale, tn } from './i18n.ts';
import { consentLine } from './lesbrief.ts';
import { localizeLabel, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { filesHtml, bindFilesPanels } from './filespanel.ts';
import { showGone, goneLine, isGone } from './gone.ts';
import { processSource, appointment, sessionGroups, type SessionGroups, mountSession, resolveNight, sectionOf, type Appointment } from './sessionpage.ts';
import { parseNight, nightHref } from './mediapure.ts';
import { afspraakPath } from './afspraakpure.ts';
import { delen, shareButton } from './delen.ts';
import { takeLine as takeShareLine } from './delenpure.ts';
import { loadNights } from './media.ts';
import { fmtSteps } from '../song/chord.ts';
import { audioClickState, openAudioClick } from './audioClick.ts';
import { pitchSlot } from './playstate.ts';
import { waveBars } from '../song/miniwave.ts';
import { initJudge, loadJudge, judgeButton, judged, ratingLine, suggestions, revealButton, openJudge, JUDGE_CSS } from './judge.ts';
import { shareCard } from './spaceshare.ts';
import { assignSong, practiceLater } from './prepare.ts';
import { eventPath } from './destinations.ts';
// Opnames: session recordings of rehearsals and gigs. Upload a recorder's file
// for a date (chunked and resumable) or record in the browser, let the browser
// propose chapters (the songs) and skips (the talking in between), adjust them
// on the waveform, share it, and the band listens with the talk skipped.
// Chapters can be linked to the setlist's songs, carry named markers and the
// members' favourite takes; members leave timed comments; a condensed version
// can be exported or uploaded for the band to stream. A song's Meer panel lists
// its takes, favourite first, with loop and slow-down for practice.
//
// Everything stays inside the band: the audio is only served to members, never
// through share links. A new recording is its uploader's own round ("eigen
// ronde"): only they and the members they invite to help ("meekijken") see
// it, until "Delen met band" (the server enforces this everywhere). Shared
// drafts show a "Concept" badge (anyone can finish the edit).
// Playback goes through the shared player (recplayer.ts), so it keeps playing in
// the mini player when you go elsewhere.
//
// Editing happens in its own full-window editor (recstudio.ts, the route
// /opnames/{id}/bewerken): segments, levels and detection suggestions. This
// module is the host: it owns the open recording, saving, the undo history of
// the edit document and the analysis. With ffmpeg on the server it also
// renders, measures and makes a listening proxy.

import { formDialog, tapNow, $, esc, api, app, owner, emit, toast, actToast, undoToast, arm, clientId, load, store, on, inspector, inspectorOpen, bp, full, dragWidth, nav, may, tier } from './core.ts';
import { versionList } from './versions.ts';
import { icon } from './icons.ts';
import { objectHead, proxyItem, type ObjectHead } from './objectpage.ts';
import type { CtxItem } from './core.ts';
import { bandMoving, bandReadonly, bandWritable } from './bandgate.ts';

import { transport } from './playercontrols.ts';
import { speedPicker } from './speed.ts';
import { initParts, partsSlot, partsNote, partsProgress } from './recparts.ts';
import { onLive } from './live.ts';
import { processingRows, stepOf, stateNL, summaryNL, RETRY_KINDS, type Work } from './work.ts';
import { avatarStack } from './avatar.ts';
import {
  classify, propose, peaks as toPeaks, regions as toRegions, rescale, chapterAt,
  assignSetlist as assignSetlist0, sensitivity, proposeOpts, DEFAULT_SENS, type Chapter, type Span, type Region, type Analysis, type Sensitivity,
} from '../music/segment.ts';
import { reanchor, closeEdges, type Doc as TDoc } from '../music/timeline.ts';
import { waveGestures, waveHint } from './wavegesture.ts';
import { addMark, removeMark, stepMark, snapPoints, snap, loopRange, orderTakes, rankTakes, takeKey, votesByTake, LOOP_SPEEDS, type TakeVote, type Mark } from '../music/recmarks.ts';
import { analyzeBytes, fileBytes, urlBytes, setEstimate, type ByteSource } from './recdecode.ts';
import * as P from './recplayer.ts';
import { changeBadge, checkReview, CHANGES_CSS } from './recchanges.ts';
import { volHtml } from './listen.ts';
import { initComments, useCommentHost, loadComments, drawLanes, composerHtml, laneOverlayHtml, bindCommentLane, barTick, listHtml as commentsHtml, compose, show as showComment, commentAction, commentSubmit, commentsChanged, keepTyping, COMMENT_CSS } from './reccomments.ts';
import { exportHtml, exportAction, exportChange, exportJobDone, EXPORT_CSS, type ExRec } from './recexport.ts';
import { CHUNK, verifyPrefix } from './recupload.ts';
import { withRecorderLock, captureToken, liveId, bulletin, continueHtml, loadRecorder, recoveryList, recorderHtml, recorderAction, recorderBusy, recorderForget, initRecorder, RECORD_CSS } from './recrecord.ts';
import { History, snapQuiet, shuttle, maxZoom, normGain, type Shuttle } from '../music/recedit.ts';
import { onPeaks, drawPeaks, envelope, forgetPeaks, levelsOf, coarse } from './recpeaks.ts';
import { takeName, takeLine, type TakeName } from '../music/takename.ts';
import { takePills, nameHtml, songFacts, sessieHref, type PillKind } from './takepills.ts';
import { nightName } from './nightname.ts';
import { libraryTabFromUrl, libraryOverviewStale, markLibrarySong } from './reclib.ts';
import { initLibrary, drawRatings, drawLibrary, reloadLibrary, markLibrary, patchRow, isSource, focusLibrarySearch, focusLibraryRow, libraryRows, libQS, libHome, syncLibraryUrl, loadNight, nightHtml, nightTakesHtml, nightTitle, nightMeta, sessionClick, LIB_CSS, type LibRow, type Night } from './reclib.ts';
import { reviewEdition, browserTake, onEditionRequest, PUB_NL, EDITION_CSS, type ChapterPub } from './edition.ts';
import { initStudio, openStudio, closeStudio, studioOpen, studioChanged, studioState, studioHint, type Proposal } from './recstudio.ts';
import { albumHtml, mountAlbums, albumPageHtml, mountAlbumPage, marksLaneHtml, onMarks, setClock, nightKey, fillChips, shotButton, isTonight } from './media.ts';
import { sessionDay } from './mediapure.ts';
import * as L from '../music/levels.ts';
import { songSources } from './sources.ts';
import { sourcePanel, type SourceContext, type SourceTiming } from './sourcepanel.ts';
import { flatten } from './trackplay.ts';
import type { PracticeTake } from '../music/practicetake.ts';
import { KIND_NL, kindChip, recordingKind, kindPicker, isLoose, otherArtists, ownWorkKind, mayLeave, newStemGroup, sporenHtml, RIGHTS_NOTE, OWN_TIP, TRACKS_CSS, LOOSE_KINDS, type Kind, type Tracks } from './tracks.ts';
import * as V from '../music/viewport.ts';
import { markTake } from './bandpage.ts';
import { releaseDialog, releaseOptions } from './releases.ts';
import { verb } from './touch.ts';
import { takeRoll, rollWave } from './takenrol.ts';
import { fermata, installStaffCss } from './staff.ts';
import { parseQuery, layout as growthLayout, growthSvg, ratingLevel, songColour } from './growth.ts';
import { strookLayout, strookHtml, STROOK_CSS, type Strook, type StrookSeg, type StrookLane } from './strook.ts';
import { parseSong, arranged } from '../song/parse.ts';
import { performanceSpans, type Alignment } from '../song/performance.ts';
import { takeMoment, type Moment } from '../music/practice.ts';
import { originOf, ORIGIN_NL, originPicker, kindOfOrigin, ORIGIN_KINDS, AVOND, type Origin } from './tracks.ts';
import { openKnip, KNIP_CSS } from './knip.ts';
import { openSource } from './follow.ts';
import { t as translate } from './i18n.ts';
import { contextActions } from './context.ts';
import { closeInspector, menu, modal, onCtx, keepScroll, offTip, onTheme } from './core.ts';
import type { Overview, OverviewRequest, OvTake, OvLoose, OvWhole } from './recsongs.ts';
import { choose } from './choose.ts';
import { openThread } from './overleg.ts';

type State = 'uploading' | 'draft' | 'published';
type RChapter = Chapter & { id?: string; marks?: Mark[]; gain?: number; omit?: boolean; keep?: boolean; version?: number };
/** The subtle version tag of a chapter on a song with versions (DESIGN §4b); the names come from the open song. */
function verTag(song: number | undefined, v: number | undefined): string {
  const vl = versionList();
  if (!v || !song || vl?.song !== song || vl.versions.length < 2) return '';
  const n = vl.versions.find(x => x.id === v)?.name;
  return n ? ` <span class="vertag" title="${uiAttribute('uiOpnames.hoortBijDeVersie')} ${esc(n)}">${icon('branch')}${esc(n)}</span>` : '';
}
interface Short { id: number; duration: number; cuts?: Span[]; type: string; size: number; uploaded_by: string; created_at: number; state: State; probed?: boolean }
interface Job extends Work { recording: number; kind: 'probe' | 'peaks' | 'proxy' | 'rlow' | 'short' | 'chapter' | 'publish' | 'parts' | 'align' | 'align-vocal'; error?: string }
/** A pupil's take through a lesbrief, as its teacher's take page shows it (S98 P5). */
export interface PupilHead { pupil: number; label: string; n: number; task?: number; task_title?: string; delete_at: number; created_at: number;
  age?: string; consent_by?: string; consent_at?: number; ref?: string; setlist?: number; blocked?: boolean }
export interface Rec {
  channels?:number; continuation_of?:number;
  /** A pupil's take (S98): its teacher alone hears it; pupil_take is its head. */
  pupil?: boolean; pupil_take?: PupilHead;
  id: number; name: string; day: string; part: string; event?: number; event_kind?: string;
  /** The home night (S96): the evening whose page shows it, also a losse opname added to an afspraak. */
  night?: number; setlist?: number; own_setlist?: number; setlist_name?: string;
  uploader: number; uploaded_by: string; ext: string; type: string; size: number; received: number; state: State; duration: number;
  chapters: RChapter[]; skips: Span[]; peaks?: number[]; rev: number; created_at: number; updated_at: number; short?: Short | null;
  visibility: 'private' | 'band'; helpers: number[]; unread?: boolean; shared_at?: number;
  probed?: boolean; proxy?: string; peak_rate?: number; meta?: { format?: string; codec?: string; rate?: number; channels?: number; bitrate?: number }; jobs?: Job[];
  // Takes and keepers: a take is a published chapter of another recording (which it never names);
  // published/disk come with one opened recording: its chapters' takes and what deleting it frees.
  sample?: boolean; take?: boolean; kept?: boolean; archived?: boolean; published?: ChapterPub[]; disk?: number; has_takes?: boolean; processed?: boolean;
  // for the editor's links: the visible takes of a source, a take's source (its uploader only)
  editions?: { id: number; name: string }[]; source?: { id: number; name: string } | null;
  comments?: number; // in the list: the remarks this member may read on it (G25 B3)
  gain?: number; norm?: boolean; peak_ref?: number | null; // levels (the editor's Niveau)
  // a take's publish batch ("sessie"), my favourite, the band's reference for its song, edited only by its uploader and helpers
  batch?: number; faved?: boolean; reference?: boolean; read_only?: boolean;
  aanhang?: boolean; // a take shared with entourage (tiers: the only recordings aanhang sees)
  hub?: boolean; // a take the band put in the hub: plein cards may carry it (pleinen)
  band_page?: '' | 'bands' | 'public'; // a published take on the band page (bandpage.ts): signed-in bands, or Openbaar too
  release?: number;
  release_at?: number; // a reservation is visible only to release managers
  // a take's name, derived by the server (takename.go): its song's live title and the chapter's own title as subtitle
  song?: number; song_title?: string; subtitle?: string;
  // what it is (migration 0040, tracks.ts): a session, a home take or a track of song; stems share a group
  kind?: Kind; stem_group?: string; stem_label?: string; own_work?: boolean;
  // where it comes from (K27, migration 0131): a night's kind, studio, idee, thuis, les, referentie; master: chosen for a release
  origin?: Origin; master?: boolean;
  // only in the uploader's /complete answer for a WAV: the recorder's marker presses and its start (local time, no zone)
  file_meta?: { marks?: { t: number; label?: string }[]; start?: string };
}
/** A publish batch: the takes one member published from one night, as the viewer sees them. */
export interface Batch { id: number; uploader: number; uploaded_by: string; text?: string; created_at: number; takes: number[]; unread?: number; night: string }
interface SongRef { chapter?: string; song: number; recording: number; set_by: number; set_by_name: string; set_at: number }
interface Member { id: number; name: string }
interface SongInfo { id: number; title: string; artist: string; key?: string; status?: string }
interface SetInfo { id: number; name: string; date: string; items: { song?: number; break?: boolean }[] }
interface EvInfo { id: number; day: string; part: string; kind: string; start: string; place: string; setlist?: number; setlist_name?: string }
/** opened: the finished upload handed over to the editor once (its page was open, or opened after). */
interface Up { who: string; id: number; file: File; url: string; sent: number; err: string; done: boolean; failed: boolean; opened?: boolean }
interface An { marks?:number[]; frac: number; state: 'run' | 'done' | 'err'; msg: string; replace: boolean; again?: boolean; result?: { chapters: Chapter[]; skips: Span[]; peaks: number[]; duration: number; regions: Region[]; ref: number | null } }

const PEND = 'akkoord.rec.pending';
const ACCEPT = 'audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.oga,.opus,.webm';
const AVOND_SET = new Set<Origin>(['repetitie', 'optreden', 'jam', 'soundcheck']);
/** Toevoegen → Iets anders: every origin but an evening (S54). */
const OTHER_ORIGINS: Origin[] = ['studio', 'idee', 'thuis', 'les', 'referentie'];
const PARTS: Record<string, string> = uiTable(() => ({ middag: uiText('firstday.afternoon'), avond: uiText('firstday.evening') }));
const KIND: Record<string, string> = uiTable(() => ({ repetitie: uiText('uiOpnames.repetitie'), optreden: uiText('firstsub.gig') }));

let list: Rec[] = [], listAt = 0;
// The tour's examples ended (tourmock.ts): read the list from the server again.
addEventListener('akkoord-tour-cleared', () => { listAt = 0 });
// A night was put on an afspraak or taken loose (afspraaklos.ts): the recordings' home nights changed.
addEventListener('akkoord-nights-changed', () => { listAt = 0 });
let cur: Rec | null = null;
let songs: SongInfo[] = [];
let sets: SetInfo[] = [];
let takes: TakeVote[] = [];
let refs: SongRef[] = [];
// The one session page (band leader, 16 Dec 2026):
// the night (header, its whole recording, every take grouped by publisher), with the editor inside it.
let nightCur: Night | null = null; // the night the main pane shows (/opnames/sessie/{night}, or the night of cur)
let nightSection='', nightEvent:Appointment|undefined, nightMatch:SessionGroups|undefined;
let nightRequest=0;
let nightUrl = false; // the URL is the night's (/opnames/sessie/{night}[/bewerken]) rather than the recording's (/opnames/{id})
let groupHi = 0; // the publisher's group (batch id) highlighted on the night page (?groep=, old batch links)
let recOpen = false; // phone: the whole recording expanded (it is one line above the takes until tapped)
const LIB_OFF = 'akkoord.rec.liboff';
let libOff = load(LIB_OFF, false); // the library hidden next to a recording or the editor
let libStale = true; // the library needs the server again (something changed)
let pendRecs: Rec[] = [];
let libFor = ''; // the member the library was drawn for // interrupted uploads of this device (the upload form offers to continue them)
const toasted = new Set<number>(); // batches announced by a toast in this tab
const dayEvents = new Map<string, EvInfo[]>();
let editing = false; // the editor (recstudio.ts) is open for cur
/** Opnames → Liedjes → a song (/opnames/liedje/{id}): its takes panel in the main pane; songSel: the take to point at. */
let songCur = 0, songSel = '';
/** The upload form: the file(s) and what they are (kind '' : still to ask); song and kind come preset from a song's panel. */
interface NewForm { day: string; file: File | null; files?: File[]; manualDay?: boolean; manualEvent?: boolean; event?: number; kind: Kind | ''; song: number; own?: boolean; name?: string; labels?: string[]; origin?: Origin | 'avond' }
let newForm: NewForm | null = null;
let zoom = 1, viewStart = 0;
let idleT = 0; // position shown for a recording the player is not playing
let saveT = 0, dirty = false, peaksDirty = false;
let saving: Promise<unknown> | null = null;
let markFor: { ch: number; t: number } | null = null;
let saveMsg = '';
const proposals = new Map<number, Proposal>(); // the detection's suggestions per recording (this session)
let exportOpen = false;
let sens: Sensitivity = sensitivity(load('akkoord.rec.sens', DEFAULT_SENS));
const ups = new Map<number, Up>();
const analyses = new Map<number, An>();
const fileMarks = new Map<number, { t: number; label?: string }[]>(); // a recorder's markers, until the analysis is applied
const regionsOf = new Map<number, Region[]>();
let lastAn: { id: number; a: Analysis; real: number } | null = null; // the last analysis, to propose again at once
let caps = { ffmpeg: false, max_file: 0 };
let members: Member[] = [];
let helpersOpen = false, moreOpen = false;
const hist = new History();
let lastDoc = ''; // the edit document as last committed (the undo history's "before")
let snapOn = load('akkoord.rec.snap', true);
let shut: Shuttle = { rate: 1, back: 0 };
const jobsOf = new Map<number, Job[]>(); // live job progress per recording

// ---------- small helpers ----------
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const active = () => $('vRec').classList.contains('active');
export function clock(s: number): string {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}
const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) =>
  d ? new Date(d + 'T12:00').toLocaleDateString(locale(), o) : '';
export const fmtBytes = (n: number) => n >= 1 << 30 ? (n / (1 << 30)).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' GB' : Math.max(1, Math.round(n / (1 << 20))) + ' MB';
const isoDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
// Match validDay in the planner API. Native date inputs can emit a change
// for every digit of a year, including intermediate years such as 0002.
const validDay = (day: string) => day.length === 10 && day >= '2000-01-01' && day <= '2100-12-31';
const songTitle = (id?: number) => songs.find(s => s.id === id)?.title ?? '';
/** A chapter's name (takename.ts): its song's live title with its own title as subtitle, else its own title. */
const chName = (c: { title?: string; song?: number; start?: number }, fb = uiText('firstday.untitled')) => takeName(c, id => songTitle(id), fb);
/** A recording's name: a take by its chapter (the server's derived name as fallback), else its own name. */
function nameOf(r: Rec): TakeName {
  if (r.pupil) return { title: r.pupil_take?.label || uiText('lbinbox.pupil'), subtitle: '' }; // the name the teacher knows the pupil by
  if (!r.take || !r.chapters[0]) return { title: recTitle(r), subtitle: '' };
  const c = r.chapters[0], st = songTitle(c.song) || (c.song && c.song === r.song ? r.song_title ?? '' : '');
  return takeName(c, () => st, r.name || recTitle(r));
}
/** The context pills of a recording (takepills.ts); its song's title comes live from the band's songs. */
const pillsOf = (r: Rec, omit: PillKind[] = []) => {
  const song = r.take ? r.chapters[0]?.song : undefined;
  return takePills({ ...r, song, song_title: song ? songTitle(song) || r.song_title : undefined, reference: r.reference || refs.some(x => x.recording === r.id) }, omit);
};
/** A song's key facts for a mapped take (never its text). */
const factsOf = (id?: number) => { const s = id ? songs.find(x => x.id === id) : undefined; return s ? songFacts(s) : '' };
const audioUrl = (id: number) => bp(`/api/recordings/${id}/audio`);
const mine = () => !!cur && P.playing()?.id === cur.id;
const now = () => mine() ? P.pos() : idleT;
const dur = () => cur ? (cur.duration || (mine() ? P.duration() : 0)) : 0;
const pend = (): { id: number; name: string; size: number; modified: number }[] => load(PEND + '.' + owner(), []);
const setPend = (p: ReturnType<typeof pend>) => store(PEND + '.' + owner(), p);
export const recTitle = (r: { name: string; day: string }) => r.name || `${uiText('firstcard.recording')} ${fmtDay(r.day, { day: 'numeric', month: 'short' })}`;
const shortOf = (r: Rec) => r.short && r.short.state !== 'uploading' ? { id: r.short.id, duration: r.short.duration, cuts: r.short.cuts ?? [], baked: !!r.short.probed } : null;
// While editing, the whole recording plays (the condensed version is what you are changing).
// The player names chapters as the band does (takename.ts); the pills ride along for the mini player.
const toP = (r: Rec): P.PRec => ({ id: r.id, rev: r.rev, name: takeLine(nameOf(r)), pills: r.take || r.visibility === 'band' ? pillsOf(r, ['kept', 'faved', 'uploader']) : '',
  day: r.day, duration: r.duration, chapters: r.chapters.map((c, i) => ({ ...c, title: takeLine(chName(c, `${uiText('uiLiedjes.nummer')} ${i + 1}`)) })), skips: r.skips, short: editing && r === cur ? null : shortOf(r), proxy: !!r.proxy,
  gain: r.gain ?? 0, recNorm: r.norm !== false, normDb: recNormDb(r),
  uploadedBy: r.uploaded_by, band: r.visibility === 'band', take: !!r.take, song: r.song, part: r.part, event: r.event, peaks: r.peaks });
const normCache = new Map<string, number>();
/**
 * The browser's normalising gain (dB) for the original file: from the peaks
 * at their measured level (peak_ref), or, for recordings analysed before that
 * was measured, the old estimate from the peaks' shape.
 */
function recNormDb(r: Rec): number {
  if (!r.peaks?.length) return 0;
  const k = `${r.id}|${r.peaks.length}|${r.peaks[0]}|${r.peaks[r.peaks.length - 1]}|${r.peak_ref}`;
  let v = normCache.get(k);
  if (v === undefined) {
    v = r.peak_ref != null ? L.normDb(L.stats(L.amplitudes(r.peaks, r.peak_ref))) : Math.round(L.gainToDb(normGain(r.peaks)) * 10) / 10;
    normCache.set(k, v);
  }
  return v;
}
/** dBFS of the loudest point of an analysis (the overview peaks are scaled to it). */
function refOf(a: Pick<Analysis, 'min' | 'max'>): number | null {
  let top = 0;
  for (let i = 0; i < a.min.length; i++) top = Math.max(top, -a.min[i], a.max[i]);
  return top > 1e-6 ? Math.max(-120, Math.min(0, Math.round(L.gainToDb(top) * 100) / 100)) : null;
}
const isMine = (r: Rec) => r.uploader === app.me?.id;
const memberName = (id: number) => members.find(m => m.id === id)?.name ?? 'iemand';
const playable = (r: Rec) => r.state !== 'uploading' || ups.has(r.id);
/** Make the open recording the player's (paused where it was shown). */
function ensure(): boolean {
  if (!cur || !playable(cur)) return false;
  if (!mine()) { const t = idleT; P.loadRec(toP(cur), ups.get(cur.id)?.url ?? ''); if (t) P.seek(t) }
  return true;
}
// Share a deliberate chapter or waveform cue, never playback ticks.
// A remote cue marks the chapter and leaves an active player alone.
let selectedTime:number|undefined;
export function recordingPoint(id?:number){
  if(cur?.visibility==='band' && !editing && cur.id===id)return selectedTime;
}
// A cue tapped while the open recording is read again (the page still
// shows the previous read's controls) waits for that read: the old copy can
// be private or about to be replaced, so the band would never see it. That
// holds from the moment the page is entered, while its lists load before the
// read starts (M74: a tap in that gap was dropped on the private copy).
let curLoad=0, heldCue=false, entering=0;
function selectedAt(t:number){
  if(curLoad||entering){heldCue=true;return}
  if(!cur||editing||cur.visibility!=='band'||!Number.isFinite(t)||!cur.duration)return;
  selectedTime=Math.min(cur.duration,Math.max(0,Math.round(t*10)/10));
  emit('destination');
}
let sharedCue:{id:number;t:number}|undefined;
export function clearRecordingPoint(){
  sharedCue=undefined;
  const cue=document.getElementById('rSamen');
  if(cue)cue.hidden=true;
  document.querySelectorAll('#rChaps .band-cue').forEach(el=>el.classList.remove('band-cue'));
}
export function showRecordingPoint(id:number,t:number){
  if(cur?.id!==id||!active()||editing||cur.visibility!=='band')return;
  sharedCue={id,t};
  if(!mine()){idleT=t;tickUI()}
  paintRecordingPoint(true);
}
// Comment, status and analysis updates can rebuild the player markup.
function paintRecordingPoint(scroll=false){
  if(!sharedCue || sharedCue.id!==cur?.id || cur.visibility!=='band' || editing)return;
  const {t}=sharedCue;
  const cue=document.getElementById('rSamen');
  if(cue){cue.hidden=t<=0;cue.textContent='Samen · '+clock(t)}
  const i=chapterAt(t,cur.chapters);
  for(const row of document.querySelectorAll<HTMLElement>('#rChaps > li[data-i]')){
    const current=Number(row.dataset.i)===i;
    row.classList.toggle('band-cue',current);
    if(scroll&&current)row.scrollIntoView({block:'nearest'});
  }
}
function seek(t: number) { if (!ensure()) return; P.seek(t); tickUI() }
function toggle() { if (ensure()) P.toggle() }

// ---------- data ----------
async function refresh() {
  if (!app.me) { list = []; return }
  // The library pages itself (reclib.ts); the whole list is only loaded for the planner and the song panel (listCached).
  // Songs and setlists are the players' (rule 1): aanhang get take names from the takes themselves.
  const [s, l, k, c, m, x] = await Promise.all([full() ? api<SongInfo[]>('GET', '/api/songs') : null, full() ? api<SetInfo[]>('GET', '/api/setlists') : null,
    api<TakeVote[]>('GET', '/api/recordings/takes'), api<typeof caps>('GET', '/api/recordings/caps'), api<Member[]>('GET', '/api/members'),
    api<SongRef[]>('GET', '/api/recordings/refs'), loadRecorder(), loadJudge()]);
  if (x.ok) refs = x.j;
  void refreshRecBadge();
  if (s?.ok) songs = [...s.j].sort((a, b) => a.title.localeCompare(b.title, 'nl'));
  if (l?.ok) sets = l.j;
  if (k.ok) takes = k.j;
  if (c.ok) caps = c.j;
  if (m.ok) members = m.j;
}

// ---------- unread: the rail badge ----------
function setRecBadge(n: number) {
  const b = document.getElementById('recBadge');
  if (b) { b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n) }
}
async function refreshRecBadge() {
  if (!app.me || app.me.tier === 'geen' || app.me.tier === 'wacht') { setRecBadge(0); return } // geen: in no band; wacht: not in yet
  const r = await api<{ count: number }>('GET', '/api/recordings/unread', undefined, true);
  if (r.ok) setRecBadge(r.j.count);
}
/** Opening a recording shared with you clears its unread marker. */
function markSeen(r: Rec) {
  const l = list.find(x => x.id === r.id), row = libraryRows().find(x => x.id === r.id);
  // Unread is known from the library row; opened by a link, the rail badge says something is new.
  const badge = !document.getElementById('recBadge')?.hidden && !isMine(r);
  if (!(r.unread || l?.unread || row?.unread || badge)) return;
  r.unread = false; if (l) l.unread = false;
  patchRow(r.id, { unread: false });
  api('POST', `/api/recordings/${r.id}/seen`, undefined, true).then(() => refreshRecBadge());
}

// ---------- undo / redo of the edit document ----------
const docOf = (r: Rec) => JSON.stringify({ chapters: r.chapters, skips: r.skips, gain: r.gain ?? 0, norm: r.norm !== false });
/** The open recording's document came from elsewhere (opened, reloaded): a fresh history. */
function resetHistory() { hist.reset(); lastDoc = cur ? docOf(cur) : '' }
/** Record an edit (call after changing chapters/skips); typing with the same key is one step. */
function commit(key = '') {
  if (!cur) return;
  const now = docOf(cur);
  if (now !== lastDoc) { hist.record(lastDoc, key); lastDoc = now }
}
function undoRedo(redo: boolean) {
  if (!cur || !editing) return;
  commit();
  const s = redo ? hist.redo(lastDoc) : hist.undo(lastDoc);
  if (s === null) { toast(redo ? uiText('uiOpnames.nietsOmOpnieuwTeDoen') : uiText('uiOpnames.nietsOmOngedaanTeMaken')); return }
  const d = JSON.parse(s) as { chapters: RChapter[]; skips: Span[]; gain: number; norm: boolean };
  cur.chapters = d.chapters; cur.skips = d.skips; cur.gain = d.gain; cur.norm = d.norm; lastDoc = s;
  queueSave(true); redraw();
}
async function listCached(): Promise<Rec[]> {
  if (Date.now() - listAt > 20000 && app.me) {
    // The band's songs and references come along: takes are named by their song and carry pills (takename.ts, takepills.ts).
    const [r, s, x] = await Promise.all([api<Rec[]>('GET', '/api/recordings'), songs.length || !full() ? null : api<SongInfo[]>('GET', '/api/songs', undefined, true), api<SongRef[]>('GET', '/api/recordings/refs', undefined, true)]);
    if (r.ok) { list = r.j; listAt = Date.now() }
    if (s?.ok) songs = [...s.j].sort((a, b) => a.title.localeCompare(b.title, 'nl'));
    if (x.ok) refs = x.j;
  }
  return list;
}
async function eventsOn(day: string): Promise<EvInfo[]> {
  if (!validDay(day)) return [];
  if (!dayEvents.has(day)) {
    const r = await api<{ events: EvInfo[] }>('GET', `/api/planner?from=${day}&to=${day}`);
    dayEvents.set(day, r.ok ? r.j.events : []);
  }
  return dayEvents.get(day)!;
}
function mediaDuration(url: string): Promise<number> {
  return new Promise(res => {
    const a = document.createElement('audio'), t = setTimeout(() => res(0), 20000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => { clearTimeout(t); res(Number.isFinite(a.duration) ? a.duration : 0); a.removeAttribute('src'); a.load() };
    a.onerror = () => { clearTimeout(t); res(0) };
    a.src = url;
  });
}

// ---------- saving ----------
function bodyOf(r: Rec, withPeaks: boolean) {
  return {
    name: r.name, day: r.day, part: r.part, event: r.event ?? 0, setlist: r.own_setlist ?? 0, state: r.state === 'uploading' ? 'draft' : r.state,
    duration: r.duration, chapters: r.chapters, skips: r.skips, rev: r.rev, ...(withPeaks && r.peaks ? { peaks: r.peaks } : {}),
    gain: r.gain ?? 0, norm: r.norm !== false, ...(r.peak_ref != null ? { peak_ref: r.peak_ref } : {}),
  };
}
// No stale base is retried implicitly. Escape always cancels.
function reviewSource(c: Rec, other?: Rec): Promise<string> {
  const { dialog: d, show: showForm } = formDialog('ask');
  d.className = 'rec-decision'; d.setAttribute('aria-labelledby', 'recDecision');
  const differences = (left: Rec, right: Rec) => {
    const names = new Set<string>();
    const length = Math.max(left.chapters.length, right.chapters.length);
    for (let i=0; i<length; i++) {
      const a=left.chapters[i], b=right.chapters[i];
      if (JSON.stringify(a)===JSON.stringify(b)) continue;
      const label = (ch?: RChapter) => ch ? (ch.title || uiText('uiLiedjes.zonderNaam'))+' ('+clock(ch.start)+'–'+clock(ch.end)+')' : uiText('uiOpnames.ontbreekt');
      names.add('Hoofdstuk '+(i+1)+' · '+label(a)+' / '+label(b));
    }
    if (JSON.stringify(left.skips)!==JSON.stringify(right.skips)) names.add('Overgeslagen stukken');
    if (left.gain!==right.gain || left.norm!==right.norm) names.add('Volume of normalisatie');
    if (left.event!==right.event || left.setlist!==right.setlist || left.part!==right.part) names.add(uiText('uiOpnames.afspraakSetlijstOfDagdeel'));
    return names.size ? '<ul>'+[...names].map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul>' : '';
  };
  const summary = (r: Rec) => `${esc(recTitle(r))} · ${esc(r.day)} · ${clock(r.duration)} · ${r.chapters.length} hoofdstukken`;
  d.innerHTML = `<form method="dialog">
    <h2 id="recDecision">${other ? uiText('uiOpnames.tweeVersiesVanDeOpname') : uiText('uiOpnames.heleBronDelen')}</h2>
    <p>${other ? `${uiText('uiOpnames.jouwBewerking')} ` : ''}${summary(c)}</p>
    ${other ? `<p>${uiText('uiOpnames.nieuwsteVersie')} ${summary(other)}</p>${differences(c, other)}
      <p>${uiText('uiOpnames.opnieuwOpslaanVervangtDeAndere')}</p>
      <button type="button" data-export>${uiText('uiOpnames.bewerkingenDownloaden')}</button>` :
      `<p>${uiText('uiOpnames.iedereenIn')} ${esc(app.me?.workspace.name)} ${uiText('uiOpnames.krijgtToegangTotHetVolledige')}</p>
      <p>${uiText('uiOpnames.ookInbegrepen')} ${c.chapters.filter(ch=>ch.omit).length} niet-geselecteerde hoofdstukken en ${c.skips.length} overgeslagen stukken.</p>
      <p>${uiText('uiOpnames.wilJeAlleenDeGekozen')}</p>`}
    <div class="row"><button value="cancel">${uiText('firstsub.cancel')}</button>
    ${other ? `<button value="theirs">${uiText('uiOpnames.nieuwsteVersieLaden')}</button><button value="mine">${uiText('uiOpnames.mijnVersieOpnieuwOpslaan')}</button>` :
    `<button value="share" class="pri">${uiText('uiOpnames.heleBronDelenMetDe')}</button>`}</div></form>`;
  const download = d.querySelector<HTMLButtonElement>('[data-export]');
  if (download) download.onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(bodyOf(c, false), null, 2)], { type: 'application/json' }));
    a.download = `bewerking-${c.id}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  document.body.append(d);
  return new Promise(resolve => {
    d.onclose = () => { d.remove(); resolve(d.returnValue) };
    showForm();
  });
}
let unresolved: Rec | null = null, replaced = 0, refusedLyrics = false;
async function saveRec(r: Rec, withPeaks: boolean, token?:string): Promise<boolean> {
  const res = await api<any>('PUT', `/api/recordings/${r.id}`, bodyOf(r, withPeaks),false,token);
  // A name (or a chapter title, a take's name) with a line of a song (S89): nothing is saved until it changes.
  refusedLyrics = !res.ok && res.status === 400 && !!res.j?.lyrics;
  if (refusedLyrics && r === cur) toast(uiText('uiError.lyricsName'), 7000, 'shake');
  if (res.ok) {
    // An edit made while this snapshot was in flight is waiting for its own
    // save. Advance its base revision without replacing the new input.
    if (r === cur && dirty) {
      r.rev = res.j.rev;
      r.state = res.j.state;
      return true;
    }
    const peaks = r.peaks;
    Object.assign(r, { event: undefined, event_kind: undefined, setlist: undefined, setlist_name: undefined, own_setlist: undefined }, res.j);
    r.peaks = res.j.peaks?.length ? res.j.peaks : peaks;
    const i = list.findIndex(x => x.id === r.id);
    if (i >= 0) list[i] = { ...r, peaks: undefined };
    patchRow(r.id, { name: r.name, day: r.day, part: r.part, duration: r.duration, chapters: r.chapters.length, state: r.state, event_kind: r.event_kind, setlist_name: r.setlist_name });
    P.sync(toP(r));
    return true;
  }
  if (res.status === 409 && res.j?.current && r === cur) {
    const other: Rec = res.j.current;
    const choice = await reviewSource(r, other);
    if (r !== cur) return false;
    if (choice === 'theirs') {
      Object.assign(r, { event: undefined, setlist: undefined, own_setlist: undefined }, other);
      unresolved = null; dirty = false; clearTimeout(saveT);
      replaced++; resetHistory(); redraw();
      return true;
    }
    if (choice === 'mine') {
      r.rev = other.rev; unresolved = null;
      return saveRec(r, withPeaks);
    }
    unresolved = r; dirty = true; clearTimeout(saveT);
    toast(uiText('uiOpnames.jeVersieStaatNogOpen'), 7000);
    studioState();
  }
  return false;
}
function queueSave(fromHistory = false, key = '') {
  if (!fromHistory) commit(key);
  dirty = true; clearTimeout(saveT); saveT = window.setTimeout(save, 700);
  saveMsg = uiText('setlist.pending');
  const s = document.getElementById('rState'); if (s) s.textContent = saveMsg;
  studioState();
}
async function save() {
  if (!cur || cur.state === 'uploading') return;
  if (saving) { dirty = true; clearTimeout(saveT); saveT = window.setTimeout(save, 300); return }
  clearTimeout(saveT);
  const c = cur;
  unresolved = null;
  dirty = false;
  const request = saveRec(c, peaksDirty);
  saving = request;
  const ok = await request;
  saving = null;
  // An edit made meanwhile has its own save queued; another recording is not this one's business.
  if (cur !== c || dirty) { studioState(); return }
  // The server's copy (ids for new chapters, rounding) is the state undo starts from.
  if (ok) { peaksDirty = false; lastDoc = docOf(c) }
  else { dirty = true; if (!refusedLyrics) saveT = window.setTimeout(save, 5000) }
  saveMsg = ok ? uiText('livepub.saved') : refusedLyrics ? uiText('uiError.lyricsName') : uiText('uiOpnames.offlineIkProbeerHetZo');
  const s = document.getElementById('rState'); if (s) s.textContent = saveMsg;
  if (ok && !markFor) drawMain();
  studioState();
}

// ---------- publishing the selection: one take per chapter ----------
const publishing = new Set<number>(); // sources whose takes are being made (server job or this browser)
interface PubRes { state: 'done' | 'queued' | 'browser'; render?: string[]; updated?: number; unchanged?: number; reshared?: number }

/**
 * Review the chapters, save the choice, publish every selected chapter as its
 * own take for the band. pick: chapter ids to tick in the dialog (the editor's
 * selection); otherwise the saved choice. review false: publish the saved
 * choice as it is ("Bijwerken").
 */
async function publishSelection(c: Rec, review = true, pick?: string[]) {
  if (publishing.has(c.id)) return;
  let note: { text?: string; post?: boolean } = {};
  if (saving || analyses.get(c.id)?.state === 'run') { toast(uiText('uiOpnames.wachtTotDeAnalyseEn')); return }
  const version = replaced;
  if (dirty) await save();
  if (version !== replaced || dirty || saving || cur !== c) return;
  if (review) {
    const shown = pick ? { ...c, chapters: c.chapters.map(ch => ({ ...ch, omit: !pick.includes(ch.id ?? '') })) } : c;
    const sel = await reviewEdition(shown, c.published ?? [], clock, ch => chName(ch));
    if (!sel || cur !== c || dirty || saving) return;
    if (c.chapters.some((ch, i) => !!ch.omit !== sel.omit[i])) {
      c.chapters = c.chapters.map((ch, i) => ({ ...ch, omit: sel.omit[i] || undefined }));
      commit();
      const request = saveRec(c, false);
      saving = request;
      const ok = await request;
      saving = null;
      // Someone else saved meanwhile (409): their document won; look again before publishing.
      if (version !== replaced || !ok || c.chapters.some((ch, i) => !!ch.omit !== sel.omit[i])) { toast(uiText('uiOpnames.selectieNietOpgeslagenKijkDe'), 6000); redraw(); return }
      lastDoc = docOf(c); drawMain();
    }
    if (!sel.publish) { toast(uiText('copy.selectionSaved'), 3000, 'nod'); return }
    if (sel.text !== undefined) note = { text: sel.text, post: !!sel.post };
  }
  const res = await api<PubRes>('POST', `/api/recordings/${c.id}/publish`, { rev: c.rev, ...note });
  if (!res.ok) {
    toast(res.status === 409 ? uiText('uiLiedjes.deOpnameIsIntussenGewijzigd') : res.status === 400 ? uiText('uiOpnames.kiesMinstensEenHoofdstukMet') : res.status === 403 ? uiText('uiOpnames.alleenWieDeOpnameUploadde') : uiText('uiLiedjes.publicerenLukteNiet'), 6000);
    return;
  }
  const r = res.j;
  if (r.state === 'queued') {
    publishing.add(c.id); drawMain(); studioChanged();
    toast(tn('copy.renderTakes', r.render!.length), 6000, 'nod');
    return;
  }
  if (r.state === 'browser') { await publishInBrowser(c, r.render!); return }
  await publishedDone(c.id, (r.updated || r.reshared) ? uiText('uiOpnames.bijgewerktVoorDeBand') : uiText('uiOpnames.alGepubliceerdOngewijzigd'));
}

/** No ffmpeg on the server: this browser cuts each chapter and uploads it as its take. */
async function publishInBrowser(c: Rec, ids: string[]) {
  publishing.add(c.id); drawMain(); studioChanged();
  const txt = () => cur === c ? document.getElementById('rAnTxt') : null;
  try {
    for (const [k, id] of ids.entries()) {
      const i = c.chapters.findIndex(ch => ch.id === id);
      if (i < 0) continue;
      await browserTake(c, i, ups.get(c.id)?.file, (f, msg) => { const e = txt(); if (e) e.textContent = `${ids.length > 1 ? `${k + 1}/${ids.length} ` : ''}${msg} ${Math.floor(f * 100)}%` });
    }
    await publishedDone(c.id);
  } catch (e) {
    publishing.delete(c.id);
    toast((e as Error).message || uiText('uiLiedjes.publicerenLukteNiet'), 7000);
    if (cur === c) drawMain();
  } finally { const e = txt(); if (e) e.textContent = '' }
}

/** Knip aanpassen without ffmpeg on the server: this browser cuts the one chapter of the source again (knip.ts). */
async function renderTakeInBrowser(src: number, chapter: string, progress: (f: number, msg: string) => void): Promise<void> {
  const g = await api<Rec>('GET', `/api/recordings/${src}`);
  if (!g.ok) throw new Error(uiText('uiOpnames.deOpnameIsNietMeer'));
  const i = g.j.chapters.findIndex(c => c.id === chapter);
  if (i < 0) throw new Error(uiText('uiOpnames.ditStukStaatNietMeer'));
  await browserTake(g.j, i, ups.get(src)?.file, progress);
  listAt = 0; pubCache.clear(); libChanged();
}
/** The selection of src is published: fetch its chapters' state again. */
async function publishedDone(src: number, msg = uiText('uiOpnames.gepubliceerdElkNummerStaatNu')) {
  publishing.delete(src);
  await refresh();
  if (cur?.id === src) {
    const g = await api<Rec>('GET', `/api/recordings/${src}`);
    if (g.ok && cur?.id === src && !dirty) { cur.published = g.j.published; cur.editions = g.j.editions; cur.disk = g.j.disk; cur.jobs = g.j.jobs; jobsOf.delete(src) }
  }
  libChanged();
  if (cur?.id === src && !dirty && !markFor) { drawMain(); studioChanged() }
  toast(msg, 6000, 'nod');
}

/** Delete a recording (the uploader's upload, or a band recording). */
async function deleteRec(c: Rec) {
  const r = await api('DELETE', `/api/recordings/${c.id}`,undefined,false,captureToken(c.id));
  if (!r.ok && r.status !== 404) { toast(uiText('uiLiedjes.verwijderenLukteNiet')); return }
  await forgetSource(c);
  await openRec(null); toast(uiText('uiOpnames.opnameVerwijderd'));
}

async function forgetSource(c: Rec) {
  const u = ups.get(c.id); if (u) { u.failed = true; URL.revokeObjectURL(u.url); ups.delete(c.id) }
  analyses.delete(c.id);
  await recorderForget(c.id);
  setPend(pend().filter(p => p.id !== c.id));
  list = list.filter(x => x.id !== c.id);
  if (cur?.id === c.id) dirty = false;
  if (P.playing()?.id === c.id) P.closePlayer();
  pubCache.clear(); libChanged();
}

async function processRecording(c: Rec) {
  if (!isMine(c) || publishing.has(c.id) || !await flushRecording()) return;
  const who = owner(), request = nightRequest;
  const current = () => who === owner() && request === nightRequest && cur?.id === c.id && active() && !dirty && !saving;
  if (!current()) return;
  const take = await processSource(c.id, current, fmtBytes);
  if (!take || who !== owner()) return;
  await forgetSource(c);
  if (!current()) return;
  nightCur = null;
  await openRec(take);
  toast(uiText('uiOpnames.heleOpnameVerwerktDeBronIs'), 6000, 'nod');
}

// ---------- upload ----------
type UpMeta = { name: string; day: string; part: string; event: number; setlist: number; kind?: Kind; song?: number; own_work?: boolean; stem_group?: string; stem_label?: string; origin?: Origin };
async function startUpload(file: File, meta: UpMeta, open = true) {
  const r = await api<any>('POST', '/api/recordings', { ...meta, size: file.size, type: file.type });
  if (!r.ok) {
    toast(r.status === 413 ? `${uiText('uiOpnames.ditBestandIsTeGroot2')} ${fmtBytes(r.j?.max ?? 0)}).` : r.status === 507 ? r.j?.quota ? `${uiText('uiOpnames.ditBestandPastNietMeer')}${fmtBytes(r.j.used)} ${uiText('uiAgenda.van')} ${fmtBytes(r.j.quota)} gebruikt).` : uiText('uiOpnames.erIsNietGenoegRuimte') : uiText('firstbook.addFailed'), 7000, 'shake');
    return;
  }
  const rec: Rec = r.j;
  setClock(rec.id, file.lastModified, 'file_end'); // a recorder writes the file until the end: photos land on the waveform from there
  list.unshift(rec); listAt = Date.now(); libChanged();
  setPend([...pend().filter(p => p.id !== rec.id), { id: rec.id, name: file.name, size: file.size, modified: file.lastModified }]);
  newForm = null;
  begin(rec, file);
  if (open) await openRec(rec.id);
}

function begin(rec: Rec, file: File) {
  const u: Up = { who: owner(), id: rec.id, file, url: URL.createObjectURL(file), sent: rec.received, err: '', done: false, failed: false };
  ups.set(rec.id, u);
  pump(u);
  analyse(rec.id, fileBytes(file), u.url, false);
}

async function pump(u: Up) {
  let wait = 2000, stuck = 0;
  while (!u.failed && u.who === owner() && u.sent < u.file.size) {
    const from = u.sent, end = Math.min(u.file.size, from + CHUNK);
    let res: Response | null = null, j: any = null;
    try {
      res = await fetch(`/api/recordings/${u.id}/chunk?offset=${from}`, {
        method: 'PUT', credentials: 'same-origin', body: u.file.slice(from, end),
        headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': u.who, 'Content-Type': 'application/octet-stream' },
      });
      j = await res.json().catch(() => null);
    } catch { res = null }
    if (u.failed || u.who !== owner()) return; // thrown away meanwhile
    if (res && typeof j?.received === 'number' && (res.ok || res.status === 409 || res.status === 413)) {
      if (res.status === 409 && j.error === 'complete') { u.sent = u.file.size; break }
      stuck = j.received > from ? 0 : stuck + 1;
      if (stuck > 3) { fail(u, uiText('uiOpnames.deServerNeemtHetBestand')); return }
      u.sent = j.received; u.err = ''; wait = 2000;
      upProgress(u);
      continue;
    }
    if (res?.status === 422) { fail(u, uiText('uiOpnames.bestandVerschiltVanDeOpgeslagen')); return }
    if (res && res.status === 415) { fail(u, uiText('uiOpnames.ditIsGeenGeluidsbestandDat'), true); return }
    if (res && res.status === 507) { fail(u, uiText('uiOpnames.erIsNietGenoegRuimte')); return }
    if (res && (res.status === 404 || res.status === 403 || res.status === 401)) { fail(u, uiText('uiOpnames.dezeUploadBestaatNietMeer'), true); return }
    u.err = uiText('uiOpnames.geenVerbindingIkProbeerHet'); upProgress(u);
    await sleep(wait); wait = Math.min(30000, wait * 2);
  }
  for (let wait2 = 2000; ; wait2 = Math.min(30000, wait2 * 2)) {
    if (u.failed || u.who !== owner()) return;
    const r = await api<Rec>('POST', `/api/recordings/${u.id}/complete`, undefined, true);
    if (u.failed || u.who !== owner()) return;
    if (r.ok) {
      u.done = true; u.err = '';
      setPend(pend().filter(p => p.id !== u.id));
      fromRecorder(u.id, r.j.file_meta); delete r.j.file_meta; // used once, never kept with the recording
      const i = list.findIndex(x => x.id === u.id);
      if (i >= 0) list[i] = r.j;
      if (cur?.id === u.id) cur = { ...r.j, peaks: cur.peaks };
      await applyAnalysis(u.id);
      libChanged();
      const loose = isLoose(r.j);
      if (cur?.id === u.id && active() && !loose) { u.opened = true; enterEditor() } // after an upload: straight into the editor (a session)
      else if (cur?.id === u.id) drawMain();
      toast(loose ? `${recordingKind(r.j)} ${uiText('uiOpnames.geuploadAlleenJijHoortHem')}` : uiText('uiOpnames.opnameGeuploadAlleenJijZiet'), 6000, 'nod');
      return;
    }
    if (r.status === 404 || r.status === 403) { fail(u, uiText('uiOpnames.dezeUploadBestaatNietMeer'), true); return }
    u.err = uiText('uiOpnames.afrondenLukteNogNietIk'); upProgress(u);
    await sleep(wait2);
  }
}
/**
 * What a field recorder wrote in the file (the server reads it on /complete):
 * its MARK presses become markers through the same path as the browser
 * recorder's, and its own start replaces the file time as the clock.
 */
function fromRecorder(id: number, fm: Rec['file_meta']) {
  if (fm?.marks?.length) fileMarks.set(id, fm.marks);
  const start = fm?.start ? new Date(fm.start).getTime() : NaN; // no zone: the uploader's own
  if (start > 0) setClock(id, start, 'start');
}
function fail(u: Up, msg: string, discard = false) {
  u.err = msg; u.failed = true;
  if (discard) {
    setPend(pend().filter(p => p.id !== u.id));
    list = list.filter(r => r.id !== u.id);
    if (cur?.id === u.id) cur = null;
    toast(msg, 8000, 'shake');
    libChanged(); drawMain();
    return;
  }
  upProgress(u);
}
function upProgress(u: Up) {
  const pct = Math.floor((u.sent / u.file.size) * 100);
  const bar = document.getElementById('rUpBar'), txt = document.getElementById('rUpTxt');
  if (bar && cur?.id === u.id) { bar.style.width = pct + '%'; txt!.textContent = u.err || `${uiText('copy.uploading')} ${pct}% (${fmtBytes(u.sent)} ${uiText('uiAgenda.van')} ${fmtBytes(u.file.size)})` }
  const li = document.querySelector(`#rList [data-id="${u.id}"] .rbadge`);
  if (li) li.textContent = u.failed ? uiText('uiLiedjes.mislukt') : `${pct}%`;
}

// ---------- analysis ----------
function proposal(a: Analysis, real: number) {
  const labels = classify(a, sens), d = real || a.duration, k = real ? real / a.duration : 1;
  const p = propose(labels, a.duration, proposeOpts(sens));
  return { chapters: rescale(p.chapters, k, d), skips: rescale(p.skips, k, d), duration: Math.round(d * 1000) / 1000, regions: rescale(toRegions(labels), k, d) };
}
/**
 * A proposal made on the analysed length, moved onto the length the server
 * settled on (decoders differ by their priming and padding): what reached the
 * analysed end reaches the true end, so trailing silence stays one skip.
 */
function onDuration<D extends { chapters: Chapter[]; skips: Span[] }>(p: D, from: number, to: number): D {
  if (!to || Math.abs(to - from) < 1e-3) return p;
  const d = reanchor(p, from, to) ?? p;
  return { ...p, ...(closeEdges(d, to) ?? d) };
}
/** Whether the stored overview is quiet over span (no overview bin lies wholly inside it: assume so). */
function quietIn(r: Rec) {
  const pk = r.peaks ?? [], n = pk.length / 2, d = r.duration;
  let top = 1;
  for (const v of pk) top = Math.max(top, Math.abs(v));
  return (s: Span) => {
    if (!n || !d) return true;
    let lo = Math.ceil(s.start / d * n), hi = Math.floor(s.end / d * n), m = 0;
    for (let i = lo; i < hi; i++) m = Math.max(m, Math.abs(pk[2 * i]), Math.abs(pk[2 * i + 1]));
    return m <= top * 0.1;
  };
}
/**
 * Older analyses left a played sliver at the ends: silence after the last song
 * shorter than the shortest skip, or the tail a longer server-measured duration
 * uncovered. Skip it (only skips change, never chapters) and save, once, as an
 * edit by whoever may edit it.
 */
function repairEdges() {
  const r = cur;
  if (!r || r.read_only || r.take || r.state === 'uploading' || !r.duration || analyses.get(r.id)?.state === 'run') return;
  const d = closeEdges(r as unknown as TDoc, r.duration, quietIn(r));
  if (!d) return;
  r.skips = d.skips;
  queueSave();
}
async function analyse(id: number, src: ByteSource, mediaUrl: string, replace: boolean, known = 0, again = false) {
  const a: An = { frac: 0, state: 'run', msg: '', replace, again };
  analyses.set(id, a);
  anProgress(id);
  try {
    setEstimate(known);
    let [real, res] = await Promise.all([(known ? Promise.resolve(known) : mediaDuration(mediaUrl)).then(d => { setEstimate(d); return d }), analyzeBytes(src, f => { a.frac = f; anProgress(id) }, () => false, mediaUrl)]);
    // Decoding tells the exact length; a browser guesses it for some formats (ADTS, MP3 without a header).
    if (res.length && (!real || Math.abs(real - res.length) > Math.max(0.1, res.length * 0.002))) real = res.length;
    lastAn = { id, a: res.analysis, real };
    a.result = { ...proposal(res.analysis, real), peaks: toPeaks(res.analysis, 4000), ref: refOf(res.analysis) };
    a.state = 'done';
    if (res.note) a.msg = res.note;
  } catch (e) {
    a.state = 'err';
    a.msg = (e as Error).message === 'too large'
      ? uiText('uiOpnames.ditBestandIsTeGroot3')
      : uiText('uiOpnames.dezeBrowserKanDitBestand');
    const d = known || await mediaDuration(mediaUrl);
    if (d) a.result = { chapters: [], skips: [], peaks: [], duration: d, regions: [], ref: null };
  }
  anProgress(id);
  await applyAnalysis(id);
}
function anProgress(id: number) {
  const a = analyses.get(id), el = document.getElementById('rAnTxt'), bar = document.getElementById('rAnBar');
  if (a && cur?.id === id && a.state === 'run') studioHint(anText(id));
  if (!a || !el || cur?.id !== id) return;
  el.textContent = a.state === 'run' ? uiText('copy.analysing', {progress: Math.floor(a.frac * 100)}) : a.state === 'done' ? uiText('uiOpnames.analyseKlaar') : a.msg;
  if (bar) bar.style.width = Math.floor((a.state === 'run' ? a.frac : 1) * 100) + '%';
}
function anText(id: number): string { const a = analyses.get(id); return a?.state === 'run' ? uiText('copy.analysing', {progress: Math.floor(a.frac * 100)}) : '' }
/** Put the analysis into the recording, once both it and the upload are done. */
async function applyAnalysis(id: number, capture?: Rec) {
  const a = analyses.get(id);
  if (!a || a.state === 'run' || !a.result) return;
  // The completion callback owns the handoff while this tab is uploading.
  // Never start a second, detached save while /complete is in flight.
  const upload = ups.get(id);
  if (upload && !upload.done) return;
  let r = capture ?? (cur?.id === id ? cur : null);
  if (!r) {
    const g = await api<Rec>('GET', `/api/recordings/${id}`);
    if (!g.ok || analyses.get(id) !== a) return;
    r = cur?.id === id ? cur : g.j;
  }
  if (r.state === 'uploading') return; // the upload's completion calls again
  analyses.delete(id);
  const res = a.result;
  regionsOf.set(id, res.regions);
  // Once the server measured the duration it stands: the proposal moves onto it.
  if (r.probed && r.duration) Object.assign(res, onDuration(res, res.duration, r.duration), { duration: r.duration });
  // A loose recording is one piece (a home take, a track): one chapter over all of it, on its song for a home take.
  const loose = isLoose(r);
  if (loose) { res.chapters = res.duration ? [{ start: 0, end: res.duration, title: '', ...(r.kind === 'home' && r.song ? { song: r.song } : {}) } as Chapter] : []; res.skips = [] }
  r.duration = res.duration;
  if (res.peaks.length) { r.peaks = res.peaks; r.peak_ref = res.ref }
  const marks = a.marks?.length ? a.marks.map(t => ({ t, label: '' })) : fileMarks.get(id) ?? [];
  fileMarks.delete(id);
  if(marks.length && res.duration){
    // A check made during silence must remain reachable too. Make that
    // gap a chapter only if a musician explicitly flagged a point in it.
    for(const [i,{t,label}] of marks.entries()){
      const at=Math.min(t,res.duration);
      let atIndex=res.chapters.findIndex(c=>c.start<=at&&at<=c.end);
      if(atIndex<0){
        atIndex=res.chapters.filter(c=>c.end<at).length;
        const start=res.chapters[atIndex-1]?.end??0, end=res.chapters[atIndex]?.start??res.duration;
        res.chapters.splice(atIndex,0,{start,end,title:''});
        res.skips=res.skips.filter(x=>x.end<=start||x.start>=end);
      }
      res.chapters[atIndex]=addMark(res.chapters[atIndex],at,label||'Markering '+(i+1));
    }
  }
  // Opnieuw voorstellen only ever suggests (repropose): an editor who kept everything meanwhile (no chapters, no
  // skips) has decided, and a late analysis must not put the proposal in by itself.
  const fresh = a.replace || (!a.again && !r.chapters.length && !r.skips.length);
  if (fresh) { r.chapters = res.chapters; r.skips = res.skips }
  else if (a.state !== 'err') proposals.set(id, { chapters: res.chapters, skips: res.skips }); // the editor offers it as suggestions
  const n = res.chapters.length;
  if (a.state === 'err') toast(a.msg, 8000, 'shake');
  else if (fresh && loose) { /* the upload's toast says it */ }
  else if (fresh) toast((n ? tn('uiOpnames.nummersGevondenControleer', n) : uiText('uiOpnames.geenNummersGevondenZetDe')) + (a.msg ? ' ' + a.msg : ''), 7000, n ? 'nod' : undefined);
  else toast(tn('uiOpnames.inschattingKlaarNummers', n), 5000, 'nod');
  if (cur === r) { peaksDirty = true; if (fresh) commit(); await save(); studioHint(''); studioChanged() }
  else return saveRec(r, true, capture && captureToken(id));
}
/**
 * A new proposal with the current sensitivity: at once from this session's
 * analysis, else by analysing the server copy again. Nothing changes until
 * the editor accepts suggestions from it.
 */
function repropose() {
  if (!cur) return;
  const c = cur;
  if (lastAn?.id === c.id) {
    const p0 = proposal(lastAn.a, lastAn.real || c.duration), p = onDuration(p0, p0.duration, c.duration);
    regionsOf.set(c.id, p.regions);
    proposals.set(c.id, { chapters: p.chapters, skips: p.skips });
    toast(tn('copy.proposedSongs', p.chapters.length), 3000, 'nod');
    studioChanged();
    return;
  }
  if (analyses.get(c.id)?.state === 'run') return;
  const u = ups.get(c.id);
  analyse(c.id, u ? fileBytes(u.file) : urlBytes(audioUrl(c.id), c.size), u ? u.url : audioUrl(c.id), false, c.duration, true);
  studioChanged();
}

// ---------- the library (reclib.ts) ----------
/** Voorbeeld: a sample recording (Liedjes, Voorbeeldliedjes), removed with the sample songs. */
let SAMPLE_BADGE: string;
localizeLabel(() => { SAMPLE_BADGE = `<span class="rbadge smpb" data-tip="${uiAttribute('uiOpnames.voorbeeldGemaaktBijDeVoorbeeldliedjes2')}">${uiText('uiLiedjes.voorbeeld')}</span>` });
function badge(r: Pick<Rec, 'id' | 'state' | 'unread' | 'kept' | 'take' | 'visibility' | 'uploaded_by' | 'helpers' | 'received' | 'size'> & { sample?: boolean; work?: string }): string {
  if (r.sample) return SAMPLE_BADGE + (r.unread ? `<span class="rbadge new">${uiText('uiLiedjes.nieuw2')}</span>` : '');
  if (r.state === 'uploading') { const u = ups.get(r.id); return `<span class="rbadge">${u ? (u.failed ? uiText('uiLiedjes.mislukt') : Math.floor((u.sent / u.file.size) * 100) + '%') : recorderBusy(r.id) ? uiText('firstday.record') : 'Onderbroken'}</span>` }
  const work = r.work === 'busy' ? `<span class="rbadge" data-work="busy" data-tip="${uiAttribute('uiOpnames.deServerMaaktNogDe')}">${uiText('uiOpnames.verwerken')}</span>`
    : r.work === 'failed' ? `<span class="rbadge warn" data-work="failed" data-tip="${uiAttribute('uiOpnames.eenStapVanDeVerwerking')}">${uiText('uiLiedjes.mislukt')}</span>` : '';
  return work + (r.unread ? `<span class="rbadge new">${uiText('uiLiedjes.nieuw2')}</span>` : '') + (r.visibility === 'private' ? `<span class="rbadge own" data-tip="${r.take ? uiText('uiOpnames.uitDeBandGehaaldAlleen') : isMine(r as Rec) ? uiText('uiOpnames.jeEigenBronAlleenJij') : `${uiText('uiOpnames.eigenRondeVan')} ${esc(r.uploaded_by)}${uiText('uiOpnames.jijKijktMee')}`}${r.helpers.length ? esc(uiText('round.with', { names: r.helpers.map(memberName).join(', ') })) : ''}">${r.take ? uiText('uiLiedjes.uitDeBand2') : uiText('uiOpnames.eigenRonde')}</span>` : r.state === 'draft' && !r.take ? `<span class="rbadge">${uiText('uiOpnames.concept')}</span>` : '');
}
/** "3 nummers" for a session; nothing for a take (it is one song). */
const nrsLabel = (r: Rec) => r.take || !r.chapters.length ? '' : tn('uiOpnames.aantalNummers', r.chapters.length);
/** A take's song (its one chapter's). */
const takeSong = (r: Rec) => r.chapters[0]?.song ?? 0;
/** What a sessie was, from its first take: "di 3 jun 2025 · avond · Optreden · Melkweg". */
function batchLabel(r?: Pick<Rec, 'day' | 'part' | 'event_kind' | 'setlist_name'>) {
  return r ? [fmtDay(r.day), PARTS[r.part]?.toLowerCase(), r.event_kind ? KIND[r.event_kind] ?? r.event_kind : '', r.setlist_name ?? ''].filter(Boolean).join(' · ') : uiText('uiOpnames.avond');
}
/** The highlight follows the open recording or sessie (the rows stay). */
function drawList() { bulletin(); markLibrary() }
/** Something in the library changed: fetch it again (now when it is on screen, else when it is shown). */
let libT = 0;
function libChanged() {
  libStale = true; listAt = 0; libraryOverviewStale();
  clearTimeout(libT);
  if (active()) libT = window.setTimeout(() => { libStale = false; void reloadLibrary(true) }, 300);
}
// ---------- Opnames → Liedjes (recsongs.ts): the data: Hele opnames, Jams en losse stukken, the songs ----------
/** Keep page rows separate from listCached: a page never stands for the entire band. */
let overviewRows: Rec[] = [];
async function overview(req: OverviewRequest): Promise<Overview | null> {
  let l: Rec[], counts: Overview['counts'], failures: number[] = [];
  if (full()) {
    const { text, year, month } = parseQuery(req.q);
    const p = new URLSearchParams({ overview: req.scope, limit: String(req.limit), offset: String(req.offset), q: text });
    if (year) p.set('year', String(year));
    if (month) p.set('month', String(month));
    const r = await api<{ records: Rec[]; failed?: number[]; counts: NonNullable<Overview['counts']> }>('GET', '/api/recordings?' + p);
    if (!r.ok) return null;
    l = r.j.records; counts = r.j.counts; failures = r.j.failed ?? [];
  } else l = await listCached(); // Aanhang sees a separate shared list.
  if (!req.current()) return null;
  overviewRows = l;
  const by = new Map<number, OvTake[]>(), loose: OvLoose[] = [], wholes: OvWhole[] = [];
  const me = app.me?.id ?? 0;
  for (const r of l) {
    if (r.state === 'uploading' || r.archived && !r.reference && !r.kept) continue;
    const origin = originOf(r);
    // An evening's whole recording (J69): the source of its takes, to cut it or fix a cut. Its uploader and helpers edit it.
    if (!r.take && !isLoose(r) && !r.song && full()) {
      const edit = isMine(r) || (r.helpers ?? []).includes(me);
      const failed = edit && failures.includes(r.id);
      wholes.push({ id: r.id, night: nightOf(r), failed, sample: r.sample, name: r.name, day: r.day, by: r.uploaded_by, duration: r.duration, pieces: r.chapters?.length ?? 0,
        edit, mine: isMine(r), event: r.event || undefined, shared: r.visibility === 'band', unread: r.unread });
      continue;
    }
    const song = r.take ? takeSong(r) : isLoose(r) && origin ? r.song ?? 0 : 0;
    if (!r.take && !(isLoose(r) && origin)) continue; // a night's own recording: its takes are what the band hears
    if (!song) {
      if (r.kind !== 'original') loose.push({ id: r.id, name: r.take ? nameOf(r).title : r.name, day: r.day, by: r.uploaded_by, duration: r.duration, origin, take: !!r.take, mine: isMine(r), unread: r.unread, event: r.take && r.event && full() ? r.event : undefined });
      continue;
    }
    const c = r.chapters[0];
    const t = judged(r.id, c?.id);
    const ref = refs.some(x => x.song === song && x.recording === r.id && (!x.chapter || x.chapter === c?.id));
    by.set(song, [...(by.get(song) ?? []), { key: `${r.id}:${c?.id ?? ''}`, id: r.id, chapter: c?.id ?? '', day: r.day, origin, by: r.uploaded_by,
      rating: ratingLevel(t), ref, master: !!r.master, fresh: !!r.unread }]);
  }
  const out = [...by.entries()].map(([id, takes]) => {
    const s = songs.find(x => x.id === id);
    const last = takes.reduce((m, t) => t.day > m ? t.day : m, '');
    return { id, title: s?.title || songTitle(id) || uiText('uiLiedjes.liedje'), status: s?.status, takes, last };
  }).filter(s => songs.some(x => x.id === s.id)).sort((a, b) => b.last.localeCompare(a.last) || a.title.localeCompare(b.title, 'nl'));
  loose.sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id);
  // Aanhang sees no songs (only the takes the band marked for them): those takes, newest first.
  const shared = tier() === 'aanhang' ? l.filter(r => r.take && r.state !== 'uploading').sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id)
    .map(r => ({ id: r.id, title: nameOf(r).title || r.song_title || r.name || uiText('context.take'), day: r.day })) : undefined;
  return { songs: out, loose, wholes, lid: tier() === 'lid', total: counts ? counts.songs + counts.whole + counts.loose : l.length, counts, scope: req.scope, shared };
}
async function renameJam(id: number) {
  const path = `/api/recordings/${id}/recut`;
  const r = await api<{ rev: number; chapter: { title: string; song?: number } }>('GET', path, undefined, true);
  if (!r.ok || r.j.chapter.song) {
    toast(r.status === 403 ? uiText('uiOpnames.alleenWieDeAvondOpnam2') : uiText('uiOpnames.dezeKnipIsNietMeer'));
    return;
  }
  const title = await modal({ title: uiText('context.rename'), field: { label: uiText('uiOpnames.naamVanDitStuk'), value: r.j.chapter.title }, ok: uiText('firstcard.save') });
  if (typeof title !== 'string' || !title.trim() || title.trim() === r.j.chapter.title) return;
  if (Array.from(title.trim()).length > 120) { toast(uiText('uiOpnames.kiesEenNaamVanMaximaal')); return }
  const saved = await api('POST', path, { rev: r.j.rev, title: title.trim() });
  if (!saved.ok) { toast(saved.status === 409 ? uiText('uiOpnames.deOpnameIsGewijzigdControleer') : uiText('uiOpnames.deNaamBewarenIsNiet')); return }
  libChanged(); toast(uiText('uiOpnames.naamBewaard'));
}
/** Jams en losse stukken → Bij een liedje (optional): pick the song; a loose recording moves (its uploader), a take through its source's uploader. */
async function toSong(id: number) {
  const r = overviewRows.find(x => x.id === id);
  if (!r) return;
  const pick = await choose(uiText('uiOpnames.bijWelkLiedjeHoortDit'), songs.map(s => ({ id: s.id, name: s.title || uiText('firstday.untitled'), detail: STATUS_NL[s.status ?? ''] })));
  if (!pick || !pick.id) return;
  if (r.take) {
    const g = await api<{ rev: number; chapter: { start: number; end: number }; error?: string; uploader?: string }>('GET', `/api/recordings/${id}/recut`, undefined, true);
    if (!g.ok) { toast(g.status === 403 ? `${uiText('uiOpnames.alleen')} ${g.j?.uploader || uiText('knip.whoRecorded')} ${uiText('uiOpnames.kanDezeTakeBijEen')}` : uiText('uiOpnames.datLuktNuNiet'), 5000); return }
    const p = await api('POST', `/api/recordings/${id}/recut`, { rev: g.j.rev, start: g.j.chapter.start, end: g.j.chapter.end, song: pick.id });
    if (!p.ok) { toast(p.status === 409 ? uiText('uiOpnames.deOpnameIsIntussenGewijzigd2') : uiText('firstsub.failed')); return }
  } else {
    if (!isMine(r) && !r.helpers.includes(app.me?.id ?? 0)) { toast(`${uiText('uiOpnames.alleen')} ${r.uploaded_by} ${uiText('uiOpnames.kanDitBijEenLiedje')}`, 5000); return }
    const p = await api<Rec>('PUT', `/api/recordings/${id}/track`, { kind: r.kind, song: pick.id, stem_group: r.stem_group ?? '', stem_label: r.stem_label ?? '', own_work: !!r.own_work, origin: originOf(r) });
    if (!p.ok) { toast(uiText('firstsub.failed')); return }
    Object.assign(r, p.j);
  }
  libChanged();
  actToast(`${uiText('uiOpnames.staatNuBij')} ${pick.name}.`, [{ label: uiText('set.view'), run: () => nav(`/opnames/liedje/${pick.id}?take=${id}:${r.chapters[0]?.id ?? ''}`) }]);
}
/**
 * Jams en losse stukken → Voorstellen: the idea becomes a suggestion (Kiezen, the loop's first step): a song with
 * status Suggestie, the recording under it, and a proposal in Overleg so the band can vote. Lids only.
 */
async function proposeIdea(id: number) {
  const r = overviewRows.find(x => x.id === id);
  if (!r || r.take) return;
  const title = await modal({ title: uiText('uiOpnames.voorstellenAlsNieuwLiedje'), icon: 'bulb', note: `<p>${uiText('uiOpnames.hetIdeeWordtEenSuggestie')}</p>`, field: { label: uiText('firstbook.title'), value: r.name || '' }, ok: uiText('search.proposeHead') });
  if (typeof title !== 'string' || !title.trim()) return;
  const t = title.trim().slice(0, 120);
  const c = await api<{ id: number }>('POST', '/api/songs', { body: `Title: ${t.replace(/[\r\n]+/g, ' ')}\nArtist: ${app.me?.workspace.name ?? ''}\n` });
  if (!c.ok) { toast(uiText('uiOpnames.hetLiedjeMakenLukteNiet')); return }
  await api('PATCH', `/api/songs/${c.j.id}`, { status: 'suggestie' });
  const p = await api<Rec>('PUT', `/api/recordings/${id}/track`, { kind: r.kind, song: c.j.id, stem_group: r.stem_group ?? '', stem_label: r.stem_label ?? '', own_work: !!r.own_work, origin: originOf(r) });
  if (p.ok) Object.assign(r, p.j);
  const th = await api<{ id: number }>('POST', '/api/threads', { kind: 'add', title: t, song: c.j.id, text: uiText('uiOpnames.ideeUitOpnamesTekst', { name: r.name || uiText('uiOpnames.deOpname') }) });
  songs = []; listAt = 0; libChanged();
  if (th.ok) { toast(uiText('uiOpnames.voorgesteldDeBandKanNu'), 4000, 'nod'); void openThread(th.j.id) }
  else toast(uiText('uiOpnames.hetLiedjeStaatAlsSuggestie'), 6000);
}

/** A row of the library was chosen: a private source opens in the editor for whoever may edit it, the rest to listen. */
function openRow(r: LibRow) {
  if (isSource(r) && !isLoose(r) && r.state !== 'uploading') void openRec(r.id, true, undefined, true);
  else void openRec(r.id);
}

// ---------- main pane ----------
function emptyHtml() {
  return `<div class="lempty"><akkoord-mascot follow></akkoord-mascot><p>${app.me ? uiText('uiOpnames.kiesEenOpnameOfVoeg') : uiText('uiOpnames.opnamesZijnVanDeBand2')}</p></div>`;
}
function eventOptions(evs: EvInfo[], sel?: number) {
  return `<option value="0">${uiText('uiOpnames.geenAfspraak')}</option>${evs.map(e => `<option value="${e.id}"${sel === e.id ? ' selected' : ''}>${esc([KIND[e.kind] ?? e.kind, PARTS[e.part]?.toLowerCase(), e.start, e.place].filter(Boolean).join(' · '))}</option>`).join('')}`;
}
function setOptions(sel?: number, label = uiText('firstday.noSetlist')) {
  return `<option value="0">${label}</option>${sets.map(s => `<option value="${s.id}"${sel === s.id ? ' selected' : ''}>${esc(s.name || uiText('firstday.untitled'))}${s.date ? ' · ' + esc(s.date) : ''}</option>`).join('')}`;
}
const baseName = (f: File) => f.name.replace(/\.[^.]+$/, '');
/**
 * The upload form. First the file(s) and what it is (kind): a session (a night: date, part, event,
 * setlist, as before), or a loose recording (a home take, an original, an instrumental, a karaoke
 * track, a stem: a song, the eigen-werk tick, and for other artists' tracks the rights note).
 * Several stems at once become one stem group, each with its part.
 */
function formHtml() {
  const f = newForm!, p = pend().filter(x => pendRecs.some(r => r.id === x.id && !ups.has(r.id)));
  const files = f.files?.length ? f.files : f.file ? [f.file] : [], many = files.length > 1;
  const k = f.kind, loose = !!k && k !== 'session';
  const pick = files.length ? (many ? `${files.length} bestanden · ${fmtBytes(files.reduce((s, x) => s + x.size, 0))}` : `${esc(files[0].name)} · ${fmtBytes(files[0].size)}`) : uiText('uiOpnames.kiesEenBestand');
  const name = f.name ?? (files[0] ? baseName(files[0]) : '');
  const songSel = `<label class="small">${uiText('uiLiedjes.liedje')} <select name="song" aria-label="${uiAttribute('uiLiedjes.liedje')}"><option value="0">${uiText('uiOpnames.geenLiedjeNog')}</option>${songs.map(x => `<option value="${x.id}"${f.song === x.id ? ' selected' : ''}>${esc(x.title || uiText('firstday.untitled'))}</option>`).join('')}</select></label>`;
  const session = `<p class="small">${uiText('uiOpnames.jeOpnameBegintPriveControleer')}</p>
    <input name="name" maxlength="120" placeholder="${uiAttribute('uiOpnames.naamBvRepetitieOefenruimte')}" aria-label="${uiAttribute('set.name')}" value="${esc(name)}">
    <div class="row">
      <input type="date" min="2000-01-01" max="2100-12-31" name="day" value="${esc(f.day)}" aria-label="${uiAttribute('setlist.date')}" required>
      <select name="part" aria-label="${uiAttribute('firstday.part')}"><option value="">${uiText('firstday.part')}</option><option value="middag">${uiText('firstday.afternoon')}</option><option value="avond">${uiText('firstday.evening')}</option></select>
      <select name="event" aria-label="${uiAttribute('uiOpnames.afspraakInDeAgenda')}"><option value="0">${uiText('uiOpnames.geenAfspraak')}</option></select>
      <select name="setlist" aria-label="${uiAttribute('agenda.setlist')}" data-tip="${uiAttribute('uiOpnames.deSetlijstDieGespeeldWerd')}">${setOptions(undefined, uiText('uiOpnames.setlijstOfDieVanDe'))}</select>
    </div>`;
  const stems = k === 'stem' ? `<div class="rstems"><b class="small">${many ? uiText('uiOpnames.welkePartijIsElkBestand') : uiText('uiOpnames.welkePartij')}</b>${files.map((x, i) => `<label class="small"><span>${esc(x.name)}</span><input name="lab${i}" maxlength="60" placeholder="${uiAttribute('uiOpnames.bvBasDrumsZang')}" aria-label="${uiAttribute('uiOpnames.partijVan')} ${esc(x.name)}" value="${esc(f.labels?.[i] ?? baseName(x))}"></label>`).join('')}</div>` : '';
  const own = ownWorkKind(k) ? `<label class="chk small" data-tip="${esc(OWN_TIP)}"><input type="checkbox" name="own"${f.own ?? k === 'home' ? ' checked' : ''}> ${uiText('uiOpnames.eigenWerkDeBandMaakte')}</label>` : '';
  const o = f.origin ?? '';
  // S54: an evening is the default (R2 after the rehearsal has one file); every other kind waits under Iets anders.
  const sel = o || (k === 'session' ? 'avond' : ''), avondOf = AVOND_SET.has(o as Origin) ? o as Origin : '';
  const other = !k || (k !== 'session' && !AVOND_SET.has(o as Origin));
  const lesNote = o === 'les' ? `<p class="small rnote">${icon('lock')} ${uiText('uiOpnames.eenLesIsAlleenVoor')}</p>` : '';
  const ideaNote = o === 'idee' ? `<p class="small">${uiText('uiOpnames.nogGeenLiedjeLaatHet')} <b>${uiText('uiOpnames.jamsEnLosseStukken')}</b>.</p>` : '';
  const looseHtml = `${lesNote}${ideaNote}<p class="small">${uiText('uiOpnames.hijHoortBijEenLiedje')}</p>
    ${many ? '' : `<input name="name" maxlength="120" placeholder="${uiAttribute('uiOpnames.naamBvThuisAkoestisch')}" aria-label="${uiAttribute('set.name')}" value="${esc(name)}">`}
    <div class="row">${songSel}<label class="small">${uiText('setlist.date')} <input type="date" min="2000-01-01" max="2100-12-31" name="day" value="${esc(f.day)}" aria-label="${uiAttribute('setlist.date')}" required></label></div>
    ${stems}${own}
    ${otherArtists(k) ? `<p class="small rnote rights">${icon('lock')} ${esc(RIGHTS_NOTE)}</p>` : ''}`;
  return `<form class="rform" id="rForm">
    <h2>${f.song && songTitle(f.song) ? `${uiText('uiOpnames.opnameBij')} ${esc(songTitle(f.song))}` : uiText('firstchannel.add')}</h2>
    <div id="recRecoveries">${recoveryList()}</div>
    ${p.length ? `<p class="rnote">${icon('warn')} ${uiText('uiOpnames.onderbrokenKop')} ${p.map(x => `<b>${esc(x.name)}</b>`).join(', ')}${uiText('uiOpnames.kiesHetzelfdeBestandOmVerder')}</p>` : ''}
    <b class="rq">${uiText('uiOpnames.watIsHet')}</b>
    ${originPicker(sel, avondOf, ['avond'])}
    <details class="rmorek small"${other ? ' open' : ''}><summary>${uiText('uiOpnames.ietsAndersKort')}</summary>${originPicker(sel, avondOf, OTHER_ORIGINS)}${kindPicker(k, ['backing', 'karaoke', 'stem'])}</details>
    <label class="rpick"><input type="file" id="rFile" accept="${ACCEPT}" multiple><span>${icon('upload')} ${pick}</span></label>
    ${caps.max_file?`<span class="small">${uiText('uiOpnames.maximaal', {size: fmtBytes(caps.max_file)})}</span>`:''}
    ${!k ? '' : k === 'session' ? session : looseHtml}
    <div class="row"><button class="pri" type="submit"${files.length && k ? '' : ' disabled'}>${icon('upload')} ${uiText('uiOpnames.uploaden')}${many ? ` (${files.length})` : ''}</button>
      ${k === 'session' || k === 'home' || !k ? `<button type="button" data-a="record" data-tip="${uiAttribute('uiOpnames.neemNuOpMetDe')}">${icon('mic')} ${uiText('uiOpnames.opnemenInDeBrowser')}</button>` : ''}
      <button type="button" data-a="cancel">${uiText('firstsub.cancel')}</button></div>
  </form>`;
}
/** Keep what was typed in the form (before it is drawn again for another kind). */
function keepForm() {
  const f = document.getElementById('rForm') as HTMLFormElement | null;
  if (!f || !newForm) return;
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement | null);
  if (v('name')) newForm.name = v('name')!.value;
  if (v('day')?.value) newForm.day = v('day')!.value;
  if (v('song')) newForm.song = +v('song')!.value || 0;
  if (v('own')) newForm.own = v('own')!.checked;
  const files = newForm.files ?? [];
  if (v('lab0')) newForm.labels = files.map((_, i) => v('lab' + i)?.value ?? '');
}
/** This device's interrupted uploads that the server still has (the form offers to continue them). */
async function checkPend() {
  const ps = pend();
  const got = await Promise.all(ps.map(p => api<Rec>('GET', `/api/recordings/${p.id}`, undefined, true)));
  pendRecs = got.filter(g => g.ok && g.j.state === 'uploading').map(g => g.j);
  if (newForm && pendRecs.length) drawMain();
}
function formMeta(): UpMeta {
  const f = document.getElementById('rForm') as HTMLFormElement | null;
  const v = (n: string) => (f?.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '';
  const kind = newForm?.kind || 'session';
  const o = newForm?.origin && newForm.origin !== 'avond' ? newForm.origin : '';
  if (kind === 'session') return { name: v('name').trim(), day: v('day') || isoDay(Date.now()), part: v('part'), event: +v('event') || 0, setlist: +v('setlist') || 0, ...(o ? { origin: o } : {}) };
  const own = (f?.elements.namedItem('own') as HTMLInputElement | null)?.checked ?? false;
  return { name: v('name').trim(), day: v('day') || isoDay(Date.now()), part: '', event: 0, setlist: 0, kind, song: +v('song') || 0, own_work: own && o !== 'les', ...(o ? { origin: o } : {}) };
}
/**
 * A session recorded in the browser tonight (the form's day is the session day, until 04:00 the
 * evening before, or the calendar day) and no event picked by hand: the server puts it on
 * tonight's planned event, the nearest by start time (store.PickEvent). Its local clock goes along.
 */
function liveMeta(meta: UpMeta, manualEvent: boolean): UpMeta & { started?: string } {
  const now = new Date(), p = (n: number) => String(n).padStart(2, '0');
  if ((meta.kind ?? 'session') !== 'session' || manualEvent || (meta.day !== sessionDay(now) && meta.day !== isoDay(now.getTime()))) return meta;
  return { ...meta, event: 0, started: `${isoDay(now.getTime())}T${p(now.getHours())}:${p(now.getMinutes())}` };
}
async function fillFormEvents() {
  const f = document.getElementById('rForm') as HTMLFormElement | null;
  if (!f) return;
  const input = f.elements.namedItem('day') as HTMLInputElement, day = input?.value;
  const sel = f.elements.namedItem('event') as HTMLSelectElement | null;
  if (!sel || !input) return; // a loose recording has no night
  sel.innerHTML = eventOptions([]);
  const evs = await eventsOn(day);
  if (!f.isConnected || input.value !== day) return;
  const selected = newForm?.manualEvent ? evs.find(e => e.id === newForm?.event) : evs.length === 1 ? evs[0] : undefined;
  sel.innerHTML = eventOptions(evs, selected?.id);
  if (selected?.part) (f.elements.namedItem('part') as HTMLSelectElement).value = selected.part;
}

function uploadingHtml(r: Rec) {
  const rec = recorderHtml(r.id, nightCur?.key || nightOf(r));
  if (rec) return rec;
  const u = ups.get(r.id), a = analyses.get(r.id);
  if (!u) {
    return `<div class="rform"><h2>${esc(recTitle(r))}</h2>
      <p>${uiText('uiOpnames.deUploadIsOnderbrokenBij')} ${Math.floor((r.received / r.size) * 100)}% (${fmtBytes(r.received)} ${uiText('uiAgenda.van')} ${fmtBytes(r.size)}).</p>
      <p class="small">${uiText('uiOpnames.kiesHetzelfdeBestandOpnieuwOm')}</p>
      <label class="rpick"><input type="file" id="rResume" accept="${ACCEPT}"><span>${icon('upload')} ${uiText('uiOpnames.bestandKiezen')}</span></label>
      <div class="row"><button data-a="del">${uiText('uiOpnames.uploadWeggooien')}</button></div></div>`;
  }
  return `<div class="rform"><h2>${esc(recTitle(r))}</h2>
    <div class="rprog"><i id="rUpBar" style="width:${Math.floor((u.sent / u.file.size) * 100)}%"></i></div><p class="small" id="rUpTxt"></p>
    <div class="rprog an"><i id="rAnBar" style="width:${Math.floor((a?.frac ?? 1) * 100)}%"></i></div><p class="small" id="rAnTxt">${a ? '' : uiText('uiOpnames.analyseKlaar')}</p>
    <p class="small">${uiText('uiOpnames.laatDezePaginaOpenTot')}</p>
    <div class="row"><button data-a="del">${uiText('uiOpnames.uploadStoppenEnWeggooien')}</button></div></div>`;
}

// ----- chapters: rows, markers, favourite takes -----
function votesFor(c: RChapter): TakeVote[] {
  return c.id && c.song && cur ? takes.filter(v => v.recording === cur!.id && v.chapter === c.id && v.song === c.song) : [];
}
/** The star: my favourite take of the chapter's song (labelled on a take page, where it is the only chapter). */
function favHtml(c: RChapter, labelled = false) {
  if (!c.song) return '';
  const vs = votesFor(c), me = vs.some(v => v.member === app.me?.id);
  return `<button class="${labelled ? '' : 'sm '}rfav" data-a="fav"${labelled ? ' data-i="0"' : ''} aria-pressed="${me}" aria-label="${uiAttribute('uiOpnames.mijnFavorieteTake')}" data-tip="${me ? uiText('uiOpnames.jouwFavorieteTakeVanDit') + uiText('uiOpnames.toRemove', { verb: verb('clickLow') }) : uiText('uiOpnames.kiesDitAlsJouwFavoriete')}${vs.length ? ': ' + esc(vs.map(v => v.name).join(', ')) : ''}">${icon('star')}${labelled ? ' Favoriet' : ''}${vs.length ? ` ${avatarStack(vs.map(v => ({ id: v.member, name: v.name })), 16, 3)}` : ''}</button>`;
}
function marksHtml(c: RChapter, i: number) {
  const ms = c.marks ?? [], form = markFor?.ch === i;
  if (!ms.length && !form) return '';
  return `<div class="rmks">${ms.map((m, k) => `<span class="rmk"><button class="sm" data-a="mjump" data-t="${m.t}" data-tip="${esc(uiText('uiOpnames.naarMarkering', { mark: m.label }))}">${icon('flag')} <span class="rtime">${clock(m.t)}</span> ${esc(m.label)}</button>${editing ? `<button class="sm rm" data-a="mdel" data-k="${k}" aria-label="${uiAttribute('uiOpnames.markeringWeghalen')}">${icon('x')}</button>` : ''}</span>`).join('')}
    ${form ? `<form class="rmkf" data-mkf><span class="small rtime">${clock(markFor!.t)}</span><input maxlength="60" placeholder="${uiAttribute('uiOpnames.naamBvSoloBegint')}" aria-label="${uiAttribute('uiOpnames.naamVanDeMarkering')}" required><button class="sm pri" type="submit">${uiText('firstcard.save')}</button><button class="sm" type="button" data-a="mcancel">${uiText('firstsub.cancel')}</button></form>` : ''}</div>`;
}
function chapterRow(c: RChapter, i: number, t: number) {
  const playing = chapterAt(t, cur!.chapters) === i;
  const take = full() && cur!.published?.find(p => p.chapter === c.id && p.parts_ready && p.state !== 'withdrawn')?.take;
  const song = c.song ? songs.find(s => s.id === c.song) : null;
  const loopOn = isLoop(c);
  const loopBtn = `<button class="sm" data-a="cloop" aria-pressed="${loopOn}" aria-label="${uiAttribute('uiLiedjes.herhalen')}" data-tip="${uiAttribute('uiOpnames.ditHoofdstukHerhalenOmMee')}">${icon('repeat')}</button>`;
  return `<li data-i="${i}" class="${playing ? 'now' : ''}"><button class="sm" data-a="cplay" aria-label="${uiAttribute('context.playFrom')}">${icon('play')}</button>
    <span class="n">${i + 1}</span><span class="rt">${nameHtml(chName(c))}${full()&&!cur!.read_only&&!bandReadonly()&&song&&c.id?` <a class="small" href="/liedjes/${c.song}?${c.version?`versie=${c.version}&amp;`: ''}uitlijnen=${cur!.id}:${esc(c.id)}">${uiText('uiOpnames.timing')}</a>`:''}${take ? ` <a href="/opnames/${take}" class="small" aria-label="${uiAttribute('uiOpnames.naarDeTakeMetPartijen')}" data-tip="${uiAttribute('uiOpnames.partijenBeschikbaarInDeTake')}">${icon('sliders')}</a>` : ''}${song ? ` <a href="/liedjes/${song.id}${c.version ? `?versie=${c.version}` : ''}" class="small">${uiText('setlist.song')}</a>${verTag(c.song, c.version)}` : c.song ? ` <span class="small">${uiText('uiOpnames.verwijderdLiedje')}</span>` : ''}</span>
    ${favHtml(c)}${loopBtn}<span class="small rtime">${clock(c.start)} · ${clock(c.end - c.start)}</span>${marksHtml(c, i)}${c.song && !cur!.take && cur!.visibility === 'band' ? `<span data-jchapter="${esc(c.id)}">${ratingLine(judged(cur!.id, c.id))}</span>` : ''}</li>`;
}
const isLoop = (s: Span) => { const l = P.currentLoop(); return mine() && !!l && Math.abs(l.start - s.start) < 0.01 && Math.abs(l.end - s.end) < 0.01 };

/**
 * The listening view of a recording, by what it is (UX §4d):
 * - a private source (its uploader and helpers): minimal, since the editor is
 *   its workspace: the player, a summary of what was published, Bewerken;
 *   the rest under Meer;
 * - a take: a clean listening page: name, song facts, pills, Favoriet,
 *   Referentie, Bewaard, A/B, the conversation (Bewerken only for its
 *   uploader and helpers);
 * - a recording shared whole with the band: the player with its chapters.
 */
function playerHtml(r: Rec) {
  if (r.pupil) return pupilHtml(r);
  const t = now();
  const setLabel = r.setlist ? `<a href="/setlijsten/${r.setlist}">${esc(r.setlist_name || 'setlijst')}</a>` : '';
  const meta = [fmtDay(r.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), PARTS[r.part]?.toLowerCase(),
    r.event_kind ? `<a href="${full()&&r.event?afspraakPath(r.event,'erna'):eventPath(r.day,r.event)}">${esc(KIND[r.event_kind] ?? r.event_kind)}</a>` : '', setLabel,
    r.duration ? clock(r.duration) : '', r.uploaded_by ? esc(uiText('copy.uploadedBy', {name: r.uploaded_by})) : ''].filter(Boolean);
  const playingHere = mine() && P.isPlaying(), loop = mine() ? P.currentLoop() : null;
  const sh = shortOf(r), prop = proposals.get(r.id);
  const loose = isLoose(r), src = isSource(r) && !loose, song = r.take || r.kind === 'home' ? takeSong(r) : 0, ch0 = r.chapters[0];
  const pub = (r.published ?? []).filter(p => p.state !== 'withdrawn');
  const edit = r.read_only ? '' : `<button${src || !r.take ? ' class="pri"' : ''} data-a="edit" data-tip="${src ? uiText('uiOpnames.deEditorDeNummersEn') : uiText('uiOpnames.deEditorSegmentenWatDe')}">${icon('pencil')} ${r.take ? uiText('uiOpnames.takeBewerken') : uiText('firstchannel.edit')}</button>`;
  // Back to step 3 (Oefenen): the take's song on my own werklijst, a visible action, not under Meer (U90).
  // Practising with this take: the song's sheet with this take playing, where a tap on a section's name repeats it (K77).
  const along = song && full() && ch0?.id ? `<a class="btn" data-a="alongTake" href="/liedjes/${song}?${ch0.version?`versie=${ch0.version}&amp;`: ''}meespelen=${r.id}:${esc(ch0.id)}" data-tip="${uiAttribute('uiOpnames.meespelenMetDezeTakeOp')}">${icon('metro')} ${uiText('uiOpnames.meespelen')}</a>` : '';
  const practice = song && full() ? `${along}<button data-a="practiceTake" data-tip="${uiAttribute('uiOpnames.hetLiedjeVanDezeTake')}">${icon('list')} ${uiText('songs.workLabel')}</button>` : '';
  const more: string[] = [];
  if (loose) {
    more.push(`<button class="sm" data-a="export">${icon('download')} ${uiText('account.download')}</button>`);
    if (r.visibility === 'band' && isMine(r)) more.push(`<button class="sm" data-a="unshare" data-tip="${uiAttribute('uiOpnames.alleenJijEnWieMeekijkt')}">${uiText('uiOpnames.terugNaarEigenRonde')}</button>`);
  } else if (r.take) {
    more.push(`<button class="sm" data-a="export">${icon('download')} ${uiText('account.download')}</button>`);
    // Who hears it is the ladder (ladderHtml); the menu keeps the finer choices.
    if (r.visibility === 'band' && full()) more.push(`<button class="sm" data-a="xshare" data-tip="${uiAttribute('uiOpnames.dezeTakeInEenGedeelde')}">${icon('space')} ${uiText('uiOpnames.delenMetAndereBand')}</button>`);
    if (r.visibility === 'band' && full() && r.event) more.push(`<a class="btn sm" href="/scene/${r.event}?take=${r.id}">${uiText('uiOpnames.metDeelnemers')}</a>`);
    if (r.visibility === 'band' && may('beheer') && r.band_page) {
      if (r.band_page !== 'public') more.push(`<button class="sm" data-a="bppub" data-tip="${uiAttribute('uiOpnames.ookOpDeOpenbareBandpagina')}">${icon('globe')} ${uiText('uiOpnames.openbaarOpDeBandpagina')}</button>`);
      more.push(`<button class="sm" data-a="bpdel" data-tip="${uiAttribute('talk.otherBands')}${r.band_page === 'public' ? ` ${uiText('uiOpnames.enBezoekersZonderAccount')}` : ''} ${uiAttribute('uiOpnames.zienHemNietMeerOp')}">${icon('x')} ${uiText('livepub.remove')}</button>`);
    }
    if (isMine(r) && r.visibility === 'band') more.push(`<button class="sm" data-a="unshare" data-tip="${uiAttribute('uiOpnames.deBandZietDezeTake')}">${uiText('uiOpnames.uitDeBandHalen')}</button>`);
  } else {
    if (src && isMine(r)) more.push(`<button class="sm" data-a="helpers" aria-pressed="${helpersOpen}" data-tip="${uiAttribute('uiOpnames.bandledenUitnodigenOmMeeTe')}">${icon('users')} ${uiText('round.help')}${r.helpers.length ? ` (${r.helpers.length})` : ''}</button>`);
    if (src && isMine(r)) more.push(`<button class="sm" data-a="share">${icon('users')} ${uiText('uiOpnames.heleBronDelenInclusiefPauzes')}</button>`);
    if (r.visibility === 'band' && r.state === 'published') more.push(`<button class="sm" data-a="unpublish">${uiText('uiOpnames.terugNaarConcept')}</button>`);
    if (r.visibility === 'band' && isMine(r)) more.push(`<button class="sm" data-a="unshare" data-tip="${uiAttribute('uiOpnames.alleenJijEnWieMeekijkt2')}">${uiText('uiOpnames.terugNaarEigenRonde')}</button>`);
  }
  if (!loose && !r.take && (r.has_takes || pub.length)) {
    if (isMine(r)) more.push(`<button class="sm" data-a="srcdel" data-tip="${uiAttribute('uiOpnames.bekijkWatJeBewaartEn')}"${publishing.has(r.id) ? ' disabled' : ''}>${icon('check')} ${uiText('uiOpnames.heleOpnameVerwerken')}</button>`);
  } else if (r.visibility === 'band' || isMine(r)) more.push(`<button class="sm" data-a="del">${uiText('firstday.delete')}</button>`);
  const helps = isMine(r) || r.helpers.includes(app.me?.id ?? 0);
  // A loose recording (a home take, a track of a song): the take's listening page, plus publishing it and what it is.
  const looseActs = `${practice}${r.visibility === 'private' && isMine(r) ? `<button class="pri" data-a="lshare" data-tip="${uiAttribute('uiOpnames.iedereenInDeBandHoort')}${otherArtists(r.kind) ? ` ${uiText('uiOpnames.alleenBinnenDeBandEen')}` : ''}">${icon('users')} ${uiText('uiLiedjes.publicerenVoorDeBand')}</button>` : ''}
        ${song && ch0 ? favHtml(ch0, true) : ''}
        ${r.visibility === 'band' && song ? `<button data-a="ref" aria-pressed="${!!r.reference}" data-tip="${r.reference ? uiText('uiOpnames.deReferentieVanDeBand2') + uiText('uiOpnames.toRemove', { verb: verb('clickLow') }) : uiText('uiOpnames.maakDitDeReferentieVan')}">${icon('flag')} ${uiText('learn.reference')}</button>` : ''}
        <button data-a="keep" aria-pressed="${!!r.kept}" data-tip="${r.kept ? 'Bewaard (' + uiText('uiOpnames.toRemove', { verb: verb('clickLow') }) : uiText('firstcard.save')}">${icon('heart')} ${uiText('uiOpnames.bewaard')}</button>
        ${r.visibility === 'band' && mayLeave(r) ? `<button data-a="xshare" data-tip="${uiAttribute('uiOpnames.inEenGedeeldeRuimteMet')}">${icon('space')} ${uiText('uiOpnames.delenMetAndereBand')}</button>` : ''}
        ${helps ? `<button data-a="ltrack" data-tip="${uiAttribute('uiOpnames.naamSoortLiedjePartijEn')}">${icon('sliders')} ${uiText('uiOpnames.soortEnLiedje')}</button>` : ''}
        ${r.read_only ? '' : `<button data-a="edit" data-tip="${uiAttribute('uiOpnames.deEditorInkortenHoofdstukkenHet')}">${icon('pencil')} ${uiText('firstchannel.edit')}</button>`}`;
  if (song && full() && may('beheer')) more.push(`<button class="sm" data-a="assignTake">${uiText('context.assign')}</button>`);
  const actions = loose ? looseActs : src ? `${edit}<button data-a="export" aria-pressed="${exportOpen}" data-tip="${uiAttribute('uiOpnames.eenIngekorteVersieZonderDe')}">${icon('download')} ${uiText('account.download')}</button>`
    : r.take && !full() ? '' // aanhang listens; nothing to change
    : r.take ? `${practice}${song && ch0 ? favHtml(ch0, true) : ''}${r.visibility === 'band' && r.state === 'published' ? shareButton('data-a="delen"', '') : ''}
        ${r.visibility === 'band' && song ? `<button data-a="ref" aria-pressed="${!!r.reference}" data-tip="${r.reference ? uiText('uiOpnames.deReferentieVanDeBand2') + uiText('uiOpnames.toRemove', { verb: verb('clickLow') }) : uiText('uiOpnames.maakDitDeReferentieVan')}">${icon('flag')} ${uiText('learn.reference')}</button>` : ''}
        <button data-a="keep" aria-pressed="${!!r.kept}" data-tip="${r.kept ? uiText('uiOpnames.bewaard2') + uiText('uiOpnames.toRemove', { verb: verb('clickLow') }) : uiText('uiOpnames.bewarenDezeTakeGaatNooit')}">${icon('heart')} ${uiText('uiOpnames.bewaard')}</button>
        ${song ? `<button data-a="ab" data-tip="${uiAttribute('uiOpnames.alleTakesVanDitLiedje')}">${icon('listen')} ${uiText('uiOpnames.abVergelijken')}</button>` : ''}
        ${edit}`
    : `${edit}${r.visibility === 'band' && r.state === 'draft' ? `<button data-a="publish" data-tip="${uiText('copy.publish')}">${icon('check')} ${uiText('uiOpnames.publiceren')}</button>` : ''}
        <button data-a="keep" aria-pressed="${!!r.kept}" data-tip="${r.kept ? uiText('uiOpnames.bewaard2') + uiText('uiOpnames.toRemove', { verb: verb('clickLow') }) : uiText('uiOpnames.bewarenDezeOpnameGaatNooit')}">${icon('heart')} ${uiText('uiOpnames.bewaard')}</button>
        <button data-a="export" aria-pressed="${exportOpen}" data-tip="${uiAttribute('uiOpnames.eenIngekorteVersieZonderDe2')}">${icon('download')} ${uiText('account.download')}</button>`;
  const marks = (r.take || loose) && ch0 ? marksHtml(ch0, 0) : '';
  // A take leads with its waveform and play (U56 #7): listen first, then decide who may hear it.
  const waveFirst = !!r.take;
  const wave = `<div class="rwave" data-lv-scope><canvas id="rCanvas" aria-label="${uiAttribute('uiOpnames.golfvorm')} ${waveHint}"></canvas>
      <div class="rclw"><div class="rcl" id="rCl"></div>${laneOverlayHtml()}</div><div id="rCf" class="rcfs">${composerHtml()}</div></div>`;
  return `
    <div class="rhead">
      <div class="rc-badge"></div>
      <h2>${nameHtml(nameOf(r), 'span')}${loose ? ` ${kindChip(r)}${r.visibility === 'private' ? ` <span class="rbadge own">${uiText('uiOpnames.eigenRonde')}</span>` : ''}${r.own_work ? ` <span class="rchip" data-tip="${uiAttribute('uiOpnames.eigenWerkDeBandMaakte')}">${uiText('uiOpnames.eigenWerk')}</span>` : ''}` : src ? ` <span class="rbadge own">${icon('lock')} ${uiText('uiOpnames.priveBron')}</span>` : r.state === 'draft' && r.visibility === 'band' && !r.take ? ` <span class="rbadge">${uiText('uiOpnames.concept')}</span>` : r.take && r.visibility === 'private' ? ` <span class="rbadge own">${uiText('uiLiedjes.uitDeBand2')}</span>` : ''}${r.take && r.aanhang && full() ? ` <span class="rbadge" id="rAanhang">${uiText('uiOpnames.voorAanhang')}</span>` : ''}${r.take && r.band_page ? ` <span class="rbadge" id="rBandPage" data-tip="${uiAttribute('uiOpnames.staatOpDeBandpaginaBand')}">${r.band_page === 'public' ? uiText('uiOpnames.openbaarOpDeBandpagina2') : uiText('livepub.page')}</span>` : ''}</h2>
      <p class="small">${meta.map(m => m.startsWith('<') ? m : esc(m)).join(' · ')}</p>
      ${waveFirst ? `</div>${wave}${transHtml(r, playingHere, loop, sh)}<div class="rhead rhead-after">` : ''}
      ${loose ? `<p class="small">${r.song ? `${icon('note')} ${uiText('uiOpnames.hoortBij')} <a href="/liedjes/${r.song}">${esc(songTitle(r.song) || r.song_title || uiText('uiLiedjes.hetLiedje'))}</a>` : uiText('uiOpnames.nogBijGeenLiedje')}${factsOf(r.song) ? ` · ${esc(factsOf(r.song))}` : ''}</p>` : ''}
      ${loose && otherArtists(r.kind) ? `<p class="small rnote rights">${icon('lock')} ${esc(RIGHTS_NOTE)}</p>` : ''}
      ${loose && r.visibility === 'private' ? `<p class="rnote small">${icon('eye')} ${uiText('uiOpnames.eigenRonde2')} ${isMine(r) ? uiText('uiOpnames.alleenJijHoortDezeOpname') : `${uiText('uiAgenda.van')} ${esc(r.uploaded_by || uiText('uiOpnames.eenBandlid'))}${uiText('uiOpnames.jijKijktMee')}`}, ${uiText(isMine(r) ? 'uiOpnames.totJePubliceert' : 'uiOpnames.totDieHemPubliceert')}</p>` : ''}
      ${r.take && factsOf(song) ? `<p class="small tfacts">${icon('note')} ${esc(factsOf(song))}</p>` : ''}
      ${r.take || r.visibility === 'band' ? `<div class="rpills">${pillsOf(r, ['kept', 'faved'])}</div>` : ''}
      ${refHtml(r)}
      ${r.take ? `<div id="rRating">${ratingLine(judged(r.id))}</div>` : ''}
      ${r.take && r.source ? `<p class="small rsrc">${uiText('uiOpnames.editieVan')} <a href="/opnames/${r.source.id}">${esc(r.source.name)}</a> ${uiText('uiOpnames.jeEigenBronAlleenJij2')}</p>` : ''}
      ${r.processed ? `<p class="small rsrc">${uiText('uiOpnames.heleOpnameVerwerktDeBronIs2')}</p>` : ''}
      ${src ? roundHtml(r) : ''}
      ${loose ? '' : src ? summaryHtml(r) : publishedHtml(r)}
      <div class="row rbar">
        ${actions}
        ${more.length ? `<button class="sm" data-a="more" aria-expanded="${moreOpen}" aria-label="${uiAttribute('context.more')}" data-tip="${uiAttribute('uiOpnames.meer')} ${loose ? uiAttribute('uiOpnames.downloadenEigenRonde') : src ? uiText('uiOpnames.meekijkenDelenVerwijderen') : r.take ? `${uiAttribute('uiOpnames.downloadenKomma')} ${r.visibility === 'band' ? `${uiText('uiOpnames.delenMetAndereBand2')} ` : ''}${uiText('uiOpnames.uitDeBandHalen2')}` : uiText('uiOpnames.conceptEigenRondeVerwijderen')}">${icon('dots')}</button>` : ''}
        <span class="small" id="rState">${dirty ? uiText('setlist.pending') : ''}</span>
      </div>
      ${r.take && full() && r.visibility === 'band' ? ladderHtml(r) : ''}
      ${more.length ? `<div class="row rmore"${moreOpen ? '' : ' hidden'}>${more.join('')}</div>` : ''}
      ${helpersOpen && isMine(r) ? helpersHtml(r) : ''}
      <div class="small" id="rJobs">${jobsHtml(r)}</div>
      ${mayRetry(r) && r.state !== 'uploading' ? `<div class="small" id="rFiles">${filesHtml('/api/recordings/' + r.id)}</div>` : ''}
      <p class="small" id="rMeta">${metaHtml(r)}</p>
      ${full() && r.state !== 'uploading' ? `<p class="small" data-parts-note="${r.id}">${partsNote(r.id)}</p>` : ''}
      ${prop ? `<p class="small rnote">${icon('auto')} ${uiText('uiOpnames.erIsEenNieuwVoorstel')} <button class="sm" data-a="edit">${uiText('uiOpnames.bekijkenInBewerken')}</button></p>` : ''}
      ${sh ? `<p class="small">${icon('hop')} ${uiText('uiOpnames.deBandLuistertNaarDe')}${clock(sh.duration)})${P.playAll() ? uiText('uiOpnames.behalveNuAllesAfspelenStaat') : ''}.</p>` : ''}
      <p class="small" id="rAnTxt"></p>
      ${exportOpen ? `<div id="rExport" class="rexport">${exportHtml(exRec(r))}</div>` : ''}
    </div>
    ${waveFirst ? '' : wave + transHtml(r, playingHere, loop, sh)}
    ${marks ? `<div class="rtmarks" data-i="0">${marks}</div>` : ''}
    ${!r.take && !src && !loose ? `<h3>${uiText('uiOpnames.hoofdstukken')}</h3>
    <ol class="rchaps" id="rChaps">${r.chapters.map((c, i) => chapterRow(c, i, t)).join('') || `<li class="small pad">${uiText('uiOpnames.geenHoofdstukkenZetZeIn')}</li>`}</ol>` : ''}
    <section id="rCms" class="rcmsec">${commentsHtml()}</section>`;
}
/**
 * A pupil's take (S98 P5): the teacher listens and answers. The head names the pupil, the assignment,
 * the consent and when it goes; the comment bar says the pupil sees it. Nothing that would make it the
 * band's: no share, publish, Naar de band, Partijen, rating, markers or Bewerken (the server refuses them).
 */
function pupilHtml(r: Rec) {
  const p = r.pupil_take, playingHere = mine() && P.isPlaying(), loop = mine() ? P.currentLoop() : null;
  const sent = new Date((p?.created_at ?? r.created_at) * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
  const gone = p ? new Date(p.delete_at * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long' }) : '';
  const task = p?.task_title || (p?.task ? uiText('lbinbox.task', { n: p.task }) : uiText('lbinbox.free'));
  const meta = [task, sent, p ? consentLine(p) : '', r.duration ? clock(r.duration) : ''].filter(Boolean);
  const back = p?.setlist ? `<a class="btn sm" href="/setlijsten/${p.setlist}?lesbrief=1">${icon('list')} ${uiText('lbinbox.back')}</a>` : '';
  const wave = `<div class="rwave" data-lv-scope><canvas id="rCanvas" aria-label="${uiAttribute('uiOpnames.golfvorm')} ${waveHint}"></canvas>
      <div class="rclw"><div class="rcl" id="rCl"></div>${laneOverlayHtml()}</div><div id="rCf" class="rcfs">${composerHtml()}</div></div>`;
  return `
    <div class="rhead rpupil">
      <div class="rc-badge"></div>
      <h2><span>${esc(p?.label || uiText('lbinbox.pupil'))}</span> <span class="rbadge own">${icon('lock')} ${uiText('lbinbox.pupilTake')}</span></h2>
      <p class="small">${meta.map(m => esc(m)).join(' · ')}</p>
      <p class="rnote small">${icon('eye')} ${uiText('lbinbox.only')}${gone ? ` ${esc(uiText('lbinbox.goneOn', { day: gone }))}` : ''}</p>
    </div>${wave}${transHtml(r, playingHere, loop, shortOf(r), true)}<div class="rhead rhead-after">
      <div class="row rbar">${back}
        <button data-a="del">${icon('x')} ${uiText('lbinbox.erase')}</button>
        ${p ? `<button data-a="pupilerase">${esc(uiText('lbinbox.erasePupil', { name: p.label }))}</button>${p.blocked ? `<span class="small">${uiText('lbinbox.blocked')}</span>` : `<button data-a="pupilblock">${uiText('lbinbox.block')}</button>`}` : ''}
        <span class="small" id="rState"></span>
      </div>
      <div class="small" id="rJobs">${jobsHtml(r)}</div>
      <p class="small" id="rAnTxt"></p>
    </div>
    <section id="rCms" class="rcmsec">${commentsHtml()}</section>`;
}
/**
 * The player's ⋯ (S54): what a band member rarely needs while practising. The click over the take,
 * and Alles afspelen (also the talk the editor skips) when the recording has skips or a condensed version.
 */
function playerMenu(b: HTMLElement, r: Rec) {
  const click = audioClickState(), items: CtxItem[] = [];
  if (click) items.push({ label: click.on ? click.label : uiText('uiOpnames.klikInstellen'), icon: 'metro', on: click.on, run: openAudioClick });
  if (r.skips.length || shortOf(r)) items.push({ label: uiText('firstchannel.play'), hint: uiText('uiOpnames.ookDeOvergeslagenStukkenPraten2'), icon: P.playAll() ? 'check' : 'play', on: P.playAll(), run: () => { P.setAll(!P.playAll()); drawMain() } });
  if (!items.length) items.push({ label: uiText('uiOpnames.nietsMeerBijDezeOpname'), icon: 'info' });
  menu(b, items, uiText('uiOpnames.meerBijHetAfspelen'), 'end');
}
/** The transport under the waveform: play, time, speed, loop, markers, volume; the click and Alles afspelen in its ⋯ (S54). */
function transHtml(r: Rec, playingHere: boolean, loop: ReturnType<typeof P.currentLoop>, sh: ReturnType<typeof shortOf>, pupil = false) {
  const t = now();
  return `
    <div class="rtrans" data-lv-scope>
      ${transport(r.chapters.length > 1 ? 'hoofdstuk' : '', playingHere, 'inline')}
      <b id="rTime" class="rtime">${clock(t)} / ${clock(dur())}</b>
      <span id="rSamen" class="small" hidden></span><span id="rNow" class="small"></span>
      <span class="sp"></span>
      ${speedPicker('rSpeed',P.recordingSpeed())} ${pitchSlot(r.id)}
      ${volHtml({ id: 'rVol' })}
      <button class="sm" data-a="loop" aria-pressed="${!!loop}" data-tip="${uiAttribute('uiOpnames.herhalenRHetHoofdstukDat')}">${repeatLabel(loop)}</button>
      ${pupil ? '' : `<button class="sm" data-a="mark" data-tip="${uiAttribute('uiOpnames.markeringOpDeAfspeelpositieBv')}">${icon('flag')} ${uiText('uiOpnames.markering')}</button>`}
      <button class="sm" data-a="cmnew" aria-label="${uiAttribute('uiOpnames.opmerkingBijDeAfspeelpositie')}" data-tip="${uiAttribute('uiOpnames.opmerkingBijDeAfspeelpositieC')}">${icon('chat')}</button>
      <button class="sm" data-a="pmore" aria-haspopup="menu" aria-label="${uiAttribute('uiOpnames.meerBijHetAfspelen')}" data-tip="${uiAttribute('uiOpnames.meerBijHetAfspelenTip')}">${icon('dots')}</button>
      ${r.state !== 'uploading' && !pupil ? partsSlot(r.id, 'rParts') : ''}
    </div>`;
}
/** A source's summary: what was published from it and the room it takes (the editor has the details). */
function summaryHtml(r: Rec) {
  const pub = (r.published ?? []).filter(p => p.state !== 'withdrawn'), changed = changedPubs(r), songs = r.chapters.length;
  const what = publishing.has(r.id) ? 'Takes worden gemaakt…'
    : pub.length ? `${tn('uiOpnames.nummersGepubliceerd', pub.length)}${changed ? `, ${changed} ${uiText('uiLiedjes.gewijzigdSindsPublicatie')}` : ''}`
    : songs ? tn('uiOpnames.nummersNogNietsGepubliceerd', songs) : uiText('uiOpnames.nogGeenNummersGevonden');
  return `<p class="small rsum reds">${icon('share')} <span>${esc(what)}${r.disk ? ` · ${uiText('uiOpnames.neemtRuimteIn', { size: fmtBytes(r.disk) })}` : ''}.</span> <span class="rsum-h">${pub.length ? uiText('uiOpnames.inBewerkenZieJePer') : uiText('uiOpnames.kiesInBewerkenWelkeNummers')}</span></p>`;
}
// ---------- Wie hoort dit? (U56 #7) ----------
// These steps control access to the recording. A release has its own
// audience and never changes the source, including when withdrawn.
type Step = 'band' | 'aanhang' | 'hub' | 'bandpagina';
const STEPS: { k: Step; label: string; icon: string }[] = uiTable(() => ([
  { k: 'band', label: uiText('rail.band'), icon: 'users' }, { k: 'aanhang', label: uiText('gigsub.fan'), icon: 'heart' }, { k: 'hub', label: 'Hub', icon: 'space' },
  { k: 'bandpagina', label: uiText('bandtab.bandpagina'), icon: 'globe' },
]));
const stepOn = (r: Rec, k: Step) => k === 'band' ? true : k === 'aanhang' ? !!r.aanhang : k === 'hub' ? !!r.hub : !!r.band_page;
const stepAt = (r: Rec) => STEPS.reduce((top, s, i) => stepOn(r, s.k) ? i : top, 0);
/** Who hears a take with these steps on, in words. */
function hearers(on: (k: Step) => boolean, pub: boolean): string {
  const w = [uiText('firstday.theBand')];
  if (on('aanhang')) w.push(translate('socialMsg.theEntourage'));
  if (on('hub')) w.push(translate('publish.hub'));
  if (on('bandpagina')) w.push(pub ? uiText('uiOpnames.iedereenMetDeLinkVan') : translate('publish.bandPage'));
  return w.length > 1 ? `${w.slice(0, -1).join(', ')} ${uiText('uiOpnames.en')} ${w[w.length - 1]}` : w[0];
}
interface LadderOp { k: Exclude<Step, 'band'>; on: boolean }
/** What choosing step i changes, or null when it cannot be chosen here (and why). */
function ladderPlan(r: Rec, i: number): { ops: LadderOp[]; why?: string } {
  const ops: LadderOp[] = [];
  for (const [j, k] of [[1, 'aanhang'], [2, 'hub'], [3, 'bandpagina']] as const) if ((j <= i) !== stepOn(r, k)) ops.push({ k, on: j <= i });
  const lid = may('beheer'), mayShare = isMine(r) || lid;
  if (ops.some(o => o.k === 'bandpagina') && !lid) return { ops: [], why: uiText('uiOpnames.alleenEenLidZetEen') };
  if (!mayShare && ops.length) return { ops: [], why: uiText('uiOpnames.alleenWieDeTakePubliceerde') };
  return { ops };
}
function ladderHtml(r: Rec) {
  const at = stepAt(r), pub = r.band_page === 'public';
  const steps = STEPS.map((s, i) => {
    const on = stepOn(r, s.k), here = i === at, plan = here ? { ops: [] } : ladderPlan(r, i);
    const label = s.k === 'bandpagina' && pub ? s.label + ', ' + uiText('live.public').toLowerCase() : s.label;
    const cls = `lad-step${on ? ' on' : ''}${here ? ' here' : ''}`;
    const tip = here ? `${uiText('uiLiedjes.nu')} ${hearers(k => stepOn(r, k), pub)}` : plan.why ?? `${uiText('uiOpnames.kiezenDaarnaVoor')} ${hearers(k => STEPS.findIndex(x => x.k === k) <= i, pub && i >= 3)}`;
    return `<button type="button" class="sm ${cls}" data-a="ladder" data-step="${s.k}"${here ? ' aria-current="step"' : ''}${offTip(!here && plan.why)} data-tip="${esc(tip)}">${icon(on ? 'check' : s.icon)} ${label}</button>`;
  }).join('<span class="lad-sep" aria-hidden="true"></span>');
  const release = !may('beheer') ? '' : r.release
    ? `<a class="btn sm" id="rReleased" href="/scene/bands/${app.me?.workspace.id}/r/${r.release}" data-tip="${uiAttribute('firstcard.goRelease')}">${icon('send')} ${r.release_at ? translate('publish.scheduled') : uiText('copy.released')}</a>`
    : `<button type="button" class="sm" data-a="release" data-release-take>${icon('send')} ${uiText('uiIk.uitbrengen')}</button>`;
  return `<div class="rladder" role="group" aria-labelledby="rLadH">
    <div class="lad-h"><b id="rLadH">${uiText('uiOpnames.wieHoortDit')}</b> <span class="small" id="rLadNow">${uiText('uiLiedjes.nu')} ${esc(hearers(k => stepOn(r, k), pub))}.</span></div>
    <div class="lad-steps">${steps}</div>${release}
  </div>`;
}
/** Confirm a ladder step that reaches outside the band's own circle, naming who can hear it afterwards. */
function askLadder(r: Rec, i: number): Promise<boolean> {
  const back = document.activeElement as HTMLElement | null, s = STEPS[i];
  const who = hearers(k => STEPS.findIndex(x => x.k === k) <= i, r.band_page === 'public' && i >= 3);
  return new Promise(resolve => {
    const { dialog: d, show: showForm } = formDialog('ask');
    d.className = 'dlg'; d.id = 'ladAsk'; d.setAttribute('aria-labelledby', 'ladAskT');
    d.innerHTML = `<form method="dialog"><h2 id="ladAskT">${icon(s.icon)}<span>${uiText('livepub.page')}</span></h2>
      <p><b>${esc(takeLine(nameOf(r)))}</b></p>
      <p>${translate('publish.hear')} <b>${esc(who)}</b>. ${translate('publish.sung')}</p>
      <p class="small">${uiText('uiOpnames.eenStapTerugOpDe')}</p>
      <div class="dlga"><button type="button" data-lad="no">${uiText('firstsub.cancel')}</button><button class="pri" data-lad="ok">${uiText('livepub.page')}</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: boolean) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    d.querySelector<HTMLButtonElement>('[data-lad=no]')!.onclick = () => end(false);
    d.querySelector('form')!.onsubmit = e => { e.preventDefault(); end(true) };
    d.onclose = () => end(false);
    showForm();
    d.querySelector<HTMLButtonElement>('[data-lad=ok]')!.focus();
  });
}
async function chooseStep(c: Rec, k: Step) {
  const who = owner(), i = STEPS.findIndex(s => s.k === k), plan = ladderPlan(c, i);
  if (plan.why) { toast(plan.why + '.', 4500); return }
  if (!plan.ops.length) return;
  if (plan.ops.some(o => o.on && (o.k === 'bandpagina')) && !await askLadder(c, i)) return;
  for (const o of plan.ops) {
    if (who !== owner()) return;
    if (o.k === 'bandpagina') {
      if (!await markTake(c.id, o.on ? 'bands' : '', takeLine(nameOf(c)))) break;
      c.band_page = o.on ? 'bands' : '';
      continue;
    }
    const r = await api<Record<string, boolean>>('PUT', `/api/recordings/${c.id}/${o.k}`, { on: o.on });
    if (!r.ok) { toast(r.status === 403 ? uiText('uiOpnames.alleenWieDeTakePubliceerde2') : uiText('firstsub.failed')); break }
    if (o.k === 'aanhang') { c.aanhang = !!r.j.aanhang; const l = list.find(x => x.id === c.id); if (l) l.aanhang = c.aanhang }
    else c.hub = !!r.j.hub;
  }
  toast(`${uiText('uiOpnames.dezeTakeIsNuVoor')} ${hearers(x => stepOn(c, x), c.band_page === 'public')}.`, 4500, stepAt(c) >= i ? 'nod' : undefined);
  drawMain();
}
/** Uitbrengen…: the release dialog; true once released. */
async function releaseTake(c: Rec) {
  if (!may('beheer') || c.release || !c.take || c.visibility !== 'band') return false;
  const who = owner(), opts = await releaseOptions();
  if (owner() !== who || !active() || cur?.id !== c.id || cur.release) return false;
  const rel = await releaseDialog({ id: c.id, name: takeLine(nameOf(c)), song:c.song, day: c.day, kind: c.event_kind === 'gig' ? 'live' : 'demo', own_work: !!c.own_work || c.band_page === 'public' }, undefined, opts.covers, opts.publicPage);
  if (!rel || who !== owner()) return false;
  const saved = { release: rel.id, release_at: rel.release_at };
  Object.assign(c, saved);
  if (cur?.id === c.id) Object.assign(cur, saved); // the library may have reloaded meanwhile
  return true;
}
/** A take's place as the band's reference for its song: who picked it and when. */
function refHtml(r: Rec) {
  if (!r.take) return '';
  const x = refs.find(y => y.recording === r.id && y.song === takeSong(r));
  return x ? `<p class="small rref">${icon('flag')} ${uiText('uiOpnames.deReferentieVanDeBand3')} ${esc(songTitle(x.song) || uiText('uiLiedjes.ditLiedje'))}${uiText('uiOpnames.gekozenDoor')} ${esc(x.set_by_name || 'iemand')} ${uiText('uiLiedjes.op')} ${esc(new Date(x.set_at).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }))}.</p>` : '';
}
/** Old links to a publish batch (/opnames/sessie/{batch}): its night's page, that publisher's group highlighted. */
export async function openBatch(id: number) {
  const g = await api<Batch>('GET', `/api/sessies/${id}`);
  // An evening with an appointment opens as its page (K27 step 2): the strip, that publisher's first take marked.
  const ev = g.ok ? parseNight(g.j.night)?.event : 0;
  if (g.ok && ev && full()) {
    history.replaceState(history.state, '', `${afspraakPath(ev, 'erna')}${g.j.takes?.[0] ? `&take=${g.j.takes[0]}` : ''}`);
    dispatchEvent(new PopStateEvent('popstate'));
    return;
  }
  if (g.ok && g.j.night) { await openNight(g.j.night, false, { group: id }); return }
  if (g.ok || isGone(g.status)) { showGone('session'); return }
  toast(uiText('uiOpnames.avondLadenLukteNiet'));
  await openRec(null, false); history.replaceState(null, '', libHome());
}
/** The night of a recording (store.NightKey), '' for one without a day. */
const nightOf = (r: Pick<Rec, 'day' | 'part' | 'event' | 'kind'>) => r.day && !isLoose(r) ? nightKey(r.day, r.part ?? '', r.event ?? 0) : '';
/** The recording a night page shows by default: the one to edit (edit), else the first whole recording the member sees. */
function wholeOf(n: Night, edit = false): number {
  const recs = n.rows.filter(r => !r.take), ed = edit ? n.g.recordings?.find(x => x.edit) : undefined;
  return ed?.id ?? (recs.find(r => r.visibility === 'band') ?? recs[0])?.id ?? 0;
}
/** The page's URL: the night's (with ?rec= for another recording than its default, ?groep=), or the recording's. */
function pageUrl(): string {
  if (nightUrl && nightCur) {
    const p = new URLSearchParams(nightSection?'':libQS().slice(1));
    if (cur && cur.id !== wholeOf(nightCur, editing)) p.set('rec', String(cur.id));
    if (groupHi) p.set('groep', String(groupHi));
    if (nightSection && !editing) p.set('deel',nightSection);
    const q = p.toString();
    return `/opnames/sessie/${nightCur.key}${editing ? '/bewerken' : ''}${q ? '?' + q : ''}`;
  }
  return cur ? `/opnames/${cur.id}${editing ? '/bewerken' : ''}` + libQS() : libHome();
}
function pageTitle() {
  const t = cur && (!nightUrl || !nightCur || cur.id !== wholeOf(nightCur, editing)) ? takeLine(nameOf(cur)) : nightCur ? nightTitle(nightCur.g) : uiText('rail.opnames');
  document.title = `${editing ? uiText('uiOpnames.titelBewerken', { title: t }) : t} · Akkoord`;
}
/** Opening a night reads its publications (as the sessie page did). */
function seenNight(n: Night) {
  for (const b of n.g.batches ?? []) if (n.rows.some(r => r.batch === b.id && r.unread)) {
    for (const r of n.rows) if (r.batch === b.id) { r.unread = false; patchRow(r.id, { unread: false }) }
    api('POST', `/api/sessies/${b.id}/seen`, undefined, true).then(() => { refreshRecBadge(); libChanged() });
  }
}
/**
 * The night page (/opnames/sessie/{night}): its header, its whole recording (rec: another one of the night, or a
 * take; edit: in the editor, in place), every take grouped by who published them (group: highlighted).
 */
export async function openNight(key: string, push = true, o: { edit?: boolean; rec?: number; group?: number; t?: number; following?:()=>boolean; section?:string; event?:Appointment } = {}) {
  // I09: an evening with an appointment has one page, the appointment on Erna; the library opens it there,
  // except the evening's recordings side by side (?deel=opnames), one group (?groep) or one moment (?t).
  const evening = parseNight(key)?.event;
  if (push && evening && !o.edit && !o.rec && !o.group && o.t === undefined && o.section !== 'opnames' && full()) { nav(afspraakPath(evening, 'erna')); return }
  songCur = 0;
  albumKey = '';
  if (!await flushRecording()) return;
  newForm = null; markFor = null;
  const seq=++nightRequest, who=owner();
  const current=()=>seq===nightRequest && owner()===who && active() && (!o.following||o.following());
  const section=!o.edit && !o.rec && !o.group && full() ? o.section||'' : '';
  const planning=!!parseNight(key)?.event && !!section && section!=='opnames';
  const match=planning ? undefined : await sessionGroups(key);
  if(!current())return;
  if(match){
    key=match.key;
    if(match.plan===key && match.groups?.length && !match.groups.includes(key))key=match.groups[0];
  }
  const info=parseNight(key);
  const eventID=parseNight(match?.plan||key)?.event;
  const [found,ev]=await Promise.all([
    planning ? null : loadNight(key),
    o.event ?? (eventID&&full()?appointment(eventID):undefined)
  ]);
  if(!current())return;
  const hasAlbum=!found && !ev && (await loadNights(true)).some(n=>n.key===key);
  if(!current())return;
  // A loose evening with only kladblok lines (a jam outside the agenda, kladblok.ts) is a night too.
  const hasPad=!found && !ev && !hasAlbum && !!info && !info.event && full() &&
    !!(await api<{lines:unknown[]}>('GET','/api/pad/night/'+key,undefined,true)).j?.lines?.length;
  if(!current())return;
  let n=found;
  if(!n&&info&&(ev||hasAlbum||hasPad)){
    if(ev&&!hasAlbum)key=nightKey(ev.day,ev.part,ev.id);
    n={key,rows:[],g:{...info,key,day:ev?.day??info.day,part:ev?.part??info.part,event_kind:ev?.kind,count:0,takes:0,duration:0}};
  }
  nightEvent=ev; nightMatch=match;
  nightSection=n&&(!planning||ev)?section:'';
  nightCur = n; nightUrl = !!n; groupHi = n ? o.group ?? 0 : 0;
  // Open: the player comes first (U90); on a phone the bar above it folds it to one line.
  recOpen = true;
  await loadCur(n ? o.rec || wholeOf(n, !!o.edit) || null : null, !!o.edit, o.t, o.following,current);
  if(o.following && !o.following())return;
  if (!current())return;
  if (n && !o.following && !planning) seenNight(n);
  if (push) history.pushState(null, '', pageUrl()); else if (n) history.replaceState(history.state, '', pageUrl());
  pageTitle();
  drawList(); drawMain();
  if (editing) showEditor(); else closeStudio();
  if (nightSection) $('rMain').parentElement!.scrollTop=0;
  if (groupHi) requestAnimationFrame(() => document.querySelector('#rnTakes .rl-bg.hi')?.scrollIntoView({ block: 'center' }));
}
/** Play recordings as a queue (Alles afspelen, ▶ on a take line). */
async function playIds(ids: number[], start: number, at = 0) {
  if (!ids.length) return;
  const q = P.queueState();
  if (q.at >= 0 && q.items.join() === ids.join() && q.items[q.at] === ids[start]) {
    if (at > 0) { const d = P.duration(); if (d > 0) P.seek(at * d); if (!P.isPlaying()) P.toggle() } else P.toggle();
    drawMain(); return;
  }
  let all = ids.length === 1 && overviewRows.some(r => r.id === ids[0]) ? overviewRows : await listCached();
  if (ids.some(id => !all.some(r => r.id === id))) { listAt = 0; all = await listCached() }
  const recs = ids.map(id => all.find(r => r.id === id)).filter((r): r is Rec => !!r && playable(r));
  if (!recs.length) { toast(uiText('uiOpnames.nietsOmAfTeSpelen')); return }
  const first = Math.max(0, recs.findIndex(r => r.id === ids[start]));
  P.playQueue(recs.map(toP), first);
  if (at > 0 && recs[first].duration > 0) P.seek(at * recs[first].duration);
  drawMain();
}
const canPublishSel = (r: Rec) => isMine(r) && !r.take && r.state !== 'uploading';
const changedPubs = (r: Rec) => (r.published ?? []).filter(p => p.state === 'changed' && !r.chapters.find(c => c.id === p.chapter)?.omit).length;
/** Published takes stay playable after the uploader processes the source. */
function publishedHtml(r: Rec) {
  const pubs = (r.published ?? []).filter(p => p.state !== 'withdrawn');
  if (!pubs.length) return '';
  return `<p class="small rsum reds">${icon('share')} <span>${tn('uiOpnames.nummersGepubliceerdElk', pubs.length)}${r.disk ? ` ${uiText('uiOpnames.dezeBronNeemtRuimteIn', { size: fmtBytes(r.disk) })}` : ''}</span></p>`;
}
/** Who sees a private round. */
function roundHtml(r: Rec) {
  if (r.visibility !== 'private') return '';
  const others = r.helpers.filter(h => h !== app.me?.id).map(memberName);
  if (isMine(r)) return `<p class="rnote small">${icon('eye')} ${uiText('round.mine')} ${others.length ? `${uiText('uiOpnames.jijEn')} ${esc(others.join(', '))} ${uiText('uiOpnames.zienDezeOpname')}` : uiText('uiOpnames.alleenJijZietDezeOpname')}${uiText('uiOpnames.publiceerLosseNummersVoorDe')}</p>`;
  return `<p class="rnote small">${icon('eye')} ${uiText('uiOpnames.eigenRondeVan')} ${esc(r.uploaded_by || uiText('uiOpnames.eenBandlid'))}${uiText('uiOpnames.jijKijktMee2')}${others.length ? esc(uiText('round.with', { names: others.join(', ') })) : ''}${uiText('uiOpnames.alleen2')} ${esc(r.uploaded_by || uiText('musicMsg.uploader'))} ${uiText('uiOpnames.kanHemMetDeBand')}</p>`;
}
function helpersHtml(r: Rec) {
  const others = members.filter(m => m.id !== r.uploader);
  return `<form class="rhelp" data-helpers><b class="small">${uiText('uiOpnames.wieMagMeekijkenEnHelpen')}</b>
    ${others.length ? others.map(m => `<label class="chk small"><input type="checkbox" value="${m.id}"${r.helpers.includes(m.id) ? ' checked' : ''}> ${esc(m.name)}</label>`).join('') : `<span class="small">${uiText('uiOpnames.erZijnNogGeenAndere')}</span>`}
    <div class="row"><button class="sm pri" type="submit">${uiText('firstcard.save')}</button><button class="sm" type="button" data-a="helpers">${uiText('firstcard.close')}</button></div></form>`;
}
/** May this member start a failed step again (the server checks too)? */
const mayRetry = (r: Rec) => isMine(r) || r.helpers.includes(app.me?.id ?? -1);
let workOpen: boolean | null = null;
let workId = 0;
/** Verwerking: what the server does for this recording, step by step. Never where it runs. */
function jobsHtml(r: Rec) {
  if (r.id !== workId) { workId = r.id; workOpen = null }
  // The generic job stream never decides whether a parts failure is visible.
  const js: Work[] = (jobsOf.get(r.id) ?? r.jobs ?? []).filter(j => j.kind !== 'parts' && (full() || !j.kind.startsWith('align')));
  const parts = partsProgress(r.id);
  if (parts) js.push(parts);
  if (!js.length) return '';
  const bad = js.some(j => j.state === 'failed'), busy = js.some(j => j.state === 'queued' || j.state === 'running');
  const rows = processingRows(js).map(({ step: j, count }) => {
    const st = stepOf(j.kind), retry = j.state === 'failed' && RETRY_KINDS.includes(j.kind);
    const name = j.kind === 'publish' && j.result ? uiText('uiOpnames.stapKlaar', { step: st.name, n: j.result }) : count > 1 ? `${st.name} (${tn('uiOpnames.aantalHoofdstukken', count)})` : st.name;
    return `<li data-kind="${esc(j.kind)}" data-state="${j.state}"><span class="rwk-n" data-tip="${esc(st.tip)}">${icon(j.state === 'failed' ? 'warn' : j.state === 'done' ? 'check' : 'auto')} ${esc(name)}</span><span class="rwk-s">${esc(stateNL(j))}</span>
      ${j.kind === 'parts' && parts?.retry ? `<button type="button" class="sm" data-parts-for="${r.id}" data-parts-retry>${uiText('learn.retry')}</button>` : ''}
      ${retry ? (mayRetry(r) ? `<button class="sm" data-a="jobretry" data-kind="${esc(j.kind)}">${uiText('learn.retry')}</button>` : `<span class="small rwk-h">${esc(r.uploaded_by || uiText('uiOpnames.deUploader'))} ${uiText('uiOpnames.kanHetOpnieuwProberen')}</span>`) : ''}</li>`;
  }).join('');
  return `<details class="rwork"${workOpen ?? bad ? ' open' : ''}><summary>${icon(bad ? 'warn' : 'auto')} Verwerking · ${esc(summaryNL(js))}</summary>
    <ul>${rows}</ul>${busy || bad ? `<p class="small">${uiText('uiOpnames.jeKuntAlLuisterenNaar')}</p>` : ''}</details>`;
}
/** The uploaded file as the server measured it. */
function metaHtml(r: Rec) {
  const meta = r.meta?.codec ? [r.meta.codec.toUpperCase(), r.meta.rate ? `${(r.meta.rate / 1000).toString().replace('.', ',')} kHz` : '', r.meta.channels ? (r.meta.channels === 1 ? 'mono' : r.meta.channels === 2 ? 'stereo' : `${r.meta.channels} kanalen`) : '', r.meta.bitrate ? `${Math.round(r.meta.bitrate / 1000)} kb/s` : ''].filter(Boolean).join(' · ') : '';
  return meta ? `<span data-tip="${uiAttribute('uiOpnames.hetGeuploadeBestandGemetenDoor')}">${esc(meta)}</span>` : '';
}
async function retryJob(r: Rec, kind: string) {
  const res = await api<Job>('POST', `/api/recordings/${r.id}/jobs/${kind}/retry`, undefined, true);
  if (res.ok) {
    // A live event may already have brought a newer state of the same job.
    const all = jobsOf.get(r.id) ?? r.jobs ?? [], prev = all.find(x => x.id === res.j.id);
    if (!prev || prev.state === 'failed') jobsOf.set(r.id, [...all.filter(x => x.id !== res.j.id), { ...res.j, recording: r.id }].sort((a, b) => a.id - b.id));
    workOpen = true; drawJobs(); toast(uiText('uiOpnames.opnieuwGestart'), 3000, 'nod'); return;
  }
  toast(res.status === 429 ? uiText('uiOpnames.datProbeerdeJeNetAl') : res.status === 409 ? uiText('uiOpnames.erIsHierNietsMeer') : uiText('firstsub.failed'), 5000);
  if (res.status === 409) {
    const g = await api<Rec>('GET', `/api/recordings/${r.id}`, undefined, true);
    if (g.ok && cur?.id === r.id) { cur.jobs = g.j.jobs; jobsOf.delete(r.id); drawJobs() }
  }
}
function drawJobs() { const el = document.getElementById('rJobs'); if (el && cur) el.innerHTML = jobsHtml(cur) }

const exRec = (r: Rec): ExRec => ({ id: r.id, name: takeLine(nameOf(r)), day: r.day, size: r.size, type: r.type, duration: dur(), chapters: r.chapters.map(c => ({ ...c, title: takeLine(chName(c)) })), skips: r.skips, short: r.short ?? null, file: ups.get(r.id)?.file, srv: caps.ffmpeg });

// Only a clean, still-current head may be reverted. The regular PUT validates
// permissions, marker bounds, links and the revision. Never offer to force a
// failed inverse through a conflict dialog.
function mountReview() {
  checkReview();
  const el=document.querySelector<HTMLElement>('#rnRec .rc-badge'), r=cur;
  if (!el || !r) return;
  const who=owner();
  const current=()=>cur===r && active() && owner()===who;
  const canReview=()=>!saving && !dirty && !unresolved;
  void changeBadge(el,r,{
    current,canReview,title:songTitle,
    play:doc=>toP({...r,...doc}),
    save:async (doc,rev)=>{
      if(!current() || !canReview() || rev!==r.rev)return false;
      const res=await api<Rec>('PUT','/api/recordings/'+r.id,bodyOf({...r,...doc,rev},false),true);
      if(!res.ok){
        toast(res.status===409?uiText('uiOpnames.deOpnameIsIntussenGewijzigd3'):uiText('uiOpnames.terugzettenIsNietGeluktControleer'),6500);
        return false;
      }
      if(current() && canReview() && r.rev===rev){
        Object.assign(r,res.j,{peaks:res.j.peaks?.length?res.j.peaks:r.peaks});
        resetHistory();redraw();libChanged();
      }
      return true;
    }
  });
}
/** Draws the page; a comment being typed keeps its focus and caret through it (keepTyping). */
function drawMain() { keepTyping(drawPage) }
function drawPage() {
  checkReview();
  const m = document.getElementById('rMain');
  if (!m) return;
  $('vRec').classList.toggle('has-rec', !!(cur || newForm || nightCur || albumKey || songCur));
  $('vRec').classList.toggle('lib-off', libOff);
  $('vRec').classList.toggle('session-view',!!(nightUrl && nightCur && nightSection && !editing && !newForm && !albumKey));
  if (!editing) parkEditor();
  if (newForm) {
    if(liveId()){
      m.innerHTML=recorderHtml(liveId());
      return;
    }
    m.innerHTML = formHtml();
    const ready = fillFormEvents();
    if (new URLSearchParams(location.search).has('microfoon')) void ready.then(() => {
      const button = m.querySelector<HTMLButtonElement>('[data-a=record]');
      button?.focus({preventScroll:true}); button?.scrollIntoView({block:'center'});
    });
    return;
  }
  if (albumKey) { m.innerHTML = albumPageHtml(albumKey); mountAlbumPage(m); return }
  if (songCur && !cur && !nightCur) { drawSongPane(m); return }
  if (!cur && !nightCur) { m.innerHTML = emptyHtml(); return }
  drawNight(m);
}
/**
 * Opnames → Liedjes → a song: the song's one takes panel (songRecordings, the same as Bronnen → Luisteren on the
 * song page) with its growth line, next to the list on a desk, the whole page on a phone.
 */
function drawSongPane(m: HTMLElement) {
  if (m.querySelector(`:scope > #rSongPane[data-song="${songCur}"]`)) return;
  const s = songs.find(x => x.id === songCur), st = STATUS_NL[s?.status ?? ''];
  m.innerHTML = `<div id="rSongPane" class="rsongpane" data-song="${songCur}">
    <div class="rsp-head"><a class="rsp-back small" href="${libHome()}">${icon('left')} ${uiText('rail.opnames')}</a>
      <p class="small rsp-kick">${uiText('uiLiedjes.liedje')}${st ? ' · ' + esc(st) : ''}</p><h2>${esc(s?.title || uiText('uiLiedjes.liedje'))}</h2>
      <a class="small" href="/liedjes/${songCur}">${uiText('uiOpnames.naarHetLiedje')}</a>${full() ? ` <button class="sm rsp-work" data-sa="work" aria-label="${uiAttribute('songs.workLabel')}" data-tip="${uiAttribute('uiOpnames.ditLiedjeOpJeEigen')}">${icon('list')}<span class="lbl"> ${uiText('uiOpnames.werklijst')}</span></button>` : ''}</div>
    <div class="sRecs" id="rSongRecs"></div></div>`;
  // J40a: the song, heard, on my own werklijst in one tap (U90's take action, for the song as a whole).
  const song = songCur;
  m.querySelector<HTMLButtonElement>('.rsp-work')?.addEventListener('click', () => void practiceLater(song));
  void songRecordings(m.querySelector<HTMLElement>('#rSongRecs')!, songCur, 0, undefined, { sel: songSel });
}
/**
 * The moment of this take to practise (M45, A2 BC-8): while it plays here,
 * the loop or the playhead, with the section from the take's timing when the
 * band set one; null when it was not played (the song goes on as before).
 */
async function momentOf(c: Rec): Promise<Moment | null> {
  const loop = mine() ? P.currentLoop() : null, at = mine() ? P.pos() : 0, ch = c.chapters[0];
  if (!loop && !(at > 0.5)) return null;
  let spans: { start: number; end: number; name: string }[] = [];
  const id = ch?.version || takeSong(c);
  if (ch?.id && id) {
    const [a, s] = await Promise.all([api<{ items?: Alignment[] }>('GET', `/api/songs/${id}/alignments`, undefined, true), api<{ body: string }>('GET', `/api/songs/${id}`, undefined, true)]);
    const al = a.ok ? a.j.items?.find(x => x.source === `take:${c.id}:${ch.id}`) : undefined;
    const blocks = al && !al.stale ? (al.blocks.length ? al.blocks : al.proposal?.blocks ?? []) : [];
    if (blocks.length && s.ok) spans = performanceSpans(parseSong(s.j.body), blocks, P.duration(), true);
  }
  return takeMoment(c.id, at, P.duration() || c.duration, loop, spans);
}
/** "Speel dat moment" on the werklijst (M45): the take from its start to its end, again and again, in the mini player. */
export async function playMoment(take: number, start: number, end: number): Promise<boolean> {
  listAt = 0;
  const r = (await listCached()).find(x => x.id === take && x.state !== 'uploading');
  if (!r) return false;
  P.playQueue([{ ...toP(r), qs: start, qe: end }]);
  return true;
}
const STATUS_NL: Record<string, string> = uiTable(() => ({ suggestie: uiText('songs.stSuggestie'), uitzoeken: uiText('songs.stUitzoeken'), oefenen: uiText('songs.stOefenen'), klaar: uiText('songs.stKlaar') }));
/** The editor waits, hidden, outside the page while nobody edits (redrawing the page must not take it along). */
function parkEditor() { const ed = document.getElementById('recEd'); if (ed && ed.parentElement !== $('vRec')) $('vRec').append(ed) }
/**
 * The one session page, top to bottom: the night's header (cover and album slots), its whole recording (the
 * player; the editor in its place while editing; one line on a phone until tapped), then every take of the night
 * grouped by who published it. A recording without a night is the same page without the night's parts.
 */
function drawNight(m: HTMLElement) {
  let pg = m.querySelector<HTMLElement>(':scope > #rNight');
  if (!pg) {
    m.innerHTML = `<div id="rNight" class="rnight"><div id="rnHead"></div><div id="rnSession"></div><div id="rnMedia"></div>
      <section id="rnRec" class="rn-rec" aria-label="${uiAttribute('firstcard.recording')}"></section><section id="rnTakes" class="rn-takes" aria-label="${uiAttribute('landing.hTakes')}"></section></div>`;
    pg = m.querySelector<HTMLElement>('#rNight')!;
  }
  pg.classList.toggle('editing', editing);
  pg.classList.toggle('rec-open', recOpen);
  pg.classList.toggle('take-open', !!cur?.take && recOpen && !editing);
  pg.classList.toggle('has-night', !!nightCur);
  const section=nightUrl&&!editing ? nightSection : '';
  const planning=section && section!=='opnames';
  pg.classList.toggle('session-plan',!!planning);
  objectHead(pg, headSpec());
  mountSession($('rnSession'),editing?'':nightCur?.key||'',section,nightEvent,nightMatch);
  drawNightParts();
  // The night's photo album (media.ts) under its header: mounted once per night, so redraws keep it.
  const md = $('rnMedia'), mk = planning?'':nightCur?.key ?? '';
  if (md.dataset.key !== mk) { md.dataset.key = mk; md.innerHTML = mk ? albumHtml(mk) : ''; if (mk) mountAlbums(md) }
  const slot = $('rnRec');
  slot.hidden = !cur;
  if (!cur) { slot.innerHTML = ''; return }
  if (editing) { mountReview(); const ed = $('recEd'); if (ed.parentElement !== slot) { slot.innerHTML = ''; slot.append(ed); requestAnimationFrame(() => slot.scrollIntoView({ block: 'start' })) } return }
  slot.innerHTML = `${continueHtml(cur.id)}${cur.continuation_of?`<a class="small" href="/opnames/${cur.continuation_of}">${icon('back')} ${uiText('uiOpnames.vorigeOpname')}</a>`:''}${recBarHtml(cur, nightCur)}<div class="rn-body" id="rnBody">${cur.state === 'uploading' ? uploadingHtml(cur) : playerHtml(cur)}</div>`;
  if (cur.state === 'uploading') { const u = ups.get(cur.id); if (u) upProgress(u); anProgress(cur.id); return }
  anProgress(cur.id);
  mountReview();
  setupCanvas();
  tickUI();
  paintRecordingPoint();
  const mf = m.querySelector<HTMLInputElement>('[data-mkf] input'); if (mf) mf.focus();
}
/**
 * The page's object header on a phone (objectpage.ts): the session or the take as its title, back to where you
 * came from (else the night page, the afspraak's Erna, Agenda → Geweest or Opnames), and ⋯ with what the phone folds away: the session's actions
 * (Takes beoordelen, Alles afspelen, Bron bewerken, Archiveren, Opname toevoegen, Ook voor aanhang) and the
 * recording's or take's own (Bewerken, Bewaard, Downloaden, Referentie, A/B, Meer).
 */
function headSpec(): ObjectHead {
  const n = nightCur, r = cur;
  const when = (g: { day?: string; part?: string; event_kind?: string }) => nightName(g);
  const take = !!r && (r.take || !n || r.id !== wholeOf(n, editing));
  const more = () => sheetItems(take);
  if (take && r) return {
    title: takeLine(nameOf(r)), sub: [r.take ? uiText('context.take') : '', n ? when(n.g) : fmtDay(r.day, { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · '),
    back: n ? nightHref(n.key, full()) : '/opnames', backLabel: n ? (parseNight(n.key)?.event && full() ? uiText('onehome.theNight') : when(n.g)) : uiText('rail.opnames'), more, moreLabel: r.take ? uiText('context.takeMore') : uiText('uiOpnames.meerBijDezeOpname'),
  };
  if (n) return {
    title: when(n.g), sub: [PARTS[n.g.part ?? ''], n.g.setlist_name, nightMeta(n)].filter(Boolean).join(' · '),
    back: parseNight(n.key)?.event && full() ? afspraakPath(parseNight(n.key)!.event!, 'erna') : '/opnames?tab=momenten', backLabel: parseNight(n.key)?.event && full() ? uiText('onehome.theNight') : uiText('agenda.past'), more, moreLabel: uiText('uiOpnames.meerVanDezeAvond'),
  };
  return { title: r ? takeLine(nameOf(r)) : uiText('firstcard.recording'), back: '/opnames', backLabel: uiText('rail.opnames'), more, moreLabel: uiText('uiOpnames.meerBijDezeOpname') };
}
/** The sheet: the controls the phone hides, grouped, each tapping the page's own control. */
function sheetItems(take: boolean): CtxItem[] {
  const out: CtxItem[] = [], seen = new Set<string>();
  const q = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
  const group = (label: string, els: HTMLElement[], extra: CtxItem[] = []) => {
    const items = [...els.map(e => proxyItem(e)), ...extra].filter(i => i !== '-' && i.label && !seen.has(i.label) && !!seen.add(i.label));
    if (items.length) out.push({ label }, ...items);
  };
  const recording = [...q('#rnBody .rbar > :is(button,a):not([data-a=more],[data-a=practiceTake],[data-a=alongTake],.rfav,.pri)'), ...q('#rnBody .rmore > :is(button,a)')];
  group(take ? (cur?.take ? uiText('context.take') : uiText('firstcard.recording')) : uiText('firstcard.recording'), take ? [...recording, ...q('#rnRec .rn-pick > button')] : recording);
  const aanhang = document.querySelector<HTMLInputElement>('#rnMedia input[data-m=aanhang]');
  group(uiText('uiOpnames.avond'), [...q('#rnHead .rbar > :is(button,a):not(.rn-same-edit)'), ...q('#rnSession .sessUpload > :is(a,button)')],
    aanhang ? [{ label: uiText('uiOpnames.ookVoorAanhang'), icon: 'heart', on: aanhang.checked, run: tapNow(aanhang) }] : []);
  return out;
}
/** The header and the takes (the player's state changed, the night was published to): the recording stays as it is. */
function drawNightParts() {
  const h = document.getElementById('rnHead'), tk = document.getElementById('rnTakes');
  if (!h || !tk) return;
  const n = nightCur, playing = P.isPlaying() ? P.playing()?.id ?? 0 : 0;
  h.innerHTML = n && !n.rows.length ? `<div class="rnhead"><h2>${esc(nightTitle(n.g))}</h2></div>` : n ? nightHtml(n, judgeButton(n.key) + (isTonight(n.key, new Date()) && !recorderBusy() ? shotButton(n.key) : '')) : '';
  if (n) {
    fillChips(h);
    // Keep the session shortcut when the current player shows a different
    // take or is collapsed. Never offer the same editor twice.
    const edit = h.querySelector<HTMLElement>('[data-sa="edit"]');
    if (edit && +edit.dataset.id! === cur?.id && !cur.read_only) edit.classList.add('rn-same-edit');
  }
  tk.innerHTML = n && n.rows.some(r => r.take) ? `<h3 class="rn-h">${uiText('landing.hTakes')}</h3>${nightTakesHtml(n, cur?.take ? cur.id : playing, groupHi)}` : '';
  const b = document.querySelector<HTMLElement>('#rnRec .rn-play'); if (b) b.innerHTML = icon(mine() && P.isPlaying() ? 'pause' : 'play');
}
/** The recording's line: on a phone the collapsed recording (play, what, length, chapters); the night's recordings to pick. */
function recBarHtml(r: Rec, n: Night | null) {
  const whole = n ? n.rows.filter(x => !x.take) : [];
  const what = r.pupil ? uiText('lbinbox.pupilTake') : isLoose(r) ? recordingKind(r) : r.take ? uiText('context.take') : isSource(r) ? uiText('uiLiedjes.bron') : uiText('uiOpnames.heleOpname');
  const chs = !r.take && !isLoose(r) && r.chapters.length ? `${r.chapters.length} ${r.chapters.length === 1 ? 'hoofdstuk' : 'hoofdstukken'}` : '';
  const facts = [what, r.duration ? clock(r.duration) : '', chs, r.channels ? (r.channels===1?'1 ingangskanaal':r.channels+' ingangskanalen') : ''].filter(Boolean).join(' · ');
  const pick = whole.length > 1 || (r.take && whole.length) ? `<span class="rn-pick" role="group" aria-label="${uiAttribute('uiOpnames.deOpnamesVanDezeAvond')}">${whole.map(x => `<button class="sm" data-a="npick" data-id="${x.id}" aria-pressed="${x.id === r.id}" data-tip="${esc(x.name || uiText('firstcard.recording'))}">${icon(isSource(x) ? 'wave' : 'listen')} ${isSource(x) ? uiText('uiLiedjes.bron') : uiText('uiOpnames.heleOpname')}${whole.length > 1 ? `: ${esc(x.name || uiText('firstcard.recording'))}` : ''}</button>`).join('')}</span>` : '';
  return `<div class="rn-bar"><button class="sm rn-play" data-a="play" aria-label="${uiAttribute('uiOpnames.afspelenOfPauzeren')}">${icon(mine() && P.isPlaying() ? 'pause' : 'play')}</button>
    <button class="rn-tog" data-a="nrec" aria-expanded="${recOpen}" data-tip="${recOpen ? uiAttribute('copy.fold') : uiAttribute('uiOpnames.spelerEnHoofdstukkenTonen')}"><span class="rn-what"><b>${esc(facts)}</b> <span class="small">${esc(takeLine(nameOf(r)))}</span></span>${icon('down')}</button>${pick}</div>`;
}
/** Redraw after the open recording's data changed elsewhere (save result, live). */
function redraw() { if (cur) P.sync(toP(cur)); drawMain(); studioChanged() }

// Do not let a queued correction follow the user into a different recording.
async function flushRecording() {
  const c = cur, version = replaced;
  if (saving) await saving;
  if (cur !== c) return false;
  if (dirty) await save();
  return version === replaced && cur === c && !dirty && !saving;
}

/** Load recording id as the page's recording (cur): the player takes it when idle; edit: for the editor. */
async function loadCur(id: number | null, edit: boolean, t?: number, following?:()=>boolean, current?:()=>boolean) {
  const load=++curLoad; if(!entering)heldCue=false;
  let done=false;
  try { done=await readCur(id, edit, t, following, current) }
  finally {
    if (load === curLoad) {
      curLoad = 0;
      const held = heldCue; heldCue = false;
      if (done && held && mine()) selectedAt(P.pos());
    }
  }
}
async function readCur(id: number | null, edit: boolean, t?: number, following?:()=>boolean, current?:()=>boolean): Promise<boolean> {
  selectedTime=undefined;
  if (cur?.id !== id) { helpersOpen = false; moreOpen = false }
  if (id === null) { cur = null }
  else {
    if (cur?.id !== id) exportOpen = false;
    useCommentHost(null); // the take page's own lane and composer, also after the song dock borrowed them
    let [r] = await Promise.all([api<Rec>('GET', `/api/recordings/${id}`), loadComments(id)]);
    // A small upload can finish while this first read waits on comments.
    // Its old uploading snapshot would prevent applyAnalysis from saving.
    if (r.ok && r.j.state === 'uploading' && ups.get(id)?.done) r = await api<Rec>('GET', `/api/recordings/${id}`);
    // The upload finished before this page had its recording (on a busy server the first read can
    // even answer after /complete): the editor opens here, once, as it would have at completion.
    const up = ups.get(id);
    if (up?.done && !up.opened && r.ok && r.j.state !== 'uploading' && isSource(r.j) && !isLoose(r.j)) { up.opened = true; edit = true }
    if(following && !following())return false;
    if(current&&!current())return false;
    if(following && (!r.ok || r.j.visibility!=='band')){
      cur=null; toast(uiText('uiOpnames.nietBeschikbaar')); return false;
    }
    cur = r.ok ? r.j : null;
    if (cur && !cur.peaks?.length) cur.peaks = undefined;
  }
  editing = !!cur && edit && cur.state !== 'uploading';
  if (cur && !mine()) {
    idleT = 0; zoom = 1; viewStart = 0;
    // An idle player takes the recording you open; one that is playing keeps playing until you press play here.
    if (!following && !P.isPlaying() && playable(cur)) P.loadRec(toP(cur), ups.get(cur.id)?.url ?? '');
  } else if (cur && !following) P.sync(toP(cur));
  P.setViewing(cur?.id ?? 0);
  resetHistory();
  if (cur && !following) { markSeen(cur); jobsOf.delete(cur.id); repairEdges() }
  if (t !== undefined && Number.isFinite(t)) {
    if (!following) seek(t); else if (!mine()) idleT=t;
  }
  return true;
}
/** A recording (/opnames/{id}): on its night's page, in the recording's place (a take highlighted among the takes). */
export async function openRec(id: number | null, push = true, t?: number, edit = false, following?:()=>boolean) {
  // Loading a take retargets the idle player, which can reflow its current
  // controls before the request completes and clamp the night scroll offset.
  const keepNight = push && nightCur && nightUrl ? keepScroll('.recm') : undefined;
  albumKey = ''; songCur = 0;
  if (!await flushRecording()) return;
  const request=++nightRequest, who=owner();
  const current=()=>request===nightRequest && owner()===who && (!following||following());
  nightSection=''; nightEvent=undefined; nightMatch=undefined;
  newForm = null; markFor = null; nightUrl = false; groupHi = 0;
  await loadCur(id, edit, t, following,current);
  if(!current())return;
  // A pupil's take (S98 P5) belongs to no night of the band: never a night's header or takes.
  const key = cur && !cur.pupil ? nightOf(cur) : '';
  if (!key) nightCur = null;
  else {
    const [n,match]=await Promise.all([nightCur?.key===key?nightCur:loadNight(key),sessionGroups(key)]);
    if(!current())return;
    nightCur=n; nightMatch=match;
  }
  recOpen = !!cur;
  if (push) {
    history.pushState(null, '', pageUrl());
    keepNight?.();
  }
  pageTitle();
  drawList(); drawMain();
  if (editing) showEditor(); else closeStudio();
}

// ---------- the editor (recstudio.ts) ----------
function showEditor() {
  if (!cur) return;
  if (!dayEvents.has(cur.day)) void fillEvents(cur);
  openStudio();
  mountReview();
}
/** The planner's events for r's day reach the editor's Afspraak list, unless the day changed meanwhile. */
async function fillEvents(r: Rec) {
  const day = r.day;
  await eventsOn(day);
  if (cur === r && r.day === day) studioChanged();
}
/** A new (valid) day: the old day's event, and the setlist that came with it, no longer apply. */
function changeDay(day: string) {
  const c = cur;
  if (!c || !editing || !validDay(day) || c.day === day) return;
  c.day = day; c.event = 0; c.event_kind = undefined;
  if (!c.own_setlist) { c.setlist = undefined; c.setlist_name = undefined }
  queueSave(); drawList();
  studioChanged();
  void fillEvents(c);
}
/** Bewerken: the page switches to edit mode in place (the editor in the recording's place; a full window on a phone). */
function enterEditor() {
  if (!cur || cur.state === 'uploading') return;
  editing = true; recOpen = true;
  history.pushState(null, '', pageUrl());
  pageTitle();
  P.sync(toP(cur));
  drawMain();
  showEditor();
}
/** Klaar / Terug, or the route went elsewhere: back to listening (saving what is left). */
export function leaveEditor(push = true) {
  if (!editing) { closeStudio(); return }
  editing = false;
  closeStudio();
  parkEditor();
  if (dirty) save();
  if (cur) { P.sync(toP(cur)); if (push) history.pushState(null, '', pageUrl()); pageTitle() }
  drawList(); drawMain();
}

// ---------- playback UI ----------
function repeatLabel(loop: ReturnType<typeof P.currentLoop>) {
  return icon('repeat') + ' ' + (loop ? `<span class="rtime">${clock(loop.start)}–${clock(loop.end)}</span>` : uiText('uiLiedjes.herhalen'));
}
function stepCh(dir: 1 | -1) {
  if (!cur || !ensure()) return;
  if(!P.step(dir) && dir>0)toast(uiText('uiOpnames.ditIsHetLaatsteHoofdstuk'));
}
/** Time, chapter and playhead (the player's clock, or the idle position). */
function tickUI() {
  if (!cur || !active()) return;
  const d = dur(), t = now();
  const tm = document.getElementById('rTime'); if (tm) tm.textContent = `${clock(t)} / ${clock(d)}`;
  const i = chapterAt(t, cur.chapters);
  const nw = document.getElementById('rNow'); if (nw) nw.textContent = i >= 0 ? cur.chapters[i].title : '';
  document.querySelectorAll('#rChaps > li[data-i]').forEach(li => li.classList.toggle('now', +(li as HTMLElement).dataset.i! === i));
  const pb = document.getElementById('rPlay'), on = mine() && P.isPlaying();
  if (pb && pb.dataset.on !== String(on)) { pb.dataset.on = String(on); pb.innerHTML = icon(on ? 'pause' : 'play') }
  // keep the playhead in view when zoomed
  if (zoom > 1 && on && !loopDraft) { const w = d / zoom; if (t < viewStart || t > viewStart + w) viewStart = Math.max(0, Math.min(d - w, t - w * 0.1)) }
  drawWave();
  barTick();
}
function toggleLoop() {
  if (!cur || !ensure()) return;
  // The same Herhaal sectie as everywhere: the chapter playing, from its start; again plays on.
  if (P.repeatSection() === undefined) { toast(uiText('uiOpnames.sleepOverDeGolfvormOm')); return }
  drawMain();
}
function startMark() {
  if (!cur) return;
  const t = now(), i = chapterAt(t, cur.chapters);
  if (i < 0) { toast(uiText('uiOpnames.eenMarkeringHoortBijEen')); return }
  markFor = { ch: i, t };
  drawMain();
}
async function toggleFav(c: RChapter) {
  if (!cur || !c.song) return;
  const vs = votesFor(c), mineVote = vs.some(v => v.member === app.me?.id);
  if (mineVote) {
    const r = await api('DELETE', `/api/recordings/takes?song=${c.song}`);
    if (r.ok) takes = takes.filter(v => !(v.member === app.me?.id && v.song === c.song));
  } else {
    if (!c.id) { dirty = true; await save() } // chapters made before ids existed get one on the next save
    const ch = cur.chapters.find(x => x.start === c.start && x.song === c.song) ?? c;
    if (!ch.id) { toast(uiText('uiOpnames.opslaanLukteNietProbeerHet')); return }
    const r = await api<TakeVote[]>('PUT', '/api/recordings/takes', { song: ch.song, recording: cur.id, chapter: ch.id });
    if (!r.ok) { toast(uiText('firstsub.failed')); return }
    takes = [...takes.filter(v => v.song !== ch.song), ...r.j];
    toast(`${uiText('uiOpnames.jouwFavorieteTakeVan')} ${songTitle(ch.song) || uiText('uiLiedjes.ditLiedje')}.`, 3000, 'nod');
  }
  drawMain();
}

// ---------- waveform ----------
const LANE = 22; // chapter lane height (CSS px)
let cv: HTMLCanvasElement | null = null, loopDraft: Span | null = null;
const win = () => { const d = dur(), w = d / zoom; viewStart = Math.max(0, Math.min(viewStart, d - w)); return [viewStart, viewStart + w] as const };
const xOf = (t: number, W: number) => { const [a, b] = win(); return ((t - a) / (b - a || 1)) * W };
const tOf = (x: number, W: number) => { const [a, b] = win(); return a + (x / W) * (b - a) };

function setupCanvas() {
  cv = document.getElementById('rCanvas') as HTMLCanvasElement;
  if (!cv) return;
  const lane = document.getElementById('rCl')!;
  const enabled = () => !!cur && !!dur() && !bandMoving();
  // A click is a moment; a drag along the lane a stretch, and the ghost pin at a desk (S82, lanes.ts).
  lane.onclick = e => {
    if ((e.target as HTMLElement).closest('[data-cm],[data-mm]') || !enabled()) return;
    const box = lane.getBoundingClientRect();
    compose(tOf(Math.max(0, Math.min(box.width, e.clientX - box.left)), box.width));
  };
  bindCommentLane(lane, enabled, (x, w) => tOf(x, w));
  laneKey = '';
  loopDraft = null;
  waveGestures(cv, (e, box) => {
    const d = dur(), w = box.width;
    if (!cur || !d) return;
    const [a, b] = win(), span = b - a;
    const time = (x: number) => a + x / w * span;
    const edges = snapPoints(cur.chapters);
    const edge = (x: number) => snap(time(x), edges, 8 / w * span);
    const start = edge(e.clientX - box.left);
    const range = (x: number) => loopRange(start, edge(x), d);
    const scrub = (x: number) => {
      if (!ensure()) return;
      if (P.currentLoop()) P.setLoop(null);
      seek(time(x));
    };
    return {
      head: xOf(now(), w),
      preview(x, mode) {
        if (mode === 'scrub') scrub(x);
        if (mode === 'loop') { loopDraft = range(x); drawWave() }
      },
      pan(from, to, scale) {
        zoom = Math.max(1, Math.min(maxZoom(d), d / span * scale));
        viewStart = time(from) - to / w * d / zoom;
        drawWave();
      },
      cancel() { loopDraft = null; drawWave() },
      finish(x, mode) {
        loopDraft = null;
        const loop = mode === 'loop' && range(x);
        if (!loop) { scrub(x); return }
        if (!ensure()) { drawWave(); return }
        P.setLoop(loop); seek(loop.start); drawMain();
      },
    };
  });
  // Ctrl/Cmd + wheel (or a pinch on a trackpad) zooms where the pointer is. Zoomed in, any scroll
  // pans the waveform; zoomed out completely the page scrolls as usual (viewport.ts).
  cv.onwheel = e => {
    if (!cur || !dur()) return;
    const W = cv!.clientWidth, d = dur(), v = { start: viewStart, span: d / zoom };
    const n = V.wheel(v, { dx: e.deltaX, dy: e.deltaY, zoom: e.ctrlKey || e.metaKey, shift: e.shiftKey, lines: e.deltaMode === 1 }, e.offsetX, W, d, d / maxZoom(d));
    if (!n) return;
    e.preventDefault();
    zoom = d / n.span; viewStart = n.start; drawWave();
  };
  drawWave();
}

/** The quietest point near t (server peaks if any, else the stored overview), or t. */
async function quietNear(t: number, on = snapOn): Promise<number> {
  if (!cur || !on) return t;
  const id = cur.id, env = await envelope(id, t - 1.6, t + 1.6);
  if (env) return snapQuiet(t, env);
  const pk = cur.peaks, d = dur();
  if (!pk?.length || !d) return t;
  const n = pk.length / 2;
  return snapQuiet(t, { start: 0, step: d / n, values: Array.from({ length: n }, (_, i) => Math.max(Math.abs(pk[2 * i]), Math.abs(pk[2 * i + 1])) / 128) });
}
let hatch: CanvasPattern | null = null, laneKey = '';
// Let a label squeeze a little before shortening it. Keep a bare number
// for very short chapters. The chapter list always has the full title.
function laneLabel(g: CanvasRenderingContext2D, number: number, title: string, width: number) {
  const full = `${number}. ${title}`;
  if (width <= 0) return '';
  if (g.measureText(full).width <= width * 1.14) return full;
  const chars = Array.from(full);
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (g.measureText(chars.slice(0, mid).join('') + '…').width <= width) lo = mid;
    else hi = mid - 1;
  }
  return lo > String(number).length + 2 ? chars.slice(0, lo).join('').trimEnd() + '…' : String(number);
}

function drawWave() {
  if (!cv || !cv.isConnected || !cur) return;
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr) }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const d = dur();
  if (!d) return;
  const [wa, wb] = win(), key = `${wa.toFixed(2)}|${wb.toFixed(2)}|${W}`;
  const lane = document.getElementById('rCl');
  if (lane && key !== laneKey) { laneKey = key; drawLanes(lane, cur ? marksLaneHtml(cur.id, wa, wb) : '') }
  const cs = getComputedStyle(cv), ink = cs.color, mut = getComputedStyle(cv.parentElement!).color;
  const top = LANE + 2, bottom = H - 6, mid = (top + bottom) / 2, amp = (bottom - top) / 2;
  if (!hatch) {
    const p = document.createElement('canvas'); p.width = p.height = 8;
    const pg = p.getContext('2d')!; pg.strokeStyle = 'rgba(128,128,128,.45)'; pg.lineWidth = 1.5;
    pg.beginPath(); pg.moveTo(0, 8); pg.lineTo(8, 0); pg.moveTo(-2, 2); pg.lineTo(2, -2); pg.moveTo(6, 10); pg.lineTo(10, 6); pg.stroke();
    hatch = g.createPattern(p, 'repeat');
  }
  // skipped parts: hatched
  for (const s of cur.skips) { const a = xOf(s.start, W), b = xOf(s.end, W); if (b < 0 || a > W) continue; g.fillStyle = hatch!; g.fillRect(a, top, b - a, bottom - top) }
  // the loop
  const loop = loopDraft ?? (mine() ? P.currentLoop() : null);
  if (loop) { const a = xOf(loop.start, W), b = xOf(loop.end, W); g.fillStyle = 'rgba(47,158,68,.16)'; g.fillRect(a, top, b - a, bottom - top); g.fillStyle = '#2f9e44'; g.fillRect(a - 1, top, 2, bottom - top); g.fillRect(b - 1, top, 2, bottom - top) }
  // waveform: the stored overview, or a finer server level when zoomed in
  const inSkip = (t: number) => cur!.skips.some(s => t >= s.start && t < s.end);
  drawPeaks(g, { id: cur.id, peaks: cur.peaks, duration: d, W, mid, amp, seconds: wb - wa, at: x => [tOf(x, W), tOf(x + 1, W)],
    paint: t => { const k = inSkip(t); g.fillStyle = k ? mut : ink; g.globalAlpha = k ? 0.45 : 0.85 } });
  // chapters lane
  g.font = '600 12px Inter, system-ui, sans-serif'; g.textBaseline = 'middle';
  cur.chapters.forEach((c, i) => {
    const a = xOf(c.start, W), b = xOf(c.end, W);
    if (b < 0 || a > W) return;
    const col = i % 2 ? '#2f6fd6' : '#e2462c';
    g.fillStyle = col; g.globalAlpha = 0.12; g.fillRect(a, top, b - a, bottom - top);
    g.globalAlpha = 1; g.fillRect(a, 2, Math.max(2, b - a - 1), LANE - 4);
    g.save(); g.beginPath(); g.rect(a + 4, 0, Math.max(0, b - a - 8), LANE); g.clip();
    const room = b - a - 10;
    g.fillStyle = '#fff';
    if (room >= 7) g.fillText(laneLabel(g, i + 1, c.title, room), a + 5, LANE / 2, room);
    g.restore();
    // markers: a flag on a thin line
    g.font = '500 11px Inter, system-ui, sans-serif';
    for (const m of (c as RChapter).marks ?? []) {
      const x = xOf(m.t, W);
      if (x < 0 || x > W) continue;
      g.fillStyle = '#7a3fd0'; g.fillRect(x - 0.5, top, 1, bottom - top);
      g.beginPath(); g.moveTo(x, top); g.lineTo(x + 7, top + 4); g.lineTo(x, top + 8); g.fill();
      g.fillStyle = ink; g.globalAlpha = 0.85; g.fillText(m.label, x + 9, top + 5, 140); g.globalAlpha = 1;
    }
    g.font = '600 12px Inter, system-ui, sans-serif';
  });
  // playhead
  const px = xOf(now(), W);
  g.fillStyle = '#e2462c'; g.fillRect(px - 1, 0, 2, H);
}

// ---------- events ----------
function bind() {
  $('vRec').addEventListener('click', async e => {
    if (!(e.target as HTMLElement).closest('#rNew,#rDraftStatus')) return;
    if(liveId()>0 && navigator.onLine){
      const id=liveId();
      await openRec(id);
      if(cur || !active() || liveId()!==id)return;
    }
    if (!await flushRecording()) return;
    cur = null; nightCur = null; nightUrl = false; groupHi = 0; editing = false; P.setViewing(0); songCur = 0; newForm = { day: sessionDay(new Date()), file: null, kind: 'session', song: 0, origin: 'avond' }; history.pushState(null, '', libHome()); void checkPend(); drawList(); drawMain();
  });
  $('rBack').onclick = () => { if($('vRec').classList.contains('session-view')){nav('/opnames?tab=momenten');return} if (songCur) { songCur = 0; nav(libHome()); return } newForm = null; openRec(null) };
  $('rClose').onclick = () => $('rBack').click();
  const m = $('rMain');
  m.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'rFile' && newForm && t.files?.[0]) {
      const f = t.files[0], p = pend().find(x => x.name === f.name && x.size === f.size && x.modified === f.lastModified);
      const r = p && pendRecs.find(x => x.id === p.id);
      if (r) { toast(uiText('uiOpnames.ikGaVerderWaarDe'), 4000, 'nod'); resume(r, f); return }
      keepForm();
      const day = (m.querySelector('[name=day]') as HTMLInputElement)?.value;
      newForm.file = f; newForm.files = [...t.files]; newForm.name = undefined; newForm.labels = undefined;
      if (!newForm.kind) { newForm.kind = 'session'; newForm.origin = 'avond' }
      else if (newForm.origin === 'studio' && newForm.kind !== 'stem') newForm.kind = kindOfOrigin('studio', t.files.length);
      const stamp = f.lastModified ? isoDay(f.lastModified) : '';
      if (!newForm.manualDay && !new URLSearchParams(location.search).get('dag') && validDay(stamp)) newForm.day = stamp;
      else newForm.day = day || newForm.day;
      drawMain();
      return;
    }
    if (t.id === 'rResume' && cur && t.files?.[0]) { resume(cur, t.files[0]); return }
    if (t.name === 'day' && newForm) { newForm.manualDay = true; newForm.manualEvent = false; newForm.day = t.value; fillFormEvents(); return }
    if (t.name === 'event' && newForm) { newForm.manualEvent = true; newForm.event = Number(t.value); return }
    if (t.name === 'song' && newForm) { newForm.song = +t.value || 0; return }
    if (t.id === 'rSpeed') { P.setSpeed(+t.value); return }
    if (t.closest('#rExport') && cur) { exportChange(t, exRec(cur)); return }
  });
  m.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    if (await commentSubmit(f)) return;
    if (f.dataset.helpers !== undefined && cur) {
      const ids = [...f.querySelectorAll<HTMLInputElement>('input:checked')].map(i => +i.value);
      const r = await api<Rec>('PUT', `/api/recordings/${cur.id}/helpers`, { members: ids });
      if (!r.ok) { toast(uiText('firstsub.failed')); return }
      cur.helpers = r.j.helpers; helpersOpen = false;
      const l = list.find(x => x.id === cur!.id); if (l) l.helpers = r.j.helpers;
      patchRow(cur.id, { helpers: r.j.helpers });
      toast(ids.length ? tn('round.helping', ids.length, { names: ids.map(memberName).join(', ') }) : uiText('uiOpnames.niemandKijktMeerMee'), 4000, 'nod');
      drawList(); drawMain(); return;
    }
    if (f.dataset.mkf !== undefined && cur && markFor) {
      const label = f.querySelector('input')!.value, i = markFor.ch, c = cur.chapters[i];
      if (c && label.trim()) { cur.chapters[i] = addMark(c, markFor.t, label); queueSave() }
      markFor = null; redraw(); return;
    }
    if (f.id !== 'rForm' || !newForm?.file || !newForm.kind) return;
    (f.querySelector('[type=submit]') as HTMLButtonElement).disabled = true;
    keepForm();
    const meta = formMeta(), files = newForm.files?.length ? newForm.files : [newForm.file], labels = newForm.labels ?? [];
    // Several stems at once are one stem group; several files of another kind each their own recording.
    const group = meta.kind === 'stem' ? newStemGroup() : '';
    for (let i = 0; i < files.length; i++) {
      const fm: UpMeta = { ...meta, ...(files.length > 1 || !meta.name ? { name: baseName(files[i]) } : {}),
        ...(meta.kind === 'stem' ? { stem_group: group, stem_label: (labels[i] ?? '').trim() || baseName(files[i]) } : {}) };
      await startUpload(files[i], fm, i === files.length - 1);
    }
  });
  m.addEventListener('click', async e => {
    if ((e.target as Element).closest('#rnSession')) return;
    const ob = (e.target as HTMLElement).closest<HTMLElement>('#rForm [data-origin]');
    if (ob && newForm) {
      keepForm();
      const o = ob.dataset.origin as Origin | 'avond';
      newForm.origin = o;
      newForm.kind = kindOfOrigin(o, newForm.files?.length || 1);
      drawMain(); m.querySelector<HTMLElement>(`#rForm [data-origin="${o}"]`)?.focus(); return;
    }
    const kb = (e.target as HTMLElement).closest<HTMLElement>('#rForm [data-kind]');
    if (kb && newForm) { keepForm(); newForm.kind = kb.dataset.kind as Kind; newForm.origin = originOf({ kind: newForm.kind, song: 1 }) || undefined; drawMain(); m.querySelector<HTMLElement>(`#rForm [data-kind="${newForm.kind}"]`)?.focus(); return }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-cm]');
    if (!b) return;
    if (await commentAction(b)) return;
    if (b.closest('#rExport') && cur) { if (await exportAction(b, exRec(cur), r => { if (cur?.id === r.id) { cur.short = r.short as Short; redraw() } })) return }
    const li = b.closest<HTMLElement>('[data-i]'), i = li ? +li.dataset.i! : -1;
    action(b, b.dataset.a!, i);
  });
}

const verifying = new Set<number>();
async function resume(r: Rec, f: File) {
  if (verifying.has(r.id) || ups.has(r.id)) return;
  if (f.size !== r.size) { toast(uiText('uiOpnames.ditIsEenAnderBestand'), 6000, 'shake'); return }
  verifying.add(r.id);
  const who = owner();
  try {
    const g = await api<Rec>('GET', `/api/recordings/${r.id}`);
    if (!g.ok || g.j.state !== 'uploading') { toast(uiText('uiOpnames.dezeUploadIsNietMeer')); return }
    const received = g.j.received;
    if (received) {
      toast(uiText('uiOpnames.bestandControlerenVoorHetHervatten'));
      const ok = await verifyPrefix(r.id, f, received);
      if (!ok.ok) {
        toast(ok.status === 422 ? uiText('uiOpnames.deInhoudVerschiltKiesHet') :
          uiText('uiOpnames.controlerenMisluktKiesHetBestand'), 8000, 'shake');
        return;
      }
    }
    if (who !== owner()) return;
    newForm = null; begin(g.j, f); openRec(r.id);
  } catch { toast(uiText('uiOpnames.ditBestandKonNietWorden'), 7000, 'shake') }
  finally { verifying.delete(r.id) }
}

async function action(b: HTMLElement, a: string, i: number) {
  if (a === 'cancel') { newForm = null; history.pushState(null, '', libHome()); drawMain(); return }
  if (a === 'record') { const meta = liveMeta(formMeta(), !!newForm?.manualEvent); await recorderAction('start', meta, b); return }
  if (a?.startsWith('rec')) { await recorderAction(a, formMeta(), b); return }
  if (a === 'nrec') { recOpen = !recOpen; drawMain(); return }
  if (a === 'npick') { const id = +b.dataset.id!; if (nightCur) await openNight(nightCur.key, true, { rec: id }); else await openRec(id); return }
  if (!cur) return;
  const c = cur, t = now(), d = dur();
  const ch = c.chapters[i];
  switch (a) {
    case 'play': toggle(); break;
    case 'b5': case 'b15': case 'f5': case 'f15':
      if (ensure()) P.skipBy((a.startsWith('b') ? -1 : 1) * Number(a.slice(1)));
      break;
    case 'prev': if (c.chapters.length > 1) stepCh(-1); else seek(0); break;
    case 'next': stepCh(1); break;
    case 'pmore': playerMenu(b, c); break;
    case 'loop': toggleLoop(); break;
    case 'cloop':
      if (!ensure()) return;
      if (isLoop(ch)) { P.setLoop(null) } else { P.setLoop({ start: ch.start, end: ch.end }); if (!P.isPlaying()) P.play() }
      drawMain(); break;
    case 'mark': startMark(); break;
    case 'mcancel': markFor = null; drawMain(); break;
    case 'mjump': seek(+b.dataset.t!); break;
    case 'mdel': c.chapters[i] = removeMark(ch, +b.dataset.k!); queueSave(); drawMain(); break;
    case 'fav': await toggleFav(ch); break;
    case 'export': exportOpen = !exportOpen; drawMain(); break;
    case 'cplay': seek(ch.start); if (!P.isPlaying()) P.play(); break;
    case 'edit': if (!c.read_only) enterEditor(); break;
    case 'ref': {
      const song = takeSong(c), was = refs.find(x => x.song === song);
      const r = c.reference ? await api('DELETE', `/api/recordings/refs?song=${song}`) : await api<SongRef>('PUT', '/api/recordings/refs', { song, recording: c.id });
      if (!r.ok) { toast(r.status === 403 ? uiText('uiOpnames.alleenBandledenKiezenDeReferentie') : uiText('firstsub.failed')); return }
      refs = refs.filter(x => x.song !== song);
      if (!c.reference) refs.push(r.j as SongRef);
      for (const x of list) x.reference = refs.some(y => y.recording === x.id);
      c.reference = !c.reference;
      libChanged(); void loadJudge(true); // the song's other take may have been the reference
      // Undo puts back whatever was the reference before (or none).
      undoToast(c.reference ? `${uiText('uiOpnames.deReferentieVoor')} ${songTitle(song) || uiText('uiLiedjes.ditLiedje')}${uiText('uiOpnames.voorDeBandDeBand')}` : uiText('uiOpnames.geenReferentieMeerVoorDit'), async () => {
        const u = was ? await api<SongRef>('PUT', '/api/recordings/refs', { song, recording: was.recording, chapter: was.chapter }) : await api('DELETE', `/api/recordings/refs?song=${song}`);
        if (!u.ok) { toast(uiText('firstday.undoFail'), 5000, 'shake'); return }
        refs = [...refs.filter(x => x.song !== song), ...(was ? [u.j as SongRef] : [])];
        for (const x of list) x.reference = refs.some(y => y.recording === x.id);
        c.reference = refs.some(y => y.recording === c.id); // the open take is its own object
        libChanged(); void loadJudge(true); drawList(); drawMain(); toast(uiText('setlist.undone'), 2500);
      }, 8000, c.reference ? 'nod' : undefined);
      drawList(); drawMain(); break;
    }
    case 'practiceTake': if (takeSong(c)) void momentOf(c).then(m => practiceLater(takeSong(c), '', undefined, m)); break;
    // Naar de groepsapp (E11): the take's song title and day, and a link to it for the band.
    case 'delen': { const n = nameOf(c); void delen(takeShareLine({ title: n.title, day: c.day }), '/opnames/' + c.id, `${n.title} · Akkoord`); break }
    case 'assignTake': if (may('beheer') && takeSong(c)) void assignSong(takeSong(c), songTitle(takeSong(c)) || uiText('uiLiedjes.liedje')); break;
    case 'xshare': await shareToSpace(b, c); break;
    case 'lshare': {
      // A loose recording goes to the band whole (it is one piece): publish and share in one step.
      if (!await flushRecording() || cur !== c) return;
      const r = await api<Rec>('POST', `/api/recordings/${c.id}/share`, { band: true, rev: c.rev });
      if (!r.ok) { toast(r.status === 409 ? uiText('uiOpnames.deOpnameIsGewijzigdProbeer') : uiText('uiLiedjes.publicerenLukteNiet'), 6000, 'shake'); return }
      Object.assign(c, { visibility: r.j.visibility, shared_at: r.j.shared_at, state: r.j.state, rev: r.j.rev });
      const l = list.find(x => x.id === c.id); if (l) Object.assign(l, { visibility: c.visibility, state: c.state });
      libChanged();
      toast(otherArtists(c.kind) ? uiText('uiOpnames.gepubliceerdVoorDeBandAlleen') : uiText('uiOpnames.gepubliceerdDeBandKanLuisteren'), 5000, 'nod');
      drawList(); drawMain(); break;
    }
    case 'ltrack': await trackDialog(c); break;
    case 'ab': { const song = takeSong(c); if (song) openSongRecs(song, c.id); break }
    case 'more': moreOpen = !moreOpen; drawMain(); document.querySelector<HTMLElement>('#rMain [data-a=more]')?.focus({preventScroll:true}); break;
    case 'publish':
      c.state = 'published'; await save();
      if (c === cur && !dirty && !saving && c.state === 'published') toast(uiText('uiOpnames.gepubliceerdDeBandKanLuisteren'), 5000, 'nod');
      drawMain(); break;
    case 'share': {
      if (!await flushRecording() || cur !== c) return;
      const rev = c.rev;
      if (await reviewSource(c) !== 'share' || cur !== c || c.rev !== rev || dirty || saving) return;
      const r = await api<Rec>('POST', `/api/recordings/${c.id}/share`, { band: true, rev });
      if (!r.ok) {
        toast(r.status === 409 ? uiText('uiOpnames.deOpnameIsGewijzigdBekijk') :
          uiText('uiOpnames.delenNietBevestigdControleerDe'), 7000, 'shake');
        return;
      }
      Object.assign(c, { visibility: r.j.visibility, shared_at: r.j.shared_at, state: r.j.state, rev: r.j.rev });
      const l = list.find(x => x.id === c.id); if (l) Object.assign(l, { visibility: c.visibility, state: c.state });
      helpersOpen = false; libChanged();
      toast(uiText('musicMsg.sourceSharedWithBand'), 5000, 'nod');
      drawList(); drawMain(); break;
    }
    case 'unshare': arm(b, uiText('uiOpnames.echtDeBandZietHem'), async () => {
      const r = await api<Rec>('POST', `/api/recordings/${c.id}/share`, { band: false });
      if (!r.ok) { toast(uiText('firstsub.failed')); return }
      c.visibility = 'private';
      const l = list.find(x => x.id === c.id); if (l) l.visibility = 'private';
      libChanged();
      toast(c.take ? uiText('uiOpnames.uitDeBandGehaaldDe') : uiText('uiOpnames.weerJeEigenRondeAlleen'), 5000);
      drawList(); drawMain();
    }); break;
    case 'jobretry': await retryJob(c, b.dataset.kind!); break;
    case 'helpers': helpersOpen = !helpersOpen; if (helpersOpen && !members.length) { const m = await api<Member[]>('GET', '/api/members'); if (m.ok) members = m.j } drawMain(); break;
    case 'unpublish': c.state = 'draft'; queueSave(); drawMain(); break;
    case 'del': arm(b, c.state === 'uploading' ? uiText('uiOpnames.echtWeggooien') : c.published?.length ? uiText('uiOpnames.bronWissenDeGepubliceerdeNummers') : uiText('setlist.really'), () => withRecorderLock(c.id, () => deleteRec(c))); break;
    case 'srcdel': await withRecorderLock(c.id, () => processRecording(c)); break;
    case 'pupilerase': case 'pupilblock': {
      // Alles van deze leerling wissen / Dit apparaat blokkeren (S98 P5): the link's own routes.
      const p = c.pupil_take, erase = a === 'pupilerase';
      if (!p?.setlist || !p.ref) break;
      arm(b, erase ? uiText('lbinbox.erasePupilSure', { name: p.label }) : uiText('lbinbox.blockSure'), async () => {
        const url = `/api/setlists/${p.setlist}/lesbrief/${encodeURIComponent(p.ref!)}/inbox/pupils/${p.pupil}${erase ? '' : '/block'}`;
        const d = await api(erase ? 'DELETE' : 'POST', url);
        if (!d.ok && d.status !== 404) { toast(uiText('lbinbox.failed')); return }
        toast(erase ? uiText('lbinbox.erased', { name: p.label }) : uiText('lbinbox.blockedToast'), 4000, 'nod');
        if (erase) { nav(`/setlijsten/${p.setlist}?lesbrief=1`); return }
        p.blocked = true; drawMain();
      });
      break;
    }
    case 'edpub': await publishSelection(c); break;
    case 'pubupd': await publishSelection(c, false); break;
    case 'release': if (await releaseTake(c)) drawMain(); break;
    case 'ladder': await chooseStep(c, b.dataset.step as Step); break;
    case 'bppub': case 'bpdel': {
      const to = a === 'bppub' ? 'public' : '';
      if (!await markTake(c.id, to, takeLine(nameOf(c)))) return;
      c.band_page = to;
      drawMain(); break;
    }
    case 'keep': {
      const r = await api<Rec>('PUT', `/api/recordings/${c.id}/keep`, { kept: !c.kept });
      if (!r.ok) { toast(uiText('firstsub.failed')); return }
      c.kept = !!r.j.kept;
      const l = list.find(x => x.id === c.id); if (l) { l.kept = c.kept; if (c.kept) l.archived = false }
      patchRow(c.id, { kept: c.kept });
      toast(c.kept ? uiText('uiOpnames.bewaardDezeOpnameGaatNiet') : uiText('uiOpnames.nietMeerBewaard'), 3000, c.kept ? 'nod' : undefined);
      listAt = 0; drawList(); drawMain(); break;
    }
    case 'ckeep':
      c.chapters[i] = { ...ch, keep: !ch.keep || undefined };
      if (c.chapters[i].keep) toast(uiText('uiOpnames.bewaardDezeTakeStaatBovenaan'), 3000, 'nod');
      queueSave(); drawMain(); break;
  }
}

/** Set the chapters' songs from the setlist, in order (breaks skipped). */
async function assignSetlist() {
  if (!cur?.setlist) return;
  const { id, setlist } = cur;
  // A helper or audio job can replace cur while the setlist loads. Apply
  // to the current object only if the intended chapter mapping still fits.
  const mapping = (rec: Rec) => JSON.stringify(rec.chapters.map(ch => [ch.id, ch.song, ch.item, ch.title]));
  const before = mapping(cur);
  const r = await api<SetInfo>('GET', `/api/setlists/${setlist}`);
  const c = cur;
  if (!c || c.id !== id || !editing) return;
  if (c.setlist !== setlist || mapping(c) !== before) {
    toast(uiText('uiOpnames.deHoofdstukkenOfDeSetlijst'));
    return;
  }
  if (!r.ok) { toast(isGone(r.status) ? goneLine('setlist') : uiText('uiOpnames.setlijstLadenLukteNiet')); return } // a toast, not the page: the editor stays open
  if (!c.chapters.length) { toast(uiText('uiOpnames.nogGeenLiedjesOmAan')); return }
  c.chapters = assignSetlist0(c.chapters, r.j.items, songTitle);
  const n = r.j.items.filter(it => it.song).length;
  if (n !== c.chapters.length) toast(uiText('copy.countMismatch', {recorded: c.chapters.length, listed: n}), 7000);
  queueSave(); redraw();
}
/** J/K/L: back and slower, stop, forward and faster. */
function shuttleKey(k: 'j' | 'k' | 'l') {
  if (!cur || !ensure()) return;
  const st = shuttle(shut, k, P.isPlaying());
  shut = st.state;
  if (!st.play) { P.pause(); P.shuttleTo(null); return }
  if (st.jump) seek(Math.max(0, now() + st.jump));
  P.shuttleTo(st.rate);
  if (!P.isPlaying()) P.play();
  if (st.rate !== 1) toast(`${String(st.rate).replace('.', ',')}× vooruit`, 1200);
}

// ---------- hooks for other views ----------
/** Planner day inspector: this day's recordings and a way to add one. */
export async function dayRecordings(el: HTMLElement, day: string, event?: number, night?: number) {
  if (!app.me) return;
  // On an evening's page (an afspraak, or a losse opname's /afspraak/los/{night}) its recordings are those of its
  // night (S96), the losse opnames added to it included; in the Planner's day, the day's.
  const mine = (r: Rec) => night ? r.night === night || (!!event && r.event === event) : event ? r.event === event : r.day === day;
  const page = !!(event || night);
  const l = (await listCached()).filter(r => mine(r) && !isLoose(r)); // loose recordings are no night's
  if (page && !l.length) { el.hidden = true; return }
  if (!el.isConnected) return;
  // One row per sessie (its takes together), then the other recordings of the day. On the evening's own
  // page (event) the row is a heading: the page is the night (I09), its takes are links.
  const rows: string[] = [], seen = new Set<number>();
  for (const r of l) {
    if (!r.take || !r.batch) continue;
    if (seen.has(r.batch)) continue;
    seen.add(r.batch);
    const ts = l.filter(x => x.batch === r.batch), nw = ts.some(x => x.unread);
    rows.push(`<${page ? 'div' : 'a'} class="rday${nw ? ' new' : ''}"${page ? '' : ` href="${esc(sessieHref(r))}"`}><b>${ts.length} ${ts.length === 1 ? 'take' : 'takes'}${nw ? ` <span class="rbadge new">${uiText('uiLiedjes.nieuw2')}</span>` : ''}</b><span class="small">${esc([PARTS[r.part], clock(ts.reduce((s, x) => s + (x.duration || 0), 0)), `${uiText('uiOpnames.gepubliceerdDoor2')} ${r.uploaded_by}`].filter(Boolean).join(' · '))}</span></${page ? 'div' : 'a'}>
      <ul class="rdaytakes">${ts.map(t => `<li><a href="/opnames/${t.id}">${nameHtml(nameOf(t))}</a>${pillsOf(t, ['sessie', 'event', 'uploader'])}</li>`).join('')}</ul>`);
  }
  // On an evening's page (Erna), its whole recording first (J69): what it is, how far it is cut, and Opdelen or Bewerken one tap away
  // for its uploader and helpers. The Planner's day keeps its plain links.
  const me = app.me?.id ?? 0;
  const whole = page ? l.filter(r => !r.take && r.kind !== 'stem' && !r.song && r.state !== 'uploading') : [];
  const wholeRows = whole.map(r => {
    const n = r.chapters?.length ?? 0, edit = isMine(r) || (r.helpers ?? []).includes(me);
    return `<div class="rday rwhole" data-whole="${r.id}"><a href="/opnames/${r.id}"><b>${icon('wave')} ${uiText('uiOpnames.heleOpname3')} ${esc(r.name || uiText('firstcard.recording'))}${r.unread ? ` <span class="rbadge new">${uiText('uiLiedjes.nieuw2')}</span>` : ''}</b>
      <span class="small">${esc([PARTS[r.part], r.duration ? clock(r.duration) : '', n ? `${n} ${n === 1 ? 'stuk' : 'stukken'}` : uiText('uiOpnames.nogOpTeDelen'), r.visibility === 'private' ? uiText('uiOpnames.alleenJij') : '', isMine(r) ? '' : `${uiText('uiAgenda.van')} ${r.uploaded_by}`].filter(Boolean).join(' · '))}</span></a>
      ${edit ? `<a class="btn sm${n ? '' : ' pri'}" href="/opnames/${r.id}/bewerken" data-wedit="${r.id}">${icon(n ? 'pencil' : 'scissors')} ${n ? uiText('firstchannel.edit') : uiText('context.split')}</a>` : ''}</div>`;
  });
  const rest = l.filter(r => !(r.take && r.batch) && !whole.includes(r));
  el.innerHTML = `<h3>${icon('wave')} ${uiText('rail.opnames')}</h3>
    ${wholeRows.join('')}${rows.join('')}${rest.map(r => `<a class="rday${r.unread ? ' new' : ''}" href="/opnames/${r.id}"><b>${nameHtml(nameOf(r), 'span')}${r.unread ? ` <span class="rbadge new">${uiText('uiLiedjes.nieuw2')}</span>` : ''}</b><span class="small">${esc([PARTS[r.part], r.duration ? clock(r.duration) : '', r.take ? 'take' : nrsLabel(r), r.visibility === 'private' ? uiText('sessionPage.ownRound') : r.state === 'draft' ? 'concept' : '', r.state === 'uploading' ? 'onderbroken' : '', r.unread ? `${uiText('uiOpnames.gedeeldDoor')} ${r.uploaded_by}` : ''].filter(Boolean).join(' · '))}</span></a>`).join('')}
    ${page ? '' : `<a class="rday add" href="/opnames?dag=${day}" data-tip="${uiAttribute('uiOpnames.toevoegenInOpnamesMetDeze')}">${icon('upload')} ${uiText('firstbook.add')}</a>`}`;
  return new Set(l.flatMap(r => r.take && r.song ? [r.song] : []));
}

/**
 * A studio day's Erna (K27: a studio day is an appointment): its songs, mixes and stems as one card, each with
 * play and its own page. What counts: the day's recordings with origin studio or a stem, and those linked to it.
 */
export async function studioCard(el: HTMLElement, day: string, event: number) {
  if (!app.me) return;
  listAt = 0; // fresh: stems may have arrived since the list was read
  const l = (await listCached()).filter(r => (r.event === event || r.day === day) && (r.event === event || originOf(r) === 'studio' || r.kind === 'stem') && !r.take);
  if (!el.isConnected) return;
  const stems = l.filter(r => r.kind === 'stem').length, mixes = l.length - stems, songs = new Set(l.map(r => r.song).filter(Boolean)).size;
  const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
  const facts = [songs ? n(songs, 'liedje', 'liedjes') : '', mixes ? n(mixes, 'mix', 'mixen') : '', stems ? n(stems, 'partij', 'partijen') : ''].filter(Boolean).join(' · ');
  el.innerHTML = `<h3>${icon('layers')} ${uiText('agenda.studio')}${facts ? ` <span class="small">${esc(facts)}</span>` : ''}</h3>
    ${l.length ? `<ul class="afstudio">${l.map(r => `<li class="${r.kind === 'stem' ? 'k-stem' : 'k-mix'}"><button class="sm" data-studio-play="${r.id}" aria-label="${esc((r.song_title || r.name) + ' afspelen')}">${icon('play')}</button>
      <a href="/opnames/${r.id}">${nameHtml(nameOf(r), 'span')}</a><span class="small">${esc([r.kind === 'stem' ? (r.stem_label || 'stem') : 'mix', r.duration ? clock(r.duration) : ''].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul>`
      : bandReadonly() ? '' : `<p class="small">${uiText('uiOpnames.naDeStudiodagStaanHier')} <a href="/opnames?dag=${day}&amp;event=${event}">${uiText('firstbook.add')}</a> ${uiText('uiOpnames.enKies')} <b>${uiText('uiOpnames.studio')}</b>.</p>`}`;
  el.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-studio-play]');
    if (b) { e.preventDefault(); void playIds([+b.dataset.studioPlay!], 0) }
  };
}

/**
 * The avondstrook of one evening (K27 step 2, strook.ts) into el: songs as blocks, talk hatched, a second
 * recording as a second lane, MARK ticks, comments and photos. A tap on a block plays its take (or the
 * visible recording from there); the play head runs over the strip. Vertical on a phone (≤ 700 px).
 */
export async function eveningStrook(el: HTMLElement, key: string, focus = 0) {
  const who = owner();
  const r = await api<Strook>('GET', `/api/recordings/strook?night=${encodeURIComponent(key)}`, undefined, true);
  if (!el.isConnected || owner() !== who) return;
  const lanes = r.ok ? r.j.lanes.filter(l => l.segs.length) : [];
  if (!lanes.length) { el.hidden = true; return }
  el.hidden = false;
  if (!document.getElementById('strookCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'strookCss', textContent: STROOK_CSS }));
  const st: Strook = { night: key, lanes };
  // Opened for one take (Vandaag's Nieuw om te horen, a notice, Naar de herkomst): its block is marked, one tap plays it.
  let on = focus && lanes.some(l => l.segs.some(s => s.take === focus)) ? `take:${focus}` : '', drawnFor = '';
  // Section chips: the song's aligned sections of that take, when someone aligned it (Meespelen).
  const chips = new Map<string, { name: string; at: number }[]>();
  const sections = (s: StrookSeg, l: StrookLane) => (s.take ? chips.get(`t${s.take}`) : undefined) ?? (l.id && s.chapter ? chips.get(`take:${l.id}:${s.chapter}`) : undefined) ?? [];
  const loadChips = async () => {
    const songs = [...new Set(lanes.flatMap(l => l.segs.map(s => s.song ?? 0)).filter(Boolean))].slice(0, 20);
    await Promise.all(songs.map(async id => {
      const [al, sg] = await Promise.all([
        api<{ items: { source: string; blocks: { seq: number; start: number }[] }[] }>('GET', `/api/songs/${id}/alignments`, undefined, true),
        api<{ body: string }>('GET', `/api/songs/${id}`, undefined, true)]);
      if (!al.ok || !sg.ok || !sg.j.body) return;
      const parts = arranged(parseSong(sg.j.body));
      for (const it of al.j.items ?? []) if (it.blocks?.length) chips.set(it.source, it.blocks.filter(b => parts[b.seq]).map(b => ({ name: parts[b.seq].name, at: b.start })));
    }));
  };
  const draw = () => {
    const v = matchMedia(PHONE).matches;
    const w = Math.max(240, (el.clientWidth || 600) - 50);
    const lay = strookLayout(lanes, v ? { orient: 'v' } : { orient: 'h', width: w });
    // On a phone a lane takes the width there is (names stay readable), up to 240 px.
    laneW = Math.max(64, Math.min(240, ((el.clientWidth || 340) - 70 - (lanes.length - 1) * 6) / lanes.length));
    if (!chipsAsked) { chipsAsked = true; void loadChips().then(() => { if (el.isConnected && chips.size) draw() }) }
    drawnFor = `${v}:${w}`;
    const n = lanes.reduce((k, l) => k + l.segs.filter(s => s.kind === 'song').length, 0);
    el.innerHTML = `<h3>${icon('wave')} ${uiText('uiOpnames.deAvond')} <span class="small">${tn('uiOpnames.aantalNummers', n)}${lanes.length > 1 ? ` · ${tn('uiOpnames.aantalOpnames', lanes.length)}` : ''}</span></h3>
      <p class="small sk-hint">${uiText('uiOpnames.tikOpEenNummerOm')}</p>${strookHtml(st, lay, { colour: s => songColour(s ?? 0), on, sections, lane: laneW })}`;
    head = () => {
      const h = el.querySelector<HTMLElement>('.sk-head');
      const m = /^take:(\d+)$/.exec(on), rr = /^rec:(\d+):([\d.]+)$/.exec(on);
      const cur = P.playing();
      if (!h || !cur) { if (h) h.hidden = true; return }
      let li = -1, t0 = 0;
      if (m && cur.id === +m[1]) lanes.forEach((l, i) => { const sg = l.segs.find(s => s.take === +m[1]); if (sg) { li = i; t0 = sg.start } });
      else if (rr && cur.id === +rr[1]) li = lanes.findIndex(l => l.id === +rr[1]);
      if (li < 0) { h.hidden = true; return }
      const p = lay.px(lay.offsets[li] + t0 + P.pos());
      h.hidden = false;
      if (lay.orient === 'v') { h.style.top = `${p}px`; h.style.left = `${li * (Math.round(laneW) + 6) - 4}px`; h.style.width = `${Math.round(laneW) + 8}px` }
      else { h.style.left = `${p}px`; h.style.top = `${li * 36 - 4}px`; h.style.height = '38px' }
    };
    head();
  };
  let head = () => {}, chipsAsked = false, laneW = 64;
  draw();
  if (on) requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
  el.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-strook-play]');
    if (!b) return;
    e.stopPropagation();
    const [k, at] = b.dataset.strookPlay!.split('@');
    const m = /^take:(\d+)$/.exec(k), rr = /^rec:(\d+):([\d.]+)$/.exec(k);
    on = k;
    for (const x of el.querySelectorAll('.sk-b.sk-on')) { x.classList.remove('sk-on'); x.removeAttribute('aria-current') };
    for (const x of el.querySelectorAll<HTMLElement>('.sk-b[data-strook-play]')) if (x.dataset.strookPlay === k) { x.classList.add('sk-on'); x.setAttribute('aria-current', 'true') }
    if (m) void playIds([+m[1]], 0).then(() => { if (at) P.seek(+at) });
    else if (rr) void playIds([+rr[1]], 0).then(() => { P.seek(+rr[2] + (at ? +at : 0)) });
  };
  const tick = () => { if (!el.isConnected) return; head(); requestAnimationFrame(() => setTimeout(tick, 250)) };
  tick();
  const ro = new ResizeObserver(() => { if (!el.isConnected) { ro.disconnect(); return } const v = matchMedia(PHONE).matches, w = Math.max(240, (el.clientWidth || 600) - 50); if (`${v}:${w}` !== drawnFor) draw() });
  ro.observe(el);
}

/** Planner grid: a small mark on days with recordings (accented when one is new to you). */
export async function markRecordingDays(grid: HTMLElement) {
  if (!app.me) return;
  const l = await listCached(), days = new Map<string, boolean>();
  for (const r of l) if (r.state !== 'uploading' && !isLoose(r)) days.set(r.day, (days.get(r.day) ?? false) || !!r.unread);
  grid.querySelectorAll<HTMLElement>('.pday[data-day]').forEach(d => {
    d.querySelector('.prec')?.remove();
    const has = days.get(d.dataset.day!);
    if (has === undefined) return;
    const b = d.querySelector('.dn');
    b?.insertAdjacentHTML('afterend', `<span class="prec${has ? ' new' : ''}" data-tip="${has ? uiText('firstday.newTake') : uiText('firstcard.recording')}">${icon('wave')}</span>`);
  });
}

/**
 * Song Meer panel: every chapter of this song across recordings, over time:
 * the band's favourite takes first, then the keepers ("Bewaard"), then the
 * rest newest first, so the band hears its progress. Play one (it keeps
 * playing in the mini player), loop it at a practice speed, or pick your favourite.
 */
/** The band's reference take of a song, else its newest take (labelled as such): what Meespelen and Luisteren play. */
export async function songReference(songId: number): Promise<{ rec: Rec; chapter: RChapter; reference: boolean; by?: string; at?: number } | null> {
  if (!app.me) return null;
  const [l, x] = await Promise.all([listCached(), api<SongRef[]>('GET', `/api/recordings/refs?song=${songId}`, undefined, true)]);
  return resolveReference(songId, l, x.ok ? x.j[0] : undefined);
}

function resolveReference(songId: number, l: Rec[], ref?: SongRef) {
  const r = ref ? l.find(y => y.id === ref.recording) : l.filter(y => y.take && y.visibility === 'band' && takeSong(y) === songId).sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id)[0];
  const c = r?.chapters.find(c => c.song === songId && (!ref?.chapter || c.id === ref.chapter));
  return r && c ? { rec: r, chapter: c, reference: !!ref, by: ref?.set_by_name, at: ref?.set_at } : null;
}
/** Player data of a recording (for the queue, and for Meespelen). */
export const playerRec = (r: Rec) => toP(r);

/** "Luisteren" on a setlist: each song's reference take (else its newest) in order, in the mini player. Returns how many play. */
export async function listenSongs(songIds: number[], transpositions: number[] = [], current = () => true) {
  // One snapshot of the library and references, even for long sets.
  listAt = 0;
  const records = await listCached();
  const found = songIds.map(id => resolveReference(id, records, refs.find(r => r.song === id)));
  // The shared play-along session revalidates one chapter at a time.
  // Never fetch every full recording just to show a queue.
  const items: P.QItem[] = [];
  for (const [i, f] of found.entries()) {
    if (!f) continue;
    const r = f.rec;
    const gig = transpositions[i] ?? 0;
    const via = (f.reference ? uiText('uiOpnames.referentieTakeVanDeBand') : uiText('uiOpnames.nieuwsteTakeVanDeBand')) +
      (gig ? ` ${uiText('uiOpnames.optreden2')} ${fmtSteps(gig)}` : '');
    const item = { ...toP(r), via, gig, chapter:f.chapter.id, occurrence: String(i) };
    items.push(r.take ? item : { ...item, qs: f.chapter.start, qe: f.chapter.end });
  }
  if (!current()) return;
  return { items, via: found.map(f => !f ? '' : f.reference ? uiText('learn.reference') : 'Nieuwste take'), n: items.length, missing: found.filter(f => !f).length, fallback: found.filter(f => f && !f.reference).length };
}

const pubCache = new Map<string, Map<string, number>>();
/** Overview peaks per recording revision, for the Bronnen mini waveforms (null: none). */
const waves = new Map<string, { peaks: number[]; duration: number } | null | symbol>();
/** Per source (not a take) among recs: its chapters that live on as a take the band hears (published or changed,
 * not withdrawn), so a song's recordings show such a chapter once, as its take. The list leaves the publication
 * out (it is worked out per recording), so this asks for the few sources involved, cached per revision. */
async function livePublished(recs: Rec[], all: Rec[]): Promise<Map<number, Map<string, number>>> {
  const sig = all.filter(r => r.take).map(r => `${r.id}.${r.updated_at}`).join(',');
  const out = new Map<number, Map<string, number>>();
  await Promise.all([...new Map(recs.filter(r => !r.take).map(r => [r.id, r])).values()].map(async r => {
    const key = `${r.id}:${r.rev}:${sig}`;
    let set = pubCache.get(key);
    if (!set) {
      const x = await api<Rec>('GET', `/api/recordings/${r.id}`);
      if (!x.ok) return;
      set = new Map((x.j.published ?? []).filter(p => p.state !== 'withdrawn').map(p => [p.chapter, p.take ?? 0] as [string, number]));
      pubCache.set(key, set);
    }
    out.set(r.id, set);
  }));
  return out;
}
/** The song's Opnames panel: its versions (the reference, favourites, then newest first) with date and sessie, A/B. */
export async function songRecordings(el: HTMLElement, songId: number, compare = 0, ctx?: SourceContext, opts: { sel?: string } = {}) {
  if (!app.me) return;
  listAt = 0;
  const practice = ctx && full();
  const [l, k, x, tr, timing] = await Promise.all([listCached(), api<TakeVote[]>('GET', `/api/recordings/takes?song=${songId}`), api<SongRef[]>('GET', `/api/recordings/refs?song=${songId}`),
    full() ? api<Tracks | { tracks: Tracks; takes: PracticeTake[] }>('GET', `/api/songs/${songId}/tracks${practice ? '?practice=1' : ''}`, undefined, true) : null,
    full() ? api<SourceTiming>('GET', `/api/songs/${ctx?.version || songId}/alignments`, undefined, true) : null, loadJudge()]);
  const tracks: Tracks = tr?.ok ? ('tracks' in tr.j ? tr.j.tracks : tr.j) : {};
  const allowed = tr?.ok && 'takes' in tr.j ? tr.j.takes ?? [] : [];
  let votes: TakeVote[] = k.ok ? k.j : [];
  let ref: SongRef | undefined = x.ok ? x.j[0] : undefined;
  const found = l.flatMap(r => r.state === 'uploading' ? [] : r.chapters.filter(c => c.song === songId).map(c => ({ r, c, recording: r.id, chapter: c.id, day: r.day })));
  // A session chapter that is published shows as its take only (the take is what the band hears), not twice.
  const live = await livePublished(found.map(h => h.r), l);
  const all = found.filter(h => h.r.take || !live.get(h.r.id)?.has(h.chapter));
  // The list never names a take's private parent. A helper can link it
  // through the publications of the rounds already visible to them.
  const helped = new Set(l.filter(r=>r.helpers?.includes(app.me!.id)).flatMap(r=>[...(live.get(r.id)?.values()??[])]));
  // A favourite given to a session chapter before it was published counts for its take.
  const takeChapter = new Map(all.filter(h => h.r.take).map(h => [h.r.id, h.chapter]));
  const remap = (vs: TakeVote[]) => vs.map(v => {
    const t = v.chapter ? live.get(v.recording)?.get(v.chapter) : undefined;
    return t && takeChapter.has(t) ? { ...v, recording: t, chapter: takeChapter.get(t)! } : v;
  });
  votes = remap(votes);
  if (!el.isConnected) return;
  // The versions (takes, home takes, sessions) first, then the song's Sporen (tracks.ts): Origineel, Instrumentaal, Karaoke, stems.
  const box = document.createElement('div'), spEl = document.createElement('div');
  spEl.className = 'sp-box';
  el.replaceChildren(box, spEl);
  const panel = ctx && sourcePanel(el, ctx, songSources(practice ? flatten(tracks) : [], allowed, ctx.links.join('\n')), timing?.ok ? timing.j : undefined);
  const playingTrack = () => P.isPlaying() ? P.playing()?.id ?? 0 : 0;
  const drawSporen = () => { if (spEl.isConnected) spEl.innerHTML = sporenHtml(tracks, clock, playingTrack(), panel?.track) };
  drawSporen();
  const sporenClick = async (e: MouseEvent) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tp],[data-tadd]');
    if (!t) return false;
    if (t.dataset.tadd) { nav(`/opnames?nieuw=${t.dataset.tadd}&liedje=${songId}`); return true }
    const id = +t.dataset.tp!;
    if (P.playing()?.id === id && P.isPlaying()) { P.pause(); drawSporen(); return true }
    const g = await api<Rec>('GET', `/api/recordings/${id}`);
    if (!g.ok) { toast(uiText('uiOpnames.dezeOpnameKunJeNog')); return true }
    P.loadRec(toP(g.j)); P.setLoop(null); P.setUntil(null); P.play(); drawSporen();
    return true;
  };
  P.onPlayer(e => { if (e === 'state' && spEl.isConnected) drawSporen() });
  if (!all.length) {
    box.innerHTML = `<p class="small">${uiText('uiOpnames.nogGeenOpnamesVanDit')}</p>`;
    el.onclick = e => { void sporenClick(e) };
    return;
  }
  type Hit = (typeof all)[number];
  const kept = (h: Hit) => !!(h.c.keep || h.r.kept);
  const key = (h: Hit) => `${h.r.id}:${h.chapter}`;
  const isReference = (h: Hit) => !!ref && (ref.recording === h.r.id && (!ref.chapter || ref.chapter === h.chapter)
    || !!judged(h.recording, h.chapter)?.aliases?.some(a => a.recording === ref!.recording && a.chapter === ref!.chapter));
  let show = !!compare;
  let hits: Hit[] = [];
  const initialTake = compare ? all.find(h => h.r.id === compare) : null;
  let looping = '', ab: string[] = initialTake ? [key(initialTake)] : [];
  const canRef = (h: Hit) => may('beheer') && h.r.visibility === 'band' && (!!h.r.take || !!judged(h.recording, h.chapter));
  const newest = () => [...all].sort((a, b) => b.day.localeCompare(a.day) || b.r.id - a.r.id).find(h => h.r.take && h.r.visibility === 'band');
  const dayShort = (h: Hit) => esc(fmtDay(h.r.day, { day: 'numeric', month: 'short', year: 'numeric' }));
  // The growth line (growth.ts): every version of this song on its day, shaped by where it comes from.
  let gsel = opts.sel && all.some(h => key(h) === opts.sel) ? opts.sel : initialTake ? key(initialTake) : '';
  // Where it comes from: the night page, its publisher's group highlighted (?groep=) and this take chosen (?rec=); a loose one is its own page.
  // A take of an evening with an appointment: its block in the avondstrook (K27 step 2), one tap plays it.
  const herkomst = (h: Hit) => { if (isLoose(h.r)) return `/opnames/${h.r.id}`; if (h.r.take && h.r.event && full()) return `${afspraakPath(h.r.event, 'erna')}&take=${h.r.id}`; const b = sessieHref(h.r); return `${b}${b.includes('?') ? '&' : '?'}rec=${h.r.id}${h.r.take ? '' : `&t=${h.c.start}`}` };
  const rateWords = (h: Hit) => {
    const t = judged(h.recording, h.chapter), n = t ? t.good + t.ok + t.bad : 0;
    if (!t || !n) return uiText('uiOpnames.nogNietBeoordeeld');
    const top = Math.max(t.good, t.ok, t.bad);
    return `${t.good === top ? uiText('uiShell.goed') : t.ok === top ? uiText('takeReview.fair') : uiText('uiShell.wegErmee')} (${top} ${uiText('uiAgenda.van')} ${n})`;
  };
  const dotLine = (h: Hit) => [fmtDay(h.r.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }), ORIGIN_NL[originOf(h.r)], rateWords(h),
    isReference(h) ? uiText('uiOpnames.referentieVanDeBand') : '', h.r.master ? 'master' : '', h.r.unread ? uiText('plays.new') : ''].filter(Boolean).join(' · ');
  const canMaster = (h: Hit) => tier() === 'lid' && h.r.visibility === 'band' && (!!h.r.take || h.r.kind === 'home' || h.r.kind === 'stem');
  installStaffCss();
  let rollWidth = 0;
  const measureRoll = () => Math.max(180, (box.clientWidth || el.clientWidth || 340) - 22);
  const rollArt = (h: Hit, w: number, height: number) => {
    const wave = waves.get(`${h.r.id}:${h.r.rev}`);
    const peaks = wave && typeof wave !== 'symbol' ? waveBars(wave.peaks, wave.duration, h.c.start, h.c.end, Math.round(w / 3)) : [];
    return rollWave({ w, h: height, gig: originOf(h.r) === 'optreden', ref: isReference(h) }, peaks);
  };
  const rollHtml = (by: Map<string, TakeVote[]>) => {
    rollWidth = measureRoll();
    const gt = hits.filter(h => originOf(h.r) !== '').map(h => {
      const t = judged(h.recording, h.chapter);
      return { key: key(h), day: h.day, recording: h.recording, start: h.c.start, duration: h.c.end - h.c.start,
        rating: ratingLevel(t), rated: !!t && t.good + t.ok + t.bad > 0, gig: originOf(h.r) === 'optreden',
        ref: isReference(h), favourite: !!by.get(takeKey(h))?.some(v => v.member === app.me?.id) };
    });
    if (!gt.length) return '';
    const { marks, span, latest, ref: base, since } = takeRoll(gt, rollWidth);
    const byKey = new Map(hits.map(h => [key(h), h]));
    const date = (day: string) => esc(fmtDay(day, { day: 'numeric', month: 'short' }).replace(/\.$/, ''));
    const buttons = marks.map(t => {
      const item = byKey.get(t.key)!;
      const label = [on(item) ? uiText('uiLiedjes.pauze') : uiText('context.play'), dotLine(item), clock(t.duration), t.latest && uiText('takeReview.newest'), t.favourite && uiText('uiOpnames.mijnFavoriet')].filter(Boolean).join(' · ');
      return `<button type="button" class="gl-dot" data-dot="${esc(t.key)}"${gsel === t.key ? ' aria-current="true"' : ''}${t.latest ? ' data-latest' : ''} style="left:${t.x - 28}px" aria-label="${esc(label)}" aria-pressed="${on(item)}" data-tip="${esc(label)}">
        <span aria-hidden="true">${t.latest ? uiText('plays.new') : ''}${t.favourite ? ' ★' : ''}</span>
        <span data-art="${t.w}" data-height="${t.h}">${rollArt(item, t.w, t.h)}</span>
        <span class="gl-ax">${date(t.day)}</span></button>`;
    }).join('');
    const comparison = base && latest && since.length ? `<div class="small roll-compare">${uiText('uiOpnames.sindsDeReferentieVan',{day:date(base.day)})} · ${tn('songs.takes',since.length)} · ${uiText('takeReview.rated',{n:since.filter(t => t.rated).length})} · ${uiText('takeReview.newest')} ${esc(rateWords(byKey.get(latest.key)!))}
      <button class="sm" data-latest-ab="${esc(latest.key)}" data-base="${esc(base.key)}">${uiText('uiOpnames.vergelijk',{day:date(latest.day)})}</button></div>` : '';
    const h = gsel ? byKey.get(gsel) : undefined;
    const focus=h || (latest && byKey.get(latest.key));
    const a=full() && focus && timing?.ok ? timing.j.items.find(a=>a.source==='take:'+key(focus)) : undefined;
    const ready=a && !a.rev && !a.stale && a.proposal?.blocks.length ? esc(uiText('takeReview.ready')) : '';
    const review=full() && !h && focus?.chapter ? `<button class="sm" data-newest-along data-gmee="${esc(key(focus))}">${icon('metro')} ${uiText('takeReview.latest')}</button>` : '';
    const tip = h ? `<div class="gl-tip" role="group" aria-label="${esc(dotLine(h))}"><b>${esc(fmtDay(h.r.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</b> · ${esc(dotLine(h).split(' · ').slice(1).join(' · '))}
        <div class="row"><button class="sm pri" data-gplay="${esc(key(h))}">${icon(on(h) ? 'pause' : 'play')} ${on(h) ? uiText('uiLiedjes.pauze') : uiText('uiOpnames.spelen')}</button>
        <button class="sm" data-gmee="${esc(key(h))}" data-tip="${uiAttribute('uiOpnames.openHetLiedjeEnSpeel')}">${icon('metro')} ${uiText('uiOpnames.meespelen')}</button>
        <a class="btn sm" href="${esc(herkomst(h))}" data-tip="${uiAttribute('uiOpnames.waarHijVandaanKomtDe')}">${icon('calendar')} ${uiText('context.origin')}</a>
        <button class="sm" data-gab="${esc(key(h))}" aria-pressed="${ab.includes(key(h))}" data-tip="${uiAttribute('uiOpnames.vergelijkMetEenAndereTake')}">A/B</button></div></div>`
      : '';
    return `<div class="gl-wrap"><p class="small gl-h"><b>${uiText('uiOpnames.deTakenrol')}</b> · ${marks.length < gt.length ? `${uiText('uiOpnames.laatste5Van')} ` : ''}${tn('songs.takes',gt.length)} ${review} ${ready}</p>
      <div class="gl-big"><div class="roll-track" style="width:${span}px">${buttons}</div></div>
      <div class="gl-legend small"><span>${uiText('uiOpnames.brederIsLangerHogerIs')}</span>
      ${marks.some(t => t.gig) ? `<span>${uiText('uiOpnames.optreden3')}</span>` : ''}${marks.some(t => t.ref) ? `<span><svg width="18" height="14" aria-hidden="true">${fermata(9,11)}</svg> ${uiText('copy.reference')}</span>` : ''}${marks.some(t => t.favourite) ? `<span>★ ${uiText('takeReview.favourite')}</span>` : ''}</div>
      ${comparison}${tip}</div>`;
  };
  const along = (h: Hit) => {
    const version=(h.c as RChapter).version;
    if (ctx && panel && !version) { closeInspector(); openSource('take:' + key(h)); return }
    if(ctx && panel)closeInspector();
    if(el.id==='rSongRecs'){
      const back=new URL(location.href);
      back.searchParams.set('take',key(h));
      history.replaceState(history.state,'',back);
    }
    nav(`/liedjes/${songId}?${version?`versie=${version}&`:''}meespelen=${h.r.id}:${encodeURIComponent(h.chapter ?? '')}`);
  };
  const setMaster = async (h: Hit) => {
    const r = await api<Rec>('PUT', `/api/recordings/${h.r.id}/master`, { master: !h.r.master });
    if (!r.ok) { toast(r.status === 403 ? uiText('uiOpnames.alleenBandledenKiezenEenMaster') : uiText('firstsub.failed')); return }
    h.r.master = !!r.j.master;
    for (const y of list) if (y.id === h.r.id) y.master = h.r.master;
    libChanged();
    toast(h.r.master ? uiText('uiOpnames.gekozenAlsMaster') : uiText('uiOpnames.geenMasterMeer'), 3000, h.r.master ? 'nod' : undefined);
    draw();
  };
  const takeItems = (h: Hit) => {
    const items: CtxItem[] = [];
    if (h.r.take && bandWritable()) items.push({ label: translate('context.trim'), icon: 'scissors', hint: translate('context.trimHint'), run: () => { void openKnip({ id: h.r.id, name: chName(h.c).title || songTitle(songId), day: h.r.day }, { browser: renderTakeInBrowser, done: () => { libChanged(); listAt = 0; draw() } }) } });
    items.push({ label: translate('tour.along'), icon: 'metro', run: () => along(h) });
    items.push({ label: translate('context.origin'), icon: 'calendar', run: () => nav(herkomst(h)) });
    if (canMaster(h) && bandWritable()) items.push({ label: h.r.master ? translate('context.unsetMaster') : translate('context.setMaster'), icon: 'flag', run: () => { void setMaster(h) } });
    return items;
  };
  onCtx(box, t => {
    if (t.closest('a')) return null;
    const row = t.closest<HTMLElement>('.sr-t[data-k]');
    const h = row && hits.find(x => key(x) === row.dataset.k);
    if (!row || !h) return null;
    return [
      ...contextActions(row, [
        ['[data-rp]', on(h) ? 'context.pause' : 'context.play', on(h) ? 'pause' : 'play'],
        ['.sr-o', 'context.recording', 'wave'],
      ]),
      ...takeItems(h),
    ];
  }, () => translate('context.take'), { sheet: true });
  const at = (k: string) => hits.findIndex(h => key(h) === k);
  // The night (sessie) a version comes from: the same key as the library's (store.NightKey).
  const on = (h: Hit) => { const p = P.playing(); return p?.id === h.r.id && P.isPlaying() && P.pos() >= h.c.start - 0.5 && P.pos() <= h.c.end };
  const lineHtml = (h: Hit, i: number, n: number, mine: boolean, vs: TakeVote[], isL: boolean) => {
    const isRef = isReference(h), sub = chName(h.c).subtitle;
    const what = h.r.take ? '' : `${h.r.visibility === 'private' ? uiText('uiLiedjes.bron') : uiText('uiOpnames.heleOpname')} <b class="tname">${esc(recTitle(h.r))}</b>`;
    const flags = `${isRef ? `<span class="rl-f ref" data-tip="${uiAttribute('uiOpnames.deReferentieVanDeBand')}">${icon('flag')}</span>` : ''}${kept(h) ? `<span class="rl-f keep" data-tip="${uiAttribute('uiOpnames.bewaard')}">${icon('heart')}</span>` : ''}`;
    const pills = h.r.take || h.r.visibility === 'band' ? pillsOf(h.r, ['song', 'sessie', 'kept', 'faved', 'uploader']) : '';
    const badges = `${h.r.visibility === 'private' ? `<span class="rbadge own">${uiText('uiOpnames.eigenRonde')}</span>` : ''}${h.r.state === 'draft' ? `<span class="rbadge">${uiText('uiOpnames.concept')}</span>` : ''}`;
    const tip = `${h.r.take ? uiText('context.take') : recTitle(h.r)} openen`;
    // G25 B3: how many remarks the take has (the server counts only what this member may read).
    // A chapter of a whole recording shares that recording's remarks, so it shows none of its own.
    const cmN = (h.r.take || h.r.chapters.length <= 1) ? h.r.comments ?? 0 : 0;
    const cmChip = cmN ? `<span class="sr-cmn">${icon('chat')} ${tn('takeReach.comments', cmN)}</span>` : '';
    const version=(h.c as RChapter).version;
    const timing=full()&&h.chapter&&(!h.r.take||isMine(h.r)||helped.has(h.r.id))
      ? `<a class="sr-timing" href="/liedjes/${songId}?${version?`versie=${version}&amp;`:''}uitlijnen=${h.r.id}:${esc(h.chapter)}">${uiText('uiOpnames.timing')}</a>` : '';
    return `<li class="sr-t${isRef ? ' isref' : ''}${on(h) ? ' on' : ''}${gsel === key(h) ? ' glsel' : ''}" data-k="${esc(key(h))}"${h.r.take ? ' data-take' : ''} data-open="/opnames/${h.r.id}?t=${h.c.start}">
      <button class="sm rl-play" data-rp="${i}" aria-label="${uiAttribute('context.play')}" data-tip="${uiAttribute('uiOpnames.dezeVersieVanHetLiedje')}">${icon(on(h) ? 'pause' : 'play')}</button>
      <span class="rl-when"><a href="${esc(h.r.event && h.r.day && full() ? nightHref(nightKey(h.r.day, h.r.part, h.r.event)) : sessieHref(h.r))}" data-tip="${uiAttribute('uiOpnames.naarDeAvondVanDie')}"${h.r.event && full() ? ' data-night' : ''}>${dayShort(h)}${h.r.event && full() ? ' ›' : ''}</a>${h.r.part ? `<span>${esc(h.r.part)}</span>` : ''}${flags}${timing}${panel?.along('take:' + key(h)) ?? ''}</span>
      <span class="sr-i"><a class="sr-o" href="/opnames/${h.r.id}?t=${h.c.start}" data-tip="${esc(tip)}">${what || `<span class="rl-kind">${uiText('context.take')}</span>`}${sub ? ` <span class="tsub">${esc(sub)}</span>` : ''}</a>${verTag(songId, (h.c as RChapter).version)}${badges}${h.r.master ? `<span class="rchip" data-master>${icon('flag')} ${uiText('songWork.master')}</span>` : ''}${cmChip}${pills}</span>
      <span class="small rtime">${clock(h.c.end - h.c.start)}</span>
      <span class="sr-a">${canRef(h) ? `<button class="sm" data-rr="${i}" aria-pressed="${isRef}" aria-label="${uiAttribute('learn.reference')}" data-tip="${isRef ? uiText('uiOpnames.deReferentieVanDeBand4') + uiText('uiOpnames.toRemove', { verb: verb('clickLow') }) : uiText('uiOpnames.maakDitDeReferentieVan2')}">${icon('flag')}</button>` : '<span></span>'}${h.chapter ? `<button class="sm rfav" data-rf="${i}" aria-pressed="${mine}" aria-label="${uiAttribute('uiOpnames.mijnFavorieteTake')}" data-tip="${mine ? uiText('uiOpnames.jouwFavorieteTake2') + uiText('uiOpnames.toRemove', { verb: verb('clickLow') }) : uiText('uiOpnames.kiesDitAlsJouwFavoriete2')}${vs.length ? ': ' + esc(vs.map(v => v.name).join(', ')) : ''}">${icon('star')}${n ? `<b>${n}</b>` : ''}</button>` : '<span></span>'}<button class="sm" data-ab="${i}" aria-pressed="${ab.includes(key(h))}" data-tip="${uiAttribute('uiOpnames.vergelijkenKiesTweeVersiesA')}">${ab[0] === key(h) ? 'A' : ab[1] === key(h) ? 'B' : 'A/B'}</button><button class="sm" data-rl="${i}" aria-pressed="${isL}" aria-label="${uiAttribute('uiLiedjes.herhalen')}" data-tip="${uiAttribute('uiOpnames.herhalenOmMeeTeOefenen')}">${icon('repeat')}</button><button class="sm" data-rm="${i}" data-menu-key="take:${esc(key(h))}" aria-label="${uiAttribute('context.takeMore')}" data-tip="${uiAttribute('uiOpnames.knipAanpassenMeespelenNaarDe')}">${icon('dots')}</button></span>
      <span class="sr-wave" data-wk="${esc(key(h))}" aria-hidden="true">${waveHtml(h)}</span>
      ${(info => info ? `<details class="sr-det"><summary>${uiText('uiOpnames.details')}</summary>${info}</details>` : '')(panel?.takeInfo('take:' + key(h)) ?? '')}
      ${ratingLine(judged(h.recording, h.chapter), true)}</li>
      ${isL && looping === key(h) ? `<li class="rsl"><label class="small">${uiText('uiOpnames.snelheid')} <select data-rs>${LOOP_SPEEDS.map(v => `<option value="${v}"${P.playSpeed() === v ? ' selected' : ''}>${String(v).replace('.', ',')}×</option>`).join('')}</select></label><span class="small">${uiText('uiOpnames.toonhoogteBlijftGelijk')}</span></li>` : ''}`;
  };
  // The mini waveform per take (U56): the recording's overview peaks over the chapter, the song's sections behind it.
  const headPosition = (h: Hit, current: number | undefined, pos: number) =>
    current === h.r.id && pos >= h.c.start && pos < h.c.end
      ? `${100 * (pos - h.c.start) / (h.c.end - h.c.start)}%` : '';
  const waveHtml = (h: Hit) => {
    const w = waves.get(`${h.r.id}:${h.r.rev}`);
    if (!w || typeof w === 'symbol') return '';
    const len = h.c.end - h.c.start, bars = waveBars(w.peaks, w.duration, h.c.start, h.c.end, 64);
    if (!bars.length) return '';
    const bands = panel?.bands('take:' + key(h), len) ?? [];
    const left = headPosition(h, P.playing()?.id, P.pos());
    return `${bands.length ? `<span class="sw-bands">${bands.map((b, i) => `<i class="${i % 2 ? 'odd' : ''}${b.timed ? '' : ' est'}" style="left:${(100 * b.start / len).toFixed(2)}%;width:${(100 * (b.end - b.start) / len).toFixed(2)}%" title="${esc(b.name)}"><em>${esc(b.name)}</em></i>`).join('')}</span>` : ''}<svg viewBox="0 0 64 20" preserveAspectRatio="none">${bars.map((a, i) => `<rect x="${i + 0.15}" y="${(10 - a * 9.5).toFixed(2)}" width="0.7" height="${Math.max(0.6, a * 19).toFixed(2)}"/>`).join('')}</svg><i class="sw-head" ${left ? `style="left:${left}"` : 'hidden'}></i>`;
  };
  const fillWaves = () => {
    for (const h of hits.slice(0, 12)) {
      const k = `${h.r.id}:${h.r.rev}`;
      if (waves.has(k)) continue;
      const request = Symbol();
      waves.set(k, request);
      // The stored overview, else the server's coarsest level (a take made on the server has only that).
      void api<Rec>('GET', `/api/recordings/${h.r.id}`, undefined, true).then(async g => {
        let w = g.ok && g.j.peaks?.length && g.j.duration > 0 ? { peaks: g.j.peaks, duration: g.j.duration } : null;
        if (!w) {
          const c = await coarse(h.r.id);
          if (c?.amp.length) w = { peaks: Array.from(c.amp, a => [-a * 128, a * 128]).flat(), duration: c.amp.length * c.step };
        }
        if (waves.get(k) !== request) return;
        waves.set(k, w);
        for (const x of hits) if (`${x.r.id}:${x.r.rev}` === k) {
          const art = box.querySelector<HTMLElement>(`[data-dot="${CSS.escape(key(x))}"] [data-art]`);
          if (art) art.innerHTML = rollArt(x, Number(art.dataset.art), Number(art.dataset.height));
          for (const slot of box.querySelectorAll<HTMLElement>('.sr-wave[data-wk]')) if (slot.dataset.wk === key(x)) slot.innerHTML = waveHtml(x);
        }
      });
    }
  };
  const draw = () => {
    if (!el.isConnected) return;
    const by = votesByTake(votes), lp = P.currentLoop();
    const ranked = rankTakes(all, h => ({ ...h, tally: judged(h.recording, h.chapter),
      favourites: by.get(takeKey(h))?.length ?? 0, reference: isReference(h) }), show);
    hits = ranked.items;
    ab = ab.filter(k => at(k) >= 0);
    const rated = hits.some(h => judged(h.recording, h.chapter)?.votes.some(v => v.rating));
    const nh = hits.some(isReference) ? undefined : newest();
    const takes = hits.filter(h => h.r.take).length;
    const head = `<p class="srh small"><span class="srh-n">${tn('copy.performances', hits.length)}</span>${takes && takes < hits.length ? `<span>${tn('copy.published', takes)}</span>` : ''}</p>${!nh ? '' : `<p class="rrefh small">${icon('flag')} <span>${uiText('uiOpnames.nogGeenReferentieGekozenMeespelen')} <a href="/opnames/${nh.r.id}">${dayShort(nh)}</a>.</span></p>`}`;
    const abBar = ab.length === 2 ? `<div class="row rab"><b class="small">A/B</b><span class="small">A: ${dayShort(hits[at(ab[0])])} · B: ${dayShort(hits[at(ab[1])])}</span><button class="sm pri" data-abx data-tip="${uiAttribute('uiOpnames.wisselTussenAEnB')}">${icon('repeat')} ${uiText('learn.change')}</button><button class="sm" data-abc>${uiText('learn.stop')}</button></div>`
      : ab.length === 1 ? `<p class="small rab">${uiText('uiOpnames.kiesNogEenVersieOm')}</p>` : '';
    const group = (h: Hit) => isReference(h) ? 'ref' : rated ? 'ranked' : (by.get(takeKey(h))?.length ?? 0) ? 'fav' : 'rest';
    const grouped = hits.some(h => group(h) !== 'rest');
    let last = '';
    const oldTrack = box.querySelector('.gl-big');
    const previous = oldTrack && oldTrack.scrollWidth - oldTrack.clientWidth - oldTrack.scrollLeft > 1 ? oldTrack.scrollLeft : undefined;
    const focus = box.contains(document.activeElement) ? (document.activeElement as HTMLElement)?.dataset.dot : undefined;
    box.innerHTML = `${head}${rollHtml(by)}${panel?.summary ?? ''}${suggestions(songId)}${revealButton(ranked.hidden, show)}${abBar}<ol class="rsong rtl">${hits.map((h, i) => {
      const vs = h.chapter ? by.get(takeKey(h)) ?? [] : [], me = vs.some(v => v.member === app.me?.id);
      const isL = P.playing()?.id === h.r.id && !!lp && Math.abs(lp.start - h.c.start) < 0.01;
      const g = group(h), title = grouped && g !== last ? (g === 'ref'
        ? `<li class="sr-g rrefh">${icon('flag')} <b>${uiText('learn.reference')}</b><span>${uiText('uiOpnames.gekozenDoor2')} ${esc(ref!.set_by_name || 'iemand')}, ${esc(new Date(ref!.set_at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }))}</span></li>`
        : g === 'ranked' ? `<li class="sr-g">${icon('check')} <b>${uiText('uiOpnames.bestBeoordeeld')}</b></li>`
        : g === 'fav' ? `<li class="sr-g">${icon('star')} <b>${uiText('uiOpnames.favorieten')}</b></li>` : `<li class="sr-g">${icon('calendar')} <b>${uiText('uiOpnames.nieuwsteEerst')}</b></li>`) : '';
      last = g;
      return title + lineHtml(h, i, vs.length, me, vs, isL);
    }).join('')}</ol>`;
    const track = box.querySelector<HTMLElement>('.gl-big');
    if (track) {
      track.scrollLeft = previous ?? track.scrollWidth;
      if (focus) track.querySelector<HTMLElement>(`[data-dot="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
    }
    fillWaves();
  };
  draw();
  const resizeRoll = new ResizeObserver(() => {
    if (!box.isConnected) { resizeRoll.disconnect(); return }
    if (box.clientWidth && measureRoll() !== rollWidth) draw();
  });
  resizeRoll.observe(box);
  const start = async (i: number | Hit, loop: boolean, offset = 0) => {
    const h = typeof i === 'number' ? hits[i] : i;
    const g = await api<Rec>('GET', `/api/recordings/${h.r.id}`);
    const r = g.ok ? g.j : h.r;
    P.loadRec(toP(r));
    P.setLoop(loop ? { start: h.c.start, end: h.c.end } : null);
    P.seek(Math.min(h.c.end - 0.5, h.c.start + Math.max(0, offset)));
    P.setUntil(loop ? null : h.c.end);
    P.play();
  };
  P.onPlayer(e => {
    if (!box.isConnected) return;
    if (e === 'state') draw();
    if (e === 'tick' || e === 'state') {
      const current = P.playing()?.id, pos = P.pos();
      for (const mark of box.querySelectorAll<HTMLElement>('.sr-wave .sw-head')) {
        const h = hits[at(mark.parentElement!.dataset.wk!)];
        const left = h && headPosition(h, current, pos);
        mark.hidden = !left;
        if (left) mark.style.left = left;
      }
    }
  });
  const clean = new AbortController();
  window.addEventListener('takepeaks', e => {
    if (!box.isConnected) { clean.abort(); return }
    if (hits.some(h => h.r.id === (e as CustomEvent<number>).detail)) fillWaves();
  }, { signal: clean.signal });
  window.addEventListener('judgechange', () => {
    if (!box.isConnected) { clean.abort(); return }
    draw();
  }, { signal: clean.signal });
  window.addEventListener('judgeref', async () => {
    if (!box.isConnected) { clean.abort(); return }
    const result = await api<SongRef[]>('GET', `/api/recordings/refs?song=${songId}`, undefined, true);
    if (result.ok && box.isConnected) { ref = result.j[0]; draw() }
  }, { signal: clean.signal });
  el.onclick = async e => {
    if ((e.target as Element).closest('[data-jshow]')) { show = !show; draw(); box.querySelector<HTMLElement>('[data-jshow]')?.focus({ preventScroll: true }); return }
    if (await sporenClick(e)) return;
    const pair = (e.target as Element).closest<HTMLElement>('[data-latest-ab]');
    if (pair) {
      ab = [pair.dataset.base!, pair.dataset.latestAb!];
      draw();
      box.querySelector<HTMLElement>('[data-abx]')?.focus();
      return;
    }
    const dot = (e.target as Element).closest<HTMLElement>('[data-dot]');
    if (dot) {
      const h = hits[at(dot.dataset.dot!)];
      if (!h) return;
      gsel = key(h); draw();
      if (on(h)) { P.pause(); return }
      looping = ''; await start(h, false);
      return;
    }
    const g = (e.target as HTMLElement).closest<HTMLElement>('[data-gplay],[data-gmee],[data-gab],[data-rm]');
    if (g) {
      const h = g.dataset.rm ? hits[+g.dataset.rm] : all.find(x => key(x) === (g.dataset.gplay ?? g.dataset.gmee ?? g.dataset.gab));
      if (!h) return;
      if (g.dataset.rm) { menu(g, takeItems(h), translate('context.takeMore'), 'end'); return }
      if (g.dataset.gmee) { along(h); return }
      if (g.dataset.gab) { const k = key(h); ab = ab.includes(k) ? ab.filter(x => x !== k) : [...ab, k].slice(-2); draw(); return }
      if (on(h)) { P.pause(); return }
      looping = ''; await start(h, false); return;
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rp],[data-rl],[data-rf],[data-rr],[data-ab],[data-abx],[data-abc]');
    if (!b) {
      // G25 B3: the rest of a take row opens the take (its page, not playing yet); play keeps its own button.
      const row = (e.target as HTMLElement).closest<HTMLElement>('li.sr-t[data-open]');
      if (row && !(e.target as HTMLElement).closest('a,button,input,select,label,summary,details,.rjrow') && !getSelection()?.toString()) nav(row.dataset.open!);
      return;
    }
    if (b.dataset.rp) {
      const i = +b.dataset.rp;
      if (on(hits[i])) { P.pause(); return }
      looping = ''; await start(i, false); return;
    }
    if (b.dataset.rl) {
      const i = +b.dataset.rl, h = hits[i], lp = P.currentLoop();
      if (P.playing()?.id === h.r.id && lp && Math.abs(lp.start - h.c.start) < 0.01) { P.setLoop(null); looping = ''; draw(); return }
      looping = key(h); await start(i, true); draw(); return;
    }
    if (b.dataset.ab) {
      const k = key(hits[+b.dataset.ab]);
      ab = ab.includes(k) ? ab.filter(x => x !== k) : [...ab, k].slice(-2);
      draw(); return;
    }
    if (b.dataset.abc !== undefined) { ab = []; draw(); return }
    if (b.dataset.abx !== undefined && ab.length === 2) {
      // Same place in the song: the offset from the playing take's start carries over.
      const [a, b2] = [at(ab[0]), at(ab[1])];
      const p = P.playing(), side = p && hits[a].r.id === p.id && P.pos() >= hits[a].c.start - 0.5 && P.pos() <= hits[a].c.end ? 0 : p && hits[b2].r.id === p.id ? 1 : -1;
      const off = side >= 0 ? P.pos() - hits[side ? b2 : a].c.start : 0;
      await start(side === 0 ? b2 : a, false, off);
      toast(side === 0 ? 'B' : 'A', 900);
      return;
    }
    if (b.dataset.rr) {
      const h = hits[+b.dataset.rr], isRef = isReference(h);
      const r = isRef ? await api('DELETE', `/api/recordings/refs?song=${songId}`) : await api<SongRef>('PUT', '/api/recordings/refs', { song: songId, recording: h.r.id, chapter: h.chapter });
      if (!r.ok) { toast(r.status === 403 ? uiText('uiOpnames.alleenBandledenKiezenDeReferentie') : uiText('firstsub.failed')); return }
      ref = isRef ? undefined : r.j as SongRef;
      refs = [...refs.filter(y => y.song !== songId), ...(ref ? [ref] : [])];
      for (const y of list) y.reference = refs.some(z => z.recording === y.id);
      libChanged(); await loadJudge(true);
      toast(ref ? uiText('uiOpnames.deReferentieVanDeBand5') : uiText('uiOpnames.geenReferentieMeerKiesIn'), 3500, ref ? 'nod' : undefined);
      draw(); return;
    }
    if (b.dataset.rf) {
      const h = hits[+b.dataset.rf], me = votes.some(v => v.member === app.me?.id);
      const mineHere = votes.some(v => v.member === app.me?.id && takeKey(v) === takeKey(h));
      const r = mineHere ? await api('DELETE', `/api/recordings/takes?song=${songId}`) : await api<TakeVote[]>('PUT', '/api/recordings/takes', { song: songId, recording: h.r.id, chapter: h.chapter });
      if (!r.ok) { toast(uiText('firstsub.failed')); return }
      votes = mineHere ? votes.filter(v => v.member !== app.me?.id) : remap(r.j as TakeVote[]);
      if (!mineHere) toast(me ? uiText('uiOpnames.jeFavorieteTakeIsVeranderd') : uiText('uiOpnames.jouwFavorieteTakeAlleenVoor'), 3000, 'nod');
      takes = [...takes.filter(v => v.song !== songId), ...votes.map(v => ({ ...v, song: songId }))];
      draw();
    }
  };
  el.onchange = e => { const t = e.target as HTMLSelectElement; if (t.dataset.rs !== undefined) P.setSpeed(+t.value) };
}

// ---------- the song bar's Opnames button ----------
let barSong: number | null = null;
/** songs.ts hook: which band song is open (null: none or a device-only song). */
let sourceContext: SourceContext | undefined;
export async function recSong(id: number | null, context?: SourceContext) {
  sourceContext = context;
  barSong = id;
  const b = document.getElementById('sRecBtn');
  if (!b) return;
  // One Bronnen button (docs/UX.md): songs.ts decides when it shows; this draws its recording count.
  if (!id || !app.me) {
    delete b.dataset.audio;
    b.setAttribute('aria-label', uiText('songs.sourcesLabel'));
    b.dataset.tip = uiText('uiOpnames.bronnenEenLinkBijDit');
    b.innerHTML = `${icon('wave')}<span class="tkl"> ${uiText('songs.sources')}</span>`;
    return;
  }
  const l = await listCached();
  if (barSong !== id) return;
  const mine = l.filter(r => r.state !== 'uploading' && r.chapters.some(c => c.song === id));
  const live = await livePublished(mine, l);
  if (barSong !== id) return;
  const n = mine.filter(r => r.take || r.chapters.some(c => c.song === id && !live.get(r.id)?.has(c.id))).length;
  b.dataset.audio = String(mine.length > 0); // Meespelen also accepts permitted session chapters
  const label = n ? tn('songs.sourcesCount', n) : '';
  b.setAttribute('aria-label', uiText('songs.sourcesLabel') + (label ? ' · ' + label : ''));
  b.dataset.tip = n ? tn('songs.sourcesTipCount', n) : uiText('songs.sourcesTipNone');
  b.innerHTML = `${icon('wave')}<span class="tkl"> ${uiText('songs.sources')}</span>${n ? ` <span class="tkn">${n}<span class="tkl"> ${tn('songs.sourcesUnit', n)}</span></span>` : ''}`;
}
/** Per band song, how many published takes the viewer can hear: the Liedjes rows' "3 takes". */
export async function songTakeCounts(): Promise<Map<number, number>> {
  const m = new Map<number, number>();
  if (!app.me) return m;
  for (const r of await listCached()) {
    const s = r.take && r.state !== 'uploading' ? takeSong(r) : 0;
    if (s) m.set(s, (m.get(s) ?? 0) + 1);
  }
  return m;
}
/** The band's last take of a song (S53, one line in the song head, Bram at home: "last rehearsal's take").
 *  The newest recording of a band evening (repetitie, optreden, jam, soundcheck) that the band can hear
 *  (shared or published) with a chapter on this song; a published take wins over its own evening on the same
 *  day. Private rounds, home takes, stems and originals are not a take of the band. null when there is none. */
export interface LastTake { origin: string; day: string; rec: number; start: number; end: number }
export async function lastTake(songId: number): Promise<LastTake | null> {
  if (!app.me || !full()) return null;
  const hits = (await listCached()).flatMap(r => r.state === 'uploading' || r.visibility !== 'band' || !AVOND.includes(originOf(r)) ? []
    : r.chapters.filter(c => c.song === songId).map(c => ({ r, c })));
  const h = hits.sort((a, b) => b.r.day.localeCompare(a.r.day) || Number(!!b.r.take) - Number(!!a.r.take) || b.r.id - a.r.id)[0];
  return h ? { origin: ORIGIN_NL[originOf(h.r)], day: fmtDay(h.r.day, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\.$/, ''), rec: h.r.id, start: h.c.start, end: h.c.end } : null;
}
/** Is this take what the player plays now? */
export function lastTakeOn(t: LastTake): boolean {
  const p = P.playing();
  return p?.id === t.rec && P.isPlaying() && P.pos() >= t.start - 0.5 && P.pos() <= t.end;
}
/** One tap plays the take from its start (or goes on where it paused); a second tap pauses it. */
export async function playLastTake(t: LastTake) {
  if (lastTakeOn(t)) { P.pause(); return }
  const p = P.playing();
  if (p?.id === t.rec && P.pos() > t.start && P.pos() < t.end - 0.5) { P.play(); return }
  const g = await api<Rec>('GET', `/api/recordings/${t.rec}`);
  if (!g.ok) { toast(uiText('firstsub.failed'), 5000, 'shake'); return }
  P.loadRec(toP(g.j)); P.setLoop(null); P.seek(t.start); P.setUntil(t.end); P.play();
}
/** Speel hier (G25 B5, Q4): a remark's stretch of a take in the dock: a range loops until
 *  stopped, a moment plays from just before it. false: the take could not be loaded. */
/** Load a take in the dock at a remark's moment, its stretch on repeat; play: start now
 *  (a tap on the remark), else wait paused for one tap on play (a notice, G25 J6). */
export async function loopTake(rec: number, at: number, end?: number, play = true): Promise<boolean> {
  const g = await api<Rec>('GET', `/api/recordings/${rec}`);
  if (!g.ok) { toast(uiText('firstsub.failed'), 5000, 'shake'); return false }
  P.loadRec(toP(g.j));
  if (end !== undefined && end > at + 0.2) { P.setLoop({ start: at, end }); P.seek(at) }
  else { P.setLoop(null); P.seek(Math.max(0, at - 2)) }
  P.setUntil(null);
  if (play) P.play(); else P.ready();
  return true;
}
/** Redraw when the player starts or stops. */
export const onPlayerState = (f: () => void) => P.onPlayer(e => { if (e === 'state') f() });
/** Bronnen's Luisteren part for the song in the bar (songs.ts composes the panel): links, takes, tracks. */
export function listenInto(box: HTMLElement) {
  return barSong ? songRecordings(box, barSong, 0, sourceContext) : Promise.resolve();
}
/** A take's A/B vergelijken: the song's takes on a timeline with the reference. */
function openSongRecs(song: number | null, compare: number) {
  if (!song) return;
  const el = inspector(`${uiText('uiOpnames.opnamesVan')} ${songTitle(song) || uiText('uiLiedjes.ditLiedje')}`);
  el.replaceChildren();
  const box = document.createElement('div'); box.id = 'sRecs'; box.className = 'sRecs'; el.append(box);
  void songRecordings(box, song, compare);
}

/** "Soort en liedje…": rename a loose recording, link it to another song, change its kind, part or eigen-werk tick. */
async function trackDialog(r: Rec) {
  if (!await flushRecording() || cur !== r) return;
  const { dialog: d, show: showForm } = formDialog('ask');
  d.id = 'rTrack';
  let kind: Kind = r.kind ?? 'home';
  const body = () => `<form method="dialog" class="rReviewBody">
    <label class="small">${uiText('set.name')} <input name="name" maxlength="120" value="${esc(r.name)}"></label>
    ${kindPicker(kind, LOOSE_KINDS)}
    <label class="small">${uiText('uiLiedjes.liedje')} <select name="song"><option value="0">${uiText('uiOpnames.geenLiedje')}</option>${songs.map(x => `<option value="${x.id}"${(r.song ?? 0) === x.id ? ' selected' : ''}>${esc(x.title || uiText('firstday.untitled'))}</option>`).join('')}</select></label>
    ${kind === 'stem' ? `<label class="small">${uiText('learn.part')} <input name="label" maxlength="60" placeholder="${uiAttribute('uiOpnames.bvBas')}" value="${esc(r.stem_label ?? '')}"></label>` : ''}
    ${ownWorkKind(kind) ? `<label class="chk small" data-tip="${esc(OWN_TIP)}"><input type="checkbox" name="own"${r.own_work ? ' checked' : ''}> ${uiText('uiOpnames.eigenWerkDeBandMaakte')}</label>` : ''}
    ${otherArtists(kind) ? `<p class="small rnote rights">${icon('lock')} ${esc(RIGHTS_NOTE)}</p>` : ''}
    <div class="row"><button class="pri" value="ok">${icon('check')} ${uiText('firstcard.save')}</button><button value="">${uiText('firstsub.cancel')}</button></div></form>`;
  d.innerHTML = `<h2>${icon('sliders')} ${uiText('uiOpnames.watIsDezeOpname')}</h2>` + body();
  d.addEventListener('click', e => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-kind]');
    if (!k) return;
    e.preventDefault();
    const f = d.querySelector('form')!, v = (n: string) => f.elements.namedItem(n) as HTMLInputElement | null;
    r = { ...r, name: v('name')?.value ?? r.name, song: +(v('song')?.value ?? 0) || undefined, own_work: v('own')?.checked ?? r.own_work, stem_label: v('label')?.value ?? r.stem_label };
    kind = k.dataset.kind as Kind; f.outerHTML = body(); d.querySelector<HTMLElement>(`[data-kind="${kind}"]`)?.focus();
  });
  document.body.append(d);
  d.onclose = async () => {
    const f = d.querySelector('form')!, v = (n: string) => f.elements.namedItem(n) as HTMLInputElement | null, ok = d.returnValue === 'ok';
    const q = { name: v('name')?.value.trim() ?? '', kind, song: +(v('song')?.value ?? 0) || 0, stem_label: v('label')?.value.trim() ?? '', stem_group: kind === 'stem' ? r.stem_group || newStemGroup() : '', own_work: !!v('own')?.checked };
    d.remove();
    if (!ok) return;
    const res = await api<Rec>('PUT', `/api/recordings/${r.id}/track`, q);
    if (!res.ok) { toast(res.status === 403 ? uiText('uiOpnames.alleenWieHemUploaddeOf') : uiText('firstsub.failed')); return }
    if (cur?.id === r.id) { cur = { ...res.j, peaks: cur.peaks }; resetHistory() }
    const l = list.findIndex(x => x.id === r.id); if (l >= 0) list[l] = { ...res.j, peaks: list[l].peaks };
    libChanged(); listAt = 0;
    toast(q.song ? uiText('copy.savedForSong', {kind: KIND_NL[kind], title: songTitle(q.song)}) : uiText('copy.savedKind', {kind: KIND_NL[kind]}), 3500, 'nod');
    if (cur) { P.sync(toP(cur)); pageTitle() }
    drawList(); drawMain();
  };
  showForm();
  d.querySelector<HTMLInputElement>('[name=name]')?.focus();
}

/** "Delen met andere band…": the take as a card in a shared space's channel (only takes cross; the server checks). */
function shareToSpace(anchor: HTMLElement, r: Rec) {
  return shareCard(anchor,'recording',r.id,takeLine(nameOf(r)),pillsOf(r,['uploader']));
}

// ---------- view ----------
let albumKey = '';
export function recordingBusy(){
  return !!(dirty || saving || unresolved || recorderBusy() || (active() && (newForm || editing || markFor)));
}
export async function showRecordings(id: number | null, edit = false, batch = 0, night = '', album = '', following?:()=>boolean, event?:Appointment) {
  entering++;
  try { await enterRecordings(id, edit, batch, night, album, following, event) }
  finally {
    // The cue tapped while the page was entered goes out now, on the recording as it was read.
    if (!--entering && !curLoad && heldCue) { heldCue = false; if (mine()) selectedAt(P.pos()) }
  }
}
async function enterRecordings(id: number | null, edit: boolean, batch: number, night: string, album: string, following?:()=>boolean, event?:Appointment) {
  // A share or withdrawal can arrive while a different page is open.
  // Refresh clean read views on re-entry, including a return to the same
  // ID. Live cue updates within a view don't route through here.
  const request=++nightRequest, who=owner();
  const current=()=>request===nightRequest && owner()===who && active() && (!following||following());
  if(album || (night && (!full() || new URLSearchParams(location.search).get('beoordelen')==='1'))){
    const resolved=await resolveNight(night||album);
    if(!current())return;
    if(album && resolved!==album){
      album=resolved;
      history.replaceState(history.state,'','/opnames/album/'+album+location.search+location.hash);
    }else if(night)night=resolved;
  }
  const section=night && full() ? sectionOf() : '';
  if(night && section && section!=='opnames' && !edit && parseNight(night)?.event){
    if(editing)leaveEditor(false);
    await openNight(night,false,{following,section,event}); return;
  }
  const reread=navigator.onLine && !edit && !recordingBusy();
  if (!edit && editing) leaveEditor(false);
  await refresh();
  if (!current())return;
  // The library: drawn once (and again for another member), fetched again when something changed.
  if (libFor !== owner()) { libFor = owner(); overviewRows = []; drawLibrary(true); libStale = true }
  if (libStale) { libStale = false; void reloadLibrary(true) }
  syncLibraryUrl(); libraryTabFromUrl();
  albumKey = '';
  if (album) {
    if (!await flushRecording()) return;
    cur = null; nightCur = null; nightUrl = false; groupHi = 0; newForm = null; albumKey = album; P.setViewing(0);
    document.title = "Foto's en video's · Akkoord";
    drawList(); drawMain(); return;
  }
  if (batch) { await openBatch(batch); return }
  const q = new URLSearchParams(location.search), t = q.get('t');
  const sm = /^\/opnames\/liedje\/(\d+)\/?$/.exec(location.pathname.replace(/^\/b\/[^/]+/, ''));
  if (sm && id === null && !night) {
    if (!await flushRecording()) return;
    cur = null; nightCur = null; nightUrl = false; groupHi = 0; newForm = null; P.setViewing(0);
    // Another band's song (a link from its chat), a deleted one or a number that never was:
    // the gone page (UX §4an), never a Liedje panel whose Werklijst the server refuses.
    if (full() && !songs.some(s => s.id === +sm[1])) {
      const asked = location.href, g = await api('GET', `/api/songs/${+sm[1]}`, undefined, true);
      if (location.href !== asked) return;
      if (isGone(g.status)) { songCur = 0; showGone('song'); return }
    }
    songCur = +sm[1]; songSel = q.get('take') ?? ''; markLibrarySong(songCur);
    document.title = `${songTitle(songCur) || uiText('uiLiedjes.liedje')} ${uiText('uiOpnames.opnamesAkkoord')}`;
    drawList(); drawMain(); return;
  }
  songCur = 0;
  if (night) {
    if (q.get('beoordelen') === '1') {
      const u = new URL(location.href);
      u.searchParams.delete('beoordelen');
      history.replaceState(history.state, '', u);
      await openNight(night, false);
      if (active()) await openJudge(night);
      return;
    }
    const rec = +(q.get('rec') ?? 0), group = +(q.get('groep') ?? 0);
    // The same page again (back/forward between a group and none, a reload of the app's state): no new load.
    if (section===nightSection && !section && (!reread||!cur) && nightUrl && nightCur?.key === night && edit === editing && t === null && (!rec || cur?.id === rec) && (rec || !cur || cur.id === wholeOf(nightCur, editing))) {
      groupHi = group; drawList(); drawMain(); return;
    }
    await openNight(night, false, { edit, rec, group, following, section, t: t !== null ? +t : undefined }); return;
  }
  if (id === null && !await flushRecording()) return;
  if (id === null && q.get('dag')) { cur = null; nightCur = null; newForm = { day: q.get('dag')!, event: Number(q.get('event')), manualEvent: q.has('event'), file: null, kind: 'session', song: 0, origin: 'avond' }; void checkPend() }
  // From a song's panel (/opnames?nieuw=home&liedje=5): that song preset, the kind asked (or preset by a Sporen button).
  // Vandaag → Snel → Opnemen (/opnames?microfoon=1): the same form, its record button focused (drawMain).
  else if (id === null && (q.has('nieuw') || q.has('microfoon'))) {
    const k = q.get('nieuw') as Kind;
    cur = null; nightCur = null;
    if (!newForm || newForm.song !== +(q.get('liedje') ?? 0)) { const kk = LOOSE_KINDS.includes(k) ? k : ''; newForm = { day: isoDay(Date.now()), file: null, kind: kk, song: +(q.get('liedje') ?? 0) || 0, origin: kk ? originOf({ kind: kk, song: 1 }) || undefined : undefined } }
    void checkPend();
  }
  else if (id !== null && (reread || id !== cur?.id || t !== null || edit !== editing || nightUrl)) await openRec(id, false, t !== null ? +t : undefined, edit, following);
  else if (id === null && !newForm) { cur = null; nightCur = null; nightUrl = false }
  if(following && !following())return;
  P.setViewing(cur?.id ?? 0);
  if (newForm && !cur) document.title = uiText('uiOpnames.opnameToevoegenAkkoord'); else pageTitle();
  drawList(); drawMain();
  // A comment's notice, or a reply or mention in the take's conversation
  // (Overleg forwards #m…), lands on that comment: seeked to and marked.
  const mark = /^#m(\d+)$/.exec(location.hash);
  if (mark && id && cur?.id === id) {
    showComment(+mark[1]);
    // Centred, so a phone's tab bar never covers the comment it came for.
    document.querySelector(`#rCms [data-cmi="${+mark[1]}"]`)?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }
  // openRec owns a newer nightRequest. Check the live route and account
  // after it returns, then consume the request before opening any dialog.
  if (q.get('uitbrengen') === '1' && id && active() && owner() === who) {
    const url = new URL(location.href);
    if (url.searchParams.get('uitbrengen') !== '1' || !url.pathname.endsWith('/opnames/' + id)) return;
    url.searchParams.delete('uitbrengen');
    history.replaceState(history.state, '', url);
    if (cur?.id !== id || !cur.take || cur.visibility !== 'band' || !may('beheer')) {
      toast(translate('publish.unavailable'));
      return;
    }
    const step = document.querySelector<HTMLElement>('#rMain [data-release-take], #rReleased');
    step?.scrollIntoView({ block: 'center' });
    step?.focus({ preventScroll: true });
    if (!cur.release) void releaseTake(cur).then(saved => { if (saved && active() && cur?.id === id && owner() === who) drawMain() });
    return;
  }
  if (q.get('delen')==='1' && id && cur?.id===id && cur.visibility==='band' && (cur.take || isLoose(cur) && mayLeave(cur))) {
    history.replaceState(history.state,'','/opnames/'+id);
    if (cur.take && !moreOpen) { moreOpen = true; drawMain() } // a take keeps Delen met andere band under ⋯
    const anchor = document.querySelector<HTMLElement>('#rMain [data-a=xshare]');
    if (anchor) void shareToSpace(anchor,cur);
  }
}

const RECORDINGS_CSS = `${CHANGES_CSS}${EDITION_CSS}${TRACKS_CSS}${KNIP_CSS}
.gl-wrap{margin:4px 0 14px;padding:10px 10px 8px;border:1px solid var(--line);border-radius:12px;background:var(--bg)}
.gl-h{margin:0 0 2px;color:var(--mut)}.gl-h b{color:var(--ink)}
.gl-big{overflow-x:auto;max-width:100%;contain:inline-size}.gl-big svg{display:block;max-width:100%;height:auto;overflow:visible}
.roll-track{position:relative;height:106px;background:repeating-linear-gradient(to bottom,var(--st-line) 0 1px,transparent 1px 5px) center / 100% 21px no-repeat}
.roll-track button.gl-dot{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:0;position:absolute;top:2px;width:56px;min-width:0;height:102px;border:0;padding:0;background:transparent;color:var(--ink);font-size:11px;font-weight:600;line-height:17px;white-space:nowrap;box-shadow:none}
.roll-track .gl-dot span:first-child{height:17px}
.roll-track button.gl-dot:is(:hover,:focus-visible,[aria-pressed=true],[aria-current=true]){background:var(--card);outline:2px solid var(--sup);outline-offset:-2px}
.gl-wrap .gl-legend,.roll-compare{display:flex;align-items:center;flex-wrap:wrap;gap:4px 12px;color:var(--mut)}
.roll-compare{margin-top:8px}.roll-compare button{min-height:44px;white-space:normal}
.gl-dot{cursor:pointer}.gl-dot:focus-visible{outline:none}.gl-dot:hover circle:not([fill=transparent]){filter:brightness(1.1)}.gl-dot:hover>circle[fill=transparent]{fill:color-mix(in srgb,var(--ink) 12%,transparent)}
.gl-tip{border:1px solid var(--line);border-radius:12px;padding:8px 10px;background:var(--card);margin:6px 0 4px;font-size:13.5px}
.gl-tip .row{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.gl-tip .sm,.gl-tip .btn{min-height:36px}
.gl-hint{margin:4px 0 0;color:var(--mut)}
.gl-wrap .gl-legend{margin:2px 0 0}
.sRecs li.sr-t.glsel{background:color-mix(in srgb,var(--acc) 10%,var(--card));box-shadow:inset 3px 0 0 var(--acc)}
.rsongpane{max-width:900px;padding:4px 4px 40px}.rsp-head{margin:0 0 8px}.rsp-head h2{margin:2px 0 4px;font-size:22px}
.rsp-back{display:inline-flex;align-items:center;gap:4px;color:var(--mut);text-decoration:none;min-height:32px}.rsp-back .ic{width:14px;height:14px}
.rsp-kick{margin:0;color:var(--mut);text-transform:uppercase;letter-spacing:.04em;font-size:11px}
.rform .rq{font-size:15px}.rmorek summary{cursor:pointer;color:var(--ink);font-weight:600;min-height:44px;display:inline-flex;align-items:center;gap:6px;list-style:none}.rmorek summary::-webkit-details-marker{display:none}.rmorek summary::before{content:"";width:7px;height:7px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(-45deg);transition:transform .15s}.rmorek[open] summary::before{transform:rotate(45deg)}.rmorek summary:hover{text-decoration:underline}.rmorek .rkinds{margin-top:6px}
.sRecs .source-line{grid-column:1/-1;display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;overflow-wrap:anywhere}
.sRecs .rl-when button.source-take{display:inline-flex;align-items:center;justify-content:center;min-height:28px;min-width:28px;padding:0}
.sRecs .source-take .ic{width:15px;height:15px}
.sRecs .source-line span{flex:1 1 105px}
.sRecs .source-line button{font-size:12px;min-height:28px;padding:2px 6px}
.sRecs .source-link{margin-block:8px;display:grid;gap:4px;padding-block:6px;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
.sRecs .source-panel a{font-size:13px;font-weight:600}
.sRecs .sp-box{margin-top:18px}.sRecs .sp-l{display:block;list-style:none;margin:0;padding:0}
.sRecs .sp-t .sr-a{display:flex;justify-content:flex-end}.sRecs .sp-t .sr-a .sm{width:auto;padding:0 8px}
.rl-grid>.rl-s{grid-column:1/-1}
#vRec.rdrop::after{content:attr(data-drop-label);position:absolute;inset:8px;display:grid;place-items:center;border:3px dashed var(--acc);border-radius:14px;background:color-mix(in srgb,var(--acc) 10%,transparent);font-weight:700;pointer-events:none;z-index:5}
#vRec{display:none}#vRec.active{display:grid;grid-template-columns:minmax(0,1fr);width:100%;min-height:0}
#vRec.active>.recm{display:none}
#vRec{position:relative}#rLibShow,#vRec>.vgrip,#rClose{display:none}
#vRec.has-rec #rClose{display:inline-flex;align-items:center;justify-content:center;position:sticky;top:8px;float:right;z-index:6;margin:0 0 -40px 8px;min-width:36px;min-height:36px;border-radius:9px;background:var(--bg)}
#vRec.has-rec #rMain>:first-child,#vRec.has-rec #rMain>.rnhead>h2{margin-right:48px}
/* Open next to the library on desktop and tablet: a divider sets the library's width (kept per device), the library can
   hide (also next to the editor, which then opens in the detail column); a page of its own on a phone. */
@media (min-width:701px){
  #vRec.active.has-rec{grid-template-columns:min(var(--rlw,400px),calc(100% - 340px)) minmax(0,1fr)}#vRec.active.has-rec>.recm{display:block}#vRec.has-rec #rBack{display:none}
  #vRec.has-rec:not(.lib-off)>.vgrip.at-rlw{display:block;left:calc(min(var(--rlw,400px),calc(100% - 340px)) - 5px)}
  /* Hidden library: a narrow rail where the library was, its button at the top, in the spot of the hide button
     (16 Dec: the show button used to float at the bottom, so the control jumped from top to bottom). */
  #vRec.active.has-rec.lib-off{grid-template-columns:44px minmax(0,1fr)}#vRec.has-rec.lib-off>.rlib{display:none}
  #vRec.has-rec.lib-off>#rLibShow{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:10px;grid-column:1;grid-row:1;
    align-self:stretch;min-height:0;margin:0;padding:14px 0 0;border:0;border-right:1px solid var(--line);border-radius:0;background:var(--bg);box-shadow:none;color:var(--mut)}
  #vRec.has-rec.lib-off>#rLibShow:hover{color:var(--ink);background:var(--card)}
  #vRec.has-rec.lib-off>#rLibShow .rail-l{writing-mode:vertical-rl;transform:rotate(180deg);font-size:13px;font-weight:600;letter-spacing:.02em}
  #vRec.has-rec.lib-off>.recm{grid-column:2;grid-row:1}
  /* The editor in the night page, in the recording's place (Bewerken switches the page in place): as tall as the pane. */
  #rnRec>#recEd{position:relative;inset:auto;box-shadow:none;z-index:auto;min-width:0;height:max(480px,calc(100dvh - 130px));border:1px solid var(--line);border-radius:12px;scroll-margin-top:8px}
  #rnRec>#recEd .re-top{flex-wrap:wrap;row-gap:4px}#rnRec>#recEd .re-top button{flex:none}
  #rnRec>#recEd .re-name{flex:1 1 180px}#rnRec>#recEd #reSrc{order:9;flex:1 1 100%;min-width:0;overflow-wrap:anywhere}
  #rnRec>#recEd{container-type:inline-size}
  @container (max-width:760px){
    #recEd .re-body{grid-template-columns:minmax(0,1fr);grid-auto-rows:max-content;overflow:auto;overscroll-behavior:contain}#recEd .re-waves{min-height:auto}
    #recEd .re-waves{grid-template-rows:auto auto auto}#recEd .re-mainwrap{height:min(46vh,420px)}
    #recEd .re-side{border-left:0;border-top:1px solid var(--line);overflow:visible}
  }
  .rn-bar .rn-play,.rn-bar .rn-tog{display:none}.rn-bar:not(:has(.rn-pick)){display:none}
  /* Edit mode: the editor gets the pane's full width (as when it was a column of its own); the night's parts keep the padding. */
  .recm:has(.rnight.editing){padding:12px 0 60px}.rnight.editing{max-width:none}
  .rnight.editing>:not(#rnRec){padding-inline:20px;max-width:1100px}
  .rnight.editing #rnRec>#recEd{border-inline:0;border-radius:0}
}
/* The night page: header, its whole recording, the takes by publisher. On a phone the takes come first: the
   recording is one line above them (play, length, chapters) until tapped; editing takes the full window. */
 .rnight{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;max-width:1100px;min-width:0}
#vRec.active.session-view.has-rec{grid-template-columns:minmax(0,1fr)}
#vRec.active.session-view.has-rec>.recm{grid-column:1;grid-row:1}
#vRec.session-view :is(#rBack,#rClose,#rLib,#rLibShow),#vRec.session-view>.vgrip{display:none!important}
#vRec.session-view #rMain>#rNight{margin-inline:auto;max-width:900px}
#rnSession:empty,.session-plan :is(#rnMedia,#rnRec,#rnTakes){display:none}
#rnSession{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0;overflow-wrap:anywhere}
#rnSession:empty{display:none}
#rnSession #vReh{overflow:visible}
#rnSession .rwrap{padding:0;margin:0}
#rnSession .srSummary{border-bottom:0;margin-bottom:0}
.sessionLinks,.sessionInfo,.sessionActions,.sessionLinks>div{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.sessionLinks,.sessionInfo{justify-content:space-between}
.sessionLinks{border-bottom:1px solid var(--line);padding-bottom:10px}
.sessionLinks a,.sessionInfo a{display:inline-flex;align-items:center;gap:5px;min-height:36px}
.sessionLinks a[aria-current]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.sessionInfo>div{font-weight:600;min-width:0}
.sessionInfo a:not(.btn),.sessionLinks>a,#rnPlayed a{color:var(--accent-text)}
.rnLog,#rnSession .wbwcosts{background:var(--card);border-radius:12px;padding:14px;border:1px solid var(--line);margin:0}
#rnPlayed ol{display:grid;gap:6px;padding-left:22px}
/* Afronden checklist (sessionpage.ts): done items ticked in ink, open ones with their one action. */
.rnCheck{border:1px solid var(--line);border-radius:12px;padding:10px 14px;background:var(--bg);container-type:inline-size}
.rnCheckH{display:flex;align-items:baseline;gap:8px;justify-content:space-between}.rnCheckH h3{margin:0;font-size:15px}.rnCheckH .small{color:var(--mut)}
.rnCheck ul{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:2px}
.rnCheck li{display:flex;align-items:center;gap:8px;min-height:38px;border-top:1px solid color-mix(in srgb,var(--line) 60%,transparent)}
.rnCheck li>span{flex:1;min-width:0;overflow-wrap:break-word}
/* A column too narrow for a line and its buttons (Afronden beside the
   inspector, S56) puts the buttons under the line: words stay whole. */
@container (max-width:520px){
  .rnCheck li:is([data-wrap=notities],[data-wrap=kosten]){display:grid;grid-template-columns:15px minmax(0,1fr);padding-block:8px}
  .rnCheck li:is([data-wrap=notities],[data-wrap=kosten]) :is(button,a,.row){grid-column:2;justify-self:start;white-space:normal}
}.rnCheck li .ic{width:15px;height:15px;flex:none}
.rnCheck li.done{color:var(--mut)}.rnCheck li.done .ic{color:var(--ink)}
.rnCheck li.open{font-weight:600}.rnCheck li.open .ic{color:var(--mut)}
.rnCheck li.opt{color:var(--mut)}.rnCheck li.opt .ic{color:var(--mut)}
.rnCheck li :is(.btn,button){min-height:34px;flex:none}
.rnCheckFold{border-top:0;padding-top:0;margin-top:0}
.rnCheckFold>summary{list-style:none;cursor:pointer;justify-content:flex-start;align-items:center;min-height:40px;margin:-4px 0}
.rnCheckFold>summary::-webkit-details-marker{display:none}
.rnCheckFold>summary .ic{width:15px;height:15px;flex:none;color:var(--mut);transition:transform .15s}
.rnCheckFold[open]>summary .ic{transform:rotate(90deg)}
.rnCheck.allDone .rnCheckFold>summary h3{color:var(--mut);font-weight:600}
@media(max-width:700px){
  .sessionLinks>div{flex:1 1 270px;gap:4px}
  .sessionLinks>div a{justify-content:center;flex:auto;padding-inline:5px}
  #rnSession .sessionLinks a,#rnSession .sessionActions>*{min-height:40px}
  #rnSession .sessionActions>*{flex:auto;justify-content:center}
  #rnSession .wbwcosts{padding:10px}
}

.rnhead{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;min-width:0;overflow-wrap:anywhere}.rnhead h2{margin:0}.rnhead p{margin:0}
#rnMedia:empty,#rnTakes:empty,.rl-night .rbar:empty,.rnight.editing .rn-same-edit,.rnight.rec-open .rn-same-edit{display:none}
@media(min-width:701px){.rnight .rn-same-edit{display:none}}
.rnight .rhead p a{display:inline-block;line-height:24px}
/* An empty album should not push the open take and its timeline down.
   Real albums, pending uploads and warnings keep their normal layout. */
@media(min-width:701px){
  .rnight.rec-open .malb:has(>.malb-h+.mempty:last-child){display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;margin:0;padding:0}
  .rnight.rec-open .malb:has(>.malb-h+.mempty:last-child)>*{margin:0}
}
.rnight .malb-h [data-m=add]{background:var(--card);color:var(--ink);border-color:var(--line)}
.rnight .malb-h [data-m=add]:hover{border-color:var(--mut)}
.rn-rec{min-width:0}.rnight.has-night .rn-rec:not(:has(#recEd)){border-top:1px solid var(--line);padding-top:12px}
.rn-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:8px}
.rn-tog{display:flex;align-items:center;gap:8px;flex:1;min-width:0;text-align:left;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:6px 10px;min-height:40px}
.rn-tog .rn-what{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rn-tog .small{color:var(--mut)}
.rn-tog[aria-expanded=true] .ic{transform:rotate(180deg)}
.rn-pick{display:flex;flex-wrap:wrap;gap:4px}.rn-pick [aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.rn-h{margin:0 0 4px;font-size:15px}.rn-takes .rl-nbody{margin-top:0}
@media (max-width:700px){
  /* An object page on a phone (U90, objectpage.ts): the compact header replaces the top bar, the night's header
     and both back links; the recording comes first, then the takes, then the photos. The session's and the
     recording's secondary actions live in the header's ⋯ sheet. */
  .rnight>.objhead{order:-2;margin:-8px 0 0;top:-8px;box-shadow:-10px 0 var(--bg),10px 0 var(--bg)}
  #vRec:has(.rnight>.objhead) #rBack,.rnight #rnHead,.rnight .sessBack,.rnight .sessUpload,.rnight .maanh{display:none}
  .rnight #rnRec{order:1}.rnight #rnTakes{order:2}.rnight #rnMedia{order:3}
  .rnight.has-night .rn-rec:not(:has(#recEd)){border-top:0;padding-top:0}
  .rnight .sessionLinks{border-bottom:0;padding-bottom:0}
  .rnight .sessionLinks>div{flex-basis:100%}
  .rnight.rec-open:not(.editing) #rnBody{display:flex;flex-direction:column}
  #rnBody>.rhead{order:6}#rnBody>.rwave{order:1;margin-top:0}#rnBody>.rtrans{order:2}#rnBody>.rhead-after{order:3}
  #rnBody>.rhead.rpupil{order:0}
  #rnBody>.rtmarks{order:4}#rnBody>h3,#rnBody>#rChaps{order:5}#rnBody>#rCms{order:7}
  #rnBody .rbar>:not([data-a=practiceTake],[data-a=alongTake],.rfav,.pri,#rState),#rnBody .rmore{display:none}
  #rnBody .rbar:not(:has(>[data-a=practiceTake],>[data-a=alongTake],>.rfav,>.pri)){display:none}
  #rnBody .rhead-after>.rbar{order:-1}
  #rnBody .rbar>:is([data-a=practiceTake],[data-a=alongTake]){flex:1 1 auto;justify-content:center;min-height:44px}
  #rnBody .rbar>.rfav{min-height:44px}
  .rnight.take-open .rn-bar,.rnight.take-open #rnBody>.rhead:first-child>:is(h2,p.small){display:none}
  .rnight.take-open #rnBody{display:grid;grid-template-columns:minmax(0,1fr)}
  .rnight.take-open #rnBody>.rtrans{margin-bottom:8px}
  /* Collapsed on a phone, the recording still shows its chapter waveform (U56 #15); the rest opens with the bar. */
  #vRec .rnight:not(.rec-open) .rn-body>:not(.rwave),.rnight.rec-open .rn-play{display:none}
  .rnight:not(.rec-open) .rn-body>.rwave{margin-top:0}.rnight:not(.rec-open) .rn-body>.rwave canvas{height:72px}.rnight:not(.rec-open) .rn-body>.rwave :is(.rclw,#rCf){display:none}
  #vRec.has-rec #rMain>:first-child,#vRec.has-rec #rMain>.rnhead>h2{margin-right:0}
  .rnight .malb{margin:0;padding:0}
  .rnight .malb-h{margin:0;gap:4px 8px}
  .rnight .malb-h [data-m=add]{min-height:36px}
  .rnight .malb-h .maanh{margin:0}
  .rnight .malb:has([data-m=add]) .mempty{display:none}
  .rn-bar .rn-pick{flex-basis:100%}
}
@media (pointer:coarse){#rnBody .rbar>:is([data-a=practiceTake],[data-a=alongTake]){min-height:44px}#rnBody .rbar>.rfav{min-height:44px}} /* COH-12: the same targets for a finger at any width */
@media (max-width:700px){#vRec.has-rec #rClose{display:none!important}#vRec.active.has-rec{grid-template-columns:minmax(0,1fr)}#vRec.active.has-rec>.rlib{display:none}#vRec.active.has-rec>.recm{display:block}#rBack{display:inline-flex;gap:4px;align-items:center;margin-bottom:8px}}
.rtmarks{margin:6px 0 0}.rtmarks .rmks{padding-left:0}
.rsum{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline}.rsum .ic{vertical-align:-3px}.rsum-h{color:var(--mut)}
/* Wie hoort dit?: one ladder, the current step in ink, the steps below it ticked; calm, no colour fields. */
.rladder{container-type:inline-size;display:grid;gap:6px;border-top:1px solid var(--line);margin-top:8px;padding-top:8px;max-width:820px}
.rladder> :is(#rReleased,[data-release-take]){min-height:44px;justify-self:start}
.lad-h{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline}.lad-h .small{color:var(--mut)}
.lad-steps{display:flex;flex-wrap:wrap;align-items:center;gap:4px 0}
.rladder .lad-step{display:inline-flex;align-items:center;gap:5px;min-height:38px;justify-content:center;background:var(--bg);color:var(--mut)}
.lad-step.on:not(.here){background:var(--card);color:var(--ink);border-color:var(--line)}.lad-step .ic{width:14px;height:14px}
.lad-step.here{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.lad-step[disabled]{opacity:.78}
.lad-sep{width:14px;height:1px;background:var(--line);flex:none}
.rhead-after{margin-top:4px}
@container (max-width:680px){
  .lad-steps{gap:6px}.lad-sep{display:none}
  .rladder .lad-steps .lad-step{flex:1 1 calc((100% - 6px)/2);min-width:min-content;max-width:100%;min-height:44px;padding:5px 7px;font-size:13px;white-space:normal;overflow-wrap:normal;line-height:1.25}
  .lad-steps .lad-step .ic{flex-shrink:0}
}
.rbar .rfav .avs{margin-left:4px}
.rpills{margin:2px 0 4px}.rpills .tpills{margin:0}
.rhead h2 .tname{font-weight:inherit}.rhead h2 .tsub{font-size:.7em}
.rdaytakes{list-style:none;margin:2px 0 0 10px;padding:0 0 0 10px;border-left:2px solid var(--line);display:grid;gap:3px;font-size:13px}
.rdaytakes a{color:inherit;text-decoration:none}.rdaytakes a:hover .tname{text-decoration:underline}
.rsong a{min-width:0;flex:1 1 160px}.rchaps .rt .tfacts{display:block}
.rbadge.ref{background:color-mix(in srgb,#1c7ed6 22%,var(--card))}
.rbadge.smpb{background:color-mix(in srgb,var(--sup) 18%,var(--card))}
.rbtext{margin:0;padding:6px 10px;border-left:3px solid var(--acc);background:var(--card);border-radius:0 8px 8px 0;white-space:pre-wrap;max-width:70ch}
.rbtakes>li .rt{display:flex;gap:4px;align-items:center;flex-wrap:wrap}
.rbadge{display:inline-block;margin-left:6px;font-size:11px;font-weight:700;border-radius:20px;padding:0 7px;background:color-mix(in srgb,#d9a400 25%,var(--card));color:var(--ink);vertical-align:middle;white-space:nowrap}
h2 .rbadge{font-size:12px}
.recm{overflow:auto;min-height:0;padding:16px 20px 60px}
.rec-decision{width:min(92vw,480px);color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:0 16px 16px;overflow-wrap:anywhere}
.rec-decision header{display:grid;grid-template-columns:1fr auto;align-items:center;position:sticky;top:0;background:var(--bg);padding-block:12px;gap:8px}
.rec-decision::backdrop{background:#0009}.rec-decision .row{margin-top:14px}.rec-decision button{white-space:normal}
#vRec .rhead{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;max-width:1100px;overflow-wrap:anywhere}.rhead p{margin:0}.rhead a{color:var(--sup)}
#vRec .rhead h2{margin:0;overflow-wrap:anywhere}#vRec .rhead{min-width:0}
.rwave{margin:12px 0 0;color:var(--mut);max-width:1400px}
.rwave canvas{display:block;width:100%;height:150px;color:var(--ink);background:var(--card);border-radius:10px;touch-action:none;cursor:pointer}
.rtrans{display:flex;flex-wrap:wrap;gap:6px;align-items:center;max-width:1400px}
.rtrans .chk{margin:0}.rtime{font-variant-numeric:tabular-nums}
.rtrans [aria-pressed=true],.rfav[aria-pressed=true],.rchaps [data-a=cloop][aria-pressed=true],.rsong [aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
#rNow{max-width:30ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.redit{margin-top:8px}
.rchaps{list-style:none;padding:0;margin:6px 0;display:grid;gap:4px;max-width:1100px}
.rchaps>li{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:5px 8px}
.rchaps>li.now{border-color:var(--acc);box-shadow:inset 3px 0 0 var(--acc)}
.rchaps .n{width:1.6em;text-align:right;color:var(--mut);font-variant-numeric:tabular-nums}
.rchaps .rt{flex:1 1 200px}.rchaps .rt a{color:var(--sup)}
.rchaps input[data-f=title]{flex:1 1 180px;min-height:32px}.rchaps select{min-height:32px;max-width:220px}
.rchaps .rbtns{display:inline-flex;gap:2px;flex-wrap:wrap}.rchaps .rm,.rmk .rm{border:0;background:none;color:var(--mut)}
.rfav .avs{margin-left:2px}
.rmks{flex:1 1 100%;display:flex;flex-wrap:wrap;gap:4px;padding-left:2.4em}
.rmk{display:inline-flex;align-items:center}.rmk .ic{color:light-dark(#6a33bd,#b197fc)}
.rmkf{display:inline-flex;gap:4px;align-items:center}.rmkf input{min-height:32px}
.rskips{list-style:none;padding:0;margin:4px 0;display:grid;gap:3px;max-width:700px}
.rskips li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.rsens{max-width:1100px}.rsens summary{cursor:pointer;font-weight:600;font-size:13.5px}.rsens label{display:flex;gap:8px;align-items:center;margin:4px 0}.rsens input[type=range]{width:160px}
#recRecoveries:empty{display:none}#recRecoveries{display:grid;gap:10px;min-width:0}.rform{display:grid;gap:10px;max-width:640px}.rform p{margin:0}
.rpick{display:block;border:2px dashed var(--line);border-radius:12px;padding:18px;text-align:center;cursor:pointer;font-weight:600}
.rpick:hover{border-color:var(--mut)}.rpick input{position:absolute;opacity:0;width:1px;height:1px}
#vRec .rnote:not(#rnSession *){background:color-mix(in srgb,#d9a400 16%,var(--card));border-radius:10px;padding:8px 10px}
.rprog{height:10px;border-radius:6px;background:var(--card);overflow:hidden;border:1px solid var(--line)}
.rprog i{display:block;height:100%;background:var(--acc);transition:width .3s}.rprog.an i{background:#2f9e44}
.rday{display:grid;gap:1px;padding:6px 10px;border-radius:8px;background:var(--card);color:inherit;text-decoration:none;margin-top:4px}
.rday:hover b{text-decoration:underline}.rwhole{grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 10px}.rwhole>a:first-child{display:grid;gap:1px;color:inherit;text-decoration:none;min-width:0}.rwhole b .ic{width:15px;height:15px;vertical-align:-2px}.rwhole .small{color:var(--mut)}.rwhole .btn{min-height:36px}.rday.add{display:flex;gap:6px;align-items:center;background:none;border:1px dashed var(--line);font-size:13px}
.rsong{list-style:none;padding:0;margin:0;display:grid;gap:4px}.rsong li{display:flex;gap:6px;align-items:center}.rsong .sp{flex:1}
.rsong a{color:inherit;text-decoration:none}.rsong a:hover b{text-decoration:underline}.rsong .rsl{padding-left:40px;gap:10px}
.rcmsec{margin-top:10px}
.rrefh{display:flex;gap:6px;align-items:baseline;margin:0 0 8px;padding:6px 8px;border-radius:8px;background:color-mix(in srgb,#1c7ed6 10%,var(--card))}.rrefh a{color:var(--sup)}
.rab{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 8px}
/* the song's Opnames panel (inspector): lines like the library's (reclib.ts): play, date + part (to the sessie), pills, length, actions */
.sRecs{container-type:inline-size}
.sRecs .srh{display:flex;flex-wrap:wrap;gap:2px 10px;align-items:baseline;margin:0 0 10px;color:var(--mut)}.sRecs .srh-n{color:var(--ink);font-weight:650}
.sRecs .rrefh .ic{width:14px;height:14px;flex:none;align-self:center;color:light-dark(#1c6fc2,#74b5ff)}
.sRecs .rtl{display:block;list-style:none;margin:0;padding:0}
.sRecs li.sr-g{display:flex;flex-wrap:wrap;gap:2px 6px;align-items:center;margin:14px 0 2px;padding:0 6px;border-radius:0;background:none;font-size:12.5px;color:var(--mut)}
.sRecs li.sr-g:first-child{margin-top:0}.sRecs li.sr-g b{color:var(--ink);font-weight:650}.sRecs li.sr-g .ic{width:14px;height:14px;flex:none}
.sRecs li.sr-g.rrefh .ic{color:light-dark(#1c6fc2,#74b5ff)}
.sRecs li.sr-t[data-open]{cursor:pointer}.sRecs li.sr-t[data-open]:hover{background:color-mix(in srgb,var(--sup) 7%,transparent)}
.sr-cmn{display:inline-flex;align-items:center;gap:3px;font-size:12px;color:var(--mut);white-space:nowrap;margin-left:6px}.sr-cmn .ic{width:13px;height:13px}
.sRecs li.sr-t{display:grid;grid-template-columns:30px minmax(0,1fr) auto auto;grid-template-areas:"p w w t" "p i a a";gap:2px 8px;align-items:center;padding:6px;border-radius:8px;border-bottom:1px solid color-mix(in srgb,var(--line) 55%,transparent)}
.sRecs li.sr-t:hover,.sRecs li.sr-t.on{background:var(--card)}
.sRecs li.sr-t.isref{box-shadow:inset 3px 0 0 light-dark(#1c6fc2,#74b5ff)}
.sRecs .sr-t>.rl-play{grid-area:p;align-self:center}
.sRecs .rl-when{grid-area:w;display:flex;flex-wrap:wrap;align-items:center;gap:0 6px;min-width:0;font-size:13.5px;color:var(--mut)}
.sRecs .source-facts{flex-basis:100%;min-width:0;white-space:normal;font-size:12px;line-height:1.45;overflow-wrap:anywhere}
.sRecs .rl-when a{flex:none;color:var(--ink);font-weight:650;text-decoration:none}.sRecs .rl-when a:hover{text-decoration:underline}
.sRecs .rl-when>span:not(.rl-f)::before{content:"· "}
.sRecs .rl-when .rl-f{margin:0}
.sRecs .rl-when .sr-timing{margin-left:auto;color:var(--accent,var(--ink));display:inline-flex;align-items:center;min-height:24px;font-size:12px}
.sRecs .sr-i{grid-area:i;display:flex;flex-wrap:wrap;gap:3px 6px;align-items:center;min-width:0;font-size:12.5px}
.sRecs .sr-i .tpills{margin:0}.sRecs .sr-i .rbadge{margin:0}
.sRecs .sr-o{flex:0 1 auto;color:var(--mut);text-decoration:none;min-width:0;overflow-wrap:anywhere}.sRecs .sr-o:hover{color:var(--ink)}.sRecs .sr-o:hover .rl-kind,.sRecs .sr-o:hover .tname{text-decoration:underline}
.sRecs .sr-o .tname{color:var(--ink);font-weight:600}.sRecs .sr-o .rl-kind{margin-right:2px}
.sRecs .sr-t>.rtime{grid-area:t;justify-self:end;color:var(--mut);font-variant-numeric:tabular-nums}
.sRecs .sr-a{grid-area:a;display:grid;grid-template-columns:30px 38px 36px 30px 30px;gap:4px;justify-self:end}
.sRecs .sr-a .sm{min-height:30px;min-width:0;width:100%;padding:0;display:inline-flex;align-items:center;justify-content:center;gap:2px;font-size:12px}
.sRecs .sr-a .ic{width:14px;height:14px}.sRecs .sr-a .rfav b{font-size:11.5px}
.sRecs li.rsl{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center;padding:4px 6px 8px 44px}
@container (min-width:560px){.sRecs li.sr-t{grid-template-columns:30px minmax(0,1fr) 44px auto;grid-template-areas:"p w t a" "p i t a" "p v v v"}}
.sRecs li.sr-t{grid-template-areas:"p w w t" "p i a a" "p v v v"}
.sRecs .sr-wave{grid-area:v;position:relative;display:block;height:36px;margin-top:4px}.sRecs .sr-wave:empty{display:none}
.sRecs .sr-wave svg{position:absolute;inset:1px 0 13px;width:100%;height:calc(100% - 14px);fill:var(--mut)}
.sRecs .sw-head{position:absolute;top:0;bottom:12px;width:3px;background:var(--ink);box-shadow:0 0 0 2px var(--card);pointer-events:none}
.sRecs li.sr-t.isref .sr-wave svg{fill:light-dark(#1c6fc2,#74b5ff)}
.sRecs .sw-bands{position:absolute;inset:0;display:block}
.sRecs .sw-bands i{position:absolute;top:0;bottom:0;display:block;background:color-mix(in srgb,var(--line) 45%,transparent);border-left:1px solid var(--line);overflow:hidden}
.sRecs .sw-bands i.odd{background:transparent}.sRecs .sw-bands i.est{border-left-style:dashed}
.sRecs .sw-bands em{position:absolute;left:3px;bottom:0;font-style:normal;font-size:9.5px;line-height:11px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:calc(100% - 4px)}
.sRecs .sr-det{grid-column:2/-1;font-size:12px;color:var(--mut)}.sRecs .sr-det summary{cursor:pointer;min-height:24px;display:inline-flex;align-items:center}
.sRecs .sr-det .source-facts{display:block}
.rbadge.new{background:color-mix(in srgb,var(--acc) 20%,var(--card));color:var(--accent-text)}.rbadge.sel{background:color-mix(in srgb,#2f9e44 22%,var(--card))}.rbadge.keep{background:none;padding:0 2px;color:light-dark(#b0215a,#f783ac);line-height:0}.rbadge.keep .ic{width:13px;height:13px}.rbadge.own{background:color-mix(in srgb,#7a3fd0 22%,var(--card))}
.rhelp{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 12px;max-width:820px}.rhelp .row{flex-basis:100%}
#rJobs:empty,#rMeta:empty{display:none}#rJobs .ic{vertical-align:-3px}
.rwork{margin:6px 0;border:1px solid var(--line);border-radius:8px;padding:4px 10px}.rwork summary{cursor:pointer;font-weight:600;padding:9px 0}
.rwork ul{list-style:none;margin:4px 0;padding:0}.rwork li{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;padding:4px 0;border-top:1px solid var(--line)}
.rwork .rwk-n{flex:1 1 150px}.rwork .rwk-s{color:var(--sub)}.rwork li[data-state=failed] .rwk-s{color:var(--warn,#c92a2a)}.rwork .rwk-h{flex-basis:100%}
.rwork li button{margin-left:auto;min-height:40px}.rbadge.warn{background:color-mix(in srgb,#e03131 25%,var(--card))}
.rgain{display:inline-flex;align-items:center;gap:3px;color:var(--mut)}.rgain input{width:4.2em;min-height:30px}
.rday.new{box-shadow:inset 3px 0 0 var(--acc)}
.pday:has(> .prec){position:relative}.prec{position:absolute;right:4px;top:4px;color:var(--mut);line-height:0}.prec .ic{width:14px;height:14px}.prec.new{color:var(--accent-text)}
.redit .seg button[disabled]{opacity:.4}
@media(max-width:700px),(max-height:500px){
  #vRec .recm{padding:8px 10px 24px}
  #rBack{margin-bottom:6px;min-height:36px}
  .rbar button,.rmore button,#rForm button,.rchaps button{white-space:normal;overflow-wrap:anywhere;min-height:38px;padding:6px 9px;font-size:14px}
  .rbar:has([data-a=more][aria-expanded=false]) :is([data-a=helpers],[data-a=keep],[data-a=export]):not([aria-pressed=true]:is([data-a=export],[data-a=helpers])){display:none}
  .rbar [data-a=more]{order:0;min-width:38px}
  #vRec .rhead p a{display:inline-block;min-height:24px;line-height:24px}
  .rbar [data-a=helpers],.rbar [data-a=keep],.rbar [data-a=export]{order:1}
  .rbar #rState:empty,.rhead p:empty,.rtrans .sp,.rtrans #rNow:empty{display:none}
  .rwave canvas{height:clamp(92px,17dvh,140px)}
  .rtrans button,.rtrans select{min-height:38px;padding-inline:8px}
  .rtrans .seg button{min-height:34px}
  .rtrans #rNow:not(:empty){flex-basis:100%}
  #rForm select{max-width:100%;text-overflow:ellipsis}
  .rpick span,.rchaps .rt{overflow-wrap:anywhere}
}
@media(max-width:365px){.rbar button{padding-inline:6px;font-size:13px}}
@media print{#vRec{display:none!important}}`;

/**
 * "Selectie publiceren als eigen opname": each chosen song becomes a take of
 * its own for the band while this one stays private. The publishing code
 * (edition.ts, onEditionRequest) wires in by listening for the `akkoord:edition` event
 * ({recording, chapters: chapter ids in time order}) and calling
 * preventDefault(); unsaved edits are saved first so the ids and spans are the
 * server's.
 */
async function studioPublish(ids: string[]) {
  if (!cur) return;
  if (!ids.length) { await publishSelection(cur); return } // nothing picked: the saved choice, in the dialog
  if (saving) await saving;
  if (dirty) await save();
  const chapters = cur.chapters.filter(c => c.id && ids.includes(c.id)).map(c => c.id!);
  if (!chapters.length) { toast(uiText('uiOpnames.opslaanLukteNogNietProbeer')); return }
  const ev = new CustomEvent('akkoord:edition', { detail: { recording: cur.id, chapters }, cancelable: true });
  if (dispatchEvent(ev)) toast(uiText('uiOpnames.eigenOpnamesMakenKanNog'), 5000);
}

/** What the editor (recstudio.ts) works through. */
const studioHost = {
  rec: () => cur,
  songs: () => songs,
  dur,
  now,
  seek: (t: number) => seek(t),
  toggle: () => toggle(),
  ensure: () => ensure(),
  changed: (key = '') => { if (!cur) return; queueSave(false, key); P.sync(toP(cur)) },
  meta: () => { queueSave(); drawList(); if (cur && !dayEvents.has(cur.day)) void fillEvents(cur) },
  day: (day: string) => changeDay(day),
  undo: (redo: boolean) => undoRedo(redo),
  canUndo: () => hist.canUndo || (!!cur && docOf(cur) !== lastDoc),
  canRedo: () => hist.canRedo,
  saveState: () => unresolved && unresolved === cur ? uiText('uiOpnames.conflictNietOpgeslagen') : saving ? uiText('setlist.saving') : dirty ? uiText('setlist.pending') : saveMsg,
  quietNear: (t: number, on: boolean) => quietNear(t, on),
  snapOn: () => snapOn,
  setSnap: (on: boolean) => { snapOn = on; store('akkoord.rec.snap', on) },
  shuttle: (k: 'j' | 'k' | 'l') => shuttleKey(k),
  proposal: () => cur ? proposals.get(cur.id) ?? null : null,
  propose: () => repropose(),
  dropProposal: () => { if (cur) { proposals.delete(cur.id); drawMain() } },
  analysing: () => cur ? anText(cur.id) : '',
  regions: () => cur ? regionsOf.get(cur.id) : undefined,
  sens: () => sens,
  setSens: (o: Partial<Sensitivity>) => { sens = sensitivity({ ...sens, ...o }); store('akkoord.rec.sens', sens) },
  defaultSens: () => { sens = { ...DEFAULT_SENS }; store('akkoord.rec.sens', sens) },
  normDb: () => cur ? recNormDb(cur) : 0,
  eventOptions: () => cur ? eventOptions(dayEvents.get(cur.day) ?? [], cur.event) : '',
  setOptions: () => cur ? setOptions(cur.own_setlist, cur.event && cur.setlist && !cur.own_setlist ? uiText('uiOpnames.setlijstVanDeAfspraak') : uiText('firstday.noSetlist')) : '',
  assignSetlist: () => assignSetlist(),
  publishSelection: (ids: string[]) => studioPublish(ids),
  canPublish: () => !!cur && canPublishSel(cur),
  publishing: () => !!cur && publishing.has(cur.id),
  publishUpdate: async () => { if (cur) await publishSelection(cur, false) },
  close: () => leaveEditor(),
};

export function initRecordings() {
  initParts(id => cur?.id === id && ensure(), id => { if (cur?.id === id && active()) drawJobs() });
  bindFilesPanels();
  const v = $('vRec');
  // The library frame is installed before the language catalogue arrives.
  v.innerHTML = `<section class="rlib" id="rLib" data-i18n-label="uiOpnames.bibliotheekVanOpnames" aria-label="${uiAttribute('uiOpnames.bibliotheekVanOpnames')}"></section>
    <button id="rLibShow" class="sm" data-i18n-label="uiOpnames.bibliotheekTonen" aria-label="${uiAttribute('uiOpnames.bibliotheekTonen')}" aria-expanded="false" aria-controls="rLib" data-i18n-tip="uiOpnames.bibliotheekUitklappen" data-tip="${uiAttribute('uiOpnames.bibliotheekUitklappen')}">${icon('right')}<span class="rail-l" data-i18n="rail.opnames" aria-hidden="true">${uiText('rail.opnames')}</span></button>
    <section class="recm" data-i18n-label="firstcard.recording" aria-label="${uiAttribute('firstcard.recording')}"><button id="rClose" class="sm" data-i18n-label="firstcard.close" aria-label="${uiAttribute('firstcard.close')}" data-i18n-tip="uiOpnames.sluitenEscTerugNaarAlle" data-tip="${uiAttribute('uiOpnames.sluitenEscTerugNaarAlle')}">${icon('x')}</button><button id="rBack" data-i18n="rail.opnames" class="sm" data-i18n-label="uiOpnames.terugNaarDeBibliotheek" aria-label="${uiAttribute('uiOpnames.terugNaarDeBibliotheek')}" data-i18n-tip="uiOpnames.terugNaarAlleOpnamesEsc" data-tip="${uiAttribute('uiOpnames.terugNaarAlleOpnamesEsc')}">${icon('back')} ${uiText('rail.opnames')}</button><div id="rMain"></div></section>`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'recCss', textContent: RECORDINGS_CSS + LIB_CSS + JUDGE_CSS + COMMENT_CSS + EXPORT_CSS + RECORD_CSS }));
  initJudge(async id => {
    const r = await api<Rec>('GET', `/api/recordings/${id}`, undefined, true);
    return r.ok && r.j.visibility === 'band' ? toP(r.j) : null;
  });
  window.addEventListener('judgechange', () => {
    if (active()) {
      drawRatings();
      if (nightCur) drawNightParts();
      if (cur && !editing) {
        const r = cur;
        const line = document.getElementById('rRating');
        if (line) line.innerHTML = ratingLine(judged(r.id));
        document.querySelectorAll<HTMLElement>('#rChaps [data-jchapter]').forEach(el => {
          el.innerHTML = ratingLine(judged(r.id, el.dataset.jchapter));
        });
      }
    }
    else libStale = true;
  });
  window.addEventListener('judgeref', async () => {
    libChanged();
    const result = await api<SongRef[]>('GET', '/api/recordings/refs', undefined, true);
    if (!result.ok) return;
    refs = result.j;
    for (const r of list) r.reference = refs.some(y => y.recording === r.id);
    if (cur) cur.reference = refs.some(r => r.recording === cur!.id);
    if (active() && !dirty) drawMain();
  });
  initLibrary($('rLib'), {
    open: r => openRow(r),
    openNight: k => { void openNight(k) },
    archived: k => { listAt = 0; if (nightCur?.key === k) void loadNight(k).then(n => { if (n && nightCur?.key === k) { nightCur = n; drawNightParts() } }) },
    // Bewerken: the night's page switches to edit mode in place (the recording's own page without a night).
    edit: (id, k) => {
      if (k && nightCur?.key === k && cur?.id === id) { nightUrl = true; if (!editing) enterEditor(); return }
      void (k ? openNight(k, true, { edit: true, rec: id }) : openRec(id, true, undefined, true));
    },
    play: (ids, start, at) => { void playIds(ids, start, at) },
    current: () => ({ id: cur?.id ?? 0, night: nightCur?.key ?? '' }),
    badge: r => badge(r),
    songs: () => songs, sets: () => sets, members: () => members,
    clock,
    overview,
    openSong: (id, take) => { nav(`/opnames/liedje/${id}${take ? `?take=${encodeURIComponent(take)}` : ''}`) },
    currentSong: () => songCur,
    renameJam: id => { void renameJam(id) },
    toSong: id => { void toSong(id) },
    propose: id => { void proposeIdea(id) },
  });
  P.initPlayer();
  P.onPlayer(e => {
    if (!active()) return;
    if (mine() && e==='cue') selectedAt(P.pos());
    if (e === 'state') laneKey = ''; // a stretch comment shows whether it repeats
    if (mine()) tickUI();
    if (e !== 'state') return;
    if (nightCur) drawNightParts();
    // Changing playback from Nu speelt must update the workspace too.
    const rate = document.getElementById('rSpeed') as HTMLSelectElement | null;
    if (rate) rate.value = String(P.recordingSpeed());
    const all = document.getElementById('rAll') as HTMLInputElement | null;
    if (all) all.checked = P.playAll();
    const repeat = document.querySelector<HTMLElement>('.rtrans [data-a=loop]');
    if (repeat) {
      const loop = mine() ? P.currentLoop() : null;
      repeat.setAttribute('aria-pressed', String(!!loop));
      repeat.innerHTML = repeatLabel(loop);
    }
  });
  initComments({ recId: () => cur?.id ?? 0, pupil: () => !!cur?.pupil,
    // The song sung at t: its chapter's, else the take's own (its parts are the remarks' role lanes, G25 B8).
    song: t => { if (!cur) return 0; const c = cur.chapters.find(x => x.song && t >= x.start && t < x.end) ?? (cur.chapters.length === 1 ? cur.chapters[0] : undefined); return c?.song || cur.song || 0 },
    seek, now, clock, redraw: () => { laneKey = ''; drawWave() }, win, duration: dur, root: () => $('vRec'),
    // A stretch comment repeats until stopped (S82, "Herhalen tot je stopt"): the player's own loop, drawn on the waveform.
    loop: r => {
      if (!r) { if (mine()) { P.setLoop(null); P.pause() } tickUI(); return }
      if (!ensure()) return;
      P.setLoop(r); P.seek(r.start); if (!P.isPlaying()) P.play();
      tickUI();
    },
    looping: r => { const l = mine() ? P.currentLoop() : null; return !!l && Math.abs(l.start - r.start) < 0.05 && Math.abs(l.end - r.end) < 0.05 } });
  onMarks(() => { laneKey = ''; if (cur && active()) drawWave() });
  initRecorder({
    opened: async id => {
      libChanged();
      if(!active() || !newForm || id!==liveId())return;
      newForm=null; await openRec(id);
      // The local recorder remains controllable if the connection vanished
      // between the creation receipt and the read of the new private row.
      if(!cur && active() && liveId()===id){
        newForm={day:sessionDay(new Date()),file:null,kind:'session',song:0};
        drawMain();
      }
    },
    analysed: async (r,a,marks) => {
      const {id,duration}=r;
      if(marks.length){
        // A replay after a lost PUT can already contain every marker.
        // Never overwrite an editor's changes to reconstruct a capture.
        if(r.chapters.length||r.skips.length)
          return marks.every((t,i)=>r.chapters.some(c=>c.marks?.some(m=>
            m.label==='Markering '+(i+1) && Math.abs(m.t-Math.min(t,duration))<.001)));
        if(!duration)return false;
      }
      if(a)lastAn = { id, a, real: duration };
      const result=a?.duration?{...proposal(a, duration),peaks:toPeaks(a,4000),ref:refOf(a)}:
        {chapters:[],skips:[],duration,regions:[],peaks:[],ref:null};
      analyses.set(id,{frac:1,state:'done',msg:'',replace:false,result,marks});
      return !marks.length || !!await applyAnalysis(id,r);
    },
    complete: async (id,ended) => {
      const who=owner();
      if (cur?.id === id) { const g = await api<Rec>('GET', `/api/recordings/${id}`); if (g.ok && cur?.id===id) cur = g.j }
      if(who!==owner())return;
      await applyAnalysis(id);
      if(who!==owner())return;
      libChanged();
      if (cur?.id === id && active() && !editing) await openRec(id, true, undefined, !ended);
      else {
        const slot = document.getElementById('recRecoveries');
        if (slot) slot.innerHTML = recoveryList();
        drawList();
      }
    },
    redraw: id => {
      if(liveId()===id&&id<0&&active()&&!newForm){
        cur=null;nightCur=null;nightUrl=false;groupHi=0;editing=false;
        newForm={day:sessionDay(new Date()),file:null,kind:'session',song:0};
      }
      const slot = document.getElementById('recRecoveries');
      if (newForm && (liveId() || !slot)) drawMain();
      else if (slot) slot.innerHTML = recoveryList();
      else if (cur?.id === id) drawMain();
      drawList();
    },
  });
  initStudio(studioHost);
  // The editor waits here, hidden; Bewerken mounts it in the night page's recording slot (a full window on a phone: recstudio.ts).
  v.append($('recEd'));
  // The divider between the library and what is open, as on Liedjes and Setlijsten (core.ts dragWidth); the library can hide.
  dragWidth($('rLib'), '--rlw', 400, 260, 900, 'right', uiText('uiOpnames.sleepOmDeBibliotheekBreder'), v);
  const libShow = (off: boolean) => { libOff = off; store(LIB_OFF, off); v.classList.toggle('lib-off', off); dispatchEvent(new Event('resize')); if (!off) focusLibraryRow(cur?.id ?? 0) };
  $('rLib').addEventListener('click', e => { if ((e.target as HTMLElement).closest('#rlHide')) libShow(true) });
  $('rLibShow').onclick = () => libShow(false);
  // Drop audio files anywhere on Opnames: with a night open they are that night's; otherwise the form asks what they are.
  const audioFile = (f: File) => /^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav|flac|ogg|oga|opus|webm)$/i.test(f.name);
  v.addEventListener('dragover', e => { if (!app.me || !full() || !e.dataTransfer?.types.includes('Files')) return; e.preventDefault(); v.dataset.dropLabel=uiText('copy.drop'); v.classList.add('rdrop') });
  v.addEventListener('dragleave', e => { if (!v.contains(e.relatedTarget as Node | null)) v.classList.remove('rdrop') });
  v.addEventListener('drop', async e => {
    v.classList.remove('rdrop');
    const fs = [...(e.dataTransfer?.files ?? [])].filter(audioFile);
    if (!app.me || !full() || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    if (!fs.length) { toast(uiText('uiOpnames.datIsGeenGeluidsbestandDat'), 5000); return }
    if (!await flushRecording()) return;
    const n = nightCur && (!cur || !isLoose(cur)) ? nightCur : null;
    const day = n?.g.day || (fs[0].lastModified ? isoDay(fs[0].lastModified) : isoDay(Date.now()));
    if (editing) leaveEditor(false);
    cur = null; nightCur = null; nightUrl = false; groupHi = 0; P.setViewing(0);
    newForm = { day, file: fs[0], files: fs, kind: 'session', song: 0, origin: 'avond', manualDay: !!n };
    history.pushState(null, '', libHome()); void checkPend(); drawList(); drawMain();
  });
  v.classList.toggle('lib-off', libOff);
  $('rMain').addEventListener('click', e => { if (nightCur && (e.target as HTMLElement).closest('.rl-night, .rl-nbody')) sessionClick(e, { rows: () => nightCur?.rows ?? [] }) });
  // The editor's "Selectie publiceren": the dialog with its songs ticked.
  onEditionRequest(async ({ recording, chapters }) => { if (cur?.id === recording) await publishSelection(cur, true, chapters) });
  bind();
  addEventListener('resize', () => drawWave());
  addEventListener('keydown', e => {
    if (e.defaultPrevented || document.querySelector('dialog[open]') || !active() || !$('stage').hidden || studioOpen()) return;
    const t = e.target as HTMLElement;
    if (t.closest('input:not([type=checkbox]):not([type=range]),select,textarea,[contenteditable]')) return;
    if ($('vRec').classList.contains('session-view') && e.key==='Escape' && !inspectorOpen() && !document.querySelector('.pop.ctx')) {
      e.preventDefault(); nav('/opnames?tab=momenten'); return;
    }
    if(t.closest('#rnSession')||document.querySelector('#rNight.session-plan'))return;
    // The library: "/" searches; Esc closes what is open next to it (back to the list, on its row).
    if (e.key === '/' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); focusLibrarySearch(); return }
    if (e.key === 'Escape' && (cur || nightCur || newForm) && !inspectorOpen() && !document.querySelector('.pop.ctx')) {
      const id = cur?.id ?? 0; e.preventDefault(); newForm = null; void openRec(null).then(() => focusLibraryRow(id)); return;
    }
    if (t.closest('#rLib') || !cur || cur.state === 'uploading') return;
    if ((e.key === ' ' && t.closest('button,a')) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ') { e.preventDefault(); toggle() }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.shiftKey) stepCh(dir); else seek(now() + dir * 5);
    }
    else if ((e.key === 'c' || e.key === 'C') && !bandMoving()) { e.preventDefault(); compose(now()) }
    else if ((e.key === 'm' || e.key === 'M') && bandWritable()) { e.preventDefault(); startMark() } // read-only band: no mark (S47)
    else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); toggleLoop() }
    else if (e.key === 'j' || e.key === 'k' || e.key === 'l') { e.preventDefault(); shuttleKey(e.key) }
    else if (e.key === '[' || e.key === ']') { const k = stepMark(now(), cur.chapters, e.key === ']' ? 1 : -1); if (k !== null) seek(k) }
  });
  addEventListener('beforeunload', e => { if ([...ups.values()].some(u => !u.done && !u.failed) || dirty || saving || recorderBusy()) e.preventDefault() });
  onPeaks(() => { if (active()) drawWave() });
  // The waveform takes its ink from the page when it draws: a theme switch redraws it (S78).
  onTheme(() => { if (active()) drawWave() });
  let identity = '';
  on('me', () => {
    if (identity && identity !== owner()) {
      clearTimeout(saveT); dirty = false; unresolved = null;
      for (const u of ups.values()) { u.failed = true; URL.revokeObjectURL(u.url) }
      document.querySelectorAll('.rec-recovery,.rrec').forEach(el => el.remove());
      ++nightRequest; nightSection=''; nightEvent=undefined;
      $('rMain').replaceChildren(); $('rLib').replaceChildren();
      ups.clear(); list = []; cur = null; nightCur = null; nightUrl = false; groupHi = 0; libFor = ''; P.closePlayer(); closeStudio();
      document.querySelectorAll<HTMLDialogElement>('.rec-decision').forEach(d => d.close());
      checkReview();
      if (active()) { drawMain(); drawLibrary(); libFor = owner(); void reloadLibrary() }
    }
    identity = owner(); refreshRecBadge();
  });
  document.addEventListener('toggle', e => { const d = e.target as HTMLDetailsElement; if (d.classList?.contains('rwork') && d.isConnected) workOpen = d.open }, true);
  onLive(async e => {
    if (e.type === 'job' && e.topic === 'recordings' && e.data) {
      // ffmpeg progress on the server, for a recording this member may see
      const j = e.data as Job;
      if (j.kind === 'parts') return; // recparts refreshes the authorised status
      const js = (jobsOf.get(j.recording) ?? (cur?.id === j.recording ? cur.jobs ?? [] : [])).filter(x => x.id !== j.id);
      jobsOf.set(j.recording, [...js, j].sort((a, b) => a.id - b.id));
      if (cur?.id === j.recording && active()) drawJobs();
      if (j.kind === 'peaks' && j.state === 'done') {
        forgetPeaks(j.recording);
        // The take panel can open before the just-published audio has a waveform.
        for (const [k, w] of waves) if ((!w || typeof w === 'symbol') && k.startsWith(`${j.recording}:`)) waves.delete(k);
        window.dispatchEvent(new CustomEvent('takepeaks', { detail: j.recording }));
        if (P.playing()?.id === j.recording) void levelsOf(j.recording);
      }
      if (j.state === 'done' && j.kind === 'chapter' && cur?.id === j.recording) exportJobDone(j.chapter!);
      if (j.kind === 'publish' && publishing.has(j.recording)) {
        if (j.state === 'done') await publishedDone(j.recording);
        else if (j.state === 'failed') { publishing.delete(j.recording); toast(`${uiText('uiOpnames.publicerenLukteNietOpDe')}${j.error ? ` (${j.error})` : ''}${uiText('uiOpnames.jeOpnameIsNietVeranderd')}`, 7000); if (cur?.id === j.recording) { drawMain(); studioChanged() } }
      }
      return;
    }
    if(e.type==='changed' && e.topic==='planner'){
      listAt=0;libStale=true;
      if(active() && nightCur && nightUrl && !recordingBusy() && !editing && !parseNight(nightCur.key)?.event){
        const k=nightCur.key, seq=nightRequest;
        const to=await resolveNight(k);
        if(to!==k && seq===nightRequest && active() && nightCur?.key===k && !recordingBusy())await openNight(to,false,{section:nightSection});
      }
    }
    if (e.type !== 'changed' || e.topic !== 'recordings' || e.path?.endsWith('/changes/seen')) return;
    listAt = 0;
    if (!app.me) return;
    if (e.path === '/api/recordings/judge') { await loadJudge(true); return }
    if (!e.path?.includes('/comments') && (active() || document.querySelector('#judge[open],.sRecs [data-judge-key],#playerFull[open]'))) void loadJudge(true);
    if (e.path && /^\/api\/recordings\/\d+\/share$/.test(e.path) && e.member !== app.me.id) {
      const r = await api<Rec>('GET', e.path.replace(/\/share$/, ''), undefined, true);
      if (r.ok && r.j.visibility === 'band') {
        // One toast per sessie: the first take of a batch announces it; the rest arrive quietly.
        if (r.j.batch) { if (!toasted.has(r.j.batch)) { toasted.add(r.j.batch); toast(`${e.by || 'Iemand'} ${uiText('uiOpnames.publiceerdeTakesVoorDeBand')}${fmtDay(r.j.day)}).`, 7000, 'nod', true) } }
        else toast(`${e.by || 'Iemand'} ${uiText('uiOpnames.deeldeEenOpnameMetDe')} ${takeLine(nameOf(r.j))}.`, 7000, 'nod', true);
      }
      refreshRecBadge();
    }
    if (e.path && /^\/api\/recordings\/\d+\/helpers$/.test(e.path)) refreshRecBadge();
    if (e.path === '/api/recordings/refs') {
      window.dispatchEvent(new Event('judgeref'));
      return;
    }
    if (e.path?.startsWith('/api/recordings/takes')) { const k = await api<TakeVote[]>('GET', '/api/recordings/takes'); if (k.ok) { takes = k.j; if (active() && cur && !dirty) drawMain() } return }
    const cm = /^\/api\/recordings\/(\d+)\/comments/.exec(e.path ?? '');
    if (cm) { if (active() && cur?.id === +cm[1]) await commentsChanged(+cm[1]); return }
    libChanged();
    if (!active()) return;
    if (nightCur && !document.querySelector('#rNight.session-plan')) { const k = nightCur.key; void loadNight(k).then(n => { if (nightCur?.key === k && n) { nightCur = n; drawNightParts() } }) }
    if (cur && !dirty && !saving && !markFor && e.path?.startsWith(`/api/recordings/${cur.id}`)) {
      const g = await api<Rec>('GET', `/api/recordings/${cur.id}`);
      if (!cur || dirty || saving || (g.ok && g.j.id !== cur.id)) return;
      if (g.ok && g.j.state === 'uploading' && cur.state !== 'uploading') return;
      // Saved by someone else, or the server measured, derived or rendered something, or the round changed.
      const derived = (r: Rec) => [r.duration, r.probed, r.proxy, r.peak_rate, r.visibility, r.helpers.join(), JSON.stringify(r.chapters)].join('|');
      if (g.ok && (g.j.rev !== cur.rev || g.j.short?.id !== cur.short?.id || derived(g.j) !== derived(cur)) && !dirty) {
        if (g.j.peak_rate !== cur.peak_rate) forgetPeaks(cur.id);
        const remote = g.j.rev !== cur.rev;
        cur = { ...g.j, peaks: g.j.peaks?.length ? g.j.peaks : cur.peaks }; jobsOf.delete(cur.id);
        if (remote) resetHistory(); else lastDoc = docOf(cur);
        repairEdges();
        redraw();
      }
      else if (!g.ok && g.status === 404) { cur = null; drawMain() }
    } else if (cur && e.path && /^\/api\/recordings\/\d+\/complete/.test(e.path)) {
      // a condensed version of this recording may have landed
      const g = await api<Rec>('GET', `/api/recordings/${cur.id}`);
      if (g.ok && g.j.short?.id !== cur.short?.id) { cur.short = g.j.short; redraw() }
    }
  });
}
