// Kijklinks (I12, E79): a lid makes a link for family on the night's Live
// block; family without an account open it from a chat app, see Komend, watch
// the band's stream that is not public, read the chat along, and the link
// stops when it is revoked. A signed-in viewer from outside the band writes
// along on the page; a streamer makes one in a home stream's start panel
// before the stream exists. Only the live service and media edges are synthetic.
import {execFileSync} from 'node:child_process';
import {page,check,finish,sleep} from './cdp.mjs';
import {fake} from './live-rtc.mjs';
const [base,invite,bin,db,other]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const call=(p,method,path,body)=>p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});
  const j=await r.json().catch(()=>null);return {status:r.status,j}`);
const shot=async(p,name,w)=>{if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/kijklink-${name}-${w}.png`)};
// Within the page, or within the open sheet: no sideways scroll, every
// visible control inside the screen and at least 44 px tall.
const fits=(p,scope='body')=>p.ev(`const root=document.querySelector(${JSON.stringify(scope)});const bad=[...root.querySelectorAll('button,a.btn,input:not([type=radio]):not([type=hidden])')].filter(el=>el.offsetWidth&&!el.closest('[hidden]')).filter(el=>{const r=el.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1||r.height<44}).map(el=>(el.textContent||el.name||'').trim().slice(0,30));
  return document.documentElement.scrollWidth<=innerWidth+1&&root.scrollWidth<=root.clientWidth+1&&!bad.length||bad`);
const fitsOk=async(p,scope)=>(await fits(p,scope))===true;
const PRIVATE=['Kelderzaal','Besloten notitie','Oma en opa','Noor'];
const leaks=p=>p.ev(`const t=document.body.innerText;return ${JSON.stringify(PRIVATE)}.filter(w=>t.includes(w))`);
const WHATSAPP='WhatsApp/2.23.20.0 A';
try{
  const lid=await page(base),fam=await page(base),late=await page(base),piet=await page(base);
  for(const p of [fam,late])await p.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
  await lid.join(invite,'Noor');
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  check((await call(lid,'POST','/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true})).status===200,'local synthetic video service');
  // Live and video on, public pages off: a kijklink needs neither Openbaar nor a band page.
  sql("UPDATE plans SET live=1,video=1,may_public=0 WHERE key='basis'");
  const day=sql("SELECT date('now','localtime')");
  const ev=await call(lid,'POST','/api/planner/events',{day,part:'avond',start:'23:59',kind:'optreden',state:'bevestigd',place:'Kelderzaal',note:'Besloten notitie'});
  check(ev.status===201,'tonight’s gig',ev);
  const id=ev.j.id;
  check((await call(lid,'PUT','/api/live/events/'+id,{enabled:true,audience:'band',record:true})).status===200,'Live on for the band only, with recording');
  const made=[];
  for(const [w,h] of [[390,844],[1440,900]]){
    await lid.size(w,h);
    await lid.go('/afspraak/'+id);
    check(await lid.until(`const b=document.querySelector('.bc-event [data-kijk-open]');return b?.offsetHeight>=44&&document.querySelector('.bc-event [data-kijk-line]')?.textContent.includes('Alleen de band')`,8000),w+' the night’s Live block offers Kijklinks under who watches');
    await lid.click('.bc-event [data-kijk-open]');
    check(await lid.until(`return !!document.querySelector('dialog.bc .bc-kijk [data-kijk-new]')?.offsetWidth`,5000),w+' Kijklinks opens with Nieuwe kijklink');
    await lid.click('dialog.bc [data-kijk-new]');
    check(await lid.until(`const f=document.querySelector('dialog.bc [data-kijk-form]');return f&&!f.hidden&&f.querySelector('[name=term][value="7d"]').checked&&/Tot /.test(f.querySelector('[data-kijk-until]').textContent)&&document.activeElement===f.querySelector('[name=label]')`,3000),w+' two fields: Voor wie and Geldig tot, 7 dagen by default with its date');
    await lid.type('dialog.bc [name=label]','Oma en opa '+w);
    check(await lid.ev(`const k=document.querySelector('dialog.bc [data-kijk-kept]');return !!k?.offsetWidth&&k.textContent.includes('Frameworks')`),w+' the sheet says the recording stays at Frameworks while the link lasts');
    await lid.click('dialog.bc [name=term][value="night"]');
    check(await lid.ev(`return /06:00/.test(document.querySelector('dialog.bc [data-kijk-until]').textContent)&&!document.querySelector('dialog.bc [data-kijk-kept]')?.offsetWidth`),w+' Na de avond ends the next morning, without watching back or a kept recording');
    await lid.click('dialog.bc [name=term][value="7d"]');
    await shot(lid,'form',w);
    await lid.ev(`window.__shared=[];navigator.share=async d=>{window.__shared.push(d.url)}`);
    await lid.click('dialog.bc [data-kijk-form] [type=submit]');
    check(await lid.until(`const u=document.querySelector('dialog.bc [data-kijk-url]')?.value||'';return /\\/kijken\\/[0-9a-f]{32}$/.test(u)&&!document.querySelector('dialog.bc [data-kijk-made]').hidden`,6000),w+' Link maken shows the link once, in full');
    const url=await lid.ev(`return document.querySelector('dialog.bc [data-kijk-url]').value`);
    made.push(new URL(url).pathname);
    await lid.click('dialog.bc [data-kijk-share]');
    check(await lid.until(`return window.__shared.length===1&&window.__shared[0]===${JSON.stringify(url)}`,3000),w+' Delen hands the kijklink to the share sheet');
    check(await lid.until(`return [...document.querySelectorAll('dialog.bc [data-kijk-list] li')].some(li=>li.textContent.includes('Oma en opa ${w}')&&li.textContent.includes('Noor')&&li.querySelector('[data-kijk-revoke]'))`,4000),w+' the list names it, who made it, until when, and Intrekken');
    check(await lid.ev(`return !document.querySelector('dialog.bc [data-kijk-list]').textContent.includes(${JSON.stringify(made.at(-1).slice(8))})`),w+' the list never shows the link again');
    const sheetFit=await fits(lid,'dialog.bc');
    check(sheetFit===true,w+' the kijklink sheet fits',sheetFit);
    await shot(lid,'made',w);
    await lid.click('dialog.bc [data-kijk-done]');
    await lid.ev(`document.querySelector('dialog.bc')?.close()`);
    check(await lid.until(`return document.querySelector('.bc-event [data-kijk-line]')?.textContent.includes('+ ${made.length} kijklink')`,5000),w+' the Live block counts the kijklinks');
  }
  const link=made[0];
  // Family without an account: the link from the chat app, before the night.
  for(const [w,h] of [[390,844],[1440,900]]){
    await fam.size(w,h);
    await fam.go(link);
    check(await fam.until(`return !!document.querySelector('[data-countdown]')?.textContent.includes('23:59')&&!!document.querySelector('[data-kijk]')&&!!document.querySelector('a[data-ics]')&&document.body.innerText.includes('Geen account nodig')`,6000),w+' Komend with the countdown, Zet in mijn agenda and no account needed');
    check(!(await leaks(fam)).length&&await fam.ev(`return !document.querySelector('[data-signin],[data-follow],[data-share]')`),w+' no venue, notes, label or names, and no follow or share for family',await leaks(fam));
    check(await fitsOk(fam),w+' the poster fits',await fits(fam));
    await shot(fam,'poster',w);
  }
  const preview=await (await fetch(base+link,{headers:{'User-Agent':WHATSAPP,'Accept-Language':'*'}})).text();
  const title=/property="og:title" content="([^"]*)"/.exec(preview)?.[1]||'';
  check(/live · .*23:59/.test(title)&&!PRIVATE.some(w=>preview.includes(w)),'the chat-app preview: the band, live, the date and start, nothing private',title);
  const ics=await (await fetch(base+'/kijken/ics/'+link.slice(8))).text();
  check(ics.includes('BEGIN:VEVENT')&&ics.includes('URL:')&&!ics.includes('Kelderzaal'),'Zet in mijn agenda gives one entry without the venue');
  // The band goes live for the band only; the open poster turns into the player.
  const stream=await call(lid,'POST','/api/live/streams',{event:id,audience:'band',record:true,chat:true,replay:'none',notice:true});
  check(!!stream.j?.id,'a stream for the band only',stream);
  if(!stream.j?.id)throw Error('no stream');
  check(await lid.until(`return (await (await fetch('/api/live/streams/${stream.j.id}')).json()).state==='live'`,23000),'the stream is live');
  check(await fam.until(`return location.pathname==='${link}'&&!!document.querySelector('#watch')?.offsetWidth&&!window.edges.length`,15000),'the open poster becomes the player at the same link, without autoplay');
  for(const [w,h] of [[390,844],[1440,900]]){
    await fam.size(w,h);
    await fam.go(link);
    await fam.click('#watch');
    check(await fam.until(`return window.edges.some(e=>e.host==='playback.test'&&e.safe&&e.token)&&document.querySelector('video').srcObject?.active`,9000),w+' family watch the band’s stream without an account');
    check(await fam.until(`return !!document.querySelector('[data-quality]')?.offsetWidth`,5000),w+' Kwaliteit with Alleen geluid');
    check(await fitsOk(fam)&&!(await leaks(fam)).length,w+' the player fits and shows nothing private',await fits(fam));
    await shot(fam,'live',w);
  }
  check((await call(lid,'POST','/api/live/streams/'+stream.j.id+'/chat',{action:'post',body:'Welkom familie'})).status===200,'the band writes in the chat');
  check(await fam.until(`const log=document.querySelector('[role=log]');return log?.innerText.includes('Welkom familie')&&!document.querySelector('textarea')&&document.querySelector('aside').innerText.includes('Meeschrijven kan met een account')`,9000),'family read the chat along; the chat says writing takes an account (M49)');
  check((await call(fam,'POST','/api/live/streams/'+stream.j.id+'/chat',{action:'post',body:'Hoi'})).status===401,'without an account nobody writes');
  check(await fam.ev(`const a=document.querySelector('aside a[data-chat-signin]');return !!a?.offsetWidth&&a.getAttribute('href')==='/live/k-${link.slice(8)}'&&!document.querySelector('aside [data-chat-form]')?.offsetWidth`),'family see Inloggen to write, no form');
  // S84: that Inloggen opens the sign-in over the landing page; Terug returns to the stream.
  await fam.size(390,844);
  await fam.click('aside a[data-chat-signin]');
  check(await fam.until(`return location.pathname==='/'&&new URLSearchParams(location.search).get('terug')==='${link}'&&document.getElementById('loginCard')?.open&&!!document.getElementById('loginClose')?.offsetWidth&&!!document.getElementById('loginReturn')?.offsetWidth`,8000),'signed out, Inloggen to write opens the sign-in instead of a not-found page',await fam.ev(`return location.href+' '+(document.querySelector('h1,h2')?.textContent||'')`));
  await shot(fam,'chat-signin',390);
  await fam.click('#loginClose');
  check(await fam.until(`return location.pathname==='${link}'&&!!document.querySelector('#watch')?.offsetWidth`,8000),'Terug returns to the stream');
  await fam.size(1440,900);
  await fam.click('#watch');
  check(await fam.until(`return document.querySelector('video').srcObject?.active`,9000),'family watch on after Terug');
  // Someone signed in from outside the band who got the link writes along on the page.
  await piet.join(other,'Piet');
  for(const [w,h] of [[390,844],[1440,900]]){
    await piet.size(w,h);
    await piet.go(link);
    check(await piet.until(`const f=document.querySelector('aside [data-chat-form]');return !!f?.offsetWidth&&!document.querySelector('aside a[data-chat-signin]')&&document.querySelector('[role=log]')?.innerText.includes('Welkom familie')`,9000),w+' a signed-in kijklink viewer gets the chat form');
    check(await fitsOk(piet),w+' the page with the chat form fits',await fits(piet));
    await shot(piet,'write',w);
  }
  await piet.type('aside [data-chat-form] textarea','Hoi van Piet');
  await piet.click('aside [data-chat-form] button');
  check(await piet.until(`return [...document.querySelectorAll('[role=log] p')].some(p=>p.innerText.includes('Piet')&&p.innerText.includes('Hoi van Piet'))&&!document.querySelector('aside textarea').value`,6000),'the message shows in the page’s chat');
  check(await lid.until(`const r=await (await fetch('/api/live/streams/${stream.j.id}/chat')).json();return r.messages.some(m=>m.name==='Piet'&&m.body==='Hoi van Piet')`,6000),'the band reads it in the app');
  await shot(fam,'chat',1440);
  // Revoke the second link in the app: it stops working for whoever has it.
  await lid.size(1440,900);
  await lid.go('/afspraak/'+id);
  check(await lid.until(`return !!document.querySelector('.bc-event [data-kijk-open]')?.offsetWidth`,8000),'Kijklinks during the stream');
  await lid.click('.bc-event [data-kijk-open]');
  check(await lid.until(`return [...document.querySelectorAll('dialog.bc [data-kijk-list] li')].length===2`,5000),'both links listed');
  await lid.ev(`[...document.querySelectorAll('dialog.bc [data-kijk-list] li')].find(li=>li.textContent.includes('Oma en opa 1440')).querySelector('[data-kijk-revoke]').click()`);
  check(await lid.until(`return document.querySelector('dialog.bc [data-kijk-status]').textContent.includes('Ingetrokken')&&document.querySelectorAll('dialog.bc [data-kijk-list] li').length===1`,5000),'Intrekken removes it and says what happens');
  await lid.ev(`document.querySelector('dialog.bc')?.close()`);
  const gone=await fetch(base+made[1]);
  check(gone.status===410&&(await gone.text()).includes('Deze link werkt niet meer'),'a revoked kijklink says it no longer works');
  for(const [w,h] of [[390,844],[1440,900]]){
    await late.size(w,h);
    await late.go(made[1]);
    check(await late.until(`return document.body.innerText.includes('Vraag de band om een nieuwe')&&!document.querySelector('#watch')?.offsetWidth&&!document.body.innerText.includes('De Wolven')`,5000)&&!(await leaks(late)).length&&await fitsOk(late),w+' the revoked page asks for a new link, without the band’s details',await fits(late));
    await shot(late,'revoked',w);
  }
  check((await (await fetch(base+'/api/kijken/'+made[1].slice(8)+'/play?protocol=HLS',{method:'POST',headers:{'X-Akkoord':'1'}})).status)===404,'no new grant through a revoked link');
  // S84: a "na de avond" link for the neighbours, opened again after the night.
  const nightLink=(await call(lid,'POST','/api/live/events/'+id+'/kijklinks',{label:'Buren',term:'night'})).j?.path||'';
  check(/^\/kijken\/[0-9a-f]{32}$/.test(nightLink),'a kijklink until after the night',nightLink);
  // After the stream: watching back while the link lasts.
  check((await call(lid,'POST','/api/live/streams/'+stream.j.id+'/stop',{})).status===200,'the band stops');
  check(await fam.until(`return document.querySelector('.tag')?.textContent==='Afgelopen'`,16000),'family see the end');
  check(await fam.until(`return !!document.querySelector('a[data-replay]')?.offsetWidth`,40000),'Terugkijken while the link lasts');
  await shot(fam,'replay',390);
  // A home stream: the streamer makes a kijklink in the start panel, before
  // the stream exists; it becomes valid when the stream starts.
  check((await call(lid,'PUT','/api/me/muzikantkaart',{on:true,name:'Noor',instruments:['bas'],region:'utrecht'})).status===200,'Noor has a musician card');
  let homeLink='';
  for(const [w,h] of [[390,844],[1440,900]]){
    await lid.size(w,h);
    await lid.go('/ik');
    check(await lid.until(`return !!document.querySelector('#ovLive button:enabled')?.offsetWidth`,8000),w+' Live gaan in Ik');
    await lid.click('#ovLive button');
    check(await lid.until(`const s=document.querySelector('dialog.bc [name=target]');const b=document.querySelector('dialog.bc .bc-fields [data-kijk-open]');return s?.value==='0'&&b?.offsetHeight>=44`,8000),w+' the home start panel offers Kijklinks');
    await lid.click('dialog.bc .bc-fields [data-kijk-open]');
    check(await lid.until(`return !!document.querySelector('dialog.bc .bc-kijk [data-kijk-new]')?.offsetWidth`,5000),w+' Kijklinks opens over the start panel');
    await lid.click('dialog.bc .bc-kijk [data-kijk-new]');
    await lid.type('dialog.bc .bc-kijk [name=label]','Buren '+w);
    await lid.click('dialog.bc .bc-kijk [data-kijk-form] [type=submit]');
    check(await lid.until(`return /\\/kijken\\/[0-9a-f]{32}$/.test(document.querySelector('dialog.bc .bc-kijk [data-kijk-url]')?.value||'')`,6000),w+' the link is made before the stream');
    homeLink=new URL(await lid.ev(`return document.querySelector('dialog.bc .bc-kijk [data-kijk-url]').value`)).pathname;
    const sheetFit=await fits(lid,'dialog.bc:has(.bc-kijk)');
    check(sheetFit===true,w+' the kijklink sheet over the start panel fits',sheetFit);
    await shot(lid,'home',w);
    await lid.ev(`document.querySelector('dialog.bc:has(.bc-kijk)')?.close()`);
    check(await lid.until(`return !!document.querySelector('dialog.bc [data-start]')`,3000),w+' closing Kijklinks returns to the start panel');
    await lid.ev(`document.querySelector('dialog.bc')?.close()`);
  }
  const status=async l=>(await (await fetch(base+'/api'+l+'/status')).json()).state;
  check(await status(homeLink)==='upcoming','the home link waits for the stream');
  const band=(await call(lid,'GET','/api/me')).j.workspace.id;
  let home;
  for(let i=0;i<20&&!home?.j?.id;i++){home=await call(lid,'POST','/api/live/streams',{audience:'band',band,record:false,chat:true,replay:'none'});if(!home.j?.id)await sleep(1000)}
  check(!!home?.j?.id,'a home stream for the band',home);
  check(await lid.until(`return (await (await fetch('/api/live/streams/${home?.j?.id}')).json()).state==='live'`,23000),'the home stream is live');
  check(await status(homeLink)==='live','the home link plays once the stream starts');
  // S89 (PERSONAS R9): Noor's card has no public page, so the home link names
  // nobody: a neutral line in the page and the chat app's preview, never her name.
  const homeCard=await (await fetch(base+homeLink,{headers:{'User-Agent':WHATSAPP,'Accept-Language':'nl'}})).text();
  const og=(homeCard.match(/og:title" content="([^"]*)"/)||[])[1]||'';
  check(/^Een livestream · /.test(og)&&!homeCard.includes('Noor'),'the home link preview names nobody without a public card page',og);
  await fam.size(390,844);
  await fam.send('Page.bringToFront');await fam.send('Page.navigate',{url:base+homeLink});await sleep(500);
  check(await fam.until(`return document.querySelector('header h1')?.textContent==='Een livestream'`,8000),'the home link page reads Een livestream');
  check(await fam.ev(`return document.querySelector('[data-kijk]')?.textContent`)==='Via een kijklink','W63: a person\'s link reads Via een kijklink, not the band\'s');
  check((await leaks(fam)).length===0,'the home link page shows no name',await leaks(fam));
  for(const [w,h] of [[390,844],[1440,900]])for(const dk of [false,true]){
    await fam.size(w,h);
    await fam.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:dk?'dark':'light'}]});
    await sleep(250);
    await shot(fam,'home-anon'+(dk?'-dark':''),w);
  }
  // W63: the same page in English says it is a watch link, not the band's.
  { const ua=await fam.ev('return navigator.userAgent');
    await fam.send('Emulation.setUserAgentOverride',{userAgent:ua,acceptLanguage:'en'});
    await fam.send('Emulation.setEmulatedMedia',{features:[]});
    await fam.send('Page.navigate',{url:base+homeLink});await sleep(500);
    check(await fam.until(`return document.querySelector('[data-kijk]')?.textContent==='Through a watch link'`,8000),'W63: the home link in English reads Through a watch link',await fam.ev(`return document.querySelector('[data-kijk]')?.textContent`));
    for(const [w,h] of [[390,844],[1440,900]]){await fam.size(w,h);await sleep(250);await shot(fam,'home-anon-en',w)}
    await fam.send('Emulation.setUserAgentOverride',{userAgent:ua,acceptLanguage:'nl'}); }
  // S84: after the night the family's link points on: the band page, and
  // following the band by mail. The band page and mail follow are on now.
  sql("UPDATE plans SET may_public=1 WHERE key='basis'");
  sql("UPDATE accounts SET probation_off=unixepoch()");
  const slug=(await call(lid,'PUT','/api/band/page',{public:{on:true,takes:true}})).j?.public?.slug;
  check(!!slug,'the band page is public',slug);
  let relay=(await call(lid,'GET','/api/admin/mail')).j;
  await call(lid,'PUT','/api/admin/mail',{rev:relay?.rev??0,host:'smtp.voorbeeld.nl',port:587,mode:'starttls',user:'akkoord',password:'e2e-geheim',from:'akkoord@voorbeeld.nl',from_name:'Akkoord'});
  check((await call(lid,'POST','/api/admin/mail/test',{to:'beheer@voorbeeld.nl'})).j?.ok,'a mail relay with a passed test mail');
  relay=(await call(lid,'GET','/api/admin/mail')).j;
  check((await call(lid,'PUT','/api/admin/mail',{rev:relay?.rev,fans:true})).j?.fans===true,'Volgen per e-mail on');
  const onward=`const p=document.querySelector('.poster a[data-page]'),m=document.querySelector('.poster a[data-follow-mail]');return !!p?.offsetWidth&&p.getAttribute('href')==='/p/${slug}'&&m?.getAttribute('href')==='/p/${slug}#volgen'`;
  check(await status(nightLink)==='ended','the night link after the stream: Afgelopen');
  for(const [w,h] of [[390,844],[1440,900]]){
    await late.size(w,h);
    await late.go(nightLink);
    check(await late.until(onward,6000)&&await fitsOk(late),w+' Afgelopen on the kijklink: Naar de bandpagina and Volg de band per e-mail',await fits(late));
    await shot(late,'after',w);
  }
  await late.click('.poster a[data-follow-mail]');
  check(await late.until(`return location.pathname==='/p/${slug}'&&!!document.getElementById('volgForm')`,8000),'Volg de band per e-mail opens the band page’s follow form');
  // The next morning the night's link has expired: a 410, still pointing on.
  sql("UPDATE kijklinks SET until_at=1 WHERE label='Buren'");
  const expired=await fetch(base+nightLink);
  check(expired.status===410&&(await expired.text()).includes(`href="/p/${slug}" data-page`),'expired after the night: 410 with the way to the band');
  // Video and live switched off on the server: the 410 poster, not a plain 404.
  sql("UPDATE fw_connector SET enabled=0 WHERE id=1");
  const dark=await fetch(base+link);
  const darkText=await dark.text();
  check(dark.status===410&&darkText.includes('Kijken staat op deze server uit')&&darkText.includes('data-still')&&darkText.includes(`href="/p/${slug}" data-page`),'Frameworks off: a 410 poster with the band page',dark.status);
  for(const [w,h] of [[390,844],[1440,900]]){
    await late.size(w,h);
    await late.go(link);
    check(await late.until(`return document.body.innerText.includes('Kijken staat op deze server uit')&&!!document.querySelector('.poster a[data-page]')?.offsetWidth`,6000)&&await fitsOk(late),w+' the poster with live off fits',await fits(late));
    await shot(late,'dark',w);
  }
  finish();
}catch(e){finish(e)}
