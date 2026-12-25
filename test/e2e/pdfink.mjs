// The own pen on a PDF reading view (M30). Anna reads a song as its PDF
// (M29) and draws on its pages on Podium: each stroke is kept per page in her
// private layer (Alleen ik is the only target there), comes back after a
// reload, waits on the device while offline and is sent when the network
// returns. Bram never receives it. Vervangen with the same page count keeps
// the marks in place; with another page count they are set aside, one line
// on the page says so, and Tekenen clears them. The band's text sheet never
// counts PDF strokes as loose. Removing the attachment removes them.
// usage: node test/e2e/pdfink.mjs <baseURL> <invite Anna> <invite Bram> [screenshot dir]
import { readFileSync } from 'node:fs';
import { page, sleep, check, finish } from './cdp.mjs';
const [BASE, ONE, TWO, SHOTS_ARG] = process.argv.slice(2);
const SHOTS = SHOTS_ARG || process.env.E2E_SHOTS || '';
const b64 = f => readFileSync(new URL('../../testdata/pdf/' + f, import.meta.url)).toString('base64');
const TWO_PAGES = b64('sheet.pdf'), ONE_PAGE = b64('scan-g4.pdf');
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const sendPdf = (p, song, data, name, file) => p.ev(`const bytes=Uint8Array.from(atob(${JSON.stringify(data)}),c=>c.charCodeAt(0));
  const r=await fetch('/api/songs/${song}/files${file ? '/' + file : ''}?name=${name}',{method:'${file ? 'PUT' : 'POST'}',headers:{'X-Akkoord':'1','Content-Type':'application/pdf'},body:bytes});return r.json()`);
const key = async (p, k) => {
  const code = { ArrowRight: 39, ArrowLeft: 37 }[k];
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code });
};
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const VISIBLE = `[...document.querySelectorAll('#stage .ak-pdf')].find(e=>!e.hidden)`;
// A short stroke across the shown page, at fractions (fx, fy) of its box.
async function stroke(p, fx, fy) {
  const r = await p.ev(`const e=${VISIBLE};if(!e)return null;const b=e.getBoundingClientRect();return {x:b.left,y:b.top,w:b.width,h:b.height}`);
  if (!r) return false;
  const x = r.x + r.w * fx, y = r.y + r.h * fy;
  const m = (type, dx, buttons) => p.send('Input.dispatchMouseEvent', { type, x: x + dx, y: y + dx / 3, button: 'left', buttons, clickCount: 1 });
  await m('mouseMoved', 0, 0); await m('mousePressed', 0, 1);
  for (let i = 1; i <= 8; i++) await m('mouseMoved', i * 6, 1);
  await m('mouseReleased', 48, 0);
  return true;
}
const privateStrokes = (p, song) => p.ev(`const r=await (await fetch('/api/ink/${song}')).json();return (r.find(l=>l.private)?.strokes??[]).map(s=>({s:s.s,o:s.o,k:s.k}))`);
const drawnOnPage = (p, i) => p.ev(`return document.querySelectorAll('#stage .ak-pdf[data-page="${i + 1}"] svg.ak-ink path').length`);
const inking = async (p, on) => {
  if (await p.ev("return document.body.querySelector('#stage').classList.contains('inking')") === on) return;
  await p.click('#stageInk');
  await p.until(`return document.getElementById('stage').classList.contains('inking')===${on}`);
};

try {
  const A = await page(BASE), B = await page(BASE);
  await A.join(ONE, 'Anna'); await B.join(TWO, 'Bram');
  const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Koperen ochtend\nArtist: Voorbeeld\nKey: G\n\n[Couplet]\nG     D\nLangs de kade\n' })).j.id;
  await A.ev(`window.__song=${song}`);
  const f = await sendPdf(A, song, TWO_PAGES, 'hoornpartij.pdf');
  check((await call(A, 'PUT', `/api/songs/${song}/reading`, { file: f.id })).status === 204, 'Anna reads the song as its two-page PDF');

  // ---------- Podium: draw on page 1 and page 2 ----------
  await A.size(1440, 900);
  await A.go('/liedjes/' + song);
  await A.ev(`window.__song=${song}`);
  await A.click('#sStage');
  check(await A.until("return document.querySelectorAll('#stage .ak-pdf canvas').length===2&&!document.getElementById('stageInk').hidden", 10000), 'Podium shows the PDF and offers Tekenen');
  await inking(A, true);
  check(await A.until(`return [...document.querySelectorAll('#inkBar [data-target]')].map(b=>b.dataset.target).join()==='priv'`), 'on a PDF the pen bar offers only Alleen ik',
    await A.ev(`return [...document.querySelectorAll('#inkBar [data-target]')].map(b=>b.dataset.target).join()`));
  await stroke(A, 0.3, 0.3);
  check(await A.until(`return document.querySelectorAll('#stage .ak-pdf[data-page="1"] svg.ak-ink path').length===1`), 'a stroke on page 1 is drawn on that page');
  await key(A, 'ArrowRight');
  check(await A.until(`return ${VISIBLE}?.dataset.page==='2'`), 'the pedal turns to page 2 with the pen on');
  await sleep(400);
  await stroke(A, 0.5, 0.6);
  check(await A.until(`return document.querySelectorAll('#stage .ak-pdf[data-page="2"] svg.ak-ink path').length===1`), 'a stroke on page 2 is drawn on page 2 only',
    [await drawnOnPage(A, 0), await drawnOnPage(A, 1)]);
  const saved = await A.until(`const r=await (await fetch('/api/ink/${song}')).json();const s=r.find(l=>l.private)?.strokes??[];return s.length===2&&s`, 8000);
  check(saved && saved.every(s => s.s === 'pdf:' + f.id && s.k === 'p2') && saved.map(s => s.o).sort().join() === '0,1', 'both strokes are saved in the private layer, per page, with the page count as their line', saved);
  check(await A.ev(`const r=await (await fetch('/api/ink/${song}')).json();return !r.some(l=>!l.private&&l.strokes.length)`), 'nothing lands on the band or own layer');
  const bram = (await call(B, 'GET', `/api/ink/${song}`)).j;
  check(!bram.some(l => l.private || l.strokes?.length), 'Bram receives none of it', bram);
  if (SHOTS) { await A.shot(`${SHOTS}/pdfink-stage-1440.png`); await dark(A, true); await sleep(200); await A.shot(`${SHOTS}/pdfink-stage-1440-dark.png`); await dark(A, false) }
  await inking(A, false);
  await A.click('#stageX'); await A.until('return stage.hidden');

  // ---------- after a reload, and at 390 ----------
  await A.size(390, 844);
  await A.go('/liedjes/' + song);
  await A.ev(`window.__song=${song}`);
  await A.click('#sStage');
  check(await A.until(`return document.querySelectorAll('#stage .ak-pdf[data-page="1"] svg.ak-ink path').length===1&&document.querySelectorAll('#stage .ak-pdf[data-page="2"] svg.ak-ink path').length===1`, 10000), 'after a reload, at 390, each page shows its own stroke');
  const scale = await A.ev(`const e=document.querySelector('#stage .ak-pdf[data-page="1"]');const p=e.querySelector('svg.ak-ink path');
    const r=await (await fetch('/api/ink/${song}')).json();const st=r.find(l=>l.private).strokes.find(x=>x.id===p.dataset.id);return [+p.getAttribute('stroke-width')/e.offsetWidth, st.w/40]`);
  check(Math.abs(scale[0] - scale[1]) < 0.0002, 'the stroke scales with the page width (a row is 1/40 of it)', scale);
  if (SHOTS) { await A.shot(`${SHOTS}/pdfink-stage-390.png`); await dark(A, true); await sleep(200); await A.shot(`${SHOTS}/pdfink-stage-390-dark.png`); await dark(A, false) }

  // ---------- offline: the stroke waits on the device ----------
  await A.send('Network.enable');
  await A.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await inking(A, true);
  await stroke(A, 0.4, 0.75);
  check(await A.until(`return document.querySelectorAll('#stage .ak-pdf[data-page="1"] svg.ak-ink path').length===2`), 'offline a stroke is drawn');
  check(await A.until(`return Object.keys(localStorage).some(k=>k.startsWith('akkoord.ink.wait.')&&k.endsWith('.${song}'))`, 8000), 'offline the stroke waits on this device');
  await A.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await A.ev("dispatchEvent(new Event('online'))");
  check(await A.until(`const r=await (await fetch('/api/ink/${song}')).json();return (r.find(l=>l.private)?.strokes??[]).length===3`, 15000), 'back online the waiting stroke reaches the server');
  await inking(A, false);
  await A.click('#stageX'); await A.until('return stage.hidden');

  // ---------- Vervangen: same page count keeps the marks ----------
  await A.size(1440, 900);
  const same = await sendPdf(A, song, TWO_PAGES, 'hoornpartij-v2.pdf', f.id);
  check(same.rev === 2, 'Vervangen with two pages again', same);
  await A.go('/liedjes/' + song);
  await A.ev(`window.__song=${song}`);
  await A.click('#sStage');
  check(await A.until(`return document.querySelectorAll('#stage .ak-pdf svg.ak-ink path').length===3&&!document.querySelector('#stage .ak-pdfaside')`, 10000), 'the same page count keeps every mark in place, no set-aside line');
  await A.click('#stageX'); await A.until('return stage.hidden');

  // ---------- Vervangen: another page count sets them aside ----------
  const other = await sendPdf(A, song, ONE_PAGE, 'hoornpartij-v3.pdf', f.id);
  check(other.rev === 3, 'Vervangen with one page', other);
  await A.go('/liedjes/' + song);
  await A.ev(`window.__song=${song}`);
  await A.click('#sStage');
  check(await A.until(`return document.querySelectorAll('#stage .ak-pdf canvas').length===1&&!document.querySelector('#stage svg.ak-ink path')&&document.querySelector('#stage .ak-pdfaside')?.textContent.startsWith('3 aantekeningen')`, 10000), 'another page count draws none of them and one line says three are set aside',
    await A.ev(`return [document.querySelectorAll('#stage .ak-pdf canvas').length,document.querySelector('#stage .ak-pdfaside')?.textContent]`));
  if (SHOTS) await A.shot(`${SHOTS}/pdfink-aside-1440.png`);
  check((await privateStrokes(A, song)).length === 3, 'set aside, not deleted');
  await inking(A, true);
  check(await A.until(`return !!document.querySelector('#inkBar [data-a=loose]')`), 'Tekenen offers to clear them');
  await A.ev(`document.querySelector('#inkBar details.layers')?.setAttribute('open','')`);
  await A.click('#inkBar [data-a=loose]');
  check(await A.until(`return !document.querySelector('#stage .ak-pdfaside')`), 'clearing them removes the line');
  check(await A.until(`const r=await (await fetch('/api/ink/${song}')).json();return (r.find(l=>l.private)?.strokes??[]).length===0`, 8000), 'and the strokes');
  await inking(A, false);
  await A.click('#stageX'); await A.until('return stage.hidden');

  // ---------- the text sheet never counts PDF strokes as loose; removing the PDF removes them ----------
  await A.ev(`window.__song=${song}`);
  const fresh = [{ id: 'pdfx', tool: 'pen', w: 0.09, s: 'pdf:' + f.id, o: 0, k: 'p1', p: [[1, 1], [2, 2]] }];
  let put = await call(A, 'PUT', `/api/ink/${song}/private`, { base: 0, strokes: fresh });
  if (put.status === 409) put = await call(A, 'PUT', `/api/ink/${song}/private`, { base: put.j?.current?.rev ?? 0, strokes: fresh });
  check(put.status === 200, 'a fresh PDF stroke', put);
  check((await call(A, 'PUT', `/api/songs/${song}/reading`, { file: 0 })).status === 204, 'Anna reads the band\'s text again');
  await A.go('/liedjes/' + song);
  await A.click('#sStage');
  await A.until("return !!document.querySelector('#stage [data-seq]')", 10000);
  await inking(A, true);
  await A.ev(`document.querySelector('#inkBar details.layers')?.setAttribute('open','')`);
  await sleep(500);
  check(await A.ev(`return !document.querySelector('#inkBar [data-a=loose]')`), 'on the band\'s text the PDF stroke is not offered as loose');
  await inking(A, false);
  await A.click('#stageX'); await A.until('return stage.hidden');
  check((await call(A, 'DELETE', `/api/songs/${song}/files/${f.id}`)).status === 204, 'the PDF is removed');
  check((await privateStrokes(A, song)).length === 0, 'its strokes go with it');
  finish();
} catch (e) { finish(e) }
