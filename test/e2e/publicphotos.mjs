// Browser test of photos of the night on the public band page (DESIGN §6.6
// "Photos of the night", docs/SESSION_PHOTOS.md §3):
//   - Anna (lid) opens a night's album, taps Op de bandpagina, picks three
//     shared photos; the button stays grey until the tick; one photo is
//     "Ook anderen, vraag het ze" and gets a consent link for Sanne;
//   - the album shows Openbaar / Wacht op Sanne and the line under the
//     header; Bas (lid) and Ivo (invaller) get one bell notice that opens
//     the album; Ivo cannot pick;
//   - signed out: the night's page (no script, Sta jij hierop?), the band
//     page's block, the link preview as the WhatsApp crawler sees it (an
//     absolute og:image, a JPEG of at least 600×315 under 300 KB) and the
//     consent link's preview (no image); opening the consent link answers
//     nothing, Ja, mag openbaar puts the photo live;
//   - Sta jij hierop? without an account: the photo stays, the band is told,
//     Anna sees Verzoek om weghalen in the lightbox and taps Laten staan;
//   - Bas takes one down: gone from the public page at once, Weggehaald door
//     Bas, only Bas sees Terugzetten;
//   - phone (390) and desktop (1440): no sideways scrolling on the album,
//     the picker, the night's page and the consent page.
// usage: node test/e2e/publicphotos.mjs <baseURL> <invite> <direct1> <direct2> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, D1, D2, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const NIGHT = 'n2026-12-12_avond_0';
const WHATSAPP = 'WhatsApp/2.23.20.0 A';
const fits = (p, w) => p.ev(`return document.documentElement.scrollWidth<=${w}`);
// A server page opened like a link from a chat (no app boot to wait for).
async function plain(p, url) {
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url });
  await sleep(300);
  await p.until(`return document.readyState==='complete'`);
}
// The width and height of a baseline or progressive JPEG (its SOF marker).
function jpegSize(b) {
  for (let i = 2; i < b.length - 9;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}
const ogOf = html => Object.fromEntries([...html.matchAll(/<meta property="og:([a-z:]+)" content="([^"]*)"/g)].map(m => [m[1], m[2].replaceAll('&amp;', '&')]));

// Upload one canvas photo to the night and complete it (as the album's drop does).
const UPLOAD = (name, hue) => `
  const c=document.createElement('canvas');c.width=1600;c.height=1000;const g=c.getContext('2d');
  for(let i=0;i<400;i++){g.fillStyle='hsl('+(${hue}+i%60)+' 70% '+(30+i%40)+'%)';g.fillRect((i*37)%1600,(i*53)%1000,120,90)}
  g.fillStyle='#fff';g.font='bold 140px sans-serif';g.fillText(${JSON.stringify(name)},60,220);
  const b=new Uint8Array(await (await new Promise(r=>c.toBlob(r,'image/jpeg',0.92))).arrayBuffer());
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  let it=await (await fetch('/api/media',{method:'POST',headers:H,body:JSON.stringify({night:'${NIGHT}',name:${JSON.stringify(name + '.jpg')},size:b.length,client_key:${JSON.stringify(name)}})})).json();
  await fetch('/api/media/'+it.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  it=await (await fetch('/api/media/'+it.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
  return it.id`;

try {
  const A = await newPage(BASE), B = await newPage(BASE), I = await newPage(BASE);
  await A.join(INV, 'Anna'); await B.join(D1, 'Bas'); await I.join(D2, 'Ivo');
  const ivo = (await call(I, 'GET', '/api/me')).j.id;
  check((await call(A, 'PUT', `/api/members/${ivo}/tier`, { tier: 'invaller' })).status < 300, 'setup: Ivo is invaller');
  for (const n of ['Anna', 'Bas']) cli('trust', '-account', acct(n), '-lift-probation');
  const pg = await call(A, 'PUT', '/api/band/page', { public: { on: true, bio: true } });
  check(pg.status === 200 && pg.j.public.photos === true, 'setup: the public band page is on, with the photos block', pg.j?.public);
  const slug = pg.j.public.slug;
  const ids = [];
  for (const [n, hue] of [['podium', 10], ['zaal', 140], ['dansvloer', 260]]) ids.push(await A.ev(UPLOAD(n, hue)));
  check(await A.until(`const l=await (await fetch('/api/media?night=${NIGHT}')).json();return [...(l.items||[]),...(l.tray||[])].filter(i=>i.state==='ready').length===3`, 60000), 'setup: three photos ready');
  check((await call(A, 'POST', '/api/media/share', { ids })).status === 200, 'setup: shared with the band');

  // ----- Anna picks -----
  await A.go(`/opnames/album/${NIGHT}`);
  check(await A.until(`return !!document.querySelector('.malb [data-pubm="pick"]')`, 10000), 'the album has Op de bandpagina for a lid');
  await A.click('.malb [data-pubm="pick"]');
  check(await A.until(`return document.querySelectorAll('#pubPicker [data-pk]').length===3`), 'the picker lists the three shared photos');
  check(await A.ev(`return document.querySelector('#pubPicker [data-go]').disabled`), 'Openbaar zetten is grey before anything is picked');
  for (const id of ids) await A.click(`#pubPicker [data-pk="${id}"]`);
  check(await A.ev(`return document.querySelector('#pubPicker [data-pub-count]').textContent.includes('3')&&document.querySelector('#pubPicker [data-all="band"]').getAttribute('aria-pressed')==='true'`), 'three picked, Alleen wij for all');
  check(await A.ev(`return document.querySelector('#pubPicker legend').textContent.includes('Wie staat er herkenbaar op?')`), 'the one question per photo');
  await A.click(`#pubPicker [data-cycle="${ids[2]}"]`); await A.click(`#pubPicker [data-cycle="${ids[2]}"]`);
  check(await A.ev(`return document.querySelector('#pubPicker [data-cycle="${ids[2]}"]').textContent.includes('Vraag het ze')`), 'the third photo: Ook anderen, vraag het ze');
  check(await A.ev(`return document.querySelector('#pubPicker [data-go]').disabled`), 'still grey without the tick');
  await A.size(390, 844); await sleep(200);
  check(await fits(A, 390), 'phone: the picker fits');
  await A.size(1440, 900);
  await A.ev(`const c=document.querySelector('#pubPicker [name=rights]');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`return !document.querySelector('#pubPicker [data-go]').disabled`), 'the tick enables Openbaar zetten');
  await A.type('#pubPicker [name=caption]', 'Volle zaal in De Kroeg');
  await A.click('#pubPicker [data-go]');
  check(await A.until(`return !!document.querySelector('#pubAsk [name=label]')`), 'a photo that needs a yes opens Voor wie?');
  check(await A.ev(`return document.querySelector('#pubAsk').textContent.includes('kind')`), 'the sheet says to send a child’s link to a parent');
  await A.type('#pubAsk [name=label]', 'Sanne');
  await A.click('#pubAsk [data-make]');
  const consent = await A.until(`return document.querySelector('#pubAsk [data-ask-url]')?.textContent`);
  check(/\/toestemming\/[A-Za-z0-9_-]{20}$/.test(consent ?? ''), 'a consent link to copy or share', consent);
  check(await A.ev(`return document.querySelector('#pubAsk').textContent.includes('14 dagen')&&!!document.querySelector('#pubAsk [data-copy]')`), 'Werkt 14 dagen, Kopieer link');
  await A.ev(`document.querySelector('#pubAsk [data-close]').click()`);
  check(await A.until(`return document.querySelectorAll('.malb .mpub-on').length===2&&document.querySelectorAll('.malb .mpub-wait').length===1`), 'badges: two Openbaar, one Wacht op Sanne');
  check(await A.until(`const l=document.querySelector('.malb [data-pub-line]')?.textContent||'';return l.includes("2 foto's openbaar")&&l.includes('1 wacht op Sanne')&&!!document.querySelector('.malb [data-pubm-view]')`), "the line: 2 foto's openbaar · 1 wacht op Sanne · Bekijk de pagina");
  const nightURL = await A.ev(`return document.querySelector('.malb [data-pubm-view]').getAttribute('href')`);
  check(/^\/p\/[a-z0-9-]+\/avond\/[A-Za-z0-9]{10}$/.test(nightURL), 'the night has its own page', nightURL);

  // ----- the band hears it in the bell -----
  for (const [p, who] of [[B, 'Bas'], [I, 'Ivo']]) {
    const n = await p.until(`const ns=await (await fetch('/api/notices')).json();return ns.find(n=>n.kind==='fotos'&&n.what==='pub')`);
    check(n && n.count === 2 && n.by === 'Anna' && n.night === NIGHT, `${who} gets one bell notice`, n);
  }
  await B.go('/');
  await B.click('#noticeBtn');
  check(await B.until(`return [...document.querySelectorAll('.ntl button[data-n]')].some(b=>/Anna zette 2 foto's van .+ op de bandpagina/.test(b.textContent))`), 'the bell reads “Anna zette 2 foto’s van … op de bandpagina”');
  await B.ev(`[...document.querySelectorAll('.ntl button[data-n]')].find(b=>/Anna zette 2 foto/.test(b.textContent)).click()`);
  check(await B.until(`return location.pathname.endsWith('/opnames/album/${NIGHT}')&&document.querySelectorAll('.malb .mpub-on').length===2`, 10000), 'tapping it opens the album with the public photos marked');
  await I.go(`/opnames/album/${NIGHT}`);
  check(await I.until(`return document.querySelectorAll('.malb .mpub-on').length===2`, 10000) && await I.ev(`return !document.querySelector('[data-pubm="pick"]')`), 'Ivo (invaller) sees the badges but cannot pick');

  // ----- outside: the crawler and a visitor without account -----
  const html = await (await fetch(BASE + nightURL, { headers: { 'User-Agent': WHATSAPP } })).text();
  const og = ogOf(html);
  check(!html.includes('<script') && og.title?.includes('Wolven') && og.image?.startsWith(BASE + nightURL + '/'), 'WhatsApp: an absolute og:image, the band in og:title, no script', og);
  const img = await fetch(og.image, { headers: { 'User-Agent': WHATSAPP } });
  const buf = Buffer.from(await img.arrayBuffer()), dim = jpegSize(buf);
  check(img.status === 200 && img.headers.get('content-type') === 'image/jpeg' && dim && dim.w >= 600 && dim.h >= 315 && buf.length < 300 * 1024 && !buf.includes('Exif'), 'the preview image: a JPEG of at least 600×315, under 300 KB, no metadata', { status: img.status, dim, kb: Math.round(buf.length / 1024) });
  const ch = await (await fetch(consent, { headers: { 'User-Agent': WHATSAPP } })).text();
  check(!ch.includes('og:image') && ogOf(ch).title?.includes('vraagt of een foto openbaar mag'), 'the consent link’s preview: no image', ogOf(ch));
  check((await call(A, 'GET', `/api/media/pagina?night=${NIGHT}`)).j.photos.find(p => p.id === ids[2]).state === 'wait', 'the crawler opening the link answered nothing');

  const V = await newPage(BASE);
  await plain(V, consent);
  check(await V.until(`return !!document.getElementById('consentYesBtn')&&!document.querySelector('script')&&document.querySelectorAll('main img').length===1`), 'Sanne sees only her photo and two buttons');
  await V.size(390, 844); await sleep(200);
  check(await fits(V, 390), 'phone: the consent page fits');
  await V.ev(`document.getElementById('consentYesBtn').click()`);
  check(await V.until(`return !!document.getElementById('consentYes')&&!!document.getElementById('consentReqBtn')`), 'Ja, mag openbaar: thanks, and afterwards only a request');
  check(await A.until(`return document.querySelectorAll('.malb .mpub-on').length===3`), 'live: Anna’s album shows three Openbaar');

  // A photo shows on the public page once its public copy (location removed) is made; on a busy runner that job
  // can finish after the album says Openbaar. The page has no script, so it is opened again until all three are there.
  let three = false;
  for (const t0 = Date.now(); !three && Date.now() - t0 < 30000;) {
    await plain(V, BASE + nightURL);
    three = !!await V.until(`return document.querySelectorAll('main [data-weg]').length===3&&!document.querySelector('script')`, 3000);
  }
  check(three, 'the night’s page: three photos, each with Sta jij hierop?, no script', await V.ev(`return document.querySelectorAll('main [data-weg]').length`));
  check(await fits(V, 390), 'phone: the night’s page fits');
  await V.size(1440, 900); await sleep(200);
  check(await fits(V, 1440), 'desktop: the night’s page fits');
  await plain(V, `${BASE}/p/${slug}`);
  check(await V.until(`return !!document.querySelector('#fotos a[href="${nightURL}"]')`), 'the band page has Foto’s van de avond');

  // ----- Sta jij hierop? -----
  await plain(V, BASE + nightURL);
  await V.ev(`document.querySelector('main [data-weg]').click()`);
  await V.until(`return !!document.getElementById('reqForm')`);
  await sleep(4500); // the form token's minimum age
  await V.ev(`document.querySelector('#reqForm [name=message]').value='Ik sta vooraan';document.querySelector('#reqForm button[type=submit]').click()`);
  check(await V.until(`return location.search.includes('verzoek=verstuurd')`), 'the request is sent');
  check((await fetch(BASE + nightURL + '/1.jpg')).status === 200, 'the photo stays up');
  check(await B.until(`const ns=await (await fetch('/api/notices')).json();return ns.some(n=>n.kind==='fotos'&&n.what==='req'&&n.excerpt==='Ik sta vooraan')`), 'the band is told, with the message');
  await A.go(`/opnames/album/${NIGHT}`);
  check(await A.until(`return document.querySelectorAll('.malb .mpub-req').length===1`, 10000), 'Anna’s album: Verzoek om weghalen');
  await A.ev(`document.querySelector('.malb .mpub-req').closest('.mtile').querySelector('[data-m="open"]').click()`);
  check(await A.until(`return !!document.querySelector('dialog.mlb [data-pubm="staan"]')&&document.querySelector('dialog.mlb .mpubreq').textContent.includes('Ik sta vooraan')`), 'the lightbox: the message, Weghalen and Laten staan');
  await A.click('dialog.mlb [data-pubm="staan"]');
  check(await A.until(`return !document.querySelector('dialog.mlb [data-pubm="staan"]')&&!!document.querySelector('dialog.mlb [data-pubm="down"]')`), 'Laten staan: the mark goes, the photo stays');
  await A.ev(`document.querySelector('dialog.mlb [data-m="lbclose"]').click()`);

  // ----- Bas takes one down -----
  await B.go(`/opnames/album/${NIGHT}`);
  await B.until(`return document.querySelectorAll('.malb .mpub-on').length===3`, 10000);
  await B.ev(`document.querySelector('.malb .mpub-on').closest('.mtile').querySelector('[data-m="open"]').click()`);
  await B.until(`return !!document.querySelector('dialog.mlb [data-pubm="down"]')`);
  await B.click('dialog.mlb [data-pubm="down"]');
  check(await B.until(`return !!document.querySelector('dialog.mlb [data-pubm="back"]')`), 'Bas: Haal van de bandpagina, then only he sees Terugzetten');
  const gone = await call(A, 'GET', `/api/media/pagina?night=${NIGHT}`);
  const off = gone.j.photos.find(p => p.state === 'off');
  check(off && (await fetch(`${BASE}${nightURL}/${off.pos}.jpg`)).status === 404, 'gone from the public page at once');
  check(await A.until(`return document.querySelector('.malb .mpub-off')?.textContent.includes('Weggehaald door Bas')`), 'Anna’s album: Weggehaald door Bas');
  await A.ev(`document.querySelector('.malb .mpub-off').closest('.mtile').querySelector('[data-m="open"]').click()`);
  check(await A.until(`return !!document.querySelector('dialog.mlb [data-pub-lb]')`) && await A.ev(`return !document.querySelector('dialog.mlb [data-pubm="back"]')`), 'Anna cannot put it back');
  await A.ev(`document.querySelector('dialog.mlb [data-m="lbclose"]').click()`);
  await A.size(390, 844); await sleep(300);
  check(await fits(A, 390), 'phone: the album with badges fits');
  await A.size(1440, 900);
  finish();
} catch (e) { finish(e) }
