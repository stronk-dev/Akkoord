// Ported verbatim from web/akkoordkaart.html (the original single-file app).
// Keep behaviour identical: golden tests in music.test.ts pin it. Refactor only
// with the goldens green.

const NOTES=['C','Db','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
const PC={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
let TUN=[4,9,2,7,11,4];
let BASE=[40,45,50,55,59,64];
// Added after the port: alternate tunings. Live bindings, so importers see the change.
const STD_BASE=[40,45,50,55,59,64];
/** Set the tuning as MIDI notes, low string first (6 strings). */
function setTuning(midi){BASE=midi.slice();TUN=midi.map(m=>((m%12)+12)%12)}
const IV=['R','b9','9','b3','3','11','#11','5','b13','6','b7','7'];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cp=o=>JSON.parse(JSON.stringify(o));
// akkoordsoorten: [sleutel, achtervoegsel, intervallen, categorie]
const QUAL=[
 ['maj','',[0,4,7],'Basis'],['m','m',[0,3,7],'Basis'],['5','5',[0,7],'Basis'],['sus2','sus2',[0,2,7],'Basis'],['sus4','sus4',[0,5,7],'Basis'],
 ['dim','dim',[0,3,6],'Basis'],['aug','+',[0,4,8],'Basis'],['add9','add9',[0,2,4,7],'Basis'],['m(add9)','m(add9)',[0,2,3,7],'Basis'],
 ['6','6',[0,4,7,9],'Majeur'],['6/9','6/9',[0,2,4,9],'Majeur'],['maj7','maj7',[0,4,7,11],'Majeur'],['maj9','maj9',[0,2,4,11],'Majeur'],
 ['maj7#11','maj7#11',[0,4,6,11],'Majeur'],['maj7#5','maj7#5',[0,4,8,11],'Majeur'],
 ['7','7',[0,4,7,10],'Dominant'],['9','9',[0,2,4,10],'Dominant'],['13','13',[0,4,9,10],'Dominant'],['7sus4','7sus4',[0,5,7,10],'Dominant'],
 ['9sus4','9sus4',[0,2,5,10],'Dominant'],['7b9','7b9',[0,1,4,10],'Dominant'],['7#9','7#9',[0,3,4,10],'Dominant'],['7#11','7#11',[0,4,6,10],'Dominant'],['7#5','7#5',[0,4,8,10],'Dominant'],
 ['m6','m6',[0,3,7,9],'Mineur'],['m7','m7',[0,3,7,10],'Mineur'],['m9','m9',[0,2,3,10],'Mineur'],['m11','m11',[0,3,5,10],'Mineur'],['m(maj7)','m(maj7)',[0,3,7,11],'Mineur'],
 ['m7b5','m7b5',[0,3,6,10],'Verminderd'],['dim7','dim7',[0,3,6,9],'Verminderd']];
// open akkoorden en barrégrepen: [naam, offsets vanaf 'kam', grondsnaar, grondoffset, vingers als open akkoord|null, vingers als barré|null]
function ivName(q,d){q=q||'';
  if(d===6&&/b5|dim/.test(q))return'b5';if(d===9&&/dim/.test(q))return'bb7';if(d===9&&/13/.test(q))return'13';
  if(d===3&&/#9/.test(q))return'#9';if(d===5&&/sus|add4/.test(q))return'4';if(d===2&&/sus2|add2/.test(q))return'2';if(d===8&&/\+|#5|aug/.test(q))return'#5';return IV[d]}
const IVN={R:'grondtoon',b9:'kleine none','9':'none','#9':'overmatige none',b3:'kleine terts','3':'grote terts','4':'kwart','11':'undecime','#11':'overmatige undecime',b5:'verminderde kwint','5':'kwint',b13:'kleine tredecime','6':'sext','13':'tredecime',bb7:'verminderde septiem','#5':'overmatige kwint','2':'secunde',b7:'kleine septiem','7':'grote septiem'};
function rootOf(name){const m=/^([A-G])([b#♭♯]?)/.exec(name||'');if(!m)return null;let p=PC[m[1]];if(m[2]==='b'||m[2]==='♭')p--;if(m[2]==='#'||m[2]==='♯')p++;return(p+12)%12}
const sufOf=n=>(/^[A-G][b#♭♯]?(.*)$/.exec(n||'')||[,''])[1];

export { NOTES, PC, TUN, BASE, STD_BASE, setTuning, IV, esc, cp, QUAL, ivName, IVN, rootOf, sufOf };
