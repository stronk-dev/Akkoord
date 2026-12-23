// Walk the gallery band with a keyboard, pointer and a phone-sized viewport.
// The synthetic fixture must be usable beyond taking a picture.
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { page, check, finish, sleep } from './cdp.mjs';
import { key } from './menus.mjs';
import { seedDemo } from './demo-band.mjs';

const [base, invite, bin, db] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
async function run() {
  const p = await page(base);
  const { song, night, rehearsal, channel } = await seedDemo(p, base, invite, bin, db);
  const q = sel => `document.querySelector(${JSON.stringify(sel)})`;
  async function visible(sel) {
    assert.ok(await p.until(`return !!${q(sel)}?.getClientRects().length`), 'visible ' + sel);
  }
  async function focus(sel) {
    await visible(sel);
    await p.ev(`const el=${q(sel)}; el.scrollIntoView({block:'center',behavior:'instant'}); el.focus()`);
    await sleep(140);
  }
  async function enter() {
    await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
    await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  }
  async function shot(name) {
    if (!shots) return;
    mkdirSync(shots,{ recursive:true });
    await sleep(250);
    await p.shot(`${shots}/walk-${name}.png`);
  }
  const nativeMenu = sel => p.ev(`return ${q(sel)}.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:80,clientY:120,button:2}))`);
  async function menu(sel, mobile, action) {
    await focus(sel);
    if (mobile) {
      // Only a stationary primary contact may activate a long press.
      await p.ev(`const t=${q(sel)}, r=t.getBoundingClientRect();
        const touch=(type,dx=0)=>t.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'touch',isPrimary:true,clientX:r.left+16+dx,clientY:r.top+10}));
        touch('pointerdown'); touch('pointermove',24); touch('pointerup')`);
      await sleep(550);
      check(await p.ev("return !document.querySelector('.pop.ctx')"),'scroll leaves the menu closed');
      await p.ev(`const t=${q(sel)}, r=t.getBoundingClientRect();
        t.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch',isPrimary:true,clientX:r.left+16,clientY:r.top+10}))`);
      await visible('.pop.ctx');
      check(await p.ev(`const t=${q(sel)};t.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerType:'touch'}));return !t.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}))`),'release does not also activate the row');
    } else {
      check(!await nativeMenu(sel),`right click offers ${action}`);
      await visible('.pop.ctx');
      await key(p,'Escape');
      for (const type of ['rawKeyDown','keyUp']) await p.send('Input.dispatchKeyEvent',{type, key:'F10',code:'F10',windowsVirtualKeyCode:121,modifiers:8});
    }
    await visible('.pop.ctx button:focus');
    const actions = await p.ev(`const menu=document.querySelector('.pop.ctx'),r=menu.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1 && [...menu.querySelectorAll('button')].map(b=>b.textContent.trim())`);
    check(actions && actions.includes(action),`menu fits and offers ${action}`, actions);
    const mode=mobile?'touch':'keyboard';
    await shot(mode+'-'+action.toLowerCase().replace(/[^a-z]+/g,'-'));
    await key(p,'Escape');
    check(await p.ev(`return !document.querySelector('.pop.ctx') && document.activeElement===${q(sel)}`),'Escape restores row focus');
  }
  for (const [width,height] of [[1440,900],[390,844]]) {
    await p.size(width,height);
    for (const [path,sel,n] of [['/band','#bGallery .mcard span.av',4],['/ik/profiel','#ikProfile span.prav',1]]) {
      await p.go(path);
      await visible(sel);
      const sizes=await p.ev(`await document.fonts.ready;return [...document.querySelectorAll('${sel}')].map(e=>{const r=e.getBoundingClientRect();return [r.width,r.height,getComputedStyle(e).borderRadius]})`);
      check(sizes.length===n && sizes.every(([w,h,r])=>w>0 && Math.abs(w-h)<1 && (r==='50%' || parseFloat(r)>=w/2)),`${width} ${path} initials are round ${JSON.stringify(sizes)}`);
    }
    // The night page itself ("Alle opnames van de avond"; K27, 20 Dec: the evenings are in Agenda → Geweest).
    await p.go('/opnames/sessie/'+night+'?deel=opnames'); // I09: a plain night link lands on the evening
    // On a phone the object header (U90) stands in for the night's head block.
    await visible(width===390 ? '#vRec .rnight>.objhead' : '#rnHead .rl-night');
    check(!/nog geen takes/i.test(await p.text(width===390 ? '#vRec .rnight>.objhead' : '#rnHead')),'shared chapters are not described as an empty session');
    check(await p.ev(`return location.pathname.endsWith('/opnames/sessie/${night}')`),'session opens the seeded rehearsal');
    await shot('night-'+width);
    await p.go('/opnames');
    const recordingSong=`#rList .rs-row[data-song="${song}"]`;
    await menu(recordingSong, width===390, 'Takes bekijken');
    check(!await nativeMenu(recordingSong), 'song recording row opens take actions');
    await visible('.pop.ctx button:focus');
    await enter();
    await visible('#vRec .sr-t [data-rp]');
    await menu('#vRec .sr-t [data-rp]', width===390, 'Meespelen');
    // The full index has its own row menu. Never copy the preview into
    // the popup. Keyboard and a stationary press must reach the same actions.
    await p.go('/overleg/inbox');
    const row=`#talkIndex a.tkix[href$="/overleg/${channel}"]`;
    await menu(row, width===390, 'Gesprek openen');
    check(await nativeMenu('#talkIndex input'), 'conversation search keeps native editing');
    check(!await nativeMenu('#talkIndex'), 'unoccupied panel offers the shell shortcuts');
    await visible('.pop.ctx');
    check(await p.ev(`return /Zoeken in Akkoord/.test(document.querySelector('.pop.ctx').textContent)`), 'background actions include search');
    await key(p,'Escape');
    check(!await nativeMenu(row), 'All conversations opens a channel menu');
    await visible('.pop.ctx [aria-haspopup=menu]');
    check(await p.ev(`const m=document.querySelector('.pop.ctx').textContent, line=${q(row)}.querySelector('.tkixl')?.textContent;
      return m.includes('Link kopiëren') && m.includes('nieuw tabblad') && m.includes('Meldingen van dit kanaal') && (!line || !m.includes(line))`),'channel menu preserves link actions without message text');
    await p.click('.pop.ctx [aria-haspopup=menu]');
    await visible('.pop.ctx [aria-current=true]');
    check(await p.ev(`const m=document.querySelector('.pop.ctx [aria-current=true]'),r=m.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1 && m.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`),
      'the current notification option is visible and receives pointer events at '+width);
    await shot('inbox-alerts-'+width);
    if(width===390) {
      check(await p.ev(`const sheets=[...document.querySelectorAll('.pop.ctx.sheet')].filter(s=>s.offsetWidth);
        return sheets.length===1 && !!sheets[0].querySelector('.ovBack[aria-label="Terug"]') && sheets[0].querySelectorAll('.ovClose').length===1`),
        'only the notification level is visible with one close and one back button');
      await p.click('.pop.ctx:not([hidden]) .ovBack');
      check(await p.ev(`return document.activeElement.matches('.pop.ctx [aria-haspopup=menu]')`),'Back restores the channel action');
      await enter();
      await visible('.pop.ctx [aria-current=true]');
    }
    await key(p,'Escape');
    check(await p.ev(`return document.activeElement.matches('.pop.ctx [aria-haspopup=menu]')`),'Escape from notification levels restores its trigger');
    await key(p,'Home');
    await enter();
    await visible('#tConv .cvf textarea');
    check(await p.ev(`return location.pathname.endsWith('/overleg/${channel}')`),'open leads to the chosen channel');
    const input='#tConv .cvf textarea';
    await focus(input);
    check(await nativeMenu(input),'composer keeps the native edit menu');
    await p.type(input,'Hoi @Ju');
    await visible('#tConv .mfpick:not([hidden]) [data-mfpick]');
    if (width===390) await p.click('#tConv .mfpick [data-mfpick]');
    else await enter();
    check(await p.ev(`return ${q(input)}.value.trim()==='Hoi @Jules'`),'chat mention picks Jules');
    await p.type(input,'');
    const msg='#tConv li[data-c] .cvbody';
    await visible(msg);
    await p.ev(`const r=document.createRange(),s=getSelection();r.selectNodeContents(${q(msg)});s.removeAllRanges();s.addRange(r)`);
    check(await nativeMenu(msg),'selected message text keeps native copying');
    await p.ev(`getSelection().removeAllRanges()`);
    check(!await nativeMenu(msg),'message offers its own actions');
    await visible('.pop.ctx');
    await key(p,'Escape');
  }
  // Planner → rehearsal → work list → song → stage.
  const day=await p.ev(`return (await (await fetch('/api/agenda/${rehearsal}')).json()).event.day`);
  await p.go('/planner/'+day.slice(0,7));
  const cell=`.pday[data-day="${day}"]`, answer=cell+' .pp[data-part=avond]';
  await visible(answer);
  check(await p.ev(`return [...document.querySelectorAll('.pday .pp')].every(b=>b.getBoundingClientRect().right<=b.parentElement.getBoundingClientRect().right+1 && (!b.querySelector('.cnt')||b.querySelector('.cnt').getBoundingClientRect().right<=b.getBoundingClientRect().right+1))`),'planner counts stay in their own day');
  await focus(cell+' .dn');
  check(!await nativeMenu(cell+' .dn'),'day number opens day actions');
  await visible('.pop.ctx button:focus');
  check(await p.ev(`return document.querySelector('.pop.ctx').textContent.includes('Dag openen')`),'day actions include opening the day');
  await key(p,'Escape');
  await focus(answer);
  await shot('planner');
  // A right click on a day part steps my answer back, a click forward again (S74).
  const mineWas = await p.ev(`return ${q(answer)}.dataset.mine`);
  // On a phone the part is a bar inside the day: nothing flips there.
  const desk = await p.ev(`return innerWidth>700`);
  const back = desk ? { '': 'niet', niet: 'misschien', misschien: 'kan', kan: '' }[mineWas] : mineWas;
  check(!await nativeMenu(answer) && await p.until(`return ${q(answer)}?.dataset.mine===${JSON.stringify(back)}`),`planner: a right click on a day part ${desk ? 'steps the answer back (S74)' : 'leaves the answer on a phone'}`);
  if (await p.ev(`return !!document.querySelector('.pop.ctx')`)) await key(p,'Escape');
  if (desk) { await p.click(answer); check(await p.until(`return ${q(answer)}?.dataset.mine===${JSON.stringify(mineWas)}`),'planner: a click on the part puts it forward again') }
  else await p.click(answer);
  await visible(cell+' .dn');
  await p.click(cell+' .dn');
  // The day sheet opens the appointment's page (K47), where the agenda lives.
  const agenda=`#inspB [data-afspraak="${rehearsal}"]`;
  await visible(agenda);
  await p.click(agenda);
  await focus('#rAdd');
  await p.type('#rAdd','Zomerregen');
  const add=`#rAddRes [data-add="${song}"]`;
  await visible(add);
  await p.click(add);
  const item='.ritem .jlinks';
  await visible(item);
  check(await nativeMenu('.ritem .rtitle a'),'rehearsal preserves native song link actions');
  await menu(item+' [data-a=work]',false,'Op mijn werklijst');
  await shot('agenda');
  await focus(item+' [data-a=work]');
  await enter();
  await visible('#toast .undo');
  await p.click('#toast .undo');
  const li=`#prWork li:has([data-wissel="${song}"])`;
  await visible(li+' [data-note]');
  check(await p.ev(`return document.querySelectorAll('${li}').length===2`),'rehearsal song and earlier section coexist on the work list');
  await menu(li+' [data-note]',false,'Notitie bewerken');
  await focus(li+' [data-note]');
  await enter();
  if (!await p.until(`return !!document.querySelector('.prnote-in')?.getClientRects().length`, 3000))
    console.log('FAIL diag note editor ' + JSON.stringify([await p.ev(`return [document.activeElement?.outerHTML?.slice(0,200), document.getElementById('toast')?.textContent, location.pathname]`), (await import('./cdp.mjs')).errors]).replace(/\n/g, ' '));
  await visible('.prnote-in');
  check(await nativeMenu('.prnote-in'),'work note keeps native editing');
  await key(p,'Escape');
  check(await p.ev(`return document.activeElement.matches('#prWork [data-note]')`),'cancel returns to the note trigger');
  await enter();
  await key(p,'Tab');
  check(await p.ev(`return document.activeElement.matches('#prWork [data-note]')`),'tab reaches the next control after editing');
  await shot('practice');
  await focus(li+' .prq-a');
  await enter();
  await visible('#sStage');
  await p.click('#sStage');
  await visible('#stageNav:not([hidden]) #stageX');
  await shot('stage');
  check(await p.ev(`const b=document.querySelector('#stageX'),r=b.getBoundingClientRect();return r.top>=0 && r.right<=innerWidth+1 && b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`),'stage exit is on screen and tappable',await p.ev(`const b=document.querySelector('#stageX'),r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {iw:innerWidth,ih:innerHeight,r:[r.left,r.top,r.right,r.bottom].map(Math.round),hit:hit&&(hit.id||hit.className||hit.localName),hitParent:hit?.parentElement?.id}`));
  await key(p,'Escape');
  check(await p.until(`return document.getElementById('stage').hidden`),'Escape exits the stage');
}
run().then(()=>finish()).catch(e=>{ console.log(e.stack); finish(e) });
