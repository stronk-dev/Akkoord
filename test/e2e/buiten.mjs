// Outside the app (O08): what a person receives, checked on the artefact
// itself, not on taps. The organiser pastes links in the band's group app,
// the passive and the quiet member live in mail and their calendar, a fan
// or an invaller opens a link from a chat. Each part fetches what they get,
// signed out and without JavaScript where they would:
//   1. the link preview as the WhatsApp, Instagram, Telegram and Signal
//      crawlers see it (their User-Agents, no cookies): og:title,
//      og:description, an absolute og:image (PNG or JPEG, at least 600×315,
//      under 600 KB), twitter:card; never lyrics or private names;
//   2. the share line the OS share sheet or the clipboard receives: the day
//      in the reader's locale, the time, the place and a deep link;
//   3. the .ics entry: RFC 5545 lint, SUMMARY, DTSTART and DTEND with
//      TZID, LOCATION, URL, a UID that stays the same across an edit;
//   4. the mail from the test sink: plain and HTML part, subject,
//      List-Unsubscribe and List-Unsubscribe-Post, no remote images, a link
//      that opens the right page (signed in) or the sign-in on that page;
//   5. a brief or lesson link: the set without lyrics (rule 1 marker scan);
//   6. a public stream opened in an in-app browser plays or says what to do.
// A known gap prints GAP with the item that closes it (buiten-lib.mjs gap());
// later builds that name something outside the app add their case here
// (E26: a night's own page; E61: the place's name on the public agenda's card;
// E58: the walk-in's invite for the next time, sent from the night list;
// O20: the organiser's stop link, tapped twice or cut short; E98: the press kit's link;
// S39: a committee programme's slot, helpers and draaiboek links).
// usage: node test/e2e/buiten.mjs <baseURL> <new band invite> <direct invite> <bin> <db> <mail dir>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { parseEml, brandProblems } from './eml.mjs';
import { fake } from './live-rtc.mjs';
import { MAKE_WAV } from './listenshots.mjs';
import { checkCrewLinkOutside } from './crewbuiten.mjs';
import { checkProgrammeOutside, makeProgramme, act } from './programmabuiten.mjs';
import { CRAWLERS, IN_APP, fetchAs, metaTags, previewProblems, previewText, visibleText, leaks, icsLint, icsEvents, icsEntryProblems, icsText, mailHeaderProblems, mailLinks, SHARE_CAPTURE, shareLine, shareLineProblems, gap, openGaps } from './buiten-lib.mjs';

const [BASE, INV, DIR, BIN, DB, MAILDIR] = process.argv.slice(2);
const G = (ok, msg, owner, extra) => gap(check, ok, msg, owner, extra);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:${JSON.stringify(JSON.stringify(body))}`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const REH = ymd(new Date(Date.now() + 16 * 864e5)), MOVED = ymd(new Date(Date.now() + 17 * 864e5)), GIG = ymd(new Date(Date.now() + 23 * 864e5)), ASK = ymd(new Date(Date.now() + 30 * 864e5)), JAM = ymd(new Date(Date.now() + 37 * 864e5));
// Lyric markers (rule 1): invented words that occur nowhere in the interface.
const LYRIC = ['vlinderkoorts', 'zilverspoor', 'nachtegaalpraat'];
const PRIVATE = ['Anna', 'Lars', 'Geheimpje', 'Zijdeur'];
const SONG = `Title: Kadelicht\nKey: G\n\n[Couplet]\nG D\n${LYRIC[0]} in de stille straat\nEm C\n${LYRIC[1]} langs de kade\n\n[Refrein]\nC G\n${LYRIC[2]} tot de ochtend\n`;

function mails() {
  let names = [];
  try { names = readdirSync(MAILDIR).filter(n => n.endsWith('.eml') && !n.startsWith('.')).sort() } catch { }
  return names.map(n => ({ name: n, ...parseEml(readFileSync(join(MAILDIR, n), 'utf8')) }));
}
async function mailTo(addr, has, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    const m = mails().filter(m => m.to.toLowerCase().includes(addr) && has(m));
    if (m.length) return m.at(-1);
  }
  return null;
}
async function plain(p, url) { // a server page or a link from outside, not an app route
  await p.send('Page.bringToFront');
  await p.send('Page.navigate', { url });
  await sleep(300);
  await p.until(`return document.readyState==='complete'`);
}

// One preview, as each crawler sees it: privacy always, the full card as a check or a gap.
async function previews(name, path, owner, priv = PRIVATE) {
  for (const [app, ua] of Object.entries(CRAWLERS)) {
    const r = await fetchAs(BASE, path, ua);
    const shown = previewText(r.text);
    check(r.status === 200 && !leaks(shown, [...LYRIC, ...priv]).length, `${name}: the ${app} crawler gets a page without lyrics or private names`, { status: r.status, leaks: leaks(shown, [...LYRIC, ...priv]) });
    const problems = r.status === 200 ? await previewProblems(BASE, r.text, ua) : ['status ' + r.status];
    if (owner) G(!problems.length, `${name}: ${app} shows a full preview card`, owner, problems);
    else check(!problems.length, `${name}: ${app} shows a full preview card`, problems);
  }
}

try {
  const A = await newPage(BASE), L = await newPage(BASE);
  await A.send('Page.addScriptToEvaluateOnNewDocument', { source: SHARE_CAPTURE });
  await A.join(INV, 'Anna');
  await L.join(DIR, 'Lars');
  for (const P of [A, L]) await P.size(390, 844);
  execFileSync(BIN, ['admin', 'grant', '-account', sql("SELECT account_id FROM members WHERE display_name='Anna'"), '-data', DB]);
  sql("UPDATE accounts SET probation_off=unixepoch() WHERE id IN (SELECT account_id FROM members WHERE display_name='Anna')");

  // ---------- the band: a song with lyrics, a set, a rehearsal, a gig, a public page ----------
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j;
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Winterset', items: [{ song: song.id }] })).j;
  const reh = (await call(A, 'POST', '/api/planner/events', { day: REH, part: 'avond', kind: 'repetitie', start: '19:30', place: 'Oefenhok Noord', note: 'Geheimpje van de band' })).j;
  const gig = (await call(A, 'POST', '/api/planner/events', { day: GIG, part: 'avond', kind: 'optreden', start: '20:30', place: 'De Kroeg', note: 'Binnenkomst Zijdeur', setlist: set.id,
    details: { address: 'Markt 1, Utrecht', contact: 'Joost', phone: '06-12345678', set_end: '22:30' } })).j;
  check(song?.id && set?.id && reh?.id && gig?.id, 'a song with lyrics, a set, a rehearsal and a gig', [song?.id, set?.id, reh?.id, gig?.id]);
  const page = await call(A, 'PUT', '/api/band/page', { region: 'amsterdam', public: { on: true, bio: true, takes: true, gigs: true } });
  const slug = page.j?.public?.slug;
  check(page.status === 200 && slug && (await call(A, 'PUT', `/api/band/page/gigs/${gig.id}`, { public: true })).status === 204, 'a public band page with the gig on it', page);

  // A public release of a take (a short tone; the song stays private).
  const rec = await A.ev(`${MAKE_WAV}
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Repetitie',day:'${REH}',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
  const ready = await A.until(`const r=await (await fetch('/api/recordings/${rec.id}')).json();return r.duration>11&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')&&r`, 30000);
  const draft = await call(A, 'PUT', `/api/recordings/${rec.id}`, { name: 'Repetitie', day: REH, part: 'avond', state: 'draft', duration: ready?.duration ?? 12, rev: ready?.rev ?? 0, chapters: [{ start: 1, end: 9, title: 'Kadelicht', song: song.id }], skips: [] });
  await call(A, 'POST', `/api/recordings/${rec.id}/publish`, { rev: draft.j?.rev ?? 0 });
  const take = await A.until(`const l=await (await fetch('/api/recordings')).json();return l.find(r=>r.take&&r.state==='published')`, 30000);
  const rel = (await call(A, 'POST', '/api/band/releases', { recording: take?.id, title: 'Kadelicht', kind: 'studio', audience: 'public', own_work: true, download: false, rights: true })).j;
  check(rel?.public_url?.startsWith('/p/' + slug + '/r/'), 'a public release of a take', rel);

  // ---------- 1. link previews as the crawlers see them ----------
  await previews('the release page', rel.public_url);
  // O10: a card made on the server (1200×630) from the band's photo or logo, else the drawn sleeve.
  await previews('the band page', '/p/' + slug);
  // E98: the press kit's link, pasted in a mail or chat to a venue: its own card, only ticked parts.
  await call(A, 'PATCH', '/api/band', { bio: 'Wij spelen liedjes van de kade.' });
  check((await call(A, 'PUT', '/api/band/presskit', { on: true, tracks: true, contact_text: 'Boekingen: Geheimpje 0612' })).status === 200, 'the press kit on, Muziek ticked, a contact typed but not ticked');
  await previews('the press kit', `/p/${slug}/perskit`);
  const kitTags = metaTags((await fetchAs(BASE, `/p/${slug}/perskit`, CRAWLERS.whatsapp)).text);
  check(/^Perskit · /.test(kitTags['og:title'] || '') && kitTags['og:url']?.endsWith(`/p/${slug}/perskit`) && !/kade|Geheimpje/.test(JSON.stringify(kitTags)), 'the press kit card: "Perskit · band", its own URL; the unticked bio and contact stay out', kitTags);
  await call(A, 'PUT', '/api/band/presskit', { on: true, bio: true, tracks: true, contact_text: '' });
  const kitBio = metaTags((await fetchAs(BASE, `/p/${slug}/perskit`, CRAWLERS.whatsapp)).text);
  check((kitBio['og:description'] || '').includes('liedjes van de kade'), 'with Stukje ticked the card carries the bio', kitBio);
  await previews('the public agenda', '/uitagenda');
  // A night's own page (P0-40, E26): the link a jam host pastes in a group chat or a story.
  // Its own day: an evening already planned on ASK would take the date ask below.
  const jam = (await call(A, 'POST', '/api/planner/events', { day: JAM, part: 'avond', kind: 'optreden', state: 'bevestigd', start: '20:00', place: 'Zaal Geheimpje', note: 'Zijdeur open' })).j;
  const jamSet = await call(A, 'PUT', `/api/scene/events/${jam.id}`, { visibility: 'hub', kind: 'jam', region: 'utrecht', address: 'Zijdeur 3', blurb: 'Open jam, iedereen welkom.', instruments: { bas: 1, drums: 0 }, public: true, rev: jam.rev, scene_rev: 0 });
  check(jamSet.status === 200, 'an open jam, Openbaar', jamSet);
  await previews("a night's own page", `/uitagenda/${jam.id}`);
  const nightTags = metaTags((await fetchAs(BASE, `/uitagenda/${jam.id}`, CRAWLERS.whatsapp)).text);
  check(nightTags['og:title']?.includes('Open jam') && nightTags['og:description']?.includes('Bas') && !/Zijdeur|Geheimpje/.test(JSON.stringify(nightTags)), "the night's card names the kind and the instruments, never the place", nightTags);
  // The place's name (P0-45, E61): the agenda's card in a chat says whose agenda it is.
  check((await call(A, 'PUT', '/api/admin/public-house', { name: 'Poppodium De Kelder', intro: 'Elke donderdag een open jam.' })).status === 204, 'the admin names the place');
  await previews('the public agenda with the place\'s name', '/uitagenda');
  const houseTags = metaTags((await fetchAs(BASE, '/uitagenda', CRAWLERS.whatsapp)).text);
  check(houseTags['og:site_name'] === 'Poppodium De Kelder' && houseTags['og:title'] === 'Uitagenda van Poppodium De Kelder', "the agenda's card carries the place's name", houseTags);
  check((await call(A, 'PUT', '/api/admin/public-house', { name: '', intro: '' })).status === 204 && metaTags((await fetchAs(BASE, '/uitagenda', CRAWLERS.whatsapp)).text)['og:site_name'] === 'Akkoord', 'no name: the card says Akkoord again');
  // A band-only page: the crawler has no session, so the card may name the
  // app and the kind of page, never what is on it (E11).
  await previews('a rehearsal link (band-only)', `/afspraak/${reh.id}`);

  // ---------- 2. the share line ----------
  // The release: Delen hands the OS share sheet the title and the public link.
  await A.go('/scene/luisteren');
  const shareBtn = `[data-listen=eigen] [data-release="${rel.id}"] [data-ls-share]`;
  check(await A.until(`return !!document.querySelector('${shareBtn}')`, 8000), 'the release has Delen in Luisteren');
  await A.click(shareBtn);
  await A.until(`return document.querySelector('#relShare[open] [data-share-native]')`);
  await A.ev(`window.__shared.length=0`);
  await A.click('#relShare [data-share-native]');
  const shared = await A.until(`return window.__shared[0]`);
  const line = shared ? shareLine(shared) : '';
  check(shared?.share?.url === BASE + rel.public_url && /Kadelicht/.test(line) && !leaks(line, [...LYRIC, ...PRIVATE]).length, 'the release share line: title, band and the public link', shared);
  const opened = await fetchAs(BASE, new URL(shared?.share?.url || BASE).pathname, CRAWLERS.whatsapp);
  check(opened.status === 200 && metaTags(opened.text)['og:title']?.includes('Kadelicht'), 'the shared link opens the release for someone without an account', opened.status);
  await A.ev(`document.getElementById('relShare')?.close()`);
  // A date: Delen on the rehearsal gives "Repetitie do 14 · 19:30 · Oefenhok Noord · Kun je? → link" in the reader's language.
  await A.go(`/afspraak/${reh.id}`);
  await A.until(`return !!document.querySelector('main,#app')`);
  await A.ev(`window.__shared.length=0`);
  const dateShare = await A.ev(`const b=[...document.querySelectorAll('button,a')].find(b=>b.offsetWidth&&(b.matches('[data-share],[data-share-native]')||/^\\s*Delen\\b/.test(b.textContent)));if(!b)return null;b.click();await new Promise(r=>setTimeout(r,600));return window.__shared[0]||null`);
  const dateLine = dateShare ? shareLine(dateShare) : '';
  // G22: the link is the date's group link (/prik/a{id}-…), answered signed out.
  const GROUP = new RegExp(`/prik/a${reh.id}-[A-Za-z0-9_-]{24}$`);
  const dateProblems = dateShare ? shareLineProblems(dateLine, { locale: 'nl', day: REH, time: '19:30', place: 'Oefenhok Noord', base: BASE }) : ['no Delen on the date'];
  if (dateShare && !GROUP.test(dateLine)) dateProblems.push('not the date\'s group link');
  check(!dateProblems.length, 'a date shares one line with the day, time, place and its group link', dateProblems);
  check(/Kom je\?|Kun je\?/.test(dateLine) && !leaks(dateLine, [...LYRIC, 'Geheimpje', 'Lars']).length, 'the date line asks Kom je? and carries no notes or lyrics', dateLine);
  // The date page with Delen at both widths, as evidence for the queue.
  const SHOT = process.env.E2E_SHOTS;
  if (SHOT) {
    mkdirSync(SHOT, { recursive: true });
    await A.shot(join(SHOT, 'e11-date-390.png'));
    await A.size(1440, 900); await sleep(400); await A.shot(join(SHOT, 'e11-date-1440.png')); await A.size(390, 844);
  }
  {
    // On the desk Delen sits in the page's own header row.
    await A.size(1440, 900);
    await A.ev(`window.__shared.length=0`);
    const wide = await A.until(`const b=document.querySelector('#vAfspraak.active .afacts [data-share]');if(!b?.offsetWidth)return null;b.click();await new Promise(r=>setTimeout(r,400));return window.__shared[0]||null`, 6000);
    check(wide && shareLine(wide) === dateLine, '1440: Delen in the date\'s header shares the same line', wide);
    await A.size(390, 844);
  }
  // E11: what the group chat does with that line, end to end.
  const dateURL = (dateLine.match(/https?:\/\/\S+/) || [])[0] || BASE + '/afspraak/0';
  const datePath = new URL(dateURL).pathname + new URL(dateURL).search;
  // The group link page shows the band's first names by design (G18, G22): only notes, places of others and lyrics are private there.
  await previews('the shared date link', datePath, undefined, ['Geheimpje', 'Zijdeur']);
  // Lars taps it in the group chat, signed in: the date with his own row first (G22), one tap answers.
  await plain(L, dateURL);
  check(await L.until(`const f=document.querySelector('#prikList li');return f?.id==='prikMe'&&f.textContent.includes('Lars')&&/Kom je\?/.test(document.body.innerText)&&/Oefenhok Noord/.test(document.body.innerText)`, 10000),
    'signed in, the shared date opens its group link with his own row first', await L.ev(`return location.pathname+location.search`));
  await L.ev(`document.querySelector('#prikMe .seg .ch').click()`);
  const larsAnswer = async () => { for (const end = Date.now() + 8000; Date.now() < end; await sleep(250)) { const a = sql(`SELECT answer FROM availability WHERE member_id=(SELECT id FROM members WHERE display_name='Lars') AND day='${REH}' AND part='avond'`); if (a) return a } return '' };
  check(await larsAnswer() === 'kan', 'Lars answers Kan from the link in one tap');
  {
    const O = await newPage(BASE);
    await O.size(390, 844);
    await plain(O, dateURL);
    check(await O.until(`return !!document.getElementById('prikList')&&!document.getElementById('loginCard')&&location.pathname===${JSON.stringify(new URL(dateURL).pathname)}`, 10000), 'signed out, the shared date opens without a sign-in (G22)', await O.ev(`return location.pathname`));
    check(!leaks(await O.ev(`return document.body.innerText`), [...LYRIC, 'Geheimpje', 'Zijdeur']).length, 'signed out, the date page carries no notes or lyrics');
    await O.closeTab();
  }
  // The planner's day sheet: Delen on the date's card, one tap after opening the day.
  await A.go(`/planner/${REH.slice(0, 7)}?event=${reh.id}`);
  await A.ev(`window.__shared.length=0`);
  const plShare = await A.until(`const b=document.querySelector('.plev[data-ev="${reh.id}"] [data-share]');if(!b?.offsetWidth)return null;b.click();await new Promise(r=>setTimeout(r,400));return window.__shared[0]||null`, 8000);
  if (SHOT) { await A.shot(join(SHOT, 'e11-planner-390.png')); await A.size(1440, 900); await sleep(400); await A.shot(join(SHOT, 'e11-planner-1440.png')); await A.size(390, 844) }
  // A confirmed gig (leader 22 Dec, "Open zetten"): Delen in view on its card, one tap from the day view, at both widths;
  // the card keeps three actions and Meer, Taken sits under Meer.
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go(`/planner/${GIG.slice(0, 7)}?event=${gig.id}`);
    await A.ev(`window.__shared.length=0`);
    const card = `.plev[data-ev="${gig.id}"]`;
    const gs = await A.until(`const b=document.querySelector('${card} .plactions [data-share]');if(!b?.offsetWidth)return null;b.click();await new Promise(r=>setTimeout(r,400));return window.__shared[0]||null`, 8000);
    check(gs && !shareLineProblems(shareLine(gs), { locale: 'nl', day: GIG, time: '20:30', place: 'De Kroeg', base: BASE }).length && new RegExp(`/prik/a${gig.id}-`).test(shareLine(gs)), `${w}: a confirmed gig shares from its card in the day view in one tap, with its group link`, gs);
    const acts = await A.ev(`const c=document.querySelector('${card}');return {acts:c.querySelectorAll('.plactions>:not(.plmorebtn)').length,crew:!c.querySelector('[data-crew-event]')}`);
    check(acts.acts <= 3 && acts.crew, `${w}: the gig card keeps three actions in view; Taken is on the gig's page (I09)`, acts);
  }
  await A.size(390, 844);
  await A.go(`/planner/${REH.slice(0, 7)}?event=${reh.id}`);
  check(plShare && shareLine(plShare) === dateLine, 'the day sheet shares the same date line and group link', plShare);
  // A set, a leerlijst and a take: Delen in at most two taps, a line and a link that opens the page.
  const viaSheet = async (path, label) => {
    await A.go(path);
    await A.ev(`window.__shared.length=0`);
    await A.until(`return document.querySelector('.view.active .objhead .objmore')?.offsetWidth`, 8000);
    await A.click('.view.active .objhead .objmore');
    return A.until(`const i=[...document.querySelectorAll('[role=menuitem]')].find(b=>b.offsetWidth&&b.textContent.trim()===${JSON.stringify(label)});if(!i)return null;i.click();await new Promise(r=>setTimeout(r,400));return window.__shared[0]||null`, 6000);
  };
  const setShare = await viaSheet(`/setlijsten/${set.id}`, 'Naar de groepsapp');
  const setLineTxt = setShare ? shareLine(setShare) : '';
  check(/Setlijst Winterset/.test(setLineTxt) && /1 liedje/.test(setLineTxt) && /^\/setlijst\/l[\w-]{24}$/.test(new URL((setLineTxt.match(/https?:\/\/\S+/) || [BASE + '/x'])[0]).pathname) && !leaks(setLineTxt, LYRIC).length,
    'the set shares its name, size and its group link (⋯, then Naar de groepsapp; M21)', setLineTxt);
  const setURL = (setLineTxt.match(/https?:\/\/\S+/) || [])[0];
  if (setURL) {
    await previews('the shared set link', new URL(setURL).pathname);
    // M21: signed out, the set without a sign-in: order, key and its scat sheet, never a lyric or a name.
    const S = await newPage(BASE);
    await S.size(390, 844);
    await plain(S, setURL);
    const sv = await S.ev(`return {t:document.body.innerText,order:[...document.querySelectorAll('.order li')].map(l=>l.textContent),sheet:!!document.querySelector('.song .bars'),login:!!document.getElementById('loginCard')}`);
    check(/Winterset/.test(sv.t) && sv.order.length === 1 && /1\. Kadelicht/.test(sv.order[0]) && sv.sheet && !sv.login && !leaks(sv.t, [...LYRIC, ...PRIVATE]).length, 'signed out, the set opens without a sign-in: the order, the key and its scat sheet, no lyric or name (M21)', sv);
    await S.closeTab();
    // A member signed in on this device lands on the set in the app.
    await plain(L, setURL);
    check(await L.until(`return document.body.dataset.ready==='1'&&location.pathname.endsWith(${JSON.stringify('/setlijsten/' + set.id)})`, 10000), 'signed in, Lars opens the set in the app from its group link (M21)', await L.ev(`return location.pathname`));
  }
  const lars = +sql("SELECT id FROM members WHERE display_name='Lars'");
  check((await call(A, 'POST', '/api/leerlijsten', { member: lars, predecessor: 0 })).status < 300, 'Anna makes a leerlijst for Lars from the gig');
  await A.go('/band/leden#leerlijst');
  await A.ev(`window.__shared.length=0`);
  const listShare = await A.until(`const b=document.querySelector('[data-learn-share="${lars}"]');if(!b?.offsetWidth)return null;b.click();await new Promise(r=>setTimeout(r,400));return window.__shared[0]||null`, 8000);
  const listLineTxt = listShare ? shareLine(listShare) : '';
  const listURL = (listLineTxt.match(/https?:\/\/\S+/) || [])[0];
  check(/Werklijst voor Lars/.test(listLineTxt) && /1 liedje/.test(listLineTxt) && listURL && new URL(listURL).pathname.endsWith('/oefenen'), 'the leerlijst shares whose list, how many songs and a link', listLineTxt);
  if (listURL) {
    await previews('the shared leerlijst link', new URL(listURL).pathname + new URL(listURL).search);
    await plain(L, listURL);
    check(await L.until(`return document.body.dataset.ready==='1'&&document.querySelector('#prLearnG')?.offsetWidth&&/Kadelicht/.test(document.querySelector('#prLearnG').innerText)`, 10000), 'signed in, Lars opens his werklijst from the link', await L.ev(`return location.pathname+location.search`));
  }
  const takeShare = take ? await viaSheet(`/opnames/${take.id}`, 'Delen') : null;
  const takeLineTxt = takeShare ? shareLine(takeShare) : '';
  const takeURL = (takeLineTxt.match(/https?:\/\/\S+/) || [])[0];
  check(/Take Kadelicht/.test(takeLineTxt) && takeURL && new URL(takeURL).pathname.endsWith(`/opnames/${take?.id}`) && !leaks(takeLineTxt, LYRIC).length, 'the take shares its song, day and a link (⋯, then Delen)', takeLineTxt);
  if (takeURL) {
    await previews('the shared take link', new URL(takeURL).pathname);
    await plain(L, takeURL);
    check(await L.until(`return document.body.dataset.ready==='1'&&document.querySelector('#rCanvas')&&/Kadelicht/.test(document.body.innerText)`, 10000), 'signed in, Lars opens the take from the link', await L.ev(`return location.pathname`));
  }
  {
    // The set on the desk: Meer, then Delen (two taps).
    await A.size(1440, 900);
    await A.go(`/setlijsten/${set.id}`);
    await A.ev(`window.__shared.length=0`);
    await A.until(`return document.querySelector('#lMain [data-a=options]')?.offsetWidth`, 8000);
    await A.ev(`const o=document.querySelector('#lMain [data-a=options]');if(o.getAttribute('aria-expanded')!=='true')o.click()`);
    const wideSet = await A.until(`const b=document.querySelector('#lMain #lOptions [data-a=delen]');if(!b?.offsetWidth)return null;b.click();await new Promise(r=>setTimeout(r,400));return window.__shared[0]||null`, 6000);
    check(wideSet && shareLine(wideSet) === setLineTxt, '1440: the set shares the same line from Meer → Delen', wideSet);
    // A browser without a share sheet (desktop Firefox): the line and link go to the clipboard, and a toast says so.
    await A.ev(`window.__shared.length=0;Object.defineProperty(navigator,'share',{configurable:true,value:undefined})`);
    await A.click('#lMain #lOptions [data-a=delen]');
    const copied = await A.until(`const c=window.__shared[0];return c?.copied&&/Gekopieerd\. Plak het in de groepsapp\./.test(document.body.innerText)?c.copied:null`, 6000);
    check(copied === wideSet?.share?.text, 'without a share sheet the line and link are copied and a toast says so', copied);
    // The clipboard refused too: the line is shown to copy by hand, and Klaar closes it.
    await A.ev(`window.__shared.length=0;Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async()=>{throw new DOMException('denied','NotAllowedError')}})`);
    await A.click('#lMain #lOptions [data-a=delen]');
    const manual = await A.until(`const d=[...document.querySelectorAll('dialog[open]')].find(d=>d.querySelector('.selectall'));return d?d.querySelector('.selectall').textContent:null`, 6000);
    check(manual === wideSet?.share?.text, 'without a clipboard the line is shown to copy by hand', manual);
    await A.ev(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='Klaar')?.click()`);
    check(await A.until(`return ![...document.querySelectorAll('dialog[open]')].some(d=>d.querySelector('.selectall'))`, 4000), 'Klaar closes the copy dialog');
    await A.size(390, 844);
    await A.go('/'); // a new document: the share sheet and clipboard captures come back
  }

  // A set's Spotify playlist (E42): Anna saved the set to her Spotify and
  // tapped Delen; the group chat gets the playlist's own name and link, the
  // band's members open it in Spotify without a link of their own.
  {
    const keys = (await call(A, 'GET', '/api/admin/song-lookup')).j;
    check((await call(A, 'PUT', '/api/admin/song-lookup', { rev: keys?.rev ?? 0, spotify_id: 'fakeclient0001', spotify_secret: 'fakesecret0001' })).status === 200, 'setup: the app\'s Spotify keys (stand-in)');
    const sp = (await call(A, 'GET', '/api/admin/spotify')).j;
    check((await call(A, 'PUT', '/api/admin/spotify', { rev: sp?.rev ?? 0, on: true })).status === 200, 'setup: Spotify koppelen per lid on');
    const haven = (await call(A, 'POST', '/api/songs', { body: `Title: Havenlicht\nLink: https://open.spotify.com/track/1111111111AAAAAAAAAAAA\n\n[Couplet]\nC G\n${LYRIC[0]} op de pier\n` })).j;
    const spSet = (await call(A, 'POST', '/api/setlists', { name: 'Havenset', items: [{ song: haven?.id }] })).j;
    await A.go('/ik/instellingen#luisteren');
    await A.until(`return !!document.querySelector('[data-sp=link]:not([disabled])')`, 8000);
    await A.ev(`document.querySelector('[data-sp=link]').click()`);
    check(await A.until(`return location.pathname.endsWith('/ik/instellingen')&&!!document.querySelector('[data-sp-state=linked]')`, 12000), 'setup: Anna links her Spotify (stand-in consent)', await A.ev(`return location.href`));
    await A.go('/setlijsten/' + spSet?.id);
    await A.until(`return !!document.querySelector('.lhead [data-a=options]')`, 8000);
    await A.click('.lhead [data-a=options]');
    await A.until(`return !!document.querySelector('#lOptions [data-a=spotify]')`);
    await A.click('#lOptions [data-a=spotify]');
    await A.until(`return document.querySelector('dialog.spdlg[open] [data-sp-save]')`, 8000);
    await A.click('dialog.spdlg [data-sp-save]');
    const href = await A.until(`return document.querySelector('dialog.spdlg [data-sp-open]')?.href`, 10000);
    check(/^https:\/\/open\.spotify\.com\/playlist\//.test(href || ''), 'Anna saved the set as a playlist in Spotify', href);
    await A.ev(`window.__shared.length=0`);
    await A.until(`return document.querySelector('dialog.spdlg [data-sp-delen]')?.offsetWidth>0`, 6000);
    await A.click('dialog.spdlg [data-sp-delen]');
    const spShared = await A.until(`return window.__shared[0]`, 6000);
    const spLine = spShared ? shareLine(spShared) : '';
    check(spShared?.share?.url === href && /Havenset/.test(spLine), 'the playlist share line: the name Anna saw and the playlist\'s own Spotify link', spShared);
    check(!leaks(spLine, [...LYRIC, ...PRIVATE]).length && !spLine.includes(new URL(BASE).host), 'the playlist line carries no lyrics, member names or link into this server', spLine);
    await A.ev(`document.querySelector('dialog.spdlg [data-sp-close]')?.click()`);
    await A.go('/');
  }

  // ---------- 3. the calendar entry ----------
  const feed = (await call(A, 'POST', '/api/planner/feed')).j;
  const cal = await fetchAs(BASE, feed?.path || '/cal/none.ics', 'Google-Calendar-Importer');
  check(cal.status === 200 && /text\/calendar/.test(cal.type), 'the band calendar feed is a calendar', cal.status);
  check(!icsLint(cal.text).length, 'the band feed passes the RFC 5545 lint', icsLint(cal.text));
  const entry = raw => icsEvents(raw).find(e => e.props.UID?.value.startsWith(`event-${gig.id}@`));
  const before = entry(cal.text);
  check(before && /Optreden/.test(icsText(before.props.SUMMARY)) && before.props.DTSTART?.value.includes(GIG.replaceAll('-', '') + 'T2030') && icsText(before.props.LOCATION) === 'De Kroeg', 'the gig entry has its summary, start and place', before?.props);
  check(!leaks(cal.text, [...LYRIC, 'Joost', '0612345678', '06-12345678']).length, 'the feed carries no lyrics, contact person or phone', leaks(cal.text, [...LYRIC, 'Joost']));
  check(before && !icsEntryProblems(before).filter(p => !/^no LOCATION/.test(p)).length && before.props.DTSTART.params.TZID === 'Europe/Amsterdam' && before.props.DTEND?.params.TZID === 'Europe/Amsterdam' && before.props.DTEND.value > before.props.DTSTART.value && before.props.URL?.value.startsWith(BASE + '/') && before.props.URL.value.endsWith(`/afspraak/${gig.id}`),
    'the gig entry has DTSTART and DTEND in Europe/Amsterdam and a URL back to the date (O10)', before && [icsEntryProblems(before), before.props.DTEND, before.props.URL]);
  // An edit keeps the UID, so the calendar updates the entry instead of adding one.
  const cur = (await call(A, 'GET', `/api/planner/events/${gig.id}`)).j;
  await call(A, 'PUT', `/api/planner/events/${gig.id}`, { ...cur, place: 'De Kroeg, zaal 2', rev: cur?.rev });
  const after = entry((await fetchAs(BASE, feed.path, 'Google-Calendar-Importer')).text);
  check(after?.props.UID.value === before?.props.UID.value && +after?.props.SEQUENCE?.value > +before?.props.SEQUENCE?.value && icsText(after?.props.LOCATION) === 'De Kroeg, zaal 2',
    'after an edit the entry keeps its UID with a higher SEQUENCE and the new place', [before?.props.UID, after?.props.UID, after?.props.SEQUENCE]);
  // The public band calendar: the approved fields only.
  const pub = await fetchAs(BASE, `/p/${slug}/agenda.ics`, 'Mozilla/5.0');
  const pubGig = icsEvents(pub.text)[0];
  check(!icsLint(pub.text).length && pubGig && /Optreden/.test(icsText(pubGig.props.SUMMARY)), 'the public band calendar passes the lint and lists the gig', icsLint(pub.text));
  check(!leaks(pub.text, [...LYRIC, ...PRIVATE, 'Joost', 'Markt', 'Winterset']).length, 'the public calendar has no address, contact, set, notes or names', leaks(pub.text, [...LYRIC, ...PRIVATE, 'Joost', 'Markt', 'Winterset']));
  check(pubGig && !icsEntryProblems(pubGig, { place: 'De Kroeg', url: BASE + '/p/' + slug }).length, 'the public gig entry has DTSTART and DTEND with TZID, LOCATION and a URL to the band page (O10)', pubGig && icsEntryProblems(pubGig, { place: 'De Kroeg', url: BASE + '/p/' + slug }));
  // S83 (A1 1B): the gig's own row on the band page leads to that gig alone in a calendar and to its night page.
  const pageHTML = (await fetchAs(BASE, `/p/${slug}`, 'Mozilla/5.0')).text;
  const rowICS = pageHTML.match(new RegExp(`href="(/p/${slug}/agenda\\.ics\\?id=${gig.id})"`))?.[1];
  const rowNight = pageHTML.match(new RegExp(`href="(/uitagenda/${gig.id})"`))?.[1];
  const oneCal = rowICS ? await fetchAs(BASE, rowICS, 'Mozilla/5.0') : null;
  const oneGig = oneCal ? icsEvents(oneCal.text) : [];
  check(oneCal && !icsLint(oneCal.text).length && oneGig.length === 1 && oneGig[0].props.UID.value === pubGig?.props.UID.value && !leaks(oneCal.text, [...LYRIC, ...PRIVATE, 'Joost', 'Markt', 'Winterset']).length,
    'the gig row\'s own calendar link holds that gig alone, with the same UID as the band calendar and nothing private', [rowICS, oneGig.length]);
  const nightPage = rowNight ? await fetchAs(BASE, rowNight, 'Mozilla/5.0') : null;
  check(nightPage?.status === 200 && !leaks(nightPage.text, [...LYRIC, ...PRIVATE, 'Joost', 'Markt', 'Winterset']).length, 'the gig row links its public night page, which shows nothing private', [rowNight, nightPage?.status]);

  // ---------- 4. the mail ----------
  let mail = (await call(A, 'GET', '/api/admin/mail')).j;
  await call(A, 'PUT', '/api/admin/mail', { rev: mail?.rev ?? 0, host: 'smtp.voorbeeld.nl', port: 587, mode: 'starttls', user: 'akkoord', password: 'e2e-geheim', from: 'akkoord@voorbeeld.nl', from_name: 'Akkoord' });
  check((await call(A, 'POST', '/api/admin/mail/test', { to: 'beheer@voorbeeld.nl' })).j?.ok, 'a mail relay with a passed test mail');
  mail = (await call(A, 'GET', '/api/admin/mail')).j;
  check((await call(A, 'PUT', '/api/admin/mail', { rev: mail.rev, notices: true })).status === 200, 'notices by mail are on');
  await call(L, 'PUT', '/api/mail/address', { address: 'lars@voorbeeld.nl' });
  const confirm = await mailTo('lars@', m => mailLinks(m, BASE).some(u => u.includes('/m/v/')));
  const confirmURL = confirm && mailLinks(confirm, BASE).find(u => u.includes('/m/v/'));
  check(confirmURL && (await fetch(confirmURL, { method: 'POST', headers: { Origin: new URL(BASE).origin } })).ok && (await call(L, 'GET', '/api/mail')).j?.verified, 'Lars confirms his address from the mail');
  check((await call(L, 'GET', '/api/mail')).j?.kinds?.includes('events'), 'Lars gets mail about rehearsals and gigs');
  check((await call(L, 'GET', '/api/mail')).j?.kinds?.includes('datum'), 'and the date asks, Kun je?, by default (E13)');
  // Anna moves the rehearsal: the mail Lars gets.
  const r0 = (await call(A, 'GET', `/api/planner/events/${reh.id}`)).j;
  check((await call(A, 'PUT', `/api/planner/events/${reh.id}`, { ...r0, day: MOVED, rev: r0?.rev })).status === 200, 'Anna moves the rehearsal a day');
  const moved = await mailTo('lars@', m => /verplaatst/.test(m.subject));
  check(!!moved, 'Lars gets a mail that the rehearsal moved', mails().map(m => m.subject));
  if (moved) {
    check(!mailHeaderProblems(moved, BASE).length, 'the mail has a subject, a text part with a link home and one-click List-Unsubscribe', mailHeaderProblems(moved, BASE));
    check(!brandProblems(moved, BASE).length, 'the HTML part has inline images only and no links elsewhere', brandProblems(moved, BASE));
    check(moved.subject.includes('Wolvenband') && !leaks(moved.text + moved.html, [...LYRIC, 'Geheimpje']).length, 'the mail names the band, never notes or lyrics', moved.subject);
    const newDay = new Intl.DateTimeFormat('nl', { day: 'numeric', month: 'long' }).format(new Date(MOVED + 'T12:00:00'));
    check(moved.text.includes(newDay) && moved.text.includes('19:30') && moved.text.includes('Oefenhok Noord'), 'the moved mail says the new day, time and place (O10)', [moved.subject, moved.text.split('\n')[0]]);
    const link = mailLinks(moved, BASE).find(u => !/\/m\/u\/|\/ik\/instellingen/.test(u));
    check(!!link, 'the mail links to the date', mailLinks(moved, BASE));
    if (link) {
      await plain(L, link);
      check(await L.until(`return document.body.dataset.ready==='1'&&/Oefenhok Noord/.test(document.body.innerText)&&!document.getElementById('loginCard')?.open`, 10000), 'signed in, the link opens the moved rehearsal', await L.ev(`return location.pathname+location.search`));
      // The bell says the new day too, the way the mail does ("… is verplaatst naar za 14 feb").
      await L.until(`const b=document.getElementById('noticeBtn');return b&&!b.hidden`, 8000);
      await L.ev(`document.getElementById('noticeBtn').click()`);
      const bellDay = await L.ev(`return new Date(${JSON.stringify(MOVED + 'T12:00')}).toLocaleDateString('nl-NL',{weekday:'short',day:'numeric',month:'short'})`);
      const bellOk = await L.until(`return [...document.querySelectorAll('.ntl li')].some(li=>li.innerText.includes('verplaatst naar '+${JSON.stringify(bellDay)}))`, 8000);
      check(bellOk, 'the bell says the moved rehearsal\'s new day (O10)', [bellDay, await L.ev(`return [...document.querySelectorAll('.ntl li')].map(li=>li.innerText).filter(t=>/verplaatst/.test(t))`)]);
      await L.ev(`document.getElementById('inspX')?.click()`);
      const O = await newPage(BASE);
      await O.size(390, 844);
      await plain(O, link);
      const path = new URL(link).pathname;
      check(await O.until(`const d=document.getElementById('loginCard');return d?.open&&location.pathname===${JSON.stringify(path)}`, 10000), 'signed out, the link asks to sign in and keeps the page', await O.ev(`return location.pathname`));
      check(!leaks(await O.ev(`return document.body.innerText`), [...LYRIC, ...PRIVATE, 'Oefenhok']).length, 'signed out, nothing of the band shows behind the sign-in');
    }
    // One-click unsubscribe the way a mail client does it (RFC 8058); last, it ends Lars's mail.
    const unsub = moved.hdr('List-Unsubscribe').slice(1, -1);
    const one = await fetch(unsub, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    check(one.ok && !(await call(L, 'GET', '/api/mail')).j?.kinds?.length, 'one-click unsubscribe from the mail client stops the mail', one.status);
    await call(L, 'PUT', '/api/mail/prefs', { kinds: ['events', 'datum'], digest: false });
  }
  // A date ask: the quiet member answers from the mail (the ask, the date, Kan and Kan niet).
  // The gig above asked the band earlier (its own ask, not part of this date's run).
  sql(`UPDATE notices SET created_at = created_at - 3600000 WHERE kind = 'reminder'`);
  const askEv = (await call(A, 'POST', '/api/planner/events', { day: ASK, part: 'avond', kind: 'repetitie', start: '19:30', place: 'Oefenhok Noord', state: 'voorstel' })).j;
  // E11: a date ask shares as a question, Kun je?, with the same day, time, place and link.
  await A.go(`/afspraak/${askEv?.id}`);
  await A.ev(`window.__shared.length=0`);
  const askShare = await A.until(`const b=[...document.querySelectorAll('#vAfspraak.active [data-share]')].find(b=>b.offsetWidth);if(!b)return null;b.click();await new Promise(r=>setTimeout(r,400));return window.__shared[0]||null`, 8000);
  const askLine = askShare ? shareLine(askShare) : '';
  check(/Kun je\?/.test(askLine) && !shareLineProblems(askLine, { locale: 'nl', day: ASK, time: '19:30', place: 'Oefenhok Noord', base: BASE }).length && new RegExp(`/prik/a${askEv?.id}-`).test(askLine), 'a date ask shares Kun je? with the day, time, place and its group link', askLine);
  // E13: the new date asks the band itself (Datumvragen standaard aan); the quiet member answers from the mail.
  check((await call(A, 'POST', '/api/reminders', { event: askEv?.id, day: ASK, part: 'avond' })).j?.already === true, 'the new date already asked the band: a Herinner the same day sends nothing twice');
  const ask = await mailTo('lars@', m => m.name > (moved?.name || '') && /\/m\/a\//.test(m.text) && m.text.includes(`event=${askEv?.id}`), 15000);
  const answerLinks = ask ? mailLinks(ask, BASE).filter(u => /\/m\/a\//.test(u)) : [];
  check(answerLinks.length === 2 && /Kan: http\S+\/m\/a\//.test(ask.text) && /Kan niet: http\S+\/m\/a\//.test(ask.text), 'a date ask reaches the member by mail with the ask and two answer links, Kan and Kan niet', ask?.text ?? { mails: mails().filter(m => m.name > (moved?.name || '')).map(m => m.subject + ' | ' + m.text.slice(0, 400)), notices: sql(`SELECT group_concat(n.id||':'||n.kind||':'||coalesce(n.what,'')||':'||coalesce(n.day,'')||':'||n.created_at||':'||coalesce(n.read_at,''), ' ; ') FROM notices n JOIN members m ON m.id=n.member_id WHERE m.display_name='Lars'`), avail: sql(`SELECT group_concat(a.day||':'||a.part||':'||a.answer, ' ; ') FROM availability a JOIN members m ON m.id=a.member_id WHERE m.display_name='Lars'`) });
  if (ask) {
    check(!mailHeaderProblems(ask, BASE).length, 'the ask mail has a subject, a text part with a link home and one-click List-Unsubscribe', mailHeaderProblems(ask, BASE));
    check(!brandProblems(ask, BASE).length && answerLinks.every(u => ask.html.includes(u)), 'the HTML part carries both answer buttons, inline images only', brandProblems(ask, BASE));
    check(/Wolvenband/.test(ask.subject) && !leaks(ask.text + ask.html, [...LYRIC, 'Geheimpje', 'Oefenhok']).length, 'the ask mail names the band and the day, never the place, notes or lyrics', ask.subject);
    check(mailLinks(ask, BASE).some(u => new URL(u).pathname.startsWith(`/b/${slug}/planner/`) && u.includes(`event=${askEv?.id}`)), 'Misschien or anything else: the mail links to the day in the app', mailLinks(ask, BASE));
  }
  const asked = () => sql(`SELECT coalesce((SELECT answer FROM availability a JOIN members m ON m.id=a.member_id WHERE m.display_name='Lars' AND a.day='${ASK}' AND a.part='avond'),'')`);
  const [kanURL, nietURL] = answerLinks;
  if (kanURL && nietURL) {
    // A link scanner and the chat crawlers fetch every link: nothing is answered.
    for (const ua of ['Mozilla/5.0 (compatible; MSOffice-SafeLinks)', CRAWLERS.whatsapp]) for (const u of answerLinks) await fetchAs(BASE, new URL(u).pathname, ua);
    check(asked() === '', 'fetching the answer links (a mail scanner, a chat preview) answers nothing', asked());
    // Lars, signed out on his phone, taps Kan in the mail: the question, one button, the answer.
    const M = await newPage(BASE);
    await M.size(390, 844);
    await plain(M, kanURL);
    check(await M.until(`const p=document.getElementById('askPage');return p?.dataset.state==='ask'&&/Kun je/.test(p.innerText)&&/Repetitie om 19:30/.test(p.innerText)&&!/Oefenhok/.test(document.body.innerText)`), 'the link opens the question: the band, the day, Kun je?, the time; never the place', await M.ev(`return document.body.innerText.slice(0,300)`));
    if (process.env.E2E_SHOTS) { mkdirSync(process.env.E2E_SHOTS, { recursive: true }); await M.shot(join(process.env.E2E_SHOTS, 'e13-ask-390.png')) }
    await M.size(1440, 900); if (process.env.E2E_SHOTS) await M.shot(join(process.env.E2E_SHOTS, 'e13-ask-1440.png')); await M.size(390, 844);
    check(await M.ev(`const b=document.getElementById('askGo');const r=b?.getBoundingClientRect();return !!r&&r.height>=44&&r.bottom<=innerHeight&&b.textContent==='Kan'&&document.documentElement.scrollWidth<=innerWidth+1`), 'one Kan button in reach on the phone, no sideways scroll');
    await M.ev(`document.getElementById('askGo').click()`);
    check(await M.until(`return document.getElementById('askPage')?.dataset.state==='saved'&&/Genoteerd: Kan/.test(document.body.innerText)`, 8000) && asked() === 'kan', 'one tap: Genoteerd, Lars can (his own answer)', asked());
    if (process.env.E2E_SHOTS) { mkdirSync(process.env.E2E_SHOTS, { recursive: true }); await M.shot(join(process.env.E2E_SHOTS, 'e13-saved-390.png')) }
    const jar = (await M.send('Network.getCookies', { urls: [BASE] })).cookies || [];
    check(!jar.length, 'the answer link signed nobody in (no cookie on this browser)', jar.map(c => c.name));
    // Toch anders: the other answer once more, or the day in the app for Misschien.
    await M.ev(`document.querySelector('#askOther summary').click()`);
    check(await M.until(`const f=document.getElementById('askFlip');return f?.offsetWidth>0&&f.textContent==='Kan niet'&&document.getElementById('askMore')?.getAttribute('href')?.includes('event=${askEv?.id}')`), 'Toch anders offers Kan niet and the day in the app');
    if (process.env.E2E_SHOTS) { mkdirSync(process.env.E2E_SHOTS, { recursive: true }); await M.shot(join(process.env.E2E_SHOTS, 'e13-other-390.png')) }
    await M.ev(`document.getElementById('askFlip').click()`);
    check(await M.until(`return /Genoteerd: Kan niet/.test(document.body.innerText)`, 8000) && asked() === 'niet', 'Toch anders: now Kan niet', asked());
    // Once: the used link says so; the mail's Kan niet still works once.
    await plain(M, kanURL);
    check(await M.until(`return document.getElementById('askPage')?.dataset.state==='expired'`), 'a used link says it no longer works and points to the agenda');
    if (process.env.E2E_SHOTS) { mkdirSync(process.env.E2E_SHOTS, { recursive: true }); await M.shot(join(process.env.E2E_SHOTS, 'e13-expired-390.png')) }
    const n1 = await fetch(nietURL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'same-origin' }, body: 'antwoord=niet' });
    const n2 = await fetch(nietURL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'same-origin' }, body: 'antwoord=niet' });
    check(n1.status === 200 && n2.status === 404, 'each answer link works once', [n1.status, n2.status]);
    const cross = await fetch(kanURL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'cross-site' }, body: 'antwoord=kan' });
    check(cross.status === 404 && asked() === 'niet', 'another site cannot post an answer link', cross.status);
    // Lars sees it in the app as his own answer.
    await L.go(`/afspraak/${askEv?.id}`);
    // I09: the page shows his answer on the Kom je? line (the buttons live in the day sheet).
    check(await L.until(`return document.querySelector('#vAfspraak .afkomline')?.dataset.mine==='niet'`), 'in the app, Kom je? shows Kan niet as his own answer');
  }
  // Several new dates in a row (askbundle.go): one mail, every date with its own Kan and Kan niet.
  const runDays = [12, 13].map(k => { const x = new Date(); x.setDate(x.getDate() + k); return x.toISOString().slice(0, 10) });
  sql(`UPDATE notices SET created_at = created_at - 3600000 WHERE kind = 'reminder'`); // earlier asks: not part of this run
  const runEvs = [];
  for (const d of runDays) runEvs.push((await call(A, 'POST', '/api/planner/events', { day: d, part: 'avond', kind: 'repetitie', state: 'voorstel' })).j);
  const runMail = await mailTo('lars@', m => m.name > (ask?.name || '') && /2 nieuwe datums: kun je\?/.test(m.text), 20000);
  const runLinks = runMail ? mailLinks(runMail, BASE).filter(u => /\/m\/a\//.test(u)) : [];
  check(runMail && runLinks.length === 4 && runLinks.every(u => runMail.html.includes(u)), 'two new dates in a row: one mail "2 nieuwe datums: kun je?" with Kan and Kan niet for each date', runMail?.text);
  if (runMail) {
    const ok = await fetch(new URL(runLinks[0], BASE), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'same-origin', Origin: new URL(BASE).origin }, body: 'antwoord=kan', redirect: 'manual' });
    const larsRun = sql(`SELECT count(*) FROM availability a JOIN members m ON m.id=a.member_id WHERE m.display_name='Lars' AND a.day IN ('${runDays[0]}','${runDays[1]}')`);
    check(ok.status === 200 && String(larsRun).trim() === '1', 'each date in the run mail answers only that date', [ok.status, larsRun]);
  }

  // Verrekenen by mail (E52): Anna paid the band's pizza for herself and Lars and
  // settles up; Lars gets the band and a fixed line, never the amount, the
  // description or a name, and the link opens the band's Pot with his transfer.
  {
    await call(L, 'PUT', '/api/mail/prefs', { kinds: ['events', 'datum', 'wbw'], digest: false });
    const anna = +sql("SELECT id FROM members WHERE display_name='Anna'");
    const pizza = await call(A, 'POST', '/api/wbw/expenses', { description: 'Pizza Geheimpje', amount: 2468, payer: anna, mode: 'weights', parts: [anna, lars].map(member => ({ member, weight: 1 })) });
    check(pizza.status === 201, 'setup: Anna paid € 24,68 of pizza for herself and Lars', pizza);
    // The expense has its own notice ("Anna zette een uitgave met jou erin"):
    // let its mail go first, so the Verrekenen mail carries only the settle line.
    const spent = await mailTo('lars@', m => m.name > (runMail?.name || ask?.name || '') && /zette een uitgave/.test(m.text), 20000);
    check(!!spent, 'setup: Lars got the expense notice by mail first', mails().map(m => m.subject));
    const potNow = (await call(A, 'GET', `/api/pot?year=${new Date().getFullYear()}`)).j;
    const sug = potNow?.money?.suggestion ?? [];
    check(sug.length === 1 && (await call(A, 'POST', '/api/pot/verrekenen', { transfers: sug })).status === 201, 'Anna sends the one transfer Verrekenen suggests', sug);
    const settle = await mailTo('lars@', m => m.name > (spent?.name || runMail?.name || ask?.name || '') && /verrekent/.test(m.text), 20000);
    check(!!settle, 'Lars gets a mail that the band settles up', mails().map(m => m.subject));
    if (settle) {
      check(!mailHeaderProblems(settle, BASE).length, 'the Verrekenen mail has a subject, a text part with a link home and one-click List-Unsubscribe', mailHeaderProblems(settle, BASE));
      check(!brandProblems(settle, BASE).length, 'the Verrekenen mail\'s HTML part has inline images only and no links elsewhere', brandProblems(settle, BASE));
      check(settle.text.includes('Wolvenband verrekent: er staat een overboeking met jou klaar'), 'the mail names the band and the fixed line', settle.text.split('\n').slice(0, 6));
      const all = settle.subject + settle.text + settle.html;
      check(!leaks(all, [...LYRIC, 'Geheimpje', 'Pizza', 'Anna', '€', '12,34', '12.34']).length, 'the Verrekenen mail carries no amount, description or name', leaks(all, [...LYRIC, 'Geheimpje', 'Pizza', 'Anna', '€', '12,34', '12.34']));
      const potLink = mailLinks(settle, BASE).find(u => /\/b\/[^/]+\/band\/geld$/.test(new URL(u).pathname));
      check(!!potLink, 'the mail links to the band\'s Geld', mailLinks(settle, BASE));
      if (potLink) {
        await plain(L, potLink);
        check(await L.until(`return document.body.dataset.ready==='1'&&location.pathname.endsWith('/band/geld')&&[...document.querySelectorAll('#potOpen li')].some(l=>/12,34/.test(l.textContent)&&l.textContent.includes('Anna'))`, 15000), 'signed in, the link opens the Pot with his transfer to Anna', await L.ev(`return location.pathname`));
        const O = await newPage(BASE);
        await O.size(390, 844);
        await plain(O, potLink);
        check(await O.until(`const d=document.getElementById('loginCard');return d?.open&&location.pathname===${JSON.stringify(new URL(potLink).pathname)}`, 10000), 'signed out, the Pot link asks to sign in and keeps the page', await O.ev(`return location.pathname`));
        check(!leaks(await O.ev(`return document.body.innerText`), ['Geheimpje', 'Pizza', '12,34']).length, 'signed out, nothing of the money shows behind the sign-in');
        await O.closeTab();
      }
    }
  }

  // Volgen per e-mail (E64): a fan without an account follows from the band
  // page; what reaches the inbox: a confirm mail, then the news with RFC 8058
  // headers, links that open without an account, never lyrics or band data.
  const mcfg = (await call(A, 'GET', '/api/admin/mail')).j;
  check((await call(A, 'PUT', '/api/admin/mail', { rev: mcfg?.rev, fans: true })).j?.fans === true, 'fans may follow bands by mail');
  // M50: the first POST answers the check page; its proof of work, solved here as its script would, goes on.
  const folPost = body => fetch(BASE + '/p/' + slug + '/volgen', { method: 'POST', redirect: 'manual', body,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'same-origin', 'Accept-Language': 'nl' } });
  const gateRes = await folPost('address=fan%40voorbeeld.nl');
  const gateHtml = await gateRes.text();
  const [, gch, gbits] = gateHtml.match(/data-challenge="([^"]+)" data-bits="(\d+)"/) || [];
  check(gateRes.status === 200 && gch && /script-src 'sha256-/.test(gateRes.headers.get('content-security-policy') || ''), 'M50: the follow form answers a check page whose script runs by its hash only', gateRes.status);
  const { createHash } = await import('node:crypto');
  let gnonce = 0;
  for (; ; gnonce++) { const h = createHash('sha256').update(`${gch}:${gnonce}`).digest(); let z = 0; for (const b of h) { if (b === 0) { z += 8; continue } z += Math.clz32(b) - 24; break } if (z >= +gbits) break }
  await sleep(4200);
  const fol = await folPost(`address=fan%40voorbeeld.nl&challenge=${encodeURIComponent(gch)}&nonce=${gnonce}`);
  check(fol.status === 303 && /volgen=verstuurd/.test(fol.headers.get('location') || ''), 'the follow form answers: check your mail', fol.status);
  const fc = await mailTo('fan@', m => mailLinks(m, BASE).some(u => u.includes('/m/volg/')));
  check(!!fc && /Wolvenband/.test(fc.subject) && !fc.hdr('List-Unsubscribe') && !leaks(fc.text + fc.html, [...LYRIC, ...PRIVATE]).length, 'the confirm mail names the band, asks to confirm, no lyrics or member names', fc?.subject);
  const fcURL = fc && mailLinks(fc, BASE).find(u => u.includes('/m/volg/'));
  // The public routes share one limiter per address and wall-clock minute (60 requests), and this
  // script has fetched every preview from the same address by now: a 429 here says when the window
  // was full, not whether a fan's link opens. A fan clicks from their own address, so retry once
  // in the next minute window.
  const fresh = async f => { let r = await f(); if (r?.status === 429) { await sleep(60500 - Date.now() % 60000); r = await f() } return r };
  const fcOK = fcURL && await fresh(() => fetch(fcURL, { method: 'POST', headers: { Origin: new URL(BASE).origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'soort=ja' }));
  const fcBody = fcOK ? await fcOK.text() : '';
  check(fcOK?.ok && /data-state="volgt"/.test(fcBody), 'the fan confirms from the mail', fcOK?.status + ' ' + (fcBody.match(/<h1>[^<]*/)?.[0] || ''));
  // New: a second release and a public gig.
  const rec2 = await A.ev(`${MAKE_WAV}
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Repetitie twee',day:'${REH}',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
  const ready2 = await A.until(`const r=await (await fetch('/api/recordings/${rec2.id}')).json();return r.duration>11&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')&&r`, 30000);
  const draft2 = await call(A, 'PUT', `/api/recordings/${rec2.id}`, { name: 'Repetitie twee', day: REH, part: 'avond', state: 'draft', duration: ready2?.duration ?? 12, rev: ready2?.rev ?? 0, chapters: [{ start: 1, end: 9, title: 'Havenlicht', song: song.id }], skips: [] });
  await call(A, 'POST', `/api/recordings/${rec2.id}/publish`, { rev: draft2.j?.rev ?? 0 });
  const take2 = await A.until(`const l=await (await fetch('/api/recordings')).json();return l.find(r=>r.take&&r.state==='published'&&r.id!==${take?.id ?? 0})`, 30000);
  const rel2 = (await call(A, 'POST', '/api/band/releases', { recording: take2?.id, title: 'Havenlicht', kind: 'studio', audience: 'public', own_work: true, download: false, rights: true })).j;
  const gig2 = (await call(A, 'POST', '/api/planner/events', { day: ymd(new Date(Date.now() + 26 * 864e5)), part: 'avond', kind: 'optreden', start: '21:00', place: 'Zaal West', note: 'Geheimpje van de band' })).j;
  check(rel2?.public_url && (await call(A, 'PUT', `/api/band/page/gigs/${gig2?.id}`, { public: true })).status === 204, 'a new public release and a new public gig');
  let fanNews = [];
  for (const end = Date.now() + 30000; Date.now() < end; await sleep(500)) {
    fanNews = mails().filter(m => m.to.toLowerCase().includes('fan@') && /\/m\/volg-stop\//.test(m.text));
    const all = fanNews.map(m => m.text).join('\n');
    if (/Havenlicht/.test(all) && /21:00/.test(all)) break;
  }
  const newsText = fanNews.map(m => m.text).join('\n');
  check(/Havenlicht/.test(newsText) && /21:00/.test(newsText) && !/Zaal West/.test(newsText) && !/Kadelicht|De Kroeg/.test(newsText), 'the fan gets the new release and the new gig (without the planner\'s place, M49), nothing from before', fanNews.map(m => m.subject));
  for (const m of fanNews) {
    check(!mailHeaderProblems(m, BASE).length, 'a fan mail has a subject, a text part with a link and one-click List-Unsubscribe', mailHeaderProblems(m, BASE));
    check(!leaks(m.subject + m.text + m.html, [...LYRIC, ...PRIVATE, 'Joost', 'Markt', 'Winterset']).length, 'a fan mail has no lyrics, member names, notes, address, contact or set', leaks(m.text + m.html, [...LYRIC, ...PRIVATE]));
    for (const u of mailLinks(m, BASE).filter(u => !u.includes('/m/volg-stop/'))) {
      const r = await fresh(() => fetchAs(BASE, new URL(u).pathname, 'Mozilla/5.0'));
      check(r.status === 200, 'a link in the fan mail opens without an account: ' + new URL(u).pathname, r.status);
    }
  }
  const fstop = fanNews[0]?.hdr('List-Unsubscribe').slice(1, -1);
  const fone = fstop && await fresh(() => fetch(fstop, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' }));
  check(fone?.ok && sql("SELECT count(*) FROM mail_follows WHERE lower(address) LIKE 'fan@%'") === '0', 'one click from the mail program deletes the fan address', fone?.status);

  // ---------- 5. brief and lesson links: the set without lyrics ----------
  const brief = (await call(A, 'POST', `/api/planner/events/${gig.id}/briefs`, { contact: true, setlist: true })).j;
  const b = await fetchAs(BASE, brief?.path || '/optreden/none', 'Mozilla/5.0');
  const bText = visibleText(b.text);
  check(b.status === 200 && /Kadelicht/.test(bText) && /20:30/.test(bText), 'the brief link shows the set and the time without an account', b.status);
  check(!leaks(previewText(b.text), [...LYRIC, 'Anna', 'Lars', 'Geheimpje', 'Zijdeur']).length, 'the brief link has no lyrics, notes or member names (rule 1)', leaks(previewText(b.text), [...LYRIC, 'Anna', 'Lars']));
  // The organiser's brief carries the set's titles only (DESIGN §13); the calendar entry and the chat card as every gig link.
  check(!/\bEm C\b/.test(bText), 'the organiser brief shows the set as titles, no charts', bText.slice(0, 300));
  const bIcs = (b.text.match(/href="([^"]*\/agenda\.ics)"/) || [])[1];
  const bCal = bIcs ? await fetchAs(BASE, bIcs, 'Mozilla/5.0') : { status: 0, text: '' };
  check(bCal.status === 200 && !icsLint(bCal.text).length && /De Kroeg/.test(bCal.text) && !leaks(bCal.text, [...LYRIC, ...PRIVATE, 'Joost', 'Winterset']).length,
    'the brief link offers the gig as a calendar entry (no contact, note or set name)', { href: bIcs, status: bCal.status, lint: icsLint(bCal.text) });
  await previews('the brief link', brief.path);
  // The invaller's own brief (E14, one link per outsider): the set as chords with scat, never the lyric lines (rules 1 and 2).
  const own = (await call(A, 'POST', `/api/planner/events/${gig.id}/briefs`, { contact: true, setlist: true, person: { name: 'Ruben', role: 'gitaar', fee: 0 } })).j;
  const o = await fetchAs(BASE, own?.path || '/optreden/none', 'Mozilla/5.0');
  const oText = visibleText(o.text);
  check(o.status === 200 && /Kadelicht/.test(oText) && /\bEm C\b/.test(oText) && /\bC G\b/.test(oText), 'the invaller\'s own brief shows the chords with scat', oText.slice(0, 400));
  check(!leaks(previewText(o.text), [...LYRIC, 'Anna', 'Lars', 'Geheimpje', 'Zijdeur']).length && !/stille straat|langs de kade|tot de ochtend/.test(oText),
    'the invaller\'s own brief has scat in place of every lyric line (rule 1)', leaks(oText, LYRIC));
  check(/href="[^"]*\/agenda\.ics"/.test(o.text), 'the invaller\'s own brief offers the gig as a calendar entry');
  await previews('the invaller\'s own brief', own?.path || '/optreden/none');
  // W91: with Met echte tekst ticked, the page a crawler, a HEAD or an untapped browser gets still has no lyrics (rule 1).
  const ticked = (await call(A, 'POST', `/api/planner/events/${gig.id}/briefs`, { setlist: true, person: { name: 'Mirte', role: 'zang', fee: 0, lyrics: true } })).j;
  await previews('the ticked personal brief', ticked?.path || '/optreden/none');
  const tb = await fetchAs(BASE, ticked?.path || '/optreden/none', 'Mozilla/5.0');
  const th = await fetch(new URL(ticked?.path || '/optreden/none', BASE), { method: 'HEAD' });
  check(tb.status === 200 && !leaks(tb.text, LYRIC).length && /Songtekst tonen/.test(visibleText(tb.text)) && th.status === 200 && tb.headers.get('cache-control') === 'no-store',
    'the ticked personal brief opens with scat and Songtekst tonen; HEAD answers without a body to keep', { status: tb.status, head: th.status, leaks: leaks(tb.text, LYRIC) });
  // H21: the teacher's practice list for the next lesson, with his own take to play along.
  const panel = (await call(A, 'GET', `/api/setlists/${set.id}/lesbrief`)).j;
  const ownTake = panel?.takes?.find(t => !t.lesson);
  const les = (await call(A, 'POST', `/api/setlists/${set.id}/lesbrief`, { times: 'di 19:00', place: 'Muziekschool', scat: true, days: 14, rev: panel?.rev,
    takes: ownTake ? [{ recording: ownTake.id, kind: 'docent' }] : [], practice: [{ item: 0, section: 'Couplet', reps: 2, take: ownTake?.id || 0 }] })).j;
  const l = await fetchAs(BASE, les?.path || '/lesbrief/none', 'Mozilla/5.0');
  const lText = visibleText(l.text);
  check(l.status === 200 && /Kadelicht/.test(lText) && /\bEm C\b/.test(lText), 'the lesson link shows the song with its chords', l.status);
  check(!leaks(previewText(l.text), [...LYRIC, ...PRIVATE]).length && !/stille straat|langs de kade|tot de ochtend/.test(lText), 'the lesson link has scat in place of every lyric line (rule 1)', leaks(lText, LYRIC));

  // ---------- 6. a public stream opened from a link in an in-app browser ----------
  check((await call(A, 'POST', '/api/admin/frameworks', { action: 'connect', endpoint: 'https://frameworks.test/graphql', token: 'fake', rev: 0, confirm: true })).status === 200, 'a (synthetic) video service');
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'");
  const tonight = (await call(A, 'POST', '/api/planner/events', { day: sql("SELECT date('now','localtime')"), part: 'avond', start: '23:59', kind: 'optreden', place: 'Kelderzaal' })).j;
  await call(A, 'PUT', `/api/band/page/gigs/${tonight.id}`, { public: true });
  check((await call(A, 'PUT', `/api/live/events/${tonight.id}`, { enabled: true, audience: 'public', record: true, replay: '30d' })).status === 200, 'Live is on for tonight, public');
  // E24: the night's one watch link exists from the Live switch on; the
  // same link shows Komend, Nu live, Terugkijken and Afgelopen, each with a
  // full preview card and a page that works in an in-app browser.
  const link = (await call(A, 'GET', `/api/live/options?event=${tonight.id}`)).j?.watch;
  check(/^\/kijken\/[0-9a-f]{32}$/.test(link || ''), 'Live on gives the night its one watch link', link);
  const inApp = async (name, test) => {
    for (const [app, ua] of Object.entries(IN_APP)) {
      const V = await newPage(BASE);
      await V.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + fake.toString() + ')()' });
      await V.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'nl' });
      await V.size(390, 844);
      await plain(V, BASE + link);
      check(await V.until(test, 8000), `${app}: ${name}`, await V.ev(`return document.body.innerText.slice(0,300)`));
      check(await V.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&location.pathname===${JSON.stringify(link)}`), `${app}: ${name}: fits the phone at the same link`);
      await V.closeTab?.();
    }
  };
  // M49 (R2-1): signed out, the follow form comes first on the watch page,
  // "Heb je al een account? Log in" second; before and after the stream.
  const followFirst = async (state) => {
    const V = await newPage(BASE);
    await V.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + fake.toString() + ')()' });
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await V.size(w, h);
      await plain(V, BASE + link);
      check(await V.until(`const f=document.getElementById('volgForm'),a=document.querySelector('[data-account] [data-signin]');return !!f&&!!a&&/Heb je al een account\\?/.test(a.parentElement.textContent)&&!!(f.compareDocumentPosition(a)&Node.DOCUMENT_POSITION_FOLLOWING)&&f.getAttribute('action').includes('?w=')&&document.documentElement.scrollWidth<=innerWidth+1`, 8000),
        `${w} ${state}: the watch page offers Volg per e-mail first, then Heb je al een account? Log in`, await V.ev(`return document.querySelector('.social')?.outerHTML?.slice(0,400)`));
      if (process.env.E2E_SHOTS) for (const dark of [false, true]) {
        await V.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
        await V.ev(`document.getElementById('volgen')?.scrollIntoView({block:'center'})`); await sleep(200);
        mkdirSync(process.env.E2E_SHOTS, { recursive: true });
        await V.shot(join(process.env.E2E_SHOTS, `m49-watch-${state}-${w}-${dark ? 'dark' : 'light'}.png`));
      }
      await V.send('Emulation.setEmulatedMedia', { features: [] });
    }
    await V.closeTab?.();
  };
  const ogTitle = async () => metaTags((await fetchAs(BASE, link, CRAWLERS.whatsapp || Object.values(CRAWLERS)[0])).text)['og:title'] || '';
  if (link) {
    await previews('the watch link before the night (Komend)', link);
    check(/Wolvenband · Komend/.test(await ogTitle()), 'the Komend preview names the band and the state', await ogTitle());
    await inApp('the Komend page shows the countdown and how to be reminded', `return !!document.querySelector('[data-countdown]')?.innerText&&/Herinner me|Volgen/.test(document.body.innerText)`);
    await followFirst('komend');
    const ics = await fetch(BASE + '/kijken/ics/' + link.slice(8));
    check(ics.ok && /BEGIN:VTIMEZONE/.test(await ics.text()), 'the poster\'s agenda file carries its time zone (M49)');
  }
  const stream = (await call(A, 'POST', '/api/live/streams', { event: tonight.id, audience: 'public', chat: true, record: true, replay: '30d', notice: false, rights: true })).j;
  check(await A.until(`return (await (await fetch('/api/live/streams/${stream?.id}')).json()).state==='live'`, 25000), 'the stream is live');
  // E23: Lars is not at the gig and follows nobody; his own band going live
  // reaches him by mail under "events" (bell, push and mail share the notice),
  // a fixed line and the player's link, never chat or lyrics.
  const told = await mailTo('lars@', m => /Wolvenband is nu live/.test(m.text), 20000);
  check(!!told, 'Lars, a lid who does not follow, gets a mail that his band is live', mails().map(m => m.subject));
  if (told) {
    check(!mailHeaderProblems(told, BASE).length && !leaks(told.text + told.html, [...LYRIC, 'Geheimpje']).length, 'the live mail has its headers and no lyrics or notes', mailHeaderProblems(told, BASE));
    const live = mailLinks(told, BASE).find(u => new URL(u).pathname === '/live/' + stream.id);
    check(!!live, 'the live mail links straight to the player', mailLinks(told, BASE));
    if (live) {
      await plain(L, live);
      check(await L.until(`return location.pathname.endsWith('/live/${stream.id}')&&!!document.querySelector('#vLive')`, 10000), 'signed in, one tap on the mail link opens the player', await L.ev(`return location.pathname`));
    }
  }
  const watch = ((await fetchAs(BASE, '/p/' + slug, 'Mozilla/5.0')).text.match(/\/kijken\/[0-9a-f]{16,}/) || [])[0];
  check(!!watch, 'the band page links the live stream', watch);
  check(watch === link, 'the band page links the same watch link while live', watch);
  if (watch) {
    await previews('the live stream link (Nu live)', watch);
    check(/Wolvenband · Nu live/.test(await ogTitle()), 'the Nu live preview names the band and the state', await ogTitle());
    for (const [app, ua] of Object.entries(IN_APP)) {
      const V = await newPage(BASE);
      await V.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + fake.toString() + ')()' });
      await V.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'nl' });
      await V.size(390, 844);
      await plain(V, BASE + watch);
      const state = await V.until(`const w=document.querySelector('#watch');return w?.offsetWidth?'play':/open (deze link )?in (je|een) (browser|Safari|Chrome)/i.test(document.body.innerText)?'explain':''`, 8000);
      check(!!state, `${app}: the stream page offers play or says what to do`, await V.ev(`return document.body.innerText.slice(0,300)`));
      if (state === 'play') {
        await V.click('#watch');
        check(await V.until(`return window.edges?.some(e=>e.token)&&document.querySelector('video')?.srcObject?.active`, 9000), `${app}: the stream plays in the in-app browser`);
      }
      check(await V.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), `${app}: the stream page fits the phone`);
    }
    G(false, 'the public stream link plays in Firefox as well', 'E82 (no Firefox on the runner)');
  }
  if (link && stream?.id) {
    // Terugkijken: the same link after the stream, once the recording is in.
    check((await call(A, 'POST', `/api/live/streams/${stream.id}/stop`, {})).status === 200, 'the band stops the stream');
    check(await A.until(`const r=await fetch('/api/kijken/${link.slice(8)}/status');return r.ok&&(await r.json()).state==='replay'`, 25000), 'the watch link turns to Terugkijken');
    await previews('the watch link after the night (Terugkijken)', link);
    check(/Wolvenband · Terugkijken/.test(await ogTitle()), 'the Terugkijken preview names the band and the state', await ogTitle());
    await inApp('the Terugkijken page offers the recording', `return /Opname afspelen/.test(document.querySelector('#watch')?.textContent||'')&&!!document.querySelector('#watch').offsetWidth`);
    await followFirst('terugkijken');
    // E27 review: Terugkijken klaar. Lars, a lid, gets one mail once the band's
    // own copy is ready: the band, a fixed line and the player's link, never a
    // title, chat or lyrics; the link opens the player signed in.
    // buiten streams without a camera, so the band's own copy arrives as raw
    // chapters; mark the first as the whole video (livearchive proves the real
    // archive and the bell). Weer aanzetten tells whoever was not told yet.
    let arrived = false;
    for (let i = 0; i < 60 && !arrived; i++) {
      arrived = sql(`SELECT count(*) FROM media WHERE source_stream=${stream.id} AND source_moment IS NULL AND state='ready'`) !== '0';
      if (!arrived) await sleep(1000);
    }
    check(arrived, 'the band keeps its own copy of the stream');
    sql(`UPDATE media SET warn='',source_part=0 WHERE id=(SELECT min(id) FROM media WHERE source_stream=${stream.id} AND source_moment IS NULL)`);
    const toggled = [];
    for (const members of [false, true]) toggled.push((await call(A, 'PUT', `/api/live/streams/${stream.id}/archive`, { members })).status);
    const back = await mailTo('lars@', m => /Wolvenband: de livestream is terug te kijken/.test(m.text), 45000);
    check(!!back, 'Lars gets a mail that the band stream can be watched back', [toggled, sql(`SELECT group_concat(kind||':'||what||':'||(read_at IS NULL),',') FROM scene_notices WHERE stream_id=${stream.id}`), (await call(L, 'GET', '/api/notices')).j?.filter(n => n.kind === 'scene-live').map(n => n.what), (await call(L, 'GET', `/api/live/streams/${stream.id}/archive`)).j?.state, mails().map(m => m.subject)]);
    if (back) {
      check(!mailHeaderProblems(back, BASE).length && !leaks(back.text + back.html, [...LYRIC, 'Geheimpje']).length, 'the Terugkijken mail has its headers and no lyrics or notes', mailHeaderProblems(back, BASE));
      const player = mailLinks(back, BASE).find(u => new URL(u).pathname.endsWith('/live/' + stream.id));
      check(!!player, 'the Terugkijken mail links straight to the player', mailLinks(back, BASE));
      if (player) {
        await plain(L, player);
        check(await L.until(`return location.pathname.endsWith('/live/${stream.id}')&&!!document.querySelector('#vLive')`, 10000), 'signed in, one tap on the Terugkijken mail opens the player', await L.ev(`return location.pathname`));
      }
    }
    // Afgelopen: the replay withdrawn, the link says it is over and where to go.
    check((await call(A, 'DELETE', `/api/live/streams/${stream.id}/replay`)).status === 204, 'the band withdraws the replay');
    check(await A.until(`const r=await fetch('/api/kijken/${link.slice(8)}/status');return r.ok&&(await r.json()).state==='ended'`, 8000), 'the watch link turns to Afgelopen');
    await previews('the watch link without a replay (Afgelopen)', link);
    check(/Wolvenband · Afgelopen/.test(await ogTitle()), 'the Afgelopen preview names the band and the state', await ogTitle());
    await inApp('the Afgelopen page says it is over and links the band page', `return document.querySelector('.tag')?.textContent==='Afgelopen'&&!!document.querySelector('a[data-page][href="/p/${slug}"]')?.offsetWidth`);
  }
  // E79 (I12): a kijklink for a night the band streams for itself only, sent
  // to family in WhatsApp: the preview names the band, live, the date and the
  // start, never the venue, the link's name or members; the in-app browser
  // shows the countdown without an account; a revoked link says so.
  {
    const later = (await call(A, 'POST', '/api/planner/events', { day: sql("SELECT date('now','localtime','+1 day')"), part: 'avond', start: '20:30', kind: 'optreden', state: 'bevestigd', place: 'Zijdeur' })).j;
    check((await call(A, 'PUT', `/api/live/events/${later?.id}`, { enabled: true, audience: 'band', record: true })).status === 200, 'Live on for tomorrow, for the band only');
    const made = (await call(A, 'POST', `/api/live/events/${later?.id}/kijklinks`, { label: 'Oma Geheimpje', term: '7d' })).j;
    const kijk = made?.path || '';
    check(/^\/kijken\/[0-9a-f]{32}$/.test(kijk), 'a kijklink for family', made);
    if (kijk) {
      await previews('the kijklink before the night', kijk);
      const title = metaTags((await fetchAs(BASE, kijk, CRAWLERS.whatsapp || Object.values(CRAWLERS)[0])).text)['og:title'] || '';
      check(/Wolvenband live · .*20:30/.test(title) && !/Zijdeur|Geheimpje/.test(title), 'the kijklink preview: the band, live, the date and the start', title);
      for (const [app, ua] of Object.entries(IN_APP)) {
        const V = await newPage(BASE);
        await V.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'nl' });
        await V.size(390, 844);
        await plain(V, BASE + kijk);
        check(await V.until(`return !!document.querySelector('[data-countdown]')?.innerText&&/Geen account nodig/.test(document.body.innerText)&&!/Zijdeur|Geheimpje|Anna/.test(document.body.innerText)`, 8000), `${app}: the kijklink shows Komend without an account`, await V.ev(`return document.body.innerText.slice(0,300)`));
        check(await V.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), `${app}: the kijklink page fits the phone`);
      }
      check((await call(A, 'DELETE', `/api/live/events/${later.id}/kijklinks/${made.id}`)).status === 204, 'the band revokes the kijklink');
      const gone = await fetchAs(BASE, kijk, CRAWLERS.whatsapp || Object.values(CRAWLERS)[0]);
      const goneTitle = metaTags(gone.text)['og:title'] || '';
      check(gone.status === 410 && /werkt niet meer/.test(goneTitle) && !/Wolvenband/.test(gone.text), 'a revoked kijklink previews as no longer working, without the band', { status: gone.status, title: goneTitle });
    }
    G(false, 'the kijklink preview and player in the real WhatsApp and Instagram apps', 'E82 (real apps and devices)');
  }
  // E28: a public Muzikantkaart's one watch link names the musician in its
  // preview before going live, while live and after; a fan in a chat app
  // opens it in the in-app browser. The card name is public on her page.
  check((await call(A, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Merel Avond', instruments: ['zang'], region: 'utrecht' })).status === 200 &&
    (await call(A, 'PUT', '/api/me/muzikantkaart/public', { on: true })).status === 200, 'a Muzikantkaart with a public page');
  const cardLink = (await call(A, 'GET', '/api/live/options')).j?.watch;
  check(/^\/kijken\/[0-9a-f]{32}$/.test(cardLink || ''), 'the card has its one watch link', cardLink);
  if (cardLink) {
    const cardTitle = async () => metaTags((await fetchAs(BASE, cardLink, CRAWLERS.whatsapp || Object.values(CRAWLERS)[0])).text)['og:title'] || '';
    await previews('the card watch link before going live', cardLink);
    check(await cardTitle() === 'Merel Avond · Nu niet live', 'before going live the preview names the musician', await cardTitle());
    const home = (await call(A, 'POST', '/api/live/streams', { audience: 'public', rights: true, chat: true, record: false })).j;
    check(await A.until(`return (await (await fetch('/api/live/streams/${home?.id}')).json()).state==='live'`, 25000), 'the home stream is live, Openbaar');
    await previews('the card watch link while live', cardLink);
    check(await cardTitle() === 'Merel Avond · Nu live', 'the Nu live preview names the musician', await cardTitle());
    for (const [app, ua] of Object.entries(IN_APP)) {
      const V = await newPage(BASE);
      await V.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + fake.toString() + ')()' });
      await V.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'nl' });
      await V.size(390, 844);
      await plain(V, BASE + cardLink);
      check(await V.until(`return !!document.querySelector('#watch')?.offsetWidth&&document.querySelector('h1')?.textContent.includes('Merel Avond')`, 8000), `${app}: the card link plays under the musician's name`, await V.ev(`return document.body.innerText.slice(0,300)`));
      check(await V.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), `${app}: the card stream page fits the phone`);
    }
    check((await call(A, 'POST', `/api/live/streams/${home?.id}/stop`, {})).status === 200, 'the musician stops');
    check(await A.until(`const r=await fetch('/api/kijken/${cardLink.slice(8)}/status');return r.ok&&(await r.json()).state==='idle'`, 10000), 'the card link turns back to Nu niet live');
    check(await cardTitle() === 'Merel Avond · Nu niet live', 'after the stream the preview still names the musician', await cardTitle());
    // Without a public page, an Openbaar stream still names the musician in
    // the preview while it runs (her choice for that stream), the name only.
    check((await call(A, 'PUT', '/api/me/muzikantkaart/public', { on: false })).status === 200, 'the public musician page off');
    check(!(await cardTitle()).includes('Merel'), 'without a public page the idle preview names nobody', await cardTitle());
    const open = (await call(A, 'POST', '/api/live/streams', { audience: 'public', rights: true, chat: true, record: false })).j;
    check(await A.until(`return (await (await fetch('/api/live/streams/${open?.id}')).json()).state==='live'`, 25000), 'Openbaar again, without a public page');
    await previews('the card watch link live without a public page', cardLink);
    check(await cardTitle() === 'Merel Avond · Nu live', 'an Openbaar stream names the musician without a public page', await cardTitle());
    const page = (await fetchAs(BASE, cardLink, CRAWLERS.whatsapp || Object.values(CRAWLERS)[0])).text;
    check(!page.includes('/muzikant/') && !/utrecht/i.test(page), 'the preview carries the name only, nothing else from the card');
    check((await call(A, 'POST', `/api/live/streams/${open?.id}/stop`, {})).status === 200, 'the musician stops again');
    check(await A.until(`const r=await fetch('/api/kijken/${cardLink.slice(8)}/status');return r.ok&&(await r.json()).state==='idle'`, 10000), 'the card link is idle again');
    check(!(await cardTitle()).includes('Merel'), 'after the stream, without a public page, the preview names nobody', await cardTitle());
  }
  // ---------- 7. the outer ring from the outsider's first tap (O09) ----------
  // The artefacts behind reach's crew-link, org-geen-bemiddelaar, fam-kijken and docent-binnen.
  // crew-link: a friend at the door gets the task's link in WhatsApp (E15's one gig link).
  const DOOR = ymd(new Date(Date.now() + 25 * 864e5));
  const door = (await call(A, 'POST', '/api/planner/events', { day: DOOR, part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Feestzaal Oost', note: 'Geheimpje van de band', setlist: set.id,
    details: { contact: 'Joost', phone: '06-12345678' } })).j;
  const board = (await call(A, 'GET', `/api/crew?event=${door?.id}`)).j;
  check((await call(A, 'POST', '/api/crew', { action: 'create', event: door?.id, rev: board?.rev, role: 'door', brief: 'Kaartjes scannen bij de ingang.', contact: 'Anna bij de bar' })).status === 200, 'a crew task at the door of a confirmed gig');
  const doorJob = ((await call(A, 'GET', `/api/crew?event=${door?.id}`)).j?.jobs || []).find(j => j.role === 'door');
  const crewTok = (await call(A, 'POST', '/api/crew', { action: 'invite', id: doorJob?.id, rev: doorJob?.rev })).j?.token;
  check(!!crewTok, 'the task gets its link for someone without an account', doorJob);
  if (crewTok) {
    const crewPath = '/optreden/' + crewTok;
    for (const [app, ua] of Object.entries(CRAWLERS)) {
      const r = await fetchAs(BASE, crewPath, ua);
      check(r.status === 200 && !leaks(previewText(r.text), [...LYRIC, ...PRIVATE, 'Joost', 'Anna bij de bar']).length, `the crew link: the ${app} crawler gets the gig and the task, no lyrics, contact or names`, leaks(previewText(r.text), [...LYRIC, ...PRIVATE, 'Joost']));
    }
    await previews('the crew link', crewPath);
    const C = await newPage(BASE);
    await checkCrewLinkOutside(C, BASE + crewPath, { name: 'Ruben', role: 'Deur', place: 'Feestzaal Oost', brief: 'Kaartjes scannen', contact: 'Anna bij de bar', title: 'Kadelicht',
      never: [...LYRIC, 'Geheimpje', 'Joost', '06-12345678', 'Lars'] }, process.env.E2E_SHOTS, 'o09-crewlink');
    check(sql(`SELECT count(*) FROM crew_guests`) !== '0', 'the name taken on the link is on the task, without an account', sql(`SELECT count(*) FROM crew_guests`));
  }

  // org-geen-bemiddelaar: this server has no Bemiddelaar. Someone shares /avond in a chat; the door must
  // still reach somebody: a band to ask or the direct agreement card, never a request nobody reads.
  check(sql('SELECT count(*) FROM accounts WHERE mediator_at IS NOT NULL') === '0', 'this server has no mediator');
  for (const [app, ua] of Object.entries(CRAWLERS)) {
    const r = await fetchAs(BASE, '/avond', ua);
    check(r.status === 200 && !leaks(previewText(r.text), [...LYRIC, ...PRIVATE]).length, `/avond: the ${app} crawler gets the page without names`, r.status);
  }
  const O = await newPage(BASE);
  await O.size(390, 844);
  await plain(O, BASE + '/avond');
  const door2 = await O.until(`return document.querySelector('[data-ask-band],#avForm a[href*="/p/"]')?'band':document.querySelector('#avForm')?'form':''`, 10000);
  check(!!door2, 'the /avond link opens the organiser\'s door signed out', await O.ev(`return document.body.innerText.slice(0,200)`));
  check(door2 === 'band', 'without a mediator the /avond door leads to a band to ask, not a request nobody reads (E59)', door2);
  check(await O.ev(`const a=document.querySelector('#avDoor [data-ask-band]');return !document.getElementById('avForm')&&a?.closest('li')?.textContent.includes('Wolvenband')&&a.getAttribute('href')==='/p/${slug}#vraag'&&!!document.querySelector('[data-q=other]')`), 'the door names the band, links its Vraag het de band, and a direct agreement code still opens');
  const refusedAvond = await fetch(BASE + '/api/avond', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1' }, body: JSON.stringify({ kind: 'feest' }) });
  check(refusedAvond.status === 409, 'and the API takes no request nobody would read', refusedAvond.status);
  await O.ev(`document.querySelector('#avDoor [data-ask-band]').click()`);
  check(await O.until(`return location.pathname==='/p/${slug}'&&!!document.querySelector('#vraag textarea')&&!document.querySelector('a#avond')`, 10000), 'one tap from the chat link: the band\'s own question form, no door to a mediator');
  // Vraag deze muzikant (E59): Lars has a public musician page; an organiser asks from it; what reaches
  // Lars outside the app is a mail that says a question came in, never who asked or what.
  sql("UPDATE accounts SET probation_off=unixepoch() WHERE id IN (SELECT account_id FROM members WHERE display_name='Lars')");
  await call(L, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Lars Solo', instruments: ['gitaar'], region: 'amsterdam', bands: [] });
  const lp = (await call(L, 'PUT', '/api/me/muzikantkaart/public', { on: true })).j;
  check(lp?.public_url?.startsWith('/muzikant/') && lp.settings?.ask, 'Lars: a public musician page with Vraag deze muzikant', lp);
  const lk = (await call(L, 'GET', '/api/mail')).j?.kinds ?? [];
  await call(L, 'PUT', '/api/mail/prefs', { kinds: [...lk, 'requests'], digest: false }); // unsubscribed from all above; opts back in for requests
  await plain(O, BASE + lp.public_url + '#vraag');
  check(await O.until(`return !!document.querySelector('#askForm textarea')`, 8000), 'the musician page opens at its question form, signed out');
  await O.ev(`const f=document.getElementById('askForm');f.elements.name.value='Olga Organisator';f.elements.contact.value='olga@voorbeeld.nl';f.elements.period.value='zaterdag 14 maart';f.elements.body.value='Speel je solo op ons buurtfeest?'`);
  await sleep(4500);
  await O.ev(`document.getElementById('askForm').requestSubmit()`);
  check(await O.until(`return !!document.getElementById('askSent')`, 10000), 'Verstuurd');
  const cardAsk = await mailTo('lars@', m => /muzikantenpagina/i.test(m.subject + m.text), 20000);
  check(!!cardAsk, 'Lars gets a mail that a question came in through his page', mails().map(m => m.subject));
  if (cardAsk) {
    check(!mailHeaderProblems(cardAsk, BASE).length && !brandProblems(cardAsk, BASE).length, 'the question mail has a link home, one-click unsubscribe and no outside images', [...mailHeaderProblems(cardAsk, BASE), ...brandProblems(cardAsk, BASE)]);
    check(!leaks(cardAsk.subject + cardAsk.text + cardAsk.html, ['Olga', 'olga@voorbeeld.nl', 'buurtfeest', '14 maart']).length, 'the mail carries nothing of the visitor: no name, address or question', cardAsk.text);
    check(mailLinks(cardAsk, BASE).some(u => u.includes('/ik/muzikantkaart')), 'its link opens the question at the Muzikantkaart', mailLinks(cardAsk, BASE));
  }

  // fam-kijken: a lid shares tonight's stream for the band only with the family in WhatsApp.
  if (stream?.id) await call(A, 'POST', `/api/live/streams/${stream.id}/stop`, {});
  const inner = (await call(A, 'POST', '/api/live/streams', { event: tonight?.id, audience: 'band', chat: true, record: false, replay: 'none', notice: false })).j;
  check(!!inner?.id && await A.until(`return (await (await fetch('/api/live/streams/${inner?.id}')).json()).state==='live'`, 25000), 'a stream for the band only is live', inner);
  if (inner?.id) {
    for (const [app, ua] of Object.entries(CRAWLERS)) {
      const r = await fetchAs(BASE, `/live/${inner.id}`, ua);
      check(!leaks(previewText(r.text), [...LYRIC, ...PRIVATE, 'Wolvenband']).length, `the stream link: the ${app} crawler learns nothing of the band or the stream`, leaks(previewText(r.text), [...PRIVATE, 'Wolvenband']));
    }
    const F = await newPage(BASE);
    await F.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + fake.toString() + ')()' });
    await F.send('Emulation.setUserAgentOverride', { userAgent: IN_APP['android-webview'], acceptLanguage: 'nl' });
    await F.size(390, 844);
    await plain(F, `${BASE}/live/${inner.id}`);
    const fam = await F.until(`return document.querySelector('#watch,video')?'play':document.getElementById('loginCard')?.open?'login':''`, 10000);
    check(!!fam, 'the stream link opens something for the family member, signed out', await F.ev(`return document.body.innerText.slice(0,200)`));
    G(fam === 'play', 'family without an account watch the band\'s non-public stream from the link', 'I12', fam);
    await call(A, 'POST', `/api/live/streams/${inner.id}/stop`, {});
  }

  // docent-binnen: the pupil and the parents open the teacher's lesson link from WhatsApp.
  if (les?.path) {
    for (const [app, ua] of Object.entries(CRAWLERS)) {
      const r = await fetchAs(BASE, les.path, ua);
      check(r.status === 200 && !leaks(previewText(r.text), [...LYRIC, ...PRIVATE]).length, `the lesson link: the ${app} crawler gets no lyrics or names`, leaks(previewText(r.text), [...LYRIC, ...PRIVATE]));
    }
    const prac = (l.text.match(/<section class="practice"[\s\S]*?<\/section>/) || [''])[0];
    check(/<h2>Oefenen voor /.test(prac) && /Couplet · 2 keer/.test(prac) && /<audio [^>]*src="\/lesbrief\/[^"]+\/opname\/1"/.test(prac), 'the lesson link has the practice list for the next lesson, with the take to play along', prac.slice(0, 300));
    const tk = await fetchAs(BASE, les.path + '/opname/1', 'Mozilla/5.0');
    check(tk.status === 200, 'the play-along take plays without an account', tk.status);
  }

  {
    // host-binnenloper (E58): on the night the host invites a walk-in for the next time from the
    // night list; the invite goes out through the share sheet to WhatsApp. The message carries
    // the link; the preview Meta's crawler builds from it never names the walk-in or the host,
    // and the link opened in the chat's own browser fills in her name, signed out.
    const jamDay = sql("SELECT date('now','localtime')");
    const jam = (await call(A, 'POST', '/api/planner/events', { day: jamDay, part: 'avond', start: '21:00', kind: 'optreden', place: 'Kelderzaal' })).j;
    const jamSet = await call(A, 'PUT', `/api/scene/events/${jam?.id}`, { visibility: 'hub', kind: 'jam', instruments: { gitaar: 0, drums: 0 }, monthly_count: 2, rev: jam?.rev, scene_rev: 0 });
    check(jamSet.status === 200, 'a monthly open jam tonight', jamSet);
    await A.go(`/scene/${jam?.id}`);
    await A.click('#scNight summary');
    await A.until(`return !!document.querySelector('#scWalkForm')`);
    await A.ev(`const f=document.getElementById('scWalkForm');f.elements.wname.value='Noortje';f.querySelector('select[name=winst]').value='drums';f.requestSubmit()`);
    check(await A.until(`return !!document.querySelector('#scWalkIns [data-walk=invite]')`), 'the walk-in is on the night list with Nodig uit voor de volgende keer');
    await A.ev(`window.__shared.length=0`);
    await A.click('#scWalkIns [data-walk=invite]');
    const walkShare = await A.until(`return window.__shared[0]`);
    const walkLine = walkShare ? shareLine(walkShare) : '';
    const walkPath = walkShare?.share?.url ? new URL(walkShare.share.url).pathname : '';
    check(/^\/i\//.test(walkPath) && /Noortje/.test(walkLine) && !leaks(walkLine, [...LYRIC, 'Geheimpje', 'Zijdeur', 'Lars']).length, 'the WhatsApp message: hi to the walk-in, the host and her own link, nothing private', walkLine);
    if (walkPath) {
      for (const [app, ua] of Object.entries(CRAWLERS)) {
        const r = await fetchAs(BASE, walkPath, ua);
        check(r.status === 200 && !leaks(previewText(r.text), [...LYRIC, ...PRIVATE, 'Noortje']).length, `the walk-in's invite link: the ${app} crawler learns neither her name nor the host's`, leaks(previewText(r.text), [...PRIVATE, 'Noortje']));
      }
      await previews('the walk-in invite link', walkPath);
      const N = await newPage(BASE);
      await N.send('Emulation.setUserAgentOverride', { userAgent: IN_APP['android-webview'], acceptLanguage: 'nl' });
      await N.size(390, 844);
      await plain(N, BASE + walkPath);
      check(await N.until(`return document.getElementById('mjName')?.value==='Noortje' && document.getElementById('mjInst')?.value==='drums'`, 10000), 'opened in the chat\'s own browser, the link fills in her name and instrument, signed out', await N.ev(`return document.body.innerText.slice(0,200)`));
    }
  }

  // org-stop (O20): an organiser asked for an evening with mail on. The news mail carries
  // "Geen mail meer over deze avond"; tapped in the phone's mail app it asks first, then wipes
  // the address. The same link tapped again from that old mail, or cut short when pasted on,
  // gets the expired page (404), never "Afgemeld" for nothing; crawlers learn nothing from it.
  {
    const linkIn = (m, part) => m ? mailLinks(m, BASE).find(u => u.includes(part)) ?? null : null;
    const acct = (await call(A, 'GET', '/api/me')).j?.account;
    check((await call(A, 'PUT', `/api/admin/accounts/${acct}/mediator`, { on: true })).status === 204, 'org-stop: a Bemiddelaar on the server');
    const mc = (await call(A, 'GET', '/api/admin/mail')).j;
    check((await call(A, 'PUT', '/api/admin/mail', { rev: mc?.rev, organisers: true })).j?.organisers === true, 'org-stop: mail to organisers is on');
    const O = await newPage(BASE);
    await O.send('Emulation.setUserAgentOverride', { userAgent: IN_APP['android-webview'], acceptLanguage: 'nl' });
    await O.size(390, 844);
    await plain(O, BASE + '/avond');
    await O.until(`return !!document.querySelector('#avConsent')`, 10000);
    await O.click('#avConsent');
    await O.ev(`const f=document.querySelector('#avForm');f.elements.day.value=new Date(Date.now()+40*86400000).toISOString().slice(0,10);f.elements.town.value='Houten';f.elements.region.value='utrecht';f.elements.name.value='Olga';f.elements.phone.value='06 3333 4444';f.elements.wishes.value='Verborgen wens';f.elements.email.value='olga@voorbeeld.nl';f.elements.adult.checked=true;f.requestSubmit()`);
    check(!!await O.until(`return document.querySelector('#avCode')?.innerText`, 25000), 'org-stop: the organiser sent the request');
    const optIn = await mailTo('olga@voorbeeld.nl', m => !!linkIn(m, '/m/avond/'), 20000);
    const vlink = optIn && linkIn(optIn, '/m/avond/');
    check(!!vlink, 'org-stop: the confirm mail arrives');
    if (vlink) {
      await plain(O, vlink);
      await O.until(`return !!document.querySelector('#mailPage button')`, 8000);
      await O.ev(`document.querySelector('#mailPage button').click()`);
      check(await O.until(`return document.getElementById('mailPage')?.dataset.state==='done'`, 8000), 'org-stop: the address is confirmed');
    }
    const req = ((await call(A, 'GET', '/api/bemiddeling')).j?.requests ?? []).find(q => q.name === 'Olga');
    check(!!req && (await call(A, 'POST', `/api/bemiddeling/${req?.id}/gebeld`, { note: 'Gesproken' })).status < 300, 'org-stop: the mediator ticks Gebeld');
    const news = await mailTo('olga@voorbeeld.nl', m => !!linkIn(m, '/m/avond-stop/'), 20000);
    const stop = news && linkIn(news, '/m/avond-stop/');
    check(!!stop && stop.startsWith(BASE) && (news.hdr('List-Unsubscribe') || '').includes('/m/avond-stop/'), 'org-stop: the news mail carries the stop link, also as List-Unsubscribe', news?.subject);
    if (stop) {
      for (const [app, ua] of Object.entries(CRAWLERS)) {
        const r = await fetchAs(BASE, new URL(stop).pathname, ua);
        check(!leaks(previewText(r.text), [...PRIVATE, 'Olga', 'Houten', 'olga@']).length, `org-stop: the ${app} crawler learns nothing from the stop link`, leaks(previewText(r.text), ['Olga', 'Houten', 'olga@']));
      }
      await plain(O, stop);
      check(await O.until(`return document.getElementById('mailPage')?.dataset.state==='ask'&&!!document.querySelector('#mailPage button')`, 8000), 'org-stop: the stop link asks first (mail scanners only GET)');
      await O.ev(`document.querySelector('#mailPage button').click()`);
      check(await O.until(`return document.getElementById('mailPage')?.dataset.state==='done'`, 8000), 'org-stop: the tap wipes the address: Afgemeld');
      const again = await fetch(stop, { method: 'POST' });
      check(again.status === 404 && !/Afgemeld/.test(await again.text()), 'org-stop: the same link from the old mail answers the expired page, not Afgemeld', again.status);
      const cut = stop.slice(0, -6);
      const get = await fetch(cut);
      check(get.status === 404 && !/Afmelden en adres wissen/.test(await get.text()), 'org-stop: a link cut short when pasted on gets the expired page, no button', get.status);
      await plain(O, cut);
      check(await O.until(`return document.getElementById('mailPage')?.dataset.state==='expired'&&!document.querySelector('#mailPage button')`, 8000), 'org-stop: in the phone\'s own browser the cut link shows the expired page');
    }
  }

  // E80: one evening, two bands. The venue gets one link from WhatsApp:
  // the running order and both bands' plots, a preview card that names the
  // evening as the listing does, and one calendar entry for the night.
  {
    const zinv = execFileSync(BIN, ['invite', '-new-workspace', 'Zoutwater', '-data', DB, '-base-url', BASE], { encoding: 'utf8' }).trim();
    const Z = await newPage(BASE);
    await Z.join(zinv, 'Noor');
    const wsA = sql(`SELECT workspace_id FROM members WHERE display_name='Anna' LIMIT 1`), wsZ = sql(`SELECT id FROM workspaces WHERE name='Zoutwater'`);
    sql(`INSERT INTO spaces(name, created_at) VALUES ('Samen', 1)`);
    const sp = sql(`SELECT max(id) FROM spaces`);
    sql(`INSERT INTO space_bands(space_id, workspace_id, joined_at) VALUES (${sp}, ${wsA}, 1), (${sp}, ${wsZ}, 1)`);
    const night = ymd(new Date(Date.now() + 40 * 864e5));
    const made = (await call(A, 'POST', '/api/samen', { guest: +wsZ, day: night, start: '20:30', place: 'Café De Kroon' })).j;
    const venue = made && (await call(A, 'POST', `/api/samen/${made.id}`, { action: 'venue', rev: made.rev })).j?.venue_url;
    check(!!venue, 'a shared evening gets its venue link', made);
    if (venue) {
      const vpath = new URL(venue).pathname;
      await previews('the venue link of a shared evening', vpath);
      const r = await fetchAs(BASE, vpath, CRAWLERS.whatsapp), m = metaTags(r.text);
      // The page itself names both bands (the venue needs to know who plays); the card in the chat shows the listing.
      const card = Object.values(m).join(' ');
      check((m['og:title'] || '').includes('Wolvenband + gast') && !leaks(card, ['Noor', 'Zoutwater']).length && !leaks(previewText(r.text), PRIVATE).length && /Zoutwater/.test(visibleText(r.text)),
        'the venue preview names the evening as the listing ("Wolvenband + gast"); the page names both bands, no member names', { title: m['og:title'], leaks: leaks(card, ['Noor', 'Zoutwater']) });
      const cal = await fetchAs(BASE, vpath + '/agenda.ics', 'Mozilla/5.0');
      check(cal.status === 200 && !icsLint(cal.text).length, 'the venue calendar entry passes the RFC 5545 lint', icsLint(cal.text));
      const evs = icsEvents(cal.text);
      check(evs.length === 1 && icsText(evs[0].props.SUMMARY).includes('Wolvenband + gast') && icsText(evs[0].props.LOCATION).includes('Café De Kroon') && !!evs[0].props.DTEND,
        'one entry for the whole evening, named as the listing, at the venue, with an end', evs.map(e => icsText(e.props.SUMMARY)));
      G(evs.length === 1 && !icsEntryProblems(evs[0]).length, 'the venue entry has times with TZID and a URL back to the page', 'O10', evs[0] && icsEntryProblems(evs[0]));
    }
  }

  // programma-plek, programma-helpen, programma-draaiboek (S39): a buurtfeest committee without an account
  // sends a band its slot, the neighbourhood group the helpers link, the sound person the draaiboek.
  {
    const made = await makeProgramme(BASE, { kind: 'buurtfeest', title: 'Buurtfeest Lindeplein', day: ymd(new Date(Date.now() + 33 * 864e5)), start: '14:00', end: '18:00', place: 'Lindeplein',
      town: 'Zwolle', region: 'zwolle', slots: 2, name: 'Ilse', org: 'Buurtcomité', phone: '06 3333 4444', share_contact: true, present: ['pa'] });
    check(made.status === 201, 'a programme is made on a server without a Bemiddelaar', made);
    if (made.status === 201) {
      const key = { code: made.j.code, request: made.j.request };
      let v = (await act(BASE, key, 'view')).j;
      v = (await act(BASE, key, 'verdelen', { rev: v.rev, changeover: 15 })).j;
      v = (await act(BASE, key, 'slot', { rev: v.rev, slot: { id: v.slots[1].id, fee: 35000 } })).j;
      v = (await act(BASE, key, 'contact', { rev: v.rev, address: 'Lindeplein 4, bij de kerk' })).j;
      v = (await act(BASE, key, 'task', { rev: v.rev, task: { label: 'Bar', start: '14:00', end: '16:00', places: 2 } })).j;
      v = (await act(BASE, key, 'band', { rev: v.rev, slot: v.slots[0].id, how: 'uitgenodigd', band: 'De Fietsers' })).j;
      const plek = '/avond/plek/' + v.slots.find(x => x.state === 'uitgenodigd').link;
      const h = (await act(BASE, key, 'link', { kind: 'helpen' })).j.tokens.helpen, d = (await act(BASE, key, 'link', { kind: 'draaiboek' })).j.tokens.draaiboek;
      const P = await newPage(BASE);
      await checkProgrammeOutside(P, BASE, { plek, helpen: '/avond/helpen/' + h, draaiboek: '/avond/draaiboek/' + d },
        { title: 'Buurtfeest Lindeplein', town: 'Zwolle', task: 'Bar', band: 'De Fietsers', name: 'Bert', helper: 'Femke', money: ['350'], never: ['06 3333 4444', 'Lindeplein 4', ...LYRIC, ...PRIVATE] }, process.env.E2E_SHOTS, 'buiten-programma');
    }
  }

  const gaps = openGaps();
  console.log(`buiten: ${gaps.length} known gaps open`);
  // The gaps travel back with REMOTE_SHOTS=1, as evidence for the queue.
  if (process.env.E2E_SHOTS) { mkdirSync(process.env.E2E_SHOTS, { recursive: true }); writeFileSync(join(process.env.E2E_SHOTS, 'buiten-gaps.txt'), gaps.join('\n') + '\n') }
  finish();
} catch (e) { finish(e) }
