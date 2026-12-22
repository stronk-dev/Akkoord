// Keyboard walk shared by keyboard.mjs and the audit crawler (O23).
//
// It answers one question: does Tab reach every control of the page that Tab
// should reach? The expected stops follow the platform, not a selector count:
//   - a control is a Tab stop when it is shown, not disabled, not inert and
//     its tabIndex is 0 or more (a tabindex="-1" item of a roving group, a
//     tablist or a menu, is reached with the arrow keys, not with Tab);
//   - a radio group is one stop (the arrow keys move inside it);
//   - a control inside a closed <details> (content-visibility: hidden) or
//     any other hidden subtree is no stop until it is opened;
//   - a control with stops of its own (a date or time field's parts, an
//     audio or video player's buttons, an iframe) keeps document.activeElement
//     on itself while Tab moves inside it, so a repeat of the element that
//     already has focus is an inner stop, not the end of the walk.
// The walk ends when focus comes back to an element it saw before (the page
// wrapped) or after enough stops. Every expected stop that Tab never reached
// is listed, so a finding names the control and not only a count.

// Marks the expected stops with data-kw (a stable key) and returns them.
export const KEYWALK_EXPECT = (scope) => String.raw`
const scope=${scope ? `document.querySelector(${JSON.stringify(scope)})||document.body` : `document.querySelector('.view.active')||document.body`};
const shown=e=>{if(!e||!e.isConnected)return false;if(!e.getClientRects().length)return false;if(e.checkVisibility&&!e.checkVisibility({visibilityProperty:true}))return false;const s=getComputedStyle(e);return s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('[hidden],[inert]')};
const desc=e=>{const t=(e.getAttribute('aria-label')||e.innerText||e.value||e.getAttribute('placeholder')||e.name||'').replace(/\s+/g,' ').trim().slice(0,40);
  const c=typeof e.className==='string'&&e.className.trim()?'.'+e.className.trim().split(/\s+/).slice(0,2).join('.'):'';const at=e.parentElement?.closest('[id]');
  return e.tagName.toLowerCase()+(e.type&&e.tagName==='INPUT'?'['+e.type+']':'')+(e.id?'#'+e.id:c)+(e.name&&!e.id?'[name='+e.name+']':'')+(t?' "'+t+'"':'')+(at&&!e.id?' in #'+at.id:'')};
const cand=[...document.querySelectorAll('a[href],button,input,select,textarea,summary,iframe,audio[controls],video[controls],[contenteditable=""],[contenteditable=true],[tabindex]')];
const out=[];const groups=new Map();let n=0;
for(const e of cand){
  if(e.type==='hidden'||!shown(e)||e.matches(':disabled')||e.tabIndex<0)continue;
  if(e.closest('dialog:not([open])'))continue;
  if(!e.dataset.kw)e.dataset.kw='k'+(++n)+'_'+Math.random().toString(36).slice(2,6);
  const inScope=scope.contains(e);
  if(e.type==='radio'&&e.name){const g=(e.form?'f':'d')+':'+e.name;if(!groups.has(g)){groups.set(g,[]);out.push({k:e.dataset.kw,g,d:desc(e)+' (radio group)',inScope})}groups.get(g).push(e.dataset.kw);continue}
  out.push({k:e.dataset.kw,d:desc(e),inScope});
}
for(const o of out)if(o.g){o.keys=groups.get(o.g)}
// Controls taken out of the Tab order (tabindex="-1") outside a composite
// widget whose arrow keys reach them, and outside an aria-hidden honeypot.
for(const e of document.querySelectorAll('a[href],button,input,select,textarea,summary')){
  if(e.type==='hidden'||e.type==='radio'||!shown(e)||e.matches(':disabled')||e.tabIndex>=0)continue;
  if(e.closest('[role=tablist],[role=menu],[role=menubar],[role=radiogroup],[role=listbox],[role=toolbar],[role=grid],[role=tree],[aria-hidden=true],dialog:not([open])'))continue;
  out.push({k:'',d:desc(e)+' (tabindex -1)',inScope:scope.contains(e),untabbable:true});
}
// A disabled control whose data-tip explains it: disabled takes it out of
// Tab, so a keyboard or screen-reader user never reads why (aria-disabled
// with the tip on focus keeps it reachable).
for(const e of document.querySelectorAll('button:disabled,input:disabled,select:disabled,textarea:disabled')){
  if(e.type==='hidden'||!shown(e)||e.closest('fieldset:disabled'))continue;
  const tip=e.closest('[data-tip]');if(!tip||(tip!==e&&tip.tagName!=='LABEL'))continue;
  out.push({k:'',d:desc(e)+' (disabled, tip "'+tip.dataset.tip.slice(0,40)+'")',inScope:scope.contains(e),hiddenTip:true});
}
return out;`;

const FOCUSED = String.raw`
let e=document.activeElement;if(!e||e===document.body||e===document.documentElement)return null;
if(!e.dataset.kw)e.dataset.kw='x'+Math.random().toString(36).slice(2,8);
const s=getComputedStyle(e);
const t=(e.getAttribute('aria-label')||e.innerText||e.id||e.tagName).replace(/\s+/g,' ').trim().slice(0,40);
return {k:e.dataset.kw,d:e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+' "'+t+'"',ring:(s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>0)||s.boxShadow!=='none'};`;

const key = async (p, k, code, vk, shift) => {
  const modifiers = shift ? 8 : 0;
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};

// tabWalk(p, { scope }) → { expected, reached, missed, stops, inner, ring, end }
//   expected: the stops Tab should reach in the scope (default the active view)
//   missed:   those it never reached, described
//   untabbable: controls in the scope that tabindex=-1 keeps out of Tab
//             outside a widget with arrow keys (a tablist, a menu, …)
//   hiddenTips: disabled controls whose data-tip says why, out of Tab's reach
//   stops:    distinct elements focused, inner: repeats inside one control
//   end:      'wrapped' (focus came back), 'cap' (still moving) or 'lost'
export async function tabWalk(p, opts = {}) {
  const expected = await p.ev(KEYWALK_EXPECT(opts.scope));
  const want = expected.filter(e => e.inScope && !e.untabbable && !e.hiddenTip);
  const untabbable = expected.filter(e => e.inScope && e.untabbable).map(e => e.d);
  const hiddenTips = expected.filter(e => e.inScope && e.hiddenTip).map(e => e.d);
  await p.ev(`document.activeElement?.blur();window.scrollTo(0,0)`).catch(() => {});
  const seen = new Set(), order = []; let prev = '', inner = 0, run = 0, nulls = 0, ring = 0, end = 'cap';
  const cap = Math.min(400, expected.length * 2 + 30);
  for (let i = 0; i < cap; i++) {
    await key(p, 'Tab', 'Tab', 9);
    const f = await p.ev(FOCUSED).catch(() => null);
    if (!f) { if (++nulls > 3) { end = 'lost'; break } continue }
    nulls = 0;
    if (f.k === prev) { inner++; if (++run > 30) { end = 'stuck'; break } continue } // a part of the same control
    run = 0;
    if (seen.has(f.k)) { end = 'wrapped'; break }
    seen.add(f.k); order.push(f.d); prev = f.k; if (f.ring) ring++;
  }
  const hit = e => e.keys ? e.keys.some(k => seen.has(k)) : seen.has(e.k);
  const missed = want.filter(e => !hit(e)).map(e => e.d);
  return { expected: want.length, reached: want.length - missed.length, missed, untabbable, hiddenTips, stops: seen.size, inner, ring, end, order };
}
