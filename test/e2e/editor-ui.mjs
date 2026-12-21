// Exercise the actual editor menus at both phone and split-pane widths.
export async function chooseEditorItem(p,label) {
  const ok=await p.until(`const b=[...document.querySelectorAll('.ctx [role=menuitem]')].find(e=>e.offsetWidth&&e.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(label)});
    if(!b)return false;b.click();return true`,3000);
  if (!ok) throw Error('missing editor action '+label);
}
export async function editorTool(p,label) {
  await p.click('#toolPal');
  await chooseEditorItem(p,label);
}
export async function newTab(p) {
  await p.click('#edAdd');
  await chooseEditorItem(p,'Tab');
}
export async function partChoice(p,label) {
  await p.click('#edMore');
  await chooseEditorItem(p,label);
}

// The menu toggle is a device preference. It must not alter any source
// text until the player actually types in a paired lyric.
export async function toggleChordMove(p,wasOn) {
  const before=await p.ev("return document.getElementById('src').value");
  await p.click('#edMore');
  const label='Akkoorden meeschuiven met tekst';
  const found=await p.until(`const b=[...document.querySelectorAll('.ctx [role=menuitem]')].find(e=>e.offsetWidth&&e.querySelector('.mi-l')?.firstChild?.textContent==='${label}');
    return b?.querySelector('.mi-b')?.textContent==='${wasOn?'Aan':'Uit'}' && (b.getAttribute('aria-current')==='true')===${wasOn} && !!b.querySelector('.small')`);
  if(!found)throw Error('Incorrect chord movement preference');
  await chooseEditorItem(p,label);
  return p.until(`const msg=document.getElementById('toast');
    return !msg.hidden && msg.textContent.startsWith('${wasOn?'Akkoorden blijven staan':'Akkoorden schuiven mee'}') &&
    document.activeElement===document.getElementById('edMore') &&
    localStorage.getItem('akkoord.ed.follow')==='${wasOn?'0':'1'}' &&
    document.getElementById('src').value===${JSON.stringify(before)}`);
}

// A long metadata line or tab can wrap even in a desktop split pane.
// Scroll the editable layer, then hit the first visible run of the intended
// line on the synchronised highlight layer. Never infer y from a source row.
export async function tapEditorLine(p, prefix) {
  const target = `const ta=document.getElementById('src'), hl=document.getElementById('srcHl');
    const line=[...hl.children].find(el=>el.textContent.startsWith(${JSON.stringify(prefix)}));
    const box=line?.getClientRects()[0];`;
  await p.ev(`${target}
    if(!box) throw Error('Editor line missing or folded');
    ta.scrollTop=hl.scrollTop+box.top-ta.getBoundingClientRect().top-ta.clientHeight/3;`);
  const point=await p.until(`${target}
    if(!box || hl.scrollTop!==ta.scrollTop) return;
    const x=box.left+Math.min(32,box.width/2),y=box.top+box.height/2;
    if(document.elementFromPoint(x,y)===ta)return {x,y}`,3000);
  if(!point) throw Error('Editor line not reachable: '+prefix);
  for (const type of ['mousePressed','mouseReleased'])
    await p.send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
}
