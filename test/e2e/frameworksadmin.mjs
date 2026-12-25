// Go through the operator's setup journey. This runs only with
// -fake-frameworks, which has no network transport.
import { execFileSync } from 'node:child_process';
import { uploadClip } from './video-zuinig.mjs';
import { page, check, finish } from './cdp.mjs';
const [base,invite,bin,db]=process.argv.slice(2);
try {
  const a=await page(base);
  await a.size(1440,1000);
  await a.join(invite,'Noor');
  const id=await a.ev(`return (await (await fetch('/api/me')).json()).id`);
  execFileSync(bin,['admin','grant','-account',String(id),'-data',db]);
  const state=expected=>a.until(`return document.querySelector('#admFW')?.dataset.state===${JSON.stringify(expected)}`,8000);
  const privacy=()=>a.ev(`return (await (await fetch('/privacy')).text()).includes('Video en live via Frameworks')`);
  // An admin event can redraw the panel after our own POST. Resolve the
  // enabled control and act on that same render in one browser turn.
  const click=async(key,prepare='')=>{
    if(!await a.until(`const b=document.querySelector('[data-fw="${key}"]:enabled');
      if(!b)return false;
      ${prepare}
      b.click();return true`))throw Error('Missing enabled Frameworks action: '+key);
  };
  await a.go('/beheer');
  check(await a.until(`return document.querySelector('#admSetup [data-journey=video]')?.dataset.state==='uit'`,8000),'connector off on a new server');
  await a.click('#admSetup [data-journey=video] [data-setup-action]');
  check(await state('Uit')&&!await privacy(),'setup opens the configuration and leaves the privacy page alone');
  // The setup in plain words (A2 OPR-15): four steps, what Frameworks gets, no developer words in the labels.
  const steps=await a.until(`const f=document.querySelector('#fwForm');return f&&{n:f.querySelectorAll('[data-fw-steps] li').length,text:f.innerText,label:document.querySelector('label[for=fwEndpoint]')?.textContent}`);
  check(steps?.n===4&&steps.label==='API-adres'&&/Nooit titels, songteksten/.test(steps.text)&&/eindigt meestal op \/graphql|Dit adres staat vast op de server \(AKKOORD_FRAMEWORKS_API\)/.test(steps.text)&&!/GraphQL-API|token/i.test(steps.text),'the connect form explains the four steps in plain Dutch',steps);
  if(process.env.E2E_SHOTS)for(const w of [390,1440])for(const theme of ['light','dark']){await a.size(w,w===390?844:900);await a.ev(`document.documentElement.dataset.theme='${theme}';document.querySelector('#fwForm').scrollIntoView({block:'start',behavior:'instant'})`);await a.shot(`${process.env.E2E_SHOTS}/connector-setup-${w}-${theme}.png`)}
  await a.ev(`delete document.documentElement.dataset.theme`);
  await a.size(1440,1000);
  const connect=token=>click('connect',`
    document.querySelector('#fwForm').closest('details').open=true;
    document.querySelector('#fwToken').value=${JSON.stringify(token)};`);
  await connect('bad');
  check(await a.until(`return document.querySelector('#fwMessage')?.textContent.includes('weigert')&&!document.querySelector('#fwToken').value`),'refused token clears the field');
  await connect('unverified');
  check(await state('Niet geverifieerd')&&!await privacy(),'an unverified tenant is never ready');
  await connect('valid-token-test');
  check(await state('Aan')&&await privacy(),'verified connection adds the disclosure');
  // Video en live says where live is on and leads to that plan's switch.
  const plan=()=>execFileSync('sqlite3',[db,"SELECT live FROM plans WHERE key='basis'"],{encoding:'utf8'}).trim();
  check(plan()==='0'&&await a.until(`const b=document.querySelector('#fwLivePlans');return b?.innerText.includes('Live staat bij geen enkel plan aan')&&b.innerText.includes('Muzikantkaart')&&!!b.querySelector('[data-live-plan=basis]')`),'with live off in every plan, Video en live says so and offers each plan');
  if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/connector-liveplans-1440.png');
  await a.click('#fwLivePlans [data-live-plan=basis]');
  check(await a.until(`const f=document.querySelector('#admBasis');return location.search.includes('tab=plannen')&&f?.classList.contains('admfocus')&&document.activeElement===f.querySelector('[name=live]')`,8000),'the link opens the basis plan with its Live switch focused');
  if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/plans-live-focus-1440.png');
  await a.click('#admBasis [name=live]');
  await a.click('#admBasis button[type=submit]');
  check(await a.until(`return (await (await fetch('/api/admin')).json()).plans.find(p=>p.key==='basis')?.live===true`,8000),'the admin switches live on for basis there');
  await a.go('/beheer?tab=inrichten&view=video');
  await state('Aan');
  check(await a.until(`const b=document.querySelector('#fwLivePlans');return b?.innerText.includes('Live staat aan bij: Basis')&&b.querySelector('[data-live-plan=basis]').innerText.includes('Aan')`),'Video en live now names the plan with live on');
  check(await a.ev(`return !document.querySelector('#admFW').innerText.includes('reserved')`),'no reserved-for-later wording');
  const status=()=>a.ev(`return await (await fetch('/api/admin/frameworks')).json()`);
  const first=await status();
  check(first.ready&&first.tier==='Free'&&first.video_days===30&&!/PRIVATE KEY|valid-token-test/.test(JSON.stringify(first)),'tier and retention without secrets');
  for(const [w,h] of [[1440,1000],[390,844]]){
    await a.size(w,h);
    check(await a.until(`const b=document.querySelector('#admFW');return b&&b.scrollWidth<=b.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`),'video connector fits at '+w);
    if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/connector-'+w+'.png');
  }
  await click('rotate');
  check(await a.until(`return (await (await fetch('/api/admin/frameworks')).json()).rev>${first.rev}&&!!document.querySelector('[data-fw=check]:enabled')`),'rotation saved');
  const second=await status();
  await click('check');
  check(await a.until(`return (await (await fetch('/api/admin/frameworks')).json()).rev>${second.rev}&&!!document.querySelector('[data-fw=off]:enabled')`),'check after key rotation');
  await click('off');
  check(await state('Uit')&&!await privacy()&&(await status()).connected,'off pauses without removing the connection');
  await click('on');
  check(await state('Aan'),'resume the connection');
  check(await a.ev(`return !document.querySelector('#fwRisk')`),'no Free warning before a video is kept there alone');
  const media=await uploadClip(a);
  await a.go('/beheer?tab=machines');
  const edit='#admMachineCards [data-machine="app"] [data-row="class:video"] [data-video-settings]';
  await a.until(`return !!document.querySelector('${edit}')`);
  await a.click(edit);
  const review=async()=>{
    await a.click('#admVideo[open] .pri');
    await a.until(`return !!document.querySelector('dialog[open] [value=ok]')`);
    await a.click('dialog[open] [value=ok]');
    await a.until(`return !document.querySelector('#admVideo[open]')`);
  };
  await a.until(`return !!document.querySelector('#admVideo[open] [name=policy] option[value=frameworks]')`);
  await a.type('#admVideo [name=policy]','frameworks');
  await a.click('#admVideo [name=copy]');
  await review();
  const expires=await a.until(`return (await (await fetch('/api/media/${media}')).json()).fw_expires`,35000);
  check(!!expires,'the verified original is the only copy');
  for(const [w,h] of [[390,844],[1440,1000]]){
    await a.size(w,h);
    await a.go('/opnames/album/n2026-12-12_avond_0');
    check(await a.until(`const t=document.querySelector('.mtile[data-id="${media}"]');return t?.querySelector('.videoExpiry')?.getBoundingClientRect().bottom<=t?.getBoundingClientRect().bottom+1&&t.innerText.includes('Verdwijnt op '+new Date(${expires}*1000).toLocaleDateString('nl-NL',{day:'numeric',month:'short',year:'numeric'}))`),w+' uploader sees the date on this video');
    await a.go('/beheer?tab=inrichten&view=video');
    await state('Aan');
    check(await a.ev(`const el=document.querySelector('#admFW');return el.innerText.includes('Op het gratis plan van Frameworks verdwijnt elke video na 30 dagen')&&el.scrollWidth<=el.clientWidth+1`),w+' the operator sees the risk before disconnecting');
    check(await a.ev(`const el=document.querySelector('#admFW');return el.innerText.includes('Waar video staat')&&el.innerText.includes('Grenzen per plan')&&el.querySelector('table')?.innerText.includes('Basis')&&!el.innerText.includes('FrameWorks')`),w+' placement and actual plan limits on the same screen');
    await a.ev(`document.querySelector('#fwRisk')?.scrollIntoView({block:'start'})`);
    if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/connector-risk-'+w+'.png');
    if(await a.ev(`return !!document.querySelector('#fwRisk button')`)){
      await a.click('#fwRisk button');
      check(await a.until(`return document.querySelector('#admVideo[open] [name=policy]')?.value==='frameworks'&&location.search.includes('view=video')`),w+' edit the real placement here');
      await a.ev(`document.querySelector('#admVideo').close()`);
    }
  }
  // Frameworks gone for good (M52 R2-9): after three failed checks the
  // admin sees per band what lived only there. A tenant that still answers
  // is never given up: it brings its video home through Loskoppelen.
  const sql=q=>execFileSync('sqlite3',[db,q],{encoding:'utf8'}).trim();
  sql("UPDATE fw_connector SET failures=3,issue='network',checked_at=strftime('%s','now'),rev=rev+1");
  for(const dark of [false,true])for(const [w,h] of [[390,844],[1440,1000]]){
    await a.size(w,h);
    await a.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:dark?'dark':'light'}]});
    await a.go('/beheer?tab=inrichten&view=video');
    check(await a.until(`const g=document.querySelector('#fwGone');return !!g&&g.querySelector('[data-fw-lost] tbody tr')?.textContent.includes('1')`,8000),w+(dark?' dark':'')+' the lost list shows the band with its one video');
    await a.ev(`const g=document.querySelector('#fwGone');g.open=true;g.scrollIntoView({block:'start'})`);
    check(await a.ev(`const g=document.querySelector('#fwGone');return g.scrollWidth<=g.clientWidth+1&&!g.innerText.includes('${'Private'}')&&document.querySelector('[data-fw=giveup]').disabled`),w+' fits, no titles, and waits for the server name');
    if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/connector-gone-'+w+(dark?'-dark':'')+'.png');
  }
  await a.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
  await a.type('#fwGoneConfirm','wrong');
  check(await a.ev(`return document.querySelector('[data-fw=giveup]').disabled`),'another name cannot give up this server');
  await a.type('#fwGoneConfirm',await a.ev('return location.hostname'));
  await click('giveup');
  check(await a.until(`return document.querySelector('#fwMessage')?.textContent.includes('antwoordt weer')`,8000),'a tenant that still answers is not given up');
  check(!!(await a.ev(`return (await (await fetch('/api/media/${media}')).json()).fw_expires`)),'the video is still there');
  sql("UPDATE fw_connector SET failures=0,issue='',rev=rev+1");
  await a.size(1440,1000);
  await a.go('/beheer?tab=inrichten&view=video');
  await state('Aan');
  await a.click('#fwRemove summary');
  check(await a.ev(`return !document.querySelector('[data-fw=disconnect]')&&!!document.querySelector('[data-restore=default]')`),'must bring the original home first');
  await a.click('[data-restore=default]');
  await a.until(`return !!document.querySelector('#admVideo[open] [name=policy]')`);
  await review();
  check(await a.until(`const s=await (await fetch('/api/admin/frameworks')).json();return !s.video_bytes&&!s.video_rule&&!s.usage?.length`,35000),'the sole copy was restored');
  await a.go('/beheer?tab=inrichten&view=video');
  await state('Aan');
  await a.click('#fwRemove summary');
  check(await a.ev(`return !!document.querySelector('#fwConfirm[type=text]')&&!document.querySelector('#fwRisk')&&document.querySelector('[data-fw=disconnect]').disabled`),'confirmation asks for the server name');
  await a.type('#fwConfirm','wrong');
  check(await a.ev(`return document.querySelector('[data-fw=disconnect]').disabled`),'another name cannot disconnect this server');
  await a.type('#fwConfirm',await a.ev('return location.hostname'));
  await click('disconnect');
  check(await state('Uit')&&!(await status()).connected&&!await privacy(),'explicit disconnect removes the connection');
  finish();
} catch(e){finish(e)}
