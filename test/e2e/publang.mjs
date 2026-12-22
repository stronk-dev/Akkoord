// A public page in the visitor's language (P0-45, DESIGN §14 "Public
// pages"): the same link opened by browsers that ask for English, German and
// French, its words from the catalogue, the footer switch naming each
// language in itself, a tap on it kept for the next visit, at 390 and 1440.
// usage: await checkPublicLanguage(newPage, BASE, url, { keys, name, shots })
//   newPage  cdp.mjs page (each language gets a fresh, signed-out context)
//   url      the link as a person outside the app receives it
//   keys     catalogue keys whose words the page must show (text before a placeholder)
//   never    Dutch phrases of this page that must be gone in en/de/fr
import { readFileSync } from 'node:fs';
import { sleep, check } from './cdp.mjs';

const cats = {};
export const cat = lang => cats[lang] ??= JSON.parse(readFileSync(new URL(`../../web/i18n/${lang}.json`, import.meta.url), 'utf8'));
const NAMES = { nl: 'Nederlands', en: 'English', de: 'Deutsch', fr: 'Français' };
// The words of a message before its first placeholder, unescaped as innerText shows them.
const words = s => s.split('{')[0].replace(/<[^>]*>/g, '').trim();

export async function checkPublicLanguage(newPage, BASE, url, { keys, never = [], name, shots }) {
  const target = url.startsWith('http') ? url : BASE + url;
  for (const [lang, header] of [['en', 'en-GB,en'], ['de', 'de-DE,de'], ['fr', 'fr-FR,fr']]) {
    const P = await newPage(BASE);
    const ua = await P.ev('return navigator.userAgent');
    await P.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: header });
    await P.size(390, 844);
    await P.send('Page.navigate', { url: target }); await sleep(800);
    const want = keys.map(k => words(cat(lang)[k])).filter(Boolean);
    const seen = await P.ev(`const t=document.body.innerText;return {lang:document.documentElement.lang,missing:${JSON.stringify(want)}.filter(w=>!t.includes(w)),dutch:${JSON.stringify(never)}.filter(w=>t.includes(w)),
      cur:document.querySelector('#pubLangs [aria-current]')?.textContent,links:[...document.querySelectorAll('#pubLangs a')].map(a=>a.textContent)}`);
    check(seen.lang === lang && !seen.missing.length && !seen.dutch.length, `${name}: a ${lang} browser reads the page in ${NAMES[lang]}`, seen);
    check(seen.cur === NAMES[lang] && Object.values(NAMES).filter(n => n !== NAMES[lang]).every(n => seen.links.includes(n)), `${name} (${lang}): the footer switch names each language in itself`, seen);
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await P.size(w, h); await sleep(150);
      const fit = await P.ev(`const r=[...document.querySelectorAll('#pubLangs a,#pubLangs b')].map(e=>e.getBoundingClientRect());return {fits:document.documentElement.scrollWidth<=innerWidth+1,tall:r.every(b=>b.height>=44),inside:r.every(b=>b.right<=innerWidth+1)}`);
      check(fit.fits && fit.tall && fit.inside, `${name} (${lang}): fits at ${w}, switch targets 44 px high`, fit);
      if (shots) await P.shot(`${shots}/${name}-${lang}-${w}.png`);
    }
    if (lang !== 'de') continue;
    // A German browser, a French reader: one tap, kept on the next visit.
    await P.size(390, 844);
    await P.ev(`[...document.querySelectorAll('#pubLangs a')].find(a=>a.lang==='fr').click()`); await sleep(900);
    const fr = await P.ev(`return {lang:document.documentElement.lang,cookie:document.cookie,cur:document.querySelector('#pubLangs [aria-current]')?.textContent}`);
    check(fr.lang === 'fr' && /(?:^|; )ak_lang=fr/.test(fr.cookie) && fr.cur === 'Français', `${name}: tapping Français switches the page and keeps the choice in this browser`, fr);
    await P.send('Page.navigate', { url: target }); await sleep(800);
    check(await P.ev(`return document.documentElement.lang`) === 'fr', `${name}: the plain link opens in French again (the German browser no longer decides)`);
  }
}
