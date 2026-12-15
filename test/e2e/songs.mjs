// Browser test of the songs page: create, autosave, preview, transpose,
// conflicts between members, history restore, stage view, device-only songs.
// usage: node test/e2e/songs.mjs <baseURL> <invite1> <invite2>
import { readFileSync } from 'node:fs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const page = () => newPage(BASE);
const song = readFileSync(new URL('../../testdata/songs/zomerregen.txt', import.meta.url), 'utf8');

async function join(p, inv, name) {
  await p.go(inv.replace(BASE, ''));
  await p.type('#inbName', name); await p.click('#inbY'); await sleep(800);
}
const setSrc = (p, text) => p.ev(`const t=document.getElementById('src');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input'))`);
const srcVal = p => p.ev(`return document.getElementById('src').value`);
const songs = p => p.ev(`return (await fetch('/api/songs')).json()`);

try {
  const A = await page(), B = await page(), C = await page();
  await join(A, INV1, 'Anna'); await join(B, INV2, 'Bas');

  await A.go('/songs');
  check((await srcVal(A)).startsWith('Title: Nieuw liedje'), 'empty band: editor shows a template');
  await setSrc(A, song); await sleep(2500);
  let list = await songs(A);
  check(list.length === 1 && list[0].title === 'Zomerregen' && list[0].key === 'Am', 'typing creates a band song with metadata', list);
  const id = list[0].id;
  check(await A.ev(`return location.pathname`) === `/songs/${id}`, 'URL points at the song');
  check(await A.ev(`return (await (await fetch('/api/songs/${id}')).json()).body`) === song.replace(/\r\n/g, '\n'), 'autosave stored the exact text (LF)');

  const pages = await A.ev(`return document.querySelectorAll('#pages .ak-page').length`);
  const chords = await A.ev(`return document.querySelectorAll('#pages .ak-c').length`);
  check(pages === 1 && chords > 10, 'preview: one A4 page with chords', { pages, chords });
  check((await A.text('#info')).includes('pagina'), 'preview: layout info shown');
  check(await A.ev(`return [...document.querySelectorAll('#pages .ak-sh')].map(e=>e.textContent).join('|')`) ===
    'Intro|Couplet 1|Refrein|Couplet 2|Refrein|Outro', 'preview follows Order:');

  await A.click('#tup'); await sleep(2000);
  const t = await srcVal(A);
  check(t.includes('Key: Bbm') && t.includes('| Bbm7  | D#maj7 |') === false && /Bbm7\s+Ebmaj7/.test(t), 'transpose +½ rewrites key and chords (flat spelling)', t.split('\n').slice(0, 12));

  // Bas edits on top; Anna edits her stale copy -> conflict -> keep mine.
  await B.go(`/songs/${id}`);
  check((await srcVal(B)).includes('Key: Bbm'), 'member B opens the song');
  await A.ev(`window.__noPoll=1`);
  await setSrc(B, (await srcVal(B)).replace('Tempo: 92', 'Tempo: 96')); await sleep(2000);
  await setSrc(A, (await srcVal(A)).replace('Capo: 0', 'Capo: 1')); await sleep(2000);
  check(!(await A.ev(`return document.getElementById('conflict').hidden`)), 'stale save shows conflict banner');
  check((await A.text('#conflictT')).includes('Bas'), 'conflict names who changed it');
  await A.click('#cMine'); await sleep(1200);
  const body = await A.ev(`return (await (await fetch('/api/songs/${id}')).json()).body`);
  check(body.includes('Capo: 1') && body.includes('Tempo: 92'), 'mine-over saved my version');

  // History: Bas's version is still there; restore it.
  await A.click('#histB'); await sleep(600);
  const revs = await A.ev(`return document.querySelectorAll('#histL [data-r]').length`);
  check(revs >= 3, 'history lists revisions', revs);
  await A.ev(`[...document.querySelectorAll('#histL [data-r]')].find(b=>b.textContent.includes('Bas')).click()`); await sleep(600);
  check((await srcVal(A)).includes('Tempo: 96'), 'viewing an old revision shows its text');
  await A.click('#restore'); await sleep(1500);
  const after = await A.ev(`return (await (await fetch('/api/songs/${id}')).json()).body`);
  check(after.includes('Tempo: 96'), 'restore saved the old version as new head');

  // B picks up the change by polling (visibility event triggers it).
  await B.pull(); await sleep(1200);
  check((await srcVal(B)).includes('Tempo: 96'), 'member B sees the restored version');

  // Stage view.
  await A.click('#stageB'); await sleep(500);
  check(!(await A.ev(`return document.getElementById('stage').hidden`)) &&
    await A.ev(`return [...document.querySelectorAll('#stage .ak-page')].filter(p=>!p.hidden).length`) === 1, 'stage shows one page');
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
  check(await A.ev(`return document.getElementById('stage').hidden`), 'Esc closes stage');

  // Long song: two columns or two pages, never a split section.
  const long = song.replace(/^Order:.*\r?\n/m, '').replace(/\[Outro\][^]*$/, '') + Array.from({ length: 10 }, (_, i) => `[Extra ${i}]\nAm7    Dmaj7\nla la la la la\nC   G\nla la la\n`).join('\n');
  await setSrc(A, long); await sleep(400);
  const info = await A.text('#info');
  check(/2 kolommen|2 pagina/.test(info), 'long song uses columns/pages', info);

  // Anonymous: device-only songs.
  await C.go('/songs');
  check(!(await C.ev(`return document.getElementById('anon').hidden`)), 'anonymous: explains device-only');
  await setSrc(C, 'Title: Lokaal\n[V]\nC\nla\n'); await sleep(1800);
  check(await C.ev(`return JSON.parse(localStorage.getItem('akkoord.songs.v1')).length`) === 1, 'anonymous: song kept in localStorage');
  check(await C.ev(`return (await fetch('/api/songs')).status`) === 401, 'anonymous: no API access');

  // Delete (two clicks).
  await A.click('#del'); await A.click('#del'); await sleep(800);
  check((await songs(A)).length === 0, 'delete removes it from the band list');
  finish();
} catch (e) {
  finish(e);
}
