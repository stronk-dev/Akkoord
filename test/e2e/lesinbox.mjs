// Browser test of a pupil's take to the teacher through the lesbrief (S98,
// W53, W58). The teacher switches Opnames van leerlingen ontvangen on for one
// link in the Lesbrief panel. A pupil
// without an account, at 390 px, sees Stuur je opname under the assignment,
// types the name her teacher knows her by, says she is under 16 and hands
// the phone to a parent, who reads what is kept and ticks consent. Without
// the in-page recorder she picks a voice memo and sends it: Verstuurd naar je docent,
// only the teacher hears it, gone on a date, her own link to keep. The
// teacher's bell says a take came in (never her name in the notification);
// Ingeleverd lists Mila, the assignment and nieuw; the take page has the
// pupil's head, none of the band's controls, and a comment bar that says
// Leerling ziet dit. The teacher answers with a moment; the pupil reads it on
// Jouw opnames and the lesbrief says 1 met een reactie; Ingeleverd says
// Beantwoord. Withdrawing erases everything. A second pupil's device is
// blocked and erased from the panel. A third pupil records in the page (the
// lessonsend bundle): Opnemen, a level meter and a clock, Luister terug, a
// failed send that keeps the take, Versturen with a progress bar; with the
// microphone denied, the file picker. Then the switch goes off. Every screen
// is drawn at 390 and 1440, light and dark.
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
  // ---------- the teacher's panel: the switch (W58) ----------
  const tshots = async name => {
    if (!SHOTS) return;
    for (const dark of [false, true]) {
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      for (const [w, h] of [[390, 844], [1440, 900]]) { await A.size(w, h); await sleep(350); await A.shot(`${SHOTS}/lesinbox-t-${name}-${w}${dark ? '-dark' : ''}.png`) }
    }
    await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(1440, 900); await sleep(200);
  };
  const panel = async () => {
    await A.go(`/setlijsten/${set.id}?lesbrief=1`);
    return A.until(`const b=document.querySelector('[data-inbox="${link.ref}"]');return b&&!b.textContent.includes('laden')&&b`, 10000);
  };
  const box1 = () => A.ev(`return document.querySelector('[data-inbox="${link.ref}"]')?.innerText||''`);
  check(await panel(), 'the bell\'s panel link opens the setlist with its Lesbrief panel');
  const off = await box1();
  check(/Opnames van leerlingen ontvangen/.test(off) && /Alleen jij hoort hem/.test(off) && /4 maanden/.test(off) && !(await A.ev(`return document.querySelector('[data-inbox-switch]').checked`)), 'the switch is off by default and says who hears it', off);
  await A.ev(`document.querySelector('[data-inbox="${link.ref}"]').scrollIntoView({block:'center'})`);
  await tshots('uit');
  await A.click(`[data-inbox-switch="${link.ref}"]`);
  check(await A.until(`return (await (await fetch(${JSON.stringify(inbox)})).json()).on===true`), 'the teacher switches Opnames van leerlingen ontvangen on in the panel');
  check(await A.until(`return /Ingeleverd/.test(document.querySelector('[data-inbox="${link.ref}"]').innerText)&&/Nog niets ontvangen/.test(document.querySelector('[data-inbox="${link.ref}"]').innerText)`), 'Ingeleverd shows, still empty', await box1());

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
  await submit('#lbSend'); // with script the picked file goes up with a progress bar, then the receipt
  await O.until(`return location.pathname.includes('/jij/')&&document.readyState==='complete'`, 15000);
  const sent = await O.ev(`return document.body.innerText`);
  check(/Verstuurd naar je docent/.test(sent) && /Alleen je docent hoort hem\. Weg op /.test(sent) && /Bewaar je eigen link/.test(sent) && /Wacht op je docent/.test(sent), 'Verstuurd: only the teacher hears it, gone on a date, her own link', sent);
  const receipt = await O.ev(`return location.pathname`);
  check(/\/jij\//.test(receipt), 'the receipt page has its own link', receipt);
  await shots('verstuurd');

  // ---------- the teacher: the bell, Ingeleverd, the take walled, a remark ----------
  const box = (await A.ev(req('GET', inbox))).j;
  const take = box?.takes?.[0];
  check(take?.label === 'Mila' && take.consent_by === 'parent' && take.task === 1 && take.task_title === 'Kadelicht · Refrein' && !take.seen && !take.replied, 'Ingeleverd: Mila, assignment 1, parental consent', box);
  const bell = (await A.ev(req('GET', '/api/notices'))).j?.filter(n => n.kind === 'lesinbox') || [];
  check(bell.length === 1 && bell[0].subject === 'Mila' && bell[0].alert?.body === 'Nieuwe opname via je lesbrief' && !/Mila/.test(JSON.stringify(bell[0].alert)) && bell[0].alert.path.endsWith(`/opnames/${take.recording}`),
    'the bell: a new take through the lesbrief; the notification never names her', bell);
  await panel();
  const listed = await box1();
  check(/Ingeleverd · 1 nieuw/.test(listed) && /Mila/.test(listed) && /toestemming ouder/.test(listed) && /Kadelicht · Refrein/.test(listed) && /Nog niet beantwoord/.test(listed) && /Weg op /.test(listed), 'the panel: Ingeleverd · 1 nieuw, Mila, the assignment, not replied, gone on a date', listed);
  await A.ev(`document.querySelector('[data-inbox="${link.ref}"]').scrollIntoView({block:'center'})`);
  await tshots('ingeleverd');
  await A.click(`[data-inbox="${link.ref}"] a[data-take="${take.recording}"]`);
  check(await A.until(`return location.pathname.endsWith('/opnames/${take.recording}')&&!!document.querySelector('.rpupil h2')`, 10000), 'a tap on the take opens its take page');
  const head = await A.ev(`const h=document.querySelector('.rpupil');return {h2:h.querySelector('h2').innerText,p:h.innerText,acts:[...document.querySelectorAll('#vRec [data-a]')].map(b=>b.dataset.a),sees:document.getElementById('rcSees')?.innerText||'',ta:document.querySelector('#rCf textarea')?.getAttribute('aria-describedby')}`);
  check(/Mila/.test(head.h2) && /Opname van een leerling/.test(head.h2) && /Kadelicht · Refrein/.test(head.p) && /toestemming ouder/.test(head.p) && /Alleen jij hoort deze opname\. Weg op /.test(head.p), 'the take page head: Mila, a pupil\'s take, the assignment, the consent, gone on a date', head);
  check(!head.acts.some(a => ['lshare', 'edit', 'export', 'mark', 'xshare', 'ltrack', 'keep', 'publish', 'helpers', 'share', 'assignTake'].includes(a)) && head.acts.includes('del') && head.acts.includes('pupilblock') && head.acts.includes('pupilerase'),
    'no band controls on a pupil\'s take: no publish, share, Bewerken, markers or download; Wissen and blokkeren are there', head.acts);
  check(head.sees === 'Leerling ziet dit' && head.ta === 'rcSees' && !(await A.ev(`return !!document.querySelector('#rCf .rolechip,#rCf [data-a=cmrole]')`)), 'the comment bar says Leerling ziet dit, without a role chip', head);
  await A.size(390, 844); await sleep(400);
  const phone = await A.ev(`const h=document.querySelector('.rpupil'),c=document.getElementById('rCanvas'),vis=s=>{const e=document.querySelector(s);return !!e&&e.offsetParent!==null&&e.getBoundingClientRect().height>=44};
    return {first:!!h&&!!c&&h.getBoundingClientRect().top<c.getBoundingClientRect().top,night:!!document.querySelector('#rnHead .rnhead,#rnTakes li'),bar:document.querySelector('.rn-what')?.innerText||'',title:document.title}`);
  check(phone.first && !phone.night && /Opname van een leerling/.test(phone.bar) && /Mila/.test(phone.bar), '390: the pupil\'s head above the waveform, named after her, no night around it', phone);
  // The phone keeps the page's actions in its ⋯ sheet (sheetItems): Wissen, alles wissen, blokkeren, Naar Ingeleverd.
  await A.click('#vRec .objmore');
  const sheet = await A.until(`const m=document.querySelector('[role=menu]');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())`, 3000);
  check(Array.isArray(sheet) && ['Wissen', 'Alles van Mila wissen', 'Dit apparaat blokkeren', 'Naar Ingeleverd'].every(w => sheet.some(x => x.includes(w))), '390: the ⋯ sheet holds Wissen, Alles van Mila wissen, Dit apparaat blokkeren and Naar Ingeleverd', sheet);
  await A.ev(`(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
  await A.size(1440, 900); await sleep(300);
  await tshots('take');
  // A remark through the comment bar: typing freezes the playhead's time.
  await A.ev(`const t=document.querySelector('#rCf textarea');t.focus();t.value='hier sneller';t.dispatchEvent(new Event('input',{bubbles:true}))`);
  await sleep(200);
  await A.ev(`document.querySelector('#rCf > form.rcbar').requestSubmit()`);
  check(await A.until(`const c=await (await fetch('/api/convs?recording=${take.recording}')).json();if(!c.length)return false;return (await (await fetch('/api/convs/'+c[0].id+'/messages?all=1')).json()).messages.some(m=>m.body==='hier sneller'&&m.at!=null)`), 'the teacher marks a moment through the comment bar');
  check(await A.until(`return [...document.querySelectorAll('#rCms li[data-cmi]')].some(l=>l.innerText.includes('hier sneller'))`) && !(await A.ev(`return !!document.querySelector('#rCms [data-a=cmreply]')`)), 'the remark is listed; a pupil\'s take has no replies');
  await A.ev(`document.getElementById('rCms').scrollIntoView({block:'center'})`);
  await tshots('opmerking');
  await panel();
  const replied = await box1();
  check(/Beantwoord/.test(replied) && !/nieuw/.test(replied), 'Ingeleverd now says Beantwoord, nothing new', replied);
  check((await A.ev(req('GET', '/api/recordings'))).j.every(r => r.id !== take.recording), 'not in the band\'s recordings list');
  check((await A.ev(req('POST', `/api/recordings/${take.recording}/share`, { band: true }))).status === 403, 'it can never go to the band');
  const heard = await A.ev(`const r=await fetch('/api/recordings/${take.recording}/audio');const b=new Uint8Array(await r.arrayBuffer());return {s:r.status,n:b.length,tag:new TextDecoder().decode(b).includes('Kerkstraat')}`);
  check(heard.s === 200 && heard.n > 1000 && !heard.tag, 'the teacher hears it, without the memo\'s title tag', heard);

  // ---------- the pupil reads the answer ----------
  await nav(receipt);
  const answered = await O.ev(`return document.querySelector('.remarks')?.innerText||''`);
  check(/0:0\d\s+hier sneller/.test(answered), 'Jouw opnames shows the teacher\'s remark at its time', answered);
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
  check(!((await A.ev(req('GET', '/api/notices'))).j || []).some(n => n.kind === 'lesinbox'), 'the bell forgets her take too');

  // ---------- a second pupil: blocked and erased from the panel (W58) ----------
  const Q = await newPage(BASE);
  await Q.size(390, 844);
  const qnav = async path => { await Q.send('Page.navigate', { url: BASE + path }); await sleep(700); await Q.until(`return document.readyState==='complete'`) };
  const qsubmit = async sel => { await Q.ev(`document.querySelector(${JSON.stringify(sel)}).requestSubmit()`); await sleep(900); await Q.until(`return document.readyState==='complete'`) };
  const qsend = async () => {
    await qnav(link.path + '/stuur');
    const { root: r2 } = await Q.send('DOM.getDocument', { depth: -1 });
    const { nodeId: n2 } = await Q.send('DOM.querySelector', { nodeId: r2.nodeId, selector: '#lbFile' });
    await Q.send('DOM.setFileInputFiles', { nodeId: n2, files: [f] });
    await qsubmit('#lbSend');
    return Q.ev(`return document.body.innerText`);
  };
  await qnav(link.path + '/stuur');
  await Q.ev(`document.getElementById('lbName').value='Noor';document.querySelector('input[value="16+"]').checked=true`);
  await qsubmit('main form');
  await Q.ev(`document.querySelector('#lbConsent input[name=ja]').checked=true`);
  await qsubmit('#lbConsent');
  check(/Verstuurd naar je docent/.test(await qsend()), 'a second pupil, 16+, sends a take');
  await panel();
  check(/Noor/.test(await box1()) && /16\+/.test(await box1()), 'Ingeleverd lists Noor, 16+', await box1());
  const blk = `[data-inbox="${link.ref}"] [data-b=pupilblock]`;
  await A.click(blk); await sleep(150);
  check(/Echt blokkeren\?/.test(await A.ev(`return document.querySelector(${JSON.stringify(blk)}).textContent`)), 'Dit apparaat blokkeren asks once more');
  await A.click(blk);
  check(await A.until(`return (await (await fetch(${JSON.stringify(inbox)})).json()).takes.every(t=>t.blocked)&&/Geblokkeerd/.test(document.querySelector('[data-inbox="${link.ref}"]').innerText)`), 'the device is blocked; the panel says Geblokkeerd');
  check(/Je docent kan nu even niets meer ontvangen/.test(await qsend()), 'the blocked device hears only the full line');
  await A.ev(`document.querySelector('[data-inbox="${link.ref}"]').scrollIntoView({block:'center'})`);
  await tshots('geblokkeerd');
  const era = `[data-inbox="${link.ref}"] [data-b=pupilerase]`;
  await A.click(era); await sleep(150); await A.click(era);
  check(await A.until(`return (await (await fetch(${JSON.stringify(inbox)})).json()).takes.length===0&&/Nog niets ontvangen/.test(document.querySelector('[data-inbox="${link.ref}"]').innerText)`), 'Alles van Noor wissen erases her takes');
  // ---------- a third pupil records in the page (W61, S98 P4) ----------
  // Sam, 16+, on a phone with a microphone (the runner's fake device plays a tone).
  const R = await newPage(BASE);
  await R.size(390, 844);
  const rnav = async path => { await R.send('Page.navigate', { url: BASE + path }); await sleep(700); await R.until(`return document.readyState==='complete'`) };
  const rsubmit = async sel => { await R.ev(`document.querySelector(${JSON.stringify(sel)}).requestSubmit()`); await sleep(900); await R.until(`return document.readyState==='complete'`) };
  const tap = sel => R.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true });
  const rshots = async name => {
    if (!SHOTS) return;
    for (const dark of [false, true]) {
      await R.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      for (const [w, h] of [[390, 844], [1440, 900]]) { await R.size(w, h); await sleep(200); await R.shot(`${SHOTS}/lesinbox-rec-${name}-${w}${dark ? '-dark' : ''}.png`) }
    }
    await R.send('Emulation.setEmulatedMedia', { features: [] }); await R.size(390, 844);
  };
  const rfits = () => R.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('main button,main input:not([type=hidden]),main audio')].filter(e=>e.offsetParent).every(e=>e.getBoundingClientRect().height>=44||e.matches('audio'))`);
  await rnav(link.path + '/stuur?taak=1');
  check(!(await R.ev(`return !!document.querySelector('script')`)), 'the first step still has no script');
  await R.ev(`document.getElementById('lbName').value='Sam';document.querySelector('input[value="16+"]').checked=true`);
  await rsubmit('main form');
  await R.ev(`document.querySelector('#lbConsent input[name=ja]').checked=true`);
  await rsubmit('#lbConsent');
  check(await R.until(`return document.querySelector('#lbRec')?.dataset.state==='idle'`, 5000), 'after consent the send page offers Opnemen in the page');
  const idle = await R.ev(`const r=document.getElementById('lbRec');return {btn:r.querySelector('.recbtn')?.innerText.trim(),clock:document.getElementById('lbClock')?.textContent,meter:!!r.querySelector('[role=meter]'),or:document.querySelector('p.or')?.innerText,file:!!document.getElementById('lbFile'),order:r.compareDocumentPosition(document.getElementById('lbSend'))&4}`);
  check(idle.btn === 'Opnemen' && idle.clock === '00:00 / 15:00' && idle.meter && idle.or === 'Of kies een bestand' && idle.file && idle.order, 'Opnemen, a clock to 15:00 and a meter above Of kies een bestand', idle);
  check(await rfits(), 'the recorder fits a phone, with 44 px targets');
  check(await R.ev(`const b=document.querySelector('.recbtn').getBoundingClientRect();return b.width>=72&&b.left>=0&&b.right<=innerWidth`), 'the record button is big and in reach at 390');
  await rshots('klaar');
  await R.send('Page.bringToFront'); // the pupil's phone has this page in front
  await tap('.recbtn');
  check(await R.until(`return document.querySelector('#lbRec')?.dataset.state==='recording'`, 8000), 'a tap starts recording');
  await sleep(2600);
  const live = await R.ev(`return {clock:document.getElementById('lbClock').textContent,btn:document.querySelector('.recbtn').innerText.trim(),peak:Math.max(...[...document.querySelectorAll('.meter i')].map(i=>parseFloat(i.style.height)||0)),now:+document.querySelector('[role=meter]').getAttribute('aria-valuenow')}`);
  check(/^00:0[2-9] \/ 15:00$/.test(live.clock) && live.btn === 'Stop' && live.peak > 8, 'the clock runs, the button reads Stop and the meter moves', live);
  await rshots('opnemen');
  await tap('.recbtn');
  check(await R.until(`return document.querySelector('#lbRec')?.dataset.state==='done'`, 5000), 'Stop ends the recording');
  const done = await R.ev(`const r=document.getElementById('lbRec');return {src:r.querySelector('audio')?.getAttribute('src')||'',txt:r.innerText,again:!!document.getElementById('lbAgain'),go:document.getElementById('lbGo')?.innerText}`);
  check(done.src.startsWith('blob:') && /Luister terug/.test(done.txt) && done.again && done.go === 'Versturen', 'Luister terug plays the take in the page; Opnieuw and Versturen', done);
  check(await rfits(), 'listening back fits a phone');
  await rshots('opgenomen');
  // A failed send keeps the take in the page.
  await R.ev(`window.realSend=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(){setTimeout(()=>this.onerror&&this.onerror(new ProgressEvent('error')),50)}`);
  await tap('#lbGo');
  check(await R.until(`return /Niet verstuurd/.test(document.querySelector('#lbRec .err')?.innerText||'')&&document.querySelector('#lbRec audio')?.src.startsWith('blob:')&&!!document.getElementById('lbGo')`, 5000), 'a failed send says so and keeps the take to try again');
  await rshots('mislukt');
  await R.ev(`XMLHttpRequest.prototype.send=window.realSend;sessionStorage.removeItem('prog');new MutationObserver(()=>{const p=document.getElementById('lbProg');if(p)sessionStorage.setItem('prog',document.getElementById('lbPct')?.textContent||'x')}).observe(document.body,{subtree:true,childList:true})`);
  await tap('#lbGo');
  check(await R.until(`return location.pathname.includes('/jij/')&&document.readyState==='complete'&&/Verstuurd naar je docent/.test(document.body.innerText)`, 15000), 'Versturen sends the take and lands on Verstuurd naar je docent');
  check(/^Versturen… \d+%$/.test(await R.ev(`return sessionStorage.getItem('prog')||''`)), 'Versturen showed a progress bar with a percentage', await R.ev(`return sessionStorage.getItem('prog')`));
  check(await R.ev(`return !document.querySelector('script')`), 'the receipt page has no script');
  const extern = await R.ev(`return performance.getEntriesByType('navigation').concat(performance.getEntriesByType('resource')).map(e=>e.name).filter(u=>!u.startsWith(location.origin)&&!u.startsWith('blob:')&&!u.startsWith('data:'))`);
  check(extern.length === 0, 'nothing loads from another host', extern);
  const sam = ((await A.ev(req('GET', inbox))).j?.takes || []).filter(t => t.label === 'Sam');
  check(sam.length === 1 && sam[0].consent_by === 'self' && sam[0].task === 1, 'the teacher has Sam\'s recorded take in Ingeleverd', sam);
  // Without a microphone the file picker is the way.
  await rnav(link.path + '/stuur');
  await R.until(`return document.querySelector('#lbRec')?.dataset.state==='idle'`, 5000);
  await R.ev(`navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied','NotAllowedError')}`);
  await tap('.recbtn');
  check(await R.until(`return document.querySelector('#lbRec')?.dataset.state==='denied'&&/Geen toegang tot de microfoon\. Neem op met je telefoon en kies het bestand\./.test(document.getElementById('lbRec').innerText)&&document.activeElement?.id==='lbFile'`, 5000), 'microphone denied: the line and the file picker');
  await rshots('geenmicrofoon');
  // The file picker gets a progress bar too; it lands on the same receipt.
  const { root: r3 } = await R.send('DOM.getDocument', { depth: -1 });
  const { nodeId: n3 } = await R.send('DOM.querySelector', { nodeId: r3.nodeId, selector: '#lbFile' });
  await R.send('DOM.setFileInputFiles', { nodeId: n3, files: [f] });
  await R.ev(`sessionStorage.removeItem('fprog');new MutationObserver(()=>{if(document.getElementById('lbFileProg'))sessionStorage.setItem('fprog',document.getElementById('lbFilePct')?.textContent||'x')}).observe(document.body,{subtree:true,childList:true});document.getElementById('lbSend').requestSubmit()`);
  check(await R.until(`return location.pathname.includes('/jij/')&&document.readyState==='complete'&&/Verstuurd naar je docent/.test(document.body.innerText)`, 15000), 'a picked file is sent with a progress bar and lands on the receipt');
  check(/^Versturen… \d+%$/.test(await R.ev(`return sessionStorage.getItem('fprog')||''`)), 'the file upload showed its progress');
  check(((await A.ev(req('GET', inbox))).j?.takes || []).filter(t => t.label === 'Sam').length === 2, 'the teacher has both of Sam\'s takes');
  await A.click(`[data-inbox-switch="${link.ref}"]`);
  check(await A.until(`return (await (await fetch(${JSON.stringify(inbox)})).json()).on===false`), 'the teacher switches it off again');
  await nav(link.path);
  check(!(await O.ev(`return !!document.querySelector('#oefenen .task a.send')`)), 'the lesbrief no longer offers Stuur je opname');
  finish();
} catch (e) { finish(e) } finally { rmSync(dir, { recursive: true, force: true }) }
