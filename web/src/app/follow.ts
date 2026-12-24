import { PHONE } from './widths.ts';
import { dateFormatter, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
// Play along: a mode in Nu speelt with shared transport, count-in,
// tempo and metronome over a local file, a permitted take or chapter, the song's
// YouTube/Spotify link (embedded player, or a new tab with a manual clock when
// embeds are off, signed out or failing) or the metronome alone. While it runs,
// the section being played is highlighted on the sheet and on stage, and the
// stage turns its pages to follow it. On stage a compact control names the
// source; the dock may fold away there and keeps playing.
//
// A song's tracks (docs/TRACKS.md: Origineel, Instrumentaal, Karaoke, home
// takes, stems) are sources too. With an Origineel and no pick on this device,
// it is the default: legacy section stamps are then timed to the original.
// Media elements can loop a section and slow down with the pitch kept; stems
// get a mixer (mute/solo/volume); Meezingen (sing.ts) scrolls the lyrics.

import { $, app, on, owner, esc, api, load, settings, store, removeStored, toast, bp, full, modal } from './core.ts';
import * as P from './recplayer.ts';
import { capturePlayback } from './playback.ts';
import { mountAlong, unmountAlong, listenAlong, expand, collapse, alongRepeat } from './nowplaying.ts';
import { icon } from './icons.ts';
import { practiceClick } from './audioClick.ts';
import { lessonSpan, type Lesson } from '../music/workplay.ts';
import { parseSong, arranged, fmtClock, type Song } from '../song/parse.ts';
import { rhythmTrack, rhythmAt, type RhythmCue } from '../song/rhythm.ts';
import { timeline, spanAt, type TimelineOpts, type Span } from '../song/timeline.ts';
import { linkSources, songSources, timingLabel } from './sources.ts';
import { mediaOf, karaokeSearch, type Media } from '../song/media.ts';
import { tempoKey } from '../song/tempo.ts';
import { accentGroups, parseMeter, parseTempo, tapTempo, clampBpm, barLen, type Meter } from '../music/beat.ts';
import { audio, outputDelay, run, countInOnly, setVolume, getVolume, type Run } from './metronome.ts';
import { audioSource, urlSource, chapterSource, manualClock, youtubeSource, spotifySource, spotifySdkSource, spotifyConnectSource, stemsSource, type Source, type EmbedProblem } from './player.ts';
import { plan, next, fallbackNote, stopsWhole, previewOffer, EndWatch, type Way, type Reason } from './spotifyplay.ts';
import { spotifyStatus, playGranted, askWholeSongs, startSpotifyLink } from './spotify.ts';
import { previewNote, cookieHint, thisBrowser } from './embedhint.ts';
import { dockTake, dockTakeTick, closeDockTake } from './takedock.ts';
import { dockRef, dockRefTick, closeDockRef } from './reflane.ts';
import { refKey } from './lanes.ts';
import { aliases, runTake, practiceKey, specific, takeLine, isTakePick, takeFor, sameTake, type PracticeTake } from '../music/practicetake.ts';
import { songTracks, type TrackSource } from './trackplay.ts';
import { loopJump, type Loop } from '../music/stems.ts';
import { openSing, closeSing, singOpen, sungLines } from './sing.ts';
import { t as tr } from './i18n.ts';
import { PARTS, PRESETS, type PartPreset } from '../music/parts.ts';
import { onLive, onLiveOpen, setDoing } from './live.ts';
import { editTiming, dismissTiming } from './performance.ts';
import { toR, toV } from '../music/playline.ts';
import { TakeReview } from './takereview.ts';
import { entranceAt, matchingEntrance, type Entrance, corrected, estimated, legacy, performanceSpans, performanceLines, validBlocks, type Alignment, type Block } from '../song/performance.ts';
import { volHtml } from './listen.ts';
import { playbackPrefs, registerSink, pitchSlot, redrawMixSheet, type PlayKey } from './playstate.ts';
import { drawSpeed, audioRates } from './speed.ts';
import { slowerRate } from '../music/recmarks.ts';
import { openMeetikken, closeMeetikken } from './meetikken.ts';
import { tapInputs, withText, type Used } from '../song/takeinputs.ts';
import { writeBars, type BarInputs } from '../song/barlines.ts';

/** song: the band song's id (for its reference take and tracks); the sounding key comes from the current sheet. */
export interface Shown extends PlayKey { bpm?:number; key: string; body: string; editable: boolean; /** Meetikken may run (also while an Aanvullen proposal holds the text). */ tap?: boolean; rev?: number; version?: number; dirty?: boolean; /** On stage, this song runs on from the one before it in a medley (E88): it never counts in. */ segue?: boolean }
export interface FollowHooks {
  /** The song on screen (the open song, or the stage's set entry); null on a set break. */
  shown(): Shown | null;
  playerKey(value:number, temporary?:boolean): () => void;
  saveTempo(value:number, pattern?:boolean):Promise<void>;
  addLink(anchor: HTMLElement): void;
  /** Show this section (index in play order) on stage: page turn or scroll. */
  stageFollow(seq: number): void;
  /** The stage's source played to its end by itself (Bladeren carries the set on). */
  stageEnded?(): void;
}

let hooks: FollowHooks;
let setSource: Shown | null = null;
let stageOccurrence = '', stagePreloaded = false;
// The set's audio runs (E34): a stage source played in this Podium run (alone,
// or leading Samen) and was not paused by hand. Derived from playback, never
// stored: a pause, leaving Podium or following in Samen ends it, so a stale state never starts music unasked.
let carry = false, carryWas = false, carryMedia: Source | null = null, carryGrace = 0;
let runSlot: P.QItem | undefined;
// A set run on Podium whose member picked a song's Spotify track (E41): the
// next songs of the run get their own Spotify track ready the same way, so
// the source is chosen once per run, not per song. Page memory only; picking
// another source, or leaving Podium, ends it.
let runWay: 'spotify' | null = null;
// Luisteren goes on with the next song when a whole Spotify song ends.
const endWatch = new EndWatch();
let exercise: { song: number; bpm?: number } | undefined;
const shownSource = () => {
  const s = setSource ?? hooks.shown();
  // Only the tempo belongs to the gig. Keep the member’s own key for
  // practice, and never write the set tempo to the song or to the stage.
  return exercise?.bpm && s && s.song === exercise.song && s.stage == null && s.transpose == null
    ? { ...s, bpm: exercise.bpm } : s;
};
let dock: HTMLElement | null = null;
// Keep the audio rack outside of the panel. Moving an HTMLMediaElement
// into or out of a full-screen dialog can interrupt playback on Safari.
let rack: HTMLElement;
let count: AbortController | null = null;
let lastDuration = 0, lastActive = false;
let timelineKey = '';
let mode: 'none' | 'media' | 'metro' = 'none';
let media: Source | null = null, mediaId = '';
let metro: Run | null = null, metroPos = 0;
let countOn = load('akkoord.play.countin', true);
let lastTempoRev:number|undefined;
let tempoScope='', slotBpm:number|undefined, pendingTempo:number|undefined;
let bpm = 100, bpmSet = false, meter: Meter = { beats: 4, unit: 4 }, taps: number[] = [];
let directions: RhythmCue[] = [];
const cue = (t: number) => rhythmAt(directions, t);
let key = '', body = '', song: Song = parseSong(''), tl: Span[] = [];
let cur = -1, staged = -1, timer = 0, busy = false;
// A shortcut follows the latest selection on the next open. An active
// source stays pinned to its precise chapter until the user switches it.
let takes: PracticeTake[] = [], activeTake: PracticeTake | undefined;
let refFor = 0, takePart: PartPreset = 'all';
// The song's tracks as sources (Origineel, Instrumentaal, Karaoke, stems, home takes), and when they are known.
let tracks: ReturnType<typeof songSources>['tracks'] = [];
let pendingStart: (() => void) | undefined;
let loop: Loop | null = null, rate = 1;

const stageOpen = () => !$('stage').hidden;
// O29 (leader 22 Dec 2026): while a Spotify track plays (embed, SDK or
// Connect) the sheet does not follow it by itself: no lit section, no stage
// turn, no Meezingen and so no LRCLIB line times on its clock. Taps still
// seek. The band's own recordings and YouTube keep following.
const spotifyPlays = () => mode === 'media' && media?.kind === 'spotify';
/** Embedded YouTube/Spotify players: only for signed-in members, unless switched off in Instellingen. */
export const embedsAllowed = () => !!app.me && settings.embeds !== false;
// Store a selector only, never titles, permissions, votes or URLs to
// private audio. A setlist appearance and its sheet share the same key.
const LS_PICK = 'akkoord.play.src';
const pickKey = (k: string, id = refFor) => practiceKey(owner(), id, k);
function picked(k: string, id = refFor) {
  const values = load<Record<string, string>>(LS_PICK, {});
  // Legacy choices had no member identity. Do not let an old shared
  // device select another member's recording, embed or saved link.
  return values[pickKey(k,id)] ?? '';
}
function remember(v: string) {
  if (!key) return;
  const m = load<Record<string, string>>(LS_PICK, {});
  if (v) m[pickKey(key)] = v;
  else delete m[pickKey(key)];
  store(LS_PICK, m);
}
const prefs = (recording?:number) => playbackPrefs(refFor,recording);
let practiceContext:'song'|'podium'|'setlist'='song';
let stageRateChanged=false, requestedRate:number | undefined;
function changeRate(next:number) {
  if (!media?.setRate) return;
  if (media.videoRates) requestedRate=next;
  else {
    rate=next;
    if (practiceContext==='podium') stageRateChanged=true;
    prefs().rememberRate(practiceContext,next);
  }
  media.setRate(next); draw();
}

function readyTrack() {
  const track=tracks.find(t=>t.id===mediaId);
  return track && track.kind!=='stems' && track.tracks[0].parts_ready ? track : undefined;
}
function changePart(part:PartPreset) {
  if (takePart===part || !Object.hasOwn(PRESETS,part)) return;
  if (activeTake?.parts_ready) {
    prefs(activeTake.recording).choose(part);
    useTake(mediaId,activeTake,part);
  } else if (readyTrack()) {
    void choose(mediaId,false,part);
  }
}
let waveforms: P.WaveSource[] = [];
let gen = 0; // bumps when the source changes: a late embed load is dropped
let wantPlay = false; // play as soon as the chosen source is ready (the stage's play button)
let wantRepeat: number | null = null; // the section (seq) to repeat once it does: its name was tapped while loading

// ---------- clock ----------
function now(): number {
  if (mode === 'metro') return metro ? metro.time() : metroPos;
  if (mode === 'media' && media) return media.time();
  return 0;
}
const playing = () => (mode === 'metro' ? !!metro : mode === 'media' && !!media && media.playing());
const playingOrPending = () => playing() || busy || wantPlay;

async function play() {
  if (busy || playing()) return;
  if(transferring){transferring=undefined;review?.resume()}
  if (mode === 'none') {
    // A quick tap can precede the authorized track list or the iframe clock.
    // Wait for that same selection. A second tap can cancel the pending play.
    if (pendingStart || mediaId) { audio(); wantPlay = true; draw(); return }
    const source = preferred() || defaultTake();
    if (source) { audio(); wantPlay = true; await choose(source); return }
    expand(); showSources(true); return;
  }
  audio(); // unlock audio inside the click
  // One count-in per medley (E88): a song that runs on from the one before it starts at once.
  const counts = countOn && !shownSource()?.segue;
  if (mode === 'metro') { metro = run(metroPos, bpm, meter, { countIn: counts, clicks: true, cue }); draw(); return }
  if (!media) return;
  if (counts) {
    const pending = count = new AbortController();
    busy = true; draw(); await countInOnly(bpm, meter, pending.signal);
    if (pending.signal.aborted) return;
    busy = false; count = null;
  }
  media.play(); draw();
}
function cancelCount() {
  count?.abort(); count = null; busy = false;
}
function pause() {
  cancelCount(); endWatch.reset();
  wantPlay = false; wantRepeat = null;
  if (mode === 'metro' && metro) { metroPos = Math.max(0, metro.time()); metro.stop(); metro = null }
  if (mode === 'media') media?.pause();
  draw();
}
function seek(t: number) {
  if(transferring){transferring=undefined;review?.resume()}
  t = Math.max(0, t);
  if (mode === 'metro') {
    const was = !!metro; if (metro) { metro.stop(); metro = null }
    metroPos = t; if (was) metro = run(t, bpm, meter, { clicks: true, cue });
  } else media?.seek(t);
  tick();
}

let undoMatch: (() => void) | undefined;
function leaveMatchedKey() {
  const restore = undoMatch;
  undoMatch = undefined;
  restore?.();
}
function stopAll(preserveReview=false) {
  transferring=undefined;
  if(!preserveReview)dropReview();
  leaveMatchedKey();
  dismissTiming();
  closeMeetikken();
  pendingStart = undefined; exercise = undefined;
  cancelCount(); endWatch.reset();
  loop = null;
  if (metro) { metro.stop(); metro = null }
  gen++; requestedRate=undefined; waveforms = []; activeTake = undefined; takePart = 'all';
  media?.destroy(); media = null; mediaId = ''; metroPos = 0; mode = 'none';
  if (dock) { $('dkMedia').replaceChildren(); note('') }
}


// Review belongs to this dock and this concrete chapter only. Opening the
// advanced editor directly must keep its usual untouched starting draft.
let review:TakeReview|undefined;
let reviewEnabled=false;
let transferring:{point?:Entrance;path:string;rev?:number;section:number;at?:number;until:number}|undefined;
function dropReview(){
  review?.dispose();
  review=undefined;
}
function reviewing(){
  return reviewEnabled && !!dock && !!activeTake && !exercise && !runSlot &&
    !stageOpen() && sessionRole==='watch' && practiceContext==='song' && !detached();
}
function reviewMap(a:Alignment|undefined,duration:number){
  if(!a || !reviewing() || !duration || a.stale || !a.song_rev ||
      !!activeTake?.private!==!!a.private || shownSource()?.rev!==a.song_rev){
    dropReview();
    return;
  }
  if(review?.matches(a,mappingPath))review.refresh(a);
  else{
    dropReview();
    const local:TakeReview=new TakeReview($('dkReview'),mappingPath,a,song,duration,playing(),{
      changed(){mapChange++;tick()},
      saved:saveTiming,
      valid:()=>review===local && reviewing() && a.source===concrete() &&
        !shownSource()?.dirty && shownSource()?.rev===a.song_rev && mappingPath===local.path,
      revoked(){unavailable();void refreshMappings()},
      refresh(){dropReview();void refreshMappings()},
      restart(){transferring=undefined;seek(0)},
      replay(t){seek(t);if(!playing())void play()},
    });
    review=local;
  }
}

// Wait for both the authorised chapter and its playable clock. A media
// seek is only a request. Don't move the reader through zero while loading.
function transferPending(){
  const p=transferring;
  if(!p)return false;
  if(!reviewing() || p.path!==mappingPath || p.rev!==mappedRev || playing()){
    transferring=undefined;review?.resume();return false;
  }
  if(p.at===undefined){
    const target=review?.timing;
    const at=p.point && target ? matchingEntrance(p.point,target):undefined;
    if(at===undefined){
      if(!p.until)return true;
      p.until=0;
      if(review)review.unmatched();
      else note(esc(uiText('takeReview.missing')));
      return true;
    }
    p.at=at;
    media?.seek(at);
  }
  const clock=$<HTMLAudioElement>('plAudio');
  if(clock?.readyState && !clock.seeking && Math.abs(now()-p.at)<.12){
    transferring=undefined;review?.resume();return false;
  }
  if(p.until && performance.now()>p.until){
    p.until=0;
    review?.unmatched();
  }
  return true;
}

let automaticReason:'plan'|'server'|undefined;
let mappings:Alignment[]=[], mappingPath='', mappingEpoch=0, mapChange=0;
let activeMap:Alignment|undefined, passes:Block[]=[], passesReal=false, sourceLength=0, inherited=false;
let manualSelection=false, mappedRev:number|undefined;

function concrete(){
  if(activeTake)return specific(activeTake);
  if(mediaId.startsWith('m')){
    return mediaLinks()[+mediaId.slice(1)]?.clock ?? '';
  }
  const track=tracks.find(t=>t.id===mediaId);
  return track?.clock ?? '';
}
function originalKey(){
  const original=tracks.find(t=>t.kind==='original');
  if(original)return original.id;
  const l=mediaLinks()[0]?.m;
  return l?l.kind+':'+l.id:'';
}
async function refreshMappings(){
  const epoch=++mappingEpoch;
  if(!mappingPath||!app.me||!full())return;
  const r=await api<{items:Alignment[];automatic?:boolean;reason?:'plan'|'server'}>('GET',mappingPath,undefined,true);
  if(epoch!==mappingEpoch||!dock)return;
  if(!r.ok && !r.status)return; // A lost connection alone does not revoke a local correction.
  automaticReason=r.ok && r.j.automatic===false?r.j.reason:undefined;
  mappings=r.ok?r.j.items??[]:[];
  mapChange++;
  tick();
}
function timingStatus() { return timingLabel(activeMap, inherited) }
function copies(){
  return mappings.filter(m=>(m!==activeMap?!m.stale:!!m.stale)&&(!m.private||activeMap?.private)).flatMap(m=>{
    const old=m.blocks.length?m.blocks:m.source===originalKey()?legacy(song,{}):[];
    if(!old.length)return [];
    const t=takes.find(t=>specific(t)===m.source);
    const link=mediaLinks().find(l=>l.m.kind+':'+l.m.id===m.source);
    return [{name:m.stale?uiText('uiShell.vorigeIndelingControleerDeSecties'):t?takeLabel(m.source,t):tracks.find(x=>x.id===m.source)?.label??(link?link.label+' · '+link.m.id:m.source),blocks:old}];
  });
}
function bindMap(opts:TimelineOpts,duration:number){
  const k=concrete(),plain=timeline(song,opts);
  activeMap=k?mappings.find(x=>x.source===k):undefined;
  const s=shownSource();
  const compatible=!s?.dirty&&(!s?.rev||s.rev===activeMap?.song_rev);
  const old=k&&k===originalKey()&&sourcesLoaded&&!activeMap?.rev?legacy(song,opts):[];
  sourceLength=duration||Math.max(plain.at(-1)?.end??1,activeMap?.blocks?.length?(activeMap.blocks.at(-1)!.start+15):1);
  const use=activeMap&&!activeMap.stale&&compatible&&validBlocks(activeMap.blocks,plain.length,sourceLength)?activeMap.blocks:undefined;
  inherited=!use&&validBlocks(old,plain.length,sourceLength);
  reviewMap(compatible && (!activeMap?.blocks.length || use) ? activeMap:undefined,duration);
  const trial=review?.preview;
  passes=trial??use??(inherited?old:k?estimated(song,opts,duration):[]);
  passesReal=!trial&&(!!use||inherited);
  tl=passes.length?performanceSpans(song,passes,sourceLength,!!trial||!!use||inherited):plain;
  directions = rhythmTrack(song, meter, tl, passes);
  if(!dock)return; // Stage also resolves a source before the panel is mounted.
  const show=!!k&&!!refFor&&!!plain.length;
  $('dkTiming').hidden=!show;
  $('dkTiming').textContent=trial?uiText('takeReview.proposal'):activeMap&&!compatible?uiText('uiShell.slaHetLiedjeOpEn'):timingStatus();
  $('dkAlign').hidden=!show||!activeMap?.writable||!compatible;
  $('dkAlign').dataset.tip=tr('timing.question');
  $('dkCopyTiming').hidden=$('dkAlign').hidden||!copies().length;
  cur=staged=-1;paint();
}
function saveTiming(a:Alignment){
  mappingEpoch++;
  mappings=mappings.map(m=>m.source===a.source?a:m);
  mapChange++;loop=null;draw();
  toast(a.private?uiText('uiShell.timingVoorJouOpgeslagen'):uiText('uiShell.timingOpgeslagenVoorDeBand'),3000,'nod');
  void refreshMappings();
}
function alignSource(copy=false,fromSing?:Block[]){
  if(review?.blocked||!activeMap?.writable||$('dkAlign').hidden||!passes.length)return;
  const current=activeMap,session=gen,sourceBody=body;
  const take=activeTake,recording=take?.recording??tracks.find(t=>t.id===mediaId)?.tracks[0].id;
  const line=take?takeLine(take):null;
  const valid=()=>!!dock&&session===gen&&sourceBody===body&&current.source===activeMap?.source&&!!activeMap?.writable;
  editTiming({current,automaticReason,path:mappingPath,title:song.title+' · '+sourceName(),song,duration:sourceLength,
    available:copies(),initial:fromSing??passes,changed:!!fromSing||!!review?.dirty,copy,recording,waves:waveforms,toRaw:t=>line?toR(line,t):t,
    time:now,playing,toggle:P.toggle,seek,saved:a=>{dropReview();saveTiming(a)},valid});
}

/** Direct entry from a linked chapter or the song inspector, never via
 * a reference shortcut that could have changed since the user clicked. */
export function alignTake(recording:number,chapter:string){
  openSource('take:'+recording+':'+chapter, true);
}

export function openSource(source: string, align = false) {
  if (!full() || !shownSource()?.song) return;
  if (dock) closeDock();
  openDock({ source, align });
}

// ---------- the song ----------
let trackRequest = 0, sourcesLoaded = false;
let timingReady = Promise.resolve();
function unavailable(message = uiText('uiShell.dezeOpnameIsNietMeer'), forget=true) {
  wantPlay = false;
  stopAll(); closeSing(); if (forget && !runSlot) remember('');
  if (!dock) return;
  note(icon('warn') + esc(message));
  draw();
  expand(); showSources(true);
}
async function loadTracks(want: number) {
  const request = ++trackRequest;
  const data = await songTracks(want);
  if (refFor !== want || request !== trackRequest) return;
  if (!data) { pendingStart?.(); return }
  sourcesLoaded = true; mapChange++;
  const old = tracks.find(t => t.id === mediaId);
  const sources = songSources(data.tracks, data.takes);
  tracks = sources.tracks;
  takes = sources.takes;
  if (activeTake) {
    const current = takeFor(takes, specific(activeTake));
    if (!current || !sameTake(activeTake, current)) { unavailable(); return }
    activeTake = current;
    // A changed vote or a newer take must never replace audio mid-song.
    // Keep this chapter selected, and follow the shortcut next time.
    if (!sameTake(current, takeFor(takes, mediaId))) {
      mediaId = specific(current);
      if (media) media.label = takeLabel(mediaId, current);
    }
    if (takePart !== 'all' && !activeTake.parts_ready) {
      unavailable(uiText('uiShell.dezeSporenZijnNietMeer'));
      return;
    }
  }
  if (old && takePart !== 'all' && !tracks.find(t => t.id === mediaId)?.tracks[0].parts_ready) {
    unavailable(uiText('uiShell.dezeSporenZijnNietMeer2')); return;
  }
  // A stem group can survive the withdrawal of an individual track.
  if (old && !tracks.some(t => t.id === mediaId && old.tracks.every(a => t.tracks.some(b => a.id === b.id)))) {
    unavailable(); return;
  }
  if (dock) { draw(); redrawMixSheet() }
  pendingStart?.();
}
function sync(s = shownSource()): boolean {
  if (!s) {
    dropReview();
    if (tempoScope) {
      tempoScope=''; bpmSet=false; taps=[]; pendingTempo=undefined; slotBpm=undefined;
      cancelCount();
      if (mode==='metro') stopAll();
      if (dock) { drawSources(); updateTransport(); drawTempo() }
    }
    return false;
  }
  const scope=tempoKey(s), changed=scope!==tempoScope;
  if (changed) {
    tempoScope=scope; taps=[]; bpmSet=false; pendingTempo=undefined;
    cancelCount();
    if (mode==='metro') { metro?.stop(); metro=null; wantPlay=false; metroPos=0 }
    if (s.song && s.editable && owner()) {
      const draft=load<{value:number;base:number}|null>(`akkoord.tempo.${owner()}.${s.version || s.song}`,null);
      if (draft) pendingTempo=draft.value;
    }
  }
  const context=s.stage!=null ? 'podium' : s.transpose!=null ? 'setlist' : 'song';
  if (changed || context!==practiceContext) {
    // Entering a run starts at normal speed. If the player deliberately
    // changed it on stage, keep that active clock when folding the chart.
    const retain=!changed && practiceContext==='podium' && stageRateChanged && context==='song';
    practiceContext=context; stageRateChanged=false; requestedRate=undefined;
    if (!retain) {
      const choice=playbackPrefs(s.song);
      rate=choice.rate(context,audioRates);
      if (s.song===refFor && media?.setRate) {
        const video=media.videoRates;
        media.setRate(video ? choice.rate(context,video.rates()) : rate);
        if (dock) { drawSpeed($<HTMLSelectElement>('dkRate'),media,rate,speedAlt(media)); redrawMixSheet() }
      }
    }
  }
  slotBpm=s.bpm;
  if (key && refFor && refFor === s.song) key = s.key; // same song on stage
  if (s.key !== key || refFor !== (s.song ?? 0)) { // another song: start over
    stopAll(); key = s.key; cur = -1; staged = -1;
    takes = []; refFor = s.song ?? 0; tracks = []; loop = null; sourcesLoaded = false;
    void loadTracks(refFor);
    if (dock) { drawSources(); drawPractice() }
  }
  const path = s.song ? '/api/songs/'+(s.version||s.song)+'/alignments' : '';
  if (path !== mappingPath || s.rev !== mappedRev || (!s.dirty && s.body !== body)) {
    mappedRev=s.rev;
    mappingPath=path; mappings=[]; mapChange++;
    timingReady = refreshMappings();
  }
  let patternChanged = false;
  if (s.body !== body) {
    // A pinned set version and its band sheet can have different links
    // at the same index. Never bind a running iframe to a different clock.
    const clock = mediaId.startsWith('m') ? concrete() : '';
    body = s.body; song = parseSong(body);
    const parsed = parseMeter(song.meta.time, song.meta.tempo);
    patternChanged = JSON.stringify(parsed) !== JSON.stringify(meter);
    meter = parsed;
    if (clock) {
      const index = mediaLinks().findIndex(l => l.clock === clock);
      if (index >= 0) mediaId = 'm' + index;
      else {
        wantPlay = false;
        stopAll(); closeSing();
        if (dock) {
          note(uiText('uiShell.dezeLinkStaatNietMeer'));
          showSources(true); draw();
        }
      }
    }

    if (dock) drawSources(); // the links may have changed
    // A link added from "YouTube of Spotify…" plays at once.
    if (dock && awaitLink >= 0) { const n = mediaLinks().length; if (n > awaitLink) { awaitLink = -1; void choose('m' + (n - 1), true) } }
  }
  const previous=bpm;
  if (!bpmSet) bpm = slotBpm ?? parseTempo(song.meta.tempo) ?? 100;
  if ((previous!==bpm || patternChanged) && metro) {
    const t=metro.time(); metro.stop(); metro=run(t,bpm,meter,{clicks:true, cue});
  }
  if (dock && (changed || patternChanged || previous!==bpm || s.rev!==lastTempoRev)) {
    lastTempoRev=s.rev;
    drawTempo();
  }
  // Without stamps, section lengths follow the tempo: the metronome's own, or the song's Tempo:.
  const duration = media?.duration() || 0;
  const tk = [mode, reviewing(), tempoScope, slotBpm, mediaId, mapChange, s.rev, s.dirty, duration, bpm, meter.beats, body].join('|');
  if (tk === timelineKey) return true;
  timelineKey = tk;
  bindMap({ bpm: mode === 'metro' ? bpm : slotBpm ?? parseTempo(song.meta.tempo), beats: meter.beats },duration);
  return true;
}
function mediaLinks() { return linkSources(song.meta.link) }
/** The song's Spotify track link as a source id (whole songs play tracks only), else ''. */
function spotifyPick(): string {
  const i = mediaLinks().findIndex(l => l.m.kind === 'spotify' && l.m.type === 'track');
  return i >= 0 ? 'm' + i : '';
}
/** A set entry shown on Podium, where this device plays for itself or leads Samen. */
const stageRun = () => stageOpen() && (sessionRole === 'watch' || sessionRole === 'lead') && shownSource()?.stage != null && !!shownSource()?.occurrence;
/** This device's pick for the song, else its first link. */
function pickId(): string {
  const p = picked(key), links = mediaLinks();
  if (isTakePick(p)) return takeFor(takes, p) ? p : '';
  if (p.startsWith('track:')) { const id = p.slice(6); if (tracks.some(t => t.id === id)) return id }
  const i = links.findIndex(l => l.m.url.trim() === p);
  if (i >= 0) return 'm' + i;
  // No pick: the Origineel (stamps belong to its clock), else the first link, else another track.
  const orig = tracks.find(t => t.kind === 'original');
  return orig ? orig.id : links.length ? 'm0' : tracks[0]?.id ?? '';
}
// Only an explicit play action can choose an unselected band take. Never
// silently replace a saved source or start a private round or outside link.
function defaultTake(): string {
  if (picked(key) || mediaLinks().length) return '';
  return takeFor(takes, 'ref') ? 'ref' : takeFor(takes, 'newest') ? 'newest' : '';
}
/** The source to start when the dock opens: a link only as an embed (a new tab is never opened unasked). */
function preferred(): string {
  const id = pickId();
  return id[0] === 'm' && !embedsAllowed() ? '' : id;
}
/** What plays, by name (dock and stage). */
function sourceName(): string {
  if (mode === 'metro') return 'Metronoom';
  if (mode === 'media' && media) return media.label;
  const id = pickId(), l = id[0] === 'm' ? mediaLinks()[+id.slice(1)] : null;
  const take = takeFor(takes, id);
  return l ? l.label : take ? takeLabel(id, take) : tracks.find(t => t.id === id)?.label ?? '';
}

// ---------- highlight + stage ----------
function paint() {
  for (const el of document.querySelectorAll('.ak-b.ak-now')) el.classList.remove('ak-now');
  const seq=transferring?.section??passes[cur]?.seq??cur;
  if (!dock || seq < 0 || detached()) return;
  for (const el of document.querySelectorAll(`#pages [data-seq="${seq}"], #stage [data-seq="${seq}"]`)) el.classList.add('ak-now');
  paintRepeat();
}
/** The section that repeats, if the loop is exactly one section (else -1: a dragged stretch, or none). */
function repeating() {
  if (!loop) return -1;
  const d = media?.duration() || Infinity;
  return tl.findIndex(x => Math.abs(x.start - loop!.a) < 0.05 && Math.abs(Math.min(x.end, d) - loop!.b) < 0.05);
}
/** On the sheet, the repeating section carries "herhaalt" by its name: what a second tap stops. */
function paintRepeat() {
  for (const el of document.querySelectorAll('.ak-b.ak-rep')) el.classList.remove('ak-rep');
  const i = repeating(), seq = passes[i]?.seq ?? i;
  if (!dock || i < 0 || detached()) return;
  for (const el of document.querySelectorAll(`#pages [data-seq="${seq}"]`)) el.classList.add('ak-rep');
}
const watch = new MutationObserver(() => { if (dock) paint() });

// When another member changes the chart, the sound desk stays with the
// local musician. The remote sheet cannot start, seek or replace a source.
let sessionRole='watch';
/** This device runs its own stage: alone, or leading Samen. A follower's stage only shows the leader's turns. */
const runsStage = () => sessionRole === 'watch' || sessionRole === 'lead';
/** Following someone in Samen: this device plays nothing of its own. */
export const samenFollowing = () => sessionRole === 'follow';
export function sessionPlayback(role:string){
  const was=sessionRole; sessionRole=role;
  if(role==='follow')carryReset();
  // Following someone in Samen: the mini player's place offers no Verder luisteren or meespelen (W54).
  if((role==='follow')!==(was==='follow'))P.redrawMini();
  // Leading with Spotify already loaded: say where the music plays, unless a note already stands.
  if(role==='lead' && was!=='lead' && dock && media?.kind==='spotify' && $('dkNote').hidden)leadOutputNote($('dkMedia'));
}

// Joining never sends a remote player command. Only the local listener
// can confirm a pause, and only for the source offered in the dialog.
export function soundToPause(){
  const lease=capturePlayback(), source=gen, item=P.playing();
  if(!lease)return;
  const auxiliary=lease.owner==='click'||lease.owner==='video';
  if(!auxiliary&&!P.isPlaying())return;
  return async()=>{
    if(!lease.current()||source!==gen||item!==P.playing())return false;
    if(auxiliary){if(lease.owner==='click')return false;lease.stop();return true}
    if(!P.isPlaying())return true;
    if(lease.owner==='follow'&&mode==='media'&&media?.playing()&&media.pauseForJoin){
      cancelCount();wantPlay=false;wantRepeat=null;
      if(!await media.pauseForJoin())return false;
    }else P.pause();
    // An iframe acknowledges pause on its next playback event.
    for(let i=0;i<10&&P.isPlaying();i++)await new Promise(r=>setTimeout(r,100));
    return source===gen&&item===P.playing()&&!P.isPlaying();
  };
}
function detached(){
  return sessionRole!=='watch' && !!dock && (mode!=='none'||!!pendingStart) && refFor!==shownSource()?.song;
}
export function localSources(){
  if(!shownSource()?.song){toast(uiText('uiShell.kiesEerstEenLiedje'));return}
  if(detached())closeDock();
  if(!dock)openDock({pickOnly:true});
  else expand();
  showSources(true);
  $('dkSources').focus({preventScroll:true});
}
/** Takes ▾ in the dock (G25 B3): the picker opens on the song's takes, the first focused; a take is the second tap. */
let focusTakes = false;
function openTakes() {
  showSources(true);
  focusTakes = true;
  drawSources();
}
function tick() {
  if (setSource && (stageOpen() || $('vSongs').matches('.active.has-song'))) {
    setSource = null;
    if (runSlot) { runSlot = undefined; P.followQueue([]) }
  }
  drawStage();
  if (!dock) return;
  // Luisteren: a whole Spotify song that ended moves on, like a take does.
  // The 30 s embed has no `via`: a preview never carries the run on.
  if (runSlot?.link && mode === 'media' && media?.kind === 'spotify' && media.via
    && endWatch.see(media.time(), media.duration(), media.playing())) { P.queueStep(1, true); return }
  const active = playing();
  setDoing('play', active);
  setDoing('sing', active && singOpen());
  const shown = shownSource();
  const independent=detached();
  if (!independent && shown && (shown.semis !== pitchKey?.semis || shown.stage !== pitchKey?.stage ||
    shown.transpose !== pitchKey?.transpose || shown.occurrence !== pitchKey?.occurrence || shown.song !== pitchKey?.song)) practicePitch(shown);
  if ((!independent || mode==='metro' || !shown) && !sync(shown)) { secLabel(uiText('uiLiedjes.pauze')); P.tickFollow(); return }
  const waiting=transferPending();
  const t = now(), i = waiting || mode === 'none' || spotifyPlays() ? -1 : spanAt(tl, t);
  carryTick(t);
  if (i !== cur) { cur = i; paint() }
  if(!waiting)review?.tick(t);
  // The loop: back to its start at its end (the media's own seek: no tick from inside a tick).
  if (loop && media && mode === 'media' && media.playing()) { const j = loopJump(loop, t); if (j !== null) media.seek(j) }
  const seq=passes[cur]?.seq??cur;
  if (!independent && sessionRole!=='follow' && !(sessionRole==='lead' && media?.kind==='spotify') && stageOpen() && (!stageOccurrence || playing() || t > 0) && seq >= 0 && staged !== cur) { staged = cur; hooks.stageFollow(seq) }
  if (!stageOpen()) staged = -1;
  const d = mode === 'media' ? media?.duration() : null;
  $('dkTime').textContent = `${fmtClock(Math.max(0, t))}${d ? ' / ' + fmtClock(d) : ''}`;
  dockTakeTick(); dockRefTick();
  const latency = $('dkLatency');
  latency.hidden = !metro;
  if (metro) {
    const ms = outputDelay();
    const text = ms === null ? 'Uitvoervertraging onbekend' : `Uitvoervertraging ≈ ${ms} ms`;
    if (latency.textContent !== text) latency.textContent = text;
  }
  const sp = tl[cur];
  secLabel(sp ? sp.name + (sp.occ ? ` (${sp.occ + 1}e keer)` : '') + (sp.timed ? '' : ' ~') : '');
  $('dkSec').title = sp && !sp.timed ? uiText('uiShell.geschatUitDeAkkoordenEn') : '';
  const p = playingOrPending();
  const pb = $('dkPlay');
  if (lastDuration !== (d || 0) || lastActive !== p || shownKey !== timelineKey) updateTransport();
  P.tickFollow();
  if (pb.dataset.on !== String(p)) { pb.dataset.on = String(p); pb.innerHTML = icon(p ? 'pause' : 'play'); pb.setAttribute('aria-label', p ? uiText('uiLiedjes.pauze') : uiText('context.play')) }
}

let shownKey = '';
function updateTransport() {
  if (!dock) return;
  shownKey = timelineKey;
  lastDuration = media?.duration() || 0;
  lastActive = playingOrPending();
  const title = song.title || sourceName() || uiText('uiShell.meespelen');
  dock.querySelector<HTMLElement>('.np-title')!.textContent = title;
  $('dkSources').querySelector<HTMLElement>('.np-ctx')!.textContent = mode === 'none' ? uiText('uiShell.kiesGeluidsbron') : activeTake ? sourceName() : `${uiText('uiShell.meespelen2')} ` + sourceName();
  const choice = mode === 'none' ? '' : mediaId || mode;
  if (dock.dataset.choice !== choice) {
    dock.dataset.choice = choice;
    showSources(!choice && !matchMedia(PHONE).matches);
  }
  // For a chapter the audio element covers the whole recording, whereas
  // media.duration() has already removed the pre-roll and any skipped spans.
  if (activeTake && waveforms.length) {
    const raw = rack.querySelector<HTMLAudioElement>('#plAudio')?.duration;
    if (raw && Number.isFinite(raw)) waveforms[0].duration = raw;
  }
  P.updateFollow(title, lastDuration, tl.map(x => ({ start: x.start, end: x.end, title: x.name })));
}

// ---------- dock ----------
function showSources(show: boolean) {
  $('dkSrc').hidden = !show;
  $('dkSources').setAttribute('aria-expanded', String(show));
}
const takeDate = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' });
const takeDay = (t: PracticeTake) => takeDate.format(new Date(t.day + 'T12:00'));
const takeLabel = (id: string, t: PracticeTake) => aliases[id as keyof typeof aliases] || 'Take · ' + takeDay(t);
function takeDescription(t: PracticeTake) {
  const kind = t.kind === 'take' ? uiText('socialMsg.published') : t.kind === 'home' ? uiText('socialMsg.home') : uiText('socialMsg.chapter');
  return [t.helping ? uiText('premfilm.join') : t.private ? uiText('uiOpnames.eigenRonde') : kind, takeDay(t), t.title || t.name,
    fmtClock(t.start) + '–' + fmtClock(t.end)].filter(Boolean).join(' · ');
}
function takePicker() {
  if (!takes.length) return '';
  const choices = Object.entries(aliases).map(([id,label]) => {
    const t = takeFor(takes, id);
    if (!t) return '';
    const hint = id === 'favourite' ? `${uiText('uiShell.nieuwsteTakeDieJeGoed')} ` : '';
    return `<button class="sm" data-src="${id}" aria-pressed="${mediaId === id && !!activeTake && sameTake(activeTake, t)}" data-tip="${esc(hint + takeDescription(t))}">${esc(label)}</button>`;
  }).join('');
  // G25 B3: the song's takes, newest first (the server's order), each with its remarks; one tap loads it here,
  // with its lane and composer, beside the sheet.
  const rows = takes.map(t => {
    const on = !!activeTake && specific(activeTake) === specific(t);
    return `<button type="button" class="dk-take" data-src="${esc(specific(t))}" aria-pressed="${on}"><span class="dk-taked">${esc(takeDescription(t))}${t.parts_ready ? ' · ' + uiText('music.stems') : ''}</span>${t.comments ? `<span class="dk-takecm">${icon('chat')} ${esc(tn('takeReach.comments', t.comments))}</span>` : ''}</button>`;
  }).join('');
  return `<div class="dk-picks">${choices}</div>
    <div id="dkTake" class="dk-takes" role="group" aria-label="${uiAttribute('takeReach.list')}"><b class="small">${uiText('takeReach.list')}</b>${rows}</div>`;
}
// "YouTube of Spotify…" for a song without such a link: the song's own Link toevoegen (search in a new tab, paste the link).
let awaitLink = -1;
function addLinkButton(links: number) {
  if (links || !app.me || !shownSource()?.editable) return '';
  return `<button class="sm" data-src="addlink" data-tip="${uiAttribute('uiShell.nogGeenYouTubeOfSpotify')}">${icon('plus')} ${uiText('uiShell.youtubeOfSpotify')}</button>`;
}
function drawSources() {
  const links = mediaLinks(), emb = embedsAllowed();
  $('dkSrc').innerHTML = links.map(({ label }, i) =>
    `<button class="sm" data-src="m${i}" aria-pressed="${mediaId === 'm' + i}" data-tip="${emb ? `${label} ${uiText('uiShell.speeltHierIngeslotenHetBlad')}` : `${uiText('uiBeheer.open')} ${label} ${uiText('uiShell.inEenNieuwTabbladStart')}${app.me ? ` ${uiText('uiShell.insluitenStaatUitInInstellingen')}` : ''}`}">${icon(emb ? 'play' : 'listen')} ${esc(label)}${emb ? '' : ' ↗'}</button>`).join('') +
    tracks.map(t => `<button class="sm" data-src="${esc(t.id)}" aria-pressed="${mediaId === t.id}" data-tip="${esc(TRACK_TIP[t.kind])}">${icon(t.kind === 'parts' ? 'sliders' : t.kind === 'stems' ? 'list' : 'wave')} ${esc(t.label)}</button>`).join('') +
    takePicker() +
    addLinkButton(links.length) +
    `<button class="sm" data-src="file" aria-pressed="${mediaId === 'file'}" data-tip="${uiAttribute('uiShell.eenOpnameVanDitApparaat')}">${icon('file')} ${uiText('uiShell.bestand')}</button>` +
    `<button class="sm" data-src="metro" aria-pressed="${mode === 'metro'}" data-tip="${uiAttribute('uiShell.klikInHetTempoVan')}">${icon('metro')} ${uiText('uiShell.metronoom')}</button>`;
  // Takes ▾ beside the source chip, for a member and a song with takes.
  const tb = document.getElementById('dkTakes');
  if (tb) { tb.hidden = !takes.length || !full(); tb.setAttribute('aria-expanded', String(!$('dkSrc').hidden && focusTakes)) }
  // Opened from Takes: the list in view and its first take focused, once the takes are here.
  const list = focusTakes ? $('dkSrc').querySelector<HTMLElement>('#dkTake') : null;
  if (list) { focusTakes = false; list.scrollIntoView({ block: 'nearest' }); list.querySelector<HTMLElement>('.dk-take')?.focus({ preventScroll: true }) }
}
const TRACK_TIP: Record<TrackSource['kind'], string> = uiTable(() => ({
  original: uiText('uiShell.hetOrigineelGeuploadBijDit'),
  backing: uiText('uiShell.instrumentaleVersieGeuploadBijDit'),
  karaoke: uiText('uiShell.karaokeversieGeuploadBijDitLiedje'),
  home: uiText('uiShell.eenThuisopnameVanIemandUit'),
  stem: 'Eén spoor.',
  parts: uiText('uiShell.deVierSporenVanHet'),
  'no-vocals': uiText('uiShell.hetOrigineelZonderZangMet'),
  stems: uiText('uiShell.deSporenLosStemsZet'),
}));
function drawTempo() {
  if (!dock) return;
  $('dkBpm').textContent = tempoScope ? String(bpm) : '–';
  const target=shownSource();
  const inherited=slotBpm ?? parseTempo(song.meta.tempo);
  $('dkTempoFrom').textContent = !tempoScope ? uiText('uiLiedjes.pauze') : bpmSet ? 'Tijdelijk' : slotBpm ? uiText('setlist.setTempo') : inherited ? uiText('setlist.songTempo') : 'Startwaarde';
  // Full screen moves the song tools from the dock to its side panel.
  const actions=$('dkTempoActions');
  const reset=actions.querySelector<HTMLButtonElement>('[data-a=tempo-reset]')!;
  reset.hidden=!bpmSet;
  reset.textContent='Herstel '+(inherited??100);
  const save=actions.querySelector<HTMLButtonElement>('[data-a=tempo-save]')!;
  const editable=target?.editable && target.song && full() && app.me?.band_status?.state!=='readonly';
  actions.querySelector<HTMLButtonElement>('[data-a=pattern]')!.hidden=!editable;
  save.hidden=!(editable && (bpmSet || pendingTempo));
  actions.querySelector<HTMLButtonElement>('[data-a=tempo-forget]')!.hidden=save.hidden || !pendingTempo;
  save.textContent=!bpmSet && pendingTempo ? uiText('socialMsg.tempo', {tempo:pendingTempo}) : uiText('uiShell.alsLiedtempoBewaren');
  $('dkMeter').textContent = `${meter.beats}/${meter.unit}`;
  const groups = accentGroups(meter);
  const pattern = [groups.length > 1 ? groups.join('+') : '', meter.subdivision===3 ? 'triolen' : meter.subdivision===2 ? 'twee per tel' : ''].filter(Boolean).join(' · ');
  $('dkPattern').textContent = pattern;
  $('dkPattern').hidden = !pattern;
}
function draw() {
  if (!dock) return;
  drawSources();
  drawPractice();
  drawTakeLanes();
  $('dkCount').setAttribute('aria-pressed', String(countOn));
  drawTempo();
  $('dkHint').hidden = !(mode === 'media' && media && !media.synced);
  $('dkNoFollow').hidden = !spotifyPlays();
  if (spotifyPlays() && singOpen()) closeSing();
  const emb = mode === 'media' && (media?.kind === 'youtube' || media?.kind === 'spotify');
  dock.classList.toggle('dk-emb', emb);
  updateTransport();
  drawVol();
  tick();
}
/** The music's volume (listen.ts) for what plays: capped for YouTube, not settable for Spotify or a player elsewhere. */
const volKind = () => (mode === 'media' && media ? media.volume ?? 'full' : 'full');
export function volFor(k: 'full' | 'capped' | 'none', label?: string, kind: 'auto' | 'pop' = 'auto') {
  return volHtml({
    label, kind,
    cap: k === 'capped' ? (media?.kind === 'spotify' ? uiText('uiShell.spotifyKanNietHarderDan') : uiText('uiShell.youtubeKanNietHarderDan')) : undefined,
    off: k === 'none' ? (media?.kind === 'spotify' ? uiText('uiShell.spotifyLaatHetVolumeNiet') : uiText('uiShell.deMuziekSpeeltBuitenAkkoord')) : undefined,
  });
}
function drawVol() {
  const h = document.getElementById('dkMus'), k = volKind() + (media?.kind ?? '');
  if (!h || h.dataset.k === k) return;
  h.dataset.k = k;
  h.innerHTML = volFor(volKind(), 'Muziek');
}
let pitchKey: PlayKey | undefined;
function practicePitch(shown?: PlayKey | null) {
  const { song, semis, transpose, stage, occurrence } = shown ?? {};
  pitchKey = { song, semis, transpose, stage, occurrence };
  const audio = media?.kind === 'audio' ? rack?.querySelector<HTMLAudioElement>('#plAudio') ?? undefined : undefined;
  if (!media || media.kind === 'audio' && !audio) { registerSink(null); return }
  const track = tracks.find(x => x.id === mediaId);
  const recording = activeTake?.recording ?? (track && track.kind !== 'stems' ? track.tracks[0].id : 0);
  const key = recording ? 'r' + recording : track ? 'group.' + refFor + '.' + track.id : '';
  const chart = shownSource();
  const canEdit = !setSource && !detached() && (stage != null || transpose == null && !!chart?.editable);
  const external = media.kind !== 'audio';
  registerSink({ ...pitchKey, recording, audio, key: key || mediaId || 'local.'+gen,
    base: !detached() && chart ? parseSong(chart.body).meta.key : undefined, title: sourceName(),
    context: stage != null ? 'podium' : transpose != null ? 'setlist' : 'song',
    source: media.kind !== 'audio' ? media.kind : track?.kind === 'stems' ? 'stems' : recording ? 'audio' : 'local',
    setKey: canEdit ? value => { undoMatch = undefined; hooks.playerKey(value); practicePitch(shownSource()) } : undefined,
    alt: external ? altSource() : undefined,
    matching: !!undoMatch,
    match: canEdit && external ? () => {
      if (undoMatch) leaveMatchedKey();
      else undoMatch = hooks.playerKey(stage != null ? -(transpose ?? semis ?? 0) : 0, true);
      practicePitch(shownSource());
      redrawMixSheet();
    } : undefined,
    controls: () => ({
      speed: media?.videoRates?.current() ?? (media?.setRate ? rate : 1),
      rates: media?.videoRates?.rates() ?? (media?.setRate ? audioRates : []),
      rate: changeRate,
      count: countOn, toggleCount: () => $('dkCount').click(),
      preset: takePart, mix:media?.mix, redrawMix:drawMix,
      ready: !!(activeTake?.parts_ready || readyTrack()),
      choose: activeTake?.parts_ready || readyTrack() ? changePart : undefined,
    }),
  });
}
/** Where an embed's dead end leads (E42): the band's take of this song, else
 *  its own uploaded track (Origineel first), else a file from this device. */
function altSource(): { id: string; label: string; run(): void } {
  for (const id of Object.keys(aliases)) {
    const t = takeFor(takes, id);
    if (t) return { id, label: takeLabel(id, t), run: () => void choose(id, true) };
  }
  const tr = tracks.find(x => x.kind !== 'stems') ?? tracks[0];
  if (tr) return { id: tr.id, label: tr.label, run: () => void choose(tr.id, true) };
  return { id: 'file', label: '', run: () => void choose('file', true) };
}
const speedAlt = (src: typeof media) => src?.kind === 'spotify' ? altSource() : undefined;
/** Practising: loop, slow-down, the stem mixer, Meezingen and the Origineel as the clock. */
function drawPractice() {
  if (!dock) return;
  practicePitch(detached() ? pitchKey : shownSource());
  const live = mode === 'media' && !!media && media.synced;
  $('dkPrac').hidden = !media;
  $('dkPrac').classList.toggle('tmOnly', !live);
  $('dkTakeInfo').hidden = !activeTake;
  $('dkTakeInfo').textContent = activeTake ? takeDescription(activeTake) : '';
  $('dkPartLabel').hidden = !(activeTake?.parts_ready || readyTrack());
  $<HTMLSelectElement>('dkTakePart').value = takePart;
  drawSpeed($<HTMLSelectElement>('dkRate'), media, rate, speedAlt(media));
  drawRepeat(live);
  const orig = tracks.find(t => t.kind === 'original'), ob = $('dkOrig');
  ob.hidden = !orig || mediaId === orig.id;
  $('dkSing').hidden = !canSing();
  $('dkTap').hidden = !canTap();
  drawMix();
}
function drawMix() {
  const el = $('dkMix'), mix = mode === 'media' ? media?.mix : undefined;
  if (!mix) { el.hidden = true; el.replaceChildren(); el.dataset.src = ''; return }
  el.hidden = false;
  if (el.dataset.src !== mediaId) {
    el.dataset.src = mediaId;
    el.innerHTML = `<span class="small dk-mixt">${icon('sliders')} ${uiText('music.stems')}</span>` + mix.stems.map((st, i) => `<span class="dk-stem" data-i="${i}"><b>${esc(st.label)}</b>` +
      `<button class="sm" data-a="mute" aria-label="${esc(st.label)} ${uiAttribute('uiShell.uit')}" data-tip="${uiAttribute('uiShell.uitzettenMute')}">M</button>` +
      `<button class="sm" data-a="solo" aria-label="${esc(st.label)} ${uiAttribute('uiShell.alleen')}" data-tip="${uiAttribute('uiShell.alleenDitSpoorSolo')}">S</button>` +
      `<input type="range" min="0" max="1" step="0.05" value="${st.vol}" data-vol="${i}" aria-label="${uiAttribute('uiShell.volume')} ${esc(st.label)}"></span>`).join('');
  }
  const g = mix.gains();
  for (const sp of el.querySelectorAll<HTMLElement>('.dk-stem')) {
    const i = +sp.dataset.i!, st = mix.stems[i];
    sp.querySelector('[data-a=mute]')!.setAttribute('aria-pressed', String(st.mute));
    sp.querySelector('[data-a=solo]')!.setAttribute('aria-pressed', String(st.solo));
    sp.dataset.gain = String(g[i]); sp.classList.toggle('off', g[i] === 0);
  }
}
/** A take in the dock: its lane and composer under the waveform (G25 B3, takedock.ts). Members only, as on the take page.
 *  The song's original (a YouTube video or Spotify track) gets the reference lane instead (G25 B7, reflane.ts). */
function drawTakeLanes() {
  // Only beside the song's sheet: elsewhere the dock is folded, and a take page has its own composer.
  const beside = mode === 'media' && !!media && full() && !detached() && $('vSongs').classList.contains('active');
  const t = beside && activeTake ? activeTake : undefined;
  if (!t) closeDockTake();
  const r = beside && !t ? refPlaying() : null;
  if (!r) closeDockRef();
  if (t) {
    dockTake(document.getElementById('dkLanes'), {
      recording: t.recording, line: takeLine(t), now, seek, playing, play: () => void play(), pause,
      loop: () => loop, setLoop: l => { loop = l; draw() }, clock: fmtClock, song: shownSource()?.song ?? 0,
    });
  } else if (r) {
    dockRef(document.getElementById('dkLanes'), {
      song: r.song, link: r.link, label: r.label, now, seek, playing, play: () => void play(), pause,
      duration: () => media?.duration() || 0, loop: () => loop, setLoop: l => { loop = l; draw() }, clock: fmtClock,
    });
  }
}
/** The band song's original on the original's own clock: a working embed (never the manual clock) of a
 *  YouTube video, or a Spotify track played whole (a 30 s preview has no `via` and its own clock). */
function refPlaying(): { song: number; link: string; label: string } | null {
  const s = shownSource();
  if (!s?.song || !app.me || !media?.synced || !/^m\d+$/.test(mediaId)) return null;
  if (media.kind !== 'youtube' && !(media.kind === 'spotify' && media.via)) return null;
  const l = mediaLinks()[+mediaId.slice(1)], link = l ? refKey(l.m) : '';
  return link ? { song: s.song, link, label: l!.label } : null;
}
// A remark on the original asked to be heard (the popover's Speel hier, G25 §0.3): the
// dock plays that link and repeats the stretch (Q4), or plays from just before a moment.
let wantLoop: { link: string; a: number; b?: number } | null = null;
function applyWantLoop() {
  const w = wantLoop, r = refPlaying();
  if (!w || !r || r.link !== w.link) return false;
  wantLoop = null;
  if (w.b != null && w.b > w.a + 0.2) { loop = { a: w.a, b: w.b }; seek(w.a) } else { loop = null; seek(Math.max(0, w.a - 2)) }
  if (!playing()) void play();
  draw();
  return true;
}
/** Play the song's link named by a `ref` anchor in the dock, repeating [at, end] until stopped. */
export function playRef(link: string, at: number, end?: number): boolean {
  const i = mediaLinks().findIndex(l => refKey(l.m) === link);
  if (i < 0) return false;
  wantLoop = { link, a: at, b: end };
  if (applyWantLoop()) return true;
  if (!dock) openDock({ source: mediaLinks()[i].clock, play: true });
  else { wantPlay = true; void choose('m' + i, true) }
  return true;
}
/** Meezingen: members only (never aanhang, guests or signed out: AGENTS rule 1), only with lines to sing, never over Spotify (O29). */
const canSing = () => !!app.me && full() && sungLines(song) > 0 && !spotifyPlays();

// ---------- Meetikken (AANVULLEN.md A7) ----------

/** A Meetikken result: the taps on the clock of what played, ready for writeBars. */
export interface DockTaps {
  song?: number; version?: number; rev?: number;
  /** The sheet the taps were made against. */
  body: string;
  taps: number[];
  meter: Meter;
  /** What played ("Referentie-take", "Spotify"). */
  source: string;
  /** writeBars inputs: the taps, the meter, and the source's Timing when it has one. */
  inputs: BarInputs;
  used: Used[];
}
let tapHandler: ((r: DockTaps) => void) | null = null;
const lastTaps = new Map<number, DockTaps>();
/** Aanvullen receives Meetikken results here (the dock's and its own); returns a function that stops it. */
export function onMeetikken(f: (r: DockTaps) => void) { tapHandler = f; return () => { if (tapHandler === f) tapHandler = null } }
/** The latest Meetikken result for a band song in this tab, or null. */
export const meetikkenFor = (songId: number) => lastTaps.get(songId) ?? null;
const canTap = () => !!app.me && full() && mode === 'media' && !!media && !!(shownSource()?.editable || shownSource()?.tap);

/**
 * Meetikken over what Meespelen plays. Without a source yet it opens
 * Meespelen to pick one. `done` gets this result instead of the handler.
 */
export function meetikken(done?: (r: DockTaps) => void) {
  if (!full()) return;
  if (!dock || mode !== 'media' || !media) {
    openDock({ pickOnly: true });
    toast(uiText('uiShell.kiesWatErSpeeltEn'), 4000);
    return;
  }
  const s = shownSource();
  if (!s) return;
  // Read the sheet as shown now, not as of the last tick (a proposal just left with Terug).
  if (!detached()) sync(s);
  const sheet = body, gen0 = gen, source = sourceName(), blocks = passesReal ? passes : [];
  void openMeetikken({
    time: now, playing, toggle: P.toggle, source, title: song.title || uiText('uiShell.liedje'),
    ...(song.meta.time ? { meter: parseMeter(song.meta.time) } : {}),
  }).then(r => {
    if (!r || gen0 !== gen || sheet !== body) return;
    const t = tapInputs(r.taps, { blocks, meter: r.meter, ...(sourceLength ? { duration: sourceLength } : {}) });
    const out: DockTaps = { ...(s.song ? { song: s.song } : {}), ...(s.version ? { version: s.version } : {}), ...(s.rev ? { rev: s.rev } : {}),
      body: sheet, taps: r.taps, meter: r.meter, source, inputs: t.inputs, used: t.used };
    if (s.song) lastTaps.set(s.song, out);
    if (done) { done(out); return }
    if (tapHandler) { tapHandler(out); return }
    const rows = writeBars(sheet, withText(sheet, t.inputs)).edits.length;
    const bars = r.taps.length - 1;
    toast(`${bars} ${bars === 1 ? 'maat' : 'maten'} getikt. ` + (rows
      ? `${uiText('uiShell.maatstrepenVoor')} ${rows} ${rows === 1 ? 'akkoordregel' : 'akkoordregels'} ${uiText('uiShell.staanKlaarVoorAanvullenIn')}`
      : uiText('uiShell.erIsGeenAkkoordregelZonder')), 6000, 'nod');
  });
}
function sing() {
  if (!canSing()) return;
  // Prefer a band's own karaoke or instrumental track, then a vocal-free original.
  const k = tracks.find(t => t.kind === 'karaoke') ?? tracks.find(t => t.kind === 'backing') ?? tracks.find(t => t.kind === 'no-vocals');
  const on = tracks.find(t => t.id === mediaId);
  if (!manualSelection && !activeMap?.blocks.length && !activeTake && k && !(on && (on.kind === 'karaoke' || on.kind === 'backing' || on.kind === 'no-vocals'))) void choose(k.id);
  openSing({
    song: () => song, bpm: () => (mode === 'metro' ? bpm : slotBpm ?? parseTempo(song.meta.tempo)), beats: () => meter.beats,
    time: () => Math.max(0, now()), playing: () => playing() || busy,
    toggle: P.toggle, seek: P.seek,
    source: () => sourceName(),
    takeSession: () => activeTake || activeMap?.writable ? gen : null,
    timing: () => [activeMap?.source,activeMap?.signature,activeMap?.rev,sourceLength,inherited].join('|'),
    lines: () => passes.length ? performanceLines(song,passes,sourceLength) : undefined,
    status: () => timingStatus(),
    canSave: () => !!activeMap?.writable && !$('dkAlign').hidden,
    correct: lines => {
      const blocks=corrected(passes,lines,sourceLength);
      if(!validBlocks(blocks,arranged(song).length,sourceLength)){
        toast(uiText('uiShell.deCorrectieValtBuitenDe'));return;
      }
      closeSing();alignSource(false,blocks);
    },
    volume: () => volKind(),
    volHtml: () => volFor(volKind(), undefined),
    // Imported line times (LRCLIB) belong to the original's clock: its link (embedded or by hand) or the Origineel track.
    original: () => !!concrete() && concrete()===originalKey(),
  });
}

/** A message under the player: a problem with the embed, always with the way out. */
function note(html: string) {
  if (!dock) return;
  const n = $('dkNote');
  n.innerHTML = html; n.hidden = !html;
}
const tabLink = (url: string) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-a="tab">${icon('open')} ${uiText('context.newTab')}</a>`;
/** The link plays outside Akkoord: a manual clock here, and the way to open it. */
function external(l: { m: Media; label: string }, why: string, open: boolean) {
  if (open) window.open(l.m.url, '_blank', 'noopener,noreferrer');
  wantPlay = false; // a manual clock starts when the music does: by hand
  media = manualClock(l.label + (why ? ' (handmatig)' : '')); mode = 'media';
  if (l.m.kind === 'youtube' && l.m.start) media.seek(l.m.start);
  $('dkMedia').innerHTML = why
    ? `<div class="dk-fail" role="status">${icon('warn')} <span><b>${esc(why)}</b> ${tabLink(l.m.url)} ${uiText('uiShell.enStartDeKlokHier')}</span></div>`
    : `<span class="small">${esc(l.label)} ${uiText('uiShell.opentApartStartDeKlok')} <a href="${esc(l.m.url)}" target="_blank" rel="noopener noreferrer">${uiText('uiShell.opnieuwOpenen')}</a></span>`;
  if (dock?.classList.contains('np-folded')) expand();
}

function useTake(id: string, t: PracticeTake, part: PartPreset, lesson?: Lesson, transfer?:typeof transferring) {
  const same = !!activeTake && sameTake(activeTake, t);
  const keepTempo = same ? exercise : undefined;
  const position = same ? now() : 0, resume = same && playing(), previousLoop = same ? loop : null;
  stopAll(same);
  transferring=transfer;
  if(transfer){wantPlay=false;wantRepeat=null}
  exercise = keepTempo;
  if (lesson) {
    exercise = { song: refFor, bpm: lesson.bpm };
    rate = prefs().rate('song', audioRates, 0.8);
  }
  activeTake = t; mediaId = id; mode = 'media'; loop = previousLoop;
  const base = bp(`/api/recordings/${t.recording}/audio`), label = takeLabel(id, t);
  takePart = t.parts_ready ? part : 'all';
  const session = gen;
  const raw = takePart === 'mix'
    ? stemsSource(Object.entries(PARTS).map(([k, label]) => ({ url: base + '?v=part:' + k, label })), label, rack)
    : urlSource(base + (takePart === 'all' ? '' : '?v=part:' + takePart), label, rack);
  const clock = $<HTMLAudioElement>('plAudio');
  media = chapterSource(raw, clock, t, () => loop, () => {
    // At a natural end Luisteren continues. An explicit next/previous
    // step always prepares a paused source, just like a stage turn.
    if (runSlot && gen === session && !t.private) P.queueStep(1, true);
  });
  if (media.mix) prefs(t.recording).bind(media.mix,Object.keys(PARTS));
  waveforms = [{ id: t.recording, duration: 0, line: takeLine(t) }];
  media.setRate?.(rate);
  clock.addEventListener('seeked', tick);
  for (const el of rack.querySelectorAll('audio')) el.addEventListener('error', () => {
    if (gen !== session) return;
    if (takePart !== 'all') {
      unavailable(uiText('uiShell.dezeSporenLadenNietKies'));
    } else unavailable();
    if (refFor) void loadTracks(refFor);
  }, { once: true });
  if (position) media.seek(position);
  if (resume) media.play();
  draw();
  if (takePart !== part) note(icon('warn') + ` ${uiText('uiShell.dezeTakeHeeftNogGeen')}`);
  startWanted();
}

async function choose(id: string, pick = false, part?: PartPreset) {
  if(pick && review?.blocked){drawSources();return}
  if(pick && review?.dirty && id!==mediaId){
    const was=review;
    const discard=await modal({title:uiText('firstday.discard'),note:uiText('firstday.dirty'),ok:uiText('firstday.throw'),cancel:uiText('firstday.resume')});
    if(!discard||was!==review){drawSources();return}
    review.cancel();
  }
  if(pick)manualSelection=true;
  if (pick && runWay && stageRun()) runWay = null; // another source for this run: song by song again
  if (id === 'file') { $<HTMLInputElement>('dkFile').click(); return }
  if (id === 'addlink') { awaitLink = mediaLinks().length; hooks.addLink($('dkSrc')); return }
  if (isTakePick(id)) {
    const t = takeFor(takes, id);
    if (!t) { unavailable(); return }
    if (pick) remember(id);
    if (mediaId !== id || !activeTake || !sameTake(activeTake, t)){
      const switching=pick && reviewing() && activeTake && !sameTake(activeTake,t);
      const point=switching && review?.timing ? entranceAt(review.timing,now()):undefined;
      const transfer=switching && now()>0 ? {point,path:mappingPath,rev:mappedRev,
        section:point?.section??passes[cur]?.seq??-1,until:performance.now()+5000}:undefined;
      useTake(id,t,prefs(t.recording).preset(),undefined,transfer);
    }
    return;
  }
  if (id[0] === 't' || id[0] === 'g') {
    const tr = tracks.find(t => t.id === id);
    if (!tr || mediaId === id && !part && (!pick || takePart==='all')) return;
    if (pick) remember('track:' + (tr.kind==='parts' || tr.kind==='no-vocals' ? 't'+tr.tracks[0].id : id));
    const original = tr.tracks[0], previous = tracks.find(t => t.id === mediaId);
    const same = previous?.tracks[0].id === original.id && (original.kind === 'original' || part != null);
    const at = same ? now() : 0, resume = same && playing();
    const previousLoop = same ? loop : null;
    stopAll(); mediaId = id; loop = previousLoop;
    const choice=prefs(tr.kind==='stems' ? undefined : original.id);
    if (tr.kind!=='stems' && original.parts_ready) {
      const shortcut=tr.kind==='parts' ? 'mix' : tr.kind==='no-vocals' ? 'no-vocals' : undefined;
      const explicit=part ?? (pick ? shortcut ?? (same ? 'all' : undefined) : undefined);
      takePart=explicit ?? choice.preset(shortcut);
      if (explicit || shortcut) choice.choose(takePart);
      // A take-part choice can replace the old original's shortcut without
      // replacing its recording or the time that is already playing.
      if (original.kind==='original') {
        const suffix=takePart==='mix' ? '-parts' : takePart==='no-vocals' ? '-no-vocals' : '';
        const match=tracks.find(t=>t.id==='t'+original.id+suffix);
        if (match) mediaId=match.id;
      }
    }
    const label=tracks.find(t=>t.id===mediaId)?.label ?? tr.label;
    const url = (rid: number) => bp(`/api/recordings/${rid}/audio`);
    const base = url(original.id);
    // A group of uploaded stems has several envelopes. Sporen share the
    // original recording's timeline and stored waveform.
    waveforms = tr.tracks.map(track => ({ id: track.id, duration: track.duration || 0 }));
    if (takePart === 'mix') {
      media = stemsSource(Object.entries(PARTS).map(([k, label]) => ({ url: base + '?v=part:' + k, label })), label, rack);
    } else if (tr.kind === 'stems') {
      media = stemsSource(tr.tracks.map(t => ({ url: url(t.id), label: t.stem_label || t.name || uiText('uiShell.stem') })), tr.label, rack);
    } else media = urlSource(base + (takePart !== 'all' ? '?v=part:' + takePart : ''), label, rack);
    if (media.mix) choice.bind(media.mix,tr.kind==='stems' ? tr.tracks.map(t=>'track.'+t.id) : Object.keys(PARTS));
    mode = 'media'; media.setRate?.(rate);
    if (takePart !== 'all') {
      const g = gen;
      for (const el of rack.querySelectorAll('audio')) el.addEventListener('error', () => {
        if (gen !== g) return;
        stopAll(); draw();
        toast(uiText('uiShell.sporenLadenLukteNietKies'));
      }, { once: true });
    }
    $('plAudio').addEventListener('seeked', tick);
    if (at) media.seek(at);
    if (resume) media.play();
    draw(); startWanted(); return;
  }
  if (id === 'metro') {
    if (mode === 'metro') { pause(); mode = 'none'; metroPos = 0 }
    else { const t = Math.max(0, now()); stopAll(); mode = 'metro'; metroPos = t }
    draw(); return;
  }
  const l = mediaLinks()[+id.slice(1)];
  if (!l || mediaId === id && !media?.label.endsWith('(handmatig)')) return;
  if (pick) remember(l.m.url.trim());
  if ((pick || wantPlay) && stageRun() && l.m.kind === 'spotify' && l.m.type === 'track') {
    // The member chose or started Spotify on a set entry: the rest of the run follows.
    runWay = 'spotify'; stageOccurrence = shownSource()!.occurrence!;
  }
  stopAll(); mediaId = id; draw();
  if (!embedsAllowed()) { external(l, '', true); draw(); return }
  if (!navigator.onLine) { external(l, `${uiText('uiShell.geenInternet')} ${l.label} ${uiText('uiShell.kanHierNietSpelen')}`, false); draw(); return }
  const g = gen, box = $('dkMedia');
  box.innerHTML = `<span class="small">${esc(l.label)} ${uiText('uiShell.laden')}</span>`;
  const problem = (p: EmbedProblem & { open?: string }) => {
    if (g !== gen || !dock) return;
    if (p.preview) { void previewHint(l, g); return }
    if (p.open) { spotifyNote(`${esc(p.msg)} <a href="${esc(p.open)}" target="_blank" rel="noopener noreferrer" data-a="sp-open">${icon('open')} ${uiText('uiShell.spotifyOpenen')}</a> <button type="button" class="sm" data-a="sp-retry">${uiText('uiBeheer.opnieuw')}</button>`); return }
    if (!p.fatal) { note(`${icon('warn')} <span>${esc(p.msg)} ${tabLink(l.m.url)}</span>`); expand(); draw(); return }
    media?.destroy(); media = null;
    external(l, p.msg, false); draw();
  };
  try {
    const src = l.m.kind === 'youtube' ? await youtubeSource(l.m, l.label, box, problem, settings.ytHost) : await spotifyAlong(l, box, problem, g, id);
    if (g !== gen || !dock) { src.destroy(); return }
    if (media) { src.destroy(); return } // a fatal problem arrived while loading: the fallback stands
    media = src; mode = 'media';
    if(sessionRole==='lead' && src.kind==='spotify')leadOutputNote(box);
    src.videoRates?.listen(() => {
      if (!dock || media!==src) return;
      // A video can refuse a rate request. Persist only its confirmation.
      if (requestedRate!==undefined && src.videoRates?.current()===requestedRate) {
        prefs().rememberRate(practiceContext,requestedRate);
        if (practiceContext==='song') rate=prefs().rate('song',audioRates);
        requestedRate=undefined;
      }
      drawSpeed($<HTMLSelectElement>('dkRate'), src, rate, speedAlt(src)); updateTransport(); redrawMixSheet();
    });
    if (src.videoRates) {
      const initial=prefs().rate(practiceContext,src.videoRates.rates());
      if (initial!==src.videoRates.current()) src.setRate?.(initial);
    }
    draw(); startWanted();
  } catch {
    if (g !== gen || !dock || media) return;
    if(l.m.kind==='spotify' && sessionRole==='lead'){
      unavailable(uiText('roomPlay.whole'),false);return;
    }
    external(l, `${l.label} ${uiText('uiShell.laadtNietGeenVerbindingOf')}`, false); draw();
  }
}
// ---------- whole Spotify songs (spotifyplay.ts decides, player.ts plays) ----------
/** Ways still open per link on this page, after one stopped (SDK → Connect → embed). */
const spotifyLeft = new Map<string, { ways: Way[]; why: Reason }>();
/** No Premium, no consent: whole songs stay off for this page. */
let spotifyOff: Reason | null = null;
type SpotifyLink = { m: Extract<Media, { kind: 'spotify' }>; label: string };

async function spotifyAlong(l: { m: Media; label: string }, box: HTMLElement, problem: (p: EmbedProblem & { open?: string }) => void, g: number, id: string): Promise<Source> {
  const m = (l as SpotifyLink).m;
  const s = app.me?.spotify === 'linked' && settings.spPlay && m.type === 'track' && !spotifyOff ? await spotifyStatus() : null;
  const left = spotifyLeft.get(m.url);
  let ways = left?.ways ?? plan({ linked: s?.state === 'linked', granted: playGranted(s), on: settings.spPlay, pref: settings.spDevice,
    mobile: thisBrowser() === 'mobile', track: m.type === 'track' });
  let why: Reason | null = left?.why ?? spotifyOff;
  for (;;) {
    if (g !== gen) throw new Error('moved on');
    const way = ways[0];
    // A whole-song way that stops later (no Premium after all, consent gone):
    // the next way takes over on the same spot.
    const stop = (r: Reason) => {
      if (g !== gen || !dock) return;
      if(sessionRole==='lead'){
        unavailable(uiText(stopsWhole(r) ? 'roomPlay.whole' : 'roomPlay.lost'),false);
        return;
      }
      if (stopsWhole(r)) spotifyOff = r;
      spotifyLeft.set(m.url, { ways: next(ways, way, r), why: r });
      const at = now(), was = playing();
      stopAll(); wantPlay = was;
      void choose(id).then(() => { if (at && media) media.seek(at) });
    };
    if (way === 'embed') {
      if(sessionRole==='lead')throw new Error('whole track unavailable');
      const src = await spotifySource(m, l.label, box, problem);
      if (why && g === gen) queueMicrotask(() => spotifyNote(esc(fallbackNote(why!))));
      return src;
    }
    try {
      return way === 'sdk' ? await spotifySdkSource(m.id, l.label, box, problem, stop) : spotifyConnectSource(m.id, l.label, box, problem, stop,()=>sessionRole==='lead');
    } catch (e) {
      why = typeof e === 'string' ? e as Reason : 'sdk';
      if(sessionRole==='lead')throw e;
      if (stopsWhole(why)) spotifyOff = why;
      ways = next(ways, way, why);
    }
  }
}
/**
 * The leader's note on where the band hears the music. Via Spotify Connect it
 * names Apparaat kiezen and its button opens that list in the dock; via the
 * Web Playback SDK the music plays in this browser, so there is no list.
 */
function leadOutputNote(box: HTMLElement) {
  const devs = () => box.querySelector<HTMLButtonElement>('[data-a=sp-devs]');
  if (!devs()) { note(esc(uiText('roomPlay.outputHere'))); return }
  note(`${esc(uiText('roomPlay.output'))} <button type="button" class="sm" data-a="sp-pick" aria-controls="spDevs">${icon('device')} ${uiText('spDevices.pick')}</button>`);
  $('dkNote').querySelector('[data-a=sp-pick]')?.addEventListener('click', () => {
    const b = devs(); // the dock redraws its line: find the button at the tap
    if (b && b.getAttribute('aria-expanded') !== 'true') b.click();
    expand(); draw();
  });
}
/** A note in the dock with its own buttons (Spotify openen, Opnieuw, Zet Hele nummers aan). */
function spotifyNote(html: string) {
  if (!dock) return;
  note(`${icon('warn')} <span>${html}</span>`);
  const n = $('dkNote');
  n.querySelector('[data-a=sp-retry]')?.addEventListener('click', () => { note(''); void play() });
  n.querySelector('[data-a=sp-whole]')?.addEventListener('click', () => void askWholeSongs());
  n.querySelector('[data-a=sp-link]')?.addEventListener('click', () => void startSpotifyLink('play', location.pathname));
  expand(); draw();
}
/** The 30 s preview: offer whole songs first (link, switch, consent), the browser's cookie hint last. */
async function previewHint(l: { m: Media; label: string }, g: number) {
  const m = (l as SpotifyLink).m;
  const s = app.me?.spotify ? await spotifyStatus() : null;
  if (g !== gen) return;
  const offer = previewOffer({ enabled: !!s?.enabled && !!s.ready, state: s?.state ?? 'none', granted: playGranted(s), on: settings.spPlay, track: m.type === 'track' });
  const b = thisBrowser();
  const last = `<span class="small">${esc(cookieHint(b))}</span> ${tabLink(m.url)}`;
  if (offer === 'link') spotifyNote(`${uiText('uiShell.spotifySpeeltHierAlleenEen')} <button type="button" class="sm pri" data-a="sp-link">${uiText('uiShell.spotifyKoppelen')}</button> ${last}`);
  else if (offer === 'switch' || offer === 'grant') spotifyNote(`${uiText('uiShell.spotifySpeeltHierAlleenEen2')} <button type="button" class="sm pri" data-a="sp-whole">${uiText('uiShell.zetHeleNummersAan')}</button> ${last}`);
  else spotifyNote(`${esc(previewNote(b))} ${tabLink(m.url)}`);
}

function startWanted() {
  if (!wantPlay) return;
  wantPlay = false;
  const seq = wantRepeat; wantRepeat = null;
  if (!media?.synced) return;
  if (resumeAt != null) { seek(resumeAt); resumeAt = null } // Verder meespelen (W54): from where it was
  if (applyWantLoop()) return;
  // A section's name was tapped while the source loaded: repeat that one, from its start.
  if (seq !== null && mode === 'media') {
    const index = passes.length ? passes.findIndex(x => x.seq === seq) : seq;
    if (tl[index]) repeatSection(index);
  }
  play();
}
function useFile(f: File) {
  stopAll(); mediaId = 'file';
  media = audioSource(f, f.name, rack); mode = 'media'; media.setRate?.(rate);
  $('plAudio').addEventListener('seeked', tick);
  draw();
}

function setBpm(b: number) {
  if (!tempoScope) return;
  bpm = clampBpm(b); bpmSet = true;
  if (metro) { const t = metro.time(); metro.stop(); metro = run(t, bpm, meter, { clicks: true, cue }) }
  draw();
}

// ---------- Herhaal sectie (K77) ----------
let secShown = '';
function secLabel(text: string) {
  if (text === secShown) return;
  secShown = text;
  const n = document.querySelector('#dkSec .dk-secn');
  if (n) n.textContent = text;
}
/** One action repeats a section: a tap on its name (sheet, the dock, full screen), the pedal or R. */
export function repeatSection(index?: number) {
  if (!dock || mode !== 'media' || !media?.synced) { toast(uiText('uiShell.herhalenKanMetEenOpname'), 3000); return }
  const was = repeating(), r = P.repeatSection(index);
  if (r === undefined) { toast(index === undefined ? uiText('uiShell.speelEerstEvenDanHerhaalt') : uiText('uiOpnames.dezeSectieValtBuitenDe'), 3000); return }
  const sp = tl[r];
  if (r < 0) toast(was >= 0 ? `${tl[was].name} ${uiText('uiShell.nietMeerHerhalenHetSpeelt')}` : uiText('uiOpnames.herhalenStaatUitHetSpeelt'), 2200);
  else if (sp) toast(`${sp.name} ${uiText('uiShell.herhaaltTikNogEensOp')}`, 2500, 'nod');
}
/** One step slower among what the source offers (pitch kept); from the slowest back to normal. */
export function slower() {
  const sel = document.getElementById('dkRate') as HTMLSelectElement | null;
  if (!dock || !sel || sel.disabled) { toast(uiText('uiShell.dezeBronLaatDeSnelheid'), 2500); return }
  const rates = [...sel.options].filter(o => !o.disabled).map(o => +o.value);
  const next = slowerRate(+sel.value || 1, rates);
  if (next === +sel.value) { toast(uiText('uiShell.dezeBronLaatDeSnelheid'), 2500); return }
  sel.value = String(next);
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}
/** The current section's name is the repeat button; while repeating, the slower step sits beside it. */
function drawRepeat(live: boolean) {
  const b = $('dkSec'), sl = $('dkSlow'), i = repeating();
  b.setAttribute('aria-pressed', String(!!loop));
  b.toggleAttribute('disabled', !live && !loop);
  b.dataset.tip = loop ? (i >= 0 ? `${tl[i].name} ${uiText('uiShell.herhaaltTikOmDoorTe')}` : uiText('uiShell.herhalenUitzettenR')) : uiText('uiShell.herhaalDezeSectieR');
  const range = b.querySelector<HTMLElement>('.dk-secr')!;
  range.textContent = loop ? `${i < 0 ? 'Herhaalt ' : ''}${fmtClock(loop.a)}–${fmtClock(loop.b)}` : '';
  range.hidden = !range.textContent;
  dock!.classList.toggle('np-rep', !!loop);
  const sel = document.getElementById('dkRate') as HTMLSelectElement | null;
  const can = !!sel && !sel.disabled && [...sel.options].filter(o => !o.disabled).length > 1;
  sl.hidden = !loop || !can;
  if (!sl.hidden) sl.querySelector('b')!.textContent = Math.round((+sel!.value || 1) * 100) + '%';
  paintRepeat();
}

/** Open the dock; it starts this device's pick for the song (or its first link, embedded). min: folded away (stage). */
export function openLesson(lesson: Lesson) {
  if (!full() || !hooks.shown()?.song || stageOpen()) return;
  if (dock) closeDock();
  openDock({ lesson });
}

function prepareLesson(lesson: Lesson) {
  // A worklist is not a request for a provider, a private round or the
  // previous pick. Re-resolve the band's reference on every visit.
  const take = takeFor(takes, 'ref');
  if (!take) {
    wantPlay = false;
    note(esc(tr('lesson.noRef')));
    expand(); showSources(true);
    return;
  }
  const start = wantPlay;
  wantPlay = false;
  manualSelection = true;
  useTake('ref', take, take.parts_ready ? lesson.part : 'all', lesson);
  const index = lessonSpan(lesson, tl, passes);
  const looped = index >= 0 && !!tl[index] && P.repeatSection(index) === index;
  const audio = rack.querySelector<HTMLAudioElement>('#plAudio');
  if (audio) practiceClick(audio, bpm, loop?.a ?? 0);
  const warnings = [];
  if (!looped) warnings.push(tr('lesson.noSection'));
  if (!take.parts_ready && lesson.part !== 'all') warnings.push(tr('lesson.noParts'));
  if (take.parts_ready && lesson.part === 'no-rest') warnings.push(tr('lesson.rest'));
  if (warnings.length) note(esc(warnings.join(' ')));
  if (lesson.part === 'no-vocals' && canSing()) sing();
  if (start && looped) void play();
}

export function openDock(o: { lesson?: Lesson; prepared?:boolean; pickOnly?:boolean; min?: boolean; play?: boolean; source?: string; align?: boolean } = {}) {
  if(detached())closeDock();
  if (dock) { if (!o.min) { expand(); draw() } dock.querySelector<HTMLElement>('#dkPlay')?.focus({ preventScroll: true }); return }
  P.beginFollow({
    bandSlot() {
      return runSlot && activeTake && !activeTake.private && runSlot.id === activeTake.recording &&
        runSlot.chapter === activeTake.chapter ? runSlot : undefined;
    },
    clickContext() {
      const audio = rack?.querySelector<HTMLAudioElement>('#plAudio');
      if (mode !== 'media' || media?.kind !== 'audio' || !audio) return null;
      const t = activeTake, line = t && takeLine(t);
      const track = tracks.find(x => x.id === mediaId);
      const source = t ? [specific(t), t.audio_rev, t.start, t.end, t.skips] :
        track ? track.tracks.map(x => [x.id, x.rev]) : ['local', gen];
      const shown = shownSource();
      return {
        audio, key: JSON.stringify([key, shown?.occurrence, source, meter]), bpm: shown?.bpm ?? parseTempo(song.meta.tempo),
        meter, cue, time: now, start: () => loop?.a ?? 0, end: () => loop?.b ?? media?.duration() ?? 0,
        edges: line?.gaps.map(g => toV(line, g.start)) ?? [], toggle: P.toggle,
      };
    },
    waveforms: () => waveforms,
    time: now, playing: playingOrPending, play, pause, seek,
    speed: () => media?.videoRates?.current() ?? (media?.setRate ? rate : 1),
    loop: () => loop ? { start: loop.a, end: loop.b } : null,
    setLoop(r) {
      loop = r ? { a: r.start, b: r.end } : null;
      if (r && (now() < r.start || now() >= r.end)) seek(r.start);
      draw();
    },
    source() { return mode === 'none' ? uiText('uiShell.meespelen') : this.bandSlot()?.via || sourceName() },
    volume: () => mode === 'metro' ? '' : volFor(volKind(), undefined, 'pop'),
    destroy: unmount,
  });
  rack = document.createElement('div'); rack.id = 'followTracks'; rack.hidden = true;
  document.body.append(rack);
  reviewEnabled=!o.align && !o.lesson && !o.prepared;
  dock = mountAlong(!!o.min);
  secShown = '';
  $<HTMLInputElement>('dkVol').value = String(getVolume());
  $('dkVol').oninput = e => setVolume(+(e.target as HTMLInputElement).value);
  $('dkFile').onchange = e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) useFile(f) };
  $('dkRate').onchange = e => changeRate(+(e.target as HTMLSelectElement).value || 1);
  $('dkTakePart').onchange = e => changePart((e.target as HTMLSelectElement).value as PartPreset);
  $('dkMix').addEventListener('input', e => {
    const r = (e.target as HTMLElement).closest<HTMLInputElement>('[data-vol]');
    if (r && media?.mix) { media.mix.set(+r.dataset.vol!, { vol: +r.value }); drawMix() }
  });
  listenAlong(e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-src]');
    if (!b) return;
    if (b.dataset.src) {
      if (mode !== 'none' && b.dataset.src !== 'file') showSources(false);
      $('dkSources').focus({ preventScroll: true });
      choose(b.dataset.src, true); return;
    }
    switch (b.dataset.a) {
      case 'sources': showSources($('dkSrc').hidden); break;
      case 'takes': openTakes(); break;
      case 'close': closeDock(); break;
      case 'align': alignSource(); break;
      case 'copyTiming': alignSource(true); break;
      case 'loop': repeatSection(); break;
      case 'slower': slower(); break;
      case 'orig': { const o = tracks.find(t => t.kind === 'original'); if (o) void choose(o.id, true); break }
      case 'sing': sing(); break;
      case 'meetikken': meetikken(); break;
      case 'mute': case 'solo': {
        const i = +(b.closest<HTMLElement>('[data-i]')?.dataset.i ?? -1), st = media?.mix?.stems[i];
        if (st) { media!.mix!.set(i, b.dataset.a === 'mute' ? { mute: !st.mute } : { solo: !st.solo }); drawMix() }
        break;
      }
      case 'count': countOn = !countOn; store('akkoord.play.countin', countOn); draw(); break;
      case 'tempo-forget': {
        const s=shownSource();
        if (s?.editable && s.song && owner() && pendingTempo) {
          removeStored(`akkoord.tempo.${owner()}.${s.version || s.song}`);
          pendingTempo=undefined; drawTempo();
        }
        break;
      }
      case 'tempo-reset':
        setBpm(slotBpm ?? parseTempo(song.meta.tempo) ?? 100); bpmSet=false; taps=[]; sync(); draw(); break;
      case 'pattern':
      case 'tempo-save': {
        const scope=tempoScope;
        void hooks.saveTempo(!bpmSet && pendingTempo ? pendingTempo : bpm,b.dataset.a==='pattern').then(()=>{
          if (scope!==tempoScope || !dock) return;
          const s=shownSource();
          if (!s) return;
          pendingTempo=load<{value:number}|null>(`akkoord.tempo.${owner()}.${s.version || s.song}`,null)?.value;
          if (!slotBpm && parseTempo(parseSong(s.body).meta.tempo)===bpm) bpmSet=false;
          sync();draw();
        });
        break;
      }
      case 'slower': setBpm(bpm - 1); break;
      case 'faster': setBpm(bpm + 1); break;
      case 'tap': {
        const t = performance.now() / 1000; taps = [...taps.slice(-8), t];
        const b2 = tapTempo(taps); if (b2) setBpm(b2);
        break;
      }
    }
  });
  watch.observe($('pages'), { childList: true }); watch.observe($('stage'), { childList: true, subtree: true });
  const requested=o.source;
  manualSelection=!!requested;
  if (!o.prepared) { key = ''; body = '' }
  sync(); draw();
  timer = window.setInterval(tick, 100);
  wantPlay = !!o.play;
  if(o.pickOnly){showSources(true);return}
  // A reconnect or a vote can supersede the first request while opening.
  // Only the latest list can resolve the pick. Closing, changing songs or
  // choosing a source manually cancels this one-shot start in stopAll().
  const selected = requested || picked(key);
  if(selected)manualSelection=true;
  const start = () => {
    if (pendingStart !== start) return;
    pendingStart = undefined;
    if (!dock || mode !== 'none') return;
    if (o.lesson) { prepareLesson(o.lesson); return }
    if(requested){
      const index = mediaLinks().findIndex(l => l.clock === requested);
      const id = index >= 0 ? 'm' + index : requested;
      if(index < 0 && !takeFor(takes,id) && !tracks.some(t => t.id === id)){unavailable();return}
      const choosing = choose(id,true);
      const openGen=gen;
      if (!o.align) return;
      void choosing.then(async()=>{
        if(!dock||openGen!==gen||mediaId!==id)return;
        await refreshMappings();
        if(!dock||openGen!==gen)return;
        if(!activeMap?.writable){toast(uiText('uiShell.jeKuntDeTimingVan'));return}
        alignSource();
      });
      return;
    }
    const first = (o.play ? pickId() : preferred()) || (wantPlay ? defaultTake() : '');
    if (first) void choose(first);
    else if (isTakePick(selected)) {
      if (!sourcesLoaded) {
        note(icon('warn') + ` ${uiText('uiShell.jeBewaardeTakeKonNiet')}`);
        wantPlay = false; expand();
      }
      else unavailable(uiText('uiShell.jeBewaardeTakeIsNiet'));
    }
    else if (wantPlay) { wantPlay = false; expand(); draw(); showSources(true) }
  };
  if (o.lesson) {
    // The aligned performance may have reordered or omitted sections.
    // Wait for that clock as well as the authorised audio list. stopAll()
    // invalidates both callbacks on navigation or a manual source pick.
    const whenReady = () => {
      void timingReady.then(() => {
        if (pendingStart !== whenReady) return;
        pendingStart = start;
        start();
      });
    };
    pendingStart = whenReady;
    return;
  }
  pendingStart = start;
  // Keep the link fallback on slow connections. Never substitute an
  // external player for a saved take awaiting fresh permissions.
  if (!requested && !isTakePick(selected) && mediaLinks().length) setTimeout(start, 1500);
}
// A run is keyed by set occurrence, not by song. Repeated songs need
// a fresh clock, count-in and mix even if the body and recording match.
function prepareEntry(s: Shown, slot?: P.QItem, start = false, first = false) {
  stopAll();
  wantPlay = start; wantRepeat = null; manualSelection = false; awaitLink = -1;
  runSlot = slot;
  if (!first) {
    key = ''; tempoScope = ''; staged = cur = -1;
    sync(s);
  }
  // sync requested a fresh, permission-checked list. stopAll clears this
  // one-shot callback on a skip, manual choice or another playback owner.
  pendingStart = () => {
    pendingStart = undefined;
    if (s.occurrence !== shownSource()?.occurrence) return;
    if (!slot && (!stageOpen() || !runsStage())) return;
    const take = runTake(takes, slot);
    const chosen = picked(key);
    // Whole songs through Spotify only where the member chose them for this
    // run: a Luisteren entry from Spotify, or a Podium run picked as such.
    const whole = slot?.link || !slot && runWay === 'spotify' ? spotifyPick() : '';
    const source = slot?.link ? whole : slot ? take && specific(take)
      : whole || (chosen ? pickId() : take ? specific(take) : pickId());
    if (!source || source.startsWith('m') && source !== whole) {
      if (slot) unavailable(uiText(slot.link ? 'listenRun.gone' : 'uiShell.dezeTakeIsNietMeer'));
      else drawStage(); // No automatic contact with a provider unless the run chose it.
      return;
    }
    if (!dock) {
      if (P.loaded()) return; // a different player now owns this device
      stagePreloaded = true;
      openDock({ min:true, pickOnly:true, prepared:true });
    }
    showSources(false);
    void choose(source);
  };
  if (dock) draw();
}

/** One Meespelen clock and one set cursor for Luisteren. The mini player,
 * lock screen and Samen see the same queue as the full player. */
export function listenSet(entries: Shown[], items: P.QItem[]) {
  if (!entries.length || entries.length !== items.length) return;
  closeDock();
  setSource = entries[0];
  openDock({ min:true, pickOnly:true });
  let first = true;
  P.followQueue(items, (index, start) => {
    setSource = entries[index];
    prepareEntry(setSource, items[index], start, first);
    first = false;
  });
}


// Explicit row activation only. Scope the clock to the selected set
// version, without changing the remembered choice on the song sheet.
export function playSetLink(entry: Shown, index: number) {
  if (!app.me || !entry.song || !linkSources(parseSong(entry.body).meta.link)[index]) return;
  closeDock();
  setSource = entry;
  openDock({pickOnly:true});
  showSources(false);
  wantPlay = true;
  void choose('m' + index);
}

export async function playLink(url: string) {
  if (setSource) closeDock();
  const s = shownSource();
  if (s) {
    if (dock) sync(s);
    else { key = s.key; refFor = s.song ?? 0 }
    remember(url.trim()); // the pick is what openDock starts
  }
  if (!dock) openDock(); else expand();
  const i = (song.meta.link || '').split('\n').map(l => l.trim()).filter(l => mediaOf(l)).indexOf(url.trim());
  if (i < 0) return false;
  await choose('m' + i, true);
  return true;
}
export function closeDock() { if (dock) P.closePlayer() }
function unmount() {
  if (!dock) return;
  setSource = null; runSlot = undefined; stagePreloaded = false; runWay = null;
  tempoScope='';bpmSet=false;taps=[];pendingTempo=undefined;
  stageAudio(false);
  rack.remove();
  stopAll(); clearInterval(timer); watch.disconnect(); if (singOpen()) closeSing();
  setDoing('sing', false); setDoing('play', false);
  mappingEpoch++;mappings=[];activeMap=undefined;mappingPath='';mapChange++;
  closeDockTake(); closeDockRef(); wantLoop = null; unmountAlong(); dock = null; cur = -1; wantPlay = false; wantRepeat = null; resumeAt = null; paint(); drawStage();
}
export const dockOpen = () => !!dock;

// ---------- Verder meespelen (W54) ----------
// A band switch is a fresh page and Meespelen stops with it (the band leader's
// choice of 23 Dec for S99). Before the page goes, resume.ts keeps the song,
// section and second under this band's key; back in the band it offers
// *Verder meespelen bij {sectie}*, which opens the song and plays along from there.
let resumeAt: number | null = null;
/** What Meespelen plays now, to keep for Verder meespelen; null when it is closed, on stage or has no song. */
export function alongSpot(): { song: number; title: string; section: string; source: string; t: number } | null {
  const s = dock && !stageOpen() ? shownSource() : null;
  if (!s?.song || mode === 'none') return null;
  const t = Math.max(0, now()), sp = tl[cur] ?? tl.find(x => t >= x.start && t < x.end);
  const link = /^m\d+$/.test(mediaId) ? mediaLinks()[+mediaId.slice(1)]?.clock ?? '' : '';
  return { song: s.song, title: song.title || '', section: sp?.name ?? '', source: mode === 'metro' ? 'metro' : link || mediaId, t };
}
/** Open Meespelen on the song on screen with the kept source and play from t. */
export async function resumeAlong(source: string, t: number) {
  if (dock) closeDock();
  if (source === 'metro' || !source) {
    openDock({ pickOnly: true });
    await choose('metro', true);
    if (!dock) return;
    seek(t);
    void play();
    return;
  }
  resumeAt = t;
  openDock({ source, play: true });
}
/** Meespelen plays (or is about to): a band change to the song waits for the end of it (J11 §5). */
export const alongPlaying = () => !!dock && playingOrPending();

/**
 * "Zoek karaoke op YouTube": a plain link to YouTube's search in a new tab, for
 * signed-in members (AGENTS rule 5: Akkoord fetches nothing). The member pastes
 * the video they pick as the song's link; it then plays embedded in Meespelen.
 */
export const karaokeLink = (title: string, artist: string) => app.me && full() && title.trim()
  ? `<a class="sm lnk kar" href="${esc(karaokeSearch(title, artist))}" target="_blank" rel="noopener noreferrer" data-karaoke data-tip="${uiAttribute('uiShell.zoektEenKaraokeversieOpYouTube')}">${icon('search')} ${uiText('uiShell.zoekKaraokeOpYouTube')}</a>`
  : '';

/** The "Meespelen" button next to the song's links. */
export const playButton = () => `<button class="sm lnk" data-play data-tour="along" data-tip="${esc(tr('tour.alongTip'))}">${icon('listen')}<span class="lbl">${esc(tr('firstchannel.listen'))}</span></button>`;

export function initFollow(h: FollowHooks) {
  alongRepeat({ repeat: () => repeatSection(), slower });
  hooks = h;
  let identity = owner();
  on('me', () => {
    if (owner() !== identity || !full()) {
      identity = owner(); trackRequest++;
      tracks = []; takes = [];
      if (dock) closeDock();
    }
  });
  const recheck = () => {
    if (refFor && (dock || stageOpen())) {void loadTracks(refFor);void refreshMappings()}
  };
  onLiveOpen(recheck);
  window.addEventListener('judgechange', recheck);
  onLive(e => {
    if (mappingPath && e.path===mappingPath)void refreshMappings();
    if (!refFor || e.topic !== 'recordings') return;
    if (e.type === 'job') {
      if(['align','align-vocal'].includes(e.data?.kind)&&e.data.state==='done')void refreshMappings();
      if (e.data?.kind === 'parts' && e.data.state === 'done' &&
        (takes.some(t => t.recording === e.data.recording) || tracks.some(t => t.tracks.some(x => x.id === e.data.recording)))) recheck();
    } else if (/^\/api\/recordings\/(?:refs|judge|archive|takes|\d+(?:\/(?:share|helpers|track|publish|keep))?)$/.test(e.path ?? '')) recheck();
  });
  $('sLinks').addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-play]')) {
    // Only offer the initial link picker on a first visit. A saved take,
    // track or link still goes through openDock's availability checks.
    const s = shownSource();
    const chooseLink = !!$('sourceLinks').querySelector('[data-inapp]') && !(s && picked(s.key, s.song ?? 0));
    openDock({ pickOnly: chooseLink });
    if (chooseLink) showSources(true);
  } });
  // Tapping a section title while playing along: on the sheet it repeats
  // that section from its start (a second tap stops, playback runs on), for
  // practising with the instrument in hand. On stage it only jumps there: a
  // performance never gets stuck in a loop.
  // Paused, or the source still loading: the first tap repeats that section and starts it
  // (the instrument is already in hand, so no separate play first).
  document.addEventListener('click', e => {
    if (!dock || detached()) return;
    const sh = (e.target as HTMLElement).closest('.ak-sh'), b = sh?.closest<HTMLElement>('[data-seq]');
    if (!b || !b.closest('#pages,#stage')) return;
    if (mode === 'none') {
      // Only with a source to start (as Afspelen picks it); with none the header keeps its panel.
      if (!b.closest('#pages') || !(pendingStart || mediaId || wantPlay || preferred() || defaultTake())) return;
      e.stopPropagation(); e.preventDefault();
      wantRepeat = +b.dataset.seq!; void play();
      return;
    }
    const seq=+b.dataset.seq!;
    const index=passes.length?(passes[cur]?.seq===seq?cur:passes.findIndex(x=>x.seq===seq)):seq;
    const sp = tl[index];
    if (!sp) return;
    e.stopPropagation(); e.preventDefault();
    if (b.closest('#stage') || mode !== 'media') seek(sp.start);
    else { const still = !playingOrPending(); repeatSection(index); if (still && repeating() === index) void play() }
  }, true);
  // On stage: a button to open the dock.
  const sb = document.createElement('button');
  sb.id = 'stagePlayAlong'; sb.innerHTML = icon('metro') + uiText('uiShell.meespelen'); sb.setAttribute('aria-label', uiText('uiShell.meespelen'));
  sb.dataset.tip = uiText('uiShell.meespelenOpnameOfMetronoomHet');
  sb.onclick = e => {
    e.stopPropagation();
    if (dock?.classList.contains('np-folded')) expand();
    else if (dock) closeDock();
    else openDock();
  };
  $('stageExtras').append(sb);
  // On stage: the source by name, with play/pause and the time. The dock may be folded away; it keeps playing.
  const ss = document.createElement('span');
  ss.id = 'stageSrc'; ss.className = 'grp'; ss.hidden = true;
  ss.innerHTML = `<button data-ss="play" aria-label="${uiAttribute('context.play')}"></button><button data-ss="name" class="ss-name"><b></b><span class="ss-t"></span></button>${pitchSlot()}`;
  ss.onclick = e => {
    e.stopPropagation();
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ss]');
    if (!b) return;
    if (b.dataset.ss === 'play') {
      if (!dock) { openDock({ min: true, play: true }); return }
      if (mode === 'none' && !wantPlay) { void play(); return }
      P.toggle();
    } else {
      if (!dock) openDock();
      else if (dock.classList.contains('np-folded')) expand(); else collapse();
    }
    drawStage();
  };
  const opts = document.createElement('span');
  opts.id = 'stageAudio'; opts.className = 'grp'; opts.hidden = true;
  opts.setAttribute('role','group'); opts.setAttribute('aria-label',uiText('uiShell.geluidVanDeSpeler'));
  $('stageTransport').append(ss, opts);
}

// Lend the rate, tuning and personal click controls to the compact bar. Keep
// their handlers, provider restrictions and selected values on one node.
function stageAudio(show: boolean) {
  const box = $('stageAudio');
  if (!box || box.hidden === !show) return;
  const rate = $('dkRate'), home = $('dkAB');
  if (!rate || !home) return;
  // Match the other percentages in the compact row. The option's full
  // text is still there when the select returns to the player.
  const normal = rate.querySelector<HTMLOptionElement>('option[value="1"]');
  if (normal) {
    if (show) normal.label = '100%';
    else normal.removeAttribute('label');
  }
  if (show) {
    const pitch = $('dkPrac').querySelector<HTMLElement>('[data-pitch]')!;
    const pulse = $('dkPrac').querySelector<HTMLElement>('[data-audio-click]')!;
    box.append(rate, pitch, pulse);
  } else home.before(...Array.from(box.children));
  box.hidden = !show;
}

let onStage = false, restorePanel = false;
/** The stage's source control: what plays (or would), play/pause and the time. */
function drawStage() {
  const ss = document.getElementById('stageSrc');
  if (!ss) return;
  // Stage owns the compact transport while visible. On returning to the
  // sheet restore the expanded controls only if they were open on entry.
  if (stageOpen() !== onStage) {
    onStage = stageOpen();
    if (onStage) {
      restorePanel = !!dock && !dock.classList.contains('np-folded');
      if (restorePanel) collapse();
    } else if (restorePanel && dock) expand();
  }
  stageAudio(stageOpen() && !!dock?.classList.contains('np-folded') && mode === 'media' && !!media?.synced && !detached());
  const chip = ss.querySelector<HTMLButtonElement>('[data-pitch]')!;
  chip.hidden = !stageOpen() || !dock || !media || detached();
  if (!stageOpen() || !hooks.shown() || (!dock && !sync())) { ss.hidden = true; return }
  const name = mode==='metro' ? `Metronoom · ${bpm} bpm` : sourceName();
  ss.hidden = !name;
  if (!name) return;
  const p = playingOrPending(), live = !!dock && mode !== 'none';
  const pb = ss.querySelector<HTMLElement>('[data-ss=play]')!, nb = ss.querySelector<HTMLElement>('[data-ss=name]')!;
  if (pb.dataset.on !== String(p)) { pb.dataset.on = String(p); pb.innerHTML = icon(p ? 'pause' : 'play'); pb.setAttribute('aria-label', p ? uiText('uiLiedjes.pauze') : `${name} afspelen`) }
  nb.querySelector('b')!.textContent = name;
  nb.querySelector('.ss-t')!.textContent = live ? fmtClock(Math.max(0, now())) : '';
  const shown = !!dock && !dock.classList.contains('np-folded');
  nb.setAttribute('aria-expanded', String(shown));
  nb.dataset.tip = shown ? `${name}${uiText('uiShell.spelerInklappenBlijftSpelen')}` : `${name}: de speler tonen`;
}
/** Called when the stage draws (another song, opened): refresh the source control. */
export const stageSource = () => {
  const s = hooks.shown();
  // Samen may move a screen independently of its musician's local audio.
  // Never claim playback or load a source in response to a remote turn: a
  // follower's stage loads nothing; the leader's turns are its own (E34).
  if (runsStage() && stageOpen() && full()) {
    if (s?.occurrence && s.stage != null && stageOccurrence !== s.occurrence) {
      stageOccurrence = s.occurrence;
      setSource = null;
      if (runSlot) P.followQueue([]);
      prepareEntry(s);
    } else if (!s && stageOccurrence) {
      stageOccurrence = '';
      wantPlay = false; wantRepeat = null;
      stopAll(); sync(null);
      if (dock) draw();
    }
  }
  if (dock && (!detached() || mode==='metro' || !s)) sync(s);
  drawStage();
};

/** Release a paused preload when leaving Podium. An explicitly started
 * player may continue on the setlist, without the temporary stage shift. */
export function leaveStageRun() {
  const entry = stageOccurrence && hooks.shown();
  stageOccurrence = ''; carryReset(); runWay = null;
  if (!runsStage()) return;
  if (stagePreloaded && !playing()) closeDock();
  else if (entry && dock && !$('vSongs').matches('.active.has-song')) {
    setSource = { ...entry, stage:undefined };
  }
  stagePreloaded = false;
}

// ---------- the set's audio with Bladeren (E34) ----------
function carryReset() { carry = false; carryWas = false; carryMedia = null; clearTimeout(carryGrace); carryGrace = 0 }
/** Watch the stage source: playing marks the set's audio as running; its own end hands over to the stage; a pause by hand ends the run. */
function carryTick(t: number) {
  if (!stageOccurrence || !runsStage() || !stageOpen()) { carryWas = false; carryMedia = null; return }
  const on = mode === 'media' && !!media && media.playing();
  if (on) { carry = true; clearTimeout(carryGrace); carryGrace = 0 }
  else if (carryWas && carryMedia === media && media) {
    const d = media.duration() || 0;
    // O29: a Spotify track that ends never turns the stage; the member does.
    if (d > 0 && t >= d - 0.75 && media.kind !== 'spotify') { carryWas = false; carryMedia = null; setTimeout(() => hooks.stageEnded?.()); return }
    if (!busy && !wantPlay) carry = false;
  }
  carryWas = on; carryMedia = media;
}
/** Bladeren asks before it starts the clock of the next song in its set. */
export const stageCarrying = () => carry && runsStage() && stageOpen();
/**
 * The next song starts by Bladeren while the set's audio runs: start its ready
 * source with the chosen count-in. Returns the seconds until the music starts
 * (the sheet's clock starts then), or -1 when nothing starts now. A missing
 * source, or one still loading after a short grace, is said once; the sheet
 * never waits for it.
 */
export function stageCarry(say: (why: 'missing' | 'late') => void): number {
  if (!stageCarrying() || !hooks.shown()) return -1;
  clearTimeout(carryGrace); carryGrace = 0;
  if (playing() || busy) return -1;
  if (carryReady()) { void play(); return countOn && !shownSource()?.segue ? barLen(bpm, meter) : 0 }
  // A manual clock or the click alone plays nothing here; no source at all says so too.
  if (mode === 'metro' || (mode === 'media' && media && !media.synced) || (!pendingStart && !mediaId)) { say('missing'); return -1 }
  // Still loading: it may join within the grace (its count-in, then it leads
  // the sheet); after that it waits for a tap, never starting mid-song.
  const occurrence = stageOccurrence, until = performance.now() + CARRY_GRACE * 1000;
  const poll = () => {
    carryGrace = 0;
    if (occurrence !== stageOccurrence || !carry || playing() || busy) return;
    if (carryReady()) { void play(); return }
    if (performance.now() < until) { carryGrace = window.setTimeout(poll, 100); return }
    say(!pendingStart && !mediaId ? 'missing' : 'late');
  };
  carryGrace = window.setTimeout(poll, 100);
  return -1;
}
/** The prepared source can start at once: chosen, on a real clock, and for a recording its first data loaded. */
function carryReady() {
  if (mode !== 'media' || !media?.synced) return false;
  if (media.kind !== 'audio') return true;
  const el = document.getElementById('plAudio') as HTMLAudioElement | null;
  return !!el && el.readyState >= 2;
}
/** How long a loading source may still join the song it belongs to. */
const CARRY_GRACE = 3;
