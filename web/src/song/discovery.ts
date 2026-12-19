// Candidate matching is deliberately conservative. A title alone does not
// identify a performance, and durations on compilations can be misleading.
import { mediaOf } from './media.ts';
import { parseSong, linkParts, isHeaderLine, type Song } from './parse.ts';
export interface Hit {
  title:string; artist:string; source:string; album?:string; year?:number; duration?:number;
  isrc?:string; deezer?:number; spotify?:string; youtube?:string; cover?:string; art?:string;
  mbid?:string; via?:string; match?:'zeker'|'waarschijnlijk';
}
export interface Progression {
  id:string; source:string; artist:string; title:string; spotify?:string; chords:string[]; license:string;
  /** The chart's own sections (Chordonomicon's <verse_1>), when it has them. */
  parts?:{kind:string;n:number;chords:string[]}[];
  /** How it was matched: spotify (own link), musicbrainz, spotify-search, title. */
  via?:string;
  match?:'zeker'|'waarschijnlijk'|'twijfel';
  /** Semitones the member moved the chart to fit the song (plausible.ts); 0 or absent: as written. */
  shift?:number;
}
/** A picked recording, the chord charts for it and the id lookup's suggestions. */
export interface Selection {hit:Hit; progressions:Progression[]; found?:{results:Hit[];warnings?:string[]}}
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
/** A Deezer track link (any language path) -> its numeric id, or 0. */
export function deezerID(raw:string){
  try{
    const u=new URL(safeURL(raw.trim()));
    const m=/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?track\/(\d{1,16})\/?$/.exec(u.pathname);
    const id=m&&u.protocol==='https:'&&/^(www\.)?deezer\.com$/.test(u.hostname)?Number(m[1]):0;
    return Number.isSafeInteger(id)&&id>0?id:0;
  }catch{return 0}
}
export const deezerURL=(id:number)=>Number.isSafeInteger(id)&&id>0?'https://www.deezer.com/track/'+id:'';
// Never forward a share token, playlist, timestamp or tracking parameters.
export function trackURL(raw:string) {
  const m=mediaOf(safeURL(raw));
  return m?.kind==='youtube' ? 'https://www.youtube.com/watch?v='+m.id :
    m?.kind==='spotify'&&m.type==='track' ? 'https://open.spotify.com/track/'+m.id : deezerURL(deezerID(raw));
}
export function linksFor(hit:Hit, existing=''){
  const seen=new Set(existing.split('\n').map(l=>trackURL(linkParts(l).url)));
  return [hit.spotify,hit.youtube,deezerURL(hit.deezer||0)].map(u=>trackURL(u||'')).filter(u=>!!u&&!seen.has(u));
}
/** "NL-A1X-26-00001" / "nla1x2600001" -> "NLA1X2600001", or '' when not an ISRC. */
export function isrcOf(raw=''){
  const v=raw.replace(/[\s-]/g,'').toUpperCase();
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(v)?v:'';
}
export function mbidOf(raw=''){
  const v=raw.trim().toLowerCase();
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)?v:'';
}
/** "Bronnen: geen": the band never wants this song looked up at a music service. */
export const noLookup=(song:Song)=>/^(geen|nee|none|no)$/i.test((song.meta.sources||'').trim());
/**
 * The provider ids a song's text carries, for an id lookup (never a title
 * search). Only the first link of each service counts: it is the main one.
 */
export function songIDs(song:Song){
  const ids:{isrc?:string;mbid?:string;spotify?:string;youtube?:string;deezer?:number}={};
  const isrc=isrcOf(song.meta.isrc), mbid=mbidOf(song.meta.musicbrainz);
  if(isrc)ids.isrc=isrc;
  if(mbid)ids.mbid=mbid;
  for(const line of (song.meta.link||'').split('\n')){
    const url=linkParts(line).url, m=mediaOf(safeURL(url));
    if(m?.kind==='youtube')ids.youtube??=m.id;
    else if(m?.kind==='spotify'&&m.type==='track'&&/^[A-Za-z0-9]{22}$/.test(m.id))ids.spotify??=m.id;
    else if(deezerID(url))ids.deezer??=deezerID(url);
  }
  return ids;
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
  const at=(()=>{let o=0;for(const l of body.split('\n')){if(/^\s*\[[^\n]*\]\s*$/.test(l)||isHeaderLine(l))return o;o+=l.length+1}return -1})();
  const head=at<0?body:body.slice(0,at), tail=at<0?'':body.slice(at);
  if(at<0)return rows.join('\n')+'\n'+body;
  return head+(head&&!head.endsWith('\n')?'\n':'')+rows.join('\n')+'\n'+tail;
}
