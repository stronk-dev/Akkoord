// M33. The server restarts in the middle of a song (an update from Beheer or a
// crash) while Anna leads on Podium and Thijs follows on his phone. Samen
// carries on by itself: Anna still leads at the same place, Thijs's phone
// follows again without a tap, and each device says once that the server
// restarted. Then Anna turns a page and Thijs's phone turns with her.
// usage: node test/e2e/samenherstart.mjs <base> <invite> <second> <bin> <db> <addr>   (see runner.mjs)
import { spawn } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, BIN, DB, ADDR] = process.argv.slice(2);
const shotDir = process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shots = async (p, name) => {
  if (!shotDir) return;
  await p.shot(`${shotDir}/samenherstart-${name}.png`);
  await dark(p, true); await sleep(300); await p.shot(`${shotDir}/samenherstart-${name}-dark.png`); await dark(p, false);
};
const key = (p, k) => p.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
const status = (p, txt, ms) => p.until(`return samenGroup.textContent.includes(${JSON.stringify(txt)}) && !samen.hidden && samen.textContent.includes(${JSON.stringify(txt)})`, ms);
async function action(p, name) {
  if (!await p.until("return !samen.hidden && samen.textContent!=='Offline' && samen.textContent!=='Verbinden…'")) throw Error('control unavailable ' + await p.text('#samen'));
  if (await p.ev("return !stage.hidden&&stageMore.offsetWidth&&!samen.offsetWidth&&stageTools.contains(samen)")) await p.click('#stageMore');
  if (name === 'Samen starten' && await p.ev("return samen.dataset.mode==='start'")) { await p.click('#samen'); return }
  await p.click('#samen');
  const ok = await p.ev(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(name)});b?.click();return !!b`);
  if (!ok) throw Error(name + ' unavailable: ' + await p.text('#samen'));
}
// Every line the toast shows, in order (a stage line lives a few seconds).
const LISTEN = `window.__lines=[];let last='';new MutationObserver(()=>{const t=document.getElementById('toast');const s=t&&!t.hidden?t.textContent:'';if(s&&s!==last)window.__lines.push(s);last=s}).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true})`;
const LINE = 'De server startte opnieuw';
const told = p => p.ev(`return window.__lines.filter(s=>s.includes(${JSON.stringify(LINE)})).length`);
const where = p => p.ev(`const st=document.getElementById('stage');return {open:!st.hidden,cur:st.dataset.cur,song:location.pathname}`);

const body = (() => {
  const l = ['Title: Kade bij nacht', 'Key: D', 'Tempo: 96', '', '[Intro]', '| D | A | Bm | G |'];
  for (let v = 1; v <= 4; v++) {
    l.push(`[Couplet ${v}]`);
    for (let i = 0; i < 6; i++) l.push('D              A', `de kade slaapt, couplet ${v} regel ${i}`);
    l.push(`[Refrein ${v}]`);
    for (let i = 0; i < 4; i++) l.push('G        D', `het water telt, refrein ${v}.${i}`);
  }
  return l.join('\n') + '\n';
})();

let server;
try {
  const A = await page(base), T = await page(base);
  for (const p of [A, T]) await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});HTMLElement.prototype.requestFullscreen=async()=>{}` });
  await A.join(one, 'Anna'); await T.join(two, 'Thijs');
  await A.size(1440, 900); await T.size(390, 844);
  const id = (await call(A, 'POST', '/api/songs', { body })).j.id;
  await A.go('/liedjes/' + id); await A.until("return src.value.includes('Kade bij nacht')");
  await A.ev('document.activeElement?.blur?.()');
  await A.click('#sStage'); await A.until('return !stage.hidden');
  await action(A, 'Samen starten');
  check(await status(A, 'Jij leidt'), 'Anna leads on Podium');
  await T.go('/liedjes');
  check(await status(T, 'Anna leidt'), 'Thijs sees that Anna leads', await T.text('#samen'));
  await action(T, 'Stil volgen');
  check(await T.until("return !stage.hidden&&stage.dataset.cur==='0'", 10000), 'Thijs follows on Podium');
  await key(A, 'ArrowRight');
  check(await T.until("return stage.dataset.cur!=='0'", 8000), 'Thijs turns with Anna');
  for (const p of [A, T]) await p.ev(LISTEN);

  // The server restarts twice: the same address and data, a new process each
  // time. The second time the screens are swapped for the visual review.
  let pid = Number(process.env.SERVER_PID);
  for (const round of [1, 2]) {
    if (round === 2) { await A.size(390, 844); await T.size(1440, 900) }
    await sleep(600);
    const before = { a: await where(A), t: await where(T) };
    const session = (await call(T, 'GET', '/api/live/sessions')).j?.[0];
    process.kill(pid);
    for (let i = 0; i < 50; i++) { try { await fetch(base + '/healthz') } catch { break } await sleep(100) }
    await sleep(1500); // the band keeps reading while the server is away
    server = spawn(BIN, ['-addr', ADDR, '-data', DB], { stdio: 'ignore' });
    pid = server.pid;
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(base + '/healthz')).ok } catch { await sleep(100) } }
    check(up, `${round}: the server is back on the same address`);

    // Samen carries on by itself.
    const said = p => p.until(`return window.__lines.filter(s=>s.includes(${JSON.stringify(LINE)})).length>=${round}`, 30000);
    check(await said(A), `${round}: Anna sees one line that the server restarted`, await A.ev('return window.__lines'));
    await shots(A, `leider-${round === 1 ? 1440 : 390}`);
    check(await said(T), `${round}: Thijs sees one line that the server restarted`, await T.ev('return window.__lines'));
    await shots(T, `volger-${round === 1 ? 390 : 1440}`);
    check(await status(A, 'Jij leidt', 10000) && await A.ev("return samen.dataset.mode==='lead'"), `${round}: Anna still leads`, await A.text('#samen'));
    check(await status(T, 'Volgt Anna', 30000), `${round}: Thijs follows Anna again without a tap`, await T.text('#samen'));
    let after;
    const same = async () => { after = (await call(T, 'GET', '/api/live/sessions')).j; return after?.length === 1 && after[0].session === session?.session && after[0].leader === session?.leader && after[0].seq > session?.seq && after[0].resumed > 0 && after[0].followers?.length === 1 };
    let ok = false;
    for (let i = 0; i < 60 && !(ok = await same()); i++) await sleep(500);
    check(ok, `${round}: the same session, a newer sequence, Thijs back among the followers`, { before: session, after });
    const back = { a: await where(A), t: await where(T) };
    check(JSON.stringify(back) === JSON.stringify(before), `${round}: both devices are where they were`, { before, back });
    // Anna turns a page: the cue reaches Thijs, whose screen shows Anna's chunk
    // (a big screen may already hold it, so compare chunks, not page numbers).
    const seq = after?.[0]?.seq;
    await key(A, 'ArrowRight');
    check(await A.until(`return stage.dataset.cur!==${JSON.stringify(before.a.cur)}`, 4000), `${round}: Anna turns a page`, await where(A));
    let cued = false;
    for (let i = 0; i < 40 && !cued; i++) { cued = (await call(T, 'GET', '/api/live/sessions')).j?.[0]?.seq > seq; if (!cued) await sleep(200) }
    const cur = await A.ev('return stage.dataset.cur');
    check(cued && await T.until(`return (stage.dataset.cur===${JSON.stringify(cur)}||[...stage.querySelectorAll('.ak-screen:not([hidden]) .ak-chunk')].some(c=>c.dataset.chunk===${JSON.stringify(cur)}))&&samen.dataset.mode==='follow'`, 8000),
      `${round}: Thijs turns with Anna again`, { cued, cur, thijs: await where(T) });
    await sleep(6500);
    check(await told(A) === round && await told(T) === round, `${round}: each device said it once`, { anna: await A.ev('return window.__lines'), thijs: await T.ev('return window.__lines') });
  }
} catch (e) { check(false, 'script error', String(e?.stack || e)) }
finally { server?.kill() }
finish();
