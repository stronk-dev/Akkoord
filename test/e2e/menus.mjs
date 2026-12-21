// Shared checks for the one menu and modal primitive (core.ts openMenu/modal):
// anchored to the trigger, inside the viewport, themed from the tokens,
// keyboard navigation and focus return. Used by bands.mjs.
import { check, sleep } from './cdp.mjs';

export const WIDTHS = [[1440, 900, 'desktop'], [1024, 768, 'iPad'], [390, 844, 'phone']];
export const THEMES = ['dark', 'light'];

const KEYS = { ArrowDown: 40, ArrowUp: 38, ArrowRight: 39, ArrowLeft: 37, Escape: 27, Home: 36, End: 35, Enter: 13, Tab: 9 };
/** A real key press (CDP), so focus and keydown go where a person's would. */
export async function key(P, k) {
  const code = KEYS[k];
  await P.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: code });
  await P.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code });
  await sleep(60);
}
export const theme = (P, t) => P.ev(`document.documentElement.dataset.theme=${JSON.stringify(t)}`);

// In the page: relative luminance and contrast of computed colours, and a token resolved through a probe element.
const LUM = `const rgb=c=>{const m=c.match(/[\\d.]+/g).map(Number);return m};
  const lum=c=>{const [r,g,b]=rgb(c).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
  const contrast=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
  const token=(v,host)=>{const p=document.createElement('div');p.style.background='var('+v+')';(host||document.body).append(p);const c=getComputedStyle(p).backgroundColor;p.remove();return c};`;

/** The open menu (the last one: a submenu if any) and its geometry, colours and focus. */
export const menuState = P => P.ev(`${LUM}
  const ms=[...document.querySelectorAll('.pop.ctx')];if(!ms.length)return null;const m=ms[ms.length-1];
  const r=m.getBoundingClientRect(),cs=getComputedStyle(m),bg=cs.backgroundColor;
  const items=[...m.querySelectorAll(':scope>button')];
  const low=Math.min(...items.map(b=>contrast(getComputedStyle(b).color,bg)), ...[...m.querySelectorAll('.small,.ctxh,kbd')].map(e=>contrast(getComputedStyle(e).color,getComputedStyle(e).backgroundColor==='rgba(0, 0, 0, 0)'?bg:getComputedStyle(e).backgroundColor)));
  // Rows line up: every label starts at the same x, every key hint ends at the same x.
  const lx=new Set(items.map(b=>Math.round(b.querySelector('.mi-l').getBoundingClientRect().left)));
  const kx=new Set([...m.querySelectorAll(':scope>button kbd')].map(k=>Math.round(k.getBoundingClientRect().right)));
  return {n:ms.length,box:{l:r.left,t:r.top,r:r.right,b:r.bottom},vw:innerWidth,vh:innerHeight,bg,card:token('--card'),line:token('--line'),border:cs.borderTopColor,
    z:+cs.zIndex,bgLum:lum(bg),low,labelsX:lx.size,kbdX:kx.size,role:m.getAttribute('role'),
    focus:document.activeElement?.closest('.pop.ctx')===m?items.indexOf(document.activeElement):-1,count:items.length,
    topOf:document.elementFromPoint(r.left+r.width/2,r.top+8)?.closest('.pop.ctx')===m}`);

/** Opens a menu from its trigger and checks it at one size and theme. open() must open it; sel: the trigger. */
export async function checkMenu(P, name, sel, open, { align = 'start', w, t } = {}) {
  const tag = `${name} (${w}, ${t})`;
  await open();
  const s = await P.until(`return document.querySelector('.pop.ctx')&&1`, 3000) && await menuState(P);
  if (!s) { check(false, `${tag}: opens`); return null }
  const a = await P.ev(`const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom}`);
  const inside = s.box.l >= 0 && s.box.t >= 0 && s.box.r <= s.vw + 0.5 && s.box.b <= s.vh + 0.5;
  check(inside, `${tag}: inside the viewport`, s);
  const below = Math.abs(s.box.t - (a.b + 6)) <= 2, above = Math.abs(s.box.b - (a.t - 6)) <= 2;
  const edge = align === 'end' ? Math.abs(s.box.r - a.r) <= 2 : Math.abs(s.box.l - a.l) <= 2;
  const clamped = s.box.l <= 7 || s.box.r >= s.vw - 7; // pushed in from a viewport edge
  if (w === 'phone') {
    check(s.box.l === 0 && s.box.r === s.vw && s.box.b === s.vh && s.box.b - s.box.t <= s.vh * .7 + 1,
      `${tag}: full-width sheet leaves room above it`, s.box);
  } else check((below || above) && (edge || clamped), `${tag}: anchored to its trigger (${align})`, { menu: s.box, trigger: a });
  check(s.bg === s.card && s.border === s.line, `${tag}: background and border are the --card and --line tokens`, s);
  check(t === 'dark' ? s.bgLum < 0.1 : s.bgLum > 0.6, `${tag}: a ${t} background in the ${t} theme`, s.bgLum);
  check(s.low >= 3, `${tag}: every row is readable (contrast ≥ 3)`, s.low);
  check(s.labelsX === 1 && s.kbdX <= 1, `${tag}: labels in one column, key hints right-aligned`, s);
  check(s.topOf && s.z >= 60, `${tag}: above the top bar, rail and panels`, s.z);
  check(await P.ev(`return document.querySelector(${JSON.stringify(sel)}).getAttribute('aria-expanded')`) === 'true', `${tag}: trigger says it is expanded`);
  return s;
}

/** Keyboard: first item focused, arrows wrap, Home/End, Esc closes and gives focus back to the trigger. */
export async function checkKeys(P, name, sel) {
  const s0 = await menuState(P);
  check(s0.focus === 0, `${name}: first item focused`, s0.focus);
  await key(P, 'ArrowDown');
  check((await menuState(P)).focus === Math.min(1, s0.count - 1), `${name}: ArrowDown moves on`);
  await key(P, 'End');
  check((await menuState(P)).focus === s0.count - 1, `${name}: End goes to the last item`);
  await key(P, 'ArrowDown');
  check((await menuState(P)).focus === 0, `${name}: ArrowDown wraps to the first`);
  await key(P, 'ArrowUp');
  check((await menuState(P)).focus === s0.count - 1, `${name}: ArrowUp wraps to the last`);
  await key(P, 'Escape');
  check(!(await P.ev(`return !!document.querySelector('.pop.ctx')`)), `${name}: Esc closes`);
  check(await P.ev(`return document.activeElement===document.querySelector(${JSON.stringify(sel)})&&document.activeElement.getAttribute('aria-expanded')==='false'`), `${name}: Esc gives focus back to the trigger`);
}

/** A click outside closes; a second click on the trigger closes instead of reopening. */
export async function checkDismiss(P, name, sel, open) {
  // Let a size or theme change just before settle: a late resize event closes an open menu (by design).
  await P.ev(`await new Promise(r=>{requestAnimationFrame(()=>requestAnimationFrame(r));setTimeout(r,1000)})`);
  await sleep(250);
  await open();
  await P.until(`return !!document.querySelector('.pop.ctx')`, 3000);
  await sleep(150); // the outside-click listener is attached on the next task
  const c = await P.ev(`const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
  const click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await P.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(120) };
  check(await P.ev(`return !!document.querySelector('.pop.ctx')`), `${name}: stays open until clicked`);
  await click(c.x, c.y);
  check(!(await P.ev(`return !!document.querySelector('.pop.ctx')`)), `${name}: clicking the trigger again closes it`);
  await click(c.x, c.y);
  check(await P.until(`return !!document.querySelector('.pop.ctx')`, 2000), `${name}: and opens it again`);
  const vw = await P.ev(`return innerWidth`);
  await click(vw / 2, (await P.ev(`return innerHeight`)) - 120);
  check(!(await P.ev(`return !!document.querySelector('.pop.ctx')`)), `${name}: a click outside closes it`);
  await P.ev(`document.querySelectorAll('.pop.ctx').forEach(m=>m.remove())`);
}

/** The shared modal (core.ts modal): themed, inside the viewport, label above a full-width field,
 *  a bottom sheet on a phone; Esc closes and focus returns. */
export async function checkModal(P, name, { w, t, back }) {
  const tag = `${name} (${w}, ${t})`;
  await P.until(`return !!document.querySelector('dialog.dlg[open]')`, 3000);
  const s = await P.ev(`${LUM}const d=document.querySelector('dialog.dlg[open]'),r=d.getBoundingClientRect(),cs=getComputedStyle(d);
    const f=d.querySelector('.dlgf'),i=d.querySelector('.dlgf input'),l=d.querySelector('.dlgf span'),form=d.querySelector('form');
    const ir=i?.getBoundingClientRect(),lr=l?.getBoundingClientRect(),fr=form.getBoundingClientRect(),cst=getComputedStyle(form);
    return {box:{l:r.left,t:r.top,r:r.right,b:r.bottom},vw:innerWidth,vh:innerHeight,bg:cs.backgroundColor,tok:token('--bg',d),bgLum:lum(cs.backgroundColor),
      text:contrast(cs.color,cs.backgroundColor),
      field:!i||(Math.abs(ir.left-lr.left)<1&&ir.top>=lr.bottom-1&&Math.abs(ir.width-(fr.width-parseFloat(cst.paddingLeft)-parseFloat(cst.paddingRight)))<2),
      sheet:Math.abs(r.bottom-innerHeight)<2&&Math.abs(r.width-innerWidth)<2}`);
  check(s.box.l >= 0 && s.box.t >= 0 && s.box.r <= s.vw + 0.5 && s.box.b <= s.vh + 0.5, `${tag}: inside the viewport`, s);
  check(s.bg === s.tok && (t === 'dark' ? s.bgLum < 0.1 : s.bgLum > 0.6) && s.text >= 7, `${tag}: themed from --bg and --ink`, s);
  check(s.field, `${tag}: label above a full-width field`, s);
  check(w === 'phone' ? s.sheet : !s.sheet, `${tag}: ${w === 'phone' ? 'a bottom sheet on a phone' : 'centred'}`, s.box);
  await key(P, 'Escape');
  check(await P.until(`return !document.querySelector('dialog.dlg')`, 2000), `${tag}: Esc closes`);
  if (back) check(await P.ev(`return document.activeElement===document.querySelector(${JSON.stringify(back)})`), `${tag}: focus goes back`, await P.ev(`return document.activeElement?.outerHTML.slice(0,80)`));
}
