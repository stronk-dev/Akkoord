// Open the real song tools and return to the same song, including with a dirty form.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
try {
  const p = await page(base);
  await p.join(invite, 'Roos');
  const id = await p.ev(`const r=await fetch('/api/songs',{method:'POST',
    headers:{'Content-Type':'application/json','X-Akkoord':'1'},
    body:JSON.stringify({body:'Title: Rivieroever\\n\\n[Intro]\\nAm\\n'})});
    return (await r.json()).id`);
  const key = async (name, code) => {
    for (const type of ['keyDown','keyUp']) await p.send('Input.dispatchKeyEvent', {type,key:name,code:name,windowsVirtualKeyCode:code});
  };
  const esc = () => key('Escape',27);
  const mouse = async (x,y,to=y) => {
    const move = (type,at,buttons) => p.send('Input.dispatchMouseEvent',{type,x,y:at,button:'left',buttons,clickCount:1});
    await move('mousePressed',y,1);
    if(to!==y)await move('mouseMoved',to,1);
    await move('mouseReleased',to,0);
  };
  const swipe = async sel => {
    const [x,y] = await p.ev(`const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]`);
    await mouse(x,y,y+90);
  };
  const open = async sel => {
    const s = JSON.stringify(sel);
    if(!await p.until(`return !!document.querySelector(${s})?.offsetWidth`))throw Error('Missing opener '+sel);
    await p.ev(`const el=document.querySelector(${s});el.focus();el.click()`);
  };
  await p.size(1180,800);
  await p.go('/liedjes/'+id);
  await p.until('return !!document.getElementById("sInfo")?.offsetWidth');
  const width = await p.ev('return pages.getBoundingClientRect().width');
  await open('#sInfo');
  await open('.pop [data-a=sources]');
  check(await p.until(`return !insp.hidden && insp.dataset.overlay==='panel' && document.activeElement===inspT`),'the sources action enters the inspector');
  await sleep(250);
  check(await p.ev(`return Math.abs(pages.getBoundingClientRect().width-${width})<2 && insp.getAttribute('aria-modal')==='true'`),'at 1180 the panel covers the sheet without narrowing it');
  await esc();
  check(await p.until('return insp.hidden && document.activeElement===sInfo'),'Esc restores the song action opener');
  await open('#sState');
  check(await p.until(`return !!document.querySelector('[data-overlay=menu] [data-status]')`),'the song status uses the shared menu');
  await esc();
  check(await p.until(`return ![...document.querySelectorAll('[data-overlay=menu]')].some(m=>m.checkVisibility()) && sState.ariaExpanded==='false' && document.activeElement===sState`),'the menu returns focus to the status control', await p.ev(`return document.activeElement.outerHTML.slice(0,200)`));

  const dialog='dialog.dlg[open][data-overlay=ask]';
  const field=dialog+' input[name=v]';
  for (const [w,h] of [[1440,900],[390,844]]) {
    await p.size(w,h);
    await p.click(w===390?'.view.active .objhead .objmore':'#sInfo');
    await p.click('.pop [data-a=versions]');
    await p.until(`return !!document.querySelector('#inspB [data-va=fork]')?.offsetWidth`);
    await p.click('#inspB [data-va=fork]');
    check(await p.until(`return document.activeElement.matches('${field}')`),'new version focuses its field at '+w);
    await p.type(field,'Tussenversie');
    for (const action of ['escape','close','outside',...(w<700?['swipe']:[])]) {
      if(action==='escape')await esc();
      if(action==='close')await p.click(dialog+' .ovClose[aria-label="Sluiten"]');
      if(action==='outside')await mouse(4,4);
      if(action==='swipe')await swipe(dialog+' .ovGrab');
      const confirm=dialog+':not(:has(input[name=v]))';
      if(!await p.until(`return /Weggooien/.test(document.querySelector('${confirm}')?.textContent)`))throw Error('No discard prompt at '+w+' via '+action);
      const discard=action===(w<700?'swipe':'outside');
      await p.click(confirm+(discard?' .pri':' .dlga button[type=button]'));
      check(await p.until(discard?`return !document.querySelector('${dialog}')`:
        `return !document.querySelector('${confirm}') && document.querySelector('${field}')?.value==='Tussenversie'`),
        action+' at '+w+(discard?' discards only after confirmation':' can return to the exact draft'));
    }
    if(await p.ev('return !insp.hidden')) await esc();
  }
  await p.go('/oefenen');
  await open('#prTune');
  check(await p.until(`return !!document.querySelector('#tunerDlg[open] .ovGrab')?.offsetWidth`),'phone tuner offers a swipe handle');
  for(let n=0;n<6;n++)await key('Tab',9);
  check(await p.ev('return tunerDlg.contains(document.activeElement)'),'Tab stays in the tuner');
  await swipe('#tunerDlg .ovGrab');
  check(await p.until(`return !document.querySelector('#tunerDlg[open]') && document.activeElement===prTune`),'swipe returns to practice without starting the microphone');
} catch(e) { finish(e) }
finish();
