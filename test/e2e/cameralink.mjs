// The camera link (E78, design I11): Sam, a lid of De Wolven, hands
// tonight's camera to Lotte, who has no account. Sam makes and shares the
// link from the gig's Live block; Lotte opens it in a fresh browser, tries
// the camera, taps Camera aan and Live gaan (the synthetic WHIP peer); Kees,
// at home, watches, sees whose camera it is and sends "Geen geluid", which
// Lotte sees; a second browser is refused; Sam withdraws the link and Lotte
// is told; the video reaches Sam's tray. At 390 and 1440. Only the media
// boundary is synthetic (live-rtc.mjs); the server runs -fake-frameworks.
// usage: node test/e2e/cameralink.mjs <base> <invite> <second> <third> <bin> <db>
import {fake} from './live-rtc.mjs';
import {execFileSync} from 'node:child_process';
import {page,check,sleep,finish} from './cdp.mjs';
import {checkCameraOutside} from './camerabuiten.mjs';
const [base,invite,second,third,bin,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const post=(p,url,body)=>p.ev(`const r=await fetch(${JSON.stringify(url)},{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})});return {status:r.status,j:await r.json().catch(()=>({}))}`);
const visible=(p,sel,ms=12000)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})?.offsetWidth`,ms);
const fits=p=>p.ev(`return document.documentElement.scrollWidth<=innerWidth+1`);
const shot=async(p,name,w)=>{if(process.env.E2E_SHOTS)await p.shot(process.env.E2E_SHOTS+'/cameralink-'+name+'-'+w+'.png')};
const open=async(p,url)=>{await p.send('Page.navigate',{url});await sleep(300);await p.until(`return document.readyState==='complete'`,8000);await sleep(400)};
try{
  const sam=await page(base),kees=await page(base),noor=await page(base);
  await sam.send('Page.addScriptToEvaluateOnNewDocument',{source:`navigator.share=async d=>{window.shared=d}`});
  await kees.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
  await sam.join(invite,'Sam');await kees.join(second,'Kees');await noor.join(third,'Noor');
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  check((await post(sam,'/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true})).status===200,'synthetic video service connected');
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'");
  const day=sql("SELECT date('now','localtime')");
  const ev=await post(sam,'/api/planner/events',{day,kind:'optreden',part:'avond',start:'00:30',state:'bevestigd',place:'Café De Kroon'});
  check(ev.status===201,'tonight\'s confirmed gig');
  const gig=ev.j.id,samAcct=sql('SELECT min(id) FROM accounts');
  check((await sam.ev(`const r=await fetch('/api/live/events/${gig}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({enabled:true,record:true})});return r.status`))===200,'Live on for the gig, recorded, band only');
  let firstStream=0;
  for(const [w,h,theme] of [[390,844,'light'],[1440,960,'dark']]){
    // Sam: the Live block of the gig, Camera geven aan…
    await sam.size(w,h);await sam.go('/afspraak/'+gig);
    await sam.ev(`document.documentElement.dataset.theme='${theme}'`);
    check(await visible(sam,'.bc-camblock [data-c=give]'),w+' Sam finds Camera geven aan… under the gig\'s Live block');
    check((await sam.text('.bc-camblock .bc-who')).includes('Wie filmt?'),w+' the block asks who films');
    await shot(sam,'block',w);
    await sam.click('.bc-camblock [data-c=give]');
    check(await visible(sam,'.bc-camgive [name=person]'),w+' the sheet asks for whom');
    const ro=await sam.text('.bc-camgive .bc-ro');
    check(ro.includes('Kijken: Alleen de band')&&ro.includes('Wordt opgenomen')&&ro.includes('Chat aan'),w+' the link carries the night\'s settings, read-only',ro);
    await sam.type('.bc-camgive [name=person]','Lotte');
    await shot(sam,'give',w);
    await sam.click('.bc-camgive [data-make]');
    const url=await sam.until(`return document.querySelector('.bc-camgive [data-url]')?.value`,8000);
    check(!!url&&/\/optreden\/[\w-]+$/.test(url),w+' Link maken gives one link',url);
    check(await sam.until(`return window.shared?.url===${JSON.stringify(url)}&&window.shared.text.includes('Lotte')`),w+' Delen hands it to the phone\'s share sheet with Lotte\'s name');
    await sam.ev(`document.querySelector('dialog.bc[open]')?.close()`);
    check(await sam.until(`return [...document.querySelectorAll('.bc-cams li[data-state=shared]')].some(l=>l.textContent.includes('Camera: Lotte')&&l.textContent.includes('link gedeeld'))`,10000),w+' the night\'s line: Camera: Lotte · link gedeeld');
    check(await fits(sam),w+' the gig page fits');
    // Outside the app: the chat preview, before Lotte opens it.
    await checkCameraOutside(url,{band:'De Wolven',person:'Lotte',place:'Café De Kroon',never:['Kees','Noor']},w+' camera');
    // Lotte: no account, a fresh browser.
    const lotte=await page(base);
    await lotte.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
    await lotte.size(w,h);await open(lotte,url);
    check(!(await lotte.ev(`return (await fetch('/api/me')).ok`)),w+' Lotte has no session');
    const brief=await lotte.ev(`return document.querySelector('#brief')?.innerText||''`);
    check(brief.includes('Je filmt voor De Wolven')&&brief.includes('Café De Kroon')&&brief.includes('Wat je doet'),w+' Lotte\'s brief: who, where, what to do',brief);
    await lotte.click('#try');
    check(await lotte.until(`return document.querySelector('#trybox video')?.srcObject?.active&&!window.edges.length`),w+' Camera proberen shows her own picture and sends nothing');
    await lotte.click('#try');
    check(await visible(lotte,'#arm'),w+' tonight the page offers Camera aan');
    await shot(lotte,'brief',w);
    await lotte.click('#arm');
    check(await visible(lotte,'#cam [data-go]'),w+' Camera aan: the preview with Live gaan');
    const pills=await lotte.text('#cam .fixed');
    check(pills.includes('alleen de band')&&pills.includes('Wordt opgenomen'),w+' what the band chose is fixed on the camera',pills);
    check(await fits(lotte),w+' the camera fits');
    await shot(lotte,'arm',w);
    // A second browser with the same link is refused.
    const other=await page(base);
    await other.size(w,h);await open(other,url);
    check(await other.until(`return document.querySelector('#state')?.innerText.includes('andere telefoon')`,10000),w+' a second browser: the camera runs on another phone');
    await shot(other,'other',w);
    await other.closeTab();
    // Live gaan.
    await lotte.click('#cam [data-go]');
    check(await lotte.until(`return window.edges.some(e=>e.host==='ingest.test'&&e.safe)&&document.querySelector('#cam [data-live]')?.textContent==='LIVE'`,25000),w+' Lotte is live over WHIP');
    const stream=Number(sql(`SELECT max(id) FROM live_streams WHERE camera_id>0 AND state IN ('live','starting')`));
    check(stream>0&&sql(`SELECT streamer FROM live_streams WHERE id=${stream}`)===samAcct,w+' the stream counts as Sam\'s');
    if(!firstStream)firstStream=stream;
    check(await lotte.until(`return !document.querySelector('#cam [data-count]').hidden`,15000),w+' Lotte sees how many watch, never who');
    // Sam's line shows it live.
    check(await sam.until(`return [...document.querySelectorAll('.bc-cams li[data-state=live]')].some(l=>l.textContent.includes('Lotte is live'))`,20000),w+' Sam\'s line: Lotte is live');
    await shot(sam,'night',w);
    // Kees watches at home and sends a fixed hint.
    await kees.size(w,h);await kees.go('/live/'+stream);
    await kees.ev(`document.documentElement.dataset.theme='${theme}'`);
    check(await kees.until(`return document.querySelector('#vLive [data-camera]')?.textContent.includes('Camera: Lotte')`,15000),w+' Kees sees whose camera it is');
    check(await visible(kees,'#vLive [data-hint=geluid]'),w+' and the hints to the camera');
    await shot(kees,'watch',w);
    await kees.click('#vLive [data-hint=geluid]');
    check(await lotte.until(`return document.querySelector('#cam .hint')?.textContent.includes('Geen geluid')`,12000),w+' Lotte sees "Geen geluid" from the band');
    await shot(lotte,'live',w);
    // Sam withdraws the link: the stream stops, Lotte is told.
    await sam.until(`return !!document.querySelector('.bc-cams li[data-state=live] [data-c=revoke]')`,5000);
    await sam.click('.bc-cams li[data-state=live] [data-c=revoke]');await sleep(200);
    await sam.click('.bc-cams li[data-state=live] [data-c=revoke]');
    check(await sam.until(`return [...document.querySelectorAll('.bc-cams li[data-state=revoked]')].some(l=>l.textContent.includes('ingetrokken door Sam'))`,15000),w+' Sam\'s line: ingetrokken door Sam');
    check(await lotte.until(`return document.querySelector('#state')?.innerText.includes('ingetrokken')&&!document.querySelector('#state').innerText.includes('Sam')&&!document.querySelector('[role=status]').textContent`,15000),w+' Lotte: this camera link was withdrawn (never by whom)');
    check(['stopping','ended'].includes(sql(`SELECT state FROM live_streams WHERE id=${stream}`)),w+' the stream stopped');
    await shot(lotte,'revoked',w);
    await lotte.closeTab();
  }
  // M49 (R2-2): tomorrow's gig at 20:30: the link opens two hours before,
  // and the page says so; no Camera aan yet.
  const morgen=sql("SELECT date('now','localtime','+1 day')");
  const later=await post(sam,'/api/planner/events',{day:morgen,kind:'optreden',part:'avond',start:'20:30',state:'bevestigd',place:'Café De Kroon'});
  await sam.ev(`await fetch('/api/live/events/${later.j.id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({enabled:true})})`);
  const made=await post(sam,'/api/live/events/'+later.j.id+'/cameras',{person:'Lotte',contact:true});
  check(made.status===201&&!!made.j?.url,'a camera link for tomorrow\'s gig',made.status);
  if(made.j?.url){
    const early=await page(base);
    for(const [w,h,theme] of [[390,844,'light'],[1440,960,'dark'],[390,844,'dark'],[1440,960,'light']]){
      await early.size(w,h);await early.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme}]});await open(early,made.j.url);
      check(await early.until(`const t=document.querySelector('#when')?.innerText||'';return t.includes('18:30')&&t.includes('twee uur voor de aanvang')&&!document.querySelector('#arm:not([hidden])')`,8000)&&await fits(early),w+' '+theme+' before the window: the page says from when, no Camera aan',await early.ev(`return document.querySelector('#when')?.innerText`));
      check(await early.ev(`return !!document.querySelector('.langfoot a')`),w+' the camera page has the language row');
      await shot(early,'before-'+theme,w);
    }
    await early.closeTab();
  }
  // The recorded video reaches Sam's tray at the gig, not Lotte.
  const night=`n${day}_avond_${gig}`;
  const tray=await sam.until(`const r=await fetch('/api/media?night=${night}');return r.ok&&(await r.json()).tray.find(it=>it.source_stream===${firstStream}&&it.mine)`,60000);
  check(!!tray,'the video of Lotte\'s camera is in Sam\'s tray at the gig',tray);
}catch(e){console.log('FAIL',e.stack||e)}
finish();
