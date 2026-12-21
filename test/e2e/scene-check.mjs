// Exercise the real decision point of each Scene journey in both themes and
// layouts. Submit only once so the following checks see one server-side effect.
import { check } from './cdp.mjs';
import { theme, THEMES } from './menus.mjs';

export async function sceneAction(p, name, selector) {
  await sceneCheck(p, name, selector);
  await p.click(selector);
}

async function sceneCheck(p, name, selector, text) {
  await p.send('Page.bringToFront');
  const before = await p.ev(`return [innerWidth,innerHeight,document.documentElement.dataset.theme ?? null]`);
  const target = JSON.stringify(selector);
  try {
    for (const [width, height] of [[390,844],[1440,900]]) {
      await p.size(width, height);
      for (const mode of THEMES) {
        await theme(p, mode);
        const point = await p.until(`
          await document.fonts.ready;
          const el = document.querySelector(${target});
          if (!el || el.disabled || !el.innerText.includes(${JSON.stringify(text ?? '')})) return;
          el.scrollIntoView({block:'center',behavior:'instant'});
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const r = el.getBoundingClientRect(), x = r.x+r.width/2, y = r.y+r.height/2;
          const root = document.documentElement;
          if (getComputedStyle(root).colorScheme !== '${mode}' || root.scrollWidth > innerWidth+1 ||
              r.left < -1 || r.right > innerWidth+1 || r.top < 0 || r.bottom > innerHeight ||
              !el.contains(document.elementFromPoint(x,y))) return;
          return {x,y}`, 2200);
        const tag = 'scene-'+name+'-'+width+'-'+mode;
        check(!!point, tag+(text ? ' shows the result' : ' action fits and receives the pointer'), point ? selector : await p.ev(`
          const el=document.querySelector(${target}), r=el?.getBoundingClientRect();
          return {selector:${target}, disabled:el?.disabled, rect:r?.toJSON(), width:document.documentElement.scrollWidth,
            hit:r && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.tagName}`));
        if (process.env.E2E_SHOTS) await p.shot(process.env.E2E_SHOTS+'/'+tag+'.png');
      }
    }
  } finally {
    await p.size(before[0], before[1]);
    if (before[2] === null) await p.ev('delete document.documentElement.dataset.theme');
    else await theme(p, before[2]);
  }
}

export const sceneResult = (p, name, selector, text) => sceneCheck(p, name+'-result', selector, text);
