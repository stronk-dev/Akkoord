// W47: the leader's words (W41) in Ik, Beheer and the public pages. The
// block and contact group is Contact en blokkeren, /afspraken is Beloftes
// (Wat deze server belooft), Beheer's reports are Gemeld and the separated
// parts Partijen, and the landing names them the same way. 390 and 1440,
// light and dark.
// usage: node test/e2e/ikwoorden.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sizes = [[390, 844], [1440, 900]];
const shoot = async (p, name, focus) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const dark of [false, true]) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await sleep(250);
    if (focus) await p.ev(`document.querySelector(${JSON.stringify(focus)})?.scrollIntoView({block:'start'})`);
    await sleep(150);
    await p.shot(`${SHOTS}/ikwoorden-${name}-${dark ? 'dark' : 'light'}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
};
const text = sel => `return document.querySelector(${JSON.stringify(sel)})?.textContent.replace(/\\s+/g,' ').trim()`;

try {
  const P = await newPage(BASE), A = await newPage(BASE);
  for (const [w, h] of sizes) {
    await P.size(w, h);
    // The landing: its promise section and footer say Beloftes, the parts Partijen.
    await P.go('/');
    const foot = await P.until(`const a=[...document.querySelectorAll('a[href="/afspraken"]')].map(a=>a.textContent.trim());return a.length&&a`, 8000);
    check(foot && foot.includes('Beloftes'), `${w}: the landing links /afspraken as Beloftes`, foot);
    check(await P.until(text('#lnd-afspraken-h')) === 'Wat deze server belooft', `${w}: the landing's promise heading`);
    check(await P.ev(`return !/Huisregels van de server/.test(document.body.textContent)`), `${w}: no "Huisregels van de server" on the landing`);
    await shoot(P, `landing-${w}`, '#lnd-afspraken-h');
    // /afspraken: the tab and its heading.
    await P.go('/afspraken');
    check(await P.until(`const a=document.querySelector('#ovTabs a[data-tab=afspraken]');return a&&a.classList.contains('on')&&a.textContent.trim()`) === 'Beloftes', `${w}: /afspraken's tab is Beloftes`);
    check(await P.until(text('#ovPromises h2')) === 'Wat deze server belooft', `${w}: /afspraken is headed Wat deze server belooft`);
    await shoot(P, `beloftes-${w}`);
  }

  await A.join(INV, 'Anna');
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', id);
  for (const [w, h] of sizes) {
    await A.size(w, h);
    // Ik → Instellingen: blocks and contact requests sit under Contact en blokkeren.
    await A.go('/ik/privacy');
    const g = await A.until(`const g=document.querySelector('#ikGroups .sgroup[data-group=privacy]');return g&&g.querySelector('h2,h3,summary')?.textContent.replace(/\\s+/g,' ').trim()`, 8000);
    check(/Contact en blokkeren/.test(g || ''), `${w}: Ik's group is Contact en blokkeren`, g);
    check(await A.ev(`return !/Ik → Privacy|Instellingen → Privacy/.test(document.body.textContent)`), `${w}: no path says Privacy for the group`);
    await shoot(A, `ik-${w}`, '#ikGroups .sgroup[data-group=privacy]');
    // Beheer → Moderatie: the reports view is Gemeld.
    await A.go('/beheer?tab=moderatie');
    const subs = await A.until(`const n=document.querySelector('.admsubs');return n&&[...n.querySelectorAll('a')].map(a=>a.textContent.trim())`, 8000);
    check(subs && subs[0] === 'Gemeld', `${w}: Beheer → Moderatie starts with Gemeld`, subs);
    const head = await A.until(`return document.querySelector('.admfilters h3')?.firstChild?.textContent.trim()`, 8000);
    check(head === 'Gemeld', `${w}: the reports list is headed Gemeld, not the bell's Meldingen`, head);
    await shoot(A, `gemeld-${w}`);
    // Beheer → Inrichten: the separated parts are Partijen.
    await A.go('/beheer?tab=inrichten&view=partijen');
    const isubs = await A.until(`const n=document.querySelector('.admsubs');return n&&[...n.querySelectorAll('a')].map(a=>a.textContent.trim())`, 8000);
    check(isubs && isubs.includes('Partijen') && !isubs.includes('Sporen'), `${w}: Beheer → Inrichten lists Partijen`, isubs);
    check(await A.until(`const b=document.getElementById('admBody')||document.querySelector('main');return b&&b.textContent.length>40&&!/\\bSporen\\b/.test(b.textContent)`, 8000), `${w}: the Partijen view never says Sporen`);
    await shoot(A, `partijen-${w}`);
  }
  finish();
} catch (e) { finish(e) }
