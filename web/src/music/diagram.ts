// Ported verbatim from web/akkoordkaart.html (the original single-file app).
// Keep behaviour identical: golden tests in music.test.ts pin it. Refactor only
// with the goldens green.
import { NOTES, esc, ivName, rootOf, sufOf } from './theory.ts';
import { tuningOf, reentrant } from './instrument.ts';

function dia(c,o){
  // Added after the port: any number of strings, read with the grip's own instrument tuning.
  const{tun:TUN,base}=tuningOf(c),N=c.f.length,M=N-1,rank=base.map((m,s)=>reentrant(base)?base.filter(x=>x<m).length:s);
  const L=o.lefty,sx=20,sy=24,ml=24,top=o.title===false?22:48,W=ml*2+sx*M,H=top+sy*5+14;
  const ink=o.ink,bg=o.bg,acc=o.acc,ff=o.ff||'inherit';
  const X=s=>ml+(L?M-s:s)*sx;
  const rt=rootOf(c.n),q=sufOf(c.n);
  let h=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="${ff}">`;
  if(o.bgFill)h+=`<rect width="${W}" height="${H}" fill="${bg}"/>`;
  if(o.title!==false)h+=`<text x="${W/2}" y="22" text-anchor="middle" font-size="17" font-weight="700" style="fill:${ink}">${esc(c.n||'')}</text>`;
  const y0=top;
  for(let s=0;s<N;s++)h+=`<line x1="${X(s)}" y1="${y0}" x2="${X(s)}" y2="${y0+sy*5}" style="stroke:${ink}" stroke-width="${1+(M-rank[s])*0.18}"/>`;
  for(let r=0;r<=5;r++)h+=`<line x1="${ml}" y1="${y0+r*sy}" x2="${ml+sx*M}" y2="${y0+r*sy}" style="stroke:${ink}" stroke-width="${r===0&&c.b===1?5:1}"/>`;
  if(c.b>1)h+=`<text x="${L?ml+sx*M+8:ml-8}" y="${y0+sy/2+5}" text-anchor="${L?'start':'end'}" font-size="13" style="fill:${ink}">${c.b}</text>`;
  for(let s=0;s<N;s++){const x=X(s),y=y0-11,f=c.f[s];
    if(f===-1)h+=`<path d="M${x-4} ${y-4}L${x+4} ${y+4}M${x+4} ${y-4}L${x-4} ${y+4}" style="stroke:${ink}" stroke-width="1.6"/>`;
    else if(f===0){const isR=rt!==null&&TUN[s]%12===rt;h+=`<circle cx="${x}" cy="${y}" r="4.5" fill="none" style="stroke:${isR?acc:ink}" stroke-width="1.6"/>`}
  }
  for(const fg of [1,2,3,4]){const ss=[];for(let s=0;s<N;s++)if(c.f[s]>0&&c.g[s]===fg)ss.push(s);
    if(ss.length<2)continue;const fr=c.f[ss[0]];if(!ss.every(s=>c.f[s]===fr))continue;
    const a=ss[0],b=ss[ss.length-1];let ok=true;for(let s=a;s<=b;s++)if(!(c.f[s]>=fr))ok=false;
    const row=fr-c.b;if(!ok||row<0||row>4)continue;
    const x1=Math.min(X(a),X(b)),x2=Math.max(X(a),X(b));
    h+=`<rect x="${x1-8}" y="${y0+row*sy+sy/2-8}" width="${x2-x1+16}" height="16" rx="8" style="fill:${ink}"/>`;}
  for(let s=0;s<N;s++){const f=c.f[s];if(!(f>0))continue;const row=f-c.b;if(row<0||row>4)continue;
    const pc=(TUN[s]+f)%12,isR=rt!==null&&pc===rt,x=X(s),y=y0+row*sy+sy/2,th=c.g[s]===5;
    let t='';if(o.lab==='g')t=th?'T':(c.g[s]||'');else if(o.lab==='n')t=NOTES[pc];else if(o.lab==='i'&&rt!==null)t=ivName(q,(pc-rt+12)%12);
    h+=th?`<rect x="${x-8.5}" y="${y-8.5}" width="17" height="17" rx="3" style="fill:${isR?acc:ink}"/>`:`<circle cx="${x}" cy="${y}" r="8.5" style="fill:${isR?acc:ink}"/>`;
    if(t!=='')h+=`<text x="${x}" y="${y+4}" text-anchor="middle" font-size="${String(t).length>2?8:10.5}" font-weight="700" style="fill:${bg}">${esc(t)}</text>`;}
  // Added after the port: a versiering is an optional extra note on the chord (hollow, in
  // o.sup, a fixed blue on paper, else var(--sup)) marked h (hammer-on) or p (pull-off),
  // so it reads as "you can play with the chord this way", in colour or black and white.
  const sup=o.sup||'var(--sup)';
  if(o.ghost)for(const e of o.ghost){const x=X(e.s),hp=e.d<0?'p':'h';
    if(e.f===0){h+=`<circle class="ak-hp" data-hp="${hp}" cx="${x}" cy="${y0-11}" r="7" style="fill:${bg};stroke:${sup}" stroke-width="2"/><text x="${x}" y="${y0-8}" text-anchor="middle" font-size="9.5" font-weight="700" style="fill:${sup}">${hp}</text>`;continue}
    const row=e.f-c.b;if(row<0||row>4)continue;const y=y0+row*sy+sy/2;
    h+=`<circle class="ak-hp" data-hp="${hp}" cx="${x}" cy="${y}" r="8.5" style="fill:${bg};stroke:${sup}" stroke-width="2.4"/>`;
    h+=`<text x="${x}" y="${y+4}" text-anchor="middle" font-size="12" font-weight="700" style="fill:${sup}">${hp}</text>`}
  if(o.edit){for(let s=0;s<N;s++){h+=`<rect data-s="${s}" data-r="-1" x="${X(s)-sx/2}" y="${y0-24}" width="${sx}" height="22" fill="transparent" style="cursor:pointer"/>`;
    for(let r=0;r<5;r++)h+=`<rect data-s="${s}" data-r="${r}" x="${X(s)-sx/2}" y="${y0+r*sy}" width="${sx}" height="${sy}" fill="transparent" style="cursor:pointer"/>`;}}
  return h+'</svg>';
}

export { dia };
