// The tour's chapters about talking, going public and the account (I20 F14):
// 12 Overleg, 13 Naar buiten and 14 Jij en je account, on the real screens.
// Merel founds an empty band on her phone (390, Dutch): Overleg and Naar
// buiten show examples marked Voorbeeld, every step rings a real control,
// the network carries nothing but the tour's own progress, Nu echt opens the
// real action without examples. The step about the visitor's view holds no
// lyrics and no scat (hard rule 1). 12.3 lets her try Ja on the example
// suggestion Lantaarn, only on the screen. Live is off on this server, so 13.5 is
// skipped and not counted. Sam, a member at 1440 in English, walks the same
// chapters there, then leaves the band: Jij en je account still works without
// a band (Weergave alone, no Zoeken) and Nu echt opens the second way in.
// usage: node test/e2e/rondleidingbuiten.mjs <base> <invite (new band)> <direct invite to it>
import { page, check, finish, listeners } from './cdp.mjs';
import { mkdirSync, readFileSync } from 'node:fs';

const [base, founder, member] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const cat = lang => JSON.parse(readFileSync(new URL('../../web/i18n/' + lang + '.json', import.meta.url)));
const nl = cat('nl'), en = cat('en');
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '{' + k + '}');
const present = sel => `return !!document.querySelector(${JSON.stringify(sel)})?.getClientRects().length`;
const click = async (p, sel) => {
  if (!await p.until(present(sel), 10000)) throw Error('Missing ' + sel + ' on ' + await p.ev('return location.pathname'));
  await p.click(sel);
};
const rect = sel => `(()=>{const r=document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect();return r&&[r.left,r.top,r.width,r.height].map(Math.round)})()`;
const tourState = p => p.ev(`return (await fetch('/api/me/tour')).json()`);
// A chapter has ended: clearing its examples may load the page anew (F11), and the
// app marks the page while it ends (html[data-tour-ending]) and after that load until it is done.
const ended = p => p.until(`return document.readyState==='complete'&&document.body.dataset.ready==='1'&&!document.querySelector('#appTour')&&!document.documentElement.dataset.tourEnding&&!sessionStorage.getItem('akkoord.tourAfter')`, 15000);
// What only an example carries (tourmockdata.ts), and the lyrics of the example songs.
const EXAMPLE = ['(voorbeeld)', '(example)', nl['tourmock.msg1'], nl['tourmock.notice'], nl['tourmock.topic'], nl['tourmock.bio'], 'vbchip', '9007199254740'];
const LYRICS = ['De stoep is warm', 'De chauffeur knikt'];

// The network: during a chapter only the tour's own progress may write (PUT /api/me/tour);
// not even where the page is (presence), since the chapter moves the page and not the person.
let muts = [], watching = new Set(), errs = [];
listeners.add(m => { if (m.method === 'Runtime.exceptionThrown') errs.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').slice(0, 160)) });
async function watch(p) {
  await p.send('Network.enable');
  watching.add(p.sessionId);
  listeners.add(m => {
    if (!watching.has(m.sessionId) || m.method !== 'Network.requestWillBeSent') return;
    const r = m.params.request, u = new URL(r.url);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method) && !u.pathname.endsWith('/me/tour')) muts.push(r.method + ' ' + u.pathname);
  });
}

/** Open the chapter list (on Ik) and start a chapter, unfolding its domain when it is not Voor jou. */
async function begin(p, id) {
  await p.go('/ik');
  await p.until(present('#vIk.active'), 10000);
  // The book as a dialog: the line on Vandaag or [data-tour-start] opens it (Hulp shows the same list on its page, F18).
  await p.ev(`document.getElementById('probeStart')?.remove();const b=document.createElement('button');b.type='button';b.dataset.tourStart='';b.id='probeStart';b.textContent='Rondleiding';document.body.append(b);b.click()`);
  await p.until(present('dialog#tourBook[open]'));
  const folded = await p.ev(`const r=document.querySelector('#tourBook [data-chapter=${id}]');const d=r?.closest('details');if(d&&!d.open){d.querySelector('summary').click();return true}return !!r`);
  check(!!folded, `the chapter list offers ${id}`);
  await click(p, `#tourBook [data-chapter=${id}]`);
}

/** Wait until step idx of chapter id is drawn and placed; check the count, the card off the ring, 44 px buttons. */
async function step(p, id, idx, n, total, c, w) {
  const name = c[{ overleg: 'tour.chOverleg', buiten: 'tour.chBuiten', account: 'tour.chAccount' }[id]];
  const count = fill(c['tour.cardCount'], { chapter: name, n, total });
  const ok = await p.until(`const d=document.querySelector('#appTour[data-step="${id}.${idx}"][data-ready]');
    if(!d)return false;
    const card=d.querySelector('.tourCard'), b=card.getBoundingClientRect(), ring=d.querySelector('.tourRing');
    const r=ring.hidden?null:ring.getBoundingClientRect();
    const overlap=r&&b.left<r.right&&r.left<b.right&&b.top<r.bottom&&r.top<b.bottom;
    return !!r && !overlap && b.left>=0 && b.right<=innerWidth+1 && b.top>=0 && b.bottom<=innerHeight+1 &&
      d.querySelector('#tourCount').textContent===${JSON.stringify(count)} &&
      [...card.querySelectorAll('button')].filter(e=>e.offsetWidth).every(e=>e.offsetHeight>=44)`, 15000);
  check(!!ok, `${w}: ${count}: the card names the chapter and the count, stays on screen and off the ring, buttons of 44 px`,
    ok ? undefined : await p.ev(`const d=document.querySelector('#appTour');return [location.pathname,d?.dataset.step,d?.dataset.ready,d?.querySelector('#tourCount')?.textContent,'card',${rect('#appTour .tourCard')},'ring',${rect('#appTour .tourRing')},(document.querySelector('#tourText')?.textContent||'').slice(0,80)]`));
  if (shots) await p.shot(`${shots}/rondleidingbuiten-${w}-${id}-${idx}.png`);
  return !!ok;
}
// The ring is around the control: fully, or (taller than the room) across its width from the top.
const ringAround = (p, sel, ms = 6000) => p.until(`const rings=[...document.querySelectorAll('#appTour .tourRing')].filter(x=>!x.hidden);if(!rings.length)return false;return rings.some(r=>{const a=r.getBoundingClientRect();
  const els=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.getClientRects().length);
  return els.length>0&&els.some(e=>{const b=e.getBoundingClientRect();return b.left>=a.left-1&&b.right<=a.right+1&&(b.top>=a.top-1||a.top<=70)&&(b.bottom<=a.bottom+1||a.height>=60)})})`, ms);
const textHas = (p, words) => p.ev(`const t=document.querySelector('#tourText').textContent;return ${JSON.stringify(words)}.filter(w=>!t.includes(w))`);
const next = p => click(p, '#appTour [data-next]');
// Later verder: on the card on a phone, in the strip on top at a desk.
const later = p => p.ev(`[...document.querySelectorAll('#appTour [data-later]')].find(b=>b.offsetWidth)?.click()`);
const exampleShown = (p, text) => p.until(`const v=document.querySelector('.view.active');return !!v&&v.innerText.includes(${JSON.stringify(text)})&&[...v.querySelectorAll('.vbchip')].some(c=>c.getClientRects().length)`, 8000);
const leftovers = (p) => p.ev(`const h=document.body.innerHTML;return ${JSON.stringify(EXAMPLE)}.filter(x=>h.includes(x))`);

try {
  // ================= Merel, founder of an empty band, 390, Dutch =================
  const a = await page(base);
  await a.size(390, 844);
  await a.join(founder, 'Merel');
  await watch(a);
  const algemeen = await a.ev(`const r=await (await fetch('/api/convs?kind=channel')).json();return r.filter(c=>c.scope==='band'&&c.title==='Algemeen')[0]?.id`);
  check(!!algemeen, 'setup: the band has its channel Algemeen');

  // ---- 12 Overleg ----
  muts = [];
  await begin(a, 'overleg');
  await step(a, 'overleg', 0, 1, 4, nl, 390);
  check(await a.ev(`return location.pathname.endsWith('/overleg/kanalen')`) && await ringAround(a, '#vTalk .tkside a.tch[data-conv]'),
    '390 12.1: on the channel list, the ring around the band\'s channels', await a.ev(`return [location.pathname, ${rect('#appTour .tourRing')}]`));
  check(await a.ev(`return ['Algemeen','Kroeg','Aanhang'].every(n=>[...document.querySelectorAll('#vTalk .tkside a.tch')].some(x=>x.textContent.includes(n)))`) &&
    !(await textHas(a, ['Algemeen', 'Kroeg', 'Aanhang'])).length, '12.1 names the channels Algemeen, Kroeg and Aanhang, as the list shows them');
  check(await a.ev(`return !!document.querySelector('main')?.closest('[inert]')`), '12.1 is a kijk step: the page behind is inert');
  await next(a);
  await step(a, 'overleg', 1, 2, 4, nl, 390);
  check(await ringAround(a, '#vTalk .cvf .cvtb[data-a=announce]'), '390 12.2: the ring around Mededeling beside the text box');
  check(await exampleShown(a, nl['tourmock.msg1']), '12.2: Algemeen of an empty band shows the example messages, marked Voorbeeld');
  // Both rings come up at once (no timer, F22); the message's ring only while the message is in view.
  const annSeen = await a.ev(`const m=document.querySelector('#vTalk .cvm.ann'),h=document.querySelector('header.top')?.getBoundingClientRect(),n=document.querySelector('nav.rail')?.getBoundingClientRect();if(!m)return false;const r=m.getBoundingClientRect();return r.top>=(h?.bottom??0)-1&&r.bottom<=(n&&n.top>innerHeight/2?n.top:innerHeight)+1`);
  check(annSeen ? await ringAround(a, '#vTalk .cvm.ann') : !(await a.ev(`const t=document.querySelector('#appTour .tourRing2');return !!t&&!t.hidden&&t.getBoundingClientRect().top<(document.querySelector('header.top')?.getBoundingClientRect().bottom??0)`)),
    '12.2: the example Mededeling in the channel has its own ring while in view, never a ring on the app bar');
  check(!(await textHas(a, [nl['uiOverleg.mededeling']])).length, '12.2 says Mededeling by the name on the button');
  await next(a);
  await step(a, 'overleg', 2, 3, 4, nl, 390);
  // 12.3 is a probeer step (coordinator's decision): Ja on the example suggestion Lantaarn, an add
  // proposal that does vote; a change proposal (Voorstel met deadline) has no vote, one objection stops it.
  const lantaarn = `[...document.querySelectorAll('#bTalk .tkl > li')].find(li=>li.querySelector('[data-vote]')&&li.innerText.includes('Lantaarn'))`;
  check(await a.until(`const li=${lantaarn};return !!li&&!!li.querySelector('.vbchip')`, 8000) && await ringAround(a, '#bTalk .tkl > li.tkpl'),
    '390 12.3: Onderwerpen en voorstellen shows the example suggestion Lantaarn with its Voorbeeld label and Ja · Nee · Maakt niet uit, the ring around it', await a.ev(`return document.querySelector('#bTalk')?.innerText.slice(0,300)`));
  check(await a.ev(`return document.querySelector('#appTour').dataset.kind==='probeer'&&document.querySelector('#appTour [data-next]').textContent===${JSON.stringify(nl['tour.cardSkip'])}&&document.querySelector('#tourTry').textContent.includes(${JSON.stringify(nl['tour.overleg3Try'])})`),
    '12.3 is a probeer step: Probeer het: Tik Ja bij Lantaarn, and Sla over until then');
  check(!(await textHas(a, [nl['setlist.proposal']])).length, '12.3 still names Voorstel met deadline for a change, as the app does');
  await a.ev(`${lantaarn}.querySelector('[data-vote=ja]').click()`);
  check(await a.until(`const li=${lantaarn};return li?.querySelector('[data-vote=ja]')?.getAttribute('aria-pressed')==='true'&&document.querySelector('#tourTry').textContent===${JSON.stringify(nl['tour.overleg3Done'])}&&document.querySelector('#appTour [data-next]').textContent===${JSON.stringify(nl['tour.next'])}`, 6000),
    '12.3: Ja is on, the card confirms (only in the example) and offers Volgende', await a.ev(`return [document.querySelector('#tourTry')?.textContent, ${lantaarn}?.querySelector('.tkquick')?.outerHTML.slice(0,200)]`));
  check(muts.length === 0, '12.3: the vote never reached the network', muts);
  await next(a);
  await step(a, 'overleg', 4, 4, 4, nl, 390);
  check(await ringAround(a, '#noticeBtn'), '390 12.4: the ring around the bell');
  check(await ringAround(a, '#vTalk #tMute'), '12.4: then around the channel\'s Meldingen (where Stil is)');
  check(!(await textHas(a, [nl['context.silent'], nl['firstday.catchUp'], nl['firstcard.message']])).length, '12.4 names Stil, Wat heb ik gemist? and Bericht as the app does');
  const end12 = await a.ev(`const d=document.querySelector('#appTour');return [d.querySelector('[data-next]').textContent,d.querySelector('[data-real]:not([hidden])')?.textContent]`);
  check(end12[0] === nl['tour.cardDone'] && end12[1] === fill(nl['tour.cardReal'], { action: nl['tour.overlegReal'] }), 'the last step offers Klaar and Nu echt: zeg iets in Algemeen', end12);
  check(muts.length === 0, '12: no writing request reached the network during the chapter', muts);
  await a.ev(`window.f14mark=1`);
  await click(a, '#appTour [data-real]');
  check(await a.until(`return !document.querySelector('#appTour')&&location.pathname.endsWith('/overleg/${algemeen}')&&document.activeElement?.matches('#vTalk .cvf textarea')`, 10000),
    'Nu echt: the real Algemeen opens with the text box ready', await a.until(`return [location.pathname, document.activeElement?.tagName, window.f14mark?'same page':'loaded anew', sessionStorage.getItem('akkoord.tourAfter'), history.length, performance.getEntriesByType('navigation')[0]?.type]`).then(v => [v, errs.slice(-4)]));
  check(await a.until(`return ${JSON.stringify(EXAMPLE)}.every(x=>!document.body.innerHTML.includes(x))`, 8000), 'and no example is left on the page', await leftovers(a));
  check(await a.until(`const s=await (await fetch('/api/me/tour')).json();return s.chapters.some(c=>c.chapter==='overleg'&&c.done_at)`), 'Overleg is done in the account');

  // ---- 13 Naar buiten ----
  // The real Algemeen (Nu echt) marks its one-time channel line seen (E70, S43); let that save land before this chapter counts writes.
  await a.until(`const r=await (await fetch('/api/me/settings')).json();return r.settings?.talkThingSeen===true`, 4000);
  muts = [];
  await begin(a, 'buiten');
  await step(a, 'buiten', 0, 1, 4, nl, 390);
  check(await ringAround(a, '#bpEditor #overdeband') && await exampleShown(a, nl['tourmock.bio'].split(' — ')[0]), '390 13.1: Band → Bandpagina with the example description, marked Voorbeeld, the ring around the band profile');
  await next(a);
  await step(a, 'buiten', 1, 2, 4, nl, 390);
  check(await ringAround(a, '#bpEditor .bpbar .seg'), '390 13.2: the ring around Bekijken als');
  check(!(await textHas(a, [nl['uiBand.ingelogdeBands'], nl['firstchannel.everyone']])).length, '13.2 names the choices of Bekijken als as the page shows them');
  const rule1 = await a.ev(`const h=document.body.innerHTML;return [...${JSON.stringify(LYRICS)}.filter(x=>h.includes(x)), ...(document.querySelector('[data-scat],#scatLink,.scat')?['scat']:[])]`);
  check(rule1.length === 0, '13.2: no lyrics and no scat anywhere in the page (hard rule 1)', rule1);
  await next(a);
  await step(a, 'buiten', 2, 3, 4, nl, 390);
  check(await ringAround(a, '#vRec .rladder [data-release-take]') && await a.ev(`return /\\/opnames\\/9007199254740\\d+$/.test(location.pathname)`),
    '390 13.3: an example take\'s page, the ring around Uitbrengen', await a.ev(`return location.pathname`));
  await next(a);
  await step(a, 'buiten', 3, 4, 4, nl, 390);
  check(await ringAround(a, '#invTier label:has(input[value=aanhang])') && await a.ev(`return document.querySelector('#invTier input[value=lid]').checked`),
    '390 13.4: Band → Leden, the ring around Uitnodigen als Aanhang; the choice itself stays the person\'s (Lid still chosen)');
  const end13 = await a.ev(`const d=document.querySelector('#appTour');return [d.querySelector('[data-next]').textContent,d.querySelector('[data-real]:not([hidden])')?.textContent, (await (await fetch('/api/me')).json()).live_off]`);
  check(end13[0] === nl['tour.cardDone'] && end13[1] === fill(nl['tour.cardReal'], { action: nl['tour.buitenReal'] }) && end13[2] === true,
    'live is off on this server: 13.5 is skipped, 4 van 4 is the last step, with Klaar and Nu echt: maak de bandpagina af', end13);
  check(muts.length === 0, '13: no writing request reached the network during the chapter', muts);
  await click(a, '#appTour [data-next]');
  await ended(a);
  check(await a.until(`return !document.querySelector('#appTour')`, 8000) && await a.until(`return ${JSON.stringify(EXAMPLE)}.every(x=>!document.body.innerHTML.includes(x))`, 8000),
    'Klaar: the chapter ends and no example is left', await leftovers(a));
  check(await a.until(`const s=await (await fetch('/api/me/tour')).json();return s.chapters.some(c=>c.chapter==='buiten'&&c.done_at)`), 'Naar buiten is done in the account');
  check(await a.ev(`const p=await (await fetch('/api/band/page')).json();return !p.band.bio`), 'the server never saw the example description');

  // ---- 14 Jij en je account (390) ----
  muts = [];
  await begin(a, 'account');
  await step(a, 'account', 0, 1, 4, nl, 390);
  check(await ringAround(a, '#accountTuner .tuneString[data-string=signin]') && await ringAround(a, '#accountTuner .tuneString[data-string=recovery]'),
    '390 14.1: Ik → Account, the ring around Herstelcode and Tweede manier');
  check(!(await textHas(a, [nl['tune.signin'], nl['ov.recovery']])).length, '14.1 names Tweede manier and Herstelcode as the tuner does');
  await next(a);
  await step(a, 'account', 1, 2, 4, nl, 390);
  check(await ringAround(a, '#ntGrid thead'), '390 14.2: the ring around the head of the notification grid (this device, e-mail)', await a.ev(`return [location.pathname+location.hash, ${rect('#ntGrid')}, ${rect('#appTour .tourRing')}, ${rect('#appTour .tourCard')}, !!document.querySelector('#ntGrid')?.closest('details:not([open])')]`));
  await next(a);
  await step(a, 'account', 2, 3, 4, nl, 390);
  check(await ringAround(a, '.srow[data-row=offline]'), '390 14.3: the ring around Wat er komt offline (Installeren only where the browser offers it)');
  await next(a);
  await step(a, 'account', 3, 4, 4, nl, 390);
  check(await ringAround(a, '#srchBtn'), '390 14.4: the ring around Zoeken in the top bar');
  check(await ringAround(a, '.sgroup[data-group=weergave] .sgh'), '14.4: then around Weergave');
  check(muts.length === 0, '14: no writing request reached the network during the chapter', muts);
  await later(a);
  await ended(a);
  check(await a.until(`const s=await (await fetch('/api/me/tour')).json();return s.resume?.chapter==='account'&&s.resume.step===3`), 'Later verder keeps Jij en je account at its last step');

  // ================= The band fills with real data =================
  // A real message and a real Mededeling in Algemeen, a real description on the band page:
  // the chapters then point at the band's own (real wins, F11), with no example beside them.
  const REALMSG = 'Repetitie verzet naar dinsdag', REALBIO = 'Vijf vrienden uit de polder, vooral covers.';
  const post = (body) => a.ev(`return (await fetch('/api/convs/${algemeen}/messages',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})})).status`);
  check(await post({ text: REALMSG }) < 300 && await post({ text: 'Zaterdag soundcheck om vijf', announce: true }) < 300, 'setup: a real message and a real Mededeling in Algemeen');
  check(await a.ev(`const d=await (await fetch('/api/band/page')).json();return (await fetch('/api/band/page',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({...d.page,bio:${JSON.stringify(REALBIO)},profile_rev:d.profile_rev})})).status`) < 300,
    'setup: a real band description');

  // ================= Sam, a member at 1440, English =================
  const b = await page(base);
  const ua = await b.ev('return navigator.userAgent');
  await b.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'en' });
  await b.size(1440, 900);
  await b.join(member, 'Sam');
  await watch(b);
  muts = [];
  await begin(b, 'overleg');
  await step(b, 'overleg', 0, 1, 4, en, 1440);
  check(await b.ev(`return location.pathname.endsWith('/overleg/${algemeen}')`) && await ringAround(b, '#vTalk .tkside a.tch[data-conv]'),
    '1440 12.1: Algemeen open on the right, the ring around the channels on the left', await b.ev(`return location.pathname`));
  check(await b.until(`const v=document.querySelector('#vTalk');return v.innerText.includes(${JSON.stringify(REALMSG)})&&!v.innerText.includes(${JSON.stringify(en['tourmock.msg1'])})&&![...v.querySelectorAll('.cvm .vbchip')].length`),
    'full band: Algemeen shows the band\'s own messages, no example among them');
  check(await b.ev(`return document.querySelector('#appTour .tourCard').dataset.side!=='none'&&!!document.querySelector('#appTour .tourStrip')?.offsetWidth`), '1440: the card stands beside the ring, the strip on top');
  await next(b);
  await step(b, 'overleg', 1, 2, 4, en, 1440);
  check(await ringAround(b, '#vTalk .cvm.ann'), '1440 12.2: the ring moves to the band\'s own Mededeling');
  await next(b);
  await step(b, 'overleg', 2, 3, 4, en, 1440);
  const lantaarnB = `[...document.querySelectorAll('#bTalk .tkl > li')].find(li=>li.querySelector('[data-vote]')&&li.innerText.includes('Lantaarn'))`;
  check(await b.until(`return !!${lantaarnB}`, 8000) && await b.ev(`return document.querySelector('#tourTry').textContent.includes(${JSON.stringify(en['tour.overleg3Try'])})`), '1440 12.3: the example suggestion Lantaarn to vote on, the try in English');
  await b.ev(`${lantaarnB}.querySelector('[data-vote=ja]').click()`);
  check(await b.until(`return ${lantaarnB}?.querySelector('[data-vote=ja]')?.getAttribute('aria-pressed')==='true'&&document.querySelector('#tourTry').textContent===${JSON.stringify(en['tour.overleg3Done'])}`, 6000), '1440 12.3: Yes tried, confirmed on the card');
  check(muts.length === 0, '1440 12.3: nothing sent', muts);
  await next(b);
  await step(b, 'overleg', 4, 4, 4, en, 1440);
  check(await ringAround(b, '#noticeBtn'), '1440 12.4: the ring around the bell');
  await click(b, '#appTour [data-next]');
  await ended(b);
  check(await b.until(`return !document.querySelector('#appTour')&&location.pathname.endsWith('/ik')`, 8000), '1440 Klaar returns to Ik');

  await begin(b, 'buiten');
  await step(b, 'buiten', 0, 1, 4, en, 1440);
  check(await ringAround(b, '#bpEditor #overdeband') && await b.until(`const t=document.querySelector('#bpEditor').innerText;return t.includes(${JSON.stringify(REALBIO)})&&!t.includes(${JSON.stringify(en['tourmock.bio'].split(' — ')[0])})`),
    '1440 13.1: the ring around the band profile with the band\'s own description, no example');
  await next(b);
  await step(b, 'buiten', 1, 2, 4, en, 1440);
  const rule1b = await b.ev(`const h=document.body.innerHTML;return [...${JSON.stringify(LYRICS)}.filter(x=>h.includes(x)), ...(document.querySelector('[data-scat],#scatLink,.scat')?['scat']:[])]`);
  check(rule1b.length === 0, '1440 13.2: no lyrics and no scat in the page', rule1b);
  await next(b);
  await step(b, 'buiten', 2, 3, 4, en, 1440);
  check(await ringAround(b, '#vRec .rladder [data-release-take]'), '1440 13.3: the ring around Release on the example take');
  await next(b);
  await step(b, 'buiten', 3, 4, 4, en, 1440);
  check(await b.ev(`return document.querySelector('#tourText').textContent.includes(${JSON.stringify(en['gigsub.fan'])})`), '1440 13.4 names the tier by its English name');
  await later(b);
  await ended(b);
  check(muts.length === 0, '1440: no writing request reached the network during the chapters', muts);

  await begin(b, 'account');
  await step(b, 'account', 0, 1, 4, en, 1440);
  await next(b); await step(b, 'account', 1, 2, 4, en, 1440);
  await next(b); await step(b, 'account', 2, 3, 4, en, 1440);
  await next(b); await step(b, 'account', 3, 4, 4, en, 1440);
  check(await ringAround(b, '#srchBtn'), '1440 14.4: the ring around Search');
  await later(b);
  await ended(b);

  // ---- Sam leaves the band: Jij en je account without a band ----
  const sid = (await b.ev(`return (await fetch('/api/me')).json()`)).id;
  await b.go('/healthz');
  check(await a.ev(`return (await fetch('/api/members/${sid}/tier',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({tier:'aanhang'})})).status<300`), 'setup: Sam is aanhang');
  check(await b.ev(`return (await fetch('/api/band/leave',{method:'POST',headers:{'X-Akkoord':'1'}})).status===200`), 'setup: Sam left his last band');
  await b.go('/ik');
  check(await b.until(`return (await (await fetch('/api/me')).json()).tier==='geen'`), 'Sam follows no band');
  await (async p => { await p.until(present('#vIk.active'), 10000);
  // The book as a dialog: the line on Vandaag or [data-tour-start] opens it (Hulp shows the same list on its page, F18).
  await p.ev(`document.getElementById('probeStart')?.remove();const b=document.createElement('button');b.type='button';b.dataset.tourStart='';b.id='probeStart';b.textContent='Rondleiding';document.body.append(b);b.click()`); })(b);
  check(await b.until(`const l=document.querySelector('#tourBook [data-list=voor-jou]');return !!l?.querySelector('[data-chapter=account]')&&!document.querySelector('#tourBook [data-chapter=overleg],#tourBook [data-chapter=buiten]')`),
    'without a band: Jij en je account is Voor jou, and no band chapter is offered', await b.ev(`return [location.pathname, [...document.querySelectorAll('#tourBook [data-list]')].map(l=>l.dataset.list+':'+[...l.querySelectorAll('[data-chapter]')].map(c=>c.dataset.chapter)).join(' '), [...document.querySelectorAll('#tourBook [data-chapter]')].map(c=>c.dataset.chapter).join(','), (await (await fetch('/api/me/tour')).json()).for_you, (await (await fetch('/api/me')).json()).tier]`));
  // Without a band he had paused nowhere in this chapter's numbering that still applies: start it from the list.
  await click(b, '#tourBook [data-list=voor-jou] [data-chapter=account]');
  const first = await b.until(`const d=document.querySelector('#appTour[data-ready]');return d&&[d.dataset.step,document.querySelector('#tourCount').textContent]`, 15000);
  check(!!first && /^account\./.test(first[0]), 'the chapter runs without a band', first);
  // Walk to the end: the last step is Weergave alone (no Zoeken without a band).
  for (let k = 0; k < 6; k++) {
    const st = await b.ev(`const d=document.querySelector('#appTour');return d&&d.dataset.ready&&[d.dataset.step,d.querySelector('[data-next]').textContent]`);
    if (!st) { await b.until(`return !!document.querySelector('#appTour[data-ready]')`, 8000); continue }
    if (st[1] === en['tour.cardDone']) break;
    await next(b);
    await b.until(`return !!document.querySelector('#appTour[data-ready]:not([data-step="${st[0]}"])')`, 15000);
  }
  const last = await b.ev(`const d=document.querySelector('#appTour');const [n,total]=(document.querySelector('#tourCount').textContent.match(/\\d+/g)||[]).map(Number);return {step:d.dataset.step,n,total,real:d.querySelector('[data-real]:not([hidden])')?.textContent}`);
  check(last.step === 'account.4' && last.n === last.total && last.real === fill(en['tour.cardReal'], { action: en['tour.accountReal'] }),
    'without a band the last step is Weergave alone, counted as the last, with Nu echt: set up your second way', last);
  check(await ringAround(b, '.sgroup[data-group=weergave] .sgh') && !(await b.ev(`return !!document.querySelector('#srchBtn')?.getClientRects().length`)), 'the ring around Display; no Search button without a band');
  if (shots) await b.shot(`${shots}/rondleidingbuiten-1440-geen-account-last.png`);
  await click(b, '#appTour [data-real]');
  check(await b.until(`return !document.querySelector('#appTour')&&!!document.querySelector('dialog[open] #swState')`, 10000), 'Nu echt opens the sheet about a second way in',
    await b.ev(`return [location.pathname+location.search, [...document.querySelectorAll('dialog[open]')].map(d=>d.id||d.className)]`));
  finish();
} catch (e) { finish(e) }
