// Browser test of the server admin tooling (docs/DESIGN.md §6.4) on its own
// fresh server: the first lid is offered admin; the admin is granted by the
// CLI; /beheer is a 404 for everyone else; pausing invites shows the pause
// message to a member who invites, unpausing lifts it; a public "Band
// aanvragen" (proof of work in the browser) is approved and its start code
// makes the band and signs in; allowlist mode blocks invites of a band not on
// the list; `akkoord admin claim` → the code in Ik → Account → Beheer
// appears; a second admin added in Beheerders; a band badged Officieel shows
// in the directory and on its band page; phone layouts.
// The last resort for getting an account back (K54): Terugzetcode… in Beheer
// → Mensen, redeemed on a new phone, stopped only with the password, then from
// `akkoord admin recover` and restored after the wait (clock skip).
// usage: node test/e2e/admin.mjs <baseURL> <setup invite> <direct invite> <akkoord binary> <db>   (see run.sh)
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, INV2, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const SHOTS = process.env.E2E_SHOTS;
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const status = (p, url) => p.ev(`return (await fetch(${JSON.stringify(url)})).status`);
const whoItems = async p => {
  await p.ev(`document.getElementById('whoBtn').click()`);
  const items = await p.until(`const m=document.querySelector('.ctx[role=menu], [role=menu]');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())`);
  await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await sleep(150);
  return items || [];
};
async function tab(p, name) {
  await p.until(`return !!document.querySelector('#admWrap [data-tab=${name}]')`);
  await p.ev(`document.querySelector('#admWrap [data-tab=${name}]').click()`);
  await sleep(300);
}
async function makeInvite(p) {
  await p.go('/band/leden');
  await p.until(`return !!document.querySelector('[data-b=inv]')`);
  await p.ev(`const m=document.getElementById('bMsg');if(m){m.hidden=true;m.innerHTML=''}`);
  await p.click('[data-b=inv]');
  return p.until(`const m=document.getElementById('bMsg');return m&&!m.hidden&&m.textContent.trim()`);
}

try {
  const A = await page(), B = await page(), P = await page();
  await A.join(INV, 'Anna');
  await B.join(INV2, 'Bas');

  // ---- the first lid of a fresh server is offered admin (once) ----
  await A.go('/ik/account');
  check(await A.until(`return document.getElementById('admOffer')?.textContent.includes('Maak mij beheerder')`), 'fresh server: the first lid is offered "Maak mij beheerder"');
  // The offer is the operator's once-only act: Ik → Account holds it, Vandaag's Voor jou does not (S49).
  await A.go('/vandaag');
  check(await A.until(`return !!document.querySelector('#vToday.active #jdTiles')`, 10000) && await A.ev(`return !document.querySelector('#vToday [data-kind=admin_offer]')&&!/Beheerder worden/.test(document.getElementById('vToday').textContent)`), 'fresh server: Vandaag does not offer admin', await A.ev(`return [...document.querySelectorAll('#vToday [data-kind]')].map(x=>x.dataset.kind).join()`));
  // Visual review (S49): voorjou at 390 and 1440, light and dark.
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(300);
    await A.ev(`document.querySelector('#jdAccount')?.scrollIntoView({block:'center'})`); await sleep(150);
    await A.shot(`${SHOTS}/s49-voorjou-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  if (SHOTS) { await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await A.size(390, 844); await sleep(300) }
  await B.go('/ik/account');
  check(await B.until(`return !!document.getElementById('admClaim')`) && !(await B.ev(`return !!document.getElementById('admOffer')`)), 'fresh server: a later member is not offered it (only "Beheerder worden" with a code)');

  // ---- non-admins: a plain 404 ----
  check(await status(B, '/beheer') === 404 && await status(B, '/api/admin') === 404 && await status(B, '/api/admin/bands') === 404, 'non-admin: /beheer and /api/admin are 404');
  await P.go('/');
  check(await status(P, '/beheer') === 404 && await status(P, '/api/admin') === 404, 'signed out: /beheer and /api/admin are 404');
  check(!(await whoItems(B)).some(t => t.includes('Beheer')), 'non-admin: no Beheer in the Ik menu');
  check(await B.ev(`return document.getElementById('admBtn')?.hidden!==false`), 'non-admin: no Beheer button in the header');

  // ---- the CLI grants (ids from `admin list`) ----
  const list = cli('list', '-q', 'Anna');
  const id = /^(\d+)\s/m.exec(list.split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  check(!!id && list.includes('Wolven'), 'CLI: admin list shows names and bands', list);
  cli('grant', '-account', id);
  await A.go('/liedjes');
  // Beheer by name (E57): a labelled row in the avatar menu beside the header lock, at both widths.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    const items = await whoItems(A);
    check(items.some(t => t.startsWith('Beheer')) && items.findIndex(t => t.startsWith('Beheer')) < items.findIndex(t => t.startsWith('Probleem melden')), `admin: a labelled Beheer row in the Ik menu at ${w}`, items);
  }
  await A.ev(`document.getElementById('whoBtn').click()`);
  await A.until(`return !!document.querySelector('.pop.ctx [role=menuitem]')`);
  check(await A.ev(`const b=[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>x.textContent.trim().startsWith('Beheer'));return !!b&&!!b.querySelector('svg')&&/Deze server|wacht/.test(b.textContent)`), 'admin: the Beheer row has the lock icon and says what is behind it', await A.ev(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(x=>x.textContent.trim()).join(' | ')`));
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>x.textContent.trim().startsWith('Beheer')).click()`);
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/beheer'`), 'admin: the Beheer row opens Beheer', await A.ev(path));
  await A.size(1440, 900);
  await A.go('/liedjes');
  check(await A.until(`const b=document.getElementById('admBtn'),s=document.getElementById('srchBtn');return b&&!b.hidden&&b.getBoundingClientRect().width>0&&(!s||b.getBoundingClientRect().right<=s.getBoundingClientRect().left+1)`), 'admin: a Beheer button in the header, left of search');
  await A.go('/beheer');
  check(await A.until(`return document.getElementById('vAdmin').classList.contains('active')&&document.getElementById('admH')?.textContent.includes('Beheer')`), 'admin: /beheer opens', await A.ev(path));
  check(await A.ev(path) === '/beheer', 'admin: the URL stays /beheer (band prefix tolerated)', await A.ev(path));

  await A.size(1366,844);
  check(await A.until(`const banner=document.querySelector('#vAdmin>#secAlerts'),tabs=document.querySelector('.admtabs');
    return banner?.querySelector('[data-kind=admin_granted]') && tabs && banner.getBoundingClientRect().bottom<=tabs.getBoundingClientRect().top`),'grant notice sits above the tabs');
  // ---- Server inrichten: per journey what is on, missing and needed ----
  const journey = (id) => `const j=document.querySelector('#admSetup [data-journey=${id}]');return j&&{state:j.dataset.state,text:j.textContent,action:j.querySelector('[data-setup-action]')?.getAttribute('href'),label:j.querySelector('[data-setup-action]')?.textContent.trim()}`;
  // "Vraagt de server iets van mij?" comes first; the one-off setup checklist below it.
  check(await A.until(`const s=document.getElementById('admSetup'),first=document.querySelector('#admDashboard>*');
    return s&&first?.id==='admAttention'&&(first.compareDocumentPosition(s)&Node.DOCUMENT_POSITION_FOLLOWING)&&[...s.querySelectorAll('[data-journey]')].map(j=>j.dataset.journey).join()==='basis,liedjes,akkoorden,meldingen,email,opnames,publiek'&&s.querySelector('details').open`),'Beheer opens with the attention list, then Server inrichten: Basis and six Uitbreidingen (no Video or Sporen card on one box), open while Basis is missing something');
  // No backup set up is an action, never "Alles in orde" (C2).
  check(await A.until(`const a=document.querySelector('#admAttention');return a&&a.querySelector('[data-attn=backup_none]')?.textContent.includes('Geen back-up ingesteld')&&a.querySelector('h3').textContent.includes('Vraagt aandacht')`),
    'fresh server: Geen back-up ingesteld is in the attention list', await A.ev(`return document.querySelector('#admAttention')?.textContent.replace(/\\s+/g,' ')`));
  for (const w of [1440,390]) {
    await A.size(w, w===390?844:900);
    await sleep(150);
    check(await A.ev(`const r=document.querySelector('#admAttention h3').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight`),'the attention answer is above the fold at '+w);
  }
  await A.size(1366,844);
  const songs = await A.until(journey('liedjes'));
  check(songs.state==='aan' && songs.text.includes('Spotify') && songs.text.includes('Geplakte YouTube-links werken zonder sleutel') && !/nodig: /.test(songs.text),
    'fresh server: song lookup is on with the keyless sources; Spotify, YouTube search and the local index are extras', songs);
  check(await A.ev(`return ['Spotify','YouTube zoeken','Lokale MusicBrainz-index'].every(x=>{const li=document.querySelector('#admSetup [data-journey=liedjes] [data-item="'+x+'"]');return li&&li.hasAttribute('data-optional')&&li.dataset.on==='false'&&/· extra/.test(li.textContent)&&/Extra: /.test(li.textContent)})`),'each song extra says what it adds');
  check(await A.ev(`const li=document.querySelector('#admSetup [data-journey=liedjes] [data-item=Deezer]');return li?.dataset.on==='true'`),'fresh server: the Deezer item reads on');
  check(await A.ev(`return document.querySelector('#admSetup [data-item=Spotify]').textContent.includes('redirect-URI '+location.origin+'/api/oauth/spotify/callback in')`),'the Spotify item suggests this server\'s callback as redirect URI');
  check(songs.label==='Spotify-sleutels invullen' && songs.action.includes('focus=admSpotifyKeys'),'the song journey offers the first extra as its one action', songs);
  const chordsJ = await A.until(journey('akkoorden'));
  check(chordsJ.state==='aan' && /Download ca\. .* · vraagt .* vrij · /.test(chordsJ.text) &&
    (chordsJ.label==='Download voorstellen' ? chordsJ.action.includes('focus=admIndex') : chordsJ.action.includes('focus=admHealth')),'chord datasets are extras proposed with the disk check', chordsJ);
  check(await A.ev(`return [...document.querySelectorAll('#admSetup [data-item^="Akkoorden uit"], #admSetup [data-item="Lokale MusicBrainz-index"]')].every(li=>/ · past\.|maak nog .* vrij\.|vrije opslag onbekend/.test(li.textContent))`),'every dataset says whether it fits or what to free');
  const cat = (await call(A,'GET','/api/admin/catalogue')).j;
  check(!cat.config.musicbrainz && !cat.config.chordonomicon && !cat.config.choco && cat.datasets.every(d=>!d.running && !d.rows && d.need>0),'no catalogue download starts by itself', cat);
  const pub = await A.until(journey('publiek'));
  check(pub.state==='aan' && pub.text.includes('Openbare agenda') && !pub.text.includes('Naam en contact'),'public pages: the agenda is an extra; the contact moved to Basis', pub);
  check(await A.ev(`const li=document.querySelector('#admSetup [data-journey=basis] [data-item="Naam en contact"]');return li?.dataset.on==='false'&&li.querySelector('[data-item-action]')?.getAttribute('href').includes('tab=publiek')&&li.textContent.includes('Contact invullen')`),
    'Basis: the required contact is missing, with its own step to Publiek');
  // One line under Basis (E63): what is public here and who moderates, from the server's switches.
  const line = await A.until(`const p=document.querySelector('#admSetup [data-public-line]'),b=document.querySelector('#admSetup [data-basis]');return p&&b&&(b.compareDocumentPosition(p)&Node.DOCUMENT_POSITION_FOLLOWING)&&{text:p.textContent.replace(/\\s+/g,' '),href:p.querySelector('a')?.getAttribute('href')}`);
  check(line && /Openbaar op deze server: bandpagina's met hun releases/.test(line.text) && /de uitagenda/.test(line.text) && /over een plein ook bij zijn moderatoren/.test(line.text) && /Het Café modereert beheer\./.test(line.text) && line.href?.includes('tab=publiek'),
    'Basis: one line says what is public and who moderates, with a link to Publiek', line);
  check((await call(A,'PUT','/api/admin/public-agenda',{on:false})).status<300,'setup: the public agenda off');
  await A.go('/beheer');
  check(await A.until(`const t=document.querySelector('#admSetup [data-public-line]')?.textContent??'';return !!t&&!/uitagenda/.test(t)&&/bandpagina's/.test(t)`),'Basis: the line follows the switch (no uitagenda once off)', await A.ev(`return document.querySelector('#admSetup [data-public-line]')?.textContent`));
  if (process.env.E2E_SHOTS) for (const w of [390,1440]) { mkdirSync(process.env.E2E_SHOTS,{recursive:true}); await A.size(w, w===390?844:900); await sleep(200); await A.ev(`document.querySelector('#admSetup [data-public-line]').scrollIntoView({block:'center'})`); await A.shot(`${process.env.E2E_SHOTS}/e63-basis-public-${w}.png`) }
  check((await call(A,'PUT','/api/admin/public-agenda',{on:true})).status<300,'setup: the public agenda on again');
  await A.size(1366,844);
  await A.go('/beheer');
  await A.until(journey('publiek'));
  const states = await A.ev(`return Object.fromEntries([...document.querySelectorAll('#admSetup [data-journey]')].map(j=>[j.dataset.journey,j.dataset.state]))`);
  check(states.meldingen==='aan' && ['aan','deels','uit'].includes(states.opnames) && states.basis==='uit' && !('partijen' in states),'notifications and recordings show a derived state; Basis is not green on a fresh server', states);
  for (const w of [1440,390]) {
    await A.size(w, w===390?844:900);
    await sleep(150);
    const fit = await A.ev(`const s=document.getElementById('admSetup'),bad=[...s.querySelectorAll('[data-setup-action]')].filter(a=>a.getBoundingClientRect().right>innerWidth+1||a.offsetHeight<40).map(a=>[a.textContent.trim(),a.offsetHeight,Math.round(a.getBoundingClientRect().right)]);
      return {ok:s.scrollWidth<=s.clientWidth+1&&!bad.length,sw:s.scrollWidth,cw:s.clientWidth,bad}`);
    check(fit.ok,'setup journeys fit '+w,fit);
    if (process.env.E2E_SHOTS) { mkdirSync(process.env.E2E_SHOTS,{recursive:true}); await A.ev(`document.getElementById('admSetup').scrollIntoView()`); await A.shot(process.env.E2E_SHOTS+'/setup-fresh-'+w+'.png') }
  }
  // Follow the one action, enable Spotify in the existing control and return.
  await A.size(390,844);
  await A.click('#admSetup [data-journey=liedjes] [data-setup-action]');
  check(await A.until(`return location.search.includes('focus=admSpotifyKeys') && document.activeElement?.id==='admSpotifyKeys' && !!document.querySelector('#admSpotifyKeys [name=spotify_id]')`, 9000),'the action opens and focuses the lookup keys');
  check(await A.ev(`return /developer\\.spotify\\.com.*Web API/.test(document.querySelector('#admSpotifyKeys [data-spotify-hint]')?.textContent||'')&&document.querySelector('#admSpotifyKeys [data-spotify-hint]').textContent.includes(location.origin+'/api/oauth/spotify/callback')`),'the Spotify key fields carry the redirect URI hint');
  await A.type('#admSpotifyKeys [name=spotify_id]','e2eclient0123');
  await A.type('#admSpotifyKeys [name=spotify_secret]','e2esecret0123');
  await A.ev(`document.querySelector('#admSpotifyKeys form').requestSubmit()`);
  check(await A.until(`return /Spotify · ingesteld/.test(document.getElementById('admSpotifyKeys').textContent)`),'Spotify keys saved in the existing control');
  for (const w of [390,1440]) {
    await A.size(w, w===390?844:900);
    await A.go('/beheer');
    const after = await A.until(`const j=document.querySelector('#admSetup [data-journey=liedjes]');return j&&j.querySelector('[data-item=Spotify]')?.dataset.on==='true'&&{state:j.dataset.state,spotify:j.querySelector('[data-item=Spotify]')?.dataset.on,deezer:j.querySelector('[data-item=Deezer]')?.dataset.on,label:j.querySelector('[data-setup-action]').textContent.trim()}`);
    check(after?.spotify==='true' && after.deezer==='true' && after.state==='aan' && after.label==='YouTube-sleutel invullen','after saving keys the Spotify item reads on and the action moves to the next extra ('+w+')', after);
    if (process.env.E2E_SHOTS) { await A.ev(`document.getElementById('admSetup').scrollIntoView()`); await A.shot(process.env.E2E_SHOTS+'/setup-spotify-'+w+'.png') }
  }
  // An explicit Deezer opt-out is kept and shown as missing.
  const keys = (await call(A,'GET','/api/admin/song-lookup')).j;
  check((await call(A,'PUT','/api/admin/song-lookup',{rev:keys.rev,deezer:false,spotify_id:'',spotify_secret:''})).status===200,'Deezer switched off and keys removed');
  await A.go('/beheer');
  check(await A.until(`const j=document.querySelector('#admSetup [data-journey=liedjes]');return j&&j.dataset.state==='deels'&&j.querySelector('[data-item=Deezer]')?.dataset.on==='false'&&j.querySelector('[data-setup-action]').textContent.includes('Deezer aanzetten')`),'an explicit Deezer opt-out stays off and makes the card Deels');
  const k2 = (await call(A,'GET','/api/admin/song-lookup')).j;
  await call(A,'PUT','/api/admin/song-lookup',{rev:k2.rev,deezer:true});

  // ---- Verbinding testen: each fixed host once, a cause per host in words ----
  await A.size(1440,900);
  await A.go('/beheer');
  check(await A.until(`return !!document.querySelector('#admNetCheck [data-netcheck-run]') && !document.querySelector('#admNetCheck [data-host]')`),'Verbinding testen waits for the admin (no probe on load)');
  await A.click('#admNetCheck [data-netcheck-run]');
  const net = await A.until(`const rows=[...document.querySelectorAll('#admNetCheck [data-host]')];return rows.length>=15&&rows.map(r=>({host:r.dataset.host,cause:r.dataset.cause,text:r.textContent.replace(/\\s+/g,' ').trim()}))`, 20000);
  check(!!net && net.every(r=>['ok','dns','blocked','tls','http','redirect','other'].includes(r.cause) && r.text.includes(r.host) && r.text.length>20)
    && ['ftp.musicbrainz.org','huggingface.co','zenodo.org','api.deezer.com','itunes.apple.com','fcm.googleapis.com'].every(h=>net.some(r=>r.host===h)),'Verbinding testen: every fixed host reports reachable or a cause in words', net);
  const unreach = (net||[]).filter(r=>r.cause!=='ok').map(r=>r.host);
  const songsNote = await A.ev(`return document.querySelector('#admSetup [data-journey=liedjes] [data-item=Verbinding]')?.textContent||''`);
  const songHosts = ['musicbrainz.org','coverartarchive.org','itunes.apple.com','www.youtube.com','api.deezer.com'].filter(h=>unreach.includes(h));
  check(songHosts.length ? songHosts.every(h=>songsNote.includes(h)) && /niet bereiken|niet vinden|Beveiligde verbinding|foutcode|vaste lijst|onbekende reden/.test(songsNote)
    && await A.ev(`return document.querySelector('#admSetup [data-journey=liedjes]').dataset.state==='deels'`) : !songsNote,
    'Server inrichten marks Liedjes vinden with the unreachable hosts it uses', {unreach,songsNote});
  if (process.env.E2E_SHOTS) for (const w of [1440,390]) { await A.size(w,w===390?844:900); await A.ev(`document.getElementById('admNetCheck').scrollIntoView()`); await A.shot(process.env.E2E_SHOTS+'/netcheck-'+w+'.png') }

  // ---- Catalogue progress: step, bar and measured facts; causes in words ----
  // The status is stubbed in the page: a real MusicBrainz build takes hours.
  await A.size(1440,900);
  const realCat = (await call(A,'GET','/api/admin/catalogue')).j;
  const T = Math.floor(Date.now()/1000);
  const running = {...realCat, config:{...realCat.config, musicbrainz:true, chordonomicon:true}, datasets: realCat.datasets.map(d=>
    d.id==='musicbrainz' ? {...d, running:true, progress:{phase:'import',step:4,steps:7,done:38,total:100,rows:12400000,table:'recording',rate:1,started:T-4000,phase_started:T-3000,moved:T}} :
    d.id==='chordonomicon' ? {...d, error:'Deze server kan huggingface.co niet bereiken (uitgaand verkeer geblokkeerd?).', cause:'blocked', host:'huggingface.co', failed:T,
      progress:{phase:'resolve',step:1,steps:5,started:T,phase_started:T,moved:T}} : d)};
  await A.ev(`window.__cat=${JSON.stringify(running)};window.__catHits=0;window.__retry=[];const o=window.fetch;
    window.fetch=(u,opt)=>{if(String(u).endsWith('/api/admin/catalogue')&&(!opt||!opt.method||opt.method==='GET')){window.__catHits++;
      return Promise.resolve(new Response(JSON.stringify(window.__cat),{status:200,headers:{'Content-Type':'application/json'}}))}
      if(String(u).endsWith('/api/admin/catalogue/retry')){window.__retry.push({id:JSON.parse(opt.body).id,csrf:new Headers(opt.headers).get('X-Akkoord')});
      return Promise.resolve(new Response('{"queued":true}',{status:202,headers:{'Content-Type':'application/json'}}))}return o(u,opt)}`);
  await tab(A,'inrichten');
  const prog = await A.until(`const b=document.querySelector('#admIndex [data-ds=musicbrainz]');return b&&b.dataset.running==='1'&&{head:b.querySelector('[data-ds-head]')?.textContent,
    pct:b.querySelector('progress')?.value,pctText:b.querySelector('progress')?.textContent,dup:b.querySelectorAll('[data-ds-pct]').length,detail:b.querySelector('[data-ds-detail]')?.textContent,
    poll:document.querySelector('#admIndex [data-poll]')?.textContent,refresh:document.querySelector('#admIndex [data-refresh-index]').disabled}`);
  check(prog?.head==='Bezig: importeren 38 % · stap 4 van 7 (tabel recording)' && prog.pct===38 && prog.pctText==='38 %' && prog.dup===0
    && /38 % van het archief gelezen · 12,4 mln\. regels · nog ca\. 1 min · gestart \d\d:\d\d · bezig sinds 1 u \d+ min/.test(prog.detail)
    && /Ververst vanzelf/.test(prog.poll) && prog.refresh===false,'a running build says Bezig: importeren 38 %, with its step, table, bar, rows, estimate and start, followed by itself; the others can still start', prog);
  const fail = await A.ev(`const b=document.querySelector('#admIndex [data-ds=chordonomicon]');return {head:b.querySelector('[data-ds-head]').textContent,alert:b.querySelector('[role=alert]')?.textContent,
    detail:b.querySelector('[data-ds-detail]')?.textContent,retry:b.querySelector('[data-ds-retry]')?.textContent.trim(),btn:!!b.querySelector('[data-ds-net] [data-netcheck-run]')}`);
  check(/^Mislukt: .*huggingface\.co niet bereiken \(uitgaand verkeer geblokkeerd\?\)/.test(fail.head) && fail.alert===fail.head && /^tijdens release controleren · /.test(fail.detail||'')
    && fail.retry==='Opnieuw proberen' && fail.btn && !/serverlog/.test(fail.alert),
    'a blocked download says Mislukt with the host and the cause, and offers Opnieuw proberen and Verbinding testen', fail);
  // The card: one line on what it does, where it lives once, actions apart
  // from the settings, and no Catalogus bewaren or Status vernieuwen.
  const card = await A.ev(`const c=document.querySelector('#admIndex');return {what:c.querySelector('[data-cat-what]')?.textContent,where:c.querySelectorAll('[data-where-line]').length,
    whereText:c.querySelector('[data-where-line]')?.textContent,all:c.querySelector('[data-refresh-index]')?.textContent.trim(),save:c.querySelector('[data-save-row]').hidden,
    old:/Catalogus bewaren|Status vernieuwen|Nu bijwerken(?!.)/.test([...c.querySelectorAll('button')].map(b=>b.textContent.trim()).join('|')),icons:c.querySelectorAll('[data-ds-retry] svg.ic,[data-refresh-index] svg.ic').length}`);
  check(/leden/i.test(card.what||'') && card.where===1 && /Staat op deze server/.test(card.whereText) && card.all==='Alles nu bijwerken' && card.save===true && !card.old && card.icons>=2,
    'the card says what the catalogue does and where it lives, once; Alles nu bijwerken; no settings button until something changes', card);
  await A.click('#admIndex [name=choco]');
  check(await A.until(`return !document.querySelector('#admIndex [data-save-row]').hidden&&document.querySelector('#admIndex [data-save-settings]').textContent==='Instellingen opslaan'`),'a changed setting shows Instellingen opslaan');
  await A.click('#admIndex [data-undo-settings]');
  check(await A.until(`return document.querySelector('#admIndex [data-save-row]').hidden&&!document.querySelector('#admIndex [name=choco]').checked`),'Annuleren puts the settings back and hides the button');
  for (const w of [1440,390]) {
    await A.size(w,w===390?844:900);
    await A.ev(`document.getElementById('admIndex').scrollIntoView()`);
    check(await A.ev(`const c=document.querySelector('#admCatalogue');return c.scrollWidth<=c.clientWidth+1&&document.querySelector('#admIndex progress').getBoundingClientRect().right<=innerWidth+1`),'catalogue progress fits '+w);
    if (process.env.E2E_SHOTS) await A.shot(process.env.E2E_SHOTS+'/catalogue-progress-'+w+'.png');
  }
  await A.size(1440,900);
  await A.click('#admIndex [data-ds=chordonomicon] [data-netcheck-run]');
  const catNet = await A.until(`const r=[...document.querySelectorAll('#admIndex [data-ds=chordonomicon] [data-host]')].map(x=>x.dataset.host);return r.length&&r`, 20000);
  check(!!catNet && catNet.includes('huggingface.co') && catNet.includes('ftp.musicbrainz.org') && !catNet.includes('api.deezer.com'),'the catalogue card tests only the dataset hosts', catNet);
  // Opnieuw proberen sends only that dataset, with the CSRF header.
  await A.click('#admIndex [data-ds=chordonomicon] [data-ds-retry]');
  const retried = await A.until(`return window.__retry.length&&{calls:window.__retry,head:document.querySelector('#admIndex [data-ds=chordonomicon] [data-ds-head]').textContent}`);
  check(retried && retried.calls.length===1 && retried.calls[0].id==='chordonomicon' && retried.calls[0].csrf==='1' && /^Bezig/.test(retried.head),'Opnieuw proberen restarts that one dataset in one tap', retried);
  // A restart interrupted MusicBrainz: it says when it continues.
  const stopped = {...running, datasets: running.datasets.map(d=>d.id==='musicbrainz' ? {...d, running:false, error:'Onderbroken door een herstart tijdens importeren. De download blijft staan; de volgende poging begint het importeren opnieuw.',
    cause:'interrupted', failed:T, next:T+3600, progress:{...d.progress}} : d.id==='chordonomicon' ? {...d, error:undefined, cause:undefined, rows:0, last:0, running:true, progress:{phase:'download',step:3,steps:5,done:1,total:10,started:T,phase_started:T,moved:T}} : d)};
  await A.ev(`window.__cat=${JSON.stringify(stopped)}`);
  const paused = await A.until(`const b=document.querySelector('#admIndex [data-ds=musicbrainz]');const h=b?.querySelector('[data-ds-head]')?.textContent||'';return /^Onderbroken/.test(h)&&{head:h,retry:!!b.querySelector('[data-ds-retry]'),alert:!!b.querySelector('[role=alert]')}`, 14000);
  check(paused && /^Onderbroken, gaat verder (om \d\d:\d\d|op .+)$/.test(paused.head) && paused.retry && !paused.alert,'an interrupted build says when it continues and offers Opnieuw proberen', paused);
  // The build finishes: the next poll redraws the card, then polling stops.
  const doneCat = {...running, datasets: running.datasets.map(d=>d.id==='musicbrainz' ? {...d, running:false, rows:5, last:T, progress:undefined} : d.id==='chordonomicon' ? {...d, error:undefined, cause:undefined, running:false, rows:3, last:T, progress:undefined} : d)};
  await A.ev(`window.__cat=${JSON.stringify(doneCat)}`);
  check(await A.until(`return document.querySelector('#admIndex [data-ds=musicbrainz] [data-ds-head]')?.textContent==='Klaar · 5 opnames' && !document.querySelector('#admIndex [data-poll]').textContent`, 14000),'a finished build says Klaar with its count and the refresh ends');
  const hits = await A.ev(`return window.__catHits`);
  await sleep(11000);
  check(await A.ev(`return window.__catHits`) === hits,'no status requests while nothing builds');
  await A.go('/beheer');
  await A.size(1366,844);

  check(await A.until(`return !!document.querySelector('#admBroadcast a[href*="admNotice"]')&&!document.querySelector('#admNotice')`),'overview points to a single public notice editor');
  await A.click('#admBroadcast a');
  check(await A.until(`return document.activeElement?.id==='admNotice'&&document.querySelectorAll('#admNotice').length===1`),'the public notice editor receives focus');
  await tab(A,'toelaten');
  check(await A.until(`return ['admAccess','admNums','admPauses','admReqs','admHeld','admAllowedFind'].every(id=>document.getElementById(id))`),'Toelaten groups all admissions and limits on one page');
  // ---- pause invites: Bas's invite shows the message; unpause ----
  await A.until(`return !!document.querySelector('[data-pause=invites]')`);
  // A page can fit and still have detached labels or staggered number fields.
  for (const [w,cols] of [[1440,2],[1366,2],[768,2],[320,1],[390,1]]) {
    await A.size(w, 844);
    const layout = await A.ev(`
      const all = sel => [...document.querySelectorAll(sel)], rect = el => el.getBoundingClientRect();
      const near = (a,b) => Math.abs(a-b)<2;
      const cards = all('#admPauses form').map(rect), tabs = all('.admtabs button').map(rect);
      const rail=rect(document.querySelector('nav.rail')), host=rect(vAdmin), wrap=rect(admWrap);
      const access=rect(admAccess), pauses=rect(admEmergency), limit=rect(admNums.querySelector('button'));
      const select=rect(document.querySelector('.admSelect select'));
      const n = cards.filter(c=>near(c.top,cards[0].top)).length;
      return {
        columns:n,
        placement: innerWidth!==1440 || (rail.right<=host.left+1 && wrap.width>=Math.min(vAdmin.clientWidth,1376)-1 &&
          near(access.top,pauses.top) && access.right<pauses.left && limit.width>40 && limit.right<=access.right+1 &&
          cards[1].right<=host.right && near(cards[1].right,wrap.right-20)),
        compact: innerWidth>390 || (select.height>=42 && select.width>=160 && select.right<=host.right+1 && tabs.every(t=>!t.width)),
        tabs:tabs.length===10 /* Machines stays out of sight on one box */ && tabs.every(t=>near(t.height,tabs[0].height) && t.right<=innerWidth+1),
        pauses:cards.length===4 && cards.every((c,i)=>near(c.left,cards[i%n].left)) &&
          all('#admPauses form').every(f=>{const b=rect(f.querySelector('button')), t=rect(f.querySelector('input[name=message]'));
            return near(b.bottom,t.bottom) || (b.top>=t.bottom && near(b.left,t.left))}),
        hit:all('#admBtn,#noticeBtn,#srchBtn').every(b=>rect(b).width>=30),
        fits:all('#admBody form, #vAdmin').every(f=>f.scrollWidth<=f.clientWidth+1)
      }`);
    check(layout.columns===cols && layout.placement && layout.compact && layout.tabs && layout.pauses && layout.hit && layout.fits,
      `Beheer ${w}px: aligned pause cards, tabs and header targets`,layout);
  }
  await A.size(1366,860);
  await A.type('#pm-bands','Nog niet opgeslagen');
  await A.type('#pm-invites', 'Even dicht tot maandag');
  await A.ev(`const c=document.querySelector('[data-pause=invites] [name=on]');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return document.querySelector('[data-pause=invites]')?.classList.contains('on')`), 'pause invites: the switch is on');
  check(await A.ev(`return document.getElementById('pm-bands').value==='Nog niet opgeslagen'`),'saving one pause keeps the neighbouring draft');
  check(await A.ev(`const notice=document.querySelector('#vAdmin>#secAlerts');
    return !admIncident.hidden&&admIncident.textContent.includes('Nieuwe uitnodigingen') &&
      notice.getBoundingClientRect().bottom<=admIncident.querySelector('a').getBoundingClientRect().top`),'active pause is visible at the top');
  await B.send('Page.bringToFront');
  const refused = await makeInvite(B);
  check(/staat op deze server even stil/.test(refused) && refused.includes('Even dicht tot maandag'), 'pause invites: a member who invites sees the pause message', refused);
  await A.send('Page.bringToFront');
  await A.ev(`const c=document.querySelector('[data-pause=invites] [name=on]');c.checked=false;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return !document.querySelector('[data-pause=invites]')?.classList.contains('on')`), 'unpause invites: the switch is off');
  await B.send('Page.bringToFront');
  const ok = await makeInvite(B);
  check(/14 dagen geldig/.test(ok), 'unpause invites: the invite is made again', ok);

  await A.send('Page.bringToFront');
  await tab(A,'plannen');
  for(const w of [1440,1024,390,320]) {
    await A.size(w,844);
    check(await A.until(`const groups=[...document.querySelectorAll('.admplanfields')].map(g=>[...g.querySelectorAll('input[type=number]')].map(x=>x.getBoundingClientRect()));
      return groups.length>=2&&groups.every(row=>row.length===4&&row.every((r,i)=>Math.abs(r.left-groups[0][i].left)<2&&r.width>=60&&r.right<=innerWidth+1&&Math.abs(r.top-row[i-i%2].top)<2))`),'plan fields align and fit at '+w);
  }
  await A.size(1366,860);
  check(await A.ev(`const f=document.querySelector('#admBasis'),c=(await (await fetch('/api/admin')).json()).ceilings;
    return f.elements.parts.value==='auto'&&f.elements.video.checked&&f.elements.alignment.checked&&
      (c.video||f.elements.video.closest('label').textContent.includes('Uit op de server'))`),'Basis allows processing subject to the server switches');
  await A.type('#admBasis [name=label]','Nog niet opgeslagen');
  await A.ev(`const f=document.querySelector('form[data-plan=""]'); f.elements.key.value='proef'; f.elements.label.value='Proef'; f.elements.parts.value='auto'; f.elements.video.checked=true; f.requestSubmit()`);
  check(await A.until(`return document.querySelector('form[data-plan=proef] input[name=label]')?.value==='Proef' && document.querySelector('#admBasis [name=label]').value==='Nog niet opgeslagen'`),'adding a plan preserves an unrelated plan draft');
  await A.ev(`const f=document.querySelector('form[data-plan=proef]');f.elements.max_members.value='8';f.elements.max_file_mb.value='80';f.elements.alignment.checked=true;f.requestSubmit()`);
  check(await A.until(`const f=document.querySelector('form[data-plan=proef]');return f?.elements.max_members.defaultValue==='8'&&f.elements.max_file_mb.defaultValue==='80'&&f.elements.alignment.defaultChecked`),'saved limits and capabilities rendered');

  // ---- Band aanvragen: public, proof of work, approved, start code ----
  await P.send('Page.bringToFront');
  await P.go('/');
  check(await P.until(`return document.getElementById('lndAanvraag')?.getAttribute('href')==='/aanvragen'`), 'signed out: the landing page links to Band aanvragen');
  await P.go('/liedjes');
  check(await P.until(`return document.querySelector('#loginCard #loginAanvraag')?.getAttribute('href')==='/aanvragen'`), 'signed out: the Inloggen dialog links to Band aanvragen');
  await P.ev(`document.getElementById('loginAanvraag').click()`);
  check(await P.until(`return document.getElementById('vAanvraag').classList.contains('active')&&!!document.getElementById('aqForm')`), 'Band aanvragen: the form opens', await P.ev(path));
  check(await P.ev(`return location.pathname`) === '/aanvragen' && await P.ev(`return document.getElementById('loginCard')?.hidden!==false`), 'Band aanvragen: plain /aanvragen, no login card over it');
  check(await P.ev(`const h=document.querySelector('#aqForm [name=website]');const r=h.closest('.hp').getBoundingClientRect();return r.right<0||r.width<=1`), 'Band aanvragen: the honeypot field is out of sight');
  await P.type('#aqName', 'Lotte'); await P.type('#aqBand', 'De Nieuwe');
  await P.type('#aqNote', 'Ik speel bas en wil een band beginnen.'); await P.type('#aqContact', 'Instagram @lotte');
  check(await P.ev(`return !!document.getElementById('aqAge')&&!document.getElementById('aqForm').checkValidity()`), 'Band aanvragen: "Ik ben 16 jaar of ouder" is required (U12)');
  check(await P.ev(`return !!document.querySelector('.aqage a[href="/afspraken"]')`), 'Band aanvragen: the tick links to Onze afspraken');
  await P.ev(`document.getElementById('aqAge').checked=true`);
  await P.click('#aqSend');
  // The proof of work is CPU-bound in the page: on a busy machine (parallel lanes) it can take a minute.
  const code = await P.until(`return document.getElementById('aqCode')?.textContent`, 90000);
  check(/^[2-9A-Z]{4}(-[2-9A-Z]{4}){3}$/.test(code ?? ''), 'Band aanvragen: sent (proof of work solved), the status code shown once', code);
  check(await P.ev(`return localStorage.getItem('akkoord.aanvraag')`) === code, 'Band aanvragen: this browser keeps the code');
  await P.ev(`document.querySelector('[data-q=status]').click()`);
  check(await P.until(`return document.getElementById('aqState')?.dataset.state==='open'`), 'Band aanvragen: status "Wacht op de beheerder"');
  await A.send('Page.bringToFront');
  // The server calls its admins (B2): the waiting request is a notice in the bell (and so push and
  // e-mail, kind beheer), which opens the request rows themselves.
  const opsNote = async () => ((await call(A, 'GET', '/api/notices')).j ?? []).find(n => n.kind === 'scene-server' && n.what === 'requests' && !n.read);
  let note = null;
  for (let i = 0; i < 40 && !note; i++) { note = await opsNote(); if (!note) await sleep(250) }
  check(note?.alert?.kind === 'beheer' && note.alert.path === '/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs' && note.alert.body === '1 bandaanvraag wacht op je besluit' && !/Instagram|lotte|De Nieuwe/i.test(JSON.stringify(note.alert)),
    'admin: the band request reaches the bell as an operator notice, without the requester\'s details', note);
  await A.go('/liedjes');
  await A.until(`return !document.getElementById('noticeBtn')?.hidden`);
  await A.click('#noticeBtn');
  await A.until(`return [...document.querySelectorAll('#insp .ntl [data-n]')].some(b=>b.textContent.includes('bandaanvraag wacht'))`);
  await A.ev(`[...document.querySelectorAll('#insp .ntl [data-n]')].find(b=>b.textContent.includes('bandaanvraag wacht')).click()`);
  check(await A.until(`return location.search.includes('view=aanvragen')&&!!document.querySelector('#admReqs [data-req]')`, 10000), 'admin: the notice opens the request rows under Mensen', await A.ev(path));
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('.admattention [href*="aanvragen"]')`);
  await A.click('.admattention [href*="aanvragen"]');
  const req = await A.until(`const c=document.querySelector('#admReqs [data-req]');return c&&c.textContent`);
  check(req && req.includes('De Nieuwe') && req.includes('Instagram @lotte') && req.includes('Ik speel bas'), 'admin: the request is in the queue with note and contact', req);
  check(await A.until(`const n=document.querySelector('#admBtn .nb');return n&&+n.textContent>=1&&document.getElementById('admBtn').getAttribute('aria-current')==='page'`, 70000), 'admin: the header button counts the waiting request and is marked on /beheer');
  if (process.env.SHOTS) await A.shot(`${process.env.SHOTS}/admin-header.png`);
  // Hours later the sign-in is no longer fresh: on every other page the
  // header still counts what waits, without asking for the full overview
  // (which wants the password again) and without a 403 in between.
  {
    const acct = (await call(A, 'GET', '/api/me')).j.account;
    sql(`UPDATE sessions SET auth_at = unixepoch() - 3600 WHERE account_id = ${acct}`);
    const adminAsks = `return performance.getEntriesByType('resource').filter(e=>/\\/api\\/(b\\/[a-z0-9-]+\\/)?admin(\\/badge)?$/.test(new URL(e.name).pathname)).map(e=>new URL(e.name).pathname.replace(/^\\/api\\/b\\/[a-z0-9-]+/,'/api')+' '+e.responseStatus)`;
    const seen = [];
    for (const u of ['/vandaag', '/liedjes', '/ik']) {
      await A.go(u);
      check(await A.until(`const n=document.querySelector('#admBtn .nb');return n&&+n.textContent>=1`, 9000), `stale sign-in on ${u}: the header button still counts the waiting request`);
      seen.push(...await A.ev(adminAsks));
    }
    check(seen.length >= 3 && seen.every(s => s === '/api/admin/badge 200'), 'stale sign-in: the header reads only the count, never a 403', seen);
    check((await status(A, '/api/admin')) === 403, 'stale sign-in: the full overview still asks to confirm it is you');
    sql(`UPDATE sessions SET auth_at = unixepoch() WHERE account_id = ${acct}`);
    await A.go('/beheer');
    await A.until(`return !!document.querySelector('#admReqs [data-req], .admattention')`);
    await A.click('.admattention [href*="aanvragen"]');
    await A.until(`return !!document.querySelector('#admReqs [data-approve]')`);
  }
  await A.type('#pm-bands','Concept tijdens beoordeling');
  await A.ev(`document.querySelector('#admReqs [data-approve]').click()`);
  check(await A.until(`return !document.querySelector('#admReqs [data-approve]')`), 'admin: approved');
  check(await A.ev(`return document.getElementById('pm-bands')?.value==='Concept tijdens beoordeling'`),'approving a request preserves the unsaved pause message');
  await P.send('Page.bringToFront');
  await P.go('/aanvragen');
  check(await P.until(`return document.getElementById('aqState')?.dataset.state==='approved'&&/^[2-9A-Z]{4}(-[2-9A-Z]{4}){3}$/.test(document.getElementById('aqStart')?.textContent)`), 'Band aanvragen: approved, with a start code');
  await P.ev(`document.querySelector('[data-q=start]').click()`);
  check(await P.until(`return location.pathname.startsWith('/b/de-nieuwe/band/leden')`, 9000), 'start code: the band is made, signed in, on its Leden page', await P.ev(`return location.pathname`));
  await P.until(`return document.body.dataset.ready==='1'`);
  const me = (await call(P, 'GET', '/api/me')).j;
  check(me?.name === 'Lotte' && me?.tier === 'lid' && me?.workspace?.name === 'De Nieuwe', 'start code: Lotte is the first lid of De Nieuwe', me);
  check(await P.ev(`return localStorage.getItem('akkoord.aanvraag')`) === null, 'start code: the stored code is gone');

  // A musician applies from the public page and returns on a different device.
  const guest = await page();
  await guest.size(390, 844);
  await guest.go('/');
  await guest.click('#lndInvite');
  check(await guest.until(`return !!document.querySelector('#loginCard #loginMusician')`), 'a musician can ask to join from sign-in');
  await guest.click('#loginMusician');
  check(await guest.until(`return !!document.querySelector('#aqInst select option[value=basgitaar]')`), 'the form uses the instrument list');
  await guest.type('#aqName', 'Robin');
  await guest.click('#aqAdd');
  await guest.ev(`const picks=document.querySelectorAll('#aqInst select');picks[0].value='basgitaar';picks[1].value='zang';document.getElementById('aqRegion').value='utrecht';document.getElementById('aqAge').click()`);
  await guest.type('#aqNote', 'Ik speel bas en zoek een groep in de buurt om mee te oefenen.');
  await guest.type('#aqKnown', 'Evi');
  await guest.click('#aqSend');
  const link = await guest.until(`return document.getElementById('aqLink')?.href`, 12000);
  check(!!link && link.includes('?muzikant=1#status='), 'private status link keeps the code in its fragment');
  await A.go('/beheer');
  check(await A.until(`return document.querySelector('[data-attn=musicians]')?.textContent.includes('Aanvragen van muzikanten')`), 'overview separates musician requests');
  await A.click('[data-attn=musicians]');
  check(await A.until(`const c=document.querySelector('#admReqs [data-musician]')?.closest('[data-req]');return ['Robin','basgitaar','zang','utrecht','Evi'].every(v=>c?.textContent.includes(v))`), 'admin sees both instruments and private context');
  await A.click('#admReqs [data-musician]');
  await A.type('dialog[open] input', 'Veel speelplezier');
  await A.click('dialog[open] button[value=ok]');
  check(await A.until(`return !document.querySelector('#admReqs [data-musician]')`), 'admin admits the musician');
  const returning = await page();
  await returning.go(new URL(link).pathname + new URL(link).search + new URL(link).hash);
  check(await returning.until(`return !location.hash&&document.querySelector('#aqWelcome')&&document.querySelector('#aqStartName').value==='Robin'&&document.querySelector('#aqWrap').textContent.includes('Veel speelplezier')&&document.querySelectorAll('#aqInst select').length===2`), 'status on another device opens the prefilled welcome form');
  await returning.click('#aqCreate');
  check(await returning.until(`return location.pathname.endsWith('/vandaag')&&(await (await fetch('/api/me')).json()).tier==='geen'`, 12000), 'approved musician lands on Vandaag without a band');
  await guest.closeTab();
  await returning.closeTab();

  // ---- allowlist mode: a band not on the list cannot invite ----
  await A.send('Page.bringToFront');
  await A.go('/beheer');
  await tab(A,'inrichten');
  check(await A.until(`return !!document.querySelector('#admDiscovery [name=youtube_key]') && !!document.querySelector('#admIndex [name=chordonomicon]') && !document.querySelector('#admIndex :checked[type=checkbox]')`),'search keys are write-only and datasets default off');
  check(await A.ev(`return !document.querySelector('#admCatalogue [name=noncommercial]') && !document.querySelector('#admCatalogue input:disabled') && /gratis voor elke band/i.test(document.querySelector('#admCatalogue').textContent)`),'chord search, Chordonomicon, Deezer and Spotify need no server declaration and are free in every plan');
  for(const [w,h] of [[1440,900],[390,844]]){
    await A.size(w,h);
    await A.ev(`document.querySelector('#admCatalogue').scrollIntoView();await new Promise(r=>setTimeout(r,180))`);
    check(await A.ev(`const c=document.querySelector('#admCatalogue');return c.scrollWidth<=c.clientWidth+1&&c.getBoundingClientRect().right<=innerWidth+1`),'catalogue controls fit '+w);
    if(process.env.E2E_SHOTS)await A.shot(process.env.E2E_SHOTS+'/find-admin-'+w+'.png');
  }
  await A.size(1440,900);
  check(await A.ev(`return !document.querySelector('#admSpotify,#admSpotifyKeys,#admNotice')`),'Liedjes does not duplicate Spotify or notice controls');
  await tab(A,'toelaten');
  await A.until(`return !!document.querySelector('[name=access][value=allowlist]')`);
  check(await A.until(`return !!document.querySelector('#admAllowed [data-allow-band="1"]:not(:checked)')`),'the per-band list starts with an unchecked band');
  for(const on of [true,false]){
    await A.click('#admAllowed [data-allow-band="1"]');
    check(await A.until(`const b=document.querySelector('#admAllowed [data-allow-band="1"]');return b&&!b.disabled&&b.checked===${on}&&
      (await (await fetch('/api/admin/bands/1')).json()).band.allowed===${on}`),'per-band list reflects the server after each toggle');
  }
  await A.ev(`const r=document.querySelector('[name=access][value=allowlist]');r.checked=true;r.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.until(`return (await fetch('/api/admin')).ok&&(await (await fetch('/api/admin')).json()).config.access==='allowlist'`), 'allowlist: switched on');
  await B.send('Page.bringToFront');
  const blocked = await makeInvite(B);
  check(/alleen toegestane bands/.test(blocked), 'allowlist: Wolven (not allowed) cannot invite', blocked);
  await P.send('Page.bringToFront');
  const allowed = await makeInvite(P);
  check(/14 dagen geldig/.test(allowed), 'allowlist: De Nieuwe (an approved request) may invite', allowed);
  await call(A, 'PUT', '/api/admin/access', { mode: 'open' });

  // ---- akkoord admin claim → the code in Ik → Account ----
  const claim = cli('claim');
  check(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(claim), 'CLI: admin claim prints a one-time code', claim);
  await P.go('/ik/account');
  await P.until(`return !!document.getElementById('admClaim')`);
  await P.ev(`document.getElementById('admClaim').open=true`);
  await P.type('#admCode', claim.toLowerCase());
  await P.ev(`document.querySelector('#admClaimForm .pri').click()`);
  check(await P.until(`return document.getElementById('aAdmin')?.textContent.includes('Je bent beheerder')`), 'claim: Lotte is admin ("Je bent beheerder van deze server")');
  await P.go('/beheer');
  check(await P.until(`return document.getElementById('vAdmin').classList.contains('active')&&!!document.querySelector('#admWrap [data-tab=bands]')`), 'claim: /beheer appears for Lotte');
  check(await P.until(`return [...document.querySelectorAll('#secAlerts [data-kind], #secList [data-alert]')].length>0||(await (await fetch('/api/account/alerts')).json()).some(a=>a.kind==='admin_granted')`), 'claim: a notice for her devices');

  // ---- a second admin, from Beheerders ----
  await A.send('Page.bringToFront');
  await A.go('/beheer');
  await tab(A, 'mensen');
  await A.until(`return !!document.querySelector('#admAcctQ')`);
  await A.click('.admsubs [data-view=keten]');
  const keten = await A.until(`const el=[...document.querySelectorAll('#admChain [data-chain]')].find(x=>x.querySelector('summary b').textContent.startsWith('Bas #'));return el?.dataset.chain`);
  check(!!keten, 'Keten: band sign-ups appear in the tree');
  const branch = `#admChain [data-chain="${keten}"]`;
  await A.click(branch + ' summary');
  await A.click(branch + ' [data-switch]');
  check(await A.until(`return document.querySelector('${branch}[open] [data-switch]')?.textContent.includes('hervatten')`), 'Keten: pause only the selected account');
  await A.click(branch + ' [data-switch]');
  check(await A.until(`return document.querySelector('${branch}[open] [data-switch]')?.textContent.includes('pauzeren')`), 'Keten: resume invitations');
  for (const n of [1,3]) {
    await A.ev(`const form=document.querySelector('${branch} form');form.elements.quota.value=${n};form.requestSubmit()`);
    check(await A.until(`return document.querySelector('${branch}[open] [name=quota]')?.defaultValue==='${n}'`), 'Keten: update open invitation limit to '+n);
  }
  await A.click(branch + ' [data-freeze]');
  check(await A.until(`return document.querySelector('dialog.dlg[open] p')?.textContent.includes('Bas #')`), 'Keten: confirm the exact accounts before freezing');
  await A.click('dialog.dlg[open] button[type=button]');
  await A.click('.admsubs [data-view=accounts]');
  await A.until(`return !!document.querySelector('#admAcctQ')`);
  await A.type('#admAcctQ [name=q]', 'Bas');
  await A.ev(`document.querySelector('#admAcctQ button').click()`);
  const grant = await A.until(`const c=[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Bas'));return location.search.includes('q=Bas')&&document.querySelectorAll('#admAccts [data-acct]').length===1&&c&&c.querySelector('[data-grant]')&&c.textContent`);
  check(grant && grant.includes('Wolven'), 'Beheerders: search finds Bas with his band', grant);
  await A.ev(`[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Bas')).querySelector('[data-grant]').click()`);
  await A.ev(`[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Bas')).querySelector('[data-grant]').click()`);
  check(await B.until(`return (await (await fetch('/api/me')).json()).admin===true`), 'Beheerders: Bas is admin now');
  const alerts = (await call(B, 'GET', '/api/account/alerts')).j;
  check(alerts?.[0]?.kind === 'admin_granted', 'Beheerders: Bas gets a notice', alerts);
  // ---- E49: the second admin's card (Beheer → Inrichten → Server overdragen of stoppen) ----
  {
    const card = '#admCard';
    const fill = {
      host: 'VPS bij een hoster in Amsterdam', host_payer: 'Anna, maandelijks van de bandrekening', domain_payer: 'Bas, jaarlijks in maart',
      config: '/srv/akkoord/compose.yml en /srv/akkoord/.env', keys: 'In de gegevensmap; het herstelblad ligt thuis bij Anna', backups: 'Nog geen: zie de kaart Back-up',
    };
    await A.size(1440, 900);
    await A.go('/beheer?tab=inrichten&view=overdragen');
    check(await A.until(`const c=document.querySelector('${card}');return c?.dataset.state==='new'&&c.querySelector('[data-card-status]')?.textContent.includes('Nog nooit gecontroleerd')`, 15000),
      'card: never checked, and it says so', await A.ev(`return document.querySelector('${card}')?.textContent.slice(0,300)`));
    const facts = await A.ev(`return Object.fromEntries([...document.querySelectorAll('${card} [data-card-fact]')].map(f=>[f.dataset.cardFact,f.textContent.trim()]))`);
    check(facts.admins?.includes('Anna') && facts.admins.includes('Bas') && /niet ingesteld/i.test(facts.backup || '') && /nog nooit/i.test(facts.restore_test || '') && /uit/i.test(facts.listen || '') && !!facts.data_dir && !!facts.public_url,
      'card: the server\'s own facts (admins, no backup, never a Hersteltest, machine listener off, data folder, address)', facts);
    check(await A.ev(`const c=document.querySelector('[data-check=card]');return c?.dataset.ok==='false'&&!!c.querySelector('a[href*="#admCard"],[data-card-jump]')`), 'hand-over checks: the card is not checked yet, with a way to it');
    // A secret is refused with words, and nothing is kept.
    await A.type(`${card} [name=keys]`, 'wachtwoord: kerstboom2026');
    await A.click('#admCardSave');
    check(await A.until(`const e=document.querySelector('${card} [data-card-error]');return e&&!e.hidden&&e.textContent.includes('wachtwoord of sleutel')`, 5000), 'card: a password is refused, only where it is');
    check((await call(A, 'GET', '/api/admin/card')).j?.fields?.find(f => f.key === 'keys')?.value === '', 'card: the refused value was not kept');
    for (const [k, v] of Object.entries(fill)) await A.type(`${card} [name=${k}]`, v);
    await A.click('#admCardSave');
    check(await A.until(`return document.querySelector('${card} [data-card-meta=host]')?.textContent.includes('Anna')&&document.querySelector('#toast')?.textContent.includes('Kaart bewaard')`, 8000), 'card: saved, each value with who wrote it');
    await A.click('#admCardCheck');
    check(await A.until(`const c=document.querySelector('${card}'),s=c?.querySelector('[data-card-status]')?.textContent||'';return c.dataset.state==='checked'&&s.includes('Gecontroleerd')&&s.includes('Anna')&&!/\\d{4}-\\d{2}-\\d{2}/.test(s)`, 8000),
      'card: checked by Anna, the date in words', await A.ev(`return document.querySelector('${card} [data-card-status]')?.textContent`));
    // Bas, the second admin, on his phone: three taps from the header.
    await B.size(390, 844);
    await B.go('/');
    await B.until(`return document.getElementById('admBtn')&&!document.getElementById('admBtn').hidden`, 10000);
    await B.click('#admBtn');
    await B.until(`return !!document.querySelector('select[aria-label=Beheeronderdeel]')`, 10000);
    await B.ev(`const s=document.querySelector('select[aria-label=Beheeronderdeel]');s.value='inrichten';s.dispatchEvent(new Event('change',{bubbles:true}))`);
    await B.until(`return !!document.querySelector('.admsubs [data-view=overdragen]')`, 10000);
    await B.click('.admsubs [data-view=overdragen]');
    check(await B.until(`const c=document.querySelector('${card}');return c?.dataset.state==='checked'&&c.querySelector('[name=host]')?.value===${JSON.stringify(fill.host)}&&c.querySelector('[data-card-status]').textContent.includes('Anna')`, 10000),
      'Bas at 390: the card Anna checked, in three taps');
    check(await B.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('${card} input,${card} textarea,${card} button')].every(e=>!e.offsetWidth||e.getBoundingClientRect().right<=innerWidth+1)`), 'card fits 390');
    if (process.env.E2E_SHOTS) { await B.ev(`document.querySelector('${card}').scrollIntoView()`); await B.shot(process.env.E2E_SHOTS + '/admin-card-390.png') }
    // The export: readable, every fact and field, no secret.
    await B.ev(`window.__blob=null;const o=URL.createObjectURL;URL.createObjectURL=b=>{window.__blob=b;return o.call(URL,b)}`);
    await B.click('#admCardExport');
    const text = await B.until(`return window.__blob&&await window.__blob.text()`, 8000);
    check(typeof text === 'string' && text.startsWith('Beheerderskaart') && Object.values(fill).every(v => text.includes(v)) && text.includes('Gecontroleerd') && text.includes('Anna') && text.includes('Bas') && !text.includes('kerstboom') && !/\d{4}-\d{2}-\d{2}/.test(text),
      'Kaart downloaden: the card as text, without a secret or ISO date', String(text).slice(0, 500));
    // Nobody looked for half a year: the values stay, but no longer as facts.
    sql(`UPDATE admin_card_checks SET checked_at = checked_at - 181*86400`);
    await B.go('/beheer?tab=inrichten&view=overdragen');
    check(await B.until(`const c=document.querySelector('${card}');return c?.dataset.state==='stale'&&c.querySelector('[data-card-status]').textContent.includes('Niet gecontroleerd sinds')&&document.querySelector('[data-check=card]')?.dataset.ok==='false'`, 10000),
      'after 181 days: not checked since, and the hand-over check says so', await B.ev(`return document.querySelector('${card} [data-card-status]')?.textContent`));
    await B.click('#admCardCheck');
    check(await B.until(`const c=document.querySelector('${card}');return c?.dataset.state==='checked'&&c.querySelector('[data-card-status]').textContent.includes('Bas')`, 8000), 'Bas checks it again');
    if (process.env.E2E_SHOTS) { await A.go('/beheer?tab=inrichten&view=overdragen'); await A.until(`return !!document.querySelector('${card}')`, 10000); await A.shot(process.env.E2E_SHOTS + '/admin-card-1440.png') }
  }
  const log = (await call(A, 'GET', '/api/admin/log')).j ?? [];
  check(log.some(e => e.action === 'admin_grant' && e.actor === 'CLI') && log.some(e => e.action === 'admin_grant' && e.actor === 'Anna') && log.some(e => e.action === 'request_approve'), 'audit log: CLI grant, Anna\'s grant, the approval', log.slice(0, 6));

  // ---- K54: the last resort, a return code from the admin (Beheer → Mensen → Terugzetcode…) ----
  {
    // Ruud joins Wolven and sets a password. Later his phone is in someone else's hands.
    const R = await page();
    const inv = (await call(A, 'POST', '/api/invites', {})).j;
    await R.go(inv.path);
    await R.until(`return !!document.querySelector('#inbA .pri')`, 15000);
    await R.type('#inbName', 'Ruud'); await R.age16(); await R.click('#inbA .pri');
    for (let i = 0; i < 40 && (await call(R, 'GET', '/api/me')).status !== 200; i++) {
      const rq = (await call(A, 'GET', '/api/requests')).j;
      const x = Array.isArray(rq) && rq.find(r => r.name === 'Ruud');
      if (x) await call(A, 'POST', `/api/requests/${x.id}`, { approve: true });
      await sleep(400);
    }
    await R.until(`return document.body.dataset.ready==='1'`, 15000);
    await R.ev(`document.getElementById('secondWay')?.close()`);
    check((await call(R, 'PUT', '/api/account/password', { username: 'ruud', password: 'ruud zijn wachtwoord' })).status === 200, 'setup: Ruud has a password');
    const ruud = (await call(R, 'GET', '/api/me')).j.account;
    // The admin makes the code: a note first, then the code once.
    await A.send('Page.bringToFront');
    await A.size(1440, 920);
    await A.go('/beheer?tab=mensen&q=Ruud');
    check(await A.until(`return !!document.querySelector('#admAccts [data-acct="${ruud}"] [data-recover]')`), 'Beheer → Mensen: "Terugzetcode…" on Ruud\'s card');
    await A.click(`#admAccts [data-acct="${ruud}"] [data-recover]`);
    check(await A.until(`return document.getElementById('admRecoverDlg')?.open&&document.getElementById('admRecoverGo').disabled`), 'Terugzetcode: the code waits for the note (how the admin checked it is Ruud)');
    await A.type('#admRecoverNote', 'Belde zelf, herkend aan de stem en de setlijst van zaterdag');
    await A.click('#admRecoverGo');
    const code = await A.until(`return document.getElementById('admRecoverCode')?.textContent.trim()`);
    check(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code ?? ''), 'Terugzetcode: shown once, 12 symbols', code);
    check(await A.ev(`return document.getElementById('admRecoverDlg').textContent.includes('maar één keer')`), 'Terugzetcode: "Je ziet hem maar één keer"');
    await A.ev(`document.querySelector('#admRecoverDlg [type=button]').click()`);
    check(await A.until(`return document.querySelector('#admRecoveries [data-state=code]')?.textContent.includes('Ruud')`), 'Beheer: the open code is listed (Terugzetcodes)');
    // On a new phone Ruud types it in Inloggen.
    const N = await page();
    await N.size(390, 844);
    await N.go('/liedjes');
    await N.until(`return !!document.getElementById('loginCode')`);
    await N.type('#loginCode', code.toLowerCase());
    await N.ev(`document.getElementById('loginForm').requestSubmit()`);
    check(await N.until(`return document.querySelector('#reclaimWait[data-kind=account]')?.textContent.includes('72 uur')`), 'new phone: the admin code starts the 72-hour wait for the whole account');
    check(await N.until(`const d=document.querySelector('#reclaimDue');return d?.querySelectorAll('svg.waitBars rect').length===3 &&
      d.querySelector('.st-now') && d.querySelector('time')?.textContent.includes(':') && d.textContent.includes('Nog 3 dagen') &&
      d.scrollWidth<=d.clientWidth+1`), 'return code: three days, a playhead and the exact local due time fit the dialog');
    check(await N.ev(`const t=document.getElementById('reclaimWait').textContent;return t.includes('al je bands')&&t.includes('passkey, wachtwoord of herstelcode')&&document.documentElement.scrollWidth<=innerWidth+1`), 'new phone: what comes back and who can stop it, at 390');
    // The old phone: the notice, and a stop that needs the password (a thief with the unlocked phone cannot).
    await R.send('Page.bringToFront');
    await R.go('/liedjes');
    check(await R.until(`return !!document.querySelector('#secAlerts [data-kind=recover_target] [data-stop-recovery]')`, 9000), 'old phone: the notice with "Dit ben ik niet, stoppen"',
      await R.ev(`return document.getElementById('secAlerts')?.textContent.slice(0,300)`));
    check((await call(R, 'PUT', '/api/account/password', { username: 'ruud', password: 'een dief zijn wachtwoord' })).status === 409, 'thief: no new credential while it runs');
    await R.click('#secAlerts [data-kind=recover_target] [data-stop-recovery]');
    check(await R.until(`return document.getElementById('reauthDlg')?.open`), 'stop: the unlocked phone alone is not enough, it asks for the password');
    await R.click('#reauthDlg [data-r=no]');
    check(sql(`SELECT state FROM account_recoveries ORDER BY id DESC LIMIT 1`) === 'waiting', 'thief: cancelling the check leaves it running');
    await R.click('#secAlerts [data-kind=recover_target] [data-stop-recovery]');
    await R.until(`return document.getElementById('reauthDlg')?.open`);
    await R.type('#reauthDlg [name=pw]', 'ruud zijn wachtwoord');
    await R.click('#reauthDlg .pri');
    check(await R.until(`return document.querySelector('.toast,#toast')?.textContent.includes('Gestopt')`, 9000) && sql(`SELECT state || '/' || ended_how FROM account_recoveries ORDER BY id DESC LIMIT 1`) === 'cancelled/old_account', 'stop: with the password it stops, recorded as the account\'s');
    await N.send('Page.bringToFront'); await N.pull();
    check(await N.until(`return document.getElementById('loginMsg')?.textContent.includes('gestopt')`, 9000), 'new phone: told it was stopped, no access');
    // Second time, from the command line; nobody stops it, and after the wait the new phone has the account.
    const out = cli('recover', '-account', String(ruud), '-note', 'Tweede keer, nu echt kwijt');
    const code2 = out.match(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/)?.[0];
    check(!!code2, 'akkoord admin recover: prints a code', out);
    const N2 = await page();
    await N2.go('/liedjes');
    await N2.until(`return !!document.getElementById('loginCode')`);
    await N2.type('#loginCode', code2);
    await N2.ev(`document.getElementById('loginForm').requestSubmit()`);
    await N2.until(`return !!document.querySelector('#reclaimWait[data-kind=account]')`);
    sql(`UPDATE account_recoveries SET due_at = unixepoch() - 1 WHERE state = 'waiting'`); // the clock skip
    await N2.pull();
    const me = await N2.until(`if(document.body?.dataset.ready!=='1'||document.getElementById('reclaimWait'))return null;const r=await fetch('/api/me');return r.ok?await r.json():null`, 15000);
    check(me?.account === ruud && me.bands.length === 1, 'after the wait: the new phone is in Ruud\'s account, with his band', me);
    check((await call(R, 'GET', '/api/me')).status === 401, 'after the wait: the old phone is signed out');
    check(sql(`SELECT count(*) FROM accounts WHERE id = ${ruud} AND password_hash IS NULL`) === '1', 'after the wait: the old password is wiped');
    check(cli('recover').includes('done'), 'akkoord admin recover: the list shows it done');
    const log = (await call(A, 'GET', '/api/admin/log')).j ?? [];
    const acts = log.map(e => e.action);
    check(['account_recover', 'account_recover_redeemed', 'account_recover_cancelled', 'account_recovered'].every(a => acts.includes(a)), 'audit log: made, redeemed, stopped, restored', acts.slice(0, 12));
    check(!JSON.stringify(log).includes('setlijst van zaterdag') || log.some(e => e.action === 'account_recover'), 'audit log: the note is with the admin\'s entry only');
    await R.closeTab(); await N.closeTab(); await N2.closeTab();
  }

  // ---- a band badge: Officieel in the directory and on the band page ----
  await call(P, 'PUT', '/api/directory/profile', { listed: true, city: 'Utrecht', style: 'funk' });
  await A.go('/beheer');
  await tab(A, 'bands');
  await A.until(`return [...document.querySelectorAll('#admBands [data-band]')].some(c=>c.textContent.includes('De Nieuwe'))`);
  await A.ev(`[...document.querySelectorAll('#admBands [data-band]')].find(c=>c.textContent.includes('De Nieuwe')).click()`);
  await A.until(`return !!document.querySelector('#admBand [data-badges]')`);
  for (const [w,h] of [[390,844],[1440,900]]) {
    await A.size(w,h);
    await A.send('Page.bringToFront');
    await A.ev(`document.querySelector('#admBand [data-badges]').focus()`);
    await A.click('#admBand [data-badges]');
    check(await A.until(`return !!document.querySelector('#admBadgeDlg[open][data-overlay=ask] .ovClose')?.offsetWidth`),w+' badge question has a visible close button');
    for(const type of ['keyDown','keyUp'])await A.send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    check(await A.until(`return !document.querySelector('#admBadgeDlg[open]')&&document.activeElement.matches('#admBand [data-badges]')`),w+' Escape returns to the badge opener');
  }
  await A.click('#admBand [data-badges]');
  await A.until(`return !!document.querySelector('#admBadgeDlg [value=officieel]')`);
  await A.ev(`document.querySelector('#admBadgeDlg [value=officieel]').checked=true;document.querySelector('#admBadgeDlg .pri').click()`);
  check(await A.until(`const c=document.querySelector('#admBand');return c&&!!c.querySelector('[data-badge=officieel]')`), 'badge: De Nieuwe shows Officieel in Beheer → Bands');
  const nieuweId = (await call(A, 'GET', '/api/admin/bands')).j.find(b => b.name === 'De Nieuwe').id;
  await B.send('Page.bringToFront');
  await B.go('/scene/bands');
  check(await B.until(`const li=[...document.querySelectorAll('#tDir li')].find(l=>l.textContent.includes('De Nieuwe'));return li&&li.querySelector('[data-badge=officieel]')?.textContent.includes('Officieel')`), 'badge: Officieel in the directory');
  await B.go('/scene/bands/' + nieuweId);
  check(await B.until(`return document.querySelector('#tCardBadges [data-badge=officieel]')?.textContent.includes('Officieel')`), 'badge: Officieel on the band page');
  check((await call(B, 'GET', '/api/directory')).j.find(p => p.name === 'De Nieuwe')?.badges?.[0]?.key === 'officieel', 'badge: in the directory JSON');

  // ---- band state: read-only (plan expired) refuses edits, keeps reads and export ----
  const song = (await call(B, 'POST', '/api/songs', { body: 'Title: Zon\n\n[Couplet]\nC\nla la' })).j;
  const feed = (await call(B, 'POST', '/api/planner/feed')).j;
  await A.send('Page.bringToFront');
  await A.go('/beheer');
  await tab(A, 'bands');
  await A.until(`return [...document.querySelectorAll('#admBands [data-band]')].some(c=>c.textContent.includes('Wolven'))`);
  await A.ev(`[...document.querySelectorAll('#admBands [data-band]')].find(c=>c.textContent.includes('Wolven')).click()`);
  await A.until(`return !!document.querySelector('#admBand [data-statebtn]')`);
  await A.click('#admBand [data-statebtn]');
  await A.until(`return !!document.querySelector('#admStateDlg [name=state][value=readonly]')`);
  await A.ev(`const d=document.getElementById('admStateDlg');d.querySelector('[name=state][value=readonly]').checked=true;d.querySelector('[name=reason]').value='plan';d.querySelector('[name=note]').value='Verlengen kan bij Anna';d.querySelector('.pri').click()`);
  check(await A.until(`const c=document.querySelector('#admBand');return c&&c.querySelector('[data-state=readonly]')?.textContent.includes('plan verlopen')`), 'band state: Wolven set read-only (plan verlopen) in Beheer → Bands');
  await B.send('Page.bringToFront');
  await B.go('/liedjes');
  const bar = await B.until(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden&&b.dataset.state==='readonly'&&b.textContent`);
  check(bar && bar.includes('plan van deze band is verlopen') && bar.includes('Verlengen kan bij Anna'), 'read-only: the band sees a bar with the reason and note', bar);
  const save = await call(B, 'PUT', `/api/songs/${song.id}`, { body: 'Title: Zon\n\n[Couplet]\nG\nla la', base: song.rev });
  check(save.status === 403 && save.j?.readonly && save.j?.reason === 'plan', 'read-only: a song save is refused (403, reason plan)', save);
  const up = await call(B, 'POST', '/api/recordings', { name: 'Repetitie', day: '2026-12-12', part: 'avond', size: 1000, type: 'audio/mpeg' });
  check(up.status === 403 && up.j?.readonly, 'read-only: an upload is refused', up);
  // Leden offers no Uitnodigen on a read-only band (S38, S47); the server refuses an invite anyway.
  await B.go('/band/leden');
  await B.until(`return !!document.querySelector('#vBand.active #bMembers, #vBand.active .bmembers, #vBand.active [data-b]')`); await sleep(600);
  const invBtn = await B.ev(`const b=document.querySelector('#vBand.active [data-b=inv]');return !b?'none':b.offsetParent===null?'hidden':'shown'`);
  const inv = await call(B, 'POST', '/api/invites', { tier: 'lid' });
  check(invBtn !== 'shown' && inv.status === 403 && inv.j?.readonly, 'read-only: Leden offers no invite and the server refuses one', { invBtn, inv });
  check((await call(B, 'GET', `/api/songs/${song.id}`)).status === 200 && (await call(B, 'GET', `/api/songs/${song.id}/revisions`)).status === 200, 'read-only: songs still read');
  check(await status(B, feed.path) === 200, 'read-only: the calendar export still works');
  await call(A, 'PUT', `/api/admin/bands/1`, { status: { state: 'active' } });
  await B.go('/liedjes');
  check(await B.until(`return document.getElementById('bandPausedBar')?.hidden!==false`) && (await call(B, 'PUT', `/api/songs/${song.id}`, { body: 'Title: Zon\n\n[Couplet]\nG\nla la', base: song.rev })).status === 200, 'active again: the bar is gone, the song saves');

  // ---- phone ----
  await A.size(390, 844);
  await A.go('/beheer');
  await tab(A,'toelaten');
  const phone = await A.until(`const t=[...document.querySelectorAll('#admWrap [data-tab]')];return t.length>=8&&{fit:t.every(x=>x.getBoundingClientRect().right<=innerWidth+1),wide:document.scrollingElement.scrollWidth<=innerWidth+1&&document.getElementById('vAdmin').scrollWidth<=innerWidth+1,cards:document.querySelectorAll('#admPauses .admcard').length===4&&[...document.querySelectorAll('#admPauses .admcard')].every(c=>c.getBoundingClientRect().right<=innerWidth+1)}`);
  check(phone && phone.fit && phone.wide && phone.cards, 'phone: /beheer tabs and pause cards fit', phone);
  await tab(A, 'bands');
  const pb = await A.until(`const c=[...document.querySelectorAll('#admBands [data-band]')];return c.length&&{fit:c.every(x=>x.getBoundingClientRect().right<=innerWidth+1),wide:document.getElementById('vAdmin').scrollWidth<=innerWidth+1}`);
  check(pb && pb.fit && pb.wide, 'phone: Beheer → Bands fits', pb);
  // On a phone the tabs are a select (Onderdeel): choosing Pleinen opens it.
  await A.ev(`const s=document.querySelector('.admSelect select'); s.value='moderatie'; s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await A.click('[data-view=pleinen]');
  check(await A.until(`return !!document.querySelector('#admPKind') && getComputedStyle(document.querySelector('.admtabs')).display==='none'`),'phone: the Onderdeel select replaces the tabs and opens Pleinen');
  await A.ev(`document.getElementById('admCreatePlein').open=true; const k=document.querySelector('#admPKind'); k.value='genre'; k.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`const fields=[...document.querySelectorAll('#admPlein label.field :is(select,input)')].map(x=>x.getBoundingClientRect());
    return fields.length===4&&fields.every(r=>r.width>0&&Math.abs(r.left-fields[0].left)<1&&Math.abs(r.width-fields[0].width)<1)`),'phone: the forum fields align with all the other fields');
  const Q = await page();
  await Q.size(390, 844);
  await Q.go('/aanvragen');
  const pf = await Q.until(`const f=document.getElementById('aqForm');return f&&{fit:[...f.querySelectorAll('input:not([name=website]),textarea,button')].every(x=>x.getBoundingClientRect().right<=innerWidth+1),wide:document.scrollingElement.scrollWidth<=innerWidth+1&&document.getElementById('vAanvraag').scrollWidth<=innerWidth+1}`);
  check(pf && pf.fit && pf.wide, 'phone: the Band aanvragen form fits', pf);
  // Scale fixture deliberately excludes accounts, song data and storage.
  execFileSync('sqlite3',['-cmd','.timeout 5000',DB,`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<120)
    INSERT INTO workspaces(name,slug,plan,allowed) SELECT printf('Tourband %03d',i),printf('tourband-%03d',i),'proef',i%2 FROM seq`]);
  await A.go('/beheer?tab=toelaten&view=toegangslijst&category=allowed&q=Tourband');
  check(await A.until(`return document.querySelectorAll('#admAllowed [data-allow-band]:checked').length===50 &&
    document.querySelector('#admFind [name=q]')?.value==='' && document.querySelector('#admCheckFind [name=q]')?.value==='' &&
    document.querySelector('#admAllowedFind [name=q]')?.value==='Tourband'`),'the allowlist filter leaves both queues alone');
  await A.click('#admAllowed [rel=next]');
  check(await A.until(`return document.querySelectorAll('#admAllowed [data-allow-band]:checked').length===10&&
    location.search.includes('view=toegangslijst')&&document.activeElement?.id==='admAllowed'`),'the second page stays on the filtered allowlist');
  await A.go('/beheer?tab=bands&plan=proef&q=Tourband');
  check(await A.until(`return document.querySelectorAll('#admBands [data-band]').length===50 && document.querySelector('.admpager')?.textContent.includes('1 van 3')`),'120 bands use 50-row server pages');
  await A.click('.admpager [rel=next]');
  check(await A.until(`return location.search.includes('page=2') && document.querySelector('#admBands')?.textContent.includes('Tourband 051')`),'page two retains plan and search');
  await A.click('.admpager [rel=next]');
  check(await A.until(`return document.querySelectorAll('#admBands [data-band]').length===20`),'last 20 bands only');
  await A.ev('history.back()');
  check(await A.until(`return location.search.includes('page=2') && document.querySelector('#admBands')?.textContent.includes('Tourband 051')`),'browser back restores page and filters');
  await A.click('#admBands [data-band]');
  check(await A.until(`return document.getElementById('admBand')?.textContent.includes('Tourband 051') && (document.querySelector('#admStorage [data-band-storage]')?.textContent||'').startsWith('Opslag van deze band')&&!document.querySelector('#admStorage :disabled')`),'band page brings plan, storage (a line, nothing disabled) and members together');
  const current=await A.ev(`return +admBand.dataset.band`);
  await A.type('#admExceptions [name=parts]','request');
  await A.type('#admExceptions [name=video]','off');
  await A.click('#admExceptions .pri');
  check(await A.until(`return (await (await fetch('/api/admin/bands/${current}')).json()).band.overrides.parts==='request' &&
    document.querySelector('#admExceptions [name=video]')?.selectedOptions[0].defaultSelected && document.querySelector('#admExceptions [name=video]').value==='off'`),'individual exceptions persist');
  await A.click('#admExceptions [data-inherit]');
  await A.click('#admExceptions .pri');
  check(await A.until(`const b=(await (await fetch('/api/admin/bands/${current}')).json()).band; return !b.overrides?.parts && b.effective.parts==='auto'`),'reset inherits the plan');
  await A.go('/beheer?tab=bands&band=1');
  check(await A.until(`return document.querySelectorAll('#admExceptions [name=parts]').length===1 && !document.querySelector('#admPartPolicy') &&
    !!document.querySelector('#admExceptions a[href*="admPartPolicy"]')&&document.querySelector('#admBandParts')?.textContent.includes('uit op de server')`),'one Sporen selector on the band page');
  await A.click('#admExceptions a[href*="admPartPolicy"]');
  check(await A.until(`return document.querySelector('#admPartPolicy [name=scope]')?.value==='1' &&
    document.querySelector('[data-parts-queue]')?.textContent.includes('uit op de server')`),'server rule opens on the selected band and explains disabled processing');
  await A.go('/beheer?tab=bands&band=1');
  await A.until(`return !!document.querySelector('.admmembers a')`);
  await A.ev(`[...document.querySelectorAll('.admmembers a')].find(a=>a.textContent==='Anna').click()`);
  check(await A.until(`const rows=document.querySelectorAll('#admAccts [data-acct]');return rows.length===1 && rows[0].dataset.acct==='${id}' &&
    location.search.includes('account=${id}') && !location.search.includes('q=')`),'a member link selects only the matching account');
  await A.go('/beheer?tab=logboek');
  await A.until(`return !!document.querySelector('#admLog')`);
  await A.type('#admFind [name=bandName]','Wolven');
  await A.type('#admFind [name=accountName]','Anna');
  await A.click('#admFind button');
  check(await A.until(`return location.search.includes('bandName=Wolven') && location.search.includes('accountName=Anna') &&
    document.querySelector('#admLog')?.textContent.includes('Wolven') && !document.querySelector('#admLog').textContent.includes('CLI')`),'filter log entries by band and account names');
  execFileSync('sqlite3',['-cmd','.timeout 5000',DB,"INSERT INTO mod_log(at,actor_name,action,target) VALUES(unixepoch(),'Anna','lift_probation','Bas')"]);
  await A.go('/beheer?tab=moderatie&view=geschiedenis&category=accounts');
  check(await A.until(`return document.querySelector('#admModLog .admpill')?.textContent==='Accounts' &&
    document.querySelector('#admModLog').textContent.includes('proeftijd opgeheven')`),'probation changes appear under Accounts');
  await A.go('/beheer?tab=logboek&category=cli');
  check(await A.until(`return document.getElementById('admLog')?.textContent.includes('CLI')`),'CLI category in audit log');
  await A.size(1440,900);
  const adminWidth=await A.until(`const w=admWrap.offsetWidth;
    return innerWidth===1440 && w>=Math.min(vAdmin.clientWidth,1376)-1 && w`);
  // Simulate infrastructure outages without creating disk pressure or failing a real backup.
  const {identifier}=await A.send('Page.addScriptToEvaluateOnNewDocument',{source:`
    const original=window.fetch;
    window.fetch=async(...args)=>{
      const r=await original(...args);
      if(!r.ok||!r.url)return r;
      const path=new URL(r.url).pathname;
      if(path.endsWith('/admin/about')){
        const j=await r.clone().json();
        return Response.json({...j,about:{...j.about,operator_name:'Anna',operator_contact:'Anna'}});
      }
      if(path.endsWith('/admin/health'))return Response.json({...await r.clone().json(),backup:{configured:true,recovery:true,at:Date.now()/1000,stale_after:129600}});
      if(!path.endsWith('/admin'))return r;
      const j=await r.clone().json();
      return Response.json({...j,open_requests:2,open_reports:3,open_problems:4,held_invites:5,advanced:{machines:true,video:false},
        attention:{failed_jobs:6,offline_machines:[{id:'m1',name:'NAS van Yusuf',since:1},{id:'m2',name:'Gpu-doos'}],stale_backup:true,no_backup:false,disks:['db','recordings','media']}});
    }`});
  await A.go('/beheer');
  const expected=['view=aanvragen','view=uitnodigingen','view=meldingen','view=problemen','jobs=failed','focus=admMachSummary','focus=admBackup','focus=admDisk-db','focus=admDisk-recordings','focus=admDisk-media'];
  check(await A.until(`const links=[...document.querySelectorAll('.admattention a')];return ${JSON.stringify(expected)}.every(s=>links.some(a=>a.href.includes(s)))`),'every attention link targets its specific queue, the machines summary, a disk or the backup');
  check(await A.ev(`const t=[...document.querySelectorAll('.admattention [data-attn=machine]')].map(a=>a.textContent.trim());return t.length===2&&t[0].includes('NAS van Yusuf is offline')&&t[1].includes('Gpu-doos is offline')`),'each offline machine is one attention point with its name');
  check(await A.until(`const l=document.querySelector('#admSummary [data-machines-line]');return l?.textContent.includes('Alles draait op deze server.')&&l.querySelector('a[href*="tab=machines"][href*="admMachSummary"]')`),
    'Overzicht: the machines summary line, linking to Machines', await A.ev(`return document.querySelector('#admSummary')?.textContent`));
  {
    // The running version's note: a link from Overzicht only when it is marked Actie nodig or Beveiliging.
    const h = await A.ev(`return (await fetch('/api/admin/health')).json()`);
    const marked = !!(h.notes?.own && (h.notes.own.action || h.notes.own.security));
    check(await A.ev(`const l=document.querySelector('#admSummary [data-version-marked] a');return ${marked}?!!l&&l.href.includes('admVersionNote'):!l`) && Array.isArray(h.notes?.earlier),
      'Overzicht: the version line links to a marked note, and only then', {marked, own:h.notes?.own});
  }
  check(await A.until(`const on=(j,label)=>document.querySelector('#admSetup [data-journey='+j+'] [data-item="'+label+'"]')?.dataset.on==='true';
    return on('basis','Back-up') && on('basis','Naam en contact') && document.querySelector('#admSetup [data-journey=publiek]').dataset.state==='aan'`),'healthy backup and contact read on in Basis');
  check(await A.ev(`return !!document.querySelector('#admTab-machines') && !!document.querySelector('#admSetup [data-journey=partijen]')`),'with machines in use, the Machines tab and the Sporen card are back');
  check(await A.ev(`return !!document.getElementById('admSetup') && !!document.querySelector('.admattention a')`),'setup journeys and warnings show together');
  check(!!adminWidth && await A.until(`return admWrap.offsetWidth===${adminWidth} && ${adminWidth}>=Math.min(vAdmin.clientWidth,1376)-1`),
    'dashboard and log share the desktop width', [adminWidth,await A.ev('return [admWrap.offsetWidth,vAdmin.clientWidth,innerWidth]')]);
  // Mislukte verwerking opens Bewaken → Verwerking on Mislukt.
  await A.click('.admattention [href*="jobs=failed"]');
  check(await A.until(`const l=document.getElementById('admJobs');return location.search.includes('tab=bewaken')&&document.activeElement?.id==='admRuns'&&l?.dataset.view==='failed'&&l.querySelector('[data-view=failed]')?.getAttribute('aria-pressed')==='true'`, 10000),
    'Mislukte verwerking lands on Bewaken → Verwerking, view Mislukt', await A.ev(`return location.search+' '+document.activeElement?.id+' '+document.getElementById('admJobs')?.dataset.view`));
  check(await A.ev(`return [...document.querySelectorAll('#admTabs [role=tab],#admTabs a,#admJobs h2,#admJobs h3')].some(e=>e.textContent.includes('Verwerking'))||document.getElementById('vAdmin').textContent.includes('Verwerking')`), 'M54: Bewaken names machine work Verwerking');
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(400);
    await A.ev(`document.getElementById('admJobs')?.scrollIntoView({block:'start'})`); await sleep(150);
    await A.shot(`${SHOTS}/m54-verwerking-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  if (SHOTS) { await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(1440, 900); await sleep(300) }
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('.admattention [href*="admBackup"]')`);
  await A.click('.admattention [href*="admBackup"]');
  check(await A.until(`return document.activeElement?.id==='admBackup'`),'attention link focuses the backup rather than opening a generic server page');
  check(await A.until(`const s=document.querySelector('#admBackup .admstrip');return s?.dataset.state==='ok'&&s.textContent.includes('In orde')&&s.textContent.includes('geleden')`),'Server: the backup is a status strip, a state word and the last run', await A.ev(`return document.querySelector('#admBackup')?.textContent`));
  check(await A.ev(`const m=[...document.querySelectorAll('#admDisks .admmeter')];return m.map(x=>x.id).join()==='admDisk-db,admDisk-recordings,admDisk-media'&&m.every(x=>/\\d/.test(x.querySelector('.admmeternum').textContent)&&(x.querySelector('[role=meter]')?.getAttribute('aria-valuenow')!=null||x.textContent.includes('onbekend')))`),'Server: disk use as three labelled meters with numbers', await A.ev(`return document.querySelector('#admDisks')?.textContent.replace(/\\s+/g,' ')`));
  check(await A.ev(`return /^Leerlingopnames · \\d+ · \\d/.test(document.getElementById('admPupilTakes')?.textContent.trim()||'')&&!document.getElementById('admPupilTakes').querySelector('a,audio')`),'Server: pupil takes as a count and bytes only (S98), nothing to open', await A.ev(`return document.getElementById('admPupilTakes')?.textContent`));
  await A.send('Page.removeScriptToEvaluateOnNewDocument',{identifier});
  await A.size(390,844);
  await A.go('/beheer?tab=beheerders');
  check(await A.until(`return !!document.querySelector('#admAcctQ')`),'legacy accounts link still opens');
  // Every Beheer screen must fit 1440, 1024 and 390 in every run, not only
  // when screenshots are taken, so a layout overflow cannot hide.
  {
    if (process.env.E2E_SHOTS) mkdirSync(process.env.E2E_SHOTS,{recursive:true});
    // The test administrator has received the grant notices exercised
    // above. Acknowledge them through the UI before capturing the pages.
    await A.ev(`for(let i=0;i<10;i++){
      const b=document.querySelector('#secAlerts [data-all]')||document.querySelector('#secAlerts [data-seen]:not([data-go]):not([data-second-way])');
      if(!b)break;
      b.click();
    }`);
    check(await A.until(`return !document.querySelector('#secAlerts [data-alert]')`),'grant notices clear before reviewing the dashboard');
    for(const [name,query,selector] of [
      ['overzicht','overzicht','#admBroadcast a'],['toelaten','toelaten','#admAllowedFind'],['bands','bands&plan=proef','#admBands a'],
      ['band','bands&band=1','#admBandLog ul'],['plannen','plannen','#admBasis'],
      ['mensen','mensen','#admAcctQ'],['aanvragen','toelaten&view=aanvragen&category=all','#admReqs'],
      ['uitnodigingen','toelaten&view=uitnodigingen','#admHeld'],['moderatie','moderatie','#admReports'],
      ['problemen','bewaken&view=problemen','#admProbs'],['pleinen','moderatie&view=pleinen','#admPlein'],
      ['geschiedenis','moderatie&view=geschiedenis','#admModLog'],['machines','machines','#admMachineCards [data-machine=app]'],['bewaken','bewaken','#admHealth'],['taken','bewaken&view=taken','#admJobs [data-refresh]'],
      ['liedjes','inrichten','#admDiscovery form'],['spotify','inrichten&view=spotify','#admSpotify [data-spa-toggle]'],
      ['partijen','inrichten&view=partijen','#admPartPolicy form'],['meldingen','inrichten&view=meldingen','#admPushBox'],
      ['mail','inrichten&view=email','#admMailBox form'],['agenda','publiek&view=agenda','#admAgendaBox'],['luisteren','publiek&view=luisteren','#admDiscoverBox'],['covers','publiek&view=covers','#admCoversBox'],
      ['publiek','publiek','#admAbout'],['beleid','publiek&view=beleid','[data-policy=privacy]'],
      ['logboek','logboek','#admLog']]) {
      await A.go('/beheer?tab='+query);
      check(await A.until(`return !!document.querySelector('${selector}')`),'screen ready '+name);
      for(const width of [1440,1024,390]) {
        await A.size(width,width===390?844:920);
        await sleep(110);
        const over=await A.ev(`const bad=[...document.querySelectorAll('#admWrap form,#admWrap button')].filter(f=>f.offsetWidth&&f.scrollWidth>f.clientWidth+1).map(f=>(f.id||f.className||f.tagName)+' '+f.scrollWidth+'>'+f.clientWidth+' '+f.textContent.trim().slice(0,40));if(vAdmin.scrollWidth>vAdmin.clientWidth+1)bad.unshift('vAdmin '+vAdmin.scrollWidth+'>'+vAdmin.clientWidth);return bad`);
        check(!over.length,'Beheer '+name+' fits '+width,over);
        if(name==='band')check(await A.ev(`return document.querySelector('#admBand [data-statebtn]').offsetTop===document.querySelector('#admBand [data-badges]').offsetTop`),'band actions stay together at '+width);
        if (process.env.E2E_SHOTS) await A.shot(process.env.E2E_SHOTS+'/beheer-'+name+'-'+width+'.png');
        if (process.env.E2E_SHOTS && name==='overzicht' && width!==1024) {
          await A.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});
          await sleep(200);
          await A.shot(process.env.E2E_SHOTS+'/beheer-'+name+'-'+width+'-dark.png');
          await A.send('Emulation.setEmulatedMedia',{features:[]});
        }
      }
    }
  }
  finish();
} catch (e) { finish(e) }
