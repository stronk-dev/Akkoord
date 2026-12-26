// S54: Opnames for the member who comes to play a take (PERSONAS R2/R3).
// Per liedje
// lists songs, each card leading with the newest take's play button; Toevoegen
// starts as an evening dated from the file, the other kinds under Iets anders;
// the session player keeps play, loop, speed, marks and comments, with the
// click and Alles afspelen in its ⋯ and no Genormaliseerd or unlabelled − / +.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, db] = process.argv.slice(2);
const past = days => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const sql = q => execFileSync('sqlite3', [db, '.timeout 3000', q], { encoding: 'utf8' }).trim();
const api = (p, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{
  method:'${body ? 'POST' : 'GET'}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});
  if(!r.ok)throw Error(r.status+' '+await r.text());return r.json()`);
const theme = (p, t) => p.ev(`document.documentElement.dataset.theme=${JSON.stringify(t)}`);
const shot = async (p, name) => { if (process.env.E2E_SHOTS) { await sleep(250); await p.shot(`${process.env.E2E_SHOTS}/opnameslean-${name}.png`) } };
// A playable WAV (a sine of a few seconds), uploaded with the given metadata.
const WAV = secs => `const rate=8000,n=rate*${secs},b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(6000*Math.sin(2*Math.PI*220*i/rate)),true);`;
const upload = (p, meta, secs = 6) => p.ev(`${WAV(secs)}
  const h={'X-Akkoord':'1','Content-Type':'application/json'};
  const r=await (await fetch('/api/recordings',{method:'POST',headers:h,body:JSON.stringify({...${JSON.stringify(meta)},size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  return (await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
// The list redraws when the uploads' jobs finish; a tap that lands mid-redraw is retried.
const tapList = async (p, sel) => {
  for (let i = 0; ; i++) {
    try { await p.until(`return !!document.querySelector('${sel}')?.offsetWidth`, 4000); return await p.click(sel) }
    catch (e) { if (i >= 4) throw e; await sleep(300) }
  }
};
const items = p => p.ev(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].filter(x=>x.offsetWidth).map(x=>x.textContent.trim())`);

try {
  const a = await page(base);
  await a.join(one, 'Anna');
  const songs = {};
  for (const t of ['Zomerregen', 'Lantaarn']) songs[t] = (await api(a, '/api/songs', { body: `Title: ${t}\n\n[Refrein]\nAm G\n` })).id;
  // Takes per song: Zomerregen an older and a newer home take plus the original; Lantaarn one take.
  const old = await upload(a, { name: 'Zomerregen thuis', day: past(30), kind: 'home', song: songs.Zomerregen, origin: 'thuis' });
  const newest = await upload(a, { name: 'Zomerregen akoestisch', day: past(3), kind: 'home', song: songs.Zomerregen, origin: 'thuis' });
  const orig = await upload(a, { name: 'Zomerregen origineel', day: past(1), kind: 'original', song: songs.Zomerregen, origin: 'referentie' });
  const lant = await upload(a, { name: 'Lantaarn thuis', day: past(10), kind: 'home', song: songs.Lantaarn, origin: 'thuis' });
  // A jam without a song, last night's rehearsal still to cut, and an evening already cut with the talk skipped.
  const jam = await upload(a, { name: 'Jam aan zee', day: past(4), kind: 'home' });
  const uncut = await upload(a, { name: 'Repetitie De Loods', day: past(1) }, 8);
  const cut = await upload(a, { name: 'Repetitie De Schuur', day: past(6) }, 12);
  if (![old, newest, orig, lant, jam, uncut, cut].every(r => r?.id)) throw Error('fixture uploads failed');
  sql(`UPDATE recordings SET chapters_json='[{"id":"a","title":"","song":${songs.Zomerregen},"start":0,"end":5},{"id":"b","title":"","song":${songs.Lantaarn},"start":7,"end":12}]',skips_json='[{"start":5,"end":7}]' WHERE id=${cut.id}`);

  for (const t of ['light', 'dark']) for (const [w, h] of [[1440, 900], [390, 844]]) {
    const tag = `${t} ${w}`;
    await a.size(w, h);
    // ----- Opnames: the head and Per liedje -----
    await a.go('/opnames');
    await theme(a, t);
    check(await a.until(`return !!document.querySelector('#vRec.active .rs-card .rs-row')`, 10000), `${tag}: Opnames opens on its song cards`);
    // The leader, 23 Dec: "Weg, alleen bij de take": a release starts from a take's Uitbrengen.
    check(await a.ev(`return !!document.querySelector('#vRec #rNew')&&!document.querySelector('#vRec [data-release-start]')`), `${tag}: the head has Toevoegen and no Iets uitbrengen`);
    // The song cards draw before the library's scope bar and the whole
    // recordings' to-do (their own read): wait for those, then read once.
    check(await a.until(`return document.querySelector('[data-oscope=songs]')?.getAttribute('aria-pressed')==='true'&&!!document.querySelector('#rList [data-whole]')`, 12000), `${tag}: the scope bar and the whole recordings are drawn`);
    check(await a.ev(`return document.querySelector('[data-oscope=songs]')?.getAttribute('aria-pressed')==='true'&&!document.querySelector('#rList [data-loose]')`), `${tag}: Per liedje shows no jams or loose pieces`);
    check(await a.ev(`const ws=[...document.querySelectorAll('#rList [data-whole]')].map(x=>+x.dataset.whole);return ws.length===1&&ws[0]===${uncut.id}&&/Nog op te delen/.test(document.querySelector('#rList [data-whole]').textContent)`),
      `${tag}: of the whole recordings only my evening still to cut, as a to-do`, await a.ev(`return [...document.querySelectorAll('#rList [data-whole]')].map(x=>x.dataset.whole)`));
    // The song cards may draw a moment after the whole recordings (the list redraws when its reads settle): wait for them.
    check(await a.until(`const cards=[...document.querySelectorAll('#rList .rs-card')];return cards.length===2&&cards.every(c=>c.firstElementChild.matches('button.rs-play[data-lplay]'))`, 8000), `${tag}: every song card leads with a play button`,
      await a.ev(`return [...document.querySelectorAll('#rList .rs-card')].map(c=>c.firstElementChild?.outerHTML.slice(0,80))`));
    check(await a.ev(`const c=document.querySelector('#rList .rs-row[data-song="${songs.Zomerregen}"]')?.closest('.rs-card'),b=c?.querySelector('.rs-play');if(!b)return false;
      const r=b.getBoundingClientRect();return +b.dataset.lplay===${newest.id}&&/Nieuwste take van Zomerregen/.test(b.getAttribute('aria-label'))&&r.width>=44&&r.height>=44&&getComputedStyle(b).cursor==='pointer'`),
      `${tag}: Zomerregen's button plays its newest take (not the original), 44 px, a pointer`);
    await shot(a, `list-${t}-${w}`);
    if (t === 'light') {
      await tapList(a, `#rList .rs-play[data-lplay="${newest.id}"]`);
      check(await a.until(`const el=document.querySelector('#recAudio');return el&&!el.paused&&el.currentTime>0&&el.currentSrc.includes('/recordings/${newest.id}/')`, 8000),
        `${w}: one tap plays the newest take of Zomerregen`);
      check(await a.ev(`return !location.pathname.includes('/opnames/liedje/')`), `${w}: playing does not open the song's takes`);
      await a.ev(`document.querySelector('#recAudio').pause()`);
      await tapList(a, `#rList .rs-row[data-song="${songs.Lantaarn}"]`);
      check(await a.until(`return location.pathname.endsWith('/opnames/liedje/${songs.Lantaarn}')`, 8000), `${w}: the rest of the card opens the song's takes`);
      await a.go('/opnames');
      await a.until(`return !!document.querySelector('#vRec.active .rs-card')`, 8000);
      await a.click('[data-oscope="loose"]');
      check(await a.until(`return !!document.querySelector('#rList [data-loose="${jam.id}"]')`, 8000), `${w}: the jam is under Jams en losse stukken`);
      await a.click('[data-oscope="songs"]');
      await a.until(`return !!document.querySelector('#rList .rs-card')`, 8000);
    }

    // ----- Toevoegen: an evening by default, dated from the file -----
    await a.click('#rNew');
    check(await a.until(`return !!document.querySelector('#rForm [data-origin=avond]')`, 8000), `${tag}: Toevoegen opens`);
    check(await a.ev(`const f=document.getElementById('rForm');const avond=f.querySelector('[data-origin=avond]');
      const out=[...f.querySelectorAll('[data-origin],[data-kind]')].filter(b=>!b.closest('details')&&b.offsetWidth&&!['avond','repetitie','optreden','jam','soundcheck'].includes(b.dataset.origin));
      return avond.getAttribute('aria-pressed')==='true'&&!out.length&&!f.querySelector('details.rmorek').open&&!/Kies eerst wat je toevoegt/.test(f.textContent)&&!!f.querySelector('[name=day]')`),
      `${tag}: Een avond is chosen, the other kinds wait under Iets anders, no "kies eerst"`);
    check(await a.ev(`const d=document.querySelector('#rForm details.rmorek');return d.querySelector('summary').textContent.trim()==='Iets anders'&&['studio','idee','thuis','les','referentie'].every(o=>d.querySelector('[data-origin='+o+']'))&&['backing','karaoke','stem'].every(k=>d.querySelector('[data-kind='+k+']'))`),
      `${tag}: Iets anders holds Studio, Idee, Thuis, Les, Origineel and the tracks`);
    const fday = past(5);
    await a.ev(`${WAV(2)}const f=new File([b],'repetitie.wav',{type:'audio/wav',lastModified:new Date('${fday}T21:00').getTime()});
      const dt=new DataTransfer();dt.items.add(f);const i=document.getElementById('rFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
    check(await a.until(`const f=document.getElementById('rForm');return f&&f.querySelector('[name=day]').value==='${fday}'&&!f.querySelector('[type=submit]').disabled`, 5000),
      `${tag}: a file picked: the evening's date comes from the file and Uploaden is ready`, await a.ev(`const f=document.getElementById('rForm');return [f?.querySelector('[name=day]')?.value,f?.querySelector('[type=submit]')?.disabled]`));
    await shot(a, `add-${t}-${w}`);
    if (t === 'light') {
      await a.ev(`document.querySelector('#rForm details.rmorek summary').click()`);
      await a.click('#rForm [data-origin=thuis]');
      check(await a.until(`const f=document.getElementById('rForm');return f.querySelector('details.rmorek').open&&f.querySelector('[data-origin=thuis]').getAttribute('aria-pressed')==='true'&&f.querySelector('[data-origin=avond]').getAttribute('aria-pressed')==='false'&&!!f.querySelector('[name=song]')`, 5000),
        `${w}: Iets anders → Thuis asks for the song instead`);
      await a.click('#rForm [data-origin=avond]');
      await a.until(`return document.querySelector('#rForm [data-origin=avond]')?.getAttribute('aria-pressed')==='true'`, 5000);
      if (w === 1440) {
        const before = +sql(`SELECT coalesce(max(id),0) FROM recordings`);
        await a.click('#rForm [type=submit]');
        check(await a.until(`const r=await fetch('/api/recordings/${before + 1}');if(!r.ok)return false;const j=await r.json();return j.state!=='uploading'&&j.kind==='session'&&j.day==='${fday}'`, 20000),
          `${w}: Uploaden right away stores an evening on the file's date`, sql(`SELECT id,kind,day,state FROM recordings WHERE id>${before}`));
        // Keep the fixture as it was: one evening still to cut.
        await a.ev(`await fetch('/api/recordings/${before + 1}',{method:'DELETE',headers:{'X-Akkoord':'1'}})`);
        check(await a.until(`return (await fetch('/api/recordings/${before + 1}')).status===404`, 5000), `${w}: the test upload is gone again`);
      }
    }
    await a.go('/opnames');

    // ----- the session player -----
    await a.go(`/opnames/${cut.id}`);
    await theme(a, t);
    check(await a.until(`return !!document.querySelector('.rtrans [data-a=pmore]')&&document.getElementById('recAudio')?.readyState>=1`, 10000), `${tag}: the player has its ⋯`);
    check(await a.ev(`const tr=document.querySelector('.rtrans');return !tr.querySelector('[data-a=norm]')&&!tr.querySelector('[data-a=zin],[data-a=zout]')&&!tr.querySelector('#rAll')&&!tr.querySelector('[data-audio-click]')&&!/Genormaliseerd/.test(tr.textContent)`),
      `${tag}: no Genormaliseerd/Origineel, no unlabelled − / +, no Klik or Alles afspelen on the bar`);
    check(await a.ev(`const tr=document.querySelector('.rtrans');return ['play','b15','f15','loop','mark','cmnew'].every(k=>tr.querySelector('[data-a='+k+']'))&&!!tr.querySelector('#rSpeed')`),
      `${tag}: play, ±15, speed, Herhalen, Markering and a comment stay`);
    // The leader, 23 Dec: "Alleen ±15". The ←/→ keys keep their 5 s step.
    check(await a.ev(`return !document.querySelector('.rtrans [data-a=b5],.rtrans [data-a=f5]')`), `${tag}: one skip pair: no ±5 buttons`);
    if (w === 1440) check(await a.ev(`const l=document.querySelector('#vRec .rl-table')||document.getElementById('rList');return !!document.querySelector('#rList .rs-card')&&l.scrollWidth<=l.clientWidth+1`), `${tag}: the song cards fit the library pane beside the recording`,
      await a.ev(`const l=document.querySelector('#vRec .rl-table');return l&&[l.scrollWidth,l.clientWidth]`));
    await a.ev(`document.querySelector('.rtrans').scrollIntoView({block:'center',behavior:'instant'})`);
    await shot(a, `player-${t}-${w}`);
    if (t === 'light') {
      await a.ev(`document.getElementById('recAudio').play()`);
      await a.click('.rtrans [data-a=pmore]');
      await a.until(`return document.querySelectorAll('[role=menu] [role=menuitem]').length>0`, 5000);
      const got = await items(a);
      check(got.some(x => /Alles afspelen/.test(x)) && got.some(x => /^Klik/.test(x)), `${w}: the ⋯ holds Klik and Alles afspelen`, got);
      await shot(a, `playermenu-${t}-${w}`);
      await a.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>/^Klik/.test(x.textContent.trim())).click()`);
      check(await a.until(`return !!document.querySelector('#audioClick[open]')`, 5000), `${w}: Klik opens the click panel`);
      await a.ev(`document.querySelector('#audioClick #acClose').click()`);
      const allOn = `return [...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>/Alles afspelen/.test(x.textContent))?.getAttribute('aria-current')==='true'`;
      await a.click('.rtrans [data-a=pmore]');
      await a.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(x=>/Alles afspelen/.test(x.textContent))`, 5000);
      const was = await a.ev(allOn);
      await a.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>/Alles afspelen/.test(x.textContent)).click()`);
      await a.click('.rtrans [data-a=pmore]');
      await a.until(`return document.querySelectorAll('[role=menu] [role=menuitem]').length>0`, 5000);
      check(await a.ev(allOn) === !was, `${w}: Alles afspelen switches and the menu shows its state`);
      if (!was) await a.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>/Alles afspelen/.test(x.textContent)).click()`);
      else await a.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      await a.ev(`document.getElementById('recAudio').pause()`);
    }
  }
  finish();
} catch (e) { finish(e) }
