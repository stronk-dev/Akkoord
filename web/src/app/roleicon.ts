// Instrument names stay free text. These decorative marks only help people
// recognise parts. Never use a symbol to decide whether someone covers a role.
import { icon } from './icons.ts';

const symbols = {
  guitar:'<path d="M12 9c-1-2-5-1-5 2 0 1-1 2-2 2-4 1-3 6 0 8s7 1 7-2c0-2 1-2 2-2 3-1 3-4 1-6l5-5 2-1-3-3-1 2z"/><circle cx="10" cy="14" r="1.6"/><path d="m6 17 2 2"/>',
  bass:'<path d="M13 8c-5-1-3 3-7 4-6 2-3 10 2 10 5 0 3-5 8-7l-4-1 7-8 3-1-1-3-4 2-8 10M6 16l3 3"/>',
  drums:'<ellipse cx="12" cy="11" rx="9" ry="3"/><path d="M3 11v7c0 4 18 4 18 0v-7M7 14v6m10-6v6M4 3l7 7m9-7-7 7"/>',
  keys:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M7 13v6m5-6v6m5-6v6"/><path stroke-width="3" d="M7 6v6m10-6v6"/>',
  brass:'<path d="M2 10h11q4 0 8-5v14q-4-5-8-5H5a3 3 0 0 0 0 6h6a3 3 0 0 0 3-3v-3M6 7v3m4-3v3M2 9v2"/>',
  strings:'<path d="M11 8c-2-3-6 0-4 3l-1 2c-7 0-2 11 4 8 2-1 1-3 2-4l2-1c4 1 6-3 3-5l-3-2 5-6M9 15l6-7M4 4l16 16"/>',
  percussion:'<path d="M3 7l3 13h5l2-13M13 9l2 9h4l3-12"/><ellipse cx="8" cy="6" rx="5" ry="2.5"/><path d="M13 5c1-3 11-2 9 1q-2 3-9 1"/>',
};
export function roleIcon(role:string){
  const words=role.toLocaleLowerCase('nl').split(/[^a-z]+/);
  const has=(...names:string[])=>names.some(n=>words.includes(n));
  if(has('zang','zanger','zangeres','stem','backings','vocals','vocal','koor','achtergrondzang'))return icon('mic');
  const kind=has('bas','bass','basgitaar','contrabas','bassist')?'bass':
    has('gitaar','guitar','gitarist','slaggitaar','sologitaar','ukulele','banjo')?'guitar':
    has('drums','drummer','drum','slagwerk')?'drums':
    has('toetsen','keys','keyboard','piano','synth','orgel')?'keys':
    has('percussie','percussion','bongo','cajon')?'percussion':
    has('blazers','sax','saxofoon','trompet','trombone','hoorn')?'brass':
    has('viool','cello','strijkers','altviool')?'strings':undefined;
  return kind?`<svg class="ic" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${symbols[kind]}</svg>`:icon('note');
}
