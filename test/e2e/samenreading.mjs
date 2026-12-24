// W87. Samen turns on the band's lines whatever the leader reads. Anna leads a
// rehearsal from her phone on Podium and reads Alleen tekst (she sings); Thijs
// follows on his phone with Akkoorden. The chunk breaks the session shares are
// the band's, so Thijs's pages open where the band's sheet opens and nothing
// scrolls inside a page. Then Thijs, the drummer, reads Vorm while following
// (W78): the same breaks and the same screens, with less text. At 390, light
// and dark.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two] = process.argv.slice(2);
const shotDir = process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shots = async (p, name) => {
  if (!shotDir) return;
  await sleep(300); await p.shot(`${shotDir}/samenreading-${name}.png`);
  await dark(p, true); await sleep(400); await p.shot(`${shotDir}/samenreading-${name}-dark.png`); await dark(p, false); await sleep(200);
};
const key = (p, k) => p.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
const status = (p, txt) => p.until(`return samenGroup.textContent.includes(${JSON.stringify(txt)}) && !samen.hidden && (samen.textContent.includes(${JSON.stringify(txt)})||(!samenResume.hidden&&samenResume.textContent.includes(${JSON.stringify(txt)})))`);
async function action(p, name) {
  if (!await p.until("return !samen.hidden && samen.textContent!=='Offline' && samen.textContent!=='Verbinden…'")) throw Error('control unavailable ' + await p.text('#samen'));
  if (await p.ev("return !stage.hidden&&stageMore.offsetWidth&&!samen.offsetWidth&&stageTools.contains(samen)")) await p.click('#stageMore');
  if (name === 'Samen starten' && await p.ev("return samen.dataset.mode==='start'")) { await p.click('#samen'); return }
  await p.click('#samen');
  const ok = await p.ev(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(name)});b?.click();return !!b`);
  if (!ok) throw Error(name + ' unavailable: ' + await p.text('#samen'));
  if (name === 'Stoppen') check(await p.until("return samen.dataset.mode!=='lead'"), 'the leader has stopped');
}
const setReading = async (p, mode) => {
  await p.go('/ik/instellingen');
  await p.until(`return !!document.querySelector('[data-set=sheetReading][data-v=${mode}]')`, 8000);
  await p.ev(`document.querySelector('[data-set=sheetReading][data-v=${mode}]').click()`);
  check(await p.until(`return (await (await fetch('/api/me/settings')).json()).settings.sheetReading==='${mode}'`), `Blad lezen: ${mode} saved`);
};

// An original song, long enough for several chunks on a phone: chords over every sung line.
const body = (() => {
  const l = ['Title: Late tram', 'Key: G', 'Tempo: 100', 'Time: 4/4', '', '[Intro]', '| G | D | Em | C |'];
  for (let v = 1; v <= 4; v++) {
    l.push(`[Couplet ${v}]`);
    for (let i = 0; i < 6; i++) l.push('G              D', `de tram rijdt door, couplet ${v} regel ${i}`);
    l.push(`[Refrein ${v}]`);
    for (let i = 0; i < 4; i++) l.push('C        G', `zing het refrein ${v}.${i}`);
  }
  l.push('[Slot]', 'C        G', 'en dan stapt iedereen uit', '| G | FERMATE |');
  return l.join('\n') + '\n';
})();

// The session as each device shows it: the shared breaks, the first chunk of each of its screens,
// chord names and text on the screen on show, and any chunk that scrolls inside its page.
const VIEW = `const st=document.getElementById('stage'),pg=st.querySelector('.ak-screen:not([hidden])');
  return {plan:st.dataset.chunks||'', cur:st.dataset.cur,
    screens:[...st.querySelectorAll('.ak-screen')].map(s=>s.querySelector('.ak-chunk')?.dataset.chunk),
    on:pg?.querySelector('.ak-chunk')?.dataset.chunk, firstSeq:pg?.querySelector('[data-seq]')?.dataset.seq,
    chords:[...(pg?.querySelectorAll('.ak-c')||[])].map(e=>e.dataset.c||e.textContent).filter(c=>/^[A-G]/.test(c)).length,
    text:(pg?.textContent||'').length, over:st.querySelectorAll('.ak-chunk.over').length}`;

try {
  const A = await page(base), T = await page(base);
  for (const p of [A, T]) await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});HTMLElement.prototype.requestFullscreen=async()=>{}` });
  await A.join(one, 'Anna'); await T.join(two, 'Thijs');
  for (const p of [A, T]) { await call(p, 'PUT', '/api/planner/roles', { roles: ['gitaar'] }); await p.size(390, 844) }

  // One round: Anna leads the song on Podium with her reading, Thijs follows with his.
  const round = async (am, tm, shot) => {
    const id = (await call(A, 'POST', '/api/songs', { body })).j.id;
    await setReading(A, am); await setReading(T, tm);
    await T.go('/liedjes');
    check(await status(T, 'Samen'), `${am}/${tm}: no session before the round`, await T.text('#samen'));
    await A.go('/liedjes/' + id); await A.until("return src.value.includes('Late tram')");
    await A.ev('document.activeElement?.blur?.()');
    await A.click('#sStage'); await A.until('return !stage.hidden');
    await action(A, 'Samen starten');
    check(await status(A, 'Jij leidt'), `${am}/${tm}: Anna leads`);
    check(await status(T, 'Anna leidt'), `${am}/${tm}: Thijs is invited`, await T.text('#samen'));
    await action(T, 'Stil volgen');
    for (const p of [A, T]) check(await p.until("return !stage.hidden&&!!stage.querySelector('.ak-chunk')&&!!stage.dataset.chunks&&stage.dataset.cur==='0'"), `${am}/${tm}: Podium shows chunks`);
    let same = false;
    for (let i = 0; i < 40 && !same; i++) { const [x, y] = [await A.ev(`return document.getElementById('stage').dataset.chunks`), await T.ev(`return document.getElementById('stage').dataset.chunks`)]; same = x === y && !!x; if (!same) await sleep(250) }
    check(same, `${am}/${tm}: both phones cut the song at the same breaks`);
    await sleep(400);
    const a = await A.ev(VIEW), t = await T.ev(VIEW);
    if (shot) { await shots(A, `${shot}-leider`); await shots(T, `${shot}-volger`) }
    // Anna turns once; Thijs shows the screen with the same chunk.
    await key(A, 'ArrowRight');
    check(await T.until(`return document.getElementById('stage').dataset.cur!=='0'`, 8000), `${am}/${tm}: Thijs follows Anna's turn`);
    await sleep(400);
    const a2 = await A.ev(VIEW), t2 = await T.ev(VIEW);
    check(a2.on === t2.on && a2.firstSeq === t2.firstSeq, `${am}/${tm}: after the turn both open on the same chunk and section`, { anna: [a2.on, a2.firstSeq], thijs: [t2.on, t2.firstSeq] });
    await action(A, 'Stoppen');
    await A.click('#stageX'); await A.until('return stage.hidden');
    if (!(await T.ev('return stage.hidden'))) { await T.click('#stageX'); await T.until('return stage.hidden') }
    return { a, t, a2, t2 };
  };

  const band = await round('chords', 'chords');
  check(band.a.plan.split(',').length >= 3, 'the song needs several chunks on a phone', band.a.plan);

  // 1. Anna reads Alleen tekst while leading: the band's breaks, Thijs's pages whole.
  const lyr = await round('lyrics', 'chords', 'alleen-tekst');
  check(lyr.a.plan === band.a.plan, 'a leader in Alleen tekst shares the band\'s chunk breaks', { lyrics: lyr.a.plan, band: band.a.plan });
  check(JSON.stringify(lyr.t.screens) === JSON.stringify(band.t.screens), 'the follower in Akkoorden gets the band\'s screens', { lyrics: lyr.t.screens, band: band.t.screens });
  check(lyr.t.over === 0, 'nothing scrolls inside a page on the follower\'s phone', lyr.t.over);
  check(lyr.a.chords === 0 && lyr.t.chords > 0, 'Anna reads the words only, Thijs the chords', { anna: lyr.a.chords, thijs: lyr.t.chords });
  check(JSON.stringify(lyr.a.screens) === JSON.stringify(band.a.screens), 'Anna turns her own pages where the band turns', { lyrics: lyr.a.screens, band: band.a.screens });

  // 2. Thijs reads Vorm while following (W78): the same breaks and screens, less text, no chord names.
  const vorm = await round('chords', 'vorm', 'vorm');
  check(vorm.a.plan === band.a.plan, 'a follower in Vorm leaves the band\'s chunk breaks as they are', { vorm: vorm.a.plan, band: band.a.plan });
  check(JSON.stringify(vorm.t.screens) === JSON.stringify(band.t.screens), 'the follower in Vorm turns on the band\'s screens', { vorm: vorm.t.screens, band: band.t.screens });
  check(vorm.t.chords === 0 && vorm.t.text < band.t.text * 0.8, 'Vorm shows the road map, with less text and no chord names', { chords: vorm.t.chords, text: [vorm.t.text, band.t.text] });
  check(vorm.t2.on === band.t2.on && vorm.t2.firstSeq === band.t2.firstSeq, 'after the turn Vorm opens on the band\'s section', { vorm: [vorm.t2.on, vorm.t2.firstSeq], band: [band.t2.on, band.t2.firstSeq] });

  for (const p of [A, T]) await setReading(p, 'auto');
} catch (e) { check(false, 'script error', String(e?.stack || e)) }
finish();
