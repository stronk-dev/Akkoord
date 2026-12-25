// Browser test of Overleg at a glance (S48, the core persona audit): the
// passive member (Bas) opens the Inbox to see whether anything matters, the
// organiser (Anna) writes in Algemeen at the desk and on a phone.
// - Inbox rows: who wrote last and the first line, and the unread count, not
//   the kind of channel ("De band", "Band en aanhang"); "Jij:" on my own line;
//   an empty channel says so.
// - 1440: the side list is the same beside the Inbox as on every other Overleg
//   page (M72: it never grows after a tap); + is the one door, also for a space with another band.
// - The composer: at 1440 bold, italic, list, link, emoji and @ (no code,
//   code block, strike, quote or numbered list), no markdown help line; at 390
//   one row with a + for photo, file and Delen….
// - The Waarover? line in Algemeen shows once per person, then never again,
//   also on another device.
// SHOTS (E2E_SHOTS): the Inbox and Algemeen at 390 and 1440, light and dark.
// usage: node test/e2e/overlegblik.mjs <baseURL> <invite1> <invite2>   (see run.sh)
import { page as newPage, sleep, check, finish, browserSend } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});let j=null;try{j=await r.json()}catch{}return {status:r.status,j}`);
const rel = 'location.pathname.replace(RegExp("^/b/[a-z0-9-]+(?=/|$)"),"")';
async function shots(p, name) {
  if (!SHOTS) return;
  for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await p.size(w, h);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await sleep(350);
    await p.shot(`${SHOTS}/s48-${name}-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [] });
  await p.size(1440, 900); await sleep(200);
}

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  const chans = (await call(A, 'GET', '/api/convs?kind=channel')).j;
  const alg = chans.find(c => c.title === 'Algemeen'), aan = chans.find(c => c.title === 'Aanhang');
  check(alg && aan, 'setup: Algemeen and Aanhang', chans);
  await call(A, 'POST', `/api/convs/${alg.id}/messages`, { text: 'Repetitie donderdag gaat niet door' });

  // ---- the Inbox at a glance (Bas, passive) ----
  const row = (p, id) => p.until(`const r=document.querySelector('#talkIndex a.tkix[href$="/overleg/${id}"]');return r&&{text:r.innerText.replace(/\\s+/g,' ').trim(),line:r.querySelector('.tkixl')?.textContent.trim()||'',n:r.querySelector('.tkixn')?.textContent.trim()||'',small:r.querySelector('.tkixm>small')?.textContent.trim()||''}`);
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await B.size(w, h); await B.go('/overleg/inbox');
    const a = await row(B, alg.id), e = await row(B, aan.id);
    check(a && a.line === 'Anna: Repetitie donderdag gaat niet door' && a.n === '1', `${w}: Inbox: Algemeen shows who wrote last, the line and the unread count`, a);
    check(a && !/De band/.test(a.text), `${w}: Inbox: the row does not name the kind of channel`, a);
    check(e && /Nog geen berichten/.test(e.text) && !/Band en aanhang/.test(e.text), `${w}: Inbox: an empty channel says it has no messages yet`, e);
  }
  await B.size(1440, 900);
  await A.size(1440, 900); await A.go('/overleg/inbox');
  const mine = await row(A, alg.id);
  check(mine && mine.line === 'Jij: Repetitie donderdag gaat niet door' && !mine.n, 'Inbox: my own last message reads "Jij:"', mine);

  // ---- 1440: the side list stays the same, + is the one door ----
  check(await A.until(`return !!document.querySelector('#talkIndex a.tkix')&&!!document.querySelector('#vTalk .tkside a.tch[data-conv]')?.checkVisibility()`),
    '1440 Inbox: the side list shows the channels as on every Overleg page', await A.ev(`return [...document.querySelectorAll('#vTalk .tkside a.tch[data-conv]')].filter(a=>a.checkVisibility()).map(a=>a.textContent.trim())`));
  check(await A.ev(`const s=document.querySelector('#vTalk .tkside');return !!s.querySelector('#tTopics')?.checkVisibility()&&[...s.querySelectorAll('h4')].some(h=>h.checkVisibility()&&/Kanalen/i.test(h.textContent))`), '1440 Inbox: the side list keeps Kanalen and Onderwerpen');
  await B.size(1440, 900); await B.go('/overleg/inbox');
  check(await B.until(`const b=document.querySelector('#vTalk .tkmain>header #tAllRead');return !!b&&b.checkVisibility()&&!document.querySelector('#vTalk .tkside #tAllRead')`), '1440 Inbox: ✓ Alles gelezen sits in the Inbox header while something is unread');
  check(await A.ev(`return !document.querySelector('#tNewSpace')?.checkVisibility()&&!document.querySelector('#talkIndex .tkinlinks')?.checkVisibility()`), '1440 Inbox: no standing Nieuwe ruimte or text links; + holds them');
  check(await A.ev(`return !!document.getElementById('tkInboxAdd')?.checkVisibility()`), '1440 Inbox: + is shown');
  await A.click('#tkInboxAdd');
  check(await A.until(`const b=[...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(x=>x.textContent);return b.length>1&&/liedje, afspraak, set of opname/i.test(b[0])&&b.some(t=>/Nieuw kanaal/.test(t))&&b.some(t=>/Nieuwe ruimte/.test(t))`), '1440 Inbox: + starts at the thing and offers a new channel and a space with another band');
  await A.ev(`document.querySelector('.pop.ctx [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await shots(B, 'inbox');

  // ---- the Waarover? line: once per person ----
  await A.go(`/overleg/${alg.id}`);
  check(await A.until(`return /Begin daar/.test(document.getElementById('tkThing')?.textContent||'')`), 'Algemeen: the first visit shows the Waarover? line');
  check(await A.until(`return (await (await fetch('/api/me/settings')).json())?.settings?.talkThingSeen===true`, 8000), 'Algemeen: the line is marked seen in the account', await A.ev(`return (await fetch('/api/me/settings')).text()`));
  await A.go('/overleg/inbox'); await A.until(`return !!document.querySelector('#talkIndex a.tkix')`);
  await A.go(`/overleg/${alg.id}`);
  await A.until(`return !!document.querySelector('#tConv .cvf textarea')`); await sleep(400);
  check(await A.ev(`return !document.getElementById('tkThing')`), 'Algemeen: the next visit has no line');

  // ---- the composer at 1440 ----
  await A.size(1440, 900); await sleep(250);
  const tools = await A.ev(`return [...document.querySelectorAll('#tConv .cvf [data-fmt]')].filter(b=>b.checkVisibility()).map(b=>b.dataset.fmt)`);
  check(JSON.stringify(tools) === JSON.stringify(['b', 'i', 'ul', 'link']), '1440 composer: bold, italic, list and link only', tools);
  check(await A.ev(`return !document.querySelector('#tConv .cvhint')?.textContent.trim()`), '1440 composer: no markdown help line');
  check(await A.ev(`return ['emoji','share','attpic','attfile'].every(a=>document.querySelector('#tConv .cvf [data-a='+a+']')?.checkVisibility())`), '1440 composer: emoji, photo, file and Delen… stay one click');
  await shots(A, 'algemeen');

  // ---- the composer at 390: one row ----
  await A.size(390, 844); await sleep(350);
  const geo = await A.ev(`const f=document.querySelector('#tConv .cvf'),ta=f.querySelector('textarea'),s=f.querySelector('.cvsend'),plus=f.querySelector('[data-a=attmenu]');
    const r=x=>x&&x.checkVisibility()?x.getBoundingClientRect():null;const [rt,rs,rp]=[r(ta),r(s),r(plus)];
    return {h:Math.round(f.querySelector('.cvbox').getBoundingClientRect().height),row:!!(rt&&rs&&rp)&&Math.abs(rp.bottom-rs.bottom)<12&&Math.abs(rt.bottom-rs.bottom)<12,
      hidden:['share','attpic','attfile'].every(a=>!f.querySelector('[data-a='+a+']')?.checkVisibility()),wide:document.documentElement.scrollWidth<=innerWidth+1}`);
  check(geo.row && geo.h <= 60 && geo.hidden && geo.wide, '390 composer: one row, + then the text field and send', geo);
  await A.click('#tConv .cvf [data-a=attmenu]');
  const items = await A.until(`const b=[...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(x=>x.textContent.trim());return b.length>=3&&b`);
  check(items && items.some(t => /Foto/.test(t)) && items.some(t => /Bestand/.test(t)) && items.some(t => /Delen/.test(t)), '390 composer: + offers a photo, a file and Delen…', items);
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>/Delen/.test(x.textContent)).click()`);
  check(await A.until(`return !!document.querySelector('.cvpop.cvshare')`), '390 composer: Delen… from + opens the picker');
  await A.ev(`document.querySelector('.cvpop.cvshare input')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.ev(`const t=document.querySelector('#tConv .cvf textarea').getBoundingClientRect();return t.bottom<=innerHeight+1&&t.width>=150`), '390 composer: the text field is wide enough and in reach');

  // ---- once per person: another device ----
  const A2 = await newPage(BASE);
  const { cookies } = await browserSend('Storage.getCookies', { browserContextId: A.ctx });
  await browserSend('Storage.setCookies', { cookies, browserContextId: A2.ctx });
  await A2.size(1440, 900); await A2.go(`/overleg/${alg.id}`);
  await A2.until(`return !!document.querySelector('#tConv .cvf textarea')`); await sleep(800);
  check(await A2.ev(`return !document.getElementById('tkThing')`), 'Algemeen: once per person, also on another device');
} catch (e) {
  check(false, 'overlegblik crashed: ' + (e?.stack || e));
}
finish();
