// Browser test of Ik → Instellingen with structure (U40a, UX §4ad, P0-30, S97 §4):
// Bram is lid of De Wolven and of Koperkapel. Instellingen has four tabs by
// where a setting acts (Overal, Per band, Dit apparaat, Account; the band
// leader's decision V2), each a few groups with a jump list beside them from a
// laptop up, and one filter over all of them; every setting is one row (label,
// value, Wijzigen). The avatar menu lists every Ik tab, the four settings tabs
// included. Privacy and Account are groups, their old URLs open their tab, and
// the old tab addresses (#muzikant, #ingrijpend) land where their settings went.
// The bell ends with "Meldingen instellen" (Overal → Meldingen); Per band holds
// one reminders and one quiet-chat switch per band and Vertrekken, a leave row
// per band (another band's switches there first); Account verwijderen sits in
// Account → Je gegevens; Dit apparaat holds this browser's notification switch
// and one row Anders op dit apparaat that filters to what applies only here.
// Every row says where it applies (M58): dit apparaat, je account, the band's
// name or per band, and a screen setting ticked "Alleen op dit apparaat" says
// so in its own row. On a phone a tab shows its groups whole, under
// the four tabs. Invalwerk gets a desk tab and an avatar row once Bram is an
// invaller (W27). Ik → Overzicht (U40c, /ik) is Bram as a person: his bands
// with his roles and an invaller's end date, the account state and one line
// to Vandaag, a row for gig tasks; Jij in {band} (/ik/profiel) holds the profile.
// usage: node test/e2e/ik.mjs <baseURL> <newWolven> <newKoperkapel> <directKoperkapel> <db>   (see runner.mjs)
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, DIRECT_K] = process.argv.slice(2);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const shot = async (p, name) => { if (SHOTS) { await sleep(200); await p.shot(`${SHOTS}/ik-${name}.png`) } };
const m54four = async (p, name, prep) => { // M54 visual review: 1440 and 390, light and dark
  if (!SHOTS) return;
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await p.size(w, h); await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    if (prep) await prep(); await sleep(400);
    await p.shot(`${SHOTS}/m54-${name}-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [] });
};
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

  // ---------- four tabs by scope ----------
  await A.size(1440, 900);
  await A.go('/b/de-wolven/ik/instellingen');
  const setTabs = `return [...document.querySelectorAll('#ikSetTabs a')].filter(a=>a.offsetWidth>0).map(a=>a.textContent.trim()).join(' | ')`;
  const onTab = `return document.querySelector('#ikSetTabs a.on')?.dataset.settab`;
  const inTab = `return [...document.querySelectorAll('#ikGroups .sgroup')].filter(g=>g.offsetWidth>0).map(g=>g.dataset.group).join()`;
  check(await A.until(`return document.querySelectorAll('#ikSetTabs a').length===4`), 'Instellingen: four tabs');
  check(await A.ev(setTabs) === 'Overal | Per band | Dit apparaat | Account', 'the tabs in the decided order (S97 V2)', await A.ev(setTabs));
  check(await A.ev(onTab) === 'overal' && await A.ev(inTab) === 'weergave,meldingen,muziek,luisteren', 'Overal first: Weergave, Meldingen, Grepen en akkoorden, Luisteren', await A.ev(inTab));
  check(await A.ev(`return [...document.querySelectorAll('#ikJump a')].filter(a=>a.offsetWidth>0).map(a=>a.dataset.jump).join()==='weergave,meldingen,muziek,luisteren'`), '1440: the jump list names the tab\'s groups');
  check(await A.ev(`return !document.querySelector('#ikGroups [data-group=meldingen] [data-row=notify],#ikGroups [data-group=meldingen] [data-row=talkmute],#ikGroups [data-group=meldingen] [data-row=reminders]')&&!!document.querySelector('#ikGroups [data-group=meldingen] #ntGrid')`), 'Overal → Meldingen: what reaches you where, on every device; no device switch or band rows in it');
  check(await A.ev(`const r=document.querySelector('[data-row="f-theme"]');return r.offsetWidth>0&&!r.querySelector('.sred').hidden&&document.querySelector('[data-row="f-theme"] [data-set=theme][data-v=dark]').offsetWidth>0`), 'Thema: its choice open at the top of Overal');
  await A.click('[data-set=theme][data-v=dark]');
  check(await A.until(`return document.querySelector('[data-row="f-theme"] .srv').textContent==='Donker'`), 'Thema: Donker in one tap');
  await A.click('[data-set=theme][data-v=auto]');
  // Persona audit 23 Dec (S50): one control per setting, one line about where settings live, the pen only with a pen.
  check(await A.ev(`return !document.querySelector('[data-row="f-theme"] [data-unfold]')&&!document.querySelector('[data-row="f-lefty"] [data-unfold]')`), 'Thema: the open choice is the one control, no Wijzigen beside it');
  check(await A.until(`const s=document.getElementById('ikSync');return s.offsetWidth>0&&/Bewaard in je account/.test(s.textContent)&&/dit apparaat/.test(s.textContent)`), 'Overal: one line says the settings follow the account, except rows marked dit apparaat', await A.ev(`return document.getElementById('ikSync').textContent`));
  check(await A.ev(`return document.querySelector('[data-row="f-bar3"] .srlab')?.textContent==='Oefenen of Scene in de telefoonbalk'`), 'the phone bar row names its choice', await A.ev(`return document.querySelector('[data-row="f-bar3"] .srlab')?.textContent`));
  check(await A.ev(`return !document.querySelector('[data-row="f-penDraw"]')&&!document.getElementById('penPlatform')&&!/pen/.test(document.querySelector('[data-group=weergave] .sgi')?.textContent??'')`), 'no pen used on this device: no Pen rows', await A.ev(`return document.querySelector('[data-group=weergave] .sgi')?.textContent`));
  await A.ev(`document.querySelector('#ikGroups').dispatchEvent(new PointerEvent('pointerdown',{pointerType:'pen',bubbles:true}))`);
  check(await A.until(`return !!document.querySelector('[data-row="f-penDraw"] [data-unfold]')&&!!document.getElementById('penPlatform')`), 'a pen touched this device: the Pen rows appear');
  check(await A.ev(`return document.querySelector('[data-row="f-lefty"] [data-set=lefty][data-v=true]')?.offsetWidth>0`), 'Overal: Linkshandig is one tap (grips follow you everywhere)');
  await shot(A, 's50-overal-1440');
  await A.click('#ikSetTabs a[data-settab=veilig]');
  check(await A.until(`return document.querySelector('#ikSetTabs a.on')?.dataset.settab==='veilig'&&!document.getElementById('ikSync').offsetWidth`), 'Account: no line about where display settings live');
  await A.click('#ikSetTabs a[data-settab=band]');
  check(await A.until(`return location.hash==='#band'&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='band'`), 'Per band: its own address, lit');
  check(await A.until(inTab.replace('return ', 'const v=(()=>{return ') + `})();return v==='jij,bandmeldingen,vertrekken'`), 'Per band: Jij in De Wolven, Meldingen per band, Vertrekken', await A.ev(inTab));
  check(await A.until(`return document.querySelector('#ikBandWide a')?.getAttribute('href')==='/band/instellingen'`), 'Per band: a lid finds Instellingen voor de hele band from Jij in De Wolven');
  await A.click('#ikSetTabs a[data-settab=veilig]');
  check(await A.until(inTab.replace('return ', 'const v=(()=>{return ') + `})();return v==='account,apparaten,privacy,gegevens'&&document.getElementById('aExport')?.offsetWidth>0&&document.querySelector('[data-group=gegevens] [data-row=delete]')?.offsetWidth>0`), 'Account: Account, Apparaten, Privacy, Je gegevens with Downloaden and Account verwijderen', await A.ev(inTab));
  await A.click('#ikSetTabs a[data-settab=apparaat]');
  check(await A.until(inTab.replace('return ', 'const v=(()=>{return ') + `})();return v==='hier,dit-apparaat'`), 'Dit apparaat: Meldingen op dit apparaat, App en offline (Anders op dit apparaat is no group any more, M58)', await A.ev(inTab));
  check(await A.ev(`return document.querySelector('[data-group=hier] [data-row=notify]')?.offsetWidth>0&&document.querySelector('[data-group=dit-apparaat] [data-row=own] .srv')?.textContent==='Alles op dit apparaat volgt je account.'`), 'Dit apparaat: this browser\'s own switch, and nothing set differently here yet');

  // ---------- M58: every setting says where it applies; one way to set it only here ----------
  const tag = row => `return document.querySelector('[data-row="${row}"] > .srhead .scopetag')?.textContent.trim()??''`;
  check(await A.ev(tag('notify')) === 'dit apparaat' && await A.ev(tag('widths')) === 'dit apparaat', 'Dit apparaat: its rows say dit apparaat', await A.ev(tag('notify')));
  check(await A.ev(`return !document.querySelector('[data-row=own] .scopetag')`), 'Anders op dit apparaat is a view, no setting: no tag');
  await A.click('#ikSetTabs a[data-settab=overal]');
  check(await A.until(`${tag('f-theme').replace('return ', 'const v=')};return v==='je account'`), 'Overal: Thema says je account', await A.ev(tag('f-theme')));
  check(await A.ev(tag('f-lefty')) === 'je account' && await A.ev(tag('f-bar3')) === 'je account' && await A.ev(tag('lang')) === 'je account', 'Overal: Hand, the phone bar and Taal say je account');
  check(await A.ev(`return !document.querySelector('[data-row=soorten] > .srhead .scopetag')&&/Dit apparaat/.test(document.querySelector('#ntGrid thead')?.textContent??'')`), 'Wat komt waar: its columns say where (Dit apparaat, E-mail), the row no tag of its own');
  check(await A.ev(`return !document.querySelector('[data-row=blad] .scopetag')&&/Dit scherm geldt alleen op dit apparaat/.test(document.querySelector('[data-row=blad] .srhint')?.textContent??'')`), 'Blad: the one row that opens Opmaak says where each of its tabs applies');
  await A.click('[data-devonly=theme]');
  check(await A.until(`${tag('f-theme').replace('return ', 'const v=')};return v==='dit apparaat'&&document.querySelector('[data-row="f-theme"]').classList.contains('local')`), 'Alleen op dit apparaat: the row\'s tag turns to dit apparaat', await A.ev(tag('f-theme')));
  await A.click('#ikSetTabs a[data-settab=band]');
  check(await A.until(`${tag('jij-name').replace('return ', 'const v=')};return v==='De Wolven'`), 'Per band: Jij in De Wolven says De Wolven', await A.ev(tag('jij-name')));
  check(await A.until(`${tag('jij-iban').replace('return ', 'const v=')};return v==='je account'`), 'Per band: Rekeningnummer is one for all your bands and says je account', await A.ev(tag('jij-iban')));
  check(await A.until(`${tag('reminders').replace('return ', 'const v=')};return v==='per band'`) && await A.ev(tag('talkmute')) === 'per band', 'Per band: reminders and quiet chats say per band', await A.ev(tag('reminders')));
  check(await A.ev(`return !document.querySelector('[data-group=vertrekken] .scopetag')`), 'Vertrekken: leaving is an action, no tag');
  await A.click('#ikSetTabs a[data-settab=veilig]');
  check(await A.until(`return document.querySelector('[data-row=pvOpen] > .srhead .scopetag')?.textContent.trim()==='je account'`) && await A.ev(tag('out')) === 'dit apparaat' && await A.ev(tag('signin')) === '' && await A.ev(`return !document.querySelector('[data-group=gegevens] .scopetag')`), 'Account: the privacy switches say je account, Uitloggen op dit apparaat dit apparaat; the tab\'s own rows and Je gegevens no tags', [await A.ev(tag('pvOpen')), await A.ev(tag('out')), await A.ev(tag('signin'))]);
  await A.click('#ikSetTabs a[data-settab=apparaat]');
  check(await A.until(`return document.querySelector('[data-row=own] .srv')?.textContent==='1 instelling anders'`), 'Anders op dit apparaat counts the one row', await A.ev(`return document.querySelector('[data-row=own] .srv')?.textContent`));
  await shot(A, 'm58-apparaat-1440');
  await A.click('[data-row=own] [data-ik=hereOnly]');
  const visRows = `return [...document.querySelectorAll('#ikGroups .srow')].filter(r=>r.offsetWidth>0&&!r.parentElement.closest('.srow')).map(r=>r.dataset.row)`;
  check(await A.until(`const v=(()=>{${visRows}})();return document.getElementById('ikFilter').value==='dit apparaat'&&v.includes('f-theme')&&v.includes('notify')&&v.includes('widths')&&!v.includes('f-lefty')&&!v.includes('f-stageLight')&&!v.includes('own')`), 'Bekijken: the filter shows every row that applies only here, the theme in its own place, no copy', await A.ev(visRows));
  await shot(A, 'm58-hereonly-1440');
  await A.ev(`document.getElementById('ikFilter').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.until(`return document.getElementById('ikFilter').value===''&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='apparaat'`), 'Esc: back in Dit apparaat');
  await A.click('#ikSetTabs a[data-settab=overal]');
  await A.until(`return document.querySelector('[data-devonly=theme]')?.offsetWidth>0`);
  await A.click('[data-devonly=theme]');
  check(await A.until(`${tag('f-theme').replace('return ', 'const v=')};return v==='je account'`), 'unticked: Thema follows the account again and says so', await A.ev(tag('f-theme')));
  await A.go('/b/de-wolven/ik/instellingen#anders');
  check(await A.until(`return document.querySelector('#ikSetTabs a.on')?.dataset.settab==='apparaat'&&document.querySelector('[data-group=dit-apparaat]')?.offsetWidth>0`), 'the old #anders lands at App en offline');
  check(!(await A.ev(`return document.querySelectorAll('#ikSetTabs a.tdanger').length`)), 'Ingrijpend is no tab any more');
  await A.go('/b/de-wolven/liedjes');
  await A.go('/b/de-wolven/ik/instellingen#gegevens');
  check(await A.until(`return document.querySelector('#ikSetTabs a.on')?.dataset.settab==='veilig'&&document.querySelector('#ikGroups [data-group=gegevens]').offsetWidth>0`), 'an old group address opens the tab that holds it');
  await A.go('/b/de-wolven/ik/instellingen#ingrijpend');
  check(await A.until(`return document.querySelector('#ikSetTabs a.on')?.dataset.settab==='band'&&document.querySelector('#ikGroups [data-group=vertrekken]').offsetWidth>0`), 'the old #ingrijpend lands at Per band → Vertrekken');
  await A.go('/b/de-wolven/ik/instellingen#muzikant');
  check(await A.until(`return document.querySelector('#ikSetTabs a.on')?.dataset.settab==='band'&&document.querySelector('#ikGroups [data-group=jij]').offsetWidth>0`), 'the old #muzikant lands at Per band → Jij in De Wolven');
  await A.go('/b/de-wolven/ik/instellingen#overal');
  await A.until(`return document.querySelector('#ikSetTabs a.on')?.dataset.settab==='overal'`);
  const tabs = await A.ev(`return [...document.querySelectorAll('#ikTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab).join(',')`);
  check(tabs === 'overzicht,agenda,wiebetaaldwat,muzikantkaart,uitnodigen,opnames,instellingen', 'Ik: seven tabs (Uitnodigen: SC08; Mijn opnames as on a phone, M69), Overzicht first, no Profiel, Privacy or Account tab', tabs);
  check(await A.ev(`const nav=document.getElementById('ikJump').getBoundingClientRect();
    const row=[...document.querySelectorAll('#ikSet .srhead')].find(e=>e.offsetWidth)?.getBoundingClientRect();
    return row && row.left>=nav.right && row.width>=800 && row.right<=innerWidth+1`),
    'settings leave room for both the jump list and the active label, value and edit action');
  const groups = await A.ev(`return [...document.querySelectorAll('#ikGroups .sgroup>.sgh>span')].map(a=>a.textContent).join(' | ')`);
  check(groups === 'Weergave | Meldingen instellen | Grepen en akkoorden | Spelers en diensten | Jij in De Wolven | Meldingen per band | Vertrekken | Meldingen op dit apparaat | App en offline | Account | Apparaten | Contact en blokkeren | Je gegevens en hulp', 'the groups in the designed order', groups);
  check(await A.ev(`const r=document.querySelector('[data-row="f-stageLight"]');return r.querySelector('.srlab').textContent==='Podiumlicht'&&r.querySelector('.srv').textContent.length>0&&r.querySelector('[data-unfold]').textContent==='Wijzigen'&&r.querySelector('.sred').hidden`), 'a row: label, value in words, Wijzigen; the editor folded');
  await A.click('[data-unfold="f-stageLight"]');
  check(await A.until(`return !document.querySelector('[data-row="f-stageLight"] .sred').hidden&&!!document.querySelector('[data-set=stageLight][data-v=amber]').offsetWidth`), 'Wijzigen unfolds the control under the row');
  await A.click('[data-set=stageLight][data-v=amber]');
  check(await A.until(`const r=document.querySelector('[data-row="f-stageLight"]');return r.querySelector('.srv').textContent==='Amber op zwart'&&!r.querySelector('.sred').hidden`), 'a change shows in the value; the row stays open');
  await A.click('[data-set=stageLight][data-v=auto]');
  await A.click('#ikSetTabs a[data-settab=band]');
  await A.until(`return document.getElementById('ikProfile')?.offsetWidth>0`);
  check(await A.ev(`const p=document.querySelector('#ikProfile > .small');return p?.textContent.includes('In Koperkapel heb je een eigen naam, foto en rollen')&&!!p.querySelector('a[href="/b/koperkapel/ik/instellingen#jij"]')`), 'Jij in De Wolven: points to the own profile in Koperkapel');
  check(await A.ev(`return document.querySelector('#ikGroups [data-group=jij]').getBoundingClientRect().top<document.querySelector('#ikGroups [data-group=bandmeldingen]').getBoundingClientRect().top`), 'Jij in De Wolven comes first in Per band');
  check(await fits(A), '1440: no sideways scroll');
  await shot(A, 'instellingen-1440');

  // ---------- the filter ----------
  await A.ev(typeFilter('wachtwoord'));
  check(await A.until(`const v=[...document.querySelectorAll('#ikGroups .srow')].filter(r=>r.offsetWidth>0).map(r=>r.dataset.row);return v.includes('signin')&&!v.includes('f-theme')&&v`), 'filter "wachtwoord": Inloggen zonder dit apparaat, not Thema');
  check(await A.ev(`return [...document.querySelectorAll('#ikGroups .sgroup')].filter(g=>g.offsetWidth>0).map(g=>g.dataset.group).join()==='account'`), 'filter: across the tabs, only the matching group, its heading kept');
  await shot(A, 'filter-1440');
  await A.ev(typeFilter('zzqx'));
  check(await A.until(`const n=document.getElementById('ikNoHit');return n.offsetWidth>0&&n.textContent.includes('Geen instelling gevonden')&&n.textContent.includes('Zoek in heel Akkoord')`), 'filter, nothing found: one line and Zoek in heel Akkoord');
  await A.ev(`document.getElementById('ikFilter').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.until(`return document.getElementById('ikFilter').value===''&&document.getElementById('ikNoHit').hidden&&document.querySelector('#ikGroups [data-group=jij]').offsetWidth>0&&!document.querySelector('[data-row="f-theme"]').offsetWidth`), 'Esc clears the filter, back in the same tab');
  await A.click('#ikSetTabs a[data-settab=overal]');

  // ---------- the jump list ----------
  await A.click('#ikJump a[data-jump=meldingen]');
  check(await A.until(`return location.hash==='#meldingen'&&location.pathname==='/b/de-wolven/ik/instellingen'&&document.querySelector('#ikJump a.on')?.dataset.jump==='meldingen'&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='overal'`), 'jump: sets /ik/instellingen#meldingen and lights the group, in Overal');
  check(await A.until(`const r=document.querySelector('[data-group=meldingen]').getBoundingClientRect();return r.top>=-2&&r.top<200`), 'jump: Meldingen scrolled into view');

  // ---------- Per band → Meldingen per band: reminders and quiet chats per band ----------
  await A.click('#ikSetTabs a[data-settab=band]');
  check(await A.until(`return /De Wolven aan · Koperkapel aan/.test(document.querySelector('[data-row=reminders] .srv')?.textContent||'')`), 'Herinneringen: one value per band, both on', await A.ev(`return document.querySelector('[data-row=reminders]')?.textContent`));
  check(await A.ev(`return [...document.querySelectorAll('#ikReminders [data-remind-band]')].map(i=>i.dataset.remindBand).join()==='de-wolven,koperkapel'`), 'the tab\'s band first');
  await A.click('[data-unfold=reminders]');
  await A.click('#ikReminders [data-remind-band=koperkapel]');
  check(await A.until(`return (await (await fetch('/api/b/koperkapel/reminders')).json()).enabled===false`), 'Koperkapel off from De Wolven, no band switch');
  check(await A.until(`return /De Wolven aan · Koperkapel uit/.test(document.querySelector('[data-row=reminders] .srv').textContent)&&location.pathname.startsWith('/b/de-wolven/')`), 'the value follows; still in De Wolven');
  check((await call(A, 'GET', '/api/b/de-wolven/reminders')).j?.enabled === true, 'De Wolven stays on');
  check(await A.ev(`return !!document.querySelector('[data-group=hier] #ntDevices')&&!document.querySelector('#pvPush')&&!!document.querySelector('[data-group=apparaten] #devices')&&!!document.querySelector('[data-group=meldingen] [data-field=moments]')`), 'Meldingen op dit apparaat links to the single device list; Overal → Meldingen keeps the tips');
  // Bandgesprekken stil, per band: Stil, and under it "Ook vermeldingen stil" (only with Stil).
  await A.click('[data-unfold=talkmute]');
  await A.until(`return !!document.querySelector('#ikTalkMute input[data-talkmute=koperkapel]:not([disabled])')`);
  check(await A.ev(`return document.querySelector('#ikTalkMute [data-talkquiet=koperkapel]').disabled&&/@naam/.test(document.querySelector('[data-row=talkmute] .sred').textContent)`), 'Bandgesprekken stil: Ook vermeldingen stil waits for Stil; the line says mentions still come through');
  await A.click('#ikTalkMute input[data-talkmute=koperkapel]');
  await A.until(`return !document.querySelector('#ikTalkMute [data-talkquiet=koperkapel]').disabled`);
  await A.click('#ikTalkMute input[data-talkquiet=koperkapel]');
  check(await A.until(`const j=await (await fetch('/api/b/koperkapel/talk/muted')).json();return j.muted&&j.quiet&&/Koperkapel helemaal stil/.test(document.querySelector('[data-row=talkmute] .srv').textContent)`), 'Koperkapel helemaal stil: stored and in the value');
  await A.click('#ikTalkMute input[data-talkmute=koperkapel]');
  check(await A.until(`const j=await (await fetch('/api/b/koperkapel/talk/muted')).json();return !j.muted&&!j.quiet&&document.querySelector('#ikTalkMute [data-talkquiet=koperkapel]').disabled`), 'Stil off takes Ook vermeldingen stil with it');
  await shot(A, 'meldingen-1440');

  // ---------- the bell: Meldingen instellen ----------
  await A.go('/b/de-wolven/liedjes');
  await A.click('#noticeBtn');
  check(await A.until(`const settings=document.getElementById('ntSettings');return settings?.textContent.trim()==='Meldingen instellen' && settings.getAttribute('href')==='/ik/instellingen#meldingen'`), 'bell: Meldingen instellen at its foot');
  await A.click('#ntSettings');
  check(await A.until(`return location.pathname.endsWith('/ik/instellingen')&&location.hash==='#meldingen'&&!document.getElementById('ikSettings').hidden&&document.getElementById('insp').hidden&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='overal'&&document.querySelector('#ikGroups [data-group=meldingen]').offsetWidth>0`), 'bell → Ik → Instellingen → Overal → Meldingen');

  // ---------- old URLs open their groups ----------
  await A.go('/b/de-wolven/ik/privacy');
  check(await A.until(`return !!document.getElementById('pvOpen')&&document.querySelector('#ikTabs a.on')?.dataset.tab==='instellingen'&&document.querySelector('#ikJump a.on')?.dataset.jump==='privacy'&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='veilig'`), '/ik/privacy: Account at Privacy');
  await A.go('/b/de-wolven/ik/account');
  check(await A.until(`return !!document.querySelector('#ikAccount #personal')&&document.querySelector('#ikJump a.on')?.dataset.jump==='account'&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='veilig'`), '/ik/account: Account at Account');
  check(await A.until(`return /Nog niet gemaakt/.test(document.getElementById('phraseVal')?.textContent||'')`), 'Herstelcode row: Nog niet gemaakt');
  check(await A.ev(`return !document.querySelector('[data-adm=go]')&&![...document.querySelectorAll('#ikSettings button')].some(b=>b.textContent.includes('Naar Beheer'))`), 'no Naar Beheer in Account');

  // ---------- Per band → Vertrekken; Account verwijderen under Account ----------
  const danger = await A.ev(`return [...document.querySelectorAll('#ikDanger .srow')].map(r=>r.querySelector('.srlab').textContent).join(' | ')`);
  check(danger === 'Uit De Wolven vertrekken… | Uit Koperkapel vertrekken…', 'Vertrekken: a leave row per band, nothing else', danger);
  check(await A.ev(`return document.querySelector('[data-group=vertrekken] .sgi').textContent.startsWith('Uit een band gaan')&&document.querySelector('[data-group=vertrekken]').classList.contains('sgdanger')&&document.querySelector('[data-group=gegevens] [data-row=delete] .srv').textContent.includes('niet over één band')`), 'Vertrekken: red, with its intro; Account verwijderen in Je gegevens says "niet over één band"');
  check(await A.ev(`return document.querySelector('[data-row=leave-koperkapel] .srv').textContent.includes('Akkoord gaat eerst naar Koperkapel')`), 'another band\'s row says it switches first');
  await A.click('#ikSetTabs a[data-settab=band]');
  await shot(A, 'vertrekken-1440');
  await A.click('[data-leave=koperkapel]');
  check(await A.until(`return location.pathname==='/b/koperkapel/ik/instellingen'&&location.hash==='#vertrekken'&&!location.search.includes('vertrek')`, 10000), 'leave Koperkapel: switches to Koperkapel, at Vertrekken');
  check(await A.until(`return !!document.getElementById('depPanel')&&document.getElementById('inspT')?.textContent==='Ik vertrek'`, 8000), 'leave Koperkapel: the Vertrek opens, as from Leden');
  await A.ev(`document.getElementById('inspX').click()`);

  // ---------- a phone: the four tabs, each tab's groups whole ----------
  await A.size(390, 844);
  await A.go('/b/de-wolven/ik/instellingen');
  check(await A.until(`const t=[...document.querySelectorAll('#ikSetTabs a')];return t.length===4&&t.every(a=>{const r=a.getBoundingClientRect();return a.offsetWidth>0&&r.height>=44&&r.left>=0&&r.right<=innerWidth})`), '390: the four tabs in view, each at least 44 px');
  check(await A.ev(inTab) === 'weergave,meldingen,muziek,luisteren' && await A.ev(`return !document.getElementById('ikJump').offsetWidth&&![...document.querySelectorAll('.sgback')].some(b=>b.offsetWidth)`), '390: Overal shows its groups whole, no list of groups, no group back', await A.ev(inTab));
  check(await A.ev(`return document.querySelector('[data-row="f-theme"] [data-set=theme][data-v=dark]').getBoundingClientRect().bottom<=innerHeight`), '390: the theme choice above the fold');
  check(await A.ev(`return document.getElementById('ikBack').offsetWidth>0`), '390: "‹ Ik" is the one way back');
  check(await fits(A), '390: no sideways scroll');
  await shot(A, 'overal-390');
  // Visual review (S50, W27): every tab at 390, 1024, 1100, 1280 and 1440, light and dark (a pen has touched this device above).
  if (SHOTS) {
    for (const [w, h] of [[390, 844], [1024, 768], [1100, 800], [1280, 800], [1440, 900]]) for (const theme of ['light', 'dark']) {
      await A.size(w, h);
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      for (const tb of ['overal', 'band', 'apparaat', 'veilig']) {
        await A.go('/b/de-wolven/ik/instellingen#' + tb);
        await A.until(`return document.querySelector('#ikSetTabs a.on')?.dataset.settab==='${tb}'`);
        await sleep(300);
        await shot(A, `w27-${tb}-${w}-${theme}`);
      }
      await A.go('/b/de-wolven/ik/instellingen#meldingen');
      await A.until(`return document.querySelector('#ikGroups [data-group=meldingen]')?.offsetWidth>0`);
      await sleep(400);
      await shot(A, `w27-meldingen-${w}-${theme}`);
    }
    await A.send('Emulation.setEmulatedMedia', { features: [] });
    await A.size(390, 844);
    await A.go('/b/de-wolven/ik/instellingen');
    await A.until(`return document.querySelector('[data-row="f-theme"]')?.offsetWidth>0`);
  }
  await A.click('#ikSetTabs a[data-settab=veilig]');
  check(await A.until(`return location.hash==='#veilig'&&document.getElementById('aExport')?.offsetWidth>0&&document.querySelector('#ikGroups [data-group=account]').offsetWidth>0`), '390: Account with Downloaden');
  check(await fits(A), '390: Account fits');
  await shot(A, 'veilig-390');
  await A.go('/b/de-wolven/ik/instellingen#meldingen');
  check(await A.until(`const r=document.querySelector('#ikGroups [data-group=meldingen]')?.getBoundingClientRect();return document.querySelector('#ikSetTabs a.on')?.dataset.settab==='overal'&&r&&r.top>=-2&&r.top<240`), '390: #meldingen opens Overal at Meldingen');
  check(await fits(A), '390: Meldingen fits');
  await shot(A, 'meldingen-390');
  await A.ev(typeFilter('thema'));
  check(await A.until(`const r=document.querySelector('[data-row="f-theme"]');return r.offsetWidth>0&&r.closest('.sgroup').querySelector('.sgh').offsetWidth>0`), '390: the filter searches every group and names it');
  await shot(A, 'filter-390');
  await A.ev(typeFilter(''));
  await A.go('/b/de-wolven/ik/account');
  check(await A.until(`return document.getElementById('ikAccount').offsetWidth>0&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='veilig'`), '390: /ik/account opens Account');

  // ---------- the avatar menu lists every Ik tab ----------
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await A.go('/b/de-wolven/liedjes');
    await A.click('#whoBtn');
    const rows = await A.until(`const m=document.querySelector('[role=menu]');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.querySelector('.mi-l').firstChild.textContent.trim())`);
    check(JSON.stringify(rows) === JSON.stringify(['Bram · 2 bands', 'Mijn agenda', 'Mijn geld', 'Muzikantkaart', 'Uitnodigen', 'Mijn opnames', 'Overal', 'Per band', 'Dit apparaat', 'Account', 'Hulp', 'Probleem melden', 'Wat is nieuw', 'Kladblok', 'Uitloggen']), `${w}: the avatar menu lists every Ik section (Mijn opnames as in the list and the tabs, M69), the four settings tabs under Instellingen, and Hulp (I20 F18)`, rows);
    check(await A.ev(`const h=document.querySelector('[role=menu] .ctxh');return h?.textContent==='Instellingen'&&h.nextElementSibling?.textContent.includes('Overal')`), `${w}: Instellingen heads its four tabs`);
    check(await A.ev(`const m=document.querySelector('[role=menu]').getBoundingClientRect();return m.top>=0&&m.bottom<=innerHeight`), `${w}: the menu fits the screen`);
    await shot(A, 'avatar-' + w);
    await A.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.querySelector('.mi-l').firstChild.textContent.trim()==='Account').click()`);
    check(await A.until(`return location.pathname==='/b/de-wolven/ik/instellingen'&&location.hash==='#veilig'&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='veilig'&&document.getElementById('aExport')?.offsetWidth>0`), `${w}: Account from the avatar, Downloaden in view`);
    await A.click('#whoBtn');
    await A.until(`return document.querySelectorAll('[role=menu] [role=menuitem]').length>0`);
    await A.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.trim()==='Mijn geld').click()`);
    check(await A.until(`return location.pathname==='/b/de-wolven/ik/geld'`), `${w}: Mijn geld (was Wie betaalde wat, I09; Mijn geld M58) in one tap from the avatar`);
  }
  await A.size(390, 844);

  // ---------- Ik → Overzicht: Bram as a person ----------
  // Karel makes Bram an invaller in Koperkapel until twelve days from now, then aanhang.
  const until = new Date(Date.now() + 12 * 864e5).toISOString().slice(0, 10);
  const bramK = (await call(K, 'GET', '/api/b/koperkapel/members')).j.find(m => m.name === 'Bram')?.id;
  check((await call(K, 'PUT', `/api/b/koperkapel/members/${bramK}/tier`, { tier: 'invaller' })).status === 200, 'setup: Bram is an invaller in Koperkapel');
  check((await call(K, 'PUT', `/api/b/koperkapel/members/${bramK}/invaller`, { until, after: 'aanhang' })).status === 200, 'setup: until day+12, then aanhang');
  await A.size(1440, 900);
  await A.go('/b/de-wolven/liedjes');
  await A.click('nav.rail a[data-nav=ik]');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik'&&document.querySelector('#ikTabs a.on')?.dataset.tab==='overzicht'&&!!document.querySelector('#ovBands .ovband')`, 10000), '1440: one tap on Ik opens Overzicht');
  // W27 (S97 §1 row 11): an invaller's jobs get a desk tab and an avatar row of their own, not only Overzicht's tile.
  check(await A.until(`const a=document.querySelector('#ikTabs a[data-tab=invalwerk]');return !!a&&!a.hidden&&a.offsetWidth>0&&a.getAttribute('href')==='/ik/invalwerk'`), '1440: Invalwerk has a desk tab once Bram is an invaller');
  // M69 (A2 R2-15, "Zelfde onderdelen"): the desk tabs are the phone's section list, in the same order (Overzicht is the page the list sits on).
  const deskTabs = await A.ev(`return [...document.querySelectorAll('#ikTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab).join()`);
  check(deskTabs === 'overzicht,agenda,wiebetaaldwat,muzikantkaart,uitnodigen,opnames,invalwerk,instellingen', '1440: Mijn opnames (the entry for a first upload, as on a phone) and Invalwerk have tabs; no Mijn notities tab without any', deskTabs);
  await A.click('#whoBtn');
  check(await A.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(x=>x.querySelector('.mi-l').firstChild.textContent.trim()==='Invalwerk')`), '1440: the avatar menu has an Invalwerk row');
  await A.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.querySelector('.mi-l').firstChild.textContent.trim()==='Invalwerk').click()`);
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/invalwerk'&&document.querySelector('#ikTabs a.on')?.dataset.tab==='invalwerk'`), '1440: the row opens Invalwerk, its tab lit');
  await A.go('/b/de-wolven/ik');
  await A.until(`return !!document.querySelector('#ovBands .ovband')`);
  check(await A.ev(`return document.querySelector('#ikOverview .tkop h2').textContent==='Bram'`), 'the Kop: your name');
  for (const [w,h] of [[1366,768],[1536,864],[1920,1080],[1440,900]]) {
    await A.size(w,h);
    const row = await A.ev(`const tiles=['ovBands','ovCard','ovAccount'].map(id=>document.getElementById(id));
      if (tiles.some(t=>!t)) return null;
      const boxes=tiles.map(t=>t.getBoundingClientRect());
      return {sameLine:boxes.every(r=>Math.abs(r.top-boxes[0].top)<2),
        usable:boxes.every(r=>r.width>=230 && r.right<=innerWidth+1),
        fit:tiles.every(t=>t.scrollWidth<=t.clientWidth+1),
        span:Math.round(boxes.at(-1).right-boxes[0].left)}`);
    check(row && row.sameLine && row.usable && row.fit && row.span>=1000,
      `${w}: bands, musician card and account can be scanned together`, row);
  }
  check(await A.ev(`const a=document.querySelector('#ovAccount .tuner[data-missing="3"]');
    if(!a)return false;
    const g=a.querySelector('.tuneGauge'), s=a.querySelector('.tuneStrings');
    return g.getBoundingClientRect().right<=s.getBoundingClientRect().left &&
      g.getAttribute('href').endsWith('/ik/instellingen#personal') &&
      g.querySelector('svg[role=img] title').textContent.includes('Nog 3 snaren te stemmen') &&
      g.querySelector('.tuneNeedle').parentElement.getAttribute('transform')==='rotate(-45 95 94)' &&
      [...s.querySelectorAll('a[data-tuned=false]')].map(e=>e.dataset.string).join()==='recovery,signin,device'`),
    '1440: the needle points three steps towards flat, with three missing strings beside it');
  const ctx = await A.ev(`return document.querySelector('#ikOverview .tkctx').textContent`);
  check(/Lid van De Wolven/.test(ctx) && /Invaller in Koperkapel t\/m \d+ \S+, daarna aanhang/.test(ctx), 'the Kop: who you are in each band, with the invaller\'s end date', ctx);
  const bands = await A.ev(`return [...document.querySelectorAll('#ovBands .ovband')].map(a=>a.textContent.replace(/\\s+/g,' ').trim())`);
  check(bands.length === 2 && bands[0].startsWith('De Wolven') && /Koperkapel invaller · t\/m .*, daarna aanhang/.test(bands[1]), 'Mijn bands: one row per band; the invaller row says until when', bands);
  check(await A.ev(`return !!document.querySelector('#ovBands [data-code]')`), 'Mijn bands: + Aansluiten met een code');
  // COH-10: the take subtitle's "· " belongs to the takes, never to a band row.
  check(await A.ev(`const rows=[...document.querySelectorAll('#ovBands .tsub')];return rows.length>=3&&rows.every(r=>getComputedStyle(r,'::before').content==='none')`), '1440: Mijn bands rows carry no stray dot', await A.ev(`return [...document.querySelectorAll('#ovBands .tsub')].map(r=>getComputedStyle(r,'::before').content)`));
  check(await A.ev(`const a=document.getElementById('ovAccount');return a.querySelector('.tv').textContent==='Nog 3 dingen'&&a.querySelector('a.tmain').getAttribute('href').endsWith('/ik/instellingen#personal')&&/Herstelcode/.test(a.textContent)`), 'Je account: three strings missing; it opens the first one');
  check(await A.ev(`return document.querySelector('#ikOverview .tksum').textContent.startsWith('Nog 3 dingen te regelen voor je account.')`), 'the summary is about you: the account first');
  check(await A.ev(`const a=document.querySelector('#ovWait a');return /^(\\d+ dingen wachten op je|1 ding wacht op je|Niets dat op je wacht) · Vandaag ›$/.test(a.textContent.trim())&&a.getAttribute('href').endsWith('/vandaag')`), 'one line to Vandaag with its count', await A.ev(`return document.querySelector('#ovWait')?.textContent`));
  check(await A.ev(`return !document.querySelector('#ikOverview .tlist,#ikOverview .trow') &&
    document.querySelectorAll('#ikOverview #ikCrew[aria-haspopup=dialog]').length===1 &&
    document.querySelector('#ikCrew b')?.textContent==='Mijn klussen'`), 'one row opens gig tasks without copying the Vandaag task list');
  check(await A.ev(`return document.getElementById('ovBands').getBoundingClientRect().bottom<=innerHeight&&document.getElementById('ovAccount').getBoundingClientRect().bottom<=innerHeight`), '1440: the bands and the account above the fold');
  check(await fits(A), '1440: Overzicht fits');
  await shot(A, 'overzicht-1440');
  // The picture opens Jij in De Wolven, unfolded to edit.
  await A.click('#ikOverview .ovpic');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/profiel'&&document.querySelector('#ikJump a.on')?.dataset.jump==='jij'&&document.getElementById('prName')?.offsetWidth>0&&!!document.querySelector('#ikProfile [data-p=pick]')?.offsetWidth`), 'the picture opens Jij in De Wolven with the name and photo editors open');
  await shot(A, 'profiel-1440');
  // The old profile anchor lands on the roles row.
  await A.go('/b/de-wolven/ik#prRoles');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/profiel'&&location.hash==='#prRoles'&&document.getElementById('prRoles')?.offsetWidth>0`), '/ik#prRoles → Jij in De Wolven, the roles open');
  await A.go('/b/de-wolven/ik');
  await A.until(`return !!document.querySelector('#ovAccount a.tmain')`);
  await A.click('#ovAccount a.tmain');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/instellingen'&&document.querySelector('#ikJump a.on')?.dataset.jump==='account'`), 'Je account → Instellingen → Account');
  check(await A.until(`const gauge=document.querySelector('#ikAccount #accountTuner .tuner[data-missing="3"]');
    return gauge?.offsetWidth>0 && gauge.getBoundingClientRect().bottom<=document.querySelector('[data-row=phrase]').getBoundingClientRect().top &&
      document.getElementById('generate')?.offsetWidth>0`), 'Account repeats the same tuner above the open recovery setting');
  await A.click('#accountTuner [data-string=signin]');
  check(await A.until(`return !!document.querySelector('#secondWay[open]')`), 'the second string offers a way back in');
  // A band row switches to that band.
  await A.go('/b/de-wolven/ik');
  await A.until(`return document.querySelectorAll('#ovBands .ovband').length===2`);
  await A.ev(`document.querySelectorAll('#ovBands .ovband')[1].click()`);
  check(await A.until(`return location.pathname==='/b/koperkapel/band'`, 10000), 'a band row switches to that band');

  await A.size(390, 844);
  await A.go('/b/de-wolven/ik');
  // A new account's first stay on Ik opens its Hoe werkt dit? (I20 F17; the 1440 visit above was too short to count): Begrepen.
  if (await A.until(`return document.querySelector('#vIk.active .helpbox')?.dataset.mode==='open'`, 3000)) await A.click('#vIk.active .helpbox [data-help=got]');
  check(await A.until(`return !!document.querySelector('#ovBands .ovband')&&document.getElementById('ovBands').getBoundingClientRect().bottom<=innerHeight`), '390: Mijn bands above the fold',
    await A.ev(`const v=document.querySelector('#vIk.active');return {h:innerHeight,bands:document.getElementById('ovBands')?.getBoundingClientRect().bottom,above:[...(v?.querySelectorAll(':scope > *, #ikOverview > *, .tkop > *')??[])].filter(e=>e.getClientRects().length).map(e=>(e.id||e.className||e.tagName).toString().slice(0,30)+':'+Math.round(e.getBoundingClientRect().top)+'+'+Math.round(e.getBoundingClientRect().height))}`));
  check(await fits(A), '390: Overzicht fits');
  await shot(A, 'overzicht-390');
  check(await A.ev(`const rows=[...document.querySelectorAll('#ovBands .tsub')];return rows.length>=3&&rows.every(r=>getComputedStyle(r,'::before').content==='none')&&[...document.querySelectorAll('#ovBands .ovband')].every(r=>Math.abs(r.querySelector('b').getBoundingClientRect().left-r.getBoundingClientRect().left)<=24)`),
    '390: Mijn bands: no stray dot, each band name starts at its row\'s left', await A.ev(`return [...document.querySelectorAll('#ovBands .ovband')].map(r=>[getComputedStyle(r,'::before').content,Math.round(r.querySelector('b').getBoundingClientRect().left-r.getBoundingClientRect().left)])`));
  // U92 (U78 M8): on a phone no tab strip; Overzicht lists the sections under the Kop, a line each.
  const l = await A.until(`const n=document.getElementById('ikSecs');if(!n?.offsetWidth)return null;const sum=k=>n.querySelector('[data-sum='+k+']')?.textContent||'';
    if(!sum('agenda')||!sum('instellingen'))return null;
    return {strip:document.getElementById('ikTabs').offsetWidth,back:document.getElementById('ikBack').offsetWidth,rows:[...n.querySelectorAll('a.secrow')].map(r=>r.dataset.tab).join(),
      agenda:sum('agenda'),wbw:sum('wiebetaaldwat'),inst:sum('instellingen'),instHref:n.querySelector('[data-tab=instellingen]').getAttribute('href'),
      h:Math.min(...[...n.querySelectorAll('a.secrow')].map(r=>r.offsetHeight)),after:n.compareDocumentPosition(document.querySelector('#ikOverview .tkop'))&Node.DOCUMENT_POSITION_PRECEDING,
      tiles:[...document.querySelectorAll('#ikOverview .tile')].filter(t=>t.offsetWidth).map(t=>t.id).join()}`, 10000);
  check(l && l.strip === 0 && l.back === 0 && l.rows === 'agenda,wiebetaaldwat,muzikantkaart,uitnodigen,opnames,invalwerk,instellingen' && l.h >= 44 && l.after, '390: a section list under the Kop instead of the tab strip', l);
  check(l && 'overzicht,' + l.rows === deskTabs, '390 and 1440: the same Ik sections in the same order (M69); the laptop shows them as tabs', { phone: l?.rows, desk: deskTabs });
  check(l && /^(Volgende: |Niets gepland)/.test(l.agenda) && /^Je account: nog 3 dingen$/.test(l.inst) && l.instHref.endsWith('/ik/instellingen#personal'), '390: live lines: the next date, the account (it opens what is missing)', l);
  check(l && !/ovMoney|ovCard/.test(l.tiles) && /ovBands/.test(l.tiles) && /ovAccount/.test(l.tiles), '390: Mijn bands and the tuner stay below the list', l?.tiles);
  check(await A.ev(`const a=document.getElementById('ovAccount'), g=a.querySelector('.tuneGauge').getBoundingClientRect();
    const strings=[...a.querySelectorAll('.tuneString')].map(e=>e.getBoundingClientRect());
    return strings.length===3&&strings.every(r=>r.height>=44&&r.top>=g.bottom&&r.left>=0&&r.right<=innerWidth)`),
    '390: each string is a tappable chip below the needle');
  await A.click('#ovAccount .tuneGauge');
  check(await A.until(`return location.hash==='#personal' && document.getElementById('generate')?.offsetWidth>0 &&
    document.querySelectorAll('#accountTuner .tuneString[data-tuned=false]').length===3`), '390: the needle opens the first missing setting');
  await A.click('#accountTuner [data-string=device]');
  check(await A.until(`return document.getElementById('ikSet').dataset.at==='apparaten' && document.getElementById('myDevices').textContent.trim()==='Ingelogd op' && document.querySelector('#devices .grant')?.offsetWidth>0`),
    '390: the device chip opens the device list in Apparaten');
  await A.go('/b/de-wolven/ik');
  await A.until(`return document.querySelector('#ikSecs [data-tab=wiebetaaldwat]')?.offsetWidth>0`);
  await A.ev(`document.querySelector('#ikSecs a[data-tab=wiebetaaldwat]').click()`);
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/geld'&&document.getElementById('ikBack').offsetWidth>0&&!document.getElementById('ikSecs')?.offsetWidth&&!!document.querySelector('#ikWbw h2')`), '390: a row opens its section with "‹ Ik"');
  check(await fits(A), '390: Geld fits');
  // Invalwerk (E92): Wie betaalde wat ends with the way there; as an invaller Bram has it in the list too.
  check(await A.ev(`const p=document.getElementById('wbwDeps');return !!p&&p.querySelector('a').getAttribute('href').endsWith('/ik/invalwerk')`), '390: Wie betaalde wat points to Invalwerk');
  await A.click('#ikBack a');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik'&&document.getElementById('ikSecs')?.offsetWidth>0`), '390: ‹ Ik returns to the list');
  for (const [w, path] of [[360, '/b/de-wolven/ik/agenda'], [360, '/b/de-wolven/ik/muzikantkaart'], [360, '/b/de-wolven/ik/instellingen']]) {
    await A.size(w, 780); await A.go(path);
    check(await A.until(`return document.getElementById('ikBack').offsetWidth>0&&!document.getElementById('ikTabs').offsetWidth`, 8000), `${w}px: ${path.split('/').pop()} opens directly, with "‹ Ik"`);
    await sleep(300);
    check(await fits(A), `${w}px: ${path.split('/').pop()} fits`);
  }
  // Instellingen's tabs fit 360 as well; "‹ Ik" stays the one way back.
  check(await A.ev(`return [...document.querySelectorAll('#ikSetTabs a')].every(a=>a.offsetWidth>0&&a.getBoundingClientRect().right<=innerWidth)&&document.getElementById('ikBack').offsetWidth>0&&![...document.querySelectorAll('.sgback')].some(b=>b.offsetWidth)`), '360: the four tabs fit, one way back');
  await A.size(1440, 900); await A.go('/b/de-wolven/ik');
  check(await A.until(`return document.getElementById('ikTabs').offsetWidth>0&&!document.getElementById('ikSecs')?.offsetWidth&&!document.getElementById('ikBack').offsetWidth`), '1440: the tabs stay, no list or back row');
  // Invalwerk (E92) at 1440: Bram is an invaller in Koperkapel without jobs yet. A row beside Mijn klussen
  // (bands, card and account stay one row of tiles), which opens the empty page with Invalbeurt toevoegen.
  check(await A.until(`const d=document.getElementById('ovDeps');return d?.offsetWidth>0&&d.closest('.ovActions')&&d.textContent.includes('Invalwerk')&&d.textContent.includes('je invalbeurten, alleen van jou')`), '1440: the Invalwerk row beside Mijn taken',
    await A.ev(`return document.getElementById('ovDeps')?.textContent`));
  await A.click('#ovDeps');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/invalwerk'&&document.getElementById('dpEmpty')?.textContent.includes('komen ze hier vanzelf')&&!!document.querySelector('#ikDeps [data-dp=new]')&&!document.querySelector('#ikDeps [data-dp=csv]')`), '1440: empty Invalwerk says the jobs come by themselves; Klus toevoegen, no CSV yet');
  check(await A.ev(`return document.title.startsWith('Invalwerk')`), 'the page title names Invalwerk');
  await shot(A, 'invalwerk-empty-1440');

  // M54 (A2 COH-2): Mijn notities, one word and one list for the own note. Bram's own note on a sheet
  // and his own kladblok line show under Mijn notities, by song and by evening; the band line does not.
  const song = (await call(A, 'POST', '/api/b/de-wolven/songs', { body: 'Title: Eigen Haven\n\n[Couplet]\nC        G\nla la la la\n' })).j;
  check(song?.id > 0, 'M54 setup: a song in De Wolven');
  check((await call(A, 'POST', `/api/b/de-wolven/margin/${song.id}`, { row: song.id, rev_id: song.rev, from: 2, to: 2, whole: true, text: 'bram-adem-hier' })).status === 200, 'M54 setup: an own note on the sheet');
  check((await call(A, 'POST', '/api/b/de-wolven/pad/night/n2026-12-20_avond_0', { scope: 'me', body: 'bram-capo-vergeten', at: 1766250000000 })).status === 201, 'M54 setup: an own kladblok line');
  check((await call(A, 'POST', '/api/b/de-wolven/pad/night/n2026-12-20_avond_0', { scope: 'band', body: 'band-monitor-zacht', at: 1766250001000 })).status === 201, 'M54 setup: a band kladblok line');
  await A.go('/b/de-wolven/ik');
  check(await A.until(`const d=document.getElementById('ovNotes');return d?.offsetWidth>0&&d.textContent.includes('Mijn notities')&&d.textContent.includes('2 notities')`), 'M54 1440: Overzicht names Mijn notities with the count',
    await A.ev(`return document.getElementById('ovNotes')?.textContent`));
  await A.go('/b/de-wolven/ik/aantekeningen');
  check(await A.until(`const t=document.getElementById('ikNotes')?.innerText||'';return t.includes('Mijn notities')&&t.includes('Alleen jij ziet')&&document.querySelector('#knSongsHere a[href$="/liedjes/${song.id}"]')?.textContent==='Eigen Haven'&&t.includes('bram-adem-hier')&&document.getElementById('knPadHere')?.innerText.includes('bram-capo-vergeten')`), 'M54 1440: Mijn notities lists the own sheet note by song and the own kladblok line by evening');
  check(await A.ev(`return !(document.getElementById('ikNotes')?.innerText||'').includes('band-monitor-zacht')`), 'M54: a band kladblok line is not an own note');
  check(await A.ev(`return document.title.startsWith('Mijn notities')`), 'M54: the page title is Mijn notities');
  await shot(A, 'm54-mijnnotities-1440');
  await A.size(390, 844); await A.go('/b/de-wolven/ik/aantekeningen');
  check(await A.until(`return !!document.querySelector('#knPadHere li')&&document.documentElement.scrollWidth<=innerWidth+1`), 'M54 390: Mijn notities fits a phone');
  await shot(A, 'm54-mijnnotities-390');
  await m54four(A, 'mijnnotities', () => A.go('/b/de-wolven/ik/aantekeningen').then(() => A.until(`return !!document.querySelector('#knPadHere li')`)));
  // Instellingen: the players heading is Spelers; Scene: the releases tab is Uitgebracht (M54, A2 COH-9).
  await A.size(1440, 900); await A.go('/b/de-wolven/ik/instellingen');
  check(await A.until(`return [...document.querySelectorAll('#ikGroups .sgroup>.sgh>span')].some(h=>h.textContent.trim()==='Spelers en diensten')`), 'M54: Instellingen names the players group Spelers en diensten');
  await m54four(A, 'spelers', async () => { await A.go('/b/de-wolven/ik/instellingen'); await A.until(`return [...document.querySelectorAll('#ikGroups .sgroup>.sgh>span')].some(h=>h.textContent.trim()==='Spelers en diensten')`); await A.ev(`[...document.querySelectorAll('#ikGroups .sgroup>.sgh>span')].find(h=>h.textContent.trim()==='Spelers en diensten')?.closest('.sgroup')?.scrollIntoView({block:'start'})`) });
  await A.size(1440, 900); await A.go('/scene/luisteren');
  check(await A.until(`return [...document.querySelectorAll('a[href="/scene/luisteren"]')].some(a=>a.textContent.includes('Uitgebracht'))`), 'M54: the Scene tab is Uitgebracht');
  await m54four(A, 'scene', () => A.go('/scene/luisteren').then(() => A.until(`return [...document.querySelectorAll('a[href="/scene/luisteren"]')].some(a=>a.offsetWidth>0)||true`)));
} catch (e) { check(false, 'script error: ' + (e?.stack || e)) }
finish();
