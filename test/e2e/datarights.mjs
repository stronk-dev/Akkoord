// Browser test of data rights and the operator pages (docs/DESIGN.md §6.7):
// Mijn gegevens downloaden (a zip of my own data), then Account verwijderen
// (typed confirmation): signed out, the band still shows the song with her
// name, and signing in with her password fails. Band → Exporteren downloads
// the band's zip. The admin edits the privacy statement in /beheer and
// /privacy shows it signed out (linked from the Inloggen card). Probleem
// melden from the Ik menu reaches /beheer → Meldingen, redacted. The Server
// panel warns about a stale backup stamp.
// usage: node test/e2e/datarights.mjs <baseURL> <setup invite> <direct invite> <backup stamp> <akkoord binary> <db>   (see run.sh)
import { uploadRound } from './listenshots.mjs';
import { execFileSync } from 'node:child_process';
import { writeFileSync, utimesSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, INV2, STAMP, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
// A download link, fetched in the page with its cookies: status, type, and the zip's file names (the central directory is plain text).
const download = (p, sel) => p.ev(`const a=document.querySelector(${JSON.stringify(sel)});if(!a)return null;const r=await fetch(a.getAttribute('href'));const b=new Uint8Array(await r.arrayBuffer());
  return {status:r.status,type:r.headers.get('content-type'),disp:r.headers.get('content-disposition'),pk:b[0]===0x50&&b[1]===0x4b,text:new TextDecoder('latin1').decode(b)}`);
// A zip's .json and .txt files as text (central directory, stored or deflated), read in the page with its cookies.
const zipRead = (p, path) => p.ev(`const b=new Uint8Array(await (await fetch(${JSON.stringify(path)})).arrayBuffer()),dv=new DataView(b.buffer);
  let e=b.length-22;while(e>0&&dv.getUint32(e,true)!==0x06054b50)e--;
  let o=dv.getUint32(e+16,true);const n=dv.getUint16(e+10,true),out={};
  for(let i=0;i<n;i++){const m=dv.getUint16(o+10,true),cs=dv.getUint32(o+20,true),nl=dv.getUint16(o+28,true),xl=dv.getUint16(o+30,true),cl=dv.getUint16(o+32,true),lo=dv.getUint32(o+42,true);
    const name=new TextDecoder().decode(b.subarray(o+46,o+46+nl));o+=46+nl+xl+cl;if(!/\\.(json|txt)$/.test(name))continue;
    const ln=dv.getUint16(lo+26,true),lx=dv.getUint16(lo+28,true);let d=b.subarray(lo+30+ln+lx,lo+30+ln+lx+cs);
    if(m===8)d=new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    out[name]=new TextDecoder().decode(d)}
  return out`);
async function plain(p, path) { // a server page (no app boot)
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url: BASE + path });
  await sleep(300);
  await p.until(`return document.readyState==='complete'`);
}
async function tab(p, name) {
  await p.until(`return !!document.querySelector('#admWrap [data-tab=${name}]')`, 15000);
  await p.ev(`document.querySelector('#admWrap [data-tab=${name}]').click()`);
  await sleep(300);
}

try {
  // The backup job last touched its stamp three days ago.
  writeFileSync(STAMP, '');
  const old = new Date(Date.now() - 72 * 3600e3);
  utimesSync(STAMP, old, old);

  const A = await page(), B = await page(), P = await page();
  await A.join(INV, 'Anna');
  await B.join(INV2, 'Bas');
  const list = cli('list', '-q', 'Bas');
  const bid = /^(\d+)\s/m.exec(list.split('\n').slice(1).find(l => l.includes('Bas')) ?? '')?.[1];
  cli('grant', '-account', bid);

  // Anna writes a song and sets a password (to prove later that it stops working).
  await A.send('Page.bringToFront');
  const song = await call(A, 'POST', '/api/songs', { body: 'Title: Annas lied\n\n[Couplet]\nC G\nde eerste regel\n' });
  check(song.status === 201, 'Anna: a song', song.status);
  const pw = await call(A, 'PUT', '/api/account/password', { username: 'anna', password: 'lang genoeg wachtwoord' });
  check(pw.status === 200, 'Anna: a password', pw);

  // An own recording on her Muzikantkaart (a tiny wav, uploaded as the card editor does).
  const rec = await A.ev(`const pcm=800,b=new Uint8Array(44+pcm),v=new DataView(b.buffer),s=(o,t)=>[...t].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
    s(0,'RIFF');v.setUint32(4,36+pcm,true);s(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);s(36,'data');v.setUint32(40,pcm,true);
    const h={'Content-Type':'application/json','X-Akkoord':'1'};
    const c=await (await fetch('/api/me/opnames',{method:'POST',headers:h,body:JSON.stringify({name:'Thuis geoefend',size:b.length})})).json();
    const up=await fetch('/api/me/opnames/'+c.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    const done=await fetch('/api/me/opnames/'+c.id+'/complete',{method:'POST',headers:h,body:JSON.stringify({duration:0.05})});
    return {id:c.id,up:up.status,done:done.status}`);
  check(rec?.id && rec.up === 200 && rec.done === 200, 'Anna: an own recording on her Muzikantkaart', rec);

  const mk = await call(A, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Anna', instruments: ['zang'], bands: [], sample_rec: rec?.id });
  check(mk.status === 200, 'Anna: her Muzikantkaart, with the recording as Zo klinkt het', mk);

  // The band's work is distinct from a private recording on a musician card.
  const anna = (await call(A, 'GET', '/api/me')).j.id;
  const topic = (await call(A, 'POST', '/api/convs', {kind:'topic', title:'Intro', song:song.j.id})).j;
  const message = (await call(A, 'POST', `/api/convs/${topic.id}/messages`, {text:'Eerst vier tellen rust'})).j;
  const round = await uploadRound(A, 'Repetitie van woensdag');
  check((await call(A, 'POST', `/api/recordings/${round.id}/share`, {band:true})).status < 300, 'Anna shares a band recording');
  const roles = `/api/songroles/${song.j.id}`;
  const base = (await call(A, 'GET', roles)).j.base;
  check((await call(A, 'PUT', roles, {base, key:'', part:{label:'Tweede stem', instrument:'zang', players:[{id:anna}], state:'assigned'}})).status === 200, 'Anna takes the second voice');

  // ---- Mijn gegevens downloaden ----
  await A.go('/ik/account');
  check(await A.until(`return !!document.getElementById('aExport')&&!!document.getElementById('aDelete')`), 'Ik → Account: Je gegevens (download and delete)');
  const mine = await download(A, '#aExport');
  check(mine?.status === 200 && mine.type === 'application/zip' && mine.pk && /akkoord-mijn-gegevens-/.test(mine.disp), 'Mijn gegevens downloaden: a zip', mine && { ...mine, text: undefined });
  check(['README.txt', 'account.json', 'bands.json', 'liedjes.json', 'berichten.json', 'beschikbaarheid.json'].every(n => mine?.text.includes(n)), 'the zip holds README.txt and the JSON files');
  check(/liedjes\/[^\n]*Annas-lied/.test(mine?.text ?? ''), 'the zip holds my song revision');
  check(mine?.text.includes('muzikantkaart.json'), 'the zip holds my Muzikantkaart');
  check(mine?.text.includes('eigen-opnames.json') && new RegExp(`eigen-opnames/${rec?.id}-[^\\n]*\\.wav`).test(mine?.text ?? ''), 'the zip holds my own card recording and eigen-opnames.json');

  // ---- E53: Anna's own account number is in her own export only, never in the band's or Bas's ----
  check((await call(A, 'PUT', '/api/me/rekening', { iban: 'NL91 ABNA 0417 1643 00', name: 'A. de Wit' })).status === 200, 'E53 Anna adds her account number');
  const own = await zipRead(A, '/api/account/export');
  const acctJson = JSON.parse(own?.['account.json'] ?? '{}');
  check(acctJson.rekeningnummer?.iban === 'NL91ABNA0417164300' && acctJson.rekeningnummer?.name === 'A. de Wit', 'E53 her own export holds her account number (account.json)', acctJson.rekeningnummer);
  const hasIban = files => Object.values(files ?? {}).some(t => /NL91\s?ABNA|A\. de Wit/.test(t));
  const basOwn = await zipRead(B, '/api/account/export'), bandZip = await zipRead(B, '/api/band/export');
  check(Object.keys(basOwn ?? {}).length > 3 && !hasIban(basOwn), 'E53 Bas\'s own export never holds Anna\'s number');
  check(Object.keys(bandZip ?? {}).length > 2 && !hasIban(bandZip), 'E53 the band export never holds a member\'s account number', Object.keys(bandZip ?? {}));
  const privacy = await B.ev(`return await (await fetch('/privacy')).text()`);
  check(/Je rekeningnummer \(IBAN\)/.test(privacy) && /Alleen die persoon ziet het/.test(privacy), 'E53 the privacy page says who sees the account number');

  // ---- Account verwijderen ----
  await A.click('#aDelete');
  check(await A.until(`return !!document.querySelector('#delDlg[open]')`), 'Account verwijderen: the dialog opens');
  check(await A.ev(`return !!document.querySelector('#delDlg a[href="/api/account/export"]')`), 'the dialog offers "Download je gegevens eerst"');
  check(await A.ev(`const t=document.getElementById('delDlg').textContent;return t.includes('nooit met de band deelde') && t.includes('blijven bij de band')`), 'account deletion explains which recordings go and which ones stay');
  check(await A.ev(`return document.getElementById('delGo').disabled`), 'the button waits for the typed word');
  await A.type('#delWord', 'verwijder');
  check(await A.ev(`return document.getElementById('delGo').disabled`), 'a wrong word keeps it disabled');
  await A.type('#delWord', 'verwijderen');
  check(await A.ev(`return !document.getElementById('delGo').disabled`), 'the typed word enables it');
  await A.click('#delGo');
  // Deleting an account removes its rows in every band in one transaction: on a runner with 16 lanes it has taken over 9 s.
  check(await A.until(`return location.pathname==='/liedjes'&&document.body.dataset.ready==='1'`, 30000), 'deleted: back to the app, signed out', await A.ev(`return location.pathname`));
  check(await A.ev(`return (await fetch('/api/me')).status`) === 401, 'deleted: the session is gone');
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('account is verwijderd')`), 'deleted: the mascot says so');

  // Signing in with her password fails, through the Inloggen card.
  await A.until(`return !!document.getElementById('loginPw')`);
  await A.ev(`document.getElementById('loginPw').open=true`);
  await A.type('#loginUser', 'anna'); await A.type('#loginPass', 'lang genoeg wachtwoord');
  await A.ev(`document.querySelector('#loginPwForm .pri').click()`);
  check(await A.until(`return document.getElementById('loginPwMsg')?.textContent.trim()`), 'sign-in with her password fails', await A.ev(`return document.getElementById('loginPwMsg')?.textContent`));
  check(await A.ev(`return (await fetch('/api/me')).status`) === 401, 'still signed out');

  // The band keeps the song, under her name.
  await B.go('/liedjes');
  check(await B.until(`return document.getElementById('sList')?.textContent.includes('Annas lied')`), 'Bas: the song is still in the band');
  const revs = await call(B, 'GET', `/api/songs/${song.j.id}/revisions`);
  check(revs.j?.[0]?.author === 'Anna', 'Bas: the revision still says Anna', revs.j);
  const members = await call(B, 'GET', '/api/members');
  check(members.j?.length === 1 && members.j[0].name === 'Bas', 'Bas: Anna is no longer a member', members.j);

  const reply = (await call(B, 'GET', `/api/messages/${message.id}`)).j;
  check(reply?.author_name === 'Anna' && reply.body === 'Eerst vier tellen rust', 'Bas can read the original message with its author');
  const kept = (await call(B, 'GET', `/api/recordings/${round.id}`)).j;
  check(kept?.uploaded_by === 'Anna' && kept.name === 'Repetitie van woensdag', 'Bas keeps the shared recording and its credit');
  const current = (await call(B, 'GET', roles)).j.parts.find(p => p.label === 'Tweede stem');
  check(current?.state === 'open' && current.review && !current.players.length, 'the second voice needs another player');
  await B.go('/liedjes/'+song.j.id);
  await B.until(`return !!document.querySelector('#sFacts #sRoles')?.offsetWidth`);
  await B.click('#sRoles');
  await B.until(`return !!document.querySelector('#ownPart[open] [data-own=lineup]')`); await B.click('#ownPart[open] [data-own=lineup]'); // the chip opens Jouw partij (G25 B9); the whole Bezetting is one tap on
  check(await B.until(`return [...document.querySelectorAll('.songRoles details')].some(d=>d.querySelector('summary')?.textContent==='Geschiedenis' && d.querySelector('strong')?.textContent==='Anna' && d.textContent.includes('Tweede stem · Anna'))`), 'Bezetting keeps the author and player in history');

  // ---- Band → Exporteren ----
  await B.go('/band/instellingen#gegevens');
  check(await B.until(`return !!document.getElementById('bExport')`), 'Band → Instellingen → Je gegevens: Exporteren (lid)');
  const band = await download(B, '#bExport');
  check(band?.status === 200 && band.pk && /akkoord-[a-z0-9-]+-\d{4}-\d\d-\d\d\.zip/.test(band.disp) && band.text.includes('index.json') && band.text.includes('README.txt') && /versies\/\d+\.txt/.test(band.text),
    'the band export downloads: index.json, README.txt and every version', band && { ...band, text: undefined });

  // ---- the admin edits the privacy statement; /privacy shows it signed out ----
  await B.go('/beheer');
  check(await B.until(`return !!document.querySelector('#admWrap [data-tab=publiek]')`, 15000), 'admin: /beheer opens with Meldingen, Beleid and Server', await B.ev(`return document.getElementById('admWrap')?.textContent.slice(0,300)`));
  await tab(B,'publiek');
  await B.click('[data-view=beleid]');
  check(await B.until(`return document.querySelector('[data-policy=privacy] textarea')?.value.includes('Wat we niet verzamelen')`), 'Beleid: the privacy template is pre-filled (with the "niet verzameld" list)');
  await B.click('[data-policy-hosts] summary');
  check(await B.ev(`const h=document.querySelector('[data-policy-hosts]');return ['musicbrainz.org','api.spotify.com','*.notify.windows.com'].every(x=>h.innerText.includes(x))&&!document.querySelector('[data-policy-diff]')`),'the unedited template matches the server and lists outgoing destinations');
  await B.ev(`const t=document.querySelector('[data-policy=privacy] textarea');t.value='## Wie zijn wij\\nDeze server is van **De Testbeheerder** in Utrecht.\\n- geen e-mail';t.dispatchEvent(new Event('input',{bubbles:true}))`);
  await B.ev(`document.querySelector('[data-policy=privacy] .pri').click()`);
  check(await B.until(`return document.querySelector('[data-policy=privacy] .admpill')?.textContent.includes('laatst gewijzigd')`), 'Beleid: saved, with its date');
  check(await B.until(`return document.querySelector('[data-policy-diff]')?.innerText.includes('Zoekdiensten') && document.querySelector('[data-policy=privacy] textarea').value.includes('De Testbeheerder')`),'a missing module is flagged without changing the saved text');
  await P.go('/');
  check(await P.until(`return !!document.querySelector('.lndFoot a[href="/privacy"]')`), 'signed out: the landing page links to the privacy page');
  await P.go('/liedjes'); // a band page signed out: the Inloggen dialog
  check(await P.until(`return !!document.querySelector('#loginCard #loginLegal a[href="/privacy"]')`), 'signed out: the Inloggen card links to the privacy page');
  await plain(P, '/privacy');
  const priv = await P.ev(`return {h:document.querySelector('h1')?.textContent,body:document.getElementById('policy')?.innerHTML,stamp:document.getElementById('stamp')?.textContent}`);
  check(priv.h === 'Privacyverklaring' && priv.body?.includes('<strong>De Testbeheerder</strong>') && /Laatst gewijzigd: \d+ \w+ \d{4}/.test(priv.stamp), '/privacy shows the edited text signed out', priv);
  await plain(P, '/cookies');
  check(await P.ev(`return document.body.textContent.includes('geen cookiebanner')`), '/cookies: the template says why there is no banner');

  // ---- in a band tab, the policy links keep pointing at the server pages ----
  await B.go('/liedjes');
  const hrefs = await B.ev(`const out={};for(const h of ['/privacy','/huisregels','/cookies','/licenties','/liedjes']){const a=document.createElement('a');a.href=h;a.target='_blank';a.textContent=h;document.body.append(a);a.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));out[h]=a.getAttribute('href');a.remove()}return {hrefs:out,path:location.pathname}`);
  check(hrefs.path.startsWith('/b/') && hrefs.hrefs['/privacy'] === '/privacy' && hrefs.hrefs['/huisregels'] === '/huisregels' && hrefs.hrefs['/cookies'] === '/cookies' && hrefs.hrefs['/licenties'] === '/licenties' && hrefs.hrefs['/liedjes'].startsWith('/b/'), 'in a band tab: privacy, huisregels, cookies and licenties links are not band-prefixed (in-app links still are)', hrefs);
  const redir = await B.ev(`const base=location.pathname.split('/liedjes')[0];const r=await fetch(base+'/privacy',{redirect:'manual'});const f=await fetch(base+'/huisregels');return {type:r.type,status:r.status,url:f.url,ok:f.ok}`);
  check((redir.type === 'opaqueredirect' || redir.status === 301) && new URL(redir.url).pathname==='/huisregels' && !redir.url.includes('/b/') && redir.ok, 'an old /b/{band}/privacy link redirects to /privacy', redir);

  // ---- Probleem melden → /beheer ----
  await B.go('/liedjes');
  await B.ev(`dispatchEvent(new ErrorEvent('error',{message:'Kapot bij "de geheime regel van ons nieuwe lied" in /b/wolven/liedjes/42'}))`);
  await B.ev(`document.getElementById('whoBtn').click()`);
  await B.until(`return [...document.querySelectorAll('[role=menuitem]')].some(x=>x.textContent.includes('Probleem melden'))`);
  await B.ev(`[...document.querySelectorAll('[role=menuitem]')].find(x=>x.textContent.includes('Probleem melden')).click()`);
  check(await B.until(`return !!document.querySelector('#probDlg[open]')`), 'Ik menu → Probleem melden opens the form');
  check(await B.ev(`return !document.querySelector('#probDlg pre')?.textContent.includes('geheime')`), 'the preview of the errors already leaves quoted text out');
  await B.type('#probNote', 'De speler hapert bij het tweede couplet');
  await B.ev(`document.getElementById('probSend').click()`);
  check(await B.until(`return document.getElementById('toast')?.textContent.includes('Verstuurd')`), 'Probleem melden: sent');
  await B.go('/beheer');
  await tab(B,'bewaken');
  await B.click('[data-view=problemen]');
  const prob = await B.until(`const c=document.querySelector('#admProbs [data-prob]');return c&&c.textContent`);
  check(prob?.includes('De speler hapert') && prob.includes('/b/…/liedjes') && prob.includes('Kapot') && !prob.includes('geheime') && !prob.includes('wolven'), 'Meldingen: the report is there, redacted', prob);
  await B.ev(`document.querySelector('#admProbs [data-done]').click()`);
  check(await B.until(`return !document.querySelector('#admProbs [data-done]')`), 'Meldingen: marked done');

  // ---- Server: a stale backup ----
  await B.click('[data-view=status]');
  const health = await B.until(`const b=document.getElementById('admBackup');return b&&{stale:b.dataset.stale,text:b.textContent,version:document.getElementById('admVersion')?.textContent,usage:document.getElementById('admUsage')?.textContent}`);
  check(health?.stale === 'true' && /3 dagen geleden/.test(health.text) && health.text.includes('Ouder dan 36 uur'), 'Server: the stale backup warning', health);
  check(!!health?.version && /opnames/.test(health.usage ?? ''), 'Server: version and use per band', health);
  utimesSync(STAMP, new Date(), new Date());
  await tab(B, 'logboek'); await tab(B, 'bewaken');
  check(await B.until(`return document.getElementById('admBackup')?.dataset.stale==='false'`), 'Server: a fresh stamp clears the warning');
  const log = await (async () => { await tab(B, 'logboek'); return B.until(`return document.getElementById('admLog')?.textContent`) })();
  check(log?.includes('account verwijderd') && log.includes('beleid gewijzigd'), 'Logboek: the deletion and the policy edit', log);

  // Phone: the account page and the dialog fit.
  await B.size(390, 844);
  await B.go('/ik/account');
  await B.until(`return !!document.getElementById('aDelete')`);
  check(await B.ev(`return document.documentElement.scrollWidth<=390`), 'phone: Ik → Account fits the width');
  await B.click('#aDelete');
  check(await B.until(`const d=document.querySelector('#delDlg[open]');return d&&d.getBoundingClientRect().width<=390`), 'phone: the delete dialog fits');
  check(await B.ev(`return document.getElementById('delLast')?.textContent.includes('laatste')`), 'Bas is the last lid: the dialog explains handing over or read-only');
  await B.ev(`document.querySelector('#delDlg [type=button]').click()`);
} catch (e) {
  finish(e);
  process.exit(1);
}
finish();
