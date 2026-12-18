// Ported verbatim from web/akkoordkaart.html (the original single-file app).
// Keep behaviour identical: golden tests in music.test.ts pin it. Refactor only
// with the goldens green.
import { QUAL, rootOf } from './theory.ts';
import { qualityOf, tableKey } from './chordname.ts';

const ALIAS={'':'maj',M:'maj',maj:'maj',major:'maj',mi:'m',min:'m','-':'m',minor:'m',M7:'maj7','Δ':'maj7','Δ7':'maj7',ma7:'maj7',maj7:'maj7',
 '-7':'m7',min7:'m7',mi7:'m7','ø':'m7b5','ø7':'m7b5','-7b5':'m7b5',m7b5:'m7b5','o':'dim','°':'dim','o7':'dim7','°7':'dim7',dim:'dim',dim7:'dim7',
 '+':'aug',aug:'aug','#5':'aug',sus:'sus4',add2:'add9',madd9:'m(add9)','m(add9)':'m(add9)',mM7:'m(maj7)','m(maj7)':'m(maj7)',mmaj7:'m(maj7)','-maj7':'m(maj7)',
 '69':'6/9','6/9':'6/9',M9:'maj9',maj9:'maj9','-9':'m9','-11':'m11','7alt':'7#9','7+5':'7#5',aug7:'7#5','+7':'7#5'};
const table=suf=>QUAL.find(q=>q[0]===suf||q[1]===suf)?.[0]||ALIAS[suf]||ALIAS[suf.replace(/\s/g,'')]||QUAL.find(q=>q[1].toLowerCase()===suf.toLowerCase())?.[0];
function findChord(t){const m=/^\s*([A-Ga-g])([b#♭♯]?)\s*(.*?)\s*$/.exec(t);if(!m)return null;const r=rootOf(m[1].toUpperCase()+m[2]);let suf=m[3];
  const k=table(suf);if(k)return{r,k};
  // Added after the port: a slash bass, and any suffix the chord-name parser
  // understands (Cm7add4, C7sus4add9, CΔ#11). The key is then the suffix itself;
  // grips() reads it with qualityOf.
  const sl=/^(.*?)\/([A-Ga-g][b#♭♯]?)$/.exec(suf),b=sl?rootOf(sl[2][0].toUpperCase()+sl[2].slice(1)):null;if(sl)suf=sl[1].trim();
  const p=qualityOf(suf.replace(/\s/g,''));const k2=table(suf)||(p&&(tableKey(p)||p.suf));
  return k2?(b===null?{r,k:k2}:{r,k:k2,bass:b}):null}

export { ALIAS, findChord };
