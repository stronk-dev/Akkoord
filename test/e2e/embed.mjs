// Browser test of the embedded YouTube and Spotify players (AGENTS rule 5):
// the source chip under the title, the docked player, the transport and
// section follow driven by the player's clock, the stage's source control, the
// remembered pick, failure states with "Openen in nieuw tabblad", the YouTube
// host choice (youtube-nocookie.com or youtube.com), the setting that switches embeds off, and that nothing goes to YouTube or Spotify for a
// song without a link or with the setting off.
// The listening volume: YouTube gets it via setVolume/mute (capped at 100 %),
// Spotify (no volume in its API) shows the control disabled.
// No network: every request to a YouTube/Spotify host is intercepted (CDP
// Fetch) and answered with a stub of the provider's API (a fake YT.Player and
// onSpotifyIframeApiReady that emit state events), or failed on purpose.
// usage: node test/e2e/embed.mjs <baseURL> <invite>
import { sources } from './song-actions.mjs';
import { page as newPage, sleep, check, finish, listeners } from './cdp.mjs';
const [BASE, INVITE] = process.argv.slice(2);

const YT_ID = 'dQw4w9WgXcQ', SP_ID = '4uLU6hMCjMI75M1A2tKUQC';
const SONG = `Title: Insluiten
Key: C
Tempo: 120
Time: 4/4
Link: https://music.youtube.com/watch?v=${YT_ID}
Link: https://open.spotify.com/track/${SP_ID}

[Intro @0:00]
C   G

[Refrein @0:10]
F       G
la la la

[Couplet @0:20]
Am      F
lo lo lo
`;
const BARE = `Title: Zonder link
Tempo: 100

[Couplet]
C G
la la
`;
const BLOCKED = `Title: Niet insluitbaar
Link: https://youtu.be/Blocked_150

[Couplet @0:00]
C G
la la
`;

// The IFrame API as YouTube documents it: YT.Player on an existing iframe, onReady,
// onStateChange (1 playing, 2 paused), onError (150 for the blocked video), the clock.
const YT_STUB = `(function(){
  var log = window.__yt = { calls: [], players: [] };
  function Player(el, o) {
    var p = this; p.el = el; p.o = o; p.t = 0; p.s = -1; log.players.push(p);
    p.iv = setInterval(function(){ if (p.s === 1) p.t += 0.1*(p.rate||1) }, 100);
    setTimeout(function(){
      o.events.onReady && o.events.onReady({ target: p });
      if (/Blocked_150/.test(el.src)) o.events.onError && o.events.onError({ target: p, data: 150 });
    }, 60);
  }
  Player.prototype.getAvailablePlaybackRates = function(){ return this.allowed || [0.5, 0.75, 1, 1.25] };
  Player.prototype.getPlaybackRate = function(){ return this.rate || 1 };
  Player.prototype.setPlaybackRate = function(rate) {
    log.calls.push('rate:'+rate);
    if (this.ignore) return;
    this.rate=rate; this.o.events.onPlaybackRateChange({data:rate});
  };
  Player.prototype.getCurrentTime = function(){ return this.t };
  Player.prototype.getDuration = function(){ return 200 };
  Player.prototype.getPlayerState = function(){ return this.s };
  Player.prototype.set = function(s){ this.s = s; this.o.events.onStateChange && this.o.events.onStateChange({ target: this, data: s }) };
  Player.prototype.playVideo = function(){ log.calls.push('play'); this.set(1) };
  Player.prototype.pauseVideo = function(){ log.calls.push('pause'); this.set(2) };
  Player.prototype.seekTo = function(t){ log.calls.push('seek:' + Math.round(t)); this.t = t };
  // Volume as the API reports it: a set reaches the frame (and getVolume) a moment later, as with the real postMessage round trip.
  Player.prototype.setVolume = function(v){ var p = this; log.calls.push('vol:' + v); setTimeout(function(){ p.v = v }, 150) };
  Player.prototype.mute = function(){ var p = this; log.calls.push('mute'); setTimeout(function(){ p.m = true }, 150) };
  Player.prototype.unMute = function(){ var p = this; log.calls.push('unmute'); setTimeout(function(){ p.m = false }, 150) };
  Player.prototype.getVolume = function(){ return this.v == null ? 100 : this.v };
  Player.prototype.isMuted = function(){ return !!this.m };
  // The member uses YouTube's own volume control inside the frame (no API call from the page).
  Player.prototype.own = function(v, m){ this.v = v; this.m = !!m };
  Player.prototype.destroy = function(){ log.calls.push('destroy'); clearInterval(this.iv); this.el.remove() };
  window.YT = { Player: Player, PlayerState: { PLAYING: 1, PAUSED: 2 } };
  window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();
})();`;
// The Spotify iFrame API: createController(el, {uri,width,height}, cb), ready,
// playback_update {isPaused,isBuffering,position,duration} in ms; __spDur sets the length (30 s: a preview).
const SP_STUB = `(function(){
  var log = window.__sp = { calls: [], uris: [] };
  var api = { createController: function(el, o, cb){
    log.uris.push(o.uri); log.ready = false;
    var f = document.createElement('iframe'); f.className = 'sp-stub'; f.title = 'Spotify';
    el.replaceWith(f);
    var L = {}, st = { pos: 0, paused: true, dur: window.__spDur || 215000 };
    var emit = function(n, d){ (L[n] || []).forEach(function(fn){ fn({ data: d }) }) };
    var upd = function(){ emit('playback_update', { isPaused: st.paused, isBuffering: false, position: st.pos, duration: st.dur, playingURI: o.uri }) };
    var iv = setInterval(function(){ if (!st.paused) { st.pos += 250; upd() } }, 250);
    var c = {
      addListener: function(n, fn){ (L[n] = L[n] || []).push(fn) },
      play: function(){ log.calls.push('play'); st.paused = false; upd() },
      resume: function(){ log.calls.push('resume'); st.paused = false; upd() },
      pause: function(){ log.calls.push('pause'); st.paused = true; upd() },
      seek: function(s){ log.calls.push('seek:' + s); st.pos = s * 1000; upd() },
      destroy: function(){ log.calls.push('destroy'); clearInterval(iv); f.remove() },
    };
    cb(c);
    setTimeout(function(){ log.ready = true; emit('ready', {}); upd() }, 40);
  } };
  window.onSpotifyIframeApiReady && window.onSpotifyIframeApiReady(api);
})();`;

try {
  const A = await newPage(BASE);
  // Every request to a provider host: recorded, answered by a stub (or failed).
  const hits = []; let failNet = false;
  const PROVIDER = /youtube|youtu\.be|ytimg|googlevideo|spotify|scdn\.co/;
  listeners.add(async m => {
    if (m.method !== 'Fetch.requestPaused' || m.sessionId !== A.sessionId) return;
    const { requestId, request } = m.params, url = request.url;
    if (!PROVIDER.test(new URL(url).hostname)) { A.send('Fetch.continueRequest', { requestId }).catch(() => {}); return }
    hits.push(url);
    if (failNet) { A.send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {}); return }
    const body = url.startsWith('https://www.youtube.com/iframe_api') ? YT_STUB
      : url.startsWith('https://open.spotify.com/embed/iframe-api/v1') ? SP_STUB
      : '<!doctype html><title>embed stub</title><body>embed</body>';
    const type = /iframe_api|iframe-api/.test(url) ? 'text/javascript' : 'text/html';
    A.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: type }], body: Buffer.from(body).toString('base64') }).catch(() => {});
  });
  await A.send('Fetch.enable', { patterns: [{ urlPattern: '*youtube*' }, { urlPattern: '*youtu.be*' }, { urlPattern: '*ytimg*' }, { urlPattern: '*googlevideo*' }, { urlPattern: '*spotify*' }, { urlPattern: '*scdn.co*' }] });

  await A.join(INVITE, 'Speler');
  const mk = b => A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(b)}})})).json()`);
  const s1 = await mk(SONG), s2 = await mk(BARE), s3 = await mk(BLOCKED);
  const now = () => A.ev(`return document.querySelector('#pages .ak-now')?.dataset.seq ?? ''`);
  const countOff = () => A.ev(`const b=document.getElementById('dkCount');if(b?.getAttribute('aria-pressed')==='true')b.click()`);
  const inView = sel => A.ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1`);

  // A song without a link: Meespelen opens, nothing goes to YouTube or Spotify.
  await A.go('/liedjes/' + s2.id);
  await A.until(`return document.querySelector('#sLinks [data-play]')`);
  await A.click('#sLinks [data-play]');
  check(await A.until(`return !!document.querySelector('#recNow.np-along')`), 'no link: Meespelen opens');
  await sleep(500);
  check(hits.length === 0 && !(await A.ev(`return !!document.querySelector('iframe,script[src*="youtube"],script[src*="spotify"]')`)), 'no link: no request to YouTube or Spotify', hits);
  // 17 Dec: a song without a link offers YouTube of Spotify… in the sources.
  await A.ev(`document.getElementById('dkSources')?.getAttribute('aria-expanded')!=='true'&&document.getElementById('dkSources')?.click()`);
  check(await A.until(`return !!document.querySelector('#dkSrc [data-src=addlink]')`), 'no link: Meespelen offers "YouTube of Spotify…"', await A.ev(`return document.getElementById('dkSrc')?.textContent`));
  await A.click('#dkSrc [data-src=addlink]');
  check(await A.until(`return !!document.querySelector('.linkpop #lpUrl')&&!!document.querySelector('.linkpop a[href*="open.spotify.com/search/"]')`), 'it opens Link toevoegen with search on YouTube Music and Spotify (new tab, nothing fetched)');
  check(hits.length === 0, 'still nothing sent to YouTube or Spotify', hits);
  await A.ev(`window.linkCalls=[];const get=window.fetch;
    window.fetch=(url,opt)=>{
      if(url==='/api/song-lookup'){
        linkCalls.push(JSON.parse(opt.body));
        return Promise.resolve(Response.json({results:[{source:'MusicBrainz',title:'Voorbeeld',artist:'Test',youtube:'https://www.youtube.com/watch?v=${YT_ID}'}]}))
      }
      return get(url,opt)
    }`);
  await A.click('#imFind');
  check(await A.until(`return linkCalls.length===1 && !!document.querySelector('#imHits button')`),'Meespelen finds recording links in the dialog');
  await A.click('#imHits button');
  check(await A.until(`return document.querySelector('#lpUrl').value.endsWith('${YT_ID}')`)&&!hits.length,'link preview does not load an embed before permission');
  await A.type('#lpUrl', `https://www.youtube.com/watch?v=${YT_ID}`);
  await A.ev(`document.querySelector('.linkpop form').requestSubmit()`);
  check(await A.until(`return !!document.querySelector('#recNow.np-along #dkMedia iframe.pl-yt')`, 8000), 'the pasted link plays at once in Meespelen', await A.ev(`return document.getElementById('dkMedia')?.innerHTML.slice(0,200)`));
  check(await A.until(`return JSON.stringify(await (await fetch('/api/songs/${s2.id}')).json()).includes('Link: https://www.youtube.com/watch?v=${YT_ID}')`, 6000), 'the link is saved with the song for the band');
  await A.click('#recNow.np-along [data-a=close]');
  hits.length = 0;

  // The song with links: a visible source chip per link, nothing loaded yet.
  await A.size(1366, 860);
  await A.go('/liedjes/' + s1.id);
  await sources(A);
  await A.until(`return document.querySelectorAll('#sourceLinks a.srcchip').length===2`);
  check(await A.ev(`return [...document.querySelectorAll('#sourceLinks a.srcchip')].map(a=>a.textContent.trim()).join('|')`) === 'YouTube Music ▸|Spotify ▸', 'source chips: "YouTube Music ▸" and "Spotify ▸" under the title', await A.ev(`return document.getElementById('sLinks').textContent`));
  check(await inView('#sourceLinks a.srcchip'), 'source chip is visible on screen');
  check(hits.length === 0, 'nothing loads before the chip is used', hits);

  // Offline: the plain message and the way out, without a request.
  await A.send('Network.enable');
  await A.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await A.click('#sourceLinks a.srcchip');
  check(await A.until(`return document.querySelector('#dkMedia .dk-fail')?.textContent.includes('Geen internet')&&!!document.querySelector('#dkMedia .dk-fail a[target=_blank][href*="${YT_ID}"]')`), 'offline: "Geen internet" with Openen in nieuw tabblad');
  check(hits.length === 0 && !(await A.ev(`return document.getElementById('dkHint').hidden`)), 'offline: no request, the manual clock takes over', hits);
  await A.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await A.click('#recNow.np-along [data-a=close]');

  // The API does not load (blocked, no connection): same fallback.
  failNet = true;
  await sources(A);
  await A.click('#sourceLinks a.srcchip');
  check(await A.until(`return document.querySelector('#dkMedia .dk-fail')?.textContent.includes('laadt niet')&&!!document.querySelector('#dkMedia .dk-fail a[target=_blank]')`, 12000), 'API blocked: "laadt niet" with Openen in nieuw tabblad', hits);
  failNet = false;
  await A.click('#recNow.np-along [data-a=close]');

  // YouTube Music, embedded and docked.
  hits.length = 0;
  await sources(A);
  await A.click('#sourceLinks a.srcchip');
  check(await A.until(`return window.__yt?.players.length===1&&document.querySelector('#recNow.np-along #dkMedia iframe.pl-yt')?.src.startsWith('https://www.youtube-nocookie.com/embed/${YT_ID}?')`), 'chip docks the YouTube player (youtube-nocookie, IFrame API)', hits);
  const yr = await A.ev(`const r=document.querySelector('#dkMedia iframe.pl-yt').getBoundingClientRect();return {w:r.width,h:r.height}`);
  check(yr.w >= 200 && yr.h >= 200 && await inView('#recNow.np-along #dkMedia iframe.pl-yt'), 'docked player is on screen, at least 200×200 (YouTube minimum)', yr);
  // W65: below about 520 px YouTube switches to its small mode, where the volume slider that drops from its
  // top-right speaker runs over the play button, the seek bar and Bekijken op YouTube. At 540×304 it clears them.
  const ytFit = `const f=document.querySelector('#dkMedia iframe.pl-yt'),r=f.getBoundingClientRect();
    const moved=[];for(let e=f;e;e=e.parentElement){const c=getComputedStyle(e);if(c.transform!=='none'||c.scale!=='none'||c.rotate!=='none'||(c.zoom&&c.zoom!=='1'))moved.push(e.id||e.className)}
    const at=([x,y])=>document.elementFromPoint(r.left+r.width*x,r.top+r.height*y)===f;
    const top=[[.9,.08],[.95,.04],[.5,.5],[.5,.8],[.1,.72],[.9,.72]],low=[[.1,.95],[.9,.95]];
    return {w:Math.round(r.width),h:Math.round(r.height),moved,hit:top.filter(at).length,of:top.length,low:low.filter(at).length,inView:r.top>=-1&&r.bottom<=innerHeight+1&&r.left>=-1&&r.right<=innerWidth+1}`;
  for (const [w, h] of [[1366, 860], [1024, 768]]) {
    await A.size(w, h); await sleep(300);
    const fit = await A.ev(ytFit);
    check(fit.w >= 540 && fit.h >= 304 && Math.abs(fit.w / fit.h - 16 / 9) < 0.05, `${w}: the docked video is at least 540×304 (16:9), out of YouTube's small mode`, fit);
    check(!fit.moved.length && fit.hit === fit.of, `${w}: nothing scales the frame or covers its speaker, play button, time, seek bar and full screen`, fit);
    // At 768 px high the dock grows about 30 px while it holds a video (leader 24 Dec), so the whole frame shows there too.
    check(fit.low === 2 && fit.inView, `${w}×${h}: the whole frame is in the dock, its bottom row too`, fit);
    const sh = process.env.E2E_SHOTS || process.env.SHOTS;
    if (sh) for (const t of [false, true]) { await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t ? 'dark' : 'light' }] }); await sleep(200); await A.shot(`${sh}/w65-dock-${w}x${h}-${t ? 'dark' : 'light'}.png`) }
    await A.send('Emulation.setEmulatedMedia', { features: [] });
  }
  await A.size(1366, 860);
  check(await A.ev(`return document.querySelector('#dkMedia iframe.pl-yt').referrerPolicy==='strict-origin-when-cross-origin'`), 'the embed sends the origin as referrer (else YouTube error 153)');
  for (let i = 0; i < 50 && !hits.some(u => u.startsWith(`https://www.youtube-nocookie.com/embed/${YT_ID}?`)); i++) await sleep(100); // the frame's request can trail the iframe
  check(hits.some(u => u.startsWith(`https://www.youtube-nocookie.com/embed/${YT_ID}?`)) && hits.every(u => u.startsWith('https://www.youtube.com/iframe_api') || u.startsWith(`https://www.youtube-nocookie.com/embed/${YT_ID}?`)), 'only the API and the video id go to YouTube', hits);
  const shots=process.env.E2E_SHOTS||process.env.SHOTS;
  const shot = async n => { if (shots) await A.shot(`${shots}/${n}.png`) };
  await shot('along-video');
  await A.ev(`window.firstFrame=dkMedia.querySelector('iframe').contentWindow`);
  if(await A.ev("return typeof document.body.moveBefore==='function'")){
    await A.size(1024, 768);
    await A.click('#recNow [data-n=full]');
    check(await A.until(`return !!document.querySelector('#playerFull[open] #dkMedia iframe')&&firstFrame===dkMedia.querySelector('iframe').contentWindow`),'full-screen keeps the original provider window');
    const ff = await A.ev(ytFit);
    check(ff.w >= 540 && ff.h >= 304 && !ff.moved.length && ff.hit === ff.of && ff.low === 2, '1024: full screen gives the video at least 540×304, uncovered', ff);
    await A.size(1366, 860);
    await A.click('#playerFull [data-exit]');
    check(await A.ev(`return firstFrame===dkMedia.querySelector('iframe').contentWindow&&window.__yt.players.length===1`),'leaving full-screen does not recreate the provider');
  }else{
    check(await A.ev("return document.querySelector('#recNow [data-n=full]').hidden"),'no destructive iframe move on older browsers');
  }
  check(await A.ev(`return document.querySelector('#recNow.np-along [data-src=m0]').getAttribute('aria-pressed')==='true'&&document.getElementById('dkHint').hidden`), 'Nu speelt: YouTube Music pressed, synced (no manual hint)');
  const speed = rate => A.ev(`dkRate.value=String(${rate});dkRate.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`return !dkRate.hidden&&[...dkRate.options].map(o=>o.value).join()==='0.5,0.75,1,1.25'`),'YouTube lists this video’s rates only');
  await A.click('#dkPrac [data-pitch]');
  check(await A.until(`return pitchDialog.textContent.includes('YouTube speelt in de originele toonhoogte')&&!pitchDialog.querySelector('[data-cents]')&&[...pitchDialog.querySelectorAll('[data-tm-rate]')].map(b=>b.dataset.tmRate).join()==='0.5,0.75,1,1.25'`),'Toon en mix explains the fixed pitch and offers only this video’s rates');
  await A.click('#pitchDialog [data-key-step="1"]');
  check(await A.until(`return pitchDialog.querySelector('[data-match]')?.textContent.includes('Blad in C')`),'a shifted chart can temporarily follow YouTube');
  await A.click('#pitchDialog [data-match]');
  check(await A.until(`return pitchDialog.querySelector('[data-key]')?.textContent.includes('C ±0')&&pitchDialog.querySelector('[data-match]')?.textContent==='Mijn blad terug'`),'matching uses the original key');
  await A.click('#pitchDialog [data-match]');
  await A.click('#pitchDialog [data-reset-pitch]');
  await A.click('#pitchDialog [data-tm-rate="0.75"]');
  await A.click('#pitchDialog [data-close-pitch]');
  check(await A.ev(`return dkRate.value==='0.75'&&__yt.calls.includes('rate:0.75')`),'YouTube confirms the requested rate');
  await A.ev('__yt.players[0].ignore=true');
  await speed(1.25);
  check(await A.ev(`return dkRate.value==='0.75'`),'an ignored request cannot change the displayed speed');
  await A.ev(`const p=__yt.players[0]; p.ignore=false;p.setPlaybackRate(1);p.allowed=[1];p.set(2)`);
  check(await A.ev(`return dkRate.hidden&&!dkRateNote.hidden&&dkRateNote.textContent.includes('YouTube')`),'fixed-rate video explains the limitation');
  await A.ev(`const p=__yt.players[0]; p.allowed=null;p.set(2)`);
  // The listening volume (listen.ts): YouTube's own volume, capped at 100 % (it cannot boost).
  check(await A.until(`const v=document.querySelector('#dkMus [data-lv]');return v&&!!v.dataset.lvCap&&v.querySelector('.vc-r').max==='100'&&window.__yt.calls.includes('vol:100')&&window.__yt.calls.includes('unmute')`), 'YouTube: the music volume goes to the player (setVolume(100)), its slider capped at 100 %', await A.ev(`return window.__yt.calls`));
  await A.ev(`const r=document.querySelector('#dkMus .vc-r');r.value='40';r.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await A.until(`return window.__yt.calls.includes('vol:40')`), 'YouTube: 40 % is setVolume(40)');
  await A.click('#dkMus [data-lvb]');
  check(await A.until(`return window.__yt.calls.at(-1)==='mute'`), 'YouTube: the speaker mutes the player', await A.ev(`return window.__yt.calls.slice(-3)`));
  await A.click('#dkMus [data-lvb]');
  await A.ev(`document.querySelector('#dkMus .vc-r').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  check(await A.until(`return window.__yt.calls.slice(-2).join()==='vol:100,unmute'`), 'YouTube: unmuted and back to 100 %', await A.ev(`return window.__yt.calls.slice(-4)`));
  // W65: a change in YouTube's own control holds, and the dock's control follows it (the next video starts there too).
  await sleep(400);
  await A.ev(`window.__yt.calls.length=0;__yt.players[0].own(30,false)`);
  check(await A.until(`const l=JSON.parse(localStorage.getItem('akkoord.listen')||'{}');return Math.abs(l.v-0.3)<0.001&&!l.m&&document.querySelector('#dkMus .vc-r').value==='30'`, 3000), "YouTube's own volume (30 %) becomes the listening volume, shown in the dock", await A.ev(`return [localStorage.getItem('akkoord.listen'),document.querySelector('#dkMus .vc-r').value,__yt.calls]`));
  await sleep(1000);
  check(await A.ev(`return !__yt.calls.some(c=>c!=='vol:30'&&/^vol:/.test(c))&&__yt.players[0].getVolume()===30`), "Akkoord does not push YouTube's volume back", await A.ev(`return __yt.calls`));
  await A.ev(`__yt.players[0].own(30,true)`);
  check(await A.until(`return JSON.parse(localStorage.getItem('akkoord.listen')||'{}').m===true&&document.querySelector('#dkMus [data-lvb]').getAttribute('aria-pressed')==='true'`, 3000), "muting in YouTube's own control mutes the dock's control", await A.ev(`return [localStorage.getItem('akkoord.listen'),document.querySelector('#dkMus [data-lvb]')?.outerHTML.slice(0,160)]`));
  await A.ev(`document.querySelector('#dkMus .vc-r').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  check(await A.until(`return __yt.calls.slice(-2).join()==='vol:100,unmute'&&JSON.parse(localStorage.getItem('akkoord.listen')).v===1`), 'back to 100 % from the dock', await A.ev(`return __yt.calls.slice(-4)`));
  await sleep(400);
  await countOff();
  await A.click('#dkPlay');
  check(await A.until(`return window.__yt.calls.includes('play')&&document.getElementById('dkPlay').dataset.on==='true'`), 'transport play → playVideo, shown as playing');
  check(await A.until(`return document.getElementById('dkTime').textContent.endsWith(' / 3:20')`), 'transport shows the player\'s length (3:20)');
  await A.click('#recNow.np-along [data-a=fwd]');
  check(await A.until(`return window.__yt.calls.includes('seek:15')&&document.querySelector('#pages .ak-now')?.dataset.seq==='1'`), 'seek +15 s → seekTo(15), Refrein highlighted', await now());
  await speed(.5);
  await A.click('#dkSec');
  await A.ev(`__yt.players[0].t=20.1`);
  check(await A.until(`return __yt.players[0].t<12&&dkRate.value==='0.5'&&dkSec.getAttribute('aria-pressed')==='true'`),'YouTube loops the selected section on its own slower clock');
  await A.click('#dkSec'); await speed(1);
  await A.ev(`window.__yt.players[0].pauseVideo()`); // paused in the YouTube player itself
  check(await A.until(`return document.getElementById('dkPlay').dataset.on==='false'`), 'pausing in the embed shows as paused in the transport');
  await A.click('#pages [data-seq="2"] .ak-sh');
  check(await A.until(`return window.__yt.calls.includes('seek:20')&&document.querySelector('#pages .ak-now')?.dataset.seq==='2'`), 'tapping a section repeats it from its start in the embed (seekTo(20)), Couplet highlighted', await now());
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='true'`), 'YouTube: one tap on the name repeats that section');
  await A.click('#pages [data-seq="2"] .ak-sh');
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='false'`), 'YouTube: a second tap on the name plays on');
  // J40a: the first tap on a name while paused also started playback (no separate play first).
  check(await A.until(`return window.__yt.players[0].s===1&&document.getElementById('dkPlay').dataset.on==='true'`), 'YouTube: a tap on the name while paused starts playing');
  await A.ev(`window.__yt.players[0].t=9.8`);
  check(await A.until(`return document.querySelector('#pages .ak-now')?.dataset.seq==='1'`), 'the player\'s clock drives section follow');

  // W29 (G25 B7): the reference lane under the YouTube player. A remark over part of the original ("over een deel van
  // youtube") is stored at the original's own time with the link's id (the S80 ref anchor), drawn on the lane, repeats
  // until stopped, and is read under the lane. AGENTS rule 5: nothing new goes to YouTube, the embed is only sought.
  const refHits = hits.length;
  check(await A.until(`return !!document.querySelector('#dkLanes.dk-ref:not([hidden]) .rcl')&&document.querySelector('#dkLanes .rfs form.rcbar textarea')?.placeholder.startsWith('Opmerking bij YouTube Music')`), 'YouTube: the reference lane and its composer sit under the player', await A.ev(`return document.getElementById('dkLanes')?.outerHTML.slice(0,300)`));
  await A.ev(`__yt.players[0].t=40`); await sleep(150);
  await A.click('#dkLanes [data-rf=van]');
  await A.ev(`__yt.players[0].t=48`); await sleep(150);
  await A.click('#dkLanes [data-rf=tot]');
  check(await A.until(`const t=document.querySelector('#dkLanes .rcb2:not([hidden]) .rcst')?.textContent||'';return t.includes('0:40')&&t.includes('0:48')`), 'Van and Tot while it plays make a stretch 0:40–0:48 on the original\'s clock', await A.ev(`return document.querySelector('#dkLanes .rcb2')?.textContent`));
  await A.type('#dkLanes .rfs textarea', 'luister naar de hihat');
  await A.click('#dkLanes .rfs [type=submit]');
  check(await A.until(`return !!document.querySelector('#dkLanes .rcl .rcm.rng')&&/Geplaatst · 0:40(\\.\\d)?–0:48(\\.\\d)?/.test(document.getElementById('toast').textContent)`), 'posted: the stretch is a bar on the lane, the toast says where', await A.ev(`return document.getElementById('toast').textContent`));
  check(await A.until(`return document.querySelector('#dkLanes .rfs textarea').value===''&&document.querySelector('#dkLanes .rfs .rcb2').hidden`), 'the composer is empty again after posting, ready for the next');
  const refItem = await A.ev(`const j=await (await fetch('/api/songs/${s1.id}/comments')).json();return j.items.find(i=>i.body==='luister naar de hihat')`);
  check(refItem?.anchor?.kind === 'ref' && refItem.anchor.link === 'yt:' + YT_ID && Math.abs(refItem.anchor.at - 40) < 0.5 && Math.abs(refItem.anchor.end - 48) < 0.5, 'stored as a ref anchor: the link\'s id and the original\'s times, never a URL', refItem?.anchor);
  check(!JSON.stringify(refItem?.anchor ?? {}).includes('http'), 'the anchor carries no URL');
  await A.ev(`__yt.players[0].t=100`); await sleep(200);
  await A.click('#dkLanes .rcl .rcm.rng');
  check(await A.until(`return document.querySelector('#dkLanes .rcm.rng')?.getAttribute('aria-pressed')==='true'&&__yt.players[0].t>=39.5&&__yt.players[0].t<49&&dkSec.getAttribute('aria-pressed')==='true'`), 'a tap on the stretch repeats 0:40–0:48 in the embed (seekTo), Herhalen on', await A.ev(`return [__yt.players[0].t, __yt.calls.slice(-3)]`));
  check(await A.until(`return /luister naar de hihat/.test(document.querySelector('#dkLanes .rf-now')?.textContent||'')`), 'the remark the playhead is in reads under the lane');
  await A.ev(`__yt.players[0].t=48.4`);
  check(await A.until(`return __yt.players[0].t<45`), 'at its end it goes back to 0:40 (Herhalen tot je stopt)');
  if (shots) {
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await A.size(w, h); await sleep(400);
      await A.ev(`document.getElementById('dkLanes')?.scrollIntoView({block:'center'})`); await sleep(200);
      await shot(`w29-reflane-${w}-${dark ? 'dark' : 'light'}`);
    }
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await A.size(1366, 860); await sleep(300);
  }
  await A.click('#dkLanes .rcl .rcm.rng');
  check(await A.until(`return document.querySelector('#dkLanes .rcm.rng')?.getAttribute('aria-pressed')==='false'&&dkSec.getAttribute('aria-pressed')==='false'`), 'a second tap stops repeating');
  // From the sheet: the remark's written line (a ref remark sits on its section by the @ times) → Speel hier repeats it in the dock.
  check(await A.until(`return !!document.querySelector('#pages .ak-rmn[data-remark="${refItem?.id}"]')`), 'the remark is written on the sheet at its section (by the @ times)');
  await A.click(`#pages .ak-rmn[data-remark="${refItem?.id}"]`);
  check(await A.until(`return /YouTube · 0:40–0:48/.test(document.querySelector('#rmPop:not([hidden]) .rp-anc')?.textContent||'')&&!!document.querySelector('#rmPop [data-rp=play]')`), 'its popover names YouTube 0:40–0:48 and offers Speel hier', await A.ev(`return document.getElementById('rmPop')?.textContent`));
  await A.click('#rmPop [data-rp=play]');
  check(await A.until(`return document.querySelector('#dkLanes .rcm.rng')?.getAttribute('aria-pressed')==='true'&&__yt.players[0].t>=39.5&&__yt.players[0].t<49`), 'Speel hier repeats the stretch in the YouTube player');
  await A.click('#dkLanes .rcl .rcm.rng');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
  // Stopping the repeat pauses, as on a take; the stage checks below expect it playing.
  await A.until(`return document.getElementById('dkPlay').dataset.on==='false'`);
  await A.click('#dkPlay');
  await A.until(`return window.__yt.players[0].s===1`);
  check(hits.length === refHits, 'rule 5: the lane sent nothing new to YouTube', hits.slice(refHits));

  // Stage: the source by name, compact play/pause and time; the player folds away and keeps playing.
  await A.click('#sStage');
  check(await A.until(`const s=document.getElementById('stageSrc');return s&&!s.hidden&&s.textContent.includes('YouTube Music')`), 'stage bar names the source: YouTube Music');
  check(await A.until(`return /\\d:\\d\\d/.test(document.querySelector('#stageSrc .ss-t').textContent)`), 'stage bar shows the time');
  check(await A.until(`const d=document.querySelector('#recNow.np-along');return d.classList.contains('np-folded')&&d.getBoundingClientRect().right<0&&!!d.querySelector('iframe.pl-yt')`), 'stage: the player folds away on entering (off screen, still there)');
  await A.click('#stageSrc [data-ss=name]');
  check(await A.until(`return !document.querySelector('#recNow.np-along').classList.contains('np-folded')&&${'true'}`) && await inView('#recNow.np-along iframe.pl-yt'), 'stage: the name shows the player again');
  await shot('stage-open-dock');
  await A.click('#stageSrc [data-ss=name]');
  check(await A.until(`const d=document.querySelector('#recNow.np-along');return d.classList.contains('np-folded')&&d.getBoundingClientRect().right<0`), 'stage: and folds it away again');
  const t0 = await A.ev(`return window.__yt.players[0].t`); await sleep(500);
  check(await A.ev(`return window.__yt.players[0].t`) > t0 && !(await A.ev(`return window.__yt.calls.includes('destroy')`)), 'folded away, it keeps playing');
  await A.click('#stageSrc [data-ss=play]');
  check(await A.until(`return window.__yt.calls.filter(c=>c==='pause').length>=2&&document.querySelector('#stageSrc [data-ss=play]').dataset.on==='false'`), 'stage pause button pauses the embed');
  await A.click('#stageSrc [data-ss=play]');
  check(await A.until(`return window.__yt.players[0].s===1&&document.querySelector('#stageSrc [data-ss=play]').dataset.on==='true'`), 'stage play button plays it again');
  check(await A.until(`return !!document.querySelector('#stage .ak-now')`), 'stage follows the sections');
  for (const [w, h] of [[390, 844], [820, 1180], [1024, 768], [1366, 860], [1440, 900]]) {
    await A.size(w, h); await sleep(300); await shot('stage-' + w);
    const lay = await A.ev(`const s=document.getElementById('stageSrc').getBoundingClientRect(),x=document.getElementById('stageX').getBoundingClientRect(),n=document.getElementById('stageNav').getBoundingClientRect();
      return {s:[s.left,s.right,s.top,s.bottom],x:[x.left,x.right],n:[n.left,n.right],ok:s.width>0&&s.left>=n.left-1&&s.bottom<=x.top+1&&s.right<=innerWidth}`);
    check(lay.ok && await A.ev(`return stageTools.scrollWidth<=stageTools.clientWidth+1`), `stage ${w}px: the source and controls fit without clipping under Sluiten`, lay);
    if (w === 390) {
      check(await A.ev(`return stageMore.offsetWidth>0&&!stageLay.offsetWidth`), 'secondary stage controls are tucked under More');
      await A.click('#stageMore');
      check(await A.ev(`return stageMore.getAttribute('aria-expanded')==='true'&&stageLay.offsetWidth>0&&stageTune.offsetWidth>0&&stageTools.scrollWidth<=stageTools.clientWidth+1`), 'More reveals layout, tuner and secondary tools without horizontal scrolling');
      await shot('stage-more-'+w);
      await A.click('#stageMore');
    }
  }
  await A.size(1366, 860);
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
  await A.click('#recNow.np-along [data-a=close]');
  check(await A.until(`return !document.querySelector('#recNow.np-along')&&window.__yt.calls.includes('destroy')`), 'closing Meespelen removes the player');

  // Spotify: picked in the dock, remembered for this song on this device.
  await A.click('#sLinks [data-play]');
  await A.until(`return document.querySelector('#recNow.np-along [data-src=m1]')`);
  await A.size(390, 844); await sleep(400); await shot('dock-phone'); await A.size(1366, 860);
  await A.until(`return document.getElementById('dkSrc').hidden`);
  await A.click('#dkSources');
  await A.click('#recNow.np-along [data-src=m1]');
  check(await A.until(`return window.__sp?.uris.at(-1)==='spotify:track:${SP_ID}'&&!!document.querySelector('#dkMedia iframe.sp-stub')`), 'Spotify: the iFrame API controller loads the track uri');
  check(await A.until(`return document.getElementById('dkLanes').hidden&&!document.querySelector('#dkLanes .rcm')`), 'Spotify preview: no reference lane (its 30 s clock is not the original\'s), and YouTube\'s remark is not drawn on it (W29)');
  check(hits.some(u => u.startsWith('https://open.spotify.com/embed/iframe-api/v1')), 'Spotify API script from open.spotify.com/embed/iframe-api/v1', hits);
  check(await A.until(`return dkRate.hidden&&!dkRateNote.hidden&&dkRateNote.textContent.includes('Spotify')`),'Spotify explains why speed cannot be changed');
  await A.click('#dkPrac [data-pitch]');
  check(await A.until(`return pitchDialog.textContent.includes('Spotify speelt in de originele toonhoogte')&&!pitchDialog.querySelector('[data-cents],[data-tm-rate],[data-tm-part]')`),'Spotify explains unavailable pitch, tempo and parts');
  await A.click('#pitchDialog [data-close-pitch]');
  // Spotify's iFrame API has no volume: the control is there but off, and says why.
  const spv = await A.until(`const v=document.querySelector('#dkMus [data-lv]');return v&&v.dataset.lvOff&&{off:v.dataset.lvOff,dis:v.querySelector('.vc-r').disabled,aria:v.querySelector('[data-lvb]').getAttribute('aria-disabled'),tip:v.querySelector('[data-lvb]').dataset.tip}`);
  check(spv && /Spotify/.test(spv.off) && /Spotify-speler/.test(spv.tip) && spv.dis && spv.aria === 'true', 'Spotify: the volume is shown disabled, the tooltip says to use Spotify\'s player or the device', spv);
  await A.click('#dkMus [data-lvb]');
  check(await A.until(`const t=document.getElementById('toast');return !t.hidden&&/Spotify-speler/.test(t.textContent)`), 'Spotify: a tap on it says so too');
  // The dock takes the source once the controller says ready; a click on play before that has nothing to start.
  await A.until(`return window.__sp.ready`);
  await countOff();
  await A.click('#dkPlay');
  check(await A.until(`return window.__sp.calls.includes('play')&&document.getElementById('dkPlay').dataset.on==='true'`), 'Spotify: play() starts it');
  await A.click('#recNow.np-along [data-a=fwd]');
  check(await A.until(`return window.__sp.calls.some(c=>/^seek:1[45]$/.test(c))&&!document.querySelector('#pages .ak-now')&&!dkNoFollow.hidden&&dkTiming.textContent.startsWith('Secties geschat')`), 'Spotify: whole seconds, its own 215 s clock ignores the YouTube stamps; the sheet does not follow it by itself (O29)', [await A.ev(`return window.__sp.calls`), await now()]);
  await A.click('#dkPlay');
  check(await A.until(`return window.__sp.calls.includes('pause')&&document.getElementById('dkPlay').dataset.on==='false'`), 'Spotify: pause');
  await A.click('#dkCopyTiming');
  check(await A.until(`return !!document.querySelector('#timingEditor[open] .te-copy[open]')`),'Spotify: time bar with the original YouTube timing available for review');
  await A.ev(`document.querySelector('.te-copy input').value='2'`);
  await A.click('[data-te=copy]');
  check(await A.ev(`return document.querySelector('#timingEditor [data-start]').value==='2'`),'copy with two seconds extra intro');
  await A.click('[data-te=save]');
  check(await A.until(`return !document.querySelector('#timingEditor')&&dkTiming.textContent.includes('Uitgelijnd')`),'Spotify: saved timing per link');
  await A.click('#pages [data-seq="1"] .ak-sh');
  check(await A.until(`return window.__sp.calls.includes('seek:12')&&!document.querySelector('#pages .ak-now')`),'Spotify: a tapped section still jumps, with the copied offset, and nothing lights up by itself');
  check(await A.ev(`return Object.values(JSON.parse(localStorage.getItem('akkoord.play.src')||'{}')).includes('https://open.spotify.com/track/${SP_ID}')`), 'the pick is stored for this song on this device');
  await A.click('#recNow.np-along [data-a=close]');
  await A.click('#sLinks [data-play]');
  check(await A.until(`return window.__sp.uris.length===2&&document.querySelector('#recNow.np-along [data-src=m1]')?.getAttribute('aria-pressed')==='true'`), 'reopening Meespelen starts the remembered source (Spotify)');
  await A.click('#recNow.np-along [data-a=close]');
  // Not logged in to Spotify: 30 s previews, said plainly.
  await A.ev(`window.__spDur=30000`);
  await A.click('#sLinks [data-play]');
  await A.until(`return window.__sp.uris.length===3`);
  await countOff(); await A.click('#dkPlay');
  check(await A.until(`const n=document.getElementById('dkNote');return !n.hidden&&n.textContent.includes('30 seconden')&&!!n.querySelector('a[target=_blank][href*="${SP_ID}"]')`), 'Spotify preview (30 s): said plainly, with Openen in nieuw tabblad');
  check(await A.ev(`const t=document.getElementById('dkNote').textContent;return t.includes('cookies van Spotify')&&/In (Brave|Chrome|Edge|Firefox|Safari)/.test(t)&&!t.includes('Meld je aan in de speler')`), 'Spotify preview: the cookie condition and one hint for this browser', await A.ev(`return document.getElementById('dkNote').textContent`));
  await A.click('#recNow.np-along [data-a=close]');
  await A.ev(`delete window.__spDur`);

  // A video that may not be embedded (YouTube error 150).
  await A.go('/liedjes/' + s3.id);
  await sources(A);
  await A.until(`return document.querySelector('#sourceLinks a.srcchip')`);
  await A.click('#sourceLinks a.srcchip');
  check(await A.until(`const f=document.querySelector('#dkMedia .dk-fail');return f&&f.textContent.includes('eigenaar')&&!!f.querySelector('a[target=_blank][href*="Blocked_150"]')&&!document.querySelector('#dkMedia iframe')`), 'error 150: "eigenaar staat afspelen buiten YouTube niet toe" with Openen in nieuw tabblad');
  check(await A.ev(`return !document.getElementById('dkHint').hidden`), 'error 150: the manual clock takes over');
  await shot('fail-150');
  await A.click('#recNow.np-along [data-a=close]');

  const root = await mk(SONG.replace(YT_ID,'Example_123')), pinned = await mk(SONG);
  const merged = await A.ev(`return (await fetch('/api/songs/${root.id}/merge',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({with:${pinned.id},into_name:'Band',from_name:'Podium'})})).json()`);
  check(merged.version===pinned.id,'set fixture has a different link on its pinned version');
  const set = await A.ev(`return (await fetch('/api/setlists',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({name:'Alleen links',items:[{song:${root.id},version:${pinned.id}}]})})).json()`);
  await A.go('/setlijsten/'+set.id);
  await A.until("return !!document.querySelector('#lMain [data-a=listen]')");
  hits.length=0;
  await A.click('#lMain [data-a=listen]');
  check(await A.until("return document.querySelectorAll('[data-a=listenlink]').length===2") && !hits.length,'link-only row offers both providers without contacting either');
  await A.click('[data-a=listenlink][data-link-index="0"]');
  check(await A.until("return vSets.classList.contains('active') && !!document.querySelector('#dkMedia iframe.pl-yt')"),'explicit link opens the player on the setlist');
  await A.click('#recNow.np-along [data-a=close]');

  check(await A.until("return !document.querySelector('#lItems [aria-current=step]')"),'closing the link clears its set row');
  await A.click('[data-a=listenlink][data-link-index="0"]');
  check(await A.until("return !!document.querySelector('#dkMedia iframe.pl-yt')"),'pinned link is playing again');
  await A.click('#lItems a.t');
  check(await A.until(`return vSongs.classList.contains('active') && new URLSearchParams(location.search).get('versie')==='${pinned.id}' && !!document.querySelector('#verNote [data-vn=back]') && !!document.querySelector('#dkMedia iframe.pl-yt')`),'the set title opens the same pinned chart without detaching its video');
  await A.click('#verNote [data-vn=back]');
  check(await A.until("return vSongs.classList.contains('active') && !document.querySelector('#dkMedia iframe') && dkNote.textContent.includes('niet meer op het blad')"),'changing version cannot bind the old video to a different clock');
  await A.click('#recNow.np-along [data-a=close]');

  // YouTube host (18 Dec 2026): youtube-nocookie.com by default, youtube.com when the member
  // picks it (a Premium sign-in is recognised there). Only the video id and origin go along.
  await A.go('/ik/instellingen');
  await A.until(`return document.querySelector('[data-set=ytHost][data-v=youtube]')`);
  check(await A.ev(`const f=document.querySelector('[data-field=ytHost]');return f.textContent.includes('YouTube-speler laden via')&&f.textContent.includes('Premium')&&document.querySelector('[data-set=ytHost][data-v=nocookie]').classList.contains('on')`), 'Instellingen: "YouTube-speler laden via", youtube-nocookie.com by default, Premium explained');
  check(await A.ev(`return /Spotify Premium/.test(document.querySelector('[data-field=embeds]').textContent)&&/computer/.test(document.querySelector('[data-field=embeds]').textContent)`), 'Instellingen: Spotify full tracks only on a desktop browser with Premium, said plainly');
  check(await A.ev(`const t=document.querySelector('[data-field=embeds]').textContent;return t.includes('cookies van Spotify')&&t.includes('Brave')&&t.includes('hele nummers via je Spotify (Premium)')`), 'Instellingen: the embeds explanation names cookie blocking and whole songs through a linked Spotify');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    // Instellingen folds each row (UX §4ad); the row's own anchor opens its group and unfolds it.
    await A.size(w, h); await A.go('/ik/instellingen#sre-f-ytHost');
    await A.until(`return [...document.querySelectorAll('[data-set=ytHost]')].every(b=>b.offsetWidth>0)`);
    await A.ev(`document.querySelector('[data-field=ytHost]').scrollIntoView({block:'center'})`); await sleep(200);
    const fit = await A.ev(`const f=document.querySelector('[data-field=ytHost]'),r=f.getBoundingClientRect(),b=[...f.querySelectorAll('[data-set]')].map(x=>x.getBoundingClientRect());
      return {ok:r.left>=-1&&r.right<=innerWidth+1&&b.every(x=>x.width>0&&x.left>=-1&&x.right<=innerWidth+1)&&document.documentElement.scrollWidth<=innerWidth+1,r:[r.left,r.right],b:b.map(x=>[x.left,x.right]),sw:document.documentElement.scrollWidth}`);
    check(fit.ok, `Instellingen ${w}px: the YouTube host choice fits without horizontal scroll`, fit);
    await shot('ythost-' + w);
  }
  await A.size(1366, 860);
  await A.click('[data-set=ytHost][data-v=youtube]');
  check(await A.until(`return document.querySelector('[data-set=ytHost][data-v=youtube]').classList.contains('on')&&JSON.parse(localStorage.getItem('akkoord.settings')||'{}').ytHost==='youtube'`), 'picking youtube.com is stored with the account settings');
  await A.go('/liedjes/' + s1.id);
  await sources(A);
  await A.until(`return document.querySelectorAll('#sourceLinks a.srcchip').length===2`);
  hits.length = 0;
  await A.click('#sourceLinks a.srcchip');
  check(await A.until(`return document.querySelector('#recNow.np-along #dkMedia iframe.pl-yt')?.src.startsWith('https://www.youtube.com/embed/${YT_ID}?')`), 'youtube.com chosen: the player loads from www.youtube.com/embed', await A.ev(`return document.querySelector('#dkMedia iframe')?.src`));
  for (let i = 0; i < 50 && !hits.some(u => u.startsWith(`https://www.youtube.com/embed/${YT_ID}?`)); i++) await sleep(100);
  const ytq = await A.ev(`return [...new URL(document.querySelector('#dkMedia iframe.pl-yt').src).searchParams.keys()].sort().join()`);
  check(hits.some(u => u.startsWith(`https://www.youtube.com/embed/${YT_ID}?`)) && hits.every(u => u.startsWith('https://www.youtube.com/iframe_api') || u.startsWith(`https://www.youtube.com/embed/${YT_ID}?`)) && ytq === 'enablejsapi,origin,playsinline,rel', 'youtube.com: still only the API and the video id (plus origin) go to YouTube', [hits, ytq]);
  await A.click('#recNow.np-along [data-a=close]');
  await A.go('/ik/instellingen');
  await A.until(`return document.querySelector('[data-set=ytHost][data-v=nocookie]')`);
  await A.click('[data-set=ytHost][data-v=nocookie]');
  await A.go('/liedjes/' + s1.id);
  await sources(A);
  await A.until(`return document.querySelectorAll('#sourceLinks a.srcchip').length===2`);
  await A.click('#sourceLinks a.srcchip');
  check(await A.until(`return document.querySelector('#recNow.np-along #dkMedia iframe.pl-yt')?.src.startsWith('https://www.youtube-nocookie.com/embed/${YT_ID}?')`), 'back to youtube-nocookie.com: the player loads from there again');
  await A.click('#recNow.np-along [data-a=close]');

  // The setting: off gives the link and the manual clock; nothing goes to the providers.
  await A.go('/ik/instellingen');
  await A.until(`return document.querySelector('[data-set=embeds][data-v=false]')`);
  check(await A.ev(`return document.querySelector('[data-field=embeds]').textContent.includes('Spelers van YouTube/Spotify insluiten')&&document.querySelector('[data-set=embeds][data-v=true]').classList.contains('on')`), 'Instellingen: "Spelers van YouTube/Spotify insluiten", on by default');
  await A.click('[data-set=embeds][data-v=false]');
  await A.go('/liedjes/' + s1.id);
  await sources(A);
  await A.until(`return document.querySelectorAll('#sourceLinks a.srcchip').length===2`);
  hits.length = 0;
  check(await A.ev(`return document.querySelector('#sourceLinks a.srcchip').textContent.includes('↗')`), 'setting off: the chip says it opens elsewhere (↗)');
  await A.click('#sLinks [data-play]');
  await A.until(`return !!document.querySelector('#recNow.np-along')`); await sleep(400);
  check(!(await A.ev(`return !!document.querySelector('#dkMedia iframe')`)) && hits.length === 0, 'setting off: Meespelen loads no player', hits);
  await A.ev(`window.open=(...a)=>{window.opened=a}`);
  await A.click('#recNow.np-along [data-src=m0]');
  check(await A.until(`return window.opened?.[0]?.includes('${YT_ID}')&&!document.getElementById('dkHint').hidden&&!document.querySelector('#dkMedia iframe')`), 'setting off: the link opens in a new tab, with the manual clock');
  await sleep(300);
  check(hits.length === 0, 'setting off: no request to YouTube or Spotify', hits);
  await A.click('#recNow.np-along [data-a=close]');
  await A.go('/ik/instellingen'); await A.until(`return document.querySelector('[data-set=embeds][data-v=true]')`);
  await A.click('[data-set=embeds][data-v=true]');
  finish();
} catch (e) {
  finish(e);
}
