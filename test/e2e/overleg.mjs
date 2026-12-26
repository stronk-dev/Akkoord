import { songAction } from './song-actions.mjs';
import { attachmentsJourney } from './attach-lib.mjs';
// Browser test of Overleg with two members: a rehearsal agenda that follows
// live (now playing, checks, notes), a note promoted into the song text as a
// new revision, carrying open items to the next rehearsal, song threads with an
// unread dot, a band-wide thread from the Band page, a song proposed (a song on
// Suggestie with its vote) and carried out with one click, Niet meer as a
// status that Overleg points to; a Mededeling for the band, muting a channel
// and Bandgesprekken stil (K51); a photo, a 30 s voice message, a file at a
// song and the offline outbox (J08, attach-lib.mjs).
// usage: node test/e2e/overleg.mjs <baseURL> <invite1> <invite2>   (see run.sh)
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const page = () => newPage(BASE);
const SONG = 'Title: Overlegnummer\nKey: C\n\n[Couplet]\nC       G\nla la la la\n\n[Refrein]\nF       C\nla la la\n';
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const SHOTS = process.env.E2E_SHOTS;
const day = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };

try {
  const A = await page(), B = await page();
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j;
  const ev = (await call(A, 'POST', '/api/planner/events', { day: day(3), part: 'avond', kind: 'repetitie', start: '19:30' })).j;
  check(song?.id && ev?.id, 'setup: song and rehearsal', { song, ev });

  // Planner day inspector: the rehearsal card opens its afspraak page (K47), which holds the agenda.
  await A.go(`/planner/${day(3).slice(0, 7)}`);
  await A.click(`.pday[data-day="${day(3)}"] .dn`);
  check(await A.until(`return !!document.querySelector('#inspB [data-afspraak="${ev.id}"]')&&!document.querySelector('#inspB [data-wbw],#inspB [data-a=played],#inspB [data-agenda]')`),'planner opens one appointment page without duplicate editors');
  await A.click(`#inspB [data-afspraak="${ev.id}"]`);
  check(await A.until(`return location.pathname.endsWith('/afspraak/${ev.id}')&&!!document.querySelector('#vAfspraak.active #vReh.active .ritems')`),'live rehearsal on the appointment page');
  check(await A.ev(`return document.querySelector('[data-nav=planner]').classList.contains('on')`),'the appointment keeps Planner lit');

  // Build the agenda: a song and a topic.
  await A.ev(`document.getElementById('rAdd').focus()`);
  await A.type('#rAdd', 'Overleg');
  await A.until(`return !!document.querySelector('#rAddRes [data-add="${song.id}"]')`);
  await A.click(`#rAddRes [data-add="${song.id}"]`);
  await A.type('#rTopic', 'Setlijst zaterdag');
  await A.ev(`document.getElementById('rTopicF').requestSubmit()`);
  let ag = await A.until(`const a=await (await fetch('/api/agenda/${ev.id}')).json();return a.items.length===2&&a`);
  check(ag && ag.items[0].song === song.id && ag.items[1].topic === "Setlijst zaterdag", "agenda: song and topic saved", ag || await A.ev(`return [await (await fetch("/api/agenda/${ev.id}")).text(), document.getElementById("vReh").innerHTML.slice(0,3000)]`));
  const [i1, i2] = ag.items.map(i => i.id);

  // B follows live.
  await B.go(`/repetitie/${ev.id}`);
  check(await B.until(`return document.querySelectorAll('#vReh .ritem').length===2`), 'B: sees the agenda');
  // Both add a topic at the same moment: one save gets a 409 and is re-applied on top.
  const addTopic = (p, t) => p.ev(`document.getElementById('rTopic').value=${JSON.stringify(t)};document.getElementById('rTopicF').requestSubmit()`);
  await Promise.all([addTopic(A, 'Gitaren stemmen'), addTopic(B, 'Koffie')]);
  ag = await A.until(`const a=await (await fetch('/api/agenda/${ev.id}')).json();return a.items.length===4&&a`);
  check(ag && ag.items.some(i => i.topic === 'Gitaren stemmen') && ag.items.some(i => i.topic === 'Koffie'), 'agenda: simultaneous edits both kept (409 merge)', ag);
  const extra = ag.items.slice(2).map(i => i.id);
  await A.send('Page.bringToFront');
  for (const x of extra) { await A.until(`return !!document.querySelector('.ritem[data-id="${x}"] [data-a=del]')`); await A.ev(`const row=document.querySelector('.ritem[data-id="${x}"]');row.querySelector('[data-a=configure]').click();const b=row.querySelector('[data-a=del]');b.click();b.click()`) } // two-click confirm
  check(await A.until(`const a=await (await fetch('/api/agenda/${ev.id}')).json();return a.items.length===2`), 'agenda: items removed again');
  await A.click(`.ritem[data-id="${i1}"] [data-a=now]`);
  await B.send('Page.bringToFront');
  check(await B.until(`return document.querySelector('.ritem.cur')?.dataset.id===${JSON.stringify(i1)}&&document.querySelector('.rnowbar').textContent.includes('Overlegnummer')`), 'live: "Nu bezig" follows to B');
  await B.click(`.ritem[data-id="${i1}"] [data-a=done]`);
  check(await B.until(`return document.querySelector('.ritem.cur')?.dataset.id===${JSON.stringify(i2)}`), 'B: checking the current item moves on');
  await A.send('Page.bringToFront');
  check(await A.until(`return document.querySelector('.ritem[data-id="${i1}"]')?.classList.contains('done')&&document.querySelector('.ritem.cur')?.dataset.id===${JSON.stringify(i2)}`), 'live: the check reaches A');

  // B adds a note on the song item; A sees it and promotes it into the song.
  await B.send('Page.bringToFront');
  await B.type(`.rnote[data-id="${i1}"] textarea`, 'samen stoppen op 4');
  await B.ev(`document.querySelector('.rnote[data-id="${i1}"]').requestSubmit()`);
  check(await B.until(`return document.querySelector('.ritem[data-id="${i1}"] .rnotes')?.textContent.includes('samen stoppen op 4')`), 'B: note added');
  await A.send('Page.bringToFront');
  check(await A.until(`return document.querySelector('.ritem[data-id="${i1}"] .rnotes')?.textContent.includes('samen stoppen op 4')`), 'live: the note reaches A');
  const revs0 = (await call(A, 'GET', `/api/songs/${song.id}/revisions`)).j.length;
  await A.click(`.ritem[data-id="${i1}"] [data-a=promote]`);
  await A.until(`return [...document.querySelectorAll('.rprom option')].some(o=>o.textContent==='Refrein')`);
  await A.ev(`const s=document.querySelector('.rprom select');s.value='Refrein';s.dispatchEvent(new Event('change',{bubbles:true}));window.__prom=s`);
  // B writes another note meanwhile: A's agenda draws again, the section A picked stays picked.
  await B.send('Page.bringToFront');
  await B.type(`.rnote[data-id="${i1}"] textarea`, 'en zachter in het eind');
  await B.ev(`document.querySelector('.rnote[data-id="${i1}"]').requestSubmit()`);
  await A.send('Page.bringToFront');
  check(await A.until(`return document.querySelector('.ritem[data-id="${i1}"] .rnotes')?.textContent.includes('zachter in het eind')&&!window.__prom.isConnected`), 'promote: a note from B redraws the agenda while A picks a section');
  check(await A.ev(`return document.querySelector('.rprom select')?.value`) === 'Refrein', 'promote: the picked section survives the redraw', await A.ev(`return document.querySelector('.rprom select')?.value`));
  await A.click(`.rprom [data-a=doprom]`);
  const body = await A.until(`const d=await (await fetch('/api/songs/${song.id}')).json();return d.body.includes('> samen')&&d.body`);
  check(body && body.includes('[Refrein]\n> samen stoppen op 4\nF'), 'promote: "> note" under [Refrein] in the song text', body);
  // B takes the extra note back, so the counts below are the original journey's.
  const extraNote = (await call(B, 'GET', `/api/agenda/${ev.id}`)).j.notes.find(n => n.body?.includes('zachter in het eind'));
  check(extraNote && (await call(B, 'DELETE', `/api/comments/${extraNote.id}`)).status < 300, 'promote: B takes the extra note back', extraNote);
  const revs1 = (await call(A, 'GET', `/api/songs/${song.id}/revisions`)).j;
  check(revs1.length === revs0 + 1 && revs1[0].author === 'Anna', 'promote: one new revision by Anna', revs1);
  check(await A.until(`return document.querySelector('.ritem[data-id="${i1}"] .rin')?.textContent.includes('in het liedje')`), 'promote: note marked as in the song');

  // After the rehearsal, only a proposed next one: nothing moves there; the
  // summary links to planning one (a week on, same part) and names the proposal.
  const prop = (await call(A, 'POST', '/api/planner/events', { day: day(7), part: 'avond', kind: 'repetitie', state: 'voorstel' })).j;
  await A.go(`/repetitie/${ev.id}`);
  await A.until(`return !!document.getElementById('rSum')`); await A.ev(`document.getElementById('rSum').open=true`);
  check(await A.until(`return !!document.getElementById('rPlanNext')&&!document.querySelector('[data-a=carry]')`), 'carry: no target while the next rehearsal is only proposed', await A.text('#rSum'));
  check(await A.ev(`return document.querySelector('#rPending a')?.getAttribute('href').includes('event=${prop.id}')`), 'carry: the proposal is named with a link to the planner');
  const nextWeek = (() => { const d = new Date(day(3) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10) })();
  check(await A.ev(`return document.getElementById('rPlanNext').getAttribute('href')`) === `/planner/${nextWeek.slice(0, 7)}?dag=${nextWeek}&plannen=avond`, 'carry: plan link with the day a week on');
  await A.click('#rPlanNext');
  check(await A.until(`return location.pathname.includes('/planner/')&&!!document.querySelector('#inspB .plpart[data-part="avond"] form')`), 'carry: the planner opens that day with the form on the evening', await A.ev(`return location.pathname+location.search+' | '+(document.getElementById('inspT')?.textContent||'no day')+' | plan buttons '+document.querySelectorAll('#inspB [data-a=plan]').length`));

  // After the rehearsal: carry the open topic to the next confirmed one.
  // After the rehearsal: carry the open topic to the next one; Anna's note under it goes along (U97b).
  // (Anna writes it: a note by Bas would leave the topic unread for Anna, which the Overleg dots below count.)
  check((await call(A, 'POST', `/api/agenda/${ev.id}/notes`, { item: i2, text: 'eerst de opener kiezen' })).status === 201, 'note under the open topic');
  const ev2 = (await call(A, 'POST', '/api/planner/events', { day: day(10), part: 'avond', kind: 'repetitie' })).j;
  await A.go(`/repetitie/${ev.id}`);
  await A.until(`return !!document.getElementById('rSum')`); await A.ev(`document.getElementById('rSum').open=true`);
  check(await A.until(`return !!document.querySelector('[data-a=carry]')`), 'summary: offers the next rehearsal');
  check(await A.ev(`const a=await (await fetch('/api/agenda/${ev.id}')).json();return a.next?.id===${ev2.id}&&a.pending?.id===${prop.id}`), 'carry: the confirmed rehearsal, not the proposal');
  check(await A.ev(`return document.getElementById('rSum').textContent.includes('1 van 2 gedaan')`), 'summary: what was done', await A.text('#rSum'));
  await A.click('[data-a=carry]');
  const nx = await A.until(`const a=await (await fetch('/api/agenda/${ev2.id}')).json();return a.items.length===1&&a`);
  check(nx && nx.items[0].topic === 'Setlijst zaterdag' && nx.items[0].from === ev.id, 'carry: open item on the next agenda', nx);
  check(await A.until(`const a=await (await fetch('/api/agenda/${ev.id}')).json();return a.items[1].moved===${ev2.id}`), 'carry: marked as moved here');
  // The next rehearsal starts from last time: the carried topic shows the note written under it, folded, with who and when,
  // and one quiet line at the top says what the last Samenvatting said (U97b).
  await A.go(`/repetitie/${ev2.id}`);
  const nid = nx.items[0].id;
  check(await A.until(`const d=document.querySelector('.ritem[data-id="${nid}"] details.rprev');return !!d&&!d.open&&/^Vorige keer · .* · 1 notitie$/.test(d.querySelector('summary').textContent.trim())`), 'next rehearsal: the carried item has a folded "Vorige keer" with its note count', await A.ev(`return document.querySelector('.ritem[data-id="${nid}"]')?.textContent`));
  await A.click(`.ritem[data-id="${nid}"] details.rprev summary`);
  check(await A.until(`const d=document.querySelector('.ritem[data-id="${nid}"] details.rprev');return d.open&&d.textContent.includes('eerst de opener kiezen')&&d.querySelector('li b')?.textContent==='Anna'&&!d.querySelector('button,input')`), 'next rehearsal: one tap shows the note, by Anna, read only');
  check(await A.ev(`return document.getElementById('rPrev')?.textContent.trim()`) === `Vorige keer, ${await A.ev(`return new Date(${JSON.stringify(day(3))}+'T12:00').toLocaleDateString('nl-NL',{weekday:'short',day:'numeric',month:'short'})`)}: 1 van 2 gedaan · 1 doorgeschoven · 2 notities`, 'next rehearsal: the "vorige keer" line at the top', await A.text('#rPrev'));
  check(await A.ev(`return document.querySelector('#rPrev a')?.getAttribute('href')`) === `/afspraak/${ev.id}?fase=erna`, 'vorige keer: links to that rehearsal (its Erna, K27)');
  // Tonight's note goes under it as usual; the redraw keeps the fold open.
  await A.type(`.rnote[data-id="${nid}"] textarea`, 'gekozen: Zon');
  await A.ev(`document.querySelector('.rnote[data-id="${nid}"]').requestSubmit()`);
  check(await A.until(`const r=document.querySelector('.ritem[data-id="${nid}"]');return r.querySelector(':scope .rmain>.rnotes')?.textContent.includes('gekozen: Zon')&&r.querySelector('details.rprev').open`), 'a new note goes under the item and the fold stays open');
  await A.size(390, 844);
  check(await A.until(`const s=document.querySelector('.ritem[data-id="${nid}"] details.rprev summary');return s&&s.getBoundingClientRect().height>=44&&document.documentElement.scrollWidth<=390`), 'phone: the fold is a 44 px target and nothing overflows');
  await A.send('Emulation.clearDeviceMetricsOverride');
  // Bas has read those rehearsal threads (the band-thread checks below count his unread rows).
  for (const c of new Set([...(await call(A, 'GET', `/api/agenda/${ev.id}`)).j.notes, ...(await call(A, 'GET', `/api/agenda/${ev2.id}`)).j.notes].map(n => n.conv))) await call(B, 'POST', `/api/convs/${c}/seen`);
  // The target is cancelled later: the item is open here again and moves on.
  const ev2now = (await call(A, 'GET', `/api/planner/events/${ev2.id}`)).j;
  check((await call(A, 'PUT', `/api/planner/events/${ev2.id}/state`, { state: 'geschrapt', rev: ev2now.rev })).status === 200, 'carry: target cancelled');
  const ev3 = (await call(A, 'POST', '/api/planner/events', { day: day(17), part: 'avond', kind: 'repetitie' })).j;
  // The source session shows it open again ...
  await A.go(`/repetitie/${ev.id}`);
  await A.until(`return !!document.getElementById('rSum')`); await A.ev(`document.getElementById('rSum').open=true`);
  check(await A.until(`return !!document.querySelector('.ritem .rback')&&!!document.querySelector('[data-a=carry]')`), 'carry: back from the cancelled rehearsal, offered again', await A.text('#rSum'));
  // ... and the next confirmed rehearsal, where the band looks, lists it with its notes (also the one written at the cancelled rehearsal).
  await A.go(`/repetitie/${ev3.id}`);
  check(await A.until(`const b=document.getElementById('rBounced');return !!b&&b.textContent.includes('terug: die repetitie ging niet door')&&b.textContent.includes('Setlijst zaterdag')`), 'next rehearsal: the item back from the cancelled one is listed', await A.text('#vReh'));
  await A.click('#rBounced details.rprev summary');
  check(await A.until(`const d=document.querySelector('#rBounced details.rprev');return d?.open&&d.textContent.includes('eerst de opener kiezen')&&d.textContent.includes('gekozen: Zon')`), 'next rehearsal: its notes come along', await A.text('#rBounced'));
  await A.click('#rBounced [data-a=takeback]');
  const nx3 = await A.until(`const a=await (await fetch('/api/agenda/${ev3.id}')).json();return a.items.length===1&&a`);
  check(nx3 && nx3.items[0].topic === 'Setlijst zaterdag' && nx3.items[0].from === ev.id, 'next rehearsal: one tap puts it on this agenda', nx3);
  check(await A.until(`const a=await (await fetch('/api/agenda/${ev.id}')).json();return a.items[1].moved===${ev3.id}`), 'carry: marked as moved to the new one at the source');
  check(await A.until(`return !document.getElementById('rBounced')&&!!document.querySelector('.ritem[data-id="${nx3.items[0].id}"] details.rprev')`), 'next rehearsal: no longer listed apart; the item carries its notes as Vorige keer');

  // Song threads: B starts one on a section; A gets an unread dot in the songs list.
  await A.go(`/liedjes/${song.id}`);
  const t1 = (await call(B, 'POST', '/api/threads', { title: 'Couplet tempo', song: song.id, section: 'Couplet', text: 'Couplet iets langzamer?' })).j;
  check(t1?.id && t1.section === 'Couplet', 'thread: B starts one on a section', t1);
  check(await A.until(`return !!document.querySelector('#sList [data-k="b${song.id}"] .udot')`), 'thread: unread dot in the songs list');
  check(await A.until(`return !document.getElementById('sTalk').hidden&&document.getElementById('sTalk').classList.contains('unread')`), 'thread: Overleg button marked');
  if (await A.ev('return !!sTalk.offsetWidth')) await A.click('#sTalk');
      else await songAction(A,'talk');
  check(await A.until(`const r=[...document.querySelectorAll('#inspB .tkrow')].map(b=>b.textContent);return r.length===2&&r.some(t=>t.includes('Couplet tempo'))&&r.some(t=>t.includes('Repetitienotities'))`), 'thread: the song lists its threads, the rehearsal notes too');
  await A.click(`#inspB [data-open="${t1.id}"]`);
  check(await A.until(`return document.querySelector('#inspB .cvl')?.textContent.includes('Couplet iets langzamer?')&&document.querySelector('#inspB .tkh')?.textContent.includes('Couplet tempo')`), 'thread: opens with its title and message');
  check(await A.ev(`const li=document.querySelector('#inspB .cvl li[data-c]');return !!li&&!li.querySelector('[data-a=cedit],[data-a=cdel]')&&!!li.querySelector('.av')`), 'thread: no edit/delete on someone else\'s message; avatar shown');
  // The receipt is queued on the next visible frame. Allow the first thread
  // to become visible before replacing it with the list and the second one.
  check(await A.until(`const rows=await (await fetch('/api/threads?song=${song.id}')).json();
    return rows.find(t=>t.id===${t1.id})?.unread===0`), 'thread: the first open conversation is marked read');
  await A.click('#inspB [data-a=back]');
  const notes = (await call(A, 'GET', `/api/threads?song=${song.id}`)).j.find(t => t.title === 'Repetitienotities');
  await A.until(`return !!document.querySelector('#inspB [data-open="${notes.id}"]')`);
  await A.click(`#inspB [data-open="${notes.id}"]`);
  check(await A.until(`return document.querySelector('#inspB .cvl')?.textContent.includes('samen stoppen op 4')&&document.querySelector('#inspB .cvl .rin')?.textContent.includes('in het liedje')`), 'thread: the agenda note is a reply in the song\'s rehearsal thread, promoted');
  check(await A.until(`return !document.querySelector('#sList [data-k="b${song.id}"] .udot')`, 15000), 'thread: reading both clears the dot'); // seen → counts → redraw: three hops, slow under load

  // Band-wide thread from the Band page; B sees it live, unread, and replies.
  await B.go('/overleg/onderwerpen');
  await B.until(`return !!document.querySelector('#bTalk [data-new=topic]')`);
  await A.go('/overleg/onderwerpen');
  await A.until(`return !!document.querySelector('#bTalk [data-new=topic]')`);
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Zomerset', items: [{ song: song.id }] })).j;
  check(set?.id, 'setup: a set to talk about', set);
  await A.click('#bTalk [data-new=topic]');
  // E70: talk at the thing first. Nieuw onderwerp opens on Waarover? with the next date and the songs;
  // the whole band is the last, quiet choice and says optioneel.
  const about = await A.until(`const box=document.querySelector('#inspB .tkabout');if(!box)return false;const bs=[...box.querySelectorAll('[data-about]')];
    return bs.length>1&&{first:bs[0].dataset.about,ev:bs.some(b=>b.dataset.about==='e${ev.id}'),song:bs.some(b=>b.dataset.about==='s${song.id}'),set:bs.some(b=>b.dataset.about==='l${set.id}'),last:bs.at(-1).dataset.about,lastText:bs.at(-1).textContent,title:!!document.querySelector('#inspB .tknew [name=title]')}`);
  check(about && about.ev && about.song && about.set && about.first !== '' && about.last === '' && /optioneel/i.test(about.lastText) && !about.title,
    'start: Nieuw onderwerp asks Waarover? first (a date, a song, a set), the whole band last and optional', about);
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(250);
    check(await A.ev(`const b=[...document.querySelectorAll('#inspB .tkabout [data-about]')].at(-1);b.scrollIntoView({block:'end'});const r=b.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.height>=40&&r.bottom<=innerHeight+1&&(hit===b||b.contains(hit))&&document.documentElement.scrollWidth<=innerWidth+1`), `start: the last choice is in reach and tappable at ${w} ${dark ? 'dark' : 'light'}`);
    if (SHOTS) { await sleep(150); await A.shot(`${SHOTS}/e70-waarover-${w}-${dark ? 'dark' : 'light'}.png`) }
  }
  await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(1280, 900); await sleep(200);
  await A.ev(`[...document.querySelectorAll('#inspB .tkabout [data-about]')].at(-1).click()`);
  await A.until(`return !!document.querySelector('#inspB .tknew [name=title]')`);
  check(await A.ev(`return /hele band/i.test(document.querySelector('#inspB .tknew .tkover')?.textContent||'')&&!!document.querySelector('#inspB .tknew [data-a=rechoose]')`), 'start: the form says Over de hele band, with Anders kiezen');
  await A.type('#inspB .tknew [name=title]', 'Wie zingt het tweede couplet');
  await A.type('#inspB .tknew [name=text]', 'Ik wil het wel proberen');
  await A.ev(`document.querySelector('#inspB .tknew').requestSubmit()`);
  check(await A.until(`return document.querySelector('#inspB .tkh')?.textContent.includes('Wie zingt')&&document.querySelector('#bTalk .tkrow')?.textContent.includes('Wie zingt')`), 'band thread: started from the Band page, listed on top');
  await B.send('Page.bringToFront');
  check(await B.until(`const r=document.querySelector('#bTalk .tkrow');return !!r&&r.textContent.includes('Wie zingt')&&r.classList.contains('unread')&&!!r.querySelector('.udot')`), 'live: B sees the new thread, unread');
  await B.click('#bTalk .tkrow');
  await B.until(`return document.querySelector('#inspB .cvl')?.textContent.includes('proberen')`);
  // M54 (A2 COH-2): the composer says who reads it, and the field is described by that line.
  check(await B.ev(`const ta=document.querySelector('#inspB .cvf textarea'),p=document.getElementById(ta?.getAttribute('aria-describedby')||'-');return !!p&&p.classList.contains('cvaud')&&p.textContent.includes('De band leest dit')`), 'M54: a band thread\'s composer says De band leest dit');
  await B.type('#inspB .cvf textarea', 'Goed plan');
  await B.ev(`document.querySelector('#inspB .cvf').requestSubmit()`);
  check(await B.until(`return document.querySelector('#inspB .cvl')?.textContent.includes('Goed plan')&&!document.querySelector('#bTalk .tkrow.unread')`), 'band thread: B reads and replies');
  await A.send('Page.bringToFront');
  check(await A.until(`return document.querySelector('#inspB .cvl')?.textContent.includes('Goed plan')`), 'live: the reply reaches A');
  if (SHOTS) { // M54 visual review: the composer's who-reads line
    const [w0, h0] = await A.ev('return [innerWidth, innerHeight]');
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
      await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(500);
      await A.ev(`document.querySelector('.cvaud')?.scrollIntoView({block:'center'})`); await sleep(150);
      await A.shot(`${SHOTS}/m54-composer-${w}-${dark ? 'dark' : 'light'}.png`);
    }
    await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(w0, h0); await sleep(300);
  }

  // Kiezen (K38): one route. B proposes from Overleg with the same form as in
  // Liedjes; the proposal is a song on Suggestie at once, with its vote on the song.
  await B.send('Page.bringToFront');
  await B.click('#bTalk [data-new=add]');
  await B.until(`return !!document.querySelector('dialog.kzdlg [name=title]')`);
  await B.type('dialog.kzdlg [name=title]', 'Vlinder');
  await B.type('dialog.kzdlg [name=artist]', 'De Rups');
  await B.type('dialog.kzdlg [name=link]', 'https://example.com/vlinder');
  await B.ev(`document.querySelector('dialog.kzdlg form').requestSubmit()`);
  const made = await B.until(`const s=(await (await fetch('/api/songs')).json()).find(s=>s.title==='Vlinder');return s&&location.pathname.endsWith('/liedjes/'+s.id)&&s`);
  check(made && made.status === 'suggestie' && made.artist === 'De Rups', 'add: the proposal is a song on Suggestie, and it opens', made);
  check(await B.until(`const c=document.querySelector('#sKiezen .kzcard');return !!c&&!!c.querySelector('[data-kz=listen]')&&c.querySelectorAll('[data-kz-vote]').length===3&&c.querySelector('[data-kz=listen]').compareDocumentPosition(c.querySelector('[data-kz-vote]'))&Node.DOCUMENT_POSITION_FOLLOWING`), 'add: the song page shows Luisteren before the reactions');
  await B.click('#sKiezen [data-kz-vote=ja]');
  check(await B.until(`const w=document.querySelector('#sKiezen .tkbarw')?.textContent.replace(/\\s+/g,' ');return /Ja 1/.test(w)&&/Nog niet 1/.test(w)&&!!document.querySelector('#sKiezen [data-kz=apply]')&&document.querySelectorAll('#sKiezen [data-kz-vote]').length===3`), 'add: 1 of 2 said ja and silence counts nothing, so it can be applied while the other may still vote');
  await A.send('Page.bringToFront');
  check(await A.until(`return [...document.querySelectorAll('#bTalk .tkrow')].some(r=>r.textContent.includes('Vlinder'))`), 'live: the proposal is listed for A');
  await A.go('/overleg/inbox');
  const waiting = '#inboxChords [data-waiting]';
  check(await A.until(`return document.querySelector('${waiting}')?.textContent.includes('Vlinder')`), 'a missing vote opens the proposal summary');
  check(await A.ev(`return !document.querySelector('#talkIndex [data-group=Stemmen]')&&
    [...document.querySelectorAll('#talkIndex .tkix')].some(a=>a.textContent.includes('Vlinder'))`), 'the proposal remains a conversation without a voting inbox filter');
  await A.click('#inboxChords [data-show-votes]');
  check(await A.until(`return location.pathname.endsWith('/overleg/onderwerpen')&&
    !!document.querySelector('#bTalk [data-filter=voorstellen].on')&&[...document.querySelectorAll('#bTalk .tkpl')].some(l=>l.textContent.includes('Vlinder')&&l.querySelector('[data-vote]'))`),
    'the strip heading opens the topic list with voting actions');
  await A.ev('history.back()');
  check(await A.until(`return !!document.querySelector('${waiting}')?.offsetWidth`),'Back returns to the inbox with its proposal link');
  await A.click(waiting);
  check(await A.until(`return document.querySelector('#inspB [data-vote=ja]')`), 'a suspended chord opens the voting thread');
  // In the list (U56 #12): a tally bar with words and counts, the faces of who
  // has not voted yet, Luisteren first and the vote buttons on the row itself.
  const vl = `[...document.querySelectorAll('#bTalk li.tkpl')].find(l=>l.textContent.includes('Vlinder'))`;
  await A.go('/overleg/onderwerpen'); // the list alone, without the inspector over it
  const poll = await A.until(`const l=${vl};const w=l?.querySelector('.tkbarw')?.textContent.replace(/\\s+/g,' ');return l&&w&&{w,bar:l.querySelectorAll('.tkbar i').length,faces:l.querySelectorAll('.tkwait .av').length,who:l.querySelector('.tkwaitw')?.textContent,btn:l.querySelectorAll('.tkquick [data-vote]').length,label:l.querySelector('.tkbar')?.getAttribute('aria-label'),listen:l.querySelector('.tklisten')?.getAttribute('href')}`);
  check(poll && /Ja 1/.test(poll.w) && /Nee 0/.test(poll.w) && /Nog niet 1/.test(poll.w) && poll.bar === 2 && poll.faces === 1 && /jij/.test(poll.who) && poll.btn === 3 && /Ja 1/.test(poll.label) && poll.listen?.endsWith(`/liedjes/${made.id}?luister=1`), 'list: Luisteren, tally in words, who has not voted, vote buttons on the row', poll);
  const E2E_SHOTS = process.env.E2E_SHOTS;
  if (E2E_SHOTS) {
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await A.size(w, h); await A.ev(`${vl}.scrollIntoView({block:'center'})`); await sleep(300);
      await A.shot(`${E2E_SHOTS}/u60-votes-${w}.png`);
    }
    await A.size(1280, 900);
  }
  await A.ev(`${vl}.querySelector('.tkquick [data-vote=ja]').click()`);
  check(await A.until(`const l=${vl};return l&&l.querySelector('.tkst')?.textContent==='Aangenomen'&&!l.querySelector('.tkwait')&&l.querySelector('.tkquick [data-vote=ja]')?.getAttribute('aria-pressed')==='true'`), 'list: voting from the row counts at once, nobody left to vote');
  await A.ev(`${vl}.querySelector('.tkrow').click()`);
  await A.until(`return !!document.querySelector('#inspB .tkp [data-vote=ja]')`);
  check(await A.until(`return document.querySelector('#inspB .tkp .tkst')?.textContent==='Aangenomen'&&document.querySelectorAll('#inspB .tkvote:first-child .tkwho .av').length===2`), 'add: accepted, who voted ja shown with avatars');
  check((await call(A, 'GET', '/api/songs')).j.find(s => s.title === 'Vlinder')?.status === 'suggestie', 'add: nothing happened by itself');
  check(await A.until(`return document.querySelector('#inspB [data-a=apply]')?.textContent.includes('Naar Uitzoeken')`), 'add: one-click apply offered');
  const before = (await call(A, 'GET', '/api/songs')).j.length;
  await A.click('#inspB [data-a=apply]');
  check(await A.until(`return (await (await fetch('/api/songs/${made.id}')).json()).status==='uitzoeken'`), 'add: the song is in Uitzoeken');
  check((await call(A, 'GET', '/api/songs')).j.length === before, 'add: no second song made');
  await B.send('Page.bringToFront');
  check(await B.until(`return document.getElementById('sKiezen').hidden`), 'live: B sees the decision (the Kiezen card goes with Suggestie)');

  await A.go('/overleg/inbox');
  check(await A.until(`return [...document.querySelectorAll('#inboxChords [data-state=yes]:not([data-waiting])')].some(a=>a.textContent.includes('Vlinder'))`), 'the applied proposal moves to the recent decisions without a vote ring');

  // Niet meer (K38): a status from the song's chip, no vote; Overleg points to
  // Liedjes, where it is a filter; Terughalen brings it back.
  await A.send('Page.bringToFront');
  await A.go(`/liedjes/${song.id}`);
  await A.until(`return !document.getElementById('sState').hidden`);
  await A.click('#sState');
  await A.until(`return !!document.querySelector('.smenu [data-status=nietmeer]')`);
  await A.click('.smenu [data-status=nietmeer]');
  check(await A.until(`return !(await (await fetch('/api/songs')).json()).some(s=>s.id===${song.id})`), 'Niet meer: the song left the pickers');
  if (await A.ev('return !!sTalk.offsetWidth')) await A.click('#sTalk');
      else await songAction(A,'talk');
  check(await A.until(`return !document.querySelector('#inspB [data-new=drop]')&&!!document.querySelector('#inspB .tkarchnote [data-restore]')`), 'Niet meer: no drop vote; the song\'s Overleg offers Terughalen');
  await B.go('/overleg/onderwerpen');
  check(await B.until(`const a=document.querySelector('#bTalk .tkretired a');return !!a&&/Niet meer \\(1\\)/.test(a.textContent)&&!document.querySelector('#bTalk .tkarch')`), 'Niet meer: Overleg points to Liedjes, no archive of its own');
  await B.click('#bTalk .tkretired a');
  check(await B.until(`return document.querySelector('#sFilter [data-f=nietmeer]')?.classList.contains('on')&&!!document.querySelector('#sList [data-k="b${song.id}"]')`), 'Niet meer: a status filter in Liedjes with the song');
  await A.click('#inspB .tkarchnote [data-restore]');
  check(await A.until(`return (await (await fetch('/api/songs')).json()).some(s=>s.id===${song.id})`), 'Niet meer: Terughalen brings it back');
  // Read is read: the bell's "Alles gelezen" also clears the channel's dot, and
  // Overleg has its own "Alles gelezen" for messages without a notice.
  const alg = (await call(B, 'GET', '/api/convs')).j.find(c => c.title === 'Algemeen').id;
  await A.go('/overleg/onderwerpen');
  await call(B, 'POST', `/api/convs/${alg}/messages`, { text: '@Anna kijk je even?' });
  const chUnread = `const c=await (await fetch('/api/convs/counts')).json();return c.channels['${alg}']`;
  check(await A.until(`return (${'async()=>{' + chUnread + '}'})().then(n=>n>0)`), 'read: the mention makes Algemeen unread');
  await A.until(`return !!document.querySelector('#noticeBtn .nb')`);
  await A.click('#noticeBtn');
  await A.until(`return !!document.querySelector('#inspB [data-a=allread]')`);
  await A.click('#inspB [data-a=allread]');
  check(await A.until(`return (${'async()=>{' + chUnread + '}'})().then(n=>n===0)`), 'read: bell Alles gelezen also reads the channel');
  check(await A.until(`return !document.querySelector('#noticeBtn .nb')&&!document.querySelector('#vTalk .tch[href$="/overleg/${alg}"] .udot')`), 'read: bell count and the channel dot gone');
  await call(B, 'POST', `/api/convs/${alg}/messages`, { text: 'zonder vermelding' });
  check(await A.until(`return !!document.querySelector('#tAllRead')`), 'read: Overleg offers Alles gelezen when something is unread');
  check(await A.until(`return !!document.querySelector('#vTalk .tch[href$="/overleg/${alg}"] .udot')&&!document.querySelector('#tTopics .udot')`), 'read: an unread channel is its own dot, not Onderwerpen\'s');
  // The inbox (U56 #3): who wrote last (a face), the first line, when, and the
  // unread count; newest first.
  await A.go('/overleg/inbox');
  const ix = await A.until(`const r=document.querySelector('#talkIndex .jdrow.tkix');return r&&r.textContent.includes('Algemeen')&&{face:!!r.querySelector('.av'),n:r.querySelector('.tkixn')?.textContent,line:r.querySelector('.tkixl')?.textContent,time:r.querySelector('time')?.textContent,unread:r.classList.contains('unread')}`);
  check(ix && ix.face && ix.n === '1' && ix.line === 'Bas: zonder vermelding' && ix.time && ix.unread, 'inbox: face, unread count, first line and time on the newest row', ix);
  // U93: on a phone the inbox's + starts a conversation or a space.
  // Overleg always lands on the Inbox (U99c), at every width, unread conversations on top.
  for (const w of [1280, 390]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/overleg');
    const top = await A.until(`const rs=[...document.querySelectorAll('#talkIndex .jcard > a.tkix')],u=rs.map(x=>x.classList.contains('unread')),a=rs.findIndex(x=>x.getAttribute('href').endsWith('/overleg/${alg}'));return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/overleg/inbox'&&rs.length>1&&{first:u[0],prefix:u.indexOf(false)<0||u.lastIndexOf(true)<u.indexOf(false),alg:a>=0&&u[a]}`);
    check(await A.ev(`const root=document.querySelector('#talkIndex'), h=root.parentElement.querySelector(':scope>header h2');
      return h?.checkVisibility() && h.textContent.trim()==='Overleg' && document.title.startsWith('Overleg') &&
        root.querySelector('input[type=search]')?.getAttribute('aria-label')==='Zoeken in Overleg'`),
      `${w}: M54 the page title is the tab's name, Overleg, and so is the search name`);
    check(top && top.first && top.prefix && top.alg, `${w}: Overleg lands on the Inbox, unread rows (Algemeen) above the rest`, top);
  }
  await A.size(390, 844);
  await A.go('/overleg/inbox');
  await A.until(`return !!document.querySelector('#talkIndex .jdrow.tkix')`);
  check(await A.ev(`return !document.querySelector('#talkIndex .tkinlinks')?.checkVisibility()&&document.getElementById('tkInboxAdd').checkVisibility()&&document.getElementById('tkInboxAdd').getBoundingClientRect().height>=44`), '390: inbox: the plus button has a full touch target');
  await A.click('#tkInboxAdd');
  check(await A.until(`const m=document.querySelector('.pop.sheet[role=menu]');return !!m&&!/Contactverzoeken/.test(m.textContent)&&/Nieuwe ruimte/.test(m.textContent)`), '390: inbox: + offers a new space, requests now appear in the inbox itself');
  await A.ev(`document.querySelector('.pop.sheet [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await A.go('/overleg/inbox');
  await A.until(`return !!document.querySelector('#talkIndex .jdrow.tkix')`);
  await A.size(1280, 900);
  if (process.env.E2E_SHOTS) {
    for (const [w, h] of [[390, 844], [1440, 900]]) { await A.size(w, h); await sleep(300); await A.shot(`${process.env.E2E_SHOTS}/u60-inbox-${w}.png`) }
    await A.size(1280, 900);
  }
  await A.click('#tAllRead');
  check(await A.until(`return (${'async()=>{' + chUnread + '}'})().then(n=>n===0)&&!document.querySelector('#tAllRead')&&!document.querySelector('[data-nav=overleg]').classList.contains('tkunread')`), 'read: Overleg Alles gelezen clears every dot');
  // E70: the Inbox's + starts with the thing (phone: +; 1440: the first link); a date hangs the thread on it.
  await A.size(390, 844); await A.go('/overleg/inbox');
  await A.until(`return !!document.querySelector('#talkIndex .jdrow.tkix')&&document.getElementById('tkInboxAdd')?.checkVisibility()`);
  await A.click('#tkInboxAdd');
  check(await A.until(`const b=[...document.querySelectorAll('.pop.ctx [role=menuitem]')];return b.length>1&&/liedje, afspraak, set of opname/i.test(b[0].textContent)`), '390: inbox: + offers a song, date, set or take first');
  await A.ev(`document.querySelector('.pop.ctx [role=menuitem]').click()`);
  check(await A.until(`return !!document.querySelector('#inspB .tkabout [data-about="e${ev.id}"]')`), '390: inbox: + opens Waarover? with the rehearsal');
  await A.ev(`document.querySelector('#inspB .tkabout [data-about="e${ev.id}"]').click()`);
  await A.until(`return !!document.querySelector('#inspB .tknew [name=title]')`);
  await A.type('#inspB .tknew [name=title]', 'PA mee donderdag?');
  await A.ev(`document.querySelector('#inspB .tknew').requestSubmit()`);
  check(await A.until(`const r=await (await fetch('/api/convs?kind=topic&event=${ev.id}')).json();return r.some(t=>t.title==='PA mee donderdag?')`), 'start: the thread hangs on the rehearsal');
  await A.size(1440, 900); await A.go('/overleg/inbox');
  // S48: + is the one door at 1440 too; its first item starts at the thing.
  await A.until(`return !!document.getElementById('tkInboxAdd')?.checkVisibility()`);
  await A.click('#tkInboxAdd');
  check(await A.until(`const b=[...document.querySelectorAll('.pop.ctx [role=menuitem]')];return b.length>1&&/liedje, afspraak, set of opname/i.test(b[0].textContent)`), '1440: inbox: + starts at the thing');
  await A.ev(`document.querySelector('.pop.ctx [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  // Algemeen reads as optional: one quiet line in a band channel opens the same chooser.
  await A.go(`/overleg/${alg}`);
  check(await A.until(`return /Begin daar/.test(document.getElementById('tkThing')?.textContent||'')`), 'Algemeen: one line says talk at the song, date, set or take first');
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(250);
    check(await A.ev(`const b=document.querySelector('#tkThing [data-a=thing]');const r=b.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.height>=24&&(hit===b||b.contains(hit))&&document.documentElement.scrollWidth<=innerWidth+1`), `Algemeen: Waarover? in reach at ${w} ${dark ? 'dark' : 'light'}`);
    check(await A.ev(`const f=document.querySelector('#tConv .cvf textarea');if(!f)return true;const r=f.getBoundingClientRect();return r.bottom<=innerHeight+1&&r.height>0`), `Algemeen: the composer stays in reach at ${w} ${dark ? 'dark' : 'light'}`);
    if (SHOTS) { await sleep(150); await A.shot(`${SHOTS}/e70-algemeen-${w}-${dark ? 'dark' : 'light'}.png`) }
  }
  await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(1280, 900); await sleep(200);
  await A.click('#tkThing [data-a=thing]');
  check(await A.until(`return !!document.querySelector('#inspB .tkabout [data-about]')`), 'Algemeen: Waarover? opens the chooser');
  await A.go('/overleg/inbox');
  // K51: Stil on a channel, a Mededeling for the band that still reaches Bas,
  // the brake (one per day), and Bandgesprekken stil per band.
  await B.send('Page.bringToFront');
  await B.size(1280, 900);
  await B.go(`/overleg/${alg}`);
  await B.until(`return !!document.getElementById('tMute')`);
  check(await B.until(`return /Begin daar/.test(document.getElementById('tkThing')?.textContent||'')`), 'Algemeen: the line is per person: Bas sees it on his own first visit (S43)');
  const level = t => `document.getElementById('tMute').click();await new Promise(r=>setTimeout(r,200));const i=[...document.querySelectorAll('.pop [role=menuitem]')].find(e=>e.textContent.trim().startsWith(${JSON.stringify(t)}));if(!i)return false;i.click();return true`;
  check(await B.ev(level('Stil')), 'mute: the header button offers Meldingen, Stil and Ook vermeldingen stil');
  check(await B.until(`return document.getElementById('tMute')?.getAttribute('aria-pressed')==='true'&&!!document.querySelector('#vTalk .tch.muted[href$="/overleg/${alg}"] .tchm')`), 'mute: Stil in the channel header, the channel quiet in the side list');
  check((await call(B, 'GET', `/api/convs/${alg}`)).j.conv.muted === true, 'mute: stored for Bas');
  const mentions = async () => (await call(B, 'GET', '/api/notices')).j.filter(n => n.kind === 'mention' && !n.read).length;
  const m0 = await mentions();
  await B.go('/liedjes'); // not looking at Algemeen: what comes in stays unread
  await call(A, 'POST', `/api/convs/${alg}/messages`, { text: '@Bas ook stil?' });
  check(await B.until(`return (await (await fetch('/api/notices')).json()).filter(n=>n.kind==='mention'&&!n.read).length===${m0 + 1}`), 'mute: Stil still lets an @mention through');
  await B.go(`/overleg/${alg}`);
  await B.until(`return !!document.getElementById('tMute')`);
  check(await B.ev(level('Ook vermeldingen stil')), 'mute: Ook vermeldingen stil chosen in the same menu');
  check(await B.until(`return document.getElementById('tMute')?.dataset.level==='quiet'`) && (await call(B, 'GET', `/api/convs/${alg}`)).j.conv.quiet === true, 'mute: quiet stored for Bas');
  await B.go('/liedjes');
  const m1 = await mentions();
  await call(A, 'POST', `/api/convs/${alg}/messages`, { text: '@Bas en nu helemaal?' });
  await sleep(400);
  check(await mentions() === m1, 'mute: Ook vermeldingen stil stops the mention too');
  const u1 = (await call(B, 'GET', '/api/convs/counts')).j;
  await call(B, 'PUT', `/api/convs/${alg}/muted`, { muted: false });
  const u2 = (await call(B, 'GET', '/api/convs/counts')).j;
  check(u1.channels[alg] > 0 && u2.unread === u1.unread + 1, 'mute: the muted channel keeps its count but is out of the rail dot', { u1, u2 });
  await call(B, 'PUT', `/api/convs/${alg}/muted`, { muted: true, quiet: true });
  // Anna, one-handed on a phone: Mededeling, type, send.
  await A.send('Page.bringToFront');
  await A.size(390, 844);
  await A.go(`/overleg/${alg}`);
  await A.until(`return !!document.querySelector('.cvf [data-a=announce]')`);
  check(!await A.ev(`return !!document.getElementById('tkThing')`), 'Algemeen: the line shows once per person; seen, it does not stand there again (S43)');
  check(await A.ev(`const r=await (await fetch('/api/me/settings')).json().catch(()=>({}));return JSON.stringify(r).includes('"talkThingSeen":true')`), 'Algemeen: seen is kept with the account, not only this device (S43)');
  if (SHOTS) { for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) { await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(300); await A.shot(`${SHOTS}/s43-algemeen-seen-${w}-${dark ? 'dark' : 'light'}.png`) } await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(390, 844); await sleep(200) }
  check(await A.ev(`const b=document.querySelector('.cvf [data-a=announce]');const r=b.getBoundingClientRect();return r.height>=34&&r.right<=390&&b.textContent.includes('Mededeling')`), '390: the Mededeling button sits in the composer toolbar');
  await A.click('.cvf [data-a=announce]');
  check(await A.until(`return !!document.querySelector('.cvf.ann .cvannl')&&document.querySelector('.cvf .cvannl').textContent.includes('ook wie het stil heeft gezet')&&document.querySelector('.cvf .cvsend').getAttribute('aria-label')==='Mededeling versturen'&&document.documentElement.scrollWidth<=390`), '390: announce mode says who gets it, also who muted');
  await A.type('.cvf textarea', 'Repetitie gaat niet door, zaal lek');
  await A.click('.cvf .cvsend');
  check(await A.until(`const l=[...document.querySelectorAll('.cvl .cvm.ann')].pop();return !!l&&l.querySelector('.cvann')?.textContent.includes('Mededeling')&&l.textContent.includes('zaal lek')&&!document.querySelector('.cvf.ann')`), 'announce: the message stands out as a Mededeling, the composer back to normal');
  check(await A.until(`const b=document.querySelector('.cvf [data-a=announce]');return b?.getAttribute('aria-disabled')==='true'&&/^(Vanaf|Morgen) \\d\\d:\\d\\d$/.test(b.textContent.trim())`), 'brake: the button says when the next Mededeling can go', await A.ev(`return document.querySelector('.cvf [data-a=announce]')?.outerHTML`));
  check((await call(A, 'POST', `/api/convs/${alg}/messages`, { text: 'nog een', announce: true })).status === 429, 'brake: a second one today is refused');
  // Bas muted Algemeen and still gets it: the bell says who and where, push says the same without the text.
  await B.send('Page.bringToFront');
  const ann = await B.until(`const n=(await (await fetch('/api/notices')).json()).find(n=>n.kind==='mededeling'&&!n.read);return n&&n`);
  check(ann && ann.by === 'Anna' && ann.alert?.kind === 'mededeling' && ann.alert.body === 'Mededeling van Anna in Algemeen' && !/lek/.test(ann.alert.title + ann.alert.body), 'announce: Bas is told although Algemeen is muted; the alert never carries the text', ann);
  await B.until(`return !!document.querySelector('#noticeBtn .nb')`);
  await B.click('#noticeBtn');
  check(await B.until(`return [...document.querySelectorAll('#inspB .ntl li')].some(l=>l.textContent.includes('Mededeling van Anna in Algemeen')&&l.textContent.includes('zaal lek'))`), 'bell: the Mededeling with its text, in the app');
  await B.ev(`[...document.querySelectorAll('#inspB .ntl [data-n]')].find(b=>b.textContent.includes('Mededeling'))?.click()`);
  check(await B.until(`return location.pathname.endsWith('/overleg/${alg}')&&!!document.querySelector('.cvm.ann')`), 'bell: the notice opens the channel at the Mededeling');
  // Bandgesprekken stil, per band, in Ik → Instellingen → Meldingen; then all back on.
  await call(B, 'PUT', `/api/convs/${alg}/muted`, { muted: false });
  await B.go('/ik/instellingen#meldingen');
  await B.until(`return !!document.querySelector('[data-unfold="talkmute"]')`);
  await B.click('[data-unfold="talkmute"]');
  await B.until(`return !!document.querySelector('#ikTalkMute input[data-talkmute]:not([disabled])')`);
  await B.click('#ikTalkMute input[data-talkmute]');
  check(await B.until(`return (await (await fetch('/api/talk/muted')).json()).muted===true&&!document.querySelector('#ikTalkMute input[data-talkquiet]').disabled`), 'band: Bandgesprekken stil stored for the band; Ook vermeldingen stil can now be ticked');
  const m2 = await mentions();
  await call(A, 'POST', `/api/convs/${alg}/messages`, { text: '@Bas en nu?' });
  check(await B.until(`return (await (await fetch('/api/notices')).json()).filter(n=>n.kind==='mention'&&!n.read).length===${m2 + 1}`), 'band: a band on Stil still lets an @mention through');
  await B.click('#ikTalkMute input[data-talkquiet]');
  check(await B.until(`const j=await (await fetch('/api/talk/muted')).json();return j.muted&&j.quiet`), 'band: Ook vermeldingen stil stored');
  const m3 = await mentions();
  await call(A, 'POST', `/api/convs/${alg}/messages`, { text: '@Bas helemaal stil?' });
  await sleep(400);
  check(await mentions() === m3, 'band: no mention notice while the band is helemaal stil');
  await call(B, 'PUT', '/api/talk/muted', { muted: false });
  await A.size(1280, 900);
  if (process.env.SHOTS) { await A.shot(process.env.SHOTS + '/song.png'); await B.ev(`document.getElementById('bTalk').scrollIntoView()`); await B.click('#bTalk .tkrow'); await B.until(`return !!document.querySelector('#inspB .tkh')`); await B.shot(process.env.SHOTS + '/band.png') }
  const roles=(await call(B,'GET','/api/songroles/'+made.id)).j;
  const vote=await call(B,'POST','/api/threads/part',{target:{song:made.id},deadline:Date.now()+5*86400000,edit:{base:roles.base,key:'',part:{label:'Sologitaar',instrument:'gitaar',cue:'Na het intro',state:'open',players:[]}}});
  check(!!vote.j?.id,'a real five-day decision',vote.status);
  await A.go('/overleg/inbox');
  const pending=`#inboxChords [data-chord="${vote.j?.id}"]`;
  for(const w of [390,1440]){
    await A.size(w,w===390?844:900);
    check(await A.until(`return document.querySelector('${pending}')?.hasAttribute('data-waiting')`),'proposal awaits a vote');
    const sign=await A.ev(`const a=document.querySelector('${pending}'),s=a?.querySelector('svg');
      if(!s)return null;
      const lines=[...s.querySelectorAll('line')].filter(l=>l.getAttribute('x1')!==l.getAttribute('x2')).map(l=>+l.getAttribute('y1'));
      const heads=[...s.querySelectorAll('ellipse')].map(e=>+e.getAttribute('cy'));
      const stem=s.querySelector('line[y1="42"][y2="2"]'),ring=s.querySelector('circle[r="17"]');
      return {text:a.innerText,lines,heads,stem:!!stem,ring:ring?.getAttribute('cy'),width:s.getBoundingClientRect().width}`);
    check(/nog 5 d\b/i.test(sign?.text),'five days left at '+w,sign);
    check(sign?.lines.join()==='14,21,28,35,42'&&sign.heads.join()==='42,31.5,28'&&sign.stem&&sign.ring==='35'&&sign.width===48,'sus4 root and fifth on lines, fourth in the space, ring below the fermata at '+w,sign);
    // One bit per pixel of the 48 × 52 suspended chord in the approved design.
    // Compare the silhouette independently of theme colours and antialiasing.
    const delta=await A.ev(`const s=document.querySelector('${pending} svg');
      if(!s)return null;
      const xml=new XMLSerializer().serializeToString(s).replace(/var[(][^)]+[)]/g,'black');
      const img=new Image();img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml);
      await img.decode();
      const ctx=document.createElement('canvas').getContext('2d');
      const mask=atob('AADgDwAAAABwHAAAAAAIMAAAAAAMcAAAAACEcQAAAACGcwAAAACCcQAAAAAAMAAAAAAAMAAAAAAAMAAAAAAAMAAAAAAAMAAAAAAAMAAAAAAAMAAAAAAAMAAAAAAAMAAAAAAAMAAAAAAAMAAAAAD/NwAAAOADPgAAAHAAcAAAABwA8AEAAA4AsAMAAAfAPwMAAAPwPwYAgAHwPwwAwMD7PwwAwPD/PxgAYPj/PxgAYPj/PzAAYPz/PzAAYPz/NzAAIPwfMDAAIPwPMDAAcPgHMDAAIOAAMDAAIACANzAAYADgPzAAYADwPzAAYAD4PxAAwAD8PxgAwAD8PxgAgAH4HwwAgAH4Dw4AAAPwBwYAAAYAAAMAAAwAwAEAADgA4AAAAOAAPAAAAMD/DwAAAAD8AQAAAAAAAAAA');
      // The reference staff fills a 366px phone card with two 10px
      // insets and a hairline border. Compare at that same scale.
      const scale=344/366;
      let best=48*52;
      for(const dx of [-.5,0,.5])for(const dy of [-.5,0,.5]){
        ctx.clearRect(0,0,48,52);
        ctx.drawImage(img,24.5-24*scale+dx,14.5-14*scale+dy,48*scale,52*scale);
        const data=ctx.getImageData(0,0,48,52).data;
        let changed=0;
        for(let i=0;i<48*52;i++){
          if((data[i*4+3]>122)!==!!(mask.charCodeAt(i>>3)&(1<<(i%8))))changed++;
        }
        best=Math.min(best,changed);
      }
      return best`);
    check(delta!==null && delta<130,'suspended chord matches the reference crop at '+w,delta);
    if(process.env.E2E_SHOTS&&sign){await A.ev(`document.querySelector('#inboxChords').scrollIntoView()`);await A.shot(`${process.env.E2E_SHOTS}/overleg-vote-${w}.png`)}
  }
  await A.click('#inboxChords [data-show-votes]');
  check(await A.until(`return document.querySelector('#bTalk [data-filter=voorstellen].on')?.textContent.includes('Stemmen') && document.querySelector('#bTalk').innerText.includes('Sologitaar')`),'heading opens the votes including the pending part');
  // J08: a photo, a voice message and a file in the band's own conversations.
  await attachmentsJourney({ A, B, call, alg, song });
} catch (e) { finish(e) }
finish();
