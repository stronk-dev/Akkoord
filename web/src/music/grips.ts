// Ported verbatim from web/akkoordkaart.html (the original single-file app).
// Keep behaviour identical: golden tests in music.test.ts pin it. Refactor only
// with the goldens green.
import { NOTES, TUN, BASE, STD_BASE, QUAL, ivName } from './theory.ts';
// Hand-made and CAGED shapes assume standard tuning: keep one only if every string it uses is tuned as standard.
const stdOK=f=>!!f&&f.every((x,s)=>x<0||BASE[s]===STD_BASE[s]);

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
function voicing(root,rs,v){
  const off=v[1];let r=((root-TUN[rs])%12+12)%12;
  const mn=Math.min(...off.filter(o=>o!==null));
  while(r+mn<1)r+=12; if(r>12&&r+mn-12>=1)r-=12;
  const f=off.map(o=>o===null?-1:r+o);
  return norm({n:NOTES[root]+v[0].replace(' shell',''),b:1,f,g:v[2].slice()});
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
const setName=ss=>'snaren '+ss.map(s=>6-s).join('-');
const strOf=f=>setName([0,1,2,3,4,5].filter(s=>f[s]>=0));
const FAM={Gangbaar:['Gangbaar','Open akkoorden en de bekende barré- en boekgrepen, grondtoon in de bas.'],Drieklanken:['Drieklanken','Drie noten (bij majeur: grondtoon, terts, kwint) op drie snaren naast elkaar, in elke omkering.'],'Drop 2':['Compact (drop 2)','Vier noten op vier snaren naast elkaar. De meest gebruikte jazzgreep.'],'Drop 3':['Breed (drop 3)','Vier noten met één overgeslagen snaar, bas laag. Voller geluid.'],Shells:['Shells (R 3 7)','Alleen grondtoon, terts en septiem, zonder kwint. Licht, laat ruimte voor bas en solist.']};
function place(root,order,strs){const pcs=order.map(i=>(root+i)%12);let best=null;
  const cand=strs.map((s,k)=>{const f0=((pcs[k]-TUN[s])%12+12)%12;return[f0,f0+12,f0+24].filter(f=>f>=1&&f<=17)});
  for(const lim of[3,4]){
    const rec=(k,acc)=>{if(k===strs.length){const mn=Math.min(...acc),mx=Math.max(...acc);if(mx-mn>lim)return;
        for(let j=1;j<acc.length;j++)if(BASE[strs[j]]+acc[j]<=BASE[strs[j-1]]+acc[j-1])return;
        if(!best||mn<best.mn)best={mn,fr:acc.slice()};return}
      for(const f of cand[k]){acc.push(f);rec(k+1,acc);acc.pop()}};
    rec(0,[]);if(best)break}
  if(!best)return null;const f=[-1,-1,-1,-1,-1,-1];strs.forEach((s,k)=>f[s]=best.fr[k]);return f}
function finger(f){const g=[0,0,0,0,0,0],ss=[0,1,2,3,4,5].filter(s=>f[s]>0);if(!ss.length)return g;
  const mn=Math.min(...ss.map(s=>f[s])),frets=[...new Set(ss.map(s=>f[s]))].sort((a,b)=>a-b);let nf=1,rem=ss.length;
  for(const fr of frets){const grp=ss.filter(s=>f[s]===fr),r=fr-mn;let barre=false;
    if(grp.length>1&&r===0){const a=grp[0],b=grp[grp.length-1];let ok=true;for(let s=a;s<=b;s++)if(!(f[s]>=fr))ok=false;if(ok&&b-a+1>grp.length)barre=true}
    let st=Math.max(nf,Math.min(r+1,5-rem));
    if(barre||st+grp.length-1>4){st=Math.min(st,4);grp.forEach(s=>g[s]=st);nf=st+1}
    else{grp.forEach((s,k)=>g[s]=st+k);nf=st+grp.length}
    rem-=grp.length}
  return g}
function capOf(q,root,f){const s=f.findIndex(x=>x>=0);if(s<0)return'';const pc=(TUN[s]+f[s])%12,fr=f.filter(x=>x>0);
  return`${ivName(q,(pc-root+12)%12)} in bas`+(f.includes(0)||!fr.length?'':` · fret ${Math.min(...fr)}`)}
function grips(root,qk){const q=QUAL.find(x=>x[0]===qk)||QUAL[2],iv=q[2],name=NOTES[root]+q[1],out=[],seen=new Set();
  const add=(fam,grp,f,g,pre)=>{if(!f)return;const k=f.join();if(seen.has(k))return;seen.add(k);
    out.push({fam,grp,set:pre||'',c:norm({n:name,b:1,f:f.slice(),g:g||finger(f)}),cap:(pre||'')+capOf(q[0],root,f),pos:f.includes(0)?0:Math.min(...f.filter(x=>x>0))})};
  VO.forEach(G=>G[2].forEach(v=>{if(v[0].replace(' shell','')!==q[0])return;const c=voicing(root,G[1],v);if(!stdOK(c.f))return;if(v[0].includes('shell'))add('Shells',FAM.Shells[0],c.f,c.g,strOf(c.f)+' · ');else add('Gangbaar','Gangbaar',c.f,c.g)}));
  if(CAGED[q[0]])CAGED[q[0]].map(([nm,off,rs,ro,go,gb])=>{const n=((root-TUN[rs]-ro)%12+12)%12;return{nm,off,go,gb,n}})
    .filter(x=>x.n===0?x.go:x.gb).sort((a,b)=>a.n-b.n)
    .forEach(x=>{const f=x.off.map(o=>o===null?-1:x.n+o);if(stdOK(f))add('Gangbaar','Gangbaar',f,(x.n===0?x.go:x.gb).slice(),x.n===0?'open · ':x.nm+' · ')});
  // Open tunings: one finger (or none) across the strings, all strings or the top five.
  if(!stdOK([0,0,0,0,0,0])){const want=new Set(iv.map(i=>(root+i)%12));
    for(let fr=0;fr<=12;fr++)for(const from of[0,1]){const f=[0,1,2,3,4,5].map(s=>s<from?-1:fr),pcs=new Set(f.filter(x=>x>=0).map((x,i)=>(TUN[i+from]+x)%12));
      if([...pcs].every(p=>want.has(p))&&pcs.has(root)&&pcs.size>=Math.min(3,want.size))add('Gangbaar','Gangbaar',f,null,fr?'barré · ':'open · ')}}
  // Drop tunings: a retuned open low string that is the root rings under the shape.
  if(BASE[0]!==STD_BASE[0]&&TUN[0]===root)for(const x of out.slice()){const f=x.c.f;
    if(f[0]<0&&f[1]!==undefined&&Math.max(0,...f.filter(v=>v>0))<=5){const g=f.slice();g[0]=0;add('Gangbaar','Gangbaar',g,null,'lage snaar open · ')}}
  const n=iv.length,inv=[...Array(n)].map((_,k)=>iv.slice(k).concat(iv.slice(0,k)));
  if(n===2){}
  else if(n===3)[[0,1,2],[1,2,3],[2,3,4],[3,4,5]].forEach(ss=>inv.forEach(o=>add('Drieklanken',FAM.Drieklanken[0],place(root,o,ss),null,setName(ss)+' · ')));
  else{
    [[0,1,2,3],[1,2,3,4],[2,3,4,5]].forEach(ss=>inv.forEach(c=>add('Drop 2',FAM['Drop 2'][0],place(root,[c[2],c[0],c[1],c[3]],ss),null,setName(ss)+' · ')));
    [[0,2,3,4],[1,3,4,5]].forEach(ss=>inv.forEach(c=>add('Drop 3',FAM['Drop 3'][0],place(root,[c[1],c[0],c[2],c[3]],ss),null,setName(ss)+' · ')));
    if(SHELL.includes(q[0])){const t=iv[1],s7=iv[3];
      [[[0,2,3],[0,s7,t]],[[1,3,4],[0,s7,t]],[[0,1,2],[0,t,s7]],[[1,2,3],[0,t,s7]]].forEach(([ss,o])=>add('Shells',FAM.Shells[0],place(root,o,ss),null,setName(ss)+' · '))}}
  // groepen bij elkaar, binnen een groep op positie
  const FK=Object.keys(FAM),order=[...new Set(out.map(x=>x.set))];
  return out.sort((a,b)=>FK.indexOf(a.fam)-FK.indexOf(b.fam)||(a.fam==='Gangbaar'?a.pos-b.pos:order.indexOf(a.set)-order.indexOf(b.set)||a.pos-b.pos))}


export { X, VO, voicing, norm, CAGED, SHELL, setName, strOf, FAM, place, finger, capOf, grips };
