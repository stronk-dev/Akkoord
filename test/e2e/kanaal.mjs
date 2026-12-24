// Browser test of a band's channel (DESIGN §7.0.5, P3): a lid writes a post
// as the band under Berichten van de band on the band's page; a musician of another band,
// on probation, replies at once (a link waits); the other lid hears of it in
// the bell, hides the reply (others see "Verborgen door de band", its writer
// the text) and switches replies off in one tap; the aanhang reply while it
// is on and report the post (Melden). No counts in the channel's JSON. A post
// for "Iedereen, ook zonder account" gets a public page once the band page is
// on (U47), and opens signed out without script.
// Screenshots at 1440 and 390.
// usage: node test/e2e/kanaal.mjs <baseURL> <invite (new band)> <invite2 (same band, direct)> <invite3 (another band)>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';
const [BASE, INV1, INV2, INV3] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:JSON.stringify(${JSON.stringify(body)})`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`;
const fits = `return document.documentElement.scrollWidth<=innerWidth+1`;
const toast = `return document.getElementById('toast')?.textContent||''`;

// invite: as in release.mjs (a lid makes an aanhang link, the lid lets the person in).
async function invite(A, P, tier, name) {
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('input[name=invTier][value=${tier}]')`);
  await A.ev(`document.querySelector('input[name=invTier][value=${tier}]').click()`);
  await A.ev(`document.querySelector('#bMsg')&&(document.querySelector('#bMsg').hidden=true)`);
  await A.click('[data-b=inv]');
  const link = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.querySelector('a')?.getAttribute('href')`);
  await P.send('Page.bringToFront');
  await P.go(link);
  await P.until(`return !document.querySelector('#inbName').hidden`);
  await P.type('#inbName', name); await P.age16(); await P.click('#inbA .pri');
  const pin = await P.until(`return document.querySelector('#inbT .plate')?.textContent`);
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return [...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)})`);
  await A.ev(`[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)}).querySelector('[data-allow]').click()`);
  await P.send('Page.bringToFront');
  await P.until(`return document.getElementById('who')?.textContent.includes(${JSON.stringify(name)})`, 9000);
}

async function shot(P, name) {
  if (!SHOTS) return;
  for (const w of [1440, 390]) {
    await P.send('Page.bringToFront');
    await P.size(w, w === 390 ? 844 : 1000);
    await sleep(250);
    check(await P.ev(fits), `${name} fits at ${w}`);
    await P.shot(`${SHOTS}/kanaal-${name}-${w}.png`);
  }
  await P.size(1280, 900);
}

const replyLi = text => `return [...document.querySelectorAll('#knReplyList [data-reply]')].find(li=>li.textContent.includes(${JSON.stringify(text)}))`;

try {
  const A = await newPage(BASE), B = await newPage(BASE), O = await newPage(BASE), F = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas'); await O.join(INV3, 'Olga');
  for (const P of [A, B, O, F]) await P.size(1280, 900);
  await invite(A, F, 'aanhang', 'Fan');
  check((await F.ev(req('GET', '/api/me'))).j?.tier === 'aanhang', 'the fan is aanhang');
  await A.ev(req('PUT', '/api/directory/profile', { listed: true, city: 'Utrecht' }));

  // ----- Anna writes a post as the band under Berichten van de band -----
  await A.send('Page.bringToFront');
  await A.go('/scene/bands/1');
  check(await A.until(`return !!document.querySelector('#knChannel [href$="#knCompose"]')&&!document.querySelector('#knCompose')`), 'the Scene card links back to the band composer');
  await A.click('#knChannel [href$="#knCompose"]');
  check(await A.until(`return document.querySelector('#knCompose textarea')`, 8000), 'a lid sees the composer under Berichten van de band');
  check(await A.ev(`return document.getElementById('knAudience').value==='aanhang'`),'a new message starts at the narrowest available audience');
  await A.type('#knAudience','scene');
  await A.type('#knCompose textarea', 'Wie komt er zaterdag naar de open repetitie?');
  check(await A.ev(`return document.querySelector('#knCompose [name=as_band]').checked`), 'as the band by default');
  await A.click('#knSend');
  check(await A.until(`return document.querySelector('#bkPosts li')?.textContent.includes('open repetitie')`, 8000), 'the post is on the channel');
  check(await A.ev(`return document.querySelector('#bkPosts li .knmeta b').textContent`) === 'Kanaalband', 'it reads as the band, no member name');
  await shot(A, 'channel');
  const post = await A.ev(`return +document.querySelector('#bkPosts li').dataset.post`);
  check(post > 0, 'post id', post);

  // ----- Olga (another band, a new account) replies at once -----
  await O.send('Page.bringToFront');
  await O.go('/scene/bands/1');
  check(await O.until(`return document.querySelector('#knPosts li .knopen')`, 8000), 'another band sees the post');
  check(!(await O.ev(`return !!document.getElementById('knCompose')`)), 'and no composer');
  const ch = await O.ev(req('GET', '/api/directory/1/channel'));
  check(!/"(count|messages|unread|followers|plays|views)":/.test(JSON.stringify(ch.j)), 'no counts in the channel', ch.j);
  await O.click('#knPosts li .knopen');
  check(await O.until(`return document.getElementById('knReplyForm')`, 8000), 'the post page offers a reply');
  check(await O.ev(`return document.getElementById('knAuthor').textContent`) === 'Kanaalband', 'the post page names the band');
  await O.type('#knReplyForm textarea', 'Ik kom met twee vrienden.');
  await O.click('#knReplySend');
  check(await O.until(replyLi('twee vrienden'), 8000), 'the reply shows at once');
  check(await O.ev(`${replyLi('twee vrienden').replace('return ', 'const li=')};return li.querySelector('.knmeta b').textContent`) === 'Olga · Buurband', 'signed Naam · Band');
  await O.type('#knReplyForm textarea', 'Meer op www.voorbeeld.nl');
  await O.click('#knReplySend');
  check(await O.until(`return /proeftijd|nieuw/i.test(document.getElementById('toast')?.textContent||'')`, 6000), 'a link waits out the probation', await O.ev(toast));
  await shot(O, 'post');

  // ----- Bas hears of it, hides it, and switches replies off -----
  await B.send('Page.bringToFront');
  const notices = (await B.ev(req('GET', '/api/notices'))).j ?? [];
  const n = notices.find(x => x.kind === 'reply' && x.conv === post);
  check(n?.page === `/scene/bands/1/bericht/${post}`, 'the other lid gets a notice that opens the post', notices);
  await B.go(`/scene/bands/1/bericht/${post}`);
  check(await B.until(`${replyLi('twee vrienden').replace('return ', 'const li=')};return li?.querySelector('[data-a=hide]')`, 8000), 'a lid can hide a reply');
  await B.ev(`${replyLi('twee vrienden').replace('return ', 'const li=')};li.querySelector('[data-a=hide]').click()`);
  check(await B.until(`return [...document.querySelectorAll('#knReplyList [data-reply]')].some(li=>li.textContent.includes('Verborgen door de band'))`, 8000), 'the lid sees the stub');

  // ----- the aanhang: the stub, a reply, Melden -----
  await F.send('Page.bringToFront');
  await F.go(`/scene/bands/1/bericht/${post}`);
  check(await F.until(`return document.getElementById('knReplyList')?.textContent.includes('Verborgen door de band')`, 8000), 'the aanhang see "Verborgen door de band"');
  check(!(await F.ev(`return document.getElementById('knReplyList').textContent.includes('twee vrienden')`)), 'not the hidden text');
  await F.type('#knReplyForm textarea', 'Ik neem koffie mee.');
  await F.click('#knReplySend');
  check(await F.until(replyLi('koffie'), 8000), 'the aanhang reply');
  check(await F.ev(`${replyLi('koffie').replace('return ', 'const li=')};return li.querySelector('.knmeta b').textContent`) === 'Fan', 'the aanhang sign as themselves');
  await F.click('#knPost .knacts [data-report]');
  check(await F.until(`return document.getElementById('reportSend')`), 'Melden opens the report dialog');
  await F.click('#reportSend');
  check(await F.until(`return /Gemeld/.test(document.getElementById('toast')?.textContent||'')`, 6000), 'the post is reported', await F.ev(toast));

  // ----- Olga still sees her own text, with why -----
  await O.send('Page.bringToFront');
  await O.go(`/scene/bands/1/bericht/${post}`);
  check(await O.until(`${replyLi('twee vrienden').replace('return ', 'const li=')};return li?.querySelector('[data-hidden-note]')`, 8000), 'the writer sees the text and that the band hid it');

  // ----- replies off, one tap -----
  await B.send('Page.bringToFront');
  await B.go(`/scene/bands/1/bericht/${post}`);
  await B.until(`return document.querySelector('#knReplies [data-replies=off]')`, 8000);
  await B.click('#knReplies [data-replies=off]');
  check(await B.until(`return document.querySelector('#knReplies [data-replies=off]')?.getAttribute('aria-pressed')==='true'`, 8000), 'replies are off');
  await O.send('Page.bringToFront');
  await O.go(`/scene/bands/1/bericht/${post}`);
  check(await O.until(`return document.getElementById('knClosed')&&!document.getElementById('knReplyForm')`, 8000), 'another band can no longer reply');
  const refused = await O.ev(req('POST', `/api/convs/${post}/messages`, { text: 'toch nog even' }));
  check(refused.status === 403 && refused.j?.replies_off, 'and the server refuses it', refused);
  // J08: a band's channel post is read outside the band: no attachments there.
  const noAttach = await A.ev(req('POST', `/api/convs/${post}/attachments`, { name: 'x.jpg', size: 10, client_key: 'k1' }));
  check(noAttach.status === 400 || noAttach.status === 404, 'no photo or file on a channel post', noAttach);
  await A.send('Page.bringToFront');
  await A.go('/scene/bands/1');
  await A.until(`return document.querySelector('#knLog summary')`, 8000);
  await A.click('#knLog summary');
  check(await A.until(`return /verborg een reactie/.test(document.getElementById('knLog').textContent)&&/reacties uit/.test(document.getElementById('knLog').textContent)`, 6000), 'the channel log lists the hide and the switch');

  // ----- a post for everyone, also without an account (U47) -----
  await A.go('/band/bandpagina#knCompose');
  await A.until(`return document.querySelector('#knCompose textarea')`, 8000);
  await A.ev(`const s=document.querySelector('#knCompose [name=audience]');s.value='public';s.dispatchEvent(new Event('change'))`);
  check(await A.ev(`const n=document.getElementById('knPublicNote');return !n.hidden&&/staat uit/.test(n.textContent)`), 'with the public page off, the composer says only signed-in people see it');
  await A.type('#knCompose textarea', 'Nieuwe datum: 9 januari in de Kade.');
  await A.click('#knSend');
  check(await A.until(`return document.querySelector('#bkPosts li')?.textContent.includes('9 januari')`, 8000), 'the public post is on the channel');
  const pub = await A.ev(`return +document.querySelector('#bkPosts li').dataset.post`);
  check(!(await A.ev(`return !!document.querySelector('#bkPosts li .knpublic')`)), 'no public link while the page is off');
  const on = await A.ev(req('PUT', '/api/band/page', { public: { on: true } }));
  check(on.status === 200 && on.j?.public?.slug, 'the band switches its public page on', on);
  await A.go('/scene/bands/1');
  const href = await A.until(`return document.querySelector('#knPosts li[data-post="${pub}"] .knpublic')?.getAttribute('href')`, 8000);
  check(href === `/p/${on.j.public.slug}/bericht/${pub}`, 'the post links its public page', href);
  await A.click(`#knPosts li[data-post="${pub}"] .knopen`);
  check(await A.until(`return document.getElementById('knPublic')?.getAttribute('href')===${JSON.stringify(href)}`, 8000), 'the post page links it too');
  await shot(A, 'public');
  const V = await newPage(BASE);
  await V.send('Page.setBypassCSP', { enabled: true });
  await V.send('Page.navigate', { url: BASE + href });
  await V.until(`return document.readyState==='complete'&&!!document.getElementById('body')`, 8000);
  check(await V.ev(`return (await fetch('/api/me')).status===401&&/9 januari/.test(document.getElementById('body').textContent)&&!document.querySelector('script,form')`), 'signed out, the post opens as a server page without script or reply form');
  const feed = await V.ev(`return await (await fetch('/p/${on.j.public.slug}/feed.rss')).text()`);
  check(feed.includes(`/bericht/${pub}</link>`) && !feed.includes('open repetitie'), 'the feed has the public post, not the post for signed-in people', feed.slice(0, 500));
  // An existing channel discussion joins the release in chronological order.
  const source=await A.ev(`${MAKE_WAV}
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Overdag',day:'2026-03-26',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json()`);
  const ready=await A.until(`const r=await (await fetch('/api/recordings/${source.id}')).json();return r.duration>11&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')&&r`,30000);
  const draft=await A.ev(req('PUT','/api/recordings/'+source.id,{name:'Overdag',day:'2026-03-26',part:'avond',state:'draft',duration:ready.duration,rev:ready.rev,chapters:[{start:1,end:10,title:'Buiten'}],skips:[]}));
  check((await A.ev(req('POST','/api/recordings/'+source.id+'/publish',{rev:draft.j.rev}))).status===200,'a published chapter for the channel');
  const take=await A.until(`return (await (await fetch('/api/recordings')).json()).find(r=>r.take&&r.state!=='uploading')`,30000);
  const release=(await A.ev(req('POST','/api/band/releases',{recording:take.id,title:'Buiten',audience:'scene',post:'Hier is de nieuwe mix.'}))).j;
  await O.go(release.post);
  await O.until(`return !!document.querySelector('#knReplyForm textarea')`);
  await O.type('#knReplyForm textarea','De blazers klinken helder.');
  await O.click('#knReplySend');
  check(await O.until(replyLi('blazers')),'the channel accepts a reply');
  await F.go(release.page);
  check(await F.until(`const list=document.querySelector('#releaseComments [data-comments]');return list?.innerText.includes('nieuwe mix')&&list.innerText.includes('blazers')&&!list.querySelector('[data-jump]')`,3000),'a release includes the post and the same ordinary reply without time pins');
  await F.type('#releaseComments textarea','Zaterdag weer?');
  await F.click('#releaseComments [type=submit]');
  check(await F.until(`const list=document.querySelector('#releaseComments [data-comments]');return list?.innerText.includes('Zaterdag weer')&&!list.querySelector('[data-jump]')&&!document.querySelector('.relPins button')`,3000),'an ordinary response adds no pin at zero');
  await shot(F,'discussion');
  // W37 (A1 4C): deleting your own response can be undone for a moment, on a release and in the channel.
  const undo=`document.querySelector('#toast:not([hidden]) button.undo')`;
  const delLine=async()=>{
    const sel=`[...document.querySelectorAll('#releaseComments article[data-line]')].find(a=>a.innerText.includes('Zaterdag weer'))?.querySelector('[data-remove-comment]')`;
    await F.ev(`${sel}?.click()`);
    if(await F.ev(`return !!${sel}?.dataset.armed`))await F.ev(`${sel}?.click()`);
  };
  const lineThere=()=>F.ev(`return [...document.querySelectorAll('#releaseComments article[data-line]')].some(a=>a.innerText.includes('Zaterdag weer'))`);
  await delLine();
  check(await F.until(`return !!${undo}`,4000),'release: deleting your response offers Ongedaan maken',await F.ev(toast));
  check(await F.until(`return ![...document.querySelectorAll('#releaseComments article[data-line]')].some(a=>a.innerText.includes('Zaterdag weer'))`),'release: the response leaves the list at once');
  if(await F.ev(`return !!${undo}`))await F.ev(`${undo}.click()`);
  check(await F.until(`return [...document.querySelectorAll('#releaseComments article[data-line]')].some(a=>a.innerText.includes('Zaterdag weer'))`),'release: Ongedaan maken brings it back');
  await sleep(9000);
  check((await F.ev(req('GET','/api/releases/'+release.id+'/comments?all=1'))).j.items.some(l=>l.body.includes('Zaterdag weer')),'release: after Ongedaan maken the response is still on the server');
  await delLine();
  await F.until(`return !!${undo}`,4000);
  check(await F.until(`return !(await (await fetch('/api/releases/${release.id}/comments?all=1')).json()).items.some(l=>l.body.includes('Zaterdag weer'))`,15000),'release: left alone, the delete goes through');
  check(!(await lineThere()),'release: the response stays gone');
  await O.send('Page.bringToFront');
  await O.go(release.post);
  await O.until(replyLi('blazers'));
  const rdel=`(${replyLi('blazers').replace(/^return /,'')})?.querySelector('[data-a=rdel]')`;
  await O.ev(`${rdel}?.click()`);
  if(await O.ev(`return !!${rdel}?.dataset.armed`))await O.ev(`${rdel}?.click()`);
  check(await O.until(`return !!${undo}`,4000),'channel: deleting your reply offers Ongedaan maken',await O.ev(toast));
  check(await O.until(`return !(${replyLi('blazers').replace(/^return /,'')})`),'channel: the reply leaves the list at once');
  if(await O.ev(`return !!${undo}`))await O.ev(`${undo}.click()`);
  check(await O.until(replyLi('blazers')),'channel: Ongedaan maken brings the reply back');
  finish();
} catch (e) { finish(e) }
