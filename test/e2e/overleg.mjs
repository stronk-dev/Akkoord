// Browser test of Overleg with two members: a rehearsal agenda that follows
// live (now playing, checks, notes), a note promoted into the song text as a
// new revision, carrying open items to the next rehearsal, a song thread with
// an unread dot, and a poll that closes at quorum and moves the song's status.
// usage: node test/e2e/overleg.mjs <baseURL> <invite1> <invite2>   (see run.sh)
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const page = () => newPage(BASE);
const SONG = 'Title: Overlegnummer\nKey: C\n\n[Couplet]\nC       G\nla la la la\n\n[Refrein]\nF       C\nla la la\n';
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const day = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };

try {
  const A = await page(), B = await page();
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j;
  const ev = (await call(A, 'POST', '/api/planner/events', { day: day(3), part: 'avond', kind: 'repetitie', start: '19:30' })).j;
  check(song?.id && ev?.id, 'setup: song and rehearsal', { song, ev });

  // Planner day inspector: the rehearsal card carries its agenda.
  await A.go(`/planner/${day(3).slice(0, 7)}`);
  await A.click(`.pday[data-day="${day(3)}"] .dn`);
  check(await A.until(`return !!document.querySelector('#inspB [data-agenda="${ev.id}"] a[href="/repetitie/${ev.id}"]')`), 'planner: rehearsal shows its agenda slot');
  check(await A.until(`return document.querySelector('#inspB [data-agenda]').textContent.includes('Nog geen agenda')`), 'planner: empty agenda says so');
  await A.click(`#inspB [data-agenda] a`);
  check(await A.until(`return location.pathname==='/repetitie/${ev.id}'&&document.getElementById('vReh').classList.contains('active')&&!!document.querySelector('#vReh .ritems')`), 'repetitie: full view opens from the planner');
  check(await A.ev(`return document.querySelector('[data-nav=planner]').classList.contains('on')`), 'repetitie: rail keeps Planner lit');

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
  for (const x of extra) { await A.until(`return !!document.querySelector('.ritem[data-id="${x}"] [data-a=del]')`); await A.ev(`const b=document.querySelector('.ritem[data-id="${x}"] [data-a=del]');b.click();b.click()`) } // two-click confirm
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
  await B.type(`.rnote[data-id="${i1}"] input`, 'samen stoppen op 4');
  await B.ev(`document.querySelector('.rnote[data-id="${i1}"]').requestSubmit()`);
  check(await B.until(`return document.querySelector('.ritem[data-id="${i1}"] .rnotes')?.textContent.includes('samen stoppen op 4')`), 'B: note added');
  await A.send('Page.bringToFront');
  check(await A.until(`return document.querySelector('.ritem[data-id="${i1}"] .rnotes')?.textContent.includes('samen stoppen op 4')`), 'live: the note reaches A');
  const revs0 = (await call(A, 'GET', `/api/songs/${song.id}/revisions`)).j.length;
  await A.click(`.ritem[data-id="${i1}"] [data-a=promote]`);
  await A.until(`return [...document.querySelectorAll('.rprom option')].some(o=>o.textContent==='Refrein')`);
  await A.ev(`const s=document.querySelector('.rprom select');s.value='Refrein';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await A.click(`.rprom [data-a=doprom]`);
  const body = await A.until(`const d=await (await fetch('/api/songs/${song.id}')).json();return d.body.includes('> samen')&&d.body`);
  check(body && body.includes('[Refrein]\n> samen stoppen op 4\nF'), 'promote: "> note" under [Refrein] in the song text', body);
  const revs1 = (await call(A, 'GET', `/api/songs/${song.id}/revisions`)).j;
  check(revs1.length === revs0 + 1 && revs1[0].author === 'Anna', 'promote: one new revision by Anna', revs1);
  check(await A.until(`return document.querySelector('.ritem[data-id="${i1}"] .rin')?.textContent.includes('in het liedje')`), 'promote: note marked as in the song');

  // After the rehearsal: carry the open topic to the next one.
  const ev2 = (await call(A, 'POST', '/api/planner/events', { day: day(10), part: 'avond', kind: 'repetitie' })).j;
  await A.go(`/repetitie/${ev.id}`);
  await A.ev(`document.getElementById('rSum').open=true`);
  check(await A.until(`return !!document.querySelector('[data-a=carry]')`), 'summary: offers the next rehearsal');
  check(await A.ev(`return document.getElementById('rSum').textContent.includes('1 van 2 gedaan')`), 'summary: what was done', await A.text('#rSum'));
  await A.click('[data-a=carry]');
  const nx = await A.until(`const a=await (await fetch('/api/agenda/${ev2.id}')).json();return a.items.length===1&&a`);
  check(nx && nx.items[0].topic === 'Setlijst zaterdag' && nx.items[0].from === ev.id, 'carry: open item on the next agenda', nx);
  check(await A.until(`const a=await (await fetch('/api/agenda/${ev.id}')).json();return a.items[1].moved===${ev2.id}`), 'carry: marked as moved here');

  // Thread: B writes, A gets an unread dot in the songs list, reading clears it.
  await A.go(`/liedjes/${song.id}`);
  await call(B, 'POST', '/api/comments', { song: song.id, section: 'Couplet', text: 'Couplet iets langzamer?' });
  check(await A.until(`return !!document.querySelector('#sList [data-k="b${song.id}"] .udot')`), 'thread: unread dot in the songs list');
  check(await A.until(`return !document.getElementById('sTalk').hidden&&document.getElementById('sTalk').classList.contains('unread')`), 'thread: Overleg button marked');
  await A.click('#sTalk');
  check(await A.until(`return document.querySelector('#inspB .tkc')?.textContent.includes('Couplet iets langzamer?')`), 'thread: comment shown in the song panel');
  check(await A.ev(`return document.querySelector('#inspB .tkc').textContent.includes('repetitie')`), 'thread: the rehearsal note is in the thread too');
  check(await A.until(`return !document.querySelector('#sList [data-k="b${song.id}"] .udot')`), 'thread: reading clears the dot');
  check(await A.ev(`const li=[...document.querySelectorAll('#inspB .tkc li[data-c]')].find(l=>l.textContent.includes('langzamer'));return !!li&&!li.querySelector('[data-a=cedit],[data-a=cdel]')`), 'thread: no edit/delete on someone else\'s comment');

  // Poll: "naar Suggestie?" with majority (2 of 2); A votes, B closes it from the Band page.
  await A.click('#inspB [data-a=newpoll]');
  check(await A.until(`return document.querySelector('.tkform [name=q]')?.value==='Dit nummer naar Suggestie?'`), 'poll: status preset filled in');
  await A.ev(`document.querySelector('.tkform').requestSubmit()`);
  check(await A.until(`return !!document.querySelector('#inspB .tkp:not(.closed) [data-vote="0"]')`), 'poll: open in the panel');
  await A.click('#inspB .tkp [data-vote="0"]');
  check(await A.until(`return document.querySelector('#inspB .tkp:not(.closed)')?.textContent.includes('1 van 2 gestemd')`), 'poll: 1 of 2, still open');
  await B.go('/band');
  check(await B.until(`return !!document.querySelector('#bTalk .tkp [data-vote="0"]')`), 'band page: open poll listed');
  await B.click('#bTalk .tkp [data-vote="0"]');
  const st = await B.until(`const d=await (await fetch('/api/songs/${song.id}')).json();return d.status==='suggestie'&&d.status`);
  check(st === 'suggestie', 'poll: quorum closed it and the status moved to Suggestie');
  const polls = (await call(B, 'GET', `/api/polls?song=${song.id}`)).j;
  check(polls[0].closed_by === 'quorum' && polls[0].result === 0 && polls[0].applied_at > 0, 'poll: closed by quorum, applied once', polls);
  await A.send('Page.bringToFront');
  check(await A.until(`return document.querySelector('#inspB .tkp.closed')?.textContent.includes('Besluit')`), 'live: A sees the decision');
  if (process.env.SHOTS) { await A.shot(process.env.SHOTS + '/song.png'); await A.go(`/repetitie/${ev.id}`); await A.shot(process.env.SHOTS + '/reh.png'); await B.shot(process.env.SHOTS + '/band.png') }
} catch (e) { finish(e) }
finish();
