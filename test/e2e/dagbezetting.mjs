// One agreement for one date (J12, W71/W72). Sam plays bass; on Thursday
// Ivo, a dep, plays bass and Sam sings the tweede stem on one song; next
// week the usual line-up holds. The rehearsal, the set, Oefenen and Sam's
// own parts give the same, right answer, with no double input.
// usage: node test/e2e/dagbezetting.mjs <base> <inv Noor> <inv Sam> <inv Ivo> <inv Lies> [db]
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, three, four] = process.argv.slice(2);
const SH = process.env.E2E_SHOTS;
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = n => iso(new Date(Date.now() + n * 86400000));
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();let j=null;try{j=t?JSON.parse(t):null}catch{j=t};return {ok:r.ok,status:r.status,j}`);
const log = (k, v) => console.log('EVIDENCE ' + k + ' :: ' + JSON.stringify(v));
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
// Shots at both widths, light and dark, of what is on screen now.
const shots = async (p, name, w) => {
  if (!SH) return;
  for (const on of [false, true]) { await dark(p, on); await sleep(250); await p.shot(`${SH}/dagbezetting-${name}-${w}-${on ? 'dark' : 'light'}.png`) }
  await dark(p, false);
};
const widths = [[390, 844], [1440, 900]];

try {
  const N = await page(base), S = await page(base), I = await page(base), L = await page(base);
  await N.join(one, 'Noor'); await S.join(two, 'Sam'); await I.join(three, 'Ivo'); await L.join(four, 'Lies');
  await api(N, 'PUT', '/api/planner/roles', { roles: ['gitaar', 'zang'] });
  await api(S, 'PUT', '/api/planner/roles', { roles: ['bas'] });
  // Ivo's bass is a usual role: what he can play, not a part before an agreement.
  await api(I, 'PUT', '/api/planner/roles', { roles: ['bas'] });
  await api(L, 'PUT', '/api/planner/roles', { roles: ['drums'] });
  const id = async p => (await api(p, 'GET', '/api/me')).j.id;
  const noor = await id(N), sam = await id(S), ivo = await id(I), lies = await id(L);
  check((await api(N, 'PUT', `/api/members/${ivo}/tier`, { tier: 'invaller' })).status < 300, 'setup: Ivo is an invaller');
  await N.size(1440, 900); await N.go('/liedjes');

  const mk = async t => (await api(N, 'POST', '/api/songs', { body: `Title: ${t}\nKey: G\n\n[Couplet]\nG D\nlaat ons ${t.toLowerCase()} spelen\n` })).j.id;
  const hav = await mk('Havenlicht'), dijk = await mk('Dijkweg'), kade = await mk('Kade');
  const rset = (await api(N, 'POST', '/api/setlists', { name: 'Repetitieset', items: [{ song: hav }, { song: dijk }, { song: kade }] })).j;
  const thu = (await api(N, 'POST', '/api/planner/events', { day: day(4), part: 'avond', kind: 'repetitie', state: 'bevestigd', setlist: rset.id })).j;
  const next = (await api(N, 'POST', '/api/planner/events', { day: day(11), part: 'avond', kind: 'repetitie', state: 'bevestigd', setlist: rset.id })).j;
  const roles = (p, sid, q = '') => api(p, 'GET', `/api/songroles/${sid}${q}`).then(r => r.j);
  {
    const r = await roles(N, kade);
    const put = await api(N, 'PUT', `/api/songroles/${kade}`, { base: r.base, key: '', part: { key: '', label: 'shaker', instrument: 'percussie', state: 'assigned', players: [{ id: sam }] } });
    check(put.ok, 'setup: Sam has the shaker on Kade as a standing song part', put.status);
  }
  // One set per gig (M18): the second date links its own copy of the set.
  const setOf = ev => ev === next.id ? next.setlist : rset.id;
  const summary = async (p, ev) => (await api(p, 'GET', `/api/songroles?set=${setOf(ev)}&event=${ev}`)).j;
  const who = (rs, sid, label) => {
    const r = rs.find(x => x.song === sid); const part = r?.parts.find(x => x.label.toLowerCase().includes(label));
    return part ? part.players.map(a => (a.id === sam ? 'Sam' : a.id === ivo ? 'Ivo' : a.id === lies ? 'Lies' : a.id === noor ? 'Noor' : a.id) + (a.offer ? '(aanbod)' : '')).join('+') || 'open' : 'none';
  };
  const table = async (p, ev) => { const rs = await summary(p, ev); return Object.fromEntries([['hav', hav], ['dijk', dijk], ['kade', kade]].map(([k, s]) => [k, { bas: who(rs, s, 'bas'), stem: who(rs, s, 'stem'), shaker: who(rs, s, 'shaker'), drums: who(rs, s, 'drums') }])) };
  const base0 = await table(S, thu.id);
  log('baseline-thu', base0);
  check(base0.hav.bas === 'Sam' && base0.kade.bas === 'Sam', 'baseline: Sam alone on bass Thursday; Ivo, a dep with bass as usual role, is not counted', base0);

  // Ivo offers bass on Havenlicht for Thursday, through the rehearsal's Bezetting.
  await I.size(390, 844);
  await I.go(`/afspraak/${thu.id}`);
  let offerTaps = 0;
  const offerUi = await (async () => {
    if (!await I.until(`return !!document.querySelector('.srSummary summary')`, 8000)) return 'no summary on afspraak';
    await I.click('.srSummary summary'); offerTaps++;
    if (!await I.until(`return [...document.querySelectorAll('.srSong')].some(s=>s.textContent.includes('Havenlicht'))`)) return 'no song row';
    await I.ev(`[...document.querySelectorAll('.srSong')].find(s=>s.textContent.includes('Havenlicht')).click()`); offerTaps++;
    const idx = await I.until(`const s=[...document.querySelectorAll('.songRoles[open] section[data-part]')].find(x=>x.textContent.toLowerCase().includes('bas'));return s?s.dataset.part:false`);
    if (idx === false) return 'no bass part';
    if (!await I.ev(`return !!document.querySelector('.songRoles[open] [data-part="${idx}"] [data-role=offer]')?.offsetWidth`)) {
      if (!await I.ev(`return !!document.querySelector('.songRoles[open] [data-part="${idx}"] [data-role=more]')`)) return 'no offer or more';
      await I.click(`.songRoles[open] [data-part="${idx}"] [data-role=more]`); offerTaps++;
    }
    if (!await I.until(`return !!document.querySelector('.songRoles[open] [data-part="${idx}"] [data-role=offer]')`)) return 'no offer action';
    await I.click(`.songRoles[open] [data-part="${idx}"] [data-role=offer]`); offerTaps++;
    await sleep(600);
    await I.click('.songRoles[open] [data-close]').catch(() => {});
    return 'ok';
  })();
  log('offer-ui', { offerUi, offerTaps });
  check(offerUi === 'ok', 'Ivo offers bass on Havenlicht from the rehearsal page', offerUi);
  const afterOffer = await table(S, thu.id);
  log('after-offer-thu', afterOffer);
  check(afterOffer.hav.bas === 'Sam+Ivo(aanbod)', 'an offer is not counted as an assignment (Sam keeps bass)', afterOffer.hav);

  // Lies cannot come Thursday: nobody replaces her by themselves.
  await api(L, 'PUT', '/api/planner/availability', { day: thu.day, part: 'avond', answer: 'niet' });
  const afterAbsent = await table(N, thu.id);
  check(['Lies', 'open'].includes(afterAbsent.hav.drums), 'absent gives no automatic replacement for drums', afterAbsent.hav.drums);

  // The agreement: Noor gives Thursday's bass to Ivo; Sam stays on the date (role apart from attendance).
  let lineupTaps = 0;
  const samRow = `dialog.lued [data-person="${sam}"]`;
  const lineupUi = async w => {
    await N.go(`/afspraak/${thu.id}`);
    if (!await N.until(`return !!document.querySelector('#vAfspraak [data-b=kom] [data-a=lineup]')`, 8000)) return 'no lineup button';
    await N.click('#vAfspraak [data-b=kom] [data-a=lineup]'); lineupTaps++;
    const chip = await N.until(`const b=[...document.querySelectorAll('${samRow} [data-chip]')].find(x=>/bas/i.test(x.textContent));return b?b.dataset.chip:false`);
    if (chip === false) return 'no bass chip for Sam';
    await N.click(`${samRow} [data-chip="${chip}"]`); lineupTaps++;
    if (!await N.until(`return !!document.querySelector('${samRow} [data-hand]')`)) return 'no hand-to choice';
    const opts = await N.ev(`return [...document.querySelector('${samRow} [data-hand]').options].map(o=>o.value+':'+o.textContent.trim())`);
    log('hand-options-' + w, opts);
    await N.ev(`const s=document.querySelector('${samRow} [data-hand]');s.value='${ivo}';s.dispatchEvent(new Event('change',{bubbles:true}))`); lineupTaps++;
    const chipText = await N.until(`const b=document.querySelector('${samRow} [data-chip="${chip}"]');return b&&b.textContent.includes('Ivo')&&b.textContent.trim()`);
    check(!!chipText, `line-up at ${w}: Sam's bass chip says it goes to Ivo; Sam stays ticked`, { chipText, ticked: await N.ev(`return document.querySelector('${samRow} [data-play]')?.checked`) });
    await shots(N, 'lineup', w);
    return 'ready';
  };
  // 390: look, then cancel; 1440: save.
  await N.size(390, 844);
  log('lineup-390', await lineupUi(390));
  await N.click('dialog.lued [data-cancel]');
  lineupTaps = 0;
  await N.size(1440, 900);
  const ready = await lineupUi(1440);
  if (ready === 'ready') { await N.click('dialog.lued [data-save]'); lineupTaps++ }
  const closed = await N.until(`return !document.querySelector('dialog.lued')`);
  log('lineup-ui', { ready, lineupTaps, closed });
  check(ready === 'ready' && closed && lineupTaps === 4, 'the date line-up: Ivo on bass in 4 taps (aanpassen, bas, Ivo, opslaan)', { ready, lineupTaps });
  const lineup = (await api(N, 'GET', `/api/planner?from=${thu.day}&to=${thu.day}`)).j?.events?.find(e => e.id === thu.id);
  log('thu-lineup', lineup?.lineup);
  check(lineup?.lineup?.some(s => s.member === sam) && lineup.lineup.some(s => s.member === ivo && /bas/i.test(s.role)) && !lineup.lineup.some(s => s.member === sam && /bas/i.test(s.role)),
    'Sam stays on the date without bass; Ivo plays bass', lineup?.lineup);
  const comes = await N.until(`const k=document.querySelector('#vAfspraak [data-b=kom]');return k&&k.textContent.includes('Sam')&&k.textContent.includes('Ivo')&&k.textContent.replace(/\\s+/g,' ').trim().slice(0,300)`, 8000);
  check(!!comes, 'the rehearsal page lists Sam and Ivo as coming', comes);

  // Sam sings the tweede stem on Havenlicht, only that evening.
  {
    const r = await roles(N, hav, `?set=${rset.id}&event=${thu.id}`);
    const put = await api(N, 'PUT', `/api/songroles/${hav}?set=${rset.id}&event=${thu.id}`, { base: r.base, key: '', part: { key: '', label: 'tweede stem', instrument: 'zang', own_part: true, state: 'assigned', players: [{ id: sam }] } });
    check(put.ok, 'setup: tweede stem for Sam on Havenlicht, this evening only', put.status);
  }
  const thuT = await table(S, thu.id), nextT = await table(S, next.id);
  log('agreed-thu', thuT); log('agreed-next', nextT);
  check(thuT.hav.bas === 'Ivo' && thuT.dijk.bas === 'Ivo' && thuT.kade.bas === 'Ivo', 'Thursday: Ivo on bass in every song; his offer did not freeze Havenlicht', thuT);
  check(thuT.hav.stem === 'Sam' && thuT.dijk.stem === 'none', 'Thursday: Sam tweede stem on Havenlicht only', thuT);
  check(thuT.kade.shaker === 'Sam', 'Thursday: Sam keeps the shaker on Kade (only bass moved to Ivo)', thuT.kade);
  check(nextT.hav.bas === 'Sam' && nextT.hav.stem === 'none' && nextT.kade.shaker === 'Sam', 'next week the usual line-up holds', nextT);
  check(['Lies', 'open'].includes(thuT.hav.drums), 'absent still gives no replacement after the date line-up', thuT.hav.drums);

  // What each surface tells Sam.
  const text = (p, sel) => p.ev(`const e=document.querySelector(${JSON.stringify(sel)});return e?e.textContent.replace(/\\s+/g,' ').trim().slice(0,600):null`);
  for (const [w, h] of widths) {
    await S.size(w, h);
    await S.go(`/afspraak/${thu.id}`);
    await S.until(`return !!document.querySelector('.srSummary')`, 8000);
    if (await S.ev(`return !!document.querySelector('.srSummary summary')`)) await S.click('.srSummary summary');
    await sleep(300);
    const t = await text(S, '.srSummary');
    log('sam-afspraak-' + w, t);
    check(t && /Havenlicht[^]*tweede stem/i.test(t) && !/Jij[^·]*bas/i.test(t), `rehearsal page at ${w}: Sam sees tweede stem on Havenlicht and no bass`, t);
    await S.go(`/setlijsten/${rset.id}?event=${thu.id}`);
    // The summary loads after the set; a redraw while it loads can leave it out once, so open the page again then.
    if (!await S.until(`return !!document.querySelector('.srSummary')`, 8000)) {
      log('sam-set-thu-missing-' + w, await S.ev(`return {roles:document.getElementById('lRoles')?.outerHTML.slice(0,200)??null,path:location.pathname+location.search}`));
      await S.go(`/setlijsten/${rset.id}?event=${thu.id}`);
      await S.until(`return !!document.querySelector('.srSummary')`, 8000);
    }
    if (await S.ev(`return !!document.querySelector('.srSummary summary')`)) await S.click('.srSummary summary');
    await sleep(300);
    const st = await text(S, '.srSummary');
    log('sam-set-thu-' + w, st);
    check(st && /tweede stem/i.test(st) && /Ivo/.test(st) && !/Jij[^·]*bas/i.test(st), `set opened for Thursday at ${w}: the Thursday answer`, st);
    await S.go(`/oefenen?voor=setlist:${rset.id}&event=${thu.id}`);
    await S.until(`return !!document.querySelector('#prDate li')`, 8000);
    const pd = await S.ev(`const d=document.getElementById('prDate');return d&&{rows:[...d.querySelectorAll('li')].map(l=>l.textContent.replace(/\\s+/g,' ').trim()),filter:d.querySelector('#prFilter')?.value}`);
    log('sam-oefenen-thu-' + w, pd);
    check(pd && pd.rows.some(r => /Havenlicht.*tweede stem/i.test(r)) && !pd.rows.some(r => /Bas/i.test(r)) && pd.rows.some(r => /Kade.*shaker/i.test(r)),
      `Oefenen (Thursday, empty werklijst) at ${w}: Havenlicht tweede stem, Kade shaker, no bass`, pd);
  }
  await S.go(`/oefenen?voor=setlist:${next.setlist}&event=${next.id}`);
  await S.until(`return !!document.querySelector('#prDate li')`, 8000);
  const pn = await S.ev(`return [...document.querySelectorAll('#prDate li')].map(l=>l.textContent.replace(/\\s+/g,' ').trim())`);
  log('sam-oefenen-next', pn);
  check(pn.length === 3 && pn.every(r => /Bas/i.test(r)) && !pn.some(r => /stem/i.test(r)) && pn.some(r => /Kade.*Shaker/i.test(r)), 'Oefenen next week: bass on all three, the shaker on Kade, no tweede stem', pn);
  await I.size(1440, 900);
  await I.go(`/oefenen?voor=setlist:${rset.id}&event=${thu.id}`);
  await I.until(`return !!document.querySelector('#prDate li')`, 8000);
  const pi = await I.ev(`return [...document.querySelectorAll('#prDate li')].map(l=>l.textContent.replace(/\\s+/g,' ').trim())`);
  log('ivo-oefenen-thu', pi);
  check(pi.length === 3 && pi.every(r => /Bas/i.test(r)) && !pi.some(r => /shaker/i.test(r)), 'Oefenen for Ivo on Thursday: bass on all three, not Sam\'s shaker', pi);

  // Opening Havenlicht from Oefenen keeps Thursday, and back returns there.
  await S.size(390, 844);
  await S.go(`/oefenen?voor=setlist:${rset.id}&event=${thu.id}`);
  await S.until(`return !!document.querySelector('#prDate [data-pr-position]')`, 8000);
  await S.click('#prDate [data-pr-position]');
  await S.until(`return location.pathname.startsWith('/liedjes/')`);
  const chip = await S.until(`const b=document.getElementById('sMineParts'),c=document.getElementById('sRoles');return (b&&!b.hidden&&b.textContent)||(c&&c.offsetWidth&&c.textContent.trim())`, 8000);
  const q = await S.ev(`return location.search`);
  log('from-oefenen', { q, chip });
  check(/event=/.test(q) && /stem/i.test(chip || '') && !/bas/i.test(chip || ''), 'Havenlicht from Oefenen keeps Thursday (Jij: tweede stem)', { q, chip });
  await S.ev('history.back()');
  const back = await S.until(`const d=document.getElementById('prDate');return d&&{event:d.dataset.event}`, 8000);
  check(back && back.event === String(thu.id), 'back returns to the same date in Oefenen', back);

  // Oefenen without a date, empty werklijst: one tap to Thursday's parts.
  for (const [w, h] of widths) {
    await S.size(w, h);
    await S.go('/oefenen');
    const link = await S.until(`const a=document.querySelector('#prNext');return a&&a.offsetWidth&&{href:a.getAttribute('href'),text:a.textContent.replace(/\\s+/g,' ').trim()}`, 8000);
    log('sam-oefenen-plain-' + w, link);
    check(link && link.href.includes(`event=${thu.id}`) && link.href.includes(`setlist:${rset.id}`), `Oefenen without a date at ${w}: a line to Thursday's parts`, link);
    const filter = await S.ev(`return !!document.getElementById('prFilter')`);
    check(!filter, `Oefenen at ${w}: no part filter over an empty werklijst`, filter);
    await shots(S, 'oefenen', w);
    if (link) {
      await S.click('#prNext');
      const at = await S.until(`const d=document.querySelector('#prDate[data-event="${thu.id}"]');return d&&[...d.querySelectorAll('li')].map(l=>l.textContent.replace(/\\s+/g,' ').trim())`, 8000);
      check(at && at.some(r => /Havenlicht.*tweede stem/i.test(r)), `Oefenen at ${w}: one tap opens Thursday's parts`, at);
    }
  }
  // The agenda's learn links keep the date (a leerlijst for Thursday's set).
  check((await api(N, 'POST', '/api/leerlijsten', { member: sam, event: thu.id })).ok, 'setup: Noor gives Sam a leerlijst for Thursday');
  await S.size(1440, 900);
  // The rehearsal page's leerlijst line (planner.ts learnLine) must exist; the agenda's (tiers.ts, gigs only) keeps the date when shown.
  for (const [path, must] of [[`/afspraak/${thu.id}`, true], ['/agenda', false]]) {
    await S.go(path);
    const links = must ? await S.until(`const l=[...document.querySelectorAll('a.pllearn')].map(a=>a.getAttribute('href'));return l.length&&l`, 8000) || []
      : (await sleep(1200), await S.ev(`return [...document.querySelectorAll('a[href*="/oefenen?voor=setlist"]')].map(a=>a.getAttribute('href'))`));
    log('oefenen-links' + path, links);
    check((!must || links.length) && links.every(hf => hf.includes('event=')), `${path}: the leerlijst's Oefenen link for a set keeps the date`, links);
  }
  finish();
} catch (e) { finish(e) }
