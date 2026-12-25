// Browser test of the onboarding in other languages (I04 design, I06 slice):
// - a Dutch browser still gets Dutch (the rest of the suite relies on it);
// - an English, German and French browser (Accept-Language) gets the landing
//   page, the Inloggen dialog, the invitation and the welcome in its language,
//   joins the same band as a Dutch member, finds Taal in Ik → Instellingen
//   (automatic, machine translation marked, "Vertaling verbeteren" sends a
//   suggestion), makes recovery words from its own language's list and
//   restores the account with them (typed loosely);
// - a Dutch phrase restores from an English page (Dutch is accepted forever);
// - choosing a language follows the account and reloads in it;
// - the band's song keeps its text and revisions throughout;
// - the catalogues are precached for offline use;
// - nothing overflows at 390 and 1440, in German and in the pseudo-locale.
// The shell (I07): the rail, the Ik tabs, the Instellingen headings and
// fields, and the paths the search shows (Ich → Einstellungen → …) follow the
// language; so do the song list and song bar, Ik → Agenda and Overleg (side,
// headers, composer). A Dutch member keeps the Dutch shell, word for word.
// usage: node test/e2e/i18n.mjs <baseURL> <setupInvite> <direct> <direct> <direct> <binary> <db>   (see runner.mjs)
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fake as fakeMedia } from './live-rtc.mjs';
import { remainder } from '../dutchleft.mjs';
import { songMenu } from './song-actions.mjs';
import { localizedTab } from './tab-locale.mjs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, ...DIRECT] = process.argv.slice(2, 7);
const [BIN, DB] = process.argv.slice(7);
const evidence = { en: {}, de: {}, fr: {} };
const page = opts => newPage(BASE, opts);
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const shot = async (p, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await sleep(200); await p.shot(`${SHOTS}/i18n-${name}.png`) } };
const root = new URL('../../', import.meta.url);
const catalogues = {};
const cat = l => catalogues[l] ??= JSON.parse(readFileSync(new URL(`web/i18n/${l}.json`, root), 'utf8'));
const words = l => new Set(readFileSync(new URL(`internal/invite/words_${l}.txt`, root), 'utf8').split(/\s+/).filter(Boolean));
const plain = s => s.replace(/<[^>]*>/g, '');
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const toastHas = (p, t) => p.until(`return [...document.querySelectorAll('#toast,[role=status]')].some(e=>!e.hidden&&e.textContent.includes(${JSON.stringify(t)}))`, 9000);
/** A page whose browser asks for this language (navigator.languages and Accept-Language). */
async function speaking(lang, opts) {
  const p = await page(opts);
  const ua = await p.ev('return navigator.userAgent');
  await p.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: lang });
  return p;
}
/** No horizontal overflow on the page, and no clipped button or label inside sel. */
const fits = (p, sel) => p.ev(`const box=document.querySelector(${JSON.stringify(sel)});if(!box)return 'missing';
  if(document.documentElement.scrollWidth>innerWidth+1)return 'page '+document.documentElement.scrollWidth;
  if(box.scrollWidth>box.clientWidth+1)return 'box '+box.scrollWidth+'>'+box.clientWidth;
  const r=box.getBoundingClientRect();if(r.right>innerWidth+1||r.left<-1)return 'offscreen';
  const bad=[...box.querySelectorAll('button,label,summary,h2,h3')].filter(e=>e.offsetWidth&&e.scrollWidth>e.clientWidth+1).map(e=>e.textContent.trim().slice(0,30)+' <'+e.tagName.toLowerCase()+'.'+String(e.className).slice(0,20)+' in '+(e.closest('[data-row]')?.dataset.row||e.parentElement?.className||'?')+' '+e.scrollWidth+'>'+e.clientWidth+'>');
  return bad.length?bad:true`);

/** The element's own text (not its icons or badges), as the shell translates it. */
const own = sel => `[...(document.querySelector(${JSON.stringify(sel)})?.childNodes??[])].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim()`;
const typeQ = q => `const i=document.querySelector('#srch input');i.value=${JSON.stringify(q)};i.dispatchEvent(new Event('input',{bubbles:true}))`;
/** Shown text, tooltips and accessible names that equal a Dutch message the reader's catalogue
 *  translates (as the audit crawler judges a page), each with the element that shows it. */
async function dutchLeft(p, lang) {
  const nl = cat('nl'), c = cat(lang), dutch = {};
  for (const [k, v] of Object.entries(nl)) if (typeof v === 'string' && !/[{}<]/.test(v) && v.trim().split(/\s+/).length >= 2 && v.trim().length >= 10 && c[k] !== v) dutch[v.trim()] = k;
  return p.ev(`const D=${JSON.stringify(dutch)},out=[];
    const shown=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'};
    const where=e=>{const a=[];for(let x=e;x&&x!==document.body&&a.length<4;x=x.parentElement)a.unshift(x.tagName.toLowerCase()+(x.id?'#'+x.id:'')+(x.classList[0]?'.'+x.classList[0]:''));return a.join('>')};
    const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    for(let n;(n=w.nextNode());){const t=n.textContent.trim();if(D[t]&&n.parentElement&&shown(n.parentElement))out.push(D[t]+' @ '+where(n.parentElement))}
    for(const e of document.querySelectorAll('[aria-label],[title],input[placeholder]')){if(!shown(e))continue;for(const a of ['aria-label','title','placeholder']){const v=(e.getAttribute(a)||'').trim();if(D[v])out.push(D[v]+' ['+a+'] @ '+where(e))}}
    return [...new Set(out)]`);
}

try {
  // ---------- the first member: a Dutch browser, Dutch as before ----------
  let A = await page();
  check((await A.ev('return navigator.languages.join()')).startsWith('nl'), 'test browser asks for Dutch (--accept-lang)', await A.ev('return navigator.languages'));
  await A.join(INV, 'Anna');
  // Avond aanvragen shows its form only on a server with a Bemiddelaar (E59/E61): Anna, the admin.
  execFileSync(BIN, ['admin', 'mediator', '-account', String((await call(A, 'GET', '/api/me')).j.id), '-data', DB]);
  check(await A.ev(`return document.documentElement.lang`) === 'nl', 'Dutch browser: <html lang="nl">');
  const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Maanlied\n\n[Couplet]\nC   G\nla la' })).j;
  const revs = async () => (await call(A, 'GET', `/api/songs/${song.id}/revisions`)).j?.length;
  const before = { revs: await revs(), body: (await call(A, 'GET', `/api/songs/${song.id}`)).j?.body };
  check(before.revs >= 1 && before.body?.includes('la la'), 'a song with one revision', before);
  await A.go('/ik/instellingen');
  check(await A.until(`return document.getElementById('langH')?.textContent==='Taal'&&document.querySelector('[data-lang=""].on')?.textContent.includes('Nederlands')`), 'Dutch member: Instellingen → Taal, automatic (Nederlands)');
  check(!(await A.ev(`return !!document.getElementById('langMachine')`)), 'Dutch: no machine-translation note');
  {
    const nl = cat('nl');
    check(await A.ev(`return ${own('[data-nav=liedjes]')}==='Liedjes'&&${own('[data-nav=ik]')}==='Ik'&&${own('#ikTabs [data-tab=instellingen]')}==='Instellingen'&&document.getElementById('railIk').dataset.tip===${JSON.stringify(nl['rail.ikTip'])}`), 'Dutch member: rail and Ik tabs unchanged');
    check(await A.ev(`const h=[...document.querySelectorAll('#ikSettings h3,#ikSettings h4')].map(e=>e.textContent);return ['Jij in Talen','Weergave','Grepen en akkoorden','Grepen','Blad','Akkoorden','Spelers en diensten','Meldingen instellen','Contact en blokkeren','Account','Apparaten','App en offline','Je gegevens en hulp','Vertrekken','Meldingen per band','Meldingen op dit apparaat','Anders op dit apparaat'].every(x=>h.includes(x))&&!h.includes('Pen')&&[...document.querySelectorAll('#ikSetTabs a')].map(a=>a.textContent.trim()).join('|')==='Overal|Per band|Dit apparaat|Account'`), 'Dutch member: Instellingen in four tabs, its groups and Grepen en akkoorden with three blocks',
      await A.ev(`return [...document.querySelectorAll('#ikSettings h3,#ikSettings h4')].map(e=>e.textContent)`));
  }
  // Anna's Dutch recovery words, used later from an English page.
  await A.go('/ik/account');
  await A.until(`return !!document.getElementById('generate')`);
  await A.click('#generate');
  const nlPhrase = await A.until(`const w=[...document.querySelectorAll('#draft .words span')].map(s=>s.lastChild.textContent.trim());return w.length===12&&w`);
  check(nlPhrase && nlPhrase.every(w => words('nl').has(w)), 'Dutch page: recovery words from the Dutch list', nlPhrase);
  await A.click('#activate');
  await toastHas(A, 'Herstelcode actief');

  // ---------- three newcomers, three languages, the same band ----------
  const members = {};
  for (const [i, lang] of ['en', 'de', 'fr'].entries()) {
    const c = cat(lang);
    const P = await speaking(lang === 'en' ? 'en-US,en' : lang === 'de' ? 'de-DE,de' : 'fr-FR,fr');
    await P.go('/');
    check(await P.until(`return document.documentElement.lang===${JSON.stringify(lang)}&&document.getElementById('lndH')?.textContent===${JSON.stringify(plain(c['landing.title']))}`), `${lang}: landing page in the browser's language`,
      await P.ev(`return [document.documentElement.lang,document.getElementById('lndH')?.textContent]`));
    if (lang === 'en') check(await P.ev(`const v=document.getElementById('vLanding');return v.textContent.includes('Band fund')&&!/kitty|if this server turns it on/i.test(v.textContent)`), 'en: plain language for shared expenses and platform features');
    check(await P.ev(`return document.title===${JSON.stringify(c['landing.docTitle'])}&&document.getElementById('lndLang')?.value===${JSON.stringify(lang)}&&document.getElementById('vLanding').textContent.includes(${JSON.stringify(c['landing.promiseAds'])})`), `${lang}: title, promises and the language picker`);
    check(await P.ev(`return document.querySelector('#lnd-q-groepen summary')?.textContent===${JSON.stringify(plain(c['landing.qGroups'] ?? 'missing'))}`), `${lang}: the FAQ entry for groups not served yet`, await P.ev(`return document.querySelector('#lnd-q-groepen summary')?.textContent`));
    check(await P.ev(`return document.querySelector('.lndSheet')?.getAttribute('translate')==='no'&&document.querySelector('.lndSheet .c').textContent.includes('Em')`), `${lang}: chord names stay as written (translate=no)`);
    // E74: the roles, Aanhang as the inner circle, in each language.
    if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) { await P.size(w, h); await P.ev(`document.querySelector('#lnd-rollen .role:last-child')?.scrollIntoView({block:'center',behavior:'instant'})`); await shot(P, `${lang}-roles-${w}`) }
    await P.size(390, 844);
    await measure(P, lang, 'landing', '#vLanding');
    check(await P.ev(`await document.fonts.ready;
      const replies=document.querySelector('#vLanding .hero .yn'), labels=[...replies.querySelectorAll('span')];
      return labels.length===3 && replies.scrollWidth<=replies.clientWidth+1 &&
        labels.every((e,i)=>e.offsetWidth>0 && e.scrollWidth<=e.clientWidth+1 &&
          e.textContent===${JSON.stringify([c['landing.ansKan'],c['landing.ansMaybe'],c['landing.ansNiet']])}[i])`),
      `${lang}: all three gig replies fit the landing page example at 390`);
    await P.click('#lndInvite');
    check(await P.until(`return document.getElementById('loginH')?.textContent.includes(${JSON.stringify(c['login.title'])})&&document.getElementById('loginCode').placeholder===${JSON.stringify(c['login.code'])}&&document.querySelector('[data-l=restore]').textContent.includes(${JSON.stringify(c['login.restore'])})`), `${lang}: the Inloggen dialog`);
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await P.size(w, h);
      check(await fits(P, '#loginCard') === true, `${lang}: login dialog fits at ${w}`, await fits(P, '#loginCard'));
      await shot(P, `${lang}-login-${w}`);
    }
    // Wrong code: the message is in the language too.
    await P.size(390, 844);
    await P.type('#loginCode', 'nonsense');
    await P.ev(`document.getElementById('loginForm').requestSubmit()`);
    check(await P.until(`return document.getElementById('loginMsg')?.textContent===${JSON.stringify(c['login.invalid'])}`), `${lang}: a wrong code explained`);
    await measure(P, lang, 'invalid-code', '#loginCard');
    // The invitation.
    await P.go(DIRECT[i].replace(BASE, ''));
    check(await P.until(`return document.getElementById('inbT')?.textContent.includes(${JSON.stringify(plain(c['invite.join']).split('{as}')[1].trim())})&&document.getElementById('inbName').placeholder===${JSON.stringify(c['invite.namePlaceholder'])}`), `${lang}: invitation asks the name`,
      await P.ev(`return document.getElementById('inbT')?.textContent`));
    check(await P.ev(`return document.querySelector('#inbA .pri').textContent===${JSON.stringify(c['invite.go'])}`), `${lang}: "${c['invite.go']}"`);
    check(await P.ev(`return !document.getElementById('inbAge').hidden&&document.getElementById('inbAgeT').textContent===${JSON.stringify(c['invite.age16'])}`), `${lang}: "${c['invite.age16']}"`);
    const name = { en: 'Bob', de: 'Dora', fr: 'Fleur' }[lang];
    await P.size(390, 844);
    await shot(P, `${lang}-invite-390`);
    check(await P.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), `${lang}: invitation fits at 390`);
    await P.size(1440, 900);
    await P.type('#inbName', name);
    await P.age16(); await P.ev(`document.querySelector('#inbA .pri').click()`);
    check(await P.until(`return (await fetch('/api/me')).ok`), `${lang}: joined`);
    check(await toastHas(P, c['invite.welcome'].replace('{band}', 'Talen').replace('{name}', name)), `${lang}: welcome toast`);
    members[lang] = P;
    // Instellingen → Taal.
    await P.go('/ik/instellingen');
    check(await P.until(`return document.getElementById('langH')?.textContent===${JSON.stringify(c['lang.h'])}&&document.querySelector('[data-lang=""].on')?.textContent===${JSON.stringify(c['lang.auto'].replace('{name}', { en: 'English', de: 'Deutsch', fr: 'Français' }[lang]))}`), `${lang}: Taal, automatic from the browser`,
      await P.ev(`return document.getElementById('langField')?.textContent`));
    check(await P.ev(`return document.getElementById('langMachine')?.textContent.trim()===${JSON.stringify(c['lang.machine'])}&&document.getElementById('langImprove')?.textContent.trim()===${JSON.stringify(c['lang.improve'])}`), `${lang}: marked as machine translation, with "${c['lang.improve']}"`);
    check(await P.ev(`return ['Nederlands','English','Deutsch','Français'].every(n=>[...document.querySelectorAll('[data-lang]')].some(b=>b.textContent===n))`), `${lang}: every language named in itself`);
    if (lang === 'de') {
      for (const [w, h] of [[390, 844], [1440, 900]]) { await P.size(w, h); if (w === 390) { await P.go('/ik/instellingen#weergave'); await P.until(`return document.getElementById('langField')?.offsetWidth>0`) } check(await fits(P, '#langField') === true, `de: Taal fits at ${w}`, await fits(P, '#langField')); await shot(P, `de-settings-${w}`) }
      await P.size(1440, 900);
      await P.click('#langImprove');
      check(await P.until(`return document.getElementById('langDlg')?.open&&document.getElementById('langDlgH').textContent.includes('Übersetzung verbessern')`), 'de: the suggestion form');
      await P.type('#langWhere', 'Anmelden'); await P.type('#langNow', 'Anmelden'); await P.type('#langBetter', 'Einloggen');
      await P.ev(`document.querySelector('#langDlg form').requestSubmit()`);
      check(await toastHas(P, c['lang.sent']), 'de: suggestion sent to the admin');
    }
    // Recovery words from this language's list, then restore with them.
    await P.go('/ik/account');
    await P.until(`return !!document.getElementById('generate')`);
    check(await P.ev(`return document.getElementById('generate').textContent===${JSON.stringify(c['account.phraseMake'])}`), `${lang}: "${c['account.phraseMake']}"`);
    await P.click('#generate');
    const phrase = await P.until(`const w=[...document.querySelectorAll('#draft .words span')].map(s=>s.lastChild.textContent.trim());return w.length===12&&w`);
    check(phrase && phrase.every(w => words(lang).has(w)), `${lang}: recovery words from the ${lang} list`, {count:phrase?.length});
    check(await P.ev(`return document.getElementById('activate').textContent===${JSON.stringify(c['account.activate'])}`), `${lang}: activate button`);
    await P.click('#activate');
    const activated = await toastHas(P, c['account.activated']);
    check(activated, `${lang}: recovery words active`);
    // Never capture the generated phrase, even if activation fails.
    if (activated) {
      await P.size(390, 844);
      const cleared = await P.ev(`return !document.querySelector('#draft .words')`);
      check(cleared, `${lang}: recovery words cleared on activation`);
      if (cleared) await measure(P, lang, 'toast', '#toast');
    }
    await P.size(1440, 900);
    const me = (await call(P, 'GET', '/api/me')).j;
    // A new device, the same language: restore with the words, typed loosely.
    const R = await speaking(lang === 'en' ? 'en-GB' : lang);
    await R.go('/ik/account');
    check(await R.until(`return document.querySelector('#restore summary')?.textContent===${JSON.stringify(c['account.restoreH'])}`), `${lang}: Account herstellen, translated`);
    await R.ev(`document.getElementById('showWords').click()`);
    await R.type('#restoreWords', phrase.map((w, j) => `${j + 1}. ${w.toUpperCase()}`).join(' '));
    await R.ev(`document.getElementById('restoreForm').requestSubmit()`);
    check(await toastHas(R, c['account.restored']), `${lang}: restored with numbered, capitalised words`);
    check((await call(R, 'GET', '/api/me')).j?.id === me.id, `${lang}: the same member`);
    members[lang] = R;
    await P.closeTab();
  }

  // ---------- a typo points at the word; a Dutch phrase restores from an English page ----------
  {
    const E = await speaking('en-US');
    await E.go('/ik/account');
    await E.until(`return !!document.getElementById('restoreWords')`);
    const typo = [...nlPhrase]; typo[3] = 'qqqqx';
    await E.type('#restoreWords', typo.join(' '));
    await E.ev(`document.getElementById('restoreForm').requestSubmit()`);
    check(await E.until(`return document.querySelector('#restoreForm [role=alert]')?.textContent===${JSON.stringify(cat('en')['account.restoreUnknown'].replace('{list}', '4'))}`), 'en: a mistyped word is pointed at (word 4)',
      await E.ev(`return document.querySelector('#restoreForm [role=alert]')?.textContent`));
    await E.type('#restoreWords', nlPhrase.join('-'));
    await E.ev(`document.getElementById('restoreForm').requestSubmit()`);
    check(await toastHas(E, cat('en')['account.restored']), 'Dutch recovery words still restore (from an English page)');
    check((await call(E, 'GET', '/api/me')).j?.name === 'Anna', 'Dutch phrase: Anna is back');
    await A.closeTab();
    A = E; // recovery signed her other device out
  }

  // ---------- search speaks the reader's language (W38) ----------
  // The server sends its labels as keys: where a hit matched, the key, the status.
  {
    const typeQ = q => `const i=document.querySelector('#srch input');i.value=${JSON.stringify(q)};i.dispatchEvent(new Event('input',{bubbles:true}))`;
    const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Kustlicht\nKey: Am\n\n[Refrein]\nAm G\nde vuurtoren knippert traag\n' })).j;
    for (const lang of ['en', 'de', 'fr']) {
      const P = members[lang], c = cat(lang);
      await P.go('/liedjes');
      await P.click('#srchBtn');
      await P.ev(typeQ('vuurtoren knippert'));
      const where = c['search.inText'].replace('{line}', 'de vuurtoren knippert traag'), key = c['search.key'].replace('{key}', 'Am');
      check(await P.until(`const o=document.querySelector('#srList a[href*="/liedjes/${song?.id}?"]');return !!o&&o.textContent.includes(${JSON.stringify(where)})&&o.textContent.includes(${JSON.stringify(key)})&&!/in de tekst|Toonsoort/.test(o.textContent)`),
        `${lang}: search says where it matched in the reader's language`, await P.ev(`return document.querySelector('#srList')?.textContent`));
      await P.ev(typeQ(c['search.actNewSong']));
      check(await P.until(`const o=document.querySelector('#srList a[href="/liedjes?toevoegen=1"]');return document.getElementById('srh-action')?.textContent===${JSON.stringify(c['search.actions'])}&&!!o&&o.textContent.includes(${JSON.stringify(c['search.actNewSong'])})`),
        `${lang}: the palette action in the reader's language`);
      await shot(P, `${lang}-search`);
      await P.ev(`document.querySelector('#srch input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    }
  }

  // ---------- an explicit choice follows the account ----------
  {
    const B = members.en;
    await B.go('/ik/instellingen');
    await B.until(`return !!document.querySelector('[data-lang="de"]')`);
    await B.click('[data-lang="de"]');
    check(await B.until(`return document.documentElement.lang==='de'&&document.getElementById('langH')?.textContent==='Sprache'&&document.querySelector('[data-lang="de"]')?.classList.contains('on')`, 12000), 'choosing Deutsch reloads in German');
    check(await B.until(`const s=await (await fetch('/api/me/settings')).json();return s.settings?.lang==='de'`, 9000), 'the choice is saved in the account');
    // The public pages (P0-45) speak it too: the same browser, an English Accept-Language.
    const pub = async () => B.ev(`const r=await fetch('/uitagenda');const h=await r.text();return {lang:r.headers.get('content-language'),cur:/aria-current="true">([^<]+)</.exec(h)?.[1]}`);
    check((await pub()).lang === 'de' && /(?:^|; )ak_lang=de/.test(await B.ev('return document.cookie')), 'the public pages follow the choice (signed in and in this browser)', await pub());
    await B.click('[data-lang=""]');
    check(await B.until(`return document.documentElement.lang==='en'&&document.getElementById('langH')?.textContent==='Language'`, 12000), 'back to automatic: English from the browser');
    check(!/ak_lang=/.test(await B.ev('return document.cookie')) && await B.until(`const r=await fetch('/uitagenda');return r.headers.get('content-language')==='en'`, 9000), 'automatic forgets the public pages\' choice too: English from the browser', await pub());
  }

  const set = (await call(A, 'POST', '/api/setlists', { name: 'Ochtendzon', items: [{song:song.id, note:'Stilte na het refrein'}] })).j;
  // ---------- O24: nothing drawn before the language is known stays Dutch ----------
  // The views built their controls while the bundle loaded, before the
  // catalogue arrived; the evening form showed the server's Dutch labels.
  for (const lang of ['de', 'en', 'fr']) {
    const P = members[lang], c = cat(lang), nl = cat('nl');
    await P.size(1440, 900);
    await P.go('/planner');
    const legend = await P.until(`const d=document.querySelector('#plLegend .plexpl');return d&&d.textContent`);
    const planLeft = await dutchLeft(P, lang);
    check(!planLeft.length, `${lang}: nothing Dutch left on the planner`, planLeft);
    check(legend && legend.includes(c['firstday.legendFull']) && legend.includes(c['firstday.legendCancel']) && !legend.includes(nl['firstday.legendFull']),
      `${lang}: the planner legend (Uitleg) in ${lang}`, legend?.slice(0, 160));
    await P.go(`/liedjes/${song.id}`);
    const sheet = await P.until(`const t=document.getElementById('sTalk'),g=document.querySelector('#vSongs .vgrip');return t&&g&&[t.getAttribute('aria-label'),g.getAttribute('aria-label')]`);
    const sheetLeft = await dutchLeft(P, lang);
    check(!sheetLeft.length, `${lang}: nothing Dutch left on the song page`, sheetLeft);
    check(sheet?.[0] === c['uiOverleg.overlegOverDitLiedje'] && sheet?.[1] === c['copy.resizeList'], `${lang}: the song page's talk button and list grip are labelled in ${lang}`, sheet);
    await P.go('/opnames');
    const grip = await P.until(`return document.querySelector('#vRec>.vgrip')?.getAttribute('aria-label')`);
    const recLeft = await dutchLeft(P, lang);
    check(!recLeft.length, `${lang}: nothing Dutch left in Opnames`, recLeft);
    check(grip === c['uiOpnames.sleepOmDeBibliotheekBreder'], `${lang}: the Opnames library grip is labelled in ${lang}`, grip);
    const grips = await P.ev(`return [...document.querySelectorAll('.vgrip')].map(g=>g.getAttribute('aria-label'))`);
    check(grips.every(g => g !== nl['copy.resizeList'] && g !== nl['copy.resizePane'] && g !== nl['uiOpnames.sleepOmDeBibliotheekBreder']), `${lang}: no grip keeps its Dutch label`, grips);
    await P.go('/avond');
    const form = await P.until(`const f=document.getElementById('avForm');return f&&[[...f.querySelectorAll('.avchecks label')].map(l=>l.textContent.trim()),[...f.querySelectorAll('#avKind option')].map(o=>o.textContent.trim())]`, 8000);
    check(form && form[0].includes(c['uiAgenda.geluidPA']) && form[0].includes(c['uiAgenda.stroomVoorEenBand']) && form[1].includes(c['avond.kindBruiloft']) && !form[0].includes(nl['uiAgenda.geluidPA']),
      `${lang}: Avond aanvragen lists what is there and the kinds of evening in ${lang}`, form);
    const avondLeft = await dutchLeft(P, lang);
    check(!avondLeft.length, `${lang}: nothing Dutch left on Avond aanvragen`, avondLeft);
    await shot(P, `o24-${lang}-avond-1440`);
    // A shared version without lyrics, as a member of another band would open it.
    const share = (await call(A, 'POST', `/api/songs/${song.id}/share`, {})).j?.path;
    if (share) {
      await P.go(share.replace(BASE, ''));
      await P.until(`return document.body.dataset.ready==='1'`, 8000);
      const shareLeft = await dutchLeft(P, lang);
      check(!shareLeft.length, `${lang}: nothing Dutch left on a shared version without lyrics`, shareLeft);
    } else check(false, `${lang}: a share link for the scat page`);
  }

  // ---------- the shell in the member's language (I07) ----------
  for (const lang of ['de', 'en', 'fr']) {
    const P = members[lang], c = cat(lang);
    await P.size(1440, 900);
    await P.go(`/liedjes/${song.id}`);
    check(await P.until(`return ${own('[data-nav=liedjes]')}===${JSON.stringify(c['rail.liedjes'])}&&${own('[data-nav=planner]')}===${JSON.stringify(c['rail.planner'])}&&${own('[data-nav=overleg]')}===${JSON.stringify(c['rail.overleg'])}&&${own('[data-nav=ik]')}===${JSON.stringify(c['rail.ik'])}`), `${lang}: the rail`,
      await P.ev(`return [...document.querySelectorAll('nav.rail [data-nav]')].map(a=>a.textContent.trim())`));
    check(await P.ev(`return document.querySelector('nav.rail').ariaLabel===${JSON.stringify(c['rail.main'])}&&document.getElementById('railIk').dataset.tip===${JSON.stringify(c['rail.ikTip'])}&&${own('#railMore')}===${JSON.stringify(c['rail.more'])}`), `${lang}: rail label, tips and ${c['rail.more']}`);
    check(await P.until(`return document.getElementById('sFind').placeholder===${JSON.stringify(c['songs.findPh'])}&&document.querySelector('#sFilter [data-f=""]')?.textContent===${JSON.stringify(c['songs.all'])}&&document.querySelector('#sFilter [data-f=oefenen]')?.textContent.startsWith(${JSON.stringify(c['songs.stOefenen'])})`), `${lang}: the song list and its status filters`,
      await P.ev(`return [document.getElementById('sFind').placeholder,document.getElementById('sFilter').textContent]`));
    check(await P.until(`return document.querySelector('#sState .k')?.textContent===${JSON.stringify(c['songs.status'])}&&${own('#sStage')}===${JSON.stringify(c['songs.stage'])}&&document.getElementById('sStage').dataset.tip===${JSON.stringify(c['songs.stageTip'])}&&${own('#sPrint')}===${JSON.stringify(c['songs.print'])}`), `${lang}: the song bar (Status, ${c['songs.stage']}, ${c['songs.print']})`);
    check(await P.ev(`return document.getElementById('sAdd').ariaLabel===${JSON.stringify(c['songs.addLabel'])}&&${own('#sAdd')}===${JSON.stringify(c['songs.add'])}`), `${lang}: "+ ${c['songs.add']}"`);
    // Ik: tabs, Instellingen headings and fields.
    await P.go('/ik/instellingen');
    check(await P.until(`return ${own('#ikTabs [data-tab=instellingen]')}===${JSON.stringify(c['menu.settings'])}&&${own('#ikTabs [data-tab=agenda]')}===${JSON.stringify(c['agenda.mine'])}&&${own('#ikTabs [data-tab=overzicht]')}===${JSON.stringify(c['ik.tabOverzicht'])}&&document.querySelector('#ikSettings h2')?.textContent===${JSON.stringify(c['menu.settings'])}`), `${lang}: Ik tabs and the Instellingen title`);
    const heads = [c['rail.grepen'], c['songs.sheetLabel'], c['set.chords'], c['set.gWeergave'], c['set.gMuziek'], c['set.gLuisteren'], c['set.gMeldingen'], c['set.gApp'], c['set.gLeave'], c['set.gBandNotices'], c['set.gHere'], c['set.gOwnDevice']];
    check(await P.until(`const h=[...document.querySelectorAll('#ikSettings h3,#ikSettings h4')].map(e=>e.textContent);return ${JSON.stringify(heads)}.every(x=>h.includes(x))`), `${lang}: Instellingen headings`,
      await P.ev(`return [...document.querySelectorAll('#ikSettings h3,#ikSettings h4')].map(e=>e.textContent)`));
    check(await P.ev(`return document.getElementById('ikFilter')?.placeholder===${JSON.stringify(c['set.filter'])}&&document.querySelector('[data-row=notify] .srlab')?.textContent===${JSON.stringify(c['set.notifyRow'])}`), `${lang}: the filter and the rows in ${lang}`);
    check(await P.ev(`return document.title.startsWith(${JSON.stringify(c['menu.settings'])})&&document.querySelector('[data-field=stageLight] .srlab')?.textContent.startsWith(${JSON.stringify(c['set.stageLight'])})&&document.querySelector('[data-set=theme][data-v=dark]')?.textContent===${JSON.stringify(c['set.dark'])}`), `${lang}: fields and options (${c['set.stageLight']}, ${c['set.dark']})`);
    if (lang === 'de') for (const [w, h] of [[390, 844], [1440, 900]]) { await P.size(w, h); check(await fits(P, '#ikSettings') === true, `de: Einstellungen fit at ${w}`, await fits(P, '#ikSettings')); await shot(P, `de-instellingen-${w}`) }
    await P.size(1440, 900);
    // The search shows the path as it reads on screen.
    await P.click('#srchBtn');
    await P.until(`return !document.getElementById('srch').hidden`);
    await P.ev(typeQ(c['set.stageLight']));
    const path = [c['rail.ik'], c['menu.settings'], c['set.gWeergave']].join(' → ');
    check(await P.until(`const o=[...document.querySelectorAll('#srch .sropt')].find(o=>o.querySelector('b')?.textContent===${JSON.stringify(c['set.stageLight'])});return document.querySelector('#srch h3')?.textContent===${JSON.stringify(c['search.places'])}&&o?.querySelector('.small')?.textContent===${JSON.stringify(path)}`), `${lang}: the search finds "${c['set.stageLight']}" at ${path}`,
      await P.ev(`return document.getElementById('srList')?.textContent`));
    await P.ev(`document.querySelector('#srch input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    // Ik → Agenda.
    await P.go('/ik/agenda');
    check(await P.until(`return document.querySelector('#ikAgenda h2')?.textContent===${JSON.stringify(c['agenda.mine'])}&&(!!document.querySelector('#ikAgenda .agList')||document.getElementById('agBody')?.textContent===${JSON.stringify(c['agenda.nothing'])})`), `${lang}: ${c['agenda.mine']}`,
      await P.ev(`return document.getElementById('ikAgenda')?.textContent.slice(0,200)`));
    // Overleg: the side, a channel's header and the composer.
    await P.go('/overleg');
    check(await P.until(`const h=[...document.querySelectorAll('#vTalk .tkside h4')].map(e=>e.textContent.trim());return h.includes(${JSON.stringify(c['talk.channels'])})&&h.includes(${JSON.stringify(c['talk.topics'])})&&document.getElementById('tTopics')?.textContent.includes(${JSON.stringify(c['talk.topicsAndProposals'])})`), `${lang}: Overleg side`,
      await P.ev(`return [...document.querySelectorAll('#vTalk .tkside h4')].map(e=>e.textContent.trim())`));
    // Overleg lands on the Inbox (U99c): open the first channel from the side.
    await P.ev(`document.querySelector('#vTalk .tkside a.tch[data-conv]:not([data-direct])')?.click()`);
    check(await P.until(`const ta=document.querySelector('#vTalk .cvf textarea');return !!ta&&ta.placeholder.startsWith(${JSON.stringify(c['talk.messageTo'].split('{name}')[0])})&&document.querySelector('#vTalk .cvsend')?.ariaLabel===${JSON.stringify(c['talk.send'])}&&document.querySelector('#vTalk [data-a=people] .lbl')?.textContent.trim()===${JSON.stringify(c['talk.readers'])}`), `${lang}: a channel's header and composer`);
    await shot(P, `${lang}-overleg-1440`);

    // A set from the band, a stage view and the same song assigned for practice.
    // The title, note and section belong to the band and keep their original text.
    const member = (await call(P, 'GET', '/api/me')).j;
    check((await call(A, 'POST', '/api/leerlijsten', {member:member.id, song:song.id})).status === 204,
      `${lang}: the band assigns a song to the learning list`);
    await P.size(390, 844);
    await P.go('/setlijsten/' + set.id);
    check(await P.until(`return ${own('#lMain [data-a=train]')}===${JSON.stringify(c['rail.oefenen'])}
      && document.querySelector('#lItems .lnoteline')?.textContent==='Stilte na het refrein'
      && document.querySelector('#lItems a.t')?.textContent.includes('Maanlied')
      && document.querySelector('#lMain [data-a=listen]')?.ariaLabel===${JSON.stringify(c['setlist.listen'])}`),
      `${lang}: set list labels and original band note`);
    await measure(P, lang, 'setlist', '#lMain');
    const setFit = await fits(P,'#lMain .lplay');
    check(setFit===true, `${lang}: setlist controls fit at 390`, setFit);
    await P.click('#lMain [data-a=playall]');
    check(await P.until(`return !stage.hidden && stagePlay.textContent===${JSON.stringify(c['chart.turn'])}
      && stageMore.ariaLabel===${JSON.stringify(c['chart.more'])}`), `${lang}: turn pages on stage`);
    await P.click('#stageMore');
    check(await P.until(`return document.querySelector('#stageSheetTools h3')?.textContent===${JSON.stringify(c['songs.sheetLabel'])}
      && stageBigger.ariaLabel===${JSON.stringify(c['chart.larger'])} && stageBigger.offsetWidth>0`),
      `${lang}: stage sheet and zoom controls`);
    await measure(P, lang, 'stage', '#stageSheetTools');
    await P.click('#stageMore');
    await P.click('#stageX');
    await P.go('/oefenen?lijst=1');
    check(await P.until(`return ${own('#vPrac [data-tab=lijst]')}===${JSON.stringify(c['learn.list'])}
      && document.querySelector('#prLearnL .prq-a b')?.textContent==='Maanlied'
      && document.querySelector('#prLearnL [data-done]')?.ariaLabel===${JSON.stringify(c['context.done']+': Maanlied')}
      && document.getElementById('prLearnShare')?.parentElement.textContent.includes(${JSON.stringify(c['learn.share'])})`),
      `${lang}: learning list, tick action and progress sharing in the reader’s language`);
    await measure(P, lang, 'learning', '#vPrac');
    await P.click('#prLearnL [data-done]');
    check(await P.until(`return document.getElementById('prLearnLeft')?.textContent===${JSON.stringify(c['learn.allChecked'])}
      && document.querySelector('#prDone [data-reopen]')?.textContent.includes(${JSON.stringify(c['learn.reopen'])})`),
      `${lang}: completed item can be reopened`);

    // A member checking the next rehearsal on a phone needs the same
    // navigation vocabulary across band, personal and scene screens.
    await P.size(390, 844);
    for (const [area, url, view, pane] of [
      ['songs', '/liedjes', '#vSongs', '#vSongs .slist'],
      ['sheet', '/liedjes/' + song.id, '#vSongs', '#vSongs.has-song'],
      ['calendar', '/agenda', '#vAgenda', '#agWrap'],
      ['month', '/planner', '#vPlan', '#plGrid'],
      ['past', '/agenda/geweest', '#vAgenda', '#gw'],
      ['recordings', '/opnames', '#vRec', '#rLib'],
      ['my-recordings', '/ik/opnames', '#vIk', '#ikOpnames'],
      ['talk', '/overleg/inbox', '#vTalk', '#talkIndex'],
      ['scene', '/scene', '#vScene'], ['band', '/band', '#vBand'],
      ['my-calendar', '/ik/agenda', '#vIk', '#ikAgenda'],
      ['settings', '/ik/instellingen', '#vIk', '#ikSettings'],
      ['today', '/vandaag', '#vToday'],
    ]) {
      await P.go(url);
      const ready = await P.until(`const v=document.querySelector('.view.active');
        return v?.matches(${JSON.stringify(view)}) && v.innerText.trim().length > 0 &&
          document.documentElement.lang === ${JSON.stringify(lang)}`);
      check(ready && await P.ev(`return document.documentElement.scrollWidth <= innerWidth+1 &&
        ${own('[data-nav=planner]')} === ${JSON.stringify(c['rail.planner'])} &&
        ${own('[data-nav=oefenen]')} === ${JSON.stringify(c['rail.oefenen'])}`),
        `${lang}: ${area} keeps calendar and practice labels and fits at 390`,
        await P.ev(`return [location.pathname, document.querySelector('.view.active')?.id, document.documentElement.scrollWidth]`));
      if (area === 'talk') {
        check(await P.until(`const h=document.querySelector('#vTalk.active .tkmain h2'), input=document.querySelector('#talkIndex input[type=search]');
          if(!input||!h||h.textContent!==${JSON.stringify(c['rail.overleg'])}||h.scrollWidth>h.clientWidth+1)return false;
          const style=getComputedStyle(input), ctx=document.createElement('canvas').getContext('2d');
          ctx.font=style.fontSize+' '+style.fontFamily;
          return input.placeholder===${JSON.stringify(c['talk.searchPh'])} && ctx.measureText(input.placeholder).width+parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)<=input.clientWidth+1`),
          `${lang}: Overleg has room for the translated title and search hint (M54: the page is titled Overleg)`);
      }
      if (area === 'scene' && lang === 'fr') {
        check(await P.until(`const w=document.querySelector('#scWelcome'), s=document.querySelector('#scWeek');
          return w?.innerText.includes(${JSON.stringify(c['firstscene.show'])}) && w.querySelector('summary')?.innerText.includes('Période d’essai') &&
            s?.innerText.includes(${JSON.stringify(c['agenda.nextWeek'])}) && w.scrollWidth<=w.clientWidth+1`), 'fr: welcome, probation and upcoming events on a phone');
      }
      await measure(P, lang, area, pane ?? view);
      if (area === 'talk') {
        // A translated filter must still round-trip the original group
        // parameter. A rendered but empty list would otherwise pass.
        const first = await P.until(`return document.querySelector('#talkIndex a.tkix')?.getAttribute('href')`);
        check(!!first && await P.ev(`return [...document.querySelectorAll('#talkIndex .tkixt > b')].some(b=>b.textContent.trim()==='Algemeen')`),
          `${lang}: the default Inbox keeps the band's original channel name at 390`);
        for (const [group, key] of [['Ongelezen','talk.unread'], ['Alles','talk.all']]) {
          const button = `#talkIndex button[data-group="${group}"]`;
          const ready = await P.ev(`const b=document.querySelector('${button}'); return b?.offsetWidth>0 && b.textContent===${JSON.stringify(c[key])}`);
          check(ready, `${lang}: ${group} has its translated button at 390`, button);
          if (!ready) continue;
          await P.click(button);
          const state = await P.ev(`const rows=[...document.querySelectorAll('#talkIndex a.tkix')];
            return { group:new URLSearchParams(location.search).get('groep'),
              pressed:document.querySelector('${button}')?.getAttribute('aria-pressed'),
              ids:rows.map(r=>r.getAttribute('href')), allUnread:rows.every(r=>r.classList.contains('unread')) }`);
          check(state.group===group && state.pressed==='true' &&
            (group==='Alles' ? state.ids.includes(first) : state.allUnread),
            `${lang}: ${c[key]} keeps the group URL and shows the right rows at 390`, state);
        }
      }
      if (area === 'sheet') {
        await songMenu(P);
        await measure(P, lang, 'song-menu', '.pop:has([role=menuitem][data-a])');
      }
      if (area === 'recordings') {
        await P.click('#rNew');
        await measure(P, lang, 'upload', '#rForm');
      }
    }
  }

  const showDay=new Date(Date.now()+63*864e5).toISOString().slice(0,10);
  const show=(await call(A,'POST','/api/planner/events',{day:showDay,part:'avond',kind:'optreden',place:'De Zaal'})).j;
  for (const lang of ['en','de','fr']) {
    await localizedTab(members[lang],lang,check,shot);
    for (const section of ['band','ik']) await localizedSections(members[lang],lang,section);
    const viewer=members[lang];
    await viewer.go('/band/podiumplan?event='+show.id);
    for(const width of [390,1440]){
      await viewer.size(width,width===390?844:900);
      check(await viewer.until(`const plot=document.querySelector('#bPlot'),title=plot?.querySelector('.ppstart b');
        const date=new Date('${showDay}T12:00').toLocaleDateString(document.documentElement.lang==='en'?'en-GB':document.documentElement.lang,{dateStyle:'long'});
        return title?.textContent.includes(date)&&!plot.innerText.includes('${showDay}')`,2500),lang+' gig date in the reader’s language at '+width);
      await shot(viewer,'gig-'+lang+'-'+width);
    }
  }
  await firstDay(A, members.fr);
  // ---------- the band's song is untouched ----------
  check(await revs() === before.revs && (await call(A, 'GET', `/api/songs/${song.id}`)).j?.body === before.body, 'the song: same text, no new revision', { revs: await revs() });

  // ---------- offline: the catalogues are precached ----------
  check(await A.ev(`const s=await (await fetch('/sw.js')).text();return ['en','de','fr'].every(l=>new RegExp('/assets/'+l+'\\\\.[0-9a-f]{12}\\\\.json').test(s))`), 'the service worker precaches the en, de and fr catalogues');
  check(await A.ev(`const m=JSON.parse(document.getElementById('i18nAssets').textContent);const r=await fetch(m.fr);return r.ok&&r.headers.get('cache-control').includes('immutable')&&(await r.json())['login.title']==='Se connecter'`), 'catalogues are content-hashed and immutable');

  // ---------- the pseudo-locale: layout with long, accented strings ----------
  {
    const X = await page();
    await X.go('/');
    await X.ev(`localStorage.setItem('akkoord.settings',JSON.stringify({lang:'xx'}))`);
    await X.go('/');
    check(await X.until(`return /^\\[.*~+\\]$/.test(document.getElementById('lndH')?.textContent||'')`), 'xx: landing page in the pseudo-locale', await X.ev(`return document.getElementById('lndH')?.textContent`));
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await X.size(w, h);
      check(await X.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), `xx: landing fits at ${w}`);
      await shot(X, `xx-landing-${w}`);
      await X.click('#lndInvite');
      await X.until(`return !!document.getElementById('loginCode')`);
      check(await fits(X, '#loginCard') === true, `xx: login dialog fits at ${w}`, await fits(X, '#loginCard'));
      await shot(X, `xx-login-${w}`);
      await X.ev(`document.getElementById('loginPw').open=true`);
      check(await fits(X, '#loginCard') === true, `xx: password form fits at ${w}`, await fits(X, '#loginCard'));
      await X.go('/ik/account');
      check(await X.until(`return /^\\[/.test(document.querySelector('#restore summary')?.textContent||'')`) && await fits(X, '#ikAccount') === true, `xx: Account herstellen fits at ${w}`, await fits(X, '#ikAccount'));
      await shot(X, `xx-account-${w}`);
      await X.go('/ik/instellingen');
      check(await X.until(`return /^\\[/.test(document.querySelector('#ikSettings h3')?.textContent||'')&&/^\\[/.test(${own('#ikTabs [data-tab=instellingen]')})`) && await fits(X, '#ikSettings') === true, `xx: Instellingen fits at ${w}`, await fits(X, '#ikSettings'));
      await shot(X, `xx-instellingen-${w}`);
      await X.go('/');
    }
  }
  // The original setup member is now on her restored, English device.
  // Grant on this disposable server only, after the ordinary-member checks.
  const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' });
  const account = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').find(row => row.includes('Anna')) ?? '')?.[1];
  if (!account) throw Error('Missing setup account');
  cli('grant', '-account', account);
  await A.go('/beheer');
  check((await call(A,'POST','/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true})).status===200,'local video tenant for translated broadcasts');
  const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',DB,q],{encoding:'utf8'}).trim();
  sql("UPDATE plans SET live=1,video=1 WHERE key='basis'");
  const today=sql("SELECT date('now','localtime')");
  const rehearsal=await call(A,'POST','/api/planner/events',{day:today,kind:'repetitie',part:'avond',state:'bevestigd'});
  check(rehearsal.status===201&&(await call(A,'PUT','/api/live/events/'+rehearsal.j.id,{enabled:true})).status===200,'live rehearsal today');
  for (const lang of ['en', 'de', 'fr']) {
    await A.size(390, 844);
    await A.go('/ik/instellingen');
    await A.until(`return !!document.querySelector('[data-lang="${lang}"]')`);
    await A.click(`[data-lang="${lang}"]`);
    check(await A.until(`return document.documentElement.lang === '${lang}' && document.querySelector('[data-lang="${lang}"].on') != null`, 12000),
      `${lang}: operator language set`);
    await A.go('/beheer');
    // The CLI grants' security notices (beheerder, bemiddelaar) ask to be seen first, one at a time.
    for (let i = 0; i < 3 && await A.until(`return !!document.querySelector('#secAlerts:not([hidden]) [data-seen]')`, 1500); i++) { await A.ev(`document.querySelector('#secAlerts [data-all]')?.click()??document.querySelector('#secAlerts [data-seen]')?.click()`); await sleep(300) }
    await measure(A, lang, 'admin', '#admWrap');
    await A.go('/beheer?tab=inrichten&view=video');
    const words=['fw.hours','fw.concurrent','fw.gb'].map(k=>cat(lang)[k]);
    check(await A.until(`const root=document.querySelector('#admFW');return root&&${JSON.stringify(words)}.every(s=>root.innerText.includes(s))&&root.scrollWidth<=root.clientWidth+1`),lang+' video administration uses translated plan limits');
    if(lang!=='fr')await localizedBroadcast(members[lang],lang,rehearsal.j.id,today);
    // W64: Beheer and the song importer in English and French (shots when on).
    if (lang !== 'de') {
      for (const [w, h] of [[390, 844], [1440, 900]]) {
        await A.size(w, h);
        for (const [name, path] of [['overview', '/beheer'], ['accounts', '/beheer?tab=mensen'], ['bands', '/beheer?tab=bands&band=1'], ['storage', '/beheer?tab=bewaken'], ['lifecycle', '/beheer?tab=inrichten&view=overdragen']]) {
          await A.go(path);
          await A.until(`return document.querySelector('#admWrap')?.innerText.trim().length > 0`, 10000);
          await shot(A, `w64-${lang}-beheer-${name}-${w}`);
        }
        await A.go('/liedjes');
        await A.until(`return !!document.getElementById('sAdd')`);
        await A.click('#sAdd');
        await A.until(`return document.querySelectorAll('.pop.ctx [role=menuitem]').length >= 4`);
        await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].at(-2).click()`);
        const opened = await A.until(`return document.querySelector('#songImport')?.open`, 8000);
        check(opened, `${lang}: Plakken of bestand opens the importer at ${w}`);
        if (opened) {
          await A.type('#imRaw', '[Verse]\nC G Am F\nLa la la la\n\n[Chorus]\nF G C\nNa na na');
          await A.click('#imShow');
          // The importer finds its panes by id, never by a translated word (French broke here).
          check(await A.until(`return document.getElementById('imReview')?.hidden === false && document.getElementById('imStart')?.hidden === true`, 8000), `${lang}: the importer reaches its review at ${w}`);
          await shot(A, `w64-${lang}-import-${w}`);
          await A.ev(`const d=document.querySelector('#songImport');d?.close();d?.remove()`);
        }
      }
      await A.size(390, 844);
    }
  }
  // ---------- E98: the press kit in the visitor's language, its editor in the lid's ----------
  {
    const pageOn = await call(A, 'PUT', '/api/band/page', { public: { on: true, bio: true } });
    const kitSlug = pageOn.j?.public?.slug;
    await call(A, 'PUT', '/api/band/presskit', { on: true, contact: true, contact_text: 'Boekingen: 06 12345678' });
    for (const lang of ['nl', 'en', 'de', 'fr']) {
      const r = await fetch(`${BASE}/p/${kitSlug}/perskit`, { headers: { 'Accept-Language': lang } });
      const h = await r.text(), c = cat(lang);
      const title = /<title>([^<]+)<\/title>/.exec(h)?.[1] ?? '';
      check(r.status === 200 && h.includes(`<html lang="${lang}"`) && title.startsWith(c['pub.kit.title'].split(' · ')[0]) && h.includes(c['pub.kit.contact']) && h.includes(c['pub.kit.fullPage']), `${lang}: the press kit speaks the visitor's language`, [r.status, title]);
    }
    const ui = await A.ev(`return document.documentElement.lang`);
    await A.go('/band/bandpagina');
    check(await A.until(`return document.getElementById('bpKitH')?.textContent.includes(${JSON.stringify(cat(ui)['uiBand.kitTitle'])})&&document.querySelector('#bpKitOn')?.closest('label')?.textContent.includes(${JSON.stringify(cat(ui)['uiBand.kitOn'])})`, 10000), `${ui}: the Perskit block in Bandpagina in the lid's language`);
  }
  finish();
} catch (e) { finish(e) }

// A new stand-in follows an actual invitation to rehearse. Every label can
// change. The place, event id and answer stored for the band must not.
async function firstDay(admin, p) {
  const who = (await call(p, 'GET', '/api/me')).j;
  check((await call(admin, 'PUT', `/api/members/${who.id}/tier`, { tier:'invaller' })).status === 200, 'fr: stand-in in the same band');
  const c = cat('fr'), place = 'Studio Repetitie & Co';
  const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const event = (await call(admin, 'POST', '/api/planner/events', { day, kind:'repetitie', part:'avond', state:'bevestigd', place })).j;
  check(!!event?.id, 'fr: scheduled rehearsal');
  // The invitation books the stand-in for that rehearsal: a date asks an invaller in its line-up (S93, G26 Q4).
  check((await call(admin, 'PUT', `/api/planner/events/${event.id}/lineup`, { slots:[{ member: who.id, role:'gitaar' }] })).status < 300, 'fr: the rehearsal books the stand-in');
  const ask = '#tStraks #tKom', panel = '#inspB .plkom'; // I09: Vandaag asks Kom je? once, in Straks
  const labels = ['can','maybe','cannot'].map(k => c['agenda.' + k]);
  for (const [w,h] of [[390,844],[1440,900]]) {
    await p.size(w,h);
    await p.go('/vandaag');
    // On a phone the Kom je? line shows only Tu viens ? and its buttons: the tile above names the day and the
    // rehearsal (integ-81). The line's accessible name still carries both, at every width (S69).
    check(await p.until(`const a=document.querySelector('${ask}'),t=document.querySelector('#tStraks'); return !!a && (a.getAttribute('aria-label')||'').includes(${JSON.stringify(c['agenda.rehearsal'])}) &&
      t.innerText.toLowerCase().includes(${JSON.stringify(c['agenda.rehearsal'].toLowerCase())}) &&
      a.innerText.includes(${JSON.stringify(c['agenda.answerLink'])}) && a.dataset.kom==='${event.id}' &&
      document.querySelector('#vToday .tkop h2')?.textContent.startsWith(${JSON.stringify(c['firstday.welcome'].split('{name}')[0])})`), `fr: welcome and rehearsal on Today at ${w}`,
      await p.ev(`const a=document.querySelector('${ask}'),t=document.querySelector('#tStraks');return {kom:a?.innerText,komHtml:a?.outerHTML.slice(0,400),row:a?.parentElement?.className,tile:t?.innerText.slice(0,300),h2:document.querySelector('#vToday .tkop h2')?.textContent}`));
    check(await fits(p,'#tStraks') === true, `fr: the question line fits at ${w}`, await fits(p,'#tStraks'));
    await shot(p, `fr-welcome-${w}`);
    if (SHOTS) { await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await shot(p, `fr-welcome-${w}-dark`); await p.send('Emulation.setEmulatedMedia', { features: [] }) }
    await p.click(ask);
    check(await p.until(`const a=document.querySelector('${panel}'); return a?.dataset.ev==='${event.id}' &&
      a.innerText.includes(${JSON.stringify(place)}) && a.innerText.includes(${JSON.stringify(c['agenda.answerLink'])}) &&
      JSON.stringify([...a.querySelectorAll('[data-ans]')].map(b=>b.textContent.trim()))===${JSON.stringify(JSON.stringify(labels))}`), `fr: real planner replies and unmodified venue at ${w}`);
    check(await fits(p,panel) === true, `fr: replies fit at ${w}`, await fits(p,panel));
    await shot(p, `fr-planner-${w}`);
    if (w === 1440) {
      await p.click(panel+' [data-ans=kan]');
      check(await p.until(`const r=await (await fetch('/api/planner?from=${day}&to=${day}')).json();
        return r.availability?.some(a=>a.member===${who.id} && a.day==='${day}' && a.part==='avond' && a.answer==='kan')`),
        'fr: translated choice stored under the original answer code');
    }
    await p.click(`#inspB [data-afspraak="${event.id}"]`);
    check(await p.until(`return document.querySelector('#vAfspraak.active #afT-voor')?.textContent===${JSON.stringify(c['firstday.before'])} &&
      !!document.querySelector('#vAfspraak .afkomline')`), `fr: open rehearsal and phases at ${w}`);
    // I09: the page shows Kom je? as one line that opens the day sheet (the answers live there, checked above).
    check(await p.until(`const l=document.querySelector('#vAfspraak.active .afkomline');
      return !!l && l.scrollWidth<=l.clientWidth+1 && l.offsetHeight>=44`),
      `fr: the Kom je? line fits at ${w}`);
    check(await p.until(`const text=document.querySelector('#vAfspraak.active').innerText;
      return ${JSON.stringify(['daypanel.empty','daypanel.map','daypanel.gear','daypanel.counts','daypanel.summary'].map(k=>c[k]))}.every(s=>text.includes(s))`),
      `fr: agenda, room and gear panels use the stand-in's language at ${w}`);
    await shot(p, `fr-rehearsal-${w}`);
    await p.go('/ik/muzikantkaart');
    check(await p.until(`return document.querySelector('#mkOn')?.closest('label')?.textContent.includes(${JSON.stringify(c['firstcard.show'])}) &&
      document.querySelector('#ivListH')?.textContent.includes(${JSON.stringify(c['firstsub.list'])}) &&
      document.querySelector('#ivRegion option[value=""]')?.textContent.trim()==='Choisis ta région…'`), `fr: musician card and stand-in list at ${w}`);
    if (w === 1440) {
      await p.ev(`const f=document.querySelector('#mkForm');f.instruments.value='bas';f.dispatchEvent(new Event('input',{bubbles:true}))`);
      check(await p.until(`return document.querySelector('#mkPreview .mkchips span')?.textContent===${JSON.stringify(c['instrument.bass'])}
        && !!document.querySelector('#mkLevels [data-lvinst=bas]')`),'fr: translate the bass label without changing the saved role key');
      await p.click('#srchBtn');
      await p.ev(typeQ('Studio Repetitie'));
      check(await p.until(`return [...document.querySelectorAll('#srch .sropt')].some(a=>a.querySelector('b')?.textContent===
        ${JSON.stringify(c['agenda.rehearsal']+' · '+place)} && a.innerText.includes(${JSON.stringify(c['agenda.evening'])}))`),
        'fr: appointment title in search preserves the venue and localises the day part');
    }
  }
}

// Pin a real, visible control on each phone destination. Wait for the
// application to render the control, not just its loading placeholder.
// Use the catalogue key of the action, never an English fallback.
function phoneControl(name) {
  return ({
    'invalid-code': ['#loginMsg', 'login.invalid'],
    toast: ['#toast', 'account.activated'],
    songs: ['#sFind', 'songs.findPh', 'placeholder'],
    sheet: ['#sDn', 'songs.downLabel', 'aria-label'],
    calendar: ['#agTitle', 'agenda.nextTitle'],
    month: ['button[data-a=day]', 'firstday.tip', 'data-tip'],
    past: ['#agTitle', 'agenda.past'],
    recordings: ['#rNew', 'firstchannel.add', 'aria-label'],
    upload: ['button[data-a=cancel]', 'common.cancel'],
    'my-recordings': ['#ownAdd', 'firstchannel.add'],
    talk: ['button[data-group=Ongelezen]', 'talk.unread'],
    scene: ['#scTabs [data-tab=pleinen]', 'talk.pleinen'],
    band: ['#bSecs [data-tab=leden] b', 'bandtab.leden'],
    'band-settings': ['#bJump a[href$="#plan"] .jt', 'bandset.plan'],
    'my-calendar': ['h2', 'agenda.mine'],
    settings: ['#ikFilter', 'set.filter', 'placeholder'],
    today: ['#jdRibbon', 'firstday.days', 'aria-label'],
    admin: ['#admH', 'firstday.admin'],
  })[name];
}

// Only rendered copy from the named pane. Keep text and accessible names
// separate from field values, member content, and hidden desktop controls.
// The phone can scroll: include below-fold labels as well as the first frame.
async function measure(page, lang, name, selector) {
  const root = `document.querySelector(${JSON.stringify(selector)})`;
  const [control, key, attr] = phoneControl(name) ?? [];
  const c = cat(lang), nl = cat('nl');
  const target = control ? `pane?.matches(${JSON.stringify(control)}) ? pane : pane?.querySelector(${JSON.stringify(control)})` : 'pane';
  const ready = await page.until(`const pane=${root}, target=${target};
    return document.documentElement.lang === '${lang}' && innerWidth === 390 &&
      target?.offsetWidth > 0 && target.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
      pane.innerText.trim().length > 0`, 15000); // Beheer loads its overview first: slow under a full run
  check(ready, `${lang}: ${name} has a rendered pane at 390`, { selector, control, path: await page.ev(`return location.pathname`), state: await page.ev(`const pane=${root}, target=${target};return {lang:document.documentElement.lang, iw:innerWidth, w:target?.offsetWidth, vis:target?.checkVisibility({visibilityProperty:true,opacityProperty:true}), op:target&&getComputedStyle(target).opacity, vi:target&&getComputedStyle(target).visibility, n:document.querySelectorAll(${JSON.stringify(control||selector)}).length, top:[...document.querySelector('body>.top').children].filter(e=>e.offsetWidth).map(e=>(e.id||e.className)+':'+e.offsetWidth+':'+(e.innerText||'').trim().slice(0,20)), wide:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>392&&e.offsetWidth).slice(-6).map(e=>(e.id||e.className||e.localName)+':'+Math.round(e.getBoundingClientRect().right)+':'+(e.textContent||'').trim().slice(0,40))}`), shown: await page.ev(`return (document.querySelector('.view.active')?.innerText||'').slice(0,120)`) });
  if (!ready) {
    await shot(page, `${lang}-${name}-missing-390`);
    return;
  }
  if (name === 'admin') check(await page.ev(`const b=document.getElementById('bandBtn'),s=document.getElementById('samenGroup');return !s?.offsetWidth||b.offsetWidth>=56`), `${lang}: the band switch keeps its letters beside Samen at 390 (M54)`, await page.ev(`return [document.getElementById('bandBtn')?.offsetWidth,document.getElementById('samenGroup')?.offsetWidth]`));
  await shot(page, `${lang}-${name}-390`);
  const { fields, label } = await page.ev(`const pane=${root}, fields=[];
    const target=${control ? target : 'null'};
    const label=${attr ? `target?.getAttribute(${JSON.stringify(attr)})` : 'target?.textContent?.trim()'};
    for (const el of [pane,...pane.querySelectorAll('*')]) {
      if (!el.checkVisibility({visibilityProperty:true,opacityProperty:true}) ||
          el.closest('[translate=no],option,script,style,[contenteditable=true],.lnoteline,.words')) continue;
      // Band-authored sheet headings and the actual channel names stay
      // identical in every locale. Match only these exact fixture fields.
      const content = el.matches('.ak-sh') && el.textContent.trim()==='Couplet' ||
        el.matches('#talkIndex .tkixt > b') && ['Aanhang', 'Algemeen'].includes(el.textContent.trim());
      const add=(kind,s)=>{
        const value=s?.trim().replace(/\\s+/g,' ');
        if(value && /\\p{L}/u.test(value)) fields.push({control:el.id||el.localName,kind,value,fixture:content && kind==='text' || undefined});
      };
      for (const attr of ['aria-label','placeholder','data-tip','title','alt']) add(attr,el.getAttribute(attr));
      if (el.matches('select')) for (const option of el.selectedOptions) add('choice',option.textContent);
      if (!el.matches('textarea')) for (const node of el.childNodes) if (node.nodeType===Node.TEXT_NODE) add('text',node.textContent);
    }
    return { fields, label }`);
  if (control) {
    const expected = c[key];
    check(!!expected && expected !== nl[key] && (name === 'month' ? label?.startsWith(expected + ' ') : label === expected),
      `${lang}: ${name} uses the translated ${key} control at 390`, { control, attr, expected, label });
  }
  // German "als" and "Üben" occur naturally in these translated labels.
  // Check exact substitutions rather than ignoring words across the app.
  const translated = { ...c };
  if (name === 'landing') translated.tab = c['landing.howTo'].replace('{name}', c['landing.hTab']);
  if (name === 'learning') translated.drill = c['songs.train'] + ': Maanlied';
  // The phone bar's third slot, when left to Automatisch, names what it picked: "Automatisch (Üben)".
  if (name === 'settings') translated.bar3 = `${c['set.auto']} (${c['rail.oefenen']})`;
  // Overal shows Grepen en akkoorden at 390 (S97 §4): the instrument row says where it comes from, "· {nothing yet}".
  if (name === 'settings') translated.instFrom = '· ' + c['set.instDefault'];
  const composed = {};
  if (name === 'my-recordings') composed.retention = c['copy.keepAudio'] + ' ' + c['uiIk.opJe'];
  if (name === 'settings') {
    // Overal shows the notification grid at 390 (P0-30, S97 §4): its default line and foot are composed.
    composed.ntDefault = `${c['uiIk.apparaatAllesBehalve']} ${c['set.ntReminders']} ${c['uiBeheer.en']} ${c['set.ntFollow']}.`;
    composed.ntFoot = `${c['uiIk.deBelInAkkoordToont']} ${c['uiIk.ditApparaatStaatUitJe']}`;
  }
  if (name === 'today') {
    // Begin hier's heading names the role: "Begin hier · lid" (F16).
    for (const r of ['roleFounder', 'roleLid', 'roleInvaller', 'roleAanhang']) translated['begin_' + r] = c['begin.title'].replace('{role}', c['begin.' + r]);
    // Each hideable tile's ⋯ names its tile: "Mehr zu Als Nächstes" (F24).
    for (const k of ['firstday.live', 'firstday.learn', 'firstday.next', 'firstday.gigs', 'firstday.whoWrote', 'rail.oefenen', 'firstday.listen', 'firstday.bye', 'coach.title', 'firstday.missed', 'firstday.music', 'firstday.musician', 'firstday.forYou', 'firstday.quick', 'firstday.jubilee'])
      translated['tmenu_' + k] = c['firstday.tileMenu'].replace('{name}', c[k]);
  }
  if (name === 'band') {
    // Muziek maken sits on Band → Overzicht (P0-24). The test band has exactly one song, still in Arranging. The zero
    // learning count uses the singular form in French.
    const practice = c['rail.oefenen'], learning = c['songs.stOefenen'];
    const count = c[lang === 'fr' ? 'firstday.song_one' : 'firstday.song_other'].replace('{n}', '0');
    composed.progress = c['journeyToday.first'].replace('{band}', 'Talen').replace('{start}', c['tour.begin']);
    composed.listen = c['journeyToday.listen'].replace('{practice}', practice);
    composed.practice = c['journeyToday.practice'].replace('{along}', c['songs.playAlong']);
    composed.hint = learning + ': ' + practice;
    composed.target = [learning, count, practice].join(', ');
  }
  for (const [part, expected] of Object.entries(composed)) {
    check(fields.some(f => f.value === expected), `${lang}: ${name} renders the translated ${part} at 390`, expected);
    translated[part] = expected;
  }
  const raw = remainder(fields.map(f => f.value), nl, c);
  const strings = fields.filter(f => !f.fixture).map(f => f.value);
  const left = remainder(strings, nl, translated);
  const found = fields.filter(f => !f.fixture && left.includes(f.value));
  check(strings.length > 0 && left.length === 0,
    `${lang}: ${name} at 390, ${left.length} candidate Dutch snippets in ${strings.length} labels`,
    { selector, left, controls:found.slice(0,8) });
  evidence[lang][name] = { selector, control, label, count: left.length, left, raw, fields };
  if (SHOTS) writeFileSync(`${SHOTS}/i18n-remainders.json`, JSON.stringify(evidence, null, 2));
}

// Read the actual phone rows and desktop tabs, including the last tab at
// intermediate widths where it can be half hidden outside the page.
async function localizedSections(p,lang,section) {
  const c=cat(lang), band=section==='band', root=band?'b':'ik', view=band?'#vBand':'#vIk';
  for(const [w,h] of [[390,844],[800,900],[1440,900]]) {
    const phone=w===390, bar='#'+root+(phone?'Secs':'Tabs'), last=bar+' a[data-tab=instellingen]';
    const name=c[band&&phone?'bandtab.instellingen':'menu.settings'];
    await p.size(w,h);
    await p.go('/'+section);
    const ready=await p.until(`const el=document.querySelector('${last}');
      return el?.offsetWidth>0 && (el.querySelector('b')||el).textContent.trim()===${JSON.stringify(name)}`);
    check(ready,`${lang} ${w}: ${section} ends with ${name}`);
    const shape=await p.ev(`await document.fonts.ready;
      const n=document.querySelector('${bar}'), links=[...n.querySelectorAll('a[data-tab]')].filter(a=>a.offsetWidth);
      const b=n.getBoundingClientRect();
      const clipped=links.filter(a=>{const r=a.getBoundingClientRect(), l=a.querySelector('b')||a;
        return r.left<Math.max(b.left,0)-1 || r.right>Math.min(innerWidth,b.right)+1 || l.scrollWidth>l.clientWidth+1 || r.bottom>b.bottom+1;
      }).map(a=>a.dataset.tab);
      return {clipped,width:n.clientWidth,natural:n.scrollWidth,last:links.at(-1)?.dataset.tab,mask:getComputedStyle(n).maskImage}`);
    check(shape?.last==='instellingen' && !shape.clipped.length && shape.natural<=shape.width+1 && shape.mask==='none',
      `${lang} ${w}: every ${section} label is visible without horizontal scrolling or fading`,shape);
    if(band) check(await p.ev(`const a=document.querySelector('${bar} a[data-tab=pot]');return (a?.querySelector('b')||a)?.textContent.trim()===${JSON.stringify(c['bandtab.pot'])}`),`${lang} ${w}: the fund uses the glossary name`);
    check(await p.until(`const a=document.querySelector('${last}');a.scrollIntoView({block:'center',behavior:'instant'});
      const r=a.getBoundingClientRect();return a.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`),`${lang} ${w}: last ${section} tab is reachable`);
    await p.click(last);
    check(await p.until(`const page=document.querySelector('${view}.active'), pane=page?.querySelector('${band?'#bSet':'#ikSet'}');
      return pane?.offsetWidth>0 && page.scrollWidth<=page.clientWidth+1 && pane.scrollWidth<=pane.clientWidth+1`),
      `${lang} ${w}: last ${section} tab opens its settings without clipping`);
    // On the phone a missing recovery method can lead straight into
    // account settings. Also check the full list reached via Settings.
    if(phone && !band) await p.go('/ik/instellingen');
    // Ik's Instellingen has four tabs by scope (P0-30, S97 §4): every tab label must fit, the last one included.
    const expected=band ? ['rail.band','bandset.access','bandset.plan','bandset.data','set.gIngrijpend'] :
      ['set.tabEverywhere','set.tabPerBand','set.device','menu.account'];
    const titles=band?'#b'+(phone?'Jump a .jt':'Groups .sgroup>.sgh>span'):'#ikSetTabs a';
    check(await p.until(`const labels=[...document.querySelectorAll('${titles}')].filter(a=>a.offsetWidth);
      const names=labels.map(a=>a.textContent.trim()), expected=${JSON.stringify(expected.map(k=>c[k]))};
      return names.at(-1)===expected.at(-1) && expected.every(label=>names.includes(label)) &&
        labels.every(a=>{const r=a.getBoundingClientRect(), b=a.parentElement.getBoundingClientRect();
          return r.left>=Math.max(0,b.left)-1 && r.right<=Math.min(b.right,innerWidth)+1 &&
            r.bottom<=b.bottom+1 && a.scrollWidth<=a.clientWidth+1;
        })`), `${lang} ${w}: ${section} settings headings fit through the final group`);
    if (phone && band) await measure(p, lang, 'band-settings', '#bSet');
    else await shot(p,`${lang}-${section}-settings-${w}`);
  }
}

// Switch from a musician card to a real rehearsal with the account's
// language selected. A synthetic camera keeps the check entirely local.
async function localizedBroadcast(p,lang,id,day){
  const c=cat(lang),locale=lang==='en'?'en-GB':'de-DE';
  await p.send('Page.bringToFront');
  await p.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fakeMedia.toString()+')()'});
  check((await call(p,'PUT','/api/me/muzikantkaart',{on:true,name:'Mika '+lang,instruments:['bas'],region:'utrecht'})).status===200,lang+' musician card for going live');
  await p.size(390,844);
  await p.go('/ik');
  if(!await p.until(`return !!document.querySelector('#ovLive button:enabled')?.offsetWidth`)){
    check(false,lang+' live start from Ik');
    return;
  }
  await p.click('#ovLive button');
  const target='.bc [name=target]';
  const label=await p.until(`return document.querySelector('${target} option[value="${id}"]')?.textContent`);
  check(label&&label.includes(c['agenda.rehearsal'])&&label.includes(c['agenda.evening']),lang+' event type and part of the day in the live menu',label);
  if(!label)return;
  await p.ev(`const s=document.querySelector('${target}');s.value='${id}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  const heading=await p.until(`const d=document.querySelector('.bc[open]');return d?.querySelector('[name=target]')?.value==='${id}'&&d.querySelector('[data-start]:enabled')&&d.querySelector('h2')?.textContent`);
  const date=new Date(day+'T12:00').toLocaleDateString(locale,{weekday:'short',day:'numeric',month:'short'});
  check(heading&&heading.includes(c['live.go'])&&heading.includes(date)&&!(/\d{4}-\d{2}-\d{2}/.test(await p.text('.bc[open]'))),lang+' live title shows a locale date without raw ISO',heading);
  await shot(p,lang+'-live');
  await p.go('/ik');
}
