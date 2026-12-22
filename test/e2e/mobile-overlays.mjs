import { songAction } from './song-actions.mjs';
import { editorTool } from './editor-ui.mjs';
// Inset and overlap regressions. Use a central hit test after scrolling,
// then send a real touch to the dismiss button. A .click() on a hidden
// control would also pass and miss the original phone bug.
import { check, sleep } from './cdp.mjs';

export async function checkOverlays(a, song) {
  const size = await a.ev('return [innerWidth,innerHeight]');
  await a.send('Emulation.setTouchEmulationEnabled', { enabled:true });
  try {
    for (const [w,h,t,r,b,l] of [[320,568,32,0,20,0], [844,390,0,48,21,48]]) {
      await a.size(w,h);
      await a.go(song);
      await a.ev(`for(const [k,v] of Object.entries({t:${t},r:${r},b:${b},l:${l}}))
        document.documentElement.style.setProperty('--safe-'+k,v+'px');
        dispatchEvent(new Event('resize'))`);
      const dismiss = async (label, root, button) => {
        await a.until(`return !!document.querySelector('${button}')?.offsetWidth`);
        await a.ev(`const panel=document.querySelector('${root}'); panel.scrollTop=panel.scrollHeight`);
        await sleep(120);
        const point = await a.ev(`const e=document.querySelector('${button}'), rect=e.getBoundingClientRect();
          const x=rect.x+rect.width/2, y=rect.y+rect.height/2;
          if(rect.top<${t} || rect.left<${l} || rect.right>innerWidth-${r} || rect.bottom>innerHeight-${b} ||
            !e.contains(document.elementFromPoint(x,y))) return null;
          return {x,y}`);
        check(!!point, `${w}×${h} ${label} exit inside safe area after scrolling`, point ? undefined : await a.ev(`const e=document.querySelector('${button}'),r=e.getBoundingClientRect();
          const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return [[r.left,r.top,r.right,r.bottom].map(Math.round),innerWidth,innerHeight,hit===e,hit&&hit.outerHTML.slice(0,160),document.querySelectorAll('#appTour').length]`));
        if (!point) throw new Error('inaccessible '+label+' exit');
        await a.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await sleep(50);
        await a.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        check(await a.until(`return !document.querySelector('${root}')?.offsetWidth`), `${label} closes on touch`);
      };
      await a.click('#sStage');
      await dismiss('Podium','#stage','#stageX');
      if (await a.ev('return !!sTalk.offsetWidth')) await a.click('#sTalk');
      else await songAction(a,'talk');
      await dismiss('inspector','#insp','#inspX');
      if (!await a.ev("return document.getElementById('vSongs').dataset.edit==='1'")) await a.click('#pEdit');
      await a.ev(`const t=document.querySelector('#src'), at=t.value.indexOf('Langs');t.setSelectionRange(at,at)`);
      await editorTool(a,'Uitlijnen');
      await dismiss('Uitlijnen','#alignDlg','#alignDlg .alHead [data-a=close]');
      await a.click('#sImport');
      await dismiss('import','#songImport','#imClose');
      // The tour's card (I20 F10): inside the safe area, Later verder by touch.
      await a.go('/ik');
      await a.until(`return !!document.querySelector('#ikTour:not([hidden])')`);
      // A new page: the same notch and corners again.
      await a.ev(`for(const [k,v] of Object.entries({t:${t},r:${r},b:${b},l:${l}}))
        document.documentElement.style.setProperty('--safe-'+k,v+'px');
        dispatchEvent(new Event('resize'))`);
      await a.click('#ikTour');
      await a.until(`return !!document.querySelector('#tourBook [data-chapter=akkoord]')`);
      await a.click('#tourBook [data-chapter=akkoord]');
      check(await a.until(`return !!document.querySelector('#appTour[data-ready]')`, 15000), `${w}×${h} the tour's first step is drawn`);
      check(await a.ev(`const c=document.querySelector('#appTour .tourCard').getBoundingClientRect();
        return c.top>=${t}-1&&c.left>=${l}-1&&c.right<=innerWidth-${r}+1&&c.bottom<=innerHeight-${b}+1`), `${w}×${h} the tour card stays inside the safe area`,
        await a.ev(`return document.querySelector('#appTour .tourCard').getBoundingClientRect()`));
      // Wider than a phone (landscape) the strip holds Later verder.
      await dismiss('tour','#appTour', w > 700 ? '#appTour .tourStrip [data-later]' : '#appTour .tourCard [data-later]');
    }
  } finally {
    await a.ev(`for(const k of ['t','r','b','l']) document.documentElement.style.removeProperty('--safe-'+k)`);
    await a.size(...size);
  }
}
