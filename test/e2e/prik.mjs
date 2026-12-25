// Browser test of Datum prikken with one group link (G18, UX §4ba).
// - Jo (organiser, 390) opens Datum prikken in the Agenda: the filters over
//   the planner's answers (avond only, at least 1 can) leave three dates, a
//   tap leaves one out, Klaar, Naar de groepsapp: the text as it lands in
//   the chat (lettered dates, silence line, link; no deadline unless one is
//   set) in ≤ 6 taps; no Waarvoor, Begintijd or Plek in the form (S43);
// - a signed-out visitor opens the link: only first names and those dates,
//   the generic preview card; a tap answers at once, no name question
//   (S43), marked via de groepslink; the planner's cycle; Alles kan;
// - without JavaScript a tap still saves (form post);
// - Pim signed in: his row first, sees via de groepslink, corrects it with
//   one tap; his tap on Noor's row is marked door Pim;
// - the round card's ⋯ has no Nieuwe link, and Verlengen and Stoppen only
//   for a round with a deadline;
// - Jo chooses at the card with a start time and place: the date is
//   planned with them, the result line for the chat, the link ends;
// - Opnieuw delen (G19): on a round where Noor's row is still empty, the
//   card's Opnieuw delen opens the filters over the round's own dates
//   (minimaal 1 drops a date nobody can), Delen hands the re-paste to the
//   share sheet in two taps (only Noor, only the dates still shared with
//   their own letters); the link page asks only those; answers on the date
//   that left stay in the planner; nobody missing, no button.
// - S46: the admin pauses the band: the group link and the personal link
//   read (count, marks) but offer no answer and say why; a tap from a page
//   opened before the pause is refused with that reason and saves nothing;
//   a band fenced for a move says it is moving; active again, taps work.
// - G21: tonight's rehearsal page (De dag) shows the open round with
//   QR-code tonen, one tap to a large QR of the group link; a gig shows
//   none; the round's Delen sheet has the same QR as a fourth way.
// usage: node test/e2e/prik.mjs <baseURL> <newBand> <direct> <direct> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW, DIR1, DIR2, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const page = opts => newPage(BASE, opts);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const W = 'de-wolven';
const pad = n => String(n).padStart(2, '0');
const now = new Date();
const nm = new Date(now.getFullYear(), now.getMonth() + 1, 1);
const MONTH = `${nm.getFullYear()}-${pad(nm.getMonth() + 1)}`;
const D = n => `${MONTH}-${pad(n)}`;
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
/** The link page is not the app shell: wait for its own grid. */
const open = async (p, path) => {
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url: BASE + path });
  await sleep(300);
  return p.until(`return document.readyState==='complete'&&!!document.getElementById('prik')`, 8000);
};
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
async function shots(p, name, sizes = [[390, 844], [1440, 900]], after) {
  if (!SHOTS) return;
  for (const [w, h] of sizes) for (const dk of [false, true]) {
    await p.size(w, h); await dark(p, dk); await sleep(250);
    if (after) await after();
    await p.shot(`${SHOTS}/prik-${name}-${w}${dk ? '-dark' : ''}.png`);
  }
  await dark(p, false);
}
/** Every button and the last row of the page or sheet can be reached (inside the viewport after scrolling). */
const reachable = (p, sel) => p.ev(`const els=[...document.querySelectorAll(${JSON.stringify(sel)})];if(!els.length)return false;const last=els[els.length-1];last.scrollIntoView({block:'nearest'});const r=last.getBoundingClientRect();return r.bottom<=innerHeight+1&&r.top>=0&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1`);

try {
  const J = await page(); await visible(J); await J.join(NEW, 'Jo Lakens');
  const P = await page(); await visible(P); await P.join(DIR1, 'Pim de Vries');
  const N = await page(); await visible(N); await N.join(DIR2, 'Noor');
  const pimId = (await call(P, 'GET', '/api/me')).j.id, jo = (await call(J, 'GET', '/api/me')).j.id;
  // What the band already said: Jo can on three evenings and one afternoon.
  for (const [d, part] of [[10, 'avond'], [11, 'avond'], [16, 'avond'], [12, 'middag']])
    await call(J, 'PUT', '/api/planner/availability', { day: D(d), part, answer: 'kan' });
  // Band content that must never reach the link page.
  await call(J, 'POST', '/api/planner/events', { day: D(20), part: 'avond', kind: 'optreden', place: 'Zaal OLIFANT', note: 'Notitie GIRAF' });

  // ---------- the organiser at 390 ----------
  await J.size(390, 844);
  await J.go(`/b/${W}/planner/${MONTH}`);
  let taps = 0;
  check(await J.until(`return !!document.querySelector('#plHead [data-a=prik]')`), 'Agenda: Delen in the planner head');
  await J.click('#plHead [data-a=prik]'); taps++;
  check(await J.until(`return document.querySelector('.prikform [data-count]')?.textContent.includes('data')`), 'the share form opens and counts the dates', await J.ev(`return document.querySelector('.prikform')?.textContent.slice(0,200)`));
  await shots(J, 'form', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  await J.click('.prikform [data-part=middag]'); taps++;
  await J.click('.prikform [data-min="1"]'); taps++;
  const three = await J.until(`const b=[...document.querySelectorAll('.prikform [data-date]')].map(x=>x.dataset.date);return b.length===3&&b.join('|')`);
  check(three === `${D(10)} avond|${D(11)} avond|${D(16)} avond`, 'filters: avond only and at least 1 can leave the three evenings Jo can', three);
  check(await J.ev(`return document.querySelector('.prikform [data-minout]').textContent==='1'&&document.querySelector('.prikform [data-count]').textContent==='3 data'`), 'the form says 3 data, minimum 1');
  check(await J.ev(`const f=document.querySelector('.prikform');return f.querySelector('[name=deadline]').value===''&&!f.querySelector('[name=deadline]').required`), 'Graag antwoord vóór is optional and empty by default');
  check(await J.ev(`const f=document.querySelector('.prikform');return !f.querySelector('[name=start],[name=place],[data-kind]')`), 'no Waarvoor, Begintijd or Plek in the share form');
  check(await J.ev(`return document.querySelector('.prikform').textContent.includes('Geen antwoord telt niet mee.')`), 'the silence line is in the form');
  await J.click(`.prikform [data-date="${D(16)} avond"]`); taps++;
  check(await J.until(`return document.querySelector('.prikform [data-count]').textContent==='2 data'&&document.querySelector('.prikform [data-date="${D(16)} avond"]').getAttribute('aria-pressed')==='false'`), 'a tap leaves a date out (struck, not counted)');
  check(await reachable(J, '.prikform .dlga .pri'), '390: Klaar is reachable');
  await J.ev(`window.__shared=null;navigator.share=async d=>{window.__shared=d}`);
  await J.click('.prikform [data-done]'); taps++;
  check(await J.until(`return !!document.getElementById('prikText')`), 'Klaar saves the round and shows the text for the group app');
  await shots(J, 'shared', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  await J.click('.prikform [data-share]'); taps++;
  const shared = await J.until(`return window.__shared`);
  const text = shared?.text ?? '';
  const link = (text.match(/\/prik\/[A-Za-z0-9_-]+/) || [''])[0];
  check(/welke dagen kun je\?/.test(text) && /\nA \S+ 10 \S+ avond\n/.test(text) && /\nB \S+ 11 \S+ avond\n/.test(text) && !/16/.test(text.split('\n').slice(1, 3).join(' ')) && text.includes('\nGeen antwoord telt niet mee.\n') && !/vóór/.test(text) && link, 'the share sheet gets the lettered dates, the silence line and the link; no deadline line without a deadline', text);
  check(taps <= 6, `leider-datum-prikken: ${taps} taps from the Agenda to shared`, taps);
  console.log('---- shared text ----\n' + text + '\n---------------------');
  if (SHOTS) (await import('node:fs')).writeFileSync(`${SHOTS}/prik-shared-text.txt`, text);
  // (b) A personal link for one member: names them, its own link.
  await J.click('.prikform [data-way=persoon]');
  await J.until(`return !!document.querySelector('.prikform [data-who]:not([hidden]) button')`);
  await J.ev(`[...document.querySelectorAll('.prikform [data-who] button')].find(b=>b.textContent.trim()==='Noor').click()`);
  const ptext = await J.until(`const t=document.getElementById('prikText').textContent;return t.startsWith('Hey Noor')&&t.includes('/prik/')&&t`);
  const plink = ((ptext || '').match(/\/prik\/[A-Za-z0-9_-]+/) || [''])[0];
  check(plink && plink !== link && /\nA \S+ 10 \S+ avond\n/.test(ptext) && !ptext.includes('Geen antwoord telt niet mee.'), 'Persoonlijke link: a text that names Noor, with her own link, without the silence line', ptext);
  await shots(J, 'personal', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  // (c) Only text: no link, the whole band, replies with the letters.
  await J.click('.prikform [data-way=tekst]');
  const ttext = await J.until(`const t=document.getElementById('prikText').textContent;return t.startsWith('Hey, wie kan er op deze dagen?')&&t`);
  check(ttext && !/https?:|\/prik\//.test(ttext) && ttext.includes('Geen antwoord telt niet mee.') && /letters/.test(ttext), 'Alleen tekst: the dates and the silence line without a link', ttext);
  await J.ev(`window.__shared=null`);
  await J.click('.prikform [data-share]');
  check((await J.until(`return window.__shared?.text`)) === ttext, 'Delen hands the plain text to the share sheet');
  await shots(J, 'plain', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  if (SHOTS) (await import('node:fs')).writeFileSync(`${SHOTS}/prik-other-texts.txt`, ptext + '\n\n' + ttext);
  await J.ev(`document.querySelector('.prikform [data-close]')?.click()`);
  check(await J.until(`return document.querySelector('#plPrik .prikcard')?.textContent.includes('1 van 3 ingevuld')`), 'the round card on the planner: 1 van 3 ingevuld (Jo\'s answers were already in the planner)');
  check(await J.ev(`return !document.querySelector('#plPrik .prikcard').textContent.includes('vóór')`), 'the card names no deadline when there is none');
  // The round menu: no Nieuwe link; no Verlengen or Stoppen without a deadline.
  await J.click('#plPrik [data-prik=more]');
  const menu1 = await J.until(`const m=document.querySelector('.pop.ctx');return m&&[...m.querySelectorAll('[role=menuitem]')].map(b=>b.textContent.trim()).join('|')`);
  check(menu1 && /Invullen/.test(menu1) && /Kiezen/.test(menu1) && !/Nieuwe link|Verlengen|Stoppen/.test(menu1), 'round ⋯ without a deadline: Invullen and Kiezen only', menu1);
  await J.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.querySelector('.pop.ctx')?.remove()`); await sleep(300);
  // A round with a deadline keeps Verlengen and Stoppen (still no Nieuwe link).
  const dl = await call(J, 'POST', '/api/planner/rounds', { title: 'Repetitie later', deadline: D(5), options: [{ day: D(25), part: 'avond' }] });
  check(dl.status === 201 && dl.j.deadline === D(5), 'a round with a deadline is saved', dl.status);
  await J.go(`/b/${W}/planner/${MONTH}`);
  await J.until(`return document.querySelectorAll('#plPrik .prikcard').length===2`);
  await J.click(`#plPrik .prikcard[data-round="${dl.j.id}"] [data-prik=more]`);
  const menu2 = await J.until(`const m=document.querySelector('.pop.ctx');return m&&[...m.querySelectorAll('[role=menuitem]')].map(b=>b.textContent.trim()).join('|')`);
  check(menu2 && /Verlengen/.test(menu2) && /Stoppen/.test(menu2) && !/Nieuwe link/.test(menu2), 'round ⋯ with a deadline: Verlengen and Stoppen, no Nieuwe link', menu2);
  await J.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Stoppen')).click()`);
  await J.until(`return [...document.querySelectorAll('dialog[open] button.pri')].some(b=>b.textContent.includes('Ronde stoppen'))`);
  await J.ev(`[...document.querySelectorAll('dialog[open] button.pri')].find(b=>b.textContent.includes('Ronde stoppen')).click()`);
  check(await J.until(`return document.querySelectorAll('#plPrik .prikcard').length===1`), 'Stoppen ends the round with a deadline');

  // ---------- the crawler and the signed-out page ----------
  const crawl = await (await fetch(BASE + link, { headers: { 'User-Agent': 'WhatsApp/2.23', 'Accept-Language': 'nl' } })).text();
  const og = (crawl.match(/og:title" content="([^"]*)"/) || [])[1];
  check(og === 'Datum prikken · Akkoord' && !/Wolven|OLIFANT|GIRAF|Lakens/.test(crawl), 'the preview card is generic: no band, other dates or surnames', og);
  const V = await page(); await visible(V);
  await V.size(390, 844);
  check(await open(V, link), 'a signed-out visitor opens the group link');
  const vt = await V.ev(`return document.body.innerText`);
  check(!/Wolven|OLIFANT|GIRAF|Lakens|de Vries/.test(vt) && /Jo/.test(vt) && /Noor/.test(vt) && /Pim/.test(vt) && vt.includes('1 van 3 ingevuld'), 'the page shows first names and the count, no band content', vt.slice(0, 300));
  check(await V.ev(`return document.querySelectorAll('#prikGrid thead th[scope=col]').length===2&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1`), '390: two date columns, no sideways scroll');
  check(await V.ev(`const a=document.getElementById('prikPrivacy');return a?.getAttribute('href')==='/privacy'&&a.textContent==='Privacy'&&a.offsetWidth>0`), 'S89: the round link page links to /privacy');
  await shots(V, 'link', [[390, 844], [1440, 900]]);
  await V.size(390, 844);
  // Tap Pim's A: answered at once, no name question (S43).
  const cell = (m, i) => `#prikGrid tr[data-member="${m}"] td:nth-child(${i + 2}) button`;
  check(await V.ev(`return !document.querySelector('#prikWho')&&!document.body.innerText.includes('Wie vult er in?')`), 'the grid comes first: no Wie vult er in?');
  await V.click(cell(pimId, 0));
  check(await V.until(`const c=document.querySelector('${cell(pimId, 0)}');return c&&c.classList.contains('a-kan')&&c.textContent.includes('via de groepslink')`), "Pim's A: kan, via de groepslink, at the first tap");
  check(await V.ev(`return document.getElementById('prikSaved').textContent==='Opgeslagen'&&!document.getElementById('prikWho')&&!document.getElementById('prikWhoLine')`), 'Opgeslagen, and no question afterwards either');
  // Jo's own answers from the planner are there, marked zelf.
  check(await V.ev(`return document.querySelector('${cell(jo, 1)}').classList.contains('a-kan')&&document.querySelector('${cell(jo, 1)}').textContent.includes('zelf')`), "Jo's planner answer shows in the grid, zelf");
  // Noor's own row: Alles kan, as herself.
  const noorId = await V.ev(`return +[...document.querySelectorAll('#prikGrid tr[data-member]')].find(r=>r.querySelector('td.n b').textContent==='Noor').dataset.member`);
  // The planner's cycle on Noor's A: no answer → kan → misschien.
  await V.click(cell(noorId, 0));
  await V.until(`return document.querySelector('${cell(noorId, 0)}')?.classList.contains('a-kan')`);
  await V.click(cell(noorId, 0));
  check(await V.until(`return document.querySelector('${cell(noorId, 0)}')?.classList.contains('a-misschien')`), "the planner's cycle: no answer → kan → misschien");
  await V.click(`#prikGrid tr[data-member="${noorId}"] .all`);
  check(await V.until(`return [...document.querySelectorAll('#prikGrid tr[data-member="${noorId}"] .cell')].every(c=>c.classList.contains('a-kan')&&c.textContent.includes('via de groepslink'))`), "Noor's row: Alles kan, marked via de groepslink");
  check(await V.ev(`return document.body.innerText.includes('3 van 3 ingevuld')`), 'the count: 3 van 3 ingevuld');
  await shots(V, 'filled', [[390, 844], [1440, 900]]);

  // ---------- without JavaScript ----------
  const X = await page(); await X.send('Emulation.setScriptExecutionDisabled', { value: true });
  await X.size(390, 844);
  await X.send('Page.navigate', { url: BASE + link }); await sleep(800);
  /** A real mouse click on an element of a page without script (CDP DOM + Input). */
  const realClick = async (p, sel) => {
    const { root } = await p.send('DOM.getDocument');
    const { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
    if (!nodeId) return false;
    await p.send('DOM.scrollIntoViewIfNeeded', { nodeId });
    const { model } = await p.send('DOM.getBoxModel', { nodeId });
    const [x1, y1, , , x3, y3] = model.content, x = (x1 + x3) / 2, y = (y1 + y3) / 2;
    for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    return true;
  };
  await realClick(X, cell(pimId, 1)); await sleep(900);
  check(await X.ev(`return location.search===''&&!document.getElementById('prikWho')&&document.querySelector('${cell(pimId, 1)}').classList.contains('a-kan')`), 'without script: the tap posts the form, the answer is saved and the page reloads with it');
  const pB = (await call(P, 'GET', `/api/planner?from=${D(11)}&to=${D(11)}`)).j.availability.find(a => a.member === pimId && a.part === 'avond');
  check(pB?.answer === 'kan' && pB.by === -1, "the form post stored Pim's B: kan, via the link", pB);

  // ---------- Pim, signed in ----------
  const pA = (await call(P, 'GET', `/api/planner?from=${D(10)}&to=${D(10)}`)).j.availability.find(a => a.member === pimId && a.part === 'avond');
  check(pA?.answer === 'kan' && pA.by === -1, 'Pim\'s planner has the answer, via de groepslink', pA);
  await P.size(390, 844);
  check(await open(P, link), 'Pim opens the link signed in');
  check(await P.ev(`const r=document.querySelector('#prikGrid tbody tr');return r.id==='prikMe'&&r.textContent.includes('(jij)')&&!document.getElementById('prikWho')`), 'his row is first, marked (jij), no question');
  check(await P.ev(`return document.querySelector('#prikMe td:nth-child(2) .cell').textContent.includes('via de groepslink')`), 'he sees via de groepslink on his A');
  await shots(P, 'member', [[390, 844], [1440, 900]]);
  await P.size(390, 844);
  await P.click('#prikMe td:nth-child(2) .cell');
  check(await P.until(`const c=document.querySelector('#prikMe td:nth-child(2) .cell');return c.classList.contains('a-misschien')&&c.textContent.includes('zelf')`), 'one tap corrects it: misschien, his own');
  const pA2 = (await call(P, 'GET', `/api/planner?from=${D(10)}&to=${D(10)}`)).j.availability.find(a => a.member === pimId && a.part === 'avond');
  check(pA2?.answer === 'misschien' && !pA2.by, 'the planner: his own answer now', pA2);
  // Pim taps Noor's B: he is known, so it says door Pim.
  await P.click(cell(noorId, 1));
  check(await P.until(`const c=document.querySelector('${cell(noorId, 1)}');return c&&c.textContent.includes('door Pim')`), 'signed in, a tap on someone else\'s row is marked door Pim');
  // Overwriting his own answer from the link asks first.
  await open(V, link);
  await V.click(cell(pimId, 0));
  check(await V.until(`return document.getElementById('prikConfirm')?.textContent.includes('Pim vulde dit zelf in. Toch wijzigen?')`), 'another device: Toch wijzigen? before overwriting Pim\'s own answer');
  await V.click('#prikNo');
  await sleep(400);

  // ---------- Noor's personal link, signed out ----------
  const NP = await page(); await visible(NP); await NP.size(390, 844);
  check(await open(NP, plink), 'the personal link opens without sign-in');
  check(await NP.ev(`const rows=document.querySelectorAll('#prikGrid tbody tr');return rows.length===1&&rows[0].textContent.includes('Noor')&&rows[0].id==='prikMe'`), 'only Noor\'s row, marked as hers');
  await shots(NP, 'personallink', [[390, 844], [1440, 900]]);
  await NP.size(390, 844);
  const npBefore = await NP.ev(`return document.querySelector('#prikMe td:nth-child(3) .cell').className`);
  await NP.click('#prikMe td:nth-child(3) .cell');
  check(await NP.until(`const c=document.querySelector('#prikMe td:nth-child(3) .cell');return c.className!==${JSON.stringify(npBefore)}&&c.textContent.includes('zelf')&&!document.getElementById('prikWho')`), 'a tap on the personal link is her own answer, no question', npBefore);

  // ---------- S46: a read-only band: the link reads, takes no answer ----------
  const ws = (await call(J, 'GET', '/api/me')).j.workspace.id;
  const S = await page(); await visible(S); await S.size(390, 844);
  check(await open(S, link), 'S46: a page opened before the pause');
  const pausedPage = async (p, why, tag) => {
    const t = await p.ev(`const b=document.getElementById('prikPaused');return b?b.innerText:''`);
    check(t.includes('Invullen kan nu even niet') && t.includes(why), `S46 ${tag}: the notice says answering is paused and why`, t);
    check(await p.ev(`return !document.querySelector('#prikGrid button')&&!document.body.innerText.includes('Tik op een vakje')&&document.querySelectorAll('#prikGrid .cell').length>0&&/ingevuld/.test(document.getElementById('prikCount').textContent)`), `S46 ${tag}: the grid and count show, no answer button or how-to`);
    check(!(await p.ev(`return document.body.innerText`)).includes('PAUW'), `S46 ${tag}: the admin's note stays off the link page`);
    check(await p.ev(`return [...document.querySelectorAll('#prikGrid span.cell')].every(c=>{const s=getComputedStyle(c);return s.borderTopColor==='rgba(0, 0, 0, 0)'&&s.cursor!=='pointer'})`), `S46 ${tag}: the cells look flat, not tappable (no border, no pointer)`);
  };
  const before46 = JSON.stringify((await call(J, 'GET', `/api/planner?from=${D(10)}&to=${D(11)}`)).j.availability);
  cli('band', '-id', String(ws), '-pause', '-note', 'Notitie PAUW');
  check(await open(V, link), 'S46: the group link opens on a paused band');
  await pausedPage(V, 'De band is alleen-lezen', 'paused group link');
  await shots(V, 'paused', [[390, 844], [1440, 900]]);
  await V.size(390, 844);
  check(await open(NP, plink), 'S46: the personal link opens on a paused band');
  await pausedPage(NP, 'De band is alleen-lezen', 'paused personal link');
  // The stale page still has buttons: its tap is refused, with the reason.
  await S.click(cell(pimId, 1));
  check(await S.until(`return document.getElementById('prikNotSaved')?.textContent==='Je antwoord is niet opgeslagen.'&&document.getElementById('prikPaused').innerText.includes('De band is alleen-lezen')`), 'S46: a tap from a page opened before the pause: niet opgeslagen, with the reason');
  check(await S.ev(`return !document.querySelector('#prikGrid button')&&document.getElementById('prikSaved').textContent===''`), 'S46: after the refused tap the page offers no answers and no Opgeslagen');
  await shots(S, 'refused', [[390, 844], [1440, 900]]);
  const after46 = JSON.stringify((await call(J, 'GET', `/api/planner?from=${D(10)}&to=${D(11)}`)).j.availability);
  check(after46 === before46, 'S46: the refused tap saved nothing', { before46, after46 });
  // A band fenced for a move (V10): it says the band is moving.
  cli('band', '-id', String(ws), '-unpause');
  sql(`UPDATE workspaces SET status='readonly', status_reason='move' WHERE id=${ws}`);
  sql(`INSERT INTO band_moves(move, role, workspace_id, state, peer_origin) VALUES ('${'c'.repeat(32)}', 'source', ${ws}, 'fenced', 'https://nieuw.example')`);
  check(await open(V, link), 'S46: the group link opens on a band fenced for a move');
  await pausedPage(V, 'De band verhuist', 'moving');
  await shots(V, 'moving', [[390, 844], [1440, 900]]);
  await V.size(390, 844);
  sql(`DELETE FROM band_moves WHERE workspace_id=${ws}`);
  cli('band', '-id', String(ws), '-unpause');
  check(await open(V, link), 'S46: active again');
  check(await V.ev(`return !document.getElementById('prikPaused')&&document.querySelectorAll('#prikGrid button').length>0`), 'S46: active again, the link offers answers');
  // ---------- at the rehearsal: the round's QR (G21) ----------
  // Tonight's rehearsal page opens on De dag; while a round is open it shows
  // the round with QR-code tonen, and the QR holds the group link.
  const td = new Date(), today = `${td.getFullYear()}-${pad(td.getMonth() + 1)}-${pad(td.getDate())}`;
  const reh = (await call(J, 'POST', '/api/planner/events', { day: today, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'Oefenhok Noord' })).j;
  await J.size(390, 844);
  await J.go(`/afspraak/${reh.id}`);
  check(await J.until(`const c=document.getElementById('afPrik');return !!c&&!c.closest('[hidden]')&&c.textContent.includes('Repetitie')&&c.textContent.includes('ingevuld')&&!!c.querySelector('[data-prik=qr]')`, 8000), 'the rehearsal page (De dag) shows the open round with QR-code tonen', await J.ev(`return document.getElementById('afPrik')?.textContent ?? 'no card'`));
  check(await J.ev(`return document.querySelectorAll('#afPrik [data-prik]').length===1`), 'the card has one action: QR-code tonen');
  await shots(J, 'rehearsalcard', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  await J.click('#afPrik [data-prik=qr]');
  check(await J.until(`const q=document.querySelector('dialog[open] .prikqr');return !!q&&!!q.querySelector('svg path')&&q.dataset.url===location.origin+${JSON.stringify(link)}`), 'one tap: a large QR of the group link', await J.ev(`return document.querySelector('dialog[open] .prikqr')?.dataset.url`));
  check(await J.ev(`const s=document.querySelector('dialog[open] .prikqr svg').getBoundingClientRect();return s.width>=300&&s.right<=innerWidth&&document.querySelector('dialog[open]').textContent.includes('Geen app of inloggen nodig')`), '390: the QR is at least 300 px wide, inside the screen, with the no-app line', await J.ev(`return document.querySelector('dialog[open] .prikqr svg')?.getBoundingClientRect().width`));
  await shots(J, 'qr', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  check(await reachable(J, 'dialog[open] .dlga button'), '390: Klaar under the QR is reachable');
  await J.ev(`document.querySelector('dialog[open] .dlga button').click()`);
  check(await J.until(`return !document.querySelector('dialog[open] .prikqr')`), 'Klaar closes the QR');
  // A gig tonight shows no round card.
  const gigT = (await call(J, 'POST', '/api/planner/events', { day: today, part: 'middag', kind: 'optreden', state: 'bevestigd', start: '15:00', place: 'Zaal OLIFANT' })).j;
  await J.go(`/afspraak/${gigT.id}`);
  await J.until(`return document.getElementById('vAfspraak')?.classList.contains('active')&&!!document.querySelector('#vAfspraak .afcols')`);
  await sleep(800);
  check(await J.ev(`return !document.getElementById('afPrik')||!!document.getElementById('afPrik').closest('[hidden]')`), 'a gig\'s page shows no round card');
  // The round's Delen sheet: a fourth way, QR-code, with the same QR and no Delen button.
  await J.go(`/b/${W}/planner/${MONTH}`);
  await J.until(`return !!document.querySelector('#plPrik .prikcard [data-prik=share]')`);
  await J.click('#plPrik .prikcard [data-prik=share]');
  await J.until(`return !!document.querySelector('.prikform [data-way=qr]')`);
  await J.click('.prikform [data-way=qr]');
  check(await J.until(`const f=document.querySelector('.prikform');const q=f.querySelector('.prikqr');return !!q&&q.dataset.url===location.origin+${JSON.stringify(link)}&&f.querySelector('#prikText').hidden&&f.querySelector('[data-share]').hidden`), 'Delen → QR-code: the group link\'s QR, no text and no Delen button');
  await shots(J, 'shareqr', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  await J.click('.prikform [data-way=groep]');
  check(await J.until(`const f=document.querySelector('.prikform');return !f.querySelector('.prikqr')&&!f.querySelector('#prikText').hidden&&!f.querySelector('[data-share]').hidden`), 'back to Groepslink: the text and Delen again');
  await J.ev(`document.querySelector('.prikform [data-close]')?.click()`);
  await sleep(300);

  // ---------- the app: grid and Kiezen ----------
  await J.go(`/b/${W}/planner/${MONTH}`);
  check(await J.until(`return document.querySelector('#plPrik .prikcard')?.textContent.includes('3 van 3 ingevuld')`), 'the card updates: 3 van 3 ingevuld');
  await J.click('#plPrik [data-prik=grid]');
  check(await J.until(`return document.querySelectorAll('#prikAppGrid tbody tr').length===3&&document.querySelector('#prikAppGrid tbody tr').classList.contains('me')`), 'Invullen: the same grid in the app, Jo\'s row first');
  check(await J.ev(`return document.querySelectorAll('.prikgrid .rank li').length===2&&/^[AB] /.test(document.querySelector('.prikgrid .rank li').textContent)`), 'the standing ranks the given answers');
  await shots(J, 'appgrid', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  check(await reachable(J, '.prikgrid .dlga button'), '390: the grid sheet\'s last button is reachable');
  await J.ev(`document.querySelector('.prikgrid [data-close]').click()`);
  await sleep(300);
  await J.click('#plPrik [data-prik=more]');
  await J.until(`return !!document.querySelector('.pop.ctx')`);
  await J.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Kiezen')).click()`);
  check(await J.until(`return document.querySelectorAll('.prikform [name=opt]').length===2`), 'Kiezen lists the dates by standing');
  await shots(J, 'choose', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  check(await J.ev(`return !!document.querySelector('.prikform [name=start]')&&!!document.querySelector('.prikform [name=place]')`), 'Kiezen asks the start time and place');
  await J.ev(`const s=document.querySelector('.prikform [name=start]'),p=document.querySelector('.prikform [name=place]');s.value='20:00';p.value='Oefenhok Noord'`);
  await J.ev(`document.querySelector('.prikform [data-go]').click()`);
  const result = await J.until(`return document.getElementById('prikResult')?.textContent`);
  check(/^Het wordt \S+ 1[01] \S+, avond\. \d van 3 kunnen\.$/.test(result || ''), 'Uitslag voor de groepsapp: the chosen date and how many can', result);
  await shots(J, 'result', [[390, 844], [1440, 900]]);
  const ev = (await call(J, 'GET', `/api/planner?from=${D(10)}&to=${D(11)}`)).j.events.filter(e => e.state === 'bevestigd');
  check(ev.length === 1 && ev[0].start === '20:00' && ev[0].place === 'Oefenhok Noord', 'the chosen date is in the agenda, confirmed, with the start and place given at Kiezen', ev);
  const gone = await fetch(BASE + link);
  check(gone.status === 404, 'after Kiezen the link no longer works', gone.status);

  // ---------- Opnieuw delen (G19): a few days later, Noor still has not answered ----------
  const again = await call(J, 'POST', '/api/planner/rounds', { title: 'Repetitie eind', deadline: D(5), options: [{ day: D(22), part: 'avond' }, { day: D(23), part: 'avond' }, { day: D(24), part: 'avond' }] });
  check(again.status === 201, 'a second round with three evenings', again.status);
  for (const [p, d, a] of [[J, 22, 'kan'], [J, 24, 'kan'], [P, 22, 'kan'], [P, 23, 'niet']])
    await call(p, 'PUT', '/api/planner/availability', { day: D(d), part: 'avond', answer: a });
  await J.size(390, 844);
  await J.go(`/b/${W}/planner/${MONTH}`);
  const card = `#plPrik .prikcard[data-round="${again.j.id}"]`;
  check(await J.until(`return !!document.querySelector('${card} [data-prik=again]')`), 'the round card offers Opnieuw delen while Noor\'s row is empty');
  check(await J.ev(`const t=[...document.querySelectorAll('${card} .acts button')].map(b=>Math.round(b.getBoundingClientRect().top));return t.length===4&&t.every(x=>x===t[0])`), '390: Invullen, Opnieuw delen, Delen and ⋯ fit one row on the card');
  await shots(J, 'againcard', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  let atap = 0;
  await J.click(`${card} [data-prik=again]`); atap++;
  check(await J.until(`return document.querySelectorAll('.prikform [data-opt]').length===3&&document.getElementById('prikAgainText')?.textContent.includes('Nog 1 te gaan: Noor.')`), 'Opnieuw delen: the round\'s three dates and the re-paste naming Noor', await J.ev(`return document.querySelector('.prikform')?.textContent.slice(0,300)`));
  check(await J.ev(`const f=document.querySelector('.prikform');return f.querySelector('[data-minout]').textContent==='geen filter'&&!f.querySelector('[name=from],[name=to],[name=deadline],[data-part]')`), 'the form has only the filters over the round\'s answers (no range, day parts or deadline)');
  // At least 1 can: C (only Pim's kan niet) no longer passes.
  await J.click('.prikform [data-min="1"]');
  const cOpt = again.j.options[1].id;
  check(await J.until(`const b=document.querySelector('.prikform [data-opt="${cOpt}"]');return b.disabled&&b.getAttribute('aria-pressed')==='false'&&b.textContent.includes('valt af door je filter')&&document.querySelector('.prikform [data-count]').textContent==='2 van 3 data gaan mee'`), 'minimaal 1: B falls out with its reason, 2 van 3 data gaan mee');
  await shots(J, 'again', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  check(await reachable(J, '.prikform .dlga .pri'), '390: Delen is reachable in Opnieuw delen');
  await J.ev(`window.__shared=null;navigator.share=async d=>{window.__shared=d}`);
  await J.click('.prikform [data-share]'); atap++;
  const atext = await J.until(`return window.__shared?.text`);
  check(/^Nog 1 te gaan: Noor\.\nOpen: A \S+ 22 \S+ avond, C \S+ 24 \S+ avond\.\nVóór \S+ 5 \S+ → \S+\/prik\/[A-Za-z0-9_-]+$/.test(atext || '') && !/Jo|Pim/.test(atext), 'the share sheet gets the re-paste: only Noor, only A and C with their own letters, the deadline and the link', atext);
  check(atap <= 2, `leider-herinner-groepsapp: ${atap} taps from the round card to the share sheet`, atap);
  if (SHOTS) (await import('node:fs')).writeFileSync(`${SHOTS}/prik-again-text.txt`, atext || '');
  const alink = ((atext || '').match(/\/prik\/[A-Za-z0-9_-]+/) || [''])[0];
  check(alink === again.j.link, 'the same link as the first share');
  check(await J.until(`return !document.querySelector('.prikform')&&document.querySelector('${card}')?.textContent.includes('2 van 3 ingevuld')`), 'the sheet closes; the card counts the rows on the dates still shared');
  // The link page asks only A and C; Pim's kan niet on the date that left stays in the planner.
  const V2 = await page(); await visible(V2); await V2.size(390, 844);
  check(await open(V2, alink), 'the link opens after Opnieuw delen');
  const cols = await V2.ev(`return [...document.querySelectorAll('#prikGrid thead th[scope=col] .l')].map(x=>x.textContent).join('')`);
  check(cols === 'AC', 'the link page asks only A and C, with their letters', cols);
  const pC = (await call(P, 'GET', `/api/planner?from=${D(23)}&to=${D(23)}`)).j.availability.find(a => a.member === pimId && a.part === 'avond');
  check(pC?.answer === 'niet', "Pim's answer on the date that left stays in the planner", pC);
  // Once everyone answered, the card no longer offers it.
  await call(N, 'PUT', '/api/planner/availability', { day: D(22), part: 'avond', answer: 'misschien' });
  await J.go(`/b/${W}/planner/${MONTH}`);
  check(await J.until(`return document.querySelector('${card}')?.textContent.includes('3 van 3 ingevuld')&&!document.querySelector('${card} [data-prik=again]')`), 'nobody missing: no Opnieuw delen on the card');

  // ---------- M26 (leader 25 Dec 2026: "Voorstel wordt prikken") ----------
  // A lid not sure of one date asks with Prikken: a one-date round, no voorstel in the agenda;
  // a voorstel from before becomes the same round with the answers kept; the two Delen buttons say what they ask.
  await J.size(390, 844);
  await J.go(`/b/${W}/planner/${MONTH}`);
  check(await J.until(`return document.querySelector('#plHead [data-a=prik]')?.textContent.trim()==='Datum prikken'`), 'M26: the planner head button says Datum prikken');
  await J.click(`.pday[data-day="${D(26)}"] .dn`);
  await J.until(`return !!document.querySelector('#inspB .plpart[data-part=avond] [data-a=plan]')`);
  await J.click('#inspB .plpart[data-part=avond] [data-a=plan]');
  check(await J.until(`return [...document.querySelectorAll('#plForm .plstate [data-state]')].map(b=>b.textContent.trim()).join('|')==='Prikken|Optie|Bevestigd'`), "M26: a lid's new date offers Prikken in place of Voorstel");
  await J.click('#plForm [data-state=prik]');
  check(await J.ev(`const f=document.getElementById('plForm');return [f.querySelector('[name=setlist]'),f.querySelector('[name=note]'),f.querySelector('[name=repeat]')].every(x=>!x||x.offsetParent===null)&&f.querySelector('[name=place]').offsetParent!==null`), 'M26: Prikken hides what a round does not keep (setlist, note, Elke week); place and start stay');
  await J.type('#plForm [name=start]', '20:00');
  await J.type('#plForm [name=place]', 'Zaal Noord');
  await shots(J, 'm26-form', [[390, 844], [1440, 900]], () => J.ev(`document.querySelector('#plForm .plstate')?.scrollIntoView({block:'center'})`));
  await J.size(390, 844);
  await J.ev(`document.getElementById('plForm').requestSubmit()`);
  check(await J.until(`return !!document.querySelector('.prikform [data-way=groep][aria-pressed=true]')`, 8000), "M26: Prikken opens the round's share step, the group link first");
  await shots(J, 'm26-share', [[390, 844], [1440, 900]]);
  const one = ((await call(J, 'GET', '/api/planner/rounds')).j || []).find(r => r.options.length === 1 && r.options[0].day === D(26));
  check(one && one.kind === 'repetitie' && one.start === '20:00' && one.place === 'Zaal Noord' && one.options[0].part === 'avond', 'M26: one round with that one date, its start and place', one);
  check(!((await call(J, 'GET', `/api/planner?from=${D(26)}&to=${D(26)}`)).j.events || []).length, 'M26: no voorstel in the agenda');
  await J.click('.prikform [data-close]');
  // A voorstel made before (through the API here): Datum prikken on it keeps Pim's answer.
  const lv = (await call(J, 'POST', '/api/planner/events', { day: D(27), part: 'avond', kind: 'repetitie', state: 'voorstel', start: '19:30' })).j;
  await call(P, 'PUT', '/api/planner/availability', { day: D(27), part: 'avond', answer: 'kan' });
  await J.go(`/b/${W}/planner/${MONTH}`);
  await J.click(`.pday[data-day="${D(27)}"] .dn`);
  check(await J.until(`return document.querySelector('#inspB .plev [data-a=delen]')?.textContent.trim()==='Vraag wie komt'`), "M26: the date's Delen says Vraag wie komt");
  // 390: Bevestigen sits in the Kom je? bar; Datum prikken is in ⋯ under Status.
  await J.click('#inspB .plkom [data-a=manage]');
  const m26sheet = await J.until(`const m=document.querySelector('.pop.ctx');if(!m)return false;return [...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())`);
  check(Array.isArray(m26sheet) && m26sheet.some(x => x.startsWith('Datum prikken')), "M26 (390): the voorstel's ⋯ offers Datum prikken", m26sheet);
  await J.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await J.until(`return !document.querySelector('.pop.ctx')`);
  await shots(J, 'm26-voorstel', [[390, 844], [1440, 900]]);
  await J.size(1440, 900);
  check(await J.until(`const b=document.querySelector('#inspB .pldecide [data-a=toRound]');return !!b&&b.textContent.trim()==='Datum prikken'&&b.offsetWidth>0`), 'M26 (1440): the voorstel offers Datum prikken beside Bevestigen');
  await J.click('#inspB .pldecide [data-a=toRound]');
  check(await J.until(`return !!document.querySelector('.prikform [data-way=groep]')`, 8000), 'M26: Datum prikken on the voorstel opens the share step');
  const two = ((await call(J, 'GET', '/api/planner/rounds')).j || []).find(r => r.options.length === 1 && r.options[0].day === D(27));
  check(two && two.start === '19:30' && (two.cells || []).some(c => c.member === pimId && c.answer === 'kan'), "M26: the round holds the date, its start and Pim's kan", two);
  check((await call(J, 'GET', `/api/planner/events/${lv.id}`)).status === 404, 'M26: the voorstel is gone');
} catch (e) { finish(e) }
finish();
