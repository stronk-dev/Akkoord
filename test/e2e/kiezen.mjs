// Browser test of Kiezen (step 1 of the song loop, UX §1; K38): one route.
// Sanne proposes a song from her phone with one hand (Liedjes → + Liedje →
// Voorstellen aan de band); it is a song on Suggestie at once. The same form
// opens from search and from a link shared by another app. That evening Bas,
// at his laptop, opens it from Vandaag: Luisteren comes before the reactions,
// and he reacts on the song. Later the band stops playing a song: Niet meer is
// one tap from the status chip, the setlist picker no longer offers it,
// Liedjes keeps it under its own filter and search, and it comes back.
// usage: node test/e2e/kiezen.mjs <baseURL> <invite1> <invite2>   (see run.sh)
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const page = () => newPage(BASE);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const shots = process.env.E2E_SHOTS;

try {
  const A = await page(), B = await page();
  await A.join(INV1, 'Sanne'); await B.join(INV2, 'Bas');
  const zon = (await call(A, 'POST', '/api/songs', { body: 'Title: Zonlied\nKey: G\n\n[Couplet]\nG   D\nla la\n' })).j;
  await call(A, 'PATCH', `/api/songs/${zon.id}`, { status: 'klaar' });
  const regen = (await call(A, 'POST', '/api/songs', { body: 'Title: Regenlied\n' })).j;
  await call(A, 'PATCH', `/api/songs/${regen.id}`, { status: 'klaar' });
  check(zon?.id, 'setup: a Klaar song', zon);

  // ---- Sanne, phone, one hand: Liedjes → + Liedje → Voorstellen aan de band ----
  await A.size(390, 844);
  await A.go('/liedjes');
  await A.until(`return !!document.getElementById('sAdd')&&document.getElementById('sAdd').checkVisibility()`);
  await A.click('#sAdd');
  check(await A.until(`const b=[...document.querySelectorAll('.pop [role=menuitem]')];return b[0]?.textContent.includes('Voorstellen aan de band')`), 'propose: first item of + Liedje');
  await A.ev(`[...document.querySelectorAll('.pop [role=menuitem]')].find(b=>b.textContent.includes('Voorstellen aan de band')).click()`);
  const sheet = await A.until(`const d=document.querySelector('dialog.kzdlg[open]');if(!d)return null;const r=d.getBoundingClientRect(),t=d.querySelector('[name=title]');return {bottom:Math.round(r.bottom),w:Math.round(r.width),focus:document.activeElement===t,req:t.required,others:[...d.querySelectorAll('input:not([name=title]),textarea')].every(x=>!x.required)}`);
  check(sheet && sheet.bottom >= 800 && sheet.w === 390 && sheet.focus && sheet.req && sheet.others, '390: a bottom sheet, title focused, the rest optional', sheet);
  await A.type('dialog.kzdlg [name=title]', 'Vlinder');
  await A.type('dialog.kzdlg [name=link]', 'https://example.com/vlinder');
  if (shots) await A.shot(`${shots}/k38-propose-390.png`);
  await A.ev(`document.querySelector('dialog.kzdlg form').requestSubmit()`);
  const vl = await A.until(`const s=(await (await fetch('/api/songs')).json()).find(s=>s.title==='Vlinder');return s&&s`);
  check(vl && vl.status === 'suggestie', 'propose: a song on Suggestie', vl);
  check(await A.until(`return location.pathname.endsWith('/liedjes/${vl.id}')&&!!document.querySelector('#sKiezen .kzcard')`), 'propose: the song opens with its Kiezen card');
  const th = (await call(A, 'GET', `/api/threads?song=${vl.id}`)).j.find(t => t.kind === 'add');
  check(th && !th.closed_at && th.link === 'https://example.com/vlinder', 'propose: its conversation is the song\'s proposal', th);
  check(await A.ev(`return document.documentElement.scrollWidth<=390&&document.getElementById('sKiezen').checkVisibility()`), '390: the card fits');

  // Search: a song the band does not have is one tap from being proposed.
  await A.size(1280, 900);
  await A.click('#srchBtn');
  await A.type('#srch input', 'Maanlicht');
  check(await A.until(`return [...document.querySelectorAll('#srch .sropt')].some(o=>o.textContent.includes('Maanlicht')&&o.textContent.includes('voorstellen'))`), 'search: offers to propose what was typed');
  await A.ev(`[...document.querySelectorAll('#srch .sropt')].find(o=>o.textContent.includes('voorstellen')).click()`);
  check(await A.until(`return document.querySelector('dialog.kzdlg[open] [name=title]')?.value==='Maanlicht'`), 'search: the same form, title filled in');
  await A.click('dialog.kzdlg [type=button]');

  // A link shared from another app (manifest share_target): the same form, filled in.
  const man = await A.ev(`return (await fetch('/manifest.webmanifest')).json()`);
  check(man.share_target?.action === '/liedjes' && man.share_target.params.url === 'vurl', 'share: the manifest takes links from other apps', man.share_target);
  await A.go(`/liedjes?vtext=${encodeURIComponent('Sterrenstof by De Kometen https://example.com/ster')}`);
  const shared = await A.until(`const d=document.querySelector('dialog.kzdlg[open]');return d&&{t:d.querySelector('[name=title]').value,a:d.querySelector('[name=artist]').value,l:d.querySelector('[name=link]').value}`);
  check(shared && shared.t === 'Sterrenstof' && shared.a === 'De Kometen' && shared.l === 'https://example.com/ster', 'share: title, artist and link filled in', shared);
  await A.click('dialog.kzdlg [type=button]');

  // ---- Bas, that evening at the laptop: Vandaag → Luister en stem ----
  await B.size(1440, 900);
  await B.go('/');
  const row = `[...document.querySelectorAll('#vToday a.trow')].find(a=>a.textContent.includes('Luister en stem: Vlinder'))`;
  const r = await B.until(`const a=${row};return a&&{href:a.getAttribute('href'),inline:!!a.querySelector('[data-v]')}`, 10000);
  check(r && /\/liedjes\/\d+\?luister=1$/.test(r.href) && !r.inline, 'Vandaag: "Luister en stem" opens the song, no Ja/Nee without listening', r);
  // A link that is not YouTube or Spotify opens outside; keep the runner offline and note it.
  await B.ev(`window.open=(u)=>{window.__opened=u;return null}`);
  await B.ev(`${row}.click()`);
  check(await B.until(`return location.pathname.endsWith('/liedjes/${vl.id}')&&!location.search.includes('luister')&&!!document.querySelector('#sKiezen .kzcard')&&window.__opened==='https://example.com/vlinder'`), 'Vandaag: the song page opens and the music starts (Luisteren, one tap)');
  const order = await B.ev(`const c=document.querySelector('#sKiezen .kzcard'),l=c.querySelector('[data-kz=listen]'),v=c.querySelector('[data-kz-vote]');return !!l&&!!v&&!!(l.compareDocumentPosition(v)&Node.DOCUMENT_POSITION_FOLLOWING)`);
  check(order, 'card: Luisteren comes before the reactions');
  if (shots) await B.shot(`${shots}/k38-card-1440.png`);
  await B.click('#sKiezen [data-kz-vote=ja]');
  check(await B.until(`const w=document.querySelector('#sKiezen .tkbarw')?.textContent.replace(/\\s+/g,' ');return /Ja 1/.test(w)&&/Nog niet 1/.test(w)&&document.querySelector('#sKiezen [data-kz-vote=ja]').getAttribute('aria-pressed')==='true'`), 'card: Bas reacts on the song; the tally says who is still to come');
  await B.click('#sKiezen [data-kz=talk]');
  check(await B.until(`return document.querySelector('#inspB .tkh')?.textContent.includes('Vlinder')&&!!document.querySelector('#inspB .tkconv')`), 'card: Gesprek opens the song\'s conversation');
  // Sanne sees it live; both say ja: Naar Uitzoeken.
  await A.go(`/liedjes/${vl.id}`);
  await A.until(`return !!document.querySelector('#sKiezen [data-kz-vote=ja]')`);
  await A.click('#sKiezen [data-kz-vote=ja]');
  check(await A.until(`return !!document.querySelector('#sKiezen [data-kz=apply]')`), 'card: accepted, Naar Uitzoeken offered');
  await A.click('#sKiezen [data-kz=apply]');
  check(await A.until(`return (await (await fetch('/api/songs/${vl.id}')).json()).status==='uitzoeken'&&document.getElementById('sKiezen').hidden`), 'decision: Uitzoeken, the card goes');

  // ---- Later: the band stops playing Zonlied. One tap on the status chip. ----
  await A.go(`/liedjes/${zon.id}`);
  await A.until(`return !document.getElementById('sState').hidden`);
  await A.click('#sState');
  check(await A.until(`return !!document.querySelector('.smenu [data-status=nietmeer]')`), 'Niet meer: one tap on the status chip offers it');
  await A.click('.smenu [data-status=nietmeer]');
  check(await A.until(`return (await (await fetch('/api/songs/${zon.id}')).json()).status==='nietmeer'`), 'Niet meer: set');
  // Not offered for a setlist.
  await A.go('/setlijsten');
  await A.click('#lNew'); await A.until(`return !!document.getElementById('lName')`);
  await A.type('#lName', 'Zaterdag');
  await A.click('#lAdd'); await A.type('#lAdd', 'lied');
  const offered = await A.until(`const t=[...document.querySelectorAll('#lAddRes [data-add] b')].map(b=>b.textContent);return t.length&&t`);
  check(offered && offered.includes('Regenlied') && !offered.includes('Zonlied'), 'Niet meer: the setlist picker leaves it out (Regenlied still offered)', offered);
  check(!(await call(A, 'GET', '/api/songs')).j.some(s => s.id === zon.id), 'Niet meer: no picker list (/api/songs) has it');
  // Liedjes keeps it: under its own filter, and a search finds it.
  await A.go('/liedjes');
  await A.until(`return !!document.querySelector('#sFilter [data-f]')`);
  check(await A.ev(`return !document.querySelector('#sList [data-k="b${zon.id}"]')`), 'Liedjes: Alle leaves it out');
  await A.click('#sFilter [data-f=nietmeer]');
  check(await A.until(`return !!document.querySelector('#sList [data-k="b${zon.id}"] .stw[data-st=nietmeer]')`), 'Liedjes: the Niet meer filter shows it, with its status');
  await A.click('#sFilter [data-f=""]');
  await A.type('#sFind', 'Zonlied');
  check(await A.until(`return !!document.querySelector('#sList [data-k="b${zon.id}"]')`), 'Liedjes: searching finds it ("speelden we dat vroeger niet?")');
  // Back: from the row's ⋯ (Status first; the status word itself is a quiet label, S53), to where it was.
  await A.click(`#sList [data-song-menu="${zon.id}"]`);
  await A.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(b=>b.textContent.startsWith('Klaar'))`);
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Klaar')).click()`);
  check(await A.until(`return (await (await fetch('/api/songs')).json()).some(s=>s.id===${zon.id}&&s.status==='klaar')`), 'Niet meer: reversible in one tap');
} catch (e) { finish(e) }
finish();
