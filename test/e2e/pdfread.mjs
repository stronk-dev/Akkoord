// A PDF as a member's own reading view (M29). Anna (horns) adds the
// arranger's PDF to a song from Bronnen, taps its chip and picks Lezen op het
// Podium; Bram, in the same band, still reads the band's text. On Podium and
// in the set the PDF's pages are the song's pages, drawn by Akkoord's own
// reader on a canvas (no embed, no external service): the pedal turns them
// and goes on to the next song after the last page; Bandtekst lezen switches
// to the band's text on this screen only; text tools are hidden on a PDF
// page; stage light tints it. Offline the kept copy still opens. Screens at
// 390 and 1440, light and dark.
// usage: node test/e2e/pdfread.mjs <baseURL> <invite Anna> <invite Bram> [screenshot dir]
import { readFileSync } from 'node:fs';
import { page, sleep, check, finish } from './cdp.mjs';
const [BASE, ONE, TWO, SHOTS_ARG] = process.argv.slice(2);
const SHOTS = SHOTS_ARG || process.env.E2E_SHOTS || '';
const PDF = readFileSync(new URL('../../testdata/pdf/sheet.pdf', import.meta.url)).toString('base64');
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const key = async (p, k) => {
  const code = { ArrowRight: 39, ArrowLeft: 37 }[k];
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code });
};
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
// How much of the shown page's canvas is ink (not white): a drawn page has some.
const inked = `const c=[...document.querySelectorAll('#stage .ak-pdf')].find(e=>!e.hidden)?.querySelector('canvas');if(!c||!c.width)return 0;
  const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=16)if(d[i]<128)n++;return n`;
const shownPage = `return [...document.querySelectorAll('#stage>.ak-page')].findIndex(e=>!e.hidden)`;
const status = (p, txt) => p.until(`return samenGroup.textContent.includes(${JSON.stringify(txt)}) && !samen.hidden && (samen.textContent.includes(${JSON.stringify(txt)})||(!samenResume.hidden&&samenResume.textContent.includes(${JSON.stringify(txt)})))`);
// The Samen control on Podium (as followset.mjs): Samen leiden starts at once; the rest is a menu row.
async function samen(p, name) {
  await p.until("return !samen.hidden && samen.textContent!=='Offline' && samen.textContent!=='Verbinden…'");
  if (await p.ev("return !stage.hidden&&stageMore.offsetWidth&&!samen.offsetWidth&&stageTools.contains(samen)")) await p.click('#stageMore');
  if (name === 'Samen starten' && await p.ev("return samen.dataset.mode==='start'")) { await p.click('#samen'); return }
  await p.click('#samen');
  const ok = await p.until(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(name)});b?.click();return !!b`);
  if (!ok) throw Error(name + ' unavailable: ' + await p.text('#samen'));
}

try {
  const A = await page(BASE), B = await page(BASE);
  await A.join(ONE, 'Anna'); await B.join(TWO, 'Bram');
  const body = (t, k) => `Title: ${t}\nArtist: Voorbeeld\nKey: ${k}\nTempo: 100\n\n[Couplet]\n${k}     D\nLangs de kade\n`;
  const s1 = (await call(A, 'POST', '/api/songs', { body: body('Koperen ochtend', 'G') })).j.id;
  const s2 = (await call(A, 'POST', '/api/songs', { body: body('Havenlicht', 'C') })).j.id;
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Vrijdag', items: [{ song: s1 }, { song: s2 }] })).j.id;

  // ---------- PDF toevoegen in Bronnen: a file picker, one file ----------
  await A.size(1440, 900);
  await A.go('/liedjes/' + s1);
  await A.ev(`const bytes=Uint8Array.from(atob(${JSON.stringify(PDF)}),c=>c.charCodeAt(0));
    HTMLInputElement.prototype.click=function(){if(this.type!=='file')return;const dt=new DataTransfer();dt.items.add(new File([bytes],'hoornpartij.pdf',{type:'application/pdf'}));this.files=dt.files;this.dispatchEvent(new Event('change'))}`);
  await A.click('#sRecBtn');
  check(await A.until(`return !!document.getElementById('pdfAdd')`), 'Bronnen offers PDF toevoegen');
  await A.click('#pdfAdd');
  check(await A.until(`return !!document.querySelector('#sFiles [data-file]')`), 'the PDF appears as a chip of the song');
  const files = (await call(A, 'GET', `/api/songs/${s1}/files`)).j;
  check(files.length === 1 && files[0].name === 'hoornpartij.pdf' && files[0].rev === 1, 'the PDF is the band\'s attachment', files);
  if (SHOTS) await A.shot(`${SHOTS}/pdfread-bronnen-1440.png`);

  // ---------- the chip's menu: Lezen op het Podium ----------
  await A.click('#sFiles [data-file]');
  check(await A.until(`return [...document.querySelectorAll('.ctx [role=menuitem]')].some(b=>b.textContent.includes('Lezen op het Podium'))`), 'the chip opens a menu with Lezen op het Podium');
  const items = await A.ev(`return [...document.querySelectorAll('.ctx [role=menuitem]')].map(b=>b.querySelector('.mi-l').firstChild.textContent)`);
  check(['PDF apart openen', 'Overtypen naar tekst', 'Vervangen…'].every(x => items.includes(x)), 'the menu also opens, retypes and replaces', items);
  if (SHOTS) await A.shot(`${SHOTS}/pdfread-menu-1440.png`);
  await A.ev(`[...document.querySelectorAll('.ctx [role=menuitem]')].find(b=>b.textContent.includes('Lezen op het Podium')).click()`);
  check(await A.until(`return document.querySelector('#sFiles .pdf-mine')?.textContent==='Podium'`), 'the chip says Podium after one tap');
  if (SHOTS) {
    await A.size(390, 844); await sleep(300);
    await A.click('#sFiles [data-file]'); await sleep(300);
    await A.shot(`${SHOTS}/pdfread-menu-390.png`);
    await dark(A, true); await sleep(200); await A.shot(`${SHOTS}/pdfread-menu-390-dark.png`); await dark(A, false);
    await A.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"); await sleep(200);
    await A.size(1440, 900); await sleep(200);
  }
  const mine = (await call(A, 'GET', '/api/readings')).j;
  check(mine.length === 1 && mine[0].song === s1 && mine[0].file === files[0].id, 'Anna reads the song as the PDF', mine);
  check((await call(B, 'GET', '/api/readings')).j.length === 0, 'Bram still reads the band\'s text');

  // ---------- the set on Podium: the PDF pages, the pedal ----------
  await A.ev("localStorage.removeItem('akkoord.stage.auto')");
  await A.go('/setlijsten/' + set);
  await A.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await A.click('#lMain [data-a=playall]');
  check(await A.until("return !stage.hidden&&stageQ.textContent.startsWith('1/')&&document.querySelectorAll('#stage .ak-pdf canvas').length===2", 10000), 'Podium shows the PDF\'s two pages for the first song',
    await A.ev("return document.getElementById('stage').innerHTML.slice(0,300)"));
  check(await A.until(inked, 8000) > 50, 'the first page is drawn on its canvas', await A.ev(inked));
  check(await A.ev("return !document.querySelector('#stage .ak-pdfgap:not([hidden])')"), 'no gap line on a page that is drawn in full');
  check(await A.ev("return !document.querySelector('#stage .ak-head')"), 'no band sheet on the PDF song');
  check(await A.ev("return document.getElementById('stageDn').parentElement.hidden&&document.getElementById('stageLay').hidden&&!document.getElementById('stageRead').hidden"), 'transpose and the layout switch are hidden; Bandtekst lezen is there');
  if (SHOTS) { await A.shot(`${SHOTS}/pdfread-stage-1440.png`); await dark(A, true); await sleep(200); await A.shot(`${SHOTS}/pdfread-stage-1440-dark.png`); await dark(A, false) }
  await key(A, 'ArrowRight');
  check(await A.until(`${shownPage.replace('return ', 'return (')})===1`), 'the pedal turns to the PDF\'s second page');
  check(await A.until(inked, 8000) > 20, 'the second page is drawn');
  await key(A, 'ArrowRight');
  check(await A.until("return stageQ.textContent.startsWith('2/')&&!!document.querySelector('#stage .ak-head')&&!document.querySelector('#stage .ak-pdf')"), 'past the last page the pedal goes on to the next song, as the band\'s text');
  await key(A, 'ArrowLeft');
  check(await A.until(`return stageQ.textContent.startsWith('1/')&&document.querySelectorAll('#stage .ak-pdf').length===2&&(${shownPage.replace('return ', '')})===1`), 'back from the next song lands on the PDF\'s last page');

  // ---------- Bandtekst lezen: this screen only ----------
  await A.click('#stageRead');
  check(await A.until("return !!document.querySelector('#stage .ak-head')&&!document.querySelector('#stage .ak-pdf')&&document.getElementById('stageRead').textContent.includes('PDF lezen')"), 'Bandtekst lezen shows the band\'s text and offers PDF lezen');
  check((await call(A, 'GET', '/api/readings')).j.length === 1, 'the saved choice is unchanged');
  await A.click('#stageRead');
  check(await A.until("return document.querySelectorAll('#stage .ak-pdf').length===2"), 'PDF lezen brings the pages back');

  // ---------- stage light tints the page ----------
  await A.ev("document.querySelector('#stageLights [data-light=dark]').click()");
  check(await A.until("return getComputedStyle(document.querySelector('#stage .ak-pdf canvas')).filter.includes('invert')"), 'Donker turns the page white on black');
  if (SHOTS) await A.shot(`${SHOTS}/pdfread-stage-1440-donker.png`);
  await A.ev("document.querySelector('#stageLights [data-light=normal]').click()");

  // ---------- 390: the page fits the phone ----------
  await A.size(390, 844); await sleep(400);
  check(await A.until(`const p=[...document.querySelectorAll('#stage .ak-pdf')].find(e=>!e.hidden);const s=document.getElementById('stage');return p&&p.offsetWidth<=s.clientWidth+1&&p.offsetHeight<=s.clientHeight+1&&p.offsetWidth>300`), 'at 390 the page is fitted to the stage',
    await A.ev(`const p=[...document.querySelectorAll('#stage .ak-pdf')].find(e=>!e.hidden);const s=document.getElementById('stage');return [p?.offsetWidth,p?.offsetHeight,s.clientWidth,s.clientHeight]`));
  check(await A.until(inked, 8000) > 20, 'at 390 the page is drawn');
  if (SHOTS) { await A.shot(`${SHOTS}/pdfread-stage-390.png`); await dark(A, true); await sleep(200); await A.shot(`${SHOTS}/pdfread-stage-390-dark.png`); await dark(A, false) }
  await A.click('#stageX');
  await A.until("return stage.hidden");

  // ---------- Bram: the same set, the band's text ----------
  await B.go('/setlijsten/' + set);
  await B.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await B.click('#lMain [data-a=playall]');
  check(await B.until("return !stage.hidden&&!!document.querySelector('#stage .ak-head')&&!document.querySelector('#stage .ak-pdf')&&document.getElementById('stageRead').hidden"), 'Bram\'s Podium shows the band\'s text, no PDF and no switch');
  await B.click('#stageX');
  await B.until("return stage.hidden");

  // ---------- Samen: the song follows the leader, the pages stay the reader's own ----------
  check((await call(B, 'PUT', `/api/songs/${s1}/reading`, { file: files[0].id })).status === 204, 'Bram picks the PDF too');
  await A.size(1440, 900); await B.size(390, 844);
  for (const p of [A, B]) {
    await p.ev("localStorage.removeItem('akkoord.stage.auto')");
    await p.go('/setlijsten/' + set);
    await p.until("return !!document.querySelector('#lMain [data-a=playall]')");
  }
  await A.click('#lMain [data-a=playall]');
  await A.until("return !stage.hidden&&document.querySelectorAll('#stage .ak-pdf').length===2", 10000);
  await samen(A, 'Samen starten');
  check(await status(B, 'Anna leidt'), 'Samen: Bram is invited');
  await samen(B, 'Stil volgen');
  check(await B.until("return samen.dataset.mode==='follow'&&!stage.hidden&&stageQ.textContent.startsWith('1/')&&document.querySelectorAll('#stage .ak-pdf').length===2", 10000), 'Samen: Bram follows onto Podium, on his PDF of the first song',
    await B.ev("return [samen.dataset.mode,stage.hidden,stageQ.textContent]"));
  await sleep(800);
  await key(B, 'ArrowRight');
  check(await B.until(`return (${shownPage.replace('return ', '')})===1&&samen.dataset.mode==='follow'`), 'Samen: Bram turns his own PDF page and still follows',
    await B.ev(`return [samen.dataset.mode,(${shownPage.replace('return ', '')}),document.activeElement?.id||document.activeElement?.tagName]`));
  await key(A, 'ArrowRight');
  check(await A.until(`return (${shownPage.replace('return ', '')})===1`), 'Samen: Anna turns her own PDF page');
  await sleep(1500);
  check(await B.ev(`return (${shownPage.replace('return ', '')})===1&&stageQ.textContent.startsWith('1/')`), 'Samen: the leader\'s PDF page is not sent to Bram');
  await key(A, 'ArrowRight');
  check(await B.until("return stageQ.textContent.startsWith('2/')&&!document.querySelector('#stage .ak-pdf')&&!!document.querySelector('#stage [data-seq]')", 8000), 'Samen: the next song reaches Bram as the band\'s text',
    await B.ev("return [samen.dataset.mode,stageQ.textContent]"));
  await samen(A, 'Stoppen');
  for (const p of [A, B]) { await p.click('#stageX'); await p.until("return stage.hidden") }

  // ---------- Vervangen keeps the choice ----------
  const rep = await A.ev(`const bytes=Uint8Array.from(atob(${JSON.stringify(PDF)}),c=>c.charCodeAt(0));const r=await fetch('/api/songs/${s1}/files/${files[0].id}?name=hoornpartij-v2.pdf',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/pdf'},body:bytes});return r.json()`);
  check(rep.rev === 2 && (await call(A, 'GET', '/api/readings')).j[0]?.rev === 2, 'Vervangen keeps the reading view and counts the revision', rep);

  // ---------- offline: the kept copy opens ----------
  await A.size(1440, 900);
  await A.go('/liedjes/' + s1);
  await A.click('#sStage');
  check(await A.until("return document.querySelectorAll('#stage .ak-pdf canvas').length===2", 10000), 'one song on Podium shows its PDF too');
  check(await A.until(`for(const k of await caches.keys())for(const r of await (await caches.open(k)).keys())if(/\\/songs\\/${s1}\\/files\\/\\d+$/.test(new URL(r.url).pathname))return true;return false`, 8000), 'the device keeps the PDF it read');
  await A.click('#stageX');
  await A.send('Network.enable');
  await A.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await A.ev(`location.reload()`); await sleep(1500);
  await A.until("return document.body.dataset.ready==='1'", 15000);
  await A.click('#sStage');
  check(await A.until("return document.querySelectorAll('#stage .ak-pdf canvas').length===2", 10000), 'offline the PDF still opens on Podium',
    await A.ev("return document.getElementById('stage').textContent.slice(0,200)"));
  check(await A.until(inked, 8000) > 50, 'offline the page is drawn');
  await A.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  finish();
} catch (e) { finish(e) }
