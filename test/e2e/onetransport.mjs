// One audio transport (S94, A1 proposal 2H): a take playing in the dock and a
// player on the page never sound together. Starting one source stops the
// other, both ways. The dock source is a generated tone played through the
// shared transport, so the check needs no fixture of its own.
import { check } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';

// In the page: is the page's own player (inside `root`) sounding? A native
// <audio> counts by itself; an <ak-preview> counts while it is the current
// source of the transport and the transport plays.
const PAGE = sel => `const r=document.querySelector(${JSON.stringify(sel)});if(!r)return false;
  const au=r.matches('audio')?r:r.querySelector('audio');if(au)return !au.paused;
  const pv=r.matches('ak-preview')?r:r.querySelector('ak-preview');const ra=document.getElementById('recAudio');
  return !!pv&&pv.hasAttribute('data-current')&&!!ra&&!ra.paused`;
const DOCK = `const ra=document.getElementById('recAudio');return !!ra&&!ra.paused&&!!window.__s94dock&&ra.dataset.src===window.__s94dock`;
// Tap the page's player: its play button, or play() on a native element.
const TAP = sel => `const r=document.querySelector(${JSON.stringify(sel)});
  const b=r.matches('button')?r:r.querySelector('ak-preview button[data-listen]');if(b){b.click();return 1}
  const au=r.matches('audio')?r:r.querySelector('audio');au.muted=true;try{await au.play()}catch{}return 1`;
const START_DOCK = `${MAKE_WAV}
  if(!window.__s94dock)window.__s94dock=URL.createObjectURL(new Blob([b],{type:'audio/wav'}));
  let d=document.getElementById('s94dock');
  if(!d){d=document.createElement('ak-preview');d.id='s94dock';Object.assign(d.dataset,{url:window.__s94dock,title:'Take in het dock',context:'Dock'});
    d.style.cssText='position:fixed;left:-9999px;top:0';document.body.append(d)}
  d.querySelector('button[data-listen]').click();return 1`;

/** label: the surface; root: the player's container; opts.playing: an
 * expression for a page source that is not an element (Knip's audition). */
export async function oneTransport(p, label, root, opts = {}) {
  const playing = opts.playing ?? PAGE(root);
  await p.ev(START_DOCK);
  const dock = await p.until(DOCK, 6000);
  check(!!dock, `${label}: a take plays in the dock first`);
  await p.ev(opts.tap ?? TAP(root));
  const one = await p.until(`return (()=>{${playing}})()&&!(()=>{${DOCK}})()`, 4000);
  check(!!one, `${label}: starting the page's player stops the take in the dock`,
    await p.ev(`return {page:(()=>{${playing}})(),dock:(()=>{${DOCK}})()}`));
  await p.ev(START_DOCK);
  const back = await p.until(`return (()=>{${DOCK}})()&&!(()=>{${playing}})()`, 1500);
  check(!!back, `${label}: starting the dock again stops the page's player`,
    await p.ev(`return {page:(()=>{${playing}})(),dock:(()=>{${DOCK}})()}`));
  await p.ev(`document.getElementById('s94dock')?.remove();const ra=document.getElementById('recAudio');ra&&ra.pause();return 1`);
}
