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
export const subjectTitles:Record<string,string> = {
  db:'Database en sleutels', recordings:'Opnames en Partijen', media:'Foto’s', video_original:'Video’s', catalogue:'Catalogus', backups:'Back-ups van de database',
  audio:'Golfvormen en luisterkopieën', renders:'Ingekorte versies, hoofdstukken en takes', parts:'Partijen', video:'Videokopieën',
  align:'Timing en zang uitlijnen', mprep:'Foto’s en video’s klaarmaken', mclean:'Locatie weghalen', probe:'Duur en formaat lezen',
};
// The same subjects inside a sentence.
const subjectWords:Record<string,string> = {
  db:'de database', recordings:'kopieën van opnames', media:'foto’s', video_original:'video’s', catalogue:'de catalogus', backups:'back-ups van de database',
  audio:'golfvormen en luisterkopieën', renders:'ingekorte versies en takes', parts:'Partijen', video:'videokopieën',
  align:'timing', mprep:'foto’s en video’s', mclean:'locatie weghalen', probe:'duur en formaat',
};
// One kind inside a sentence.
const kindWords:Record<string,string> = { peaks:'golfvormen', proxy:'luisterkopieën', rlow:'zuinige luisterkopieën', short:'ingekorte versies', chapter:'hoofdstukken', publish:'takes',
  parts:'Partijen', mstream:'videokopieën', align:'timing', 'align-vocal':'zanguitlijning', mprep:'foto’s en video’s', mclean:'locatie weghalen', probe:'duur en formaat' };
/** A subject ("audio", "recordings") or one kind ("job:peaks") inside a sentence. */
const words = (x:string) => x.startsWith('job:') ? kindWords[x.slice(4)]||x.slice(4) : x.startsWith('class:') ? subjectWords[x.slice(6)]||x.slice(6) : subjectWords[x]||x;

/** An overview row's title: a merged subject, or one kind when its kinds are placed apart. */
export const subjectTitle = (sub:string) => subjectTitles[sub] || rowTitle({subject:sub}, false);

/** A checklist row's title. */
export function rowTitle(r:Pick<OvRow,'subject'>, builtin:boolean) {
  const t:Record<string,string> = {
    'class:db':'Database en sleutels', 'class:recordings':builtin?'Originelen van opnames en Partijen':'Kopie van opnames en Partijen',
    'class:media':builtin?'Foto’s':'Kopie van foto’s', 'class:video':'Video’s', 'class:catalogue':'Catalogus', 'class:backups':'Back-ups van de database',
    'job:peaks':'Golfvormen', 'job:proxy':'Luisterkopieën', 'job:rlow':'Zuinige luisterkopieën', 'job:short':'Ingekorte versies', 'job:chapter':'Hoofdstukken om te downloaden',
    'job:publish':'Takes', 'job:parts':'Partijen', 'job:mstream':'Videokopieën', 'job:align':'Timing schatten', 'job:align-vocal':'Zang uitlijnen',
    'job:mprep':'Foto’s en video’s klaarmaken', 'job:mclean':'Locatie weghalen', 'job:probe':'Duur en formaat lezen',
  };
  return t[r.subject] || r.subject;
}

/** Why a row is fixed or cannot be ticked: one sentence, said once. */
export function whyText(why:string|undefined, subject:string, name:string) {
  switch (why) {
    case 'always': return 'Altijd hier: hier draait Akkoord.';
    case 'originals': return 'Hier, tot een machine met een opslagmap de opnames bewaart: kies dat bij Opnames op de kaart van die machine.';
    case 'media': return 'Hier. Foto’s zonder locatie gaan mee met Opnames op een machine.';
    case 'storage_choice': return subject==='class:media'
      ? 'Staan hier; zonder locatie gaan ze mee met Opnames op de machine.'
      : 'Originelen staan hier.';
    case 'on_machine': return 'Staan alleen op de machine; hier blijft een cache voor afspelen.';
    case 'backups_elsewhere': return 'Niet hier: een back-up op dezelfde schijf helpt niet. Vink Back-ups aan op een machine, of maak ze buiten Akkoord (Server → Back-up).';
    case 'move_below': return 'Verhuizen kies je bij Catalogus op de kaart van de machine.';
    case 'upload': return 'Altijd hier: leest een nieuwe upload, die altijd eerst hier binnenkomt.';
    case 'location': return 'Altijd hier: haalt locatiegegevens uit foto’s en video’s voordat iets deze server verlaat.';
    case 'no_model': return 'Kan niet: geen Partijen-model op deze server. Een machine met een videokaart kan het.';
    case 'no_ffmpeg': return 'Kan niet: geen ffmpeg op deze server.';
    case 'no_folder': return subject==='class:catalogue'
      ? `Kan niet: ${name} heeft geen catalogusmap. Geef die bij het installeren (CATALOGUE=…).`
      : `Kan niet: ${name} heeft geen opslagmap. Geef die bij het installeren (STORE=…).`;
    case 'storage_off': return 'Kan nog niet: opnames op een machine staan op deze server niet aan. Zet AKKOORD_MACHINES_LISTEN in de deploy-instellingen en deploy opnieuw.';
    case 'not_offered': return `${name} biedt dit niet meer aan. Haal het vinkje weg.`;
  }
  return '';
}

/** "45 s", "1 min", "10 min". */
export function delay(s:number) { return s<60?`${s} s`:`${Math.round(s/60)} min` }

/** The short state next to a ticked row. */
export function rowStatus(r:OvRow, builtin:boolean) {
  const st:Record<string,string> = {
    original:'origineel', copy:'kopie', serves:builtin?'zoekt hier':'zoekt', moving:'verhuist naar een machine', building:'wordt gebouwd',
    off:'uit · kies een plek', returning:'wordt teruggehaald', sealed:'versleuteld', elsewhere:'staat op een machine', none:'geen datasets aan', duty_only:'nog niet verhuisd',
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
    case 'does': return c.running ? `${c.running} bezig` : 'doet het';
    case 'reserve': return 'reserve na '+delay(c.delay_s||0);
    case 'can': return 'kan';
    case 'fixed': return c.why==='storage_choice' ? 'hier' : 'altijd hier';
    case 'off': return 'Uit';
  }
  return c.why==='no_model' ? 'geen model' : c.why==='no_folder' ? 'geen map' : c.why==='on_machine' ? 'op de machine' : '';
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
    case 'app_takes_over': return `Deze server neemt ${what} over na ${delay(c.delay_s||0)}`;
    case 'other_machine': return `een andere machine maakt ${what}`;
    case 'waits': return `${what} wachten${c.waiting?` (${c.waiting})`:''}: geen andere machine kan het`;
    case 'copies_wait': return 'kopiëren wacht; afspelen gaat door';
    case 'online': return 'liedjes zoeken gaat via de online diensten';
    case 'backups_wait': return 'er komen geen nieuwe back-ups; Beheer waarschuwt als de laatste te oud wordt';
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
  return [...[...byDelay].map(([d,ws])=>`Deze server neemt ${list(ws)} over na ${delay(d)}`), ...out];
}

/** The page's one sentence: the most urgent problem first, else who does
 *  what and that Deze server does the rest. */
export function summaryText(o:Pick<Overview,'summary'>, now=Date.now()/1000): {level:'ok'|'warn'; text:string} {
  const s = o.summary;
  if (s.only_app) return {level:'ok', text:'Alles draait op deze server.'};
  const problems = s.problems.map(p => {
    const state = p.code==='paused' ? 'is gepauzeerd' : p.code==='expired' ? 'heeft een verlopen certificaat' : 'is niet bereikbaar';
    const since = p.since ? ` sinds ${time(p.since, now)}` : '';
    const cs = merged(p.consequences);
    return `${p.name} ${state}${since}${cs.length?'; '+cs.join('; '):''}.`;
  });
  const waiting = s.waiting.map(w => `${subjectTitle(w.subject)} wachten (${w.waiting}): geen machine kan ze nu maken.`);
  const does = s.does.map(d => {
    const isKeep = (x:string) => ['recordings','catalogue','media','video_original','db','backups'].includes(x) || x.startsWith('class:');
    const keep = d.subjects.filter(isKeep).map(words), make = d.subjects.filter(x => !isKeep(x)).map(words);
    const parts = [keep.length?'bewaart '+list(keep):'', make.length?'maakt '+list(make):''].filter(Boolean);
    return parts.length ? `${d.name} ${parts.join(' en ')}` : `${d.name} doet nog niets`;
  });
  const rest = 'Deze server doet de rest'+(s.reserve.length?' en springt in':'')+'.';
  if (problems.length || waiting.length) return {level:'warn', text:[...problems, ...waiting].join(' ')};
  return {level:'ok', text:'Alles in orde. '+[...does, rest].join('; ')};
}
