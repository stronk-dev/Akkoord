// Real pointer paths back to the chosen section. The tab strip, mobile
// section list, avatar and folded rail go through the production handlers.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite, second, bin, db] = process.argv.slice(2);
const p = await page(base);
const q = JSON.stringify;
let width;
const rail = name => `nav.rail a[data-nav=${name}]`;
async function click(selector, label = '') {
  const pos = await p.until(`const el=[...document.querySelectorAll(${q(selector)})].find(e=>e.offsetWidth && e.textContent.trim().startsWith(${q(label)}));
    if(!el)return;
    el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
    // A page still loading shifts its controls between press and release (the press then lands on one
    // control and the release on another): only take a spot that held still for a moment.
    await new Promise(f=>setTimeout(f,120));
    const s=el.getBoundingClientRect();
    if(Math.abs(s.left-r.left)>1||Math.abs(s.top-r.top)>1)return;
    return el.contains(document.elementFromPoint(x,y)) && {x,y}`);
  if (!pos) throw Error(`${width}: cannot reach ${selector} ${label} on ${await p.ev('return location.pathname')}`);
  for (const type of ['mousePressed','mouseReleased']) await p.send('Input.dispatchMouseEvent',{ type, ...pos, button:'left',clickCount:1 });
}
async function at(path, selector) {
  const ok = await p.until(`return location.pathname.endsWith(${q(path)}) && document.querySelector(${q(selector)})?.offsetWidth>0`);
  const state = await p.ev('return location.pathname+location.search');
  // On a miss, say what the pointer hit and how the address changed.
  check(ok, `${width}: ${path} renders ${selector}`, state);
  if (!ok) for (const line of await p.ev('return (window.__trail||[]).slice(-30)').catch(() => [])) console.log('Error: trail ' + line);
  if (!ok) throw Error(`Expected ${path}, got ${state}`);
}
async function leave() {
  await click(rail('liedjes'));
  await at('/liedjes','#vSongs.active');
}
async function open(name) {
  if (name==='agenda') return click(rail(width<=700?'agenda':'planner'));
  // The phone bar's third slot holds Oefenen or the Scene (E51): the other one is under Meer.
  const inBar = name !== 'ik' && await p.ev(`const a=document.querySelector(${q(rail(name))});return !!a&&getComputedStyle(a).display!=='none'`);
  if (width>700 || inBar) return click(rail(name));
  await click(name==='ik'?'#whoBtn':'#railMore');
  await sleep(220);
  await click('[role=menu] [role=menuitem]', {ik:'Mira',band:'Band',oefenen:'Oefenen',scene:'Scene'}[name]);
}
// A trail of pointer events and address changes, for the failure detail.
await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const t=window.__trail=[],at=()=>Math.round(performance.now());
  const d=e=>e instanceof Element?e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(e.dataset?.agseg?'[agseg='+e.dataset.agseg+']':'')+(e.isConnected?'':'(detached)'):String(e);
  let down=null;
  for(const k of ['mousedown','mouseup','click'])addEventListener(k,e=>{if(k==='mousedown')down=e.target;
    t.push(at()+' '+k+' '+d(e.target)+(k==='click'&&e.defaultPrevented?' prevented':'')+(k==='mouseup'?' down:'+d(down)+(down===e.target?' same':' other'):''))},true);
  new MutationObserver(ms=>{for(const m of ms){const r=[...m.removedNodes].filter(n=>n.nodeType===1).map(d);if(r.length)t.push(at()+' removed '+r.join(',')+' from '+d(m.target))}})
    .observe(document,{childList:true,subtree:true});
  for(const k of ['pushState','replaceState']){const f=history[k];history[k]=function(...a){t.push(at()+' '+k+' '+a[2]);return f.apply(this,a)}}
  addEventListener('popstate',()=>t.push(at()+' popstate '+location.pathname));})()` });
try {
  await p.join(invite, 'Mira');
  const account = await p.ev("return (await (await fetch('/api/me')).json()).account");
  for (width of [390,1440]) {
    const phone = width===390;
    await p.size(width, phone ? 844 : 900);
    await p.go('/b/wolven/agenda');
    await at('/agenda','#vAgenda.active [data-agseg=komend][aria-selected=true]');
    await click('#vAgenda [data-agseg=maand]');
    await at('/planner','#vPlan.active #plGrid .pday');
    await leave();
    await open('agenda');
    await at('/planner','#vPlan.active [data-agseg=maand][aria-selected=true]');
    await click('#plHead [data-agseg=geweest]');
    await at('/agenda/geweest','#vAgenda.active #gw');
    await leave();
    await open('agenda');
    await at('/agenda/geweest','#vAgenda.active #gw');
    await p.ev('history.back()');
    await at('/liedjes','#vSongs.active');
    await p.ev('history.forward()');
    await at('/agenda/geweest','#vAgenda.active #gw');
    if (phone) {
      await click('#vAgenda [data-agseg=sets]');
      await at('/setlijsten','#vSets.active .agseg [data-agseg=sets][aria-selected=true]');
      await leave();
      await open('agenda');
      await at('/setlijsten','#vSets.active .agseg [data-agseg=sets][aria-selected=true]');
    }
    await click('.view.active [data-agseg=komend]');
    await leave();
    await open('agenda');
    await at('/agenda','#vAgenda.active [data-agseg=komend][aria-selected=true]');

    await open('band');
    await click(phone?'#bSecs [data-tab=leden]':'#bTabs [data-tab=leden]');
    await at('/band/leden','#vBand.active #bBand');
    await leave();
    await open('band');
    await at('/band/leden','#vBand.active #bBand');
    await click(phone?'#bBack a':'#bTabs [data-tab=overzicht]');
    await at('/band','#vBand.active #bBand');

    await open('ik');
    await click(phone?'#ikSecs [data-tab=agenda]':'#ikTabs [data-tab=agenda]');
    await at('/ik/agenda','#vIk.active #ikAgenda h2');
    await leave();
    await open('ik');
    await at('/ik/agenda','#vIk.active #ikAgenda h2');
    await click(phone?'#ikBack a':'#ikTabs [data-tab=overzicht]');
    await at('/ik','#vIk.active #ikOverview');

    await open('scene');
    await click('#scTabs [data-tab=gids]');
    await click('#scGuide [data-tab=bands]');
    await at('/scene/bands','#vScene.active #scGuide .on[data-tab=bands]');
    await leave();
    await open('scene');
    await at('/scene/bands','#vScene.active #scGuide .on[data-tab=bands]');
    await click('#scTabs [data-tab=voorjou]');
    await at('/scene','#vScene.active #scTabs .on[data-tab=voorjou]');

    await open('oefenen');
    await click('#vPrac [data-tab=wissels]');
    await at('/oefenen','#vPrac.active #prWissel');
    await leave();
    await open('oefenen');
    await at('/oefenen','#vPrac.active #prWissel');
    await p.go('/b/wolven/oefenen?lijst=1');
    await at('/oefenen','#vPrac.active #prLijst');
    await click('#vPrac [data-tab=lijst]');
  }

  // A tap that lands while the month is still loading. The planner draws its
  // header with the tab strip at once and again when its answer arrives; a
  // press on Geweest before that answer and the release after it must still
  // open Geweest (under load this redraw split the tap and the tab was lost).
  width = 390; await p.size(390, 844);
  await p.go('/b/wolven/agenda');
  await at('/agenda','#vAgenda.active [data-agseg=komend][aria-selected=true]');
  // The gate holds every month answer in this document and in a new one,
  // whether the tab switches in place or loads the planner page.
  const gate = `const send=window.fetch;let open;const gate=new Promise(r=>open=r);window.__open=open;window.__held=0;
    window.fetch=async(input,init)=>{const u=String(input?.url||input);if(/planner[?]from=/.test(u)&&!/upcoming=/.test(u)){window.__held++;await gate}return send(input,init)}`;
  const { identifier } = await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `if(sessionStorage.getItem('akHold')){${gate}}` });
  await p.ev(`sessionStorage.setItem('akHold','1');${gate}`);
  await click('#vAgenda [data-agseg=maand]');
  const tab = await p.until(`const el=document.querySelector('#vPlan.active #plHead [data-agseg=geweest]');
    if(!el?.offsetWidth||!window.__held)return;const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
  check(!!tab, '390: the month tab strip shows while the planner answer is held', await p.ev(`return location.pathname+' held '+window.__held+' strip '+!!document.querySelector('#plHead [data-agseg=geweest]')`));
  await p.ev("sessionStorage.removeItem('akHold')");
  await p.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  if (!tab) throw Error('The month strip did not show while its answer was held');
  await p.ev("document.querySelector('#plHead .plnav').dataset.before='1';document.querySelector('#plHead nav.agseg').__kept=1");
  await p.send('Input.dispatchMouseEvent', { type:'mousePressed', ...tab, button:'left', clickCount:1 });
  await p.ev('window.__open()');
  check(await p.until("return !document.querySelector('#plHead .plnav[data-before]')"), '390: the planner redrew its header after the answer');
  check(await p.ev("return document.querySelector('#plHead nav.agseg')?.__kept===1"), '390: the tab strip stayed the same element through the redraw');
  await p.send('Input.dispatchMouseEvent', { type:'mouseReleased', ...tab, button:'left', clickCount:1 });
  await at('/agenda/geweest','#vAgenda.active #gw');
  width = 1440; await p.size(1440, 900);

  // A new document must retain the choice. A direct link still opens what
  // it names, and a second workspace starts with its own defaults.
  await open('agenda');
  await click('#vAgenda [data-agseg=maand]');
  await at('/planner','#vPlan.active #plGrid .pday');
  await p.go('/b/wolven/agenda');
  await at('/agenda','#vAgenda.active [data-agseg=komend][aria-selected=true]');
  await leave();
  await open('agenda');
  await at('/planner','#vPlan.active #plGrid .pday');
  await p.go(second.replace(base,''));
  await p.until("return document.getElementById('inbT').textContent.includes('Meedoen als')");
  await p.age16();
  await p.click('#inbA .pri');
  check(await p.until("return location.pathname.startsWith('/b/koperkapel/') && document.querySelector('#bandBtn .bn')?.textContent==='Koperkapel'"), 'same account joins another band');
  await open('agenda');
  await at('/koperkapel/agenda','#vAgenda.active [data-agseg=komend][aria-selected=true]');
  await p.go('/b/wolven/liedjes');
  await open('agenda');
  await at('/wolven/planner','#vPlan.active #plGrid .pday');

  execFileSync(bin,['admin','grant','-account',String(account),'-data',db]);
  await p.go('/b/wolven/liedjes');
  await click('#admBtn');
  await click('#admTab-inrichten');
  await click('.admsubs [data-view=email]');
  await at('/beheer','#vAdmin.active .admsubs [data-view=email][aria-current=page]');
  await leave();
  await click('#admBtn');
  await at('/beheer','#vAdmin.active .admsubs [data-view=email][aria-current=page]');
  finish();
} catch (error) { finish(error) }
