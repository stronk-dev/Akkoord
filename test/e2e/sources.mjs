// Browser test of the Bronnen card (P21 S6, S8). Provider answers are local
// stubs in the page; nothing reaches a music service.
// Existing song: one Spotify link. Opening the card asks for suggestions by
// id only; Deezer and MusicBrainz appear as Voorstel · zeker, YouTube as
// waarschijnlijk. Overnemen writes one source-only revision with a label.
// YouTube is searched only on its own button, which names the budget; a
// replaced link keeps its place; a stale base never overwrites; "Bronnen:
// geen" stops lookups and can be undone; a bandmate sees the same card and
// no notice. New song: one recording search (MusicBrainz + LRCLIB), then the
// same slots in the preview; only zeker suggestions are ticked.
// usage: node test/e2e/sources.mjs <baseURL> <invite1> <invite2> [screenshot dir]
import { page as newPage, sleep, check, finish } from './cdp.mjs';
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
  await A.go('/liedjes/' + id);
  await A.until(`return document.querySelector('#src')?.value.includes('Fietspad')`);
  await A.ev(STUB);
  // The song's actions: Bronnen, next to Tekst importeren.
  await A.click('#sInfo');
  check(await A.until(`const b=document.querySelector('#inspB [data-a=sources]');return b&&b.textContent.trim()==='Bronnen'&&!!document.querySelector('#inspB [data-a=lyrics]')`), 'Liedacties: Bronnen next to Tekst importeren');
  await A.click('#inspB [data-a=sources]');
  check(await A.until(`return document.getElementById('inspT').textContent==='Bronnen van Fietspad' && document.querySelectorAll('#inspB .bron').length===6`), 'the card has one slot per source: YouTube, Spotify, Deezer, MusicBrainz, Hoes, Akkoorden',
    await A.ev(`return [...document.querySelectorAll('#inspB .bron')].map(s=>s.dataset.slot).join()`));
  // One panel, two parts: Luisteren first, Koppelen below; Liedacties lands on Koppelen.
  check(await A.ev(`return [...document.querySelectorAll('#inspB section.bron-part')].map(s=>s.dataset.part).join()==='luisteren,koppelen' && !!document.querySelector('#inspB [data-part=luisteren] #sRecs') && !!document.querySelector('#inspB [data-part=koppelen] .bron')`), 'one Bronnen panel: Luisteren, then Koppelen with the slots');
  check(await A.until(`const h=document.getElementById('bronPK').getBoundingClientRect(),b=document.getElementById('inspB').getBoundingClientRect();return document.getElementById('inspB').scrollTop>0&&h.top>=b.top-1&&h.top<b.top+120`), 'Liedacties → Bronnen opens scrolled to Koppelen',
    await A.ev(`return [document.getElementById('inspB').scrollTop,document.getElementById('bronPK').getBoundingClientRect().top,document.getElementById('inspB').getBoundingClientRect().top]`));
  // Opening asks only this server's own index; the services wait for a tap.
  check(await A.until(`return ${slot('musicbrainz')}==='suggested' && local.length===1`), 'opening suggests MusicBrainz from the own index by the Spotify track');
  await sleep(400);
  check(await A.ev(`return calls.length===0 && ${slot('deezer')}==='empty' && local[0].spotify==='${SPOTIFY}' && !local[0].title && ${slot('musicbrainz', 'text')}.includes('zeker · via je Spotify-link')`),
    'opening sends nothing to a music service, only the Spotify id to the own index', await A.ev('return {calls,local}'));
  if (SHOTS) await A.shot(`${SHOTS}/sources-open-1440.png`);
  check(await A.ev(`return !!document.querySelector('#inspB [data-act=ids]')?.textContent.includes('Andere diensten zoeken op code')`), 'a button asks the other services by code');
  await A.click('#inspB [data-act=ids]');
  check(await A.until(`return ${slot('deezer')}==='suggested' && ${slot('musicbrainz')}==='suggested'`), 'the tap suggests Deezer and MusicBrainz from the Spotify link');
  check(await A.ev(`return ${slot('spotify')}==='linked' && ${slot('deezer', 'text')}.includes('Voorstel · zeker · via je Spotify-link') && ${slot('youtube', 'text')}.includes('waarschijnlijk') && ${slot('cover')}==='suggested'`),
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
  check(await A.ev(`return !document.getElementById('sAddLink') && [...document.querySelectorAll('.sbar button')].filter(b=>b.offsetWidth&&b.textContent.includes('Bronnen')).length===1 && sRecBtn.textContent.includes('Bronnen')`), 'the song header has one Bronnen button');
  await A.click('#sRecBtn');
  check(await A.until(`return document.getElementById('inspT').textContent==='Bronnen van Fietspad' && !!document.querySelector('#inspB [data-act=own-on]') && local.length>0`), 'the header button opens the same panel, Koppelen included');
  check(await A.ev(`return document.getElementById('inspB').scrollTop===0 && document.getElementById('bronPL').getBoundingClientRect().top<document.getElementById('bronPK').getBoundingClientRect().top`), 'the header button opens at Luisteren');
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
  // A link to the song can open Bronnen at Koppelen.
  await A.go('/liedjes/' + id + '?bronnen=koppelen');
  check(await A.until(`const h=document.getElementById('bronPK')?.getBoundingClientRect(),b=document.getElementById('inspB').getBoundingClientRect();return !!h&&document.getElementById('inspB').scrollTop>0&&h.top<b.top+120&&!location.search.includes('bronnen')`), '?bronnen=koppelen opens the panel at Koppelen');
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
  await B.click('#sInfo'); await B.click('#inspB [data-a=sources]');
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
  check(await A.ev(`return calls.length===1 && calls[0].service==='musicbrainz' && calls[0].title==='Zeewind'`), 'the recording search asks MusicBrainz only, never a mixed fan-out', await A.ev('return calls'));
  await A.ev(`window.fetch=((f)=>async (url,opt)=>{if(url==='/api/song-lookup'&&opt?.method==='POST'&&JSON.parse(opt.body).ids){calls.push(JSON.parse(opt.body));return Response.json({results:[
    {title:'Zeewind',artist:'Voorbeeld',source:'Deezer',deezer:3135556,isrc:'${ISRC}',via:'isrc',match:'zeker'},
    {title:'Zeewind',artist:'Voorbeeld',source:'Spotify',spotify:'${SPOTIFY}',via:'musicbrainz',match:'waarschijnlijk'}]})}return f(url,opt)})(window.fetch)`);
  await A.click('#imHits button');
  check(await A.until(`return document.querySelectorAll('#imChoices .bron').length===3 && !!document.querySelector('#imChoices [data-find=youtube]')`), 'the preview shows the found sources, and a search per missing service',
    await A.ev(`return document.getElementById('imChoices').innerText`));
  const ticks = await A.ev(`return Object.fromEntries([...document.querySelectorAll('#imChoices input[data-slot]')].map(i=>[i.dataset.slot,i.checked]))`);
  check(ticks.musicbrainz === true && ticks.deezer === true && ticks.spotify === false, 'zeker is ticked, waarschijnlijk is not', ticks);
  check(await A.ev(`const i=calls.find(c=>c.ids);return !!i && JSON.stringify(i.ids)==='{"mbid":"${MBID}"}'`), 'the pick is followed by an id lookup only', await A.ev('return calls'));
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(150); await A.ev(`document.getElementById('imChoices').scrollIntoView()`); await A.shot(`${SHOTS}/sources-newsong-${w}.png`) }
  await A.size(1440, 900);
  await A.click('#imSave');
  const nid = await A.until(`return !document.querySelector('#songImport') && +${strip}.split('/')[2]`);
  const first = await A.ev(`return (await fetch('/api/songs/${nid}')).json()`);
  const firstRevs = await A.ev(`return (await (await fetch('/api/songs/${nid}/revisions')).json()).length`);
  check(firstRevs === 1 && first.body.includes(`MusicBrainz: ${MBID}`) && first.body.includes(`ISRC: ${ISRC}`) && first.body.includes(`Link: ${DEEZER}`) && !first.body.includes(SPOTIFY),
    'the first revision has the text and the chosen sources only', first.body);
  finish();
} catch (e) { finish(e) }
