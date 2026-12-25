import { editorTool } from './editor-ui.mjs';
// Regression cases that synthetic .click() and fast local responses can miss.
import { page, check, sleep, finish } from './cdp.mjs';
const [base, invite, other] = process.argv.slice(2);
try {
  const a = await page(base);
  await a.size(1440, 900);
  // Automatic downloads are on by default. Exercise a device on which
  // the user has disabled them before visiting the band's workspace.
  await a.send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('akkoord.offline.auto','0')" });
  await a.join(invite, 'Lotte');
  const call = async (method, path, body, status = 200) => {
    const r = await a.ev(`const r=await fetch(${JSON.stringify(path)}, {method:'${method}',
      headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});
      return {code:r.status, doc:await r.json().catch(()=>null)}`);
    check(r.code === status, method + ' ' + path + ' → ' + status, r.code);
    return r.doc;
  };
  const hold = path => a.ev(`const original=window.fetch;
    window.fetch=async (url, opts)=>{
      if(!window.started && opts?.method==='PUT' && String(url)==='${path}'){
        window.started=true;
        await new Promise(resolve=>window.release=resolve);
      }
      return original(url,opts)
    }`);
  const tab = async () => {
    for (const type of ['keyDown','keyUp']) await a.send('Input.dispatchKeyEvent', {type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  };
  const body = 'Title: Nachtlijn\nArtist: Station Zuid\n\n[Couplet]\nG     D       C\nLangs de kade vaart een boot\n';
  const first = await call('POST','/api/songs',{body},201);
  const second = await call('POST','/api/songs',{body:'Title: Stilte\n\n[Intro]\nG   D\n'},201);
  const set = await call('POST','/api/setlists',{name:'Set',items:[]},201);
  const sp = '/api/songs/'+first.id, lp = '/api/setlists/'+set.id, song = '/liedjes/'+first.id;
  const pick = {n:'G',s:'Couplet',b:1,f:[3,2,0,0,0,3],g:[2,1,0,0,0,3]};
  const sh = await call('POST',sp+'/sheet',{chords:[pick]},201);
  await call('PUT',sp,{body:body+'extra\n',base:first.rev,sheet:{id:sh.id,rev:sh.rev+1,chords:[]}},409);
  const unchanged = await call('GET',sp);
  check(unchanged.body===body && unchanged.sheet.chords.length===1,'stale sheet rolls back text and picks');
  await a.go(song);
  await hold(sp);
  const renamed = body.replace('Couplet','Vers');
  await a.type('#src',renamed+'Eerste\n');
  check(await a.until('return window.started'),'song PUT held');
  await a.type('#src',renamed+'Tweede\n');
  await a.click(`#sList [data-k=b${second.id}]`);
  await sleep(250);
  await a.ev('window.release()');
  check(await a.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/liedjes/${second.id}'`),'navigation completes after the pending save');
  await a.go(song);
  const saved = await call('GET',sp);
  check(saved.body===renamed+'Tweede\n' && saved.sheet.chords[0].s==='Vers' &&
    await a.ev(`return document.getElementById('src').value.endsWith('Tweede\\n')`),'second song edit and renamed grip survive navigation and reload');

  await a.go('/setlijsten/'+set.id);
  await hold(lp);
  await a.type('#lName','Eerste');
  check(await a.until('return window.started'),'setlist PUT held');
  await a.type('#lName','Tweede');
  await sleep(850);
  await a.ev('window.release()');
  check(await a.until(`const state=document.getElementById('lState').textContent;
    return /Opgeslagen/.test(state) && (await (await fetch('${lp}')).json()).name==='Tweede'`),'setlist acknowledges the latest name');
  await a.go('/setlijsten/'+set.id);
  check(await a.ev("return document.getElementById('lName').value==='Tweede'"),'latest set name survives reload');
  await a.size(844,390);
  await a.ev("document.documentElement.style.setProperty('--safe-l','44px');document.documentElement.style.setProperty('--safe-r','44px')");
  await a.click('.lhead [data-a=options]');
  check(await a.ev("const n=document.getElementById('lName'),g=document.getElementById('lGig');return n.offsetWidth>=136&&(!g||g.offsetWidth>=136)"),'landscape: expanded actions leave room for the name and the appointment');
  await a.size(1440,900);

  await a.go(song);
  await a.click('#sStage');
  await sleep(400);
  let confined = true;
  for (let i=0;i<8;i++) {
    await tab();
    confined &&= await a.ev("return !document.activeElement.closest('main,nav.rail,#insp,#top') || !!document.activeElement.closest('#stage')");
  }
  check(confined && await a.ev("return !document.querySelector('#stage').hidden"),'Podium excludes background controls from Tab');
  await a.click('#stageX');
  await a.go(song);
  await a.click('#pEdit');
  await a.ev("const t=document.querySelector('#src');t.setSelectionRange(t.value.indexOf('Langs'),t.value.indexOf('Langs'))");
  await editorTool(a,'Uitlijnen');
  check(await a.until("return !!document.querySelector('#alignDlg .alChip.sel')"),'alignment opens on chord');
  await a.ev("document.querySelector('#alignDlg .alChip.sel').focus()");
  await tab();
  check(await a.ev("return !!document.activeElement.closest('#alignDlg') && !document.activeElement.closest('.alChip')"),'Tab leaves the selected chord group');

  await a.size(390,844);
  await a.send('Emulation.setTouchEmulationEnabled',{enabled:true});
  await a.go(song);
  await a.ev("if(document.querySelector('#pEdit').getAttribute('aria-pressed')==='true')document.querySelector('#pEdit').click()");
  const point=await a.ev(`const b=document.querySelector('#sUp'), r=b.getBoundingClientRect();
    window.taps=0;b.addEventListener('click',e=>{window.taps++;e.stopImmediatePropagation()},true);
    return {x:r.x+r.width/2,y:r.y+r.height/2}`);
  await a.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
  await sleep(65);
  await a.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  check(await a.until('return window.taps===1'),'physical touch at transpose center reaches the button');
  await a.click('#pLay');
  check(await a.ev(`const b=document.querySelector('#pTabPaper'),r=b.getBoundingClientRect();
    return r.width>0 && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))`),'paper toggle reachable on phone');
  await a.click('#railMore');
  check(await a.ev("const b=[...document.querySelectorAll('.ctx button')].map(x=>x.textContent.trim());return b.length>=5&&b.some(t=>t.startsWith('Setlijsten'))&&b.at(-2).startsWith('Band')&&b.at(-1).startsWith('Scene in de balk zetten')&&!b.some(t=>/^(Ik|Grepen|Oefenen)/.test(t))"),'Meer holds Setlijsten (M32), Terugluisteren, the Scene and Band (U85, E51): Band, then the one tap that puts the Scene in the bar; no Ik, Grepen or Oefenen (in the bar)');

  await a.size(320,640);
  await a.go('/band/leden');
  check(await a.until(`const n=document.querySelector('.members .mname b');
    return n && n.offsetHeight<=parseFloat(getComputedStyle(n).fontSize)*2 && n.offsetWidth>=30`),'phone: member name stays on one line beside role controls');
  await a.go('/ik/account');
  check(await a.until(`return document.querySelector('#ikTabs a.on')?.dataset.tab==='instellingen'&&!document.getElementById('ikTabs').offsetWidth&&document.getElementById('ikSet')?.dataset.at==='account'&&document.querySelector('#ikSetTabs a.on')?.dataset.settab==='veilig'&&document.getElementById('ikAccount')?.offsetWidth>0&&document.scrollingElement.scrollWidth<=innerWidth+1`),'phone: no personal tab strip (U92); /ik/account opens the Account group with its own back');
  await a.go(song);
  check(await a.until(`const buttons=[...songButtons.querySelectorAll('button')].filter(e=>e.offsetWidth);
    const rects=buttons.map(b=>b.getBoundingClientRect());
    return buttons.map(b=>b.innerText.trim()).join('|')==='Podium|Luisteren|Bewerken|Opmaak|Tekenen' &&
      new Set(rects.map(r=>Math.round(r.top))).size===1 && rects.every((r,i)=>
        r.left>=0 && r.right<=innerWidth && r.width>=44 && r.height>=44 &&
        buttons[i].contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))`),
    '320px: five song actions (S72: Tekenen) use one row with reachable full-size targets',
    await a.ev(`return [...songButtons.querySelectorAll('button')].filter(e=>e.offsetWidth).map(b=>[b.id,b.offsetWidth,b.offsetHeight,b.offsetTop])`));
  await a.size(1366,800);
  const scope=await call('POST','/api/songs',{body:'Title: Proef\nKey: C\n\n[A]\nC    G\n\n[B]\nF    C\n'},201);
  await a.go('/liedjes/'+scope.id);
  if(!await a.ev("return document.getElementById('vSongs').dataset.edit==='1'")) await a.click('#pEdit');
  await a.ev(`const t=document.querySelector('#src'), start=t.value.indexOf('C    G');t.focus();t.setSelectionRange(start,start+6)`);
  await a.click('#sUp');
  check(await a.ev(`const t=document.querySelector('#src');
    return t.readOnly && t.value.includes('C    G') && !document.querySelector('#sMine').hidden &&
      !document.querySelector('#sTranspose.selection,#edUp,#edAlign,#sActions')`),'with selected lines +½ is still a personal view');
  await a.click('#sMineX');
  await a.ev(`const t=document.querySelector('#src'), start=t.value.indexOf('C    G');t.focus();t.setSelectionRange(start,start+7)`);
  await editorTool(a,'Transponeren hier');
  check(await a.until(`return document.querySelector('#toolOpt [data-on-sel]')?.textContent.includes('(regel 5)')`),
    'selecting the newline still targets exactly one row');
  await a.click('#toolOpt [data-on-sel]');
  check(await a.until(`const t=document.querySelector('#src').value;
    return !document.querySelector('#tryBar').hidden && /Key: C\\n/.test(t) && !t.includes('C    G') && t.includes('F    C')`),
    'Transponeren hier previews the selection and leaves the key and other section untouched');
  check((await call('GET','/api/songs/'+scope.id)).body.includes('C    G'),'the preview has not changed the song');
  await a.click('#tryApply');
  check(await a.until(`return document.querySelector('#tryBar').hidden && !(await (await fetch('/api/songs/${scope.id}')).json()).body.includes('C    G')`),
    'Overnemen saves the selected lines');
  await a.click('#toolOpt [data-tool-off]');
  await a.ev("const t=document.querySelector('#src');t.setSelectionRange(0,0)");
  // Without a selection ± is my own view (E1); Toepassen voor de band makes it the song's.
  await a.click('#sUp'); await a.click('#sApply');
  await a.until("return !document.getElementById('tryBar').hidden");
  await a.click('#tryApply');
  check(await a.until("return !document.querySelector('#src').value.includes('Key: C\\n') && !document.querySelector('#src').value.includes('F    C')"),'whole song transpose moves key and both sections');
  check(await a.until(`return /Opgeslagen/.test(document.querySelector('#sStatus').textContent)`),'transposed song saved');
  await a.go(song);

  // Retain coverage of direct endpoints even where the UI uses another alias.
  await call('PATCH','/api/me',{name:'Test'});
  const ch=await call('POST','/api/convs',{kind:'topic',title:'Klaar',song:first.id},201);
  const msg=await call('POST','/api/convs/'+ch.id+'/messages',{text:'Rust'},201);
  await call('GET','/api/messages/'+msg.id);
  await call('POST','/api/messages/'+msg.id+'/promoted',{rev:saved.rev});
  await call('DELETE','/api/convs/'+ch.id,undefined,204);
  const p=await call('POST','/api/convs',{kind:'add',title:'Groen'},201);
  await call('POST','/api/convs/'+p.id+'/vote',{choice:'ja'});
  await call('POST','/api/convs/'+p.id+'/apply');
  const q=await call('POST','/api/convs',{kind:'add',title:'Blauw'},201);
  await call('POST','/api/convs/'+q.id+'/close');
  const space=await call('POST','/api/spaces',{name:'Samen'},201);
  await call('PUT','/api/spaces/'+space.id,{name:'Studio'});
  await a.go('/overleg/nieuw/'+space.id);
  check(await a.until("return document.body.innerText.includes('Nieuw kanaal')"),'space channel creation route');
  check(await a.ev(`for (const k of await caches.keys()) if (k.startsWith('akkoord-data')) {
    if ((await (await caches.open(k)).keys()).some(r=>new URL(r.url).pathname.startsWith('/api/'))) return false;
  } return true`),'no private API responses cached when automatic downloads are disabled');
  const { checkOverlays } = await import('./mobile-overlays.mjs');
  await checkOverlays(a, song);
  // Open both editors before typing. Their cookie jar and local storage are shared.
  const path = '/api/songs/'+second.id, route = '/liedjes/'+second.id;
  await a.go(route);
  const peer = await a.newTab();
  await peer.go(route);
  await hold(path);
  await a.type('#src',second.body+'Tab A\n');
  check(await a.until('return window.started'),'first tab holds a write');
  await peer.type('#src',second.body+'Tab B\n');
  check(await peer.until(`return (await (await fetch('${path}')).json()).body.endsWith('Tab B\\n')`),'other tab commits first');
  await a.ev('window.release()');
  check(await a.until(`return !document.querySelector('#conflict').hidden && document.querySelector('#src').value.endsWith('Tab A\\n')`),'stale editor keeps its own text and shows the conflict');
  await a.click('#cTheirs');
  check(await a.ev(`return document.querySelector('#src').value.endsWith('Tab B\\n') && JSON.parse(localStorage.getItem('akkoord.songs.v1')).some(s=>s.body.endsWith('Tab A\\n'))`),'resolving keeps a separate local copy');
  await peer.closeTab();
  await a.go(route);
  // A full device and a dropped response must never produce a false save acknowledgement.
  await a.ev(`const original=window.fetch;
    Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')};
    window.fetch=async (url,opts)=>{
      const r=await original(url,opts);
      if(opts?.method==='PUT' && String(url)==='${path}' && r.ok){window.sent=true;throw new TypeError('lost response')}
      return r
    }`);
  const lost=second.body+'Verbinding weg\n';
  await a.type('#src',lost);
  check(await a.ev("return document.querySelector('#sStatus').textContent.includes('Lokale kopie mislukt')"),'storage failure warns before saving');
  check(await a.until(`return window.sent && document.querySelector('#sStatus').textContent.includes('houd deze pagina open')`),'lost response leaves the editor open with an explicit warning');
  check((await call('GET',path)).body===lost && await a.ev("return document.querySelector('#src').value")===lost,'both server and editor retain the unacknowledged edit');
  const b=await page(base);
  await b.join(other,'Twee');
  check(await b.ev(`return (await fetch('/api/directory/profile',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({listed:true})})).ok`),'second band opts into directory');
  const band=await b.ev("return (await (await fetch('/api/me')).json()).workspace.id");
  await call('POST','/api/blocks',{band},204);
  await call('DELETE','/api/blocks/'+band,undefined,204);
  check(await a.ev(`return (await fetch('${lp}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json','X-Akkoord-Owner':'${band}.1'},body:'{}'})).status===401`),'old device queue cannot write with a different login');
  finish();
} catch (e) { finish(e) }
