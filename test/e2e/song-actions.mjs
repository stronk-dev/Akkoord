// Follow the same visible action menu on the sheet and the phone header.
export async function songMenu(p) {
  const menu = "['#sInfo','#vSongs .objmore'].find(s=>document.querySelector(s)?.offsetWidth)";
  let selector = await p.until(`return ${menu} || (document.querySelector('#vSongs.active.has-song #pEditX')?.offsetWidth && '#pEditX')`);
  if (selector === '#pEditX') {
    // On a phone the full-screen editor owns the toolbar. Return to the
    // sheet through its visible close button before opening song actions.
    await p.click(selector);
    selector = await p.until(`return ${menu}`);
  }
  if (!selector) throw Error('No visible song menu');
  await p.click(selector);
  if (!await p.until(`return !!document.querySelector('.pop [role=menuitem][data-a]')?.offsetWidth`))
    throw Error('The song menu did not open');
}

export async function songAction(p, action) {
  await songMenu(p);
  const target = '.pop [role=menuitem][data-a="'+action+'"]';
  if (!await p.ev(`return !!document.querySelector(${JSON.stringify(target)})?.offsetWidth`))
    throw Error('Missing song action: '+action);
  await p.click(target);
}

export async function sources(p) {
  if (!await p.ev(`return !!document.querySelector('#inspB #sRecs')?.offsetWidth`))
    await songAction(p,'sources');
  // A route that is still settling may close the inspector right after the tap
  // (a person taps after the page drew); open it once more before failing.
  if (!await p.until(`return !!document.querySelector('#inspB #sRecs')?.offsetWidth`, 3000))
    await songAction(p,'sources');
  if (!await p.until(`return !!document.querySelector('#inspB #sRecs')?.offsetWidth`))
    throw Error('The song sources did not open');
}

// Measure visible labels, not aria-labels on icon buttons. A wrapping row or
// a label clipped inside a flex item can leave the document width unchanged.
export async function songHeader(p,check,w) {
  const row=await p.ev(`const mid=e=>{const b=e.getBoundingClientRect();return b.top+b.height/2};
    const buttons=[...document.querySelectorAll('#songButtons button')].filter(b=>b.offsetWidth);
    const tools=document.querySelector('.song-tools');
    const clipped=[tools,...tools.querySelectorAll('*')].filter(e=>e.clientWidth &&
      (e.scrollWidth>e.clientWidth+1 || e.getBoundingClientRect().right>innerWidth+1 || e.getBoundingClientRect().left<0));
    return {labels:buttons.map(b=>b.innerText.trim()),clipped:clipped.map(e=>e.id||e.className),
      centers:buttons.map(mid),facts:mid(sFacts),title:mid(sInfo),
      reachable:buttons.every(b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.left+r.width/2,mid(b)))&&
        Math.min(r.width,r.height)>=(innerWidth<=700?44:32)})}`);
  // At a narrow desk (1024) the facts row may take its own line between the
  // title and the actions when it does not fit beside them: the chip names the
  // member (*Jij: kies je partij*, S77) and the actions gained Tekenen (S72).
  const factsAbove=w>390&&w<1100&&row.facts<Math.min(...row.centers)-20;
  const centers=w===390||factsAbove?row.centers:[...row.centers,row.facts];
  check(row.reachable && !row.clipped.length && Math.max(...centers)-Math.min(...centers)<6 &&
    (w===390?row.labels.length===5:row.facts>row.title+20 && row.labels[5]==='Afdrukken' && row.labels[6]?.startsWith('Overleg')) &&
    row.labels.slice(0,5).join('|')==='Podium|Luisteren|Bewerken|Opmaak|Tekenen', // Tekenen one tap (S72)
    'labelled song actions fit beneath the title at '+w,row);
}
