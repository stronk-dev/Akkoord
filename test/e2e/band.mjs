// Browser test of band login, set sync and share links.
// usage: node test/e2e/band.mjs <baseURL> <invite1> <invite2>   (see test/e2e/run.sh)
// CHROME=/path/to/chromium overrides the browser.
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const page = () => newPage(BASE);

try {
  const A = await page(), B = await page(), C = await page();

  await A.go('/');
  check(await A.until(`return document.getElementById('bandInfo').textContent.includes('niet aangemeld')`), 'logged out: band panel says not in a band');
  check((await A.setNames()).length === 1, 'logged out: sample set present');

  await A.go(INV1.replace(BASE, ''));
  check(!(await A.ev(`return document.getElementById('inbox').hidden`)), 'invite: banner shown');
  check((await A.text('#inbT')).includes('Testband'), 'invite: names the band');
  await A.type('#inbName', 'Anna'); await A.click('#inbY'); await sleep(800);
  check((await A.text('#bandInfo')).includes('Testband'), 'joined: band panel shows band');
  check(await A.ev(`return location.pathname`) === '/', 'joined: URL cleaned');
  check((await A.setNames())[0].includes('alleen hier'), 'joined: pre-existing set is device-only', await A.setNames());
  check((await A.sheets()).length === 0, 'joined: nothing uploaded without asking');

  await A.ev(`document.querySelector('[data-b=up]').click()`); await sleep(1200);
  let sh = await A.sheets();
  check(sh.length === 1 && sh[0].chords.length === 4, 'upload: set shared with band', sh);
  await A.click('#add'); await sleep(1200);
  sh = await A.sheets();
  check(sh[0].chords.length === 5 && sh[0].rev === 2, 'edit: added chord synced', sh.map(s => [s.rev, s.chords.length]));

  await B.go(INV2.replace(BASE, ''));
  await B.type('#inbName', 'Bas'); await B.click('#inbY'); await sleep(1500);
  const bn = await B.setNames();
  check(bn.some(n => n.startsWith('ii–V–I in C')), 'member B: pulled band set', bn);
  check((await B.text('#memList')).includes('Anna'), 'member B: sees Anna in member list');

  // B renames the band set (selecting it first), A pulls.
  await B.ev(`const o=[...document.querySelectorAll('#sets option')].find(o=>o.textContent.startsWith('ii')&&!o.textContent.includes('alleen hier'));const s=document.getElementById('sets');s.value=o.value;s.dispatchEvent(new Event('change'))`);
  await B.type('#sn', 'Door Bas'); await sleep(1200);
  await A.pull(); await sleep(800);
  check((await A.setNames()).includes('Door Bas'), 'pull: A sees B\'s rename', await A.setNames());

  // Concurrent edits: both rename before either syncs -> one gets a conflict copy.
  await A.type('#sn', 'Versie A'); await B.type('#sn', 'Versie B'); await sleep(1500);
  const both = `return [...document.querySelectorAll('#sets option')].some(o=>o.textContent.includes('(mijn versie)'))`;
  for (let i = 0; i < 20 && !((await A.ev(both)) && (await B.ev(both))); i++) { await A.pull(); await B.pull(); await sleep(400) }
  const an = await A.setNames(), bn2 = await B.setNames();
  const copies = [...an, ...bn2].filter(n => n.includes('(mijn versie)'));
  check(new Set(copies).size === 1 && an.some(n => n.includes('(mijn versie)')) && bn2.some(n => n.includes('(mijn versie)')), 'conflict: one "(mijn versie)" copy, visible to both', { an, bn2 });
  sh = await A.sheets();
  check(sh.length === 2, 'conflict: copy also became a band set', sh.map(s => s.name));

  // Short share link, opened anonymously.
  await A.ev(`const o=[...document.querySelectorAll('#sets option')].find(o=>/^Versie [AB]$/.test(o.textContent));const s=document.getElementById('sets');s.value=o.value;s.dispatchEvent(new Event('change'))`);
  await A.click('#lnk'); await sleep(600);
  const link = await A.ev(`return document.getElementById('code').value`);
  check(/\/s\/[\w-]{20,}$/.test(link), 'share: short /s/ link', link);
  await C.go(link.replace(BASE, ''));
  check((await C.text('#inbT')).includes('Er is een set met je gedeeld'), 'share: anonymous visitor offered the set');
  await C.click('#inbY'); await sleep(300);
  check((await C.setNames()).some(n => /^Versie [AB]$/.test(n)), 'share: imported for anonymous visitor');
  check(await C.ev(`return (await fetch('/api/sheets')).status`) === 401, 'share: anonymous has no API access');

  // Legacy code links still import.
  await A.click('#cpy'); await sleep(300);
  const code = await A.ev(`return document.getElementById('code').value`);
  check(/^ak2z?-/.test(code), 'legacy: code is ak2 format', code.slice(0, 10));
  await C.go('/#' + code);
  check((await C.text('#inbT')).includes('Er is een set met je gedeeld'), 'legacy: #ak2 hash still imports');

  // Delete propagates.
  await A.pull(); await sleep(800);
  const before = (await A.sheets()).length;
  await A.click('#delset'); await A.click('#confY'); await sleep(1200);
  check((await A.sheets()).length === before - 1, 'delete: removed on server');
  await B.pull(); await sleep(800);
  const band = l => l.filter(n => !n.includes('alleen hier')).sort().join('|');
  check(band(await B.setNames()) === band(await A.setNames()), 'delete: B follows', { a: await A.setNames(), b: await B.setNames() });

  // Device link: log a second device in as Anna, no new member.
  await A.ev(`document.querySelector('[data-b=dev]').click()`); await sleep(600);
  const dev = (await A.text('#bandMsg')).match(/https?:\/\/\S+\/i\/[\w-]+/)?.[0];
  check(!!dev, 'device link: shown to Anna', await A.text('#bandMsg'));
  const D = await page();
  await D.go(dev.replace(BASE, ''));
  check((await D.text('#inbT')).includes('als Anna'), 'device link: offers login as Anna');
  check(await D.ev(`return document.getElementById('inbName').hidden`), 'device link: no name asked');
  await D.click('#inbY');
  check(await D.until(`return document.getElementById('bandInfo').textContent.includes('Testband')`), 'device link: second device logged in');
  check(!(await D.text('#memList')).includes('Anna') || (await D.ev(`return document.getElementById('meName').value`)) === 'Anna', 'device link: same member, not a new one');

  // Logout drops band sets from the device.
  await A.ev(`document.querySelector('[data-b=out]').click()`); await sleep(1200);
  check((await A.text('#bandInfo')).includes('niet aangemeld'), 'logout: back to logged out');
  check(!(await A.setNames()).some(n => n.startsWith('Versie')), 'logout: band sets removed from device', await A.setNames());
  check(await A.ev(`return (await fetch('/api/me')).status`) === 401, 'logout: session gone');

  // Bas removes Anna (two clicks): her other device is logged out too.
  await B.pull(); await sleep(500);
  await B.ev(`[...document.querySelectorAll('#memList [data-rm]')][0].click()`); await sleep(100);
  await B.ev(`[...document.querySelectorAll('#memList [data-rm]')][0].click()`); await sleep(800);
  check(await D.ev(`return (await fetch('/api/me')).status`) === 401, 'remove member: their devices are logged out');
  finish();
} catch (e) {
  finish(e);
}
