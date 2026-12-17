// Candidate matching is deliberately conservative. A title alone does not
// identify a performance, and durations on compilations can be misleading.
import { mediaOf } from './media.ts';
import { parseSong } from './parse.ts';
export interface Hit {
  title:string; artist:string; source:string; album?:string; year?:number; duration?:number;
  isrc?:string; deezer?:number; spotify?:string; youtube?:string; cover?:string; art?:string;
}
export interface Progression {
  id:string; source:string; artist:string; title:string; spotify?:string; chords:string[]; license:string;
}
export interface Selection {hit:Hit; progressions:Progression[]}
export const clean=(s:string)=>s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
export const match=(a:string,b:string)=>!!clean(b) && clean(a)===clean(b);
export function sameTrack(a:Hit,b:Hit) {
  if(!match(a.title,b.title)||!match(a.artist,b.artist))return false;
  if(a.isrc && b.isrc)return a.isrc===b.isrc;
  if(a.album&&b.album&&!match(a.album,b.album))return false;
  return !!a.duration && !!b.duration && Math.abs(a.duration-b.duration)<=3;
}
export function identify(a:Hit, rows:Hit[]) {
  const matches=rows.filter(b=>sameTrack(a,b));
  return matches.length===1 ? matches[0] : undefined;
}
export function safeURL(raw:string) {
  if(!/^https?:\/\/\S+$/i.test(raw)||raw.length>2048)return '';
  try{const u=new URL(raw);return !u.username&&!u.password?raw:''}catch{return ''}
}
// Never forward a share token, playlist, timestamp or tracking parameters.
export function trackURL(raw:string) {
  const m=mediaOf(safeURL(raw));
  return m?.kind==='youtube' ? 'https://www.youtube.com/watch?v='+m.id :
    m?.kind==='spotify'&&m.type==='track' ? 'https://open.spotify.com/track/'+m.id : '';
}
export function linksFor(hit:Hit, existing=''){
  const seen=new Set(existing.split('\n').map(trackURL));
  return [hit.spotify,hit.youtube].map(u=>trackURL(u||'')).filter(u=>!!u&&!seen.has(u));
}
export function coverURL(url:string){
  return /^https:\/\/coverartarchive\.org\/(?:release|release-group)\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/front$/i.test(url)?url:'';
}
export function addSources(body:string,links:string[],cover:string) {
  const song=parseSong(body), known=new Set((song.meta.link||'').split('\n').map(l=>trackURL(l)||l));
  const rows:string[]=[];
  for(const url of links){
    const key=trackURL(url)||url;
    if(safeURL(url)&&!known.has(key)){rows.push('Link: '+url);known.add(key)}
  }
  if(coverURL(cover)&&!song.meta.cover)rows.push('Cover: '+cover);
  if(!rows.length)return body;
  // Preserve the first (implicit title) line and the original source order.
  const at=body.search(/^\s*\[[^\n]*\]\s*$/m);
  const head=at<0?body:body.slice(0,at), tail=at<0?'':body.slice(at);
  if(at<0)return rows.join('\n')+'\n'+body;
  return head+(head&&!head.endsWith('\n')?'\n':'')+rows.join('\n')+'\n'+tail;
}
