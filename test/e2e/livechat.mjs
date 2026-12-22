// Real broadcast setup and participant controls. Only media transport and
// camera access are simulated; no provider sees a chat message.
import {execFileSync} from 'node:child_process';
import {page,check,finish} from './cdp.mjs';
import {fake} from './live-rtc.mjs';
const [base,invite,second,third,bin,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const post=(p,url,body)=>p.ev(`const r=await fetch(${JSON.stringify(url)},{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})});return {status:r.status,j:await r.json().catch(()=>null)}`);
const front=p=>p.send('Page.bringToFront');
const visible=(p,sel)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})?.offsetWidth`,12000);
const menu=(p,action)=>p.click(`.pop.ctx button[data-a="${action}"]`);
const controls=async(p,action)=>{
  await front(p);
  await visible(p,'.liveChat [data-controls-chat]');
  await p.click('.liveChat [data-controls-chat]');
  await menu(p,action);
};
const message=async(p,body)=>{
  await front(p);
  await visible(p,'.liveChat form input');
  await p.type('.liveChat form input',body);
  await p.click('.liveChat form [type=submit]');
  return p.until(`return [...document.querySelectorAll('.liveChat [data-line]')].find(e=>e.innerText.includes(${JSON.stringify(body)}))?.dataset.line`);
};
const sees=async(p,id,gone=false)=>{
  await front(p);
  return p.until(`return Boolean(document.querySelector('.liveChat [data-line="${id}"]'))!==${gone}`,12000);
};
const moderate=async(p,id,action)=>{
  await front(p);
  await p.click(`.liveChat [data-line="${id}"] button`);
  await menu(p,action);
};
const lineTarget=id=>`.liveChat [data-line="${id}"]`;
const messageContext=(p,id)=>p.ev(`const el=document.querySelector('${lineTarget(id)} > div'),r=el.closest('.lc-log').getBoundingClientRect();
  return !el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.left+16,clientY:r.top+16}))`);
const actions=p=>p.ev(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(b=>b.dataset.a).join(',')`);
const escape=p=>p.ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
const hostContext=async(p,id,w)=>{
  await front(p);
  const target=lineTarget(id);
  check(await p.ev(`const el=document.querySelector('${target} > div'),sel=getSelection(),range=document.createRange();
    const native=t=>t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
    range.selectNodeContents(el);sel.removeAllRanges();sel.addRange(range);
    const kept=native(el)&&!sel.isCollapsed;sel.removeAllRanges();
    return kept&&native(document.querySelector('.bc-air .liveChat form input'))&&native(document.querySelector('.bc-air video'))&&!document.querySelector('.pop.ctx')`),
    w+' selection, composer and camera preview retain native menus');
  await p.click(target+' button');
  const expected=await actions(p);
  await escape(p);
  check(await messageContext(p,id)&&await actions(p)===expected&&expected==='remove,mute,block,report',
    w+' context actions match the visible host menu exactly',expected);
  check(await p.ev(`const m=document.querySelector('dialog.bc-air[open] > .pop.ctx');
    if(!m||!m.contains(document.activeElement))return false;
    const r=m.querySelector('button[data-a=remove]').getBoundingClientRect();
    return m.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))`),w+' host menu is reachable above the live dialog');
  await p.ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'a',bubbles:true,cancelable:true}))`);
  await escape(p);
  check(await p.ev(`return document.activeElement===document.querySelector('${target} button')&&
    document.querySelector('.bc-air video').srcObject.getVideoTracks().length===1&&!document.querySelector('.pop.ctx')`),
    w+' menu shortcuts leave the camera alone and Escape restores message focus');
  const key=w===390?'ContextMenu':'F10';
  check(await p.ev(`return !document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',shiftKey:${key==='F10'},bubbles:true,cancelable:true}))`)&&await actions(p)===expected,
    w+' keyboard reaches the same message actions');
  await escape(p);
};
const fits=p=>p.ev(`const chat=document.querySelector('.liveChat'),log=chat.querySelector('.lc-log'),send=chat.querySelector('form button');
  return chat.scrollWidth<=chat.clientWidth+1&&log.scrollWidth<=log.clientWidth+1&&log.clientHeight>=48&&
    document.documentElement.scrollWidth<=innerWidth+1&&send.offsetWidth>=44&&send.offsetHeight>=44`);
try{
  const host=await page(base),mod=await page(base),viewer=await page(base),guest=await page(base);
  const clients=[host,mod,viewer];
  for(const p of clients)await p.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
  await host.join(invite,'Noor');await mod.join(second,'Ari');await viewer.join(third,'Tess');
  // Every lid of the band moderates its streams (AGENTS rule 5); Ari and Tess
  // play along as invallers, so they start as ordinary viewers.
  sql("UPDATE members SET tier='invaller' WHERE display_name IN ('Ari','Tess')");
  await guest.go('/');
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  check((await post(host,'/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true})).status===200,'in-process broadcast transport connected');
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'");
  const ev=await post(host,'/api/planner/events',{day:sql("SELECT date('now','localtime')"),kind:'repetitie',part:'avond',state:'bevestigd'});
  check(ev.status===201,'host creates the rehearsal');
  await host.size(390,844);await host.go('/afspraak/'+ev.j.id);
  await visible(host,'[data-bc=settings]');await host.click('[data-bc=settings]');
  await host.click('.bc [name=enabled]');await host.click('.bc [data-start]');
  await visible(host,'[data-bc=open]');await host.click('[data-bc=open]');
  await host.until(`return !document.querySelector('.bc [data-start]')?.disabled&&window.constraints?.video`);
  await host.click('.bc [data-trial]');
  const promote=await host.until(`return !!document.querySelector('.bc-air [data-promote]:enabled')?.offsetWidth`,19000);
  check(promote,'go live from the private rehearsal');
  if(!promote)throw Error('No promotion from the running trial');
  const trial=Number(sql("SELECT max(id) FROM live_streams WHERE trial AND state='live'"));
  check(trial>0&&await viewer.ev(`return (await fetch('/api/live/streams/${trial}/chat')).status===404`),'trial has no readable chat');
  await host.click('.bc-air [data-promote]');
  check(await host.until(`return !!document.querySelector('.bc-air .liveChat form input')?.offsetWidth`,26000),'host chat appears with the real live signal');
  const id=Number(sql("SELECT max(id) FROM live_streams WHERE state='live'"));
  check(id===trial&&await host.ev(`return window.edges.filter(e=>e.host==='ingest.test').length===1`),'chat opens on the same connection');
  const path=`/api/live/streams/${id}/chat`;
  check(await guest.ev(`return (await fetch('${path}')).status===401`),'a signed-out viewer cannot read a band rehearsal chat');
  for(const p of [mod,viewer]){await p.go('/live/'+id);check(await visible(p,'.liveChat form input'),'viewer opens the signed-in chat')}
  const help=await message(mod,'Ik help met de chat');
  check(await sees(host,help),'the host sees the volunteer');
  await controls(host,'moderators');
  await visible(host,'.pop.ctx button[data-a=assign]');await menu(host,'assign');
  await front(mod);
  check(await visible(mod,'.liveChat [data-controls-chat]'),'the appointed viewer can moderate');
  check(await mod.ev(`return !(await(await fetch('/api/live/streams/${id}')).json()).viewers&&!document.querySelector('#vLive [data-count]')`),'a moderator receives no audience count');
  for(const [w,h] of [[390,844],[1440,960]]){
    for(const p of clients)await p.size(w,h);
    const line=await message(viewer,'Hoe klinkt het? '+w+' '+'bas'.repeat(43));
    check(line&&await sees(mod,line)&&await sees(host,line),w+' both moderators see the message');
    for(const [p,role] of [[host,'host'],[mod,'moderator'],[viewer,'viewer']]){
      await front(p);
      check(await fits(p),w+' '+role+' chat wraps without horizontal scrolling and composer has a full touch target');
      if(p===host&&w===390){
        const row=await p.ev(`const keys=document.querySelector('.bc-air .bc-keys'),stop=keys.querySelector('[data-stop]');
          const grid=keys.getBoundingClientRect(),r=stop.getBoundingClientRect();
          return {buttons:[...keys.children].filter(b=>b.offsetWidth).length,width:r.width,available:grid.width,
            hit:stop.contains(document.elementFromPoint(r.left+r.width*.75,r.top+r.height/2))}`);
        // Markeren, Knippen and Alleen geluid, plus the Kijklinks cell on a stream that is not Openbaar (E79).
        check(row.buttons===4&&row.width>=row.available-1&&row.hit,'390: with four visible controls, Stoppen fills the last row and accepts a tap on its right half',row);
      }
      if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/livechat-${role}-${w}.png`);
    }
    await hostContext(host,line,w);
    await front(viewer);
    check(await messageContext(viewer,help)&&await actions(viewer)==='report',w+' a viewer gets only the existing report action');
    await menu(viewer,'report');
    await visible(viewer,'#reportSend');await viewer.click('#reportSend');
    check(await viewer.until(`return !document.querySelector('#reportSend')`),w+' the regular report dialog sends the message');
    check(Number(sql("SELECT count(*) FROM reports WHERE kind='live_chat' AND target_id="+help))>0,w+' the report reached moderation');
    await front(mod);
    if(w===390){
      await mod.ev(`const el=document.querySelector('${lineTarget(line)} > div'),r=el.closest('.lc-log').getBoundingClientRect();
        el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch',isPrimary:true,button:0,clientX:r.x+16,clientY:r.y+16}))`);
      check(await visible(mod,'.pop.ctx.sheet button[data-a=remove]'),'a stationary touch opens the moderator sheet');
      await mod.ev(`document.querySelector('${lineTarget(line)} > div').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerType:'touch',isPrimary:true}))`);
    }else check(await messageContext(mod,line),'right-click opens the moderator menu');
    await menu(mod,'remove');
    check(await sees(viewer,line,true)&&await sees(host,line,true),w+' removing a message retracts it for sender and host');
  }
  await controls(mod,'slow');
  await front(viewer);
  check(await viewer.until(`return document.querySelector('.liveChat [data-slow]')?.textContent==='Langzaam'`,10000),'a moderator can enable slow mode');
  sql(`UPDATE live_chat SET at=unixepoch() WHERE account=(SELECT account_id FROM members WHERE display_name='Tess')`);
  check((await post(viewer,path,{action:'post',body:'te snel'})).status===429,'the server enforces slow mode even after removal');
  await controls(mod,'slow');
  await front(viewer);
  await viewer.until(`return !document.querySelector('.liveChat [data-slow]').textContent`,10000);
  const mute=await message(viewer,'Tijdelijk stil');
  check(await sees(mod,mute),'viewer can write after slow mode is turned off');
  await moderate(mod,mute,'mute');
  await front(viewer);
  check(await viewer.until(`return document.querySelector('.liveChat .lc-notice')?.textContent.includes('gedempt')`,10000),'the muted viewer sees the remaining time');
  await controls(host,'switch');
  await front(viewer);
  check(await viewer.until(`return document.querySelector('.liveChat form').hidden&&document.querySelector('.liveChat .lc-notice').textContent.includes('uitgezet')`,10000)&&await sees(viewer,help),'turning chat off keeps posted messages visible');
  await controls(host,'switch');
  await front(host);
  await host.until(`return !document.querySelector('.liveChat form').hidden`);
  await moderate(host,mute,'block');
  await visible(host,'dialog[open] [value=ok]');
  await host.click('dialog[open] [value=ok]');
  check(await host.until(`return (await (await fetch('/api/me/privacy')).json()).live_blocks.some(b=>b.name==='Tess')`),'a block is listed under the host’s privacy settings');
  check(await messageContext(host,help)&&await actions(host)==='remove,report','a fellow moderator has no mute or block command');
  check((await post(mod,path,{action:'remove',id:Number(help)})).status===200,'another moderator retracts a message in an open menu');
  check(await host.until(`return !document.querySelector('${lineTarget(help)}')&&!document.querySelector('.pop.ctx')`,10000),'a retracted message leaves no stale actions or preview');
  // A new public concert has its own audience. Enter from the signed-out agenda.
  check((await post(host,'/api/live/streams/'+id+'/stop',{})).status===200,'end the private rehearsal');
  await host.until(`return (await(await fetch('/api/live/streams/${id}')).json()).state==='ended'`,20000);
  const gig=await post(host,'/api/planner/events',{day:sql("SELECT date('now','localtime')"),kind:'optreden',part:'middag',state:'bevestigd'});
  const put=(url,value)=>host.ev(`return (await fetch('${url}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(value)})})).ok`);
  check(gig.status===201&&await put('/api/band/page',{region:'utrecht',public:{on:true,gigs:true}})&&
    await put('/api/band/page/gigs/'+gig.j.id,{public:true})&&await put('/api/live/events/'+gig.j.id,{enabled:true,audience:'public'}),'concert listed for public viewing');
  // Before the show the band picks who looks after the chat: someone who is
  // not on stage. The pick holds from the stream's first second.
  for(const [w,h] of [[390,844],[1440,960]]){
    await front(host);await host.size(w,h);await host.go('/afspraak/'+gig.j.id);
    await visible(host,'[data-bc=settings]');await host.click('[data-bc=settings]');
    check(await visible(host,'.bc [data-mods] [data-mod-list] label'),w+' Live instellen offers moderators before the show');
    const names=await host.ev(`return [...document.querySelectorAll('.bc [data-mods] [data-mod-list] label')].map(l=>l.innerText)`);
    check(names.some(n=>n.startsWith('Ari'))&&names.some(n=>n.startsWith('Tess'))&&await host.ev(`return document.querySelector('.bc [data-mod-status]').innerText.includes('Nog geen moderatoren')||document.querySelector('.bc [data-mod-status]').innerText.includes('Ari')`),w+' band members are candidates and the empty state is said',names);
    check(await host.ev(`const d=document.querySelector('dialog.bc[open]');return d.scrollWidth<=d.clientWidth+1&&[...d.querySelectorAll('[data-mods] label')].every(l=>l.getBoundingClientRect().height>=44)`),w+' the picker fits and every row is a full touch target');
    await host.ev(`const l=[...document.querySelectorAll('.bc [data-mods] label')].find(l=>l.innerText.startsWith('Ari'));if(!l.querySelector('input').checked)l.querySelector('input').click()`);
    check(await host.until(`return document.querySelector('.bc [data-mod-status]').innerText.includes('Moderatoren: Ari')`,8000),w+(w===390?' the pick is saved at once and named':' the pick is still there when the settings open again'));
    if(process.env.E2E_SHOTS)await host.shot(`${process.env.E2E_SHOTS}/livechat-premods-${w}.png`);
    await host.ev(`document.querySelector('dialog.bc[open]').close()`);
  }
  check(sql(`SELECT group_concat(m.display_name) FROM live_event_moderators l JOIN members m ON m.id=l.member_id WHERE l.event_id=${gig.j.id}`)==='Ari','exactly Ari is picked for the concert');
  const concert=await post(host,'/api/live/streams',{event:gig.j.id,audience:'public',chat:true,notice:true,rights:true});
  if(!concert.j?.id)throw Error('concert setup '+concert.status);
  const api='/api/live/streams/'+concert.j.id;
  check(await host.until(`return (await(await fetch('${api}')).json()).state==='live'`,24000),'second signal on air');
  await front(guest);
  await guest.send('Page.navigate',{url:base+'/uitagenda'});
  await visible(guest,'a[href^="/kijken/"]');
  await guest.click('a[href^="/kijken/"]');
  check(await visible(guest,'#watch'),'guest reaches the public concert');
  await mod.go('/live/'+concert.j.id);
  check(await mod.until(`return document.querySelector('.liveChat .lc-public')?.innerText.includes('Deze chat is openbaar te lezen')`),'writer sees the public audience before posting');
  check(sql(`SELECT count(*) FROM live_rooms WHERE owner_kind='stream' AND owner_id=${concert.j.id}`)==='0'&&await visible(mod,'.liveChat [data-controls-chat]'),'the picked moderator has the chat controls from the first second, before anyone wrote');
  await controls(mod,'slow');
  check(await mod.until(`return document.querySelector('.liveChat [data-slow]')?.textContent==='Langzaam'`,10000),'the picked moderator slows the chat without being appointed in it');
  await controls(mod,'slow');
  await mod.until(`return !document.querySelector('.liveChat [data-slow]').textContent`,10000);
  const line=await message(mod,'Een mooie avond');
  await front(guest);
  check(await guest.until(`const log=document.querySelector('[role=log]');return log?.innerText.includes('Ari')&&log.innerText.includes('Een mooie avond')`,8000),'signed-out visitor reads the new line with its name');
  for(const action of ['post','remove','mute'])check((await post(guest,api+'/chat',{action,id:Number(line),body:'Gast'})).status===401,'signed out cannot '+action);
  check((await post(host,api+'/chat',{action:'remove',id:Number(line)})).status===200,'host removes the public message');
  check(await guest.until(`const log=document.querySelector('[role=log]');return log&&!log.textContent.includes('Een mooie avond')`,8000),'removed messages disappear for visitors');
  // A lid of the band moderates without being picked or appointed.
  sql("UPDATE members SET tier='lid' WHERE display_name='Tess'");sql('DELETE FROM live_chat_blocks');
  await front(viewer);await viewer.go('/live/'+concert.j.id);
  check(await visible(viewer,'.liveChat [data-controls-chat]')&&(await post(viewer,api+'/chat',{action:'slow'})).status===200,'a lid of the band moderates the stream on top of the picked moderator');
  check((await post(viewer,api+'/chat',{action:'disable'})).status===403,'a lid moderates but does not switch the chat off');
  finish();
}catch(e){finish(e)}
