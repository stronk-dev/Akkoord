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

const ON_PAGE={sources:'#sRecBtn',practice:'#sPractice',train:'#sTrain',learn:'#sLearnOf'};
export async function songAction(p, action) {
  const own=ON_PAGE[action];
  // Right after a page load the study row (W30) may not be drawn yet; ⋯ leaves out what the page shows, so wait for it a moment.
  // On a phone the study row is not shown (leader, 24 Dec): its verbs are in ⋯ at once.
  const phone = await p.ev(`return matchMedia('(max-width:700px)').matches`);
  if (own && !phone && await p.until(`return !!document.querySelector(${JSON.stringify(own)})?.checkVisibility()`, own === '#sRecBtn' || own === '#sPractice' ? 3000 : 600)) { await p.click(own); return }
  await songMenu(p);
  const target = '.pop [role=menuitem][data-a="'+action+'"]';
  if (!await p.ev(`return !!document.querySelector(${JSON.stringify(target)})?.offsetWidth`)) {
    // songMenu may first have closed a phone's full-screen editor: the study row shows again, so ⋯ leaves it out.
    if (own && await p.ev(`return !!document.querySelector(${JSON.stringify(own)})?.checkVisibility()`)) {
      await p.ev(`document.querySelector('.pop [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      await p.until(`return !document.querySelector('.pop [role=menuitem]')`, 2000);
      await p.click(own); return;
    }
    throw Error('Missing song action: '+action);
  }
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
      centers:buttons.map(mid),facts:mid(sFacts),title:mid(sInfo.offsetWidth?sInfo:document.querySelector('#vSongs .song>.objhead')), // 701–1099: the song's own head (S97 V3)
      
      reachable:buttons.every(b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.left+r.width/2,mid(b)))&&
        Math.min(r.width,r.height)>=(innerWidth<=700?44:32)})}`);
  // At a narrow desk (1024) the facts row may take its own line between the
  // title and the actions when it does not fit beside them: the chip names the
  // member (*Jij: kies je partij*, S77) and the actions gained Tekenen (S72).
  const factsAbove=w>390&&w<1100&&row.facts<Math.min(...row.centers)-20;
  const centers=w<=700||factsAbove?row.centers:[...row.centers,row.facts];
  check(row.reachable && !row.clipped.length && Math.max(...centers)-Math.min(...centers)<6 &&
    (w<=700?row.labels.length===5:row.facts>row.title+20 && row.labels[5]==='Afdrukken' && row.labels[6]?.startsWith('Overleg')) &&
    row.labels.slice(0,5).join('|')==='Podium|Luisteren|Bewerken|Opmaak|Tekenen', // Tekenen one tap (S72)
    'labelled song actions fit beneath the title at '+w,row);
}

// W30: the song's study verbs are on the page, in the row under the head (#sPrepare):
// Bronnen, Werklijst, Oefen grepen (a chord player, or no known instrument) and, for a lid,
// whose leerlijst. Each is visible, whole, tappable and in view, and ⋯ does not repeat it.
// want: the ids that must show (e.g. ['sRecBtn','sPractice','sTrain','sLearnOf']); not: ids that must not.
// menuWant: actions ⋯ must offer because the page hides them (on a phone the whole row, leader 24 Dec).
export async function studyRow(p,check,w,want,not=[],menuWant=[]) {
  const row=await p.ev(`const ids=${JSON.stringify([...want,...not])};
    const vis=e=>!!e&&e.checkVisibility()&&e.getClientRects().length>0;
    const out={};
    for(const id of ids){const b=document.getElementById(id);if(!vis(b)){out[id]=null;continue}
      const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      out[id]={label:b.innerText.replace(/\\s+/g,' ').trim(),whole:b.scrollWidth<=b.clientWidth+1,
        inView:r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight,
        tappable:b.contains(document.elementFromPoint(x,y)),size:Math.round(Math.min(r.width,r.height)),inRow:!!b.closest('#sPrepare')}}
    return {out,doc:document.documentElement.scrollWidth<=innerWidth+1}`);
  const min=w<=700?44:32;
  const bad=want.filter(id=>{const b=row.out[id];return !b||!b.label||!b.whole||!b.inView||!b.tappable||b.size<min||!b.inRow});
  const shown=not.filter(id=>row.out[id]);
  check(!bad.length&&!shown.length&&row.doc,`W30: the study verbs are on the page at ${w} (${want.join(', ')})`,{bad,shown,row:row.out});
  // ⋯ lists only what the page does not show (pageActions measures visibility, J99).
  await songMenu(p);
  const menu=await p.ev(`const acts=[...document.querySelectorAll('.pop [role=menuitem][data-a]')].map(b=>b.dataset.a);
    const page={sources:'sRecBtn',practice:'sPractice',train:'sTrain',learn:'sLearnOf',print:'sPrint',talk:'sTalk'};
    const visible=Object.entries(page).filter(([,id])=>document.getElementById(id)?.checkVisibility()).map(([a])=>a);
    return {acts,visible,twice:acts.filter(a=>visible.includes(a)),hiddenPrint:!document.getElementById('sPrint')?.checkVisibility()&&!acts.includes('print'),missing:${JSON.stringify(menuWant)}.filter(a=>!acts.includes(a))}`);
  await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  if(!await p.until(`return !document.querySelector('.pop [role=menuitem]')?.offsetWidth`,2000))
    throw Error('The song menu did not close');
  check(!menu.twice.length&&!menu.hiddenPrint&&!menu.missing.length,`W30: ⋯ repeats no verb on the page and keeps the ones it hides at ${w}`,menu);
}
