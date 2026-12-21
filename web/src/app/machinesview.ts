import { t as uiText, uiTable } from './i18n.ts';
// Beheer → Machines in words (UX §4ac): the summary line, the overview
// cells and the checklist rows, worded from the fixed codes of
// GET /api/admin/machines/overview. Pure, so the sentences are tested.

import type { VideoReport } from './adminvideo.ts';

export interface OvRow { subject:string; group:'keep'|'make'; held:boolean; can:boolean; fixed?:boolean; with?:string; why?:string; reserve_s?:number; fallback_s?:number; rev?:number;
  status?:string; mode?:'none'|'copy'|'only'|'returning'; bands?:number; left?:number; cleanup?:number; running?:number; counts?:{queued:number;leased:number;failed:number}; p50_ms?:number; p50_hour_ms?:number }
export interface OvFolder { class:string; disk_free:number; total?:number; ok:boolean; reason?:string }
export interface OvConsequence { subject:string; code:'app_takes_over'|'other_machine'|'waits'|'copies_wait'|'online'|'backups_wait'; delay_s?:number; waiting?:number }
export interface OvMachine { status_account?:number; id:string; name:string; builtin:boolean; state:'active'|'revoked'; status:'connected'|'unreachable'|'expiring'|'expired'|'revoked';
  connected:boolean; version:string; seen:number; created:number; created_by:string; cert_not_after:number; allow_from:string; rev:number; revoked?:number; paused?:number;
  duties:string[]; folders?:{class:string;space:string;state:string;empty:boolean;budget_mib:number;rev:number}[]; offers:any; health:{folders:OvFolder[]; cpus?:number; ffmpeg:boolean}; rows:OvRow[]; consequences?:OvConsequence[] }
export interface OvCell { mark:'does'|'reserve'|'can'|'fixed'|'off'|'no'; delay_s?:number; running?:number; why?:string }
export interface OvSubject { subject:string; group:'keep'|'make'; waiting?:number; cells:Record<string,OvCell> }
export interface OvSummary { only_app:boolean; problems:{machine:string;name:string;code:'unreachable'|'expired'|'paused';since?:number;consequences:OvConsequence[]}[];
  waiting:OvSubject[]; does:{machine:string;name:string;subjects:string[]}[]; reserve:string[] }
export interface Overview { video?:VideoReport; listener:'on'|'off'|'failed'; listen:string[]; storage:boolean; storage_encrypted?:boolean; storage_session?:string; summary:OvSummary; machines:OvMachine[]; subjects:OvSubject[];
  attention:{code:string;subject:string;n:number}[] }

/** Overview rows (merged kinds), as titles. */
export const subjectTitles:Record<string,string> = uiTable(() => ({
  db:uiText('uiBeheer.databaseEnSleutels'), recordings:uiText('uiBeheer.opnamesEnSporen'), media:'Foto’s', video_original:'Video’s', catalogue:'Catalogus', backups:uiText('uiBeheer.backUpsVanDeDatabase'),
  audio:'Golfvormen en luisterkopieën', renders:'Ingekorte versies, hoofdstukken en takes', parts:uiText('uiBeheer.sporen'), video:'Videokopieën',
  align:uiText('uiBeheer.timingEnZangUitlijnen'), mprep:uiText('uiBeheer.fotoSEnVideoS2'), mclean:uiText('uiBeheer.locatieWeghalen'), probe:uiText('uiBeheer.duurEnFormaatLezen'),
}));
// The same subjects inside a sentence.
const subjectWords:Record<string,string> = uiTable(() => ({
  db:'de database', recordings:uiText('uiBeheer.kopieenVanOpnames'), media:'foto’s', video_original:'video’s', catalogue:'de catalogus', backups:uiText('uiBeheer.backUpsVanDeDatabase').toLowerCase(),
  audio:'golfvormen en luisterkopieën', renders:'ingekorte versies en takes', parts:uiText('uiBeheer.sporen'), video:'videokopieën',
  align:'timing', mprep:'foto’s en video’s', mclean:'locatie weghalen', probe:'duur en formaat',
}));
// One kind inside a sentence.
const kindWords:Record<string,string> = uiTable(() => ({ peaks:'golfvormen', proxy:'luisterkopieën', rlow:'zuinige luisterkopieën', short:'ingekorte versies', chapter:'hoofdstukken', publish:'takes',
  parts:uiText('uiBeheer.sporen'), mstream:'videokopieën', align:'timing', 'align-vocal':'zanguitlijning', mprep:'foto’s en video’s', mclean:'locatie weghalen', probe:'duur en formaat' }));
/** A subject ("audio", "recordings") or one kind ("job:peaks") inside a sentence. */
const words = (x:string) => x.startsWith('job:') ? kindWords[x.slice(4)]||x.slice(4) : x.startsWith('class:') ? subjectWords[x.slice(6)]||x.slice(6) : subjectWords[x]||x;

/** An overview row's title: a merged subject, or one kind when its kinds are placed apart. */
export const subjectTitle = (sub:string) => subjectTitles[sub] || rowTitle({subject:sub}, false);

/** A checklist row's title. */
export function rowTitle(r:Pick<OvRow,'subject'>, builtin:boolean) {
  const t:Record<string,string> = {
    'class:db':uiText('uiBeheer.databaseEnSleutels'), 'class:recordings':builtin?uiText('uiBeheer.originelenVanOpnamesEnSporen'):uiText('uiBeheer.kopieVanOpnamesEnSporen'),
    'class:media':builtin?'Foto’s':uiText('uiBeheer.kopieVanFotoS'), 'class:video':'Video’s', 'class:catalogue':'Catalogus', 'class:backups':uiText('uiBeheer.backUpsVanDeDatabase'),
    'job:peaks':'Golfvormen', 'job:proxy':'Luisterkopieën', 'job:rlow':uiText('uiBeheer.zuinigeLuisterkopieen'), 'job:short':uiText('uiBeheer.ingekorteVersies'), 'job:chapter':uiText('uiBeheer.hoofdstukkenOmTeDownloaden'),
    'job:publish':uiText('landing.hTakes'), 'job:parts':uiText('uiBeheer.sporen'), 'job:mstream':'Videokopieën', 'job:align':uiText('uiBeheer.timingSchatten'), 'job:align-vocal':uiText('uiBeheer.zangUitlijnen'),
    'job:mprep':'Foto’s en video’s klaarmaken', 'job:mclean':'Locatie weghalen', 'job:probe':'Duur en formaat lezen',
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
    case 'move_below': return uiText('uiBeheer.verhuizenKiesJeBijCatalogus');
    case 'upload': return uiText('uiBeheer.altijdHierLeestEenNieuwe');
    case 'location': return uiText('uiBeheer.altijdHierHaaltLocatiegegevensUit');
    case 'no_model': return uiText('uiBeheer.kanNietGeenSporenModel');
    case 'no_ffmpeg': return uiText('uiBeheer.kanNietGeenFfmpegOp');
    case 'no_folder': return subject==='class:catalogue'
      ? `${uiText('uiBeheer.kanNiet')} ${name} heeft geen catalogusmap. Geef die bij het installeren (CATALOGUE=…).`
      : `${uiText('uiBeheer.kanNiet')} ${name} heeft geen opslagmap. Geef die bij het installeren (STORE=…).`;
    case 'storage_off': return uiText('uiBeheer.kanNogNietOpnamesOp');
    case 'not_offered': return `${name} ${uiText('uiBeheer.biedtDitNietMeerAan')}`;
  }
  return '';
}

/** "45 s", "1 min", "10 min". */
export function delay(s:number) { return s<60?`${s} s`:`${Math.round(s/60)} min` }

/** The short state next to a ticked row. */
export function rowStatus(r:OvRow, builtin:boolean) {
  const st:Record<string,string> = {
    original:'origineel', copy:'kopie', serves:builtin?uiText('uiBeheer.zoektHier'):'zoekt', moving:uiText('uiBeheer.verhuistNaarEenMachine'), building:uiText('uiBeheer.wordtGebouwd'),
    off:uiText('uiBeheer.uitKiesEenPlek'), returning:uiText('uiBeheer.wordtTeruggehaald'), sealed:'versleuteld', elsewhere:uiText('uiBeheer.staatOpEenMachine'), none:uiText('uiBeheer.geenDatasetsAan2'), duty_only:uiText('uiBeheer.nogNietVerhuisd'),
  };
  const out:string[] = [];
  if (r.status && st[r.status]) out.push(st[r.status]);
  if (r.group==='make' && r.held && r.reserve_s) out.push('reserve na '+delay(r.reserve_s));
  if (r.running) out.push(`${r.running} bezig`);
  return out.join(' · ');
}

/** An overview cell: a mark and a few words. */
export function cellText(c:OvCell) {
  switch (c.mark) {
    case 'does': return c.running ? `${c.running} bezig` : uiText('uiBeheer.doetHet');
    case 'reserve': return 'reserve na '+delay(c.delay_s||0);
    case 'can': return 'kan';
    case 'fixed': return c.why==='storage_choice' ? 'hier' : uiText('uiBeheer.altijdHier');
    case 'off': return uiText('firstday.off');
  }
  return c.why==='no_model' ? uiText('uiBeheer.geenModel') : c.why==='no_folder' ? uiText('uiBeheer.geenMap') : c.why==='on_machine' ? 'op de machine' : '';
}

const time = (t:number, now:number) => {
  const d = new Date(t*1000), today = new Date(now*1000).toDateString()===d.toDateString();
  return d.toLocaleString('nl-NL', today ? {hour:'2-digit',minute:'2-digit'} : {day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
};
const list = (xs:string[]) => xs.length<2 ? xs.join('') : xs.slice(0,-1).join(', ')+' en '+xs[xs.length-1];

/** One consequence of a paused or unreachable machine, in words. */
export function consequenceText(c:OvConsequence) {
  const what = words(c.subject);
  switch (c.code) {
    case 'app_takes_over': return `${uiText('uiBeheer.dezeServerNeemt')} ${what} ${uiText('uiBeheer.overNa')} ${delay(c.delay_s||0)}`;
    case 'other_machine': return `${uiText('uiBeheer.eenAndereMachineMaakt')} ${what}`;
    case 'waits': return `${what} wachten${c.waiting?` (${c.waiting})`:''}${uiText('uiBeheer.geenAndereMachineKanHet')}`;
    case 'copies_wait': return uiText('uiBeheer.kopierenWachtAfspelenGaatDoor');
    case 'online': return uiText('uiBeheer.liedjesZoekenGaatViaDe');
    case 'backups_wait': return uiText('uiBeheer.erKomenGeenNieuweBack');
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
export function summaryText(o:Pick<Overview,'summary'>, now=Date.now()/1000): {level:'ok'|'warn'; text:string} {
  const s = o.summary;
  if (s.only_app) return {level:'ok', text:uiText('uiBeheer.allesDraaitOpDezeServer')};
  const problems = s.problems.map(p => {
    const state = p.code==='paused' ? 'is gepauzeerd' : p.code==='expired' ? uiText('uiBeheer.heeftEenVerlopenCertificaat') : uiText('uiBeheer.isNietBereikbaar');
    const since = p.since ? ` sinds ${time(p.since, now)}` : '';
    const cs = merged(p.consequences);
    return `${p.name} ${state}${since}${cs.length?'; '+cs.join('; '):''}.`;
  });
  const waiting = s.waiting.map(w => `${subjectTitle(w.subject)} wachten (${w.waiting}${uiText('uiBeheer.geenMachineKanZeNu')}`);
  const does = s.does.map(d => {
    const isKeep = (x:string) => ['recordings','catalogue','media','video_original','db','backups'].includes(x) || x.startsWith('class:');
    const keep = d.subjects.filter(isKeep).map(words), make = d.subjects.filter(x => !isKeep(x)).map(words);
    const parts = [keep.length?'bewaart '+list(keep):'', make.length?'maakt '+list(make):''].filter(Boolean);
    return parts.length ? `${d.name} ${parts.join(' en ')}` : `${d.name} ${uiText('uiBeheer.doetNogNiets')}`;
  });
  const rest = uiText('uiBeheer.dezeServerDoetDeRest')+(s.reserve.length?' en springt in':'')+'.';
  if (problems.length || waiting.length) return {level:'warn', text:[...problems, ...waiting].join(' ')};
  return {level:'ok', text:`${uiText('uiBeheer.allesInOrde2')} `+[...does, rest].join('; ')};
}
