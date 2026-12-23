// Browser test of Basis in Server inrichten (DESIGN §6.4, SELFHOST "Eenvoudig"):
// a single-box operator reaches a server the app calls ready, without mail,
// Frameworks, machines or a GPU.
//   - A fresh server opened straight on its port: the five Basis items say
//     what is missing (address, HTTPS, proxy, contact, backup), each with its
//     own step; the Uitbreidingen are optional and never decide the card; the
//     Machines tab and the Video card stay out of sight, with one line to the
//     manual; a link to /beheer?tab=machines still opens it.
//   - Noor fills in name and contact from the item's own step.
//   - The server restarts the way Docker plus Caddy runs it: a public address,
//     a backup stamp, AKKOORD_TRUSTED_PROXY, and a local reverse proxy that
//     sends X-Forwarded-Proto and X-Real-IP.
//   - Through a proxy that buffers and refuses 16 MB bodies, Proxy testen
//     names both faults; through the right proxy it passes. Then Basis is Aan
//     and the card folds shut on the next visit, with mail still off.
// usage: node test/e2e/basis.mjs <baseURL> <invite> <akkoord binary> <db> <addr>   (see runner.mjs)
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { dirname, join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, BIN, DB, ADDR] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (!SHOTS) return; await p.ev(`document.getElementById('admSetup')?.scrollIntoView({block:'start'})`); await sleep(150); await p.shot(`${SHOTS}/basis-${name}.png`) };
const [host, port] = ADDR.split(':');

// A reverse proxy on this machine, as Caddy or nginx would be. good: sends
// the scheme and the visitor's address, streams, takes 32 MB. bad: the same
// headers, but buffers every response and refuses bodies over 1 MB (nginx's
// defaults without proxy_buffering off and client_max_body_size).
function proxy(bad) {
  const srv = createServer((req, res) => {
    if (bad && Number(req.headers['content-length'] || 0) > 1 << 20) {
      req.resume();
      req.on('end', () => { res.writeHead(413, { 'Content-Type': 'text/plain' }); res.end('Request Entity Too Large') });
      return;
    }
    const up = request({ host, port, method: req.method, path: req.url,
      headers: { ...req.headers, 'x-forwarded-proto': 'https', 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '203.0.113.7' } }, r => {
      if (!bad) { res.writeHead(r.statusCode, r.headers); r.pipe(res); return }
      const parts = [];
      r.on('data', d => parts.push(d));
      r.on('end', () => { res.writeHead(r.statusCode, r.headers); res.end(Buffer.concat(parts)) });
    });
    up.on('error', () => { res.writeHead(502); res.end() });
    req.pipe(up);
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ srv, base: `http://127.0.0.1:${srv.address().port}` })));
}

const basisItem = label => `return document.querySelector('#admSetup [data-journey=basis] [data-item="${label}"]')`;
const itemOn = label => `${basisItem(label)}?.dataset.on`;
const itemText = label => `${basisItem(label)}?.textContent.replace(/\\s+/g,' ')`;

let server, good, bad;
try {
  const A = await page(BASE);
  await A.size(1440, 900);
  await A.join(INV, 'Noor');
  const id = await A.ev(`return (await (await fetch('/api/me')).json()).account`);
  execFileSync(BIN, ['admin', 'grant', '-account', String(id), '-data', DB]);

  // ---- a fresh server, opened straight on its port ----
  await A.go('/beheer');
  check(await A.until(`return document.querySelector('#admSetup [data-journey=basis]')`, 10000), 'Server inrichten opens with the Basis card');
  const fresh = await A.ev(`const s=document.getElementById('admSetup'),b=s.querySelector('[data-journey=basis]');
    return {open:s.querySelector('details').open,state:b.dataset.state,items:[...b.querySelectorAll('[data-item]')].map(li=>li.dataset.item+':'+li.dataset.on),
      steps:b.querySelectorAll('[data-item-action]').length,summary:s.querySelector('[data-basis-summary]').textContent,
      ext:[...s.querySelectorAll('[data-extensions] [data-journey]')].map(j=>j.dataset.journey)}`);
  check(fresh.open && fresh.state === 'uit' && fresh.items.join() === 'Adres:false,HTTPS:false,Proxy:false,Naam en contact:false,Back-up:false' && fresh.steps === 5
    && /Basis 0 van 5 in orde/.test(fresh.summary), 'fresh server: five Basis items, each missing with its own step, the card open', fresh);
  // Basis in the shape of Begin hier (F16, UX §4ad): "0 van 5", the bar, Niet meer tonen hides only the card.
  check(await A.ev(`const b=document.querySelector('#admSetup [data-journey=basis]');return b.querySelector('.bgcount')?.textContent==='0 van 5'&&!!b.querySelector('.bgbar i')`),
    'Basis shows 0 van 5 with a bar', await A.ev(`return document.querySelector('#admSetup [data-journey=basis] .bgprog')?.textContent`));
  await A.click('#admSetup [data-basis-menu]');
  await A.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(b=>b.textContent.includes('Niet meer tonen'))`, 4000);
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Niet meer tonen')).click()`);
  check(await A.until(`return !document.querySelector('#admSetup [data-journey=basis]')&&!!document.querySelector('#admSetup [data-basis-again]')&&!!document.querySelector('#admSetup [data-extensions] [data-journey]')`, 6000),
    'Niet meer tonen hides only the Basis card; the Uitbreidingen stay and one line brings it back');
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>b.textContent.includes('Ongedaan maken')).click()`);
  check(await A.until(`return !!document.querySelector('#admSetup [data-journey=basis] .bgcount')`, 6000), 'Ongedaan maken brings the Basis card back');
  check(await A.ev(itemText('Adres')).then(t => /AKKOORD_PUBLIC_URL/.test(t)), 'Adres names the setting it needs', await A.ev(itemText('Adres')));
  check(await A.ev(itemText('HTTPS')).then(t => /Alleen op deze computer bereikbaar/.test(t)), 'HTTPS says the server is only reachable on this computer');
  check(await A.ev(itemText('Proxy')).then(t => /Geen proxy gezien/.test(t)), 'Proxy says no proxy was seen');
  check(await A.ev(`const a=document.querySelector('#admSetup [data-journey=basis] [data-item=Adres] [data-item-action]');return a?.target==='_blank'&&a.href.includes('SELFHOST.md#the-public-address')`),
    'the address step opens the manual at the public address');
  check(fresh.ext.join() === 'liedjes,akkoorden,meldingen,email,opnames,publiek', 'Uitbreidingen: no Video card and no Sporen card on one box', fresh.ext);
  check(await A.ev(`const j=document.querySelector('#admSetup [data-journey=email]');return j.dataset.state==='uit'&&!j.querySelector('.admpill').classList.contains('warn')`),
    'an Uitbreiding that is off is a plain fact, not a warning');
  check(await A.ev(`const l=document.querySelector('#admSetup [data-advanced-line]');return !!l&&/Machines .* Frameworks/.test(l.textContent)&&l.querySelector('a')?.href.endsWith('SELFHOST.md#uitgebreid')`),
    'one line points to the manual for machines and video');
  check(await A.ev(`return !document.querySelector('#admTab-machines')&&![...document.querySelectorAll('.admSelect option')].some(o=>o.value==='machines')&&!document.querySelector('#admSummary [data-machines-line]')`),
    'the Machines tab and the machines line stay out of sight on one box');
  check(await A.ev(`return document.querySelectorAll('.admtabs [data-tab]').length===10`), 'ten tabs fill the strip');
  await shot(A, 'fresh-1440');
  await A.size(390, 844);
  await sleep(200);
  check(await A.ev(`const s=document.getElementById('admSetup');return s.scrollWidth<=s.clientWidth+1&&[...s.querySelectorAll('[data-setup-action]')].every(a=>a.getBoundingClientRect().right<=innerWidth+1&&a.offsetHeight>=40)`),
    'Server inrichten fits at 390');
  await shot(A, 'fresh-390');
  await A.size(1440, 900);
  await A.go('/beheer?tab=machines');
  check(await A.until(`return !!document.querySelector('#admTab-machines[aria-selected=true]')&&!!document.getElementById('admMachSummary')`, 10000), 'a link to Machines still opens it');
  await A.go('/beheer?tab=inrichten');
  check(await A.until(`return !!document.querySelector('.admsubs [data-view=video]')`), 'Inrichten keeps Video en live, the place to connect Frameworks');

  // ---- name and contact from the item's own step ----
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admSetup [data-item="Naam en contact"] [data-item-action]')`);
  await A.click('#admSetup [data-item="Naam en contact"] [data-item-action]');
  check(await A.until(`return location.search.includes('focus=admAbout')&&!!document.getElementById('admOpName')`, 9000), 'the contact step opens the operator form');
  await A.type('#admOpName', 'Noor');
  await A.type('#admOpContact', 'Via Overleg bij de Wolven');
  await A.click('#admAboutSave');
  await sleep(600);
  await A.go('/beheer');
  check(await A.until(`${itemOn('Naam en contact')}==='true'`), 'Naam en contact reads on');

  // ---- Docker plus a reverse proxy: public address, stamp, trusted proxy ----
  good = await proxy(false); bad = await proxy(true);
  const stamp = join(dirname(DB), 'backup.stamp');
  writeFileSync(stamp, '');
  process.kill(Number(process.env.SERVER_PID));
  await sleep(500);
  server = spawn(BIN, ['-addr', ADDR, '-data', DB, '-public-url', good.base, '-backup-stamp', stamp],
    { stdio: 'ignore', env: { ...process.env, AKKOORD_TRUSTED_PROXY: '127.0.0.1' } });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(BASE + '/healthz')).ok } catch { await sleep(100) } }
  check(up, 'the server restarted with its public address and backup stamp');

  // Through the proxy that buffers and refuses big bodies (opened at another address).
  const B = await page(bad.base, { browserContextId: A.ctx });
  await B.size(1440, 900);
  await B.go('/beheer');
  await B.until(`return document.querySelector('#admSetup [data-journey=basis]')`, 10000);
  check(await B.ev(itemOn('HTTPS')) === 'true', 'behind the proxy: HTTPS reads on', await B.ev(itemText('HTTPS')));
  check(await B.ev(`const li=document.querySelector('#admSetup [data-item=Adres]');return li.dataset.on==='false'&&li.textContent.includes(${JSON.stringify(good.base)})&&li.querySelector('[data-item-action]')?.getAttribute('href')===${JSON.stringify(good.base + '/beheer')}`),
    'opened at another address: Adres names the server address and opens Beheer there');
  check(await B.ev(itemText('Proxy')).then(t => /Nog niet getest/.test(t)) && await B.ev(`return !!document.querySelector('#admSetup [data-proxy-test]')`),
    'headers in order: Proxy waits for the test', await B.ev(itemText('Proxy')));
  await B.click('#admSetup [data-proxy-test]');
  const badResult = await B.until(`const li=document.querySelector('#admSetup [data-item=Proxy]');return li&&/Getest op/.test(li.textContent)&&{on:li.dataset.on,text:li.textContent.replace(/\\s+/g,' ')}`, 30000);
  check(badResult?.on === 'false' && /fout 413/.test(badResult.text) && /client_max_body_size/.test(badResult.text) && /vertraagd/.test(badResult.text) && /proxy_buffering off/.test(badResult.text),
    'a buffering proxy with a 1 MB limit: Proxy testen names the refused upload and the delayed stream', badResult);
  await shot(B, 'proxy-faults-1440');
  await B.closeTab();

  // Through the right proxy, at the server's own address.
  const G = await page(good.base, { browserContextId: A.ctx });
  await G.size(1440, 900);
  await G.go('/beheer');
  await G.until(`return document.querySelector('#admSetup [data-journey=basis]')`, 10000);
  // The stamp is the backup, but it counts once the recovery sheet is kept
  // (E20; the sheet's own journey is in backups.mjs): confirmed here by its API.
  check(await G.until(`${itemOn('Back-up')}==='false'&&/herstelblad/.test(${itemText('Back-up').replace('return ', '')})`, 10000), 'a fresh stamp waits for the recovery sheet', await G.ev(itemText('Back-up')));
  check(await G.ev(`const h={'X-Akkoord':'1','Content-Type':'application/json'};const s=await (await fetch('/api/admin/backups/recovery',{headers:h})).json();
    return (await fetch('/api/admin/backups/recovery',{method:'POST',headers:h,body:JSON.stringify({check:s.check})})).status`) === 200, 'the recovery sheet confirmed');
  await G.go('/beheer');
  await G.until(`return document.querySelector('#admSetup [data-journey=basis]')`, 10000);
  check(await G.ev(`return ['Adres','HTTPS','Naam en contact','Back-up'].every(x=>document.querySelector('#admSetup [data-item="'+x+'"]')?.dataset.on==='true')`),
    'at the server address: Adres, HTTPS, contact and backup read on', await G.ev(`return document.querySelector('#admSetup [data-journey=basis]').textContent.replace(/\\s+/g,' ')`));
  check(await G.ev(itemText('Proxy')).then(t => /fout 413/.test(t)), 'the stored test result stays until the next test');
  await G.click('#admSetup [data-proxy-test]');
  check(await G.until(`${itemOn('Proxy')}==='true'`, 30000), 'the right proxy passes the test', await G.ev(itemText('Proxy')));
  check(await G.until(`return document.querySelector('#admSetup [data-journey=basis]')?.dataset.state==='aan'`), 'Basis reads Aan');
  check(await G.ev(`return document.querySelector('#admSetup [data-journey=email]')?.dataset.state==='uit'`), 'with e-mail still off');
  await G.go('/beheer');
  const done = await G.until(`const s=document.getElementById('admSetup');return s?.dataset.basis==='aan'&&{open:s.querySelector('details').open,summary:s.querySelector('[data-basis-summary]').textContent}`, 10000);
  check(done && !done.open && /Basis in orde/.test(done.summary), 'next visit: Server inrichten is folded shut with Basis in orde', done);
  check(await G.ev(`return !document.querySelector('#admAttention [data-attn^=backup]')`), 'no backup warning in the attention list');
  await shot(G, 'done-1440');
  await G.size(390, 844);
  await sleep(200);
  await shot(G, 'done-390');
} catch (e) {
  check(false, 'script error', String(e?.stack || e));
} finally {
  server?.kill();
  good?.srv.close(); bad?.srv.close();
  finish();
}
