// Browser test of the social side, with two members of one band (Anna, Bas)
// and a member of another band (Xena): channels with mentions, notices,
// reactions, quote replies, edit/delete and live cards; a new channel; the
// opt-in band directory and a connection request; a space by invite link,
// where a shared song arrives as scat only and nothing else crosses; blocking.
// usage: node test/e2e/social.mjs <baseURL> <inviteA> <inviteA2> <inviteX>   (see run.sh)
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const W40_SHOTS = process.env.E2E_SHOTS;
// W40 visual review: a screen at 1440 and 390, light and dark, then back to the page's size.
async function w40shots(P, name, ready) {
  if (!W40_SHOTS) return;
  for (const dark of [false, true]) {
    await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await P.size(w, h); await sleep(350);
      if (ready) await P.ev(ready);
      await P.shot(`${W40_SHOTS}/w40-${name}-${w}-${dark ? 'dark' : 'light'}.png`);
    }
  }
  await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await P.size(1280, 860); await sleep(200);
}
const [BASE, INV1, INV2, INV3] = process.argv.slice(2);
const page = () => newPage(BASE);
const SONG = 'Title: Buurtlied\nKey: G\n\n[Couplet]\nG        D\nzilveren maan boven de haven\n\n[Refrein]\nC        G\nwij zingen zacht\n';
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const day = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
const msgs = sel => `[...document.querySelectorAll('${sel} .cvl li[data-c]')]`;

try {
  const A = await page(), B = await page(), X = await page();
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas'); await X.join(INV3, 'Xena');

  // Channels: Overleg has its own rail item and always lands on the Inbox (U99c).
  await B.go('/liedjes');
  await A.go('/overleg');
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/overleg/inbox'&&!!document.querySelector('#talkIndex')&&!!document.querySelector('#vTalk .tkside .tch')`), 'overleg: lands on the Inbox, the channels beside it', await A.ev(`return [location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''), innerWidth, matchMedia('(min-width:761px)').matches, document.querySelector('#vTalk .tkside')?.textContent.slice(0,80)]`));
  check(await A.ev(`const t=[...document.querySelectorAll('#vTalk .tkside .tch')].map(a=>a.textContent);return ['Algemeen','Kroeg','Aanhang'].every(n=>t.some(x=>x.includes(n)))`), 'channels: Algemeen, Kroeg and Aanhang');
  // The Aanhang channel explains its audience on the header label, not with a banner above the chat.
  await A.ev(`[...document.querySelectorAll('#vTalk .tkside .tch')].find(a=>a.textContent.includes('Aanhang')).click()`);
  check(await A.until(`const h=document.querySelector('#vTalk .tkh');return h&&h.textContent==='Aanhang'&&!/lezen ook|zodra die er zijn/.test(document.getElementById('vTalk').textContent)&&/aanhang/i.test(h.parentElement.querySelector('[data-tip]')?.dataset.tip||'')`), 'aanhang: no banner, the audience is explained on the header label');
  await A.ev(`[...document.querySelectorAll('#vTalk .tkside .tch')].find(a=>a.textContent.includes('Algemeen')).click()`);
  await A.until(`return document.querySelector('#vTalk .tkh')?.textContent==='Algemeen'`);
  const alg = +(await A.ev(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'').split('/')[2]`));
  // A hidden Overleg takes no room above the views after it (Grepen sat 850px down).
  await A.go('/grepen');
  check(await A.until(`const v=document.getElementById('vTalk');return v&&v.offsetHeight===0&&document.querySelector('#vGrepen, .view.active')?.getBoundingClientRect().top<200`), 'hidden Overleg takes no space above Grepen', await A.ev(`return [document.getElementById('vTalk')?.offsetHeight, document.querySelector('.view.active')?.id, document.querySelector('.view.active')?.getBoundingClientRect().top]`));
  await A.go('/overleg/' + alg);
  await A.until(`return document.querySelector('#vTalk .tkh')?.textContent==='Algemeen'`);

  // A mention through the autocomplete, with a link.
  await A.until(`return !!document.querySelector('#tConv .cvf textarea')`);
  await A.type('#tConv .cvf textarea', 'Hoi @Ba');
  check(await A.until(`return document.querySelector('#tConv .mfpick:not([hidden]) [data-mfpick]')?.textContent.includes('Bas')`), 'mention: autocomplete offers Bas');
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
  await B.click('#tConv .cvl li[data-c] .cvbar [data-react="👍"]');
  await A.send('Page.bringToFront');
  check(await A.until(`const r=document.querySelector('#tConv .cvl li[data-c] .cvrs .cvr[data-react="👍"]');return r&&r.textContent.trim()==='👍1'&&r.getAttribute('aria-label').includes('Bas')`), 'reaction: A sees the 👍 from the quick row live, with who reacted');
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
  await A.click('#tConv .cvl li[data-c] [data-a=more]');
  check(await A.until(`return [...document.querySelectorAll('.ctx [role=menuitem]')].map(b=>b.textContent).join('|').includes('Link naar bericht kopiëren')`), 'menu: copy text, copy link, edit, delete');
  await A.ev(`[...document.querySelectorAll('.ctx [role=menuitem]')].find(b=>b.textContent.includes('Verwijderen'))?.click()`);
  // W37: no question first; the message goes at once with Ongedaan maken, and only then reaches the server.
  check(await A.until(`return !!document.querySelector('#toast:not([hidden]) button.undo')`), 'delete: at once, with Ongedaan maken');
  await B.send('Page.bringToFront');
  check(await B.until(`const l=${msgs('#tConv')}[0];return l.classList.contains('del')&&!l.textContent.includes('zondag')`, 15000), 'delete: B sees a stub, the text is gone');

  // Cards: a song via the picker, an event with RSVP; they follow the data.
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j;
  const ev = (await call(A, 'POST', '/api/planner/events', { day: day(5), part: 'avond', kind: 'optreden', start: '20:30', place: 'Het Dorpshuis', note: 'Gage 200, niet doorvertellen' })).j;
  await A.send('Page.bringToFront');
  await A.click('#tConv [data-a=share]');
  check(await A.until(`return document.querySelector('.cvpop.cvshare')?.textContent.includes('Buurtlied')`), 'Delen…: the picker lists the song');
  await A.type('.cvpop.cvshare input', 'buurt');
  await A.until(`return document.querySelectorAll('.cvpop.cvshare [data-i]').length===1`);
  await A.ev(`document.querySelector('.cvpop.cvshare input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
  check(await A.until(`return document.querySelector('#tConv .cvctx:not([hidden])')?.textContent.includes('Buurtlied')`), 'Delen…: search + Enter attaches the song');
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

  // ----- Chat conventions (docs/UX.md): composer, formatting, emoji, reactions, edit, unread, grouping -----
  const ta = '#tConv .cvf textarea';
  const key = (P, k, o = {}) => P.ev(`const t=document.querySelector('${ta}');const e=new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true,...${JSON.stringify(o)}});t.dispatchEvent(e);return e.defaultPrevented`);
  await A.send('Page.bringToFront');
  await A.go(`/overleg/${alg}`);
  await A.until(`return !!document.querySelector('${ta}')`);
  // The toolbar wraps the selection; Ctrl+I does the same.
  await A.type(ta, 'vet');
  await A.ev(`const t=document.querySelector('${ta}');t.focus();t.setSelectionRange(0,3);document.querySelector('#tConv [data-fmt=b]').click()`);
  check(await A.ev(`return document.querySelector('${ta}').value`) === '**vet**', 'toolbar: B wraps the selection in **', await A.ev(`return document.querySelector('${ta}').value`));
  await A.ev(`const t=document.querySelector('${ta}');t.setSelectionRange(2,5);document.querySelector('#tConv [data-fmt=b]').click()`);
  check(await A.ev(`return document.querySelector('${ta}').value`) === 'vet', 'toolbar: B again takes it off');
  await A.ev(`const t=document.querySelector('${ta}');t.setSelectionRange(0,3)`);
  await key(A, 'i', { ctrlKey: true });
  check(await A.ev(`return document.querySelector('${ta}').value`) === '_vet_', 'toolbar: Ctrl+I makes it italic');
  await A.type(ta, 'een\ntwee');
  await A.ev(`const t=document.querySelector('${ta}');t.setSelectionRange(0,8);document.querySelector('#tConv [data-fmt=ul]').click()`);
  check(await A.ev(`return document.querySelector('${ta}').value`) === '- een\n- twee', 'toolbar: list prefixes every line');
  // Pasting a link over selected text makes it a link.
  await A.type(ta, 'het plan');
  await A.ev(`const t=document.querySelector('${ta}');t.focus();t.setSelectionRange(4,8);const d=new DataTransfer();d.setData('text/plain','https://example.com/plan');t.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))`);
  check(await A.ev(`return document.querySelector('${ta}').value`) === 'het [plan](https://example.com/plan)', 'paste: a link over selected text links it', await A.ev(`return document.querySelector('${ta}').value`));
  // Shift+Enter is a new line, Enter sends; the composer grows.
  await A.type(ta, '**vet** _schuin_ ~~weg~~ `code` [plan](https://example.com/p) <script>x</script>\n> citaat\n- een\n- twee\n```\nblok <b>\n```');
  const h0 = await A.ev(`return document.querySelector('${ta}').offsetHeight`);
  check(!(await key(A, 'Enter', { shiftKey: true })), 'composer: Shift+Enter is a new line (not sent)');
  check(await A.ev(`return document.querySelector('${ta}').offsetHeight`) > 60 && h0 > 60, 'composer: grows with the text', h0);
  check(await key(A, 'Enter'), 'composer: Enter sends');
  check(await A.until(`const b=${msgs('#tConv')}.pop()?.querySelector('.cvbody');return b&&b.querySelector('strong')?.textContent==='vet'&&b.querySelector('em')&&b.querySelector('del')&&b.querySelector('code')&&b.querySelector('blockquote')&&b.querySelectorAll('ul li').length===2&&b.querySelector('pre code')?.textContent==='blok <b>'&&b.querySelector('a[href="https://example.com/p"]')?.textContent==='plan'&&!b.querySelector('script,b')&&b.textContent.includes('<script>x</script>')`), 'formatting: bold, italic, strike, code, link, quote, list, code block; HTML stays text');
  check(await A.ev(`return document.querySelector('${ta}').value===''&&document.querySelector('${ta}').offsetHeight<60`), 'composer: empty and small again after sending');
  // A second message right after is grouped under the first; today has a separator.
  await A.type(ta, 'en nog iets :tada:');
  await key(A, 'Enter');
  check(await A.until(`const l=${msgs('#tConv')};const x=l.pop();return x.classList.contains('cont')&&!x.querySelector('.cvname')&&x.textContent.includes('🎉')`), 'grouping: the next message of the same author has no header; :tada: became 🎉');
  check(await A.ev(`return [...document.querySelectorAll('#tConv .cvday')].some(d=>d.textContent==='Vandaag')`), 'day separator: Vandaag');
  // :shortcode: autocomplete, and the emoji picker with Dutch search.
  await A.type(ta, 'Mooi :gita');
  check(await A.until(`return document.querySelector('#tConv .cvac:not([hidden]) [data-acpick]')?.textContent.includes('🎸')`), 'shortcode: ":gita" offers 🎸');
  await key(A, 'Enter');
  check(await A.ev(`return document.querySelector('${ta}').value`) === 'Mooi 🎸 ', 'shortcode: Enter puts the emoji in');
  await A.click('#tConv [data-a=emoji]');
  check(await A.until(`return !!document.querySelector('.cvpop.cvemoji .emq')&&document.querySelectorAll('.cvpop.cvemoji .emset').length>5`), 'emoji picker: opens with categories');
  check(await A.ev(`return [...document.querySelectorAll('.cvemoji h5')].some(h=>h.textContent==='Recent gebruikt')&&document.querySelector('.cvemoji .emset [data-emoji="🎸"]')`), 'emoji picker: recently used first (🎸)');
  await A.type('.cvpop.cvemoji .emq', 'feest');
  check(await A.until(`return [...document.querySelectorAll('.cvemoji .emgrid [data-emoji]')].slice(0,3).some(b=>b.dataset.emoji==='🎉')`), 'emoji picker: Dutch search ("feest" finds 🎉)');
  await A.ev(`document.querySelector('.cvemoji .emgrid [data-emoji="🎉"]').click()`);
  check(await A.until(`return !document.querySelector('.cvpop.cvemoji')&&document.querySelector('${ta}').value.includes('🎉')`), 'emoji picker: the pick goes into the message');
  // Drafts stay per conversation.
  const kroeg = await A.ev(`return +[...document.querySelectorAll('#vTalk .tkside a.tch[href^="/overleg/"]')].map(a=>a.getAttribute('href')).find(h=>/^\\/overleg\\/\\d+$/.test(h)&&h!=='/overleg/${alg}').split('/').pop()`);
  await A.go(`/overleg/${kroeg}`);
  await A.until(`return !!document.querySelector('${ta}')`);
  check(await A.ev(`return document.querySelector('${ta}').value`) === '', 'draft: another channel has its own (empty) composer');
  await A.go(`/overleg/${alg}`);
  check(await A.until(`return document.querySelector('${ta}')?.value.startsWith('Mooi 🎸')`), 'draft: back in Algemeen, the unsent text is still there');
  await A.type(ta, '');
  await A.ev(`document.querySelector('${ta}').dispatchEvent(new Event('input'))`);
  // Up in an empty composer edits your last message; Esc cancels.
  await A.ev(`document.querySelector('${ta}').focus()`);
  await key(A, 'ArrowUp');
  check(await A.until(`const l=${msgs('#tConv')}.pop();return l.classList.contains('editing')&&l.querySelector('.cvedit textarea').value.includes('en nog iets')`), 'edit: ↑ in an empty composer edits your last message');
  await A.ev(`document.querySelector('#tConv .cvedit textarea').value='en nog iets anders';document.querySelector('#tConv .cvedit textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);
  check(await A.until(`const l=${msgs('#tConv')}.pop();return !l.classList.contains('editing')&&l.textContent.includes('en nog iets anders')&&l.querySelector('.cvedited')?.textContent==='(bewerkt)'`), 'edit: Enter saves, shown "(bewerkt)"');
  // Reactions: any emoji from the full picker, with counts and who.
  await A.ev(`${msgs('#tConv')}.pop().querySelector('.cvbar [data-a=reactpick]').click()`);
  await A.until(`return !!document.querySelector('.cvpop.cvemoji .emq')`);
  await A.type('.cvpop.cvemoji .emq', 'gitaar');
  await A.until(`return document.querySelector('.cvemoji .emgrid [data-emoji]')?.dataset.emoji==='🎸'`);
  await A.ev(`document.querySelector('.cvemoji .emgrid [data-emoji]').click()`);
  await B.send('Page.bringToFront');
  check(await B.until(`const r=${msgs('#tConv')}.pop()?.querySelector('.cvr[data-react="🎸"]');return r&&r.textContent.includes('1')&&r.getAttribute('aria-label').includes('Anna')`), 'reaction: any emoji from the picker, B sees 🎸 1 with Anna live');
  await B.ev(`${msgs('#tConv')}.pop().querySelector('.cvr[data-react="🎸"]').click()`);
  check(await B.until(`const r=${msgs('#tConv')}.pop()?.querySelector('.cvr[data-react="🎸"]');return r&&r.textContent.includes('2')&&r.classList.contains('on')`), 'reaction: B adds his by clicking the chip (2)');
  // The unread line: B leaves, A writes, B comes back.
  // Reacting via a DOM click can leave the latest message below the viewport.
  // Reach the end and wait for the real read receipt before navigating away.
  await B.ev(`${msgs('#tConv')}.pop().scrollIntoView({block:'end'})`);
  check(await B.until(`const r=await (await fetch('/api/convs/${alg}')).json();
    return r.read_at>=Math.max(...r.messages.map(m=>m.created_at))`), 'unread: B has read through the last message before leaving', await B.ev(`const r=await (await fetch('/api/convs/${alg}')).json();
    const nodes=[];for(let el=document.querySelector('#tConv .cvl');el;el=el.parentElement)nodes.push([el.className,el.scrollHeight-el.clientHeight-el.scrollTop]);
    return [document.hidden,r.read_at,r.messages.map(m=>[m.id,m.created_at]),nodes]`));
  await B.go('/liedjes');
  await A.send('Page.bringToFront');
  await A.type(ta, 'Nieuw voor Bas');
  await key(A, 'Enter');
  await A.until(`return ${msgs('#tConv')}.pop()?.textContent.includes('Nieuw voor Bas')`);
  // Stored on the server before B looks (the composer draws it before the POST is answered).
  await A.until(`return JSON.stringify((await (await fetch('/api/convs/${alg}')).json()).messages).includes('Nieuw voor Bas')`, 10000);
  await B.go(`/overleg/${alg}`);
  check(await B.until(`const n=document.querySelector('#tConv .cvnew');return n&&n.nextElementSibling?.textContent.includes('Nieuw voor Bas')`), 'unread: a "Nieuw" line above what B had not read');
  // A link to a message opens the conversation at that message.
  const mid = await B.ev(`return +${msgs('#tConv')}[0].dataset.c`);
  await B.go(`/overleg/${alg}#m${mid}`);
  check(await B.until(`return document.activeElement?.dataset?.c==='${mid}'`), 'message link: #m<id> jumps to the message');
  // Keyboard: arrows move between messages, r answers.
  await B.ev(`document.querySelector('#tConv .cvl li[data-c]').focus()`);
  await B.ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`);
  const second = await B.ev(`return document.activeElement.dataset.c`);
  check(second && second !== String(mid), 'keyboard: ↓ moves to the next message', second);
  await B.ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'r',bubbles:true}))`);
  check(await B.until(`return document.activeElement===document.querySelector('${ta}')&&document.querySelector('#tConv .cvctx:not([hidden])')?.textContent.includes('Antwoord op')`), 'keyboard: r answers the focused message');
  await B.ev(`document.querySelector('#tConv [data-a=noreply]').click()`);

  // A card of every kind renders: song (key, tempo), setlist (count, titles), event (date, RSVP), recording (play).
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Najaarsset', items: [{ song: song.id }, { break: true }] })).j;
  await call(A, 'PUT', `/api/songs/${song.id}`, { body: SONG.replace('Key: G', 'Key: G\nTempo: 104').replace('Buurtlied', 'Havenlied'), base: (await call(A, 'GET', `/api/songs/${song.id}`)).j.rev });
  const rec = await A.ev(`const rate=8000,n=rate*12,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
    tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
    for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.sin(i/5)*9000*Math.abs(Math.sin(i/7000)),true);
    const h={'Content-Type':'application/json','X-Akkoord':'1'},peaks=Array.from({length:400},(_,i)=>i%2?Math.round(100*Math.abs(Math.sin(i/30))):-Math.round(100*Math.abs(Math.sin(i/30))));
    const r=await (await fetch('/api/recordings',{method:'POST',headers:h,body:JSON.stringify({name:'Repetitie dinsdag',day:'${day(-2)}',size:b.length})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    const done=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:h})).json();
    await fetch('/api/recordings/'+r.id,{method:'PUT',headers:h,body:JSON.stringify({name:'Repetitie dinsdag',day:'${day(-2)}',state:'draft',duration:12,rev:done.rev,peaks})});
    await fetch('/api/recordings/'+r.id+'/share',{method:'POST',headers:h,body:JSON.stringify({band:true})});
    return r.id`);
  await call(A, 'POST', `/api/convs/${alg}/messages`, { card: { kind: 'setlist', id: set.id } });
  await call(A, 'POST', `/api/convs/${alg}/messages`, { text: 'Luister', card: { kind: 'recording', id: rec } });
  for (const [w, h, tag] of [[1280, 860, 'desktop'], [390, 800, 'phone']]) {
    await B.size(w, h);
    await B.go(`/overleg/${alg}`);
    await B.until(`return document.querySelectorAll('#tConv .cvcard').length>=4`, 20000); // the conversation loads (slow under load)
    const cards = await B.until(`const c=k=>document.querySelector('#tConv .cvcard.k-'+k);const ok=k=>{const e=c(k);if(!e)return false;const r=e.getBoundingClientRect();return r.width>200&&r.right<=innerWidth+1&&e.scrollWidth<=e.clientWidth+1};
      return ok('song')&&c('song').querySelector('.cvctitle').textContent==='Havenlied'&&c('song').textContent.includes('104 bpm')&&c('song').textContent.includes('Toonsoort G')
        &&ok('setlist')&&c('setlist').textContent.includes('1 liedje')&&c('setlist').querySelector('.cvcl li')?.textContent==='Havenlied'
        &&ok('event')&&c('event').querySelector('.cvdate b')&&c('event').textContent.includes('Het Dorpshuis')&&c('event').querySelector('[data-rsvp=kan]')
        &&ok('recording')&&c('recording').querySelector('.cvplay')&&c('recording').textContent.includes('Repetitie dinsdag')&&c('recording').querySelectorAll('.cvwave rect').length===48`, 8000);
    check(cards, `cards (${tag}): song, setlist, event and recording render with their facts, inside the screen`, await B.ev(`return [...document.querySelectorAll('#tConv .cvcard')].map(c=>[c.className,c.getBoundingClientRect().width,c.textContent.replace(/\\s+/g,' ').slice(0,90)])`));
    await B.shot(`${process.env.SHOTS || '/tmp'}/social-cards-${tag}.png`).catch(() => {});
  }
  await B.ev(`document.querySelector('#tConv .cvcard.k-recording .cvplay').click()`);
  check(await B.until(`const a=[...document.querySelectorAll('audio')].find(a=>a.src.includes('/recordings/${rec}'));return a&&!a.paused`), 'card: the recording plays in place');
  await B.ev(`document.querySelectorAll('audio').forEach(a=>a.pause())`);
  await B.ev(`document.querySelector('#tConv .cvcard.k-setlist .cvctitle').click()`);
  check(await B.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/setlijsten/${set.id}'`), 'card: the title opens the setlist');

  // Phone: list → conversation, nothing wider than the screen, the composer on screen with a send button.
  // (/overleg itself lands on the Inbox, U99c; the back button's /overleg/kanalen is the list.)
  await B.go('/overleg/kanalen');
  check(await B.until(`return !document.querySelector('#vTalk').classList.contains('open')&&document.querySelector('#vTalk .tkside').offsetWidth>=380`), 'phone: /overleg/kanalen is the list of channels');
  await B.ev(`document.querySelector('#vTalk .tkside a.tch[href="/overleg/${alg}"]').click()`);
  check(await B.until(`const m=document.querySelector('#vTalk .tkmain'),f=document.querySelector('#tConv .cvbox'),s=document.querySelector('#tConv .cvsend');return m&&m.getBoundingClientRect().width>=380&&f&&f.getBoundingClientRect().bottom<=innerHeight&&s.offsetWidth>0&&document.documentElement.scrollWidth<=innerWidth`), 'phone: the conversation fills the width, the composer and send button are on screen',
    await B.ev(`return [document.querySelector('#vTalk .tkmain')?.getBoundingClientRect().width, document.querySelector('#tConv .cvbox')?.getBoundingClientRect().bottom, innerHeight, document.documentElement.scrollWidth]`));
  check(await B.ev(`const t=document.querySelector('#tConv .cvtools');return getComputedStyle(t.querySelector('.cvfmt')).display==='none'&&t.querySelector('.cvplus').offsetWidth>0`), 'phone: formatting folds behind +');
  await B.ev(`document.querySelector('#tConv .cvplus').click()`);
  await B.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(x=>/Opmaak/.test(x.textContent))`);
  await B.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>/Opmaak/.test(x.textContent)).click()`);
  check(await B.until(`return getComputedStyle(document.querySelector('#tConv .cvfmt')).display!=='none'`), 'phone: + → Opmaak shows the formatting buttons');
  // Jump to the newest: scrolled up, a new message shows a button.
  await B.ev(`const s=document.querySelector('#vTalk .tkmain');s.scrollTop=0;s.dispatchEvent(new Event('scroll'))`);
  check(await B.until(`return !document.querySelector('#tConv .cvjump').hidden`), 'jump: scrolled up, "Naar nieuwste" shows');
  await call(A, 'POST', `/api/convs/${alg}/messages`, { text: 'Nog een' });
  check(await B.until(`return document.querySelector('#tConv .cvjump span')?.textContent==='1 nieuw bericht'`), 'jump: counts what came in meanwhile');
  await B.ev(`document.querySelector('#tConv .cvjump').click()`);
  check(await B.until(`const s=document.querySelector('#vTalk .tkmain');return s.scrollHeight-s.scrollTop-s.clientHeight<5&&document.querySelector('#tConv .cvjump').hidden`), 'jump: back at the newest');
  await B.shot(`${process.env.SHOTS || '/tmp'}/social-phone.png`).catch(() => {});
  // A small phone with a notch and an open software keyboard. Use the same
  // visual viewport bounds the app derives from the browser on a device.
  await B.size(320, 568);
  await B.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  check(await B.until(`const b=document.querySelector('#tConv .cvl [data-a=more]');
    return b?.offsetHeight>=32 && b.offsetWidth>=32`), 'small phone: message actions have a visible tap target');
  await B.ev(`const css=document.documentElement.style;
    css.setProperty('--safe-t','44px');css.setProperty('--safe-b','220px')`);
  for (const action of ['emoji','share']) {
    await B.click(`#tConv [data-a=${action}]`);
    check(await B.until(`const el=document.querySelector('.cvpop'), b=el?.querySelector('.cvpopclose'), r=b?.getBoundingClientRect();
      return el?.querySelector('input') && r?.width>=32 && r.height>=32 && r.top>=44 && el.getBoundingClientRect().bottom<=348 &&
        b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`), `small phone: ${action} picker fits above keyboard, close reachable`);
    await B.click('.cvpopclose');
    check(await B.ev(`return !document.querySelector('.cvpop')`), `small phone: ${action} picker dismissed`);
  }
  await B.ev(`for(const prop of ['--safe-t','--safe-b'])document.documentElement.style.removeProperty(prop);
    document.querySelector('#tConv .cvl [data-a=reply]').click()`);
  check(await B.until(`const b=document.querySelector('#tConv [data-a=noreply]'),r=b?.getBoundingClientRect();
    return r?.width>=32 && r.height>=32 && r.right<=innerWidth && b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`),
    'small phone: quoted message leaves room for cancel');
  await B.click('#tConv [data-a=noreply]');
  await B.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await B.size(1280, 860);

  // Open the channel menu before its history arrives. Loading the real long
  // conversation scrolls the pane, but its sticky header stays put.
  await B.send('Page.bringToFront');
  await B.size(1440, 620);
  await B.go('/overleg');
  await B.until(`return !!document.querySelector('#talkIndex') && !!document.querySelector('.tkside a.tch[href="/overleg/${alg}"]')`);
  await B.ev(`const orig=window.fetch;
    window.fetch=async (url, opts)=>{
      if(opts?.method!=='GET'||!String(url).endsWith('/convs/${alg}'))return orig(url,opts);
      window.fetch=orig;
      const response=orig(url,opts);
      await new Promise(resolve=>{window.releaseHistory=resolve});
      return response;
    };
    document.querySelector('.tkside a.tch[href="/overleg/${alg}"]').click()`);
  check(await B.until(`return !!window.releaseHistory && !!document.querySelector('#vTalk [data-a=chmore]')`), 'channel: header available before history');
  await B.click('#vTalk [data-a=chmore]');
  const rename = `[...document.querySelectorAll('.pop [role=menuitem]')].find(b=>b.textContent.includes('Hernoemen'))`;
  check(await B.ev(`return !!${rename}`), 'channel: rename action available while loading');
  await B.ev(`await new Promise(r=>setTimeout(r,0));
    document.querySelector('#vTalk .tkmain').addEventListener('scroll',()=>{window.historyScrolled=true},{once:true});
    window.releaseHistory(); delete window.releaseHistory`);
  check(await B.until(`return window.historyScrolled && document.querySelector('#vTalk .tkmain').scrollTop>0 && !!document.querySelector('#tConv .cvf textarea')`), 'channel: history arrives and scrolls under the menu');
  check(await B.ev(`const item=${rename};if(!item)return false;
    item.click();const input=document.querySelector('#vTalk .tkask input');
    return input?.value==='Algemeen' && document.activeElement===input`), 'channel: rename still opens the focused form after the history scroll');
  await B.ev(`document.querySelector('#vTalk .tkask [type=button]')?.click()`);
  await B.size(1280, 860);

  // A new channel, only for full members.
  await A.go('/overleg/nieuw');
  await A.until(`return !!document.querySelector('#tNew [name=title]')`);
  await A.type('#tNew [name=title]', 'Gear');
  await A.ev(`document.querySelector('#tNew [name=aud][value=internal]').checked=true;document.querySelector('#tNew').requestSubmit()`);
  check(await A.until(`return document.querySelector('#vTalk .tkh')?.textContent==='Gear'&&document.querySelector('#vTalk .tkmain header').textContent.includes('Alleen leden')`), 'channel: made, audience shown');

  // Directory: off by default; Xena's band opts in; Anna asks; Xena accepts.
  await A.go('/scene/bands');
  check(await A.until(`return document.querySelector('#tDir')?.textContent.includes('Nog geen andere bands')`), 'directory: nobody listed by default');
  // The listing lives on Bandpagina → Gevonden worden; Scene → Bands links there.
  await X.go('/scene/bands');
  check(await X.until(`return !document.querySelector('#tProfile')&&/\\/band\\/bandpagina#bandgids$/.test(document.getElementById('tDirLink')?.getAttribute('href')||'')`), 'directory: Scene → Bands points to Bandpagina for the listing');
  await X.click('#tDirLink');
  await X.until(`return !!document.querySelector('#gevonden #tProfile [data-edit-profile]:enabled')`);
  await X.ev(`document.querySelector('#tProfile [name=listed]').checked=true`);
  await X.click('#tProfile [data-edit-profile]');
  check(await X.until(`return !!document.querySelector('#bEdit [name=city]')&&!document.querySelector('#tProfile [name=style]')`),'the directory uses the band profile editor');
  await X.type('#bEdit [name=city]', 'Zwolle');
  await X.type('#bEdit [name=genres]', 'Folk');
  await X.click('#bEdit .pri');
  check(await X.until(`return document.querySelector('#tProfile [data-profile-facts]')?.textContent.includes('Zwolle') && document.querySelector('#tProfile [name=listed]').checked`), 'the guide preview updates without losing its unsaved switch');
  await X.ev(`document.querySelector('#tProfile').requestSubmit()`);
  check(await X.until(`return (await (await fetch('/api/directory/profile')).json()).listed`), 'directory: Xena lists her band');
  const xBand = await X.ev(`return fetch('/api/directory').then(()=>fetch('/api/directory/profile')).then(r=>r.json()).then(p=>p.band)`);
  await X.go(`/scene/bands/${xBand}`);
  check(await X.until(`return document.getElementById('tCardOwn')?.textContent.includes('eigen band')&&!document.querySelector('#tCardConnect')&&!/bestaat niet/.test(document.querySelector('#vScene').textContent)`), 'own band card: shows how others see it (no "bestaat niet", no contact button)');
  await X.click('#tCardOwn a');
  check(await X.until(`return location.pathname.endsWith('/band/bandpagina')&&location.hash==='#overdeband'&&document.getElementById('overdeband')?.checkVisibility()`), 'the own band card links straight to its editable Bandpagina');
  // Overleg → Nieuwe ruimte met een andere band: its own page, the band picked from the bandgids.
  // S48: + in the Inbox is the one door, also for a space with another band.
  await A.go('/overleg');
  await A.until(`return !!document.getElementById('tkInboxAdd')?.checkVisibility()`);
  await A.click('#tkInboxAdd');
  await A.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(x=>/Nieuwe ruimte/.test(x.textContent))`);
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>/Nieuwe ruimte/.test(x.textContent)).click()`);
  check(await A.until(`return /\\/overleg\\/ruimte\\/nieuw$/.test(location.pathname)&&document.querySelector('#vTalk .tkmain h2')?.textContent.includes('Nieuwe ruimte')&&!document.querySelector('#vTalk .tkmain #tConv')&&document.querySelector('#tNewSpDir [data-a=connect]')&&document.querySelector('#tNewSpDir').textContent.includes('Zwolle')`), 'new space: its own page (not inside a chat), the listed band to pick with "Ruimte vragen"');
  if (process.env.SHOT_DIR) { await A.shot(`${process.env.SHOT_DIR}/newspace-1440.png`); }
  await A.go('/scene/bands');
  check(await A.until(`return document.querySelector('#tDir [data-a=connect]')&&document.querySelector('#tDir').textContent.includes('Zwolle')`), 'directory: Anna sees the band');
  // W40 (A1 4F, F12/F22): an invaller of the band never sees Contact vragen; the server refuses it, so a line says who asks.
  const basId = (await call(A, 'GET', '/api/members')).j.find(m => m.name === 'Bas').id;
  // A lid's change reaches Bas's open page live and reloads it into the new shape (tiers.ts recheck): wait for
  // that reload to land, so it never crosses Bas's next navigation (once it put Bas back on the page before).
  const setBas = async tier => {
    const r = await call(A, 'PUT', `/api/members/${basId}/tier`, { tier }); check(r.status === 200, `W40: Bas is ${tier}`, r);
    await B.until(`return document.body?.dataset.tier===${JSON.stringify(tier)}&&document.body.dataset.ready==='1'`, 8000);
  };
  await setBas('invaller');
  await B.go('/scene/bands');
  check(await B.until(`const d=document.getElementById('tDir');return d?.textContent.includes('Zwolle')&&!d.querySelector('[data-a=connect],[data-a=decide],[data-a=block]')&&/vraagt een lid van/.test(document.getElementById('tDirLid')?.textContent||'')`), 'W40: directory for an invaller: no Contact vragen or Blokkeren, a line that a lid asks', await B.ev(`return document.querySelector('#vScene .tkpanel')?.innerText.slice(0,500)`));
  await w40shots(B, 'gids-invaller', `document.getElementById('tDirLid')?.scrollIntoView({block:'center'})`);
  await B.go(`/scene/bands/${xBand}`);
  check(await B.until(`return !!document.getElementById('tCardName')&&!document.querySelector('#tCardConnect,[data-a=connect]')&&/vraagt een lid van/.test(document.getElementById('tCardLid')?.textContent||'')`), 'W40: band card for an invaller: no Contact vragen, the same line', await B.ev(`return document.querySelector('#vScene .tkcard')?.innerText.slice(-400)`));
  await w40shots(B, 'bandkaart-invaller', `document.getElementById('tCardLid')?.scrollIntoView({block:'center'})`);
  check((await call(B, 'POST', '/api/connections', { band: xBand })).status === 403, 'W40: the server still refuses an invaller\'s contact request');
  await setBas('lid');
  await A.click('#tDir [data-a=connect]');
  await A.until(`return !!document.querySelector('.tkask input')`);
  await A.type('.tkask input', 'Samen een avond?');
  await A.ev(`document.querySelector('.tkask').requestSubmit()`);
  check(await A.until(`return document.querySelector('#tDir')?.textContent.includes('Gevraagd')`), 'connect: request sent');
  await X.go('/scene/bands');
  check(await X.until(`return document.querySelector('#noticeBtn .nb')`), 'connect: Xena gets a notice', await X.ev(`return fetch('/api/notices').then(r=>r.json())`));
  await X.until(`return !!document.querySelector('#tConns [data-accept="1"]')`);
  await X.click('#tConns [data-accept="1"]');
  check(await X.until(`return /^\\/overleg\\/ruimte\\/\\d+$/.test(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''))&&document.querySelectorAll('#vTalk .tkcards li').length>=2`), 'connect: accepted, a shared space');

  // A space by invite link: Anna makes it, Xena accepts on behalf of her band.
  await A.go('/overleg/ruimte/nieuw');
  await A.until(`return !!document.querySelector('#tNewSp [data-a=newspace]')`);
  check(await A.ev(`return document.querySelector('#tNewSpDir')?.textContent.includes('Verbonden')||document.querySelector('#tNewSpDir')?.textContent.includes('Al verbonden')`), 'new space: a connected band shows as such');
  await A.click('#tNewSp [data-a=newspace]');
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
  await X.age16(); await X.click('#inbA .pri');
  check(await X.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/overleg/ruimte/${sp}'&&document.querySelector('#vTalk .tkcards')?.textContent.includes('geaccepteerd door Xena')`), 'invite: accepted, who accepted is recorded');
  // W40 (A1 4F, F27): the Ruimte links back to the other band's card; an invaller sees no lid-only buttons there.
  await A.go(`/overleg/ruimte/${sp}`);
  check(await A.until(`const l=[...document.querySelectorAll('#vTalk .tkcards a.tknsb')];return l.length===1&&l[0].getAttribute('href').endsWith('/scene/bands/${xBand}')&&l[0].textContent.trim().length>0`), 'W40: Ruimte: the other band\'s name links to its band card (not our own)', await A.ev(`return [...document.querySelectorAll('#vTalk .tkcards a')].map(a=>a.getAttribute('href'))`));
  await w40shots(A, 'ruimte-lid');
  await A.click('#vTalk .tkcards a.tknsb');
  check(await A.until(`return /\\/scene\\/bands\\/${xBand}$/.test(location.pathname)&&!!document.getElementById('tCardName')?.textContent.trim()`), 'W40: the link opens the band card', await A.ev('return location.pathname'));
  await setBas('invaller');
  await B.go(`/overleg/ruimte/${sp}`);
  check(await B.until(`return !!document.querySelector('#vTalk .tkcards a.tknsb')&&!document.querySelector('#vTalk [data-a=invite],#vTalk [data-a=srename],#vTalk [data-a=leave],#vTalk [data-a=block]')`), 'W40: Ruimte for an invaller: the band card link, no Uitnodigen, Hernoemen, Verlaten or Blokkeren', await B.ev(`return {path:location.pathname,tier:document.body.dataset.tier,ready:document.body.dataset.ready,main:document.querySelector('#vTalk .tkmain')?.innerText.slice(0,400)}`));
  await w40shots(B, 'ruimte-invaller');
  await setBas('lid');

  // Forms: every Overleg settings screen fits a phone and its fields share one left edge.
  const aligned = `const out=[];for(const f of document.querySelectorAll('#vTalk .form, #vScene .form, #gevonden .form')){if(!f.offsetParent)continue;
      const xs=[...f.querySelectorAll(':scope>.field>input,:scope>.field>textarea,:scope>.field>select,:scope>.field>.inline,:scope>.field>.checks:not(.cols)>.check,:scope>.check,:scope>.field>span,:scope>.field>legend,:scope>.field>label,:scope>.actions')].filter(e=>e.offsetParent).map(e=>Math.round(e.getBoundingClientRect().left));
      out.push(xs)}return out`;
  const formOk = async (P, what) => {
    const r = await P.ev(`const forms=(()=>{${aligned}})();return {sw:document.documentElement.scrollWidth,iw:innerWidth,wide:[...document.querySelectorAll('#vTalk *,#vScene *,#gevonden *')].filter(e=>e.offsetParent&&e.getBoundingClientRect().right>innerWidth+1).map(e=>e.tagName+'.'+e.className).slice(0,3),forms}`);
    check(r.sw <= r.iw && !r.wide.length && r.forms.length > 0 && r.forms.every(xs => xs.length > 1 && xs.every(x => Math.abs(x - xs[0]) <= 1)), `forms (390px): ${what} fits and lines up`, r);
  };
  await A.size(390, 800);
  await A.go('/overleg/nieuw');
  await A.until(`return !!document.querySelector('#tNew [name=title]')`);
  await A.ev(`const r=document.querySelector('#tNew [value=private]');r.checked=true;r.form.dispatchEvent(new Event('change',{bubbles:true}))`);
  await formOk(A, 'new channel with people');
  await A.shot(`${process.env.SHOTS || '/tmp'}/form-new-phone.png`).catch(() => {});
  await A.go(`/overleg/nieuw/${sp}`);
  await A.until(`return !!document.querySelector('#tNew [name=title]')`);
  await formOk(A, 'new space channel');
  await A.go('/overleg/ruimte/nieuw');
  await A.until(`return !!document.querySelector('#tNewSp [data-a=newspace]')`);
  await A.click('#tNewSp [data-a=newspace]');
  await A.until(`return !!document.querySelector('.tkask input')`);
  await formOk(A, 'new space (inline ask)');
  await A.go(`/overleg/ruimte/${sp}`);
  await A.until(`return !!document.querySelector('[data-a=invite]')`);
  await A.click('[data-a=invite]');
  await A.until(`return !!document.getElementById('tInvUrl')`);
  await formOk(A, 'space with its invite link');
  await A.shot(`${process.env.SHOTS || '/tmp'}/form-space-phone.png`).catch(() => {});
  await A.go(`/overleg/${alg}`);
  // Hernoemen and Archiveren live in the channel's ⋯ menu (on screen at 390).
  await A.until(`return !!document.querySelector('[data-a=chmore]')`);
  check(await A.ev(`const b=document.querySelector('[data-a=chmore]');return b.offsetWidth>0&&b.getBoundingClientRect().right<=innerWidth&&!document.querySelector('.tkacts [data-a=rename],.tkacts [data-a=archive]')`), 'forms (390px): the channel ⋯ is on screen, no rename or archive buttons in the header');
  await A.click('[data-a=chmore]');
  check(await A.until(`const m=[...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(x=>x.textContent.trim());return m.some(t=>/Hernoemen/.test(t))&&m.some(t=>/Archiveren/.test(t))`), 'channel ⋯: Hernoemen and Archiveren');
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>/Hernoemen/.test(x.textContent)).click()`);
  await A.until(`return !!document.querySelector('.tkask input')`);
  await formOk(A, 'channel rename');
  await A.go('/band/bandpagina#bandgids');
  await A.until(`return !!document.querySelector('#gevonden #tProfile')`);
  await formOk(A, 'Bandpagina → Gevonden worden: directory opt-in');
  await A.size(1280, 860);
  await A.go('/overleg/nieuw');
  await A.until(`return !!document.querySelector('#tNew [name=title]')`);
  await formOk(A, 'new channel (desktop)');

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
  check(await X.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/scene/bands'&&(await (await fetch('/api/spaces')).json()).length===0`), 'block: Xena\'s band left every shared space');
  check(await X.until(`return (await fetch('/api/convs/${sc}')).status===404`), 'block: Xena cannot read the space any more');
  check(await A.until(`const s=await (await fetch('/api/spaces/${sp}')).json();return s.space.bands.length===1`), 'block: Anna\'s band is alone in the space');
  check((await call(X, 'POST', '/api/connections', { band: (await call(A, 'GET', '/api/me')).j.workspace.id })).status === 404, 'block: a blocked band cannot ask again');
} catch (e) { finish(e) }
finish();
