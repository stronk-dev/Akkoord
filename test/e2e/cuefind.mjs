// Part cues made findable (M46; A2 BC-14/15/16/22, leader 25 Dec R2-12, R2-13).
// Fenna writes a song in her first month: Aanwijzing asks whom the note is
// for and writes "> Zang: 2e stem"; a cue she typed without '>' is pointed
// out and fixed in one tap. Mila left the band: her name in the cues is
// pointed out and "Vervang in alle liedjes" names Lies in every song, one
// revision each. Lies is Backing in the Bezetting: her lines are the 2e stem
// and samen, not the lead. Bram has no part in the song but sings in this
// band: he is not read as the default guitar. In the Bezetting, Inzet is a
// picker that writes "> Bas: valt in" at the chosen section, so the sheet
// shows it. At 390 and 1440, light and dark.
import { page, check, finish, sleep } from './cdp.mjs';
import { chooseEditorItem } from './editor-ui.mjs';
const [base, one, two, three] = process.argv.slice(2);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const shotDir = process.env.E2E_SHOTS;
const shots = async (p, name) => {
  if (!shotDir) return;
  for (const theme of ['light', 'dark']) {
    await p.ev(`document.documentElement.dataset.theme='${theme}'`); await sleep(250);
    await p.shot(`${shotDir}/cuefind-${name}-${theme}.png`);
  }
  await p.ev(`document.documentElement.dataset.theme='light'`);
};
const SONG = `Title: Nachttrein
Key: G

[Couplet]
> Zang: lead
G              D
De trein vertrekt om half acht
Zang: 2e stem
Em             C
ik heb mijn jas nog aan
> Zang: Mila
G              D
de lampen gaan een voor een aan

[Refrein]
> Zang: samen
G       D        Em
Rijden door de nacht
> Zang: 2e stem
C       D        G
tot de ochtend wacht

[Couplet]
G              D
de stad ligt achter ons

[Refrein]
G       D        Em
Rijden door de nacht
`;
const OTHER = `Title: Havenlicht\n\n[Couplet]\n> Zang: Mila\nC   G\nhet licht op het water\n`;
const MINE = `return [...document.querySelectorAll('#pages .ak-ly.ak-mine')].map(e=>e.textContent.trim())`;
const body = async (p, id) => (await call(p, 'GET', '/api/songs/' + id)).j.body;
try {
  const A = await page(base), L = await page(base), B = await page(base);
  await A.join(one, 'Fenna'); await L.join(two, 'Lies'); await B.join(three, 'Bram');
  const id = async p => (await call(p, 'GET', '/api/me')).j.id;
  const fenna = await id(A), lies = await id(L), bram = await id(B);
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j.id;
  const other = (await call(A, 'POST', '/api/songs', { body: OTHER })).j.id;
  // The Bezetting: Fenna Leadzang, Lies Zang marked Backing (zingt mee), a Bas part nobody plays yet.
  let r = (await call(A, 'GET', '/api/songroles/' + song)).j;
  for (const [label, instrument, who, own] of [['Leadzang', 'zang', fenna, true], ['Zang', 'zang', lies, false], ['Bas', 'bas', 0, undefined]]) {
    const have = r.parts.find(p => p.label === label);
    r = (await call(A, 'PUT', '/api/songroles/' + song, { key: have?.key ?? '', base: r.base, part: { ...(have ?? { label, instrument, cue: '' }), ...(own === undefined ? {} : { own_part: own }), players: who ? [{ id: who }] : [], state: who ? 'assigned' : 'open' } })).j;
  }
  check(r.parts.find(p => p.label === 'Zang')?.own_part === false, 'the Bezetting: Lies sings Zang as Backing', r.parts);
  // Bram: no part in this song (his roles are no vaste rol, so the Bezetting does not fill him in), but he plays guitar and sings in this band.
  await call(B, 'PUT', '/api/planner/roles', { roles: ['gitaar', 'zang'], usual: [], base_roles: [], base_usual: [] });
  await call(B, 'PATCH', '/api/me', { instrument: 'guitar' });

  const editor = async (p, w, sid = song) => {
    await p.size(w, w < 700 ? 844 : 900);
    await p.go('/liedjes/' + sid);
    await p.until('return !!document.getElementById("pEdit")?.offsetWidth && document.getElementById("src").value.includes("[Couplet]")', 10000);
    if (await p.ev('return !document.getElementById("src").offsetWidth')) await p.click('#pEdit');
    return p.until('return !!document.getElementById("src").offsetWidth && !document.getElementById("src").readOnly', 8000);
  };

  // ---- BC-14: the cue written without '>' is pointed out and fixed in one tap ----
  check(await editor(A, 1440), '1440: Fenna opens the editor');
  check(await A.until(`return [...document.querySelectorAll('#edWarn .edCue')].some(e=>e.textContent.includes('Zang: 2e stem')&&e.querySelector('[data-a=cuefix]'))`, 6000),
    '1440: "Zang: 2e stem" without > is pointed out as a sung line, with Maak aanwijzing', await A.text('#edWarn'));
  check(await A.until(`return [...document.querySelectorAll('#edWarn .edCue')].some(e=>e.textContent.includes('Mila')&&e.querySelector('[data-a=cuename]'))`, 8000),
    '1440: "Mila" is nobody in the band: pointed out with Vervang in alle liedjes', await A.text('#edWarn'));
  await shots(A, 'hints-1440');
  await A.click('#edWarn [data-a=cuefix]');
  check(await A.until(`return document.getElementById('src').value.includes('\\n> Zang: 2e stem\\nEm')`), '1440: one tap makes it "> Zang: 2e stem"');
  check(await A.until(`const b=(await (await fetch('/api/songs/${song}')).json()).body;return b.includes('\\n> Zang: 2e stem\\nEm')`, 8000), 'the fix is saved as an ordinary edit');

  // ---- BC-14: Aanwijzing asks for whom ----
  await A.ev(`const t=document.getElementById('src');t.focus();const i=t.value.indexOf('de stad ligt');t.setSelectionRange(i,i)`);
  await A.click('#edNote');
  check(await A.until(`return [...document.querySelectorAll('.ctx [role=menuitem]')].map(e=>e.querySelector('.mi-l')?.firstChild?.textContent).join('|').includes('De hele band|Zang|Toetsen (klank)')`, 4000),
    '1440: Aanwijzing offers the whole band, Zang and Toetsen', await A.ev(`return [...document.querySelectorAll('.ctx [role=menuitem]')].map(e=>e.textContent).join('|')`));
  await chooseEditorItem(A, 'Zang');
  check(await A.until(`return [...document.querySelectorAll('.ctx [role=menuitem]')].some(e=>e.offsetWidth&&e.textContent.trim().startsWith('Fenna'))`, 4000), '1440: Zang offers lead, 2e stem, samen and the singers of this song by name');
  await shots(A, 'picker-1440');
  await chooseEditorItem(A, '2e stem');
  check(await A.until(`return document.getElementById('src').value.includes('[Couplet]\\nG              D\\n> Zang: 2e stem\\nde stad')||document.getElementById('src').value.includes('> Zang: 2e stem\\nG              D\\nde stad')`), '1440: "> Zang: 2e stem" goes above the line', await A.ev(`return document.getElementById('src').value.split('[Couplet]')[2]`));

  // 390: the same choice through Invoegen.
  check(await editor(A, 390), '390: Fenna opens the editor');
  await A.ev(`const t=document.getElementById('src');t.focus();const i=t.value.lastIndexOf('Rijden door');t.setSelectionRange(i,i)`);
  await A.click('#edAdd');
  await chooseEditorItem(A, 'Aanwijzing');
  check(await A.until(`return [...document.querySelectorAll('.ctx [role=menuitem]')].some(e=>e.offsetWidth&&e.querySelector('.mi-l')?.firstChild?.textContent==='Toetsen (klank)')`, 4000), '390: Invoegen → Aanwijzing asks for whom');
  await shots(A, 'picker-390');
  await chooseEditorItem(A, 'Toetsen (klank)');
  check(await A.until(`const t=document.getElementById('src');return t.value.includes('> Toetsen: \\nG       D        Em\\nRijden door de nacht\\n\\n')||t.value.endsWith('> Toetsen: \\nG       D        Em\\nRijden door de nacht\\n')`), '390: "> Toetsen: " waits for the band\'s word');
  await A.ev(`document.execCommand('insertText',false,'orgel')`);

  // ---- BC-22: Mila left; Lies sings it now, in every song ----
  check(await A.until(`return !!document.querySelector('#edWarn [data-a=cuename]')`, 6000), '390: the name hint is there on the phone too', await A.text('#edWarn'));
  await shots(A, 'hints-390');
  await A.click('#edWarn [data-a=cuename]');
  check(await A.until(`return [...document.querySelectorAll('.ctx [role=menuitem]')].some(e=>e.offsetWidth&&e.textContent.trim()==='Lies')`, 4000), '390: who sings now: the bandmates and the role words');
  await chooseEditorItem(A, 'Lies');
  check(await A.until(`const d=document.querySelector('dialog.dlg[open]');return !!d&&/Mila wordt Lies/.test(d.textContent)&&/2 liedjes/.test(d.textContent)`, 6000), '390: the confirmation names the change and the 2 songs', await A.ev(`return document.querySelector('dialog.dlg[open]')?.innerText`));
  await shots(A, 'rename-390');
  await A.click('dialog.dlg[open] button.pri');
  check(await A.until(`return /Vervangen in 2 liedjes/.test(document.getElementById('toast').textContent)`, 8000), '390: "Vervangen in 2 liedjes."', await A.text('#toast'));
  check(await A.until(`return document.getElementById('src').value.includes('> Zang: Lies')&&!document.getElementById('src').value.includes('Mila')`), 'the open song changed in the editor');
  check(await A.until(`const b=(await (await fetch('/api/songs/${other}')).json()).body;return b.includes('> Zang: Lies')&&!b.includes('Mila')`, 6000), 'the other song changed on the server, as its own revision');
  check(await A.until(`return !document.querySelector('#edWarn [data-a=cuename]')`, 6000), 'the hint is gone');
  check(await A.until(`const b=(await (await fetch('/api/songs/${song}')).json()).body;return b.includes('> Toetsen: orgel')&&b.includes('> Zang: Lies')`, 8000), 'the open song saved with its new cues');

  // ---- R2-13: Lies is Backing: the 2e stem and samen lines are hers, not the lead ----
  const sheet = async (p, w) => { await p.size(w, w < 700 ? 844 : 900); await p.go('/liedjes/' + song); return p.until(`return document.querySelectorAll('#pages .ak-cue').length>=4`, 10000) };
  for (const w of [390, 1440]) {
    check(await sheet(L, w), `${w}: Lies opens the sheet`);
    check(await L.until(MINE + `.some(t=>t.startsWith('ik heb'))`, 6000), `${w}: Lies's lines stand out`, await L.ev(MINE));
    const lm = await L.ev(MINE);
    check(!lm.some(t => t.startsWith('De trein')) && lm.some(t => t.startsWith('ik heb')) && lm.some(t => t.startsWith('Rijden')) && lm.some(t => t.startsWith('tot de')) && lm.some(t => t.startsWith('de lampen')),
      `${w}: Backing marks the 2e stem, samen and her named line, not the lead line`, lm);
    await shots(L, `backing-${w}`);
  }
  // ---- BC-16: Bram has no part here but sings in the band: not read as guitar ----
  for (const w of [390, 1440]) {
    check(await sheet(B, w), `${w}: Bram opens the sheet`);
    if (w === 390) check(!(await call(B, 'GET', '/api/songroles/' + song)).j.parts.some(p => p.players.some(a => a.id === bram)), 'Bram has no part in this song', (await call(B, 'GET', '/api/songroles/' + song)).j.parts);
    check(await B.until(MINE + `.some(t=>t.startsWith('De trein'))`, 6000), `${w}: Bram, who sings in this band, sees the lead and samen lines stand out`, await B.ev(MINE));
    await shots(B, `nopart-${w}`);
  }

  // ---- R2-12: Inzet writes the cue in the text ----
  const root = '.songRoles[open] ';
  for (const w of [1440, 390]) {
    await A.size(w, w < 700 ? 844 : 900);
    await A.go('/liedjes/' + song);
    await A.until(`return !!document.querySelector('#sRoles')?.offsetWidth`, 10000);
    await A.click('#sRoles');
    await A.until(`return !!document.querySelector('#ownPart[open] [data-own=lineup]')`, 6000); await A.click('#ownPart[open] [data-own=lineup]');
    await A.until(`return !!document.querySelector('${root}[data-part]')`, 6000);
    const i = await A.ev(`return [...document.querySelectorAll('${root}[data-part]')].findIndex(s=>s.querySelector('.srBadge b')?.textContent==='Bas')`);
    await A.click(`${root}[data-part="${i}"] [data-role=more]`);
    await A.click(`${root}[data-part="${i}"] [data-role=edit]`);
    await A.click(root + '.srExtra summary');
    check(await A.until(`const s=document.querySelector('${root}select[data-entry]');return !!s&&!s.disabled&&[...s.options].map(o=>o.textContent).join('|')==='Vanaf het begin|Couplet (1)|Refrein (1)|Couplet (2)|Refrein (2)'`, 6000),
      `${w}: Inzet lists the sections, repeats numbered`, await A.ev(`return [...document.querySelector('${root}select[data-entry]')?.options??[]].map(o=>o.textContent)`));
    const target = w === 1440 ? '2' : '3'; // option values are the section index; 'Vanaf het begin' is -1
    await A.type(root + 'select[data-entry]', target);
    await A.ev(`document.querySelector('${root}select[data-entry]').scrollIntoView({block:'center'})`);
    await shots(A, `inzet-${w}`);
    await A.click(root + '[type=submit]');
    const want = w === 1440 ? 'Couplet (2)' : 'Refrein (2)';
    check(await A.until(`return [...document.querySelectorAll('${root}[data-part]')].some(s=>s.textContent.includes('Valt in bij ${want}'))`, 8000), `${w}: the Bezetting shows "Valt in bij ${want}", read from the text`);
    await shots(A, `inzet-card-${w}`);
    await A.click(root + '[data-close]');
  }
  check(await A.until(`const b=(await (await fetch('/api/songs/${song}')).json()).body;return b.match(/valt in/g)?.length===1&&/\\[Refrein\\]\\n> Bas: valt in\\n> Toetsen: orgel\\nG       D        Em\\nRijden door de nacht\\n?$/.test(b)`, 8000),
    'one "> Bas: valt in" in the text, at the second Refrein: moving it left no copy', (await body(A, song)).slice(-120));
  check(await sheet(L, 390) && await L.until(`return [...document.querySelectorAll('#pages .ak-nt')].some(e=>e.textContent.includes('Bas: valt in'))`, 6000), 'the sheet shows when the bass comes in');
} catch (e) { check(false, 'script error: ' + (e?.stack || e)) }
finish();
