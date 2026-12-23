// S88 (A1 proposal 1G): Opnames finds archived nights and unfinished drafts
// again, without the session mode. Verder werken lists only what this member
// uploaded or helps with (an interrupted upload, a cut not shared yet) and
// opens it; Archief (n) lists the archived nights this member sees, with who
// archived them, a link to the night and Terughalen. A bandmate never sees
// another member's draft, nor an archived night that holds only a private round.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, db] = process.argv.slice(2);
const past = days => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const sql = q => execFileSync('sqlite3', [db, '.timeout 3000', q], { encoding: 'utf8' }).trim();
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{
  method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});
  if(!r.ok)throw Error(r.status+' '+await r.text());return r.json()`);
const shot = async (p, name) => { if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/reclib-${name}.png`) };
const bare = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;

try {
  const a = await page(base);
  await a.join(one, 'Anna');
  const me = await api(a, 'GET', '/api/me');
  const ws = +sql(`SELECT workspace_id FROM members WHERE id=${me.id}`);
  const song = (await api(a, 'POST', '/api/songs', { body: 'Title: Zomerregen\n\n[Refrein]\nAm G\n' })).id;
  const rec = (cols, vals) => +sql(`INSERT INTO recordings(workspace_id,uploaded_by,size,received,ext,mime,${cols}) VALUES (${ws},${me.id},64,64,'mp3','audio/mpeg',${vals}) RETURNING id`);
  // Last month's rehearsal: Anna's source and a take the band has. Archived later.
  const d1 = past(30), ev1 = (await api(a, 'POST', '/api/planner/events', { day: d1, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '20:00', place: 'De Schuur' })).id;
  const src1 = rec('name,day,part,event_id,state,visibility,kind,duration,chapters_json',
    `'Repetitie De Schuur','${d1}','avond',${ev1},'published','private','session',3600,'[{"id":"a","title":"","song":${song},"start":60,"end":300}]'`);
  const take1 = rec('name,day,part,event_id,state,visibility,kind,duration,chapters_json,source_id,source_chapter,source_rev,song_id',
    `'Zomerregen','${d1}','avond',${ev1},'published','band','session',240,'[{"id":"a","title":"","song":${song},"start":0,"end":240}]',${src1},'a',1,${song}`);
  const n1 = `n${d1}_avond_${ev1}`;
  // An evening that holds only Anna's private round. Archived too: never Bram's to see.
  const d2 = past(40), n2 = `n${d2}_avond_0`;
  rec('name,day,part,state,visibility,kind,duration,chapters_json', `'Eigen ronde','${d2}','avond','draft','private','session',1800,'[{"id":"a","title":"Iets","start":0,"end":60}]'`);
  // Anna's unfinished work: a cut not shared yet, an upload that broke off on the train, and an uncut evening (Hele opnames, not Verder werken).
  const cut = rec('name,day,part,state,visibility,kind,duration,chapters_json',
    `'Repetitie half geknipt','${past(3)}','avond','draft','private','session',2400,'[{"id":"a","title":"","song":${song},"start":0,"end":200},{"id":"b","title":"Jam in E","start":300,"end":500}]'`);
  const upl = +sql(`INSERT INTO recordings(workspace_id,uploaded_by,size,received,ext,mime,name,day,part,state,visibility,kind,duration,chapters_json)
    VALUES (${ws},${me.id},4000,1000,'mp3','audio/mpeg','Onderweg opgenomen','${past(1)}','avond','uploading','private','session',0,'[]') RETURNING id`);
  const uncut = rec('name,day,part,state,visibility,kind,duration,chapters_json', `'Nog heel','${past(2)}','avond','draft','private','session',3000,'[]'`);
  await api(a, 'PUT', '/api/recordings/archive', { night: n1, archived: true });
  await api(a, 'PUT', '/api/recordings/archive', { night: n2, archived: true });
  console.log('fixture', { src1, take1, cut, upl, uncut, n1, n2 });

  const b = await page(base);
  await b.join(two, 'Bram');

  // ----- Anna: Verder werken -----
  await a.size(1440, 900);
  await a.go('/opnames');
  check(await a.until(`const s=document.querySelector('#vRec.active #rsDrafts');return s&&!s.open&&/Verder werken/.test(s.querySelector('summary').textContent)&&s.querySelector('summary .rs-n')?.textContent==='2'`, 10000),
    'Anna: Verder werken (2) folded at the top of Opnames', await a.ev(`return document.getElementById('rList')?.textContent.slice(0,300)`));
  check(await a.ev(`const l=document.getElementById('rList'),d=document.getElementById('rsDrafts'),s=l.querySelector('.rs-scope');return !!s&&!!(d.compareDocumentPosition(s)&Node.DOCUMENT_POSITION_FOLLOWING)`), 'Anna: Verder werken sits above the scope tabs');
  await a.click('#rsDrafts summary');
  check(await a.until(`const d=document.getElementById('rsDrafts');return d.open&&document.querySelector('[data-draft="${upl}"]')?.getAttribute('href')==='/opnames/${upl}'&&document.querySelector('[data-draft="${cut}"]')?.getAttribute('href')==='/opnames/${cut}/bewerken'`),
    'Anna: the interrupted upload opens its upload page, the cut opens the editor');
  check(await a.ev(`const t=document.getElementById('rsDrafts').textContent;return /Onderbroken/.test(t)&&/2 stukken nog niet gedeeld/.test(t)&&!document.querySelector('#rsDrafts [data-draftrow="${uncut}"]')&&!document.querySelector('#rsDrafts [data-draftrow="${src1}"]')`),
    'Anna: each says what is left; the uncut evening and the archived night\'s source are not in it', await a.ev(`return document.getElementById('rsDrafts').textContent.replace(/\\s+/g,' ')`));
  check(await a.ev(`return !!document.querySelector('.rs-todo [data-whole="${uncut}"]')`), 'Anna: the uncut evening stays as Nog op te delen above the songs');
  check(await a.ev(`return !document.querySelector('.rmode,[data-tab=sessies],.rl-acc')`), 'no session mode came back');

  // ----- Anna: Archief (2) -----
  check(await a.until(`const t=document.querySelector('#rsArchive [data-oarch]');return t&&t.getAttribute('aria-expanded')==='false'&&t.querySelector('.rs-n')?.textContent==='2'&&!document.querySelector('[data-archrow]')`),
    'Anna: Archief (2) folded at the foot of Opnames');
  await shot(a, 'anna-1440-light-shut');
  await a.click('#rsArchive [data-oarch]');
  check(await a.until(`return document.querySelector('[data-archrow="${n1}"]')&&document.querySelector('[data-archrow="${n2}"]')&&document.querySelector('[data-oarch]').getAttribute('aria-expanded')==='true'`),
    'Anna: opened, both archived nights');
  check(await a.ev(`const r=document.querySelector('[data-archrow="${n1}"]');return /Gearchiveerd door Anna op/.test(r.textContent)&&/1 take/.test(r.textContent)&&/Repetitie/.test(r.querySelector('.rs-ln').textContent)&&r.querySelector('.rs-ln').getAttribute('href')==='/opnames/sessie/${n1}?deel=opnames'&&!!r.querySelector('[data-ounarch="${n1}"]')`),
    'Anna: a row says the night, who archived it and when, its takes; it links the night and offers Terughalen', await a.ev(`return document.querySelector('[data-archrow="${n1}"]')?.textContent.replace(/\\s+/g,' ')`));

  // Shots and fit: 1440 and 390, light and dark, both sections open.
  for (const t of ['light', 'dark']) for (const [w, h] of [[1440, 900], [390, 844]]) {
    await a.size(w, h);
    await a.ev(`document.documentElement.dataset.theme=${JSON.stringify(t)}`);
    await a.ev(`const d=document.getElementById('rsDrafts');if(d)d.open=true`);
    await sleep(250);
    check(await a.ev(`const l=document.getElementById('rList');return document.documentElement.scrollWidth<=innerWidth+1&&l.scrollWidth<=l.clientWidth+1&&[...document.querySelectorAll('#rsDrafts .rs-la a,#rsArchive .rs-la button')].every(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1&&r.height>=36})`),
      `${t} ${w}: Verder werken and Archief fit, their buttons big enough`,
      await a.ev(`const l=document.getElementById('rList');return {dw:document.documentElement.scrollWidth,iw:innerWidth,lsw:l.scrollWidth,lcw:l.clientWidth,wide:[...l.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>l.getBoundingClientRect().right+1).slice(0,4).map(e=>e.tagName+'.'+String(e.className).slice(0,30)),b:[...document.querySelectorAll('#rsDrafts .rs-la a,#rsArchive .rs-la button')].map(e=>{const r=e.getBoundingClientRect();return [Math.round(r.right),Math.round(r.height)]})}`));
    await shot(a, `anna-${w}-${t}-top`);
    await a.ev(`document.getElementById('rsArchive').scrollIntoView({block:'end'})`);
    await sleep(150);
    await shot(a, `anna-${w}-${t}-archive`);
    await a.ev(`document.getElementById('rList').scrollTop=0`);
  }
  await a.ev(`document.documentElement.dataset.theme='light'`);
  await a.size(1440, 900);

  // ----- Bram: no one else's draft, only the night he sees -----
  await b.size(1440, 900);
  await b.go('/opnames');
  // Bram's only take is in that night: the list says so, the archive is right under it.
  check(await b.until(`return /Alles staat in het archief/.test(document.querySelector('#vRec.active #rList .rl-empty')?.textContent||'')&&document.querySelector('#rsArchive [data-oarch] .rs-n')?.textContent==='1'`, 10000),
    'Bram: nothing else in Opnames, so it says all is in the archive; Archief (1): only the night he sees a recording of', await b.ev(`return document.getElementById('rList')?.textContent.replace(/\\s+/g,' ').slice(0,400)`));
  check(await b.ev(`return !document.getElementById('rsDrafts')`), 'Bram: no Verder werken (Anna\'s drafts are hers)');
  const leak = await b.ev(`const e=await (await fetch('/api/recordings/library?kind=alles&group=sessie&flag=edit&limit=40')).json(),r=await (await fetch('/api/recordings/library?kind=alles&group=sessie&archived=only&limit=40')).json();return {edit:e.total,arch:r.total,keys:Object.keys(r.groups||{})}`);
  check(leak.edit === 0 && leak.arch === 1 && leak.keys.join() === n1, 'Bram: the server lists none of Anna\'s drafts and not the private round\'s night', leak);
  await b.click('#rsArchive [data-oarch]');
  check(await b.until(`return document.querySelector('[data-archrow="${n1}"]')&&!document.querySelector('[data-archrow="${n2}"]')&&!/Eigen ronde/.test(document.getElementById('rsArchive').textContent)`), 'Bram: the opened archive lists only that night');
  check(!(await b.ev(`return (await (await fetch('/api/recordings')).json()).some(r=>r.id===${take1})`)), 'Bram: the archived night\'s take is not with its song');
  // Terughalen: any member brings it back; its take is back with its song; the archive empties.
  await b.click(`[data-ounarch="${n1}"]`);
  check(await b.until(`return (await (await fetch('/api/recordings')).json()).some(r=>r.id===${take1}&&!r.archived)`, 10000), 'Bram: Terughalen brings the take back to its song');
  check(await b.until(`return !document.querySelector('#rsArchive [data-oarch]')&&!document.querySelector('[data-archrow]')&&document.querySelector('#rList .rs-scope')`, 10000), 'Bram: the archive is empty, its section gone');

  // ----- Anna: the archive follows; a night's link opens the night page, archived -----
  await a.go('/opnames');
  check(await a.until(`return document.querySelector('#rsArchive [data-oarch] .rs-n')?.textContent==='1'`, 10000), 'Anna: Archief (1) after Bram brought one back');
  await a.click('#rsArchive [data-oarch]');
  await a.until(`return document.querySelector('[data-archrow="${n2}"] .rs-ln')`);
  await a.click(`[data-archrow="${n2}"] .rs-ln`);
  check(await a.until(`return ${bare}==='/opnames/sessie/${n2}'&&!!document.querySelector('#rnHead .rbadge.arch')&&!!document.querySelector('#rnHead [data-sa=unarch]')`, 10000),
    'Anna: the row opens the night page, archived, with Terughalen there too', await a.ev(`return ${bare}+location.search`));

  // ----- Anna: Verder werken opens the editor -----
  await a.go('/opnames');
  await a.until(`return document.querySelector('#rsDrafts summary')`, 10000);
  await a.click('#rsDrafts summary');
  await a.until(`return document.querySelector('[data-draft="${cut}"]')?.offsetWidth`);
  await a.click(`[data-draft="${cut}"]`);
  check(await a.until(`return ${bare}==='/opnames/${cut}/bewerken'&&!document.getElementById('recEd')?.hidden`, 15000), 'Anna: Verder opens the cut in the editor', await a.ev(`return ${bare}`));
  finish();
} catch (e) {
  finish(e);
}
