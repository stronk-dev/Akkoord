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
  if (!await p.until(`return !!document.querySelector('#inspB #sRecs')?.offsetWidth`))
    throw Error('The song sources did not open');
}
