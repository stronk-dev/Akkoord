// Browser test of Ik → Instellingen with structure (U40a, UX §4ad): Bram is
// lid of De Wolven and of Koperkapel. Instellingen is one page of ten groups
// with a jump list and a filter; every setting is one row (label, value,
// Wijzigen). Privacy and Account are groups, their old URLs open them. The
// bell ends with "Meldingen instellen"; Meldingen holds one reminders switch
// per band. Ingrijpend lists a leave row per band (another band's switches
// there first) and Account verwijderen last. On a phone each group is a page
// of its own.
// usage: node test/e2e/ik.mjs <baseURL> <newWolven> <newKoperkapel> <directKoperkapel> <db>   (see runner.mjs)
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, DIRECT_K] = process.argv.slice(2);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const shot = async (p, name) => { if (SHOTS) { await sleep(200); await p.shot(`${SHOTS}/ik-${name}.png`) } };
const shown = sel => `return [...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.offsetWidth>0)`;
const typeFilter = v => `const f=document.getElementById('ikFilter');f.value=${JSON.stringify(v)};f.dispatchEvent(new Event('input',{bubbles:true}))`;
const fits = p => p.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&document.getElementById('vIk').scrollWidth<=document.getElementById('vIk').clientWidth+1`);

try {
  const K = await newPage(BASE), A = await newPage(BASE);
  await K.join(NEW_K, 'Karel');
  await A.join(NEW_W, 'Bram');
  await A.go(DIRECT_K.replace(BASE, ''));
  await A.until(`return document.getElementById('inbT')?.textContent.includes('Meedoen als')`);
  await A.age16(); await A.click('#inbA .pri');
  check(await A.until(`return location.pathname.startsWith('/b/koperkapel/')`), 'setup: Bram is in Koperkapel too');

  // ---------- one page, ten groups ----------
  await A.size(1440, 900);
  await A.go('/b/de-wolven/ik/instellingen');
  check(await A.until(`return document.querySelectorAll('#ikJump a').length===10`), 'Instellingen: a jump list of ten groups');
  const tabs = await A.ev(`return [...document.querySelectorAll('#ikTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab).join(',')`);
  check(tabs === 'profiel,agenda,wiebetaaldwat,muzikantkaart,instellingen', 'Ik: five tabs, no Privacy or Account tab', tabs);
  const groups = await A.ev(`return [...document.querySelectorAll('#ikJump a')].map(a=>a.querySelector('.jt').textContent).join(' | ')`);
  check(groups === 'Jij in De Wolven | Weergave en muziek | Luisteren en diensten | Meldingen | Privacy | Account | Apparaten | Dit apparaat | Je gegevens en hulp | Ingrijpend', 'the groups in the designed order', groups);
  check(await A.ev(`const r=document.querySelector('[data-row="f-theme"]');return r.querySelector('.srlab').textContent==='Thema'&&r.querySelector('.srv').textContent.length>0&&r.querySelector('[data-unfold]').textContent==='Wijzigen'&&r.querySelector('.sred').hidden`), 'a row: label, value in words, Wijzigen; the editor folded');
  await A.click('[data-unfold="f-theme"]');
  check(await A.until(`return !document.querySelector('[data-row="f-theme"] .sred').hidden&&!!document.querySelector('[data-set=theme][data-v=dark]').offsetWidth`), 'Wijzigen unfolds the control under the row');
  await A.click('[data-set=theme][data-v=dark]');
  check(await A.until(`const r=document.querySelector('[data-row="f-theme"]');return r.querySelector('.srv').textContent==='Donker'&&!r.querySelector('.sred').hidden`), 'a change shows in the value; the row stays open');
  check(await A.ev(`const p=document.querySelector('#ikJij .small');return p?.textContent.includes('In Koperkapel heb je een eigen naam, foto en rollen')&&!!p.querySelector('a[href="/b/koperkapel/ik/instellingen#jij"]')`), 'Jij in De Wolven: points to the own profile in Koperkapel');
  check(await A.ev(`return document.querySelector('[data-group=jij]').getBoundingClientRect().top<document.querySelector('[data-group=weergave]').getBoundingClientRect().top`), 'Jij in De Wolven comes first');
  check(await fits(A), '1440: no sideways scroll');
  await shot(A, 'instellingen-1440');

  // ---------- the filter ----------
  await A.ev(typeFilter('wachtwoord'));
  check(await A.until(`const v=[...document.querySelectorAll('#ikGroups .srow')].filter(r=>r.offsetWidth>0).map(r=>r.dataset.row);return v.includes('signin')&&!v.includes('f-theme')&&v`), 'filter "wachtwoord": Inloggen zonder dit apparaat, not Thema');
  check(await A.ev(`return [...document.querySelectorAll('#ikGroups .sgroup')].filter(g=>g.offsetWidth>0).map(g=>g.dataset.group).join()==='account'`), 'filter: only the matching group, its heading kept');
  await shot(A, 'filter-1440');
  await A.ev(typeFilter('zzqx'));
  check(await A.until(`const n=document.getElementById('ikNoHit');return n.offsetWidth>0&&n.textContent.includes('Geen instelling gevonden')&&n.textContent.includes('Zoek in heel Akkoord')`), 'filter, nothing found: one line and Zoek in heel Akkoord');
  await A.ev(`document.getElementById('ikFilter').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.until(`return document.getElementById('ikFilter').value===''&&document.getElementById('ikNoHit').hidden&&document.querySelector('[data-row="f-theme"]').offsetWidth>0`), 'Esc clears the filter');

  // ---------- the jump list ----------
  await A.click('#ikJump a[data-jump=meldingen]');
  check(await A.until(`return location.hash==='#meldingen'&&location.pathname==='/b/de-wolven/ik/instellingen'&&document.querySelector('#ikJump a.on')?.dataset.jump==='meldingen'`), 'jump: sets /ik/instellingen#meldingen and lights the group');
  check(await A.until(`const r=document.querySelector('[data-group=meldingen]').getBoundingClientRect();return r.top>=-2&&r.top<200`), 'jump: Meldingen scrolled into view');

  // ---------- Meldingen: reminders per band ----------
  check(await A.until(`return /De Wolven aan · Koperkapel aan/.test(document.querySelector('[data-row=reminders] .srv')?.textContent||'')`), 'Herinneringen: one value per band, both on', await A.ev(`return document.querySelector('[data-row=reminders]')?.textContent`));
  check(await A.ev(`return [...document.querySelectorAll('#ikReminders [data-remind-band]')].map(i=>i.dataset.remindBand).join()==='de-wolven,koperkapel'`), 'the tab\'s band first');
  await A.click('[data-unfold=reminders]');
  await A.click('#ikReminders [data-remind-band=koperkapel]');
  check(await A.until(`return (await (await fetch('/api/b/koperkapel/reminders')).json()).enabled===false`), 'Koperkapel off from De Wolven, no band switch');
  check(await A.until(`return /De Wolven aan · Koperkapel uit/.test(document.querySelector('[data-row=reminders] .srv').textContent)&&location.pathname.startsWith('/b/de-wolven/')`), 'the value follows; still in De Wolven');
  check((await call(A, 'GET', '/api/b/de-wolven/reminders')).j?.enabled === true, 'De Wolven stays on');
  check(await A.ev(`return !!document.querySelector('[data-group=meldingen] #pvPush')&&!document.querySelector('#ikPrivacy #pvPush')&&!!document.querySelector('[data-group=meldingen] [data-field=moments]')`), 'Meldingen holds the push devices and the tips; Privacy not');
  await shot(A, 'meldingen-1440');

  // ---------- the bell: Meldingen instellen ----------
  await A.go('/b/de-wolven/liedjes');
  await A.click('#noticeBtn');
  check(await A.until(`return document.getElementById('ntSettings')?.getAttribute('href')==='/ik/instellingen#meldingen'`), 'bell: Meldingen instellen at its foot');
  await A.click('#ntSettings');
  check(await A.until(`return location.pathname.endsWith('/ik/instellingen')&&location.hash==='#meldingen'&&!document.getElementById('ikSettings').hidden&&document.getElementById('insp').hidden`), 'bell → Ik → Instellingen → Meldingen');

  // ---------- old URLs open their groups ----------
  await A.go('/b/de-wolven/ik/privacy');
  check(await A.until(`return !!document.getElementById('pvOpen')&&document.querySelector('#ikTabs a.on')?.dataset.tab==='instellingen'&&document.querySelector('#ikJump a.on')?.dataset.jump==='privacy'`), '/ik/privacy: Instellingen at Privacy');
  await A.go('/b/de-wolven/ik/account');
  check(await A.until(`return !!document.querySelector('#ikAccount #personal')&&document.querySelector('#ikJump a.on')?.dataset.jump==='account'`), '/ik/account: Instellingen at Account');
  check(await A.until(`return /Nog niet gemaakt/.test(document.getElementById('phraseVal')?.textContent||'')`), 'Herstelcode row: Nog niet gemaakt');
  check(await A.ev(`return !document.querySelector('[data-adm=go]')&&![...document.querySelectorAll('#ikSettings button')].some(b=>b.textContent.includes('Naar Beheer'))`), 'no Naar Beheer in Account');

  // ---------- Ingrijpend ----------
  const danger = await A.ev(`return [...document.querySelectorAll('#ikDanger .srow')].map(r=>r.querySelector('.srlab').textContent).join(' | ')`);
  check(danger === 'Uit De Wolven vertrekken… | Uit Koperkapel vertrekken… | Account verwijderen…', 'Ingrijpend: a leave row per band, Account verwijderen last', danger);
  check(await A.ev(`return document.querySelector('[data-group=ingrijpend] .sgi').textContent.startsWith('Dingen die je niet zomaar terugdraait')&&document.querySelector('[data-row=delete] .srv').textContent.includes('niet over één band')`), 'Ingrijpend: its intro and "niet over één band"');
  check(await A.ev(`return document.querySelector('[data-row=leave-koperkapel] .srv').textContent.includes('Akkoord gaat eerst naar Koperkapel')`), 'another band\'s row says it switches first');
  await A.ev(`document.querySelector('#ikJump a[data-jump=ingrijpend]').click()`);
  await shot(A, 'ingrijpend-1440');
  await A.click('[data-leave=koperkapel]');
  check(await A.until(`return location.pathname==='/b/koperkapel/ik/instellingen'&&location.hash==='#ingrijpend'&&!location.search.includes('vertrek')`, 10000), 'leave Koperkapel: switches to Koperkapel, at Ingrijpend');
  check(await A.until(`return !!document.getElementById('depPanel')&&document.getElementById('inspT')?.textContent==='Ik vertrek'`, 8000), 'leave Koperkapel: the Overdracht opens, as from Leden');
  await A.ev(`document.getElementById('inspX').click()`);

  // ---------- a phone: each group a page of its own ----------
  await A.size(390, 844);
  await A.go('/b/de-wolven/ik/instellingen');
  check(await A.until(`return document.querySelectorAll('#ikJump a').length===10&&document.getElementById('ikJump').offsetWidth>0&&document.querySelector('#ikGroups .sgroup')?.offsetWidth===0`), '390: the list of groups');
  check(await A.ev(`const a=document.querySelector('#ikJump a[data-jump=jij]');return a.getBoundingClientRect().height>=44&&a.querySelector('.js').textContent.startsWith('Bram')`), '390: a group with its summary, at least 44 px');
  check(await fits(A), '390: no sideways scroll');
  await shot(A, 'groups-390');
  await A.click('#ikJump a[data-jump=meldingen]');
  check(await A.until(`return location.hash==='#meldingen'&&document.querySelector('[data-group=meldingen]').offsetWidth>0&&document.querySelector('[data-group=weergave]').offsetWidth===0&&document.getElementById('ikJump').offsetWidth===0`), '390: Meldingen opens as its own page');
  check(await A.ev(`return document.querySelector('[data-group=meldingen] .sgback').offsetWidth>0`), '390: with a way back to the list');
  check(await fits(A), '390: Meldingen fits');
  await shot(A, 'meldingen-390');
  await A.click('[data-group=meldingen] .sgback');
  check(await A.until(`return document.getElementById('ikJump').offsetWidth>0&&!location.hash`), '390: back to the list of groups');
  await A.ev(typeFilter('thema'));
  check(await A.until(`const r=document.querySelector('[data-row="f-theme"]');return r.offsetWidth>0&&r.closest('.sgroup').querySelector('.sgh').offsetWidth>0`), '390: the filter searches every group and names it');
  await shot(A, 'filter-390');
  await A.ev(typeFilter(''));
  await A.go('/b/de-wolven/ik/account');
  check(await A.until(`return document.getElementById('ikAccount').offsetWidth>0&&document.getElementById('ikJump').offsetWidth===0`), '390: /ik/account opens the Account group');
} catch (e) { check(false, 'script error: ' + (e?.stack || e)) }
finish();
