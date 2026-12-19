// Ported verbatim from web/akkoordkaart.html (the original single-file app).
// Keep behaviour identical: golden tests in music.test.ts pin it. Refactor only
// with the goldens green.
import { NOTES, TUN, BASE, STD_BASE, QUAL, ivName } from './theory.ts';
import { instrument, tag, reentrant, stringNames } from './instrument.ts';
import { qualityOf, needAt, nearKey, ivsOf, toneName, DROP } from './chordname.ts';
// Added after the port: N strings. Hand-made shapes are for six strings and sit on the
// top six of a 7-string guitar (OFF = 1); everything below reads BASE.length.
const OFF=()=>Math.max(0,BASE.length-6);
const pad=(a,o,v)=>o?[...Array(o).fill(v),...a]:a;
// Hand-made and CAGED shapes assume standard tuning: keep one only if every string it uses is tuned as standard.
const stdOK=f=>!!f&&f.every((x,s)=>x<0||BASE[s]===STD_BASE[s-OFF()]);

// ---------- handgemaakte voicings (offsets vanaf grondtoonfret, null = gedempt) ----------
const X=null;
const VO=[
 ['Grondtoon op 6e snaar (drop 3)',0,[
  ['maj7',[0,X,1,1,0,X],[2,0,3,4,1,0]],['7',[0,X,0,1,0,X],[2,0,3,4,1,0]],['m7',[0,X,0,0,0,X],[2,0,3,4,1,0]],
  ['m7b5',[0,X,0,0,-1,X],[2,0,3,4,1,0]],['dim7',[0,X,-1,0,-1,X],[2,0,1,3,1,0]],['6',[0,X,-1,1,0,X],[2,0,1,4,3,0]],
  ['m6',[0,X,-1,0,0,X],[2,0,1,3,4,0]],['m(maj7)',[0,X,1,0,0,X],[1,0,4,2,3,0]],
  ['maj7 shell',[0,X,1,1,X,X],[1,0,2,3,0,0]],['7 shell',[0,X,0,1,X,X],[1,0,1,2,0,0]],['m7 shell',[0,X,0,0,X,X],[1,0,2,3,0,0]]]],
 ['Grondtoon op 5e snaar (drop 2)',1,[
  ['maj7',[X,0,2,1,2,X],[0,1,3,2,4,0]],['7',[X,0,2,0,2,X],[0,1,3,1,4,0]],['m7',[X,0,2,0,1,X],[0,1,3,1,2,0]],
  ['m7b5',[X,0,1,0,1,X],[0,1,3,2,4,0]],['dim7',[X,0,1,-1,1,X],[0,2,3,1,4,0]],['6',[X,0,2,-1,2,X],[0,2,3,1,4,0]],
  ['6/9',[X,0,-1,-1,0,0],[0,2,1,1,3,4]],['maj9',[X,0,-1,1,0,X],[0,2,1,4,3,0]],['9',[X,0,-1,0,0,0],[0,2,1,3,3,3]],
  ['m9',[X,0,-2,0,0,X],[0,2,1,3,4,0]],['13',[X,0,-1,0,2,2],[0,2,1,3,4,4]],['7b9',[X,0,-1,0,-1,X],[0,2,1,3,1,0]],
  ['7#9',[X,0,-1,0,1,X],[0,2,1,3,4,0]],['7sus4',[X,0,2,0,3,0],[0,1,3,1,4,1]]]],
 ['Grondtoon op 4e snaar (drop 2)',2,[
  ['maj7',[X,X,0,2,2,2],[0,0,1,3,3,3]],['7',[X,X,0,2,1,2],[0,0,1,3,2,4]],['m7',[X,X,0,2,1,1],[0,0,1,3,2,2]],
  ['m7b5',[X,X,0,1,1,1],[0,0,1,2,2,2]],['dim7',[X,X,0,1,0,1],[0,0,1,3,2,4]],['6',[X,X,0,2,0,2],[0,0,1,3,1,4]]]]
];
function voicing(root,rs,v,o=0,tun=TUN){
  const off=v[1];let r=((root-tun[rs+o])%12+12)%12;
  const mn=Math.min(...off.filter(o=>o!==null));
  while(r+mn<1)r+=12; if(r>12&&r+mn-12>=1)r-=12;
  const f=pad(off.map(o=>o===null?-1:r+o),o,-1);
  return norm({n:NOTES[root]+v[0].replace(' shell',''),b:1,f,g:pad(v[2].slice(),o,0)});
}
function norm(c){const fr=c.f.filter(x=>x>0);const mx=Math.max(0,...fr),mn=fr.length?Math.min(...fr):1;c.b=mx<=5?1:mn;return c}
const CAGED={
 maj:[['E-vorm',[0,2,2,1,0,0],0,0,[0,2,3,1,0,0],[1,3,4,2,1,1]],['A-vorm',[X,0,2,2,2,0],1,0,[0,0,1,2,3,0],[0,1,3,3,3,1]],
  ['C-vorm',[X,3,2,0,1,0],1,3,[0,3,2,0,1,0],[0,4,3,1,2,1]],['D-vorm',[X,X,0,2,3,2],2,0,[0,0,0,1,3,2],[0,0,1,2,4,3]],['G-vorm',[3,2,0,0,0,3],0,3,[2,1,0,0,0,3],null],
  ['F-greep',[X,X,3,2,1,1],2,3,[0,0,3,2,1,1],null]],
 m:[['Em-vorm',[0,2,2,0,0,0],0,0,[0,2,3,0,0,0],[1,3,4,1,1,1]],['Am-vorm',[X,0,2,2,1,0],1,0,[0,0,2,3,1,0],[0,1,3,4,2,1]],['Dm-vorm',[X,X,0,2,3,1],2,0,[0,0,0,2,3,1],[0,0,1,3,4,2]]],
 '5':[['E5-vorm',[0,2,2,X,X,X],0,0,[0,1,2,0,0,0],[1,3,4,0,0,0]],['A5-vorm',[X,0,2,2,X,X],1,0,[0,0,1,2,0,0],[0,1,3,4,0,0]],['D5-vorm',[X,X,0,2,3,X],2,0,[0,0,0,1,3,0],[0,0,1,3,4,0]]],
 sus4:[['Esus4-vorm',[0,2,2,2,0,0],0,0,[0,2,3,4,0,0],[1,2,3,4,1,1]],['Asus4-vorm',[X,0,2,2,3,0],1,0,[0,0,1,2,3,0],[0,1,2,3,4,1]],['Dsus4-vorm',[X,X,0,2,3,3],2,0,[0,0,0,1,3,4],null]],
 sus2:[['Asus2-vorm',[X,0,2,2,0,0],1,0,[0,0,1,2,0,0],[0,1,3,4,1,1]],['Dsus2-vorm',[X,X,0,2,3,0],2,0,[0,0,0,1,3,0],null]],
 add9:[['Cadd9-greep',[X,3,2,0,3,0],1,3,[0,2,1,0,3,0],null],['Eadd9-greep',[0,2,2,1,0,2],0,0,[0,2,3,1,0,4],null],['Gadd9-greep',[3,0,0,2,0,3],0,3,[2,0,0,1,0,3],null]],
 '6':[['A6-vorm',[X,0,2,2,2,2],1,0,[0,0,1,1,1,1],[0,1,3,3,3,3]],['C6-greep',[X,3,2,2,1,0],1,3,[0,4,2,3,1,0],null],['E6-greep',[0,2,2,1,2,0],0,0,[0,2,3,1,4,0],null]],
 '7':[['E7-vorm',[0,2,0,1,0,0],0,0,[0,2,0,1,0,0],[1,3,1,2,1,1]],['A7-vorm',[X,0,2,0,2,0],1,0,[0,0,2,0,3,0],[0,1,3,1,4,1]],
  ['C7-greep',[X,3,2,3,1,0],1,3,[0,3,2,4,1,0],null],['D7-vorm',[X,X,0,2,1,2],2,0,[0,0,0,2,1,3],[0,0,1,3,2,4]],['G7-greep',[3,2,0,0,0,1],0,3,[3,2,0,0,0,1],null],
  ['B7-greep',[X,2,1,2,0,2],1,2,[0,2,1,3,0,4],null]],
 m7:[['Em7-greep',[0,2,2,0,3,0],0,0,[0,1,2,0,4,0],null],['Em7-vorm',[0,2,0,0,0,0],0,0,[0,2,0,0,0,0],[1,3,1,1,1,1]],['Am7-vorm',[X,0,2,0,1,0],1,0,[0,0,2,0,1,0],[0,1,3,1,2,1]],
  ['Dm7-vorm',[X,X,0,2,1,1],2,0,[0,0,0,2,1,1],[0,0,1,3,2,2]],['Bm7-greep',[X,2,0,2,0,2],1,2,[0,2,0,3,0,4],null]],
 maj7:[['Emaj7-vorm',[0,2,1,1,0,0],0,0,[0,3,1,2,0,0],[1,4,2,3,1,1]],['Amaj7-vorm',[X,0,2,1,2,0],1,0,[0,0,2,1,3,0],[0,1,3,2,4,1]],
  ['Cmaj7-greep',[X,3,2,0,0,0],1,3,[0,3,2,0,0,0],null],['Dmaj7-vorm',[X,X,0,2,2,2],2,0,[0,0,0,1,1,1],[0,0,1,3,3,3]],
  ['Fmaj7-greep',[X,X,3,2,1,0],2,3,[0,0,3,2,1,0],null],['Gmaj7-greep',[3,2,0,0,0,2],0,3,[3,2,0,0,0,1],null]]};
const SHELL=['maj7','7','m7','m7b5','dim7','6','m6','m(maj7)','7sus4'];
const setName=ss=>'snaren '+ss.map(s=>BASE.length-s).join('-');
const strOf=f=>setName(f.map((_,s)=>s).filter(s=>f[s]>=0));
const FAM={Gangbaar:['Gangbaar','Open akkoorden en de bekende barré- en boekgrepen, grondtoon in de bas.'],Drieklanken:['Drieklanken','Drie noten (bij majeur: grondtoon, terts, kwint) op drie snaren naast elkaar, in elke omkering.'],'Drop 2':['Compact (drop 2)','Vier noten op vier snaren naast elkaar. De meest gebruikte jazzgreep.'],'Drop 3':['Breed (drop 3)','Vier noten met één overgeslagen snaar, bas laag. Voller geluid.'],Shells:['Shells (R 3 7)','Alleen grondtoon, terts en septiem, zonder kwint. Licht, laat ruimte voor bas en solist.'],
 // bass
 Grondtoon:['Grondtoon','Waar de grondtoon ligt, op elke snaar. De laagste staat voorop.'],Kwint:['Grondtoon + kwint','Twee noten: de grondtoon en de kwint erboven.'],
 Octaaf:['Grondtoon + octaaf','De grondtoon en dezelfde noot een octaaf hoger.'],'R–5–8':['Grondtoon, kwint, octaaf','De bekende drienotengreep onder veel baslijnen.']};
function place(root,order,strs){const pcs=order.map(i=>(root+i)%12);let best=null;
  const cand=strs.map((s,k)=>{const f0=((pcs[k]-TUN[s])%12+12)%12;return[f0,f0+12,f0+24].filter(f=>f>=1&&f<=17)});
  for(const lim of[3,4]){
    const rec=(k,acc)=>{if(k===strs.length){const mn=Math.min(...acc),mx=Math.max(...acc);if(mx-mn>lim)return;
        for(let j=1;j<acc.length;j++)if(BASE[strs[j]]+acc[j]<=BASE[strs[j-1]]+acc[j-1])return;
        if(!best||mn<best.mn)best={mn,fr:acc.slice()};return}
      for(const f of cand[k]){acc.push(f);rec(k+1,acc);acc.pop()}};
    rec(0,[]);if(best)break}
  if(!best)return null;const f=Array(BASE.length).fill(-1);strs.forEach((s,k)=>f[s]=best.fr[k]);return f}
function finger(f){if(instrument().kind!=='bass'&&BASE.length<6){const o=openFinger(f);if(o)return o}const g=f.map(()=>0),ss=f.map((_,s)=>s).filter(s=>f[s]>0);if(!ss.length)return g;
  const mn=Math.min(...ss.map(s=>f[s])),frets=[...new Set(ss.map(s=>f[s]))].sort((a,b)=>a-b);let nf=1,rem=ss.length;
  for(const fr of frets){const grp=ss.filter(s=>f[s]===fr),r=fr-mn;let barre=false;
    if(grp.length>1&&r===0){const a=grp[0],b=grp[grp.length-1];let ok=true;for(let s=a;s<=b;s++)if(!(f[s]>=fr))ok=false;if(ok&&b-a+1>grp.length)barre=true}
    let st=Math.max(nf,Math.min(r+1,5-rem));
    if(barre||st+grp.length-1>4){st=Math.min(st,4);grp.forEach(s=>g[s]=st);nf=st+1}
    else{grp.forEach((s,k)=>g[s]=st+k);nf=st+grp.length}
    rem-=grp.length}
  return g}
// The bass string: the first one sounding, or on a re-entrant tuning the lowest pitch.
const bassStr=f=>reentrant()?f.reduce((b,x,s)=>x>=0&&(b<0||BASE[s]+x<BASE[b]+f[b])?s:b,-1):f.findIndex(x=>x>=0);
function capOf(q,root,f){const s=bassStr(f);if(s<0)return'';const pc=(TUN[s]+f[s])%12,fr=f.filter(x=>x>0);
  return`${ivName(q,(pc-root+12)%12)} in bas`+(f.includes(0)||!fr.length?'':` · fret ${Math.min(...fr)}`)}
function grips(root,qk){const q=QUAL.find(x=>x[0]===qk);
  // Added after the port: a name outside the table (Cm7add4) is parsed, never played as a power chord.
  if(!q){const p=qualityOf(qk);return p?anyGrips(root,p):[]}
  if(instrument().kind==='bass')return bassGrips(root,q);
  if(BASE.length<6)return smallGrips(root,q);
  const iv=q[2],name=NOTES[root]+q[1],out=[],seen=new Set(),N=BASE.length,o=OFF(),S=n=>[...Array(n)].map((_,k)=>k);
  const add=(fam,grp,f,g,pre)=>{if(!f)return;const k=f.join();if(seen.has(k))return;seen.add(k);
    out.push({fam,grp,set:pre||'',c:tag(norm({n:name,b:1,f:f.slice(),g:g||finger(f)})),cap:(pre||'')+capOf(q[0],root,f),pos:f.includes(0)?0:Math.min(...f.filter(x=>x>0))})};
  VO.forEach(G=>G[2].forEach(v=>{if(v[0].replace(' shell','')!==q[0])return;const c=voicing(root,G[1],v,o);if(!stdOK(c.f))return;if(v[0].includes('shell'))add('Shells',FAM.Shells[0],c.f,c.g,strOf(c.f)+' · ');else add('Gangbaar','Gangbaar',c.f,c.g)}));
  if(CAGED[q[0]])CAGED[q[0]].map(([nm,off,rs,ro,go,gb])=>{const n=((root-TUN[rs+o]-ro)%12+12)%12;return{nm,off,go,gb,n}})
    .filter(x=>x.n===0?x.go:x.gb).sort((a,b)=>a.n-b.n)
    .forEach(x=>{const f=pad(x.off.map(v=>v===null?-1:x.n+v),o,-1);if(stdOK(f))add('Gangbaar','Gangbaar',f,pad((x.n===0?x.go:x.gb).slice(),o,0),x.n===0?'open · ':x.nm+' · ')});
  // Open tunings: one finger (or none) across the strings, all strings or the top five.
  if(!stdOK(S(N).map(s=>s<o?-1:0))){const want=new Set(iv.map(i=>(root+i)%12));
    for(let fr=0;fr<=12;fr++)for(const from of[0,1]){const f=S(N).map(s=>s<from?-1:fr),pcs=new Set(f.filter(x=>x>=0).map((x,i)=>(TUN[i+from]+x)%12));
      if([...pcs].every(p=>want.has(p))&&pcs.has(root)&&pcs.size>=Math.min(3,want.size))add('Gangbaar','Gangbaar',f,null,fr?'barré · ':'open · ')}}
  // Drop tunings: a retuned open low string that is the root rings under the shape.
  if(BASE[0]!==STD_BASE[0]&&TUN[0]===root)for(const x of out.slice()){const f=x.c.f;
    if(f[0]<0&&f[1]!==undefined&&Math.max(0,...f.filter(v=>v>0))<=5){const g=f.slice();g[0]=0;add('Gangbaar','Gangbaar',g,null,'lage snaar open · ')}}
  const n=iv.length,inv=[...Array(n)].map((_,k)=>iv.slice(k).concat(iv.slice(0,k)));
  if(n===2){}
  else if(n===3)S(N-2).map(s=>[s,s+1,s+2]).forEach(ss=>inv.forEach(o=>add('Drieklanken',FAM.Drieklanken[0],place(root,o,ss),null,setName(ss)+' · ')));
  else{
    S(N-3).map(s=>[s,s+1,s+2,s+3]).forEach(ss=>inv.forEach(c=>add('Drop 2',FAM['Drop 2'][0],place(root,[c[2],c[0],c[1],c[3]],ss),null,setName(ss)+' · ')));
    S(N-4).map(s=>[s,s+2,s+3,s+4]).forEach(ss=>inv.forEach(c=>add('Drop 3',FAM['Drop 3'][0],place(root,[c[1],c[0],c[2],c[3]],ss),null,setName(ss)+' · ')));
    if(SHELL.includes(q[0])){const t=iv[1],s7=iv[3];
      for(let d=o;d>=0;d--)[[[0,2,3],[0,s7,t]],[[1,3,4],[0,s7,t]],[[0,1,2],[0,t,s7]],[[1,2,3],[0,t,s7]]].forEach(([ss,v])=>{ss=ss.map(s=>s+d);add('Shells',FAM.Shells[0],place(root,v,ss),null,setName(ss)+' · ')})}}
  // groepen bij elkaar, binnen een groep op positie
  const FK=Object.keys(FAM),order=[...new Set(out.map(x=>x.set))];
  return out.sort((a,b)=>FK.indexOf(a.fam)-FK.indexOf(b.fam)||(a.fam==='Gangbaar'?a.pos-b.pos:order.indexOf(a.set)-order.indexOf(b.set)||a.pos-b.pos))}

// Added after the port: instruments with fewer strings.
// Open position: finger = fret (index on 1, middle on 2, ring on 3) when no finger is needed twice.
function openFinger(f){const fr=f.filter(x=>x>0);if(!fr.length||!f.includes(0)||Math.max(...fr)>3||new Set(fr).size!==fr.length)return null;return f.map(x=>x>0?x:0)}
// The open ukulele shapes every chart shows (G C E A), by root: these go first.
const UKE={maj:'0003 1114 2220 0111 1402 2010 3121 0232 1343 2100 3211 4322',m:'0333 1102 2210 3331 0432 1013 2333 0231 1342 2000 3111 4222',
 '7':'0001 1112 2223 3334 1202 2313 3424 0212 1323 0100 1211 2322',m7:'3333 1101 2213 3324 0202 1313 2424 0211 1322 0000 1111 2222',
 maj7:'0002 1113 2224 3335 1302 2413 3524 0222 1333 1100 3210 3321'};
/**
 * Ukulele and other small chord instruments: every string rings. Search each
 * position for shapes that hold the chord (a 4-note chord may drop its fifth),
 * best first: complete, low on the neck, fewest fingers.
 */
function smallGrips(root,q){const iv=q[2],name=NOTES[root]+q[1],N=BASE.length,want=new Set(iv.map(i=>(root+i)%12)),fifth=(root+7)%12,all=[];
  const known=BASE.join()==='67,60,64,69'&&UKE[q[0]]?UKE[q[0]].split(' ')[root]:'';
  const opts=BASE.map((_,s)=>{const a=[];for(let f=0;f<=15;f++)if(want.has((TUN[s]+f)%12))a.push(f);return a});
  const rec=(s,acc)=>{
    if(s===N){const fr=acc.filter(x=>x>0),mn=fr.length?Math.min(...fr):0,mx=Math.max(0,...fr);if(mx-(mn||mx)>3)return;
      const pcs=new Set(acc.map((x,t)=>(TUN[t]+x)%12));if(!pcs.has(root))return;
      const miss=[...want].filter(p=>!pcs.has(p));if(miss.length>1||miss.length===1&&!(miss[0]===fifth&&want.size>=4))return;
      if(fr.length-Math.max(0,fr.filter(x=>x===mn).length-1)>4)return;
      const pos=!fr.length||acc.includes(0)&&mx<=4?0:mn;
      all.push({f:acc.slice(),pos,k:[acc.join('')===known?0:1,miss.length,pos,fr.length,mx,fr.reduce((a,b)=>a+b,0)]});return}
    for(const f of opts[s]){acc.push(f);rec(s+1,acc);acc.pop()}};
  rec(0,[]);
  all.sort((a,b)=>{for(let i=0;i<a.k.length;i++)if(a.k[i]!==b.k[i])return a.k[i]-b.k[i];return 0});
  const per={},out=[];
  for(const x of all){if((per[x.pos]=(per[x.pos]||0)+1)>2||out.length>=10)continue;
    out.push({fam:'Gangbaar',grp:'Gangbaar',set:'',c:tag(norm({n:name,b:1,f:x.f,g:finger(x.f)})),cap:(x.pos?'':'open · ')+capOf(q[0],root,x.f),pos:x.pos})}
  return out}
// Below the 4-string bass's low E (the 5-string's B string) only after the usual notes.
const lowB=p=>p<28?p+100:p;
/** Bass: where the root lies, and the root–fifth–octave shapes bass lines are built from. */
function bassGrips(root,q){const iv=q[2],name=NOTES[root]+q[1],N=BASE.length,out=[],seen=new Set(),nm=stringNames(instrument().midi);
  const v5=iv.includes(7)?7:iv.find(i=>i===6||i===8)??7,FK=Object.keys(FAM);
  // The notes `ups` semitones above the root, each on a higher string, within a hand's reach.
  const shape=(s0,r,ups)=>{const f=Array(N).fill(-1);f[s0]=r;let s=s0;
    for(const u of ups){const P=BASE[s0]+r+u;let t=s+1;
      for(;t<N;t++){const x=P-BASE[t],fr=[...f,x].filter(v=>v>0);if(x>=0&&x<=20&&(!fr.length||Math.max(...fr)-Math.min(...fr)<=3))break}
      if(t>=N)return null;f[t]=P-BASE[t];s=t}
    return f};
  for(let s0=0;s0<N;s0++){const r=((root-TUN[s0])%12+12)%12;
    for(const[fam,ups]of[['Grondtoon',[]],['Kwint',[v5]],['Octaaf',[12]],['R–5–8',[v5,12]]]){const f=shape(s0,r,ups);if(!f)continue;
      const k=f.join();if(seen.has(k))continue;seen.add(k);
      out.push({fam,grp:FAM[fam][0],set:'',c:tag(norm({n:name,b:1,f,g:finger(f)})),cap:`grondtoon op ${nm[s0]}-snaar · `+(r?`fret ${r}`:'open'),pos:r,pitch:BASE[s0]+r})}}
  return out.sort((a,b)=>FK.indexOf(a.fam)-FK.indexOf(b.fam)||lowB(a.pitch)-lowB(b.pitch)||a.pos-b.pos).map(({pitch,...x})=>x)}

// ---------- Added after the port: any parsed chord name (chordname.ts) ----------
/**
 * Shapes that sound only chord tones, hold every tone in `need`, with `bass`
 * (or any chord tone when null) lowest; within four frets, at most four
 * fingers (a barre counts once) and at most one muted string inside.
 * Best first: no muted string inside, root in the bass, low on the neck, more strings, fewer fingers.
 */
function search(root,need,allow,bass){const N=BASE.length,all=[];
  for(let lo=1;lo<=12;lo++){const hi=lo+3,open=lo<=3;
    const opts=BASE.map((_,s)=>{const a=[-1];if(open&&allow.has(TUN[s]))a.push(0);for(let f=lo;f<=hi;f++)if(allow.has((TUN[s]+f)%12))a.push(f);return a});
    const acc=[];
    const leaf=()=>{const snd=acc.map((x,s)=>x>=0?s:-1).filter(s=>s>=0);if(snd.length<Math.max(3,Math.min(need.size,N)))return;
      const gaps=snd[snd.length-1]-snd[0]+1-snd.length;if(gaps>1)return;
      const fr=acc.filter(x=>x>0);if(!fr.length||Math.min(...fr)!==lo&&!acc.includes(0))return;
      const b=bassStr(acc),bp=(TUN[b]+acc[b])%12;if(bass!==null&&bp!==bass)return;
      const pcs=new Set(snd.map(s=>(TUN[s]+acc[s])%12));for(const p of need)if(!pcs.has(p))return;
      const mn=Math.min(...fr),at=snd.filter(s=>acc[s]===mn);let fingers=fr.length;
      if(at.length>1){let ok=true;for(let s=at[0];s<=at[at.length-1];s++)if(!(acc[s]>=mn))ok=false;if(ok)fingers-=at.length-1}
      // A second small barre at the top fret on the highest strings (ring or little finger).
      const mx=Math.max(...fr),top=[];for(let s=snd[snd.length-1];s>=0&&acc[s]===mx;s--)top.push(s);
      if(fingers>4&&mx>mn&&top.length>1)fingers-=top.length-1;
      if(fingers>4)return;
      const pos=acc.includes(0)&&mx<=4?0:mn;
      all.push({f:acc.slice(),pos,k:[gaps,bp===root?0:1,pos,-snd.length,fingers]})};
    const rec=s=>{if(s===N){leaf();return}for(const f of opts[s]){acc.push(f);rec(s+1);acc.pop()}};
    rec(0)}
  all.sort((a,b)=>{for(let i=0;i<a.k.length;i++)if(a.k[i]!==b.k[i])return a.k[i]-b.k[i];return 0});
  const per={},seen=new Set(),out=[];
  for(const x of all){const k=x.f.join();if(seen.has(k)||(per[x.pos]=(per[x.pos]||0)+1)>2||out.length>=10)continue;seen.add(k);out.push(x)}
  return out}
/** Mark a grip that leaves chord tones out: "vereenvoudigd", and which tones (Dutch) in c.dropped. */
function simplified(x,root,p){const pcs=new Set(x.c.f.map((f,s)=>f>=0?(TUN[s]+f)%12:-1));
  const miss=p.tones.filter(t=>!pcs.has((root+t.iv)%12)).map(toneName);
  if(miss.length){x.c.dropped=miss;x.cap='vereenvoudigd · '+x.cap}
  return x}
/**
 * Grips for a parsed chord name. Every tone first, in any position, then in an
 * inversion; only then (or with fewer than three shapes) leave tones out in the order of DROP (fifth, lower
 * extensions, top extension, add tone), never the root, third, seventh or an
 * alteration. The table chord that plays it without only optional tones
 * (Cm7add4: m11) follows. Empty when nothing is playable.
 */
function anyGrips(root,p){const q=[p.suf,p.suf,ivsOf(p),'Eigen'],name=NOTES[root]+p.suf,alt=/alt/.test(p.suf);
  // Bass plays an altered dominant as a dominant: root, fifth, octave.
  if(instrument().kind==='bass')return bassGrips(root,alt?QUAL.find(x=>x[0]==='7'):q);
  const levels=[...Array(DROP.length+1)].map((_,n)=>needAt(p,n).map(t=>t.iv).sort((a,b)=>a-b)).filter((v,i,a)=>!i||v.join()!==a[i-1].join());
  let out=[];
  if(BASE.length<6){for(const iv of levels){out=smallGrips(root,[p.suf,p.suf,iv,'Eigen']);if(out.length)break}}
  else{const allow=new Set(p.tones.map(t=>(root+t.iv)%12));let lv=0;
    for(const iv of levels){const need=new Set(iv.map(i=>(root+i)%12));let r=search(root,need,allow,root);if(!r.length&&!(alt&&!lv))r=search(root,need,allow,null);
      const seen=new Set(out.map(x=>x.c.f.join()));
      for(const x of r)if(!seen.has(x.f.join()))out.push({fam:'Gangbaar',grp:lv?'Vereenvoudigd':'Gangbaar',set:'',c:tag(norm({n:name,b:1,f:x.f,g:finger(x.f)})),cap:(x.pos?'':'open · ')+capOf(p.suf,root,x.f),pos:x.pos});
      // A few complete shapes are enough; with fewer, offer simpler ones after them.
      // An altered chord leaves out its b9 before it turns to an inversion.
      if(out.length>=3)break;lv++}
    const near=nearKey(p);
    if(near){const seen=new Set(out.map(x=>x.c.f.join()));for(const x of grips(root,near))if(!seen.has(x.c.f.join()))out.push({...x,c:{...x.c,n:name}})}}
  // An altered dominant offers the 7#9 grip second, as the familiar alternative.
  if(alt){const h=firstGrip(root,'7#9');
    if(h){const k=h.c.f.join();out=out.filter(x=>x.c.f.join()!==k);out.splice(Math.min(1,out.length),0,{...h,cap:'alternatief 7#9 · '+h.cap,c:{...h.c,n:name}})}}
  return out.map(x=>simplified(x,root,p))}

// ---------- Added after the port: slash chords with their bass note lowest ----------
// Open slash shapes as charts write them (standard tuning, low string first): root, quality, bass.
const SLASH=[[0,'maj',4,'032010'],[0,'maj',7,'332010'],[0,'maj',11,'x22010'],[2,'maj',6,'200232'],[2,'maj',9,'x00232'],[2,'maj',0,'x30232'],
 [2,'maj',11,'x20232'],[7,'maj',11,'x20033'],[7,'maj',2,'xx0433'],[7,'maj',6,'2x0003'],[9,'m',7,'3x2210'],[9,'m',6,'2x2210'],[9,'m',4,'002210'],
 [9,'m',0,'x32210'],[4,'m',11,'x22000'],[4,'m',7,'3x2000'],[5,'maj',0,'x33211'],[5,'maj',9,'x03211'],[9,'maj',1,'x42220'],[9,'maj',4,'002220'],
 [4,'maj',8,'4x2100'],[2,'m',5,'1x0231'],[2,'m',0,'x30231'],[2,'m',9,'x00231']];
const ivOf=qk=>{const q=QUAL.find(x=>x[0]===qk);if(q)return q[2];const p=qualityOf(qk);return p?ivsOf(p):null};
/** Fingers a shape needs: fretted notes, a barre at the lowest fret counting once. */
function fingersOf(f){const fr=f.filter(x=>x>0);if(!fr.length)return 0;const mn=Math.min(...fr),at=f.map((x,s)=>x===mn?s:-1).filter(s=>s>=0);
  let n=fr.length;if(at.length>1){let ok=true;for(let s=at[0];s<=at[at.length-1];s++)if(!(f[s]>=mn))ok=false;if(ok)n-=at.length-1}return n}
/**
 * Guitar grips for a slash chord: shapes whose lowest sounding string plays
 * `bass`, with the chord's own tones above it (the fifth may go). The open
 * shapes charts print first; then library shapes that already have it lowest;
 * then library shapes with the bass added on a lower string (strings in
 * between open when they ring a chord tone, else muted), shapes muted from
 * below and a free search; among those: with the fifth, no muted string
 * inside, low on the neck, more strings. Empty when none is playable (and on ukulele and bass).
 */
function slashGrips(root,qk,bass){
  if(instrument().kind==='bass'||BASE.length<6)return[];
  const iv=ivOf(qk);if(!iv)return[];
  const N=BASE.length,o=OFF(),T=new Set(iv.map(i=>(root+i)%12)),need=[...T].filter(p=>p!==(root+7)%12||!iv.includes(7)),fifth=(root+7)%12;
  const ok=f=>{const b=bassStr(f);if(b<0||(TUN[b]+f[b])%12!==bass)return false;
    const snd=f.map((x,s)=>x>=0?s:-1).filter(s=>s>=0);if(snd.length<3)return false;
    const pcs=new Set(snd.map(s=>(TUN[s]+f[s])%12));if(!need.every(p=>pcs.has(p)))return false;
    if([...pcs].some(p=>!T.has(p)&&p!==bass))return false;
    const fr=f.filter(x=>x>0);if(fr.length&&Math.max(...fr)-Math.min(...fr)>3)return false;
    if(snd[snd.length-1]-snd[0]+1-snd.length>1)return false;
    return fingersOf(f)<=4};
  const cand=[],seen=new Set();
  const add=(f,rank,g)=>{const k=f.join();if(seen.has(k)||!ok(f))return;seen.add(k);
    const fr=f.filter(x=>x>0),pos=f.includes(0)&&Math.max(0,...fr)<=4?0:Math.min(...fr);
    const pcs=new Set(f.map((x,s)=>x>=0?(TUN[s]+x)%12:-1));
    const snd=f.map((x,s)=>x>=0?s:-1).filter(s=>s>=0),gaps=snd[snd.length-1]-snd[0]+1-snd.length;
    cand.push({f,g,rank:[rank?1:0,pcs.has(fifth)||!T.has(fifth)?0:1,gaps,pos,-snd.length,cand.length],pos})};
  for(const[r,q,b,sh]of SLASH)if(r===root&&q===qk&&b===bass){const f=pad([...sh].map(c=>c==='x'?-1:+c),o,-1);if(stdOK(f))add(f,0,null)}
  const base=grips(root,qk);
  for(const x of base)add(x.c.f.slice(),1,x.c.g);
  for(const x of base){const f0=x.c.f,L=bassStr(f0);if(L<1)continue;
    const fr=f0.filter(v=>v>0),lo=fr.length?Math.min(...fr):0,hi=fr.length?Math.max(...fr):0;
    for(let s=L-1;s>=0;s--)for(let bf=0;bf<=15;bf++){if((TUN[s]+bf)%12!==bass)continue;
      if(bf>0&&fr.length&&(Math.max(hi,bf)-Math.min(lo,bf)>3))continue;
      for(const fill of[true,false]){const f=f0.slice();f[s]=bf;for(let t=0;t<s;t++)f[t]=-1;
        for(let t=s+1;t<L;t++)f[t]=fill&&T.has(TUN[t])?0:-1;add(f,2,null)}}}
  for(const x of base){const f=x.c.f.slice();for(let s=0;s<N;s++){if(f[s]<0)continue;if((TUN[s]+f[s])%12===bass)break;f[s]=-1}add(f,3,null)}
  for(const x of search(root,new Set(need),new Set([...T,bass]),bass))add(x.f,4,null);
  cand.sort((a,b)=>{for(let i=0;i<a.rank.length;i++)if(a.rank[i]!==b.rank[i])return a.rank[i]-b.rank[i];return 0});
  const name=NOTES[root]+(QUAL.find(x=>x[0]===qk)?.[1]??qk)+'/'+NOTES[bass];
  return cand.slice(0,12).map(x=>({fam:'Gangbaar',grp:'Met basnoot',set:'',c:tag(norm({n:name,b:1,f:x.f,g:x.g?x.g.slice():finger(x.f)})),cap:(x.pos?'':'open · ')+NOTES[bass]+' in bas'+(x.pos?` · fret ${x.pos}`:''),pos:x.pos}))}

// Named shapes charts print for a chord, before the library's (standard tuning): root, quality, frets low string first.
const CHART=[[4,'7#9','076780']];
/** The chart shape for a chord, as a library item; null when there is none or the tuning differs. */
function chartGrip(root,qk){if(instrument().kind==='bass'||BASE.length<6)return null;
  const x=CHART.find(c=>c[0]===root&&c[1]===qk);if(!x)return null;
  const f=pad([...x[2]].map(c=>c==='x'?-1:+c),OFF(),-1);if(!stdOK(f))return null;
  const q=QUAL.find(y=>y[0]===qk);
  return{fam:'Gangbaar',grp:'Gangbaar',set:'',c:tag(norm({n:NOTES[root]+(q?q[1]:qk),b:1,f,g:finger(f)})),cap:'open · '+capOf(qk,root,f),pos:0}}
/** The grip a song suggests for a chord: the chart shape, else the first library grip with the root lowest, else the first. */
function firstGrip(root,qk){const c=chartGrip(root,qk);if(c)return c;const all=grips(root,qk);
  return all.find(x=>{const b=bassStr(x.c.f);return b>=0&&(TUN[b]+x.c.f[b])%12===root})??all[0]??null}

export { SLASH, chartGrip, firstGrip, slashGrips, anyGrips, X, VO, voicing, norm, CAGED, SHELL, setName, strOf, FAM, place, finger, capOf, grips };
