// Gegevens edits the same plain-text header as the editor. Untouched fields,
// free-form titles, unknown keys, grips and the entire score stay verbatim.
import { estimateKey } from '../song/progression.ts';
import { FIELDS, linkParts, metaEnd, parseSong } from '../song/parse.ts';

export const metaKeys = ['title','artist','key','capo','tempo','time','duration','tuning'] as const;
export type MetaKey = typeof metaKeys[number];
type Link = ReturnType<typeof linkParts>;
export type SongMeta = Record<MetaKey,string> & { links: Link[] };
const fields = new Map(FIELDS.flatMap(f => f.names.map(n=>[n,f.key] as const)));
const one = (s:string) => s.replace(/[\r\n]+/g,' ').trim();
const linkText = (l:Link) => one(l.url) + (one(l.label) ? ' · '+one(l.label) : '');

function header(src:string, parts: readonly string[]) {
  const nl=src.includes('\r\n')?'\r\n':'\n', lines=src.split(/\r?\n/);
  const end=metaEnd(lines,parts), links:Link[]=[], rows=new Map<string,number[]>();
  for(let i=0;i<end;i++){
    const line=lines[i].trim(), kv=/^([A-Za-z][A-Za-z ]{0,19}?)\s*:\s*(.*)$/.exec(line);
    const bare=/^https?:\/\/\S+(?:\s+·\s+\S.{0,39})?$/.test(line);
    const key=bare?'link':kv?fields.get(kv[1].toLowerCase().replace(/\s+/g,' ')):undefined;
    if(!key)continue;
    if(key==='link') links.push(linkParts(bare?line:kv![2]));
    if(!rows.has(key))rows.set(key,[]);
    rows.get(key)!.push(i);
  }
  return {nl,lines,rows,links};
}

export function readMeta(src:string,parts: readonly string[]=[]):SongMeta {
  const song=parseSong(src,parts);
  const data=Object.fromEntries(metaKeys.map(k=>[k,song.meta[k]??''])) as Record<MetaKey,string>;
  return {...data,title:song.title,artist:song.artist,links:header(src,parts).links};
}

/** A proposal only. The normal metadata edit and revision path persists it on acceptance. */
export function suggestedKey(src: string, parts: readonly string[] = []) {
  const song = parseSong(src, parts);
  return song.meta.key?.trim() ? '' : estimateKey(song.chords);
}

export function writeMeta(src:string,next:SongMeta,parts: readonly string[]=[]):string {
  const old=readMeta(src,parts), {nl,lines,rows}=header(src,parts);
  const add:string[]=[], remove=new Set<number>();
  for(const key of metaKeys){
    const value=one(next[key]);
    if(value===old[key])continue;
    const all=rows.get(key)??[], at=all.at(-1);
    // Title and artist may have been derived from a free line. An explicit
    // blank suppresses that fallback without deleting the original line.
    const keep=value!==''||key==='title'||key==='artist';
    for(const i of all)if(!keep||i!==at)remove.add(i);
    if(keep){
      const line=(key[0].toUpperCase()+key.slice(1)+': '+value).trimEnd();
      if(at==null)add.push(line);else lines[at]=line;
    }
  }
  const linkRows=rows.get('link')??[];
  const nextLinks=next.links.filter(l=>one(l.url));
  const oldLinks=old.links.filter(l=>one(l.url));
  const linksUnchanged=nextLinks.length===oldLinks.length&&
    nextLinks.every((l,i)=>linkText(l)===linkText(oldLinks[i]));
  if(!linksUnchanged)nextLinks.forEach((link,i)=>{
    const at=linkRows[i];
    if(at!==undefined&&linkText(link)===linkText(old.links[i]))return;
    const line='Link: '+linkText(link);
    if(at===undefined)add.push(line);else lines[at]=line;
  });
  if(!linksUnchanged)for(const i of linkRows.slice(nextLinks.length))remove.add(i);
  return [...add,...lines.filter((_,i)=>!remove.has(i))].join(nl);
}
