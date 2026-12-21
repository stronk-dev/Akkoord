export interface Moment {from:number; to:number}
export interface Part {id:number; at:number}
export function clock(seconds:number){
  const n=Math.max(0,Math.floor(seconds)), pad=(x:number)=>String(x).padStart(2,'0');
  return [Math.floor(n/3600),pad(Math.floor(n/60)%60),pad(n%60)].join(':');
}
export const retryDelay=(failures:number)=>Math.min(15,2**(1+Math.min(3,failures)));
export function clipDefaults(start:number,at:number,moments:Moment[]) {
  // A just-placed mark must not yield an empty clip.
  const mark=moments.filter(m=>m.from===m.to&&m.from>=start&&m.from<at-500).at(-1);
  return {from:mark?.from??Math.max(start,at-120000),to:at};
}
// Map wall time onto the individual recording that was current. No part
// means the still-open live window. The newest part can itself be growing.
export function partAt(parts:Part[],at:number,edge:number){
  if(at>=edge-1 || !parts.length)return;
  return parts.filter(p=>p.at<=at).at(-1)??parts[0];
}
export function mediaPositionURL(raw:string,offset:number,part:boolean,audio:boolean){
  const u=new URL(raw);
  if(offset>0)u.searchParams.set(part?'start':'startunix',String(Math.round(offset)*(part?1:-1)));
  if(audio)u.searchParams.set('video','none');
  return u.href;
}
export function encoderFields(raw:string,mode:string){
  const u=new URL(raw);
  if(mode==='SRT')return {server:raw,key:''};
  // OBS joins server and stream name. Preserve the edge's placement
  // parameters exactly, including a signed query after the stream name.
  const n=u.pathname.lastIndexOf('/');
  return {server:u.protocol+'//'+u.host+u.pathname.slice(0,n),key:u.pathname.slice(n+1)+u.search};
}
export function networkHealth(sent:number,lost:number,kbps:number,audio:boolean){
  return sent+lost>0 && lost/(sent+lost)>.05 || !audio&&kbps<1500;
}

// The selected audience is independent of the currently open workspace.
// Never use that workspace as an implicit destination or audience.
export function liveScope(event:number,choices:Record<string,string>,active:string,destination?:string){
  const home=event===0,bandEvent=!home&&'band' in choices;
  return {home,bandEvent,local:bandEvent&&(destination===undefined||!!destination&&destination===active),
    audiences:(home?['hub','followers','band','public']:['band','aanhang','hub','public']).filter(v=>v in choices)};
}

export function liveBand(allowed:readonly number[],chosen:string){
  const id=Number(chosen);
  return allowed.includes(id)?id:0;
}
