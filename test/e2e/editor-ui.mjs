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
  if(await p.ev('return !!edTab.offsetWidth')) return p.click('#edTab');
  await p.click('#edAdd');
  await chooseEditorItem(p,'Tab');
}
export async function partChoice(p,label) {
  await p.click(await p.ev("return edParts.offsetWidth?'#edParts':'#edMore'"));
  await chooseEditorItem(p,label);
}

// The menu toggle is a device preference. It must not alter any source
// text until the player actually types in a paired lyric.
export async function toggleChordMove(p,wasOn) {
  const before=await p.ev("return document.getElementById('src').value");
  const direct=await p.ev('return !!edFollow.offsetWidth');
  const label='Akkoorden meeschuiven met tekst';
  if(direct) {
    if(!await p.ev(`return edFollow.getAttribute('aria-pressed')==='${wasOn}'&&edFollow.getAttribute('aria-label')==='${label}'`))
      throw Error('Incorrect chord movement button');
    await p.click('#edFollow');
  } else {
    // On a phone ⋯ holds Volgen; on a narrow desktop editor Gereedschap does (M78).
    await p.click(await p.ev("return edMore.offsetWidth?'#edMore':'#toolPal'"));
    const found=await p.until(`const b=[...document.querySelectorAll('.ctx [role=menuitem]')].find(e=>e.offsetWidth&&e.querySelector('.mi-l')?.firstChild?.textContent==='${label}');
      return b?.querySelector('.mi-b')?.textContent==='${wasOn?'Aan':'Uit'}' && (b.getAttribute('aria-current')==='true')===${wasOn} && !!b.querySelector('.small')`);
    if(!found)throw Error('Incorrect chord movement preference');
    await chooseEditorItem(p,label);
  }
  return p.until(`const msg=document.getElementById('toast');
    return !msg.hidden && msg.textContent.startsWith('${wasOn?'Akkoorden blijven staan':'Akkoorden schuiven mee'}') &&
    (${direct} ? edFollow.getAttribute('aria-pressed')==='${!wasOn}' : document.activeElement===(edMore.offsetWidth?edMore:toolPal)) &&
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

// A bassist at the desk should see the assignment before adding any notes.
export async function bassToolbar(p,check,shot) {
  const toolbar=await p.ev(`const row=document.querySelector('#edTools');
    const controls=[...row.querySelectorAll('button')].filter(b=>b.offsetWidth);
    return {pane:row.clientWidth,follow:row.dataset.follow||'',labels:controls.map(b=>b.innerText.trim()), fit:row.scrollWidth<=row.clientWidth+1&&
      controls.every(b=>b.getBoundingClientRect().bottom<=row.getBoundingClientRect().bottom+1&&b.scrollWidth<=b.clientWidth+1)}`);
  // Volgen stays on a wide bar; beside + Sectie ▾, + Tab and + Aanwijzing ▾ in a narrow pane it sits in Gereedschap (M78).
  const followOk = toolbar.labels.includes('Volgen') ? toolbar.follow==='' : toolbar.follow==='menu';
  check(toolbar.fit && followOk && toolbar.labels.includes('+ Tab') && toolbar.labels.includes('+ Aanwijzing ▾') &&
    toolbar.labels.some(s=>s.includes('Partijen')&&s.includes('Bas')), 'desktop shows + Tab, + Aanwijzing, Partijen with Bas in one row and Volgen on the bar or in Gereedschap',toolbar);
  await shot('bass-toolbar');
  if(toolbar.follow==='menu') {
    const before=await p.ev("return localStorage.getItem('akkoord.ed.follow')!=='0'");
    check(await toggleChordMove(p,before) && await toggleChordMove(p,!before),'Gereedschap holds Volgen on a '+toolbar.pane+' px editor and toggles it both ways');
  }
  if(!toolbar.labels.includes('+ Tab')) return;
  await p.click('#edParts');
  check(await p.until(`return [...document.querySelectorAll('.ctx')].some(m=>m.innerText.includes('Bas')&&/jouw partij/i.test(m.innerText))`),
    'Partijen identifies the member’s part in the menu');
  await shot('bass-parts');
  await chooseEditorItem(p,'Mijn partij open, rest ingeklapt');
  await p.ev(`const t=document.getElementById('src');t.focus();const i=t.value.indexOf('\\n',t.value.indexOf('[',0));t.setSelectionRange(i,i)`);
  await p.click('#edTab');
  check(await p.until(`return document.querySelector('#tabEdit[open] #tgPart')?.selectedOptions[0].textContent==='Bas (jij)' &&
    document.querySelectorAll('#tabEdit .tgm[data-m="0"] .tgn').length===4`),'one tap opens the assigned four-string bass tab');
  if(await p.ev("return !!document.querySelector('#tabEdit[open]')")) await p.click('#tabEdit [data-a=cancel]');
}
