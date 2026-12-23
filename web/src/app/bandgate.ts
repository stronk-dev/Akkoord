// The read-only band gate (S38; DESIGN §6.4, UX §4ab "Refusals say why").
//
// A band can be read-only: paused or closed by the admin, resting, being
// closed, its plan expired, or moving to another server. The server refuses
// every band change then (server.go), and the read-only bar on every page
// says why (beheer.ts drawPausedBar). This module keeps the app from offering
// what the server would refuse: one predicate for code, and one attribute on
// <html> with one style rule that hides every band create and edit control.
// Hidden, not greyed: the bar is the one explanation (UX: no disabled
// controls, a row that cannot change is a sentence saying why).
//
// What it never hides: reading, playing, printing, export, the person's own
// things (settings, own recordings, own notes, leaving) and the controls the
// server still takes on a read-only band (waking it, undoing Opheffen,
// asking for another plan: tiers.go restGate).
import { app } from './core.ts';

/** Is this tab's band read-only (any reason: admin, plan, rustend, opheffen, shutdown, move)? */
export const bandReadonly = (): boolean => app.me?.band_status?.state === 'readonly';
/** Is this tab's band moving to another server (V10)? Then it takes nothing, not even a message:
 *  it is writable on one server at a time (leader, 23 Dec: otherwise a read-only band keeps talking). */
export const bandMoving = (): boolean => bandReadonly() && app.me?.band_status?.reason === 'move';
/** May this tab's band take a change at all? (Tier rules come on top: may(), full().) */
export const bandWritable = (): boolean => !bandReadonly();

/** Band create and edit controls, by a stable selector. A dynamic control
 *  without a stable id gets the attribute data-write instead. Each entry is
 *  a control whose action is a band change that read-only refuses; see the
 *  inventory in the S38 notes. */
export const WRITE_CONTROLS: readonly string[] = [
  '[data-write]',
  // Liedjes: a new song, the editor of a band song, drawing, the learn list, history and versions, tags, samples, roles.
  '#sAdd', '#sLearnOf', '#pInk', '#stageInk', '#sList [data-smp]',
  '#vSongs[data-src=band] :is(#pEdit,#sApply,#tryApply,#edTools,#mineNote [data-m=apply],#mineNote [data-m=band])',
  '#histNote :is([data-h=restore],[data-h=apply])',
  // Samen (a band session) and its share from the song: the server refuses POST /api/live/sessions on a read-only band.
  '#samenGroup', '.ctx [data-a=samenShare]',
  // Gespeeld: logging and correcting when a song was played.
  // S47: the list's merge hint, Bronnen aanvullen, the empty list's Plakken; the Gespeeld form's entries elsewhere.
  '.dupehint', '.bs-bar', '[data-empty=import]',
  '[data-st=mark]', '[data-st=edit]', '.rrActions', '.rnLog :is([data-a=asset],[data-a=played])', '.afreview [data-practice]', '[data-check-carry]', '.snLoose [data-link-night]',
  '#pfAdd', '[data-played] :is([data-a=adopt],[data-a=rm],[data-a=up],[data-a=dn],[data-a=del],[data-a=addplan],[data-a=reset])',
  ':is([data-va=back],[data-va=band],[data-va=del],[data-va=fork],[data-va=merge],[data-va=old],[data-va=rename],[data-va=split],[data-vn=band],[data-vn=merge],[data-vn=nodupe])',
  '[data-fa=manage]', '#tagForm', '#tagMgrForm', '[data-ta=rename]', '[data-ta=delete]', '#tagRenameForm',
  '.songRoles :is([data-role=practice],[data-role=retry],[data-role=add],[data-role=edit],[data-role=replace],[data-role=take],[data-role=offer],[data-role=set],[data-role=reset],.srDecide)',
  // Setlijsten: a new set, adding, moving, notes per row, played, delete, Aan afspraak koppelen (S52).
  '#lNew', '#lAdd', '#lAddRes', '#vSets :is([data-a=brk],.lfill,.lsugg [data-add],[data-a=played],[data-a=del],[data-a=sources],[data-a=theirs],[data-a=mine],[data-a=linkgig])',
  '#lItems :is([data-a=mvup],[data-a=mvdn],[data-a=join],[data-a=rm],[data-a=note],[data-a=ver],[data-a=capo],[data-a=dn],[data-a=up],[data-a=tempo],[data-a=medname],[data-a=medup],[data-a=target])',
  // Agenda and planner: planning, line-up, confirming, the weekly answer, answering for someone, reminders, the calendar link.
  '.plweekly [data-weekly]', '[data-restore-weekly]', '.plday [data-for]', '[data-viaok]', ':is(#vPlan,#inspB) [data-a=range]',
  '#plHead :is([data-a=confirmAll],[data-a=confirmMonth])', '#plConfirm [data-confirm-ev]', '.plkom .plkconf',
  '.plday :is([data-a=plan],[data-a=edit],[data-a=del],[data-a=state],[data-a=lineup],[data-a=takeover],[data-a=findsub],[data-a=invitedate],[data-a=brief])',
  '.pldecide [data-a=state]', ':is(#vPlan,.plday) [data-remind]', '#plLegend [data-a=feed]', '#agWrap :is([data-still],[data-still-all],[data-confirm])',
  '[data-a=announce]:not(.cvannb)', '.mshot',
  // Datum prikken (G18): Delen in the planner head starts a round; a round card's Invullen, Kiezen, its share and ⋯ change or reopen it.
  '#plHead [data-a=prik]', '.prikcard .acts',
  // The list beside the month (G24): of my own answer buttons only the pressed one stays (as a display,
  // below), no "your answer is still missing"; a face fills in or reminds, so it takes no tap (below).
  '#plList .plans [data-ans]:not(.on)', '#plList .plask2',
  // The day panel: Hele dag, the weekly answer, the fill-in hint, more days, adding or editing the night's recording;
  // of my answer per part only the chosen one stays (no segment at all while I have none).
  '#inspB .plday :is(.plallday,.plweekly,.plforhint,.plrangeday)', '#plRecs :is(.rday.add,[data-wedit])',
  '#inspB .plday .seg.plmine :is([data-ans]:not(.on),[data-ans=""])', '#inspB .plday .seg.plmine:not(:has([data-ans].on:not([data-ans=""])))',
  // Opnames: a new take or upload, releasing, sharing and managing a take, the archive.
  '#rNew', '#vBand [data-release-start]', '#rForm', '#rResume', '.rl-arch[data-sa=arch]',
  '#rMain :is([data-a=publish],[data-a=unpublish],[data-a=del],[data-a=keep],[data-a=share],[data-a=unshare],[data-a=xshare],[data-a=lshare],[data-a=ltrack],[data-a=ref],[data-a=fav],[data-a=helpers],[data-a=ladder],[data-a=mark],[data-a=edit],[data-a=bppub],[data-a=bpdel],[data-a=jobretry],[data-a=srcdel],[data-a=export],[data-lad])',
  // S47, Opnames from every page: the song's take marks and reference, timing, judging's switch, the ladder,
  // the library's rows (rename, link, propose, edit, unarchive, work list), Partijen, continuing a recording.
  '.sr-t [data-rr]', '.sr-timing', '[data-jswitch]', '[data-judge-night]', '[data-release-take]', '#rMain .rladder',
  '#rMain :is([data-a=practiceTake],[data-a=assignTake])', '.rl-sh [data-sa=work]', '[data-sa=unarch]', '#vRec [data-sa=edit]', '[data-wedit]',
  '[data-lrename]', '[data-lsong]', '[data-lprop]', '[data-parts-request]', '[data-parts-retry]', '[data-a=reccontinue]',
  // S47, videos, photos and the album: adding, sharing, moving, linking, deleting, the album's page picks; the band's releases.
  '.vadd', '[data-video-action=link]', '.vactions :is([data-video-action=share],[data-video-action=song],[data-video-action=move])', '[data-archive-action]',
  '[data-m=add]', '.mchip-add', '[data-m=retry]', '[data-m=lbretry]', '.maanh', '[data-m=share]', '[data-m=traydel]', '[data-m=nudge]',
  '.mlb :is([data-m=lbshare],[data-m=lbmove],[data-m=lbsong],[data-m=lbcover],[data-m=lbdel])', '[data-pubm]:not([data-pubm=why])',
  '[data-band-release]', '#uitgaven .acts', '[data-withdraw-release]',
  // Overleg: new channels, attachments, channel settings, topics and votes, the band's posts. Talking stays (MOVE_CONTROLS).
  '#tNew', '#tNewSpace', '#vTalk a[href^="/overleg/nieuw"]', '#tMute', '.cvf :is([data-a=attpic],[data-a=attfile],[data-a=voice])',
  '#vTalk :is([data-a=chmore],[data-a=thing],[data-a=newspace],[data-a=srename],[data-a=connect],[data-a=decide])',
  '[data-vote] [data-v]:not([data-switch] *)', '#vTalk [data-new]', '#inspB [data-new]', '#inspB .tk :is([data-a=apply],[data-a=pclose],[data-a=tdel],[data-a=rename],[data-a=remind])', '.tkquick',
  // S47: starting a topic or a one-on-one, Alles gelezen, a space's invite, leave, block, items and the directory, votes,
  // a song thread's promote and restore, arrangement decisions, a vraag card's delete; the pleinen's join, topics, follow, moderation.
  '.tkinlinks', '#tToBands', '#vTalk :is([data-a=invite],[data-a=leave],[data-a=block],[data-a=unblock],[data-a=contact])', '#tContact',
  '#tItems :is([data-a=discuss],[data-a=unshare],[data-a=takecopy])', '#tItems label:has([data-a=copyable])', '#tProfile', '[data-volg]',
  '.tkvotes', '#inspB .tkconv :is([data-a=promote],[data-a=doprom])', '#inspB [data-restore]', '[data-topic]', '[data-decision]:not([data-decision=home])', '[data-vraag-del]',
  '[data-pa=join]', '#plNew', '#plStart', '#plProposeBox', '#plFollow', '#plActs [data-pa]:not([data-pa=log],[data-pa=withdraw],[data-pa=handover])',
  '#knCompose', '#knReplies', '#knPost :is([data-a=edit],[data-a=delete])', '#knReplyList :is([data-a=hide],[data-a=unhide])',
  // Oefenen, Repetitie, Kladblok: the own work list, the rehearsal agenda, the night's pad.
  '#prAdd', '#prLearnShare', '#prReady [data-tickready]', '#prAddColl', '[data-addchange]', '#prBar :is(#prBarAdd,[data-bdone])',
  // S47, sets and Vandaag: proposing a change, the lesson link; asks to answer, Bijgewerkt; Samen from a page head.
  '#vSets [data-a=proposal]', '#vSets [data-a=lesbrief]', '#jdTodo .bkreq button', '[data-catchup]', '.objsamen', '#vPrac :is([data-move],[data-del],[data-note])',
  '#rAdd', '#rAddRes', '#rTopicF', '.rwrap :is(form.rnote,.rnedit,.rctl,[data-a=done],[data-a=now],[data-a=configure],[data-a=up],[data-a=down],[data-a=del],[data-a=work],[data-a=assign],[data-a=suggest],[data-a=order],[data-a=from-set],[data-a=next],[data-a=stop],[data-a=reconcile],[data-a=carry],[data-a=takeback],[data-a=promote],[data-a=doprom],[data-a=nedit],[data-a=ndel])',
  '.padF', '.padActs', '.padEdit',
  // Grepen (S47): a new collectie, a new song from one, sharing with the band; a collectie the server keeps
  // (the band's or your own) takes no change, one kept only on this device does. Using a collectie's grips in songs.
  '#gNew', '#gSeed', '#gOwn :is(#gMine,#gUp)', '#gColl[data-sync] :is(#gName,#gUndo,#gDel,#gCards .cd .row)', // the picker above already names the collectie
  '#inspB :is([data-rk=use],[data-rk=undo],.rkseed)', '#rkMake',
  // Band: the band page editor, the invite link, approvals, members' tiers and the band's settings.
  '#bEdit', '#bpLinks', '#bpKitForm', '.bpedit', '.bplinkadd', '.bpvis [data-show]',
  ':is([data-bp=edit],[data-bp=logo],[data-bp=photo],[data-bp=rmlogo],[data-bp=rmphoto],[data-bp=takelogo],[data-bp=takephoto],[data-bp=tbands],[data-bp=tpub],[data-bp=tdel],[data-bp=tpick],[data-bp=audience],[data-bp=pubok],[data-bp=pubno],[data-bp=pickno])',
  '#vBand :is([data-b=inv],[data-tapprove],[data-treject],[data-allow],[data-deny],[data-revoke],[data-refuse])',
  '#inspB :is([data-tier-seg],[data-rm],[data-until-of],[data-until-clear])',
  // S47: a member's quiet notice actions, the line-up editor, memoriam, the learn list, the band's agreements, a departure, my name on the band page.
  '#inspB .mquietacts', '#bLineup :is([data-lineup-band],[data-ln-edit])', '[data-mem-ok]', '[data-mem-no]', '[data-learn-rm]', '#learnMake',
  '[data-agvote]', '#agEdit', '#depPanel', '#bpMine',
  // S47: inviting and managing crew seats (POST /api/crew/seats).
  '.crewActions:has([data-seat-action=invite])', '[data-seat-action]:not([data-seat-action=copy])',
];

/** Controls that also show a state (my answer, the song's status, a set's
 *  name): they stay visible as a display but take no tap. A month cell is
 *  not one: its tap only opens the day (G23). */
export const INERT_CONTROLS: readonly string[] = [
  '#sState', '#sList .stw', '#plList .plans [data-ans]', '#plList [data-face]', '.plday .plmine [data-ans]', '.plday [data-all]', '.plday .plold [data-ans]', '.plautome [data-ans]',
  '.plkom [data-ans]', '.cvrsvp [data-rsvp]', '#vPrac [data-done]',
  // S47: a take's favourite count and judging tally, what I bring along, the band's settings, Kom je? on Vandaag.
  '.sr-t [data-rf]', '[data-judge-key]', '#prBrings .ndBring input', 'label:has(>input[name=secondLid])', 'label:has(>input[name=bandKind])', '#bNameIn',
  '.trow[data-rsvp]:not([data-switch]) [data-r]',
];

/** Talking (leader's decision, 23 Dec, S47): a read-only band keeps writing, reacting, editing and deleting its
 *  own messages, replying to a band post, commenting on a recording, marking as read and Melden (server.go
 *  talkGate). Only a band that moves takes none of it: these hide then. */
export const MOVE_CONTROLS: readonly string[] = [
  '.cvf', '#tkInboxAdd', '.cvbar :is([data-react],[data-a=reactpick],[data-a=reply])', '.cvrs [data-react]', '.cvr.add',
  '#knReplyForm', '#knReplyList [data-a=rdel]', '[data-report]', '#vTalk [data-a=allread]',
  '#rCms :is([data-a=cmnew],[data-a=cmgeneral],.rcf,[data-a=cmreply],[data-a=cmedit],[data-a=cmdel])', '#rMain [data-a=cmnew]',
];

/** Controls that hold a place in a grid (the set row's handle): invisible, the columns stay. */
export const KEEP_PLACE: readonly string[] = ['#lItems [data-a=grab]'];

/** Is this control one the gate hides now? For menus that stand in for a
 *  page's own controls (a CSS-hidden control is still in the DOM). */
export const gated = (el: Element): boolean => bandReadonly() && WRITE_CONTROLS.some(x => el.matches(x));

let styled = false;
function style() {
  if (styled) return; styled = true;
  const s = document.createElement('style');
  s.id = 'bandGateCss';
  s.textContent = WRITE_CONTROLS.map(x => `html[data-band-ro] ${x}{display:none!important}`).join('\n') + '\n'
    + INERT_CONTROLS.map(x => `html[data-band-ro] ${x}{pointer-events:none;cursor:default}`).join('\n') + '\n'
    + KEEP_PLACE.map(x => `html[data-band-ro] ${x}{visibility:hidden}`).join('\n') + '\n'
    + MOVE_CONTROLS.map(x => `html[data-band-move] ${x}{display:none!important}`).join('\n')
    + '\nhtml[data-band-ro] #lItems>li{-webkit-user-drag:none}' // a set row does not drag
    // In the header Samen also holds the right-hand group in place (margin-left:auto): keep it, empty.
    + '\nhtml[data-band-ro] body>.top #samenGroup{display:inline-flex!important;visibility:hidden;width:0;min-width:0;margin-right:0;overflow:hidden}';
  document.head.append(s);
}

/** Does this control (or its row) take no tap now? Hidden or display-only on a read-only band. */
const stopped = (el: Element) => bandReadonly() && (WRITE_CONTROLS.some(x => el.closest(x)) || INERT_CONTROLS.some(x => el.closest(x))
  || bandMoving() && MOVE_CONTROLS.some(x => el.closest(x)));

let guarded = false;
/** One backstop (S47): CSS takes the pointer, not the keyboard (Enter, Space) or a menu
 *  that clicks the control for you (context.ts). A click on a gated or display-only
 *  control is stopped before any handler sees it. */
function guard() {
  if (guarded) return; guarded = true;
  document.addEventListener('click', e => {
    const t = e.target instanceof Element ? e.target : null;
    if (t && document.documentElement.hasAttribute('data-band-ro') && stopped(t)) { e.preventDefault(); e.stopImmediatePropagation() }
  }, true);
}

/** Follow /api/me: called whenever the band's state may have changed (with the bar). */
export function gateBand() {
  style(); guard();
  document.documentElement.toggleAttribute('data-band-ro', bandReadonly());
  document.documentElement.toggleAttribute('data-band-move', bandMoving());
}
