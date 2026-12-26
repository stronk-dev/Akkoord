import { locale, t as uiText, uiTable } from './i18n.ts';
// Beheer → Machines in words (UX §4ac): the summary line, the overview
// cells and the checklist rows, worded from the fixed codes of
// GET /api/admin/machines/overview. Pure, so the sentences are tested.

import type { VideoReport } from './adminvideo.ts';

export interface OvRow { subject:string; group:'keep'|'make'; held:boolean; can:boolean; fixed?:boolean; with?:string; why?:string; reserve_s?:number; fallback_s?:number; rev?:number;
  status?:string; mode?:'none'|'copy'|'only'|'returning'; bands?:number; left?:number; cleanup?:number; running?:number; counts?:{queued:number;leased:number;failed:number}; p50_ms?:number; p50_hour_ms?:number }
export interface OvFolder { class:string; disk_free:number; total?:number; ok:boolean; reason?:string }
export interface OvConsequence { subject:string; code:'app_takes_over'|'other_machine'|'waits'|'copies_wait'|'online'|'backups_wait'|'backups_others'; delay_s?:number; waiting?:number }
export interface OvMachine { status_account?:number; id:string; name:string; builtin:boolean; state:'active'|'revoked'; status:'connected'|'unreachable'|'expiring'|'expired'|'revoked';
  connected:boolean; version:string; seen:number; created:number; created_by:string; cert_not_after:number; allow_from:string; rev:number; revoked?:number; paused?:number;
  duties:string[]; folders?:{class:string;space:string;state:string;empty:boolean;budget_mib:number;rev:number}[]; offers:any; health:{folders:OvFolder[]; cpus?:number; ffmpeg:boolean}; rows:OvRow[]; consequences?:OvConsequence[] }
export interface OvCell { mark:'does'|'reserve'|'can'|'fixed'|'off'|'no'; delay_s?:number; running?:number; why?:string }
export interface OvSubject { subject:string; group:'keep'|'make'; waiting?:number; cells:Record<string,OvCell> }
export interface OvSummary { only_app:boolean; problems:{machine:string;name:string;code:'unreachable'|'expired'|'paused';since?:number;consequences:OvConsequence[]}[];
  waiting:OvSubject[]; does:{machine:string;name:string;subjects:string[]}[]; reserve:string[] }
/** The address for machines (machineadvertise.go): what codes carry instead of the listener's own. */
export interface Advertise { addrs:string[]; fixed:boolean; container:boolean }
export interface Overview { video?:VideoReport; listener:'on'|'off'|'failed'; listen:string[]; bound?:string[]; advertise?:Advertise; storage:boolean; storage_encrypted?:boolean; storage_session?:string; summary:OvSummary; machines:OvMachine[]; subjects:OvSubject[];
  attention:{code:string;subject:string;n:number}[]; image_parts?:string;
  /** After the listener moved (a restore onto another host): the code and the machines still dialling the old address. */
  repoint?:{code:string;from:string[];at:number;waiting:{id:string;name:string;seen:number}[]} }

/** Overview rows (merged kinds), as titles. */
export const subjectTitles:Record<string,string> = uiTable(() => ({
  db:uiText('uiBeheer.databaseEnSleutels'), recordings:uiText('uiBeheer.opnamesEnPartijen'), media:uiText('journeyAdmin.workerPhotos'), video_original:uiText('journeyAdmin.workerVideos'), catalogue:uiText('journeyAdmin.workerCat'), backups:uiText('uiBeheer.backUpsDuty'),
  audio:uiText('journeyAdmin.workerAudio'), renders:uiText('journeyAdmin.workerRenders'), parts:uiText('uiBeheer.partijen'), video:uiText('journeyAdmin.workerVideo'),
  align:uiText('uiBeheer.timingEnZangUitlijnen'), mprep:uiText('uiBeheer.fotoSEnVideoS2'), mclean:uiText('uiBeheer.locatieWeghalen'), probe:uiText('uiBeheer.duurEnFormaatLezen'),
}));
// The same subjects inside a sentence.
const subjectWords:Record<string,string> = uiTable(() => ({
  db:uiText('journeyAdmin.workerDatabase'), recordings:uiText('uiBeheer.kopieenVanOpnames'), media:uiText('journeyAdmin.workerPics'), video_original:uiText('journeyAdmin.workerVids'), catalogue:uiText('journeyAdmin.workerCatalogue'), backups:uiText('uiBeheer.backUpsDuty').toLowerCase(),
  audio:uiText('journeyAdmin.workerAudios'), renders:uiText('journeyAdmin.workerTakes'), parts:uiText('uiBeheer.partijen'), video:uiText('journeyAdmin.workerCopies'),
  align:'timing', mprep:uiText('journeyAdmin.workerMedia'), mclean:uiText('journeyAdmin.workerRemove'), probe:uiText('journeyAdmin.workerDuration'),
}));
// One kind inside a sentence.
const kindWords:Record<string,string> = uiTable(() => ({ peaks:uiText('journeyAdmin.workerWaves'), proxy:uiText('journeyAdmin.workerListening'), rlow:uiText('journeyAdmin.workerLow'), short:uiText('journeyAdmin.workerShort'), chapter:uiText('journeyAdmin.workerChapters'), publish:'takes',
  parts:uiText('uiBeheer.partijen'), mstream:uiText('journeyAdmin.workerCopies'), align:'timing', 'align-vocal':uiText('journeyAdmin.workerAlign'), mprep:uiText('journeyAdmin.workerMedia'), mclean:uiText('journeyAdmin.workerRemove'), probe:uiText('journeyAdmin.workerDuration') }));
/** A subject ("audio", "recordings") or one kind ("job:peaks") inside a sentence. */
const words = (x:string) => x.startsWith('job:') ? kindWords[x.slice(4)]||x.slice(4) : x.startsWith('class:') ? subjectWords[x.slice(6)]||x.slice(6) : subjectWords[x]||x;

/** An overview row's title: a merged subject, or one kind when its kinds are placed apart. */
export const subjectTitle = (sub:string) => subjectTitles[sub] || rowTitle({subject:sub}, false);

/** A checklist row's title. */
export function rowTitle(r:Pick<OvRow,'subject'>, builtin:boolean) {
  const t:Record<string,string> = {
    'class:db':uiText('uiBeheer.databaseEnSleutels'), 'class:recordings':builtin?uiText('uiBeheer.originelenVanOpnamesEnPartijen'):uiText('uiBeheer.kopieVanOpnamesEnPartijen'),
    'class:media':builtin?uiText('journeyAdmin.workerPhotos'):uiText('uiBeheer.kopieVanFotoS'), 'class:video':uiText('journeyAdmin.workerVideos'), 'class:catalogue':uiText('journeyAdmin.workerCat'), 'class:backups':uiText('uiBeheer.backUpsDuty'),
    'job:peaks':uiText('journeyAdmin.workerWaveTitle'), 'job:proxy':uiText('journeyAdmin.workerListenTitle'), 'job:rlow':uiText('uiBeheer.zuinigeLuisterkopieen'), 'job:short':uiText('uiBeheer.ingekorteVersies'), 'job:chapter':uiText('uiBeheer.hoofdstukkenOmTeDownloaden'),
    'job:publish':uiText('landing.hTakes'), 'job:parts':uiText('uiBeheer.partijen'), 'job:mstream':uiText('journeyAdmin.workerVideo'), 'job:align':uiText('uiBeheer.timingSchatten'), 'job:align-vocal':uiText('uiBeheer.zangUitlijnen'),
    'job:mprep':uiText('journeyAdmin.workerPrep'), 'job:mclean':uiText('uiBeheer.locatieWeghalen'), 'job:probe':uiText('uiBeheer.duurEnFormaatLezen'),
  };
  return t[r.subject] || r.subject;
}

/** Why a row is fixed or cannot be ticked: one sentence, said once. */
export function whyText(why:string|undefined, subject:string, name:string) {
  switch (why) {
    case 'always': return uiText('uiBeheer.altijdHierHierDraaitAkkoord');
    case 'originals': return uiText('uiBeheer.hierTotEenMachineMet');
    case 'media': return uiText('uiBeheer.hierFotoSZonderLocatie');
    case 'storage_choice': return subject==='class:media'
      ? uiText('uiBeheer.staanHierZonderLocatieGaan')
      : uiText('uiBeheer.originelenStaanHier');
    case 'on_machine': return uiText('uiBeheer.staanAlleenOpDeMachine');
    case 'backups_elsewhere': return uiText('uiBeheer.nietHierEenBackUp');
    case 'backups_here': return uiText('uiBeheer.backupsHere');
    case 'move_below': return uiText('uiBeheer.verhuizenKiesJeBijCatalogus');
    case 'upload': return uiText('uiBeheer.altijdHierLeestEenNieuwe');
    case 'location': return uiText('uiBeheer.altijdHierHaaltLocatiegegevensUit');
    case 'no_model': return uiText('uiBeheer.kanNietGeenPartijenModel');
    case 'no_ffmpeg': return uiText('uiBeheer.kanNietGeenFfmpegOp');
    case 'no_folder': return subject==='class:catalogue'
      ? `${uiText('uiBeheer.kanNiet')} ${uiText('journeyAdmin.workerNoCat',{name})}`
      : `${uiText('uiBeheer.kanNiet')} ${uiText('journeyAdmin.workerNoStore',{name})}`;
    case 'storage_off': return uiText('uiBeheer.kanNogNietOpnamesOp');
    case 'not_offered': return `${name} ${uiText('uiBeheer.biedtDitNietMeerAan')}`;
  }
  return '';
}

/** "45 s", "1 min", "10 min". */
/** The storage classes a machine's folder offers; an offer without them (an
 *  older or odd machine) holds nothing rather than breaking Beheer. */
export function poolClasses(p:{classes?:string[]|null}|null|undefined):string[] { return Array.isArray(p?.classes)?p!.classes!:[] }
/** Whether any offered folder holds this storage class. */
export function poolHolds(pools:{classes?:string[]|null}[]|null|undefined, kind:string) { return (pools||[]).some(p=>poolClasses(p).includes(kind)) }

export function delay(s:number) { return s<60?`${s} s`:`${Math.round(s/60)} min` }

/** The short state next to a ticked row. */
export function rowStatus(r:OvRow, builtin:boolean) {
  const st:Record<string,string> = {
    original:uiText('journeyAdmin.workerOrig'), copy:uiText('journeyAdmin.workerCopy'), serves:builtin?uiText('uiBeheer.zoektHier'):uiText('journeyAdmin.workerSearch'), moving:uiText('uiBeheer.verhuistNaarEenMachine'), building:uiText('uiBeheer.wordtGebouwd'),
    off:uiText('uiBeheer.uitKiesEenPlek'), returning:uiText('uiBeheer.wordtTeruggehaald'), sealed:uiText('journeyAdmin.workerSealed'), elsewhere:uiText('uiBeheer.staatOpEenMachine'), none:uiText('uiBeheer.geenDatasetsAan2'), duty_only:uiText('uiBeheer.nogNietVerhuisd'),
  };
  const out:string[] = [];
  if (r.status && st[r.status]) out.push(st[r.status]);
  if (r.group==='make' && r.held && r.reserve_s) out.push(uiText('journeyAdmin.workerReserve')+' '+delay(r.reserve_s));
  if (r.running) out.push(uiText('journeyAdmin.workerBusy',{n:r.running}));
  return out.join(' · ');
}

/** An overview cell: a mark and a few words. */
export function cellText(c:OvCell) {
  switch (c.mark) {
    case 'does': return c.running ? uiText('journeyAdmin.workerBusy',{n:c.running}) : uiText('uiBeheer.doetHet');
    case 'reserve': return uiText('journeyAdmin.workerReserve')+' '+delay(c.delay_s||0);
    case 'can': return uiText('journeyAdmin.workerCan');
    case 'fixed': return c.why==='storage_choice' ? uiText('journeyAdmin.workerHere') : uiText('uiBeheer.altijdHier');
    case 'off': return uiText('firstday.off');
  }
  return c.why==='no_model' ? uiText('uiBeheer.geenModel') : c.why==='no_folder' ? uiText('uiBeheer.geenMap') : c.why==='on_machine' ? uiText('journeyAdmin.workerThere') : '';
}

const time = (t:number, now:number) => {
  const d = new Date(t*1000), today = new Date(now*1000).toDateString()===d.toDateString();
  return d.toLocaleString(locale(), today ? {hour:'2-digit',minute:'2-digit'} : {day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
};
const list = (xs:string[]) => new Intl.ListFormat(locale(), {type:'conjunction'}).format(xs);

/** One consequence of a paused or unreachable machine, in words. */
export function consequenceText(c:OvConsequence) {
  const what = words(c.subject);
  switch (c.code) {
    case 'app_takes_over': return `${uiText('uiBeheer.dezeServerNeemt')} ${what} ${uiText('uiBeheer.overNa')} ${delay(c.delay_s||0)}`;
    case 'other_machine': return `${uiText('uiBeheer.eenAndereMachineMaakt')} ${what}`;
    case 'waits': return `${what} ${uiText('journeyAdmin.workerWait')}${c.waiting?` (${c.waiting})`:''}${uiText('uiBeheer.geenAndereMachineKanHet')}`;
    case 'copies_wait': return uiText('uiBeheer.kopierenWachtAfspelenGaatDoor');
    case 'online': return uiText('uiBeheer.liedjesZoekenGaatViaDe');
    case 'backups_wait': return uiText('uiBeheer.erKomenGeenNieuweBack');
    case 'backups_others': return uiText('uiBeheer.backupsOthers');
  }
  return '';
}

// Consequences that say the same once: kinds taken over by Deze server
// after one delay are merged.
function merged(cs:OvConsequence[]) {
  const out:string[] = [], byDelay = new Map<number,string[]>();
  for (const c of cs) {
    if (c.code==='app_takes_over') {
      const w = words(c.subject);
      const l = byDelay.get(c.delay_s||0) || [];
      if (!l.includes(w)) l.push(w);
      byDelay.set(c.delay_s||0, l);
    } else {
      const t = consequenceText(c);
      if (!out.includes(t)) out.push(t);
    }
  }
  return [...[...byDelay].map(([d,ws])=>`${uiText('uiBeheer.dezeServerNeemt')} ${list(ws)} ${uiText('uiBeheer.overNa')} ${delay(d)}`), ...out];
}

/** The page's one sentence: the most urgent problem first, else who does
 *  what and that Deze server does the rest. */
export function summaryText(o:Pick<Overview,'summary'>&Partial<Pick<Overview,'repoint'>>, now=Date.now()/1000): {level:'ok'|'warn'; text:string} {
  const s = o.summary;
  // After a restore elsewhere, machines that have not reached the new
  // listener do nothing yet: that comes first.
  const moved = o.repoint?.waiting.map(w => w.name) || [];
  if (moved.length) return {level:'warn', text:uiText('repoint.summary').replace('{names}', list(moved))};
  if (s.only_app) return {level:'ok', text:uiText('uiBeheer.allesDraaitOpDezeServer')};
  const problems = s.problems.map(p => {
    const state = p.code==='paused' ? uiText('journeyAdmin.workerPaused') : p.code==='expired' ? uiText('uiBeheer.heeftEenVerlopenCertificaat') : uiText('uiBeheer.isNietBereikbaar');
    const since = p.since ? ` ${uiText('journeyAdmin.workerSince')} ${time(p.since, now)}` : '';
    const cs = merged(p.consequences);
    return `${p.name} ${state}${since}${cs.length?'; '+cs.join('; '):''}.`;
  });
  const waiting = s.waiting.map(w => `${subjectTitle(w.subject)} ${uiText('journeyAdmin.workerWait')} (${w.waiting}${uiText('uiBeheer.geenMachineKanZeNu')}`);
  const does = s.does.map(d => {
    const isKeep = (x:string) => ['recordings','catalogue','media','video_original','db','backups'].includes(x) || x.startsWith('class:');
    const keep = d.subjects.filter(isKeep).map(words), make = d.subjects.filter(x => !isKeep(x)).map(words);
    const parts = [keep.length?uiText('journeyAdmin.workerStore')+' '+list(keep):'', make.length?uiText('journeyAdmin.workerProcess')+' '+list(make):''].filter(Boolean);
    return parts.length ? `${d.name} ${list(parts)}` : `${d.name} ${uiText('uiBeheer.doetNogNiets')}`;
  });
  const rest = uiText('uiBeheer.dezeServerDoetDeRest')+(s.reserve.length?' '+uiText('journeyAdmin.workerStandby'):'')+'.';
  if (problems.length || waiting.length) return {level:'warn', text:[...problems, ...waiting].join(' ')};
  return {level:'ok', text:`${uiText('uiBeheer.allesInOrde2')} `+[...does, rest].join('; ')};
}
