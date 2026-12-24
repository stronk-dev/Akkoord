// Browser test of a member's own Spotify link (DESIGN §7.0c) against the
// in-process stand-in (-fake-spotify): Spotify's consent page, token endpoint
// and Web API, all on this machine. The admin sets the app's keys and
// switches Koppelen per lid on in Beheer → Server → Liedjes; Anna links in
// Ik → Instellingen → Diensten (fresh session, PKCE, back with a toast),
// saves a setlist with two linked songs and one without as a private
// playlist (the sheet lists the missing one; Openen in Spotify points at the
// stand-in's playlist id), updates the same playlist, and unlinks with a
// confirm. Once at 1440 px, once at 390 px.
// Then whole songs (U68, DESIGN §7.0c): linked again, the 30 s preview in
// Meespelen offers Zet Hele nummers aan; the consent line, Spotify's consent
// for the play scopes and back on the song. The Web Playback SDK (a stand-in
// for sdk.scdn.co that follows the fake's player) plays the whole track in
// this browser; Op mijn Spotify-app without an open Spotify says so with
// Spotify openen, then plays on the woken device; Apparaat kiezen lists the
// open Spotify apps live and plays on, or moves playback to, the one picked
// (also by itself when nothing is active); no Premium falls back to the
// embed with one line why. Beheer then names whom Spotify refused and when
// the owner's Premium lapsed; Business (E39) lifts the seat cap, hides Plek
// vragen and rewrites the texts, and says so when Spotify disagrees.
// Spotify's attribution (O28, Developer Policy II.4.1, II.5): the saved
// playlist, a Spotify search in Bronnen and the dock while whole songs play
// carry the official logo (self-hosted) and Openen in Spotify; while a track
// plays the dock also names it as Spotify does. No new host is asked.
// usage: node test/e2e/spotify.mjs <baseURL> <setup invite> <akkoord binary> <db> <direct invite>   (see runner.mjs)
import { sources } from './song-actions.mjs';
import { spotifyAttributed, spotifyLogosServed } from './spotify-attr.mjs';
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep, listeners } from './cdp.mjs';
const [BASE, INV, BIN, DB, INV2] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const shots = process.env.E2E_SHOTS || process.env.SHOTS;
const fits = (p, sel) => p.ev(`const c=document.querySelector(${JSON.stringify(sel)});if(!c)return false;const r=c.getBoundingClientRect();
  return r.width>0&&r.left>=-1&&r.right<=innerWidth+1&&c.scrollWidth<=c.clientWidth+1&&[...c.querySelectorAll('button')].every(b=>{const q=b.getBoundingClientRect();return q.width===0||q.right<=innerWidth+1&&q.height>=28})`);
const into = (p, sel) => p.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'center'})`);
const text = (p, sel) => p.ev(`return document.querySelector(${JSON.stringify(sel)})?.textContent||''`);
// O29 (leader 22 Dec): while Spotify plays, the sheet does not follow the
// track by itself: no highlighted section, no stage turn, no Meezingen; the
// dock says so in one plain line. Own recordings and YouTube keep following.
const noFollow = async (p, label) => {
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h); await sleep(700);
    const st = await p.ev(`const n=document.getElementById('dkNoFollow'),r=n?.getBoundingClientRect();
      return {line:!!n&&!n.hidden&&n.textContent.includes('Bij Spotify loopt het blad niet vanzelf mee')&&r.width>0&&r.left>=-1&&r.right<=innerWidth+1,
        now:!!document.querySelector('#pages .ak-now,#stage .ak-now'), sing:!document.getElementById('dkSing')?.hidden,
        sec:document.querySelector('#dkSec .dk-secn')?.textContent||'', t:document.getElementById('dkTime')?.textContent}`);
    check(st.line && !st.now && !st.sing && /^·?$/.test(st.sec.trim()), `${label} ${w}: Spotify plays, the sheet stays put (no section lit, no Meezingen) and the dock says why`, st);
  }
};

// The Web Playback SDK: Spotify.Player({name, getOAuthToken}), connect() →
// 'ready' {device_id}; its state follows the stand-in's player on this origin
// (/fake-spotify/player), as the real one follows Spotify's.
const SDK_STUB = `(function(){
  var log = window.__sdk = { calls: [], token: '' };
  function Player(o){ this.o=o; this.L={}; this.dev='sdkdev1'; log.calls.push('new:'+o.name) }
  Player.prototype.addListener=function(n,f){ (this.L[n]=this.L[n]||[]).push(f); return true };
  Player.prototype.removeListener=function(n){ delete this.L[n]; return true };
  Player.prototype.emit=function(n,d){ (this.L[n]||[]).forEach(function(f){ f(d) }) };
  Player.prototype.connect=function(){ var self=this; return new Promise(function(res){ self.o.getOAuthToken(function(t){ log.token=t; res(true);
    setTimeout(function(){ self.emit('ready',{device_id:self.dev}); self.iv=setInterval(function(){ self.sync() },250) },30) }) }) };
  Player.prototype.sync=function(){ var self=this; fetch('/fake-spotify/player').then(function(r){ return r.json() }).then(function(p){ if(p.device!==self.dev) return;
    self.emit('player_state_changed',{paused:!p.playing,loading:false,position:p.position_ms,duration:p.duration_ms,track_window:{current_track:{id:p.track,name:'Stand-in',artists:[{name:'De Testers'},{name:'Gast'}]}}}) }) };
  Player.prototype.cmd=function(q){ log.calls.push(q); return fetch('/fake-spotify/player?'+q,{method:'POST'}).then(function(){}) };
  Player.prototype.pause=function(){ return this.cmd('cmd=pause') };
  Player.prototype.resume=function(){ return this.cmd('cmd=resume') };
  Player.prototype.seek=function(ms){ return this.cmd('cmd=seek&position_ms='+ms) };
  Player.prototype.setVolume=function(v){ log.calls.push('vol:'+v); return Promise.resolve() };
  Player.prototype.activateElement=function(){ log.calls.push('activate'); return Promise.resolve() };
  Player.prototype.disconnect=function(){ log.calls.push('disconnect'); clearInterval(this.iv) };
  window.Spotify={ Player: Player };
  window.onSpotifyWebPlaybackSDKReady && window.onSpotifyWebPlaybackSDKReady();
})();`;
// The iFrame embed, playing a 30 s preview unless window.__spDur says otherwise.
const EMBED_STUB = `(function(){
  var log = window.__sp = { calls: [], uris: [] };
  var api = { createController: function(el, o, cb){
    log.uris.push(o.uri);
    var f = document.createElement('iframe'); f.className = 'sp-stub'; el.replaceWith(f);
    var L = {}, st = { pos: 0, paused: true, dur: window.__spDur || 30000 };
    var emit = function(n, d){ (L[n] || []).forEach(function(fn){ fn({ data: d }) }) };
    var upd = function(){ emit('playback_update', { isPaused: st.paused, isBuffering: false, position: st.pos, duration: st.dur }) };
    cb({ addListener: function(n, fn){ (L[n] = L[n] || []).push(fn) },
      play: function(){ log.calls.push('play'); st.paused = false; upd() }, resume: function(){ st.paused = false; upd() },
      pause: function(){ st.paused = true; upd() }, seek: function(s){ st.pos = s * 1000; upd() }, destroy: function(){ f.remove() } });
    setTimeout(function(){ emit('ready', {}); upd() }, 40);
  } };
  window.onSpotifyIframeApiReady && window.onSpotifyIframeApiReady(api);
})();`;
const fake = (p, q = '') => p.ev(`return (await fetch('/fake-spotify/player${q}',{method:${JSON.stringify(q ? 'POST' : 'GET')}})).json()`);

try {
  const A = await page(BASE);
  // Spotify's scripts: answered by the stand-ins above, every URL recorded.
  const hits = [];
  listeners.add(m => {
    if (m.method !== 'Fetch.requestPaused' || m.sessionId !== A.sessionId) return;
    const { requestId, request } = m.params, url = request.url;
    if (!/spotify|scdn\.co/.test(new URL(url).hostname)) { A.send('Fetch.continueRequest', { requestId }).catch(() => {}); return }
    hits.push(url);
    const body = url.startsWith('https://sdk.scdn.co/spotify-player.js') ? SDK_STUB : url.startsWith('https://open.spotify.com/embed/iframe-api/v1') ? EMBED_STUB : '<!doctype html><title>stub</title>';
    A.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: /\.js|iframe-api/.test(url) ? 'text/javascript' : 'text/html' }], body: Buffer.from(body).toString('base64') }).catch(() => {});
  });
  await A.send('Fetch.enable', { patterns: [{ urlPattern: '*spotify*' }, { urlPattern: '*scdn.co*' }] });
  await A.join(INV, 'Anna');
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', id);

  // ---- the songs and the setlist (two with a Spotify track, one without) ----
  const song = async body => (await call(A, 'POST', '/api/songs', { body })).j.id;
  const zon = await song('Title: Zonnebloem\nLink: https://open.spotify.com/track/1111111111AAAAAAAAAAAA\n\n[Couplet]\nC\nla la');
  const maan = await song('Title: Oude Haven\nhttps://open.spotify.com/track/2222222222BBBBBBBBBBBB\n\n[Couplet]\nAm\nla la');
  const jam = await song('Title: Pauze-jam\n\n[Couplet]\nG\nla la');
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Optreden De Kroon', date: '2026-12-21', items: [{ song: zon }, { song: jam }, { song: maan }] })).j;
  check(set?.id > 0, 'setlist made');

  // Off by default: no Diensten, no Naar Spotify.
  await A.go('/ik/instellingen');
  await sleep(500);
  check(!(await A.ev(`return !!document.getElementById('diensten')`)), 'off: no Diensten group');

  // ---- Beheer: the app's keys, then Koppelen per lid on ----
  const keys = await call(A, 'GET', '/api/admin/song-lookup');
  check((await call(A, 'PUT', '/api/admin/song-lookup', { rev: keys.j.rev, spotify_id: 'fakeclient0001', spotify_secret: 'fakesecret0001' })).status === 200, 'admin: Spotify keys set');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=inrichten]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=inrichten]').click()`);
  await A.click('.admsubs [data-view=spotify]');
  check(await A.until(`const t=document.querySelector('#admSpotify')?.textContent||'';return t.includes('koppelen per lid')&&t.includes('Uit')&&t.includes('/api/oauth/spotify/callback')`, 10000), 'Beheer: the Spotify card says Uit with the redirect URI', await text(A, '#admSpotify'));
  await A.click('#admSpotify [data-spa-toggle]');
  check(await A.until(`const t=document.querySelector('#admSpotify')?.textContent||'';return t.includes('Aan')&&t.includes('Gekoppeld: 0 van 5')`), 'Beheer: switched on, 0 of 5 seats used', await text(A, '#admSpotify'));
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h); await sleep(250);
    check(await fits(A, '#admSpotify'), `Beheer: the Spotify card fits at ${w}px`);
    await into(A, '#admSpotify'); await sleep(150);
    if (shots) await A.shot(`${shots}/spotify-beheer-${w}.png`);
  }

  // The slot request is local, before consent. Only the operator's fresh
  // administration page can fetch the address. Both bell links are real.
  const B = await page(BASE);
  const reachable = action => B.until(`const b=document.querySelector('#sre-spotify [data-sp="${action}"]');
    if(!b?.offsetWidth || b.disabled || document.querySelector('[data-unfold=spotify]')?.getAttribute('aria-expanded')!=='true') return false;
    b.scrollIntoView({block:'center',behavior:'instant'});
    const r=b.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
    return b.contains(document.elementFromPoint(x,y)) && {x,y}`);
  await B.join(INV2, 'Bert');
  const bell = async (p, words) => {
    await p.click('#noticeBtn');
    const id = await p.until(`return [...document.querySelectorAll('#insp .ntl [data-n]')].find(x=>x.textContent.includes(${JSON.stringify(words)}))?.dataset.n`);
    check(id && await p.ev("return !document.querySelector('#insp').textContent.includes('@example.test')"), 'bell gives the next step without an address');
    await p.click(`#insp .ntl [data-n="${id}"]`);
  };
  for (const [w, h] of [[390,844],[1440,900]]) {
    await B.send('Page.bringToFront');
    await B.size(w,h);
    await B.go('/ik/instellingen#diensten');
    const point = await reachable('ask');
    check(!!point, `${w}: member can request a Spotify spot`);
    if (!point) continue;
    if (shots) await B.shot(`${shots}/spotify-request-${w}.png`);
    for (const type of ['mousePressed','mouseReleased']) {
      await B.send('Input.dispatchMouseEvent',{ type, ...point, button:'left', clickCount:1 });
    }
    const dialog = 'dialog.dlg[open]';
    check(await B.until(`return document.querySelector('${dialog} input[type=email]')?.value==='' && document.querySelector('${dialog}').textContent.includes('wist het')`), 'a blank address field explains deletion');
    const address = `spot-${w}@example.test`;
    await B.type(dialog+' input[type=email]',address);
    await B.click(dialog+' button[value=ok]');
    check(await B.until("return document.querySelector('[data-sp-pending]')?.offsetWidth>0 && !document.querySelector('[data-sp=ask]')") && !!await reachable('withdraw'), 'the request is pending, no duplicate action');
    check((await call(B,'GET','/api/admin/spotify/slots')).status===404 && !JSON.stringify((await call(B,'GET','/api/spotify')).j).includes(address), 'the requester cannot retrieve the address');
    await B.go('/liedjes');
    await A.send('Page.bringToFront');
    await A.size(w,h);
    await A.go('/liedjes');
    await bell(A,'Bert vraagt Spotify-toegang');
    check(await A.until(`const el=document.querySelector('#admSpotify [data-spa-request]');return el?.offsetWidth>0&&el.innerText.includes('Bert')&&el.innerText.includes('${address}')&&document.querySelector('#admSpotify').innerText.includes('Spotify Business')`),
      `${w}: the operator sees the pending address and the access options`);
    await into(A,'[data-spa-request]');
    check(await fits(A,'[data-spa-request]'),`${w}: request and completion control fit`);
    await A.click('[data-spa-done]');
    check(await A.until("return !!document.querySelector('#admSpotify [data-spa-seats]') && !document.querySelector('#admSpotify [data-spa-request]') && !document.getElementById('admSpotify').textContent.includes('@example.test')"),'done removes the address from the page');
    check((await call(A,'GET','/api/admin/spotify/slots')).j?.length===0,'the pending address is gone on the server');
    await B.send('Page.bringToFront');
    await bell(B,'Je kunt je Spotify-account nu koppelen');
    check(!!await reachable('link') && await B.until("return location.hash==='#diensten'&&!document.querySelector('[data-sp-pending]')"),
      `${w}: the requester arrives at the link control`);
    if (shots) await B.shot(`${shots}/spotify-ready-${w}.png`);
  }
  // ---- a link Spotify refuses: never "gekoppeld", the reason in the card ----
  // Spotify's bodies as it sends them (fakeRefusals): its user-list refusal
  // is plain text, which Akkoord used to link anyway.
  await B.send('Page.bringToFront');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await B.size(w, h);
    for (const [as, why, words, scope] of [['plain', 'plek', 'gebruikerslijst'], ['bare', 'weigert', 'Vraag de beheerder'],
      ['owner', 'eigenaar', 'geen Spotify Premium meer'], ['', 'scope', 'niet alle toestemming', 'drop']]) {
      await fake(B, `?cmd=refuse&as=${as}${scope ? '&scope=' + scope : ''}`);
      await B.go('/ik/instellingen#diensten');
      check(!!await reachable('link'), `${w} ${why}: Spotify koppelen is reachable`);
      await B.ev(`document.querySelector('#sre-spotify [data-sp=link]').click()`);
      check(await B.until(`const n=document.querySelector('[data-sp-why=${why}]');return location.pathname.endsWith('/ik/instellingen')&&!location.search.includes('spotify=')&&n?.offsetWidth>0&&!!document.querySelector('[data-sp-state=none]')&&n.textContent.includes(${JSON.stringify(words)})`, 12000),
        `${w} ${why}: back in Instellingen, not linked, the card says why`, await text(B, '#ikSettings [data-field=spotify]'));
      check(!(await text(B, '#toast')).includes('Spotify gekoppeld') && (await text(B, '#toast')).includes('Spotify weigerde de koppeling'), `${w} ${why}: no "gekoppeld", the toast says refused`, await text(B, '#toast'));
      const st = await call(B, 'GET', '/api/spotify');
      check(st.j?.state === 'none' && st.j?.seats?.used === 0, `${w} ${why}: nothing stored, no seat taken`, st.j);
      if (why === 'plek') check(!!await reachable('ask'), `${w} plek: Spotify-toegang vragen sits right under the reason`);
      check(await fits(B, '#ikSettings [data-field=spotify]'), `${w} ${why}: the card fits`);
      if (shots) { await into(B, '[data-sp-why]'); await sleep(150); await B.shot(`${shots}/spotify-refused-${why}-${w}.png`) }
    }
  }
  await fake(B, '?cmd=refuse&as=');

  // ---- Beheer names whom Spotify refused, and the owner's lapsed Premium ----
  // Bert's last refusal named nothing; the owner refusal stops the whole app.
  await A.send('Page.bringToFront');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    await A.go('/beheer?tab=inrichten&view=spotify');
    check(await A.until(`const l=document.querySelector('#admSpotify [data-spa-refused] [data-reason=refused]');return l?.offsetWidth>0&&l.textContent.includes('Bert')&&l.textContent.includes('geweigerd zonder reden')&&/sinds \\d/.test(l.textContent)`, 10000),
      `${w}: Beheer lists Bert as refused by Spotify, why and since when`, await text(A, '#admSpotify'));
    check(await A.ev(`const o=document.querySelector('#admSpotify [data-spa-owner]');return o?.offsetWidth>0&&o.textContent.includes('geen Premium meer')&&!/\\d{4}-\\d{2}-\\d{2}/.test(o.textContent)`),
      `${w}: Beheer says when Spotify reported the owner's Premium gone, as a date in words`, await text(A, '#admSpotify [data-spa-owner]'));
    check(await fits(A, '#admSpotify'), `${w}: the Spotify card with refusals fits`);
    if (shots) { await into(A, '#admSpotify [data-spa-refused]'); await sleep(150); await A.shot(`${shots}/spotify-beheer-refused-${w}.png`) }
  }

  await A.send('Page.bringToFront');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    // ---- Ik → Instellingen → Diensten: link ----
    await A.go('/ik/instellingen#luisteren');
    check(await A.until(`return document.querySelector('[data-sp-state=none]')&&!document.querySelector('[data-sp=link]').disabled`, 8000), `${w}: Diensten says Niet gekoppeld with Spotify koppelen`, await text(A, '#ikSettings [data-field=spotify]'));
    await A.ev(`const b=document.querySelector('[data-unfold=spotify]');if(b?.getAttribute('aria-expanded')==='false')b.click()`);
    check(await A.ev(`return !document.querySelector('[data-field=spotify] .sred').hidden&&document.querySelector('[data-field=spotify] .srv').textContent==='Niet gekoppeld'`), `${w}: the Spotify row says Niet gekoppeld and unfolds`);
    check(await fits(A, '#ikSettings [data-field=spotify]'), `${w}: the Diensten card fits`);
    await into(A, '#ikSettings [data-field=spotify]'); await sleep(150);
    if (shots) await A.shot(`${shots}/spotify-diensten-${w}.png`);
    await A.ev(`document.querySelector('[data-sp=link]').click()`);
    // Spotify's consent (the stand-in agrees at once), then back here.
    check(await A.until(`return location.pathname.endsWith('/ik/instellingen')&&!location.search.includes('spotify=')&&!!document.querySelector('[data-sp-state=linked]')`, 12000), `${w}: back in Instellingen, linked, the result gone from the address`, await A.ev(`return location.href`));
    check(await A.ev(`const t=document.querySelector('[data-sp-play]')?.textContent||'';return t.startsWith('Hele nummers spelen via je eigen Spotify (Premium) als je dat aanzet.')&&!!document.querySelector('[data-sp-play] [data-sp=play]')`), `${w}: linked, Diensten offers whole songs through this Spotify (Zet Hele nummers aan)`, await text(A, '#ikSettings [data-field=spotify]'));
    check(await A.until(`return document.getElementById('toast').textContent.includes('Spotify gekoppeld')`, 4000), `${w}: toast Spotify gekoppeld`);
    const st = await call(A, 'GET', '/api/spotify');
    check(st.j.state === 'linked' && !JSON.stringify(st.j).includes('AQ') && !JSON.stringify(st.j).includes('BQ'), `${w}: linked, no token in the status`, st.j);
    await into(A, '#ikSettings [data-field=spotify]'); await sleep(150);
    if (shots) await A.shot(`${shots}/spotify-linked-${w}.png`);

    // ---- the setlist as a playlist, then the same playlist updated ----
    const sheet = async () => {
      await A.go('/setlijsten/' + set.id);
      await A.until(`return !!document.querySelector('.lhead [data-a=options]')`, 8000);
      await A.click('.lhead [data-a=options]');
      check(await A.until(`return !!document.querySelector('#lOptions [data-a=spotify]')`), `${w}: Meer offers Naar Spotify`);
      await A.click('#lOptions [data-a=spotify]');
      check(await A.until(`const d=document.querySelector('dialog.spdlg');return d&&d.open&&d.textContent.includes('2 met Spotify-link')&&d.textContent.includes('1 zonder link')&&d.textContent.includes('Pauze-jam')`, 8000), `${w}: the sheet lists 2 with a link and Pauze-jam without`, await text(A, 'dialog.spdlg'));
      check(await fits(A, 'dialog.spdlg'), `${w}: the sheet fits`);
    };
    const save = async (done, step) => {
      await A.click('dialog.spdlg [data-sp-save]');
      check(await A.until(`const a=document.querySelector('dialog.spdlg [data-sp-open]');return !!a&&/^https:\\/\\/open\\.spotify\\.com\\/playlist\\/pl\\d+AKfake$/.test(a.href)&&a.target==='_blank'`, 10000), `${w} ${step}: Openen in Spotify points at the stand-in's playlist`, await text(A, 'dialog.spdlg'));
      check((await text(A, 'dialog.spdlg [data-sp-result]')).includes(done + ' in Spotify (2 nummers)'), `${w} ${step}: the result names the 2 tracks`, await text(A, 'dialog.spdlg [data-sp-result]'));
      check(!(await A.ev(`return !!document.querySelector('dialog.spdlg [data-sp-save]')`)), `${w} ${step}: no second save button once saved`);
      const visibility = await text(A, 'dialog.spdlg [data-sp-result] [data-sp-vis]');
      check(['Niet op je profiel', 'te openen met de link', 'Spotify', '⋯ → Privé maken'].every(part => visibility.includes(part)),
        `${w} ${step}: the result distinguishes profile visibility, link access and the privacy action in Spotify`, visibility);
      const attr = await spotifyAttributed(A, 'dialog.spdlg [data-sp-result]');
      check(attr === true, `${w} ${step}: the saved playlist carries Spotify's logo with Openen in Spotify`, attr);
      const href = await A.ev(`return document.querySelector('dialog.spdlg [data-sp-open]').href`);
      if (step === 'made') {
        // Deel met de band (E42): right after saving, on the set for every
        // member, and Delen for the group app with the playlist's own link.
        check(await A.until(`return document.querySelector('dialog.spdlg [data-sp-band]')?.offsetWidth>0&&!!document.querySelector('dialog.spdlg [data-sp-delen]')`), `${w} made: the saved playlist offers Deel met de band and Delen`, await text(A, 'dialog.spdlg'));
        check(await A.ev(`const t=document.querySelector('dialog.spdlg [data-sp-sharebox]')?.textContent||'';return t.includes('Ontkoppel je Spotify')&&t.includes('verdwijnt')`), `${w} made: before sharing, the sheet says the playlist leaves the set when you unlink Spotify`, await text(A, 'dialog.spdlg [data-sp-sharebox]'));
        await A.click('dialog.spdlg [data-sp-band]');
        check(await A.until(`const t=document.querySelector('dialog.spdlg [data-sp-shared]')?.textContent||'';return t.includes('Op de setlijst voor de band')&&!!document.querySelector('dialog.spdlg [data-sp-unshare]')`, 8000), `${w} made: shared on the set, with Niet meer delen`, await text(A, 'dialog.spdlg'));
        // The share lives on the sharer's own playlist record (rule 5): say so.
        check(await A.ev(`const t=document.querySelector('dialog.spdlg [data-sp-sharebox]')?.textContent||'';return t.includes('Ontkoppel je Spotify')&&t.includes('verdwijnt')`), `${w} made: the shared sheet says the playlist leaves the set when you unlink Spotify`, await text(A, 'dialog.spdlg [data-sp-sharebox]'));
        check(await fits(A, 'dialog.spdlg'), `${w} made: the shared sheet fits`);
        // Delen: the OS share sheet gets the playlist's name and its own link.
        await A.ev(`window.__shared=[];Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{window.__shared.push(d)}})`);
        await A.click('dialog.spdlg [data-sp-delen]');
        const sent = await A.until(`return window.__shared[0]`);
        check(sent?.url === href && sent.title.includes('Optreden De Kroon') && !/la la/.test(JSON.stringify(sent)), `${w} made: Delen hands the playlist name and link to the share sheet`, sent);
      }
      if (shots) await A.shot(`${shots}/spotify-${step}-${w}.png`);
      await A.click('dialog.spdlg [data-sp-close]');
      check(await A.until(`return !document.querySelector('dialog.spdlg')`), `${w} ${step}: the sheet closes`);
      return href;
    };
    await sheet();
    check(await A.ev(`return document.querySelector('dialog.spdlg input[name=name]')?.value==='Akkoord · Optreden De Kroon · 21 dec'`), `${w}: the name the member sees and can change`);
    check((await text(A, 'dialog.spdlg [data-sp-save]')).includes('Opslaan in Spotify'), `${w}: Opslaan in Spotify`);
    if (shots) await A.shot(`${shots}/spotify-sheet-${w}.png`);
    check((await text(A, 'dialog.spdlg [data-sp-vis]')).includes('Komt niet op je profiel'), `${w}: the sheet says it stays off the profile, link-only`, await text(A, 'dialog.spdlg'));
    const made = await save('opgeslagen', 'made');
    // Bert never linked Spotify: the set shows Anna's playlist, one tap opens it.
    const bandRow = async () => {
      await B.send('Page.bringToFront');
      await B.size(w, h);
      await B.go('/setlijsten/' + set.id);
      await B.until(`return !!document.querySelector('.lhead [data-a=options]')`, 8000);
      await sleep(400);
      return B.ev(`const r=document.querySelector('#lMain [data-sp-band-row]'),a=r?.querySelector('a[data-sp-playlist]');return r&&{text:r.textContent,href:a?.href,target:a?.target,rel:a?.rel,shown:a?.offsetWidth>0,stale:!!r.querySelector('[data-sp-stale]')}`);
    };
    let row = await bandRow();
    check(row?.shown && row.href === made && row.target === '_blank' && /noreferrer/.test(row.rel) && row.text.includes('Anna') && !row.stale,
      `${w}: Bert (not linked) sees Anna's playlist on the set, one tap opens it in Spotify`, row);
    check((await call(B, 'GET', '/api/spotify')).j?.state !== 'linked', `${w}: Bert has no Spotify link`);
    check(await fits(B, '#lMain [data-sp-band-row]'), `${w}: the playlist row fits on the set`);
    if (shots) { await into(B, '#lMain [data-sp-band-row]'); await sleep(150); await B.shot(`${shots}/spotify-band-${w}.png`) }
    await A.send('Page.bringToFront');
    await sheet();
    check(await A.ev(`const d=document.querySelector('dialog.spdlg');return d.querySelector('[data-sp-save]').textContent.includes('Bijwerken in Spotify')&&d.querySelector('[data-sp-diff]').textContent.includes('geen wijzigingen')&&!d.querySelector('input[name=name]')`), `${w}: a second time it offers Bijwerken in Spotify`, await text(A, 'dialog.spdlg'));
    // Spotify lists the playlist on the profile and keeps it there: the
    // update still saves, and the sheet says how to take it off in Spotify.
    await A.ev(`return fetch('/fake-spotify/player?cmd=profile&on=1&sticky=1&all=1',{method:'POST'}).then(r=>r.ok)`);
    await A.click('dialog.spdlg [data-sp-save]');
    check(await A.until(`const v=document.querySelector('dialog.spdlg [data-sp-result] [data-sp-vis]');return !!v&&v.textContent.includes('Verwijderen uit profiel')`, 10000), `${w}: a listed playlist is named, with the way off the profile`, await text(A, 'dialog.spdlg [data-sp-result]'));
    if (shots) await A.shot(`${shots}/spotify-profile-${w}.png`);
    await A.ev(`return fetch('/fake-spotify/player?cmd=profile&on=0',{method:'POST'}).then(r=>r.ok)`);
    await A.click('dialog.spdlg [data-sp-close]');
    await A.until(`return !document.querySelector('dialog.spdlg')`);
    await sheet();
    const updated = await save('bijgewerkt', 'updated');
    check(updated === made, `${w}: the same playlist was updated`);
    // The set changes after sharing: the band reads that the playlist lags
    // (derived from the set and the tracks last sent, never a stored flag).
    const cur = (await call(A, 'GET', '/api/setlists/' + set.id)).j;
    const moved = await call(A, 'PUT', '/api/setlists/' + set.id, { name: cur.name, date: cur.date, place: cur.place, items: [...cur.items].reverse(), rev: cur.rev });
    check(moved.status === 200, `${w}: the set is reordered`, moved.status);
    row = await bandRow();
    check(row?.shown && row.stale && row.text.includes('sindsdien'), `${w}: Bert reads that the set changed since the playlist was saved`, row);
    if (shots) { await into(B, '#lMain [data-sp-band-row]'); await sleep(150); await B.shot(`${shots}/spotify-band-stale-${w}.png`) }
    await A.send('Page.bringToFront');

    // Spotify refuses a later call without a reason: the sheet says to ask
    // the administrator, not that Spotify does not answer; the link stays.
    await sheet();
    await fake(A, '?cmd=refuse&as=bare');
    await A.click('dialog.spdlg [data-sp-save]');
    check(await A.until(`const t=document.querySelector('dialog.spdlg [data-sp-result]')?.textContent||'';return t.includes('Vraag de beheerder')&&!t.includes('Geen verbinding')`, 10000), `${w}: a refused save says ask the administrator`, await text(A, 'dialog.spdlg [data-sp-result]'));
    if (shots) await A.shot(`${shots}/spotify-refused-save-${w}.png`);
    await fake(A, '?cmd=refuse&as=');
    await A.click('dialog.spdlg [data-sp-close]');
    await A.until(`return !document.querySelector('dialog.spdlg')`);
    check((await call(A, 'GET', '/api/spotify')).j?.state === 'linked', `${w}: a bare refusal keeps the link`);

    // ---- unlink with a confirm: the link and playlist ids go at once ----
    await A.go('/ik/instellingen');
    await A.until(`return !!document.querySelector('[data-sp=unlink]')`, 8000);
    await A.click('[data-sp=unlink]');
    check(await A.until(`const d=[...document.querySelectorAll('dialog.dlg')].find(d=>d.textContent.includes('Spotify ontkoppelen?'));return !!d&&d.textContent.includes('blijven in Spotify staan')`), `${w}: unlink asks first`);
    if (shots) { await sleep(250); await A.shot(`${shots}/e74-spotify-unlink-${w}.png`) }
    await A.ev(`[...document.querySelectorAll('dialog.dlg')].find(d=>d.textContent.includes('Spotify ontkoppelen?')).querySelector('.pri').click()`);
    check(await A.until(`return !!document.querySelector('[data-sp-state=none]')`, 6000), `${w}: unlinked, the card says Niet gekoppeld`);
    const after = await call(A, 'GET', '/api/spotify/playlist?kind=setlist&id=' + set.id);
    check(after.j.state === 'none' && after.j.playlist === null, `${w}: the playlist id is forgotten`, after.j);
    row = await bandRow();
    check(row === null, `${w}: after Anna unlinks, the set shows no playlist any more`, row);
    await A.send('Page.bringToFront');
  }

  // ---- Bronnen: a Spotify search shows Spotify's results attributed ----
  check(await spotifyLogosServed(A) === true, 'the Spotify logos are served by this server as plain SVG', await spotifyLogosServed(A));
  await A.size(1440, 900);
  await A.go('/liedjes/' + jam);
  await A.until(`return document.body.dataset.ready==='1'&&!!document.querySelector('#vSongs.active.has-song .song:not([inert]):not([aria-busy=true])')`, 8000);
  await A.ev(`window.spAsks=[];const f=window.fetch;window.fetch=async (url,opt)=>{if(url==='/api/song-lookup'&&opt?.method==='POST'){const q=JSON.parse(opt.body);spAsks.push(q);
    if(q.service==='spotify')return Response.json({results:[{title:'Pauze-jam',artist:'De Testers',album:'Pauzes',year:2024,duration:183,source:'Spotify',spotify:'https://open.spotify.com/track/3333333333CCCCCCCCCCCC'}]})}
    return f(url,opt)}`);
  await sources(A);
  // The Spotify slot's own search (Zoeken); tapped again until its sheet is up.
  // A sheet opened before the server's lookup status arrived says the search is
  // off; back to the card and open it again once the status is known.
  check(await A.until(`const go=document.querySelector('#inspB [data-sheet=spotify] [data-go]');
    if(go&&!go.disabled)return true;
    if(go){document.querySelector('#inspB [data-sheet=spotify] [data-back]')?.click();return false}
    const b=document.querySelector('#inspB .bron[data-slot=spotify] [data-act=search]');if(b&&!b.disabled){b.scrollIntoView({block:'center'});b.click()}return false`, 12000),
    'Bronnen offers a Spotify search for a song without a Spotify link', await A.ev(`return [...document.querySelectorAll('#inspB .bron')].map(b=>b.dataset.slot+':'+b.dataset.state+':'+b.innerText.replace(/\\s+/g,' ').slice(0,80)).join(' | ')`));
  await A.ev(`document.querySelector('#inspB [data-sheet=spotify] [data-q]').requestSubmit()`);
  check(await A.until(`return !!document.querySelector('#inspB [data-sheet=spotify] [data-pick]')&&spAsks.some(q=>q.service==='spotify')`, 8000), 'Bronnen searches Spotify and lists its result', await text(A, '#inspB'));
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h); await sleep(250);
    await A.ev(`document.querySelector('#inspB [data-sheet=spotify] [data-pick]')?.scrollIntoView({block:'center'})`); await sleep(150);
    const found = await spotifyAttributed(A, '#inspB [data-sheet=spotify]', 'https://open.spotify.com/track/3333333333CCCCCCCCCCCC');
    check(found === true, `${w}: Spotify's results carry the Spotify logo and Openen in Spotify for each track`, found);
    check(await A.ev(`const li=document.querySelector('#inspB [data-sheet=spotify] [data-hits] li');return !!li?.querySelector('a[data-sp-open][href="https://open.spotify.com/track/3333333333CCCCCCCCCCCC"]')`), `${w}: the result's own row links back to the track on Spotify`);
    if (shots) await A.shot(`${shots}/spotify-bronnen-search-${w}.png`);
  }

  // ---- whole songs (U68) ----
  await A.size(1440, 900);
  await A.go('/ik/instellingen#luisteren');
  await A.until(`return !!document.querySelector('[data-sp=link]')&&!document.querySelector('[data-sp=link]').disabled`, 8000);
  await A.ev(`document.querySelector('[data-sp=link]').click()`);
  check(await A.until(`return !!document.querySelector('[data-sp-state=linked]')&&!!document.querySelector('[data-sp=play]')`, 12000), 'linked again: Diensten offers Zet Hele nummers aan', await text(A, '#ikSettings [data-field=spotify]'));
  check(await A.ev(`return !!document.querySelector('[data-field=spPlay]')&&document.querySelector('[data-set=spPlay][data-v=true]').classList.contains('on')&&!!document.querySelector('[data-set=spDevice][data-v=auto].on')&&!!document.querySelector('[data-set=spDevice][data-v=app]')`),
    'Luisteren: Hele nummers afspelen via je Spotify (Premium) is on, Waar Spotify speelt is Automatisch', await text(A, '#ikLuisteren'));
  check(hits.length === 0, 'nothing loaded from Spotify in Instellingen', hits);

  // The preview offers whole songs; the consent line names what Spotify shows.
  await A.go('/liedjes/' + zon);
  await sources(A);
  await A.until(`return !!document.querySelector('#sourceLinks a.srcchip')`, 8000);
  await A.click('#sourceLinks a.srcchip');
  await A.until(`return window.__sp?.uris.length===1`, 10000);
  await A.ev(`const b=document.getElementById('dkCount');if(b?.getAttribute('aria-pressed')==='true')b.click()`);
  await A.click('#dkPlay');
  check(await A.until(`const n=document.getElementById('dkNote');return !n.hidden&&n.textContent.includes('30 seconden')&&!!n.querySelector('[data-a=sp-whole]')`, 8000), 'the 30 s note offers Zet Hele nummers aan', await text(A, '#dkNote'));
  if (shots) await A.shot(`${shots}/spotify-preview-offer.png`);
  await noFollow(A, 'embed');
  await A.size(1440, 900);
  await A.click('#dkNote [data-a=sp-whole]');
  check(await A.until(`const d=[...document.querySelectorAll('dialog.dlg')].find(d=>d.open&&d.textContent.includes('Hele nummers via je Spotify'));return !!d&&d.textContent.includes('naam en e-mailadres')&&d.textContent.includes('bewaart niets')`), 'the consent line says what Spotify will show and that nothing is kept');
  await A.ev(`[...document.querySelectorAll('dialog.dlg')].find(d=>d.open&&d.textContent.includes('Hele nummers via je Spotify')).querySelector('.pri').click()`);
  check(await A.until(`return location.pathname.endsWith('/liedjes/${zon}')&&!location.search&&document.getElementById('toast').textContent.includes('Hele nummers via je Spotify staan aan')`, 12000), 'back on the song after Spotify\'s consent, with a toast', await A.ev(`return location.href`));
  const st = await call(A, 'GET', '/api/spotify');
  check(st.j.features?.includes('play'), 'the play scopes are granted', st.j);

  // The consent toast is shown before routing. Wait for the song itself,
  // as on an ordinary navigation, before touching its action menu.
  check(await A.until(`return document.body.dataset.ready==='1' &&
    !!document.querySelector('#vSongs.active.has-song[data-sheet-key="b${zon}:0"] .song:not([inert]):not([aria-busy=true])')`, 8000),
    'the same song is ready for actions after consent');

  // In this browser: the SDK plays the whole track.
  await sources(A);
  await A.click('#sourceLinks a.srcchip');
  check(await A.until(`return window.__sdk?.token.startsWith('BQ')&&document.querySelector('#dkMedia [data-sp-via=sdk]')?.textContent==='Speelt via Spotify in deze browser'`, 10000), 'SDK: ready with the member\'s token; the dock says Speelt via Spotify in deze browser', hits);
  check(hits.some(u => u.startsWith('https://sdk.scdn.co/spotify-player.js')), 'the SDK script comes from sdk.scdn.co', hits);
  await A.ev(`const b=document.getElementById('dkCount');if(b?.getAttribute('aria-pressed')==='true')b.click()`);
  await A.click('#dkPlay');
  check(await A.until(`return document.getElementById('dkPlay').dataset.on==='true'`), 'SDK: play');
  let fp = null;
  for (let i = 0; i < 40 && !(fp?.playing && fp.position_ms > 1500); i++) { await sleep(150); fp = await fake(A) }
  check(fp?.device === 'sdkdev1' && fp.track === '1111111111AAAAAAAAAAAA' && fp.playing, 'SDK: Spotify plays the song\'s track on this browser\'s device', fp);
  check(await A.ev(`return window.__sdk.calls.includes('activate')`), 'SDK: the tap lets the browser play sound (activateElement)');
  const sdkAttr = await spotifyAttributed(A, '#dkMedia [data-sp-attr]', 'https://open.spotify.com/track/1111111111AAAAAAAAAAAA');
  check(sdkAttr === true, 'SDK: while it plays, the dock shows Spotify\'s logo and Openen in Spotify for the track', sdkAttr);
  check(await A.until(`const t=document.querySelector('#dkMedia [data-sp-meta]')?.textContent||'';return t.includes('Stand-in')&&t.includes('De Testers, Gast')`, 6000), 'SDK: the dock names the track and artists as Spotify gives them', await text(A, '#dkMedia'));
  if (shots) await A.shot(`${shots}/spotify-whole-sdk.png`);
  await noFollow(A, 'SDK');
  await A.size(1440, 900);
  await A.click('#dkPlay');
  check(await A.until(`return window.__sdk.calls.includes('cmd=pause')&&document.getElementById('dkPlay').dataset.on==='false'`), 'SDK: pause through the player');
  await A.click('#recNow.np-along [data-a=close]');
  check(await A.until(`return window.__sdk.calls.includes('disconnect')`), 'closing Meespelen disconnects the SDK player');

  // Op mijn Spotify-app: no Spotify open, then the woken phone.
  await fake(A, '?cmd=reset');
  await A.go('/ik/instellingen#luisteren');
  await A.until(`return !!document.querySelector('[data-set=spDevice][data-v=app]')`, 8000);
  await A.ev(`const b=document.querySelector('[data-unfold=spDevice]');if(b?.getAttribute('aria-expanded')==='false')b.click()`);
  await A.ev(`document.querySelector('[data-set=spDevice][data-v=app]').click()`);
  check(await A.until(`return JSON.parse(localStorage.getItem('akkoord.settings')||'{}').spDevice==='app'`), 'Op mijn Spotify-app is stored');
  await A.go('/liedjes/' + zon);
  await sources(A);
  await A.until(`return !!document.querySelector('#sourceLinks a.srcchip')`, 8000);
  await A.click('#sourceLinks a.srcchip');
  check(await A.until(`return insp.hidden && !!document.querySelector('#dkMedia [data-sp-via=connect]')`, 8000),'choosing a song link clears the inspector for the dock');
  await A.ev(`const b=document.getElementById('dkCount');if(b?.getAttribute('aria-pressed')==='true')b.click()`);
  await A.click('#dkPlay');
  check(await A.until(`const n=document.getElementById('dkNote');return !n.hidden&&n.textContent.includes('geen Spotify open')&&!!n.querySelector('a[data-a=sp-open][href="https://open.spotify.com/track/1111111111AAAAAAAAAAAA"]')&&!!n.querySelector('[data-a=sp-retry]')`, 8000), 'Connect without an open Spotify: said plainly, with Spotify openen and Opnieuw', await text(A, '#dkNote'));
  await fake(A, '?wake=Testtelefoon');
  await A.click('#dkNote [data-a=sp-retry]');
  check(await A.until(`return document.querySelector('#dkMedia [data-sp-via=connect]')?.textContent==='Speelt via Spotify op Testtelefoon'&&document.getElementById('dkPlay').dataset.on==='true'`, 8000), 'Connect: plays on the phone, the dock names it', await text(A, '#dkMedia'));
  fp = await fake(A);
  check(fp.device === 'phone1' && fp.playing && fp.track === '1111111111AAAAAAAAAAAA', 'Connect: the track plays on the member\'s own device', fp);
  await noFollow(A, 'Connect');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h); await sleep(300);
    check(await A.ev(`const e=document.querySelector('#dkMedia [data-sp-via]');if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.left>=-1&&r.right<=innerWidth+1`), `${w}: the dock's Speelt via line fits`);
    const conAttr = await spotifyAttributed(A, '#dkMedia [data-sp-attr]', 'https://open.spotify.com/track/1111111111AAAAAAAAAAAA');
    check(conAttr === true, `${w}: Connect: the dock shows Spotify's logo and Openen in Spotify while the phone plays`, conAttr);
    check(await A.until(`const t=document.querySelector('#dkMedia [data-sp-meta]')?.textContent||'';return t.includes('Stand-in')&&t.includes('De Testers')`, 6000), `${w}: Connect: the dock names the track and artist from Spotify`, await text(A, '#dkMedia'));
    check(await fits(A, '#dkMedia [data-sp-attr]'), `${w}: the attribution fits in the dock`);
    if (shots) await A.shot(`${shots}/spotify-whole-connect-${w}.png`);
  }
  // On a dark page the logo turns white (Spotify's own variant for dark backgrounds).
  await A.ev(`document.documentElement.dataset.theme='dark'`); await sleep(100);
  const darkAttr = await spotifyAttributed(A, '#dkMedia [data-sp-attr]');
  check(darkAttr === true, 'dark: the dock shows the white Spotify logo', darkAttr);
  if (shots) await A.shot(`${shots}/spotify-whole-connect-dark.png`);
  await A.ev(`delete document.documentElement.dataset.theme`);
  await A.click('#dkPlay');
  await A.until(`return document.getElementById('dkPlay').dataset.on==='false'`, 6000);
  for (let i = 0; i < 20 && (fp = await fake(A)).playing; i++) await sleep(150);
  check(!fp.playing && fp.position_ms > 0, 'Connect: pause on the phone', fp);

  // Pick the Connect device in Akkoord (E40): the member's open Spotify apps
  // listed live, one tap plays there or moves playback there.
  const picker = `const p=document.getElementById('spDevs');return p&&!p.hidden?[...p.querySelectorAll('[data-sp-dev]')].map(b=>b.dataset.spDev+(b.getAttribute('aria-pressed')==='true'?'*':'')+(b.disabled?'!':'')).join(','):''`;
  const pick = async name => { await A.ev(`[...document.querySelectorAll('#spDevs [data-sp-dev]')].find(b=>b.dataset.name===${JSON.stringify(name)}).click()`) };
  const via = () => text(A, '#dkMedia [data-sp-via=connect]');
  await fake(A, '?devices=spk01:Woonkamer:Speaker,lap01:Werklaptop:Computer');
  check(await A.ev(`return !!document.querySelector('#dkMedia [data-a=sp-devs]')`), 'Connect: the dock offers Apparaat kiezen', await text(A, '#dkMedia'));
  await A.click('#dkMedia [data-a=sp-devs]');
  check(await A.until(`return (()=>{${picker}})()==='phone1*,spk01,lap01'`, 8000), 'the picker lists the open Spotify apps, the playing one first and marked', await A.ev(picker));
  check(await A.ev(`return document.querySelector('#spDevs [data-sp-dev=spk01]').textContent.includes('Speaker')&&document.querySelector('#spDevs [data-sp-dev=phone1]').textContent.includes('speelt nu')`), 'each device says its kind, the active one says it plays', await text(A, '#spDevs'));
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h); await sleep(300);
    check(await fits(A, '#spDevs'), `${w}: the device list fits, buttons reachable`);
    if (shots) await A.shot(`${shots}/spotify-devices-${w}.png`);
  }
  await A.size(390, 844);
  await pick('Woonkamer');
  check(await A.until(`return document.getElementById('spDevs').hidden&&(await (await fetch('/fake-spotify/player')).json()).device==='spk01'`, 8000), 'paused, picking Woonkamer moves the player there without playing', await fake(A));
  check((await fake(A)).playing === false && await via() === 'Speelt via Spotify op Woonkamer', 'still paused, the dock names Woonkamer', await via());
  await A.click('#dkPlay');
  check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.device==='spk01'&&f.playing&&f.track==='1111111111AAAAAAAAAAAA'`, 8000), 'play goes to the picked speaker', await fake(A));
  await A.click('#dkMedia [data-a=sp-devs]');
  await A.until(`return (()=>{${picker}})().includes('spk01*')`, 8000);
  const before = (await fake(A)).position_ms;
  await pick('Werklaptop');
  check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.device==='lap01'&&f.playing&&f.position_ms>=${before}`, 8000), 'while playing, picking Werklaptop moves the song there and it plays on', await fake(A));
  check(await A.until(`return document.querySelector('#dkMedia [data-sp-via=connect]')?.textContent==='Speelt via Spotify op Werklaptop'&&dkPlay.dataset.on==='true'`, 8000), 'the dock follows the move', await via());
  await A.click('#dkPlay');
  await A.until(`return dkPlay.dataset.on==='false'&&!(await (await fetch('/fake-spotify/player')).json()).playing`, 6000);
  await sleep(300); // the pause's own position check

  // Nothing active, but Spotify open on the speaker: play opens the list
  // itself, one tap plays there (two taps, no trip to the Spotify app).
  await A.click('#recNow.np-along [data-a=close]');
  await fake(A, '?cmd=reset');
  await fake(A, '?devices=spk01:Woonkamer:Speaker,lap01:Werklaptop:Computer');
  await A.go('/liedjes/' + zon);
  await sources(A);
  await A.until(`return !!document.querySelector('#sourceLinks a.srcchip')`, 8000);
  await A.click('#sourceLinks a.srcchip');
  await A.until(`return !!document.querySelector('#dkMedia [data-sp-via=connect]')`, 8000);
  await A.ev(`const b=document.getElementById('dkCount');if(b?.getAttribute('aria-pressed')==='true')b.click()`);
  await A.click('#dkPlay');
  check(await A.until(`return (()=>{${picker}})()==='spk01,lap01'&&!!document.querySelector('#spDevs [data-sp-devs-state=choose]')`, 8000), 'no active device: play opens the device list with one line why', await text(A, '#dkMedia'));
  if (shots) await A.shot(`${shots}/spotify-devices-choose-390.png`);
  await pick('Woonkamer');
  check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.device==='spk01'&&f.playing&&f.track==='1111111111AAAAAAAAAAAA'&&dkPlay.dataset.on==='true'`, 8000), 'one tap on Woonkamer plays the song there', await fake(A));
  await A.click('#dkPlay');
  await A.until(`return dkPlay.dataset.on==='false'&&!(await (await fetch('/fake-spotify/player')).json()).playing`, 6000);
  await sleep(300); // the pause's own position check

  // Empty and failing: Apparaat kiezen with nothing open, then Spotify down.
  await fake(A, '?cmd=reset');
  await A.click('#dkMedia [data-a=sp-devs]');
  check(await A.until(`const p=document.getElementById('spDevs');return !!p.querySelector('[data-sp-devs-state=empty]')&&!!p.querySelector('a[data-a=sp-open]')&&!!p.querySelector('[data-a=sp-devs-refresh]')`, 8000), 'nothing open: the list says to open Spotify, with Spotify openen and Vernieuwen', await text(A, '#spDevs'));
  if (shots) await A.shot(`${shots}/spotify-devices-empty-390.png`);
  await fake(A, '?cmd=broken&n=50');
  await A.click('#spDevs [data-a=sp-devs-refresh]');
  check(await A.until(`return !!document.querySelector('#spDevs [data-sp-devs-state=failed]')&&!!document.querySelector('#spDevs [data-a=sp-devs-refresh]')`, 8000), 'Spotify not answering: said in the list, with Opnieuw', await text(A, '#spDevs'));
  if (shots) await A.shot(`${shots}/spotify-devices-failed-390.png`);
  await fake(A, '?cmd=broken&n=0');
  await fake(A, '?wake=Testtelefoon');
  await A.click('#spDevs [data-a=sp-devs-refresh]');
  check(await A.until(`return (()=>{${picker}})()==='phone1*'`, 8000), 'after opening Spotify, Opnieuw lists it', await A.ev(picker));
  await pick('Testtelefoon');
  await A.until(`return document.getElementById('spDevs').hidden`, 6000);
  check(!/Woonkamer|Werklaptop|spk01|lap01/.test(await A.ev(`return JSON.stringify(localStorage)+JSON.stringify(sessionStorage)+document.cookie`)), 'the device list and pick are kept nowhere in the browser');
  await A.size(1440, 900);

  // One person controls their own output. A second member opts into
  // a chart only, with no route to Spotify or to the speaker controls.
  const together=async(p,label)=>{
    await p.send('Page.bringToFront');
    await p.click('#samen');
    const chosen=await p.ev(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(label)});b?.click();return !!b`);
    if(!chosen)throw Error('Samen action missing: '+label+' '+await p.ev("return document.querySelector('.ctx')?.innerText"));
  };
  await B.size(390,844);
  await B.go('/liedjes');
  await B.ev(`window.playbackRequests=[];const previous=window.fetch;window.fetch=(url,options)=>{
    if(['/api/spotify/play/','/api/spotify/player'].some(p=>String(url).includes(p)))playbackRequests.push(String(url));
    return previous(url,options)
  }`);
  await together(A,'Samen starten');
  check(await A.until("return samen.dataset.mode==='lead'"),'desktop leads this sheet');
  await B.send('Page.bringToFront');
  check(await B.until("return samen.dataset.mode==='invite'"),'phone can follow without linking Spotify');
  await together(B,'Stil volgen');
  check(await B.until(`return location.pathname.endsWith('/liedjes/${zon}')&&samen.dataset.mode==='follow'`),'silent follower reaches the same song');
  await A.send('Page.bringToFront');
  await A.click('#dkPlay');
  check(await A.until("return (await (await fetch('/fake-spotify/player')).json()).playing"),'one local Connect output while leading');
  // The leader's hint names Apparaat kiezen and its button opens that list in the dock.
  check(await A.until(`const b=dkNote.querySelector('[data-a=sp-pick]');return !dkNote.hidden&&!!b&&dkNote.textContent.includes(${JSON.stringify('Apparaat kiezen')})&&!dkNote.textContent.includes('Controleer je speaker')`),'leading: the speaker hint points to Apparaat kiezen with a button', await text(A,'#dkNote'));
  await A.click('#dkNote [data-a=sp-pick]');
  check(await A.until("return document.querySelector('#dkMedia [data-a=sp-devs]')?.getAttribute('aria-expanded')==='true'&&!!document.querySelector('#spDevs [data-sp-devs-state=list] [data-sp-dev]')",8000),'leading: the hint button opens the live device list', await text(A,'#dkMedia'));
  await A.click('#spDevs [data-a=sp-devs-close]');
  check(await A.until("return document.getElementById('spDevs')?.hidden===true&&document.querySelector('#dkMedia [data-a=sp-devs]')?.getAttribute('aria-expanded')==='false'"),'leading: Sluiten folds the list again');
  const wire=await call(A,'GET','/api/live/sessions');
  check(wire.status===200&&!/Testtelefoon|1111111111AAAAAAAAAAAA|position_ms|access_token|spotify/i.test(JSON.stringify(wire.j)),'no device, playback position, track or account escapes via Samen');
  check(await B.ev("return !playbackRequests.length&&!document.querySelector('#dkMedia iframe,#plAudio')&&![...document.querySelectorAll('audio,video')].some(x=>!x.paused)"),'follower has neither a player nor a control request');
  await fake(A,'?cmd=reset');
  check(await A.until("return !dkNote.hidden&&dkNote.textContent.includes('Afspelen onzeker')&&!dkMedia.querySelector('iframe')&&!dkSrc.hidden"),'lost speaker asks the leader to check the output without starting a fragment');
  await fake(A,'?wake=Testtelefoon');
  await fake(A,'?cmd=premium&on=0');
  await A.click('#dkSrc [data-src=m0]');
  await A.until("return !!document.querySelector('#dkMedia [data-sp-via=connect]')");
  await A.click('#dkPlay');
  check(await A.until("return !dkNote.hidden&&dkNote.textContent.includes('Het hele nummer')&&!dkMedia.querySelector('iframe')"),'unavailable Premium while leading keeps both devices quiet');
  check(await B.ev("return !playbackRequests.length&&samen.dataset.mode==='follow'"),'server-side playback errors do not touch the follower');
  await together(A,'Stoppen');
  check(await A.until("return samen.dataset.mode!=='lead'"),'leave the rehearsal before retesting personal playback');
  await fake(A,'?cmd=reset');
  await fake(A,'?wake=Testtelefoon');
  await A.go('/liedjes/'+zon);
  await sources(A);
  await A.until("return !!document.querySelector('#sourceLinks a.srcchip')");
  await A.click('#sourceLinks a.srcchip');
  await A.until("return !!document.querySelector('#dkMedia [data-sp-via=connect]')");
  await A.ev(`const b=document.getElementById('dkCount');if(b?.getAttribute('aria-pressed')==='true')b.click()`);

  // No Premium: the embed takes over, with one line why.
  await fake(A, '?cmd=premium&on=0');
  await A.click('#dkPlay');
  check(await A.until(`const n=document.getElementById('dkNote');return !!document.querySelector('#dkMedia iframe.sp-stub')&&!n.hidden&&n.textContent.includes('Premium')`, 10000), 'no Premium: the embed plays, the dock says why', await text(A, '#dkNote'));
  await A.click('#recNow.np-along [data-a=close]');
  await fake(A, '?cmd=reset');

  // ---- Spotify Business: the administrator lifts the seat cap (E39) ----
  // One seat, Anna holds it: Bert finds it full and asks for a place.
  let adm = (await call(A, 'GET', '/api/admin/spotify')).j;
  check((await call(A, 'PUT', '/api/admin/spotify', { rev: adm.rev, seats: 1 })).status === 200, 'Persoonlijk with one seat');
  await B.send('Page.bringToFront');
  await B.size(390, 844);
  await B.go('/ik/instellingen#diensten');
  check(await B.until(`const l=document.querySelector('#sre-spotify [data-sp=link]');return !!l&&l.disabled&&!!document.querySelector('#sre-spotify [data-sp=ask]')`, 8000),
    'Persoonlijk, full: Spotify koppelen is off and Spotify-toegang vragen offered', await text(B, '#ikSettings [data-field=spotify]'));
  check((await call(B, 'POST', '/api/spotify/slot', { email: 'bert-biz@example.test' })).status === 201, 'Bert asks for a place');
  await A.send('Page.bringToFront');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    await A.go('/beheer?tab=inrichten&view=spotify');
    check(await A.until(`const f=document.querySelector('#admSpotify [data-spa-tiers]');return f?.offsetWidth>0&&f.querySelector('[value=personal]').checked&&!!document.querySelector('#admSpotify [data-spa-seats]')&&document.querySelector('#admSpotify [data-spa-features]').textContent.includes('niet-commercieel')`, 10000),
      `${w}: Beheer offers Soort app bij Spotify, Persoonlijk chosen, with seats`, await text(A, '#admSpotify'));
    check(await fits(A, '#admSpotify'), `${w}: the tier choice fits`);
    if (shots) { await into(A, '#admSpotify [data-spa-tiers]'); await sleep(150); await A.shot(`${shots}/spotify-tier-personal-${w}.png`) }
  }
  await A.click('#admSpotify [data-spa-tier][value=business]');
  check(await A.until(`const d=document.querySelector('dialog.dlg[open]');return !!d&&d.textContent.includes('Spotify Business instellen?')&&d.textContent.includes('Openstaande aanvragen')`), 'Business asks first and says open requests are completed');
  await A.click('dialog.dlg[open] button[value=ok]');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h); await sleep(200);
    check(await A.until(`const c=document.querySelector('#admSpotify');return !!c&&c.querySelector('[data-spa-tier][value=business]')?.checked&&!c.querySelector('[data-spa-seats]')&&!c.querySelector('[data-spa-request]')
      &&c.querySelector('[data-spa-limit]').textContent.includes('zonder gebruikerslijst en zonder maximum')&&!c.querySelector('[data-spa-features]').textContent.includes('niet-commercieel')&&c.querySelector('[data-spa-used]').textContent.trim()==='Gekoppeld: 1'`, 8000),
      `${w}: Business: no seat field, no requests, texts rewritten, Gekoppeld: 1`, await text(A, '#admSpotify'));
    check(await fits(A, '#admSpotify'), `${w}: the Business card fits`);
    if (shots) { await into(A, '#admSpotify [data-spa-tiers]'); await sleep(150); await A.shot(`${shots}/spotify-tier-business-${w}.png`) }
  }
  check((await call(A, 'GET', '/api/admin/spotify/slots')).j?.length === 0, 'Business completed the open request, its address erased');
  // Bert is told he can link, and links past the old cap without a place.
  await B.send('Page.bringToFront');
  await B.go('/liedjes');
  await bell(B, 'Je kunt je Spotify-account nu koppelen');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await B.size(w, h);
    await B.go('/ik/instellingen#diensten');
    check(!!await reachable('link') && await B.ev(`const c=document.getElementById('sre-spotify');return !c.querySelector('[data-sp=ask]')&&!c.querySelector('[data-sp-pending]')&&!c.textContent.includes('Plekken')`),
      `${w}: Business: Spotify koppelen open, no Spotify-toegang vragen, no seat count`, await text(B, '#ikSettings [data-field=spotify]'));
    check(await fits(B, '#ikSettings [data-field=spotify]'), `${w}: the member card fits under Business`);
    if (shots) { await into(B, '#ikSettings [data-field=spotify]'); await sleep(150); await B.shot(`${shots}/spotify-tier-member-${w}.png`) }
  }
  // Spotify still says "not on the user list": ask the administrator, no place.
  await fake(B, '?cmd=refuse&as=plain');
  await B.ev(`document.querySelector('#sre-spotify [data-sp=link]').click()`);
  check(await B.until(`const n=document.querySelector('[data-sp-why=weigert]');return n?.offsetWidth>0&&n.textContent.includes('Vraag de beheerder')&&!document.querySelector('#sre-spotify [data-sp=ask]')`, 12000),
    'Business, refused for the user list: the card says ask the administrator, no Spotify-toegang vragen', await text(B, '#ikSettings [data-field=spotify]'));
  await fake(B, '?cmd=refuse&as=');
  await A.send('Page.bringToFront');
  await A.go('/beheer?tab=inrichten&view=spotify');
  check(await A.until(`const s=document.querySelector('#admSpotify [data-spa-stale]');return s?.offsetWidth>0&&s.textContent.includes('Business')&&s.textContent.includes('Persoonlijk')&&!!document.querySelector('#admSpotify [data-spa-refused] [data-reason=plek]')`, 10000),
    'Beheer: Business is not shown as fact while Spotify refuses for the user list', await text(A, '#admSpotify'));
  if (shots) { await into(A, '#admSpotify [data-spa-stale]'); await sleep(150); await A.shot(`${shots}/spotify-tier-stale-1440.png`) }
  await B.send('Page.bringToFront');
  await B.go('/ik/instellingen#diensten');
  await B.ev(`document.querySelector('#sre-spotify [data-sp=link]').click()`);
  check(await B.until(`return !!document.querySelector('[data-sp-state=linked]')`, 12000), 'Business: Bert links beyond the one seat');
  check((await call(B, 'GET', '/api/spotify')).j?.tier === 'business' && (await call(A, 'GET', '/api/admin/spotify')).j?.used === 2, 'two links on one seat under Business');
  // Back to Persoonlijk: no confirm, the seat field returns and says it is over.
  await A.send('Page.bringToFront');
  await A.go('/beheer?tab=inrichten&view=spotify');
  await A.until(`return !!document.querySelector('#admSpotify [data-spa-tier][value=personal]')`, 8000);
  await A.click('#admSpotify [data-spa-tier][value=personal]');
  check(await A.until(`const c=document.querySelector('#admSpotify');return !!c.querySelector('[data-spa-seats]')&&c.querySelector('[data-spa-used]').textContent.includes('2 van 1')&&c.querySelector('[data-spa-over]')?.offsetWidth>0&&!c.querySelector('[data-spa-stale]')`, 8000),
    'Persoonlijk again: seats back, 2 of 1 and why that is over', await text(A, '#admSpotify'));
  check((await call(B, 'DELETE', '/api/spotify/link')).status === 204, 'Bert unlinks');
  adm = (await call(A, 'GET', '/api/admin/spotify')).j;
  check((await call(A, 'PUT', '/api/admin/spotify', { rev: adm.rev, seats: 5 })).status === 200, 'five seats again');
  // ---- Toon en mix (E42): Spotify cannot slow down or transpose; one tap
  // to the band's own recording of this song when there is one ----
  // A real pointer tap at the control's centre, as a musician taps it: the
  // control must be the topmost element there (no overlay, toast or panel).
  const tap = async (sel, what) => {
    const at = await A.until(`const b=document.querySelector(${JSON.stringify(sel)});if(!b?.offsetWidth)return false;
      b.scrollIntoView({block:'nearest',behavior:'instant'});
      const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,top=document.elementFromPoint(x,y);
      return {x,y,hit:b.contains(top),top:top?(top.id?'#'+top.id:'')+' '+top.tagName+'.'+top.className+' '+(top.textContent||'').trim().slice(0,60):'none'}`, 6000);
    check(at?.hit, `${what}: nothing covers it at its centre`, at);
    if (!at) return;
    for (const type of ['mousePressed','mouseReleased']) await A.send('Input.dispatchMouseEvent',{ type, x:at.x, y:at.y, button:'left', clickCount:1 });
  };
  // The hint and its button read as one line of text: no stretched gap above
  // the line that holds the button (the button sits on the text's centre line).
  const tidy = sel => A.ev(`const p=document.querySelector(${JSON.stringify(sel)}),b=p?.querySelector('button');if(!p||!b)return 'missing';
    const w=document.createTreeWalker(p,NodeFilter.SHOW_TEXT),rects=[];let n;
    while((n=w.nextNode())){if(b.contains(n)||!n.textContent.trim())continue;const r=document.createRange();r.selectNodeContents(n);rects.push(...[...r.getClientRects()].filter(x=>x.width>1))}
    const tops=[...new Set(rects.map(r=>Math.round(r.top)))].sort((a,c)=>a-c),lh=parseFloat(getComputedStyle(p).fontSize)*1.7;
    const gaps=tops.slice(1).map((t,i)=>t-tops[i]),br=b.getBoundingClientRect(),last=rects.filter(r=>Math.round(r.top)===tops.at(-1));
    const lastMid=last.length?(last[0].top+last[0].bottom)/2:0,beside=last.some(r=>Math.abs(r.top-br.top)<br.height&&r.right<=br.left+1);
    return gaps.every(g=>g<=lh)&&(!beside||Math.abs(lastMid-(br.top+br.bottom)/2)<=3)?true:JSON.stringify({tops,gaps,lh,lastMid,btn:[br.top,br.bottom]})`);
  const mixSheet = async () => {
    await A.go('/liedjes/' + zon);
    await sources(A);
    await A.until(`return !!document.querySelector('#sourceLinks a.srcchip')`, 8000);
    await A.click('#sourceLinks a.srcchip');
    const dock = `return JSON.stringify({src:document.getElementById('dkSrc')?.innerHTML.slice(0,300),prac:document.getElementById('dkPrac')?.outerHTML.slice(0,400),media:document.getElementById('dkMedia')?.innerHTML.slice(0,200),now:document.getElementById('recNow')?.className})`;
    check(await A.until(`return document.querySelector('#recNow.np-along [data-src=m0]')?.getAttribute('aria-pressed')==='true'&&!!document.querySelector('#dkPrac:not([hidden]) [data-pitch]:not([hidden])')`, 8000),
      'Meespelen plays Zonnebloem from Spotify, with Toon en mix', await A.ev(dock));
    await tap('#dkPrac [data-pitch]', 'Toon en mix in the dock');
    if (!await A.until(`return !!document.querySelector('#pitchDialog[open]')`, 6000)) {
      check(false, 'Toon en mix opens', await A.ev(dock));
      if (shots) await A.shot(`${shots}/spotify-mix-fail.png`);
    }
  };
  await mixSheet();
  check(await A.until(`const b=pitchDialog.querySelector('[data-tm-alt]');return pitchDialog.textContent.includes('Spotify laat het tempo niet aanpassen')&&b?.dataset.tmAlt==='file'&&b.textContent.includes('Bestand')`),
    'no recording of the song yet: the note offers a file from this device', await text(A, '#pitchDialog'));
  await A.click('#pitchDialog [data-close-pitch]');
  await A.click('#recNow.np-along [data-a=close]');
  const orig = await A.ev(`const rate=8000,n=rate*3,data=new Int16Array(n);for(let i=0;i<n;i++)data[i]=Math.round(8000*Math.sin(2*Math.PI*440*i/rate));
    const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
    tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
    v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);b.set(new Uint8Array(data.buffer),44);
    const h={'Content-Type':'application/json','X-Akkoord':'1'};
    let r=await (await fetch('/api/recordings',{method:'POST',headers:h,body:JSON.stringify({name:'Zonnebloem origineel',kind:'original',song:${zon},day:'2026-12-20',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}});return r.id`);
  check(orig > 0, 'setup: an Origineel of Zonnebloem', orig);
  await A.until(`const r=await (await fetch('/api/recordings/${orig}')).json();return r.state&&r.state!=='uploading'`, 20000);
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    await mixSheet();
    check(await A.until(`const b=pitchDialog.querySelector('[data-tm-alt]');return b?.dataset.tmAlt==='t${orig}'&&b.textContent.includes('Origineel')`, 8000),
      `${w}: the Spotify note offers the band's Origineel of this song`, await text(A, '#pitchDialog'));
    check(await A.ev(`const b=document.querySelector('#dkRateNote [data-rate-alt]');return !!b&&b.dataset.rateAlt==='t${orig}'`), `${w}: the dock's speed note offers the same Origineel`, await text(A, '#dkRateNote'));
    check(await fits(A, '#pitchDialog'), `${w}: Toon en mix fits`);
    const even = await tidy('#pitchDialog .tmAlt');
    check(even === true, `${w}: the Origineel hint and its Speel button sit on even lines`, even);
    if (shots) await A.shot(`${shots}/spotify-mix-alt-${w}.png`);
    await A.click('#pitchDialog [data-tm-alt]');
    check(await A.until(`return !document.querySelector('#pitchDialog[open]')&&document.querySelector('#recNow.np-along [data-src=t${orig}]')?.getAttribute('aria-pressed')==='true'&&!!document.getElementById('plAudio')`, 8000),
      `${w}: one tap plays the Origineel in the dock`, await A.ev(`return document.getElementById('dkSrc')?.innerHTML.slice(0,400)`));
    await tap('#dkPrac [data-pitch]', `${w}: Toon en mix after the Origineel`);
    check(await A.until(`return !!document.querySelector('#pitchDialog[open]')&&!!pitchDialog.querySelector('[data-tm-rate="0.75"]')&&!!pitchDialog.querySelector('[data-key-step="1"]')&&!pitchDialog.querySelector('[data-tm-alt]')`, 6000),
      `${w}: the Origineel can go slower and change key`, await text(A, '#pitchDialog'));
    await A.click('#pitchDialog [data-close-pitch]');
    await A.click('#recNow.np-along [data-a=close]');
  }
  // ---- a set run that continues with whole songs (E41) ----
  // Luisteren on the setlist: Zonnebloem and Oude Haven have a Spotify track
  // and no band take, Pauze-jam has neither. Choosing Spotify once is the
  // member's act; the run then goes on by itself when a track ends.
  await fake(A, '?wake=Testtelefoon');
  await fake(A, '?cmd=length&ms=6000');
  const menuSel = '.ctx[role=menu]';
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    await A.go('/setlijsten/' + set.id);
    await A.until(`return !!document.querySelector('#lMain [data-a=listen]')&&document.querySelectorAll('#lItems > li[data-i]').length===3`, 10000);
    let taps = 0;
    await A.click('#lMain [data-a=listen]'); taps++;
    check(await A.until(`const m=document.querySelector(${JSON.stringify(menuSel)});return !!m&&m.textContent.includes('Hoe wil je de set horen?')`, 8000), `${w}: Luisteren asks how to hear the set`, await text(A, menuSel));
    const opts = await A.ev(`return [...document.querySelectorAll('${menuSel} button[data-a^=listen-]')].map(b=>b.dataset.a+'|'+b.textContent)`);
    check(opts.length === 1 && opts[0].startsWith('listen-fill|Alles via je Spotify') && opts[0].includes('2 hele nummers via Spotify') && opts[0].includes('1 zonder geluid'), `${w}: no takes, so one way: Alles via je Spotify, two whole tracks, one without sound`, opts);
    check(await A.ev(`const m=document.querySelector('${menuSel}'),r=m.getBoundingClientRect(),b=m.querySelector('button[data-a^=listen-]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&b.height>=44&&b.bottom<=innerHeight+1&&m.querySelectorAll('[role=menuitem]').length===1&&document.documentElement.scrollWidth<=innerWidth+1`), `${w}: the choice fits and is a full tap target`);
    check((await fake(A)).playing === false, `${w}: nothing asked of Spotify before the choice`, await fake(A));
    if (shots) await A.shot(`${shots}/spotify-setrun-choice-${w}.png`);
    await A.click(`${menuSel} [data-a=listen-fill]`); taps++;
    check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.playing&&f.track==='1111111111AAAAAAAAAAAA'&&f.device==='phone1'`, 12000), `${w}: one more tap and Zonnebloem plays whole on the phone`, await fake(A));
    check(await A.until(`return document.getElementById('toast').textContent.includes('2 hele nummers via Spotify')&&document.getElementById('toast').textContent.includes('1 zonder geluid')`, 6000), `${w}: the toast says what is queued`, await text(A, '#toast'));
    const vias = await A.ev(`return [...document.querySelectorAll('#lItems > li[data-i]')].map(li=>li.querySelector('.listen-via strong')?.textContent||'')`);
    check(vias[0].includes('Spotify, heel nummer') && vias[2].includes('Spotify, heel nummer') && vias[1].includes('Geen opname'), `${w}: the rows say Spotify for the two tracks; only Pauze-jam is a gap`, vias);
    check(await A.until(`return (document.getElementById('recMiniT')?.textContent||'').includes('1/2')`, 6000), `${w}: the mini player shows 1/2`, await text(A, '#recMiniT'));
    if (shots) await A.shot(`${shots}/spotify-setrun-playing-${w}.png`);
    check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.playing&&f.track==='2222222222BBBBBBBBBBBB'`, 15000), `${w}: Zonnebloem ends and Oude Haven plays by itself`, await fake(A));
    check(await A.until(`return (document.getElementById('recMiniT')?.textContent||'').includes('2/2')`, 6000), `${w}: the mini player moves to 2/2`, await text(A, '#recMiniT'));
    check(taps === 2, `${w}: the whole set in 2 taps (leider-set-spotify)`, taps);
    check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return !f.playing`, 15000) && (await fake(A)).track === '2222222222BBBBBBBBBBBB', `${w}: the run stops after the last song`, await fake(A));
    await sleep(1500);
    check((await fake(A)).playing === false, `${w}: nothing starts again after the end`, await fake(A));
    await A.ev(`(document.querySelector('#recMini:not([hidden]) [data-m=x]')||document.querySelector('#recNow.np-along [data-a=close]'))?.click()`);
  }
  // A pause by the member is not the end: the run waits.
  await A.size(1440, 900);
  await A.go('/setlijsten/' + set.id);
  await A.until(`return !!document.querySelector('#lMain [data-a=listen]')`, 10000);
  await A.click('#lMain [data-a=listen]');
  await A.until(`return !!document.querySelector('${menuSel} [data-a=listen-fill]')`, 8000);
  await A.click(`${menuSel} [data-a=listen-fill]`);
  await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.playing&&f.track==='1111111111AAAAAAAAAAAA'`, 12000);
  await sleep(1200);
  await A.ev(`document.getElementById('dkPlay').click()`);
  check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return !f.playing`, 6000), 'pause from the mini player pauses Spotify', await fake(A));
  await sleep(7000);
  const held = await fake(A);
  check(!held.playing && held.track === '1111111111AAAAAAAAAAAA', 'a paused song does not move the run on', held);
  await A.ev(`(document.querySelector('#recMini:not([hidden]) [data-m=x]')||document.querySelector('#recNow.np-along [data-a=close]'))?.click()`);

  // Podium: start Spotify once on the first song; every next song of the run
  // gets its own Spotify track ready, one tap to play (was: source, start per song).
  const turn = k => A.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await fake(A, '?cmd=reset');
    await fake(A, '?wake=Testtelefoon');
    await A.size(w, h);
    await A.go('/setlijsten/' + set.id);
    await A.until(`return !!document.querySelector('#lMain [data-a=playall]')`, 10000);
    await A.click('#lMain [data-a=playall]');
    check(await A.until(`const s=document.getElementById('stageSrc');return !stage.hidden&&stageQ.textContent.startsWith('1/3')&&s&&!s.hidden`, 10000), `Podium ${w}: Zonnebloem with its source on the stage bar`, await text(A, '#stageSrc'));
    check((await fake(A)).playing === false, `Podium ${w}: nothing asked of Spotify before the member plays`);
    if (w === 1440) {
      // The member last played the band's Origineel of Zonnebloem (Toon en
      // mix, above): Podium offers that own pick first and asks Spotify
      // nothing. Choosing the Spotify track in the player once makes it this
      // run's source and this song's pick.
      check(await A.until(`return document.getElementById('stageSrc').textContent.includes('Origineel')`, 6000), `Podium ${w}: the member's own pick, the Origineel, comes first`, await text(A, '#stageSrc'));
      await A.click('#stageSrc [data-ss=name]');
      await A.until(`return !document.querySelector('#recNow.np-along').classList.contains('np-folded')`, 6000);
      await A.ev(`if(document.getElementById('dkSrc')?.hidden)document.querySelector('#recNow.np-along [data-a=sources]')?.click()`);
      check(await A.until(`return !!document.querySelector('#dkSrc [data-src=m0]')`, 6000), `Podium ${w}: the player lists Zonnebloem's Spotify track`, await A.ev(`return document.getElementById('dkSrc')?.innerHTML.slice(0,300)`));
      await A.click('#dkSrc [data-src=m0]');
      check(await A.until(`return !!document.querySelector('#dkMedia [data-sp-via=connect]')&&document.getElementById('stageSrc').textContent.includes('Spotify')`, 10000), `Podium ${w}: picking Spotify readies the whole song on the member's device`, await text(A, '#dkMedia'));
      check((await fake(A)).playing === false, `Podium ${w}: the pick itself plays nothing`);
      await A.click('#stageSrc [data-ss=name]');
    } else {
      check(await A.until(`return document.getElementById('stageSrc').textContent.includes('Spotify')`, 6000), `Podium ${w}: Zonnebloem's pick is now its Spotify track`, await text(A, '#stageSrc'));
    }
    await A.click('#stageSrc [data-ss=play]');
    check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.playing&&f.track==='1111111111AAAAAAAAAAAA'`, 12000), `Podium ${w}: one tap plays Zonnebloem whole`, await fake(A));
    await turn('ArrowRight');
    check(await A.until(`return stageQ.textContent.startsWith('2/3')`, 6000) && await A.until(`return !(await (await fetch('/fake-spotify/player')).json()).playing`, 6000), `Podium ${w}: turning to Pauze-jam stops Zonnebloem`, await fake(A));
    await turn('ArrowRight');
    check(await A.until(`return stageQ.textContent.startsWith('3/3')&&!!document.querySelector('#dkMedia [data-sp-via=connect]')&&!document.getElementById('stageSrc').hidden`, 10000), `Podium ${w}: Oude Haven has its Spotify track ready by itself`, await text(A, '#dkMedia'));
    check((await fake(A)).playing === false, `Podium ${w}: ready, not playing: the member starts it`);
    await A.click('#stageSrc [data-ss=play]');
    check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.playing&&f.track==='2222222222BBBBBBBBBBBB'`, 12000), `Podium ${w}: one tap plays Oude Haven whole`, await fake(A));
    if (shots) await A.shot(`${shots}/spotify-setrun-podium-${w}.png`);
    await A.click('#stageSrc [data-ss=play]');
    await A.until(`return !(await (await fetch('/fake-spotify/player')).json()).playing`, 6000);
    await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
    await A.ev(`document.querySelector('#recNow.np-along [data-a=close]')?.click()`);
  }
  // O29 with E41: a whole Spotify song that ends on Podium leaves the page
  // where it is; the member turns to the next song, as with every other
  // page turn on Spotify.
  await A.size(1440, 900);
  await fake(A, '?cmd=reset');
  await fake(A, '?wake=Testtelefoon');
  await fake(A, '?cmd=length&ms=5000');
  await A.go('/setlijsten/' + set.id);
  await A.until(`return !!document.querySelector('#lMain [data-a=playall]')`, 10000);
  await A.click('#lMain [data-a=playall]');
  await A.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/3')&&document.getElementById('stageSrc').textContent.includes('Spotify')`, 10000);
  await A.click('#stageSrc [data-ss=play]');
  check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.playing&&f.track==='1111111111AAAAAAAAAAAA'`, 12000), 'Podium: a short whole Zonnebloem plays', await fake(A));
  check(await A.until(`return !(await (await fetch('/fake-spotify/player')).json()).playing`, 12000), 'Podium: Zonnebloem ends by itself', await fake(A));
  await sleep(2500);
  check(await A.ev(`return stageQ.textContent.startsWith('1/3')`) && (await fake(A)).playing === false,
    'Podium: the ended Spotify song does not turn the page by itself (O29)', await A.ev(`return stageQ.textContent`));
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
  await A.ev(`document.querySelector('#recNow.np-along [data-a=close]')?.click()`);
  await A.size(1440, 900);
  await fake(A, '?cmd=reset');

  // Leading Samen on Podium (the rehearsal room): the leader starts Spotify
  // once, the next song with a track is ready on the leader's device after the
  // turn, and the silent follower's phone asks Spotify nothing.
  await fake(A, '?cmd=reset');
  await fake(A, '?wake=Testtelefoon');
  await A.size(1440, 900);
  await A.go('/setlijsten/' + set.id);
  await A.until(`return !!document.querySelector('#lMain [data-a=playall]')`, 10000);
  await together(A, 'Samen starten');
  check(await A.until("return samen.dataset.mode==='lead'"), 'room: the laptop leads');
  await B.size(390, 844);
  await B.send('Page.bringToFront');
  await B.go('/liedjes');
  check(await B.until("return samen.dataset.mode==='invite'", 10000), 'room: the phone is invited');
  await together(B, 'Stil volgen');
  // Playback calls only (token, player, devices): the set page's read of the
  // band's shared playlist (E42) is no request to play.
  await B.ev(`window.playbackRequests=[];const previous=window.fetch;window.fetch=(url,options)=>{
    if(['/api/spotify/play/','/api/spotify/player'].some(p=>String(url).includes(p)))playbackRequests.push(String(url));
    return previous(url,options)
  }`);
  await A.send('Page.bringToFront');
  await A.click('#lMain [data-a=playall]');
  check(await A.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/3')&&!document.getElementById('stageSrc').hidden`, 10000), 'room: Podium opens on Zonnebloem for the leader');
  check(await B.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/3')`, 10000), 'room: the follower sees Zonnebloem');
  await A.click('#stageSrc [data-ss=play]');
  check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.playing&&f.track==='1111111111AAAAAAAAAAAA'`, 12000), 'room: one tap plays Zonnebloem whole on the leader\'s Spotify', await fake(A));
  await turn('ArrowRight');
  check(await B.until(`return stageQ.textContent.startsWith('2/3')`, 8000), 'room: the leader\'s turn reaches the follower');
  check(await A.until(`return !(await (await fetch('/fake-spotify/player')).json()).playing`, 6000), 'room: turning to Pauze-jam stops Zonnebloem', await fake(A));
  await turn('ArrowRight');
  check(await A.until(`return stageQ.textContent.startsWith('3/3')&&!!document.querySelector('#dkMedia [data-sp-via=connect]')`, 10000), 'room: Oude Haven is ready on the leader\'s Spotify', await text(A, '#dkMedia'));
  check((await fake(A)).playing === false, 'room: ready, not playing until the leader taps');
  await A.click('#stageSrc [data-ss=play]');
  check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.playing&&f.track==='2222222222BBBBBBBBBBBB'`, 12000), 'room: one tap plays Oude Haven whole', await fake(A));
  const quiet = await B.ev("return {asks:playbackRequests,audio:!!document.getElementById('plAudio'),playing:[...document.querySelectorAll('audio,video')].filter(x=>!x.paused).map(x=>x.id||x.src.slice(0,80)),dock:document.getElementById('recNow')?.className||'',src:document.getElementById('stageSrc')?.textContent||''}");
  check(!quiet.asks.length && !quiet.audio && !quiet.playing.length, 'room: the silent follower neither plays nor asks Spotify anything', quiet);
  await A.click('#stageSrc [data-ss=play]');
  await A.until(`return !(await (await fetch('/fake-spotify/player')).json()).playing`, 6000);
  await together(A, 'Stoppen');
  check(await A.until("return samen.dataset.mode!=='lead'"), 'room: the session ends');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
  await A.ev(`document.querySelector('#recNow.np-along [data-a=close]')?.click()`);
  await B.ev(`document.getElementById('stageX')?.click()`);
  await fake(A, '?cmd=reset');

  // Band takes first, the rest via Spotify: a take of Zonnebloem plays, ends,
  // and Oude Haven follows whole through Spotify by itself.
  const takeOf = await A.ev(`const headers={'Content-Type':'application/json','X-Akkoord':'1'};
    const data=new Uint8Array(44+5*16000),v=new DataView(data.buffer);
    const tag=(i,s)=>data.set(new TextEncoder().encode(s),i), u=(i,n)=>v.setUint32(i,n,true);
    tag(0,'RIFF');u(4,data.length-8);tag(8,'WAVEfmt ');u(16,16);u(20,65537);
    u(24,8000);u(28,16000);u(32,1048578);tag(36,'data');u(40,data.length-44);
    const r=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({name:'Repetitie',day:'2026-12-17',type:'audio/wav',size:data.length})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers,body:data});
    await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers});
    let src;
    for(let i=0;i<150;i++){src=await(await fetch('/api/recordings/'+r.id)).json();if(src.state!=='uploading'&&!(src.jobs||[]).some(j=>j.state==='queued'||j.state==='running'))break;await new Promise(x=>setTimeout(x,100))}
    const up=await (await fetch('/api/recordings/'+r.id,{method:'PUT',headers,body:JSON.stringify({name:src.name,day:src.day,part:src.part,state:'draft',rev:src.rev,duration:5,chapters:[{start:0,end:5,song:${zon}}],skips:[]})})).json();
    const pub=await fetch('/api/recordings/'+r.id+'/publish',{method:'POST',headers,body:JSON.stringify({rev:up.rev})});
    return pub.status`);
  check(takeOf === 200, 'a band take of Zonnebloem is published', takeOf);
  check(await A.until(`return (await (await fetch('/api/recordings')).json()).some(r=>r.take&&r.state!=='uploading')`, 15000), 'the take is in the library');
  await fake(A, '?cmd=reset');
  await fake(A, '?wake=Testtelefoon');
  await fake(A, '?cmd=length&ms=6000');
  await A.size(1440, 900);
  await A.go('/setlijsten/' + set.id);
  await A.until(`return !!document.querySelector('#lMain [data-a=listen]')&&document.querySelectorAll('#lItems > li[data-i]').length===3`, 10000);
  await A.click('#lMain [data-a=listen]');
  await A.until(`return !!document.querySelector('${menuSel} [data-a^=listen-]')`, 8000);
  const mixed = await A.ev(`return [...document.querySelectorAll('${menuSel} button[data-a^=listen-]')].map(b=>b.dataset.a+'|'+b.textContent)`);
  check(mixed.length === 3 && mixed[0].startsWith('listen-fill|Band-takes, de rest via Spotify') && mixed[0].includes('1 take · 1 heel nummer via Spotify · 1 zonder geluid')
    && mixed[1].startsWith('listen-spotify|Alles via je Spotify') && mixed[2].startsWith('listen-takes|Alleen band-takes') && mixed[2].includes('2 zonder geluid'),
    'with a take: Band-takes, de rest via Spotify first, then Alles via je Spotify and Alleen band-takes, each saying what plays', mixed);
  if (shots) await A.shot(`${shots}/spotify-setrun-mixed-1440.png`);
  await A.click(`${menuSel} [data-a=listen-fill]`);
  check(await A.until(`const a=document.getElementById('plAudio');return !!a&&!a.paused&&(document.getElementById('recMiniT')?.textContent||'').includes('1/2')`, 10000)
    && !(await fake(A)).playing, 'the band take of Zonnebloem plays first; Spotify is not asked yet', await fake(A));
  check(await A.until(`const f=await (await fetch('/fake-spotify/player')).json();return f.playing&&f.track==='2222222222BBBBBBBBBBBB'&&f.device==='phone1'`, 20000), 'after the take, Oude Haven plays whole via Spotify by itself', await fake(A));
  const rowsNow = await A.ev(`return [...document.querySelectorAll('#lItems > li[data-i]')].map(li=>li.querySelector('.listen-via strong')?.textContent||'')`);
  check(!rowsNow[0].includes('Spotify') && rowsNow[2].includes('Spotify, heel nummer'), 'the rows say take for Zonnebloem and Spotify for Oude Haven', rowsNow);
  await A.ev(`(document.querySelector('#recMini:not([hidden]) [data-m=x]')||document.querySelector('#recNow.np-along [data-a=close]'))?.click()`);
  await fake(A, '?cmd=reset');
  check(hits.every(u => u.startsWith('https://sdk.scdn.co/spotify-player.js') || u.startsWith('https://open.spotify.com/embed/')), 'the attribution asks no other Spotify host (no cover art, no CDN)', hits);

  // Unlinked: no token any more.
  check((await call(A, 'DELETE', '/api/spotify/link')).status === 204, 'unlink');
  const tk = await call(A, 'GET', '/api/spotify/play/token');
  check(tk.status === 409 && tk.j?.relink, 'after unlinking, no token', tk);
} catch (e) {
  check(false, 'exception: ' + (e?.stack || e));
}
finish();
