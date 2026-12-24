// W78. Vorm: the same sheet, less text. Thijs plays drums in Anna's band and
// reads no notation. The evening before the rehearsal he opens a long song on
// his phone, and on rehearsal night the tablet sits on the hi-hat stand: he
// wants the road map (sections with ×N and bars, bar lines, hits and stops,
// the notes, tempo and count-in, the ending) and one sung line per section to
// know where the singer is, never the whole text. Automatisch gives drums Vorm.
// His pages turn on the same lines as the band's sheet on the same screen and
// on paper, so "vanaf het tweede refrein" and the pedal mean the same line.
// Anna, a guitarist, picks Vorm herself to read a new song cold. At 390 and
// 1440, light and dark.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two] = process.argv.slice(2);
const shotDir = process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shots = async (p, name) => {
  if (!shotDir) return;
  await sleep(300); await p.shot(`${shotDir}/vorm-${name}.png`);
  await dark(p, true); await sleep(400); await p.shot(`${shotDir}/vorm-${name}-dark.png`); await dark(p, false); await sleep(200);
};

// An original song, long enough to turn pages: every section has words on each line.
const body = (() => {
  const l = ['Title: Lange avond', 'Key: Am', 'Tempo: 96', 'Time: 4/4', '', '[Intro] x2', '| Am | F | C | G |'];
  for (let v = 1; v <= 5; v++) {
    l.push(`[Couplet ${v}]`, '| Am | F | C | G HIT |');
    for (let i = 0; i < 7; i++) l.push('Am       F', `regel ${v}.${i} van een lang couplet`);
    if (v === 1) l.push('Drums: groove', 'HH|x-x-x-x-|x-x-x-x-|', 'SD|----o---|----o---|', 'BD|o-------|o-o-----|');
    l.push(`[Refrein ${v}]`, '| C | G | Am | F STOP |', `zing het refrein ${v}`);
    for (let i = 0; i < 3; i++) l.push('C        G', `nog een regel ${v}.${i}`);
    l.push('> crash op de 1');
  }
  l.push('[Slot]', 'Am       F', 'en dan is het stil', '| Am | FERMATE |');
  return l.join('\n') + '\n';
})();

// What a sheet shows: per page its first section index, the text, chord names, rhythm marks and the head line.
const sheet = root => `const pgs=[...document.querySelectorAll('${root} .ak-page')].filter(p=>!p.classList.contains('ak-cover')&&!p.classList.contains('ak-blank'));
  return {pages:pgs.length, firsts:pgs.map(p=>p.querySelector('[data-seq]')?.dataset.seq??''),
    text:pgs.map(p=>p.textContent).join(' '), chords:[...document.querySelectorAll('${root} .ak-c')].map(e=>e.dataset.c||e.textContent).filter(Boolean),
    rhythm:[...document.querySelectorAll('${root} .ak-rhythm')].map(e=>e.dataset.rhythm), sub:[...document.querySelectorAll('${root} .ak-s')].map(e=>e.textContent).join('|'),
    heads:[...document.querySelectorAll('${root} .ak-sh')].map(e=>e.textContent.trim())}`;
const printed = `const box=document.getElementById('print'),old=box.style.cssText;box.style.cssText='display:block;position:absolute;left:0;top:0';
  const r=(()=>{${sheet('#print')}})();box.style.cssText=old;return r`;
const setReading = async (p, mode) => {
  await p.go('/ik/instellingen');
  await p.until(`return !!document.querySelector('[data-set=sheetReading][data-v=${mode}]')`, 8000);
  await p.ev(`document.querySelector('[data-set=sheetReading][data-v=${mode}]').click()`);
  check(await p.until(`return (await (await fetch('/api/me/settings')).json()).settings.sheetReading==='${mode}'`), `Blad lezen: ${mode} saved`);
};

try {
  const A = await page(base), T = await page(base);
  await A.join(one, 'Anna');
  await call(A, 'PUT', '/api/planner/roles', { roles: ['gitaar'] });
  await T.join(two, 'Thijs');
  await call(T, 'PUT', '/api/planner/roles', { roles: ['drums'] });
  const id = (await call(A, 'POST', '/api/songs', { body })).j.id;

  // 1. The evening before, on his phone: Automatisch reads Vorm for drums.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await T.size(w, h);
    await T.go('/liedjes/' + id);
    check(await T.until(`return [...document.querySelectorAll('#pages .ak-s')].some(e=>/Vorm · aftellen 4/.test(e.textContent))`, 10000), `${w}: the head says Vorm · aftellen 4 next to the tempo`,
      await T.ev(`return [...document.querySelectorAll('#pages .ak-s')].map(e=>e.textContent)`));
    const s = await T.ev(sheet('#pages'));
    check(/96 bpm/.test(s.sub) && /4\/4/.test(s.sub) && !/Toonsoort/.test(s.sub), `${w}: tempo and time stay in the head, the key (no chords) goes`, s.sub);
    check(await T.ev(`return [...document.querySelectorAll('#pages .ak-s')].every(e=>e.scrollWidth<=e.clientWidth+1)`), `${w}: the head line is whole, not cut off`);
    check(s.heads.some(t => /^Intro\s*x2 · 8 maten/.test(t)), `${w}: the intro head shows ×2 and its written bars`, s.heads);
    check(/regel 1\.0 van/.test(s.text) && !/regel 1\.1 van/.test(s.text) && /zing het refrein 1/.test(s.text) && !/nog een regel/.test(s.text),
      `${w}: one sung line per section as the cue, the rest of the words off`);
    check(!s.chords.some(c => /^[A-G]/.test(c)), `${w}: no chord names`, s.chords.slice(0, 8));
    check(s.rhythm.includes('HIT') && s.rhythm.includes('STOP') && s.rhythm.includes('FERMATE'), `${w}: hits, stops and the final hold stay`, s.rhythm);
    check(/crash op de 1/.test(s.text) && /HH\|x-x-x-x-/.test(s.text), `${w}: the band's notes and his own drum rows stay`);
    check(await T.ev(`return !document.querySelector('#pages .ak-grips svg')&&document.documentElement.scrollWidth<=innerWidth+1`), `${w}: no grips, nothing wider than the screen`);
    await shots(T, `blad-${w}`);
  }

  // 2. Podium and paper turn where the band's sheet turns. The same reader with Akkoorden is the band's sheet on this screen.
  const podium = async (w, h) => {
    await T.size(w, h);
    await T.go('/liedjes/' + id);
    await T.until(`return !!document.querySelector('#pages .ak-page')`, 10000);
    await T.click('#sStage');
    await T.until(`return !stage.hidden&&!!document.querySelector('#stage .ak-page [data-seq]')`, 10000);
    await sleep(300);
    const r = await T.ev(sheet('#stage'));
    r.drums = await T.ev(`return [...document.querySelectorAll('#stage .ak-page')].filter(p=>/HH/.test(p.textContent)).map(p=>(p.textContent.match(/groove/g)||[]).length)`);
    await T.ev(`document.getElementById('stageX')?.click()`); await sleep(200);
    if (!(await T.ev(`return stage.hidden`))) await T.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    return r;
  };
  const paper = async () => {
    await T.size(1440, 900);
    await T.go('/liedjes/' + id);
    await T.until(`return !!document.querySelector('#pages .ak-page')`, 10000);
    await T.ev(`window.print=()=>{};document.getElementById('sPrint').click()`);
    await T.until(`return !!document.querySelector('#print .ak-page [data-seq]')`, 10000);
    return T.ev(printed);
  };
  const vorm = { p390: await podium(390, 844), p1440: await podium(1440, 900), paper: await paper() };
  // Shots of Podium in Vorm.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await T.size(w, h); await T.go('/liedjes/' + id);
    await T.until(`return !!document.querySelector('#pages .ak-page')`, 10000);
    await T.click('#sStage'); await T.until(`return !stage.hidden&&!!document.querySelector('#stage .ak-page [data-seq]')`, 10000);
    await shots(T, `podium-${w}`);
    await T.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
    await sleep(400); await shots(T, `podium-${w}-p2`);
    await T.ev(`document.getElementById('stageX')?.click()`); await sleep(200);
  }
  if (shotDir) {
    await T.size(1440, 900); await T.go('/liedjes/' + id); await T.until(`return !!document.querySelector('#pages .ak-page')`, 10000);
    await T.click('#pLay'); await T.click('#pTabPaper');
    await T.until(`return !document.querySelector('#pages.screen')`, 6000); await shots(T, 'paper-1440');
    await T.click('#pTabScreen'); await T.click('#pLay');
  }
  await setReading(T, 'chords');
  const band = { p390: await podium(390, 844), p1440: await podium(1440, 900), paper: await paper() };
  for (const k of ['p390', 'p1440', 'paper']) {
    const v = vorm[k], b = band[k];
    check(b.pages >= 2, `${k}: the band's sheet turns at least once (the example is long enough)`, b.pages);
    check(v.pages === b.pages && JSON.stringify(v.firsts) === JSON.stringify(b.firsts), `${k}: Vorm has the band's pages, each opening on the same section`, { vorm: v.firsts, band: b.firsts });
    if (v.drums) check(v.drums.reduce((a, n) => a + n, 0) === 1, `${k}: his drum lane shows once (the band layout's repeated rows stay out)`, { vorm: v.drums, band: b.drums });
    check(v.text.length < b.text.length * 0.6, `${k}: less text on those pages`, { vorm: v.text.length, band: b.text.length });
    check(/regel 2\.6 van/.test(b.text) && !/regel 2\.6 van/.test(v.text), `${k}: the band reads every line, Vorm only the cue`);
  }
  check(band.p390.chords.some(c => /^[A-G]/.test(c)), 'with Akkoorden the drummer sees the chord names again');
  await setReading(T, 'auto');

  // 3. Anna reads a new song cold: she picks Vorm herself; her grips go, the map stays. Back to Automatisch after.
  await A.size(390, 844);
  await setReading(A, 'vorm');
  await A.go('/liedjes/' + id);
  check(await A.until(`return [...document.querySelectorAll('#pages .ak-s')].some(e=>/Vorm/.test(e.textContent))&&!document.querySelector('#pages .ak-grips svg')`, 10000), 'a guitarist who picks Vorm reads the road map, without grips');
  const a = await A.ev(sheet('#pages'));
  check(/regel 3\.0 van/.test(a.text) && !/regel 3\.1 van/.test(a.text), 'Anna sees the cue line only', a.text.slice(0, 200));
  if (shotDir) await A.shot(`${shotDir}/vorm-anna-cold-390.png`);
  await setReading(A, 'auto');
  await A.go('/liedjes/' + id);
  check(await A.until(`return !!document.querySelector('#pages .ak-grips svg')&&/regel 1\\.1 van/.test(document.getElementById('pages').textContent)`, 10000), 'Automatisch gives the guitarist the whole sheet and grips back');
  check((await call(A, 'GET', '/api/songs/' + id)).j?.body?.includes('regel 4.5 van een lang couplet'), 'the band\'s song text is untouched');
} catch (e) { check(false, 'script error', String(e?.stack || e)) }
finish();
