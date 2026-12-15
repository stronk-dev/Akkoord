// Browser test of joining a band, collecties sync, share links, devices, members.
// usage: node test/e2e/band.mjs <baseURL> <invite1>   (see test/e2e/run.sh)
// CHROME=/path/to/chromium overrides the browser.
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1] = process.argv.slice(2);
const page = () => newPage(BASE);
const selectSet = (p, re) => p.ev(`const o=[...document.querySelectorAll('#gSets option')].find(o=>${re}.test(o.textContent)&&!o.textContent.includes('alleen hier'));const s=document.getElementById('gSets');s.value=o.value;s.dispatchEvent(new Event('change'))`);

try {
  const A = await page(), B = await page(), C = await page();

  await A.go('/band');
  check(await A.until(`return document.getElementById('bBand').textContent.includes('Niet aangemeld')`), 'logged out: band view says not in a band');
  await A.go('/grepen');
  check((await A.setNames()).length === 1, 'logged out: sample collectie present');

  await A.go(INV1.replace(BASE, ''));
  check(!(await A.ev(`return document.getElementById('inbox').hidden`)), 'invite: banner shown');
  check((await A.text('#inbT')).includes('Testband'), 'invite: names the band');
  await A.type('#inbName', 'Anna'); await A.ev(`document.querySelector('#inbA .pri').click()`);
  check(await A.until(`return document.getElementById('who').textContent.includes('Testband')`), 'joined: shell shows band');
  check(await A.ev(`return location.pathname`) === '/liedjes', 'joined: lands on Liedjes');
  await A.go('/grepen');
  check((await A.setNames())[0].includes('alleen hier'), 'joined: pre-existing collectie is device-only', await A.setNames());
  check((await A.sheets()).length === 0, 'joined: nothing uploaded without asking');

  await A.click('[data-gtab=coll]'); await A.click('#gUp');
  let sh = await A.until(`const s=await (await fetch('/api/sheets')).json();return s.length===1&&s`);
  check(sh && sh[0].chords.length === 4, 'upload: collectie shared with band', sh);
  // Add a grip from the library via the inspector.
  await A.click('[data-gtab=lib]');
  await A.click('#gGrid .gb'); await sleep(200);
  check(!(await A.ev(`return document.getElementById('insp').hidden`)), 'library: tapping a grip opens the inspector');
  await A.click('#inspB [data-a=addcoll]');
  sh = await A.until(`const s=await (await fetch('/api/sheets')).json();return s[0].chords.length===5&&s`);
  check(sh && sh[0].rev === 2, 'edit: added chord synced', sh && sh.map(s => [s.rev, s.chords.length]));

  // Instrument per device: ukulele shows 4-string grips, and its picks say so.
  await A.go('/band'); await A.click('[data-set=instrument][data-v=ukulele]');
  await A.go('/grepen'); await A.click('[data-gtab=lib]');
  check(await A.until(`return document.querySelector('#gGrid .gb svg')?.getAttribute('viewBox')?.startsWith('0 0 108 ')`), 'ukulele: library shows 4-string diagrams',
    await A.ev(`return document.querySelector('#gGrid .gb svg')?.getAttribute('viewBox')`));
  await A.click('#gGrid .gb'); await sleep(200);
  await A.click('#inspB [data-a=addcoll]');
  sh = await A.until(`const s=await (await fetch('/api/sheets')).json();return s[0].chords.length===6&&s`);
  check(sh && sh[0].chords[5].i === 'ukulele' && sh[0].chords[5].f.length === 4, 'ukulele: grip stored with its instrument', sh && sh[0].chords[5]);
  await A.ev(`document.getElementById('inspX').click()`);
  await A.go('/band'); await A.click('[data-set=instrument][data-v=guitar]');
  await A.go('/grepen'); await A.click('[data-gtab=coll]');
  check(await A.until(`return [...document.querySelectorAll('#gCards .inst')].map(e=>e.textContent).join()==='Ukelele'`), 'guitar: the ukulele grip in a collectie is labelled');
  check(await A.ev(`return document.querySelector('#gGrid .gb svg')?.getAttribute('viewBox')?.startsWith('0 0 148 ')`), 'guitar: library back to 6 strings');

  await A.go('/band');
  await A.click('[data-b=inv]');
  const invite = await A.until(`return document.querySelector('#bMsg .plate')?.textContent`);
  check(/^testband\/[a-z]+-\d\d-[a-z]+-\d\d$/.test(invite), 'invite: readable band code');
  await B.size(375, 750);
  await B.go('/band');
  await B.type('#linkCode', invite.replace(/[\/-]/g, ' '));
  await B.click('#codeForm button');
  check(await B.until(`return !document.querySelector('#inbName').hidden`), 'invite: spoken code accepted');
  await B.type('#inbName', 'Bas'); await B.click('#inbA .pri');
  const pin = await B.until(`return document.querySelector('#inbT .plate')?.textContent`);
  check(/^\d{4}$/.test(pin) && await B.ev(`return (await fetch('/api/me')).status === 401`), 'approval: waiting without a session');
  await B.go('/band');
  check(await B.until(`return document.querySelector('#inbT .plate')?.textContent===${JSON.stringify(pin)}`), 'approval: survives reload');
  await A.send('Page.bringToFront');
  await A.pull();
  check(await A.until(`return document.querySelector('#requests .plate')?.textContent===${JSON.stringify(pin)}`), 'approval: numbers match', await A.ev(`return [location.pathname, document.getElementById('requests')?.outerHTML.slice(0,300), (await (await fetch('/api/requests')).text()).slice(0,300), document.querySelector('.view.active')?.id]`));
  await A.click('[data-allow]');
  await B.send('Page.bringToFront');
  check(await B.until(`return document.getElementById('who').textContent.includes('Bas')`, 9000), 'approval: applicant joins');
  await B.size(1280, 900);
  await A.send('Page.bringToFront');
  await A.until(`return !!document.querySelector('[data-revoke]')`);
  await A.click('[data-revoke]'); await A.click('[data-revoke]');
  check(await A.until(`return (await fetch('/api/invites/'+${JSON.stringify(invite)})).status===404`), 'invite revoked');
  await B.go('/grepen');
  check(await B.until(`return [...document.querySelectorAll('#gSets option')].some(o=>o.textContent.startsWith('ii–V–I in C')&&!o.textContent.includes('alleen'))`), 'member B: pulled band collectie', await B.setNames());
  await B.go('/band');
  check(await B.until(`return document.querySelector('.members').textContent.includes('Anna')`), 'member B: sees Anna in member list');

  // B renames, A pulls.
  await B.go('/grepen'); await B.click('[data-gtab=coll]');
  await selectSet(B, /^ii/); await B.type('#gName', 'Door Bas'); await sleep(1200);
  await A.click('[data-gtab=coll]'); await A.pull();
  check(await A.until(`return [...document.querySelectorAll('#gSets option')].some(o=>o.textContent==='Door Bas')`), 'pull: A sees B\'s rename', await A.setNames());

  // Concurrent edits -> one conflict copy, visible to both.
  await selectSet(A, /^Door Bas$/);
  await A.type('#gName', 'Versie A'); await B.type('#gName', 'Versie B'); await sleep(1500);
  const both = `return [...document.querySelectorAll('#gSets option')].some(o=>o.textContent.includes('(mijn versie)'))`;
  for (let i = 0; i < 20 && !((await A.ev(both)) && (await B.ev(both))); i++) { await A.pull(); await B.pull(); await sleep(400) }
  const an = await A.setNames(), bn = await B.setNames();
  const copies = [...an, ...bn].filter(n => n.includes('(mijn versie)'));
  check(new Set(copies).size === 1 && an.some(n => n.includes('(mijn versie)')) && bn.some(n => n.includes('(mijn versie)')), 'conflict: one "(mijn versie)" copy, visible to both', { an, bn });
  check((await A.sheets()).length === 2, 'conflict: copy also became a band collectie');

  // Short share link, opened anonymously.
  await selectSet(A, /^Versie [AB]$/);
  await A.click('#gShare'); await A.click('#inspB [data-a=link]');
  const link = await A.until(`return document.querySelector('#inspB .code').value`);
  check(/\/s\/[a-z]+-\d\d-[a-z]+-\d\d-[a-z]+$/.test(link), 'share: short /s/ link', link);
  await C.go(link.replace(BASE, ''));
  check((await C.text('#inbT')).includes('collectie met je gedeeld'), 'share: anonymous visitor offered the collectie');
  await C.ev(`document.querySelector('#inbA .pri').click()`); await sleep(400);
  check(await C.ev(`return location.pathname`) === '/grepen' && (await C.setNames()).some(n => /^Versie [AB]$/.test(n)), 'share: imported for anonymous visitor', await C.setNames());
  check(await C.ev(`return (await fetch('/api/sheets')).status`) === 401, 'share: anonymous has no API access');

  // Legacy code links still import.
  await A.click('#gShare'); await A.click('#inspB [data-a=code]');
  const code = await A.until(`return document.querySelector('#inspB .code').value`);
  check(/^ak2z?-/.test(code), 'legacy: code is ak2 format', code.slice(0, 10));
  await C.go('/#' + code);
  check(await C.until(`return !document.getElementById('inbox').hidden&&document.getElementById('inbT').textContent.includes('collectie met je gedeeld')`), 'legacy: #ak2 hash still imports', await C.ev(`return [location.href, document.getElementById('inbT').textContent]`));

  // Delete propagates.
  await A.ev(`document.getElementById('inspX').click()`);
  const before = (await A.sheets()).length;
  await A.click('#gDel'); await A.click('#gDel');
  check(await A.until(`return (await (await fetch('/api/sheets')).json()).length===${before - 1}`), 'delete: removed on server');
  await B.pull();
  const band = l => l.filter(n => !n.includes('alleen hier')).sort().join('|');
  for (let i = 0; i < 10 && band(await B.setNames()) !== band(await A.setNames()); i++) { await B.pull(); await sleep(300) }
  check(band(await B.setNames()) === band(await A.setNames()), 'delete: B follows', { a: await A.setNames(), b: await B.setNames() });

  // Device link: second device logs in as Anna, no new member.
  await A.go('/band'); await A.until(`return document.querySelector('[data-b=dev]')`);
  await A.click('[data-b=dev]');
  const dev = await A.until(`return document.querySelector('#bMsg a')?.pathname`);
  check(/^\/d\/[a-z]+-\d\d-[a-z]+$/.test(dev), 'device link: readable code');
  const D = await page();
  await D.go(dev);
  check((await D.text('#inbT')).includes('koppelen'), 'device link: offers pairing');
  check(await D.ev(`return document.getElementById('inbName').hidden`), 'device link: no name asked');
  await D.click('#inbA .pri');
  const devicePin = await D.until(`return document.querySelector('#inbT .plate')?.textContent`);
  await A.send('Page.bringToFront'); await A.pull();
  check(await A.until(`return document.querySelector('#requests .plate')?.textContent===${JSON.stringify(devicePin)}`), 'pairing: owner sees matching number');
  await A.click('[data-allow]');
  await D.send('Page.bringToFront');
  const dme = await D.until(`const r=await fetch('/api/me');return r.ok&&(await r.json())`);
  check(dme && dme.name === 'Anna', 'device link: second device is Anna');
  check((await A.ev(`return (await (await fetch('/api/members')).json()).length`)) === 2, 'device link: no new member');

  // Logout drops band collecties from the device.
  await A.click('[data-b=out]');
  check(await A.until(`return document.getElementById('bBand').textContent.includes('Niet aangemeld')`), 'logout: back to logged out');
  await A.go('/grepen');
  check(!(await A.setNames()).some(n => n.startsWith('Versie')), 'logout: band collecties removed from device', await A.setNames());
  check(await A.ev(`return (await fetch('/api/me')).status`) === 401, 'logout: session gone');

  // Bas removes Anna (two clicks): her other device is logged out too.
  await B.go('/band'); await B.until(`return document.querySelector('[data-rm]')`);
  await B.click('[data-rm]'); await B.click('[data-rm]');
  check(await D.until(`return (await fetch('/api/me')).status===401`), 'remove member: their devices are logged out');
  finish();
} catch (e) {
  finish(e);
}
