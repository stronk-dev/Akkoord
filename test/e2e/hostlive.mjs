// A night hosted by a person without a band (leader 22 Dec 2026, P0-37):
// the host ticks Openbaar when organising it, so it reaches /uitagenda under
// the host's name (never the venue or the address); in the night's live
// settings the host names a co-host among who signed up; the co-host sees
// Live gaan on the night's page and streams it Openbaar; a visitor without an
// account finds Nu live on the agenda and plays it. Signing off ends the
// co-host's right, and a host back in probation drops off the agenda.
// Only the live service and the browser media edges are synthetic.
// usage: node test/e2e/hostlive.mjs <baseURL> <invite (new band)> <direct invite (same band)> <bin> <db>
import {execFileSync} from 'node:child_process';
import {page,check,finish,sleep} from './cdp.mjs';
import {fake} from './live-rtc.mjs';
const [base,invite,second,bin,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const call=(p,method,path,body)=>p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});
  return {status:r.status,j:await r.json().catch(()=>null)}`);
const plain=async(p,path)=>{
  await p.send('Page.bringToFront');
  await p.send('Page.navigate',{url:base+path});
  await sleep(250);
  return p.until(`return document.readyState==='complete'&&location.pathname===${JSON.stringify(path.split('?')[0])}`);
};
const shots=process.env.E2E_SHOTS||process.env.SHOTS;
const shot=async(p,name,w)=>{if(shots)await p.shot(`${shots}/hostlive-${name}-${w}.png`)};
const fits=p=>p.ev(`return document.documentElement.scrollWidth<=innerWidth+1`);
const acct=name=>sql(`SELECT account_id FROM members WHERE display_name='${name}' LIMIT 1`);

try{
  const co=await page(base),host=await page(base),visitor=await page(base);
  await visitor.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
  await co.join(invite,'Ilse');
  await host.join(second,'Joost');
  execFileSync(bin,['admin','grant','-account',acct('Ilse'),'-data',db]);
  sql('UPDATE accounts SET probation_off=unixepoch()');
  check((await call(co,'POST','/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true})).status===200,'setup: the synthetic video service');
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'");

  // ---------- the host organises a night, Openbaar ----------
  let night=0;
  for(const [w,h] of [[390,844],[1440,900]]){
    await host.size(w,h);
    await host.go('/scene/spelen?organiseren=1');
    check(await host.until(`return !!document.querySelector('#scNewNight #scHost [name=venue]')`),w+' host: Een avond organiseren');
    check(await host.ev(`const box=document.getElementById('scPublic');return !!box&&!box.hidden&&!box.querySelector('[name=public]').checked&&box.textContent.includes('jouw naam')&&box.textContent.includes('nooit de zaal')`),w+' host: Openbaar offered, off by default, says the name shows and never the venue');
    check(await fits(host),w+' host: the form fits');
    await host.ev(`document.getElementById('scPublic').scrollIntoView({block:'center'})`);
    await sleep(150);
    await shot(host,'organiseren',w);
  }
  await host.ev(`const f=document.getElementById('scHost');
    f.querySelector('[name=kind]').value='open';f.elements.kind.dispatchEvent(new Event('change',{bubbles:true}));
    f.querySelector('[name=venue]').value='Café De Hoek';f.querySelector('[name=city]').value='Zeist';f.querySelector('[name=region]').value='utrecht';
    f.querySelector('[name=address]').value='Kade 12';f.querySelector('[name=blurb]').value='Open podium, iedereen welkom.';
    f.querySelector('[name=public]').checked=true;f.requestSubmit()`);
  night=+(await host.until(`return /\\/scene\\/(\\d+)$/.exec(location.pathname)?.[1]`,10000))||0;
  check(night>0,'host: the night is saved');
  check(await host.until(`return !!document.getElementById('scIsPublic')&&document.querySelector('#scPublic [name=public]')?.checked`),'host: saved as Openbaar, the page says it is on the uitagenda');

  // ---------- a visitor finds it on /uitagenda ----------
  const card=`#e${night}`;
  for(const [w,h] of [[390,844],[1440,900]]){
    await visitor.size(w,h);
    await plain(visitor,'/uitagenda');
    const txt=await visitor.ev(`return document.querySelector('${card}')?.textContent||''`);
    check(txt.includes('Joost')&&txt.includes('Open repetitie')&&txt.includes('Regio: Utrecht')&&txt.includes('Open podium'),w+' visitor: the night on /uitagenda under the host’s name',txt);
    check(await visitor.ev(`const t=document.documentElement.outerHTML;return !t.includes('Kade 12')&&!t.includes('Café De Hoek')&&!t.includes('Zeist')`),w+' visitor: never the venue, the town or the address');
    // Ik wil meespelen opens the night's own page, which leads on to sign-up (P0-40).
    check(await visitor.ev(`const a=document.querySelector('${card} a[href="/uitagenda/${night}#meespelen"]');return !!a&&a.textContent.includes('Ik wil meespelen')&&!document.querySelector('${card} a[href^="/p/"]')`),w+' visitor: Ik wil meespelen leads to the night, no band page link');
    await shot(visitor,'uitagenda',w);
  }

  // ---------- the host names a co-host ----------
  check((await call(co,'PUT',`/api/scene/events/${night}/rsvp`,{category:'publiek',show_name:true})).status===200,'Ilse signs up for the night');
  await host.size(1440,900);
  await host.go(`/scene/${night}`);
  check(await host.until(`return !!document.querySelector('[data-host-live] [data-bc=settings]')`,9000),'host: Live-instellingen on the night');
  await host.click('[data-host-live] [data-bc=settings]');
  check(await host.until(`return !!document.querySelector('dialog.bc [name=cohost]')`),'host: the live settings offer a co-host');
  check(await host.ev(`const s=document.querySelector('dialog.bc [name=cohost]');return [...s.options].map(o=>o.textContent).join('|')==='Niemand|Ilse'&&s.value==='0'`),'host: co-host chosen among who signed up, none by default');
  check(await host.ev(`const o=document.querySelector('dialog.bc [name=audience] option[value=public]');return !!o&&!o.disabled`),'host: Openbaar may be chosen for a public night');
  for(const [w,h] of [[390,844],[1440,900]]){
    await host.size(w,h);
    await host.ev(`document.querySelector('dialog.bc [name=cohost]').scrollIntoView({block:'center'})`);
    await sleep(150);
    check(await host.ev(`const r=document.querySelector('dialog.bc [name=cohost]').getBoundingClientRect();return r.height>=40&&r.left>=0&&r.right<=innerWidth`),w+' host: the co-host picker fits');
    await shot(host,'cohost',w);
  }
  await host.ev(`const d=document.querySelector('dialog.bc');d.querySelector('[name=enabled]').checked=true;d.querySelector('[name=enabled]').dispatchEvent(new Event('change',{bubbles:true}));
    const a=d.querySelector('[name=audience]');a.value='public';a.dispatchEvent(new Event('change',{bubbles:true}));
    const c=d.querySelector('[name=cohost]');c.value=[...c.options].find(o=>o.textContent==='Ilse').value;c.dispatchEvent(new Event('change',{bubbles:true}));
    d.querySelector('[data-start]').click()`);
  check(await host.until(`return !document.querySelector('dialog.bc[open]')`,6000),'host: settings saved');
  const opts=await call(host,'GET',`/api/live/options?event=${night}`);
  check(opts.j?.settings?.enabled&&opts.j.settings.audience==='public'&&opts.j.cohosts?.find(c=>c.id===opts.j.cohost)?.name==='Ilse'&&!JSON.stringify(opts.j).includes('"account'),'host: co-host Ilse kept, by answer id only',opts.j);

  // ---------- E28: the host's public musician page, Komend ----------
  // A fan who knows Joost from his page finds the night there, under the
  // night's one watch link, before it starts and while it runs.
  check((await call(host,'PUT','/api/me/muzikantkaart',{on:true,name:'Joost',instruments:['gitaar'],region:'utrecht'})).status===200&&
    (await call(host,'PUT','/api/me/muzikantkaart/public',{on:true})).status===200,'host: a Muzikantkaart with a public page');
  const mpage='/muzikant/'+sql(`SELECT public_slug FROM musician_cards WHERE account_id=${acct('Joost')}`);
  const watchLink=opts.j?.watch;
  const liveBtn=`nav.live a[href="${watchLink}"]`;
  const btnFits=sel=>visitor.ev(`const a=document.querySelector(${JSON.stringify(sel)});if(!a)return false;a.scrollIntoView({block:'center'});const r=a.getBoundingClientRect();
    return r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&a.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))&&document.documentElement.scrollWidth<=innerWidth+1`);
  check(/^\/kijken\/[0-9a-f]{32}$/.test(watchLink||''),'the night has its one watch link',watchLink);
  for(const [w,h] of [[390,844],[1440,900]]){
    await visitor.size(w,h);
    await plain(visitor,mpage);
    check(await visitor.ev(`return document.querySelector(${JSON.stringify(liveBtn)})?.textContent.startsWith('Komende stream')`)&&await btnFits(liveBtn),w+' visitor: Komend on the host’s musician page, one tap target',await visitor.ev(`return document.querySelector('nav.live')?.outerHTML||''`));
    // The phone reads a short day on one line ("di 22 dec · 20:00"); a wide
    // screen the full date, never split inside the date.
    const when=await visitor.ev(`const a=document.querySelector(${JSON.stringify(liveBtn)});if(!a)return null;
      const rows=el=>{const r=document.createRange();r.selectNodeContents(el);const tops=[...r.getClientRects()].filter(x=>x.width>0).map(x=>x.top).sort((p,q)=>p-q);
        return tops.reduce((n,t,i)=>n+(i&&t-tops[i-1]>8?1:0),tops.length?1:0)};
      const dl=a.querySelector('.dl');return {text:a.innerText.replace(/\\s+/g,' ').trim(),lines:rows(a),date:dl&&dl.offsetWidth?rows(dl):0}`);
    const short=/^Komende stream · (ma|di|wo|do|vr|za|zo) \d{1,2} (jan|feb|mrt|apr|mei|jun|jul|aug|sep|okt|nov|dec)( · \d\d:\d\d)?$/;
    const full=/^Komende stream (maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|ma|di|wo|do|vr|za|zo) \d{1,2} (januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december) \d{4}( · \d\d:\d\d)?$/;
    check(w===390?short.test(when?.text||'')&&when.lines===1:full.test(when?.text||'')&&when.date===1,
      w+(w===390?' visitor: Komend with a short day on one line':' visitor: Komend with the full date, the date on one line'),when);
    check(await visitor.ev(`const t=document.documentElement.outerHTML;return !t.includes('Kade 12')&&!t.includes('Café De Hoek')`),w+' visitor: the musician page names no venue or address');
    await shot(visitor,'muzikant-komend',w);
  }
  await visitor.click(liveBtn);
  check(await visitor.until(`return location.pathname===${JSON.stringify(watchLink)}&&document.querySelector('.tag')?.textContent==='Komend'&&document.querySelector('h1')?.textContent.includes('Joost')`,8000),'visitor: Komend opens the night’s poster under the host’s name');

  // ---------- the co-host goes live ----------
  for(const [w,h] of [[390,844],[1440,900]]){
    await co.size(w,h);
    await co.go(`/scene/${night}`);
    check(await co.until(`return !!document.querySelector('[data-host-live] [data-bc=open]')&&!!document.querySelector('[data-cohost-note]')`,9000),w+' co-host: Live gaan on the night, with why');
    check(await co.ev(`return !document.querySelector('[data-host-live] [data-bc=settings]')&&!document.getElementById('scHost')`),w+' co-host: no settings, no host form');
    check(await fits(co),w+' co-host: the page fits');
    await shot(co,'night',w);
  }
  check((await call(co,'PUT',`/api/live/events/${night}`,{enabled:true,rev:opts.j.settings.rev})).status===403,'co-host cannot change the settings');
  const req={event:night,audience:'public',chat:true,notice:true};
  check((await call(co,'POST','/api/live/streams',req)).status===403,'co-host: no public stream without the rights tick');
  const stream=await call(co,'POST','/api/live/streams',{...req,rights:true});
  check(stream.status===201&&!!stream.j?.id,'co-host starts the night’s stream Openbaar',stream);
  if(!stream.j?.id)throw Error('no stream');
  check(await co.until(`return (await (await fetch('/api/live/streams/${stream.j.id}')).json()).state==='live'`,23000),'the stream is live');

  // E28: while the co-host streams it, the host's page says Nu live under the same link.
  for(const [w,h] of [[390,844],[1440,900]]){
    await visitor.size(w,h);
    await plain(visitor,mpage);
    check(await visitor.until(`return document.querySelector(${JSON.stringify(liveBtn)})?.textContent==='Nu live kijken'`,6000)&&await btnFits(liveBtn),w+' visitor: Nu live on the host’s musician page');
    await shot(visitor,'muzikant-nulive',w);
  }
  await visitor.click(liveBtn);
  check(await visitor.until(`return location.pathname===${JSON.stringify(watchLink)}&&!!document.querySelector('#watch')`,8000),'visitor: Nu live opens the player at the night’s link');

  // ---------- the visitor watches from the agenda ----------
  for(const [w,h] of [[390,844],[1440,900]]){
    await visitor.size(w,h);
    await plain(visitor,'/uitagenda');
    const link=await visitor.until(`const a=document.querySelector('${card} a[href^="/kijken/"]');return a&&a.textContent.includes('Nu live')&&a.pathname`,9000);
    check(!!link,w+' visitor: Nu live on the night',link);
    if(!link)continue;
    await shot(visitor,'nulive',w);
    await visitor.click(`${card} a[href^="/kijken/"]`);
    check(await visitor.until(`return location.pathname===${JSON.stringify(link)}&&!!document.querySelector('#watch')`),w+' visitor: the player without signing in');
    check(await visitor.ev(`const t=document.body.textContent;return t.includes('Joost')&&!t.includes('Kade 12')&&!t.includes('Café De Hoek')`),w+' visitor: titled with the host, no venue or address');
    await visitor.click('#watch');
    check(await visitor.until(`return window.edges.some(e=>e.host==='playback.test'&&e.token)&&document.querySelector('video').srcObject?.active`,9000),w+' visitor: plays on the signed edge');
    await shot(visitor,'watch',w);
  }

  // ---------- signing off ends the co-host's right ----------
  check((await call(co,'DELETE',`/api/scene/events/${night}/rsvp`)).status===204,'Ilse signs off');
  check(await co.until(`const s=(await (await fetch('/api/live/streams/${stream.j.id}')).json()).state;return s==='ended'||s==='stopping'`,20000),'the co-host’s stream ends when they sign off');
  check((await call(co,'POST','/api/live/streams',{...req,rights:true})).status===404,'no co-host after signing off');

  // ---------- nobody keeps it up: a host back in probation drops off ----------
  sql(`UPDATE accounts SET probation_off=NULL,created_at=unixepoch() WHERE id=${acct('Joost')}`);
  await plain(visitor,'/uitagenda');
  check(await visitor.ev(`return !document.querySelector('${card}')`),'host in probation: the night is off /uitagenda');
  sql(`UPDATE accounts SET probation_off=unixepoch() WHERE id=${acct('Joost')}`);
  await plain(visitor,'/uitagenda');
  check(await visitor.ev(`return !!document.querySelector('${card}')`),'probation over: back on /uitagenda');
  finish();
}catch(e){finish(e)}
