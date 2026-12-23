// Whole labels in every language (S41). German and French words are longer
// than Dutch ones, so the densest bars and rows are measured in English,
// German and French with the label checks of labels.mjs (S37): no label cut
// off by its box, no one-line button label broken over two lines. Screens:
// the Podium desk bar (alone, leading Samen, Wissel open) at 1221, 1280 and
// 1440; the phone stage sheet (Meer) at 390, alone and leading; the planner
// head, the Vandaag tiles, the set page, Beheer overzicht and the side rail
// (the bottom bar on a phone) at 390, 1221, 1280 and 1440. Every control stays where it is (no control moves into a
// menu); a long word may break with a hyphen or a label may take two lines
// only where its box was made for that. Screens in each language at those
// widths, light and dark, when E2E_SHOTS is set. The phone stage bar at 390
// and 360, in Dutch too, includes the next song's title (S44): whole, or
// shortened with an ellipsis and named in full, never cut off vertically.
// Vandaag's week strip (S75): every day's label (Vandaag, Morgen, the short
// weekday) sits whole inside its own day and apart from its neighbours at
// 390, 1221 and 1440 in all four languages; "AUJOURD'HUI" never runs into
// "DEMAIN".
// usage: node test/e2e/labelslang.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
import { clipped, wrapped, widths, trunc, joined } from './labels.mjs';
const [BASE, INV, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const WIDE = [1221, 1280, 1440], ALL = [390, ...WIDE];
const height = w => w <= 390 ? 844 : 900;

const p = await page(BASE);
const add = (url, body) => p.ev(`const r=await fetch('${url}',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});if(!r.ok)throw Error('fixture '+r.status);return r.json()`);
const dark = on => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
let lang = 'nl';
async function shot(name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await sleep(250); await p.shot(`${SHOTS}/labelslang-${lang}-${name}.png`);
  await dark(true); await sleep(250); await p.shot(`${SHOTS}/labelslang-${lang}-${name}-dark.png`); await dark(false);
}
/** Both label checks on sel; `one` = also no wrapped button label. */
async function labels(sel, what, one = true) {
  const cut = await p.ev(clipped(sel)), wrap = one ? await p.ev(wrapped(sel)) : [];
  check(!cut.length && !wrap.length, `${lang} ${what}: every label whole${one ? ' and on one line' : ''}`, { cut, wrap });
  if (cut.some(c => c.startsWith(sel.slice(1) + ':'))) console.log('FAIL   wider than ' + sel + ': ' + await p.ev(`const r=document.querySelector(${JSON.stringify(sel)}),R=r.getBoundingClientRect().left+r.clientWidth;return [...r.querySelectorAll('*')].filter(e=>e.getClientRects().length&&e.getBoundingClientRect().right>R+1).slice(0,6).map(e=>(e.id||e.className||e.tagName)+'@'+Math.round(e.getBoundingClientRect().right)).join(' ')`));
  for (const c of cut.filter(c => c.includes(':h'))) console.log('FAIL   tall ' + c + ': ' + await p.ev(`const e=[...document.querySelectorAll(${JSON.stringify(sel)}+' button')].find(b=>b.getClientRects().length&&b.scrollHeight>b.clientHeight+1);if(!e)return '';const s=getComputedStyle(e);const r=document.createRange();r.selectNodeContents(e);const tr=r.getBoundingClientRect(),br=e.getBoundingClientRect();return [s.display,s.height,s.lineHeight,s.fontSize,s.paddingTop,s.paddingBottom,s.overflow,'before:'+getComputedStyle(e,'::before').content+' '+getComputedStyle(e,'::before').position+' '+getComputedStyle(e,'::before').height,'after:'+getComputedStyle(e,'::after').content+' '+getComputedStyle(e,'::after').position+' '+getComputedStyle(e,'::after').height+' '+getComputedStyle(e,'::after').inset,'text '+Math.round(tr.top-br.top)+'..'+Math.round(tr.bottom-br.top)+' of '+Math.round(br.height),e.outerHTML.slice(0,200)].join(' | ')`));
  if (cut.length && sel.startsWith('#stage')) for (const part of (await p.ev(widths(sel === '#stageTools' ? '#stageStrip' : sel))).match(/.{1,200}(\s|$)/g)) console.log('FAIL   widths: ' + part.trim());
}
// The admin grant notice from the CLI: seen, so it covers no bar in the screens.
const seen = () => p.ev(`for(let i=0;i<10;i++){const b=document.querySelector('#secAlerts [data-all]')||document.querySelector('#secAlerts [data-seen]:not([data-go]):not([data-second-way])');if(!b)break;b.click()}`);
/** Every visible day label of the week strip whole inside its own day, and
 * at least 4 px from the next day's label on the same line (S75). */
const dayLabels = `const out=[];let prev=null;
  for(const li of document.querySelectorAll('#jdRibbon li.rd')){
    if(!li.getClientRects().length)continue;
    const box=li.getBoundingClientRect(),wd=li.querySelector('.wd');
    const shown=[...wd.children].filter(s=>s.getClientRects().length&&s.getBoundingClientRect().width>1);
    if(shown.length!==1){out.push(li.textContent.trim()+': '+shown.length+' labels shown');continue}
    const r=document.createRange();r.selectNodeContents(shown[0]);
    const t=[...r.getClientRects()].filter(x=>x.width>0),txt=shown[0].textContent.trim();
    if(!t.length){out.push(txt+': no text');continue}
    const L=Math.min(...t.map(x=>x.left)),R=Math.max(...t.map(x=>x.right)),wr=wd.getBoundingClientRect();
    if(t.length>1)out.push(txt+': '+t.length+' lines');
    if(L<box.left-1||R>box.right+1)out.push(txt+': runs out of its day ('+Math.round(L)+'..'+Math.round(R)+' in '+Math.round(box.left)+'..'+Math.round(box.right)+')');
    if(R>wr.left+wd.clientWidth+1||wd.scrollWidth>wd.clientWidth+1)out.push(txt+': cut by its box ('+wd.clientWidth+'<'+wd.scrollWidth+')');
    if(prev&&Math.abs(prev.top-t[0].top)<4&&L-prev.R<4)out.push(prev.txt+' | '+txt+': '+Math.round(L-prev.R)+' px');
    prev={R,top:t[0].top,txt};
  }
  return out`;
async function resize(w) { await p.size(w, height(w)); await sleep(300) }
async function choose(l) {
  await p.go('/ik/instellingen#weergave');
  await p.until(`return !!document.querySelector('[data-lang="${l}"]')`, 12000);
  await p.click(`[data-lang="${l}"]`);
  return p.until(`return document.documentElement.lang===${JSON.stringify(l)}&&document.body.dataset.ready==='1'&&document.querySelector('[data-lang="${l}"]')?.classList.contains('on')`, 15000);
}

try {
  await p.join(INV, 'Anouk');
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anouk').split('\n').slice(1).find(l => l.includes('Anouk')) ?? '')?.[1];
  cli('grant', '-account', id);

  // A set of five songs with a break, so the bar shows its next song and Wissel has suggestions.
  const body = (t, key, bpm) => `Title: ${t}\nArtist: Voorbeeld\nKey: ${key}\nTempo: ${bpm}\nDuur: 3:00\n\n[Couplet]\n${key} ${key}\nla la\n`;
  const ids = {};
  for (const [t, k, bpm] of [['Havenlicht', 'G', 120], ['Lantaarn', 'D', 104], ['Nachtbus', 'D', 100], ['Slotlied', 'C', 110], ['Toegift', 'E', 120], ['Ver weg', 'A', 106]]) {
    ids[t] = (await add('/api/songs', { body: body(t, k, bpm) })).id;
    await p.ev(`await fetch('/api/songs/${ids[t]}',{method:'PATCH',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({status:'klaar'})})`);
  }
  const set = await add('/api/setlists', { name: 'Kroeg zaterdag', items: [{ song: ids.Havenlicht }, { song: ids.Lantaarn }, { song: ids.Slotlied }, { break: true }, { song: ids.Toegift }] });
  // A next song whose title is far longer than its button (S44).
  const long = (await add('/api/songs', { body: body('Wanneer de laatste tram vertrekt uit de haven', 'F', 96) })).id;
  const longSet = await add('/api/setlists', { name: 'Lange titels', items: [{ song: ids.Havenlicht }, { song: long }] });
  // A rehearsal tomorrow, so Vandaag shows its week strip (S75).
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  await add('/api/planner/events', { day: tomorrow, kind: 'repetitie', part: 'avond', state: 'bevestigd', place: 'Studio' });

  for (const l of ['nl', 'en', 'de', 'fr']) {
    lang = l;
    check(await choose(l), `${l}: the interface is in ${l}`, await p.ev('return document.documentElement.lang'));

    // ---------- Vandaag's week strip: every day label whole and apart (S75) ----------
    await resize(1440);
    await p.go('/vandaag');
    check(await p.until("return document.querySelectorAll('#jdRibbon li.rd').length===14", 12000), `${l}: the week strip on Vandaag`);
    await seen();
    for (const w of [390, 1221, 1440]) {
      await resize(w);
      const cut = await p.ev(clipped('#jdRibbon ol')), join = await p.ev(joined('#jdRibbon ol')), days = await p.ev(dayLabels);
      check(!cut.length && !join.length && !days.length, `${l} week strip at ${w}: every day label whole and apart from the next`, { cut, join, days });
      if (l === 'fr' || l === 'de') await shot(`ribbon-${w}`);
    }

    // ---------- the phone stage bar: the next song's title under Volgende (S44) ----------
    // On stage the phone tells at a glance what comes next: the title sits whole
    // in its 48 px button, or ends in an ellipsis on one line and is named in
    // full by the tooltip, never cut off at the top or bottom.
    for (const [sid, what, name] of [[set.id, 'next title', 'bar'], [longSet.id, 'long next title', 'bar-long']]) {
      await resize(390);
      await p.go('/setlijsten/' + sid);
      await p.until("return !!document.querySelector('#lMain [data-a=playall]')", 12000);
      await seen();
      await p.click('#lMain [data-a=playall]');
      check(await p.until("return !stage.hidden&&stageQ.textContent.startsWith('1/')&&!!stageNextTitle.textContent"), `${l}: the set runs on Podium with a next song (${what})`);
      for (const w of [390, 360]) {
        await resize(w);
        check(await p.ev("return !stageNav.classList.contains('dimmed')&&stageNextTitle.getClientRects().length>0"), `${l} phone stage bar at ${w}: the bar and the ${what} are shown`);
        await labels('#stageStrip', `phone stage bar (${what}) at ${w}`);
        const t = await p.ev(trunc('#stageStrip'));
        check(!t.length, `${l} phone stage bar at ${w}: the ${what} is whole, or shortened with an ellipsis and named in full`, t);
        const h = await p.ev("return Math.round(stageSkip.getBoundingClientRect().height)");
        check(h === 48, `${l} phone stage bar at ${w}: Volgende keeps its 48 px`, h);
        await shot(`${name}-${w}`);
      }
      await p.click('#stageX');
      await p.until("return document.getElementById('stage').hidden");
    }

    // ---------- Podium: alone, Wissel open, leading (Dutch: alone, with the desk Meer, S51) ----------
    await resize(1440);
    await p.go('/setlijsten/' + set.id);
    await p.until("return !!document.querySelector('#lMain [data-a=playall]')", 12000);
    await seen();
    await p.click('#lMain [data-a=playall]');
    check(await p.until("return !stage.hidden&&stageQ.textContent.startsWith('1/')"), `${l}: the set runs on Podium`);
    for (const w of WIDE) {
      await resize(w);
      await labels('#stageStrip', `Podium bar alone at ${w}`);
      await shot(`stage-${w}`);
      // S51: the desk Meer holds Toon, Delen, Pagina's, Licht, Tekenen and Pedaal; their words whole too.
      await p.click('#stageMore');
      check(await p.until("return !!document.getElementById('stageDesk')?.matches(':popover-open')"), `${l}: Meer opens the desk menu at ${w}`);
      await labels('#stageDesk', `desk stage menu (Meer) at ${w}`);
      if (w === 1440 || w === 1221) await shot(`desk-meer-${w}`);
      await p.ev("const t=document.getElementById('stageDesk');if(t?.matches(':popover-open'))t.hidePopover()");
    }
    if (l === 'nl') {
      await p.click('#stageX');
      await p.until("return document.getElementById('stage').hidden");
      continue;
    }
    for (const w of WIDE) {
      await resize(w);
      if (!await p.ev("return document.getElementById('stageSwap')?.classList.contains('open')")) await p.click('#stageSwap .swbtn');
      await p.until("const s=document.querySelector('#stageSwap .swbody');return !!s&&s.offsetHeight>0");
      await labels('#stageStrip', `Podium bar with Wissel open at ${w}`);
      await labels('#stageSwap .swbody', `Wissel panel at ${w}`, false);
      if (w === 1280) await shot(`swap-${w}`);
    }
    await p.click('#stageSwap .swbtn');
    await resize(390);
    await p.click('#stageMore');
    await p.until("return document.getElementById('stageTools').matches(':popover-open')");
    await labels('#stageTools', 'phone stage sheet (Meer) at 390');
    await shot('sheet-390');
    await p.ev("const t=document.getElementById('stageTools');if(t.matches(':popover-open'))t.hidePopover()");
    // Leading Samen: on Podium with nobody leading, the first tap on Samen starts leading.
    await resize(1440);
    await p.until("return !samen.hidden&&!!samen.dataset.mode");
    if (await p.ev("return samen.dataset.mode==='start'")) await p.click('#samen');
    check(await p.until("return samen.dataset.mode==='lead'", 9000), `${l}: leading Samen`, await p.ev('return samen.dataset.mode'));
    for (const w of WIDE) {
      await resize(w);
      await labels('#stageStrip', `Podium bar leading at ${w}`);
      if (w === 1221) await shot(`lead-${w}`);
    }
    await resize(390);
    await p.click('#stageMore');
    await p.until("return document.getElementById('stageTools').matches(':popover-open')");
    await labels('#stageTools', 'phone stage sheet (Meer) leading at 390');
    await shot('sheet-lead-390');
    await p.ev("const t=document.getElementById('stageTools');if(t.matches(':popover-open'))t.hidePopover()");
    await p.click('#stageX');
    await p.until("return document.getElementById('stage').hidden");

    // ---------- the set page, the planner head, Vandaag, Beheer overzicht ----------
    const screens = [
      // The set page's list and its action bar (on a phone the bar bleeds to the screen's edges by design).
      ['set page list', '/setlijsten/' + set.id, '#lItems', "!!document.querySelector('#lMain [data-a=playall]')", 'set'],
      ['set page actions', '/setlijsten/' + set.id, '#lMain .lplay', "!!document.querySelector('#lMain [data-a=playall]')", null],
      ['planner head', '/planner', '#plHead', "!!document.querySelector('#plHead .plnav')", 'planner'],
      ['Vandaag tiles', '/vandaag', '#jdTiles', "document.querySelectorAll('#jdTiles>[data-w]').length>0", 'vandaag'],
      ['Beheer overzicht', '/beheer', '#admWrap', "!!document.querySelector('#admWrap [data-tab]')", 'beheer'],
    ];
    for (const [what, path, sel, ready, name] of screens) {
      await resize(1440);
      await p.go(path);
      check(await p.until(`return ${ready}`, 12000), `${l}: ${what} drawn`);
      await seen();
      for (const w of ALL) {
        await resize(w);
        await labels(sel, `${what} at ${w}`);
        if (name === 'planner') await labels('nav.rail', `${w < 701 ? 'bottom bar' : 'side rail'} at ${w}`);
        if (name) await shot(`${name}-${w}`);
      }
    }
  }
  finish();
} catch (e) { finish(e) }
