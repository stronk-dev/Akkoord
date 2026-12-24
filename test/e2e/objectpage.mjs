// Browser test of object pages on a phone (U90, UX "Object pages on a phone"):
//   - at 390 and 360 the session page and a take drop the global top bar for
//     one compact object header: back, the title, and ⋯ (a bottom sheet);
//   - the header collapses to its title row on scroll and returns at the top;
//   - the recording comes first: play, position and chapters/takes take at
//     least 60% of the first screen; one back control, no duplicate back links;
//   - ⋯ holds the secondary actions as a bottom sheet;
//   - a take of a song offers "Op mijn werklijst": the song lands on the
//     member's werklijst (step 6 back to step 3);
//   - the rest of the hidden top bar is in ⋯ (P0-22): Meldingen with its count,
//     the band (switch, join, start) and search, on every song, set, session
//     and take page; ⋯ shows the unread count;
//   - at 1440 the top bar stays and nothing changes.
// usage: node test/e2e/objectpage.mjs <base> <newDemoband> <bin> <db>
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';

const [BASE, NEW, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/objectpage-${name}.png`) } };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);

// The first screen: the top bar, the object header, the back controls and how much of
// the screen (above the phone bar) the recording takes from where it starts.
const MEASURE = `const shown=e=>{if(!e)return false;const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;const s=getComputedStyle(e);return s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('[hidden]')};
  const top=document.querySelector('header.top'), bar=document.querySelector('nav.rail');
  const topH=shown(top)?Math.round(top.getBoundingClientRect().bottom):0;
  const barTop=shown(bar)?Math.round(bar.getBoundingClientRect().top):innerHeight;
  const view=document.querySelector('.view.active');
  const backs=[...view.querySelectorAll('a,button')].filter(e=>shown(e)&&e.getBoundingClientRect().top<barTop&&e.querySelector('svg path[d="M15 5l-7 7 7 7"]')).map(e=>(e.getAttribute('aria-label')||e.textContent.trim()).slice(0,30));
  const rec=document.getElementById('rnRec');
  const rr=shown(rec)?rec.getBoundingClientRect():null;
  const recTop=rr?Math.round(Math.max(rr.top,topH)):innerHeight;
  const recBottom=rr?Math.round(Math.min(rr.bottom,barTop)):innerHeight;
  const wave=[...document.querySelectorAll('#rnRec canvas, #rnRec .rwave')].find(shown);
  const play=[...document.querySelectorAll('#rnRec [data-a=play], #rnRec #rPlay, #rnRec .rn-play')].find(e=>shown(e)&&e.getBoundingClientRect().bottom<=barTop);
  const oh=document.querySelector('.view.active .objhead');
  return {w:innerWidth,h:innerHeight,topH,barTop,backs,recTop,recBottom,
    contentShare:Math.round(100*Math.max(0,barTop-recTop)/innerHeight),
    playerShare:Math.round(100*Math.max(0,recBottom-recTop)/innerHeight),
    waveTop:wave?Math.round(wave.getBoundingClientRect().top):null,
    waveShare:wave?Math.round(100*Math.max(0,barTop-Math.max(wave.getBoundingClientRect().top,topH))/innerHeight):0,
    playVisible:!!play,
    objhead:shown(oh)?Math.round(oh.getBoundingClientRect().height):0,
    title:document.title}`;
// The song page's first screen (U86): where the sheet starts, the header row, Podium, and
// what scrolls sideways (a strip wider than its box, or the page itself).
const SONG = `const shown=e=>{if(!e)return false;const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;const s=getComputedStyle(e);return s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('[hidden]')};
  const top=document.querySelector('header.top'), bar=document.querySelector('nav.rail');
  const topH=shown(top)?Math.round(top.getBoundingClientRect().bottom):0;
  const barTop=shown(bar)?Math.round(bar.getBoundingClientRect().top):innerHeight;
  const view=document.querySelector('.view.active'), song=view.querySelector('.song');
  const backs=[...view.querySelectorAll('a,button')].filter(e=>shown(e)&&e.getBoundingClientRect().top<barTop&&e.querySelector('svg path[d="M15 5l-7 7 7 7"]')).map(e=>(e.getAttribute('aria-label')||e.textContent.trim()).slice(0,30));
  const oh=view.querySelector('.objhead'), ot=oh&&oh.querySelector('.objtitle');
  const c=oh&&oh.querySelector('[data-objchip]');
  const chip=shown(c)?{text:c.textContent.trim(),row:Math.abs(c.getBoundingClientRect().top+c.getBoundingClientRect().height/2-(ot.getBoundingClientRect().top+ot.getBoundingClientRect().height/2))<14}:null;
  const st=document.getElementById('sStage');
  const podium=shown(st)?{h:Math.round(st.getBoundingClientRect().height),w:Math.round(st.getBoundingClientRect().width),bottom:Math.round(st.getBoundingClientRect().bottom)}:null;
  const pg=document.getElementById('pages');
  const sheetTop=Math.round(Math.max(pg.getBoundingClientRect().top,topH));
  const sideways=[...song.querySelectorAll('*')].filter(e=>!pg.contains(e)&&shown(e)&&/auto|scroll/.test(getComputedStyle(e).overflowX)&&e.scrollWidth>e.clientWidth+1).map(e=>(e.id||e.className)+' '+e.clientWidth+'/'+e.scrollWidth);
  const controls=[...song.querySelectorAll('button,a,select,input')].filter(e=>shown(e)&&!pg.contains(e)&&e.getBoundingClientRect().bottom<=sheetTop&&e.getBoundingClientRect().top>=0).length;
  // The song's last take (S53): one line under the buttons when the band has one; Bram at home wants it there.
  const lt=document.getElementById('sLastTake'),ltr=shown(lt)?lt.getBoundingClientRect():null;
  const lastTake=ltr?Math.round(ltr.height+parseFloat(getComputedStyle(lt).marginTop)):0;
  // The study row (W30, A1 3C: Bronnen, Werklijst, Oefen grepen, Leerlijst on the page, at every width).
  const sp=document.getElementById('sPrepare'),spr=shown(sp)?sp.getBoundingClientRect():null;
  const study=spr?Math.round(spr.height+parseFloat(getComputedStyle(sp).marginTop)):0;
  return {w:innerWidth,h:innerHeight,topH,barTop,backs,sheetTop,controls,lastTake,study,
    contentShare:Math.round(100*Math.max(0,barTop-sheetTop)/innerHeight),
    objhead:shown(oh)?Math.round(oh.getBoundingClientRect().height):0,
    title:(shown(ot)?ot:document.getElementById('sTitle')).textContent.trim(),chip,podium,sideways,
    overflow:{sheet:[song.clientWidth,song.scrollWidth],root:[innerWidth,document.scrollingElement.scrollWidth],
      wide:[...song.querySelectorAll('*')].filter(e=>shown(e)&&!pg.contains(e)&&e.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(e=>[e.id||e.className,e.getBoundingClientRect().right])},
    pageX:song.scrollWidth>song.clientWidth+1||document.scrollingElement.scrollWidth>innerWidth}`;
const measure = p => p.ev(MEASURE);
const settle = async p => { await sleep(500); await p.until(`const n=document.body.innerHTML.length;await new Promise(r=>setTimeout(r,250));return document.body.innerHTML.length===n`, 5000) };

const writeJson = (name, v) => { if (SHOTS) writeFileSync(`${SHOTS}/objectpage-${name}.json`, JSON.stringify(v, null, 1)) };
const sheet = async (p, want) => {
  await p.click('.view.active .objhead .objmore');
  const r = await p.until(`const m=document.querySelector('.pop.sheet[role=menu]');if(!m)return false;const b=m.getBoundingClientRect();
    return {labels:[...m.querySelectorAll('[role=menuitem]')].map(x=>x.querySelector('.mi-l').firstChild.textContent.trim()),heads:[...m.querySelectorAll('.ctxh')].map(x=>x.textContent),bottom:Math.round(b.bottom),h:innerHeight}`);
  await p.ev(`document.querySelector('.pop.sheet [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await p.until(`return !document.querySelector('.pop.sheet')`);
  return r && want.every(w => r.labels.some(l => l.startsWith(w))) ? r : (console.log('sheet', JSON.stringify(r)), false);
};

try {
  const A = await page(BASE);
  await A.size(1440, 900);
  const demo = await seedDemo(A, BASE, NEW, BIN, DB);
  // A published take of Zomerregen from an earlier night, and Zomerregen off the werklijst.
  const list = (await call(A, 'GET', '/api/recordings')).j ?? [];
  const take = list.find(r => r.take && r.song === demo.song);
  check(take, 'setup: a published take of Zomerregen', list.length);
  for (const w of (await call(A, 'GET', '/api/practice')).j.work.filter(w => w.song === demo.song)) await call(A, 'DELETE', `/api/practice/work/${w.id}`);
  const results = {};
  // ---- P0-22: bell, band and search in the object header's ⋯ on a phone ----
  {
    // A new member mentions Sanne: one unread notice on her bell.
    const me = (await call(A, 'GET', '/api/me')).j;
    const link = execFileSync(BIN, ['invite', '-direct', '-workspace-id', String(me.workspace.id), '-base-url', BASE, '-data', DB], { encoding: 'utf8' }).trim();
    const M = await page(BASE);
    await M.join(link, 'Mila');
    check((await call(M, 'POST', `/api/convs/${demo.channel}/messages`, { text: '@Sanne zet jij de set klaar?' })).status < 300, 'shell: Mila mentions Sanne');
    await M.closeTab();
    await A.size(390, 844);
    const pages = [['song', `/liedjes/${demo.song}`, `return !!document.querySelector('#vSongs.active.has-song .objhead')`],
      ['set', `/setlijsten/${demo.set}`, `return !!document.querySelector('.view.active .objhead .objtitle')?.textContent.trim()`],
      ['session', `/opnames/sessie/${demo.night}?deel=opnames`, `return !!document.querySelector('#vRec.active .objhead')`],
      ['take', `/opnames/${take.id}`, `return /Zomerregen/.test(document.querySelector('#vRec.active .objhead .objtitle')?.textContent)`]];
    for (const [kind, path, ready] of pages) {
      await A.go(path);
      check(await A.until(ready, 9000), `390: ${kind}: the object header shows`);
      const head = await A.until(`const top=document.querySelector('header.top'),m=document.querySelector('.view.active .objhead .objmore'),b=m?.querySelector('.objnb');
        const n=document.querySelector('#noticeBtn .nb')?.textContent;
        return getComputedStyle(top).display==='none'&&!!b&&b.checkVisibility()&&!!n&&b.textContent===n&&{n,label:m.getAttribute('aria-label')}`, 9000);
      check(head && /nieuw/.test(head.label), `390: ${kind}: ⋯ carries the unread count while the top bar is hidden`, head || await A.ev(`return {nb:document.querySelector('#noticeBtn .nb')?.textContent,more:document.querySelector('.view.active .objhead .objmore')?.outerHTML.slice(-160)}`));
      await A.click('.view.active .objhead .objmore');
      const sh = await A.until(`const m=document.querySelector('.pop.sheet[role=menu]');if(!m)return false;const it=a=>{const b=m.querySelector('[data-a='+a+']');return b&&{label:b.querySelector('.mi-l').firstChild.textContent.trim(),badge:b.querySelector('.mi-b')?.textContent||'',sub:b.getAttribute('aria-haspopup')==='menu',seen:b.getBoundingClientRect().height>=40}};
        return {bell:it('objectNotices'),band:it('objectBand'),search:it('objectSearch')}`);
      check(sh && sh.bell?.label === 'Meldingen' && sh.bell.badge === head?.n && sh.bell.seen, `390: ${kind}: ⋯ has Meldingen with the count`, sh);
      check(sh && sh.band?.label === me.workspace.name && sh.band.sub && sh.band.seen, `390: ${kind}: ⋯ has the band, opening its menu`, sh);
      check(sh && sh.search?.label === 'Zoeken' && sh.search.seen, `390: ${kind}: ⋯ has Zoeken`, sh);
      if (kind === 'song') await shot(A, 'shell-sheet-390');
      if (kind === 'song' || kind === 'set') {
        // The band row opens the band chip's menu in the same sheet.
        await A.click('.pop.sheet [data-a=objectBand]');
        const bm = await A.until(`const m=[...document.querySelectorAll('.pop[role=menu]')].at(-1);return !!m&&!!m.querySelector('[aria-current=true]')&&/Agenda van al je bands/.test(m.textContent)&&m.textContent`);
        check(bm && bm.includes(me.workspace.name), `390: ${kind}: the band row lists the band (current marked) and the shared agenda`, bm);
        if (kind === 'song') await shot(A, 'shell-band-390');
        // Escape the band menu, then the sheet under it (one level at a time, as a person would).
        await A.until(`const m=[...document.querySelectorAll('.pop[role=menu]')].at(-1);if(!m)return true;m.querySelector('[role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return false`, 5000);
        await A.until(`return !document.querySelector('.pop[role=menu]')`);
        // Meldingen opens the notices, with Mila's mention.
        await A.click('.view.active .objhead .objmore');
        await A.until(`return !!document.querySelector('.pop.sheet [data-a=objectNotices]')`);
        await A.click('.pop.sheet [data-a=objectNotices]');
        check(await A.until(`const i=document.getElementById('insp');return !i.hidden&&i.checkVisibility()&&[...document.querySelectorAll('#inspB .ntl li')].some(li=>li.textContent.includes('noemde je'))`, 9000), `390: ${kind}: Meldingen opens the notices with the mention`, await A.ev(`return document.getElementById('inspB')?.textContent.slice(0,200)`));
        if (kind === 'song') await shot(A, 'shell-notices-390');
        await A.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
        await A.until(`return document.getElementById('insp').hidden`);
      } else {
        await A.ev(`document.querySelector('.pop.sheet [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
        await A.until(`return !document.querySelector('.pop.sheet')`);
      }
    }
  }
  for (const [w, h] of [[390, 844], [360, 740]]) {
    await A.size(w, h);
    // ---- the session: header, player first, one back, ⋯ sheet, collapse on scroll ----
    await A.go(`/opnames/sessie/${demo.night}?deel=opnames`); // I09: a plain night link lands on the evening; ?deel=opnames is its recordings page
    check(await A.until(`return !!document.querySelector('#vRec.active #rnRec:not([hidden]) #rCanvas')`, 9000), `${w}: the session page opens with its recording`);
    await settle(A);
    const s = results[`session-${w}`] = await measure(A);
    await shot(A, `session-${w}`);
    check(!s.topH && s.objhead > 0 && /Repetitie/.test(await A.ev(`return document.querySelector('.view.active .objtitle').textContent`)), `${w}: session: no top bar, the object header names the session`, s);
    check(s.backs.length === 1, `${w}: session: one back control`, s.backs);
    check(s.contentShare >= 60 && s.playVisible && s.waveTop < s.barTop - 150, `${w}: session: the recording starts the page (content ${s.contentShare}%) with play and its chapter waveform`, s);
    check(await A.ev(`return document.querySelector('#rnBody .rtime')?.checkVisibility()&&document.querySelector('#rnBody .rtime').getBoundingClientRect().bottom<document.querySelector('nav.rail').getBoundingClientRect().top`), `${w}: session: the position shows on the first screen`);
    check(await sheet(A, ['Takes beoordelen', 'Archiveren', 'Downloaden', 'Ook voor aanhang']), `${w}: session: ⋯ opens a bottom sheet with the session's and the recording's actions`);
    await A.ev(`document.querySelector('#vRec .recm').scrollTop=400`);
    const scrolled = `const o=document.querySelector('.view.active .objhead'),r=document.querySelector('#vRec .recm'),v=document.getElementById('vRec');
      return {min:o.classList.contains('min'),sub:o.querySelector('.objsub').checkVisibility(),top:Math.round(o.getBoundingClientRect().top),recm:[r.scrollTop,r.scrollHeight,r.clientHeight],view:[v.scrollTop,v.scrollHeight,v.clientHeight]}`;
    check(await A.until(`const s=(()=>{${scrolled}})();return s.min&&!s.sub&&s.top>=0&&s.top<4`), `${w}: session: on scroll the header stays as one title row`, await A.ev(scrolled));
    await A.ev(`document.querySelector('#vRec .recm').scrollTop=0`);
    check(await A.until(`return !document.querySelector('.view.active .objhead').classList.contains('min')`), `${w}: session: back at the top the meta line returns`);
    // Opened directly (no app page behind it): back goes to the evening's page (K27 step 2), or Geweest for a loose night (K27, 20 Dec).
    await A.click('.view.active .objhead .objback');
    check(await A.until(`return /\\/afspraak\\/\\d+$/.test(location.pathname)?!!document.querySelector('#vAfspraak.active'):/\\/(opnames|agenda\\/geweest)$/.test(location.pathname)&&getComputedStyle(document.querySelector('header.top')).display!=='none'`), `${w}: session: back (opened directly) goes to the evening's page (or Geweest with the top bar again)`, await A.ev(`return [location.pathname+location.search,getComputedStyle(document.querySelector('header.top')).display]`));

    // ---- a take: header, player, Op mijn werklijst, back to where you came from ----
    await A.go(`/opnames/sessie/${demo.night}?deel=opnames`); // I09: a plain night link lands on the evening; ?deel=opnames is its recordings page
    await A.until(`return !!document.querySelector('#vRec.active .objhead')`);
    await A.ev(`history.pushState(null,'','/opnames/${take.id}');dispatchEvent(new PopStateEvent('popstate'))`);
    check(await A.until(`return !!document.querySelector('#vRec.active #rnRec:not([hidden]) #rCanvas')&&/Zomerregen/.test(document.querySelector('.view.active .objtitle')?.textContent)`, 9000), `${w}: the take opens with its player`);
    await settle(A);
    const t = results[`take-${w}`] = await measure(A);
    await shot(A, `take-${w}`);
    check(!t.topH && t.backs.length === 1, `${w}: take: no top bar, one back control`, t);
    check(t.contentShare >= 60 && t.playVisible, `${w}: take: the player starts the page (content ${t.contentShare}%) with play`, t);
    const prac = '#rnBody [data-a=practiceTake]';
    check(await A.ev(`const b=document.querySelector('${prac}');b?.scrollIntoView({block:'nearest'});return b?.checkVisibility()&&/Op mijn werklijst/.test(b.textContent)`), `${w}: take: Op mijn werklijst is a visible action`);
    check(await sheet(A, ['Take bewerken', 'Downloaden']), `${w}: take: ⋯ holds the take's other actions`);
    if (w === 390) {
      await A.click(prac);
      check(await A.until(`return (await (await fetch('/api/practice')).json()).work.some(x=>x.song===${demo.song})`), 'take: Op mijn werklijst puts the song on my werklijst');
      check(await A.until(`return [...document.querySelectorAll('.toast,#toast,[role=status]')].some(e=>/werklijst/.test(e.textContent))`), 'take: a toast says so, with a way to Oefenen');
    }
    await A.click('.view.active .objhead .objback');
    check(await A.until(`return location.pathname.endsWith('/opnames/sessie/${demo.night}')`), `${w}: take: back returns to the session it was opened from`);
  }
  // ---- the song page (U86): object header with the status chip, Podium, the sheet high, no sideways scroll ----
  for (const [w, h] of [[390, 844], [360, 740]]) {
    await A.size(w, h);
    await A.go(`/liedjes/${demo.song}`);
    check(await A.until(`const p=document.getElementById('pages');return document.querySelector('#vSongs.active.has-song')&&p&&p.getBoundingClientRect().height>100&&p.querySelector('svg,.page,.ak-page,pre,div')`, 9000), `${w}: the song page opens with its sheet`);
    await settle(A);
    const s = results[`song-${w}`] = await A.ev(SONG);
    await shot(A, `song-${w}`);
    console.log(`song ${w} ` + JSON.stringify(s));
    check(!s.topH && s.objhead > 0 && s.title === 'Zomerregen', `${w}: song: no top bar, the object header names the song`, s);
    check(s.backs.length === 1, `${w}: song: one back control`, s.backs);
    check(s.chip && /Instuderen|Klaar|Uitzoeken|Suggestie/.test(s.chip.text) && s.chip.row, `${w}: song: the status chip shares the header row with the title`, s.chip);
    check(s.podium && s.podium.h >= 40 && s.podium.bottom <= s.barTop, `${w}: song: Podium is a big visible action`, s.podium);
    check(!s.sideways.length && !s.pageX, `${w}: song: nothing scrolls sideways`, s);
    // The budget holds for the head itself; the last-take line (S53) adds its own height, no more.
    // The budget holds for the head; the last-take line (S53) and W30's study row (at most two rows) add their own height, no more.
    check(s.sheetTop <= 160 + s.lastTake + s.study && s.contentShare >= 70 - Math.ceil(100 * (s.lastTake + s.study) / s.h) && s.lastTake <= 52 && s.study <= 104, `${w}: song: the sheet starts high (content ${s.contentShare}%, last take ${s.lastTake}px, study row ${s.study}px)`, s);
    // The status chip opens the status choice.
    await A.click('.view.active .objhead [data-objchip]');
    check(await A.until(`const m=document.querySelector('.pop.sheet[role=menu]');return !!m&&m.querySelectorAll('[role=menuitemradio]').length===5&&/Oefenen|Klaar|Uitzoeken|Suggestie/.test(m.querySelector('[aria-checked=true]')?.textContent)`), `${w}: song: the status chip opens the four steps and Niet meer as a sheet, the current one marked`);
    await A.ev(`document.querySelector('.pop.sheet [role=menuitemradio]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await A.until(`return !document.querySelector('.pop.sheet')`);
    const row = results[`songrow-${w}`] = await A.ev(`return [...document.querySelectorAll('#songButtons button')].filter(e=>e.checkVisibility())
        .map(e=>{const r=e.getBoundingClientRect();return {text:e.innerText.trim(),w:Math.round(r.width),h:Math.round(r.height),top:Math.round(r.top),right:Math.round(r.right),fits:e.scrollWidth<=e.clientWidth+1}})`);
    check(row.map(c=>c.text).join(',')==='Podium,Luisteren,Bewerken,Opmaak,Tekenen', `${w}: five labelled song actions (S72: Tekenen)`, row);
    check(row.every(c => c.h >= 44 && c.w >= 44 && c.right <= w && c.fits), `${w}: the row's targets are 44 px and inside the screen`, row);
    check(Math.max(...row.map(c => c.top)) - Math.min(...row.map(c => c.top)) < 4, `${w}: the actions share one row`, row);
    check(await A.ev(`return ['sDn','sUp','sRoles'].every(id=>{const r=document.getElementById(id).getBoundingClientRect();return r.height>=44&&r.bottom<=document.getElementById('sStage').getBoundingClientRect().top})`), `${w}: transpose and parts sit above the labelled row`);
    await A.click('#pLay');
    const lay = await A.until(`const v=s=>{const e=document.querySelector(s);return !!e&&e.checkVisibility()};
      return document.getElementById('pLay').getAttribute('aria-expanded')==='true'&&v('#pTabScreen[aria-selected=true]')&&v('#pLayBar [data-ps=screenMargin][data-v=wide]')&&v('#pLayBar [data-ps=hideSolos][data-v=true]')
        &&v('#pStrip')&&!v('#pLpSong')&&!v('#pLpPaper')&&v('#pages.screen.scroll')`);
    check(lay, `${w}: song: Opmaak opens Dit scherm with Rand and Solonoten, keeping the sheet scrollable`);
    await A.click('#pLay');
    await A.until(`return document.getElementById('pLay').getAttribute('aria-expanded')!=='true'`);
    // Bronnen and Werklijst are on the page (W30's study row), so ⋯ does not repeat them.
    const sh = await sheet(A, ['Afdrukken', 'Op setlijst', 'Versies en geschiedenis', 'Tekst importeren', 'Zoeken']);
    check(sh && !sh.labels.some(l => /^(Bronnen|Op mijn werklijst)/.test(l)), `${w}: song: ⋯ leaves Bronnen and Werklijst to the study row`, sh);
    check(await A.ev(`return /^Meer( · |$)/.test(document.querySelector('#vSongs .objmore')?.getAttribute('aria-label'))`) &&
      sh && sh.labels.includes('Link naar dit liedje'), `${w}: Meer provides the song link`,sh);
    check(sh && !sh.labels.some(l => /^(Bewerken|Opmaak|Podium|Luisteren|Meespelen|Alle liedacties|Aanvullen|Kanttekening)/.test(l)), `${w}: song: ⋯ opens the grouped song actions as a bottom sheet, without a duplicate action, with Geschiedenis and Tekst importeren`, sh);
    await A.click('.view.active .objhead .objmore');
    await A.click('.pop.sheet [data-a=objectSearch]');
    check(await A.until(`return document.querySelector('#srch input:focus')?.checkVisibility()`), `${w}: search opens from the object menu, ready to type`);
    await A.send('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape'});
    check(await A.until(`return document.querySelector('#srch').hidden && !!document.querySelector('.view.active .objhead')`), `${w}: closing search returns to the object`);
    // Collapse on scroll, back at the top the meta line returns.
    // The sheet scrolls inside the page (#pages): the header follows it.
    check(await A.ev(`const p=document.getElementById('pages');return p.scrollHeight>p.clientHeight+40`), `${w}: song: the sheet is longer than the screen`);
    await A.ev(`document.getElementById('pages').scrollTop=400`);
    check(await A.until(`const o=document.querySelector('.view.active .objhead');return o.classList.contains('min')&&o.getBoundingClientRect().top>=0&&o.getBoundingClientRect().top<4`), `${w}: song: on scroll the header collapses to its title row`);
    check(await A.ev(`return document.getElementById('sStage').checkVisibility()&&document.getElementById('sStage').getBoundingClientRect().top>=0`), `${w}: song: Podium stays in view while the sheet scrolls`);
    await A.ev(`document.getElementById('pages').scrollTop=0`);
    check(await A.until(`return !document.querySelector('.view.active .objhead').classList.contains('min')`), `${w}: song: back at the top the header opens again`);
    await A.click('.view.active .objhead .objback');
    check(await A.until(`return /\\/liedjes\\/?$/.test(location.pathname)&&getComputedStyle(document.querySelector('header.top')).display!=='none'&&!document.querySelector('.view.active .objhead')`), `${w}: song: back (opened directly) goes to Liedjes, with the top bar again`);
    // From the list: tap the song, back returns to the list it came from.
    await A.until(`return [...document.querySelectorAll('#sList li button[data-k]')].some(b=>/Zomerregen/.test(b.textContent))`);
    await A.ev(`[...document.querySelectorAll('#sList li button[data-k]')].find(b=>/Zomerregen/.test(b.textContent)).click()`);
    check(await A.until(`return !!document.querySelector('#vSongs.active.has-song .objhead')&&getComputedStyle(document.querySelector('header.top')).display==='none'`, 9000), `${w}: song: a tap in Liedjes opens the song with its object header`);
    await A.click('.view.active .objhead .objback');
    check(await A.until(`return /\\/liedjes\\/?$/.test(location.pathname)&&!document.querySelector('#vSongs').classList.contains('has-song')`), `${w}: song: back returns to the list`);
    // U93: Liedjes on a phone: search and + on one row, Filter holds the two extra filters,
    // and a row's status word opens the status sheet.
    const head = await A.ev(`const f=document.getElementById('sFind').getBoundingClientRect(),a=document.getElementById('sAdd').getBoundingClientRect();
      return {sameRow:Math.abs(f.top-a.top)<6,add:Math.round(a.width)+'x'+Math.round(a.height),right:Math.round(a.right),more:!!document.querySelector('#sFilter [data-ff]')?.checkVisibility(),rust:!!document.querySelector('#sFilter [data-f=rust]')?.checkVisibility()}`);
    check(head.sameRow && head.add === '44x44' && head.right <= w, `${w}: Liedjes: search and + share one row`, head);
    check(head.more && !head.rust, `${w}: Liedjes: Lang niet gespeeld and Zonder bronnen sit under Filters`, head);
    // E87: Filters opens the repertoire filter panel in the list; on a phone it holds the two filters too.
    await A.click('#sFilter [data-ff]');
    check(await A.until(`const m=document.getElementById('sfPanel');return !!m&&!m.hidden&&/Lang niet gespeeld/.test(m.querySelector('.sfPlayed')?.innerText||'')&&/Zonder bronnen/.test(m.querySelector('.sfPlayed')?.innerText||'')`), `${w}: Liedjes: Filters opens the panel with the two filters`);
    await A.click('#sfPanel [data-fa=close]');
    await A.until(`return document.getElementById('sfPanel').hidden`);
    await A.ev(`[...document.querySelectorAll('#sList li button[data-k]')].find(b=>/Zomerregen/.test(b.textContent)).querySelector('.stw').scrollIntoView({block:'center'})`);
    // S53: the row's status word is a quiet label (the status works itself out); the row's ⋯ opens the sheet with Status first.
    const stw = await A.ev(`const s=[...document.querySelectorAll('#sList li button[data-k]')].find(b=>/Zomerregen/.test(b.textContent)).querySelector('.stw'),cs=getComputedStyle(s);
      return {border:cs.borderTopWidth,bg:cs.backgroundColor,after:getComputedStyle(s,'::after').content}`);
    check(stw.border === '0px' && /rgba\(0, 0, 0, 0\)|transparent/.test(stw.bg) && (stw.after === 'none' || stw.after === 'normal'), `${w}: Liedjes: the row's status word is a quiet label, no chip or caret`, stw);
    await A.ev(`const list=document.querySelector('#sList');
      const li=[...list.querySelectorAll('li')].find(l=>/Zomerregen/.test(l.textContent));li.querySelector('[data-song-menu]').click();
      await new Promise(resolve=>setTimeout(resolve,0));
      list.dispatchEvent(new Event('scroll'))`);
    check(await A.until(`const m=document.querySelector('.pop[role=menu]');if(!m)return false;const items=[...m.querySelectorAll('[role=menuitem]')].slice(0,5).map(b=>b.textContent.trim());return /^Suggestie/.test(items[0])&&/^Klaar/.test(items[3])&&!!m.querySelector('[aria-current=true]')&&!document.querySelector('#vSongs').classList.contains('has-song')`), `${w}: Liedjes: the row's ⋯ opens with the status first (the song stays closed)`, await A.ev(`const m=document.querySelector('.pop[role=menu]');return m?[...m.querySelectorAll('[role=menuitem]')].slice(0,6).map(b=>b.textContent.trim()):null`));
    await A.ev(`document.querySelector('.pop [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await A.until(`return !document.querySelector('.pop[role=menu]')`);
    if (w === 390) await shot(A, 'liedjes-390');
    // U93: Grepen, a tool of Oefenen, has the object header with back to Oefenen.
    await A.go('/oefenen');
    await A.until(`return !!document.getElementById('prGrips')?.checkVisibility()`, 9000);
    await A.click('#prGrips');
    check(await A.until(`const o=document.querySelector('#vGrepen.active .objhead');return !!o&&o.checkVisibility()&&o.querySelector('.objtitle').textContent==='Grepen'&&getComputedStyle(document.querySelector('header.top')).display==='none'&&!document.querySelector('#vGrepen .ghead h2').checkVisibility()`, 9000), `${w}: Grepen: one object header titled Grepen, no top bar`);
    if (w === 390) await shot(A, 'grepen-390');
    await A.click('#vGrepen .objhead .objback');
    check(await A.until(`return /\\/oefenen\\/?$/.test(location.pathname)`), `${w}: Grepen: back returns to Oefenen`, await A.ev('return location.pathname+" "+history.length+" "+JSON.stringify(history.state)'));
    // U93: Scene on a phone: the links under ⋯, Regio and the map under Filter; the explanation is Hoe werkt dit? (F24).
    await A.go('/scene/agenda');
    check(await A.until(`return !!document.getElementById('scMore')?.checkVisibility()&&!document.getElementById('scInfoBtn')`, 9000), `${w}: Scene: ⋯ in the header, no ⓘ of its own`);
    const sc = await A.ev(`const v=id=>!!document.getElementById(id)?.checkVisibility();return {intro:v('scIntro'),links:v('scLinks'),more:v('scMore'),filt:v('scFilt'),seg:!!document.querySelector('#scViews .rmtools')?.checkVisibility(),rows:new Set([...document.querySelectorAll('#scAgenda [data-sk]')].map(b=>Math.round(b.getBoundingClientRect().top))).size,list:Math.round(document.getElementById('scViews').getBoundingClientRect().top)}`);
    check(!sc.intro && !sc.links && sc.more && sc.filt && !sc.seg && (w < 390 || sc.rows === 1), `${w}: Scene: tabs and one filter row before the list`, sc);
    await A.click('#scMore');
    check(await A.until(`const m=document.querySelector('.pop.sheet[role=menu]');return !!m&&/Mijn agenda/.test(m.textContent)&&/Openbare uitagenda/.test(m.textContent)`), `${w}: Scene: ⋯ holds Mijn agenda and the public agenda`);
    await A.ev(`document.querySelector('.pop.sheet [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await A.until(`return !document.querySelector('.pop.sheet')`);
    await A.click('#scFilt');
    check(await A.until(`const m=document.querySelector('.pop.sheet[role=menu]');return !!m&&/Lijst/.test(m.textContent)&&/Kaart/.test(m.textContent)`), `${w}: Scene: Filter opens Weergave (and Regio) as a sheet`);
    await A.ev(`document.querySelector('.pop.sheet [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await A.until(`return !document.querySelector('.pop.sheet')`);
    if (w === 390) await shot(A, 'scene-390');
  }
  // ---- 1440: the top bar stays, no object header, Op mijn werklijst on the take ----
  await A.size(1440, 900);
  await A.go(`/opnames/${take.id}`);
  check(await A.until(`return !!document.querySelector('#vRec.active #rnRec:not([hidden]) #rCanvas')`, 9000), '1440: the take opens');
  await settle(A);
  results['take-1440'] = await measure(A);
  await shot(A, 'take-1440');
  check(results['take-1440'].topH > 0 && !results['take-1440'].objhead, '1440: the top bar stays and no object header shows', results['take-1440']);
  check(await A.ev(`return !!document.querySelector('#rnBody [data-a=practiceTake]')?.checkVisibility()`), '1440: Op mijn werklijst shows on the take');
  // J40a under K27: Opnames → the song's row opens its takes pane, whose head has Werklijst (one tap, no take page first).
  {
    await A.ev(`const w=(await (await fetch('/api/practice')).json()).work.filter(x=>x.song===${demo.song});for(const x of w)await fetch('/api/practice/work/'+x.id,{method:'DELETE',headers:{'X-Akkoord':'1'}})`);
    await A.go('/opnames');
    await A.until(`return !!document.querySelector('#vRec.active .rs-row[data-song="${demo.song}"]')`, 9000);
    await A.click(`#vRec.active .rs-row[data-song="${demo.song}"]`);
    const wb = `#rSongPane[data-song="${demo.song}"] .rsp-work`;
    check(await A.until(`return !!document.querySelector(${JSON.stringify(wb)})?.checkVisibility()`, 9000), '1440: the song\'s takes pane offers Werklijst');
    await A.click(wb);
    check(await A.until(`return (await (await fetch('/api/practice')).json()).work.some(x=>x.song===${demo.song})`), '1440: Werklijst in the takes pane puts the song on my werklijst');
  }
  await A.go(`/opnames/sessie/${demo.night}?deel=opnames`); // I09: a plain night link lands on the evening; ?deel=opnames is its recordings page
  check(await A.until(`return !!document.querySelector('#vRec.active #rnHead .rnhead')?.checkVisibility()&&!!document.querySelector('.sessBack')?.checkVisibility()`, 9000), '1440: the session keeps its own header and its back link');
  results['session-1440'] = await measure(A);
  await shot(A, 'session-1440');
  await A.go(`/liedjes/${demo.song}`);
  check(await A.until(`const p=document.getElementById('pages');return document.querySelector('#vSongs.active.has-song')&&p&&p.getBoundingClientRect().height>100`, 9000), '1440: the song opens');
  await settle(A);
  results['song-1440'] = await A.ev(SONG);
  await shot(A, 'song-1440');
  check(results['song-1440'].topH > 0 && !results['song-1440'].objhead, '1440: song: the top bar stays and no object header shows', results['song-1440']);
  check(await A.ev(`return ['sState','sFacts','sStage','sInfo','pLay','sPrint','sTalk'].every(id=>document.getElementById(id).checkVisibility())`), '1440: song: the page keeps its own head (status, facts, Podium, Liedacties, Opmaak, Afdrukken and Overleg)');
  writeJson('measure', results);
  console.log('measure ' + JSON.stringify(results));
  finish();
} catch (e) {
  finish(e);
}
