// 12 s of tones as a WAV.
export const MAKE_WAV = `
  const rate=22050, n=rate*12, data=new Int16Array(n);
  for(let i=0;i<n;i++){const t=i/rate;data[i]=Math.round(8000*Math.sin(2*Math.PI*220*t))}
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);`;

// A finished private recording, uploaded through the same endpoints as the app.
export const uploadRound = (page, name) => page.ev(`${MAKE_WAV}
    const headers={'X-Akkoord':'1','Content-Type':'application/json'};
    const r=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-03-10',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers})).json()`);

// Display the actual player in its originating overlay, including a narrow
// phone and the tablet breakpoint. Preserve the rest of the walkthrough.
export async function listenShots(p, name, selector) {
  if (!process.env.LISTEN_SHOTS) return;
  const [ww, hh] = await p.ev('return [innerWidth,innerHeight]');
  await p.send('Page.bringToFront');
  for(const [w,h] of [[1440,900],[1024,768],[390,844]]) {
    await p.size(w,h);
    const fit=await p.ev(`const root=document.querySelector('${selector}'); if(!root) return false;
      root.scrollIntoView({block:'center',behavior:'instant'});
      await new Promise(r=>setTimeout(r,200));
      const b=root.getBoundingClientRect();
      return b.width>0 && b.left>=-1 && b.right<=innerWidth+1 && root.scrollWidth<=root.clientWidth+1`);
    if(!fit) throw Error(name+' control clipped at '+w);
    await p.shot(process.env.LISTEN_SHOTS+'/'+name+'-'+w+'.png');
  }
  await p.size(ww,hh);
}
