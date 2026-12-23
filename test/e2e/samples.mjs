// Browser test of the sample songs ("Voorbeeldliedjes", docs/DESIGN.md §4c)
// and the karaoke extras: an empty band sees Voorbeeldliedjes toevoegen; one
// click adds the public-domain songs with Voorbeeld pills, each with a
// generated backing track that Meezingen plays with the highlighted line
// advancing (timed by the section stamps that match the audio); the
// Voorbeeld-sessie opens from Opnames; "Zoek karaoke op YouTube" is a plain link to
// YouTube's search in a new tab (Bronnen); Voorbeelden
// verwijderen clears all of it. SHOTS=<dir>: screenshots of the empty state
// and Meezingen.
// usage: node test/e2e/samples.mjs <baseURL> <invite>
import { sources } from './song-actions.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const SHOTS = process.env.SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  await A.size(1440, 900);
  const tap = sel => A.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true });

  // ---- an empty band: the offer ----
  await A.go('/liedjes');
  check(await A.until(`return !!document.querySelector('#sList .emptyl [data-smp=add]')?.offsetWidth`), 'an empty band sees Voorbeeldliedjes toevoegen');
  // The empty state names the first step, without a search field or status chips over nothing (U83).
  check(await A.ev(`return !!document.querySelector('#sList .emptyl [data-empty=import]')?.offsetWidth&&!document.getElementById('sFind').getClientRects().length&&!document.getElementById('sFilter').getClientRects().length&&!!document.getElementById('sAdd').offsetWidth`), 'an empty band: + Liedje, Plakken of bestand and the samples; no search or filters');
  check(await A.ev(`const empty=document.querySelector('#sList .emptyl');return empty.querySelector('[data-empty=import]').innerText.trim()==='Plakken of bestand'&&!/importeer|importeren/i.test(empty.innerText)`), 'the empty list uses the same paste or file action as the + Liedje menu');
  if (SHOTS) await A.shot(`${SHOTS}/samples-empty.png`);
  check(!(await A.ev(`return !!document.querySelector('#sLinks a[data-karaoke]')`)), 'no karaoke search for the unsaved placeholder song');
  await tap('#sList [data-smp=add]');
  const titles = await A.until(`const t=[...document.querySelectorAll('#sList li button[data-k]')].map(b=>b.querySelector('b')?.textContent||'');return t.length>=4&&t`, 15000);
  check(await A.ev(`return !!document.getElementById('sFind').getClientRects().length&&!!document.getElementById('sFilter').getClientRects().length`), 'with songs the search field and filters are back');
  check(titles && ['Amazing Grace', 'Altijd is Kortjakje ziek', 'Oh! Susanna', 'Auld Lang Syne'].every(t => titles.some(x => x.startsWith(t))), 'adding gives the sample songs', titles);
  check(await A.ev(`return [...document.querySelectorAll('#sList li button[data-k]')].every(b=>b.querySelector('.smp')?.textContent==='Voorbeeld')`), 'each sample song has a Voorbeeld pill');
  check(await A.ev(`return !!document.querySelector('#sList [data-smp=remove]')&&!document.querySelector('#sList .emptyl')`), 'Voorbeelden verwijderen is offered, the empty state is gone');
  const again = await call(A, 'POST', '/api/songs/samples');
  check(again.status === 200 && again.j.added === 0 && again.j.tracks === 0, 'adding twice adds nothing', again);

  // ---- a sample song: links area, Meespelen with its backing track, Meezingen ----
  await A.ev(`[...document.querySelectorAll('#sList li button[data-k]')].find(b=>b.textContent.includes('Kortjakje')).click()`);
  await A.until(`return document.getElementById('sTitle').textContent.includes('Kortjakje')`);
  const want = 'https://www.youtube.com/results?search_query=Altijd+is+Kortjakje+ziek+Traditioneel+karaoke';
  // Bronnen (header) → YouTube: the karaoke search sits next to the YouTube search.
  await sources(A);
  await A.until(`return !!document.querySelector('#inspB .bron[data-slot=youtube] [data-act=search]')`);
  await tap('#inspB .bron[data-slot=youtube] [data-act=search]');
  const kar = await A.until(`const a=document.querySelector('#inspB [data-sheet=youtube] a[data-karaoke]');return a&&{href:a.href,target:a.target,rel:a.rel,text:a.textContent}`);
  check(kar && kar.href === want && kar.target === '_blank' && /noopener/.test(kar.rel), 'Zoek karaoke op YouTube: the search URL, in a new tab', kar);
  await tap('#inspX');
  await tap('#sLinks [data-play]');
  const trackBtn = await A.until(`const b=[...document.querySelectorAll('#dkSrc [data-src]')].find(b=>b.textContent.includes('Instrumentaal'));return b&&b.dataset.src`, 8000);
  check(!!trackBtn, 'Meespelen offers the generated Instrumentaal');
  if (SHOTS) await A.shot(`${SHOTS}/samples-dock.png`);
  const dkKar = await A.ev(`const a=document.querySelector('#dkSrc a[data-karaoke]');return a&&[a.href,a.target]`);
  check(!dkKar, 'one karaoke search under Bronnen, no duplicate in Meespelen');
  check(await A.until(`return !document.getElementById('dkSing').hidden`), 'Meezingen is offered');
  await tap('#recNow.np-along [data-a=sing]');
  check(await A.until(`return !!document.getElementById('sing')&&document.querySelectorAll('#sing .sg-l').length===6`), 'Meezingen opens with the six sung lines',
    await A.ev(`return document.querySelectorAll('#sing .sg-l').length`));
  const tr = (await call(A, 'GET', `/api/songs/${await A.ev(`return location.pathname.split('/').pop()`)}/tracks`)).j;
  check(tr?.backing?.length === 1, 'the sample song has its backing track (Sporen)', tr);
  check(await A.until(`return document.getElementById('plAudio')?.src.includes('/recordings/${tr?.backing?.[0]?.id}/audio')`), 'Meezingen plays the backing track',
    await A.ev(`return document.getElementById('plAudio')?.src`));
  check(await A.until(`return document.getElementById('plAudio').duration>40`, 10000), 'the backing track loads (about 43 s)', await A.ev(`return document.getElementById('plAudio')?.duration`));
  check(await A.ev(`return document.querySelector('#sing .sg-hint').hidden`), 'the lines are timed by the stamps (no "geschat" hint)');
  // Just before the first sung line (the Couplet at 0:07.5), then play: the highlight comes and moves on.
  await A.ev(`const a=document.getElementById('plAudio');a.currentTime=7`);
  await A.until(`return Math.abs(document.getElementById('plAudio').currentTime-7)<0.1`);
  await A.ev(`document.querySelector('#sing [data-sg=play]').click()`);
  check(await A.until(`return !document.getElementById('plAudio').paused`), 'the backing track plays');
  const first = await A.until(`return document.querySelector('#sing .sg-l.on')?.dataset.i`, 4000);
  check(first === '0', 'the first line lights up', first);
  const second = await A.until(`return document.querySelector('#sing .sg-l.on')?.dataset.i==='1'&&document.querySelector('#sing .sg-l.on').textContent`, 9000);
  check(second && second.includes('midden in de week'), 'the highlighted line advances with the music', second);
  await sleep(900); // the smooth scroll settles
  if (SHOTS) await A.shot(`${SHOTS}/samples-sing.png`);
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await A.until(`return !document.getElementById('sing')`);
  await A.ev(`document.querySelector('#recNow.np-along [data-a=close]').click()`);

  // ---- Opnames: the Voorbeeld-sessie ----
  const recs = (await call(A, 'GET', '/api/recordings')).j;
  const sess = recs.find(r => r.name === 'Voorbeeld-sessie');
  check(sess && sess.sample && sess.chapters.length === 2 && sess.chapters.every(c => c.song), 'the Voorbeeld-sessie exists, its chapters tagged to the songs', sess && sess.chapters);
  await A.go('/opnames');
  await A.until("return !!document.querySelector('#vRec.active [data-oscope=whole]')"); await A.click('#vRec.active [data-oscope=whole]'); // S54: whole recordings have their own tab
  check(await A.until(`const row=document.querySelector('#rList [data-whole="${sess.id}"]');return row?.querySelector('.smpb')&&row.querySelector('[data-wopen]')?.textContent==='Voorbeeld-sessie'`), 'Opnames labels the sample session');
  await A.click(`[data-wopen="${sess.id}"]`);
  check(await A.until(`return location.pathname.endsWith('/opnames/${sess.id}')&&document.querySelector('#rCanvas')`),'the sample recording opens from its title');
  check(!(await A.ev(`return document.body.innerText.includes('niet gepubliceerd')`)), 'no nudge to publish takes from the sample');
  if (SHOTS) await A.shot(`${SHOTS}/samples-opnames.png`);

  // ---- Voorbeelden verwijderen ----
  await A.go('/liedjes');
  await A.until(`return !!document.querySelector('#sList [data-smp=remove]')`);
  await A.ev(`document.querySelector('#sList [data-smp=remove]').click()`); // arms
  check(await A.ev(`return !!document.querySelector('#sList [data-smp=remove]').dataset.armed`), 'removing asks to confirm first');
  await A.ev(`document.querySelector('#sList [data-smp=remove]').click()`);
  check(await A.until(`return !!document.querySelector('#sList .emptyl [data-smp=add]')`, 8000), 'remove-all clears the sample songs (the offer is back)');
  const after = (await call(A, 'GET', '/api/recordings')).j;
  check(Array.isArray(after) && !after.some(r => r.sample), 'remove-all clears the sample recordings', after?.map(r => r.name));
} catch (e) { finish(e) }
finish();
