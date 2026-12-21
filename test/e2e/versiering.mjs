// Browser test of versieringen on a chord (DESIGN §4, UX §4am). A guitarist at
// home taps a chord on the sheet: its versieringen are listed beside the
// diagram, and a tick (the second tap) marks one on that chord for the band.
// The marks are hollow blue h/p notes on that chord's diagram on the sheet,
// the strip, Podium and paper; at most two per chord; nothing in this flow
// changes the chord or its grip. A bandmate reads the same marks.
// usage: node test/e2e/versiering.mjs <baseURL> <invite1> <invite2>
import { readFileSync, mkdirSync } from 'node:fs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const shot = async (p, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await sleep(300); await p.shot(`${SHOTS}/versiering-${name}.png`) } };
const song = readFileSync(new URL('../../testdata/songs/zomerregen.txt', import.meta.url), 'utf8');
const srcVal = p => p.ev(`return document.getElementById('src').value`);
const am7Line = p => p.ev(`return document.getElementById('src').value.split('\\n').find(l=>l.startsWith('Am7'))`);
// Visible inside the viewport (not below the fold of the panel).
const inView = sel => `const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;const r=e.getBoundingClientRect(),p=document.getElementById('inspB').getBoundingClientRect();return r.height>0&&r.top>=Math.max(0,p.top)&&r.bottom<=Math.min(innerHeight,p.bottom)`;

// On Podium the letter under the chord's diagram: visible and at least 12 CSS px.
const podiumHp = `const c=[...document.querySelectorAll('#stage .ak-dg[data-sym="Am7"] .ak-hpc div')].find(d=>d.getBoundingClientRect().height>0);return !!c && /^[hp] [EADGBe]\\d+$/.test(c.textContent) && c.getBoundingClientRect().height>=13.5`;
const podiumHpInfo = `const c=document.querySelector('#stage .ak-dg[data-sym="Am7"] .ak-hpc div');return c&&{t:c.textContent,fs:getComputedStyle(c).fontSize,h:c.getBoundingClientRect().height,w:document.querySelector('#stage .ak-dg[data-sym="Am7"]').getBoundingClientRect().width}`;

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  await A.size(1440, 900);
  await A.go('/liedjes');
  await A.ev(`const t=document.getElementById('src');t.value=${JSON.stringify(song)};t.dispatchEvent(new Event('input'))`);
  const id = await A.until(`const l=await (await fetch('/api/songs')).json();return l.length===1&&l[0].id`);
  await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.length > 100`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length > 10`);
  await A.ev(`document.getElementById('vSongs').dataset.strip==='1' || document.getElementById('pStrip').click()`);
  const before = await srcVal(A);
  const revs0 = await A.ev(`return (await (await fetch('/api/songs/${id}/revisions')).json()).length`);

  if(await A.ev("return vSongs.dataset.edit!=='1'"))await A.click('#pEdit');
  // Tap 1: the chord on the sheet. Its versieringen are listed, open, in view.
  await A.ev(`document.querySelector('#pages .ak-c[data-c="Am7"]').click()`);
  await A.until(`return document.getElementById('inspT').textContent.startsWith('Am7')`);
  check(await A.until(inView('#inspB .orn [data-o="0"]')), 'one tap on the chord: its versieringen are listed beside the diagram, in view (1440)');
  const rows = await A.ev(`return [...document.querySelectorAll('#inspB .orn [data-o] b')].map(b=>b.textContent.trim())`);
  check(rows.length > 2 && rows.every(t => /^[hp] · .+-snaar, (fret \d+|los)$/.test(t)), 'rows say h or p, string and fret: never another chord name', rows);
  check(await A.ev(`return !document.querySelector('#inspB [data-ou], #inspB [data-ornall]') && !/Als greep gebruiken/.test(document.getElementById('inspB').textContent)`),
    'the versiering list has no action that replaces the grip, and no preview-only toggle');
  check(/0 van 2 aan/.test(await A.ev(`return document.querySelector('#inspB .orn h3').textContent`)), 'the list says how many are on, of two');
  await shot(A, 'panel-1440');

  // Tap 2: the tick marks it, for the band, as a revision.
  await A.click('#inspB [data-o="0"]');
  const line = await A.until(`const l=document.getElementById('src').value.split('\\n').find(l=>l.startsWith('Am7'));return /^Am7\\s+x02010  \\+ [EADGBe]\\d+$/.test(l)&&l`);
  check(line, 'the tick writes "+ note" on the chord\'s grip line', await am7Line(A));
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes(${JSON.stringify(line)})`), 'saved with the band\'s song text');
  check(await A.until(`return (await (await fetch('/api/songs/${id}/revisions')).json()).length > ${revs0}`), 'saved as a revision');
  check(await A.until(`const b=document.querySelector('#inspB [data-o="0"]');return b?.getAttribute('aria-pressed')==='true' && /aan bij dit akkoord/.test(b.textContent) && /1 van 2 aan/.test(document.querySelector('#inspB .orn h3').textContent)`),
    'the panel shows it on');
  check(await A.ev(`const t=document.getElementById('toast');return !t.hidden && t.querySelectorAll('button.undo').length===1 && (document.getElementById('sheetUndo')?.hidden ?? true)`),
    'one "Ongedaan maken": the toast\'s, no second undo button beside it');
  check(await A.until(`return /data-hp="[hp]"/.test(document.querySelector('#inspB .bigdia svg')?.innerHTML||'')`), 'the panel\'s diagram shows the h/p mark at once');
  check(await A.until(`const s=document.querySelector('#strip [data-sym="Am7"]');return s?.dataset.orn==='1' && /data-hp="[hp]"/.test(s.querySelector('svg').innerHTML)`), 'the strip diagram shows the mark at once');
  check(await A.until(`const d=document.querySelector('#pages .ak-dg[data-sym="Am7"][data-orn]');return !!d && /data-hp="[hp]"/.test(d.innerHTML) && /h hammer-on, p pull-off/.test(document.querySelector('#pages .ak-orn')?.textContent||'')`),
    'the sheet diagram shows it, with one short legend line');
  check(await A.ev(`return document.querySelector('#strip [data-sym="Am7"]').classList.contains('src-text') && [...document.querySelectorAll('#pages .ak-c')].filter(c=>c.dataset.c==='Am7').length>3 && !(await (await fetch('/api/songs/${id}')).json()).sheet?.chords?.some(g=>g.n==='Am7')`),
    'the chord and its grip are unchanged (same name on the sheet, grip from the text, no grip pick)');
  await shot(A, 'ticked-1440');

  // At most two.
  await A.click('#inspB [data-o="1"]');
  await A.until(`return /2 van 2 aan/.test(document.querySelector('#inspB .orn h3').textContent)`);
  const two = await am7Line(A);
  check(/\+ [EADGBe]\d+ [EADGBe]\d+$/.test(two), 'a second one is added', two);
  check(await A.ev(`return document.querySelector('#inspB [data-o="2"]').getAttribute('aria-disabled')==='true'`), 'with two on, the others are disabled');
  await A.click('#inspB [data-o="2"]'); await sleep(500);
  check(await am7Line(A) === two && /Hooguit 2 versieringen/.test(await A.ev(`return document.getElementById('toast').textContent`)), 'a third does nothing and says why');
  await A.click('#inspB [data-o="1"]');
  check(await A.until(`return /1 van 2 aan/.test(document.querySelector('#inspB .orn h3').textContent)`) && await am7Line(A) === line, 'turning one off works');
  await A.ev(`document.getElementById('inspX')?.click()`);
  await shot(A, 'sheet-1440');

  // Podium.
  await A.click('#sStage'); await sleep(800);
  check(await A.until(`return [...document.querySelectorAll('#stage .ak-dg[data-sym="Am7"]')].some(d=>/data-hp="[hp]"/.test(d.innerHTML))`), 'Podium shows the mark on the chord\'s diagram');
  check(await A.until(podiumHp), 'Podium 1440: the h/p is readable, at least 12 px, under the small diagram', await A.ev(podiumHpInfo));
  await shot(A, 'podium-1440');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);

  // Paper.
  await A.ev(`localStorage.setItem('akkoord.songs.view', JSON.stringify({sheet:'paper'}))`);
  await A.go(`/liedjes/${id}`); await A.until(`return document.querySelectorAll('#pages .ak-c').length > 10`);
  check(await A.until(`const d=document.querySelector('#pages .ak-dg[data-sym="Am7"][data-orn]');return !!d && /data-hp="[hp]"/.test(d.innerHTML) && !!document.querySelector('#pages .ak-orn')`), 'paper shows the mark and the legend line');
  await shot(A, 'paper-1440');

  // A bandmate on a phone reads the same mark, and reaches the list in one tap.
  await B.size(390, 844); await B.go(`/liedjes/${id}`); await B.until(`return document.querySelectorAll('#pages .ak-c').length > 10`);
  check(await B.until(`const d=document.querySelector('#pages .ak-dg[data-sym="Am7"][data-orn]');return !!d && /data-hp="[hp]"/.test(d.innerHTML)`, 8000), 'a bandmate sees the mark on the sheet');
  await B.ev(`document.querySelector('#pages .ak-c[data-c="Am7"]').click()`);
  check(await B.until(`return !!document.querySelector('#chordLook svg [data-hp]')&&!document.querySelector('#inspB [data-o]')`),
    'phone: reading shows the band mark without a switch to change it');
  await B.click('#chordLook button');
  check(await B.until(inView('#inspB .orn [data-o="0"]')), 'phone: the grip chooser shows the list in view (390)');
  check(await B.ev(`return document.querySelector('#inspB [data-o="0"]').getAttribute('aria-pressed')==='true'`), 'phone: the one on is ticked');
  await shot(B, 'panel-390');
  await B.ev(`document.getElementById('inspX')?.click()`); await sleep(300);
  await B.click('#sStage'); await sleep(800);
  check(await B.until(podiumHp), 'Podium 390: the h/p is readable, at least 12 px', await B.ev(podiumHpInfo));
  await shot(B, 'podium-390');
  await B.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);

  // Untick: the text is as before.
  await A.go(`/liedjes/${id}`); await A.until(`return document.querySelectorAll('#pages .ak-c').length > 10`);
  await A.ev(`document.querySelector('#pages .ak-c[data-c="Am7"]').click()`);
  await A.until(`return document.querySelector('#inspB [data-o="0"]')?.getAttribute('aria-pressed')==='true'`);
  await A.click('#inspB [data-o="0"]');
  check(await A.until(`return document.getElementById('src').value===${JSON.stringify(before)} && !document.querySelector('#pages .ak-dg[data-sym="Am7"][data-orn]')`), 'untick removes it from the text and the sheet');
  finish();
} catch (e) {
  finish(e);
}
