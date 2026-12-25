// Browser test of the Bronnen card (P21 S6, S8). Provider answers are local
// stubs in the page; nothing reaches a music service.
// Existing song: one Spotify link. Opening the card asks for suggestions by
// id only; Deezer and MusicBrainz appear as Inschatting · zeker, YouTube as
// waarschijnlijk. Overnemen writes one source-only revision with a label.
// YouTube is searched only on its own button, which names the budget; a
// replaced link keeps its place; a stale base never overwrites; "Bronnen:
// geen" stops lookups and can be undone; a bandmate sees the same card and
// no notice. New song: one recording search (MusicBrainz + LRCLIB), then the
// same slots in the preview; only zeker suggestions are ticked.
// usage: node test/e2e/sources.mjs <baseURL> <invite1> <invite2> [screenshot dir]
import { songMenu, sources } from './song-actions.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { spotifyAttributed } from './spotify-attr.mjs';
const [BASE, INV1, INV2, SHOTS_ARG] = process.argv.slice(2);
const SHOTS = SHOTS_ARG || process.env.E2E_SHOTS || '';
const strip = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const SPOTIFY = 'https://open.spotify.com/track/0123456789012345678901';
const DEEZER = 'https://www.deezer.com/track/3135556';
const MBID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const ISRC = 'NLAAA2500123';
const COVER = 'https://coverartarchive.org/release/12345678-1234-1234-1234-123456789012/front';
const VIDEO = 'https://www.youtube.com/watch?v=bbbbbbbbbbb';
const body = `Title: Fietspad\nArtist: Voorbeeld\nLink: ${SPOTIFY}\n\n[Couplet]\nG     D\nLangs de kade\n`;
// The provider stubs: the status, id lookups and one-service searches.
const STUB = `window.calls=[];window.local=[];window.left=63;const orig=window.fetch;
  window.fetch=async (url,opt)=>{
    if(url==='/api/catalogue/search'){const q=JSON.parse(opt.body);local.push(q);
      return Response.json({results:q.spotify?[{source:'MusicBrainz',title:'Fietspad',artist:'Voorbeeld',mbid:'${MBID}',isrc:'${ISRC}',spotify:'${SPOTIFY}',duration:200}]:[],charts:[]})}
    if(url==='/api/song-lookup'){
      if(!opt||!opt.method||opt.method==='GET')return Response.json({rev:0,spotify:true,youtube:true,deezer:true,youtube_remaining:left,youtube_limit:100});
      const q=JSON.parse(opt.body);calls.push(q);
      const song={title:'Fietspad',artist:'Voorbeeld',album:'Naar de kust',duration:200};
      if(q.ids)return Response.json({results:[
        {...song,source:'Deezer',deezer:3135556,isrc:'${ISRC}',via:'spotify',match:'zeker'},
        {...song,source:'MusicBrainz',mbid:'${MBID}',isrc:'${ISRC}',cover:'${COVER}',via:'spotify',match:'zeker'},
        {...song,source:'YouTube',youtube:'https://www.youtube.com/watch?v=aaaaaaaaaaa',via:'musicbrainz',match:'waarschijnlijk'}]});
      if(q.service==='youtube'){left--;return Response.json({results:[{title:'Fietspad (Official Video)',artist:'Voorbeeld Kanaal',source:'YouTube',youtube:'${VIDEO}'}],youtube_remaining:left})}
      if(q.service==='musicbrainz')return Response.json({results:[{...song,title:'Zeewind',source:'MusicBrainz',mbid:'${MBID}',isrc:'${ISRC}'}]});
      return Response.json({results:[]});
    }
    if(String(url).startsWith('https://lrclib.net/'))return Response.json([]);
    return orig(url,opt);
  }`;
const slot = (id, what = 'state') => `document.querySelector('#inspB .bron[data-slot=${id}]')?.${what === 'state' ? 'dataset.state' : 'textContent'}`;
try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  const made = await A.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(body)}})})).json()).id`);
  const id = +made;
  const server = who => who.ev(`return (await (await fetch('/api/songs/${id}')).json()).body`);
  // Hold the first chart response. Until it arrives the actions would
  // open an empty menu, even though the library is already usable.
  const {identifier} = await A.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{
    const original=window.fetch.bind(window);
    let held=false;
    window.fetch=async (input,init)=>{
      const response=await original(input,init);
      if(!held && (init?.method||'GET')==='GET' && new URL(input.url||input,location.href).pathname.endsWith('/songs/${id}')){
        held=true;
        await new Promise(resolve=>window.releaseFirstChart=resolve);
      }
      return response;
    };
  })()` });
  const opening = A.go('/liedjes/' + id);
  check(await A.until(`return !!window.releaseFirstChart &&
    !!document.querySelector('#sInfo').closest('[inert][aria-busy=true]') &&
    !document.querySelector('#sList').closest('[inert]')`), 'first chart actions wait for a bound song while the list remains available');
  await A.ev(`window.releaseFirstChart?.();delete window.releaseFirstChart`);
  await opening;
  await A.send('Page.removeScriptToEvaluateOnNewDocument', {identifier});
  check(await A.until(`return document.querySelector('#src')?.value.includes('Fietspad') &&
    !document.querySelector('#sInfo').closest('[inert],[aria-busy=true]')`), 'the first song enables its actions');
  await A.ev(STUB);
  await songMenu(A);
  check(await A.ev(`return !!document.querySelector('.pop [data-a=lyrics]') && !document.querySelector('.pop [data-a=sources]') && sRecBtn.checkVisibility()`),
    'one Bronnen action: on the page (W30), with Tekst importeren in the menu');
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(200);
  await A.click('#sRecBtn');
  check(await A.until(`return document.getElementById('inspT').textContent==='Bronnen van Fietspad' && document.querySelectorAll('#inspB .bron').length===6`), 'the card has one slot per source: YouTube, Spotify, Deezer, MusicBrainz, Hoes, Akkoorden',
    await A.ev(`return [...document.querySelectorAll('#inspB .bron')].map(s=>s.dataset.slot).join()`));
  // One panel, two parts: Luisteren first, Koppelen below.
  check(await A.ev(`return [...document.querySelectorAll('#inspB section.bron-part')].map(s=>s.dataset.part).join()==='luisteren,koppelen' && !!document.querySelector('#inspB [data-part=luisteren] #sRecs') && !!document.querySelector('#inspB [data-part=koppelen] .bron')`), 'one Bronnen panel: Luisteren, then Koppelen with the slots');
  // Opening asks only this server's own index; the services wait for a tap.
  check(await A.until(`return ${slot('musicbrainz')}==='suggested' && local.length===1`), 'opening suggests MusicBrainz from the own index by the Spotify track');
  await sleep(400);
  check(await A.ev(`return calls.length===0 && ${slot('deezer')}==='empty' && local[0].spotify==='${SPOTIFY}' && !local[0].title && ${slot('musicbrainz', 'text')}.includes('zeker · via je Spotify-link')`),
    'opening sends nothing to a music service, only the Spotify id to the own index', await A.ev('return {calls,local}'));
  if (SHOTS) await A.shot(`${SHOTS}/sources-open-1440.png`);
  check(await A.ev(`return !!document.querySelector('#inspB [data-act=ids]')?.textContent.includes('Andere diensten zoeken op code')`), 'a button asks the other services by code');
  await A.click('#inspB [data-act=ids]');
  check(await A.until(`return ${slot('deezer')}==='suggested' && ${slot('musicbrainz')}==='suggested'`), 'the tap suggests Deezer and MusicBrainz from the Spotify link');
  check(await A.ev(`return ${slot('spotify')}==='linked' && ${slot('deezer', 'text')}.includes('Inschatting · zeker · via je Spotify-link') && ${slot('youtube', 'text')}.includes('waarschijnlijk') && ${slot('cover')}==='suggested'`),
    'states: Spotify Gekoppeld, Deezer zeker, YouTube waarschijnlijk, Hoes from MusicBrainz', await A.ev(`return document.getElementById('inspB').innerText`));
  check(await A.ev(`return calls.length===1 && Object.keys(calls[0]).join()==='ids' && JSON.stringify(calls[0].ids)==='{"spotify":"0123456789012345678901"}'`), 'the tap sends only the song\'s ids: no title, no service search', await A.ev('return calls'));
  check(await A.ev(`return !!document.querySelector('#inspB [data-act=take-all]')?.textContent.includes('Alle 3 zekere')`), 'one button takes all zeker suggestions (waarschijnlijk stays out)');
  const shots = async name => {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await A.size(w, h); await sleep(200);
      check(await A.ev(`const b=document.getElementById('insp');return !b.hidden && b.scrollWidth<=b.clientWidth+1 && document.getElementById('inspB').scrollWidth<=document.getElementById('inspB').clientWidth+1`), name + ' fits at ' + w);
      if (SHOTS) await A.shot(`${SHOTS}/${name}-${w}.png`);
    }
    await A.size(1440, 900);
  };
  await shots('sources-card');
  // Overnemen: one revision, only source lines, a label in the history.
  const before = await server(A);
  await A.click('#inspB .bron[data-slot=deezer] [data-act=take]');
  const after = await A.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return b.includes('${DEEZER}')&&b`);
  check(after === before.replace(`Link: ${SPOTIFY}\n`, `Link: ${SPOTIFY}\nLink: ${DEEZER}\nISRC: ${ISRC}\n`), 'Overnemen writes the Deezer link and the ISRC, nothing else', after);
  const revs = await A.ev(`return (await (await fetch('/api/songs/${id}/revisions')).json())`);
  check(revs[0]?.label === 'Bronnen: Deezer gekoppeld · via Spotify-link' && revs[0]?.kind === 'text', 'one source-only revision, labelled with how', revs[0]);
  check(await A.until(`return ${slot('deezer')}==='linked' && ${slot('deezer', 'text')}.includes('Door Anna')`), 'the slot shows Gekoppeld and who linked it');
  check(await A.until(`return calls.length===2 && calls[1].ids && calls[1].ids.isrc==='${ISRC}' && !('title' in calls[1])`), 'a confirmed link looks up the others again by id', await A.ev('return calls'));
  check(await A.ev(`return !/ISRC|${ISRC}/i.test(${slot('musicbrainz', 'text')})`), 'a suggested recording hides its matching code');
  await A.click('#inspB .bron[data-slot=musicbrainz] [data-act=take]');
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('MusicBrainz: ${MBID}')`), 'Overnemen MusicBrainz writes the recording id');
  // Niet deze: hidden on this device only, nothing saved.
  const n = (await A.ev(`return (await (await fetch('/api/songs/${id}/revisions')).json()).length`));
  await A.until(`return ${slot('cover')}==='suggested'`);
  await A.click('#inspB .bron[data-slot=cover] [data-act=dismiss]');
  check(await A.until(`return ${slot('cover')}==='empty'`) && (await A.ev(`return (await (await fetch('/api/songs/${id}/revisions')).json()).length`)) === n, 'Niet deze hides the suggestion and saves nothing');
  // YouTube: never searched until its own button, which names the budget.
  check(await A.ev(`return !calls.some(c=>c.service)`), 'no service search so far');
  await A.click('#inspB .bron[data-slot=youtube] [data-act=search]');
  check(await A.until(`const b=document.querySelector('#inspB [data-sheet=youtube] [data-go]');return b&&b.textContent==='Zoeken op YouTube · nog 63 vandaag'&&document.querySelector('#inspB [data-sheet=youtube] [name=title]').value==='Fietspad'`), 'YouTube search names the budget, artist and title prefilled');
  check(await A.ev(`return !calls.some(c=>c.service)`), 'opening the YouTube search spends nothing');
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(150); await A.shot(`${SHOTS}/sources-youtube-${w}.png`) }
  await A.size(1440, 900);
  await A.ev(`document.querySelector('#inspB [data-sheet=youtube] [data-q]').requestSubmit()`);
  check(await A.until(`return !!document.querySelector('#inspB [data-sheet=youtube] [data-pick]') && document.querySelector('#inspB [data-go]').textContent.includes('nog 62')`), 'one YouTube search shows its videos and the budget left');
  check(await A.ev(`const s=calls.filter(c=>c.service);return s.length===1&&Object.keys(s[0]).sort().join()==='artist,service,title'&&s[0].service==='youtube'`), 'the search asks YouTube once, with artist and title only', await A.ev('return calls'));
  await A.click('#inspB [data-sheet=youtube] [data-pick="0"]');
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('Link: ${VIDEO}') && ${slot('youtube')}==='linked'`), 'Koppelen links the chosen video');
  // Wijzigen: a pasted link takes the old link's place.
  const lines = b => b.split('\n');
  const at = lines(await server(A)).indexOf('Link: ' + VIDEO);
  await A.click('#inspB .bron[data-slot=youtube] [data-act=change]');
  await A.until(`return !!document.querySelector('#inspB [data-sheet=youtube] [data-paste]')`);
  await A.type('#inspB [data-paste] input', 'https://youtu.be/ccccccccccc?si=weg');
  await A.ev(`document.querySelector('#inspB [data-paste]').requestSubmit()`);
  const changed = await A.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return b.includes('ccccccccccc')&&b`);
  check(changed && lines(changed).indexOf('Link: https://www.youtube.com/watch?v=ccccccccccc') === at && !changed.includes(VIDEO), 'a replaced link keeps its position, without tracking', changed);
  check((await A.ev(`return (await (await fetch('/api/songs/${id}/revisions')).json())[0].label`)) === 'Bronnen: YouTube gewijzigd · handmatig', 'the replacement is labelled');
  // J11 row 25: what everyone plays along with changed: one tap back, naming for whom.
  check(await A.until(`const t=document.getElementById('toast');return !t.hidden&&t.textContent.includes('YouTube gewijzigd · handmatig voor de band.')&&!!t.querySelector('.undo')`), 'link: the shared undo toast says voor de band', await A.ev(`return document.getElementById('toast').textContent`));
  await A.click('#toast .undo');
  check(await A.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return !b.includes('ccccccccccc')`), 'link: Ongedaan maken takes the change back as a new revision');
  check(await A.until(`return !!document.querySelector('#inspB .bron[data-slot=deezer] [data-act=unlink]')`), 'link: the card is still there after Ongedaan maken');
  // A stale base never overwrites: another change lands first, then Ontkoppelen.
  const doc = await A.ev(`return (await fetch('/api/songs/${id}')).json()`);
  check((await A.ev(`return (await fetch('/api/songs/${id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify('Tempo: 99\n')}+${JSON.stringify(doc.body)},base:${doc.rev}})})).status`)) === 200, 'a bandmate saves meanwhile');
  await A.click('#inspB .bron[data-slot=deezer] [data-act=unlink]');
  await sleep(1200);
  check((await server(A)).includes('Tempo: 99'), 'the other change is never overwritten', await server(A));
  // Fresh page for the rest.
  await A.go('/liedjes/' + id);
  await A.until(`return document.querySelector('#src')?.value.includes('Tempo: 99')`);
  await A.ev(STUB);
  check(await A.ev(`return !document.getElementById('sAddLink') && sRecBtn.checkVisibility() && !!sRecBtn.closest('#sPrepare') && document.querySelectorAll('#songButtons [id*=Rec]').length===0`),
    'one Bronnen in the study row under the head, none in the head (W30)');
  await sources(A);
  check(await A.until(`return document.getElementById('inspT').textContent==='Bronnen van Fietspad' && !!document.querySelector('#inspB [data-act=own-on]') && local.length>0`), 'the menu opens the same panel, Koppelen included');
  check(await A.ev(`return document.getElementById('inspB').scrollTop===0 && document.getElementById('bronPL').getBoundingClientRect().top<document.getElementById('bronPK').getBoundingClientRect().top`), 'the menu opens at Luisteren');
  await A.click('#inspB .bron-parts [data-part=koppelen]');
  check(await A.until(`const h=document.getElementById('bronPK').getBoundingClientRect(),b=document.getElementById('inspB').getBoundingClientRect();return h.top<b.top+120`), 'Koppelen at the top of the panel jumps there');
  await sleep(300);
  await A.ev(`calls.length=0`);
  await A.click('#inspB [data-act=own-on]');
  check(await A.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('Bronnen: geen') && document.querySelector('#inspB [data-own]')?.textContent.includes('Eigen nummer, niet opzoeken')`), 'Eigen nummer: Bronnen: geen, said on the card');
  await sleep(400);
  check(await A.ev(`return !calls.some(c=>c.ids||c.service) && !document.querySelector('#inspB .bron[data-state=suggested]') && !document.querySelector('#inspB [data-act=search]:not([disabled])')?.textContent.startsWith('Zoeken')`), 'Bronnen: geen asks no service and suggests nothing', await A.ev('return calls'));
  if (SHOTS) await A.shot(`${SHOTS}/sources-own-1440.png`);
  await A.click('#inspB [data-act=own-off]');
  check(await A.until(`return !(await (await fetch('/api/songs/${id}')).json()).body.includes('Bronnen: geen') && !document.querySelector('#inspB [data-own]')`), 'Toch opzoeken undoes it');
  // Deliver the real video response only after the takes have rendered.
  // Both lists grow above the heading selected by the deep link.
  const gate = await A.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{
    const original=window.fetch.bind(window);
    let held=false;
    window.fetch=async (input,init)=>{
      const response=await original(input,init), url=new URL(input.url||input,location.href);
      if(!held&&url.pathname.endsWith('/videos')&&url.searchParams.get('song')==='${id}'){
        held=true;
        await new Promise(resolve=>window.releaseSongVideos=resolve);
      }
      return response;
    };
  })()` });
  await A.go('/liedjes/' + id + '?bronnen=koppelen');
  await A.send('Page.removeScriptToEvaluateOnNewDocument', gate);
  const atLinks = `const h=document.getElementById('bronPK')?.getBoundingClientRect(),b=document.getElementById('inspB');
    return !!h&&b.scrollTop>0&&h.top>=b.getBoundingClientRect().top&&h.top<b.getBoundingClientRect().top+120&&!location.search.includes('bronnen')`;
  const position = () => A.ev(`const b=document.getElementById('inspB');return {scroll:b.scrollTop, offset:document.getElementById('bronPK')?.getBoundingClientRect().top-b.getBoundingClientRect().top, takes:!!b.querySelector('#sRecs .sp-box'), videos:!!b.querySelector('#songVideos .vbar')}`);
  check(await A.until(`if(!window.releaseSongVideos||!document.querySelector('#sRecs .sp-box'))return false;${atLinks}`),
    '?bronnen=koppelen opens the panel at Koppelen', await position());
  await A.ev(`window.releaseSongVideos?.();delete window.releaseSongVideos`);
  check(await A.until(`if(!document.querySelector('#songVideos .vbar'))return false;${atLinks}`),
    'Koppelen stays in view after the video list arrives', await position());
  // Playing happens under Luisteren only: Koppelen links, changes and unlinks.
  check(await A.until(`return document.querySelector('#inspB .bron[data-slot=spotify]')?.dataset.state==='linked'`) && await A.ev(`return !document.querySelector('#inspB .bron-card [data-act=play]') && !/Meespelen/.test(document.querySelector('#inspB .bron-card').textContent) && !!document.querySelector('#inspB .bron[data-slot=spotify] [data-act=unlink]')`), 'Koppelen has no Meespelen, only link, change and unlink');
  // A setlist row with nothing to play: its Bronnen link lands on Koppelen.
  const post = (url, b) => A.ev(`return (await (await fetch(${JSON.stringify(url)},{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(b)})})).json()).id`);
  const bare = +(await post('/api/songs', { body: 'Title: Zonder link\n\n[Couplet]\nC\nLa la\n' }));
  const set = +(await post('/api/setlists', { name: 'Proefset', items: [{ song: bare }] }));
  await A.go('/setlijsten/' + set);
  await A.until(`return document.querySelector('#lMain [data-a=listen]')`);
  await A.click('#lMain [data-a=listen]');
  check(await A.until(`const a=document.querySelector('#lItems .listen-via a[href*="bronnen="]');return a&&a.textContent==='Bronnen'&&a.getAttribute('href').includes('bronnen=koppelen')`), 'a setlist row without a take or link offers Bronnen at Koppelen',
    await A.ev(`return document.querySelector('#lItems .listen-via')?.outerHTML`));
  await A.click('#lItems .listen-via a[href*="bronnen="]');
  check(await A.until(`const h=document.getElementById('bronPK')?.getBoundingClientRect(),b=document.getElementById('inspB').getBoundingClientRect();return location.pathname.endsWith('/liedjes/${bare}')&&document.getElementById('inspT').textContent==='Bronnen van Zonder link'&&!!h&&h.top<b.top+120`), 'the setlist row\'s Bronnen opens the song at Koppelen');
  // A bandmate sees the same card, and no notice.
  await B.go('/liedjes/' + id);
  await B.until(`return document.querySelector('#src')?.value.includes('Fietspad')`);
  await B.ev(STUB);
  await sources(B);
  check(await B.until(`return document.querySelector('#inspB .bron[data-slot=youtube]')?.dataset.state==='linked' && document.querySelector('#inspB .bron[data-slot=musicbrainz]')?.textContent.includes('Door Anna')`), 'a bandmate sees the same slots and who linked them');
  check(!JSON.stringify(await B.ev(`return (await fetch('/api/notices')).json()`)).includes('Bronnen'), 'no notice for source changes');
  // New song (S8): one recording search, then the same slots in the preview.
  await A.go('/liedjes');
  await A.ev(STUB);
  await A.click('#sLookup');
  await A.until(`return !document.querySelector('#imLookup').hidden`);
  await A.type('#imLookup [name=title]', 'Zeewind'); await A.type('#imLookup [name=artist]', 'Voorbeeld');
  await A.ev(`calls.length=0`);
  await A.click('#imFind');
  check(await A.until(`return !!document.querySelector('#imHits button')`), 'one list of recordings');
  check(await A.ev(`return !/ISRC|${ISRC}/i.test(document.querySelector('#imHits').innerText)`), 'recording search results show music details without the matching code');
  check(await A.ev(`return calls.length===1 && calls[0].service==='musicbrainz' && calls[0].title==='Zeewind'`), 'the recording search asks MusicBrainz only, never a mixed fan-out', await A.ev('return calls'));
  await A.ev(`window.fetch=((f)=>async (url,opt)=>{if(url==='/api/song-lookup'&&opt?.method==='POST'&&JSON.parse(opt.body).ids){calls.push(JSON.parse(opt.body));return Response.json({results:[
    {title:'Zeewind',artist:'Voorbeeld',source:'Deezer',deezer:3135556,isrc:'${ISRC}',via:'isrc',match:'zeker'},
    {title:'Zeewind',artist:'Voorbeeld',source:'Spotify',spotify:'${SPOTIFY}',via:'musicbrainz',match:'waarschijnlijk'}]})}return f(url,opt)})(window.fetch)`);
  await A.click('#imHits button');
  check(await A.until(`return document.querySelectorAll('#imChoices .bron').length===3 && !!document.querySelector('#imChoices [data-find=youtube]')`), 'the preview shows the found sources, and a search per missing service',
    await A.ev(`return document.getElementById('imChoices').innerText`));
  check(await A.ev(`return !/ISRC|${ISRC}/i.test(document.querySelector('#imChoices').innerText)`), 'the preview explains the source match without an ISRC');
  const ticks = await A.ev(`return Object.fromEntries([...document.querySelectorAll('#imChoices input[data-slot]')].map(i=>[i.dataset.slot,i.checked]))`);
  check(ticks.musicbrainz === true && ticks.deezer === true && ticks.spotify === false, 'zeker is ticked, waarschijnlijk is not', ticks);
  check(await A.ev(`const i=calls.find(c=>c.ids);return !!i && JSON.stringify(i.ids)==='{"mbid":"${MBID}"}'`), 'the pick is followed by an id lookup only', await A.ev('return calls'));
  // A Spotify suggestion is Spotify's content: its logo and Openen in Spotify (O28).
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h); await sleep(150);
    await A.ev(`document.querySelector('#imChoices .bron[data-slot=spotify]')?.scrollIntoView({block:'center'})`);
    const attr = await spotifyAttributed(A, '#imChoices .bron[data-slot=spotify]', SPOTIFY);
    check(attr === true, `${w}: the preview's Spotify suggestion carries Spotify's logo and Openen in Spotify`, attr);
  }
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(150); await A.ev(`document.getElementById('imChoices').scrollIntoView()`); await A.shot(`${SHOTS}/sources-newsong-${w}.png`) }
  await A.size(1440, 900);
  await A.click('#imSave');
  const nid = await A.until(`return !document.querySelector('#songImport') && +${strip}.split('/')[2]`);
  const first = await A.ev(`return (await fetch('/api/songs/${nid}')).json()`);
  const firstRevs = await A.ev(`return (await (await fetch('/api/songs/${nid}/revisions')).json()).length`);
  check(firstRevs === 1 && first.body.includes(`MusicBrainz: ${MBID}`) && first.body.includes(`ISRC: ${ISRC}`) && first.body.includes(`Link: ${DEEZER}`) && !first.body.includes(SPOTIFY),
    'the first revision has the text and the chosen sources only', first.body);
  // Akkoorden (P28): search by title and artist, preview per section, one
  // explicit tap, undo, and a slot that follows the text.
  const chordBody = `Title: Dijkweg\nArtist: Voorbeeld\nLink: ${SPOTIFY}\n\n[Couplet 1]\nOp de dijk staat de wind\nen de lucht is grijs\n\n[Refrein]\nWe gaan naar huis\n`;
  const cid = +(await A.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(chordBody)}})})).json()).id`));
  const CHART = `{source:'Chordonomicon',id:'ck1',license:'CC BY-NC 4.0',artist:'Voorbeeld',title:'Dijkweg',spotify:'https://open.spotify.com/track/1111111111111111111111',via:'musicbrainz',match:'waarschijnlijk',
    chords:['G','D','Em','C','C','D','G'],parts:[{kind:'verse',n:1,chords:['G','D','Em','C']},{kind:'chorus',n:1,chords:['C','D','G']}]}`;
  const OTHER = `{source:'ChoCo',id:'x/9',license:'CC BY 4.0',artist:'',title:'Dijkweg',via:'title',match:'twijfel',chords:['Am','E7','Am','E7','F','C']}`;
  const CHORDSTUB = `window.chordAsks=[];const o2=window.fetch;window.fetch=async (url,opt)=>{
    if(url==='/api/catalogue/search'){const q=JSON.parse(opt.body);chordAsks.push(q);return Response.json(window.noCharts?{results:[],charts:[],chart_note:'Waarom niet: 2 opnames uit Spotify geprobeerd.'}:{results:[],charts:q.wide?[${CHART},${OTHER}]:[]})}
    if(url==='/api/song-lookup'&&(!opt||!opt.method||opt.method==='GET'))return Response.json({rev:0,spotify:true,youtube:false,deezer:true,youtube_remaining:0,youtube_limit:100});
    return o2(url,opt)}`;
  const chordsOf = () => A.ev(`return (await (await fetch('/api/songs/${cid}')).json()).body`);
  const openCard = async (P = A) => {
    await P.go('/liedjes/' + cid);
    await P.until(`return document.querySelector('#src')?.value.includes('Dijkweg')`);
    await P.ev(CHORDSTUB);
    await sources(P); // the one Bronnen panel: Luisteren, then Koppelen
    await P.until(`return document.getElementById('inspT').textContent.startsWith('Bronnen') && !!document.querySelector('#inspB .bron[data-slot=chords]')`);
  };
  const openChordSearch = async (name, P = A) => {
    await P.until(`return !!document.querySelector('#inspB .bron[data-slot=chords] [data-act=search]:not([disabled])')`);
    await P.click('#inspB .bron[data-slot=chords] [data-act=search]');
    check(await P.until(`return !!document.querySelector('#inspB [data-sheet=chords] [data-q]')`), 'chords: ' + name, await P.ev(`return document.getElementById('inspB').innerText.slice(0,500)`));
    await P.ev(`document.querySelector('#inspB [data-sheet=chords] [data-q]')?.requestSubmit()`);
  };
  await openCard();
  check(await A.ev(`return ${slot('chords')}==='empty'`), 'chords: a song without chords shows Niet gekoppeld');
  await openChordSearch('the search sheet opens');
  check(await A.until(`return document.querySelectorAll('#inspB [data-sheet=chords] [data-pick]').length===2`), 'chords: the search lists the charts found by title and artist');
  // The panel's own on-open lookup (Spotify id only) may land before or after the member's search.
  check(await A.ev(`const q=chordAsks.filter(q=>q.wide).at(-1);return !!q && q.title==='Dijkweg' && q.artist==='Voorbeeld' && q.spotify==='${SPOTIFY}'&&chordAsks.every(a=>a.wide||Object.keys(a).join()==='spotify')`), 'chords: the search sends artist, title and the own link to the own catalogue', await A.ev('return chordAsks'));
  check(await A.ev(`const t=document.querySelector('#inspB [data-sheet=chords] [data-hits]').textContent;return t.includes('Waarschijnlijk · via MusicBrainz')&&t.includes('Twijfel · alleen dezelfde titel')&&t.includes('Couplet 1, Refrein 1')`), 'chords: every result says how it was matched and how sure', await A.ev(`return document.querySelector('#inspB [data-hits]').innerText`));
  const n0 = await A.ev(`return (await (await fetch('/api/songs/${cid}/revisions')).json()).length`);
  await A.click('#inspB [data-sheet=chords] [data-pick="0"]');
  check(await A.until(`return !!document.querySelector('#inspB [data-preview=ck1]')`), 'chords: picking opens a preview, not a save');
  check(await A.ev(`const r=[...document.querySelectorAll('#inspB .bron-plan li')].map(l=>l.textContent);return r.length===2&&r[0].includes('Couplet 1')&&r[0].includes('← Couplet 1')&&r[0].includes('over 2 regels')&&r[1].includes('← Refrein 1')`), 'chords: the preview shows each section with its part',
    await A.ev(`return document.querySelector('#inspB .bron-plan')?.innerText`));
  check((await A.ev(`return (await (await fetch('/api/songs/${cid}/revisions')).json()).length`)) === n0 && (await chordsOf()) === chordBody, 'chords: nothing is saved before the explicit tap');
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(150); await A.shot(`${SHOTS}/sources-chords-preview-${w}.png`) }
  await A.size(1440, 900);
  await A.click('#inspB [data-pv=apply]');
  // J11 row 16: chords into every line is tried first, in the song itself.
  const tb = await A.until(`const b=document.getElementById('tryBar');return !b.hidden&&document.getElementById('tryT').textContent`);
  check(/Proberen: Akkoorden in de tekst · \d+ wijziging/.test(tb || ''), 'chords: Naar de tekst opens Proberen in the song', tb);
  check(await A.ev(`return document.getElementById('src').value.includes('Chord source:')&&document.getElementById('src').readOnly`), 'chords: the editor shows the result, read-only');
  await sleep(300);
  check((await A.ev(`return (await (await fetch('/api/songs/${cid}/revisions')).json()).length`)) === n0 && (await chordsOf()) === chordBody, 'chords: still nothing saved while trying');
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(150); await A.shot(`${SHOTS}/sources-chords-try-${w}.png`) }
  await A.size(1440, 900);
  await A.click('#tryApply');
  const placed = await A.until(`const b=(await (await fetch('/api/songs/${cid}')).json()).body;return b.includes('Chord source:')&&b`);
  const L = placed.split('\n');
  check(placed.includes('Chord source: Chordonomicon · ck1 · CC BY-NC 4.0') && /^G\s+D\s*$/.test(L[L.indexOf('Op de dijk staat de wind') - 1]) && /^C\s+D\s+G\s*$/.test(L[L.indexOf('We gaan naar huis') - 1]) &&
    L.filter(l => l.trim()).at(-1) === 'We gaan naar huis' && !placed.includes('[Schema]'), 'chords: placed over the lines of the matching sections, never a block at the end', placed);
  check((await A.ev(`return (await (await fetch('/api/songs/${cid}/revisions')).json())[0].label`)) === 'Bronnen: Akkoorden gekoppeld · via MusicBrainz', 'chords: one labelled revision');
  check(await A.until(`return !document.getElementById('toast').hidden && [...document.querySelectorAll('#toast button')].some(b=>b.textContent.includes('Ongedaan maken'))`), 'chords: the toast offers Ongedaan maken');
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>b.textContent.includes('Ongedaan maken')).click()`);
  check(await A.until(`return (await (await fetch('/api/songs/${cid}')).json()).body===${JSON.stringify(chordBody)}`), 'chords: Ongedaan maken restores the text as a new revision');
  // Again, then the member deletes the chords by hand: the slot says so.
  await openCard();
  await openChordSearch('the search opens again after Ongedaan maken');
  await A.until(`return !!document.querySelector('#inspB [data-sheet=chords] [data-pick]')`);
  await A.click('#inspB [data-sheet=chords] [data-pick="0"]');
  await A.until(`return !!document.querySelector('#inspB [data-pv=apply]')`);
  await A.click('#inspB [data-pv=apply]');
  await A.until(`return !document.getElementById('tryBar').hidden`); await A.click('#tryApply');
  const again = await A.until(`const b=(await (await fetch('/api/songs/${cid}')).json());return b.body.includes('Chord source:')&&b`);
  const stripped = again.body.split('\n').filter(l => !/^\s*(?:[A-G][#b]?m?\s*)+$/.test(l)).join('\n');
  check((await A.ev(`return (await fetch('/api/songs/${cid}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(stripped)},base:${again.rev}})})).status`)) === 200, 'chords: the member removes the chords from the text');
  await openCard();
  check(await A.until(`return ${slot('chords')}==='removed' && ${slot('chords', 'text')}.includes('Akkoorden van Chordonomicon weggehaald')`), 'chords: a source line without chords says the chords were removed, not linked', await A.ev(`return ${slot('chords', 'text')}`));
  check(await A.ev(`return ['chart-again','chart-other','chart-unlink'].every(a=>!!document.querySelector('#inspB .bron[data-slot=chords] [data-act='+a+']'))`), 'chords: Opnieuw voorstellen, Ander resultaat zoeken and Ontkoppelen are offered');
  if (SHOTS) await A.shot(`${SHOTS}/sources-chords-removed-1440.png`);
  await A.click('#inspB .bron[data-slot=chords] [data-act=chart-wrong]');
  check(await A.until(`return !(await (await fetch('/api/songs/${cid}')).json()).body.includes('Chord source:') && ${slot('chords')}==='empty'`), 'chords: Klopt niet unlinks the source');
  // Hand-offs into the editor's Aanvullen proposal (AANVULLEN.md §7.5, A11).
  await openCard();
  await openChordSearch('the search opens for Per sectie nakijken');
  await A.until(`return !!document.querySelector('#inspB [data-sheet=chords] [data-pick]')`);
  await A.click('#inspB [data-sheet=chords] [data-pick="0"]');
  check(await A.until(`return !!document.querySelector('#inspB [data-pv=review]') && !!document.querySelector('#inspB [data-pv=apply]')`), 'hand-off: the chord preview offers Per sectie nakijken next to In de tekst zetten');
  const nh = await A.ev(`return (await (await fetch('/api/songs/${cid}/revisions')).json()).length`);
  const previewed = await A.ev(`return document.querySelector('#inspB [data-preview]').dataset.preview`);
  await A.click('#inspB [data-pv=review]');
  check(await A.until(`return !!document.querySelector('#fillPane [data-card=chords]') && document.querySelector('#fillPane [data-ff=chords]')?.getAttribute('aria-pressed')==='true' && !document.querySelector('#inspB [data-preview]')`),
    'hand-off: Per sectie nakijken opens the proposal in the editor, filtered to Akkoorden', await A.ev(`return document.getElementById('fillPane')?.innerText.slice(0,400)`));
  check(await A.ev(`return document.querySelector('#fillPane [data-card=chords] .fused')?.textContent.includes(' · ' + ${JSON.stringify(previewed)}) && document.querySelectorAll('#fillPane .fch').length>0`), 'hand-off: that chart is the chords\' source, with changes per section',
    await A.ev(`return document.getElementById('fillPane')?.innerText.slice(0,600)`));
  check((await A.ev(`return (await (await fetch('/api/songs/${cid}/revisions')).json()).length`)) === nh, 'hand-off: nothing is saved by opening it');
  await A.click('#tryBack');
  await A.until(`return !document.getElementById('fillPane')`);
  await openCard();
  await A.until(`return !!document.querySelector('#inspB [data-act=text]:not([disabled])')`);
  await A.click('#inspB [data-act=text]');
  check(await A.until(`return !!document.querySelector('#fillPane [data-card=chords]') && !!document.querySelector('#fillPane [data-card=lyrics] [data-full]')`), 'hand-off: Tekst of akkoorden zoeken opens the proposal with both cards; the words\' card says the words are there',
    await A.ev(`return document.getElementById('fillPane')?.innerText.slice(0,400)`));
  await A.click('#tryBack');
  await A.until(`return !document.getElementById('fillPane')`);
  await openCard();
  await openChordSearch('the search opens after Klopt niet');
  check(await A.until(`const li=[...document.querySelectorAll('#inspB [data-sheet=chords] [data-hits] li')];return li.length===2&&li[1].textContent.includes('Eerder afgewezen')&&li[1].textContent.includes('Chordonomicon')`), 'chords: a rejected chart is marked and ranked last, never shown as fine again');
  // Klopt niet holds for the whole band: on the server, and Bas sees it too.
  const rejections = await B.ev(`return (await (await fetch('/api/songs/${cid}/chart-rejections')).json())`);
  check(rejections.length === 1 && rejections[0].chart === 'ck1' && rejections[0].by === 'Anna', 'chords: the rejection is kept on the server for the band', rejections);
  await openCard(B);
  await openChordSearch('the search opens for another member', B);
  check(await B.until(`const li=[...document.querySelectorAll('#inspB [data-sheet=chords] [data-hits] li')];return li.length===2&&li[1].textContent.includes('Eerder afgewezen')&&li[1].textContent.includes('Chordonomicon')&&!li[0].textContent.includes('Eerder afgewezen')`), 'chords: another member sees the chart as Eerder afgewezen, ranked last');

  // Nothing in the open datasets: an honest line, why, and the next step at once.
  await openCard();
  await A.ev('window.noCharts=true');
  await openChordSearch('the search opens for a song without charts');
  check(await A.until(`const n=document.querySelector('#inspB [data-none]');return n&&!n.hidden&&n.textContent.includes('Geen akkoorden in de open datasets voor dit nummer.')&&n.textContent.includes('2 opnames uit Spotify geprobeerd')`), 'chords: nothing found says so plainly and why',
    await A.ev(`return document.getElementById('inspB').innerText`));
  check(await A.ev(`return ['type','loop','other'].every(a=>!!document.querySelector('#inspB [data-none-act='+a+']'))`), 'chords: Zelf akkoorden typen, Akkoordenloop bouwen and Andere versie zoeken are offered');
  await A.click('#inspB [data-none-act=other]');
  check(await A.until(`return document.activeElement?.name==='artist'&&document.querySelector('#inspB [data-sheet=chords] [data-msg]').textContent.includes('coverversie')`), 'chords: Andere versie zoeken puts the cursor in the search with a hint');
  await A.click('#inspB [data-none-act=loop]');
  check(await A.until(`return !!document.querySelector('#inspB [data-loop-form]')`), 'chords: Akkoordenloop bouwen opens the loop builder');
  await A.ev(`const f=document.querySelector('#inspB [data-loop-form]');f.verse.value='Am F C G';f.chorus.value='F G';f.requestSubmit()`);
  check(await A.until(`const r=[...document.querySelectorAll('#inspB [data-loop] .bron-plan li')].map(l=>l.textContent);return r.length===2&&r[0].includes('Am F C G')&&r[1].includes('F G')`), 'chords: the loop preview shows each section with its loop',
    await A.ev(`return document.getElementById('inspB').innerText`));
  const n1 = await A.ev(`return (await (await fetch('/api/songs/${cid}/revisions')).json()).length`);
  check((await A.ev(`return (await (await fetch('/api/songs/${cid}/revisions')).json()).length`)) === n1 && !/^Am\s/m.test(await chordsOf()), 'chords: the loop is not saved before the tap');
  await A.click('#inspB [data-lp=apply]');
  check(/Proberen: Akkoordenloop in de tekst/.test(await A.until(`const b=document.getElementById('tryBar');return !b.hidden&&document.getElementById('tryT').textContent`) || ''), 'chords: the loop is tried first too');
  await A.click('#tryApply');
  const looped = await A.until(`const b=(await (await fetch('/api/songs/${cid}')).json()).body;return /^Am\\s+F\\s*$/m.test(b)&&b`);
  const LL = (looped || '').split('\n');
  check(/^Am\s+F\s*$/.test(LL[LL.indexOf('Op de dijk staat de wind') - 1] || '') && /^F\s+G\s*$/.test(LL[LL.indexOf('We gaan naar huis') - 1] || '') && !looped.includes('Chord source:'),
    'chords: the loop goes over the lines of each section, without a source line', looped);
  check((await A.ev(`return (await (await fetch('/api/songs/${cid}/revisions')).json())[0].label`)) === 'Akkoordenloop in de tekst gezet', 'chords: the loop is one labelled revision');
  // The toast follows the save's response: wait for its button (under load it can trail the server body).
  await A.until(`const b=[...document.querySelectorAll('#toast button')].find(b=>b.textContent.includes('Ongedaan maken'));if(b)b.click();return !!b`);
  check(await A.until(`return !/^Am\\s/m.test((await (await fetch('/api/songs/${cid}')).json()).body)`), 'chords: Ongedaan maken takes the loop out again');
  await openCard();
  await A.ev('window.noCharts=true');
  await openChordSearch('the search opens to type chords');
  await A.until(`return !!document.querySelector('#inspB [data-none-act=type]')`);
  await A.click('#inspB [data-none-act=type]');
  check(await A.until(`const s=document.getElementById('src');return document.activeElement===s&&s.value.slice(0,s.selectionStart).trimEnd().endsWith('[Couplet 1]')`), 'chords: Zelf akkoorden typen puts the cursor in the editor under the first section');

  // P29: every chart is checked against the song's key and the band's own
  // chords. A chart that fits under no shift is never shown as found; one
  // that fits after a shift (another tuning) opens transposed to the song.
  const OWN2 = 'https://open.spotify.com/track/2222222222222222222222';
  const fitBody = `Title: Kademuur\nArtist: Voorbeeld\nKey: Bm\nLink: ${OWN2}\n\n[Couplet 1]\nB5   G5   D5   A5\nla la la\n\n[Refrein 1]\nE5   F#5   B5\nla la la\n\n[Couplet 2]\nB5   G5   D5   A5\nla la la\n\n[Refrein 2]\nE5   F#5   B5\nla la la\n\n[Couplet 3]\nderde regel\n`;
  const fid = +(await A.ev(`return (await (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(fitBody)}})})).json()).id`));
  // Matched by the song's own track, but chromatic: no shift fits.
  const MISFIT = `{source:'Chordonomicon',id:'mis1',license:'CC BY-NC 4.0',artist:'Voorbeeld',title:'Kademuur',spotify:'${OWN2}',via:'spotify',match:'zeker',
    chords:['C','C#','D','Eb','E','F','F#','G'],parts:[{kind:'verse',n:1,chords:['C','C#','D','Eb']},{kind:'chorus',n:1,chords:['E','F','F#','G']}]}`;
  // The band's chords in the same order, written five semitones higher (standard shapes for a band in B standard).
  const SHIFTED = `{source:'Chordonomicon',id:'sh1',license:'CC BY-NC 4.0',artist:'Voorbeeld',title:'Kademuur',spotify:'https://open.spotify.com/track/3333333333333333333333',via:'musicbrainz',match:'waarschijnlijk',
    chords:['E','C','G','D','A','B','E','E','C','G','D','A','B','E'],parts:[{kind:'verse',n:1,chords:['E','C','G','D']},{kind:'chorus',n:1,chords:['A','B','E']},{kind:'verse',n:2,chords:['E','C','G','D']},{kind:'chorus',n:2,chords:['A','B','E']}]}`;
  const FITSTUB = `const o3=window.fetch;window.fetch=async (url,opt)=>{
    if(url==='/api/catalogue/search'){const q=JSON.parse(opt.body);return Response.json({results:[],charts:q.wide?[${MISFIT},${SHIFTED}]:[${MISFIT}]})}
    if(url==='/api/song-lookup'&&(!opt||!opt.method||opt.method==='GET'))return Response.json({rev:0,spotify:true,youtube:false,deezer:true,youtube_remaining:0,youtube_limit:100});
    return o3(url,opt)}`;
  const fitOf = () => A.ev(`return (await (await fetch('/api/songs/${fid}')).json()).body`);
  const openFit = async () => {
    await A.go('/liedjes/' + fid);
    await A.until(`return document.querySelector('#src')?.value.includes('Kademuur')`);
    await A.ev(FITSTUB);
    await sources(A);
    await A.until(`return document.getElementById('inspT').textContent.startsWith('Bronnen') && !!document.querySelector('#inspB .bron[data-slot=chords]')`);
  };
  await openFit();
  const chordSlot = `document.querySelector('#inspB .bron[data-slot=chords]')`;
  check(await A.until(`const s=${chordSlot};return s.dataset.verdict==='past niet'&&s.textContent.includes('Gevonden bij Chordonomicon, maar past niet bij dit liedje (Bm; de akkoorden staan in C)')`),
    'fit: the own-track chart that fits under no shift says so instead of Voorstel', await A.ev(`return ${chordSlot}?.innerText`));
  check(await A.ev(`const s=${chordSlot};return s.querySelector('.bron-st').textContent==='Past niet'&&!s.textContent.includes('Inschatting')&&s.querySelector('[data-act=take]').textContent==='Toch bekijken'&&s.querySelector('[data-act=dismiss]').textContent==='Niet deze'&&s.textContent.includes('door gebruikers gemaakt, niet officieel')`),
    'fit: collapsed with Toch bekijken and Niet deze, and says it is user-made');
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(150); await A.shot(`${SHOTS}/sources-fit-card-${w}.png`) }
  await A.size(1440, 900);
  await A.click('#inspB .bron[data-slot=chords] [data-act=search]');
  await A.until(`return !!document.querySelector('#inspB [data-sheet=chords] [data-q]')`);
  await A.ev(`document.querySelector('#inspB [data-sheet=chords] [data-q]').requestSubmit()`);
  const hitsOf = `[...document.querySelectorAll('#inspB [data-sheet=chords] [data-hits] li')]`;
  check(await A.until(`const li=${hitsOf};return li.length===2&&li[0].dataset.verdict==='getransponeerd'&&li[1].dataset.verdict==='past niet'`), 'fit: results ranked by verdict, the transposable chart first',
    await A.ev(`return ${hitsOf}.map(l=>l.dataset.verdict+': '+l.innerText).join(' | ')`));
  check(await A.ev(`const li=${hitsOf};return li[0].textContent.includes('Past na transponeren met −5 halve tonen (andere stemming?)')&&li[0].textContent.includes('B-standaard of Drop A')&&li[0].textContent.includes('door gebruikers gemaakt, niet officieel')`),
    'fit: the shifted chart names the shift and the likely tuning', await A.ev(`return ${hitsOf}[0].innerText`));
  check(await A.ev(`const li=${hitsOf}[1];return li.textContent.includes('Gevonden bij Chordonomicon, maar past niet bij dit liedje (Bm; de akkoorden staan in C)')&&li.querySelector('[data-pick]').textContent==='Toch bekijken'&&!!li.querySelector('[data-reject]')`),
    'fit: the misfit is collapsed in the results with Toch bekijken and Niet deze');
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(150); await A.shot(`${SHOTS}/sources-fit-results-${w}.png`) }
  await A.size(1440, 900);
  const nf = await A.ev(`return (await (await fetch('/api/songs/${fid}/revisions')).json()).length`);
  await A.click('#inspB [data-sheet=chords] [data-pick="0"]');
  const row3 = `[...document.querySelectorAll('#inspB .bron-plan li')].find(l=>l.dataset.row==='Couplet 3')?.querySelector('.bron-ch')?.textContent`;
  check(await A.until(`return !!document.querySelector('#inspB [data-preview=sh1]')&&${row3}==='B G D A'&&document.querySelector('#inspB [data-fit]').textContent.includes('omgezet met −5 halve tonen naar Bm')`),
    'fit: the preview opens transposed to the song by default', await A.ev(`return document.getElementById('inspB').innerText`));
  check(await A.ev(`return document.querySelector('#inspB [data-pv=move]').textContent==='Zoals in het schema (E)'&&!!document.querySelector('#inspB [data-pv=power]')`), 'fit: the preview offers the chart as written and as power chords');
  await A.click('#inspB [data-pv=power]');
  check(await A.until(`return ${row3}==='B5 G5 D5 A5'`), 'fit: Toon als powerchords shows root plus fifth', await A.ev(`return ${row3}`));
  await A.click('#inspB [data-pv=move]');
  check(await A.until(`return ${row3}==='E5 C5 G5 D5'&&document.querySelector('#inspB [data-pv=move]').textContent==='Omzetten naar Bm (−5)'`), 'fit: Zoals in het schema shows the chart as written');
  await A.click('#inspB [data-pv=move]');
  await A.until(`return ${row3}==='B5 G5 D5 A5'`);
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(150); await A.shot(`${SHOTS}/sources-fit-preview-${w}.png`) }
  await A.size(1440, 900);
  check((await A.ev(`return (await (await fetch('/api/songs/${fid}/revisions')).json()).length`)) === nf && (await fitOf()) === fitBody, 'fit: nothing is saved before the explicit tap');
  await A.click('#inspB [data-pv=apply]');
  await A.until(`return !document.getElementById('tryBar').hidden`); await A.click('#tryApply');
  const fitted = await A.until(`const b=(await (await fetch('/api/songs/${fid}')).json()).body;return b.includes('Chord source:')&&b`);
  const FL = (fitted || '').split('\n');
  check(fitted.includes('Chord source: Chordonomicon · sh1 · CC BY-NC 4.0 · omgezet −5') && /^B5\s+G5\s+D5\s+A5\s*$/.test(FL[FL.indexOf('derde regel') - 1] || '') && fitted.includes('E5   F#5   B5'),
    'fit: the transposed power chords go into the empty section, the band\'s own chords stay, the credit names the shift', fitted);
  await A.until(`return !document.getElementById('toast').hidden && [...document.querySelectorAll('#toast button')].some(b=>b.textContent.includes('Ongedaan maken'))`);
  await A.ev(`[...document.querySelectorAll('#toast button')].find(b=>b.textContent.includes('Ongedaan maken')).click()`);
  check(await A.until(`return (await (await fetch('/api/songs/${fid}')).json()).body===${JSON.stringify(fitBody)}`), 'fit: Ongedaan maken restores the text');
  // Niet deze on the collapsed misfit turns it down for the whole band.
  await openFit();
  await A.until(`return ${chordSlot}?.dataset.verdict==='past niet'`);
  await A.click('#inspB .bron[data-slot=chords] [data-act=search]');
  await A.until(`return !!document.querySelector('#inspB [data-sheet=chords] [data-q]')`);
  await A.ev(`document.querySelector('#inspB [data-sheet=chords] [data-q]').requestSubmit()`);
  await A.until(`return ${hitsOf}.length===2`);
  await A.click('#inspB [data-sheet=chords] [data-reject]');
  check(await A.until(`return ${hitsOf}.length===1&&document.querySelector('#inspB [data-sheet=chords] [data-msg]').textContent.includes('voor niemand in de band meer')`), 'fit: Niet deze removes the misfit from the results');
  const fitRej = await A.ev(`return (await (await fetch('/api/songs/${fid}/chart-rejections')).json())`);
  check(fitRej.length === 1 && fitRej[0].chart === 'mis1', 'fit: the misfit is turned down for the band on the server', fitRej);
  await openFit();
  check(await A.until(`return ${slot('chords')}==='empty'`), 'fit: the turned-down misfit is no longer offered on the card');
  finish();
} catch (e) { finish(e) }
