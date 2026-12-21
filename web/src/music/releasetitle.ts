// Omit recorder and export decorations only at the edges of a filename.
// Keep the spelling and punctuation of the title itself.
export function cleanReleaseTitle(filename:string):string {
  const name=filename.replace(/\.(?:wav|wave|flac|aac|ogg|opus|mp3|m4a|aiff?|webm|mov|mp4)$/i,'')
    .replace(/_+/g,' ').replace(/\s+/g,' ').trim();
  let title=name.replace(/^\d{1,3}\s*[-.)]\s*(?=\S)/,'');
  const suffix=/\s+(?:[-–—]\s*)?[(\[]?\s*(?:(?:master(?:ed)?|demo|final|mix|v)\s*\d*|\d+\s*(?:bit|khz))\s*[)\]]?$/i;
  while(suffix.test(title))title=title.replace(suffix,'');
  title=title.trim()||name;
  return title.replace(/^./u,c=>c.toUpperCase());
}

function key(title:string):string {
  return title.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/\s+/g,' ');
}

// Only propose an unambiguous exact match. The musician may still choose
// a different song, or create one from the title.
export function matchReleaseSong(title:string,songs:readonly {id:number;title:string}[]):number|undefined {
  const k=key(title);
  if(!k)return;
  const matches=songs.filter(s=>key(s.title)===k);
  if(matches.length===1)return matches[0].id;
}
