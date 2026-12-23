// S59 (J11 decision 3): the band ink layer keeps a history. Noor gums Bram's
// marks on the band layer by mistake; the toast names whose and how many with
// Ongedaan maken, which puts them back. Gummed band marks of someone else stay
// 30 days in the song's Geschiedenis with Terugzetten, so Henk's printed sheet
// can carry them again. Gumming your own marks goes as before: no toast, no history.
// Shots (E2E_SHOTS): the toast and Geschiedenis at 1440 and 390, light and dark.
// usage: node test/e2e/inkband.mjs <baseURL> <invite> <direct>   (see run.sh)
import { page, check, finish, sleep } from './cdp.mjs';
import { songAction } from './song-actions.mjs';
const [base, invite, second] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const song = `Title: Gumlijn
Key: C

[Couplet]
C          G
Over de brug
Am         F
langs het water

[Refrein]
F    G    C
la la la
`;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
// A horizontal stroke on the Couplet's top, y rows down, dense so a gum touch anywhere on it hits.
const stroke = (id, y) => ({ id, tool: 'pen', color: '#c0392b', w: 0.15, s: 'Couplet', o: 0, k: '', p: Array.from({ length: 11 }, (_, i) => [1 + i * 0.3, y]) });
const band = async (p, id) => (await call(p, 'GET', `/api/ink/${id}`)).j?.find(l => l.layer === 0) ?? { rev: 0, strokes: [] };
const onSheet = (sid) => `return !!document.querySelector('#pages svg.ak-ink [data-id="${sid}"]')`;
// The bar's gum (one tap: one stroke), then a real mouse contact on the stroke's middle.
const gum = async (p, sid) => {
  if (!await p.ev(`return !!document.querySelector('#pages svg.ak-ink [data-id="${sid}"]')`)) return false;
  // One tap picks the gum for one stroke; a tap that landed on a bar being redrawn is tapped again.
  let on = false;
  for (let k = 0; k < 3 && !on; k++) {
    await p.click('#inkBar [data-tool=eraser]');
    on = await p.until(`return !!document.querySelector('#inkBar [data-tool=eraser].on')`, 1000);
    if (!on) await sleep(400);
  }
  if (!on) { console.log('gum not picked', await p.ev(`return document.getElementById('inkBar').innerHTML.slice(0,400)`)); return false }
  // Measured after the pick: picking the gum may refit the sheet above the bar.
  let pt = await p.ev(`const e=document.querySelector('#pages svg.ak-ink [data-id="${sid}"]');if(!e)return null;
    e.scrollIntoView({block:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
  if (!pt) return false;
  // Wait until the sheet stands still (a smooth scroll or a refit), then aim.
  for (let k = 0; k < 10; k++) {
    await sleep(150);
    const again = await p.ev(`const r=document.querySelector('#pages svg.ak-ink [data-id="${sid}"]')?.getBoundingClientRect();return r&&{x:r.left+r.width/2,y:r.top+r.height/2}`);
    if (!again) return false;
    if (Math.abs(again.x - pt.x) < 0.5 && Math.abs(again.y - pt.y) < 0.5) break;
    pt.x = again.x; pt.y = again.y;
  }
  const m = (type, x, buttons) => p.send('Input.dispatchMouseEvent', { type, x, y: pt.y, button: 'left', buttons, clickCount: 1 });
  await m('mouseMoved', pt.x - 4, 0); await m('mousePressed', pt.x - 4, 1);
  for (let i = 0; i <= 4; i++) await m('mouseMoved', pt.x - 4 + i * 2, 1);
  await m('mouseReleased', pt.x + 4, 0);
  await sleep(650);
  if (await p.ev(`return !!document.querySelector('#pages svg.ak-ink [data-id="${sid}"]')`))
    check(false, 'gum missed ' + sid, await p.ev(`const h=document.elementFromPoint(${pt.x},${pt.y});return [h?.className?.baseVal??h?.className,h?.closest('[id]')?.id,document.querySelector('#inkBar [data-tool].on')?.dataset.tool,document.body.classList.contains('inking'),[...document.querySelectorAll('.ctx,.pop')].length,document.getElementById('insp')?.hidden]`)); // past the gum's double tap, so the next tap is one-shot again
  return true;
};
const shot = async (p, name) => { if (SHOTS) await p.shot(`${SHOTS}/inkband-${name}.png`) };

try {
  const p = await page(base), q = await page(base);
  await p.join(invite, 'Noor');
  await q.join(second, 'Bram');
  const noor = (await call(p, 'GET', '/api/me')).j.id, bram = (await call(q, 'GET', '/api/me')).j.id;
  const id = (await call(p, 'POST', '/api/songs', { body: song })).j.id;
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}));localStorage.removeItem('akkoord.penHint')");

  const rounds = [[1440, 'light'], [1440, 'dark'], [390, 'light'], [390, 'dark']];
  for (const [i, [w, scheme]] of rounds.entries()) {
    const tag = `${w}-${scheme}`, first = i === 0;
    const b1 = `b1r${i}`, b2 = `b2r${i}`, n1 = `n1r${i}`;
    // Bram's two marks and Noor's own on the band layer.
    // Each round starts from a clean band layer: Bram wipes his own marks of the last round (nothing kept).
    let l = await band(q, id);
    check((await call(q, 'PUT', `/api/ink/${id}/0`, { base: l.rev, strokes: [stroke(b1, 0.5), stroke(b2, 2)] })).status === 200, `${tag}: Bram draws two marks on the band layer`);
    if (!first) check((await call(q, 'GET', `/api/ink/${id}/erased`)).j?.length === 0, `${tag}: Bram wiping his own marks kept nothing`);
    l = await band(p, id);
    check((await call(p, 'PUT', `/api/ink/${id}/0`, { base: l.rev, strokes: [...l.strokes, stroke(n1, 3.5)] })).status === 200, `${tag}: Noor draws her own`);
    l = await band(p, id);
    check(l.strokes.find(s => s.id === b1)?.a === bram && l.strokes.find(s => s.id === n1)?.a === noor, `${tag}: the server stamps who drew each band mark`, l.strokes.map(s => [s.id, s.a]));

    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await p.size(w, w === 390 ? 844 : 900); await sleep(250);
    await p.go('/liedjes/' + id);
    check(await p.until(onSheet(b1) + `&&!!document.querySelector('#pages svg.ak-ink [data-id="${n1}"]')`, 8000), `${tag}: the band marks are on Noor's sheet`);
    if (first) { await q.go('/liedjes/' + id); check(await q.until(onSheet(b1), 8000), 'Bram has the song open with his marks'); await p.send('Page.bringToFront'); await sleep(200) }

    // Tekenen on the Band layer; Noor gums her own mark: as before, no toast, nothing kept.
    await songAction(p, 'ink');
    check(await p.until(`return !document.getElementById('inkBar').hidden`, 3000), `${tag}: Tekenen is on`);
    await p.click('#inkBar [data-target=band]');
    check(await p.until(`return !!document.querySelector('#inkBar [data-target=band].on')`, 2000), `${tag}: the pen writes on the Band layer`);
    await p.ev(`document.getElementById('toast').hidden=true`);
    check(await gum(p, n1), `${tag}: Noor gums her own mark`);
    check(await p.until(`return !${onSheet(n1).slice(7)}`, 2000), `${tag}: her mark is off the sheet`);
    await sleep(1500); // the save waits 700 ms
    if (first) {
      check(!(await band(p, id)).strokes.some(s => s.id === n1) && !/weggegumd/.test(await p.text('#toast')), 'own marks: gone, no toast');
      check((await call(p, 'GET', `/api/ink/${id}/erased`)).j?.length === 0, 'own marks: nothing kept in the history');
    }

    // Noor gums Bram's two marks (thinking she was on her own layer): one toast names them.
    check(await gum(p, b1) && await gum(p, b2), `${tag}: Noor gums Bram's two marks`);
    const toastOk = await p.until(`const t=document.getElementById('toast');return !t.hidden&&t.textContent.includes('2 krabbels van Bram weggegumd op de bandlaag.')&&!!t.querySelector('button.undo')&&t.querySelector('button.undo').textContent.includes('Ongedaan maken')`, 5000);
    check(toastOk, `${tag}: the toast says 2 krabbels van Bram weggegumd op de bandlaag · Ongedaan maken`, await p.text('#toast'));
    const fit = await p.ev(`const t=document.getElementById('toast'),r=t.getBoundingClientRect();return {in:r.left>=0&&r.right<=innerWidth+0.5&&r.bottom<=innerHeight,w:Math.round(r.width)}`);
    check(fit.in, `${tag}: the toast fits the screen`, fit);
    await shot(p, `toast-${tag}`);

    if (first) {
      // Ongedaan maken: both back, still Bram's, out of the history; Bram's page gets them live.
      await p.click('#toast button.undo');
      check(await p.until(onSheet(b1) + `&&!!document.querySelector('#pages svg.ak-ink [data-id="${b2}"]')`, 5000), 'Ongedaan maken: Bram\'s marks are back on Noor\'s sheet');
      l = await band(p, id);
      check(l.strokes.find(s => s.id === b1)?.a === bram && l.strokes.find(s => s.id === b2)?.a === bram, 'Ongedaan maken: on the band layer, still Bram\'s', l.strokes.map(s => [s.id, s.a]));
      check((await call(p, 'GET', `/api/ink/${id}/erased`)).j?.length === 0, 'Ongedaan maken: the history is empty again');
      check(await q.until(onSheet(b1), 5000), 'Bram\'s own page shows them again');
      // Gummed once more; this time the toast goes by.
      await gum(p, b1); await gum(p, b2);
      check(await p.until(`return document.getElementById('toast').textContent.includes('2 krabbels van Bram')`, 5000), 'gummed again: the toast again');
      check(await q.until(`return !${onSheet(b1).slice(7)}`, 5000), 'Bram\'s page loses them too');
    }
    await p.ev(`document.getElementById('toast').hidden=true`);
    await p.click('#inkBar [data-a=close]');
    await sleep(300);

    // Geschiedenis: the gummed marks of others, by whom and when, with Terugzetten.
    await songAction(p, 'versions');
    await p.until(`return !!document.querySelector('#inspB [data-va=history]')`);
    await p.click('#inspB [data-va=history]');
    const row = await p.until(`const g=document.querySelector('#inspB .inkgone');if(!g)return;const li=[...g.querySelectorAll('li')];return {h:g.querySelector('h3')?.textContent,n:li.length,t:li[0]?.textContent,btn:li[0]?.querySelector('[data-inkback]')?.textContent.trim()}`, 5000);
    check(row && row.h === 'Weggegumd op de bandlaag' && row.n === 1 && row.t.includes('2 krabbels van Bram') && row.t.includes('weggegumd door Noor') && row.btn === 'Terugzetten',
      `${tag}: Geschiedenis lists 2 krabbels van Bram, weggegumd door Noor, with Terugzetten`, row);
    const panelFit = await p.ev(`const g=document.querySelector('#inspB .inkgone');if(!g)return {in:false,over:['missing']};const over=[...g.querySelectorAll('*')].filter(e=>e.getClientRects().length&&e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).overflow!=='visible').map(e=>e.className||e.tagName);const r=g.getBoundingClientRect();return {over,in:r.left>=0&&r.right<=innerWidth+0.5}`);
    check(panelFit.in && !panelFit.over.length, `${tag}: the history block fits`, panelFit);
    await shot(p, `history-${tag}`);
    await p.click('#inspB .inkgone [data-inkback]');
    check(await p.until(`return !document.querySelector('#inspB .inkgone')`, 5000), `${tag}: Terugzetten: the entry leaves Geschiedenis`);
    check(await p.until(`return document.getElementById('toast').textContent.includes('Weer op de bandlaag.')`, 3000), `${tag}: Terugzetten says Weer op de bandlaag.`);
    l = await band(p, id);
    check(l.strokes.find(s => s.id === b1)?.a === bram && l.strokes.find(s => s.id === b2)?.a === bram, `${tag}: Terugzetten: Bram's marks are on the band layer again`, l.strokes.map(s => [s.id, s.a]));
    if (first) check(await q.until(onSheet(b1), 5000), 'Terugzetten: Bram\'s page shows them again');
    await p.ev(`document.getElementById('inspX')?.click()`);
    await sleep(200);
  }
  // A member of another band sees none of it.
  check((await call(q, 'GET', `/api/ink/${id + 100000}/erased`)).status === 404, 'an unknown song has no history');
  finish();
} catch (e) { finish(e) }
