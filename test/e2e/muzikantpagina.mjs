// A personal upload can become a release independently of the card sample
// and of any band. A follower reads and replies. A guest sees only opt-ins.
import { page, check, finish, sleep, browserSend } from './cdp.mjs';
import { key } from './menus.mjs';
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

async function checkForm(p,id,w) {
  const box=await p.ev(`const form=document.getElementById('${id}');
    const get=el=>el.getBoundingClientRect();
    const pairs=[...form.querySelectorAll('.field-pair')].map(pair=>{
      const [a,b]=[...pair.children].map(c=>get(c.querySelector('input:not([type=hidden]),select')));
      return a.right<=b.left+1?Math.abs(a.top-b.top)<=1&&Math.abs(a.height-b.height)<=1:b.top>=a.bottom&&Math.abs(a.left-b.left)<=1;
    });
    const pane=form.closest('.view');
    const fit=[...form.querySelectorAll('input,textarea,select,button')].filter(el=>el.offsetWidth).every(el=>get(el).left>=-1&&get(el).right<=innerWidth+1);
    const split=innerWidth<1366|| (form.id==='bEdit'?get(form.lastElementChild.previousElementSibling).left>get(form.firstElementChild).left:get(mkPreview).left>get(form).right);
    return {pairs,fit,split,width:pane.clientWidth,content:pane.scrollWidth}`);
  check(box.pairs.length>0&&box.pairs.every(Boolean)&&box.fit&&box.split&&box.content<=box.width+1,w+' aligned fields and usable space in '+id,box);
  if(shots) {
    await p.ev(`document.getElementById('${id}').scrollIntoView({block:'start',behavior:'instant'})`);
    await p.shot(`${shots}/forms-${id}-${w}.png`);
  }
}

async function tabs(p,id,first,w) {
  const rect=()=>p.ev(`const nav=document.getElementById('${id}'), r=nav.getBoundingClientRect();
    const links=[...nav.querySelectorAll('a:not([hidden])')], last=links.at(-1), end=last.getBoundingClientRect();
    return {x:r.x,y:r.y,width:r.width,height:r.height,fit:links.length>1&&links.every(a=>{
      const b=a.getBoundingClientRect();return b.left>=r.left-1&&b.right<=r.right+1&&a.scrollWidth<=a.clientWidth+1&&b.height>=40}),
      hit:last.contains(document.elementFromPoint(end.x+end.width/2,end.y+end.height/2)),end:last.dataset.tab}`);
  const a=await rect();
  check(a.fit&&a.hit&&a.end==='instellingen',w+' last tab is wholly visible and clickable in '+id,a);
  await p.ev(`document.querySelector('#${id} a[data-tab=instellingen]').focus()`);
  await key(p,'Enter');
  check(await p.until(`return !!document.querySelector('#${id} a.on[data-tab=instellingen]')`),w+' keyboard reaches settings in '+id);
  await sleep(220);
  const b=await rect();
  await p.click('#'+id+' a[data-tab='+first+']');
  check(await p.until(`return !!document.querySelector('#${id} a.on[data-tab=${first}]')`),w+' return to '+first);
  await sleep(240);
  const c=await rect();
  check([b,c].every(r=>r.fit&&['x','width','height'].every(k=>Math.abs(a[k]-r[k])<=1)),w+' tab positions survive data and scrollbar changes in '+id,{a,b,c});
}

async function forms(p) {
  for(const w of [1366,1440,1536,1920,820,390,360,320]){
    await p.size(w,w<700?844:920);
    await p.go('/ik/muzikantkaart');
    if(!await find(p,'#mkForm'))throw Error('Missing musician editor');
    if(w>700)await tabs(p,'ikTabs','muzikantkaart',w);
    if(!await find(p,'#mkForm'))throw Error('Missing reopened musician editor');
    await checkForm(p,'mkForm',w);
    await p.go('/band/bandpagina');
    const pencil='#overdeband [data-bp=edit][data-blk=hero]';
    if(!await find(p,pencil))throw Error('Missing band editor action');
    if(w>700)await tabs(p,'bTabs','bandpagina',w);
    if(!await find(p,pencil))throw Error('Missing reopened band editor action');
    await p.click(pencil);
    if(!await find(p,'#bEdit'))throw Error('Missing band editor');
    await checkForm(p,'bEdit',w);
    await p.click('#bEdit [data-bp=noedit]');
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
  const publisher = '#ownRecs [data-upload="true"] [data-publish]';
  check(await find(a, publisher), 'ready uploads offer a direct release action');
  const upload = await a.ev(`return Number(document.querySelector('${publisher}').dataset.publish)`);
  await placement(a, publisher, 'publisher');
  await a.click(publisher);
  check(await find(a,'#relDlg[open] [value=scene]:checked'), 'the selected personal file opens the audience dialog directly');
  await a.click('#relDlg [data-rel=no]');
  check(await a.until(`return !document.querySelector('#relDlg[open]') && location.pathname.endsWith('/ik/opnames')`), 'cancel leaves the private file in the library');
  await a.click('#ikOpnames .otop a[href*="/ik/muzikantkaart"]');
  check(await find(a, '#mkPublic summary'), 'public consent stays with the card');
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
  await a.go('/ik/muzikantkaart#mkChannel-'+upload);
  check(await a.until(`return location.pathname.endsWith('/ik/opnames') && location.hash==='#upload-${upload}' &&
    document.activeElement?.id==='upload-${upload}' && !!document.querySelector('#upload-${upload} [data-publish]')`), 'a legacy card bookmark selects the account upload without releasing it');
  await a.click('#upload-'+upload+' [data-publish]');
  check(await find(a, '#relDlg[open] [value=scene]:checked') && await find(a, '#relDlg [value=public]:disabled'), 'signed-in by default and covers cannot be public');
  await a.type('#relDlg [name=title]', 'Golfslag');
  await a.click('#relDlg [name=own]');
  await a.click('#relDlg [value=public]');
  await a.click('#relDlg [name=rights]');
  await a.click('#relSave');
  check(await find(a, '#relShare[open] #relQR svg'), 'a personal release opens Delen');
  await a.click('#relShare .dlga button');
  check(await find(a, '#releases [data-release]'), 'release manager opens after sharing');
  const rid = await a.ev(`return Number(document.querySelector('#releases [data-release]').dataset.release)`);
  const row = '#releases [data-release="'+rid+'"]';
  const focused = () => a.until(`return location.pathname.endsWith('/ik/opnames') && location.hash==='#release-${rid}' &&
    document.activeElement===document.querySelector('${row}') && document.activeElement.textContent.includes('Golfslag')`);
  check(await focused(), 'the new release receives focus');
  const scene = '[data-listen=eigen] [data-release="'+rid+'"]';
  for (const w of [390,1440]) {
    await a.size(w,w===390?844:900);
    await a.go('/scene/luisteren');
    check(await find(a,scene+' [data-manage-release]'),w+' personal release is manageable from Scene');
    if (w===390) await a.click(scene+' [data-manage-release]');
    else {
      await a.click(scene+' a.lslink');
      const fromDetail='#relPage a[href$="/ik/opnames#release-'+rid+'"]';
      check(await find(a,fromDetail),'release detail points to this personal release');
      await a.click(fromDetail);
    }
    check(await focused(),w+' exact release is focused in Mijn opnames');
    if (shots) await a.shot(`${shots}/muzikantpagina-manager-${w}.png`);
    check(await a.ev(`const r=document.querySelector('${row}'),p=document.getElementById('vIk'),b=r.getBoundingClientRect();
      return p.scrollWidth<=p.clientWidth+1&&b.top>=0&&b.bottom<=innerHeight&&[...r.querySelectorAll('button')].every(x=>x.offsetHeight>=44)`),
      w+' release row fits the actual pane with reachable controls');
  }
  await a.click(row+' [data-edit]');
  check(await a.until(`return document.querySelector('#relDlg[open] [name=title]')?.value==='Golfslag'`),'edit reopens the selected personal release');
  await a.type('#relDlg [name=note]','Eerste uitvoering');
  await a.click('#relSave');
  check(await focused() && await a.until(`return (await (await fetch('/api/me/releases')).json()).releases.find(x=>x.id===${rid})?.note==='Eerste uitvoering'`),'edit persists and returns to the same release');
  await a.click('#releases a[href="/ik/opnames"]');
  check(await a.until(`return !location.hash && !document.querySelector('#ikOpnames #releases') && !!document.querySelector('#ownRecs [data-upload="true"]')`), 'closing the release panel keeps the recordings in view');
  await a.go('/ik/opnames#release-999999999');
  check(await a.until(`return document.activeElement?.id==='ownReleaseHeading' && !document.querySelector('#releases [data-edit]')`),'a stale release id never selects a different item');
  await a.go('/ik/muzikantkaart#mkChannel-'+upload);
  check(await focused(),'legacy recording link now finds the release');
  await a.click('#releases a[href*="/ik/muzikantkaart"]');
  check(await find(a,'#mkChannel .knopen') && await find(a,'#mkReleases') && !await a.ev(`return !!document.querySelector('#mkChannel [data-edit]')`),'the card has the announcement and a shortcut, without a second editor');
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
  await forms(a);
  await a.size(1440,900);
  await a.go('/ik/muzikantkaart');
  check(await find(a, '#mkPublic [name=on]:checked'), 'opt-in persists');
  await a.click('#mkPublic summary');
  await a.click('#mkPublic [name=on]');
  await a.click('#mkPublic button');
  check(await a.until(`return !document.querySelector('#mkChannel a[href^="/muzikant/"]')&&!!document.querySelector('#mkPublic [name=on]:not(:checked)')`), 'turning off the page keeps the signed-in release');
  for (const path of [url, saved, url + '/feed.rss', release]) check((await guest(path)).status === 404, 'public off revokes ' + path);
  await a.click('#mkReleases');
  check(await find(a,row+' [data-withdraw]') && await a.ev(`return location.hash==='#releases' && !!document.querySelector('${row} a')`),'card shortcut reaches the signed-in release');
  await a.click(row+' [data-withdraw]');
  await a.click(row+' [data-withdraw]');
  check(await a.until(`return location.hash==='#upload-${upload}' && document.activeElement?.id==='upload-${upload}' &&
    !!document.querySelector('#upload-${upload} [data-publish]') && !document.querySelector('${row}')`),'withdrawal returns to the private recording');
  await b.go(channel);
  check(await find(b, '#mpChannel .knopen') && !(await b.ev(`return !!document.querySelector('#mpChannel [data-release]')`)), 'the standalone post stays');
  // The card survives leaving the last band. Its band-only photo editor does not.
  const guestCard = await page(BASE);
  const api = (p, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${body ? 'POST' : 'GET'}',
    headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});
    if(!r.ok)throw Error('fixture request failed: '+r.status); return r.json().catch(()=>null)`);
  await guestCard.go('/liedjes');
  const invite = await api(a,'/api/invites',{tier:'aanhang'});
  const pending = await api(guestCard,'/api/join',{token:invite.token,name:'Rosa',age16:true});
  const request = (await api(a,'/api/requests')).find(r=>r.name==='Rosa');
  await api(a,'/api/requests/'+request.id,{approve:true});
  await api(guestCard,'/api/claim',pending);
  await guestCard.go('/agenda');
  await api(guestCard,'/api/band/leave',{});
  await guestCard.go('/ik/muzikantkaart');
  check(await find(guestCard,'#mkForm') && await guestCard.ev(`return !document.querySelector('#mkPhotoSet') &&
    !!document.querySelector('#mkReleases') && (await (await fetch('/api/me')).json()).tier==='geen'`),'without a band the card offers personal releases but no unavailable profile link');
  finish();
} catch (e) { finish(e) }
