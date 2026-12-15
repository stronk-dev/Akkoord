// Ported verbatim from web/akkoordkaart.html (the original single-file app).
// Keep behaviour identical: golden tests in music.test.ts pin it. Refactor only
// with the goldens green.
import { NOTES, TUN as LIVE, QUAL, ivName, rootOf, sufOf } from './theory.ts';
import { instById, stringNames, tuningOf } from './instrument.ts';

// ---------- versieringen: één noot erbij via hammer-on / pull-off met een vrije vinger ----------
const QSET=QUAL.map(q=>[q[1],[...new Set(q[2].map(x=>x%12))].sort((a,b)=>a-b).join()]);
const SNAAR=['lage E','A','D','G','B','hoge e'],VNG=['open','wijsvinger','middelvinger','ringvinger','pink'];
const pcsOf=(f,TUN=LIVE)=>f.map((x,s)=>x>=0?(TUN[s]+x)%12:null).filter(x=>x!==null);
const keyOf=(rt,p)=>[...new Set(p.map(x=>(x-rt+12)%12))].sort((a,b)=>a-b);
function nameSet(rt,p){const iv=keyOf(rt,p);let q=QSET.find(x=>x[1]===iv.join());
  if(!q&&!iv.includes(7))q=QSET.find(x=>x[1]===[...iv,7].sort((a,b)=>a-b).join());return q?NOTES[rt]+q[0]:null}
function embell(c){const rt=rootOf(c.n);if(rt===null)return[];
  // Added after the port: other instruments (none for bass: it plays single notes).
  const x=instById(c.i),TUN=tuningOf(c).tun,N=c.f.length,SN=x.id==='guitar'?SNAAR:stringNames(x.midi);if(x.kind==='bass')return[];
  const q=sufOf(c.n),fr=c.f.filter(x=>x>0),mn=fr.length?Math.min(...fr):1,mx=fr.length?Math.max(...fr):1;
  const used=new Set(c.g.filter(x=>x>=1&&x<=4)),free=[1,2,3,4].filter(x=>!used.has(x)),open=!fr.length||c.f.includes(0)&&mx<=4;
  const baseK=keyOf(rt,pcsOf(c.f,TUN)).join(),barre1=fr0=>c.g.filter((g,s)=>g===1&&c.f[s]===fr0).length>=2;
  const out=[],seen=new Set();
  for(let s=0;s<N;s++){const f=c.f[s];if(f<0)continue;
    for(const d of[1,2,-1,-2]){const nf=f+d;if(nf<0||nf>22)continue;
      if(nf>0&&fr.length&&Math.max(mx,nf)-Math.min(mn,nf)>3)continue;
      let fg,how;
      if(d>0){const want=f===0?(open?nf:nf-mn+1):(c.g[s]||1)+d;
        const cand=free.filter(x=>f===0||x>(c.g[s]||0));if(!cand.length)continue;
        fg=cand.includes(want)?want:cand.reduce((a,b)=>Math.abs(b-want)<Math.abs(a-want)?b:a);how='hammer-on'}
      else if(nf===0){fg=0;how='pull-off naar open snaar'}
      else if(c.g[s]>1&&barre1(nf)){fg=1;how='pull-off naar barré'}
      else{const cand=free.filter(x=>x<(c.g[s]||0));if(!cand.length)continue;const want=c.g[s]+d;fg=cand.includes(want)?want:cand[cand.length-1];how='pull-off'}
      if(fg>=1&&fg<=4&&nf>0&&!c.g.every((g,t)=>!(g>=1&&g<=4&&c.f[t]>0&&t!==s)||(g<fg?c.f[t]<=nf:g>fg?c.f[t]>=nf:true)))continue;
      const f2=c.f.slice();f2[s]=nf;const p=pcsOf(f2,TUN),k=keyOf(rt,p).join();if(k===baseK)continue;
      const di=(TUN[s]+nf-rt+120)%12,od=(TUN[s]+f-rt+120)%12,nm=nameSet(rt,p),iv=ivName(nm?sufOf(nm):q,di);
      if(!nm&&![2,5,9].includes(di))continue;
      const keep=p.includes((TUN[s]+f)%12),lab=nm||(keep?`${c.n}(add${iv.replace(/^[b#]/,m=>m)})`:`${c.n} (${ivName(q,od)}→${iv})`),key=s+'/'+nf;if(seen.has(key))continue;seen.add(key);
      out.push({s,f:nf,g:fg,d,how,iv,lab,txt:`${fg?VNG[fg]+' op fret '+nf+' · '+SN[s]+'-snaar':'losse '+SN[s]+'-snaar'} · ${how} ${ivName(q,od)} → ${iv}`,
        sc:(nm?0:2)+(Math.abs(d)===2?.5:0)+(d<0?.3:0)})}}
  return out.sort((a,b)=>a.sc-b.sc).slice(0,8)}

export { QSET, SNAAR, VNG, pcsOf, keyOf, nameSet, embell };
