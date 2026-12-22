// Browser test of Datum prikken with one group link (G18, UX §4ba).
// - Jo (organiser, 390) opens Datum prikken in the Agenda: the filters over
//   the planner's answers (avond only, at least 1 can) leave three dates, a
//   tap leaves one out, Klaar, Naar de groepsapp: the text as it lands in
//   the chat (lettered dates, deadline, silence line, link) in ≤ 6 taps;
// - a signed-out visitor opens the link: only first names and those dates,
//   the generic preview card; fills in Pim's row as Noor (Wie vult er in?,
//   door Noor) and Noor's own row (Alles kan, zelf); the planner's cycle;
// - without JavaScript a tap still saves (form post);
// - Pim signed in: his row first, sees door Noor, corrects it with one tap;
// - Jo chooses at the card: the date is planned, the result line for the
//   chat, the link ends.
// usage: node test/e2e/prik.mjs <baseURL> <newBand> <direct> <direct>   (see run.sh)
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW, DIR1, DIR2] = process.argv.slice(2);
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
  check(await J.ev(`const v=document.querySelector('.prikform [name=deadline]').value;return v>'${new Date().toISOString().slice(0, 10)}'&&v<'${D(10)}'`), 'Graag antwoord vóór has a default before the first date');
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
  check(/welke dagen kun je\?/.test(text) && /\nA \S+ 10 \S+ avond\n/.test(text) && /\nB \S+ 11 \S+ avond\n/.test(text) && !/16/.test(text.split('\n').slice(1, 3).join(' ')) && text.includes('Geen antwoord telt niet mee.') && link, 'the share sheet gets the lettered dates, the deadline, the silence line and the link', text);
  check(taps <= 6, `leider-datum-prikken: ${taps} taps from the Agenda to shared`, taps);
  console.log('---- shared text ----\n' + text + '\n---------------------');
  if (SHOTS) (await import('node:fs')).writeFileSync(`${SHOTS}/prik-shared-text.txt`, text);
  // (b) A personal link for one member: names them, its own link.
  await J.click('.prikform [data-way=persoon]');
  await J.until(`return !!document.querySelector('.prikform [data-who]:not([hidden]) button')`);
  await J.ev(`[...document.querySelectorAll('.prikform [data-who] button')].find(b=>b.textContent.trim()==='Noor').click()`);
  const ptext = await J.until(`const t=document.getElementById('prikText').textContent;return t.startsWith('Hey Noor')&&t.includes('/prik/')&&t`);
  const plink = ((ptext || '').match(/\/prik\/[A-Za-z0-9_-]+/) || [''])[0];
  check(plink && plink !== link && /\nA \S+ 10 \S+ avond\n/.test(ptext), 'Persoonlijke link: a text that names Noor, with her own link', ptext);
  await shots(J, 'personal', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  // (c) Only text: no link, the whole band, replies with the letters.
  await J.click('.prikform [data-way=tekst]');
  const ttext = await J.until(`const t=document.getElementById('prikText').textContent;return t.startsWith('Hey, wie kan er op deze dagen?')&&t`);
  check(ttext && !/https?:|\/prik\//.test(ttext) && ttext.includes('Geen antwoord telt niet mee.') && /letters/.test(ttext), 'Alleen tekst: the dates and the deadline without a link', ttext);
  await J.ev(`window.__shared=null`);
  await J.click('.prikform [data-share]');
  check((await J.until(`return window.__shared?.text`)) === ttext, 'Delen hands the plain text to the share sheet');
  await shots(J, 'plain', [[390, 844], [1440, 900]]);
  await J.size(390, 844);
  if (SHOTS) (await import('node:fs')).writeFileSync(`${SHOTS}/prik-other-texts.txt`, ptext + '\n\n' + ttext);
  await J.ev(`document.querySelector('.prikform [data-close]')?.click()`);
  check(await J.until(`return document.querySelector('#plPrik .prikcard')?.textContent.includes('1 van 3 ingevuld')`), 'the round card on the planner: 1 van 3 ingevuld (Jo\'s answers were already in the planner)');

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
  await shots(V, 'link', [[390, 844], [1440, 900]]);
  await V.size(390, 844);
  // Tap Pim's A: who fills in? Noor.
  const cell = (m, i) => `#prikGrid tr[data-member="${m}"] td:nth-child(${i + 2}) button`;
  await V.click(cell(pimId, 0));
  check(await V.until(`return !!document.querySelector('#prikWho')&&document.querySelector('#prikWho').textContent.includes('Wie vult er in?')`), 'the first tap asks once: Wie vult er in?');
  await shots(V, 'who', [[390, 844]]);
  await V.size(390, 844);
  await V.ev(`[...document.querySelectorAll('#prikWho button')].find(b=>b.textContent.trim()==='Noor').click()`);
  check(await V.until(`const c=document.querySelector('${cell(pimId, 0)}');return c&&c.classList.contains('a-kan')&&c.textContent.includes('door Noor')`), "Pim's A: kan, door Noor");
  check(await V.ev(`return document.getElementById('prikSaved').textContent==='Opgeslagen'&&document.getElementById('prikWhoLine').textContent.includes('Noor')`), 'Opgeslagen, and the page says who fills in');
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
  check(await V.until(`return [...document.querySelectorAll('#prikGrid tr[data-member="${noorId}"] .cell')].every(c=>c.classList.contains('a-kan')&&c.textContent.includes('zelf'))`), "Noor's own row: Alles kan, marked zelf");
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
  const asked = await X.ev(`return location.search.includes('wie=')&&!!document.getElementById('prikWho')`);
  check(asked, 'without script: the tap posts the form and the page asks Wie vult er in?');
  await realClick(X, '#prikWho button.link'); await sleep(900);
  check(await X.ev(`return location.search===''&&document.querySelector('${cell(pimId, 1)}').classList.contains('a-kan')`), 'without script: the answer is saved and the page reloads with it');
  const pB = (await call(P, 'GET', `/api/planner?from=${D(11)}&to=${D(11)}`)).j.availability.find(a => a.member === pimId && a.part === 'avond');
  check(pB?.answer === 'kan' && pB.by === -1, "the form post stored Pim's B: kan, via the link", pB);

  // ---------- Pim, signed in ----------
  const pA = (await call(P, 'GET', `/api/planner?from=${D(10)}&to=${D(10)}`)).j.availability.find(a => a.member === pimId && a.part === 'avond');
  check(pA?.answer === 'kan' && pA.by_name === 'Noor', 'Pim\'s planner has the answer, via Noor', pA);
  await P.size(390, 844);
  check(await open(P, link), 'Pim opens the link signed in');
  check(await P.ev(`const r=document.querySelector('#prikGrid tbody tr');return r.id==='prikMe'&&r.textContent.includes('(jij)')&&!document.getElementById('prikWho')`), 'his row is first, marked (jij), no question');
  check(await P.ev(`return document.querySelector('#prikMe td:nth-child(2) .cell').textContent.includes('door Noor')`), 'he sees door Noor on his A');
  await shots(P, 'member', [[390, 844], [1440, 900]]);
  await P.size(390, 844);
  await P.click('#prikMe td:nth-child(2) .cell');
  check(await P.until(`const c=document.querySelector('#prikMe td:nth-child(2) .cell');return c.classList.contains('a-misschien')&&c.textContent.includes('zelf')`), 'one tap corrects it: misschien, his own');
  const pA2 = (await call(P, 'GET', `/api/planner?from=${D(10)}&to=${D(10)}`)).j.availability.find(a => a.member === pimId && a.part === 'avond');
  check(pA2?.answer === 'misschien' && !pA2.by, 'the planner: his own answer now', pA2);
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
  await NP.click('#prikMe td:nth-child(3) .cell');
  check(await NP.until(`const c=document.querySelector('#prikMe td:nth-child(3) .cell');return c.classList.contains('a-misschien')&&c.textContent.includes('zelf')&&!document.getElementById('prikWho')`), 'a tap on the personal link is her own answer, no question');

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
  await J.ev(`document.querySelector('.prikform [data-go]').click()`);
  const result = await J.until(`return document.getElementById('prikResult')?.textContent`);
  check(/^Het wordt \S+ 1[01] \S+, avond\. \d van 3 kunnen\.$/.test(result || ''), 'Uitslag voor de groepsapp: the chosen date and how many can', result);
  await shots(J, 'result', [[390, 844], [1440, 900]]);
  const ev = (await call(J, 'GET', `/api/planner?from=${D(10)}&to=${D(11)}`)).j.events.filter(e => e.state === 'bevestigd');
  check(ev.length === 1, 'the chosen date is in the agenda, confirmed', ev);
  const gone = await fetch(BASE + link);
  check(gone.status === 404, 'after Kiezen the link no longer works', gone.status);
} catch (e) { finish(e) }
finish();
