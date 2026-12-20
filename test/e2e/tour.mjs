// First visit with an empty library, then as a new member of an active band.
// No animation sleeps: each step announces itself after the real route has drawn.
import { page, check, finish } from './cdp.mjs';
import { mkdirSync, readFileSync } from 'node:fs';

const [base, founder, member] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, {recursive:true});
const start = '#jdBegin [data-tour-start]';
const present = sel => `return !!document.querySelector(${JSON.stringify(sel)})?.getClientRects().length`;
const click = async (p, sel) => {
  if (!await p.until(present(sel), 8000)) throw Error('Missing '+sel+' on '+await p.ev('return location.pathname'));
  await p.click(sel);
};
async function step(p, name, lang, width) {
  const cat = JSON.parse(readFileSync(new URL('../../web/i18n/'+lang+'.json',import.meta.url)));
  const ok = await p.until(`const d=document.querySelector('#appTour[open][data-step="${name}"]');
    if(!d||d.querySelector('[data-next]').disabled)return false;
    const a=document.querySelector('.view.active [data-tour="${name}"]')?.getBoundingClientRect();
    const card=d.querySelector('section'), b=card.getBoundingClientRect(), r=d.querySelector('.tourTarget').getBoundingClientRect();
    return a?.width>0 && a.left>=r.left-1 && a.right<=r.right+1 && a.top>=r.top-1 && a.bottom<=r.bottom+1 &&
      a.left>=0 && a.right<=innerWidth+1 && a.top>=0 && a.bottom<=innerHeight+1 &&
      b.left>=0 && b.right<=innerWidth+1 && b.top>=0 && b.bottom<=innerHeight+1 && card.scrollWidth<=card.clientWidth+1 &&
      (b.top>=r.bottom||b.bottom<=r.top) && d.querySelector('[data-skip]').textContent===${JSON.stringify(cat['tour.skip'])} &&
      [...d.querySelectorAll('button')].every(e=>e.offsetHeight>=44) && !document.querySelector('#plAudio, #recNow.np-along')`, 8000);
  check(!!ok, lang+' '+width+' '+name+' highlights a real control with readable actions and no player',
    ok ? undefined : await p.ev(`return [location.pathname,document.querySelector('#appTour')?.textContent?.trim().slice(0,330)]`));
  if (shots) await p.shot(`${shots}/tour-${lang}-${width}-${name}.png`);
}
async function replay(p, lang, width, empty) {
  const ua = await p.ev('return navigator.userAgent');
  await p.send('Emulation.setUserAgentOverride',{userAgent:ua,acceptLanguage:lang});
  await p.size(width,width===390?844:900);
  await p.go('/ik');
  check(await p.until(`return document.documentElement.lang==='${lang}' && !!document.querySelector('#ikTour:not([hidden])')`),'Ik offers the tour in '+lang);
  await click(p,'#ikTour');
  await step(p,empty?'add':'songs',lang,width);
  if (!empty) { await click(p,'#appTour [data-next]'); await step(p,'along',lang,width) }
  await click(p,'#appTour [data-next]');
  await step(p,'sets',lang,width);
  await click(p,'#appTour [data-next]');
  await step(p,'calendar',lang,width);
  await click(p,'#appTour [data-next]');
  check(await p.until(`return !document.querySelector('#appTour')&&!!document.querySelector('#vIk.active #ikTour')`),'finish returns to Ik');
}
try {
  const a=await page(base), b=await page(base);
  await a.size(390,844);
  await a.join(founder,'Merel');
  check(await a.until(present(start)) && await a.ev('return !document.querySelector("#appTour")'), 'a founder chooses whether to start');
  await click(a,start);
  await step(a,'add','nl',390);
  await click(a,'#appTour [data-next]');
  await step(a,'sets','nl',390);
  await click(a,'#appTour [data-prev]');
  await step(a,'add','nl',390);
  await click(a,'#appTour [data-skip]');
  check(await a.until(`return !!document.querySelector('#vToday.active #jdBegin')&&!document.querySelector('#appTour,${start}')`),'skip returns to the founder’s tasks');
  await replay(a,'de',1440,true);
  check(await a.ev(`const list=await (await fetch('/api/songs')).json();return Array.isArray(list)&&!list.length`),'tour did not create an example song');
  const song = await a.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:'Title: Riet langs de rivier\\nKey: C\\n\\n[Intro]\\nC G\\n'})})).json()).id`);
  check(!!song,'band has a sheet');
  await b.size(390,844);
  await b.join(member,'Noa');
  check(await b.until(present(start)) && await b.ev(`const r=document.querySelector('#jdBegin [data-kind=recovery]')?.getBoundingClientRect();return r&&r.bottom<=document.querySelector('nav.rail').getBoundingClientRect().top+1`),'the first-week recovery task remains above the phone bar');
  await click(b,start);
  await step(b,'songs','nl',390);
  await click(b,'#appTour [data-next]');
  await step(b,'along','nl',390);
  await b.ev('document.getElementById("appTour").requestClose()');
  check(await b.until(`return !document.querySelector('#appTour')&&!!document.querySelector('#vToday.active #jdBegin')`),'cancelling returns to Vandaag');
  await b.go('/liedjes/'+song);
  check(await b.until(`const button=document.querySelector('#sLinks [data-play]');
    return button?.offsetWidth>=44 && button.offsetHeight>=44 && !document.querySelector('#appTour')`),
    'Meespelen stays available for the metronome on a song without recordings outside the tour');
  await replay(b,'fr',390,false);
  await replay(b,'en',1440,false);
  finish();
} catch (e) { finish(e) }
