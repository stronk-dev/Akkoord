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
