// Browser test of Klaar after a few rehearsal plays (M24; leader 25 Dec,
// A2 R1-5 "Programma telt mee"):
//   - a song played at three rehearsals (Gespeeld) is Klaar, and its status
//     menu says so with the count; one played at two says the band's rule;
//   - a lid sets the number from the status menu (Klaar na 3 repetities →
//     Na 2 repetities): the second song becomes Klaar, with one-tap undo;
//   - an invaller reads the rule but gets no setting;
//   - screens at 390 and 1440, light and dark.
// usage: node test/e2e/klaarna.mjs <base> <invite> <second invite> (screenshots: E2E_SHOTS)
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, SECOND] = process.argv.slice(2), SHOTS = process.env.E2E_SHOTS;
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {ok:r.ok,status:r.status,j}`);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d) };
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/klaarna-${name}.png`); await dark(p, true); await sleep(300); await p.shot(`${SHOTS}/klaarna-${name}-dark.png`); await dark(p, false) } };
const song = (title, key) => `Title: ${title}\nArtist: Voorbeeld\nKey: ${key}\n\n[Couplet]\n${key} ${key}\nla la la\n`;
const menuLine = `return document.querySelector('.pop .ctxi .mi-l')?.textContent||''`;
const closeMenus = p => p.ev(`for(let i=0;i<3;i++)(document.querySelector('.pop')||document).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);

try {
  const A = await page(BASE), V = await page(BASE);
  await A.join(INV, 'Sanne'); await V.join(SECOND, 'Vera Voorbeeld');
  await A.size(1440, 900); await V.size(390, 844);
  const vera = (await api(V, 'GET', '/api/me')).j.id;
  check((await api(A, 'PUT', `/api/members/${vera}/tier`, { tier: 'invaller' })).status < 300, 'seed: Vera is an invaller of the band');
  const ids = {};
  for (const [t, k] of [['Havenlicht', 'G'], ['Lantaarn', 'D']]) ids[t] = (await api(A, 'POST', '/api/songs', { body: song(t, k) })).j.id;
  for (const [n, songs] of [[20, [ids.Havenlicht, ids.Lantaarn]], [13, [ids.Havenlicht, ids.Lantaarn]], [6, [ids.Havenlicht]]]) {
    const r = await api(A, 'POST', '/api/played', { day: ago(n), kind: 'repetitie', items: songs.map(s => ({ song: s })) });
    check(r.ok, `seed: Gespeeld, rehearsal ${n} days ago`, r.status);
  }
  const stw = id => `return document.querySelector('#sList [data-k="b${id}"] .stw')?.dataset.st||''`;

  // ---------- three rehearsals: Klaar, said with the count ----------
  await A.go('/liedjes');
  check(await A.until(`${stw(ids.Havenlicht).replace('return ', 'return (')})==='klaar'`), 'Havenlicht, played at three rehearsals, is Klaar', await A.ev(stw(ids.Havenlicht)));
  check(await A.ev(stw(ids.Lantaarn)) !== 'klaar', 'Lantaarn, played at two, is not', await A.ev(stw(ids.Lantaarn)));
  await A.click(`#sList [data-song-menu="${ids.Havenlicht}"]`);
  check(/^Vanzelf: 3× gespeeld op repetities, laatst /.test(await A.until(menuLine)), 'the status menu says three rehearsals and the last one', await A.ev(menuLine));
  check(/op 3 repetities speelden/.test(await A.ev(`return document.querySelector('.pop .ctxi .mi-l .small')?.textContent||''`)), 'the rule under it names the band\'s number');
  check(await A.ev(`return document.querySelector('.pop [data-a=klaar-after]')?.textContent.includes('Klaar na 3 repetities')`), 'a lid sees Klaar na 3 repetities');
  await shot(A, 'menu-1440');
  await closeMenus(A); await sleep(200);

  // ---------- a lid sets two ----------
  await A.click(`#sList [data-song-menu="${ids.Lantaarn}"]`);
  await A.until(`return !!document.querySelector('.pop [data-a=klaar-after]')`);
  await A.click('.pop [data-a=klaar-after]');
  check(await A.until(`return document.querySelectorAll('.pop').length>1&&[...document.querySelectorAll('.pop')].pop().textContent.includes('Na 2 repetities')`), 'the choices open beside it');
  await shot(A, 'choices-1440');
  await A.ev(`[...[...document.querySelectorAll('.pop')].pop().querySelectorAll('button')].find(b=>b.textContent.includes('Na 2 repetities')).click()`);
  check(await A.until(`${stw(ids.Lantaarn).replace('return ', 'return (')})==='klaar'`, 8000), 'Lantaarn, played at two, is now Klaar', await A.ev(stw(ids.Lantaarn)));
  check(/Voor de band: een liedje is Klaar na 2 repetities/.test(await A.until(`return document.querySelector('.toast')?.textContent||''`)), 'the toast says it is for the band', await A.ev(`return document.querySelector('.toast')?.textContent||''`));
  await A.click(`#sList [data-song-menu="${ids.Lantaarn}"]`);
  check(/^Vanzelf: 2× gespeeld op repetities/.test(await A.until(menuLine)), 'Lantaarn says why', await A.ev(menuLine));
  await closeMenus(A);
  check((await api(A, 'GET', '/api/songs')).j.find(s => s.id === ids.Lantaarn)?.status_from?.need === 2, 'the band number is 2 on the server');

  // ---------- an invaller reads the rule, gets no setting ----------
  await V.go('/liedjes');
  check(await V.until(`${stw(ids.Lantaarn).replace('return ', 'return (')})==='klaar'`, 8000), 'invaller 390: Lantaarn is Klaar for everyone');
  await V.click(`#sList [data-song-menu="${ids.Havenlicht}"]`);
  check(/^Vanzelf: 3× gespeeld op repetities/.test(await V.until(menuLine)), 'invaller 390: reads why');
  check(!(await V.ev(`return !!document.querySelector('.pop [data-a=klaar-after]')`)), 'invaller 390: no setting');
  check(await V.ev(`return document.documentElement.scrollWidth<=innerWidth`), 'invaller 390: nothing scrolls sideways');
  await shot(V, 'menu-invaller-390');
  await closeMenus(V);

  // ---------- 390, lid ----------
  await A.size(390, 844);
  await A.go('/liedjes');
  await A.until(`return !!document.querySelector('#sList [data-song-menu="${ids.Lantaarn}"]')`);
  await A.click(`#sList [data-song-menu="${ids.Lantaarn}"]`);
  await A.until(`return !!document.querySelector('.pop [data-a=klaar-after]')`);
  check(await A.ev(`return document.querySelector('.pop [data-a=klaar-after]').textContent.includes('Klaar na 2 repetities')`), 'lid 390: Klaar na 2 repetities');
  await A.ev(`document.querySelector('.pop [data-a=klaar-after]').scrollIntoView({block:'center'})`);
  await A.click('.pop [data-a=klaar-after]');
  check(await A.until(`return [...document.querySelectorAll('.pop')].pop().textContent.includes('Alleen na een optreden')`), 'lid 390: the choices open');
  check(await A.ev(`const r=[...document.querySelectorAll('.pop')].pop().getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1`), 'lid 390: the choices fit the screen');
  await shot(A, 'choices-390');
  await closeMenus(A);
} catch (e) { check(false, String(e?.stack || e)) }
finish();
