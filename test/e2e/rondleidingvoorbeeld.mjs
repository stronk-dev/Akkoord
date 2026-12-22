// The tour's example layer (I20 design §6, row F11). A founder of an empty
// band starts a chapter: every place of §6.2 fills with examples marked
// Voorbeeld, with the strip on top, at 390 and 1440. During the chapter not
// one writing request reaches the network (CDP log), storage keeps nothing.
// After the end no example is left in the DOM, localStorage, sessionStorage,
// IndexedDB or the Cache API, and the server never saw one: the band export,
// the bell, the public page and the database. Real wins: a song another member
// adds during the step replaces the examples; in a band with three songs the
// list stays real and the Suggestie example sits in a frame of its own.
// The engine (tourbook.ts, F10) calls startExamples/endExamples; this script
// uses the same actions as events (akkoord-tour-mock).
// usage: node test/e2e/rondleidingvoorbeeld.mjs <baseURL> <newBand> <direct1> <db>
import { page, check, finish, sleep, listeners } from './cdp.mjs';
import { PROBE } from './audit-checks.mjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [base, founder, member, db] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// The fixture's ids (web/src/app/tourmockdata.ts: EX_BASE and up).
const B = 9007199254740000, EX = { nachtbus: B + 4, rehearsal: B + 201, session: B + 301 };
const NEEDS = ['songs', 'sheet', 'worklist', 'set', 'events', 'session', 'talk', 'pot', 'plot', 'gear', 'bandpage', 'jam'];
const TITLES = ['Zomerregen', 'Kortjakje', 'Oh Susanna', 'Nachtbus', 'Fietsen', 'Lantaarn'];
// What may never be left behind or reach the server (the done criterion: no "Voorbeeld" or vb-).
// The app's own words hold "Voorbeeldliedjes" and the catalogue names Nachtbus in a tip, so the
// page is searched for what only an example carries; the server's answers for every title too.
const LEFT = ['(voorbeeld)', '(example)', 'Voorbeeldzaal', 'Voorbeeld: Café', 'De chauffeur knikt', 'Zomerregen', 'Gage Voorbeeldzaal', '9007199254740', 'vbchip', 'vbStrip', 'vbframe'];
const SERVER = [...LEFT, ...TITLES, 'Voorbeeld'];
const VB = /\bvb-(song|set|event|rec|take|msg|thread|pot|gear|work|person|jam|card|pos)/;
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const nextThu = (() => { const d = new Date(); d.setDate(d.getDate() + (((4 - d.getDay() + 7) % 7) || 7)); return d })();

const start = (p, needs) => p.ev(`dispatchEvent(new CustomEvent('akkoord-tour-mock',{detail:{start:${JSON.stringify(needs)}}}))`);
// The end may load the page anew (a hidden view kept an example), so the call may lose its page.
const end = async p => {
  await p.ev(`setTimeout(()=>dispatchEvent(new CustomEvent('akkoord-tour-mock',{detail:{end:true}})),0)`);
  await new Promise(r => setTimeout(r, 1500));
  await p.until(`return document.readyState==='complete' && document.body.dataset.ready==='1' && !!document.querySelector('.view.active')`, 15000);
};
// In-app navigation (a link in the page): a reload ends the chapter, as Later verder does.
const inApp = (p, path) => p.ev(`const a=document.createElement('a');a.href=${JSON.stringify(path)};document.body.append(a);a.click();a.remove()`);
const viewText = p => p.ev(`return (document.querySelector('.view.active')?.innerText||'').replace(/\\s+/g,' ').slice(0,300)`);

async function place(p, w, label, path, text, extra = 'true') {
  await inApp(p, path);
  const ok = await p.until(`const v=document.querySelector('.view.active');if(!v)return false;
    const t=v.innerText, chip=[...v.querySelectorAll('.vbchip')].some(c=>c.getClientRects().length&&c.textContent==='Voorbeeld');
    const strip=document.getElementById('vbStrip'), s=strip?.getBoundingClientRect();
    return t.includes(${JSON.stringify(text)}) && chip && !!s && s.height>0 && s.top>=0 && strip.textContent.startsWith('Rondleiding') && (${extra})`, 9000);
  check(!!ok, `${w}: ${label} shows the example with its Voorbeeld label and the strip`, ok ? undefined : [await p.ev('return location.pathname'), await viewText(p)]);
  if (shots) await p.shot(`${shots}/voorbeeld-${w}-${label.toLowerCase().replace(/\W+/g, '-')}.png`);
}

async function leftovers(p, where) {
  const r = await p.ev(`const L=${JSON.stringify(LEFT)}, out=[];
    const scan=(k,v)=>{for(const x of L)if(String(v).includes(x))out.push(k+': '+x)};
    scan('DOM', document.body.innerHTML.replace(/<script[\\s\\S]*?<\\/script>/g,''));
    for(const x of ${JSON.stringify(TITLES)})if((document.getElementById('sList')?.innerText||'').includes(x))out.push('Liedjes: '+x);
    for(const s of [localStorage, sessionStorage])for(let i=0;i<s.length;i++){const k=s.key(i);scan('storage '+k,k+'='+s.getItem(k))}
    if(indexedDB.databases)for(const d of await indexedDB.databases()){
      const dbh=await new Promise(r=>{const q=indexedDB.open(d.name);q.onsuccess=()=>r(q.result);q.onerror=()=>r(null)});
      if(!dbh)continue;
      for(const name of dbh.objectStoreNames){const all=await new Promise(r=>{const q=dbh.transaction(name).objectStore(name).getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>r([])});
        scan('idb '+d.name+'/'+name, JSON.stringify(all, (k,v)=>v instanceof Blob?'blob':v))}
      dbh.close();
    }
    if('caches' in self)for(const c of await caches.keys()){const cache=await caches.open(c);
      for(const q of await cache.keys()){scan('cache url '+c, q.url);if(!new URL(q.url).pathname.startsWith('/api/'))continue;
        const res=await cache.match(q);if((res.headers.get('Content-Type')||'').includes('json')){const b=await res.text();scan('cache '+q.url,b);for(const x of ${JSON.stringify(TITLES)})if(b.includes(x))out.push('cache '+q.url+': '+x)}}}
    return [...new Set(out)].slice(0,12)`);
  check(r.length === 0, `${where}: no example is left in the DOM, storage, IndexedDB or the Cache API`, r);
}

let muts = [], watching = null;
async function watchNetwork(p) {
  await p.send('Network.enable');
  watching = p.sessionId;
  listeners.add(m => {
    if (m.sessionId !== watching || m.method !== 'Network.requestWillBeSent') return;
    const r = m.params.request;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method)) muts.push(r.method + ' ' + new URL(r.url).pathname);
  });
}

try {
  const a = await page(base), b = await page(base);
  await a.size(390, 844);
  await a.join(founder, 'Noor');
  await b.size(1440, 900);
  await b.join(member, 'Sam');
  const slug = await a.ev(`return location.pathname.split('/')[2]`);
  const algemeen = await a.ev(`const r=await (await fetch('/api/convs?kind=channel',{headers:{'X-Akkoord':'1'}})).json();return r.filter(c=>c.scope==='band').sort((x,y)=>x.id-y.id)[0]?.id`);
  check(await a.ev(`return (await (await fetch('/api/songs')).json()).length===0`), 'the band starts empty');

  // ---------- an empty band, a chapter with examples: every place of §6.2 at 390 ----------
  await watchNetwork(a);
  await a.go('/liedjes');
  await start(a, NEEDS);
  muts = [];
  await a.ev(`localStorage.setItem('akkoord.tourprobe','Zomerregen')`);
  const places = [
    ['Liedjes', '/liedjes', 'Zomerregen', `document.querySelectorAll('#sList li [data-k^="b9007199254740"]').length===6 && [...document.querySelectorAll('#sList li [data-k^="b9007199254740"]')].every(b=>b.closest('li').querySelector('.vbchip')) && ${JSON.stringify(TITLES)}.every(x=>t.includes(x))`],
    ['Liedblad', '/liedjes/' + EX.nachtbus, 'De chauffeur knikt'],
    ['Oefenen', '/oefenen', 'Nachtbus'],
    ['Setlijsten', '/setlijsten', 'Voorbeeld: Café'],
    ['Agenda', '/planner/' + iso(nextThu).slice(0, 7), '', `[...v.querySelectorAll('*')].some(e=>[...e.attributes].some(a=>a.value.includes('${EX.rehearsal}')))`],
    ['Afspraak', '/afspraak/' + EX.rehearsal, '20:00'],
    ['Opnames', '/opnames', 'Nachtbus'],
    ['Overleg', '/overleg/' + algemeen, 'Donderdag ben ik er om acht', `t.includes('Drummer (voorbeeld)')`],
    ['Onderwerpen', '/overleg/onderwerpen', 'Nachtbus een toon lager?'],
    ['Pot', '/band/pot', 'Gage Voorbeeldzaal'],
    ['Spullen', '/band/spullen', 'Basversterker'],
    ['Podiumplan', '/band/podiumplan', '', `v.querySelectorAll('.ppit').length===4`],
    ['Bandpagina', '/band/bandpagina', 'Vier mensen, één busje'],
    ['Uitagenda', '/scene/spelen', 'Open jam · Voorbeeld'],
  ];
  for (const [label, path, text, extra] of places) await place(a, 390, label, path, text, extra);

  // ---------- 1440: the list and the sheet side by side ----------
  await a.size(1440, 900);
  await place(a, 1440, 'Liedjes', '/liedjes', 'Zomerregen');
  await place(a, 1440, 'Liedblad', '/liedjes/' + EX.nachtbus, 'De chauffeur knikt');
  await place(a, 1440, 'Opnames', '/opnames', 'Nachtbus');

  // ---------- contrast of the chip, the strip and the frame (light and dark, 390 and 1440) ----------
  const PROBE_ALL = PROBE.replace('OUT.contrast.length<8', 'OUT.contrast.length<80');
  for (const theme of ['light', 'dark']) for (const [w, h] of [[1440, 900], [390, 844]]) {
    await a.size(w, h);
    await a.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await inApp(a, '/liedjes');
    await a.until(`return document.querySelectorAll('#sList .vbchip').length===6`, 6000);
    await sleep(300);
    const r = await a.ev(PROBE_ALL);
    const ours = r.contrast.filter(c => /vb|Voorbeeld|Rondleiding/.test(c.el + ' ' + c.text));
    check(r.contrastChecked > 5 && ours.length === 0, `${w} ${theme}: the Voorbeeld chip and the strip reach AA`, ours);
  }
  await a.send('Emulation.setEmulatedMedia', { features: [] });
  await a.size(390, 844);

  // ---------- the write guard ----------
  const tried = await a.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:'Title: Lek\\n'})});
    return [r.status,(await r.json()).error, document.getElementById('vbStrip')?.textContent]`);
  check(tried[0] === 423 && tried[1] === 'Niet in de rondleiding' && tried[2] === 'Niet in de rondleiding', 'a write during the chapter is refused in the page and the strip says so', tried);
  // A real control that writes (sending a message in the example Algemeen) goes nowhere either.
  await inApp(a, '/overleg/' + algemeen);
  await a.until(`return !!document.querySelector('.view.active form.cvf textarea')`, 8000);
  await a.ev(`const f=document.querySelector('.view.active form.cvf'), ta=f.querySelector('textarea');ta.value='Hallo allemaal';ta.dispatchEvent(new Event('input',{bubbles:true}));f.requestSubmit()`);
  check(await a.until(`return document.getElementById('vbStrip')?.textContent==='Niet in de rondleiding'`, 4000), 'sending a message in the example is refused, and the strip says so');
  await sleep(500);
  const sent = muts.filter(m => !/\/api\/me\/tour/.test(m));
  check(sent.length === 0, 'during the chapter not one writing request reaches the network (CDP log)', sent);

  // ---------- the end: nothing is left, the page is real again ----------
  await inApp(a, '/liedjes');
  await a.until(`return !!document.querySelector('#vSongs.active')`, 6000);
  await end(a);
  check(await a.until(`return !document.getElementById('vbStrip') && !document.querySelector('.vbchip,.vbframe') && !!document.querySelector('#vSongs.active')`, 6000),
    'Klaar takes the strip, the chips and the frame away', await viewText(a));
  await sleep(500);
  check(await a.ev(`return localStorage.getItem('akkoord.tourprobe')`) === null, 'a storage write during the chapter is gone after it');
  await leftovers(a, 'after Klaar');
  await a.go('/liedjes');
  await leftovers(a, 'after a reload');
  check(await a.ev(`return (await (await fetch('/api/songs?all=1')).json()).length===0`), 'the band is still empty: no example was saved');

  // ---------- the server never saw an example ----------
  const zip = await a.ev(`const r=await fetch('/api/band/export');const b=new Uint8Array(await r.arrayBuffer());let s='';for(const x of b)s+=String.fromCharCode(x);return [r.status,btoa(s)]`);
  const dir = mkdtempSync(join(tmpdir(), 'vb-')), file = join(dir, 'export.zip');
  writeFileSync(file, Buffer.from(zip[1], 'base64'));
  const exported = zip[0] === 200 ? execFileSync('unzip', ['-p', file], { encoding: 'utf8', maxBuffer: 64 << 20 }) : '';
  const hits = s => [...SERVER.filter(x => s.includes(x)), ...(VB.test(s) ? ['vb-'] : [])];
  check(zip[0] === 200 && exported.length > 0 && hits(exported).length === 0, 'the band export holds no example', [zip[0], hits(exported)]);
  const bell = await a.ev(`return JSON.stringify(await (await fetch('/api/notices')).json())`);
  check(hits(bell).length === 0, 'the bell holds no example', hits(bell));
  const pub = await a.ev(`const r=await fetch('/p/${slug}',{credentials:'omit'});return [r.status, await r.text()]`);
  check(hits(pub[1]).length === 0, `the public page /p/{slug} holds no example (${pub[0]})`, hits(pub[1]));
  const dump = execFileSync('sqlite3', [db, '.dump'], { encoding: 'utf8', maxBuffer: 256 << 20 });
  check(hits(dump).length === 0, 'the database holds no example', hits(dump));

  // ---------- real wins: another member adds a song during the step ----------
  await a.go('/liedjes');
  await start(a, ['songs']);
  await inApp(a, '/liedjes');
  check(await a.until(`return document.querySelectorAll('#sList [data-k^="b9007199254740"]').length===6`, 8000), 'the example list is back for the next chapter');
  await b.ev(`await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:'Title: Riet langs de rivier\\nKey: C\\n\\n[Intro]\\nC G\\n'})})`);
  const won = await a.until(`const l=document.getElementById('sList');return l.innerText.includes('Riet langs de rivier') && !l.querySelector('[data-k^="b9007199254740"], .vbchip') &&
    document.getElementById('vbStrip')?.textContent==='Er kwam net iets echts bij. Vanaf nu zie je jullie eigen lijst.'`, 12000);
  check(!!won, 'a song another member adds replaces the example list, and the strip says why', [await viewText(a), await a.ev(`return document.getElementById('vbStrip')?.textContent`)]);
  if (shots) await a.shot(`${shots}/voorbeeld-390-echt-wint.png`);
  await end(a);

  // ---------- three real songs, no Suggestie: the list stays real, the example sits in a frame ----------
  for (const t of ['Haven bij nacht', 'Mist over het veld'])
    await b.ev(`await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:'Title: ${t}\\nKey: G\\n\\n[Intro]\\nG D\\n'})})`);
  for (const w of [390, 1440]) {
    await a.size(w, w === 390 ? 844 : 900);
    await a.go('/liedjes');
    await start(a, ['songs']);
    await a.ev(`dispatchEvent(new CustomEvent('akkoord-tour-mock',{detail:{frame:'suggestie'}}))`);
    await inApp(a, '/liedjes');
    const framed = await a.until(`const l=document.getElementById('sList'), f=l?.querySelector('.vbframe');
      const real=[...l.querySelectorAll(':scope > ul > li [data-k^="b"]')];
      return !!f && l.firstElementChild===f && f.innerText.includes('Lantaarn') && !!f.querySelector('.vbchip') && f.querySelector('h3')?.textContent==='Voorbeeld' &&
        real.length===3 && real.every(x=>!/^b9007/.test(x.dataset.k) && !x.closest('li').querySelector('.vbchip'))`, 9000);
    check(!!framed, `${w}: with three real songs the list stays real and the Suggestie example sits in its own frame above it`, await a.ev(`return document.getElementById('sList')?.innerText.slice(0,300)`));
    if (shots) await a.shot(`${shots}/voorbeeld-${w}-kader.png`);
    await end(a);
    check(await a.until(`return !document.querySelector('.vbframe,.vbchip,#vbStrip')`, 4000), `${w}: the frame goes with the chapter`);
  }
  await leftovers(a, 'at the end');
  finish();
} catch (e) { finish(e) }
