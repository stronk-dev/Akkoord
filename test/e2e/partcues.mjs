// Part cues in the song text (W79, W80; DESIGN §4 "Part cues").
// Fenna sings lead and Lies the second voice: each opens the song and sees
// their own lines stand out ("> Zang: lead", "> Zang: Lies", "> Zang: 2e
// stem"). Noor plays keys: the band's word ("> Toetsen: orgel") shows as a
// chip, and she keeps her own patch beside it, which nobody else sees and the
// song never carries. A share link's scat sheet keeps who sings which line as
// roles only: no names, no keys words. At 390 and 1440, light and dark.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, three] = process.argv.slice(2);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const shotDir = process.env.E2E_SHOTS;
const SONG = `Title: Samenzang
Key: G

[Couplet]
> Zang: lead
G              D
De trein vertrekt om half acht
Em             C
ik heb mijn jas nog aan
> Zang: Lies
G              D
de lampen gaan een voor een aan

[Refrein]
> Toetsen: orgel
> Zang: samen
G       D        Em
Rijden door de nacht
> Zang: 2e stem
C       D        G
tot de ochtend wacht
`;
// The lyric rows that stand out on this sheet, and the cue chips.
const MINE = `return [...document.querySelectorAll('#pages .ak-ly.ak-mine')].map(e=>e.textContent.trim())`;
const CHIPS = `return [...document.querySelectorAll('#pages .ak-cue')].map(e=>({cue:e.dataset.cue,text:e.querySelector('span')?.textContent,mine:e.classList.contains('ak-mine'),patch:e.querySelector('.ak-patch')?.textContent||''}))`;
try {
  const A = await page(base), M = await page(base), N = await page(base);
  await A.join(one, 'Fenna'); await M.join(two, 'Lies'); await N.join(three, 'Noor');
  const id = async p => (await call(p, 'GET', '/api/me')).j.id;
  const fenna = await id(A), lies = await id(M), noor = await id(N);
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j.id;
  // The Bezetting: Fenna Zang, Lies Zang 2, Noor Toetsen.
  let r = (await call(A, 'GET', '/api/songroles/' + song)).j;
  for (const [label, instrument, who] of [['Zang', 'zang', fenna], ['Zang 2', 'zang', lies], ['Toetsen', 'toetsen', noor]]) {
    const have = r.parts.find(p => p.label === label);
    r = (await call(A, 'PUT', '/api/songroles/' + song, { key: have?.key ?? '', base: r.base, part: { ...(have ?? { label, instrument, cue: '' }), players: [{ id: who }], state: 'assigned' } })).j;
  }
  check(['Zang', 'Zang 2', 'Toetsen'].every(l => r.parts.some(p => p.label === l && p.players.length === 1)), 'the Bezetting: Fenna Zang, Lies Zang 2, Noor Toetsen', r.parts.map(p => [p.label, p.players]));

  const open = async (p, w) => {
    await p.size(w, w < 700 ? 844 : 900);
    await p.go('/liedjes/' + song);
    return p.until(`return document.querySelectorAll('#pages .ak-cue').length>=4`, 10000);
  };
  for (const w of [390, 1440]) {
    // W79: Fenna's own lines are the lead lines and the ones sung together.
    check(await open(A, w), `${w}: Fenna's sheet shows the cues as part chips`, await A.ev(CHIPS));
    check(await A.until(MINE + `.length===3`, 6000), `${w}: Fenna sees her lines stand out: the two lead lines and the one sung together`, await A.ev(MINE));
    const bm = await A.ev(MINE);
    check(bm[0].startsWith('De trein') && bm[1].startsWith('ik heb') && bm[2].startsWith('Rijden'), `${w}: Fenna: not Lies's line, not the 2e stem line`, bm);
    const bc = await A.ev(CHIPS);
    check(bc.filter(c => c.mine).map(c => c.text).join('|') === 'lead|samen', `${w}: Fenna's own cue chips stand out (lead, samen)`, bc);
    check(bc.some(c => c.cue === 'keys' && c.text === 'orgel' && !c.patch), `${w}: Fenna sees the band's keys word, no patch`, bc);
    check(!(await A.ev(`return !!document.querySelector('#pages .ak-patchadd')`)), `${w}: a singer gets no "Jouw klank"`);
    // Lies: her named line, the line sung together and the 2e stem line.
    check(await open(M, w) && await M.until(MINE + `.length===3`, 6000), `${w}: Lies sees her three lines stand out`, await M.ev(MINE));
    const mm = await M.ev(MINE);
    check(mm[0].startsWith('de lampen') && mm[1].startsWith('Rijden') && mm[2].startsWith('tot de'), `${w}: Lies: her named line, samen, 2e stem`, mm);
    if (shotDir) for (const theme of ['light', 'dark']) {
      for (const p of [A, M]) { await p.ev(`document.documentElement.dataset.theme='${theme}'`); }
      await sleep(250);
      await A.shot(`${shotDir}/partcues-fenna-${w}-${theme}.png`);
      await M.shot(`${shotDir}/partcues-lies-${w}-${theme}.png`);
    }
  }

  // W80: Noor keeps her own patch beside the band's word.
  check(await open(N, 390), "390: Noor's sheet shows the keys chip", await N.ev(CHIPS));
  const nc = await N.ev(CHIPS);
  check(nc.find(c => c.cue === 'keys')?.mine === true && nc.filter(c => c.cue === 'vocals').every(c => !c.mine), '390: the keys chip is hers, the vocal chips are not', nc);
  check(await N.until(`return !!document.querySelector('#pages .ak-cue[data-sound=orgel] .ak-patchadd')`, 6000), '390: "+ Jouw klank" beside the band\'s word');
  if (shotDir) await N.shot(`${shotDir}/partcues-noor-add-390.png`);
  await N.click('#pages .ak-cue[data-sound=orgel] .ak-patchadd');
  check(await N.until(`return !!document.querySelector('dialog.dlg[open] input[name=v]')`, 4000), '390: the dialog asks for her own sound', await N.ev(`return document.querySelector('dialog.dlg[open]')?.innerText`));
  check(await N.ev(`return /alleen jij/i.test(document.querySelector('dialog.dlg[open]').innerText)`), '390: it says only she sees it');
  if (shotDir) await N.shot(`${shotDir}/partcues-noor-dialog-390.png`);
  await N.type('dialog.dlg[open] input[name=v]', 'A12 Hammond');
  await N.click('dialog.dlg[open] button.pri');
  check(await N.until(`return document.querySelector('#pages .ak-cue[data-sound=orgel] .ak-patch')?.textContent==='A12 Hammond'`, 6000), '390: her patch stands beside "orgel"', await N.ev(CHIPS));
  // It is hers: the song, its text and the other members never carry it.
  const doc = (await call(A, 'GET', '/api/songs/' + song)).j;
  check(!doc.body.includes('A12'), 'the song text never carries her patch');
  check((await call(A, 'GET', '/api/mysounds')).j.length === 0, "Fenna's own sounds are empty: she never reads Noor's");
  check(await open(A, 390) && !(await A.ev(`return document.querySelector('#pages').textContent.includes('A12')`)), "390: Fenna's sheet does not show Noor's patch");
  for (const w of [390, 1440]) {
    check(await open(N, w) && await N.until(`return document.querySelector('#pages .ak-cue[data-sound=orgel] .ak-patch')?.textContent==='A12 Hammond'`, 6000), `${w}: after a reload Noor's patch is still there`);
    if (shotDir) for (const theme of ['light', 'dark']) {
      await N.ev(`document.documentElement.dataset.theme='${theme}'`); await sleep(250);
      await N.shot(`${shotDir}/partcues-noor-${w}-${theme}.png`);
    }
  }
  // Clearing it takes the patch away again.
  await N.click('#pages .ak-cue[data-sound=orgel] .ak-patch');
  await N.until(`return !!document.querySelector('dialog.dlg[open] input[name=v]')`, 4000);
  await N.type('dialog.dlg[open] input[name=v]', '');
  await N.click('dialog.dlg[open] button.pri');
  check(await N.until(`return !!document.querySelector('#pages .ak-cue[data-sound=orgel] .ak-patchadd')`, 6000), 'an empty sound removes it: "+ Jouw klank" again');

  // M68 (leader 25 Dec, R2-14 "Per woord, elk instrument"): one sound per word for all her songs, a song's own over it; every instrument.
  const song2 = (await call(A, 'POST', '/api/songs', { body: 'Title: Havenlicht\nKey: C\n\n[Couplet]\n> Toetsen: orgel\n> Gitaar: clean\nC   G\nhet licht op het water\n' })).j.id;
  let r2 = (await call(A, 'GET', '/api/songroles/' + song2)).j;
  for (const [label, instrument, who] of [['Toetsen', 'toetsen', noor], ['Gitaar', 'gitaar', lies]]) {
    const have = r2.parts.find(p => p.label === label);
    r2 = (await call(A, 'PUT', '/api/songroles/' + song2, { key: have?.key ?? '', base: r2.base, part: { ...(have ?? { label, instrument, cue: '' }), players: [{ id: who }], state: 'assigned' } })).j;
  }
  check(await open(N, 390), '390: Noor opens the first song again');
  await N.click('#pages .ak-cue[data-sound=orgel] .ak-patchadd');
  check(await N.until(`const d=document.querySelector('dialog.dlg[open]');return !!d&&d.querySelector('input[name=c][value=all]')?.checked&&!!d.querySelector('input[name=c][value=song]')`, 4000), '390: the dialog offers all her songs (chosen) or this song only', await N.ev(`return document.querySelector('dialog.dlg[open]')?.innerText`));
  if (shotDir) for (const theme of ['light', 'dark']) { await N.ev(`document.documentElement.dataset.theme='${theme}'`); await sleep(250); await N.shot(`${shotDir}/partcues-noor-word-390-${theme}.png`) }
  await N.type('dialog.dlg[open] input[name=v]', 'A12 Hammond');
  await N.click('dialog.dlg[open] button.pri');
  check(await N.until(`return document.querySelector('#pages .ak-cue[data-sound=orgel] .ak-patch')?.textContent==='A12 Hammond'`, 6000), '390: her sound stands beside "orgel"');
  const on2 = async (p, w) => { await p.size(w, w < 700 ? 844 : 900); await p.go('/liedjes/' + song2); return p.until(`return document.querySelectorAll('#pages .ak-cue').length>=2`, 10000) };
  check(await on2(N, 390) && await N.until(`return document.querySelector('#pages .ak-cue[data-sound=orgel] .ak-patch')?.textContent==='A12 Hammond'`, 6000), '390: the other song shows the same sound without her setting it again');
  await N.click('#pages .ak-cue[data-sound=orgel] .ak-patch');
  await N.until(`return !!document.querySelector('dialog.dlg[open] input[name=v]')`, 4000);
  await N.type('dialog.dlg[open] input[name=v]', 'C3 Kerkorgel');
  await N.click('dialog.dlg[open] input[name=c][value=song]');
  await N.click('dialog.dlg[open] button.pri');
  check(await N.until(`return document.querySelector('#pages .ak-cue[data-sound=orgel] .ak-patch')?.textContent==='C3 Kerkorgel'`, 6000), '390: "Alleen dit liedje" overrides it here');
  check(await open(N, 390) && await N.until(`return document.querySelector('#pages .ak-cue[data-sound=orgel] .ak-patch')?.textContent==='A12 Hammond'`, 6000), '390: the first song keeps the word\'s sound');
  // Every instrument: Lies plays Gitaar in this song: "> Gitaar: clean" is hers, with her own sound.
  for (const w of [390, 1440]) {
    check(await on2(M, w), `${w}: Lies opens the second song`);
    const lc = await M.ev(CHIPS);
    check(lc.find(c => c.cue === 'fretted')?.mine === true && lc.find(c => c.cue === 'keys')?.mine === false, `${w}: the guitar chip is Lies's, the keys chip is not`, lc);
    check(await M.until(`return !!document.querySelector('#pages .ak-cue[data-sound=clean] .ak-patchadd')`, 6000), `${w}: "+ Jouw klank" beside "clean" for the guitarist`);
    if (shotDir) for (const theme of ['light', 'dark']) { await M.ev(`document.documentElement.dataset.theme='${theme}'`); await sleep(250); await M.shot(`${shotDir}/partcues-lies-guitar-${w}-${theme}.png`) }
  }
  await M.click('#pages .ak-cue[data-sound=clean] .ak-patchadd');
  await M.until(`return !!document.querySelector('dialog.dlg[open] input[name=v]')`, 4000);
  await M.type('dialog.dlg[open] input[name=v]', 'preset 3');
  await M.click('dialog.dlg[open] button.pri');
  check(await M.until(`return document.querySelector('#pages .ak-cue[data-sound=clean] .ak-patch')?.textContent==='preset 3'`, 6000), "1440: Lies's preset 3 stands beside 'clean'");
  check(await on2(A, 1440) && !(await A.ev(`return !!document.querySelector('#pages .ak-patchadd')||document.querySelector('#pages').textContent.includes('preset 3')`)), '1440: Fenna, who plays neither, sees the band\'s words only');

  // Rules 1 and 2 (W85, M31): the share link's scat sheet keeps the part cues
  // (who sings, the keys sound), singers numbered, never a name or a lyric.
  const link = (await call(A, 'POST', `/api/songs/${song}/share`, {})).j;
  const url = link?.url || link?.path || (link?.code ? '/s/' + link.code : '');
  if (url) {
    const S = await page(base);
    await S.go(url.replace(/^https?:\/\/[^/]+/, ''));
    check(await S.until(`return !!document.querySelector('#scatView .ak-page')`, 8000), 'share link: the scat sheet');
    const txt = await S.ev(`return document.querySelector('#scatView').textContent`);
    check(/lead/.test(txt) && /samen/.test(txt) && /zanger 1/.test(txt) && /2e stem/.test(txt) && /orgel/.test(txt), 'share link: lead, samen, zanger 1, 2e stem and the keys sound go along as band text', txt.slice(0, 400));
    check(!/Lies|trein|lampen/i.test(txt), 'share link: no singer\'s name (M31), no lyric', txt.slice(0, 400));
    if (shotDir) { await S.size(390, 844); await sleep(200); await S.shot(`${shotDir}/partcues-scat-390.png`) }
  } else check(false, 'share link: created', link);
} catch (e) { check(false, 'script error: ' + (e?.stack || e)) }
finish();
