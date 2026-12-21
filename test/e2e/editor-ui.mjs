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
  if(await p.ev("return document.getElementById('edTab').offsetWidth>0")) return p.click('#edTab');
  await p.click('#edAdd');
  await chooseEditorItem(p,'Tab');
}
export async function partChoice(p,label) {
  if(await p.ev("return document.getElementById('edFold').offsetWidth>0")) await p.click('#edFold');
  else {await p.click('#edMore');await chooseEditorItem(p,'Partijen')}
  await chooseEditorItem(p,label);
}
