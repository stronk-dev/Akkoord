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
// later builds that name something outside the app add their case here.
// usage: node test/e2e/buiten.mjs <baseURL> <new band invite> <direct invite> <bin> <db> <mail dir>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { parseEml, brandProblems } from './eml.mjs';
import { fake } from './live-rtc.mjs';
import { MAKE_WAV } from './listenshots.mjs';
import { CRAWLERS, IN_APP, fetchAs, metaTags, previewProblems, previewText, visibleText, leaks, icsLint, icsEvents, icsEntryProblems, icsText, mailHeaderProblems, mailLinks, SHARE_CAPTURE, shareLine, shareLineProblems, gap, openGaps } from './buiten-lib.mjs';

const [BASE, INV, DIR, BIN, DB, MAILDIR] = process.argv.slice(2);
const G = (ok, msg, owner, extra) => gap(check, ok, msg, owner, extra);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:${JSON.stringify(JSON.stringify(body))}`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const REH = ymd(new Date(Date.now() + 16 * 864e5)), MOVED = ymd(new Date(Date.now() + 17 * 864e5)), GIG = ymd(new Date(Date.now() + 23 * 864e5)), ASK = ymd(new Date(Date.now() + 30 * 864e5));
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
async function previews(name, path, owner) {
  for (const [app, ua] of Object.entries(CRAWLERS)) {
    const r = await fetchAs(BASE, path, ua);
    const shown = previewText(r.text);
    check(r.status === 200 && !leaks(shown, [...LYRIC, ...PRIVATE]).length, `${name}: the ${app} crawler gets a page without lyrics or private names`, { status: r.status, leaks: leaks(shown, [...LYRIC, ...PRIVATE]) });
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
  await previews('the band page', '/p/' + slug, 'O10');
  await previews('the public agenda', '/uitagenda', 'O10');
  // A band-only page: the crawler has no session, so the card may name the
  // app and the kind of page, never what is on it.
  await previews('a rehearsal link (band-only)', `/afspraak/${reh.id}`, 'E11');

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
  const dateProblems = dateShare ? shareLineProblems(shareLine(dateShare), { locale: 'nl', day: REH, time: '19:30', place: 'Oefenhok Noord', base: BASE, path: `/afspraak/${reh.id}` }) : ['no Delen on the date'];
  G(!dateProblems.length, 'a date shares one line with the day, time, place and a deep link', 'E11', dateProblems);

  // ---------- 3. the calendar entry ----------
  const feed = (await call(A, 'POST', '/api/planner/feed')).j;
  const cal = await fetchAs(BASE, feed?.path || '/cal/none.ics', 'Google-Calendar-Importer');
  check(cal.status === 200 && /text\/calendar/.test(cal.type), 'the band calendar feed is a calendar', cal.status);
  check(!icsLint(cal.text).length, 'the band feed passes the RFC 5545 lint', icsLint(cal.text));
  const entry = raw => icsEvents(raw).find(e => e.props.UID?.value.startsWith(`event-${gig.id}@`));
  const before = entry(cal.text);
  check(before && /Optreden/.test(icsText(before.props.SUMMARY)) && before.props.DTSTART?.value.includes(GIG.replaceAll('-', '') + 'T2030') && icsText(before.props.LOCATION) === 'De Kroeg', 'the gig entry has its summary, start and place', before?.props);
  check(!leaks(cal.text, [...LYRIC, 'Joost', '0612345678', '06-12345678']).length, 'the feed carries no lyrics, contact person or phone', leaks(cal.text, [...LYRIC, 'Joost']));
  G(before && !icsEntryProblems(before).filter(p => !/^no LOCATION/.test(p)).length, 'the gig entry has DTSTART and DTEND with TZID and a URL back to the page', 'O10', before && icsEntryProblems(before));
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
  G(pubGig && !icsEntryProblems(pubGig).length, 'the public gig entry has DTSTART and DTEND with TZID, LOCATION and a URL', 'O10', pubGig && icsEntryProblems(pubGig));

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
    G(moved.text.includes(newDay) && moved.text.includes('19:30') && moved.text.includes('Oefenhok Noord'), 'the moved mail says the new day, time and place', 'O10', moved.text.split('\n')[0]);
    const link = mailLinks(moved, BASE).find(u => !/\/m\/u\/|\/ik\/instellingen/.test(u));
    check(!!link, 'the mail links to the date', mailLinks(moved, BASE));
    if (link) {
      await plain(L, link);
      check(await L.until(`return document.body.dataset.ready==='1'&&/Oefenhok Noord/.test(document.body.innerText)&&!document.getElementById('loginCard')?.open`, 10000), 'signed in, the link opens the moved rehearsal', await L.ev(`return location.pathname+location.search`));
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
    await call(L, 'PUT', '/api/mail/prefs', { kinds: ['events'], digest: false });
  }
  // A date ask: the quiet member answers from the mail (the ask, the date, Kan and Kan niet).
  await call(A, 'POST', '/api/planner/events', { day: ASK, part: 'avond', kind: 'repetitie', start: '19:30', place: 'Oefenhok Noord', state: 'voorstel' });
  const ask = await mailTo('lars@', m => m.name > (moved?.name || '') && !/verplaatst/.test(m.subject), 5000);
  G(ask && mailLinks(ask, BASE).filter(u => !/\/m\/u\/|\/ik\//.test(u)).length >= 2, 'a date ask reaches the member by mail with the ask and two answer links', 'E13', ask?.subject ?? 'no mail');

  // ---------- 5. brief and lesson links: the set without lyrics ----------
  const brief = (await call(A, 'POST', `/api/planner/events/${gig.id}/briefs`, { contact: true, setlist: true })).j;
  const b = await fetchAs(BASE, brief?.path || '/optreden/none', 'Mozilla/5.0');
  const bText = visibleText(b.text);
  check(b.status === 200 && /Kadelicht/.test(bText) && /20:30/.test(bText), 'the brief link shows the set and the time without an account', b.status);
  check(!leaks(previewText(b.text), [...LYRIC, 'Anna', 'Lars', 'Geheimpje', 'Zijdeur']).length, 'the brief link has no lyrics, notes or member names (rule 1)', leaks(previewText(b.text), [...LYRIC, 'Anna', 'Lars']));
  G(/\bEm\b/.test(bText) && /\bC G\b/.test(bText), 'the brief link shows the chords with scat for the invaller', 'E14');
  G(/href="[^"]*\.ics/.test(b.text), 'the brief link offers the gig as a calendar entry', 'E14');
  await previews('the brief link', brief.path, 'E14');
  const les = (await call(A, 'POST', `/api/setlists/${set.id}/lesbrief`, { times: 'di 19:00', place: 'Muziekschool', scat: true, days: 14 })).j;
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
  const ogTitle = async () => metaTags((await fetchAs(BASE, link, CRAWLERS.whatsapp || Object.values(CRAWLERS)[0])).text)['og:title'] || '';
  if (link) {
    await previews('the watch link before the night (Komend)', link);
    check(/Wolvenband · Komend/.test(await ogTitle()), 'the Komend preview names the band and the state', await ogTitle());
    await inApp('the Komend page shows the countdown and how to be reminded', `return !!document.querySelector('[data-countdown]')?.innerText&&/Herinner me|Volgen/.test(document.body.innerText)`);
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
    // Afgelopen: the replay withdrawn, the link says it is over and where to go.
    check((await call(A, 'DELETE', `/api/live/streams/${stream.id}/replay`)).status === 204, 'the band withdraws the replay');
    check(await A.until(`const r=await fetch('/api/kijken/${link.slice(8)}/status');return r.ok&&(await r.json()).state==='ended'`, 8000), 'the watch link turns to Afgelopen');
    await previews('the watch link without a replay (Afgelopen)', link);
    check(/Wolvenband · Afgelopen/.test(await ogTitle()), 'the Afgelopen preview names the band and the state', await ogTitle());
    await inApp('the Afgelopen page says it is over and links the band page', `return document.querySelector('.tag')?.textContent==='Afgelopen'&&!!document.querySelector('a[data-page][href="/p/${slug}"]')?.offsetWidth`);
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
  const gaps = openGaps();
  console.log(`buiten: ${gaps.length} known gaps open`);
  // The gaps travel back with REMOTE_SHOTS=1, as evidence for the queue.
  if (process.env.E2E_SHOTS) { mkdirSync(process.env.E2E_SHOTS, { recursive: true }); writeFileSync(join(process.env.E2E_SHOTS, 'buiten-gaps.txt'), gaps.join('\n') + '\n') }
  finish();
} catch (e) { finish(e) }
