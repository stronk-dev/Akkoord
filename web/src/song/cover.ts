import { readImport, type Imported } from './import.ts';
import { chartDraft, type Chart } from './schemes.ts';
import { parseClock } from './parse.ts';
import { placeProgression } from './progression.ts';
import type { Progression } from './discovery.ts';

// Only an explicit pair can take the shortcut from a fruitless list search.
// Preserve hyphens inside names. Never interpret a pasted link or a block
// of song text as a request to search external catalogues.
export function coverQuery(raw:string) {
  const pair=raw.trim().match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if(!pair || /[\r\n]|:\/\//.test(raw))return;
  const artist=pair[1].trim(),title=pair[2].trim();
  if(!artist||!title||artist.length>160||title.length>160)return;
  return {artist,title};
}

// Rebuild from metadata rather than deleting sung lines. Word and line
// timing, including the text inside a word-timing record, must go too.
export function silentCover(song:Imported, chart?:Chart, progression?:Progression) {
  const empty=readImport(JSON.stringify({trackName:song.title,artistName:song.artist,
    duration:parseClock(song.duration),plainLyrics:null}));
  if(chart)return chartDraft(empty,chart).body;
  if(progression)return placeProgression(empty.body.replace(/\[Spel\]\s*$/,''),progression).body;
  return empty.body;
}
