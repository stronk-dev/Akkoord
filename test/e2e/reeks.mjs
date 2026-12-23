// Browser test of "Gebruik in liedje" (docs/PRACTICE.md §9, options B and C).
// B: "Waar zit deze reeks?" from a collectie finds its order exactly,
// transposed and partly in song sections; using a match writes only the
// chords that match as section picks (never the one that differs), the text
// stays as it is, undo puts the picks back, and a stale grepenset (409) never
// overwrites someone else's pick. The song's section menu does the same for
// one section. C: a new song from the collectie (chord-only lines, grips as
// section picks, one revision), and a section inserted in the editor through
// the text buffer (autosave; a stale text base shows the conflict).
// usage: node test/e2e/reeks.mjs <baseURL> <invite>
import { chooseEditorItem } from './editor-ui.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);

const SONG = `Title: Reeks
Order: Couplet, Refrein, Brug

[Couplet]
G       D       Em      C
zon en zee en zand

[Refrein]
A    E    F#m  D
la   la   la   la

[Brug]
G    D    Am   C
dag  en   nacht
`;
// The collectie: barre G, D and C (they move), open Em (it doesn't).
const G = { n: 'G', b: 1, f: [3, 5, 5, 4, 3, 3], g: [1, 3, 4, 2, 1, 1] };
const D = { n: 'D', b: 5, f: [-1, 5, 7, 7, 7, 5], g: [0, 1, 2, 3, 4, 1] };
const Em = { n: 'Em', b: 1, f: [0, 2, 2, 0, 0, 0], g: [0, 2, 3, 0, 0, 0] };
const C = { n: 'C', b: 1, f: [-1, 3, 5, 5, 5, 3], g: [0, 1, 2, 3, 4, 1] };
const OPEN_G = [3, 2, 0, 0, 0, 3];

const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'X-Akkoord':'1','Content-Type':'application/json'}${body ? `,body:JSON.stringify(${JSON.stringify(body)})` : ''}});return {status:r.status,j:await r.json().catch(()=>null)}`;

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  const song = (await A.ev(req('POST', '/api/songs', { body: SONG }))).j;
  check(song?.id > 0, 'song created', song);
  await A.ev(req('POST', '/api/songs', { body: 'Title: Anders\n\n[Couplet]\nF    Bb   F    Bb\nla\n' }));
  const coll = (await A.ev(req('POST', '/api/sheets', { name: 'Vier', chords: [G, D, Em, C] }))).j;
  check(coll?.id > 0, 'collectie created', coll);
  const doc = () => A.ev(`return (await fetch('/api/songs/${song.id}')).json()`);
  const picks = async sec => ((await doc()).sheet?.chords ?? []).filter(g => g.s === sec).map(g => `${g.n}:${g.f.join('.')}`).sort();
  const revs = async id => (await A.ev(`return (await fetch('/api/songs/${id ?? song.id}/revisions')).json()`)).length;

  // ---------- B from Grepen ----------
  const openFind = async () => {
    await A.go('/grepen');
    await A.click('[data-gtab=lib]');
    await A.click('#gQ');
    check(await A.ev("return document.getElementById('insp').hidden"),'chord search is independent of collection matching');
    await A.click('[data-gtab=coll]');
    await A.until(`return [...document.getElementById('gSets').options].some(o=>o.textContent.startsWith('Vier'))`);
    await A.ev(`const s=document.getElementById('gSets');s.value=[...s.options].find(o=>o.textContent.startsWith('Vier')).value;s.dispatchEvent(new Event('change'))`);
    await A.click('#gFindSequence');
    return A.until(`return document.querySelectorAll('#rkList .rkm').length>=3 && 1`, 10000);
  };
  check(await openFind(), 'Waar zit deze reeks: matches listed');
  const cards = await A.ev(`return [...document.querySelectorAll('#rkList .rkm')].map(c=>c.querySelector('.rkh').textContent.replace(/\\s+/g,' ').trim())`);
  check(cards.length === 3 && /Reeks · Couplet precies/.test(cards[0]) && /Reeks · Refrein verschoven, \+2 halve tonen/.test(cards[1]) && /Reeks · Brug 3 van 4/.test(cards[2]), 'exact, transposed and 3 van 4; the other song does not match', cards);
  const card = sec => `[...document.querySelectorAll('#rkList .rkm')].find(c=>c.dataset.k==='${song.id}:${sec}')`;
  check(await A.ev(`const c=${card('Brug')};return [...c.querySelectorAll('.rkx')].map(x=>x.className.replace('rkx ','')+':'+x.querySelector('b').textContent).join(' ')`) === 'ok:G ok:D no:Am ok:C', 'preview: Am marked as differing');
  check(await A.ev(`return /F#m \\(open greep\\)/.test(${card('Refrein')}.textContent)`), 'preview: the open Em does not move to F#m');
  check(await A.ev(`return ${card('Brug')}.querySelectorAll('.rkx.ok svg').length`) === 3, 'preview: diagrams of the grips that will be written');

  const before = await doc();
  await A.ev(`${card('Brug')}.querySelector('[data-rk=use]').click()`);
  check(await A.until(`return /Gebruikt in Brug/.test(${card('Brug')}.textContent)`), 'partial: used in Brug');
  check(JSON.stringify(await picks('Brug')) === JSON.stringify(['C:-1.3.5.5.5.3', 'D:-1.5.7.7.7.5', 'G:3.5.5.4.3.3']), 'partial: G, D and C picked for Brug, never Am', await picks('Brug'));
  const after = await doc();
  // Since grips are kept in revisions (E2), picking grips is a revision of kind grips; the text stays.
  check(after.body === before.body && (await A.ev(`return (await fetch('/api/songs/${song.id}/revisions')).json()`))[0]?.kind === 'grips', 'song text untouched; the picks are a grips revision');
  await A.ev(`${card('Brug')}.querySelector('[data-rk=undo]').click()`);
  check(await A.until(`return /Teruggezet/.test(${card('Brug')}.textContent)`), 'undo');
  check((await picks('Brug')).length === 0, 'undo: Brug picks gone again', await picks('Brug'));

  // Transposed: barre grips move up two frets, the open Em is left alone.
  await A.ev(`${card('Refrein')}.querySelector('[data-rk=use]').click()`);
  await A.until(`return /Gebruikt in Refrein/.test(${card('Refrein')}.textContent)`);
  check(JSON.stringify(await picks('Refrein')) === JSON.stringify(['A:5.7.7.6.5.5', 'D:-1.5.7.7.7.5', 'E:-1.7.9.9.9.7']), 'transposed: A, E, D moved; F#m untouched', await picks('Refrein'));

  // Stale base (409) on an entry the match writes: nothing is overwritten.
  check(await openFind(), 'panel reopened');
  let sh = (await doc()).sheet;
  const theirs = [...sh.chords, { n: 'G', b: 1, f: OPEN_G, g: [2, 1, 0, 0, 0, 3], s: 'Couplet' }];
  check((await A.ev(req('PUT', `/api/sheets/${sh.id}`, { name: '', chords: theirs, rev: sh.rev }))).status === 200, 'someone else picks G for the Couplet');
  await A.ev(`${card('Couplet')}.querySelector('[data-rk=use]').click()`);
  check(await A.until(`return /Iemand heeft net de grepen van Couplet gewijzigd/.test(${card('Couplet')}.textContent)`), '409: conflict shown');
  check(JSON.stringify(await picks('Couplet')) === JSON.stringify(['G:' + OPEN_G.join('.')]), '409: their pick stays, nothing written', await picks('Couplet'));
  // Choosing again (now on the newer copy) replaces it on purpose.
  await A.ev(`${card('Couplet')}.querySelector('[data-rk=use]').click()`);
  check(await A.until(`return /Gebruikt in Couplet/.test(${card('Couplet')}.textContent)`), 'chosen again after the conflict');
  check((await picks('Couplet')).length === 4 && (await picks('Couplet')).includes('G:3.5.5.4.3.3'), 'second try writes the collectie grips', await picks('Couplet'));
  // A 409 on something else is merged: both changes stay.
  sh = (await doc()).sheet;
  await A.ev(req('PUT', `/api/sheets/${sh.id}`, { name: '', chords: [...sh.chords, { n: 'Am', b: 1, f: [-1, 0, 2, 2, 1, 0], g: [0, 0, 2, 3, 1, 0] }], rev: sh.rev }));
  await A.ev(`${card('Brug')}.querySelector('[data-rk=use]').click()`);
  check(await A.until(`return /Gebruikt in Brug/.test(${card('Brug')}.textContent)`), '409 on another chord: applied on top');
  const merged = (await doc()).sheet.chords;
  check(merged.some(g => g.n === 'Am' && !g.s) && merged.filter(g => g.s === 'Brug').length === 3, '409 on another chord: both kept', merged);
  // Undo after someone changed one of the picks: theirs stays.
  sh = (await doc()).sheet;
  await A.ev(req('PUT', `/api/sheets/${sh.id}`, { name: '', chords: sh.chords.map(g => g.n === 'C' && g.s === 'Brug' ? { ...g, f: [-1, 3, 2, 0, 1, 0], g: [0, 3, 2, 0, 1, 0] } : g), rev: sh.rev }));
  await A.ev(`${card('Brug')}.querySelector('[data-rk=undo]').click()`);
  check(await A.until(`return /Teruggezet, behalve C/.test(${card('Brug')}.textContent)`), 'undo keeps a pick someone changed since');
  check(JSON.stringify(await picks('Brug')) === JSON.stringify(['C:-1.3.2.0.1.0']), 'undo: only the changed C is left', await picks('Brug'));
  // The text changed since the preview: re-check, don't write.
  const d0 = await doc();
  await A.ev(req('PUT', `/api/songs/${song.id}`, { body: d0.body.replace('G    D    Am   C', 'F    D    Am   C'), base: d0.rev }));
  await A.ev(`${card('Brug')}.querySelector('[data-rk=use]').click()`);
  check(await A.until(`return /intussen veranderd/.test(${card('Brug')}.textContent)`), 'text changed since the preview: shown again, not written');
  check(JSON.stringify(await picks('Brug')) === JSON.stringify(['C:-1.3.2.0.1.0']), 'text changed: nothing written');

  // ---------- B from the song's section menu ----------
  // Clear the Refrein first, so the menu's write is visible.
  sh = (await doc()).sheet;
  await A.ev(req('PUT', `/api/sheets/${sh.id}`, { name: '', chords: sh.chords.filter(g => g.s !== 'Refrein'), rev: sh.rev }));
  await A.go(`/liedjes/${song.id}`);
  await A.until(`return document.querySelector('#pages [data-sec="Refrein"]')`);
  await A.ev(`const s=document.querySelector('#pages [data-sec="Refrein"]');const r=s.getBoundingClientRect();s.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.x+5,clientY:r.y+5}))`);
  check(await A.until(`return [...document.querySelectorAll('.ctx button')].some(b=>/Grepen uit collectie/.test(b.textContent))`), 'section menu: Grepen uit collectie…');
  await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>/Grepen uit collectie/.test(b.textContent)).click()`);
  check(await A.until(`return /Vier/.test(document.querySelector('#rkList .rkm')?.textContent)`), 'section panel: the collectie that fits');
  await A.ev(`document.querySelector('#rkList [data-rk=use]').click()`);
  // J11 row 24: a collectie's grips for a whole section are tried on the sheet first.
  const tb = await A.until(`const b=document.getElementById('tryBar');return !b.hidden&&document.getElementById('tryT').textContent`);
  check(/Proberen: Grepen van Vier · 3 wijzigingen/.test(tb || ''), 'section panel: Gebruiken opens Proberen on the sheet', tb);
  await sleep(300);
  check((await picks('Refrein')).length === 0, 'section panel: nothing written while trying', await picks('Refrein'));
  await A.click('#tryApply');
  check(await A.until(`const d=await (await fetch('/api/songs/${song.id}')).json();return d.sheet.chords.filter(g=>g.s==='Refrein').length===3`), 'section panel: Toepassen voor de band writes the Refrein picks', await picks('Refrein'));
  check(await A.until(`return /Grepen gebruikt in Refrein voor de band\./.test(document.getElementById('toast').textContent)`), 'section panel: the shared undo toast', await A.ev(`return document.getElementById('toast').textContent`));

  // ---------- B from the trainer on the collectie ----------
  const lid = await A.ev(`return JSON.parse(localStorage['akkoordkaart.v1.'+location['pathname'].split('/')[2]]).sets.find(s=>s.name==='Vier')?.id`);
  await A.go(`/oefenen?bron=coll:${lid}`);
  check(await A.until(`const b=document.getElementById('prFind');return b&&!b.hidden`, 10000), 'trainer on a collectie: Waar zit deze reeks?');
  await A.click('#prFind');
  check(await A.until(`return /Waar zit “Vier”/.test(document.getElementById('inspT').textContent) && document.querySelectorAll('#rkList .rkm').length>=2`, 10000), 'trainer: the same panel with matches',
    JSON.stringify([await A.ev(`return [document.getElementById('inspT')?.textContent, document.getElementById('rkList')?.textContent.slice(0,200), document.getElementById('toast')?.textContent]`), (await import('./cdp.mjs')).errors]).replace(/\n/g, ' '));

  // ---------- C: a new song from the collectie ----------
  await A.go('/grepen');
  await A.click('[data-gtab=coll]');
  await A.ev(`const s=document.getElementById('gSets');s.value=[...s.options].find(o=>o.textContent.startsWith('Vier')).value;s.dispatchEvent(new Event('change'))`);
  await A.click('#gSeed');
  check(await A.until(`return /\\| G \\. \\. \\. \\| D/.test(document.getElementById('rkPre')?.textContent)`), 'seed: preview with one bar per chord');
  await A.type('#rkBars', '2');
  await A.type('#rkTitle', 'Vier rond');
  check(await A.until(`return document.getElementById('rkPre').textContent.includes('| G . . . | % | D . . . | % |')`), 'seed: bars per chord editable');
  await A.click('#rkMake');
  const nid = await A.until(`const m=/^\\/liedjes\\/(\\d+)$/.exec(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''));return m&&+m[1]!==${song.id}&&+m[1]`, 10000);
  check(nid > 0, 'seed: song created and opened', nid);
  const nd = await A.ev(`return (await fetch('/api/songs/${nid}')).json()`);
  check(/^Titel: Vier rond\n\n\[Couplet\]\n\| G \. \. \. \| % \| D \. \. \. \| % \|\n\| Em/.test(nd.body), 'seed: chord-only text', nd.body);
  check(nd.sheet?.chords?.length === 4 && nd.sheet.chords.every(g => g.s === 'Couplet'), 'seed: grips as Couplet picks', nd.sheet);
  check(await revs(nid) <= 2, 'seed: the text, and the grips as their own revision', await revs(nid));

  // ---------- C: a section in the editor ----------
  await A.go(`/liedjes/${song.id}`);
  await A.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`); await A.click('.ptabs [data-tab=text]');
  await A.until(`return document.querySelector('#src').value.includes('[Couplet]')`);
  const r0 = await revs();
  // Caret on the Couplet lyric: the new section goes after the Couplet, so no line changes section.
  await A.ev(`const t=document.getElementById('src');t.focus();const i=t.value.indexOf('zon en zee');t.setSelectionRange(i,i)`);
  await A.click('#edAdd');
  await chooseEditorItem(A,'Uit collectie…');
  check(await A.until(`return document.getElementById('rkSec')?.value==='Couplet 2'`), 'insert: panel with a free section name');
  await A.ev(`const s=document.getElementById('rkColl');s.value=[...s.options].find(o=>o.textContent==='Vier').value;s.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await A.until(`return document.getElementById('rkPre').textContent==='[Couplet 2]\\n| G . . . | D . . . | Em . . . | C . . . |'`), 'insert: preview of the section');
  await A.click('#rkIns');
  check(await A.until(`return document.getElementById('src').value.includes('zon en zee en zand\\n\\n[Couplet 2]\\n| G . . . | D . . . | Em . . . | C . . . |\\n\\n[Refrein]')`), 'insert: after the Couplet, in the text', await A.ev(`return document.getElementById('src').value`));
  check(await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).body.includes('[Couplet 2]')`, 10000), 'insert: autosaved');
  // A revision like typing (the same member's edit session coalesces into one head revision).
  const saved = (await doc()).body;
  check(saved.includes('zon en zee en zand\n\n[Couplet 2]\n| G . . . |') && await revs() >= r0, 'insert: saved as a revision, lyrics where they were');
  check(await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).sheet.chords.filter(g=>g.s==='Couplet 2').length===4`), 'insert: grips picked for the new section');
  // Stale text base: someone saved meanwhile; the insert goes to the conflict, not over their text.
  await A.ev(`const d=await (await fetch('/api/songs/${song.id}')).json();await fetch('/api/songs/${song.id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:d.body+'\\n[Slot]\\nG\\nklaar\\n',base:d.rev})});
    const t=document.getElementById('src');t.focus();t.setSelectionRange(t.value.length,t.value.length);
    document.getElementById('edAdd').click();
    [...document.querySelectorAll('.ctx [role=menuitem]')].find(b=>b.offsetWidth&&b.querySelector('.mi-l')?.firstChild.textContent==='Uit collectie…').click();
    const c=document.getElementById('rkColl');c.value=[...c.options].find(o=>o.textContent==='Vier').value;
    document.getElementById('rkIns').click()`);
  check(await A.until(`return !document.getElementById('conflict').hidden`, 10000), 'insert on a stale text base: conflict shown');
  const srv = (await doc()).body;
  check(srv.includes('[Slot]') && !srv.includes('[Couplet 3]'), 'stale text base: their save stays', srv);
  finish();
} catch (e) {
  finish(e);
}
