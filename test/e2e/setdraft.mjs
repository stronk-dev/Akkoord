// Browser test of a set's draft after the page went away mid-save (M74, Q32):
// every set edit is kept on the device until its save comes back.
//   - Left before the save went out: the set opens again with the edit still
//     unsaved; Afspelen saves it first, so Podium plays the band's revision and
//     Samen can start at once (before: Podium ran without the set's revision and
//     the Samen menu had no Samen starten).
//   - Left while the save was on its way (the band holds it, the answer never
//     came): the set opens without a conflict and without "Niet opgeslagen",
//     and the device forgets the draft (before: a conflict with its own save).
// usage: node test/e2e/setdraft.mjs <base> <invite>
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {ok:r.ok,status:r.status,j}`);
const song = (title, key) => `Title: ${title}\nArtist: Voorbeeld\nKey: ${key}\nTempo: 110\nDuur: 3:00\n\n[Couplet]\n${key} ${key}\nla la la\n`;
const drafts = p => p.ev(`return Object.keys(localStorage).filter(k=>k.startsWith('akkoord.set.draft.'))`);

try {
  const A = await page(BASE);
  await A.join(INV, 'Sanne');
  await A.size(1440, 900);
  await A.ev("localStorage.removeItem('akkoord.stage.auto')");
  const ids = [];
  for (const [t, k] of [['Havenlicht', 'G'], ['Lantaarn', 'D']]) ids.push((await api(A, 'POST', '/api/songs', { body: song(t, k) })).j.id);
  const set = (await api(A, 'POST', '/api/setlists', { name: 'Kroeg zaterdag', items: ids.map(song => ({ song })) })).j;
  check(set?.id, 'seed: a set of two songs', set);
  const target = async () => (await api(A, 'GET', '/api/setlists/' + set.id)).j?.targets ?? [];

  // Hold this page's set saves, in the page itself before the app loads (its band API goes through /api/b/{band}/ and a
  // service worker): 'delay' lets a save go after 1.5 s, 'swallow' lets the server answer and never passes it on.
  await A.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const real=window.fetch;window.__swallowed=0;
    window.fetch=async function(u,o){const mode=localStorage.getItem('e2e.setsave'),p=new URL(String(u&&u.url||u),location.href).pathname;
      if(mode&&(o&&o.method)==='PUT'&&p.endsWith('/setlists/${set.id}')){
        if(mode==='delay')await new Promise(r=>setTimeout(r,1500));
        else {await real.apply(this,arguments);window.__swallowed++;return new Promise(()=>{})}
      }
      return real.apply(this,arguments)}})()` });
  const hold = mode => A.ev(mode ? `localStorage.setItem('e2e.setsave',${JSON.stringify(mode)})` : `localStorage.removeItem('e2e.setsave')`);
  const open = async () => {
    await A.go('/setlijsten/' + set.id);
    return A.until(`return !!document.querySelector('#lMain [data-a=playall]')&&!!document.getElementById('lFillMin')`, 10000);
  };
  const leaveRightAfter = async minutes => {
    await A.type('#lFillMin', String(minutes)); // Vul aan tot is the set's own target: a band edit, saved after a moment
    check((await drafts(A)).length === 1, `${minutes} min: the edit is kept on the device before it is saved`, await drafts(A));
  };

  // ---------- left before the save went out ----------
  check(await open(), 'the set opens');
  await leaveRightAfter(60);
  await hold('delay');
  check(await open(), 'the set opens again after leaving mid-edit');
  check((await drafts(A)).length === 1 && !(await target()).includes(60), 'the edit is still only on the device', { drafts: await drafts(A), targets: await target() });
  await A.click('#lMain [data-a=playall]');
  check(await A.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/')`, 10000), 'Afspelen: the set runs on Podium');
  check((await target()).includes(60), 'Afspelen saved the edit first', await target());
  check(await A.until(`return !samen.hidden&&samen.dataset.mode==='start'`, 8000), 'Podium plays the band\'s revision: one tap on Samen starts leading',
    await A.ev(`return {mode:samen.dataset.mode,label:samen.textContent,state:document.getElementById('lState')?.textContent}`));
  await A.click('#samen');
  check(await A.until(`return samen.dataset.mode==='lead'`, 8000), 'Samen starts on the set', await A.ev('return samen.dataset.mode'));
  await A.ev(`const s=(await (await fetch('/api/live/sessions')).json())[0];if(s)await fetch('/api/live/sessions',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({action:'stop',session:s.session,base:s.seq})})`);

  // ---------- left while the save was on its way ----------
  await hold(null);
  check(await open(), 'the set opens for the second edit');
  check(await A.until(`return !document.querySelector('#lMain .banner [data-a=theirs]')`), 'no conflict before the second edit');
  await hold('swallow');
  await leaveRightAfter(75);
  check(await A.until('return window.__swallowed>0'), 'the save reached the band; its answer is held back');
  check((await target()).includes(75), 'the band holds the edit', await target());
  await hold(null);
  check(await open(), 'the set opens again after leaving mid-save'); // the held answer dies with the page
  await sleep(1200); // the draft check reads the set once more; a stale draft would show its conflict or schedule a save by now
  check(await A.ev(`return !document.querySelector('#lMain .banner [data-a=theirs]')`), 'no conflict with the device\'s own save',
    await A.ev(`return document.querySelector('#lMain .banner')?.textContent||''`));
  check(!/Niet opgeslagen/.test(await A.text('#lState')), 'the set does not say it is unsaved', await A.text('#lState'));
  check((await drafts(A)).length === 0, 'the device forgot the draft the band already has', await drafts(A));
  await A.click('#lMain [data-a=playall]');
  check(await A.until(`return !stage.hidden&&!samen.hidden&&samen.dataset.mode==='start'`, 8000), 'Podium: Samen can start at once',
    await A.ev(`return {mode:samen.dataset.mode,label:samen.textContent}`));
} catch (e) {
  check(false, 'setdraft: ' + e.message);
}
finish();
