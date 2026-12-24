// A personal upload can become a release independently of the card sample
// and of any band. A follower reads and replies. A guest sees only opt-ins.
import {execFileSync} from 'node:child_process';
import { page, check, finish, sleep, browserSend } from './cdp.mjs';
import { key } from './menus.mjs';
import { MAKE_WAV } from './listenshots.mjs';
import { oneTransport } from './onetransport.mjs';

const [BASE, INV_A, INV_B, DB] = process.argv.slice(2);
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
  // Ik's own-job tabs come with /api/me/overzicht; measure once the page has that answer.
  if(id==='ikTabs')check(await p.until(`return !!document.querySelector('#ikTabs[data-doors]')`),w+' Ik tabs know the own jobs in '+id);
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
  // The card by moment (P0-30): the posts live under Eigen werk, the card under Gevonden worden.
  await a.click('#mkTabs [data-mktab=eigenwerk]');
  check(await a.until(`return !!document.querySelector('#mkPublic')?.offsetWidth&&!document.querySelector('#mkForm')?.offsetWidth&&location.hash==='#eigenwerk'`), 'Eigen werk: the posts, the card form out of the way');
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
  const limits=await a.ev(`return (await fetch('/api/me/releases/public-page')).json()`).catch(()=>null);
  check(limits?.reason==='probation'&&limits.days>0,'the account knows how many days remain before going public');
  await a.click(publisher);
  check(await find(a,'#relDlg[open] [value=scene]:checked'), 'the selected personal file opens the audience dialog directly');
  check(await a.ev(`return document.querySelector('#relDlg [value=public]').disabled&&document.querySelector('#relDlg').innerText.includes('proeftijd')`),'the sheet explains the disabled public choice');
  execFileSync('sqlite3',['-cmd','.timeout 5000',DB,"UPDATE accounts SET probation_off=unixepoch() WHERE id IN (SELECT account_id FROM members WHERE display_name='Fenne')"]);
  await a.click('#relDlg [data-rel=no]');
  check(await a.until(`return !document.querySelector('#relDlg[open]') && location.pathname.endsWith('/ik/opnames')`), 'cancel leaves the private file in the library');
  await a.click('#ikOpnames .otop a[href*="/ik/muzikantkaart"]');
  check(await find(a, '#mkPublic summary'), 'public consent stays with the card');
  check(await a.until(`return !!document.querySelector('#mkTabs a.on[data-mktab=gevonden]')&&!!document.querySelector('#mkSample')?.offsetWidth`), 'the sample link opens Gevonden worden, where Zo klinkt het is chosen');
  await a.click('#mkTabs [data-mktab=eigenwerk]');
  await a.click('#mkPublic summary');
  check(await find(a, '#mkPublic [name=on]:not(:checked)'), 'separate public consent');
  await a.click('#mkPublic [name=on]');
  await a.click('#mkPublic button');
  check(await find(a, '#mkChannel a[href^="/muzikant/"]'), 'musician page is public');
  const url = await a.ev(`return document.querySelector('#mkChannel a[href^="/muzikant/"]').getAttribute('href')`);
  // E28: without a video service (or nothing public live) the page has no Live block.
  const fresh = await (await fetch(BASE + url)).text();
  check(!fresh.includes('/kijken/') && !/class="live"|id="eerderlive"/.test(fresh), 'no Live block on a musician page with nothing public to watch');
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
  check(await a.ev(`return (await fetch('/api/me/muzikantkaart/public',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:'{"on":false}'})).ok`),'hide the page before releasing');
  await a.go('/ik/muzikantkaart#mkChannel-'+upload);
  check(await a.until(`return location.pathname.endsWith('/ik/opnames') && location.hash==='#upload-${upload}' &&
    document.activeElement?.id==='upload-${upload}' && !!document.querySelector('#upload-${upload} [data-publish]')`), 'a legacy card bookmark selects the account upload without releasing it');
  await a.click('#upload-'+upload+' [data-publish]');
  check(await find(a, '#relDlg[open] [value=scene]:checked') && await find(a, '#relDlg [value=public]:enabled'), 'signed-in by default and an established musician can choose public');
  await a.type('#relDlg [name=title]', 'Golfslag');
  await a.click('#relDlg [name=own][value=cover]');
  check(await find(a, '#relDlg [value=public]:disabled'), 'a cover cannot be public');
  await a.click('#relDlg [name=own][value=own]');
  await a.click('#relDlg [value=public]');
  check(await a.until(`return document.querySelector('#relPublicWarn')?.innerText.includes('${url}')&&document.querySelector('#relSave').disabled`)&&(await fetch(BASE+url)).status===404,'the musician sees the retained address before agreeing to publish');
  await a.ev(`document.querySelector('#relMore').open=document.querySelector('#relPeople').open=true`);
  await a.click('#relPeople [data-add-name]');
  await a.type('#relPeople [data-credit-name]','Joris de Vries');
  await a.type('#relPeople [data-credit-role]','mix');
  await a.click('#relDlg [name=rights]');
  await a.click('#relSave');
  check(await find(a,'#relDone [data-done-close]')&&(await fetch(BASE+url)).ok,'the confirmation card and public musician page appear together');
  await a.click('#relDone [data-done-close]');
  check(await find(a, '#releases [data-release]'), 'release manager opens after sharing');
  const rid = await a.ev(`return Number(document.querySelector('#releases [data-release]').dataset.release)`);
  const row = '#releases [data-release="'+rid+'"]';
  const focused = () => a.until(`return location.pathname.endsWith('/ik/opnames') && location.hash==='#release-${rid}' &&
    document.activeElement===document.querySelector('${row}') && document.activeElement.textContent.includes('Golfslag')`);
  check(await focused(), 'the new release receives focus');
  // E17: no listen count on Ik until one real listen counts once per person.
  check(await a.ev(`return !/afgespeeld|gedownload|beluisterd|luisterbeurt|deze week/i.test(document.querySelector('${row}').innerText)`), 'Ik → Mijn opnames shows the release without a play count', await a.ev(`return document.querySelector('${row}').innerText`));
  const scene = '[data-listen=eigen] [data-release="'+rid+'"]';
  for (const w of [390,1440]) {
    await a.size(w,w===390?844:900);
    await a.go('/scene/luisteren');
    check(await find(a,scene+' [data-manage-release]'),w+' personal release is manageable from Scene');
    if (w===1440) {
      await a.click(scene+' a.lslink');
      check(await find(a,'#relPage [data-edit-release]'),'the owner can edit this personal release in place');
      await a.click('#relPage [data-edit-release]');
      check(await a.until(`return document.querySelector('#relDlg[open] [name=title]')?.value==='Golfslag'`),'the release page opens the correct recording');
      await a.click('#relSave');
      check(await a.until(`return !document.querySelector('#relDlg[open]')&&document.querySelector('#relTitle')?.textContent==='Golfslag'`),'saving keeps the personal release open');
      await a.go('/scene/luisteren');
      await find(a,scene+' [data-manage-release]');
    }
    await a.click(scene+' [data-manage-release]');
    check(await focused(),w+' exact release is focused in Mijn opnames');
    if (shots) await a.shot(`${shots}/muzikantpagina-manager-${w}.png`);
    check(await a.ev(`const r=document.querySelector('${row}'),p=document.getElementById('vIk'),b=r.getBoundingClientRect();
      return p.scrollWidth<=p.clientWidth+1&&b.top>=0&&b.bottom<=innerHeight&&[...r.querySelectorAll('button')].every(x=>x.offsetHeight>=44)`),
      w+' release row fits the actual pane with reachable controls');
  }
  await a.click(row+' [data-edit]');
  check(await a.until(`return document.querySelector('#relDlg[open] [name=title]')?.value==='Golfslag'`),'edit reopens the selected personal release');
  await a.click('#relMore:not([open]) summary');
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
  check((await a.text('#mkNumbers')).includes('1 volger') && !/afgespeeld|gedownload|deze week/i.test(await a.text('#mkNumbers')), 'only the owner gets private totals: the follower total, no play count', await a.text('#mkNumbers'));
  await a.type('#mkCompose textarea', 'Wie komt er oefenen?');
  await a.click('#mkCompose [name=replies]');
  await a.click('#mkCompose button');
  check(await a.until(`return document.querySelectorAll('#mkChannel .knopen').length===2`), 'a standalone post');

  await b.go(channel);
  check(await find(b, '#mpChannel [data-release] ak-preview') && !(await b.ev(`return /volgers?|beluisterd/i.test(document.querySelector('#mpChannel').textContent)`)), 'the listener gets music without counts');
  await placement(b, '#mpChannel [data-channel-play]', 'play-all');
  await b.click('#mpChannel [data-channel-play]');
  check(await find(b, '#recNow:not([hidden]) .np-links a[href*="/r/"]'), 'the card queues its own releases');
  await b.click('#recNow [data-n=close]');
  await placement(b, '#mpChannel [data-release] a', 'listener');
  check(await b.ev(`const play=document.querySelector('#mpChannel [data-release] ak-preview button[data-listen]');
    return !!play&&(play.getAttribute('aria-label')||'').includes('Golfslag')`),'each track has its own play button, named after it');
  await oneTransport(b, 'musician channel track', '#mpChannel [data-release]');
  await b.ev(`const link=document.querySelector('#mpChannel [data-release] a');link.focus();
    link.dispatchEvent(new KeyboardEvent('keydown',{key:'ContextMenu',bubbles:true,cancelable:true}))`);
  check(await b.until(`const m=document.querySelector('.pop.ctx');return !!m?.querySelector('[data-ci="0"]:focus')&&m.textContent.includes('Link kopiëren')`),'the musician’s release has a keyboard destination menu');
  await b.click('.pop.ctx [data-ci="0"]');
  check(await find(b, '#relPage [data-volg=card][aria-pressed=true]') && await b.text('#relTitle') === 'Golfslag', 'follow state on the release');
  check(await b.ev(`const l=document.querySelector('#relPeopleList');return l?.innerText.includes('Joris de Vries · mix')&&!l.querySelector('a')`),'a musician can credit a guest by name');
  await b.click('#relPage [data-rel-share]');
  check(await find(b,'#relShare [data-copy*="/muzikant/"]'),'Delen offers the public musician address');
  const release=await b.ev(`return new URL(document.querySelector('#relShare [data-copy]').dataset.copy).pathname`);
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
    if(path===release)check(body.includes('Wie werkte mee')&&body.includes('Joris de Vries · mix'),'a public guest credit has no account requirement');
    check(response.ok && body.includes('Golfslag') && !/woensdag|Privébestand|Wie komt er oefenen|Ik kom ook|volgers?|beluisterd|<script src/i.test(body) && (path===release ? body.includes('id="listen"')&&!body.includes('<textarea') : !body.includes('<script')), 'guest only sees public material on ' + path);
  }
  // Vraag deze muzikant (E59): an organiser without an account asks from the public page; only the
  // musician reads it, from the bell to Ik → Muzikantkaart, and removes it; switched off, the form is gone.
  const plain = async (p, path) => { await p.send('Page.bringToFront'); await p.send('Page.navigate', { url: BASE + path }); await sleep(300); await p.until(`return document.readyState==='complete'`) };
  const org = await page(BASE);
  for (const w of [390, 1440]) {
    await org.size(w, w === 390 ? 844 : 900);
    await plain(org, url);
    check(await org.ev(`const a=document.getElementById('askJump'),r=a?.getBoundingClientRect();return !!r&&r.width>0&&r.bottom<=innerHeight&&a.textContent.includes('Vraag deze muzikant')`), `${w}: Vraag deze muzikant above the fold on the public page`);
    check(await org.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), `${w}: the page with the form has no horizontal scroll`);
    if (shots) { await org.ev(`document.getElementById('vraag').scrollIntoView()`); await org.shot(`${shots}/muzikantpagina-vraag-${w}.png`) }
  }
  await org.ev(`document.getElementById('askJump').click()`);
  check(await org.until(`return location.hash==='#vraag'&&!!document.querySelector('#askForm textarea')`), 'one tap: the question form');
  await org.ev(`const f=document.getElementById('askForm');f.elements.name.value='Olga Organisator';f.elements.contact.value='06 2222 3333';f.elements.period.value='zaterdag 14 maart';f.elements.body.value='Speel je een uurtje solo op ons buurtfeest?'`);
  await sleep(4500); // the form's minimum age, as for Vraag het de band
  await org.ev(`document.getElementById('askForm').requestSubmit()`);
  check(await org.until(`return !!document.getElementById('askSent')`, 10000) && !(await org.ev(`return document.body.innerText.includes('2222 3333')`)), 'Verstuurd, without the visitor’s number on the page', await org.ev(`return document.getElementById('askErr')?.textContent`));
  const bell = await a.ev(`return (await (await fetch('/api/notices')).json()).find(n=>n.kind==='scene-vraag')`);
  check(bell && bell.page === '/ik/muzikantkaart#mkVragen' && !JSON.stringify(bell).includes('Olga'), 'the musician’s bell: a question came in, nobody named', bell);
  check(!(await b.ev(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='scene-vraag')`)) && (await b.ev(`return (await (await fetch('/api/me/muzikantkaart/vragen')).json()).questions.length`)) === 0, 'a bandmate sees nothing of it');
  for (const w of [390, 1440]) {
    await a.size(w, w === 390 ? 844 : 900);
    await a.go('/ik/muzikantkaart#mkVragen');
    check(await a.until(`const li=document.querySelector('#mkVragen [data-question]');return !!li&&li.textContent.includes('Olga Organisator')&&li.textContent.includes('zaterdag 14 maart')&&!!li.querySelector('a[href^="tel:"]')`, 10000), `${w}: Vragen via je pagina shows the question with a way to call back`);
    check(await a.ev(`const v=document.getElementById('vIk'),s=document.getElementById('mkVragen').getBoundingClientRect();return v.scrollWidth<=v.clientWidth+1&&s.top<innerHeight`), `${w}: the questions are in view and fit`);
    if (shots) await a.shot(`${shots}/muzikantpagina-vragen-${w}.png`);
  }
  await a.click('#mkVragen [data-q-remove]');
  check(await a.until(`return !!document.getElementById('mkVragenNone')`) && !(await a.ev(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='scene-vraag')`)), 'Weghalen: the question and its notice are gone');
  await a.click('#mkPublic summary');
  check(await find(a, '#mkPublic [name=ask]:checked'), 'Vraag deze muzikant is on by default, with its own switch');
  await a.click('#mkPublic [name=ask]');
  await a.click('#mkPublic button');
  check(await a.until(`return (await (await fetch('/api/me/releases')).json()).settings.ask===false`), 'switched off');
  await plain(org, url);
  check(await org.ev(`return !document.getElementById('askForm')&&!document.getElementById('askJump')`), 'switched off: no form on the public page');
  await a.ev(`await fetch('/api/me/muzikantkaart/public',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({on:true,ask:true})})`);

  await forms(a);
  await a.size(1440,900);
  await a.go('/ik/muzikantkaart#eigenwerk');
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
  await guestCard.click('#mkTabs [data-mktab=eigenwerk]');
  await placement(guestCard,'#ikCard [data-demo]','card-launch');
  await guestCard.click('#ikCard [data-demo]');
  check(await guestCard.until(`const d=document.querySelector('#releaseStart[open]');return d?.querySelectorAll('[data-source]').length===3 && d.querySelector('[data-source=take]')?.innerText.includes('Eigen opname')`),'the artist can launch a personal release directly from the card');
  await guestCard.click('#releaseStart [data-close]');
  // Her first demo has a bare card and no followers. A release must
  // never turn the original into a public sample on her card.
  const account=Number((await api(guestCard,'/api/me')).account);
  if(!Number.isSafeInteger(account)||account<1)throw Error('missing musician account');
  execFileSync('sqlite3',['-cmd','.timeout 5000',DB,'UPDATE accounts SET probation_off=unixepoch() WHERE id='+account]);
  for(const w of [390,1440]){
    const pub=w===1440;
    await guestCard.size(w,w===390?844:900);
    await guestCard.go(pub?'/':'/ik/muzikantkaart');
    const launch=pub?'#tDemo [data-demo]':'#ikCard [data-demo]';
    check(await find(guestCard,launch),'no band needed to release at '+w);
    if(!pub){await guestCard.type('#mkForm [name=about]','Een schets');await guestCard.click('#mkTabs [data-mktab=eigenwerk]')}
    await guestCard.click(launch);
    if(!await find(guestCard,'#releaseStart [data-source=file]')){check(false,'Bestand at '+w);break}
    await guestCard.click('#releaseStart [data-source=file]');
    await guestCard.ev(`${MAKE_WAV}
      const i=document.querySelector('#releaseStart input[type=file]'),dt=new DataTransfer();
      dt.items.add(new File([b],'zondagmiddag_demo_v3_FINAL.wav',{type:'audio/wav'}));
      i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
    check(await guestCard.until(`const d=document.querySelector('#relDlg[open]');return d?.querySelector('[name=title]')?.value==='Zondagmiddag'
      &&d.querySelector('[name=aud]:checked')?.value==='scene'&&d.querySelector('[name=own]:checked')
      &&!document.querySelector('#bandBtn .bmark')&&d.scrollWidth<=d.clientWidth+1`),'the clean title and audience are ready at '+w);
    if(!pub){
      check(await find(guestCard,'#relDlg [name=cardRegion]')&&await find(guestCard,'#relDlg [name=cardInstrument]'),'a bare card offers instrument and region');
      await guestCard.type('#relDlg [name=cardInstrument]','gitaar');
      await guestCard.ev(`const r=document.querySelector('#relDlg [name=cardRegion]');r.value='utrecht';r.dispatchEvent(new Event('change',{bubbles:true}))`);
    }else{
      await guestCard.click('#relDlg [name=aud][value=public]');
      await guestCard.click('#relDlg [name=rights]');
    }
    check(await guestCard.until(`return !!document.querySelector('#relSave:enabled')`,15000),'ready to publish');
    check(await guestCard.until(`return document.querySelector('#relDlg .rsPreview canvas')?.offsetWidth>0`,10000),'a measured personal demo shows its waveform without pressing Play');
    if(shots)await guestCard.shot(shots+'/muzikantpagina-demo-'+w+'.png');
    await guestCard.click('#relSave');
    check(await guestCard.until(`return document.querySelector('#relDone')?.innerText.includes('Nog niemand volgt je')`,10000),'a first release explains how listeners can find it');
    const card=(await api(guestCard,'/api/me/muzikantkaart')).card;
    const rel=(await api(guestCard,'/api/me/releases')).releases.find(x=>x.title==='Zondagmiddag'&&x.audience===(pub?'public':'scene'));
    check(card.on&&card.instruments.includes('gitaar')&&card.region==='utrecht'&&!card.sample_rec,'the card shows only the chosen details');
    if(!pub)check(await guestCard.ev(`return document.querySelector('#mkOn').checked&&document.querySelector('#mkForm [name=about]').value==='Een schets'&&
      document.querySelector('#mkForm [name=instruments]').value==='gitaar'&&document.querySelector('#mkForm [name=region]').value==='utrecht'`)&&!card.about,'the editor reflects publication and keeps the unsaved introduction private');
    check(rel?.kind==='demo'&&rel.own_work&&rel.replies==='on'&&!!rel.public_url===pub,'the demo keeps its intended audience and replies',rel);
    if(!rel)break;
    check(await b.ev(`return !(await fetch('/api/me/opnames/${rel.recording}/audio')).ok&&(await fetch('/api/releases/${rel.id}/audio')).ok`),'the listener hears only the release');
    if(pub)check((await fetch(new URL(rel.public_url,BASE))).ok,'inline agreement also enables her musician page');
  }
  // In no band the card is the answer to "what do I play" (P0-30): the grips follow it.
  for (const w of [390, 1440]) {
    await guestCard.size(w, w === 390 ? 844 : 900);
    await guestCard.go('/ik/instellingen#muziek');
    check(await guestCard.until(`const v=document.querySelector('[data-row="f-instrument"] .srv');return !!v&&/Gitaar/.test(v.textContent)&&v.textContent.includes('volgt je Muzikantkaart')`, 8000),
      `${w}: no band: Grepen → Instrument follows the card`, await guestCard.ev(`return document.querySelector('[data-row="f-instrument"]')?.textContent.replace(/\s+/g,' ').slice(0,160)`));
  }
  // A second tab removes the artist's card while a new release is open.
  await guestCard.go('/');
  check(await find(guestCard,'#tDemo [data-demo]'),'start another demo');
  await guestCard.click('#tDemo [data-demo]');
  check(await find(guestCard,'#releaseStart [data-source=file]'),'choose a different file');
  await guestCard.ev(`${MAKE_WAV}
    const i=document.querySelector('#releaseStart input[type=file]'),dt=new DataTransfer();
    dt.items.add(new File([b],'Middagzon.wav',{type:'audio/wav'}));
    i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await find(guestCard,'#relSave:enabled'),'a new release on the visible card is ready');
  check(await guestCard.ev(`return (await fetch('/api/me/muzikantkaart',{method:'DELETE',headers:{'X-Akkoord':'1'}})).ok`),'remove the card in a second session');
  await guestCard.click('#relSave');
  check(await guestCard.until(`return /Controleer je Muzikantkaart/.test(document.querySelector('#relDlg [role=alert]')?.innerText)`)&&!(await api(guestCard,'/api/me/muzikantkaart')).card.id,'a stale sheet cannot silently recreate the deleted card');
  finish();
} catch (e) { finish(e) }
