// A personal upload can become a release independently of the card sample
// and of any band. A follower reads and replies. A guest sees only opt-ins.
import { page, check, finish, sleep, browserSend } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';

const [BASE, INV_A, INV_B] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS || process.env.SHOTS;
const find = (p, selector) => p.until(`return !!document.querySelector(${JSON.stringify(selector)})`, 10000);

async function placement(p, selector, name) {
  for (const w of [1440, 390]) {
    await p.size(w, w === 390 ? 844 : 1000);
    await p.ev(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
    await sleep(180);
    const ok = await p.ev(`const el=document.querySelector(${JSON.stringify(selector)}), r=el.getBoundingClientRect();
      return document.documentElement.scrollWidth<=innerWidth+1&&r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&
        el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`);
    check(ok, `${name} fits and accepts pointer input at ${w}`);
    if (shots) await p.shot(`${shots}/muzikantpagina-${name}-${w}.png`);
  }
}

try {
  const a = await page(BASE), b = await page(BASE);
  await a.join(INV_A, 'Fenne');
  await b.join(INV_B, 'Linde');
  await a.go('/ik/muzikantkaart');
  check(await find(a, '#mkOn:not(:checked)'), 'starts private');
  await a.ev(`const f=document.querySelector('#mkForm'); f.name.value='Avondlicht'; f.instruments.value='zang';
    f.availability.value='Alleen op woensdag'; f.dispatchEvent(new Event('input'))`);
  await a.click('#mkOn');
  await a.click('#mkForm .pri');
  check(await find(a, '#mkPublic'), 'channel appears after saving the card');
  const id = await a.ev(`return (await (await fetch('/api/me/muzikantkaart')).json()).card.id`);
  const channel = '/scene/muzikanten/' + id;
  await b.go(channel);
  check(await find(b, '#mpPage [data-volg=card]'), 'musician page offers Volgen');
  await b.click('#mpPage [data-volg=card]');
  check(await find(b, '#mpPage [data-volg=card][aria-pressed=true]'), 'following the musician');

  await a.go('/ik/opnames');
  check(await find(a, '#ownFile'), 'personal recording library');
  await a.ev(`${MAKE_WAV}
    const dt=new DataTransfer();dt.items.add(new File([b],'Privébestand.wav',{type:'audio/wav'}));
    const input=document.querySelector('#ownFile');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await a.until(`const r=(await (await fetch('/api/me/opnames')).json()).recordings[0];return r?.shareable&&!r.working`, 30000), 'personal upload ready');
  await a.go('/ik/opnames');
  check(await find(a, '#ownRecs a[href*="#mkChannel-"]'), 'the upload leads to publishing');
  await a.click('#ownRecs a[href*="#mkChannel-"]');
  check(await find(a, '#mkPublish button'), 'ready to choose a recording');
  await placement(a, '#mkPublish button', 'publisher');
  await a.click('#mkPublic summary');
  check(await find(a, '#mkPublic [name=on]:not(:checked)'), 'separate public consent');
  await a.click('#mkPublic [name=on]');
  await a.click('#mkPublic button');
  check(await find(a, '#mkChannel a[href^="/muzikant/"]'), 'musician page is public');
  const url = await a.ev(`return document.querySelector('#mkChannel a[href^="/muzikant/"]').getAttribute('href')`);
  // A raw GET misses the band's link rewriting on pointerdown and focus.
  const point=await a.ev(`const link=document.querySelector('#mkChannel a[href^="/muzikant/"]');
    link.scrollIntoView({block:'center',behavior:'instant'});link.focus({preventScroll:true});
    const r=link.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
  for(const type of ['mousePressed','mouseReleased'])await a.send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
  let opened;
  for(let i=0;i<35&&!opened;i++){
    await sleep(100);
    opened=(await browserSend('Target.getTargets')).targetInfos.find(t=>t.browserContextId===a.ctx&&t.url===BASE+url);
  }
  check(!!opened,'opening the public page from the editor keeps the unscoped musician address');
  if(opened)await browserSend('Target.closeTarget',{targetId:opened.targetId});
  await a.send('Page.bringToFront');
  const saved='/b/voorbeeld'+url;
  const recovered=await fetch(BASE+saved);
  check(recovered.ok&&recovered.url===BASE+url,'a saved band-prefixed profile link reaches the public page');
  await a.click('#mkPublish button');
  check(await find(a, '#relDlg[open] [value=scene]:checked') && await find(a, '#relDlg [value=public]:disabled'), 'signed-in by default and covers cannot be public');
  await a.type('#relDlg [name=title]', 'Golfslag');
  await a.click('#relDlg [name=own]');
  await a.click('#relDlg [value=public]');
  await a.click('#relDlg [name=rights]');
  await a.click('#relSave');
  check(await find(a, '#relShare[open] #relQR svg'), 'a personal release opens Delen');
  await a.click('#relShare .dlga button');
  check(await find(a, '#mkChannel [data-release]') && await find(a, '#mkChannel .knopen'), 'release and announcement on the card');
  check((await a.text('#mkNumbers')).includes('1 volger'), 'only the owner gets private totals');
  await a.type('#mkCompose textarea', 'Wie komt er oefenen?');
  await a.click('#mkCompose [name=replies]');
  await a.click('#mkCompose button');
  check(await a.until(`return document.querySelectorAll('#mkChannel .knopen').length===2`), 'a standalone post');

  await b.go(channel);
  check(await find(b, '#mpChannel [data-release] audio') && !(await b.ev(`return /volgers?|beluisterd/i.test(document.querySelector('#mpChannel').textContent)`)), 'the listener gets music without counts');
  await placement(b, '#mpChannel [data-channel-play]', 'play-all');
  await b.click('#mpChannel [data-channel-play]');
  check(await find(b, '#recNow:not([hidden]) .np-links a[href*="/r/"]'), 'the card queues its own releases');
  await b.click('#recNow [data-n=close]');
  await placement(b, '#mpChannel [data-release] a', 'listener');
  check(await b.ev(`const native=document.querySelector('#mpChannel [data-release] audio');
    return native.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))&&!document.querySelector('.pop.ctx')`),'the audio keeps its native controls');
  await b.ev(`const link=document.querySelector('#mpChannel [data-release] a');link.focus();
    link.dispatchEvent(new KeyboardEvent('keydown',{key:'ContextMenu',bubbles:true,cancelable:true}))`);
  check(await b.until(`const m=document.querySelector('.pop.ctx');return !!m?.querySelector('[data-ci="0"]:focus')&&m.textContent.includes('Link kopiëren')`),'the musician’s release has a keyboard destination menu');
  await b.click('.pop.ctx [data-ci="0"]');
  check(await find(b, '#relPage [data-volg=card][aria-pressed=true]') && await b.text('#relTitle') === 'Golfslag', 'follow state on the release');
  const release = await b.ev(`return document.querySelector('#relPublic a').getAttribute('href')`);
  await b.go(channel);
  check(await find(b, '#mpChannel .knopen'), 'read posts');
  await b.click('#mpChannel .knopen');
  check(await find(b, '#knReplyForm'), 'replies explicitly enabled on the new post');
  await b.type('#knReplyForm textarea', 'Ik kom ook!');
  await b.click('#knReplySend');
  check(await find(b, '#knReplyList [data-reply]'), 'signed-in listener replies');

  // Use a clean visitor request for the public HTML, player and feed.
  const guest = path => fetch(BASE + path);
  for (const path of [url, url + '/feed.rss', release]) {
    const response = await guest(path), body = await response.text();
    check(response.ok && body.includes('Golfslag') && !/woensdag|Privébestand|Wie komt er oefenen|Ik kom ook|volgers?|beluisterd|<script/i.test(body), 'guest only sees public material on ' + path);
  }
  await a.go('/ik/muzikantkaart');
  check(await find(a, '#mkPublic [name=on]:checked'), 'opt-in persists');
  await a.click('#mkPublic summary');
  await a.click('#mkPublic [name=on]');
  await a.click('#mkPublic button');
  check(await a.until(`return !document.querySelector('#mkChannel a[href^="/muzikant/"]')&&!!document.querySelector('#mkChannel [data-withdraw]')`), 'turning off the page keeps the signed-in release');
  for (const path of [url, saved, url + '/feed.rss', release]) check((await guest(path)).status === 404, 'public off revokes ' + path);
  await a.click('#mkChannel [data-withdraw]');
  await a.click('#mkChannel [data-withdraw]');
  check(await find(a, '#mkPublish button'), 'withdrawing keeps the recording');
  await b.go(channel);
  check(await find(b, '#mpChannel .knopen') && !(await b.ev(`return !!document.querySelector('#mpChannel [data-release]')`)), 'the standalone post stays');
  finish();
} catch (e) { finish(e) }
