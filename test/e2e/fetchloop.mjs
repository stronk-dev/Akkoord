// ROB-0 and ROB-6: a view that loads what it draws must not ask again and again
// when the answer fails (offline, a 404, a 5xx), and a song deleted by a
// bandmate while you edit it stops saving, says who deleted it and offers to
// keep the text. The page's own fetch is wrapped: it counts every request and
// fails the paths in window.__fail at once, as offline does.
// usage: node test/e2e/fetchloop.mjs <baseURL> <invite Anna> <invite Pim>   (SHOTS=dir for screenshots)
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two] = process.argv.slice(2);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch('${path}',{method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});
  const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j}`);
const nav = (p, path) => p.ev(`history.pushState(null,'',${JSON.stringify(path)});dispatchEvent(new PopStateEvent('popstate'))`);
const WRAP = `(()=>{const f=window.fetch.bind(window);window.__n=[];window.__all=[];window.__fail=/\\/comments(\\?|$)|\\/convs\\?kind=channel/;
  window.fetch=(u,o)=>{const s=String(u&&u.url||u),m=(o&&o.method||'GET').toUpperCase();window.__n.push(m+' '+s);window.__all.push(m+' '+s);
  if(window.__fail&&window.__fail.test(m+' '+s))return Promise.reject(new TypeError('Failed to fetch'));return f(u,o)}})()`;
/** Requests matching re in the next ms milliseconds. */
const asked = async (p, re, ms) => { await p.ev('window.__n.length=0'); await sleep(ms); return p.ev(`return window.__n.filter(x=>${re}.test(x)).length`) };
const edit = async (p, id) => {
  await p.go('/liedjes/' + id);
  await p.until('return !!pEdit.offsetWidth && document.getElementById("src").value.length>0', 10000);
  if (await p.ev('return !document.getElementById("src").offsetWidth')) await p.click('#pEdit');
  return p.until('return !!document.getElementById("src").offsetWidth && edSaved.textContent.startsWith("Bewaard")', 10000);
};
const typeMore = (p, more) => p.ev(`const t=document.getElementById('src');t.focus();t.setRangeText(${JSON.stringify(more)},t.value.length,t.value.length,'end');t.dispatchEvent(new Event('input',{bubbles:true}))`);

try {
  const A = await page(base), B = await page(base);
  await A.join(one, 'Anna'); await B.join(two, 'Pim');
  await B.send('Page.addScriptToEvaluateOnNewDocument', { source: WRAP });
  await A.size(1440, 900); await B.size(1440, 900);
  const mk = async title => (await call(A, 'POST', '/api/songs', { body: `Title: ${title}\nKey: C\n\n[Couplet]\nC       G\nla la lente\n` })).j.id;
  const s1 = await mk('Eerste stap'), s2 = await mk('Weg ermee'), s3 = await mk('Ook weg');

  // ROB-0 loop B: the remarks of the Tekst tab cannot be read; the tab asks once, not in a loop.
  check(await edit(B, s1), 'editor open on the text', await B.ev('return location.pathname+" "+edSaved.textContent'));
  await sleep(800);
  check(await B.until(`return window.__all.some(x=>/\\/comments/.test(x))`, 8000), 'remarks: the tab did ask (and the read failed)');
  const remarks = await asked(B, '/comments/', 4000);
  check(remarks <= 2, `remarks: at most two reads in 4 s with every read failing (saw ${remarks})`);

  // ROB-0 loop A: a bandmate's dot points at a channel whose title cannot be read.
  const ch = (await call(A, 'POST', '/api/convs', { kind: 'channel', title: 'Repetitiepraat' })).j;
  check(!!ch?.id, 'setup: a channel', ch);
  await nav(B, '/liedjes');
  await A.go('/overleg/' + ch.id);
  check(await B.until(`const h=document.getElementById('here');return !!h&&!h.hidden&&h.getAttribute('aria-label')?.includes('Anna')`, 15000), 'presence: Anna shows on Pim\'s page',
    await B.ev(`return document.getElementById('here')?.outerHTML?.slice(0,300)`));
  await nav(B, '/setlijsten'); await nav(B, '/liedjes');
  check(await B.until(`return window.__all.some(x=>/convs\\?kind=channel/.test(x))`, 8000), 'presence: the title was asked (and the read failed)');
  const titles = await asked(B, '/convs\\?kind=channel/', 4000);
  check(titles <= 3, `presence: at most three title reads in 4 s with every read failing (saw ${titles})`);
  await B.ev('window.__fail=null');

  // ROB-6: Anna deletes the song Pim has open; Pim's next save says so and stops.
  check(await edit(B, s2), 'editor open on the song Anna will delete');
  check((await call(A, 'DELETE', '/api/songs/' + s2)).status === 204, 'Anna deletes it');
  await sleep(1200); // the live event names who deleted it
  await typeMore(B, '\nmijn nieuwe regel\n');
  check(await B.until(`const n=document.getElementById('goneNote');return !!n&&!n.hidden&&n.textContent.includes('Anna heeft dit liedje verwijderd')`, 10000), 'the note says the song is gone and who deleted it',
    await B.ev(`return [document.getElementById('goneNote')?.textContent, document.getElementById('sStatus')?.textContent]`));
  check(await B.ev(`return !document.getElementById('sStatus').textContent.includes('Offline')`), 'no "Offline?" status');
  check(await B.ev(`return [...document.querySelectorAll('#goneNote [data-gone]')].map(b=>b.dataset.gone).join()==='new,device,copy'`), 'the note offers a new song, this device and a copy');
  const puts = await asked(B, `/^PUT .*\\/songs\\/${s2}$/`, 11000);
  check(puts === 0, `no retry loop: ${puts} saves to the deleted song in 11 s`);
  check(await B.ev(`return Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.draft.')&&k.endsWith('.${s2}')&&localStorage.getItem(k).includes('mijn nieuwe regel'))`), 'the draft stays on the device');
  const inView = `const n=document.getElementById('goneNote'),r=n.getBoundingClientRect(),b=n.querySelector('.pri').getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth+1&&b.height>=32`;
  check(await B.ev(inView), 'the note and its buttons fit at 1440');
  if (SHOTS) { await B.ev(`document.getElementById('goneNote').scrollIntoView({block:'center'})`); await sleep(300); await B.shot(`${SHOTS}/fetchloop-gone-1440.png`) }
  await B.size(390, 844); await sleep(400);
  check(await B.ev(inView), 'the note and its buttons fit at 390');
  if (SHOTS) { await B.ev(`document.getElementById('goneNote').scrollIntoView({block:'center'})`); await sleep(300); await B.shot(`${SHOTS}/fetchloop-gone-390.png`) }
  await B.size(1440, 900);
  await B.click('#goneNote [data-gone=new]');
  check(await B.until(`return /\\/liedjes\\/\\d+$/.test(location.pathname)&&!location.pathname.endsWith('/liedjes/${s2}')&&document.getElementById('goneNote').hidden`, 8000), 'saved as a new song: its own address, the note gone',
    await B.ev(`return [location.pathname, document.getElementById('goneNote').hidden, document.getElementById('goneNote').textContent, document.getElementById('sStatus')?.textContent, edSaved.textContent]`));
  const nid = +(await B.ev('return location.pathname.split("/").pop()'));
  const doc = (await call(A, 'GET', '/api/songs/' + nid)).j;
  check(doc?.body?.includes('mijn nieuwe regel') && doc.body.includes('Weg ermee'), 'the band has the new song with Pim\'s text', doc?.body);
  check(await B.ev(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.draft.')&&k.endsWith('.${s2}'))`), 'the old draft is gone once kept');

  // ROB-6, flushDrafts: an edit left offline on a song deleted meanwhile becomes a song on this device.
  check(await edit(B, s3), 'editor open on the third song');
  await B.ev(`window.__fail=/^PUT .*\\/songs\\/${s3}$/`);
  await typeMore(B, '\nofflineregel\n');
  check(await B.until(`return Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.draft.')&&k.endsWith('.${s3}')&&localStorage.getItem(k).includes('offlineregel'))`, 10000), 'offline: the edit waits as a draft');
  await nav(B, '/liedjes/' + nid);
  await B.until(`return document.getElementById('src').value.includes('mijn nieuwe regel')`, 8000);
  check((await call(A, 'DELETE', '/api/songs/' + s3)).status === 204, 'Anna deletes the third song meanwhile');
  await B.ev(`window.__fail=null; dispatchEvent(new Event('online'))`);
  check(await B.until(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.draft.')&&k.endsWith('.${s3}'))&&JSON.parse(localStorage.getItem('akkoord.songs.v1')||'[]').some(s=>s.body.includes('offlineregel'))`, 10000),
    'back online: the draft became a song on this device, not retried', await B.ev(`return Object.keys(localStorage).filter(k=>k.includes('draft'))`));
  const again = await asked(B, `/^PUT .*\\/songs\\/${s3}$/`, 3000);
  await B.ev(`dispatchEvent(new Event('online'))`); await sleep(500);
  check(again === 0 && await B.ev(`return !window.__n.some(x=>/^PUT .*\\/songs\\/${s3}$/.test(x))`), 'and is not sent again');
} catch (e) { finish(e) }
finish();
