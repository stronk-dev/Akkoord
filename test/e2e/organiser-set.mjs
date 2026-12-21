// Check the actual clipboard payload and the isolated print root for both
// the direct booking and the band's mediated gig, after the show.
import { check } from './cdp.mjs';

export async function checkOrganiserSet(p, event, expected, shots, name) {
  await p.go('/afspraak/' + event + '?fase=erna');
  await p.until(`return !!document.querySelector('#afOrganiserSet summary')`);
  await p.click('#afOrganiserSet summary');
  await p.until(`return !!document.querySelector('#afOrganiserSet [data-copy]')`);
  await p.ev(`Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>window.copiedSet=t}});window.print=()=>window.printedSet=true`);
  for (const w of [390, 1440]) {
    await p.size(w, w === 390 ? 844 : 960);
    await p.ev(`window.copiedSet='';window.printedSet=false;document.getElementById('afOrganiserSet').scrollIntoView()`);
    check(await p.ev(`const b=document.getElementById('afOrganiserSet');return b.scrollWidth<=b.clientWidth+1&&b.getBoundingClientRect().right<=innerWidth+1`), `${name} ${w}: organiser set fits`);
    await p.click('#afOrganiserSet [data-copy]');
    check(await p.ev(`return window.copiedSet`) === expected, `${name} ${w}: copy includes only titles and composers`);
    await p.click('#afOrganiserSet [data-print]');
    await p.send('Emulation.setEmulatedMedia', { media: 'print' });
    try {
      check(await p.ev(`const root=document.getElementById('print');return !!window.printedSet&&root.offsetHeight>0&&root.innerText.trim()===${JSON.stringify(expected)}&&Array.from(document.body.children).every(c=>c===root||!c.getClientRects().length)`), `${name} ${w}: only the projected set prints`);
      if (shots) await p.shot(`${shots}/${name}-set-print-${w}.png`);
    } finally { await p.send('Emulation.setEmulatedMedia', { media: '' }) }
  }
}
