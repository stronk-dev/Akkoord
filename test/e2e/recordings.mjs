// Browser test of session recordings: from the planner's day to the upload
// form, a WAV generated in the page (talk, a song, silence, talk, a song) sent
// in two chunks, the browser's analysis proposing chapters and skips, chapters
// from the event's setlist, the uploader's own round (invisible to the band,
// a helper invited, then shared with an unread marker), a second member
// listening (playback jumps over the skipped talk), the song's Opnames (song bar),
// sessies, the reference take, A/B, Luisteren and Meespelen (TAKES.md),
// the editor (undo/redo, S, snapping to silence, chapter gain, auditioning a
// cut, J/K/L; the rest in recedit.mjs), zoom and pan when listening, the server's ffmpeg jobs (measured duration,
// peaks, proxy, renders) when the server has ffmpeg, and resuming an upload
// that was broken off. The listening volume on the recording's page, a take's
// and the mini player (Player volume, 16 Dec).
// usage: node test/e2e/recordings.mjs <baseURL> <invite1> <invite2> [screenshot dir] (or E2E_SHOTS)
import { sources } from './song-actions.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { oneTransport } from './onetransport.mjs';
const [BASE, INV1, INV2, SHOTS = process.env.E2E_SHOTS] = process.argv.slice(2);
const DAY = '2026-12-12';

// A WAV at 44.1 kHz stereo: 22.9 MB, so the 16 MB chunks make two requests.
const MAKE_WAV = `
  const rate=44100, sec=130, n=rate*sec, data=new Int16Array(n*2);
  let seed=7; const r=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32};
  const put=(i,v)=>{const s=Math.max(-32767,Math.min(32767,Math.round(v*32767)));data[2*i]=s;data[2*i+1]=s};
  const chords=[[110,138.6,164.8],[98,123.5,146.8],[87.3,110,130.8],[82.4,103.8,123.5]];
  const music=(a,b)=>{for(let i=a*rate;i<b*rate;i++){const t=i/rate,ch=chords[Math.floor(t/2)%4];let s=0;
    for(const f of ch)for(let h=1;h<=4;h++)s+=0.05/h*Math.sin(2*Math.PI*f*h*t);
    const bt=t%0.5,e8=t%0.25;s+=bt<0.12?Math.exp(-bt*30)*(0.35*Math.sin(2*Math.PI*55*bt)+0.25*(r()*2-1)):0;s+=e8<0.04?Math.exp(-e8*90)*0.08*(r()*2-1):0;put(i,s)}};
  const talk=(a,b)=>{let i=a*rate;const end=b*rate;while(i<end){const syl=3+Math.floor(r()*6);
    for(let k=0;k<syl&&i<end;k++){const len=Math.round((0.1+r()*0.15)*rate),f0=100+r()*80,amp=0.15+r()*0.2;let ph=0;
      for(let j=0;j<len&&i+j<end;j++){const env=Math.sin(Math.PI*j/len)**2;ph+=f0/rate;put(i+j,amp*env*(2*(ph%1)-1)*0.6)}
      i+=len+Math.round((0.04+r()*0.08)*rate)}
    i+=Math.round((0.3+r()*0.6)*rate)}};
  const quiet=(a,b)=>{for(let i=a*rate;i<b*rate;i++)put(i,(r()*2-1)*0.0003)};
  talk(0,15); music(15,65); quiet(65,72); talk(72,80); music(80,130);
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,2,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*4,true);v.setUint16(32,4,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  window.__wav=new File([b],'repetitie.wav',{type:'audio/wav',lastModified:Date.parse('${DAY}T21:00:00')});`;
const pick = (sel) => `const dt=new DataTransfer();dt.items.add(window.__wav);const i=document.querySelector(${JSON.stringify(sel)});i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`;
// The night key of a recording (the night page, /opnames/sessie/{key}; K27: the library has no session rows).
const nightKeyOf = (r) => `n${r.day}_${r.part || ''}_${r.event || 0}`;
// S54: Alles afspelen lives in the player's ⋯; the zoom is Ctrl+scroll (or a trackpad pinch) on the waveform.
const playAll = async P => {
  await P.click('.rtrans [data-a=pmore]');
  await P.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(x=>x.textContent.includes('Alles afspelen'))`);
  await P.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.includes('Alles afspelen')).click()`);
};
const zoomIn = P => P.ev(`const c=document.getElementById('rCanvas'),r=c.getBoundingClientRect();c.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey:true,deltaY:-70,clientX:r.left+r.width/2,clientY:r.top+r.height/2}))`);
const post = (path, body) => `return (await fetch(${JSON.stringify(path)},{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(body)})})).json()`;

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  const tap = (P, sel) => P.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true });

  // Two songs on a setlist, played at a rehearsal in the planner.
  await A.go('/liedjes');
  const s1 = await A.ev(post('/api/songs', { body: 'Title: Eerste nummer\nLink: https://www.youtube.com/watch?v=dQw4w9WgXcQ\n\n[Intro]\nC G\n' }));
  const s2 = await A.ev(post('/api/songs', { body: 'Title: Tweede nummer\n\n[Intro]\nAm F\n' }));
  const set = await A.ev(post('/api/setlists', { name: 'Repetitieset', items: [{ song: s1.id }, { break: true }, { song: s2.id }] }));
  const ev = await A.ev(post('/api/planner/events', { day: DAY, part: 'avond', kind: 'repetitie', start: '20:00', place: 'Oefenruimte', setlist: set.id }));
  check(s1.id && s2.id && set.id && ev.id, 'songs, setlist and rehearsal made', { s1, s2, set, ev });

  // Planner day -> "Toevoegen" (Toevoegen in Opnames, the day filled in; K27 step 2).
  await A.go('/planner/' + DAY.slice(0, 7));
  await A.until(`return !!document.querySelector('#plGrid .pday')`); await A.ev(`document.querySelector('#plGrid [data-a=gone][aria-expanded=false]')?.click()`); // G24: past weeks of this month fold
  await A.click(`.pday[data-day="${DAY}"] .dn`);
  check(await A.until(`return !!document.querySelector('#plRecs a[href="/opnames?dag=${DAY}"]')`), 'planner day: recordings section with an add link');
  await A.click(`#plRecs a[href="/opnames?dag=${DAY}"]`);
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/opnames'&&document.getElementById('vRec').classList.contains('active')&&document.querySelector('#rForm [name=day]')?.value==='${DAY}'`), 'add link opens the upload form for that day');
  check(await A.ev(`return document.querySelector('[data-nav=opnames]').classList.contains('on')`), 'rail: Opnames is on');

  // Pick the file; the form keeps the planner's day and picks its only event.
  await A.ev(MAKE_WAV);
  await A.ev(pick('#rFile'));
  check(await A.until(`const f=document.getElementById('rForm');return f&&!f.querySelector('[type=submit]').disabled&&f.querySelector('[name=event]').value==='${ev.id}'&&f.querySelector('[name=name]').value==='repetitie'`), 'file picked: name, day and event filled in',
    await A.ev(`const f=document.getElementById('rForm');return f&&[f.querySelector('[name=event]').value,f.querySelector('[name=day]').value,f.querySelector('[name=name]').value]`));
  await A.ev(`window.__chunks=[];const f0=window.fetch;window.fetch=(u,o)=>{if(String(u).includes('/chunk'))window.__chunks.push(String(u));return f0(u,o)}`);
  await A.click('#rForm [type=submit]');
  const id = await A.until(`const m=/^\\/opnames\\/(\\d+)(?:\\/bewerken)?$/.exec(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''));return m&&+m[1]`, 8000);
  check(id > 0, 'upload starts: URL points at the recording', id);

  const rec = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state==='draft'&&r.chapters.length&&r.peaks.length&&r`, 60000);
  check(rec && rec.size === 130 * 44100 * 4 + 44 && rec.ext === 'wav', 'upload complete: a draft WAV of the right size', rec && { size: rec.size, ext: rec.ext, state: rec.state });
  check((await A.ev(`return window.__chunks.length`)) === 2, 'sent in two chunks', await A.ev(`return window.__chunks`));
  check(rec && Math.abs(rec.duration - 130) < 0.5, 'duration reported', rec?.duration);
  check(rec && rec.event === ev.id && rec.setlist === set.id && rec.part === 'avond', 'linked to the rehearsal, setlist through the event', rec && { event: rec.event, setlist: rec.setlist, part: rec.part });
  const chs = rec?.chapters ?? [], skips = rec?.skips ?? [];
  check(chs.length === 2 && Math.abs(chs[0].start - 15) < 3 && Math.abs(chs[0].end - 65) < 3 && Math.abs(chs[1].start - 80) < 3 && chs[1].end > 127, 'analysis: two songs as chapters', chs);
  check(skips.length >= 2 && skips.some(s => s.start < 1 && Math.abs(s.end - 15) < 3) && skips.some(s => Math.abs(s.start - 65) < 3 && Math.abs(s.end - 80) < 3), 'analysis: the talk and silence as skips', skips);
  check(rec && rec.peaks.length > 100 && rec.peaks.length <= 8000, 'waveform peaks stored', rec?.peaks.length);
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/opnames/${id}/bewerken'&&!document.getElementById('recEd').hidden&&[...document.querySelectorAll('#reSide .re-segs [data-si]')].filter(b=>b.textContent.startsWith('Nummer')).length===2`), 'after the upload the editor opens with the songs');

  // Chapters get the setlist's songs, in order, breaks skipped.
  await A.click('[data-e=assign]');
  const named = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.chapters[0]?.song===${s1.id}&&r.chapters[1]?.song===${s2.id}&&r`, 8000);
  check(named && named.chapters[0].title === '' && named.chapters[1].item === 2, 'chapters linked to the setlist songs (named by the song: no subtitle)', named?.chapters);
  check(await A.until(`return [...document.querySelectorAll('#reSide .re-segs [data-si] b')].map(b=>b.textContent).filter(t=>t!=='Pauze').join('|')==='Eerste nummer|Tweede nummer'`), 'the editor names linked segments by their song');
  await A.click('[data-e=done]');
  await A.until(`return document.getElementById('recEd').hidden`);

  // ----- the uploader's own round: nobody else sees it -----
  await B.go('/opnames');
  // Nothing to show yet: no search, modes, views or filters over nothing; the first step in words (U83).
  check(await B.until(`const l=document.getElementById('rLib');return l?.classList.contains('rl-bare')&&/Nog geen opnames\\. Neem/.test(l.querySelector('.rl-empty')?.textContent||'')`, 8000), 'empty Opnames names the first step', await B.ev(`return document.getElementById('rLib')?.textContent.slice(0,300)`));
  check(await B.ev(`const l=document.getElementById('rLib');return ['#rlQ','.rmode','.rl-view','#rlFiltBtn'].every(s=>!l.querySelector(s)?.getClientRects().length)&&!!document.getElementById('rNew').getClientRects().length`), 'empty Opnames: only Opname toevoegen in the toolbar');
  check(await B.ev(`return (await fetch('/api/recordings/${id}')).status`) === 404, 'own round: another member gets 404 for the recording');
  check(await B.ev(`return (await fetch('/api/recordings/${id}/audio')).status`) === 404, 'own round: and for its audio');
  check(await B.ev(`return (await (await fetch('/api/recordings')).json()).length`) === 0, 'own round: not in the band\'s list');
  for (const k of ['band', 'takes', 'bronnen', 'alles'])
    check((await B.ev(`return (await (await fetch('/api/recordings/library?kind=${k}&archived=all')).json()).total`)) === 0, `own round: not in the band's library (${k})`);
  // K27 (20 Dec): the evenings are in Agenda → Geweest; another member's row of that evening counts no recording,
  // and the night page shows no trace of the private round.
  await B.go('/agenda/geweest');
  check(await B.until(`const r=[...document.querySelectorAll('#snPast a.snLine')].find(a=>a.getAttribute('href').endsWith('/afspraak/${ev.id}?fase=erna'));return !!r&&!/opname|take/.test(r.textContent)`), 'own round: the evening in Geweest of others counts no recording');
  await B.go(`/opnames/sessie/n${DAY}_avond_${ev.id}`);
  await B.until(`return document.querySelector('.view.active')&&!document.querySelector('.view.active')?.textContent.includes('Laden…')`);
  await sleep(400);
  check(await B.ev(`return !document.querySelector('#rnHead .rbadge.own,#rnHead [data-sa=edit],#rnRec [data-a=edit]')&&!document.getElementById('vRec').textContent.includes('Eigen ronde')&&!document.getElementById('vAfspraak').textContent.includes('Eigen ronde')`), 'own round: not on the evening (the night link lands there, I09) of others');
  // The uploader's own private source: on its night page, "Eigen ronde", with Bron bewerken.
  await A.go('/opnames/' + id);
  check(await A.until(`return !!document.querySelector('#rnHead .rbadge.own')&&!!document.querySelector('#rnHead [data-sa=edit][data-id="${id}"]')`), 'the private source on the uploader\'s night page: Eigen ronde, Bron bewerken',
    await A.ev(`return {path:location.pathname+location.search,head:document.getElementById('rnHead')?.textContent.slice(0,200)}`));
  check(await A.until(`return !!document.querySelector('#rnHead .rbadge.own')&&!document.querySelector('#rMain [data-a=share]')?.checkVisibility()&&!document.querySelector('[data-a=publish]')`), 'the uploader sees the private round, without an exposed full-source action');
  // Bron bewerken on its night page lands in its editor (the session's workspace).
  await A.click(`#rnHead [data-sa=edit][data-id="${id}"]`);
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/opnames/sessie/n${DAY}_avond_${ev.id}/bewerken'&&!document.getElementById('recEd').hidden&&document.getElementById('recEd').parentElement.id==='rnRec'`), 'Bron bewerken: its night page in edit mode, for its uploader');
  await A.click('[data-e=done]');
  await A.until(`return document.getElementById('recEd').hidden`);
  check(await A.until(`const m=document.getElementById('rMain');return m.querySelector('.rbar .pri')?.dataset.a==='edit'&&!m.querySelector('#rChaps')&&!m.querySelector('[data-a=cplay],[data-a=fav],[data-a=ckeep],[data-a=cloop]')&&m.querySelector('.reds')`),
    'the source\'s listening view is minimal: Bewerken first, a summary, no list of per-song buttons');
  await B.go('/planner/' + DAY.slice(0, 7));
  await B.until(`return !!document.querySelector('#plGrid .pday')`); await B.ev(`document.querySelector('#plGrid [data-a=gone][aria-expanded=false]')?.click()`); // G24: past weeks of this month fold
  await B.click(`.pday[data-day="${DAY}"] .dn`);
  await B.until(`return document.querySelector('#plRecs a.add')`);
  check(!(await B.ev(`return !!document.querySelector('#plRecs a[href="/opnames/${id}"]')`)), 'own round: not on the planner day of others');

  // ----- "Selectie publiceren": the second song as its own recording (a take) for the band -----
  // Publishing lives in the editor: a chip per song and one action in the toolbar.
  await A.go('/opnames/' + id + '/bewerken');
  await A.until(`return document.querySelector('#rePub:not([disabled])')`);
  check(await A.ev(`return document.getElementById('rePubL').textContent`) === 'Selectie publiceren', 'the editor\'s toolbar: Selectie publiceren');
  check(await A.until(`return [...document.querySelectorAll('#reSide .re-segs .re-chip')].map(e=>e.textContent).join('|')==='niet gepubliceerd|niet gepubliceerd'`), 'editor: each song has a chip "niet gepubliceerd"',
    await A.ev(`return [...document.querySelectorAll('#reSide .re-segs .re-chip')].map(e=>e.textContent)`));
  await A.click('#rePub');
  await A.until(`return document.querySelectorAll('#rReview .rReviewList input').length===2`);
  await A.click('#rReview [data-pick=none]');
  check(await A.ev(`return document.querySelector('#rReview [data-pick=publish]').disabled`), 'an empty selection cannot be published');
  await A.ev(`document.querySelectorAll('#rReview .rReviewList input')[1].click()`);
  await A.click('#rReview [data-pick=publish]');
  check(await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.chapters[0].omit===true&&!r.chapters[1].omit`), 'the choice is saved with the recording');
  const take = await B.until(`const r=await (await fetch('/api/recordings')).json();return r.length===1&&r[0].take&&r[0].id!==${id}&&r[0]`, 60000);
  const ch2 = named.chapters[1], keep2 = (ch2.end - ch2.start) - skips.reduce((a, s) => a + Math.max(0, Math.min(s.end, ch2.end) - Math.max(s.start, ch2.start)), 0);
  check(take && take.chapters.length === 1 && take.chapters[0].start === 0 && take.chapters[0].song === s2.id && take.skips.length === 0 && Math.abs(take.chapters[0].end - keep2) < 0.3,
    'the band gets a separate recording: only the chosen song, from 0', take && { chapters: take.chapters, keep2 });
  check(take && !('source' in take) && !('source_id' in take) && !('source_chapter' in take) && !named.chapters.some(c => JSON.stringify(take).includes(c.id)), 'nothing in it points back at the source', take);
  check(await B.ev(`return (await fetch('/api/recordings/${id}')).status`) === 404 && await B.ev(`return (await fetch('/api/recordings/${id}/audio')).status`) === 404, 'the source stays private');
  check(await A.until(`return [...document.querySelectorAll('#reSide .re-segs .re-chip')].map(e=>e.textContent).join('|')==='niet gepubliceerd|gepubliceerd →'&&document.querySelector('#reSide .re-segs a.re-chip.published')?.getAttribute('href')==='/opnames/${take.id}'`, 20000), 'editor: the published song\'s chip says so and links to its take',
    await A.ev(`return [...document.querySelectorAll('#reSide .re-segs .re-chip')].map(e=>e.outerHTML)`));
  await A.go('/opnames/' + id);
  check(await A.until(`return document.querySelector('#rMain .reds')?.textContent.includes('1 nummer gepubliceerd')`, 20000), 'the source\'s summary: what was published');
  await A.click('#rMain [data-a=more]');
  check(await A.until(`return document.querySelector('#rMain .rmore [data-a=srcdel]')`), 'Meer offers to free the source\'s space (Hele opname verwerken)');
  check(await A.until(`const r=await fetch('/api/recordings/${id}/process');return r.ok&&(await r.json()).token`, 15000),
    'the preview is ready after the source work finishes');
  await A.click('#rMain .rmore [data-a=srcdel]');
  check(await A.until(`const d=document.querySelector('dialog.dlg[open]');return d?.textContent.includes('Hele opname verwerken?') &&
    d.textContent.includes('Tweede nummer') && d.textContent.includes('favorieten en referenties') && d.textContent.includes('ongepubliceerde stukken')`),
    'the uploader sees the named take and the cost of removing the whole recording');
  await A.click('dialog.dlg[open] button[value=""]');
  check(await A.until(`return !document.querySelector('dialog.dlg[open]') && (await fetch('/api/recordings/${id}/audio',{headers:{Range:'bytes=0-4'}})).ok`),
    'cancelling leaves the original playable');
  // The editor links source and take, for the uploader; the band never learns the source.
  await A.go('/opnames/' + id + '/bewerken');
  check(await A.until(`return document.querySelector('#reSrc .re-eds a[href="/opnames/${take.id}"]')`), 'the editor of the source: "Gepubliceerd als" links to the take');
  await A.go('/opnames/' + take.id + '/bewerken');
  check(await A.until(`return document.querySelector('#reSrc .re-ed[href="/opnames/${id}"]')?.textContent.includes('Editie van')`), 'the uploader\'s editor of the take: "Editie van" the source');
  check(!('source' in await B.ev(`return await (await fetch('/api/recordings/${take.id}')).json()`)), 'the band gets no source link');
  await A.go('/opnames/' + id + '/bewerken');
  await A.until(`return document.querySelector('#rePub:not([disabled])')`);
  // Publishing again without changes does nothing.
  await A.ev(`document.getElementById('toast').hidden=true`);
  await A.click('#rePub');
  await A.until(`return document.querySelectorAll('#rReview .rReviewList input').length===2`);
  await A.click('#rReview [data-pick=publish]');
  check(await A.until(`const t=document.getElementById('toast');return !t.hidden&&/al gepubliceerd, ongewijzigd/i.test(t.textContent)`), 'publishing again unchanged: "al gepubliceerd, ongewijzigd"');
  check(await B.ev(`return (await (await fetch('/api/recordings')).json()).length`) === 1, 'no second take');
  await B.go('/opnames/' + take.id);
  check(await B.until(`return document.querySelector('#rnTakes .rl-t[data-id="${take.id}"].cur')&&document.querySelector('#rMain .rhead h2 .tname')?.textContent==='Tweede nummer'`), 'the band opens it: its night page, the take highlighted');
  check(await B.until(`const m=document.getElementById('rMain');return m.querySelector('[data-a=fav]')&&m.querySelector('[data-a=ref]')&&m.querySelector('[data-a=keep]')&&m.querySelector('[data-a=ab]')&&m.querySelector('.rpills .tpill')&&m.querySelector('#rCms')
    &&!m.querySelector('[data-a=edit],[data-a=edpub],[data-a=pubupd],#rChaps,[data-a=cplay],[data-a=ckeep]')`), 'a bandmate\'s take page is a clean listening page: favourite, reference, Bewaard, A/B, pills, conversation; no editor buttons');
  check(await B.until(`const a=document.getElementById('recAudio');return a.readyState>=1&&a.duration<${keep2 + 1}&&a.duration>${keep2 - 1}`, 20000), 'its audio is just that song', await B.ev(`return document.getElementById('recAudio').duration`));
  // ----- the take and its private source, seen by the band and by the uploader (TAKES.md §9 step 1) -----
  // The header stacks: no part overlaps another, nothing sticks out sideways (a class clash once made it four columns).
  // A take's header is split around its waveform (U56 #7): title above, facts and buttons below; check both parts.
  const headOk = `const hs=[...document.querySelectorAll('#rMain .rhead')];if(!hs.length||hs.some(h=>!h.offsetParent))return false;
    const kids=hs.flatMap(h=>[...h.children]).filter(e=>e.offsetParent&&e.getBoundingClientRect().height>0).map(e=>e.getBoundingClientRect());
    const over=kids.some((r,i)=>kids.some((q,j)=>j>i&&r.left<q.right-1&&q.left<r.right-1&&r.top<q.bottom-1&&q.top<r.bottom-1));
    const t=hs[0].querySelector('h2').getBoundingClientRect();
    return !over&&hs.every(h=>h.scrollWidth<=h.clientWidth+1)&&t.right<=hs[0].getBoundingClientRect().right+1&&kids.length>2`;
  const headWhy = `return [...document.querySelectorAll('#rMain .rhead')].map(h=>({sw:h.scrollWidth,cw:h.clientWidth,kids:[...h.children].map(e=>[e.className||e.tagName,Math.round(e.getBoundingClientRect().left),Math.round(e.getBoundingClientRect().top),Math.round(e.getBoundingClientRect().right),Math.round(e.getBoundingClientRect().bottom),e.scrollWidth])}))`;
  for (const [w, hgt] of [[1400, 900], [390, 844]]) {
    await B.size(w, hgt); await A.size(w, hgt);
    await B.go('/opnames/' + take.id);
    check(await B.until(headOk), `take header at ${w}px: title, facts and buttons do not overlap`, await B.ev(headWhy));
    await A.go('/opnames/' + id);
    check(await A.until(`return document.querySelector('#rMain .reds')&&(()=>{${headOk}})()`), `source header at ${w}px: the summary does not run under the buttons`, await A.ev(headWhy));
  }
  await B.size(1400, 900); await A.size(1400, 900);
  await B.go('/opnames/' + take.id);
  check(await B.until(`const l=document.querySelector('#rnTakes .rl-t[data-id="${take.id}"]');return l&&!l.querySelector('.rl-nrs')&&!/\\d+ (nrs|nummers?)/.test(l.querySelector('.rl-tn').textContent)`), 'the list: a take shows no "1 nrs"');
  check(!(await B.ev(`return !!document.querySelector('#rMain .rsrc')`)) && !(await B.ev(`return document.getElementById('rMain').textContent.includes('Editie van')`)), 'the band sees no "Editie van" on the take');
  // K77: practising with this take: Meespelen opens its song with the take playing along, where a tap on a name repeats it.
  {
    const ch = take.chapters[0];
    const href = await B.until(`return document.querySelector('#rMain [data-a=alongTake]')?.getAttribute('href')`);
    check(href === `/liedjes/${ch.song}?meespelen=${take.id}:${ch.id}`, 'take page: Meespelen links to its song with this take', href);
    await B.click('#rMain [data-a=alongTake]');
    check(await B.until(`return location.pathname.endsWith('/liedjes/${ch.song}')&&!location.search.includes('meespelen')&&document.getElementById('recNow')?.dataset.choice==='take:${take.id}:${ch.id}'`, 15000),
      'take page → Meespelen: the song opens with that take as the source', await B.ev(`return {p:location.pathname+location.search,c:document.getElementById('recNow')?.dataset.choice}`));
    await B.ev(`document.querySelector('#recNow.np-along [data-a=close]')?.click()`);
    await B.go('/opnames/' + take.id);
  }
  await A.go('/opnames/' + take.id);
  check(await A.until(`return document.querySelector('#rMain .rsrc a[href="/opnames/${id}"]')?.closest('p').textContent.includes('Editie van')`), 'the uploader, listening to the take: "Editie van" links to the source');
  // Delen…: the take once, never the private source or its chapters; the server refuses those too, even from the uploader.
  const alg = await A.ev(`return (await (await fetch('/api/convs')).json()).find(c=>c.kind==='channel'&&c.title==='Algemeen').id`);
  await A.go('/overleg/' + alg);
  await A.until(`return document.querySelector('#tConv [data-a=share]')`);
  await A.click('#tConv [data-a=share]');
  await A.until(`return document.querySelectorAll('.cvpop.cvshare [data-i]').length>0`);
  await A.ev(`document.querySelector('.cvpop.cvshare [data-f=recording]').click()`);
  const opts = await A.until(`const o=[...document.querySelectorAll('.cvpop.cvshare [data-i] b')].map(b=>b.textContent);return o.length&&o`);
  check(opts && opts.filter(o => o === take.name).length === 1 && opts.length === 1, 'Delen…: the take is offered once; the private source and its chapters are not', opts);
  await A.ev(`document.querySelector('.cvpop.cvshare input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  const postCard = (card) => `return (await fetch('/api/convs/${alg}/messages',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({card:${JSON.stringify(card)}})})).status`;
  check(await A.ev(postCard({ kind: 'recording', id })) === 400 && await A.ev(postCard({ kind: 'recording', id, chapter: named.chapters[0].id })) === 400,
    'the server refuses a card of the private source or its chapter, also from the uploader');
  check(await A.ev(postCard({ kind: 'recording', id: take.id, chapter: take.chapters[0].id })) === 400 && await A.ev(postCard({ kind: 'recording', id: take.id })) === 201,
    'a take is carded as itself (no chapter card of a take)');

  // ----- sessies, references and the rest of TAKES.md (Q1-Q11) -----
  const batch = take.batch;
  check(batch > 0, 'the take belongs to a sessie (publish batch)', take.batch);
  // Publication belongs to Gemist even after listening. A digest card is optional.
  await B.go('/vandaag');
  const news = `#jdCatchup a[data-news=recording][href$="take=${take.id}"]`;
  check(await B.until(`return document.querySelectorAll('${news}').length===1&&!document.querySelector('#tTakes')`),'the new take appears once in Gemist without a second listening tile');
  check(await B.ev(`return !(await (await fetch('/api/notices')).json()).some(n=>n.kind==='takes')`),'no publication in personal notices');
  await B.click(news);
  check(await B.until(`const q=new URLSearchParams(location.search);return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/afspraak/${ev.id}'&&q.get('take')==='${take.id}'&&!!document.querySelector('#vAfspraak .af-strook .sk-b.sk-on[data-strook-play="take:${take.id}"]')`, 12000), 'Gemist opens the evening\'s page, the take marked on the strip');
  await B.go(`/opnames/sessie/n${DAY}_avond_${ev.id}?groep=${batch}`);
  check(await B.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/opnames/sessie/n${DAY}_avond_${ev.id}'&&new URLSearchParams(location.search).get('groep')==='${batch}'&&document.querySelector('#rnTakes .rl-bg.hi[data-batch="${batch}"] .rl-t[data-id="${take.id}"]')`), 'the night page (its group link): the publisher\'s group (with its take) highlighted');
  check(!(await B.ev(`return document.getElementById('rMain').textContent.includes('Eerste nummer')`)), 'the sessie shows nothing of the source (its other song)');
  await B.click('#rnHead [data-sa=all]');
  check(await B.until(`const a=document.getElementById('recAudio');return !a.paused&&!document.getElementById('recMini').hidden`, 8000), 'Alles afspelen: the takes play in the mini player');
  await B.ev(`document.getElementById('recAudio').pause()`);
  await B.go('/overleg/' + alg);
  check(await B.until(`const c=document.querySelector('#tConv .cvcard.k-sessie');return c&&c.textContent.includes(${JSON.stringify(take.name)})&&c.textContent.includes('1 take')`), 'Algemeen: the sessie as a card with its take');
  // J2/Q7 → K27: Opnames is per song, on a growth line (the evenings are in Agenda → Geweest); the source with its uploader only.
  await B.go('/opnames');
  check(await B.until(`return !document.querySelector('#rLib [data-tab=momenten]')&&document.querySelector('#rList .rs-row[data-song="${s2.id}"] .gl-dot[data-dot^="${take.id}:"]')`), 'K27: Opnames is per song; the take is a dot on its song\'s growth line');
  // I09: a plain night link lands on the evening; ?deel=opnames is its recordings side by side (groups, archive).
  const nightKey = `n${DAY}_avond_${ev.id}`;
  await B.go(`/opnames/sessie/${nightKey}?deel=opnames`);
  check(await B.until(`const t=document.getElementById('rnTakes');return t&&[...t.querySelectorAll('.rl-t')].map(x=>x.dataset.id).join()==='${take.id}'&&!document.querySelector('#rnHead [data-sa=edit]')`), 'the night page: only the take, the source nowhere');
  check(await B.until(`return /Gepubliceerd door Anna/.test(document.querySelector('#rnTakes .rl-bl')?.textContent)`), 'the publisher\'s line, then the takes');
  // U56 #13: a take strip: the uploader's face, its waveform (when the take has peaks) to play from a spot in the mini player.
  check(await B.until(`return document.querySelector('#rnTakes .rl-t[data-id="${take.id}"] .rl-face')?.getAttribute('aria-label')==='Door Anna'`), 'take strip: the uploader\'s face, named');
  const stripWave = `#rnTakes .rl-t[data-id="${take.id}"] .rl-wave`;
  if (await B.until(`return !!document.querySelector('${stripWave} svg rect')`, 4000)) {
    await B.ev(`const w=document.querySelector('${stripWave}'),b=w.getBoundingClientRect();w.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:b.left+b.width/2,clientY:b.top+b.height/2}))`);
    check(await B.until(`const a=document.getElementById('recAudio');return !a.paused&&a.src.includes('/${take.id}/')&&!document.getElementById('recMini').hidden`, 8000), 'take strip: its waveform plays the take in place, in the mini player');
    await B.ev(`document.getElementById('recAudio').pause()`);
  } else console.log('note: this take has no peaks yet, so its strip has no waveform');
  // For the uploader the source and its take are one night page: the take a line, the source on its header (Bron bewerken).
  await A.go(`/opnames/sessie/${nightKey}?deel=opnames`);
  check(await A.until(`const t=document.getElementById('rnTakes');return t&&t.querySelectorAll('.rl-t').length===1&&t.querySelector('.rl-t[data-id="${take.id}"]')&&!t.querySelector('.rl-rec')&&!!document.querySelector('#rnHead [data-sa=edit][data-id="${id}"]')`), 'the uploader\'s night page: the take as a line; the source on its header, with Bron bewerken');
  // J3/Q4: Bas picks the take as the band's reference; who and when show.
  await B.go('/opnames/' + take.id);
  await B.until(`return document.querySelector('#rMain [data-a=ref]')`);
  check(!(await B.ev(`return !!document.querySelector('#rMain [data-a=edit]')`)), 'Q8: a bandmate gets no Bewerken on someone\'s take');
  await B.click('#rMain [data-a=ref]');
  check(await B.until(`return document.querySelector('#rMain .rref')?.textContent.includes('gekozen door Bas')&&document.querySelector('#rMain [data-a=ref]').getAttribute('aria-pressed')==='true'`), 'Referentie: picked, "gekozen door Bas" with the date');
  // Editing model (E1): the band change has an undo toast; undo puts back the previous reference (none), then pick again.
  await B.until(`return !!document.querySelector('#toast:not([hidden]) .undo')`); await B.click('#toast .undo');
  check(await B.until(`return document.querySelector('#rMain [data-a=ref]').getAttribute('aria-pressed')==='false'&&!(await (await fetch('/api/recordings/refs')).json()).length`), 'Referentie: the undo toast takes it back');
  await B.click('#rMain [data-a=ref]');
  await B.until(`return document.querySelector('#rMain [data-a=ref]').getAttribute('aria-pressed')==='true'`);
  await A.go('/opnames/' + take.id);
  check(await A.until(`return document.querySelector('#rMain [data-a=edit]')&&document.querySelector('#rMain .rref')`), 'the uploader keeps Bewerken and sees the reference');
  // J3/Q3: the song bar's Opnames button: timeline, reference, A/B. The published chapter shows as its take
  // only (not twice); for a second version, the source's first (unpublished) chapter is linked to this song too.
  {
    const src = await A.ev(`return await (await fetch('/api/recordings/${id}')).json()`);
    const chapters = src.chapters.map((c, i) => i === 0 ? { ...c, song: s2.id } : c);
    const body = { name: src.name, day: src.day, part: src.part, event: src.event ?? 0, setlist: src.own_setlist ?? 0, state: src.state, duration: src.duration, skips: src.skips, gain: src.gain ?? 0, norm: src.norm !== false, chapters, rev: src.rev };
    await A.ev(`return (await fetch('/api/recordings/${id}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(body)})})).status`);
  }
  await A.go('/liedjes/' + s2.id);
  check(await A.until(`const b=document.getElementById('sRecBtn');return b&&!b.hidden&&b.textContent.includes('2')`), 'song bar: an Opnames button with a count');
  // W63: the count is one plural message in the reader's language.
  { const ua = await A.ev('return navigator.userAgent');
    await A.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'en' }); await A.send('Page.reload', {}); await sleep(800);
    check(await A.until(`const b=document.getElementById('sRecBtn');return !!b&&!b.hidden&&b.getAttribute('aria-label')==='Sources of this song · 2 recordings'&&b.querySelector('.tkn')?.textContent==='2 recordings'&&/from 2 recordings\\)/.test(b.dataset.tip||'')`, 9000), 'W63: the Bronnen count in English, no Dutch opnames', await A.ev(`const b=document.getElementById('sRecBtn');return [b?.getAttribute('aria-label'),b?.textContent,b?.dataset.tip]`));
    if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) { await A.size(w, h); await sleep(300); await A.ev(`const p=document.getElementById('sPrepare');if(p)p.hidden=false;document.getElementById('sRecBtn')?.scrollIntoView({block:'center'})`); await sleep(150); await A.shot(`${SHOTS}/w63-bronnen-en-${w}.png`); if (w === 1440) check(await A.ev(`const c=document.querySelector('#sRecBtn .tkn');return !!c&&c.getClientRects().length===1&&c.getBoundingClientRect().height<24`), 'W63: 2 recordings stays on one line at a desk', await A.ev(`return document.querySelector('#sRecBtn .tkn')?.getBoundingClientRect().height`)) }
    await A.send('Emulation.clearDeviceMetricsOverride', {});
    await A.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'nl' }); await A.send('Page.reload', {}); await sleep(800);
    check(await A.until(`const b=document.getElementById('sRecBtn');return !!b&&!b.hidden&&b.textContent.includes('2 opnames')`, 9000), 'W63: back in Dutch'); }
  await sources(A);
  check(await A.until(`return document.querySelector('#sRecs .rrefh')?.textContent.includes('Referentie')&&document.querySelectorAll('#sRecs .rtl > li [data-rp]').length===2`), 'the song\'s Opnames: the reference on top, both versions on a timeline', await A.ev(`const l=await (await fetch('/api/recordings')).json();return {hrefs:[...document.querySelectorAll('#sRecs .rtl a')].map(a=>a.getAttribute('href')),recs:l.map(r=>({id:r.id,take:r.take,pub:r.published,ch:r.chapters.map(c=>[c.id,c.song])}))}`));
  check(await A.ev(`const ls=[...document.querySelectorAll('#sRecs .rtl > li.sr-t .sr-o')].map(a=>a.getAttribute('href'));return ls.length===2&&ls[0].startsWith('/opnames/${take.id}?')&&ls[1].startsWith('/opnames/${id}?')`), 'the reference on top, then the rest newest first (the take, then the source chapter)');
  check(await A.ev(`return !document.querySelector('#sRecs .rtl a[href="/opnames/${id}?t=${named.chapters[1].start}"]')&&!!document.querySelector('#sRecs .rtl a[href^="/opnames/${take.id}"]')`), 'a published chapter shows once: as its take, not also as the session chapter');
  await A.ev(`document.querySelectorAll('#sRecs [data-ab]')[0].click()`);
  await A.until(`return document.querySelectorAll('#sRecs [data-ab][aria-pressed=true]').length===1`);
  await A.ev(`document.querySelectorAll('#sRecs [data-ab]')[1].click()`);
  check(await A.until(`return document.querySelector('#sRecs [data-abx]')`), 'A/B: two versions chosen');
  await A.ev(`document.querySelectorAll('#sRecs li.sr-t')[1].querySelector('[data-rp]').click()`);
  await A.until(`const a=document.getElementById('recAudio');return !a.paused&&a.currentTime>${named.chapters[0].start + 1}`, 8000);
  const offA = await A.ev(`return document.getElementById('recAudio').currentTime-${named.chapters[0].start}`);
  await A.click('#sRecs [data-abx]');
  check(await A.until(`const a=document.getElementById('recAudio');return a.src.includes('/${take.id}/')&&Math.abs(a.currentTime-${offA})<2.5`, 8000), 'A/B: Wissel plays the other version at the same place', await A.ev(`const a=document.getElementById('recAudio');return [a.src,a.currentTime,${offA}]`));
  await A.ev(`document.getElementById('recAudio').pause()`);
  {
    const src = await A.ev(`return await (await fetch('/api/recordings/${id}')).json()`);
    const chapters = src.chapters.map((c, i) => i === 0 ? { ...c, song: s1.id } : c);
    const body = { name: src.name, day: src.day, part: src.part, event: src.event ?? 0, setlist: src.own_setlist ?? 0, state: src.state, duration: src.duration, skips: src.skips, gain: src.gain ?? 0, norm: src.norm !== false, chapters, rev: src.rev };
    await A.ev(`return (await fetch('/api/recordings/${id}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(body)})})).status`);
  }
  // J5: the reference as a Meespelen source.
  await A.until(`return document.querySelector('#sLinks [data-play]')`);
  await A.ev(`document.querySelector('#sLinks [data-play]').click()`);
  check(await A.until(`return document.querySelector('#dkSrc [data-src=ref]')?.textContent.includes('Referentie-take')`), 'Meespelen offers the reference take');
  await A.click('#dkSrc [data-src=ref]');
  check(await A.until(`return document.getElementById('plAudio')?.src.includes('/recordings/${take.id}/audio')`), 'Meespelen plays the reference take');
  await A.ev(`document.querySelector('#recNow.np-along [data-a=close]')?.click()`);
  // J6/Q9: "Luisteren" on the setlist plays the songs' takes in order (the reference; the newest otherwise).
  await B.go('/setlijsten/' + set.id);
  await B.until(`return document.querySelector('#lMain [data-a=listen]')`);
  await B.click('#lMain [data-a=listen]');
  check(await B.until(`const a=document.getElementById('plAudio');return !a.paused&&a.src.includes('/${take.id}/')&&!document.getElementById('recMini').hidden`, 8000), 'Luisteren: the setlist\'s reference take plays in the mini player');
  check(await B.until(`return /1 take van de band in de rij/.test(document.getElementById('toast').textContent)&&/nog geen opname/.test(document.getElementById('toast').textContent)`), 'Luisteren says what plays and what has no recording yet', await B.ev(`return document.getElementById('toast').textContent`));
  check(await B.ev(`return document.querySelector('#recMini .rmvia')?.textContent==='Referentie-take van de band'&&/band-takes/.test(document.querySelector('#lMain [data-a=listen]').textContent)`), 'Luisteren and the mini player say it is the band\'s reference take, not YouTube/Spotify', await B.ev(`return document.querySelector('#recMini')?.textContent`));
  await B.ev(`document.getElementById('plAudio').pause()`);
  check(await B.ev(`const lines=[...document.querySelectorAll('#lItems .listen-via')];return lines.length===2&&lines[1].textContent.includes('Referentie')&&lines[0].textContent.includes('YouTube afspelen')&&!document.querySelector('iframe[src*=youtube]')`),'listening explains each song without embedding the missing take');
  // J4/Q5/Q6: a comment on the take reaches its uploader; the take's talk is a topic; its card counts comments.
  const tc = await B.ev(`return (await fetch('/api/recordings/${take.id}/comments',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({at:1,body:'Mooie overgang'})})).status`);
  check(tc === 201 && await A.until(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='comment'&&n.recording===${take.id}&&n.by==='Bas')`), 'Q6: the uploader is told about a comment on her take');
  // S81: the bell opens the take at that comment, marked; a reply or mention link to the take's
  // conversation (/overleg/{conv}#m…, forwarded to the take) lands on it the same way.
  const cn = await A.until(`return (await (await fetch('/api/notices')).json()).find(n=>n.kind==='comment'&&n.recording===${take.id})`);
  // W24 (A1 2C): a take comment reaches push and mail too, under Berichten, at the bell's own path; never its words.
  // W36 (G25 B10, J6): the take is a song's, so that path is the song at the remark, the take ready in the dock.
  const tkSong = (await A.ev(`return (await (await fetch('/api/recordings/${take.id}')).json()).chapters?.[0]?.song`)) || 0;
  check(tkSong > 0 && cn?.path === `/liedjes/${tkSong}?opmerking=${cn?.message}` && cn?.alert?.kind === 'talk' && /^\/b\/[a-z0-9-]+\/liedjes\//.test(cn.alert.path) && cn.alert.path.endsWith(cn.path) && !/Mooie overgang/.test(cn.alert.title + cn.alert.body),
    'W24/W36: the comment notice has one path for the bell, push and mail (the song at the remark), and push/mail say who, not what', [tkSong, cn?.path, cn?.alert]);
  await A.go('/liedjes');
  await A.click('#noticeBtn');
  await A.until(`return !!document.querySelector('#inspB [data-n="${cn.id}"]')`);
  await A.click(`#inspB [data-n="${cn.id}"]`);
  check(await A.until(`const p=document.getElementById('rmPop');return location.pathname.endsWith('/liedjes/${tkSong}')&&p&&!p.hidden&&p.textContent.includes('Mooie overgang')&&!document.getElementById('recMini').hidden&&document.getElementById('recAudio').paused`, 10000),
    'W36: the comment notice opens the song at that remark, the take ready (paused) in the dock', await A.ev(`return location.href+' '+(document.getElementById('rmPop')?.textContent??'')`));
  await A.ev(`document.querySelector('#rmPop [data-rp=x]')?.click();document.querySelector('#recMini [data-m=x]')?.click()`);
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/liedjes'); await A.go(`/opnames/${take.id}#m${cn.message}`);
    check(await A.until(`const c=document.querySelector('#rCms [data-cmi="${cn.message}"].on');if(!c)return false;const r=c.getBoundingClientRect(),bar=document.querySelector('nav.rail')?.getBoundingClientRect();const foot=bar&&bar.top>innerHeight/2?bar.top:innerHeight;return r.top>=0&&r.bottom<=foot`, 10000), `S81 ${w}: the landed comment is whole in view`, await A.ev(`const c=document.querySelector('#rCms [data-cmi="${cn.message}"]');return c&&[c.getBoundingClientRect().top,c.getBoundingClientRect().bottom,innerHeight]`));
  }
  if (process.env.E2E_SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await A.size(w, h); await A.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`); await sleep(300);
    await A.shot(`${process.env.E2E_SHOTS}/s81-comment-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await A.ev(`delete document.documentElement.dataset.theme`); await A.size(1280, 900);
  await A.go('/liedjes');
  await A.go(`/overleg/${cn.conv}#m${cn.message}`);
  check(await A.until(`return location.pathname.endsWith('/opnames/${take.id}')&&!!document.querySelector('#rCms [data-cmi="${cn.message}"].on')`, 10000), 'S81: a #m link to the take\'s conversation lands on that comment', await A.ev(`return location.href`));
  await A.go('/overleg/onderwerpen');
  check(await A.until(`return [...document.querySelectorAll('.tkrow')].some(r=>r.textContent.includes('Opname:')&&r.textContent.includes(${JSON.stringify(take.name)}))`), 'Q5: the take\'s conversation is listed under Onderwerpen');
  await A.go('/overleg/' + alg);
  check(await A.until(`return [...document.querySelectorAll('#tConv .cvcard.k-recording')].some(c=>/1 opmerking/.test(c.textContent))`), 'Q5: the take\'s card links to its comments ("1 opmerking")');
  // J9/Q10: "Delen met andere band…" on a take (only takes; here no space yet).
  await B.go('/opnames/' + take.id);
  // U56 #7: listen first (the waveform leads), then Wie hoort dit? as one ladder; any step directly.
  check(await B.until(`const w=document.querySelector('#rMain .rwave'),l=document.querySelector('#rMain .rladder'),h=document.querySelector('#rMain .rhead h2');
    return w&&l&&h&&!!(h.compareDocumentPosition(w)&Node.DOCUMENT_POSITION_FOLLOWING)&&!!(w.compareDocumentPosition(l)&Node.DOCUMENT_POSITION_FOLLOWING)&&!document.querySelector('#rMain .rshare')&&document.querySelector('#rMain .lad-step.here')?.dataset.step==='band'`),
    'take page: title, then the waveform, then Wie hoort dit? at Band');
  await B.click('#rMain [data-step=hub]');
  check(await B.until(`const r=await (await fetch('/api/recordings/${take.id}')).json();return r.aanhang&&r.hub&&document.querySelector('#rMain .lad-step.here')?.dataset.step==='hub'&&document.querySelector('#rMain .lad-step[data-step=aanhang]').classList.contains('on')`),
    'Hub chosen directly: the aanhang hears it too');
  for(const [w,h] of [[390,844],[1440,900]]){
    await B.send('Page.bringToFront');
    await B.size(w,h);
    await B.ev(`const trigger=document.querySelector('#rMain [data-step=bandpagina]');trigger.focus();trigger.click()`);
    check(await B.until(`const d=document.querySelector('#ladAsk[open][data-overlay=ask]');return !!d?.querySelector('.ovClose')?.offsetWidth&&d.contains(document.activeElement)`),w+' band page sharing question takes focus');
    for(const type of ['keyDown','keyUp'])await B.send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    check(await B.until(`return !document.querySelector('#ladAsk[open]')&&document.activeElement.matches('#rMain [data-step=bandpagina]')`),w+' Escape returns to the sharing step');
  }
  await B.click('#rMain [data-step=bandpagina]');
  check(await B.until(`return document.getElementById('ladAsk')?.open&&/ingelogde bands/.test(ladAsk.textContent)`), 'Bandpagina asks first');
  await B.click('#ladAsk [data-lad=no]');
  check(await B.until(`const r=await (await fetch('/api/recordings/${take.id}')).json();return !document.getElementById('ladAsk')&&!r.band_page&&r.hub`), 'cancelled: nothing changed');
  await B.click('#rMain [data-step=band]');
  check(await B.until(`const r=await (await fetch('/api/recordings/${take.id}')).json();return !r.aanhang&&!r.hub&&document.querySelector('#rMain .lad-step.here')?.dataset.step==='band'`), 'back to Band in one tap');
  // Delen met andere band… now sits under ⋯.
  check(!(await B.ev(`return !!document.querySelector('#rMain [data-a=xshare]')?.checkVisibility()`)), 'Delen met andere band is not on the page itself');
  await B.click('#rMain [data-a=more]');
  await B.until(`return document.querySelector('#rMain [data-a=xshare]')`);
  await B.click('#rMain [data-a=xshare]');
  check(await B.until(`return /gedeelde ruimte/.test(document.getElementById('toast').textContent)`), 'Delen met andere band: offered on a take (no shared space yet)');
  // Planner day: one row for the sessie.
  await B.go('/planner/' + DAY.slice(0, 7));
  await B.until(`return !!document.querySelector('#plGrid .pday')`); await B.ev(`document.querySelector('#plGrid [data-a=gone][aria-expanded=false]')?.click()`); // G24: past weeks of this month fold
  await B.click(`.pday[data-day="${DAY}"] .dn`);
  check(await B.until(`return document.querySelector('#plRecs a[href="/opnames/sessie/n${DAY}_avond_${ev.id}?groep=${batch}"]')&&!document.querySelector('#plRecs a.rday[href="/opnames/${take.id}"]')`), 'planner day: the sessie as one row');
  check(await B.until(`return document.querySelector('#plRecs .rdaytakes a[href="/opnames/${take.id}"] .tname')?.textContent==='Tweede nummer'`), 'planner day: the sessie lists its takes by name');

  // ----- take naming and context pills (UX §4d): a segment "warmup" of Eerste nummer -----
  {
    const src = await A.ev(`return await (await fetch('/api/recordings/${id}')).json()`);
    const chapters = src.chapters.map((c, i) => i === 0 ? { ...c, title: 'warmup', omit: false } : c);
    const body = { name: src.name, day: src.day, part: src.part, event: src.event ?? 0, setlist: src.own_setlist ?? 0, state: src.state, duration: src.duration, skips: src.skips, gain: src.gain ?? 0, norm: src.norm !== false, chapters, rev: src.rev };
    const put = await A.ev(`return await (await fetch('/api/recordings/${id}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(body)})})).json()`);
    await A.ev(`return (await fetch('/api/recordings/${id}/publish',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({rev:${put.rev}})})).status`);
    const warm = await B.until(`const r=await (await fetch('/api/recordings')).json();return r.find(x=>x.take&&x.id!==${take.id})`, 60000);
    check(warm && warm.name === 'Eerste nummer' && warm.subtitle === 'warmup' && warm.song === s1.id && !JSON.stringify(warm).includes('Eerste nummer: '), 'the take of "warmup" is named by its song, "warmup" its subtitle (never "Song: Song")', warm && { name: warm.name, subtitle: warm.subtitle, song: warm.song });
    const pillTexts = (P, sel) => P.ev(`return [...document.querySelectorAll(${JSON.stringify(sel)} + ' .tpill')].map(p=>p.textContent.trim())`);
    // The list on its night page (K27: the evenings left Opnames): song, sessie, event and setlist pills.
    await B.go('/opnames/sessie/' + nightKeyOf(warm) + '?deel=opnames');
    const row = `#rnTakes .rl-t[data-id="${warm.id}"]`;
    check(await B.until(`const b=document.querySelector('${row}');return b&&b.querySelector('.tname')?.textContent==='Eerste nummer'&&b.querySelector('.tsub')?.textContent==='warmup'`), 'list: "Eerste nummer" with subtitle "warmup"');
    const lp = await pillTexts(B, row);
    check(lp.includes('Eerste nummer'), 'list: under its night, the take names its song', { lp });
    // The take page header.
    await B.go('/opnames/' + warm.id);
    check(await B.until(`const h=document.querySelector('#rMain .rhead h2');return h?.querySelector('.tname')?.textContent==='Eerste nummer'&&h.querySelector('.tsub')?.textContent==='warmup'`), 'take page: song title with subtitle "warmup"');
    const hp = await pillTexts(B, '#rMain .rpills');
    check((hp.includes('Eerste nummer') || hp.includes('Referentie')) && hp.some(t => t.startsWith('Avond ')) && hp.includes('Repetitieset') && hp.includes('Anna'), 'take page: song, sessie, setlist and uploader pills', hp);
    // No pill reveals the source: none points at it, none names it.
    const hrefs = await B.ev(`return [...document.querySelectorAll('.tpill[data-href]')].map(p=>p.dataset.href)`);
    check(hrefs.length && !hrefs.some(h => h.startsWith('/opnames/${id}')) && !(await B.ev(`return [...document.querySelectorAll('.tpill')].some(p=>p.textContent.includes(${JSON.stringify(src.name)}+' ')||p.textContent===${JSON.stringify(src.name)})`)), 'no pill points at or names the source', hrefs);
    await B.click('#rMain .rpills .tpill[data-href^="/planner/"]');
    check(await B.until(`const event=document.querySelector('#inspB .plev[data-ev="${ev.id}"]');
      return location.pathname.endsWith('/planner/${DAY.slice(0,7)}') && new URLSearchParams(location.search).get('event')==='${ev.id}' &&
        event?.offsetWidth>0 && event.querySelector('a[data-afspraak="${ev.id}"]')?.offsetWidth>0`),
      'the take’s date opens the original rehearsal on its day sheet');
    // The sessie page and the card.
    await B.go('/opnames/sessie/' + batch);
    check(await B.until(`return /\\/afspraak\\/\\d+$/.test(location.pathname)&&new URLSearchParams(location.search).get('fase')==='erna'`, 10000), 'an old batch URL opens the evening\'s page (K27 step 2)');
    const wn = await B.ev(`return (await (await fetch('/api/sessies/${batch}')).json()).night`);
    await B.go(`/opnames/sessie/${wn}?groep=${batch}`);
    check(await B.until(`const a=document.querySelector('#rnTakes .rl-bg.hi[data-batch="${batch}"] .rl-t[data-id="${warm.id}"]');return a&&a.querySelector('.tsub')?.textContent==='warmup'&&a.querySelector('.tpill')`), 'sessie page (an old batch URL: the night page): the take with its subtitle and pills, its group highlighted', await B.ev(`return [location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''), document.getElementById('rMain')?.innerHTML.slice(0,800)]`));
    await B.ev(`return (await fetch('/api/convs/${alg}/messages',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({card:{kind:'recording',id:${warm.id}}})})).status`);
    await B.go('/overleg/' + alg);
    check(await B.until(`return [...document.querySelectorAll('#tConv .cvcard.k-recording')].some(c=>c.querySelector('.cvctitle')?.textContent.startsWith('Eerste nummer')&&c.querySelector('.tsub')?.textContent==='warmup'&&[...c.querySelectorAll('.tpill')].some(p=>p.textContent.startsWith('Avond ')))`), 'Overleg card: name, subtitle and pills');
    // ⌘K search.
    await B.click('#srchBtn');
    await B.ev(`const i=document.querySelector('#srch input');i.value='warmup';i.dispatchEvent(new Event('input',{bubbles:true}))`);
    check(await B.until(`const o=[...document.querySelectorAll('#srch .sropt')].find(o=>o.getAttribute('href').startsWith('/opnames/${warm.id}'));return o&&o.querySelector('b').textContent==='Eerste nummer'&&o.querySelector('.tsub')?.textContent==='warmup'&&o.querySelector('.tpill')`), 'search: the take by its song, subtitle and pills');
    // A pill navigates (and closes the search).
    await B.ev(`[...document.querySelectorAll('#srch .tpill[data-href^="/setlijsten/"]')][0].click()`);
    check(await B.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/setlijsten/${set.id}'&&document.getElementById('srch').hidden`), 'clicking the setlist pill opens the setlist');
    await B.go('/opnames/' + warm.id);
    await B.until(`return document.querySelector('#rMain .rpills .tpill[data-href^="/liedjes/"]')`);
    await B.ev(`document.querySelector('#rMain .rpills .tpill[data-href^="/liedjes/"]').click()`);
    check(await B.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/liedjes/${s1.id}'`), 'clicking the song pill opens the song');
    // The mini player carries the name and the pills.
    await B.go('/opnames/' + warm.id);
    await B.until(`return document.getElementById('rPlay')`);
    await tap(B, '#rPlay');
    await B.until(`return !document.getElementById('recAudio').paused`);
    check(await B.ev(`return !!document.querySelector('.rtrans #rVol [data-lvb]')`), 'a take\'s page: the volume control too');
    await B.click('[data-nav=setlijsten]');
    check(await B.until(`const m=document.getElementById('recMini');return !m.hidden&&m.querySelector('b').textContent==='Eerste nummer · warmup'&&m.querySelector('.tpill')`), 'mini player: "Eerste nummer · warmup" with pills');
    check(await B.ev(`return !!document.querySelector('#recMini .vc-pop [data-lvb][aria-haspopup=dialog]')`), 'mini player: a speaker button that opens the volume');
    await B.ev(`document.getElementById('recAudio').pause()`);
    // Phone width: nothing sticks out sideways.
    await B.size(390, 844);
    await B.go('/opnames/' + warm.id);
    check(await B.until(`const h=document.querySelector('#rMain .rhead-after');return h&&h.querySelector('.rpills .tpill')&&h.scrollWidth<=h.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`), 'phone: the take header with pills does not overflow', await B.ev(`const h=document.querySelector('#rMain .rhead-after');return h&&[h.scrollWidth,h.clientWidth,document.documentElement.scrollWidth]`));
    // The take lines with pills on its night page (K27: no session rows in the library).
    await B.go('/opnames/sessie/' + nightKeyOf(warm) + '?deel=opnames');
    check(await B.until(`const l=document.getElementById('rnTakes');return l&&l.querySelector('.rl-t[data-id="${warm.id}"] .tpill')&&l.scrollWidth<=l.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`), 'phone: the take lines with pills do not overflow');
    await B.size(1400, 900);
  }
  await B.go('/opnames/' + take.id);
  await B.until(`return document.querySelector('#rMain [data-a=keep]')`);

  await B.click('#rMain [data-a=keep]');
  check(await B.until(`return (await (await fetch('/api/recordings/${take.id}')).json()).kept===true`), 'a band member marks it "Bewaard"');
  await A.go('/opnames/' + id);
  await A.until(`return document.querySelector('#rMain [data-a=edit]')`);

  // ----- "Meekijken": Bas is invited to help (under Meer) -----
  if (await A.ev(`return document.querySelector('#rMain [data-a=more]').getAttribute('aria-expanded')!=='true'`)) await A.click('#rMain [data-a=more]');
  await A.until(`return document.querySelector('#rMain [data-a=helpers]')`);
  await A.click('#rMain [data-a=helpers]');
  await A.until(`return document.querySelector('[data-helpers] input')`);
  await A.ev(`document.querySelector('[data-helpers] input').checked=true;document.querySelector('[data-helpers] [type=submit]').click()`);
  check(await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.helpers.length===1`), 'a helper invited');
  // K27 (20 Dec): no session rows in Opnames; the rail badge is how the helper sees it is new.
  await B.go('/opnames');
  check(await B.until(`return !document.getElementById('recBadge').hidden`), 'the helper sees it is new: a rail badge');
  await B.go('/opnames/' + id);
  check(await B.until(`return document.getElementById('rMain').textContent.includes('jij kijkt mee')&&!document.querySelector('[data-a=share]')`), 'the helper: a note on whose round it is, no share button');
  check(await B.until(`return document.getElementById('recBadge').hidden`), 'opening it clears the badge');

  check(await B.ev(`return !document.querySelector('#rMain [data-a=srcdel]') && (await fetch('/api/recordings/${id}/process')).status===403`),
    'a helper cannot preview or confirm removal of the source');

  // ----- "Delen met band": everyone sees it, with a notice -----
  if (await A.ev(`return document.querySelector('#rMain [data-a=more]').getAttribute('aria-expanded')!=='true'`)) await A.click('#rMain [data-a=more]');
  await A.click('#rMain [data-a=share]');
  check(await A.until(`return document.querySelector('.rec-decision')?.open`), 'a full source needs explicit confirmation');
  await A.click('.rec-decision [value=cancel]');
  check(await A.ev(`return (await (await fetch('/api/recordings/${id}')).json()).visibility==='private'`), 'cancelling keeps original private');
  await A.click('#rMain [data-a=share]');
  await A.until(`return document.querySelector('.rec-decision')?.open`);
  await A.click('.rec-decision [value=share]');
  const shared = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.visibility==='band'&&r.state==='published'&&r`);
  check(shared, 'shared with the band (and published)');
  check(await B.until(`return !document.getElementById('recBadge').hidden&&document.getElementById('recBadge').textContent==='1'`, 8000), 'the band gets the unread badge at once');
  await B.go('/planner/' + DAY.slice(0, 7));
  await B.until(`return !!document.querySelector('#plGrid .pday')`); await B.ev(`document.querySelector('#plGrid [data-a=gone][aria-expanded=false]')?.click()`); // G24: past weeks of this month fold
  check(await B.until(`return document.querySelector('.pday[data-day="${DAY}"] .prec.new')`), 'planner grid: the day is marked with a new recording');
  await B.click(`.pday[data-day="${DAY}"] .dn`);
  check(await B.until(`return document.querySelector('#plRecs a.rday.new[href="/opnames/${id}"] .rbadge.new')`), 'planner day: the recording, marked new');

  // Bas listens; playback jumps over the talk between the songs.
  await B.go('/opnames/' + id);
  check(await B.until(`return document.querySelectorAll('#rChaps > li[data-i]').length===2&&!document.querySelector('#rChaps input')&&!!document.querySelector('#rnHead .rl-night')`), 'second member: the recording, chapters in listen mode, on its night page (K27: no session rows in the library)');
  check(await B.until(`const a=document.getElementById('recAudio');return a.readyState>=1&&Math.abs(a.duration-130)<0.5`), 'audio loads from the server');
  const gap = skips.find(s => s.start > 30);
  await B.ev(`const a=document.getElementById('recAudio');a.currentTime=${gap.start - 1.2};window.__t=[];a.addEventListener('timeupdate',()=>window.__t.push(a.currentTime))`);
  await B.ev(`document.getElementById('rSpeed').value='1.5';document.getElementById('rSpeed').dispatchEvent(new Event('change',{bubbles:true}))`);
  await tap(B, '#rPlay');
  const jumped = await B.until(`return document.getElementById('recAudio').currentTime>${gap.end + 0.3}`, 10000);
  const times = await B.ev(`document.getElementById('recAudio').pause();return window.__t`);
  check(jumped && !times.some(t => t > gap.start + 0.6 && t < gap.end - 0.1), 'playback skips the skipped range', { gap, times: times.map(t => +t.toFixed(2)) });
  check(await B.ev(`return document.querySelector('#rChaps li.now')?.dataset.i`) === '1', 'the second chapter is now playing');

  // ----- the listening volume (listen.ts) on the recording's page -----
  const vst = () => B.ev(`return akListen.state()`);
  const keyB = async k => { for (const type of ['rawKeyDown', 'keyUp']) await B.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: k === 'ArrowUp' ? 38 : 40 }) };
  check(await B.ev(`const v=document.querySelector('.rtrans #rVol');return !!v&&!!v.querySelector('[data-lvb]')&&v.querySelector('.vc-r').max==='200'&&v.querySelector('.vc-r').value==='100'`), 'recording page: a volume control in the transport (speaker, 0–200 % at 100 %)');
  await B.ev(`globalThis.akForceIOSVol=true`); // the iOS path (Web Audio below 100 %); tracksplay covers the element's own volume elsewhere
  await B.ev(`const r=document.querySelector('#rVol .vc-r');r.value='60';r.dispatchEvent(new Event('input',{bubbles:true}))`);
  await B.ev(`document.getElementById('recAudio').currentTime=8`);
  await tap(B, '#rPlay');
  check(await B.until(`const s=akListen.state(),a=document.getElementById('recAudio');return !a.paused&&akListen.probe(a).routed&&s.ctx==='running'&&Math.abs(s.master-0.6)<0.01`), 'at 60 % the recording plays through Web Audio, the master gain 0.6 after its levels', await vst());
  await tap(B, '#rVol [data-lvb]');
  check(await B.until(`const s=akListen.state();return s.muted&&s.master<0.01&&!document.getElementById('recAudio').paused`), 'the speaker mutes it (it keeps playing)');
  await tap(B, '#rVol [data-lvb]');
  await B.ev(`document.getElementById('rPlay').focus()`);
  await keyB('ArrowUp');
  check(await B.until(`return akListen.state().vol===0.65&&document.querySelector('#rVol .vc-r').value==='65'`), '↑ with the focus on the transport: 65 %', await vst());
  await B.ev(`document.querySelector('#rVol [data-lvb]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  check(await B.until(`const s=akListen.state();return s.vol===1&&!s.muted&&Math.abs(s.master-1)<0.001&&!s.limiter`), 'double-click: 100 %, a gain of exactly 1 and no limiter of its own (the levels as before)', await vst());
  await B.ev(`document.getElementById('recAudio').pause();document.activeElement?.blur()`);
  if (SHOTS) for (const [w, h, n] of [[1440, 900, '1440'], [820, 1180, '820'], [390, 844, '390']]) { await B.size(w, h); await sleep(400); await B.ev(`document.querySelector('.rtrans').scrollIntoView({block:'center'})`); await sleep(300); await B.shot(`${SHOTS}/vol-recording-${n}.png`) }
  await B.size(390, 844);
  // CSS reflows before the media-query change listener updates aria-haspopup.
  check(await B.until(`return getComputedStyle(document.querySelector('#rVol .vc-s')).display==='none'&&!!document.querySelector('#rVol [data-lvb][aria-haspopup=dialog]')`), 'phone: the speaker button opens the slider (no slider in the bar)');
  await B.ev(`document.querySelector('.rtrans').scrollIntoView({block:'center'});document.querySelector('#rVol [data-lvb]').click()`);
  const pp = await B.until(`const p=document.getElementById('lvPop'),b=document.querySelector('#rVol [data-lvb]').getBoundingClientRect();if(!p)return null;const r=p.getBoundingClientRect();return {near:Math.min(Math.abs(r.top-b.bottom),Math.abs(b.top-r.bottom))<12,in:r.left>=0&&r.right<=innerWidth}`);
  check(pp?.near && pp.in, 'phone: the slider pops out next to the speaker button, on screen', pp);
  if (SHOTS) { await sleep(300); await B.shot(`${SHOTS}/vol-recording-390-pop.png`) }
  await B.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await B.until(`return !document.getElementById('lvPop')`), 'Esc closes it');
  await B.size(1400, 900);

  // The song's Opnames (song bar) lists this recording too.
  await B.go('/liedjes/' + s2.id);
  await B.until(`return !document.getElementById('sRecBtn').hidden`);
  await sources(B);
  check(await B.until(`return document.querySelector('#sRecs .rsong a[href^="/opnames/${take.id}?t="]')&&!document.querySelector('#sRecs .rsong a[href^="/opnames/${id}?t="]')`), 'song panel: the take is listed (its published chapter of the shared source not again)');

  // ----- timed comments -----
  const au = `document.getElementById('recAudio')`;
  const key = k => `document.body.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true}))`;
  await B.go('/opnames/' + id);
  await B.until(`return document.getElementById('rCl')&&${au}.readyState>=1`);
  await B.ev(`${au}.currentTime=30`);
  await B.ev(key('c'));
  check(await B.until(`return document.querySelector('#rCf .rcf textarea')`), 'C opens a comment at the playhead, under the strip (S76)');
  await B.ev(`const t=document.querySelector('#rCf .rcf textarea');t.value='Hier gaat de overgang mis';document.querySelector('#rCf .rcf [type=submit]').click()`);
  const cms = await B.until(`const r=await (await fetch('/api/recordings/${id}/comments')).json();return r.length===1&&r`);
  check(cms && Math.abs(cms[0].at - 30) < 0.5 && cms[0].name === 'Bas', 'comment stored at the playhead', cms);
  check(await B.until(`return document.querySelectorAll('#rCl .rcm').length===1&&document.querySelector('#rCl .rcm .av')`), 'comment shown as an avatar on the waveform');
  await B.ev(`${au}.currentTime=100`);
  await B.click('#rCl .rcm');
  check(await B.until(`return Math.abs(${au}.currentTime-30)<0.5`), 'clicking the avatar seeks to the comment', await B.ev(`return ${au}.currentTime`));
  // Hold a successful reply until a second composer has actual text.
  await B.ev(`const original=window.fetch;window.fetch=async (u,o)=>{
    const result=await original(u,o);
    if(o?.method==='POST' && String(u).endsWith('/messages')){
      window.fetch=original;
      await new Promise(resolve=>window.releaseReply=resolve);
    }
    return result;
  }`);
  await B.click('#rCms [data-a=cmreply]');
  await B.ev(`const t=document.querySelector('#rCms .rcr .rcf textarea');t.value='Klopt, ik was te vroeg';document.querySelector('#rCms .rcr .rcf [type=submit]').click()`);
  check(await B.until(`const r=await (await fetch('/api/recordings/${id}/comments')).json();return r.length===2&&r[1].parent===r[0].id`), 'reply');
  // The lane: click an empty spot to comment there.
  await B.ev(`const l=document.getElementById('rCl'),r=l.getBoundingClientRect();l.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+r.width*0.9,clientY:r.top+10}))`);
  check(await B.until(`return document.querySelector('#rCf > .rcf .rtime')?.textContent`) , 'clicking the lane opens a comment at that moment, under the strip (S76)', await B.ev(`return document.querySelector('#rCf > .rcf .rtime')?.textContent`));
  await B.click('#rCf [data-a=cmcancel]');
  // Member feedback (16 Dec): the "Alleen op tijd" filter belongs to one recording. It shows only with both kinds of
  // comments and is off again on the next recording, even after it was switched on here.
  const generalComment = async text => {
    await B.click('#rCms [data-a=cmgeneral]');
    await B.type('#rCms > .rcf textarea',text);
    if (text==='Over de hele opname') {
      check(await B.until('return !!window.releaseReply'), 'reply saved, browser response held');
      await B.ev('window.releaseReply?.()');
      check(await B.until(`return document.querySelector('#rCms > .rcf textarea')?.value==='Over de hele opname' && !!document.querySelector('#rCl .rcm[data-tip*="1 reactie"]')`), 'earlier reply leaves the new draft intact');
    }
    await B.click('#rCms > .rcf [type=submit]');
  };
  check(await B.ev(`return !document.querySelector('#rCms [data-a=cmtimed]')`), 'only timed comments: no "Alleen op tijd" filter');
  await generalComment('Over de hele opname');
  check(await B.until(`return document.querySelector('#rCms [data-a=cmtimed]')`), 'timed and general comments: the filter appears');
  await B.click('#rCms [data-a=cmtimed]');
  check(await B.until(`return document.querySelector('#rCms [data-a=cmtimed]').getAttribute('aria-pressed')==='true' && !document.querySelector('#rCms .rcms').textContent.includes('Over de hele opname')`), 'the filter hides the general comment');
  const goRec = async rec => {
    await B.ev(`const a=document.createElement('a');a.href='/opnames/${rec}';document.body.append(a);a.click();a.remove()`);
    await B.until(`return location.pathname.endsWith('/opnames/${rec}') && document.querySelector('#rCms .rcms')`);
  };
  await goRec(take.id);
  check(await B.until(`return document.querySelector('#rCms .rcms').textContent.includes('Mooie overgang') && !document.querySelector('#rCms [data-a=cmtimed]')`), 'another recording with only timed comments: no filter and nothing hidden', await B.ev(`return document.querySelector('#rCms')?.textContent`));
  await generalComment('Algemeen over de take');
  check(await B.until(`const b=document.querySelector('#rCms [data-a=cmtimed]');return b && b.getAttribute('aria-pressed')==='false' && document.querySelector('#rCms .rcms').textContent.includes('Algemeen over de take')`), 'the filter starts off on the next recording');
  // S76 (G25 B1, leader 23 Dec: "als je comment springt hij naar beneden"): commenting never moves the
  // member's place. A click in the strip under the waveform opens the field there, in view, and neither
  // opening nor posting scrolls the take page or moves the waveform. The list reads in time order, so the
  // new comment sits at its moment, general remarks after the timed ones.
  {
    const place = `const s=document.querySelector('section.recm'),c=document.getElementById('rCanvas');return s&&c?[Math.round(s.scrollTop),Math.round(c.getBoundingClientRect().top)]:null`;
    const field = `const t=document.activeElement;return t?.matches?.('.rcf textarea')&&t`;
    const theme = v => B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v }] });
    const shoot = async n => { if (!SHOTS) return; for (const v of ['light', 'dark']) { await theme(v); await sleep(250); await B.shot(`${SHOTS}/s76-${n}-${v}.png`) } await theme('light'); await sleep(150) };
    for (const [w, h, x, text] of [[390, 844, 0.4, 'Hier de tweede stem'], [1440, 900, 0.7, 'Hier valt de bas weg']]) {
      await B.size(w, h); await sleep(500);
      await B.until(`return document.getElementById('rCl')&&${au}.readyState>=1`);
      await B.ev(`document.querySelector('section.recm').scrollTop=0`); await sleep(300);
      const before = await B.ev(place);
      const count = await B.ev(`return (await (await fetch('/api/recordings/${take.id}/comments')).json()).length`);
      await B.ev(`const l=document.getElementById('rCl'),r=l.getBoundingClientRect();l.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+r.width*${x},clientY:r.top+10}))`);
      check(await B.until(`${field}&&true`), `${w}: a click in the strip opens a comment field with the focus`);
      await sleep(800); // a smooth scroll would have finished
      const opened = await B.ev(place);
      check(JSON.stringify(opened) === JSON.stringify(before), `${w}: opening a comment from the strip leaves the page and the waveform where they were`, { before, opened });
      check(await B.ev(`const t=document.activeElement,r=t.getBoundingClientRect();return t.matches('.rcf textarea')&&r.top>=0&&r.bottom<=innerHeight&&r.top>document.getElementById('rCl').getBoundingClientRect().bottom-1`),
        `${w}: the comment field opens in view, under the strip`, await B.ev(`const t=document.activeElement;return [t?.className,JSON.stringify(t?.getBoundingClientRect()),innerHeight]`));
      await shoot(`open-${w}`);
      await B.ev(`const t=document.querySelector(':is(#rCf,#rCms) .rcf textarea');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input',{bubbles:true}));t.closest('form').querySelector('[type=submit]').click()`);
      check(await B.until(`return (await (await fetch('/api/recordings/${take.id}/comments')).json()).length===${count + 1}`), `${w}: the comment is posted`);
      await B.until(`return document.querySelector('#rCms .rcms').textContent.includes(${JSON.stringify(text)})`);
      await sleep(800);
      const posted = await B.ev(place);
      check(JSON.stringify(posted) === JSON.stringify(before), `${w}: posting leaves the page and the waveform where they were`, { before, posted });
      await shoot(`posted-${w}`);
    }
    const order = await B.ev(`return [...document.querySelectorAll('#rCms .rcms>li[data-cmi]')].map(li=>{const b=li.querySelector(':scope>.rcb>.rch .rtime');return b?+b.dataset.t:null})`);
    const timed = order.filter(t => t != null), firstGeneral = order.indexOf(null);
    check(order.length >= 4 && timed.every((t, i) => !i || timed[i - 1] <= t) && (firstGeneral < 0 || order.slice(firstGeneral).every(t => t == null)),
      'the comment list is in time order, general remarks after the timed ones', order);
    await B.size(1400, 900); await sleep(300);
  }
  // S82 (G25 B2, leader 23 Dec: "de comment balk zelf onder een audio is niet duidelijk dat het een iets is waar
  // je kan commenten", "over een range commenten kan handig zijn 'deze 2e stem hier'", "Herhalen tot je stopt").
  // The composer is always there under the lane, labelled with the playhead time; at a desk a ghost pin follows
  // the pointer and a drag along the lane makes a stretch; on a phone Van and Tot make one while it plays, then
  // grips and ±0,5 s adjust it. The stretch is posted with its end, drawn as a bar on the lane, and a tap on it
  // repeats it until stopped. Posting moves nothing and says "Geplaatst · 0:52 · Bekijken".
  {
    const place = `const s=document.querySelector('section.recm'),c=document.getElementById('rCanvas');return s&&c?[Math.round(s.scrollTop),Math.round(c.getBoundingClientRect().top)]:null`;
    const theme = v => B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v }] });
    const shoot = async n => { if (!SHOTS) return; for (const v of ['light', 'dark']) { await theme(v); await sleep(250); await B.shot(`${SHOTS}/s82-${n}-${v}.png`) } await theme('light'); await sleep(150) };
    const msgs = async () => B.ev(`const c=await (await fetch('/api/convs?recording=${take.id}')).json();if(!c.length)return [];return (await (await fetch('/api/convs/'+c[0].id+'/messages?all=1')).json()).messages.filter(m=>!m.deleted&&!m.parent)`);
    const bar = '#rCf > form.rcbar';
    const fmt = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    const dur = take.duration;
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await B.size(w, h); await sleep(500);
      await B.until(`return document.getElementById('rCl')&&${au}.readyState>=1`);
      await B.ev(`${au}.pause();document.querySelector('section.recm').scrollTop=0;document.activeElement?.blur()`); await sleep(300);
      // Always there, under the strip, in view, saying where the comment goes.
      const shown = await B.until(`const f=document.querySelector('${bar}'),t=f?.querySelector('textarea'),l=document.getElementById('rCl');if(!f||!t)return null;const r=f.getBoundingClientRect();return {ph:t.placeholder,top:r.top,bottom:r.bottom,lane:l.getBoundingClientRect().bottom,h:innerHeight,van:!!f.querySelector('[data-a=cmvan]'),tot:!!f.querySelector('[data-a=cmtot]')}`);
      check(shown && /^Opmerking bij \d+:\d\d…$/.test(shown.ph) && shown.top >= shown.lane - 1 && shown.bottom <= shown.h && shown.van && shown.tot,
        `${w}: the composer is always under the strip, in view, labelled "Opmerking bij 0:00…", with Van and Tot`, shown);
      // The label follows the playhead while it plays.
      await B.ev(`${au}.currentTime=${(dur * 0.1).toFixed(1)}`);
      await tap(B, '#rPlay');
      await B.until(`return !${au}.paused&&${au}.currentTime>${(dur * 0.1 + 1.2).toFixed(1)}`, 8000);
      const follow = await B.ev(`return [document.querySelector('${bar} textarea').placeholder,${au}.currentTime]`);
      check(follow && follow[0].includes(fmt(follow[1])) || follow[0].includes(fmt(follow[1] - 1)), `${w}: the composer's time follows the playhead while it plays`, follow);
      const before = await B.ev(place);
      if (w === 390) {
        // Van … Tot while it plays, with a thumb.
        await tap(B, `${bar} [data-a=cmvan]`);
        check(await B.until(`return document.querySelector('${bar} [data-a=cmvan]')?.getAttribute('aria-pressed')==='true'`), '390: Van is on while the stretch is open');
        const van = await B.ev(`return ${au}.currentTime`);
        await B.until(`return ${au}.currentTime>${van + 2.2}`, 8000);
        await tap(B, `${bar} [data-a=cmtot]`);
        await B.ev(`${au}.pause()`);
        const r = await B.until(`const f=document.querySelector('${bar}'),g=[...document.querySelectorAll('#rCd [data-grip]')].map(e=>{const b=e.getBoundingClientRect();return {w:b.width,h:b.height,vis:b.width>0}});
          const at=f?.dataset.at,end=f?.dataset.end;return at&&end&&g.length===2&&g.every(x=>x.vis)&&{at:+at,end:+end,g,steps:f.querySelectorAll('[data-a=cmstep]').length}`);
        check(r && Math.abs(r.at - van) < 0.6 && r.end - r.at > 1.6 && r.g.every(x => x.w >= 28 && x.h >= 44) && r.steps === 4, '390: Tot closes the stretch; two grips (30 × 44+) on its ends and ±0,5 s on each', { r, van });
        await tap(B, `${bar} [data-a=cmstep][data-edge=end][data-d="1"]`);
        check(await B.until(`return Math.abs(+document.querySelector('${bar}').dataset.end-${r.end + 0.5})<0.01`), '390: + moves the end half a second later');
        await tap(B, `${bar} [data-a=cmstep][data-edge=at][data-d="-1"]`);
        check(await B.until(`return Math.abs(+document.querySelector('${bar}').dataset.at-${r.at - 0.5})<0.01`), '390: − moves the start half a second earlier');
        // A grip drags its end.
        const gp = await B.ev(`const g=document.querySelector('#rCd [data-grip=end]').getBoundingClientRect(),l=document.getElementById('rCl').getBoundingClientRect();return {x:g.left+g.width/2,y:g.top+g.height/2,w:l.width}`);
        await B.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: gp.x, y: gp.y, button: 'left', buttons: 1, clickCount: 1 });
        for (let k = 1; k <= 4; k++) await B.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: gp.x + gp.w * 0.05 * k / 4, y: gp.y, button: 'left', buttons: 1 });
        await B.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: gp.x + gp.w * 0.05, y: gp.y, button: 'left', buttons: 0, clickCount: 1 });
        const dragged = await B.ev(`return +document.querySelector('${bar}').dataset.end`);
        check(dragged > r.end + 0.5 + dur * 0.03, '390: dragging the end grip moves the end', { dragged, was: r.end + 0.5 });
        await shoot('range-390');
      } else {
        await B.ev(`${au}.pause()`);
        // The ghost pin follows the pointer at a desk.
        const lb = await B.ev(`const l=document.getElementById('rCl').getBoundingClientRect();return {x:l.left,y:l.top+l.height/2,w:l.width}`);
        await B.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: lb.x + lb.w * 0.62, y: lb.y });
        const ghost = await B.until(`const g=document.querySelector('#rCd .rgh');if(!g||g.hidden)return null;const r=g.getBoundingClientRect();if(!r.width||getComputedStyle(g).display==='none')return null;return {t:g.textContent,cur:getComputedStyle(document.getElementById('rCl')).cursor,x:r.left+r.width/2}`);
        check(ghost && /^\+ \d+:\d\d$/.test(ghost.t) && ghost.t.includes(fmt(dur * 0.62).slice(0, -1)) && ghost.cur === 'pointer', '1440: hovering the lane shows a ghost pin "+ 0:00" at the pointer, the cursor a pointer', { ghost, want: fmt(dur * 0.62) });
        if (SHOTS) for (const v of ['light', 'dark']) { await theme(v); await sleep(250); await B.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: lb.x + lb.w * 0.62, y: lb.y }); await sleep(150); await B.shot(`${SHOTS}/s82-ghost-1440-${v}.png`) }
        if (SHOTS) { await theme('light'); await sleep(150) }
        // A drag along the lane makes a stretch.
        await B.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: lb.x + lb.w * 0.3, y: lb.y, button: 'left', buttons: 1, clickCount: 1 });
        for (let k = 1; k <= 6; k++) await B.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: lb.x + lb.w * (0.3 + 0.15 * k / 6), y: lb.y, button: 'left', buttons: 1 });
        await B.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: lb.x + lb.w * 0.45, y: lb.y, button: 'left', buttons: 0, clickCount: 1 });
        const r = await B.until(`const f=document.querySelector('${bar}');return f?.dataset.end&&{at:+f.dataset.at,end:+f.dataset.end,focus:document.activeElement===f.querySelector('textarea'),label:f.querySelector('.rtime')?.textContent}`);
        check(r && Math.abs(r.at - dur * 0.3) < dur * 0.02 && Math.abs(r.end - dur * 0.45) < dur * 0.02 && r.focus && r.label === `${fmt(r.at)}–${fmt(r.end)}`, '1440: a drag along the lane makes a stretch and puts the cursor in the composer', { r, want: [dur * 0.3, dur * 0.45] });
        check(await B.ev(`const d=document.querySelector('#rCd .rcdr');return !!d&&!d.hidden&&d.getBoundingClientRect().width>${lb.w * 0.1}`), '1440: the stretch is drawn on the lane while it is written');
      }
      const opened = await B.ev(place);
      check(JSON.stringify(opened) === JSON.stringify(before), `${w}: making a stretch leaves the page and the waveform where they were`, { before, opened });
      const want = await B.ev(`const f=document.querySelector('${bar}');return {at:+f.dataset.at,end:+f.dataset.end}`);
      const n0 = (await msgs()).length;
      const text = w === 390 ? 'deze 2e stem hier' : 'hier valt de bas weg';
      await B.ev(`const t=document.querySelector('${bar} textarea');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('${bar} [type=submit]').click()`);
      const stored = await B.until(`const c=await (await fetch('/api/convs?recording=${take.id}')).json();const m=(await (await fetch('/api/convs/'+c[0].id+'/messages?all=1')).json()).messages.find(m=>m.body===${JSON.stringify(text)});return m&&{at:m.at,end:m.end}`);
      check(stored && Math.abs(stored.at - want.at) < 0.01 && Math.abs(stored.end - want.end) < 0.01, `${w}: the stretch is posted with its start and end (seconds)`, { stored, want });
      const toastOk = await B.until(`const t=document.getElementById('toast');return !t.hidden&&t.textContent.includes('Geplaatst · ${fmt(want.at)}–${fmt(want.end)}')&&!!t.querySelector('button')&&t.textContent.includes('Bekijken')`);
      check(toastOk, `${w}: posting says "Geplaatst · ${fmt(want.at)}–${fmt(want.end)}" with Bekijken`, await B.ev(`return document.getElementById('toast').textContent`));
      await sleep(600);
      const posted = await B.ev(place);
      check(JSON.stringify(posted) === JSON.stringify(before), `${w}: posting the stretch leaves the page and the waveform where they were`, { before, posted });
      check((await msgs()).length === n0 + 1, `${w}: one comment more`);
      const rng = await B.until(`const c=[...document.querySelectorAll('#rCl .rcm.rng')].find(b=>b.dataset.tip?.includes(${JSON.stringify(text)}));if(!c)return null;const r=c.getBoundingClientRect(),l=document.getElementById('rCl').getBoundingClientRect();return {w:r.width,lw:l.width,left:r.left-l.left}`);
      check(rng && Math.abs(rng.w / rng.lw - (want.end - want.at) / dur) < 0.02 && Math.abs(rng.left / rng.lw - want.at / dur) < 0.02, `${w}: the stretch shows as a bar on the lane, from its start to its end`, { rng, want });
      check(await B.ev(`const f=document.querySelector('${bar}');return !f.dataset.end&&!f.querySelector('textarea').value&&/^Opmerking bij/.test(f.querySelector('textarea').placeholder)`), `${w}: after posting the composer follows the playhead again`);
      await shoot(`posted-${w}`);
      // A tap on the stretch repeats it until stopped.
      await B.ev(`[...document.querySelectorAll('#rCl .rcm.rng')].find(b=>b.dataset.tip?.includes(${JSON.stringify(text)})).click()`);
      check(await B.until(`return !${au}.paused&&${au}.currentTime>=${want.at - 0.2}&&${au}.currentTime<${want.end + 0.2}`, 6000), `${w}: a tap on the stretch plays it`, await B.ev(`return [${au}.paused,${au}.currentTime]`));
      await B.ev(`${au}.currentTime=${(want.end - 0.4).toFixed(2)}`);
      check(await B.until(`const t=${au}.currentTime;return !${au}.paused&&t>=${want.at - 0.05}&&t<${want.at + 1.2}`, 6000), `${w}: at its end it starts again (repeats until stopped)`, await B.ev(`return [${au}.paused,${au}.currentTime]`));
      if (w === 1440) await shoot('loop-1440');
      await B.ev(`[...document.querySelectorAll('#rCl .rcm.rng')].find(b=>b.dataset.tip?.includes(${JSON.stringify(text)})).click()`);
      check(await B.until(`return ${au}.paused`, 4000), `${w}: a second tap stops it`);
      const still = await B.ev(place);
      check(JSON.stringify(still) === JSON.stringify(before), `${w}: playing the stretch leaves the page where it was`, { before, still });
    }
    // A click is still a moment, and Bekijken is the one thing that goes to the list, on purpose.
    await B.ev(`const l=document.getElementById('rCl'),r=l.getBoundingClientRect();l.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+r.width*0.8,clientY:r.top+10}))`);
    const mo = await B.until(`const f=document.querySelector('${bar}');return f?.dataset.at&&!f.dataset.end&&{at:+f.dataset.at,label:f.querySelector('.rtime')?.textContent}`);
    check(mo && Math.abs(mo.at - dur * 0.8) < dur * 0.02 && mo.label === fmt(mo.at), '1440: a click in the lane is a moment in the composer', mo);
    await B.ev(`const t=document.querySelector('${bar} textarea');t.value='Mooi slot';t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('${bar} [type=submit]').click()`);
    check(await B.until(`const t=document.getElementById('toast');return !t.hidden&&t.textContent.includes('Geplaatst · ${fmt(mo?.at ?? 0)}')`), '1440: a moment says "Geplaatst · 0:00"', await B.ev(`return document.getElementById('toast').textContent`));
    await B.ev(`[...document.querySelectorAll('#toast button')].find(b=>b.textContent.includes('Bekijken'))?.click()`);
    check(await B.until(`const li=[...document.querySelectorAll('#rCms .rcms>li.on')].find(l=>l.textContent.includes('Mooi slot'));if(!li)return false;const r=li.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight`, 5000), '1440: Bekijken shows the new comment in the list, highlighted');
    await B.size(1400, 900); await sleep(300);
  }
  await goRec(id);
  await B.until(`return document.querySelector('#rCl .rcm')&&${au}.readyState>=1&&${au}.src.includes('/recordings/${id}/')`);

  // ----- a marker inside a chapter -----
  await B.ev(`${au}.currentTime=20`);
  await B.ev(key('m'));
  check(await B.until(`return document.querySelector('[data-mkf] input')`), 'M asks for a marker name');
  await B.ev(`document.querySelector('[data-mkf] input').value='solo begint';document.querySelector('[data-mkf] [type=submit]').click()`);
  const marked = await B.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.chapters[0].marks?.length&&r`, 8000);
  check(marked && marked.chapters[0].marks[0].label === 'solo begint' && Math.abs(marked.chapters[0].marks[0].t - 20) < 0.5, 'marker saved with the chapter', marked?.chapters?.[0]);
  await B.until(`return document.querySelector('.rmk [data-a=mjump]')`);
  await B.ev(`${au}.currentTime=100`);
  await B.click('.rmk [data-a=mjump]');
  check(await B.until(`return Math.abs(${au}.currentTime-20)<0.5`), 'clicking the marker jumps to it', await B.ev(`return ${au}.currentTime`));

  // ----- loop a chapter -----
  const ch0 = marked.chapters[0];
  await B.click('#rChaps li[data-i="0"] [data-a=cloop]');
  await B.ev(`${au}.currentTime=${ch0.end - 0.6}`);
  check(await B.until(`const t=${au}.currentTime;return !${au}.paused&&t>=${ch0.start}&&t<${ch0.start + 3}`, 6000), 'the loop wraps back to the chapter start', await B.ev(`return ${au}.currentTime`));
  await B.click('[data-a=loop]');
  await B.ev(`${au}.pause()`);
  check(await B.ev(`return document.querySelector('[data-a=loop]').getAttribute('aria-pressed')`) === 'false', 'loop off');

  // ----- favourite take -----
  await B.click('#rChaps li[data-i="1"] [data-a=fav]');
  const fav = await B.until(`const r=await (await fetch('/api/recordings/takes?song=${s2.id}')).json();return r.length===1&&r[0]`);
  check(fav && fav.recording === id && fav.name === 'Bas', 'favourite take stored', fav);

  // ----- the mini player keeps playing across views -----
  await B.go('/liedjes/' + s2.id);
  await B.until(`return !document.getElementById('sRecBtn').hidden`);
  await sources(B);
  check(await B.until(`return document.querySelector('#sRecs .rfav b')?.textContent==='1'`), 'song panel: the favourite count');
  await B.until(`return document.querySelector('#sRecs [data-rp="0"]')`);
  await B.send('Runtime.evaluate', { expression: `document.querySelector('#sRecs [data-rp="0"]').click()`, userGesture: true });
  check(await B.until(`return !${au}.paused&&!document.getElementById('recMini').hidden`), 'playing a take shows the mini player');
  await B.click('[data-nav=setlijsten]');
  await B.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/setlijsten'`);
  const t1 = await B.ev(`return ${au}.currentTime`); await sleep(800);
  check(await B.ev(`return !${au}.paused&&${au}.currentTime>${t1}&&!document.getElementById('recMini').hidden&&document.getElementById('recMini').textContent.includes('Tweede nummer')`), 'still playing in the mini player on another view',
    await B.ev(`return [${au}.paused,${au}.currentTime,document.getElementById('recMini').textContent]`));
  await B.click('#recMini .rmt');
  check(await B.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/opnames/${take.id}'&&!document.getElementById('recMini').hidden&&!${au}.paused`), 'the title goes back to the recording, still playing, the mini player stays');
  await B.ev(`${au}.pause()`);
  await B.go('/opnames/' + id);
  await B.until(`return document.querySelector('[data-a=export]')`);

  // ----- condensed export (WAV) and the band's condensed version -----
  const keep = skips.filter(s => s.start > 0.5 || s.end < 129.5).reduce((a, s) => a - (Math.min(130, s.end) - Math.max(0, s.start)), rec.duration) + (skips.some(s => s.start < 0.5) ? 0 : 0);
  await B.click('[data-a=export]');
  await B.until(`return document.querySelector('#rExport [data-a=exgo]')`);
  await B.ev(`const c=document.querySelector('#rExport [data-ex=band]');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  await B.click('#rExport [data-a=exgo]');
  const wav = await B.until(`const a=document.getElementById('rExLink');if(!a)return null;const b=new DataView(await (await fetch(a.href)).arrayBuffer());
    const rate=b.getUint32(24,true),ch=b.getUint16(22,true),n=b.getUint32(40,true)/2/ch;return {rate,ch,seconds:n/rate,first:b.getInt16(44,true),name:a.getAttribute('download')}`, 60000);
  const expect = skips.reduce((a, s) => a - (s.end - s.start), rec.duration);
  check(wav && wav.rate === 22050 && wav.ch === 1 && Math.abs(wav.seconds - expect) < 0.01 && wav.first === 0 && /ingekort\.wav$/.test(wav.name), 'condensed WAV: the length without the skips, fading in', { wav, expect, keep });
  const short = await B.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.short&&r.short.state!=='uploading'&&r.short`, 30000);
  check(short && Math.abs(short.duration - expect) < 0.01 && short.cuts.length === skips.length, 'uploaded as the band\'s condensed version', short && { d: short.duration, cuts: short.cuts });
  check(await B.until(`return ${au}.src.endsWith('/recordings/${short?.id}/audio')`), 'the player streams the condensed version', await B.ev(`return ${au}.src`));
  await playAll(B);
  check(await B.until(`return ['', '?v=proxy', '?v=rlow'].some(q=>${au}.src.endsWith('/recordings/${id}/audio'+q))`), '"Alles afspelen" (in the player\'s ⋯) plays the whole file again', await B.ev(`return ${au}.src`));
  await playAll(B);

  // ----- the server's ffmpeg jobs (only when the server has ffmpeg) -----
  const caps = await B.ev(`return (await fetch('/api/recordings/caps')).json()`);
  if (caps.ffmpeg) {
    const derived = await B.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.probed&&r.proxy==='webm'&&r.peak_rate>0&&r`, 90000);
    check(derived && Math.abs(derived.duration - 130) < 0.01 && derived.meta?.codec?.startsWith('pcm') && derived.meta.channels === 2, 'ffmpeg: duration measured and metadata read',
      derived && { d: derived.duration, meta: derived.meta });
    const lv = await B.ev(`return (await fetch('/api/recordings/${id}/peaks')).json()`);
    check(lv.rate === 16000 && lv.levels.length === 3 && lv.levels[0].count === Math.ceil(130 * 16000 / 256), 'ffmpeg: three peak levels', lv);
    await B.go('/opnames/' + id);
    // Browser connection estimates vary with the load on the test host.
    await B.ev(`Object.defineProperty(navigator,'connection',{configurable:true,value:{effectiveType:'4g',downlink:10}})`);
    check(await B.until(`return ${au}.src.endsWith('/recordings/${id}/audio?v=proxy')||${au}.src.endsWith('/recordings/${short?.id}/audio')`), 'the player prefers the light version', await B.ev(`return ${au}.src`));
    await playAll(B);
    check(await B.until(`return ${au}.src.endsWith('/recordings/${id}/audio?v=proxy')&&${au}.readyState>=1&&Math.abs(${au}.duration-130)<0.2`), 'the proxy plays, on the same timeline', await B.ev(`return [${au}.src,${au}.duration]`));
    check(!await B.ev(`return !!document.querySelector('[data-a=norm]')`), 'S54: no Genormaliseerd/Origineel toggle; listening follows the recording\'s own level');
    await B.ev(`navigator.connection.effectiveType='3g'`);
    await playAll(B); await playAll(B);
    check(await B.until(`return ${au}.src.endsWith('/recordings/${id}/audio?v=rlow')&&${au}.readyState>=1&&Math.abs(${au}.duration-130)<0.2`), 'a slow connection plays the small copy on the same timeline');
    await B.ev(`delete navigator.connection`);
    await playAll(B);
    // zoomed in (Ctrl+scroll), the waveform asks for a finer level
    for (let i = 0; i < 6; i++) await zoomIn(B);
    check(await B.until(`return performance.getEntriesByType('resource').some(e=>e.name.includes('/peaks?spp='))`), 'zoomed in: the waveform fetches server peaks');
    // server render of one chapter
    await B.click('[data-a=export]');
    await B.until(`return document.querySelector('#rExport [data-a=exsrv]')`);
    await B.ev(`const s=document.querySelector('#rExport [data-ex=what]');s.value='0';s.dispatchEvent(new Event('change',{bubbles:true}))`);
    await B.click('#rExport [data-a=exsrv]');
    const link = await B.until(`const a=document.getElementById('rExSrv');return a&&a.href`, 60000);
    const chLen = named.chapters[0].end - named.chapters[0].start;
    const got = link && await B.ev(`const r=await fetch(${JSON.stringify(link)});const b=await r.arrayBuffer();const a=await new AudioContext().decodeAudioData(b);return {type:r.headers.get('content-type'),disp:r.headers.get('content-disposition'),d:a.duration}`);
    check(got && got.type === 'audio/webm' && /attachment/.test(got.disp) && Math.abs(got.d - chLen) < 0.2, 'server render: a chapter as Opus', { got, chLen });
    // server render of the condensed version: the band streams it
    await B.ev(`const s=document.querySelector('#rExport [data-ex=what]');s.value='-1';s.dispatchEvent(new Event('change',{bubbles:true}))`);
    await B.click('#rExport [data-a=exsrv]');
    const sshort = await B.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.short&&r.short.probed&&r.short.id!==${short?.id}&&r.short`, 60000);
    check(sshort && sshort.type === 'audio/webm' && Math.abs(sshort.duration - expect) < 0.01 && sshort.cuts.length === skips.length, 'server render: the band\'s condensed version', sshort && { d: sshort.duration, expect });
    check(await B.until(`return ${au}.src.endsWith('/recordings/${sshort?.id}/audio')`, 8000), 'the player switches to the server\'s condensed version', await B.ev(`return ${au}.src`));
    check(await B.until(`return document.getElementById('rExShort')?.getAttribute('href')?.endsWith('/recordings/${sshort?.id}/audio')`), 'the condensed version can be downloaded');
    await B.click('[data-a=export]');
  } else console.log('note: no ffmpeg on the server; its jobs are not tested here');

  // ----- listening: Shift-drag to pan when zoomed in, a click seeks -----
  await A.go('/opnames/' + id);
  await A.until(`return document.getElementById('rCanvas')&&${au}.readyState>=1`, 8000);
  check(await A.ev(`return !document.querySelector('[data-a=zin],[data-a=zout]')`), 'S54: no unlabelled − / + on the player');
  // S78: a theme switch redraws the waveform in the new theme's ink, by
  // Ik → Instellingen (data-theme) and by the system's preference (auto).
  // The wave is drawn at .85 of the canvas's colour; its pixels must match it.
  const waveInk = `await new Promise(f=>setTimeout(f,350));const c=document.getElementById('rCanvas');${au}.pause();
    const lum=([r,g,b])=>.2126*r+.7152*g+.0722*b,ink=getComputedStyle(c).color.match(/[\\d.]+/g).slice(0,3).map(Number);
    const d=c.getContext('2d').getImageData(0,Math.round(c.height*.35),c.width,Math.round(c.height*.3)).data,ls=[];
    for(let i=0;i<d.length;i+=4)if(d[i+3]>=190&&d[i+3]<=235)ls.push(lum([d[i],d[i+1],d[i+2]]));
    ls.sort((a,b)=>a-b);const wave=ls.length?ls[ls.length>>1]:null;
    return {n:ls.length,wave:wave&&Math.round(wave),ink:Math.round(lum(ink)),ok:ls.length>50&&Math.abs(wave-lum(ink))<40}`;
  const themed = async (how, set) => { await A.ev(set); const w = await A.ev(waveInk); check(w.ok, `S78: the waveform follows the theme (${how})`, w); return w };
  const lightW = await themed('Instellingen: licht', `document.documentElement.dataset.theme='light'`);
  const darkW = await themed('Instellingen: donker', `document.documentElement.dataset.theme='dark'`);
  check(darkW.wave > lightW.wave + 60, 'S78: in the dark theme the waveform is drawn light on the dark page', { lightW, darkW });
  await themed('Instellingen: licht again', `document.documentElement.dataset.theme='light'`);
  await A.ev(`delete document.documentElement.dataset.theme`); await A.ev(waveInk);
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  const sysW = await A.ev(waveInk);
  check(sysW.ok && sysW.wave > lightW.wave + 60, 'S78: the waveform follows the system turning dark (Automatisch)', sysW);
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  check((await A.ev(waveInk)).ok, 'S78: and back to light');
  if (SHOTS) for (const [w, h] of [[390, 844], [1280, 800], [1440, 900]]) for (const t of ['light', 'dark']) {
    await A.size(w, h); await A.ev(`document.documentElement.dataset.theme='light'`); await sleep(300);
    await A.ev(`document.documentElement.dataset.theme='${t}'`); await sleep(400);
    await A.ev(`document.getElementById('rCanvas').scrollIntoView({block:'center'})`); await sleep(200);
    await A.shot(`${SHOTS}/s78-wave-${w}-${t}.png`);
  }
  if (SHOTS) { await A.size(1440, 900); await A.ev(`document.documentElement.dataset.theme='light'`); await sleep(300) }
  await A.ev(`delete document.documentElement.dataset.theme`);
  for (let i = 0; i < 4; i++) await zoomIn(A);
  await A.ev(`${au}.currentTime=50`);
  const ptr = (type, x, shift = false) => `{const c=document.getElementById('rCanvas'),r=c.getBoundingClientRect();c.dispatchEvent(new PointerEvent('${type}',{bubbles:true,pointerId:1,shiftKey:${shift},clientX:r.left+${x},clientY:r.top+90,button:0}))}`;
  await A.ev(`${ptr('pointerdown', 100, true)};${ptr('pointermove', 160)};${ptr('pointermove', 260)};${ptr('pointerup', 260)}`);
  check(Math.abs((await A.ev(`return ${au}.currentTime`)) - 50) < 0.01, 'Shift-dragging the zoomed waveform pans without seeking');
  await A.ev(`${ptr('pointerdown', 100)};${ptr('pointermove', 360)};${ptr('pointercancel', 360)}`);
  check(await A.ev(`return !document.querySelector('.rtrans [data-a=loop][aria-pressed=true]') && Math.abs(recAudio.currentTime-50)<.01`), 'cancelling a zoomed selection leaves playback alone');
  await A.ev(`${ptr('pointerdown', 30)};${ptr('pointerup', 30)}`);
  check(Math.abs((await A.ev(`return ${au}.currentTime`)) - 50) > 0.5, 'a click on it seeks');

  // ----- the editor (more in recedit.mjs) -----
  await A.click('#rMain [data-a=edit]');
  await A.until(`return !document.getElementById('recEd').hidden&&document.querySelector('[data-e=undo]')&&${au}.readyState>=1`, 8000);
  const chapters = () => A.ev(`return (await (await fetch('/api/recordings/${id}')).json()).chapters`);
  const n0 = (await chapters()).length;
  await A.ev(`${au}.currentTime=40`);
  await A.ev(key('s'));
  check(await A.until(`return (await (await fetch('/api/recordings/${id}')).json()).chapters.length===${n0 + 1}`, 8000), 'S splits the chapter at the playhead');
  await A.ev(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true}))`);
  check(await A.until(`return (await (await fetch('/api/recordings/${id}')).json()).chapters.length===${n0}`, 8000), 'Ctrl+Z undoes the split');
  await A.ev(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,shiftKey:true,bubbles:true}))`);
  check(await A.until(`return (await (await fetch('/api/recordings/${id}')).json()).chapters.length===${n0 + 1}`, 8000), 'Shift+Ctrl+Z redoes it');
  await A.click('[data-e=undo]');
  check(await A.until(`return (await (await fetch('/api/recordings/${id}')).json()).chapters.length===${n0}`, 8000), 'the undo button');
  // snapping: "end = playhead" a second before the quiet part lands in it
  check(await A.ev(`return document.querySelector('[data-e=snap]').getAttribute('aria-pressed')`) === 'true', '"Naar stilte" is on by default');
  const end0 = (await chapters())[0].end;
  const songSeg = await A.ev(`return [...document.querySelectorAll('#reSide .re-segs [data-si]')].find(b=>b.textContent.startsWith('Eerste'))?.dataset.si`);
  await A.ev(`document.querySelector('#reSide [data-si="${songSeg}"]').click()`);
  await A.ev(`${au}.currentTime=63.9`); await sleep(200);
  await A.click(`#reSide [data-pb="${songSeg}"]`);
  const snapped = await A.until(`const c=(await (await fetch('/api/recordings/${id}')).json()).chapters[0];return c.end!==${end0}&&c.end`, 8000);
  check(snapped > 64.6 && snapped < 65.5, 'a cut snaps to the nearby silence', snapped);
  // chapter gain
  const song2 = await A.ev(`return [...document.querySelectorAll('#reSide .re-segs [data-si]')].find(b=>b.textContent.startsWith('Tweede'))?.dataset.si`);
  await A.ev(`document.querySelector('#reSide [data-si="${song2}"]').click()`);
  await A.ev(`const g=document.getElementById('reChGain');g.value='4.5';g.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await A.until(`return (await (await fetch('/api/recordings/${id}')).json()).chapters[1].gain===4.5`, 8000), 'chapter gain saved with the chapter');
  // audition the cut between the songs: 3 s before it, then after it, then stop
  const cut = skips.find(s => s.start > 30);
  await A.ev(`${au}.currentTime=${cut.start + 1}`); await sleep(300);
  await A.ev(`window.__t=[];${au}.addEventListener('timeupdate',()=>window.__t.push(${au}.currentTime))`);
  await A.send('Runtime.evaluate', { expression: key('a'), userGesture: true });
  const heard = await A.until(`return ${au}.paused&&window.__t.length>5&&window.__t`, 12000);
  const cur2 = (await A.ev(`return (await (await fetch('/api/recordings/${id}')).json()).skips`)).find(s => s.start > 30);
  check(heard && heard.some(t => t > cur2.start - 3.2 && t < cur2.start - 1) && heard.some(t => t > cur2.end && t < cur2.end + 3.2) && !heard.some(t => t > cur2.start + 0.3 && t < cur2.end - 0.3) && Math.max(...heard) < cur2.end + 3.5,
    'A auditions the cut: before it, over it, after it, then stops', { cut: cur2, heard: heard && [Math.min(...heard), Math.max(...heard)] });
  // J/K/L
  await A.ev(`${au}.currentTime=20`);
  await A.send('Runtime.evaluate', { expression: key('l'), userGesture: true });
  check(await A.until(`return !${au}.paused`), 'L plays');
  await A.ev(key('l'));
  check(await A.until(`return ${au}.playbackRate===1.5`), 'L again plays faster');
  await A.ev(key('k'));
  check(await A.until(`return ${au}.paused&&${au}.playbackRate!==1.5`), 'K stops (and the shuttle speed goes)');
  const before = await A.ev(`return ${au}.currentTime`);
  await A.send('Runtime.evaluate', { expression: key('j'), userGesture: true });
  check(await A.until(`return !${au}.paused&&${au}.currentTime<${before - 4}`), 'J jumps back and plays');
  await A.ev(key('k'));
  await A.click('[data-e=done]');

  // Resume: a broken-off upload continues from what the server has.
  await A.go('/opnames');
  await A.ev(MAKE_WAV); // a reload: make the same file again
  const half = 1 << 20;
  const r2 = await A.ev(`const r=await (await fetch('/api/recordings',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'Tweede poging',day:'${DAY}',size:window.__wav.size})})).json();
    const c=await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:window.__wav.slice(0,${half})});
    localStorage.setItem('akkoord.rec.pending',JSON.stringify([{id:r.id,name:'repetitie.wav',size:window.__wav.size,modified:window.__wav.lastModified}]));
    return {id:r.id,status:c.status}`);
  await A.go('/opnames/' + r2.id);
  check(await A.until(`return document.getElementById('rResume')&&document.getElementById('rMain').textContent.includes('onderbroken')`), 'an interrupted upload asks for the file again', r2);
  await A.ev(MAKE_WAV);
  await A.ev(`window.__chunks=[];const f0=window.fetch;window.fetch=(u,o)=>{if(String(u).includes('/chunk'))window.__chunks.push(String(u));return f0(u,o)}`);
  await A.ev(`window.original=window.__wav;window.__wav=new File(['X',original.slice(1)],original.name,{type:original.type,lastModified:original.lastModified})`);
  await A.ev(pick('#rResume'));
  check(await A.until(`return /inhoud verschilt/.test(document.getElementById('toast').textContent) && !window.__chunks.length`), 'a different file of identical size cannot resume');
  await A.ev(`window.__wav=window.original`);
  await A.ev(pick('#rResume'));
  check(await A.until(`const r=await (await fetch('/api/recordings/${r2.id}')).json();return r.state==='draft'&&r.received===r.size`, 60000), 'resumed upload completes');
  check((await A.ev(`return window.__chunks[0]`))?.endsWith(`offset=${half}`), 'resumed from the server offset', await A.ev(`return window.__chunks`));

  // Delete removes it for everyone (from "Meer" in the listening view).
  await A.until(`return !document.getElementById('recEd').hidden`, 20000);
  await A.click('[data-e=done]');
  await A.until(`return document.querySelector('#rMain [data-a=more]')`, 8000);
  await A.click('#rMain [data-a=more]');
  await A.until(`return document.querySelector('#rMain [data-a=del]')`, 8000);
  // Arm, then confirm on the armed button. A redraw of the view (the editor closing,
  // a live update) between the two clicks drops the armed state: then arm again.
  let gone = false;
  for (let i = 0; i < 3 && !gone; i++) {
    await A.until(`return document.querySelector('#rMain [data-a=del]')`, 8000);
    await A.click('#rMain [data-a=del]');
    // A live refresh between separate CDP calls can disarm the button.
    // Confirm only a still-armed action for this exact recording.
    const confirmed = await A.ev(`const b=document.querySelector('#rMain [data-a=del][data-armed]');
      if(!b||!location.pathname.endsWith('/opnames/${r2.id}'))return false;
      b.click();return true`);
    if(!confirmed)continue;
    gone = await A.until(`return (await fetch('/api/recordings/${r2.id}')).status===404`, 4000);
  }
  check(gone, 'delete');

  // ----- the library over many recordings: columns, filters, grouping, paging, keys, phone -----
  {
    const N = 130;
    const made = await B.ev(`const rate=8000,n=800,b=new Uint8Array(44+n*2),w=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
      tag(0,'RIFF');w.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');w.setUint32(16,16,true);w.setUint16(20,1,true);w.setUint16(22,1,true);
      w.setUint32(24,rate,true);w.setUint32(28,rate*2,true);w.setUint16(32,2,true);w.setUint16(34,16,true);tag(36,'data');w.setUint32(40,n*2,true);
      for(let i=0;i<n;i++)w.setInt16(44+i*2,Math.round(8000*Math.sin(i/3)),true);
      const H={'Content-Type':'application/json','X-Akkoord':'1'},ids=[];
      for(let i=0;i<${N};i++){
        const r=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:'Stapel '+String(i).padStart(3,'0'),day:'2026-10-'+String(1+i%28).padStart(2,'0'),size:b.length,type:'audio/wav'})})).json();
        await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
        await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:H});
        await fetch('/api/recordings/'+r.id+'/share',{method:'POST',headers:H,body:JSON.stringify({band:true})});
        ids.push(r.id)}
      return ids`);
    check(made.length === N, `${N} band recordings by Bas`);
    const lib = await A.ev(`return (await fetch('/api/recordings/library?group=flat&limit=50')).json()`);
    check(lib.rows.length === 50 && lib.next === 50 && lib.total >= N, 'the library endpoint pages (50 of the whole)', { n: lib.rows.length, next: lib.next, total: lib.total });
    const gp = await A.ev(`return (await fetch('/api/recordings/library?kind=alles&limit=10')).json()`);
    check(Object.keys(gp.groups).length === 10 && gp.next === 10 && gp.rows.every(r => gp.groups[r.group]) && gp.count > 10, 'library v2: the endpoint pages by session (10 sessions, every row of them)', { g: Object.keys(gp.groups).length, next: gp.next, count: gp.count });
    await A.size(1400, 900);
    // K27 (20 Dec): Opnames is per song; the evenings moved to Agenda → Geweest, so the library has no session rows,
    // session count, paging, accordion or keys over sessions any more (the endpoint's paging is checked above).
    const lineId = made[0];
    await A.go('/opnames/' + lineId);
    check(await A.until(`const l=document.getElementById('rLib').getBoundingClientRect(),m=document.getElementById('rMain').getBoundingClientRect();return l.width>300&&l.width<600&&m.left>=l.right-1&&m.width>700`), 'desktop: the detail on the right, wide; the library beside it');
    await A.go('/opnames/' + lineId);
    await A.ev(`history.back()`);
    // The divider: drag it, the width stays (per device), also after a reload.
    const grip = `document.querySelector('#vRec>.vgrip.at-rlw')`;
    await A.go('/opnames/' + lineId);
    check(await A.until(`const g=${grip};return g&&g.offsetParent&&getComputedStyle(g).display!=='none'`), 'the divider is there next to an open recording');
    const w0 = await A.ev(`return document.getElementById('rLib').getBoundingClientRect().width`);
    const drag = async (dx) => {
      const g = await A.ev(`const r=${grip}.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+200}`);
      await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: g.x, y: g.y, button: 'left', buttons: 1, clickCount: 1 });
      for (let k = 1; k <= 5; k++) await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: g.x + dx * k / 5, y: g.y, button: 'left', buttons: 1 });
      await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: g.x + dx, y: g.y, button: 'left', buttons: 0, clickCount: 1 });
    };
    await drag(150);
    const w1 = await A.until(`const w=document.getElementById('rLib').getBoundingClientRect().width;return Math.abs(w-${w0 + 150})<8&&w`);
    check(w1, 'divider: dragging widens the library', { w0, w1: await A.ev(`return document.getElementById('rLib').getBoundingClientRect().width`) });
    check(Math.abs((await A.ev(`return JSON.parse(localStorage.getItem('akkoord.widths'))['--rlw']`)) - (w0 + 150)) < 8, 'divider: the width is kept per device');
    await A.go('/opnames/' + lineId);
    check(await A.until(`return Math.abs(document.getElementById('rLib').getBoundingClientRect().width-${w0 + 150})<8`), 'divider: the width survives a reload');
    // (K27, 20 Dec: no session rows in the library any more, so no check of their narrow layout.)
    // The narrow library's header: title left, + and the collapse button at the right end of the same row (16 Dec).
    const hdr = await A.until(`const l=document.getElementById('rLib').getBoundingClientRect(),h=document.querySelector('#rLib .rl-h').getBoundingClientRect(),x=document.getElementById('rlHide').getBoundingClientRect(),n=document.getElementById('rNew').getBoundingClientRect();return x.width>0&&l.right-x.right<=20&&Math.abs((x.top+x.bottom)/2-(h.top+h.bottom)/2)<=8&&Math.abs(n.top-x.top)<=6&&n.right<=x.left&&x.left>h.right&&{l:l.right,x:x.right}`);
    check(hdr, 'narrow library: the collapse button sits at the right end of the title row, with + beside it', hdr || await A.ev(`return ['rlHide','rNew'].map(i=>{const r=document.getElementById(i).getBoundingClientRect();return [i,r.left,r.top,r.right]}).concat([document.getElementById('rLib').getBoundingClientRect().right])`));
    // A selected session or recording has a close button at the top right; it goes back to all recordings.
    const cl = await A.until(`const b=document.getElementById('rClose'),m=document.querySelector('#vRec>.recm').getBoundingClientRect();if(!b||!b.offsetParent)return false;const r=b.getBoundingClientRect();return m.right-r.right<=48&&r.top-m.top<=40&&{r:r.right}`);
    check(cl, 'a selected recording has a close button at the top right', cl || await A.ev(`const b=document.getElementById('rClose');if(!b)return 'none';const r=b.getBoundingClientRect(),m=document.querySelector('#vRec>.recm').getBoundingClientRect();return {d:getComputedStyle(b).display,op:!!b.offsetParent,r:[r.left,r.top,r.right],m:[m.left,m.top,m.right],cls:document.getElementById('vRec').className}`));
    await A.click('#rClose');
    check(await A.until(`const p=location.pathname;return !document.getElementById('vRec').classList.contains('has-rec')&&(p.endsWith('/opnames')||p.endsWith('/opnames/'))`), 'the close button goes back to all recordings');
    await A.go('/opnames/' + lineId);
    // With the editor open: the library stays beside it, resizable and hideable.
    await A.go('/opnames/' + id + '/bewerken');
    check(await A.until(`const e=document.getElementById('recEd'),l=document.getElementById('rLib');return !e.hidden&&l.offsetParent&&e.getBoundingClientRect().left>=l.getBoundingClientRect().right-1&&e.closest('#vRec')&&!l.inert`), 'editor open: the library sits beside it (not covered, not inert)');
    const e0 = await A.ev(`return document.getElementById('recEd').getBoundingClientRect().width`);
    await drag(-200);
    check(await A.until(`return document.getElementById('recEd').getBoundingClientRect().width>${e0 + 150}`), 'editor open: dragging the divider gives the editor room');
    const hideAt = await A.ev(`const r=document.getElementById('rlHide').getBoundingClientRect();return {x:r.left,y:r.top}`);
    await A.click('#rlHide');
    // The show button sits where the hide button was: top left, in a rail (it used to float at the bottom; 16 Dec).
    check(await A.until(`const b=document.getElementById('rLibShow');if(!b.offsetParent)return false;const r=b.getBoundingClientRect(),i=b.querySelector('svg').getBoundingClientRect();
      const v=document.getElementById('vRec').getBoundingClientRect();return r.left-v.left<=2&&r.width<=60&&Math.abs(i.top-${hideAt.y})<=24&&b.getAttribute('aria-expanded')==='false'`, 6000), 'library hidden: a rail at the left, its button at the top where the hide button was', await A.ev(`const b=document.getElementById('rLibShow'),r=b.getBoundingClientRect(),v=document.getElementById('vRec').getBoundingClientRect();return {r:[r.left,r.top,r.width,r.height],v:[v.left,v.top],disp:getComputedStyle(b).display,hide:${JSON.stringify(0)}}`));
    
    check(await A.until(`const e=document.getElementById('recEd').getBoundingClientRect();const v=document.getElementById('vRec').getBoundingClientRect();return getComputedStyle(document.getElementById('rLib')).display==='none'&&e.left-v.left<130&&document.getElementById('rLibShow').offsetParent`), 'editor open: the library hides, the editor gets the width');
    await A.click('#rLibShow');
    check(await A.until(`return document.getElementById('rLib').offsetParent&&!document.getElementById('recEd').hidden`), '… and comes back');
    await A.click('[data-e=done]');
    await A.until(`return document.getElementById('recEd').hidden`);
    await A.ev(`localStorage.removeItem('akkoord.widths')`);
    // K27 (20 Dec): Opnames is per song; the evenings, their search and filters are in Agenda → Geweest (sessies.mjs).
    check(await A.go('/opnames').then(() => A.until(`return !!document.getElementById('rList')&&!document.querySelector('[data-tab=momenten]')`)), 'Opnames: per song only, no Momenten tab');
    // The archive is by hand, on the night page: Archiveren takes the night's plain takes out of the band's lists.
    const warmId = await B.ev(`return (await (await fetch('/api/recordings')).json()).find(r=>r.take&&r.subtitle==='warmup')?.id`);
    await A.go(`/opnames/sessie/${nightKey}?deel=opnames`);
    check(await A.until(`return !!document.querySelector('#rnHead [data-sa=arch]')&&!document.querySelector('#rnHead .rbadge.arch')`, 10000), 'nothing archives by itself: the night page offers Archiveren');
    await A.click('#rnHead [data-sa=arch]');
    const gone = await B.until(`const l=await (await fetch('/api/recordings')).json();return !l.some(r=>r.id===${warmId})&&l.some(r=>r.id===${take.id})&&l`);
    check(warmId && gone, 'archived: its plain take leaves the band\'s lists; the reference take stays');
    await B.go('/liedjes/' + s1.id);
    await B.until(`return !document.getElementById('sRecBtn').hidden`);
    await sources(B);
    check(await B.until(`const p=document.getElementById('sRecs');return p&&p.textContent.length>10&&!p.querySelector('a[href^="/opnames/${warmId}"]')`), 'the song\'s Opnames panel: the archived session\'s plain take is gone');
    await B.go('/liedjes/' + s2.id);
    await B.until(`return !document.getElementById('sRecBtn').hidden`);
    await sources(B);
    check(await B.until(`return document.querySelector('#sRecs a[href^="/opnames/${take.id}"]')`), 'the song\'s Opnames panel keeps the reference/favourite take of the archived session');
    await A.go(`/opnames/sessie/${nightKey}?deel=opnames`);
    check(await A.until(`const b=document.querySelector('#rnHead .rbadge.arch');return b&&/Gearchiveerd door Anna/.test(b.dataset.tip||'')&&!!document.querySelector('#rnHead [data-sa=unarch]')`, 10000), 'archived: the night page says "Gearchiveerd door Anna", with Terughalen');
    await A.click('#rnHead [data-sa=unarch]');
    check(await A.until(`return !document.querySelector('#rnHead .rbadge.arch')&&!!document.querySelector('#rnHead [data-sa=arch]')`, 10000), 'Terughalen: the night is back');
    check(await B.until(`return (await (await fetch('/api/recordings')).json()).some(r=>r.id===${warmId})`), '… and its take is back with its song');
    // Phone (K27, 20 Dec: Opnames is per song; no session rows or Momenten filters): the library and a take fit.
    await A.size(390, 844);
    await A.go('/opnames');
    check(await A.until(`const l=document.getElementById('rList');return l&&l.offsetHeight&&document.documentElement.scrollWidth<=innerWidth+1&&l.scrollWidth<=l.clientWidth+1`), 'phone: the library fits',
      await A.ev(`const l=document.getElementById('rList');return l&&{h:l.offsetHeight,sw:l.scrollWidth,cw:l.clientWidth,dw:document.documentElement.scrollWidth,iw:innerWidth,rows:l.querySelectorAll('.rs-row').length}`));
    check(await A.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('#rLib .rl-top > *')].every(e=>e.getBoundingClientRect().right<=innerWidth+1)`), 'phone: no overflow in the library top bar');
    await A.go('/opnames/' + take.id);
    // U90: an object page on a phone: its own header with back replaces the top bar and the Opnames link.
    check(await A.until(`return getComputedStyle(document.getElementById('rLib')).display==='none'&&document.querySelector('#rMain .objhead .objback')?.offsetParent&&!document.getElementById('rBack').offsetParent&&document.documentElement.scrollWidth<=innerWidth+1`), 'phone: the detail is a full page with a way back');
    await A.click('#rMain .objhead .objback');
    check(await A.until(`const p=location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'');return p!=='/opnames/${take.id}'&&!!document.querySelector('.view.active')`), 'phone: back leaves the take');
    await A.size(1400, 900);
  }

  // ----- K27: a song's growth line in Opnames, and Knip aanpassen on a take -----
  {
    // Another member: Liedjes → the song → its growth line; a dot offers play, Meespelen, Naar de herkomst and A/B.
    await B.size(1400, 900);
    await B.go('/opnames');
    check(await B.until(`return document.querySelector('#rList .rs-row[data-song="${s2.id}"]')`), 'K27: the song has its row in Liedjes',
      await B.ev(`const t=await (await fetch('/api/recordings/${take.id}')).json();return {rows:[...document.querySelectorAll('#rList .rs-row')].map(r=>r.dataset.song),loose:[...document.querySelectorAll('#rList [data-loose]')].map(r=>r.dataset.loose),text:document.getElementById('rList')?.textContent.slice(0,200),take:{archived:t.archived,state:t.state,ch:t.chapters?.map(c=>c.song),vis:t.visibility}}`));
    await B.go('/opnames/liedje/' + s2.id);
    check(await B.until(`return /\\/opnames\\/liedje\\/${s2.id}/.test(location.pathname)&&document.querySelector('#rSongPane .gl-big .gl-dot[data-dot^="${take.id}:"]')`), 'K27: a song row opens its takes panel with the growth line');
    await B.ev(`document.querySelector('#rSongPane .gl-big .gl-dot[data-dot^="${take.id}:"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
    check(await B.until(`const t=document.querySelector('#rSongPane .gl-tip');return t&&t.querySelector('[data-gplay]')&&t.querySelector('[data-gmee]')&&t.querySelector('[data-gab]')&&/\\/(opnames\\/sessie|afspraak)\\//.test(t.querySelector('a.btn')?.getAttribute('href')||'')`), 'K27: a dot: Spelen, Meespelen, Naar de herkomst (the evening, in its strip when it has a date page) and A/B');
    check(await B.ev(`return document.querySelector('#rSongPane li.sr-t.glsel')?.dataset.id==='${take.id}'||!!document.querySelector('#rSongPane li.sr-t.glsel')`), 'K27: the chosen dot marks its row in the list below');
    // The same panel on the song page (Bronnen → Luisteren): built once.
    check(await B.ev(`return !!document.querySelector('#rSongPane .sRecs')`), 'K27: the panel is the song page\'s takes panel (.sRecs)');
    // Knip aanpassen is the uploader's: another member is told whom to ask.
    check((await B.ev(`return (await fetch('/api/recordings/${take.id}/recut')).status`)) === 403, 'K27: only the uploader may adjust a cut');
    // The uploader: ⋯ → Knip aanpassen; +1 s on the end; Klaar republishes only that take, its id kept.
    await A.size(1400, 900);
    await A.go('/opnames/liedje/' + s2.id);
    await A.until(`return document.querySelector('#rSongPane li.sr-t [data-rm]')`);
    const before = await A.ev(`return (await (await fetch('/api/recordings/${take.id}/recut')).json())`);
    const dur0 = await A.ev(`return (await (await fetch('/api/recordings/${take.id}')).json()).duration`);
    await A.ev(`const li=[...document.querySelectorAll('#rSongPane li.sr-t')].find(l=>l.querySelector('[data-rm]'));li.querySelector('[data-rm]').click()`);
    await A.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(x=>x.textContent.includes('Knip aanpassen'))`);
    await A.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.includes('Knip aanpassen')).click()`);
    check(await A.until(`const d=document.querySelector('dialog.knip');return d&&d.open&&d.querySelectorAll('.kn-grip').length===2&&d.querySelector('[data-k="e+"]')&&d.querySelector('#knSnap')&&d.querySelector('[data-k=pe]')`, 8000), 'K27: Knip aanpassen: the source zoomed on the take, two grips, ±1 s, Naar stilte, Overgang');
    // Overgang plays on the one transport: it stops a take in the dock, and the dock stops it.
    await oneTransport(A, 'Knip aanpassen → Overgang', 'dialog.knip [data-k=pe]', { playing: `const h=document.querySelector('dialog.knip .kn-head');return !!h&&!h.hidden` });
    const grip = await A.ev(`const r=document.querySelector('dialog.knip .kn-grip').getBoundingClientRect();return {w:r.width,h:r.height}`);
    check(grip.w >= 24 && grip.h >= 44, 'K27: the grips are big enough to hold', grip);
    const room = before && before.next_start ? before.next_start - before.chapter.end : 99;
    await A.ev(`document.querySelector('dialog.knip [data-k="${room >= 1 ? 'e+' : 'e-'}"]').click()`);
    await A.ev(`document.querySelector('dialog.knip [data-k=ok]').click()`);
    check(await A.until(`const g=await (await fetch('/api/recordings/${take.id}/recut')).json();return g.rev>${before?.rev ?? 0}&&Math.abs(g.chapter.end-(${before?.chapter?.end ?? 0}${room >= 1 ? '+1' : '-1'}))<0.2`, 30000), 'K27: Klaar moves only that edge in the source (a new revision)', before);
    check(await A.until(`const r=await fetch('/api/recordings/${take.id}');if(!r.ok)return false;const j=await r.json();return j.state!=='uploading'&&Math.abs(j.duration-(${dur0}${room >= 1 ? '+1' : '-1'}))<0.6`, 60000), 'K27: the take is republished at its new length, with the same id',
      await A.ev(`const j=await (await fetch('/api/recordings/${take.id}')).json(),g=await (await fetch('/api/recordings/${take.id}/recut')).json();return {dur0:${dur0},room:${room},state:j.state,duration:j.duration,chapter:g.chapter,next:g.next_start}`));
  }

  // ----- record in the browser (a fake microphone: a beep) -----
  await A.go('/opnames');
  await A.click('#rNew');
  await A.until(`return document.querySelector('#rForm [data-a=record]')`);
  // K27: Toevoegen asks "Wat is het?" first; a rehearsal is an evening.
  await A.click('#rForm [data-origin=avond]');
  await A.until(`return document.querySelector('#rForm [name=name]')&&document.querySelector('#rForm [data-a=record]')`);
  // A background tab may suspend the recording meter's animation frames.
  await A.send('Page.bringToFront');
  await A.ev(`document.querySelector('#rForm [name=name]').value='Live opname'`);
  await A.send('Runtime.evaluate', { expression: `document.querySelector('#rForm [data-a=record]').click()`, userGesture: true });
  await A.until("return !!document.querySelector('#micStart:enabled')");
  await A.click('#micStart');
  const live = await A.until(`const m=/^\\/opnames\\/(\\d+)$/.exec(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''));return m&&document.getElementById('rRecT')&&+m[1]`, 10000);
  check(live > 0, 'recording in the browser: timer and level meter', await A.ev(`return document.getElementById('rMain').textContent.slice(0,200)`));
  // The fake microphone beeps intermittently. Observe the bar over the
  // recording window instead of sampling one potentially silent frame.
  const meter = await A.ev(`
    let min=Infinity, max=0;
    const watch=setInterval(()=>{
      const bar=document.getElementById('rRecLvl');
      if (!bar) return;
      const width=Number.parseFloat(bar.style.clipPath.split(" ")[1] || "0");
      min=Math.min(min,width); max=Math.max(max,width);
    },32);
    await new Promise(resolve=>setTimeout(resolve,6500));
    clearInterval(watch);
    return {min,max}`);
  check(meter.max>0 && meter.max>meter.min, 'the level meter moves', JSON.stringify(meter));
  // Trigger the same flush as a pagehide rather than sleeping until the 30 s timer.
  await A.ev("window.dispatchEvent(new Event('pagehide'))");
  check(await A.until(`const r=await (await fetch('/api/recordings/${live}')).json();return r.state==='uploading'&&r.received>0`, 3000), 'uploading while recording');
  await A.click('[data-a=recstop]');
  await A.click('[data-a=recstop]');
  const made = await A.until(`const r=await (await fetch('/api/recordings/${live}')).json();return r.state==='draft'&&r.peaks?.length&&r`, 30000);
  if (!made) console.log(JSON.stringify(await A.ev(`const r=await (await fetch('/api/recordings/${live}')).json();delete r.peaks;return [r,document.getElementById('rMain').textContent.slice(0,300)]`)));
  check(made && made.ext === 'webm' && made.type === 'audio/webm' && made.name === 'Live opname' && made.duration > 5.5 && made.duration < 14 && made.size === made.received, 'stopped: a WebM draft with its duration and waveform',
    made && { ext: made.ext, type: made.type, d: made.duration, size: made.size, name: made.name });
  check(await A.until(`const a=document.getElementById('recAudio');return a.readyState>=1`), 'the recording plays from the server');
  check(await A.ev(`return new Promise(r=>{const q=indexedDB.open('akkoord-rec');q.onsuccess=()=>{const t=q.result.transaction('pieces').objectStore('pieces').count();t.onsuccess=()=>r(t.result)}})`) === 0, 'no browser recording pieces left after completion');
  finish();
} catch (e) {
  finish(e);
}
