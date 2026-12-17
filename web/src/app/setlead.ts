// Ephemeral cues. The sheet, transpose, layout and notes stay on this device.
import { $, api, app, bp, clientId, esc, full, owner, toast } from './core.ts';
import { onLive, onLiveOpen, liveConnected } from './live.ts';

interface Point { index:number; page:number; section:number }
export interface Lead { set:number; rev:number; seq:number; leader:number; session:number }
export interface Cue extends Point, Lead {}
interface Stage {
  id:number; rev:number; join?:Cue;
  position:()=>Point;
  jump:(p:Point)=>void;
}
type Mode = 'watch' | 'lead' | 'follow' | 'paused';
interface Session extends Stage {
  who:string; url:string; cue?:Cue; mode:Mode; connected:boolean;
  busy:boolean; queued:boolean; stopping?:boolean; last:number; names:Map<number,string>;
}
let active:Session | undefined;
// A tab remembers only the presentation the musician explicitly chose.
// Snapshot positions and song text never go into this bookmark.
const bookmark = 'akkoord.podium.volgen';
interface Choice { who:string; set:number; session:number }
let choice:Choice | null = null;
try { choice = JSON.parse(sessionStorage.getItem(bookmark) || 'null') } catch { /* ephemeral tab */ }
export function selected(l:Lead) {
  return !!choice && choice.who===owner() && choice.set===l.set && choice.session===l.session;
}
export function remember(l?:Lead) {
  choice=l?.session ? {who:owner(), set:l.set, session:l.session} : null;
  try {
    if (choice) sessionStorage.setItem(bookmark, JSON.stringify(choice));
    else sessionStorage.removeItem(bookmark);
  } catch { /* sessionStorage can be disabled */ }
}
export function reconcileChoice(leads:Lead[]) {
  if (choice && !leads.some(selected)) remember();
}
/** The set this screen has open on stage, 0 when none. */
export const stageSet = () => active && current(active) ? active.id : 0;
let timer=0, moved=0;
const current = (s:Session) => active===s && s.who===owner();
function paint(s:Session) {
  if (!current(s)) return;
  const row=$('setLead'), leader=s.cue?.leader;
  const btn=(action:string,text:string)=>`<button type="button" class="sm" data-set-action="${action}">${text}</button>`;
  const name=leader && (s.names.get(leader) || 'Bandlid');
  const html=!s.connected ? '<span>Geen verbinding</span>'
    : s.cue?.rev && s.cue.rev!==s.rev ? '<span>Open de setlijst opnieuw</span>'
    : s.mode==='lead' ? btn('stop','Leiden stoppen')
    : !leader ? btn('lead','Leiden')
    : `<span>${s.mode==='follow'?'Volgt '+esc(name):esc(name)+' leidt'}</span>`
      + (s.mode==='follow'?btn('pause','Pauzeren'):btn('follow',s.mode==='paused'?'Weer volgen':'Volgen'))
      + (s.mode==='paused'?btn('leave','Loslaten'):btn('take','Overnemen'));
  if (row.innerHTML!==html) row.innerHTML=html;
  row.hidden=false;
}
function accept(s:Session,c:Cue,reset=false) {
  if (!current(s) || c.set!==s.id || (!reset && s.cue && c.seq<s.cue.seq)) return;
  const prev=s.cue;
  s.cue=c;
  if (!c.leader || (prev?.leader && c.session!==prev.session) || (c.rev && c.rev!==s.rev)) {
    if (prev && selected(prev)) remember();
    s.mode='watch';
  }
  if (!prev && s.mode==='watch' && c.leader && c.rev===s.rev && selected(c)) s.mode='paused';
  if (s.mode==='follow' && (reset || c.seq!==prev?.seq)) s.jump(c);
  paint(s);
}
async function request(s:Session, action='', reset=false) {
  if (!current(s)) return;
  if (s.busy) {
    if (action==='beat') s.queued=true;
    if (action==='stop') s.stopping=true;
    return;
  }
  s.busy=true;
  const before=s.cue;
  const body=action?{action,base:s.cue?.seq || 0,rev:s.rev,...s.position()}:undefined;
  const r=await api<Cue>(action?'POST':'GET',s.url,body,true);
  s.busy=false;
  if (!current(s)) {
    if (r.ok && (action==='lead'||action==='take'||action==='beat') && owner()===s.who) release(s,r.j);
    return;
  }
  s.connected=liveConnected() && (r.ok || r.status===409);
  if (r.ok || r.status===409) {
    const c=r.j;
    if (r.status===409) {
      s.mode='watch';
      if (action!=='beat') toast('De situatie is veranderd. Kijk wie er leidt.');
    }
    // A newer SSE update may have arrived while fetching the reconnect snapshot.
    accept(s,c,reset && before===s.cue);
    if (r.ok && (action==='lead'||action==='take') && s.cue?.seq===c.seq) {
      remember(); s.mode='lead';
      s.queued=JSON.stringify(s.position())!==JSON.stringify({index:c.index,page:c.page,section:c.section});
    }
    s.last=Date.now();
  }
  paint(s);
  if (s.stopping) {
    s.stopping=s.queued=false;
    if (s.mode==='lead') void request(s,'stop');
  } else if (s.queued) { s.queued=false; if (r.ok && s.mode==='lead') void request(s,'beat') }
}
function release(s:Session,c:Cue) {
  if (owner()!==s.who || c.leader!==app.me?.id) return;
  void fetch(bp(s.url),{method:'POST',keepalive:true,headers:{'Content-Type':'application/json','X-Akkoord':'1','X-Akkoord-Client':clientId,'X-Akkoord-Owner':s.who},
    body:JSON.stringify({action:'stop',base:c.seq,rev:s.rev,index:c.index,page:c.page,section:c.section})}).catch(()=>{});
}
export function stopSetLead() {
  const s=active;
  active=undefined;
  clearInterval(timer); clearTimeout(moved);
  if (s?.mode==='lead' && s.cue) release(s,s.cue);
  $('setLead').hidden=true;
}
export function startSetLead(h:Stage) {
  stopSetLead();
  if (!h.id || !h.rev || !full()) return;
  const s:Session={...h,who:owner(),url:'/api/live/set/'+h.id,mode:'watch',connected:false,busy:false,queued:false,last:0,names:new Map()};
  active=s;
  if (h.join && h.join.set===s.id && h.join.rev===s.rev && h.join.leader) {
    s.mode='follow'; s.connected=liveConnected();
    remember(h.join); accept(s,h.join);
  }
  $('setLead').onclick=e=>{
    const action=(e.target as HTMLElement).closest<HTMLElement>('[data-set-action]')?.dataset.setAction;
    if (!current(s)||!action) return;
    if (action==='leave') { remember(); s.mode='watch' }
    else if (action==='pause') s.mode='paused';
    else if (action==='follow' && s.cue?.leader) {
      remember(s.cue); s.mode='follow'; s.jump(s.cue); void request(s);
    }
    else void request(s,action);
    paint(s);
  };
  void api<{id:number;name:string}[]>('GET','/api/members',undefined,true).then(r=>{
    if (r.ok && current(s)) { s.names=new Map(r.j.map(m=>[m.id,m.name])); paint(s) }
  });
  paint(s); void request(s);
  timer=window.setInterval(()=>{
    if (!current(s)) {stopSetLead();return}
    if (!liveConnected() || !navigator.onLine) {s.connected=false;paint(s);return}
    if (!s.connected || Date.now()-s.last>12000) void request(s,s.mode==='lead'?'beat':'');
  },1500);
}
// Rotation or a layout change can put the same section on a different page.
export function stageReflow() {
  const s=active;
  if (!s || !current(s)) return;
  if (s.mode==='follow' && s.cue) s.jump(s.cue);
  else if (s.mode==='lead') stageMoved(false);
}
export function stageMoved(manual=true) {
  const s=active;
  if (!s || !current(s)) return;
  if (manual && s.mode==='follow') {s.mode='paused';paint(s)}
  if (s.mode!=='lead' || moved) return;
  moved=window.setTimeout(()=>{ moved=0; if (current(s) && s.mode==='lead') void request(s,'beat') },100);
}
onLive(e=>{ if (active && e.type==='stage') accept(active,e.data) });
onLiveOpen(()=>{ if (active) void request(active,'',true) });
addEventListener('pagehide',stopSetLead);
