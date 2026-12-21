// Go through the operator's setup journey. This runs only with
// -fake-frameworks, which has no network transport.
import { execFileSync } from 'node:child_process';
import { page, check, finish } from './cdp.mjs';
const [base,invite,bin,db]=process.argv.slice(2);
try {
  const a=await page(base);
  await a.size(1440,1000);
  await a.join(invite,'Noor');
  const id=await a.ev(`return (await (await fetch('/api/me')).json()).id`);
  execFileSync(bin,['admin','grant','-account',String(id),'-data',db]);
  const state=expected=>a.until(`return document.querySelector('#admFW')?.dataset.state===${JSON.stringify(expected)}`,8000);
  const privacy=()=>a.ev(`return (await (await fetch('/privacy')).text()).includes('Video en live via FrameWorks')`);
  // An admin event can redraw the panel after our own POST. Resolve the
  // enabled control and act on that same render in one browser turn.
  const click=async(key,prepare='')=>{
    if(!await a.until(`const b=document.querySelector('[data-fw="${key}"]:enabled');
      if(!b)return false;
      ${prepare}
      b.click();return true`))throw Error('Missing enabled FrameWorks action: '+key);
  };
  await a.go('/beheer');
  check(await a.until(`return document.querySelector('#admSetup [data-journey=video]')?.dataset.state==='uit'`,8000),'connector off on a new server');
  await a.click('#admSetup [data-journey=video] [data-setup-action]');
  check(await state('Uit')&&!await privacy(),'setup opens the configuration and leaves the privacy page alone');
  const connect=token=>click('connect',`
    document.querySelector('#fwForm').closest('details').open=true;
    document.querySelector('#fwToken').value=${JSON.stringify(token)};`);
  await connect('bad');
  check(await a.until(`return document.querySelector('#fwMessage')?.textContent.includes('weigert')&&!document.querySelector('#fwToken').value`),'refused token clears the field');
  await connect('unverified');
  check(await state('Niet geverifieerd')&&!await privacy(),'an unverified tenant is never ready');
  await connect('valid-token-test');
  check(await state('Aan')&&await privacy(),'verified connection adds the disclosure');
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
  await click('disconnect',`
    document.querySelector('#fwRemove summary').click();
    document.querySelector('#fwConfirm').click();`);
  check(await state('Uit')&&!(await status()).connected&&!await privacy(),'explicit disconnect removes the connection');
  finish();
} catch(e){finish(e)}
