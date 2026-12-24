// Browser test of loose recordings and song tracks (Sporen; docs/TRACKS.md, band leader 16 Dec 2026). A home take uploaded from the song's Opnames panel lands under the song and in Opnames' Losse
// opnames; published, it becomes the song's reference; an Origineel and two stems (one group) show in
// the song's Sporen; the Soort filter narrows Opnames; the editor opens on a loose recording; an
// Origineel can never be shared into a space with another band (the server refuses; the app offers no
// button).
// usage: node test/e2e/tracks.mjs <baseURL> <invite (band A)> <invite (band B)>
import { sources } from './song-actions.mjs';
import { page as newPage, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const path = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const req = (method, p, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(p)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();return {status:r.status,j:t?JSON.parse(t):null}})()`;
// Short WAVs (8 kHz mono, a tone): window.__wav(name, seconds, hz).
const WAVS = `window.__wav=(name,sec,hz)=>{const rate=8000,n=rate*sec,data=new Int16Array(n);
  for(let i=0;i<n;i++)data[i]=Math.round(8000*Math.sin(2*Math.PI*hz*i/rate));
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);return new File([b],name,{type:'audio/wav',lastModified:Date.parse('2026-12-14T20:00:00')})}`;
const pick = files => `${WAVS};const dt=new DataTransfer();for(const [n,s,h] of ${JSON.stringify(files)})dt.items.add(window.__wav(n,s,h));const i=document.getElementById('rFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`;
const tracks = song => `return (await (await fetch('/api/songs/${song}/tracks')).json())`;

try {
  const A = await newPage(BASE), X = await newPage(BASE);
  await A.join(INV1, 'Anna'); await X.join(INV2, 'Xander');
  await A.size(1440, 900);
  const song = (await A.ev(req('POST', '/api/songs', { body: 'Title: Zomerlied\nArtist: Iemand anders\n\n[Couplet]\nC G\nZomaar een regel\n' }))).j.id;

  // ----- a home take from the song's Opnames panel -----
  const openPanel = async () => {
    await A.go(`/liedjes/${song}`);
    await A.until(`const b=document.getElementById('sRecBtn');return b&&!b.hidden`, 8000);
    await sources(A);
    return A.until(`return document.querySelector('#sRecs .sporen')`, 8000);
  };
  check(await openPanel(), 'the song\'s Opnames panel has a Sporen section');
  check(await A.ev(`return ['original','backing','karaoke','stem','home'].every(k=>document.querySelector('#sRecs [data-tadd='+k+']'))`), 'Sporen: an upload button for each missing kind, stems and a home take');
  await A.click('#sRecs [data-tadd=home]');
  check(await A.until(`return ${path}==='/opnames'&&document.querySelector('#rForm [data-kind=home][aria-pressed=true]')&&+document.querySelector('#rForm [name=song]').value===${song}`, 8000),
    'Thuisopname toevoegen: the upload form with the song preset and the kind Thuisopname',
    await A.ev(`return [${path},location.search,document.querySelector('#rForm')?.outerHTML.slice(0,300)]`));
  check(await A.ev(`return !document.querySelector('#rForm [name=event]')&&!!document.querySelector('#rForm [name=own]')?.checked`), 'a home take asks no night (no event) and is own work by default');
  await A.ev(pick([['thuis.wav', 6, 330]]));
  await A.until(`return !document.querySelector('#rForm [type=submit]').disabled`);
  await A.click('#rForm [type=submit]');
  const home = await A.until(`const m=/\\/opnames\\/(\\d+)/.exec(${path});return m&&+m[1]`, 8000);
  const homeRec = await A.until(`const r=await (await fetch('/api/recordings/${home}')).json();return r.state==='draft'&&r.chapters.length===1&&r.chapters[0].song===${song}&&r`, 30000);
  check(homeRec && homeRec.kind === 'home' && homeRec.song === song && homeRec.own_work && homeRec.visibility === 'private', 'uploaded: a private home take of the song, one chapter on the song',
    await A.ev(`const r=await (await fetch('/api/recordings/${home}')).json();return [r.kind,r.song,r.own_work,r.visibility,r.state,r.chapters]`));
  check(await A.until(`return document.querySelector('#rMain .rkind.k-home')&&!document.querySelector('#rnHead')?.textContent.trim()&&document.getElementById('recEd').hidden`, 8000),
    'its page: the recording without a night (kind chip, no night header), not straight into the editor');

  // Under the song (Opnames is per song, K27).
  await openPanel();
  check(await A.until(`return document.querySelector('#sRecs .rtl [data-rp]')&&document.querySelectorAll('#sRecs .rtl > li.sr-t').length===1`, 8000), 'the home take is a version of the song in its Opnames panel');

  // Published for the band, it can become the reference.
  await A.go(`/opnames/${home}`);
  await A.until(`return document.querySelector('#rMain [data-a=lshare]')`, 8000);
  await A.click('#rMain [data-a=lshare]');
  check(await A.until(`const r=await (await fetch('/api/recordings/${home}')).json();return r.visibility==='band'`, 8000), 'Publiceren voor de band: the band hears the home take');
  await A.until(`return document.querySelector('#rMain [data-a=ref]')`, 8000);
  await A.click('#rMain [data-a=ref]');
  check(await A.until(`const r=await (await fetch('/api/recordings/refs?song=${song}')).json();return r[0]?.recording===${home}`, 8000), 'the home take is the song\'s reference');
  check(await A.until(`return document.querySelector('#rMain [data-a=ref][aria-pressed=true]')`, 4000), 'its Referentie button is on');

  // ----- an Origineel and two stems from Sporen -----
  await openPanel();
  await A.click('#sRecs [data-tadd=original]');
  check(await A.until(`return document.querySelector('#rForm [data-kind=original][aria-pressed=true]')&&document.querySelector('#rForm .rights')`, 8000), 'Origineel: the form says it stays inside the band');
  check(await A.ev(`return !document.querySelector('#rForm [name=own]')`), 'no eigen-werk tick for another artist\'s track');
  await A.ev(pick([['origineel.wav', 5, 440]]));
  await A.until(`return !document.querySelector('#rForm [type=submit]').disabled`);
  await A.click('#rForm [type=submit]');
  const orig = await A.until(`const m=/\\/opnames\\/(\\d+)/.exec(${path});return +m?.[1]!==${home}&&m&&+m[1]`, 8000);
  await A.until(`const r=await (await fetch('/api/recordings/${orig}')).json();return r.state==='draft'&&r`, 30000);

  await openPanel();
  await A.click('#sRecs [data-tadd=stem]');
  await A.until(`return document.querySelector('#rForm [data-kind=stem][aria-pressed=true]')`, 8000);
  await A.ev(pick([['bas.wav', 4, 110], ['drums.wav', 4, 200]]));
  check(await A.until(`return document.querySelectorAll('#rForm .rstems input').length===2`), 'two stems: a part for each file');
  await A.type('#rForm [name=lab0]', 'Bas'); await A.type('#rForm [name=lab1]', 'Drums');
  await A.click('#rForm [type=submit]');
  const t = await A.until(`const t=${tracks(song).slice(7)};return t.stem.length===2&&t.stem.every(s=>s.state!=='uploading')&&t`, 30000);
  check(t && t.stem[0].stem_group && t.stem[0].stem_group === t.stem[1].stem_group && t.stem.map(s => s.stem_label).sort().join() === 'Bas,Drums', 'the stems are one group, each with its part', t?.stem);
  check(t && t.original.length === 1 && t.original[0].id === orig && t.home.length === 1, 'the tracks endpoint lists the original and the home take', t);

  // The Sporen section shows them.
  await openPanel();
  const sp = await A.until(`const s=document.querySelector('#sRecs .sporen');return s&&s.querySelector('[data-tk="${orig}"]')&&s.querySelectorAll('.sp-g').length===1&&{
    orig:!!s.querySelector('[data-tk="${orig}"] [data-tp]'),stems:[...s.querySelectorAll('.sp-t[data-tk]')].map(l=>l.querySelector('.sp-k').textContent),
    adds:[...s.querySelectorAll('[data-tadd]')].map(b=>b.dataset.tadd)}`, 8000);
  check(sp && sp.orig && sp.stems.includes('Bas') && sp.stems.includes('Drums'), 'Sporen: the Origineel with play, the stem group with Bas and Drums', sp);
  check(sp && !sp.adds.includes('original') && sp.adds.includes('backing') && sp.adds.includes('karaoke'), 'upload buttons only for the kinds still missing', sp?.adds);
  await A.click(`#sRecs [data-tk="${orig}"] [data-tp]`);
  check(await A.until(`return document.getElementById('recAudio')?.src.includes('/recordings/${orig}/audio')`, 8000), 'play on a track plays it in the player',
    await A.ev(`return [document.getElementById('recAudio')?.src,document.querySelectorAll('#sRecs').length,document.querySelector('#sRecs [data-tk="${orig}"]')?.outerHTML.slice(0,200)]`));

  // ----- K27 (20 Dec): a studio day is an appointment; its Erna shows the day's mixes and stems as the studio card -----
  const today = await A.ev(`const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
  const stemDay = t?.stem?.[0]?.day || today; // the stems' own day is the studio day's
  const studio = (await A.ev(req('POST', '/api/planner/events', { day: stemDay, part: 'middag', kind: 'studio', state: 'bevestigd', place: 'Studio Noord' }))).j;
  check(studio?.id > 0 && studio.kind === 'studio', 'a studio day is an appointment kind', studio);
  await A.go(`/afspraak/${studio.id}?fase=erna`);
  const card = await A.until(`const c=document.querySelector('#vAfspraak [data-b=studio]');return c&&c.querySelector('.afstudio')&&{text:c.querySelector('h3').textContent,stems:c.querySelectorAll('.afstudio .k-stem').length,play:!!c.querySelector('[data-studio-play]')}`, 8000);
  check(card && /Studiodag/.test(card.text) && /2 partijen/.test(card.text) && card.stems === 2 && card.play, 'Erna of the studio day: the studio card ("Studiodag · … · 2 partijen", W45) with both stems to play', card ?? { stemDay, text: await A.ev(`return document.querySelector('#vAfspraak [data-b=studio]')?.textContent`) });

  // ----- the editor on a loose recording -----
  await A.go(`/opnames/${home}`);
  await A.until(`return document.querySelector('#rMain [data-a=edit]')`, 8000);
  await A.click('#rMain [data-a=edit]');
  check(await A.until(`return !document.getElementById('recEd').hidden&&document.querySelector('#rnRec #recEd')&&/\\/opnames\\/${home}\\/bewerken$/.test(${path})`, 8000),
    'Bewerken: the editor in the page of the recording without a night', await A.ev(`return [${path},document.getElementById('recEd').hidden]`));
  await A.click('[data-e=done]');
  await A.until(`return document.getElementById('recEd').hidden`);

  // ----- an Origineel never leaves the band -----
  await A.go(`/opnames/${orig}`);
  await A.until(`return document.querySelector('#rMain [data-a=lshare]')`, 8000);
  await A.click('#rMain [data-a=lshare]');
  await A.until(`const r=await (await fetch('/api/recordings/${orig}')).json();return r.visibility==='band'`, 8000);
  check(await A.until(`return document.querySelector('#rMain .rights')&&!document.querySelector('#rMain [data-a=xshare]')`, 8000), 'a published Origineel: the rights note, no Delen met andere band');
  const sp1 = (await A.ev(req('POST', '/api/spaces', { name: 'Samen' }))).j;
  const inv = (await A.ev(req('POST', `/api/spaces/${sp1.id}/invites`))).j;
  await X.ev(req('POST', `/api/space-invites/${inv.token}`));
  const chans = (await A.ev(req('GET', `/api/convs?space=${sp1.id}`))).j;
  const refused = await A.ev(req('POST', `/api/convs/${chans[0].id}/messages`, { text: 'luister', card: { kind: 'recording', id: orig } }));
  check(refused.status === 400, 'sharing the Origineel into a space is refused by the server', refused);
  const ok = await A.ev(req('POST', `/api/convs/${chans[0].id}/messages`, { text: 'onze thuisopname', card: { kind: 'recording', id: home } }));
  check(ok.status === 201 || ok.status === 200, 'the home take (own work) may go', ok.status);

  // ----- K27: an idea without a song is in Opnames, under Jams en losse stukken -----
  const idea = await A.ev(`${WAVS};const f=window.__wav('riff.wav',3,330),b=new Uint8Array(await f.arrayBuffer());
    let r=await (await fetch('/api/recordings',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'Riffje',kind:'home',origin:'idee',day:'2026-12-15',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();return r`);
  check(idea?.id > 0, 'setup: a phone idea without a song', idea);
  await A.until(`const r=await (await fetch('/api/recordings/${idea.id}')).json();return r.state!=='uploading'&&r.origin==='idee'`, 20000);
  await A.go('/opnames');
  await A.until("return !!document.querySelector('#vRec.active [data-oscope=loose]')"); await A.click('#vRec.active [data-oscope=loose]'); // S54: jams and loose pieces have their own tab
  const row = await A.until(`const r=document.querySelector('#rList .rs-loose .rs-lrow[data-loose="${idea.id}"]');return r&&{text:r.textContent,song:!!r.querySelector('[data-lsong]')}`, 8000);
  check(row && /Riffje/.test(row.text) && row.song, 'Opnames: the idea is under Jams en losse stukken, with Bij een liedje', row);
  finish();
} catch (e) { finish(e) }
