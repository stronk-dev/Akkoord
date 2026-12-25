// Word, OpenDocument and text-layer PDFs in the importer (M48). Anna, who
// keeps the band's songs as documents, drops a .docx, an .odt, a PDF with a
// text layer and a scanned PDF on Hele map of zip. The review reads the
// first three as songs (title and artist from the first lines, chords over
// lyrics kept in their columns, a preview per file) and keeps the scan as a
// PDF to retype; nothing reaches the band before Importeren. After it, each
// song carries its original: the Word file is a download only (Bronbestand),
// the text PDF can still be read on Podium. Bram, in the same band, sees
// the songs. Screens at 390 and 1440, light and dark.
// usage: node test/e2e/docimport.mjs <baseURL> <invite Anna> <invite Bram> [screenshot dir]
import { readFileSync } from 'node:fs';
import { page, sleep, check, finish } from './cdp.mjs';
const [BASE, ONE, TWO, SHOTS_ARG] = process.argv.slice(2);
const SHOTS = SHOTS_ARG || process.env.E2E_SHOTS || '';
const b64 = p => readFileSync(new URL('../../testdata/' + p, import.meta.url)).toString('base64');
const FILES = [['havenlicht.docx', b64('bulk/havenlicht.docx')], ['Havenlicht kopie.odt', b64('bulk/havenlicht.odt')],
  ['zomerlicht.pdf', b64('pdf/sheet.pdf')], ['oude scan.pdf', b64('pdf/scan-jpeg.pdf')]];
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const row = t => `[...document.querySelectorAll('#biList li')].find(r=>r.querySelector('.bi-t').textContent===${JSON.stringify(t)})`;

try {
  const A = await page(BASE), B = await page(BASE);
  await A.join(ONE, 'Anna'); await B.join(TWO, 'Bram');
  await A.size(1440, 900);
  await A.go('/liedjes');
  await A.click('#sAdd');
  check(await A.until(`const b=[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Hele map of zip'));b?.click();return !!b`), 'Hele map of zip opens the importer');
  check(await A.ev(`return document.getElementById('biFiles').accept.includes('.docx') && document.getElementById('biFiles').accept.includes('.odt')`), 'the file picker offers .docx and .odt');
  await A.ev(`const save=window.fetch;window.biWrites=[];
    window.fetch=(url,opt)=>{ if(opt?.method==='POST' && String(url).startsWith('/api/songs')) biWrites.push(String(url)); return save(url,opt) };
    const d=new DataTransfer();
    for (const [n,b] of ${JSON.stringify(FILES)}) d.items.add(new File([Uint8Array.from(atob(b),c=>c.charCodeAt(0))],n));
    const f=document.getElementById('biFiles');f.files=d.files;f.dispatchEvent(new Event('change'))`);
  check(await A.until(`return document.querySelectorAll('#biList li').length===4`, 15000), 'the review lists four files', await A.text('#biProgress'));
  const rows = await A.ev(`return [...document.querySelectorAll('#biList li')].map(r=>[r.querySelector('.bi-t').textContent,r.dataset.verdict,r.querySelector('.bi-main > div.small').textContent])`);
  const by = t => rows.find(r => r[0] === t);
  const word = rows.find(r => r[2].includes('havenlicht.docx')), odt = rows.find(r => r[2].includes('kopie.odt'));
  check(word?.[0] === 'Havenlicht' && word[2].includes('Word') && word[2].includes('tekst gelezen') && word[2].includes('2 secties'), 'the Word file is read as a song with its sections', rows);
  check(odt?.[0] === 'Havenlicht' && odt[2].includes('ODT') && [word[1], odt[1]].sort().join() === 'dubbel,nieuw', 'the OpenDocument copy reads the same title and counts as possibly double', rows);
  check(by('Zomerlicht op de kade')?.[2].includes('PDF') && by('Zomerlicht op de kade')[2].includes('tekst gelezen'), 'the text PDF is read as a song, its title from its first line', rows);
  check(by('oude scan')?.[2].includes('overtypen'), 'the scan stays a PDF to retype', rows);
  check(await A.ev(`return ${row('Havenlicht')}.textContent.includes('Voorbeeldband')`), 'the artist comes from the second line');
  check((await call(A, 'GET', '/api/songs')).j.length === 0 && (await A.ev('return biWrites.length')) === 0, 'the review leaves the band unchanged');
  await A.ev(`${row('Havenlicht')}.querySelector('[data-r=pre]').click()`);
  check(await A.until(`return /G {14}D\\nLangs de kade brandt het licht/.test(document.querySelector('.bi-pre')?.textContent||'')`), 'the preview keeps the chords over the right words');
  await A.ev(`document.querySelector('#biList .bi-pre').closest('li').querySelector('[data-r=pre]').click()`);
  await A.ev(`${row('Zomerlicht op de kade')}.querySelector('[data-r=pre]').click()`);
  check(await A.until(`return /G {11}C {8}D\\nLampen gaan aan langs het water/.test(document.querySelector('.bi-pre')?.textContent||'')`), 'the PDF preview keeps the chords over the right words',
    await A.ev(`return document.querySelector('.bi-pre')?.textContent.slice(0,300)`));
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h); await sleep(250);
    check(await A.ev(`const d=document.querySelector('#bulkImport');return [d,...d.querySelectorAll('.bi-list,.bi-row')].every(e=>e.scrollWidth<=e.clientWidth+1)&&d.getBoundingClientRect().right<=innerWidth+1`), 'the review fits ' + w);
    if (SHOTS) {
      await A.shot(`${SHOTS}/docimport-review-${w}.png`);
      await dark(A, true); await sleep(200); await A.shot(`${SHOTS}/docimport-review-${w}-dark.png`); await dark(A, false);
    }
  }
  await A.size(1440, 900);
  await A.click('#biGo');
  check(await A.until(`return /3 van 3 geïmporteerd/.test(document.querySelector('#biProgress').textContent)`, 15000), 'three chosen songs are imported (the double is left out)', await A.text('#biProgress'));
  const songs = (await call(A, 'GET', '/api/songs')).j;
  const haven = songs.find(s => s.title === 'Havenlicht'), zomer = songs.find(s => s.title === 'Zomerlicht op de kade'), scan = songs.find(s => s.title === 'oude scan');
  check(songs.length === 3 && haven && zomer && scan, 'the band has the three songs', songs.map(s => s.title));
  const hf = (await call(A, 'GET', `/api/songs/${haven.id}/files`)).j, zf = (await call(A, 'GET', `/api/songs/${zomer.id}/files`)).j;
  check(hf.length === 1 && /^(havenlicht\.docx|Havenlicht kopie\.odt)$/.test(hf[0].name) && /wordprocessingml|opendocument/.test(hf[0].mime), 'the Word or ODT file stays on its song', hf);
  check(zf.length === 1 && zf[0].mime === 'application/pdf', 'the PDF stays on its song', zf);
  const text = await A.ev(`return (await (await fetch('/api/songs/${haven.id}')).json()).body`);
  check(/Artist: Voorbeeldband/.test(text) && /\[Refrein\]\nC {8}G {9}D\nBlijf nog even/.test(text), 'the song text is the band\'s chords-over-lyrics source', text);
  const dl = await A.ev(`const r=await fetch('/api/songs/${haven.id}/files/${hf[0].id}');return [r.headers.get('content-disposition'),r.headers.get('content-security-policy')]`);
  check(/^attachment;/.test(dl[0]) && /sandbox/.test(dl[1]), 'the original is served only as a download', dl);

  // ---------- the song: the original's chip ----------
  await A.go('/liedjes/' + haven.id);
  await A.click('#sRecBtn');
  check(await A.until(`const c=document.querySelector('#sFiles [data-file]');return c?.offsetWidth>0 && c.querySelector('.pdf-mine')?.textContent==='Bronbestand'`), 'Bronnen shows the original\'s chip, marked Bronbestand');
  await A.click('#sFiles [data-file]');
  check(await A.until(`return document.querySelectorAll('.ctx [role=menuitem]').length>0`), 'the chip opens its menu');
  const items = await A.ev(`return [...document.querySelectorAll('.ctx [role=menuitem]')].map(b=>b.querySelector('.mi-l').firstChild.textContent)`);
  check(items.includes('Downloaden') && items.includes('Bijlage verwijderen') && !items.includes('Lezen op het Podium'), 'a Word original downloads or goes, never a reading view', items);
  if (SHOTS) {
    await A.shot(`${SHOTS}/docimport-chip-1440.png`);
    await A.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    await A.size(390, 844); await sleep(300);
    await A.click('#sFiles [data-file]'); await sleep(300);
    await A.shot(`${SHOTS}/docimport-chip-390.png`);
    await dark(A, true); await sleep(200); await A.shot(`${SHOTS}/docimport-chip-390-dark.png`); await dark(A, false);
    await A.size(1440, 900);
  }
  await A.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  check((await call(A, 'PUT', `/api/songs/${zomer.id}/reading`, { file: zf[0].id })).status === 204, 'the text PDF can still be read on Podium');
  check((await call(B, 'GET', '/api/songs')).j.length === 3, 'Bram sees the imported songs');
  finish();
} catch (e) { finish(e) }
