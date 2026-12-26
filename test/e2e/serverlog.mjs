// Browser test of the request id, Logboek van de server and the last unclean
// stop (A2 OPR-14, M52; server/serverlog.go, internal/laststop):
//   - Bas's first problem report fails on the server (a trigger stands in for
//     a broken disk). The answer carries a request id; his page keeps the
//     error line with it, and his next report sends it along.
//   - Noor (admin) reads the report in Bewaken → Problemen, taps the button
//     for that request id, and Logboek van de server shows the server's own
//     line for it: the route, the error, never the path with its ids.
//   - The server is killed (no clean stop) and started again: Status en
//     back-ups and Logboek van de server say it did not stop cleanly, when,
//     and that no crash line was written.
// usage: node test/e2e/serverlog.mjs <baseURL> <invite> <direct invite> <akkoord binary> <db> <addr>   (see runner.mjs)
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';

const [BASE, INV, INV2, BIN, DB, ADDR] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const shots = async (p, name, sel) => {
  if (!SHOTS) return;
  for (const w of [390, 1440]) for (const theme of ['light', 'dark']) {
    await p.size(w, w === 390 ? 844 : 900);
    await p.ev(`document.documentElement.dataset.theme='${theme}'`);
    if (sel) await p.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'start',behavior:'instant'})`);
    await sleep(250);
    await p.shot(`${SHOTS}/serverlog-${name}-${w}-${theme}.png`);
  }
  await p.ev(`delete document.documentElement.dataset.theme`);
};
// stay: open the dialog again on the same page (the error ring lives in the page).
const report = async (B, note, stay = false) => {
  if (!stay) await B.go('/hulp');
  await B.until(`return !!document.querySelector('[data-hulp=problem]')`, 15000);
  await B.click('[data-hulp=problem]');
  await B.until(`return !!document.getElementById('probNote')`);
  await B.type('#probNote', note);
};

let server;
try {
  const A = await page(BASE), B = await page(BASE);
  await A.join(INV, 'Noor');
  await B.join(INV2, 'Bas');
  const acct = name => sql(`SELECT a.id FROM accounts a JOIN members m ON m.account_id=a.id WHERE m.display_name='${name}' LIMIT 1`);
  cli('grant', '-account', acct('Noor'));
  await A.size(1440, 900); await B.size(390, 844);

  // ---- Bas's report fails on the server: the answer has a request id ----
  sql(`CREATE TRIGGER e2e_disk BEFORE INSERT ON problem_reports WHEN NEW.note LIKE '%eerste%' BEGIN SELECT RAISE(ABORT,'e2e: disk on fire'); END`);
  await report(B, 'Mijn eerste melding: de setlijst laadt niet');
  const answered = B.ev(`return await new Promise(ok=>addEventListener('akkoord-server-error',e=>ok(e.detail),{once:true}))`);
  await B.click('#probSend');
  const failed = await answered;
  check(failed?.status === 500 && /^[a-z]{8}$/.test(failed.request || '') && failed.path === '/api/problems', 'the failed answer carries a request id', failed);
  const id = failed?.request || 'xxxxxxxx';
  check(await B.until(`return document.getElementById('probDlg')?.open`), 'the dialog stays open after the failure');
  sql(`DROP TRIGGER e2e_disk`);
  await B.ev(`document.getElementById('probDlg')?.close()`);
  // The closed dialog leaves the page on its close event (a task later): wait, so the next one is the only #probNote.
  await B.until(`return !document.getElementById('probDlg')`);
  // He tries again: the last errors now hold the server error with its id.
  await report(B, 'De setlijst laadt niet, en melden lukte net ook niet', true);
  check(await B.until(`const d=document.querySelector('#probDlg details pre');return !!d&&d.textContent.includes('request ${id}')&&d.textContent.includes('POST /api/problems')&&document.getElementById('probErrs').checked`),
    'Probleem melden shows the server error with its request id among the last errors', await B.ev(`return document.querySelector('#probDlg')?.textContent`));
  await B.click('#probSend');
  const sent = await (async () => { for (let i = 0; i < 40; i++) { const v = sql(`SELECT errors FROM problem_reports ORDER BY id DESC LIMIT 1`); if (v) return v; await sleep(250) } return '' })();
  check(sent.includes(`request ${id}`), 'the report keeps the request id', sent);

  // ---- Noor finds the server's own line from the report ----
  await A.go('/beheer?tab=bewaken&view=problemen');
  const btn = `#admProbs [data-log-request="${id}"]`;
  check(await A.until(`return !!document.querySelector('${btn}')&&!!document.querySelector('#admServerLog')`, 15000), 'the report offers to look the request id up, and Logboek van de server is below');
  await A.click(btn);
  const line = await A.until(`const q=document.querySelector('#admServerLog [name=q]');const li=[...document.querySelectorAll('#admServerLog li')];
    return q?.value==='${id}'&&li.length===1&&li[0].dataset.request==='${id}'&&{text:li[0].textContent,count:document.querySelector('#admServerLog [data-log-count]').textContent}`);
  check(line && line.text.includes('POST /api/problems') && line.text.includes('disk on fire') && line.text.includes('Fout') && line.count.includes(id),
    'Logboek van de server shows that request: the route and the error', line);
  check(await A.ev(`return !document.querySelector('#admServerLog').textContent.includes('/b/')`), 'no band path in the log card');
  await A.type('#admServerLog [name=q]', 'zzzzzzzz');
  check(await A.until(`return document.querySelector('#admServerLog [data-log-count]').textContent.includes('volledige logboek')`), 'a code that is not there says to look in the full log');
  await A.type('#admServerLog [name=q]', id);
  await shots(A, 'problems', '#admServerLog');

  // ---- the server is killed and started again ----
  process.kill(Number(process.env.SERVER_PID), 'SIGKILL');
  await sleep(500);
  server = spawn(BIN, ['-addr', ADDR, '-data', DB], { stdio: 'ignore' });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(BASE + '/healthz')).ok } catch { await sleep(100) } }
  check(up, 'the server started again after the kill');
  check(sql(`SELECT json_extract(value,'$.at')>0 AND json_extract(value,'$.crash') IS NULL FROM server_settings WHERE key='last_unclean_stop'`) === '1', 'the unclean stop is recorded, without a crash line');
  await A.go('/beheer?tab=bewaken&view=status');
  const status = await A.until(`return document.querySelector('.admver [data-last-stop]')?.textContent`, 15000);
  check(/niet netjes/.test(status || '') && /stroom/.test(status || ''), 'Status en back-ups says the server did not stop cleanly, and what that likely means', status);
  await shots(A, 'status', '.admver');
  await A.go('/beheer?tab=bewaken&view=problemen');
  const log = await A.until(`const c=document.querySelector('#admServerLog');return c&&c.querySelector('[data-last-stop]')&&c.textContent`, 15000);
  check(/niet netjes/.test(log || '') && /did not stop cleanly/.test(log || ''), 'Logboek van de server has the stop and the start line about it', log);
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    const fit = await A.ev(`const c=document.querySelector('#admServerLog');const r=c.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&document.documentElement.scrollWidth<=innerWidth+1`);
    check(fit, `${w}: the log card fits`);
  }
} catch (e) {
  check(false, 'script error', String(e?.stack || e));
} finally {
  server?.kill();
  finish();
}
