// Browser test of a pupil's take to the teacher through the lesbrief (S98,
// W53). The teacher switches Opnames van leerlingen ontvangen on for one
// link (the panel switch comes later; the route is the teacher's). A pupil
// without an account, at 390 px, sees Stuur je opname under the assignment,
// types the name her teacher knows her by, says she is under 16 and hands
// the phone to a parent, who reads what is kept and ticks consent. Without
// script she picks a voice memo and sends it: Verstuurd naar je docent,
// only the teacher hears it, gone on a date, her own link to keep. The
// teacher answers with a moment; the pupil reads it on Jouw opnames and the
// lesbrief says 1 met een reactie. Withdrawing erases everything. Every
// screen is drawn at 390 and 1440, light and dark.
// usage: node test/e2e/lesinbox.mjs <baseURL> <invite> [screenshot dir]
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2), SHOTS = process.argv[4] || process.env.E2E_SHOTS;
const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j,t}})()`;

// A three-second voice memo, as a phone would save it (a wav with a title tag).
function memo(file) {
  const rate = 8000, n = rate * 3, info = Buffer.from('LIST\x16\x00\x00\x00INFOINAM\x0a\x00\x00\x00Kerkstraat', 'binary');
  const b = Buffer.alloc(44 + info.length + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + info.length + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  info.copy(b, 36);
  const d = 36 + info.length;
  b.write('data', d); b.writeUInt32LE(n * 2, d + 4);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 330 * i / rate)), d + 8 + i * 2);
  writeFileSync(file, b);
}

const dir = mkdtempSync(join(tmpdir(), 'lesinbox-'));
try {
  const A = await newPage(BASE);
  await A.join(INV, 'Joost');
  await A.size(1440, 900);
  const song = (await A.ev(req('POST', '/api/songs', { body: 'Title: Kadelicht\nKey: G\n\n[Couplet]\nG D\nvlinderkoorts in de stille straat\n\n[Refrein]\nC G\nzilverspoor zingt mee\n' }))).j.id;
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Winterset', items: [{ song }] }))).j;
  const link = (await A.ev(req('POST', `/api/setlists/${set.id}/lesbrief`, { times: 'Dinsdag 15:00', days: 30, for: '', rev: set.rev, practice: [{ item: 0, section: 'Refrein', reps: 4 }] }))).j;
  check(link?.path?.startsWith('/lesbrief/'), 'the teacher has a lesbrief with one assignment', link);
  const inbox = `/api/setlists/${set.id}/lesbrief/${link.ref}/inbox`;
  check((await A.ev(req('PUT', inbox, { on: true }))).j?.on === true, 'the teacher switches Opnames van leerlingen ontvangen on for this link');

  const O = await newPage(BASE); // a fresh browser context: the pupil's phone, signed out
  await O.size(390, 844);
  const nav = async path => { await O.send('Page.navigate', { url: BASE + path }); await sleep(700); await O.until(`return document.readyState==='complete'`) };
  const submit = async sel => { const before = await O.ev(`return location.href`); await O.ev(`document.querySelector(${JSON.stringify(sel)}).requestSubmit()`); await O.until(`return location.href!==${JSON.stringify(before)}||document.readyState==='complete'`); await sleep(700); await O.until(`return document.readyState==='complete'`) };
  const fits = () => O.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('main button,main input:not([type=hidden]):not([type=radio]):not([type=checkbox]),main a')].filter(e=>e.offsetParent).every(e=>e.getBoundingClientRect().height>=44||e.closest('.remarks')||e.closest('.sub'))`);
  const shots = async name => {
    if (!SHOTS) return;
    for (const dark of [false, true]) {
      await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      for (const [w, h] of [[390, 844], [1440, 900]]) { await O.size(w, h); await sleep(200); await O.shot(`${SHOTS}/lesinbox-${name}-${w}${dark ? '-dark' : ''}.png`) }
    }
    await O.send('Emulation.setEmulatedMedia', { features: [] }); await O.size(390, 844);
  };

  // ---------- the lesbrief: Stuur je opname under the assignment ----------
  await nav(link.path);
  const task = await O.ev(`const a=document.querySelector('#oefenen .task a.send');return a?{t:a.textContent,h:a.getAttribute('href')}:null`);
  check(task?.t === 'Stuur je opname' && task.h.endsWith('/stuur?taak=1'), 'the assignment carries Stuur je opname', task);
  check(/Alleen je docent hoort hem/.test(await O.ev(`return document.getElementById('stuur')?.innerText||''`)), 'the page block says only the teacher hears it');
  await O.ev(`document.getElementById('stuur').scrollIntoView()`); await shots('lesbrief'); await O.ev(`scrollTo(0,0)`);
  await O.ev(`document.querySelector('#oefenen .task a.send').click()`); await sleep(800);

  // ---------- first time on this device: name and age ----------
  const first = await O.ev(`return document.body.innerText`);
  check(/Hoe noemt je docent je\?/.test(first) && /Ben je 16 jaar of ouder\?/.test(first) && !(await O.ev(`return !!document.querySelector('script')`)), 'the send page asks a name and the age, without script', first);
  check(await fits(), 'it fits a phone, with 44 px targets');
  await shots('stap');
  await O.ev(`document.getElementById('lbName').value='Mila';document.querySelector('input[value=under16]').checked=true`);
  await submit('main form');
  const parent = await O.ev(`return document.body.innerText`);
  check(/Voor een ouder of verzorger/.test(parent) && /Alleen de docent die deze lesbrief maakte/.test(parent) && /Geen e-mailadres, telefoonnummer of geboortedatum/.test(parent) && /4 maanden/.test(parent) && /Toestemming intrekken|intrekken/.test(parent), 'under 16: the parent screen in four lines', parent);
  check(await fits(), 'the parent screen fits a phone');
  await shots('ouder');
  await O.ev(`document.querySelector('#lbConsent button').click()`); await sleep(300);
  check(/Voor een ouder of verzorger/.test(await O.ev(`return document.body.innerText`)), 'without the tick nothing goes further');
  await O.ev(`document.querySelector('#lbConsent input[name=ja]').checked=true`);
  await submit('#lbConsent');

  // ---------- the file form ----------
  const form = await O.ev(`return document.body.innerText`);
  check(/Voor opdracht 1: Kadelicht · Refrein/.test(form) && /Je stuurt als Mila/.test(form) && (await O.ev(`return document.querySelector('#lbFile')?.accept`)) === 'audio/*', 'the file form names the assignment and the pupil', form);
  await shots('bestand');
  const f = join(dir, 'spraakmemo.wav');
  memo(f);
  const { root } = await O.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await O.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#lbFile' });
  await O.send('DOM.setFileInputFiles', { nodeId, files: [f] });
  await submit('#lbSend');
  const sent = await O.ev(`return document.body.innerText`);
  check(/Verstuurd naar je docent/.test(sent) && /Alleen je docent hoort hem\. Weg op /.test(sent) && /Bewaar je eigen link/.test(sent) && /Wacht op je docent/.test(sent), 'Verstuurd: only the teacher hears it, gone on a date, her own link', sent);
  const receipt = await O.ev(`return location.pathname`);
  check(/\/jij\//.test(receipt), 'the receipt page has its own link', receipt);
  await shots('verstuurd');

  // ---------- the teacher: Ingeleverd, the take walled, a remark ----------
  const box = (await A.ev(req('GET', inbox))).j;
  const take = box?.takes?.[0];
  check(take?.label === 'Mila' && take.consent_by === 'parent' && take.task === 1, 'Ingeleverd: Mila, assignment 1, parental consent', box);
  check((await A.ev(req('GET', '/api/recordings'))).j.every(r => r.id !== take.recording), 'not in the band\'s recordings list');
  check((await A.ev(req('POST', `/api/recordings/${take.recording}/share`, { band: true }))).status === 403, 'it can never go to the band');
  const heard = await A.ev(`const r=await fetch('/api/recordings/${take.recording}/audio');const b=new Uint8Array(await r.arrayBuffer());return {s:r.status,n:b.length,tag:new TextDecoder().decode(b).includes('Kerkstraat')}`);
  check(heard.s === 200 && heard.n > 1000 && !heard.tag, 'the teacher hears it, without the memo\'s title tag', heard);
  check((await A.ev(req('POST', `/api/recordings/${take.recording}/comments`, { at: 1, body: 'hier sneller' }))).status === 201, 'the teacher marks a moment');

  // ---------- the pupil reads the answer ----------
  await nav(receipt);
  const answered = await O.ev(`return document.querySelector('.remarks')?.innerText||''`);
  check(/0:01\s+hier sneller/.test(answered), 'Jouw opnames shows the teacher\'s remark at its time', answered);
  // The page allows no fetch (its CSP connects nowhere): the audio address is fetched from here.
  const src = await O.ev(`return document.querySelector('.take audio')?.getAttribute('src')`);
  const mine = src ? await fetch(BASE + src) : null, body = mine ? Buffer.from(await mine.arrayBuffer()) : Buffer.alloc(0);
  check(mine?.status === 200 && body.length > 1000 && !body.includes('Kerkstraat'), 'her take plays for her, also without the tag', [src, mine?.status, body.length]);
  await shots('reactie');
  await nav(link.path);
  check(/Jouw opnames\s+1 opname · 1 met een reactie/.test(await O.ev(`return document.getElementById('stuur')?.innerText||''`)), 'the lesbrief says 1 met een reactie on her own device');
  await O.ev(`document.getElementById('stuur').scrollIntoView()`); await shots('lesbrief-jouw');
  const other = await newPage(BASE);
  await other.send('Page.navigate', { url: BASE + link.path }); await sleep(700);
  check(!/Jouw opnames|Mila/.test(await other.ev(`return document.body.innerText`)), 'another device sees nothing of her');

  // ---------- withdrawal ----------
  await nav(receipt + '/intrekken');
  check(/Alles van Mila wissen/.test(await O.ev(`return document.body.innerText`)), 'Toestemming intrekken asks once');
  await shots('intrekken');
  await submit('main form');
  check(/Alles is gewist/.test(await O.ev(`return document.body.innerText`)), 'everything is erased');
  check(((await A.ev(req('GET', inbox))).j?.takes || []).length === 0 && (await A.ev(req('GET', `/api/recordings/${take.recording}`))).status === 404, 'the teacher no longer has it');
  await nav(link.path);
  check(!/Jouw opnames/.test(await O.ev(`return document.getElementById('stuur')?.innerText||''`)), 'the lesbrief forgets her');
  finish();
} catch (e) { finish(e) } finally { rmSync(dir, { recursive: true, force: true }) }
