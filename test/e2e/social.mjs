// Browser test of the social side, with two members of one band (Anna, Bas)
// and a member of another band (Xena): channels with mentions, notices,
// reactions, quote replies, edit/delete and live cards; a new channel; the
// opt-in band directory and a connection request; a space by invite link,
// where a shared song arrives as scat only and nothing else crosses; blocking.
// usage: node test/e2e/social.mjs <baseURL> <inviteA> <inviteA2> <inviteX>   (see run.sh)
import { page as newPage, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2, INV3] = process.argv.slice(2);
const page = () => newPage(BASE);
const SONG = 'Title: Buurtlied\nKey: G\n\n[Couplet]\nG        D\nzilveren maan boven de haven\n\n[Refrein]\nC        G\nwij zingen zacht\n';
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const day = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
const msgs = sel => `[...document.querySelectorAll('${sel} .cvl li[data-c]')]`;

try {
  const A = await page(), B = await page(), X = await page();
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas'); await X.join(INV3, 'Xena');

  // Channels: Overleg has its own rail item; Algemeen opens by default.
  await B.go('/liedjes');
  await A.go('/overleg');
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'').startsWith('/overleg/')&&document.querySelector('#vTalk .tkh')?.textContent==='Algemeen'`), 'overleg: opens on Algemeen', await A.ev(`return [location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''), innerWidth, matchMedia('(min-width:761px)').matches, document.querySelector('#vTalk .tkside')?.textContent.slice(0,80)]`));
  check(await A.ev(`const t=[...document.querySelectorAll('#vTalk .tkside .tch')].map(a=>a.textContent);return ['Algemeen','Kroeg','Aanhang'].every(n=>t.some(x=>x.includes(n)))`), 'channels: Algemeen, Kroeg and Aanhang');
  const alg = +(await A.ev(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'').split('/')[2]`));
  // A hidden Overleg takes no room above the views after it (Grepen sat 850px down).
  await A.go('/grepen');
  check(await A.until(`const v=document.getElementById('vTalk');return v&&v.offsetHeight===0&&document.querySelector('#vGrepen, .view.active')?.getBoundingClientRect().top<200`), 'hidden Overleg takes no space above Grepen', await A.ev(`return [document.getElementById('vTalk')?.offsetHeight, document.querySelector('.view.active')?.id, document.querySelector('.view.active')?.getBoundingClientRect().top]`));
  await A.go('/overleg/' + alg);
  await A.until(`return document.querySelector('#vTalk .tkh')?.textContent==='Algemeen'`);

  // A mention through the autocomplete, with a link.
  await A.until(`return !!document.querySelector('#tConv .cvf textarea')`);
  await A.type('#tConv .cvf textarea', 'Hoi @Ba');
  check(await A.until(`return document.querySelector('#tConv .cvac:not([hidden]) [data-mention]')?.textContent.includes('Bas')`), 'mention: autocomplete offers Bas');
  await A.ev(`document.querySelector('#tConv .cvf textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
  check(await A.ev(`return document.querySelector('#tConv .cvf textarea').value`) === 'Hoi @Bas ', 'mention: Enter picks the name');
  await A.type('#tConv .cvf textarea', 'Hoi @Bas kom je zaterdag? https://example.com/plan <b>x</b>');
  await A.ev(`document.querySelector('#tConv .cvf').requestSubmit()`);
  check(await A.until(`const li=${msgs('#tConv')}.pop();return li&&li.querySelector('.cvat')?.textContent==='@Bas'&&li.querySelector('a[href="https://example.com/plan"]')&&!li.querySelector('b.x,.tkbody b')&&li.textContent.includes('<b>x</b>')`), 'message: mention marked, link made, HTML shown as text');

  // B: a notice, the dot on the rail, and the message marked as mentioning him.
  await B.send('Page.bringToFront');
  check(await B.until(`return document.querySelector('#noticeBtn .nb')?.textContent==='1'`), 'notice: B sees one new notice');
  await B.click('#noticeBtn');
  check(await B.until(`return document.querySelector('#inspB .ntl button.unread')?.textContent.includes('Anna noemde je')`), 'notice: "Anna noemde je in Algemeen"');
  await B.click('#inspB .ntl button');
  check(await B.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/overleg/${alg}'&&${msgs('#tConv')}.some(l=>l.classList.contains('at'))`), 'notice: opens the channel, the message is marked');
  check(await B.until(`return !document.querySelector('#noticeBtn .nb')`), 'notice: read after opening');

  // Reactions and a quote reply, live at A.
  await B.click('#tConv .cvl li[data-c] [data-a=reactpick]');
  await B.until(`return !!document.querySelector('#tConv .cvrp [data-react=duim]')`);
  await B.click('#tConv .cvrp [data-react=duim]');
  await A.send('Page.bringToFront');
  check(await A.until(`const r=document.querySelector('#tConv .cvl li[data-c] .cvr[data-react=duim]');return r&&r.textContent.trim()==='1'&&r.querySelector('svg')`), 'reaction: A sees the thumb (a line icon) live');
  await B.send('Page.bringToFront');
  await B.click('#tConv .cvl li[data-c] [data-a=reply]');
  check(await B.until(`return document.querySelector('#tConv .cvctx:not([hidden])')?.textContent.includes('Anna')`), 'reply: composer shows whom you answer');
  await B.type('#tConv .cvf textarea', 'Ja, ik ben er');
  await B.ev(`document.querySelector('#tConv .cvf').requestSubmit()`);
  await A.send('Page.bringToFront');
  check(await A.until(`const l=${msgs('#tConv')}.pop();return l&&l.querySelector('.cvq')?.textContent.includes('Anna')&&l.textContent.includes('Ja, ik ben er')`), 'reply: A sees the reply with its quote live');
  check(await A.ev(`const l=${msgs('#tConv')}.pop();return !l.querySelector('[data-a=cedit]')`), 'reply: no edit on someone else\'s message');

  // Edit and delete your own; a deleted message with a reply stays as a stub.
  await A.click('#tConv .cvl li[data-c] [data-a=cedit]');
  await A.until(`return !!document.querySelector('#tConv .tkedit textarea')`);
  await A.type('#tConv .tkedit textarea', 'Hoi @Bas kom je zondag?');
  await A.ev(`document.querySelector('#tConv .tkedit').requestSubmit()`);
  check(await A.until(`const l=${msgs('#tConv')}[0];return l.textContent.includes('zondag')&&l.textContent.includes('bewerkt')`), 'edit: own message changed, marked bewerkt');
  await A.click('#tConv .cvl li[data-c] [data-a=cdel]');
  await A.click('#tConv .cvl li[data-c] [data-a=cdel]');
  await B.send('Page.bringToFront');
  check(await B.until(`const l=${msgs('#tConv')}[0];return l.classList.contains('del')&&!l.textContent.includes('zondag')`), 'delete: B sees a stub, the text is gone');

  // Cards: a song via the picker, an event with RSVP; they follow the data.
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j;
  const ev = (await call(A, 'POST', '/api/planner/events', { day: day(5), part: 'avond', kind: 'optreden', start: '20:30', place: 'Het Dorpshuis', note: 'Gage 200, niet doorvertellen' })).j;
  await A.send('Page.bringToFront');
  await A.click('#tConv [data-a=cardpick]');
  await A.until(`return !!document.querySelector('#tConv .cvpick [data-card^="song:${song.id}:"]')`);
  await A.click(`#tConv .cvpick [data-card^="song:${song.id}:"]`);
  await A.type('#tConv .cvf textarea', 'Nieuw nummer!');
  await A.ev(`document.querySelector('#tConv .cvf').requestSubmit()`);
  await call(A, 'POST', `/api/convs/${alg}/messages`, { text: 'Wie kan?', card: { kind: 'event', id: ev.id } });
  await B.send('Page.bringToFront');
  check(await B.until(`const c=document.querySelector('#tConv .cvcard.k-song');return c&&c.textContent.includes('Buurtlied')&&c.querySelector('a[href="/liedjes/${song.id}"]')`), 'card: the song as a card with a link');
  check(await B.until(`const c=document.querySelector('#tConv .cvcard.k-event');return c&&c.textContent.includes('Het Dorpshuis')&&c.querySelector('[data-rsvp=kan]')`), 'card: event with RSVP buttons');
  await B.click('#tConv .cvcard.k-event [data-rsvp=kan]');
  check(await B.until(`const r=await (await fetch('/api/planner?from=${day(5)}&to=${day(5)}')).json();return JSON.stringify(r).includes('"kan"')`), 'card: RSVP goes to the planner');
  await call(A, 'PUT', `/api/songs/${song.id}`, { body: SONG.replace('Buurtlied', 'Havenlied'), base: (await call(A, 'GET', `/api/songs/${song.id}`)).j.rev });
  await B.go(`/overleg/${alg}`);
  check(await B.until(`return document.querySelector('#tConv .cvcard.k-song')?.textContent.includes('Havenlied')`), 'card: renders from current data (renamed song)');

  // A new channel, only for full members.
  await A.go('/overleg/nieuw');
  await A.until(`return !!document.querySelector('#tNew [name=title]')`);
  await A.type('#tNew [name=title]', 'Gear');
  await A.ev(`document.querySelector('#tNew [name=aud][value=internal]').checked=true;document.querySelector('#tNew').requestSubmit()`);
  check(await A.until(`return document.querySelector('#vTalk .tkh')?.textContent==='Gear'&&document.querySelector('#vTalk .tkmain header').textContent.includes('Alleen leden')`), 'channel: made, audience shown');

  // Directory: off by default; Xena's band opts in; Anna asks; Xena accepts.
  await A.go('/overleg/banden');
  check(await A.until(`return document.querySelector('#tDir')?.textContent.includes('Nog geen andere bands')`), 'directory: nobody listed by default');
  await X.go('/overleg/banden');
  await X.until(`return !!document.querySelector('#tProfile [name=listed]')`);
  await X.ev(`document.querySelector('#tProfile [name=listed]').checked=true`);
  await X.type('#tProfile [name=city]', 'Zwolle');
  await X.type('#tProfile [name=style]', 'Folk');
  await X.ev(`document.querySelector('#tProfile').requestSubmit()`);
  check(await X.until(`return (await (await fetch('/api/directory/profile')).json()).listed`), 'directory: Xena lists her band');
  await A.go('/overleg/banden');
  check(await A.until(`return document.querySelector('#tDir [data-a=connect]')&&document.querySelector('#tDir').textContent.includes('Zwolle')`), 'directory: Anna sees the band');
  await A.click('#tDir [data-a=connect]');
  await A.until(`return !!document.querySelector('.tkask input')`);
  await A.type('.tkask input', 'Samen een avond?');
  await A.ev(`document.querySelector('.tkask').requestSubmit()`);
  check(await A.until(`return document.querySelector('#tDir')?.textContent.includes('Gevraagd')`), 'connect: request sent');
  await X.go('/overleg/banden');
  check(await X.until(`return document.querySelector('#noticeBtn .nb')`), 'connect: Xena gets a notice', await X.ev(`return fetch('/api/notices').then(r=>r.json())`));
  await X.until(`return !!document.querySelector('#tConns [data-accept="1"]')`);
  await X.click('#tConns [data-accept="1"]');
  check(await X.until(`return /^\\/overleg\\/ruimte\\/\\d+$/.test(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''))&&document.querySelectorAll('#vTalk .tkcards li').length>=2`), 'connect: accepted, a shared space');

  // A space by invite link: Anna makes it, Xena accepts on behalf of her band.
  await A.go('/overleg/banden');
  await A.click('#vTalk [data-a=newspace]');
  await A.until(`return !!document.querySelector('.tkask input')`);
  await A.type('.tkask input', 'Samen spelen');
  await A.ev(`document.querySelector('.tkask').requestSubmit()`);
  await A.until(`return /^\\/overleg\\/ruimte\\/\\d+$/.test(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''))&&!!document.querySelector('[data-a=invite]')`);
  const sp = +(await A.ev(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'').split('/').pop()`));
  await A.click('[data-a=invite]');
  const url = await A.until(`return document.getElementById('tInvUrl')?.value`);
  check(/\/ruimte\/[\w-]+$/.test(url || ''), 'invite: a link', url);
  await X.go(new URL(url).pathname);
  check(await X.until(`return !document.getElementById('inbox').hidden&&document.getElementById('inbT').textContent.includes('Samen spelen')`), 'invite: Xena sees the invitation');
  await X.click('#inbA .pri');
  check(await X.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/overleg/ruimte/${sp}'&&document.querySelector('#vTalk .tkcards')?.textContent.includes('geaccepteerd door Xena')`), 'invite: accepted, who accepted is recorded');

  // Sharing into the space: the song arrives as scat, the event without notes.
  const chans = (await call(A, 'GET', `/api/convs?space=${sp}`)).j;
  const sc = chans[0].id;
  await call(A, 'POST', `/api/convs/${sc}/messages`, { text: 'Ons nieuwe nummer', card: { kind: 'song', id: song.id } });
  await call(A, 'POST', `/api/convs/${sc}/messages`, { text: 'Kom kijken', card: { kind: 'event', id: ev.id } });
  await X.go(`/overleg/${sc}`);
  check(await X.until(`const c=document.querySelector('#tConv .cvcard.k-song');return c&&c.textContent.includes('Havenlied')&&!c.querySelector('a[href^="/liedjes"]')&&c.querySelector('[data-a=cardview]')`), 'space: song card without a link into the band');
  check(await X.ev(`const c=document.querySelector('#tConv .cvcard.k-event');return c&&c.textContent.includes('Het Dorpshuis')&&!c.querySelector('[data-rsvp]')`), 'space: event card without RSVP for the other band');
  const bandA = (await call(A, 'GET', '/api/me')).j.workspace.name;
  check(await X.ev(`return document.querySelector('#tConv .cvl li[data-c] .cvband')?.textContent`) === bandA, 'space: messages show the author\'s band', await X.ev(`return document.querySelector('#tConv .cvl li[data-c] .cvband')?.textContent`));
  const html = await X.ev(`return document.getElementById('vTalk').innerHTML+JSON.stringify(await (await fetch('/api/convs/${sc}')).json())`);
  check(!/zilveren|haven |zingen|Gage/i.test(html), 'space: no lyrics or band notes anywhere in the page or API');
  await X.click('#tConv .cvcard.k-song [data-a=cardview]');
  check(await X.until(`const v=document.getElementById('scatView');return v&&v.textContent.includes('Havenlied')&&!/zilveren|haven |zingen/i.test(v.textContent)`), 'space: the song opens as scat, read-only');
  await X.ev(`document.getElementById('scatView')?.remove()`);
  check((await call(X, 'GET', `/api/songs/${song.id}`)).status === 404, 'privacy: the band song itself stays closed');
  check((await call(X, 'GET', `/api/convs/${alg}`)).status === 404, 'privacy: the band channel stays closed');

  // A mention across bands; then Xena's band blocks Anna's: the spaces go.
  await X.type('#tConv .cvf textarea', '@Anna leuk, we komen!');
  await X.ev(`document.querySelector('#tConv .cvf').requestSubmit()`);
  await A.send('Page.bringToFront');
  check(await A.until(`const n=await (await fetch('/api/notices')).json();return n.some(x=>x.kind==='mention'&&x.band)`), 'space: Anna is notified of the cross-band mention');
  await X.go(`/overleg/ruimte/${sp}`);
  check(await X.until(`return !!document.querySelector('[data-a=block]')`), 'reload: a space page opens directly');
  await X.click('[data-a=block]'); await X.click('[data-a=block]');
  check(await X.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/overleg/banden'&&(await (await fetch('/api/spaces')).json()).length===0`), 'block: Xena\'s band left every shared space');
  check(await X.until(`return (await fetch('/api/convs/${sc}')).status===404`), 'block: Xena cannot read the space any more');
  check(await A.until(`const s=await (await fetch('/api/spaces/${sp}')).json();return s.space.bands.length===1`), 'block: Anna\'s band is alone in the space');
  check((await call(X, 'POST', '/api/connections', { band: (await call(A, 'GET', '/api/me')).j.workspace.id })).status === 404, 'block: a blocked band cannot ask again');
} catch (e) { finish(e) }
finish();
