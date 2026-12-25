import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { assignedTo } from '../music/workplan.ts';
import { vocal, voiceKind } from './lineuppure.ts';
import { roleIcon } from './roleicon.ts';
// Bezetting. One editor for a song, its arrangements, a set and one night.
// An edit always addresses the scope that was on screen when it started.
import { overlay, api, app, esc, full, load, nav, on, owner, removeStored, store, toast, may, playing } from './core.ts';
import { chipParts, myRows as ownRows } from './ownpartpure.ts';
import { avatar, avatarStack } from './avatar.ts';
import { icon } from './icons.ts';
import { t as tr } from './i18n.ts';
import { practiceLater } from './prepare.ts';
import { onLive } from './live.ts';
import { instSelect, instValue, instStyle, wireInst, showInst, OTHER } from './instpick.ts';
import { entryOf, sectionHeads, setEntry } from '../song/entrycue.ts';

/** The song text the Inzet picker reads and writes (M46). */
type SongText = { body: string; rev: number };
/** The open song page offers to apply a text change through its editor (its undo, save and conflict handling);
 *  it answers false when that song is not open for editing there. */
let entryWriter: (song: number, edit: (body: string) => string) => boolean = () => false;
export const setEntryWriter = (f: typeof entryWriter) => { entryWriter = f };
const headLabel = (h: { name: string; n: number }, heads: { name: string }[]) =>
  heads.filter(x => x.name.toLowerCase() === h.name.toLowerCase()).length > 1 ? tr('entry.nth', { name: h.name, n: String(h.n) }) : h.name;
/** Where a part comes in, from the song text ('' when no Inzet is written). */
export function entryText(body: string | undefined, label: string): string {
  if (!body || !label) return '';
  const heads = sectionHeads(body), i = entryOf(body, label);
  return i < 0 ? '' : tr('entry.at', { section: headLabel(heads[i], heads) });
}
/** Write a part's Inzet into the song text: in the open editor, else as a revision on the server (one retry on a stale base). */
async function writeEntry(song: number, edit: (body: string) => string): Promise<SongText | null | 'same'> {
  if (entryWriter(song, edit)) return 'same';
  for (let i = 0; i < 2; i++) {
    const g = await api<SongText>('GET', `/api/songs/${song}`, undefined, true);
    if (!g.ok) return null;
    const next = edit(g.j.body);
    if (next === g.j.body) return 'same';
    const u = await api<SongText>('PUT', `/api/songs/${song}`, { body: next, base: g.j.rev, label: tr('entry.revision') }, true);
    if (u.ok) return u.j;
    if (u.status !== 409) return null;
  }
  return null;
}

type Source = 'lineup' | 'song' | 'version' | 'set' | 'event';
interface Player { id:number; former_name?:string; offer?:boolean }
interface Person { id:number; name:string; roles?:string[]; tier:string; answer?:string }
export interface SongPart {
  key:string; label:string; instrument:string; cue?:string; own_part?:boolean;
  state:'open'|'skip'|'assigned'; players:Player[]; source?:Source; review?:boolean;
}
export interface Target { song:number; version?:number; set?:number; event?:number }
interface Change { author:number; author_name?:string; at:number; key:string; before?:SongPart; after?:SongPart }
export interface SongRoles extends Target {
  title:string; version_name?:string; base:string; decision_id?:number; scope:Source; parts:SongPart[]; members:Person[]; history?:Change[];
}
interface Edit { key:string; base:string; part:SongPart|null }
const label:Record<Source,string> = uiTable(() => ({lineup:uiText('uiLiedjes.volgensBezetting'),song:uiText('uiLiedjes.voorDitLiedje'),version:uiText('uiLiedjes.alleenDezeVersie'),set:uiText('uiLiedjes.alleenDezeSet'),event:uiText('uiLiedjes.alleenDezeAvond')}));
export const songRolesPath = (t:Target) => {
  const params = new URLSearchParams();
  if (t.version) params.set('version',String(t.version));
  if (t.set) params.set('set',String(t.set));
  if (t.event) params.set('event',String(t.event));
  return '/api/songroles/'+t.song+(params.size?'?'+params:'');
};
const who = (r:SongRoles,id:number) => r.members.find(m=>m.id===id);
const name = (r:SongRoles,id:number) => (who(r,id)?.name || 'Oud-lid') + (id===app.me?.id?` ${uiText('firstcard.me')}`:'');
const myParts = (r:SongRoles) => r.parts.filter(p=>assignedTo(p,app.me?.id??0)).map(p=>pretty(p.label));
const answer = (r:SongRoles,p:Player) => who(r,p.id)?.answer;
const problem = (r:SongRoles,p:SongPart) => {
  if (p.state==='skip'||p.own_part===false) return '';
  const playing=p.players.filter(a=>!a.offer);
  if (!playing.length) return p.review?uiText('uiLiedjes.opnieuwKiezen'):uiText('firstday.open');
  if (r.event && playing.every(a=>answer(r,a)==='niet')) return tr('practiceDate.replace');
  if (r.event && !playing.some(a=>answer(r,a)==='kan')) return tr('practiceDate.uncertain');
  return p.review?uiText('uiLiedjes.opnieuwKiezen'):'';
};
const roleTitle=(r:SongRoles)=>[r.title||tr('firstday.untitled'),r.version_name].filter(Boolean).join(' · ');
const pretty=(s:string)=>s.slice(0,1).toLocaleUpperCase('nl')+s.slice(1);
const roster = (r:SongRoles,p:SongPart) => p.state==='skip'?uiText('uiLiedjes.nietNodig'):p.state==='open'?uiText('firstday.open'):
  p.players.map(a=>[a.former_name||name(r,a.id),a.offer?tr('practiceDate.offer'):tr('practiceDate.confirmed'),
    r.event&&!a.former_name?({niet:uiText('agenda.fxNo'),kan:tr('practiceDate.yes'),misschien:tr('agenda.fxMaybe')}[answer(r,a)??'']??uiText('uiLiedjes.geenAntwoord')):''
  ].filter(Boolean).join(' · ')).join(', ');
const describe = (r:SongRoles,p?:SongPart|null) => p?[p.label,roster(r,p),p.cue].filter(Boolean).join(' · '):uiText('uiLiedjes.geenEigenAfspraak');

// Scoped member photos are already available from the live band roster.
// The same name and availability always appear in text, including offline.
function partPortrait(r:SongRoles,p:SongPart){
  const people=p.players.flatMap(a=>who(r,a.id)??[]);
  const mark=roleIcon(p.instrument||p.label);
  if(!people.length)return `<span class="srFace srEmpty" aria-hidden="true">${mark}</span>`;
  return `<span class="srFace" aria-hidden="true">${people.length===1?avatar(people[0],42):avatarStack(people,33,2)}<i>${mark}</i></span>`;
}
const styles = `
dialog.dlg.songRoles{--ov-width:580px;overflow-wrap:anywhere}
.songRoles .srHead,.srSummary summary,.srSong{display:flex;align-items:center;gap:12px;justify-content:space-between}
.srHead{position:sticky;top:0;z-index:1;background:var(--bg);border-bottom:1px solid var(--line);padding:14px 18px}
.srHead h2{margin-bottom:4px}
.srHead button{flex:none}
.srBody{padding:16px 18px calc(18px + var(--safe-b));display:grid;gap:14px}
.srBody>*,.srSummary,.srSong>span,.srLine>*{min-width:0}
.srDraft{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--panel,var(--bg))}
.songRoles .srBody form{padding:0;align-content:start}
.songRoles .srBody{align-content:start}
.songRoles .srBody form label{display:grid;gap:6px;min-width:0}
.srBody input,.srBody select{width:100%;min-width:0;font-size:16px}
.srBody .srPeople{display:grid;gap:8px}
.srBody .srPeople .srChoice{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center;padding:9px 0;border-top:1px solid var(--line)}
.srChoice>span{display:flex;align-items:center;gap:10px}
.srChoice>span{min-width:0;overflow-wrap:anywhere}
.srChoice select{min-height:42px}
.srBody summary{padding:10px 0;font-weight:600;cursor:pointer}
.srBody .srPeople small,.srSong small{display:block;color:var(--mut);margin-top:3px}
.srActions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.srActions button{white-space:normal;height:auto;min-width:0;overflow-wrap:anywhere}
.srLine{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:8px}
.srLine>div{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:13px;row-gap:2px;align-items:center}
.srLine>div>:not(.srFace){grid-column:2}
.srLine p{margin:0}
.srFace{grid-column:1;grid-row:1/5;position:relative;display:inline-grid;place-items:center;align-self:start;margin:1px 3px 4px 0}
.srFace i{position:absolute;bottom:-5px;right:-6px;background:var(--ink);color:var(--bg);display:grid;place-items:center;border:2px solid var(--bg);border-radius:50%;width:24px;height:24px}
.srFace i .ic{width:15px;height:15px}
.srEmpty{width:42px;height:42px;border-radius:50%;border:1.5px dashed currentColor;color:var(--mut);background:var(--card)}
.srEmpty .ic{width:23px;height:23px}
.srLine:has(.srWarn) .srEmpty{color:var(--accent-text);background:color-mix(in srgb,var(--acc) 8%,var(--bg))}
.srLine .srFact{color:var(--mut);font-size:12px}
.srIntro{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.srIntro a{color:var(--accent-text);min-height:32px;display:inline-flex;align-items:center}
.srRows{display:grid;grid-template-columns:minmax(0,1fr)}
.srRows section{padding:14px 0;display:grid;gap:9px;border-top:1px solid var(--line)}
.srRows section:last-child{border-bottom:1px solid var(--line)}
.srRows section:not(:has(.srExtra button)){gap:0}
.srLine button[data-role=practice]{display:inline-flex;gap:4px;align-items:center;justify-content:center}
.srLine .srBadge{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap}
.srLine .srBadge .srWarn{font-size:12px}
.srLine .srNames{font-size:14px}
.srLine .srNames:empty{display:none}
.srLine [data-role=more]{width:42px;grid-column:3}
.srLine [data-role=more][aria-expanded=true]{background:var(--ink);color:var(--bg)}
.srLine [data-role=practice]{max-width:36vw;white-space:normal;height:auto}
.srBody .srExtra{border-top:1px solid var(--line);padding-top:10px}
.srBody .srExtra:empty{display:none}
.srBody .srExtra button{flex:1 1 auto}
.srBody section{scroll-margin:88px 0 12px}
.srBody section:has([aria-expanded=true]){border-color:var(--accent-text)}
.srBody section:focus{outline:2px solid var(--accent-text);outline-offset:1px}
.srBody .srLine b{font-size:16px}
.srHead>div{min-width:0}
.srHead .small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.srSummary .srSong small{line-height:1.55}
.songRoles .srHead button,.srBody button,.srSummary summary,.srSong{min-height:40px}
.srWarn,.srBody [role=alert]{color:var(--accent-text);font-weight:600}
.srBody details>div{margin-top:10px}
.srDecide{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-radius:12px;padding:3px;gap:4px;background:var(--line)}
.srDecide label{position:relative;text-align:center;padding:11px 3px;cursor:pointer;font-size:14px;font-weight:600}
.srDecide label:has(:checked){background:var(--ink);color:var(--bg);border-radius:9px}
.srDecide input{position:absolute;opacity:0;inset:0;width:100%;margin:0;cursor:pointer}
.srDecide label:focus-within{outline:2px solid var(--accent-text);border-radius:9px}
.srBody .srDue{min-width:0;gap:6px;display:grid;grid-template-columns:minmax(0,1fr)}
.srDue input{min-width:0;max-width:100%;width:100%;font-size:16px}
.srBody .srPending{height:auto;white-space:normal;justify-content:space-between;text-align:left}
.srSummary{margin:8px 0;border-block:1px solid var(--line);padding:4px 0;overflow-wrap:anywhere}
.srSummary summary{cursor:pointer;list-style:none;padding:6px 2px}
.srSummary summary::-webkit-details-marker{display:none}
.srSummary summary b{display:flex;align-items:center;gap:7px;flex:none}
.srSummary summary span{text-align:right;margin-left:auto}
.srSummary[open] summary>.ic{transform:rotate(180deg)}
.srSummary .srSong{width:100%;height:auto;white-space:normal;text-align:left;background:none;border:0;border-top:1px solid var(--line);padding:11px 6px;border-radius:0}
.srSummary .srSong .ic{flex:none}
.srSummary .srSong:is(:focus-visible,:hover){background:var(--bg)}
@media(max-width:700px){.songRoles .srHead button,.srBody button,.srSummary summary,.srSong{min-height:44px}
.srActions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.srActions button{width:100%;height:100%}
.srActions button:only-child,.srActions [data-role=replace]{grid-column:1/-1}
.srBody{padding-inline:14px;gap:12px}.srHead{padding:12px 14px}.srSummary summary{gap:7px}.srLine>div{column-gap:10px}
.srLine{gap:4px}
.srLine [data-role=practice] span{display:none}
.srLine button[data-role=practice]{width:42px}
.srLine button[data-role=take]{max-width:88px;padding:5px}
}
@media (pointer:coarse){.songRoles .srHead button,.srBody button,.srSummary summary,.srSong{min-height:44px}} /* COH-12: the same targets for a finger at any width */
`;
let dialog:HTMLDialogElement|undefined;
let opening=0;
let activeOwner='';
let refreshSummary:(()=>void)|undefined;
let activeSong='', songSeq=0;
let refreshSong:(()=>void)|undefined;
let partsLoad:Promise<void>|undefined;
/** Inserting a tab snapshots the instrument. Wait for the open song's
 * assignment, including any refresh that superseded the first request. */
export async function songPartsReady() {
  const song = activeSong;
  while (activeSong === song) {
    const current = partsLoad;
    await current;
    if (current === partsLoad) return activeSong === song;
  }
  return false;
}
/** The song bar's chip (U56, G25 B9): always "Jij: …", my parts in this song,
 * else the role the band knows for me, else "Jij: kies je partij"; it opens
 * Jouw partij. The same button at both widths. */
function rolesChip(parts:SongPart[]|null){
  const b=document.getElementById('sRoles'), box=document.getElementById('sMineParts');
  if(!b||!box)return;
  const who=playing(parts), known=who.source==='band'&&who.inst?showInst(who.inst.word):'';
  const names=chipParts(ownRows(parts,app.me?.id??0),known);
  const label=`${uiText('uiLiedjes.jij')} `+(names.length?names.join(', '):uiText('own.chipPick'));
  // Part names are the band's words and may end in an ellipsis on a narrow head; kies je partij stays whole.
  b.innerHTML=icon('users')+`<span${names.length?' data-trunc':''}>`+esc(label)+'</span>'+icon('down');
  b.dataset.known=names.length?'1':'';
  box.dataset.chip=label;
  box.dispatchEvent(new Event('chip'));
}
let partsHook:(parts:SongPart[]|null)=>void=()=>{};
/** Set by songs.ts: the open song's parts arrived (null: no song, or none known), so the sheet plays my part (core.ts playing). */
export const onSongParts=(f:typeof partsHook)=>{partsHook=f};
export function showMyParts(target?:Target) {
  const box=document.getElementById('sMineParts')!;
  const id=target && full()?owner()+'/'+songRolesPath(target):'';
  if(activeSong===id)return;
  activeSong=id;
  box.hidden=true;box.textContent='';
  rolesChip(null);
  partsHook(null);
  refreshSong=undefined;
  partsLoad=undefined;
  if(!id||!target)return;
  const loadParts=async()=>{
    const seq=++songSeq;
    const r=await api<SongRoles>('GET',songRolesPath(target),undefined,true);
    if(seq!==songSeq||id!==activeSong||!full()||id!==owner()+'/'+songRolesPath(target))return;
    const parts=r.ok?myParts(r.j):[];
    if(r.ok)partsHook(r.j.parts);
    const active=r.ok?r.j.parts.filter(p=>p.state!=='skip'):[];
    const open=active.filter(p=>p.own_part!==false&&!p.players.some(a=>!a.offer)).length;
    const offers=active.filter(p=>p.players.some(a=>a.offer)).length;
    const review=active.filter(p=>p.review).length;
    box.textContent=[parts.length?`${uiText('uiAgenda.jijSpeelt')} `+parts.join(', '):'',open&&open+' open',
      offers&&offers+' '+tr('practiceDate.offer'),review&&review+` ${uiText('uiLiedjes.opnieuwKiezen2')}`].filter(Boolean).join(' · ');
    box.hidden=!box.textContent;
    rolesChip(r.ok?r.j.parts:null);
  };
  refreshSong=()=>{ partsLoad=loadParts() };
  refreshSong();
}
export function initSongRoles(){
  const style=document.createElement('style'); style.textContent=styles; document.head.append(style); instStyle();
  on('me',()=>{ if (activeSong&&(!full()||!activeSong.startsWith(owner()+'/'))) showMyParts(); if (activeOwner!==owner()||!full()) dialog?.close() });
  on('route',()=>{opening++;dialog?.close()});
  onLive(e=>{ if(e.type==='changed'&&['planner','members','songroles','setlists','agenda'].includes(e.topic??'')) {refreshSummary?.();refreshSong?.()} });
  addEventListener('online',()=>{refreshSummary?.();refreshSong?.()});
}

// Coverage stays compact until a player wants to see individual gaps.
// Event answers describe the player's availability, never a reassignment.
export function roleSummary(box:HTMLElement,set:number,event?:number){
  const key=event?'event='+event:'set='+set;
  let latest=0;
  async function refresh(){
    if(!box.isConnected||!app.me||!full()) return;
    const seq=++latest, identity=owner();
    const result=await api<SongRoles[]>('GET','/api/songroles?'+key);
    if(seq!==latest||identity!==owner()||!full()||!box.isConnected) return;
    if(!result.ok) {
      box.innerHTML=`<p class="small" role="status">${result.status===0?tr('uiLiedjes.bezettingNietBeschikbaarZonderVerbinding'):tr('uiLiedjes.dezeBezettingIsNietMeer')} <button class="sm">${tr('learn.retry')}</button></p>`;
      box.querySelector('button')!.onclick=()=>void refresh();
      return;
    }
    const rows=result.j.filter(r=>!set||r.set===set);
    if(!rows.length){box.replaceChildren();return}
    const open=box.querySelector('details')?.open;
    const gaps=new Map<string,number>();
    const absentMembers=new Set<number>();
    const content=rows.map((r,i)=>{
      const parts=r.parts.filter(p=>p.state!=='skip');
      let alert=false;
      const lines=parts.map(p=>{
        const issue=problem(r,p);
        if(issue) gaps.set(issue,(gaps.get(issue)??0)+1);
        const playing=p.players.filter(a=>!a.offer), offers=p.players.filter(a=>a.offer);
        const absent=playing.filter(a=>answer(r,a)==='niet');
        for(const a of absent)absentMembers.add(a.id);
        if(issue||absent.length)alert=true;
        const names=(people:Player[])=>people.map(a=>name(r,a.id)).join(', ');
        // Attendance never changes the assignment. A volunteer who can
        // come does not fill the seat of a player who cannot.
        const responses=r.event?playing.flatMap(a=>{
          const reply=answer(r,a);
          if(reply==='kan')return [];
          const what=reply==='niet'?tr('agenda.fxNo'):reply==='misschien'?tr('agenda.fxMaybe'):tr('firstday.noReply');
          return [name(r,a.id)+' '+what];
        }):[];
        return [pretty(p.label),playing.length?names(playing)+' · '+tr('practiceDate.confirmed'):'',
          issue,...responses,offers.length?names(offers)+' · '+tr('practiceDate.offer'):''].filter(Boolean).join(' · ');
      });
      const mine=myParts(r);
      const detail=lines.length?lines.map(esc).join('<br>'):esc(r.parts.length?tr('uiLiedjes.geenPartijenNodig'):tr('uiLiedjes.nogGeenPartijen'));
      return `<button class="srSong" data-role-index="${i}"><span>${esc(roleTitle(r))}<small>${mine.length?uiText('uiAgenda.jijSpeelt')+' '+esc(mine.join(', '))+'<br>':''}${detail}</small></span>${icon(alert?'warn':'right')}</button>`;
    }).join('');
    if(absentMembers.size)gaps.set(tr('practiceDate.absent'),absentMembers.size);
    const count=[...gaps].map(([k,n])=>n+' '+k.toLocaleLowerCase(locale())).join(' · ');
    box.innerHTML=`<details class="srSummary" ${open?'open':''}><summary><b>${icon('users')} ${uiText('firstday.standing')}</b><span class="small ${count?'srWarn':''}">${esc(count||uiText('uiLiedjes.wieSpeeltWat'))}</span>${icon('down')}</summary>${content}</details>`;
    box.onclick=e=>{
      const i=(e.target as HTMLElement).closest<HTMLElement>('[data-role-index]')?.dataset.roleIndex;
      if(i!==undefined) void songRoles(rows[+i],rows[+i]);
    };
  }
  refreshSummary=refresh;
  void refresh();
}

export async function songRoles(target:Target, fallback?:SongRoles, proposing=false, action?:{key:string;volunteers:number[]}|{revisit:SongPart}|{join:{key:string;part:SongPart}}){
  const alone=app.me?.band_lids===1; // a band of one (E95): nobody to object, so no proposal
  if(alone)proposing=false;
  if(!app.me||!full())return;
  const assign=action&&'key' in action?action:undefined;
  const revisit=action&&'revisit' in action?action.revisit:undefined;
  const join=action&&'join' in action?action.join:undefined; // Jouw partij (G25 B9): me on a part, by the Bezetting's own form
  const ticket=++opening;
  const me=app.me.id, identity=owner();
  const canEdit=may('beheer'), volunteer=may('bezetting')&&(canEdit||!!(target.event||target.set)); // a coach plays no part (DESIGN §10.2 "Coach")
  const url=songRolesPath(target);
  const draft='akkoord.role.draft.'+app.me.workspace.slug+'.'+identity+'.'+url;
  const same=()=>owner()===identity&&full()&&ticket===opening;
  const result=await api<SongRoles>('GET',url);
  if(!same())return;
  let r=result.j;
  if(!result.ok){
    if(result.status===0&&fallback)r=fallback;
    else if(result.status===0&&!target.set&&!target.event){
      const cache=await api<SongRoles[]>('GET','/api/songroles');
      const row=cache.ok&&cache.j.find(a=>a.song===target.song&&(a.version||0)===(target.version||0));
      if(!row||!same()){toast(uiText('uiLiedjes.dezeBezettingIsNogNiet'));return}
      const members=await api<Person[]>('GET','/api/members');
      if(!members.ok||!same()){toast(uiText('uiLiedjes.deLedenlijstIsNietOffline'));return}
      r={...row,members:members.j.filter(m=>m.tier==='lid'||m.tier==='invaller')};
    }else{
      if([401,403,404].includes(result.status))removeStored(draft);
      toast(uiText('uiLiedjes.dezeBezettingIsNietMeer'));return;
    }
  }
  dialog?.close();
  const d=document.createElement('dialog');
  d.className='dlg songRoles';d.setAttribute('aria-labelledby','srTitle');
  dialog=d;activeOwner=identity;
  document.body.append(d);
  d.onclose=()=>{d.remove();if(dialog===d)dialog=undefined};
  d.innerHTML=`<div class="srHead"><div><h2 id="srTitle">${icon('users')} ${uiText('firstday.standing')}</h2><div class="small">${esc(roleTitle(r))} · ${label[r.scope]}</div></div><button aria-label="${uiAttribute('firstcard.close')}" data-close>${icon('x')}</button></div><div class="srBody ovBody"></div>`;
  const body=d.querySelector<HTMLElement>('.srBody')!;
  d.addEventListener('click',e=>{if((e.target as Element).closest('.srIntro a'))d.close()});
  let pending=load<Edit|null>(draft,null);
  // The song text for Inzet (M46): where each part comes in is read from it, and the picker writes it.
  const textSong=r.version||r.song;
  let text:SongText|null=null;
  const textReady=api<SongText>('GET',`/api/songs/${textSong}`,undefined,true).then(t=>{if(t.ok){text=t.j;if(active()&&!body.querySelector('form'))draw(shownMessage)}return text});
  let shownMessage='';
  let busy=false;
  const active=()=>dialog===d&&d.open&&same();
  function draw(message=''){
    shownMessage=message; // the text arriving later redraws with the same message
    const card=(p:SongPart,i:number)=>{
      const mine=p.players.find(a=>a.id===me);
      const offer=p.players.find(a=>a.offer&&a.id!==me);
      const issue=problem(r,p);
      const canJoin=volunteer&&p.state!=='skip';
      const practice=`<button class="sm" data-role="practice" aria-label="${uiAttribute('uiAgenda.opMijnWerklijst')} ${esc(p.label)}" data-tip="${uiAttribute('songs.workLabel')}">${icon('plus')}<span>${uiText('songs.workLabel')}</span></button>`;
      const take=`<button class="sm${p.state==='open'?' pri':''}" data-role="take">${p.players.length&&!mine?uiText('uiLiedjes.ookMeedoen'):uiText('uiLiedjes.ikDoeDit')}</button>`;
      const primary=mine?practice:canJoin&&p.state==='open'?take:'';
      const secondary=[
        canJoin&&(!mine||mine.offer)&&primary!==take?take:'',
        canJoin&&!mine?`<button class="sm" data-role="offer">${uiText('uiLiedjes.ikKanInvallen')}</button>`:'',
        canEdit&&offer&&!mine?`<button class="sm" data-role="replace">${uiText('uiLiedjes.overnemenVan')} ${esc(name(r,offer.id))}</button>`:'',
        !mine&&p.state!=='skip'?practice:'',
        canEdit?`<button class="sm" data-role="edit">${uiText('set.change')}</button>`:'',
      ].join('');
      return `<section tabindex="-1" data-part="${i}">
        <div class="srLine"><div>${partPortrait(r,p)}
          <span class="srBadge"><b>${esc(pretty(p.label))}</b>${p.own_part==null?'':`<small>${p.own_part?uiText('uiAgenda.zangEigenPartij'):uiText('uiAgenda.backingZingtMee')}</small>`}${issue?`<span class="srWarn">${esc(issue)}</span>`:''}</span>
          ${p.state!=='open'?`<p class="srNames">${esc(roster(r,p))}</p>`:''}
          ${p.source==='lineup'?'':`<span class="srFact">${esc(label[p.source??'song'])}</span>`}
          ${entryText(text?.body,p.label)?`<p class="small">${esc(entryText(text?.body,p.label))}</p>`:p.cue?`<p class="small">${esc(p.cue)}</p>`:''}
        </div>${primary}
        ${secondary?`<button class="sm" data-role="more" aria-controls="srExtra${i}" aria-expanded="false" aria-label="${uiAttribute('uiLiedjes.meerVoor')} ${esc(p.label)}">${icon('dots')}</button>`:''}
        </div><template>${secondary}</template><div id="srExtra${i}" class="srActions srExtra"></div></section>`;
    };
    const recent=r.history?.filter(h=>h.key).map(h=>`<div class="small"><strong>${esc(h.author_name||name(r,h.author))}</strong> · ${esc(new Date(h.at*1000).toLocaleString(locale()))}<br>${esc(describe(r,h.before))} → ${esc(describe(r,h.after))}</div>`).join('');
    const unsaved=pending?`<div class="srDraft"><strong>${uiText('uiLiedjes.nietOpgeslagen')}</strong>
      <p class="small">${uiText('uiLiedjes.nu4')} ${esc(describe(r,r.parts.find(p=>p.key===pending!.key)))}</p><p>${uiText('uiLiedjes.jouwKeuze')} ${esc(describe(r,pending.part))}</p>
      <div class="srActions"><button class="sm" data-role="retry">${pending.base===r.base?uiText('learn.retry'):uiText('uiLiedjes.keuzeBekijken')}</button><button class="sm" data-role="discard">${uiText('uiLiedjes.verwerpen')}</button></div></div>`:'';
    const mine=myParts(r);
    body.innerHTML=`<div class="srIntro">${mine.length?`<strong>${uiText('uiAgenda.jijSpeelt')} `+esc(mine.join(', '))+'</strong>':''}
      <a class="small" href="/ik/profiel#prRoles">${uiText('uiLiedjes.mijnVasteRollen')}</a></div>${message?`<p role="alert">${esc(message)}</p>`:''}${unsaved}
      ${r.version||r.set||r.event?`<div class="srActions"><button class="sm" data-role="song">${uiText('uiLiedjes.voorDitLiedje')}</button>${r.event&&r.set?`<button class="sm" data-role="set">${uiText('uiLiedjes.alleenDezeSet')}</button>`:''}</div>`:''}
      ${r.decision_id?`<button class="srPending" data-role="discussion">${uiText('uiLiedjes.voorstelInOverleg')} ${icon('right')}</button>`:proposing?`<p class="small">${uiText('uiLiedjes.wijzigEenPartijOfVoeg')}</p>`:''}
      ${r.parts.length?'':`<p class="small">${uiText('uiLiedjes.nogGeenPartijenInstrumentenUit')}</p>`}
      <div class="srRows">${r.parts.map(card).join('')}</div>
      ${canEdit?`<button data-role="add">${icon('plus')} ${uiText('uiLiedjes.partijToevoegen')}</button>`:''}
      ${recent?`<details><summary>${uiText('uiLiedjes.geschiedenis')}</summary>${recent}</details>`:''}`;
    if(pending)body.querySelectorAll<HTMLButtonElement>('section button,[data-role=add]').forEach(b=>b.disabled=true);
    if(message)body.scrollTop=0;
  }
  async function save(q:Edit){
    if(!active()||busy)return;
    busy=true;
    const res=await api<SongRoles & {current?:SongRoles}>('PUT',url,q);
    busy=false;
    if(owner()!==identity||!full())return;
    if(res.ok){
      removeStored(draft);
      refreshSummary?.();refreshSong?.();
      if(active()){
        r=res.j;pending=null;draw();
        const key=q.key||r.history?.[0]?.key;
        const i=r.parts.findIndex(p=>p.key===key);
        const focus=body.querySelector<HTMLElement>(i>=0?`[data-part="${i}"]`:'[data-role=add]');
        focus?.focus({preventScroll:true});
        focus?.scrollIntoView({block:'nearest'});
      }
      return;
    }
    if([401,403,404].includes(res.status)){removeStored(draft);d.close();toast(uiText('uiLiedjes.deBezettingIsGewijzigdOf'));return}
    if(res.status===0||res.status===409){
      pending=q;
      const kept=store(draft,q);
      if(res.j?.current)r=res.j.current;
      if(active())draw(res.status===409?uiText('uiLiedjes.iemandHeeftDeBezettingAangepast'):kept?uiText('uiLiedjes.geenVerbindingJeKeuzeStaat'):uiText('uiLiedjes.bewarenMisluktHoudDezePagina'));
    }else if(active()){
      const error=document.createElement('p');error.role='alert';error.textContent=uiText('songRoles.checkPart');body.prepend(error);body.scrollTop=0;
    }
  }
  function edit(initial?:SongPart,key=initial?.key??''){
    const p=initial??{label:'',instrument:'',cue:'',players:[],state:'open'};
    const reset=r.parts.find(a=>a.key===key)?.source===r.scope;
    const later=new Date(Date.now()+48*3600000);
    const local=new Date(+later-later.getTimezoneOffset()*60000).toISOString().slice(0,16);
    body.innerHTML=`<form>
      ${revisit&&initial===revisit?`<p class="small">${uiText('uiLiedjes.controleerDePartijUitHet')}</p>`:''}
      <label class="dlgf">${uiText('learn.part')}<input name="label" maxlength="60" required value="${esc(p.label)}" placeholder="${uiAttribute('uiLiedjes.bijvTweedeStemHoog')}"></label>
      <details class="srExtra"><summary>${tr('lineup.more')}</summary>
      <label class="dlgf">${uiText('firstguide.instrument')}${instSelect({name:'instrument',value:p.instrument,empty:uiText('uiLiedjes.geenInstrument'),label:uiText('firstguide.instrument')})}</label>
      <label class="dlgf">${uiText('uiLiedjes.inzet')} <select name="entry" data-entry disabled><option value="">${esc(tr('entry.loading'))}</option></select>
        <small class="srEntryNote">${esc(tr('entry.note'))}${p.cue?' '+esc(tr('entry.before',{text:p.cue})):''}</small></label>
      </details>
      <div data-voice></div>
      <div class="srPeople">${r.members.map(m=>{
        const player=p.players.find(a=>a.id===m.id);
        const selected=player?player.offer?'offer':'yes':'';
        const options=[['',uiText('uiLiedjes.speeltNiet')],['yes',pretty(tr('practiceDate.confirmed'))],['offer',pretty(tr('practiceDate.offer'))]];
        return `<div class="srChoice">
          <span>${avatar(m,34)}<span id="srPerson${m.id}">${esc(name(r,m.id))}${assign?.key===key&&assign.volunteers.includes(m.id)?`<small>${uiText('uiLiedjes.wilDitSpelen')}</small>`:''}<small>${esc((m.roles??[]).join(' · '))}</small></span></span>
          <select name="player-${m.id}" data-member="${m.id}" aria-labelledby="srPerson${m.id}">
            ${options.map(([value,text])=>`<option value="${value}" ${selected===value?'selected':''}>${text}</option>`).join('')}
          </select></div>`;
      }).join('')}</div>
      <label class="dlgf" data-empty>${uiText('uiLiedjes.geenSpelers')}<select name="empty"><option value="open">${uiText('firstday.open')}</option><option value="skip" ${p.state==='skip'?'selected':''}>${uiText('uiLiedjes.nietNodig')}</option></select></label>
      ${reset?`<button type="button" class="sm" data-role="reset">${uiText('uiLiedjes.dezeWijzigingWeghalen')}</button>`:''}
      ${pending?'':r.decision_id?`<p class="small">${uiText('uiLiedjes.erLooptEenVoorstelAls')}</p>`:alone?`<p class="small" id="srAlone">${uiText('small.decideAlone')}</p>`:`<div class="srDecide" role="radiogroup" aria-label="${uiAttribute('uiLiedjes.hoeWilJeDitAfspreken')}">
        <label><input type="radio" name="mode" value="now" ${!proposing?'checked':''}>${uiText('uiLiedjes.directOpslaan')}</label>
        <label><input type="radio" name="mode" value="later" ${proposing?'checked':''}>${uiText('search.proposeHead')}</label>
      </div>
      <div class="srDue" hidden><label class="dlgf">${uiText('uiLiedjes.bezwaarMogelijkTot')}<input type="datetime-local" name="deadline" value="${local}" disabled required></label>
        <strong data-preview></strong>
        <span class="small">${uiText('uiLiedjes.alleenLedenZienDitZodra')}</span></div>`}
      <div role="alert" hidden></div>
      <div class="dlga"><button type="button" data-role="cancel">${uiText('firstsub.cancel')}</button><button type="submit" class="pri">${uiText('firstday.save')}</button></div>
    </form>`;
    const form=body.querySelector('form')!;
    // Inzet (M46): the song's sections; the chosen one gets "> Label: valt in" in the text.
    const entry=form.querySelector<HTMLSelectElement>('select[data-entry]')!;
    let entryWas=-1;
    void textReady.then(t=>{
      if(!entry.isConnected)return;
      if(!t){entry.innerHTML=`<option value="">${esc(tr('entry.offline'))}</option>`;return}
      const heads=sectionHeads(t.body);
      entryWas=p.label?entryOf(t.body,p.label):-1;
      entry.innerHTML=`<option value="-1">${esc(tr('entry.none'))}</option>`+heads.map((h,i)=>`<option value="${i}" ${i===entryWas?'selected':''}>${esc(headLabel(h,heads))}</option>`).join('');
      entry.disabled=!heads.length||!may('beheer');
      if(!heads.length)entry.innerHTML=`<option value="-1">${esc(tr('entry.noSections'))}</option>`;
    });
    const players=()=>[...form.querySelectorAll<HTMLSelectElement>('select[data-member]')].filter(s=>s.value).map(s=>({id:Number(s.dataset.member),offer:s.value==='offer'}));
    const deadline=form.querySelector<HTMLInputElement>('[name=deadline]');
    const submit=form.querySelector<HTMLButtonElement>('[type=submit]')!;
    const voice=form.querySelector<HTMLElement>('[data-voice]')!;
    const sync=()=>{
      const inst=instValue(form.querySelector<HTMLSelectElement>('select[name=instrument]'));
      if(voice.dataset.instrument!==inst){
        voice.dataset.instrument=inst;
        voice.innerHTML=vocal(inst)?voiceKind(inst===initial?.instrument?initial.own_part:undefined):'';
      }
      form.querySelector<HTMLElement>('[data-empty]')!.hidden=!!players().length;
      if(!deadline)return;
      const later=!!form.querySelector('[name=mode][value=later]:checked');
      form.querySelector<HTMLElement>('.srDue')!.hidden=deadline.disabled=!later;
      submit.textContent=later?uiText('uiLiedjes.voorstelPlaatsen'):uiText('firstday.save');
      if(later){
        const selected=players();
        form.querySelector<HTMLElement>('[data-preview]')!.textContent=selected.length?
          'Voorgesteld · '+selected.map(a=>name(r,a.id)+(a.offer?' (aanbod)':'')).join(', '):
          form.querySelector<HTMLSelectElement>('[name=empty]')!.value==='skip'?uiText('uiLiedjes.dezePartijIsNietNodig'):uiText('uiLiedjes.openPartijJeSteltNog');
      }
    };
    form.onchange=e=>{
      // An instrument picked for a part without a name names it ("Basgitaar").
      const t=e.target as HTMLElement, lab=form.querySelector<HTMLInputElement>('[name=label]')!;
      if(t.matches('select[name=instrument]')&&!lab.value.trim()&&(t as HTMLSelectElement).value&&(t as HTMLSelectElement).value!==OTHER)lab.value=showInst((t as HTMLSelectElement).value);
      sync();
    };
    wireInst(form);sync(); surface.clean();
    form.onsubmit=async e=>{
      e.preventDefault();
      const f=new FormData(form), selected=players();
      if(!active()||busy)return;
      const label=String(f.get('label')).trim(), pick=entry.disabled?entryWas:Number(entry.value||-1);
      // Inzet lives in the text now: once picked, the old free text goes (one source).
      const cue=pick!==entryWas||pick>=0?'':p.cue??'';
      const change:Edit={key,base:r.base,part:{key,own_part:f.has('voiceKind')?f.get('voiceKind')==='own':undefined,label,instrument:instValue(form.querySelector<HTMLSelectElement>('select[name=instrument]')),cue,players:selected,state:selected.length?'assigned':f.get('empty')==='skip'?'skip':'open'}};
      if(!entry.disabled&&(pick!==entryWas||(label!==p.label&&entryWas>=0))){
        const old=p.label, edit=(body:string)=>setEntry(old&&old!==label?setEntry(body,old,-1):body,label,pick);
        const done=await writeEntry(textSong,edit);
        if(!active())return;
        if(!done){const error=form.querySelector<HTMLElement>('[role=alert]')!;error.textContent=tr('entry.failed');error.hidden=false;return}
        // Written through the open editor (it saves on its own): read the Inzet from the text as it is now.
        text=done!=='same'?done:text&&{...text,body:edit(text.body)};
        refreshSong?.();
      }
      if(!deadline||deadline.disabled)return void save(change);
      const error=form.querySelector<HTMLElement>('[role=alert]')!;
      const warn=(text:string)=>{error.textContent=text;error.hidden=false;error.scrollIntoView({block:'nearest'})};
      const due=new Date(deadline.value).getTime();
      if(!(due>Date.now()))return warn(uiText('uiLiedjes.kiesEenTijdstipInDe'));
      const {song,version,set,event}=r;
      busy=submit.disabled=true;
      const res=await api<{id:number;error?:string}>('POST','/api/threads/part',{target:{song,version,set,event},edit:change,deadline:due});
      busy=submit.disabled=false;
      if(!active())return;
      if(!res.ok)return warn(res.status===409?(res.j?.error==='stale'?uiText('uiLiedjes.deBezettingIsGewijzigdOpen'):uiText('uiLiedjes.erLooptAlEenVoorstel')):!res.status?uiText('uiLiedjes.geenVerbindingControleerOverlegVoordat'):uiText('uiLiedjes.voorstelNietGeplaatstControleerDe'));
      d.close();
      nav('/overleg/onderwerpen?onderwerp='+res.j.id);
    };
    const remove=form.querySelector<HTMLButtonElement>('[data-role=reset]');
    if(remove)remove.onclick=()=>void save({key,base:r.base,part:null});
    body.scrollTop=0;
    form.querySelector('input')!.focus({preventScroll:true});
  }
  function collapse(){
    const open=body.querySelector<HTMLButtonElement>('[data-role=more][aria-expanded=true]');
    if(open){
      open.setAttribute('aria-expanded','false');
      open.closest('section')!.querySelector('.srExtra')!.replaceChildren();
    }
    return open;
  }
  body.onclick=e=>{
    const button=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-role]');
    if(!button||busy||!active())return;
    const action=button.dataset.role;
    if(action==='discussion'){d.close();nav('/overleg/onderwerpen?onderwerp='+r.decision_id);return}
    if(action==='song')return void songRoles({song:r.song});
    if(action==='set')return void songRoles({song:r.song,version:r.version,set:r.set});
    if(action==='add')return edit();
    if(action==='cancel')return void surface.dismiss(() => { draw(); d.querySelector<HTMLElement>('#srTitle')?.focus() });
    if(action==='discard'){pending=null;removeStored(draft);return draw()}
    if(action==='retry'&&pending){
      if(pending.base===r.base)return void save(pending);
      if(canEdit&&pending.part&&(!pending.key||r.parts.some(a=>a.key===pending!.key)))return edit(pending.part,pending.key);
      return draw(uiText('uiLiedjes.verwerpJeOudeKeuzeEn'));
    }
    const p=r.parts[Number(button.closest<HTMLElement>('[data-part]')?.dataset.part)];
    if(!p)return;
    if(action==='more'){
      if(collapse()===button)return;
      const section=button.closest('section')!;
      section.querySelector('.srExtra')!.append(section.querySelector('template')!.content.cloneNode(true));
      button.setAttribute('aria-expanded','true');
      section.scrollIntoView({block:'nearest'});
      return;
    }
    if(action==='edit')return edit(p);
    if(action==='practice'){d.close();return void practiceLater(r.song,'',{key:p.key,label:p.label,instrument:p.instrument})}
    if(action==='take'||action==='offer'||action==='replace'){
      const replace=action==='replace'?p.players.find(a=>a.offer)?.id:0;
      const players=[...p.players.filter(a=>a.id!==me&&a.id!==replace),{id:me,offer:action==='offer'}];
      const next:SongPart={...p,players,state:'assigned'};
      if(replace)return edit(next);
      void save({base:r.base,key:p.key,part:next});
    }
  };
  draw();
  const surface = overlay({ kind: 'panel', root: d, head: d.querySelector<HTMLElement>('.srHead')!, busy: () => busy });
  if(revisit&&canEdit&&!pending){
    if(!result.ok)return draw(uiText('songRoles.connectToCheck'));
    if(r.parts.some(part=>part.label.toLowerCase()===revisit.label.toLowerCase()))
      return draw(uiText('uiLiedjes.dezePartijStaatAlIn'));
    if(r.decision_id)return draw(uiText('uiLiedjes.erLooptAlEenNieuw'));
    if(revisit.players.some(player=>!r.members.some(m=>m.id===player.id)))
      return draw(uiText('uiLiedjes.eenVoorgesteldeSpelerIsNiet'));
    return edit(revisit,'');
  }
  if(join&&canEdit&&!pending){
    // The part may have been taken or added since the sheet opened: take the current one.
    const now=join.key?r.parts.find(p=>p.key===join.key):undefined;
    if(join.key&&!now)return draw(uiText('uiLiedjes.controleerDeHuidigeBezettingVoordat'));
    return edit(now?{...now,players:[...now.players.filter(a=>a.id!==me),{id:me}],state:'assigned'}:join.part,join.key);
  }
  if(assign&&canEdit&&!pending){
    const current=r.parts.find(part=>part.key===assign.key);
    if(current?.state==='open'&&result.ok)edit(current);
    else draw(uiText('uiLiedjes.controleerDeHuidigeBezettingVoordat'));
  }
}
