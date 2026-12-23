import { t as uiText, uiTable } from './i18n.ts';
import { t as labelText } from './i18n.ts';

// Only reconstruct read routes from these fields. Never forward a URL,
// a fragment, a free-text filter or a query that performs an action.
const pages: Record<string,string> = uiTable(() => ({
  sessies:uiText('agenda.past'), vandaag:uiText('agenda.today'), liedjes:uiText('rail.liedjes'), setlijsten:uiText('rail.setlijsten'), oefenen:uiText('rail.oefenen'), opnames:uiText('rail.opnames'),
  band:uiText('rail.band'), 'band/statistiek':uiText('bandset.stats'), get 'band/podium'(){return labelText('bandtab.podium')}, get 'band/podiumplan'(){return labelText('bandtab.podium')},
  'band/leden':uiText('bandtab.leden'), 'band/bandpagina':uiText('bandtab.bandpagina'), 'band/leerlijst':uiText('bandset.learn'), get 'band/afspraken'(){return labelText('bandset.rules')},
  'band/kroniek':uiText('bandset.history'), 'band/pot':'Bandpot',
  scene:uiText('rail.scene'), 'scene/prikbord':uiText('landing.ss2H'), 'scene/muzikanten':uiText('venue.people'), 'scene/bands':uiText('firstguide.bands'),
  over:uiText('landing.footAbout'), get afspraken(){return labelText('invite.age16Terms')}, nieuw:uiText('uiAgenda.watIsErNieuw'),
}));
// Keep the historical cue on the wire so an older screen can follow.
const sessionPart = (s?:string|null) => s==='afronden' ? 'gespeeld' : s && ['agenda','plan','notities','kosten','gespeeld','opnames'].includes(s) ? s : undefined;
const details:Record<string,string> = uiTable(() => ({ planner:uiText('firstday.planner'), repetitie:uiText('uiOpnames.repetitie'), song:uiText('uiLiedjes.liedje'),
  set:uiText('agenda.setlist'), slot:uiText('agenda.setlist'), grepen:uiText('rail.grepen'), recording:uiText('firstcard.recording'), night:uiText('uiOpnames.sessie2'),
  album:uiText('uiAgenda.album'), post:uiText('landing.ss2H'), card:uiText('rail.band'), gig:uiText('rail.scene') }));
export interface Destination {
  view:string; id?:number; version?:number; month?:string; day?:string; night?:string; offset?:number;
  podium?:boolean; rev?:number; index?:number; page?:number; section?:number;
  part?:string; panel?:'actions'|'sources'; library?:'open'|'closed';
  scroll?:number; side?:number; panelScroll?:number;
  /** Podium in Samen: the current chunk and the shared chunk breaks (song/chunks.ts encode). */
  chunk?:number; chunks?:string;
  /** Podium in Samen: entries of the set skipped for tonight (E90, S43), "2,5". */
  skip?:string;
}
export const describe = (d?:Destination) => (d?.view==='slot'||(d?.view==='set'&&d.rev)) ? `${uiText('uiAgenda.set2')} `+((d.index??0)+1) : d?.podium ? uiText('songs.stage') : d ? pages[d.view] || details[d.view] : uiText('object.missing');
export function destination(path:string, search:string): Destination | undefined {
  const view=path.replace(/^\/|\/$/g,'');
  const q=new URLSearchParams(search), part=sessionPart(q.get('deel'));
  const number=(key:string)=>{const n=Number(q.get(key));return Number.isSafeInteger(n)&&n>0?n:undefined};
  // Editors, input prompts, personal lookups and invite consumers stay local.
  if (['nieuw','microfoon','bewerken','bronnen','uitlijnen','meespelen','inval','delen','beoordelen','oefen','zoek','q'].some(k=>q.has(k))) return;
  if (view==='opnames' && q.has('dag')) return;
  // Agenda → Geweest travels as the old 'sessies' view (the Sessies page moved there, K27), so older clients follow.
  if (view==='agenda/geweest' || (view==='opnames' && q.get('tab')==='momenten')) return {view:'sessies'};
  // Band → Geld (I09) travels as the old 'band/pot' view, so older clients follow.
  if (view==='band/geld') return {view:'band/pot'};
  if (Object.hasOwn(pages,view)) return {view};
  let m;
  if ((m=/^planner(?:\/(\d{4}-\d{2}))?$/.exec(view))) return {view:'planner',month:m[1],id:number('event')};
  if (view==='grepen') return {view,id:number('collectie')};
  if ((m=/^opnames\/(sessie|album)\/(n\d{4}-\d{2}-\d{2}_[a-z]*_\d+)$/.exec(view))) {
    if (m[1]==='album') return {view:'album',night:m[2]};
    const event=Number(m[2].split('_')[2]);
    if (event && part) return {view:'repetitie',id:event,part};
    if (!number('rec')) return {view:'night',night:m[2],part};
    return recording(number('rec')!, q);
  }
  // The date page (K47) travels as the old 'repetitie' view, so older clients follow; Erna as its agenda part.
  if ((m=/^afspraak\/([1-9]\d*)$/.exec(view))) return {view:'repetitie',id:+m[1],part:q.get('fase')==='erna'?'agenda':undefined};
  if (!(m=/^(liedjes|songs|setlijsten|repetitie|opnames|scene|scene\/bands|scene\/prikbord)\/([1-9]\d*)$/.exec(view))) return;
  const id=+m[2];
  switch(m[1]){
    case 'liedjes': case 'songs':return {view:'song',id,version:number('versie')};
    case 'opnames':return recording(id,q);
    case 'setlijsten':return {view:'set',id};
    case 'repetitie':return {view:'repetitie',id,part};
    case 'scene':return {view:'gig',id};
    case 'scene/bands':return {view:'card',id};
    case 'scene/prikbord':return {view:'post',id};
  }
}
function recording(id:number,q:URLSearchParams):Destination{
  const t=Number(q.get('t'));
  return {view:'recording',id,offset:Number.isFinite(t)&&t>0?t:undefined};
}
export function readPath(d:Destination): string|undefined {
  const {view,id,month,day,version,night,offset}=d;
  if (view==='sessies') return '/agenda/geweest';
  if (view==='band/podium') return '/band/podiumplan';
  if (Object.hasOwn(pages,view)) return '/'+view;
  const part=sessionPart(d.part);
  const section=part?'?deel='+(part==='gespeeld'?'afronden':part):'';
  switch(view){
    case 'planner':return '/planner'+(month?'/'+month:'')+(id?'?event='+id:day?'?dag='+day:'');
    // An evening opens its date page (K27): its plan by the date, the parts after it on Erna.
    case 'repetitie':return '/afspraak/'+id+(part==='gespeeld'?'?fase=erna#afronden':part&&part!=='plan'?'?fase=erna':'');
    case 'grepen':return '/grepen'+(id?'?collectie='+id:'');
    case 'set':return '/setlijsten/'+id;
    case 'song':return '/liedjes/'+id+(version?'?versie='+version:'');
    case 'recording':return '/opnames/'+id+(offset?'?t='+offset:'');
    case 'night':return '/opnames/sessie/'+night+section;
    case 'album':return '/opnames/album/'+night;
    case 'post':return '/scene/prikbord/'+id;
    case 'gig':return '/scene/'+id;
    case 'card':return '/scene/bands/'+id;
  }
}
