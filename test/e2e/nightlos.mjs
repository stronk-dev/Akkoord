// One night, one identity (S96 B3/B4): a losse opname has its own evening
// page, /afspraak/los/{night}: the afspraak page with only its Erna blocks
// (takes, photos, kladblok). Bij een afspraak zetten adds it to an afspraak
// of that day, where a line "Ook van deze avond" with Loshalen says so; old
// /opnames/sessie/{key} addresses follow the night through night_keys, and an
// unknown night shows the gone page. Lids may link and take loose.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, db] = process.argv.slice(2);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = n => iso(new Date(Date.now() + n * 86400000));
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();return {ok:r.ok,status:r.status,j:t?JSON.parse(t):null}`);
const sql = q => execFileSync('sqlite3', [db, '.timeout 3000', q], { encoding: 'utf8' }).trim();
const path = 'location.pathname.replace(/^\\/b\\/[^/]+/,"")';
// Shots at both widths, light and dark, of what the step is about.
const shots = async (p, name, sel, block = 'start') => {
  if (!process.env.E2E_SHOTS) return;
  for (const [w, h] of [[390, 844], [1440, 900]]) for (const scheme of ['light', 'dark']) {
    await p.size(w, h);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await sleep(300);
    await p.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'${block}'})`);
    await p.shot(`${process.env.E2E_SHOTS}/nightlos-${name}-${w}-${scheme}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [] });
  await p.size(1440, 900);
};

try {
  const A = await page(base), B = await page(base);
  await A.join(one, 'Anna'); await B.join(two, 'Pim');
  await A.size(1440, 900); await B.size(1440, 900);
  const D = day(-3);
  // The rehearsal that afternoon; the jam that evening was recorded without an afspraak.
  const reh = (await api(A, 'POST', '/api/planner/events', { day: D, part: 'middag', kind: 'repetitie', state: 'bevestigd', start: '14:00', place: 'Oefenruimte Zuid' })).j;
  check(reh?.id, 'setup: a rehearsal that afternoon', reh);
  sql(`INSERT INTO recordings(workspace_id,day,part,uploaded_by,name,size,received,state,visibility,kind,chapters_json)
    SELECT workspace_id,'${D}','avond',id,'Avondjam',64,64,'published','band','session','[]' FROM members WHERE display_name='Anna'`);

  // Geweest: the jam is a Losse opname row that opens its own evening page.
  await A.go('/agenda/geweest');
  const night = await A.until(`return Number(document.querySelector('#snPast .snLoose a.snLine')?.getAttribute('href').match(/\\/afspraak\\/los\\/(\\d+)$/)?.[1])`);
  check(night, 'the losse opname row links to /afspraak/los/{night}');
  await A.click('#snPast .snLoose a.snLine');
  check(await A.until(`return ${path}==='/afspraak/los/${night}'&&document.querySelector('#vAfspraak .afhead')?.textContent.includes('Losse opname')
    &&document.getElementById('vAfspraak').textContent.includes('Avondjam')&&!!document.querySelector('#vAfspraak #kladblok')`),
    'the loose page: a Losse opname header, its takes and its kladblok', await A.ev(`return document.getElementById('vAfspraak').innerText.slice(0,400)`));
  check(await A.ev(`return !!document.querySelector('#vAfspraak [data-los=merge]')&&!!document.querySelector('#vAfspraak [data-los=make]')&&!document.querySelector('#vAfspraak .afphase')`),
    'Bij een afspraak zetten and Afspraak van maken; no Vóór or De dag');
  await shots(A, 'page', '#vAfspraak');

  // Bij een afspraak zetten: the sheet lists that day's afspraken.
  // The sheet at both widths and themes (a resize closes it, so it opens per shot).
  if (process.env.E2E_SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const scheme of ['light', 'dark']) {
    await A.size(w, h);
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await sleep(300);
    await A.click('#vAfspraak [data-los=merge]');
    await A.until(`return !!document.querySelector('.pop [role=menuitem]')`);
    await sleep(250);
    await A.shot(`${process.env.E2E_SHOTS}/nightlos-sheet-${w}-${scheme}.png`);
    await A.ev(`document.querySelector('.pop [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await A.until(`return !document.querySelector('.pop')`);
  }
  await A.send('Emulation.setEmulatedMedia', { features: [] });
  await A.size(390, 844);
  await A.click('#vAfspraak [data-los=merge]');
  check(await A.until(`const s=document.querySelector('.pop');return s&&s.textContent.includes('Oefenruimte Zuid')`), 'the sheet offers the rehearsal of that day, its button in sight on a phone');
  await A.ev(`[...document.querySelectorAll('.pop [role=menuitem]')].find(b=>b.textContent.includes('Oefenruimte Zuid')).click()`);
  check(await A.until(`return ${path}==='/afspraak/${reh.id}'&&new URLSearchParams(location.search).get('fase')==='erna'&&document.querySelector('#vAfspraak .afmerged')?.textContent.includes('Ook van deze avond')`),
    'it lands on the rehearsal\'s Erna with an "Ook van deze avond" line');
  check(await A.until(`const l=document.querySelector('#vAfspraak .afmerged');return l&&l.textContent.includes('van Anna')&&!!l.querySelector('[data-unmerge]')&&document.getElementById('vAfspraak').textContent.includes('Avondjam')`),
    'the line names who made it and offers Loshalen; the jam is among the takes');
  await shots(A, 'joined', '#vAfspraak .afmerged', 'center');

  // Pim sees it on the rehearsal too, and the old address goes there.
  await B.go(`/opnames/sessie/n${D}_avond_0`);
  check(await B.until(`return ${path}==='/afspraak/${reh.id}'&&!!document.querySelector('#vAfspraak .afmerged [data-unmerge]')`), 'an old /opnames/sessie address follows the night to its afspraak');
  // Loshalen (any lid): the jam is a losse opname again.
  await B.click('#vAfspraak .afmerged [data-unmerge]');
  check(await B.until(`return !document.querySelector('#vAfspraak .afmerged [data-unmerge]')&&!document.getElementById('vAfspraak').textContent.includes('Avondjam')`), 'Loshalen takes the jam off the rehearsal');
  const back = await api(B, 'GET', `/api/nights/${night}`);
  check(back.ok && !back.j.merged_into && !back.j.event, 'the night is loose again', back.j);
  await B.go(`/opnames/sessie/n${D}_avond_0`);
  check(await B.until(`return ${path}==='/afspraak/los/${night}'`), 'the old address now opens the loose page');

  // An evening nobody can see.
  await A.go('/afspraak/los/987654');
  check(await A.until(`return document.body.textContent.includes('Deze avond kun je niet openen')`), 'an unknown loose night shows the gone page');
  finish();
} catch (e) { finish(e) }
