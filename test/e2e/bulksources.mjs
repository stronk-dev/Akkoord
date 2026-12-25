// Browser test of Bronnen aanvullen for many songs (P21 S9). Provider
// answers are local stubs in the page; nothing reaches a music service.
// A setlist of three: one song with a Spotify link (its ids give Deezer and
// MusicBrainz as zeker, taken for all songs at once), one without ids (title
// searches give waarschijnlijk, confirmed per song) and one marked
// "Bronnen: geen" (skipped, never asked). Opening asks nothing; Start is the
// request. A song changed meanwhile is reported and never overwritten; a new
// run picks it up. The repertoire filter "Zonder bronnen" opens the same run.
// usage: node test/e2e/bulksources.mjs <baseURL> <invite> [screenshot dir]
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { spotifyAttributed } from './spotify-attr.mjs';
const [BASE, INV, SHOTS_ARG] = process.argv.slice(2);
const SHOTS = SHOTS_ARG || process.env.E2E_SHOTS || '';
const SPOTIFY = 'https://open.spotify.com/track/0123456789012345678901';
const DEEZER = 'https://www.deezer.com/track/3135556';
const DEEZER2 = 'https://www.deezer.com/track/4247778';
const MBID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const MBID2 = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
const ISRC = 'NLAAA2500123', ISRC2 = 'NLAAA2500456';
const songBody = (title, head) => `Title: ${title}\nArtist: Voorbeeld\n${head}\n[Couplet]\nG     D\nLangs de kade\n`;
const STUB = `window.calls=[];const orig=window.fetch;
  window.fetch=async (url,opt)=>{
    if(url==='/api/song-lookup'){
      if(!opt||!opt.method||opt.method==='GET')return Response.json({rev:0,spotify:true,youtube:true,deezer:true,youtube_remaining:63,youtube_limit:100});
      const q=JSON.parse(opt.body);calls.push(q);
      if(q.ids)return Response.json({results:[
        {title:'Fietspad',artist:'Voorbeeld',source:'Deezer',deezer:3135556,isrc:'${ISRC}',via:'spotify',match:'zeker'},
        {title:'Fietspad',artist:'Voorbeeld',source:'MusicBrainz',mbid:'${MBID}',isrc:'${ISRC}',via:'spotify',match:'zeker'},
        {title:'Fietspad',artist:'Voorbeeld',source:'YouTube',youtube:'https://www.youtube.com/watch?v=aaaaaaaaaaa',via:'musicbrainz',match:'zeker'}]});
      const z={title:'Zeewind',artist:'Voorbeeld',album:'Naar de kust',duration:201};
      if(q.service==='musicbrainz')return Response.json({results:[{...z,source:'MusicBrainz',mbid:'${MBID2}',isrc:'${ISRC2}'}]});
      if(q.service==='deezer')return Response.json({results:[{...z,source:'Deezer',deezer:4247778,isrc:'${ISRC2}'}]});
      if(q.service==='spotify')return Response.json({results:[{...z,title:'Zeewind (live)',source:'Spotify',spotify:'https://open.spotify.com/track/9999999999999999999999'}]});
      return Response.json({results:[]});
    }
    return orig(url,opt);
  }`;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const row = (id, what = 'state') => `document.querySelector('#bulkSources .bs-row[data-song="${id}"]')?.${what === 'state' ? 'dataset.state' : 'textContent'}`;
const cell = (id, col) => `document.querySelector('#bulkSources .bs-row[data-song="${id}"] [data-col=${col}]')?.dataset.cell`;
try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  const make = async (title, head) => (await call(A, 'POST', '/api/songs', { body: songBody(title, head) })).j.id;
  const s1 = await make('Fietspad', 'Link: ' + SPOTIFY);
  const s2 = await make('Zeewind', '');
  const s3 = await make('Ons eigen lied', 'Bronnen: geen');
  const s4 = await make('Havenlicht', '');
  const doc = id => A.ev(`return (await fetch('/api/songs/${id}')).json()`);
  const revs = id => A.ev(`return (await fetch('/api/songs/${id}/revisions')).json()`);
  const b3 = (await doc(s3)).body;
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Zomerfeest', items: [{ song: s1 }, { song: s2 }, { song: s3 }] })).j.id;
  const open = async () => {
    if (await A.ev(`return document.getElementById('lOptions').hidden`)) await A.click('#lMain [data-a=options]');
    await A.click('#lOptions [data-a=sources]');
    return A.until(`return !!document.querySelector('#bulkSources [data-start]')`);
  };
  await A.go('/setlijsten/' + set);
  await A.until(`return !!document.querySelector('#lMain [data-a=options]')`);
  await A.ev(STUB);
  // Entry: Setlijst -> Meer -> Bronnen aanvullen. Opening asks no service.
  check(await open(), 'Meer has Bronnen aanvullen; it opens the review with a Start button');
  await sleep(300);
  check(await A.ev(`return calls.length===0`), 'opening asks no music service', await A.ev('return calls'));
  check(await A.ev(`return document.getElementById('bsWhat').textContent.includes('Setlijst Zomerfeest · 3 liedjes')`), 'the dialog names the setlist and its songs');
  check(await A.ev(`return ${row(s3)}==='skip-geen' && ${row(s3, 'text')}.includes('Bronnen: geen') && ${row(s1)}==='wacht' && ${row(s2)}==='wacht'`), 'the own song is skipped (Bronnen: geen), the others wait',
    await A.ev(`return document.getElementById('bulkSources').innerText`));
  check(await A.ev(`const y=[...document.querySelectorAll('#bulkSources [data-service]')].map(i=>i.dataset.service+':'+i.checked).join();const t=document.querySelector('#bulkSources [data-start]').textContent;return y==='musicbrainz:true,deezer:true,spotify:true'&&!document.querySelector('#bulkSources input[data-service=youtube]')&&t.startsWith('Start · 2 liedjes')`),
    'MusicBrainz, Deezer and Spotify are on, YouTube is off, Start names the songs', await A.ev(`return document.querySelector('#bulkSources [data-start]').textContent`));
  const shots = async name => {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await A.size(w, h); await sleep(250);
      check(await A.ev(`const d=document.getElementById('bulkSources');return d.scrollWidth<=d.clientWidth+1`), name + ' fits at ' + w);
      if (SHOTS) await A.shot(`${SHOTS}/${name}-${w}.png`);
    }
    await A.size(1440, 900);
  };
  await shots('bulksources-start');
  // Start: one song at a time; ids first, then a title search per missing service.
  await A.click('#bulkSources [data-start]');
  check(await A.until(`return document.querySelector('#bulkSources [data-count]')?.textContent==='2 van 2 klaar' && !document.querySelector('#bulkSources [data-stop]')`, 20000), 'the run finishes both songs and shows the count',
    await A.ev(`return document.getElementById('bulkSources').innerText`));
  const calls = await A.ev('return calls');
  check(calls.length === 4 && JSON.stringify(calls[0]) === '{"ids":{"spotify":"0123456789012345678901"}}' && calls.slice(1).map(c => c.service + ':' + c.title).join() === 'musicbrainz:Zeewind,deezer:Zeewind,spotify:Zeewind',
    'Fietspad is asked by its Spotify id only, Zeewind once per service by title, in turn', calls);
  check(!calls.some(c => c.service === 'youtube' || JSON.stringify(c).includes('Ons eigen lied')), 'no YouTube search and nothing for the own song');
  check(await A.ev(`const i=s=>document.querySelector('#bulkSources .bs-row[data-song="'+s+'"] [data-col=deezer] input');return ${cell(s1, 'deezer')}==='zeker'&&${cell(s1, 'musicbrainz')}==='zeker'&&${cell(s1, 'spotify')}==='linked'&&${cell(s1, 'youtube')}==='off'&&i(${s1}).checked
    &&${cell(s2, 'deezer')}==='waarschijnlijk'&&${cell(s2, 'musicbrainz')}==='waarschijnlijk'&&${cell(s2, 'spotify')}==='none'&&!i(${s2}).checked`),
    'the matrix: zeker ticked, waarschijnlijk not, a non-exact title not offered, YouTube per song', await A.ev(`return document.getElementById('bulkSources').innerText`));
  check(await A.ev(`return document.querySelector('#bulkSources [data-take-all]').textContent==='Alle zekere inschattingen overnemen (2)'`), 'one button takes the zeker suggestions');
  await shots('bulksources-review');
  // Take all zeker: one revision for Fietspad, nothing for the others.
  await A.click('#bulkSources [data-take-all]');
  check(await A.until(`return ${row(s1)}==='opgeslagen'`), 'Fietspad is saved');
  const d1 = await doc(s1), r1 = await revs(s1);
  check(d1.body === songBody('Fietspad', `Link: ${SPOTIFY}\nLink: ${DEEZER}\nMusicBrainz: ${MBID}\nISRC: ${ISRC}`), 'the zeker sources are written, nothing else', d1.body);
  check(r1.length === 2 && r1[0].label === 'Bronnen: Deezer, MusicBrainz gekoppeld · via Spotify-link' && r1[0].kind === 'text', 'one source-only revision with a label', r1);
  check((await revs(s2)).length === 1 && (await revs(s3)).length === 1, 'waarschijnlijk and skipped songs are not saved');
  // A bandmate changes Zeewind meanwhile: confirming it is reported, not overwritten.
  const z = await doc(s2);
  check((await call(A, 'PUT', `/api/songs/${s2}`, { body: 'Tempo: 99\n' + z.body, base: z.rev })).status === 200, 'Zeewind changes meanwhile');
  await A.click(`#bulkSources [data-take="${s2}"][data-slot=deezer]`);
  await A.click(`#bulkSources [data-take="${s2}"][data-slot=musicbrainz]`);
  check(await A.until(`return document.querySelector('#bulkSources [data-save="${s2}"]')?.textContent==='Overnemen (2)'`), 'ticking waarschijnlijk offers Overnemen for that song');
  await A.click(`#bulkSources [data-save="${s2}"]`);
  check(await A.until(`return ${row(s2)}==='gewijzigd' && ${row(s2, 'text')}.includes('Gewijzigd, open het liedje') && document.querySelector('#bulkSources [data-note]').textContent.includes('intussen gewijzigd')`), 'a stale song is reported and skipped');
  const z2 = await doc(s2);
  check(z2.body.startsWith('Tempo: 99\n') && !z2.body.includes('Link:'), 'the other change stays; nothing is overwritten', z2.body);
  // A new run reads the song again; then Overnemen per song works.
  await A.click('#bsClose');
  await A.until(`return !document.getElementById('bulkSources')`);
  await A.ev('calls.length=0');
  await open();
  check(await A.ev(`return ${row(s1)}==='skip-compleet' && ${row(s3)}==='skip-geen' && ${row(s2)}==='wacht'`), 'the next run skips the complete and the own song');
  await A.click('#bulkSources [data-start]');
  await A.until(`return document.querySelector('#bulkSources [data-count]')?.textContent==='1 van 1 klaar' && !document.querySelector('#bulkSources [data-stop]')`, 20000);
  await A.click(`#bulkSources [data-take="${s2}"][data-slot=deezer]`);
  await A.click(`#bulkSources [data-take="${s2}"][data-slot=musicbrainz]`);
  await A.until(`return !!document.querySelector('#bulkSources [data-save="${s2}"]')`);
  await A.click(`#bulkSources [data-save="${s2}"]`);
  check(await A.until(`return ${row(s2)}==='opgeslagen'`), 'Zeewind is confirmed per song');
  const z3 = await doc(s2), r2 = await revs(s2);
  check(z3.body === 'Tempo: 99\n' + songBody('Zeewind', `Link: ${DEEZER2}\nMusicBrainz: ${MBID2}\nISRC: ${ISRC2}\n`), 'the confirmed sources are added to the newer text', z3.body);
  check(r2.length === 3 && r2[0].label === 'Bronnen: Deezer, MusicBrainz gekoppeld · via zoeken', 'one more revision, labelled', r2);
  check((await doc(s3)).body === b3 && (await revs(s3)).length === 1, 'the own song is untouched');
  await A.click('#bsClose');
  // Repertoire: the filter "Zonder bronnen" lists only songs to look up.
  await A.go('/liedjes');
  await A.ev(STUB);
  await A.until(`return !!document.querySelector('#sFilter [data-f=bronnen]')`);
  await A.click('#sFilter [data-f=bronnen]');
  check(await A.until(`const l=[...document.querySelectorAll('#sList [data-k]')].map(b=>b.querySelector('b').textContent);return l.length===1&&l[0]==='Havenlicht'&&l`), 'Zonder bronnen lists only the song without sources (not the own song)',
    await A.ev(`return document.getElementById('sList').innerText`));
  check(await A.ev(`return document.querySelector('#sList [data-bulk-sources]')?.textContent.includes('Bronnen aanvullen (1)')`), 'a button offers Bronnen aanvullen for them');
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(200); await A.shot(`${SHOTS}/bulksources-filter-${w}.png`) }
  await A.size(1440, 900);
  await A.click('#sList [data-bulk-sources]');
  check(await A.until(`return document.getElementById('bsWhat')?.textContent.includes('Zonder bronnen · 1 liedje') && ${row(s4)}==='wacht'`), 'the filter opens the same run for those songs');
  await sleep(200);
  check(await A.ev(`return calls.length===0`), 'and asks nothing until Start');
  // Spotify finds Havenlicht: the cell shows Spotify's result with the Spotify
  // logo and Openen in Spotify (O28, Developer Policy II.4.1, II.5).
  await A.ev(`const f=window.fetch;window.fetch=async (url,opt)=>{if(url==='/api/song-lookup'&&opt?.method==='POST'&&JSON.parse(opt.body).service==='spotify')
    return Response.json({results:[{title:'Havenlicht',artist:'Voorbeeld',album:'Kades',duration:190,source:'Spotify',spotify:'https://open.spotify.com/track/7777777777DDDDDDDDDDDD'}]});return f(url,opt)}`);
  await A.click('#bulkSources [data-start]');
  check(await A.until(`return document.querySelector('#bulkSources [data-count]')?.textContent==='1 van 1 klaar' && !!document.querySelector('#bulkSources .bs-row[data-song="${s4}"] [data-col=spotify] input')`, 20000), 'Spotify suggests a track for Havenlicht',
    await A.ev(`return document.getElementById('bulkSources').innerText`));
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h); await sleep(250);
    await A.ev(`document.querySelector('#bulkSources .bs-row[data-song="${s4}"] [data-col=spotify]')?.scrollIntoView({block:'center',inline:'center'})`); await sleep(100);
    const attr = await spotifyAttributed(A, `#bulkSources .bs-row[data-song="${s4}"] [data-col=spotify]`, 'https://open.spotify.com/track/7777777777DDDDDDDDDDDD');
    check(attr === true, `${w}: the Spotify suggestion carries Spotify's logo and Openen in Spotify`, attr);
    if (SHOTS) await A.shot(`${SHOTS}/bulksources-spotify-${w}.png`);
  }
  await A.size(1440, 900);
  await A.click('#bsClose');
  finish();
} catch (e) { finish(e) }
