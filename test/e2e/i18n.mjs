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
// usage: node test/e2e/i18n.mjs <baseURL> <setupInvite> <direct> <direct> <direct>   (see runner.mjs)
import { readFileSync, mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, ...DIRECT] = process.argv.slice(2);
const page = opts => newPage(BASE, opts);
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const shot = async (p, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await sleep(200); await p.shot(`${SHOTS}/i18n-${name}.png`) } };
const root = new URL('../../', import.meta.url);
const cat = l => JSON.parse(readFileSync(new URL(`web/i18n/${l}.json`, root), 'utf8'));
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
  const bad=[...box.querySelectorAll('button,label,summary,h2,h3')].filter(e=>e.offsetWidth&&e.scrollWidth>e.clientWidth+1).map(e=>e.textContent.trim().slice(0,30));
  return bad.length?bad:true`);

try {
  // ---------- the first member: a Dutch browser, Dutch as before ----------
  let A = await page();
  check((await A.ev('return navigator.languages.join()')).startsWith('nl'), 'test browser asks for Dutch (--accept-lang)', await A.ev('return navigator.languages'));
  await A.join(INV, 'Anna');
  check(await A.ev(`return document.documentElement.lang`) === 'nl', 'Dutch browser: <html lang="nl">');
  const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Maanlied\n\n[Couplet]\nC   G\nla la' })).j;
  const revs = async () => (await call(A, 'GET', `/api/songs/${song.id}/revisions`)).j?.length;
  const before = { revs: await revs(), body: (await call(A, 'GET', `/api/songs/${song.id}`)).j?.body };
  check(before.revs >= 1 && before.body?.includes('la la'), 'a song with one revision', before);
  await A.go('/ik/instellingen');
  check(await A.until(`return document.getElementById('langH')?.textContent==='Taal'&&document.querySelector('[data-lang=""].on')?.textContent.includes('Nederlands')`), 'Dutch member: Instellingen → Taal, automatic (Nederlands)');
  check(!(await A.ev(`return !!document.getElementById('langMachine')`)), 'Dutch: no machine-translation note');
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
    check(await P.ev(`return document.title===${JSON.stringify(c['landing.docTitle'])}&&document.getElementById('lndLang')?.value===${JSON.stringify(lang)}&&document.getElementById('vLanding').textContent.includes(${JSON.stringify(c['landing.promiseAds'])})`), `${lang}: title, promises and the language picker`);
    check(await P.ev(`return document.querySelector('.lndSheet')?.getAttribute('translate')==='no'&&document.querySelector('.lndSheet .c').textContent.includes('Em')`), `${lang}: chord names stay as written (translate=no)`);
    await P.click('#lndInvite');
    check(await P.until(`return document.getElementById('loginH')?.textContent.includes(${JSON.stringify(c['login.title'])})&&document.getElementById('loginCode').placeholder===${JSON.stringify(c['login.code'])}&&document.querySelector('[data-l=restore]').textContent.includes(${JSON.stringify(c['login.restore'])})`), `${lang}: the Inloggen dialog`);
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await P.size(w, h);
      check(await fits(P, '#loginCard') === true, `${lang}: login dialog fits at ${w}`, await fits(P, '#loginCard'));
      await shot(P, `${lang}-login-${w}`);
    }
    // Wrong code: the message is in the language too.
    await P.type('#loginCode', 'nonsense');
    await P.ev(`document.getElementById('loginForm').requestSubmit()`);
    check(await P.until(`return document.getElementById('loginMsg')?.textContent===${JSON.stringify(c['login.invalid'])}`), `${lang}: a wrong code explained`);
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
      for (const [w, h] of [[390, 844], [1440, 900]]) { await P.size(w, h); check(await fits(P, '#langField') === true, `de: Taal fits at ${w}`, await fits(P, '#langField')); await shot(P, `de-settings-${w}`) }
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
    check(phrase && phrase.every(w => words(lang).has(w)), `${lang}: recovery words from the ${lang} list`, phrase);
    check(await P.ev(`return document.getElementById('activate').textContent===${JSON.stringify(c['account.activate'])}`), `${lang}: activate button`);
    await P.click('#activate');
    check(await toastHas(P, c['account.activated']), `${lang}: recovery words active`);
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

  // ---------- an explicit choice follows the account ----------
  {
    const B = members.en;
    await B.go('/ik/instellingen');
    await B.until(`return !!document.querySelector('[data-lang="de"]')`);
    await B.click('[data-lang="de"]');
    check(await B.until(`return document.documentElement.lang==='de'&&document.getElementById('langH')?.textContent==='Sprache'&&document.querySelector('[data-lang="de"]')?.classList.contains('on')`, 12000), 'choosing Deutsch reloads in German');
    check(await B.until(`const s=await (await fetch('/api/me/settings')).json();return s.settings?.lang==='de'`, 9000), 'the choice is saved in the account');
    await B.click('[data-lang=""]');
    check(await B.until(`return document.documentElement.lang==='en'&&document.getElementById('langH')?.textContent==='Language'`, 12000), 'back to automatic: English from the browser');
  }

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
      await X.go('/');
    }
  }
  finish();
} catch (e) { finish(e) }
