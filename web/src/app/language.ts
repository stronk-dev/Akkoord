// The interface language on this page (i18n.ts holds the catalogue runtime):
// chosen before the first render, changed under Ik → Instellingen → Taal (and
// on the landing page), with "Vertaling verbeteren" for the machine
// translations (a suggestion to the server's admin, like Probleem melden).
import { formDialog, $, api, app, esc, settings, setSetting, toast } from './core.ts';
import { icon } from './icons.ts';
import { t, lang, negotiate, cookieLang, loadLanguage, speech, LANGS, LANG_NAME, MACHINE, type Dict, type Lang, type Speech } from './i18n.ts';
import { redactedRoute } from './datarights.ts';
import { row } from './settingsui.ts';

const browser = () => typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language ?? ''];
const pageChoice = () => typeof document === 'undefined' ? '' : cookieLang(document.cookie);
/** The language the settings, the public pages' switch and the browser ask for. */
export const wanted = (): Lang => negotiate(settings.lang || pageChoice(), browser());

/** Keep a choice for the public pages too (they are served without the app): '' or the pseudo-locale forgets it. */
function rememberForPages(v: string) {
  if (typeof document === 'undefined') return;
  const secure = location.protocol === 'https:' ? '; secure' : '';
  document.cookie = (LANGS as readonly string[]).includes(v) ? `ak_lang=${v}; path=/; max-age=34560000; samesite=lax${secure}` : `ak_lang=; path=/; max-age=0; samesite=lax${secure}`;
}

/** The content-hashed catalogue of each language (app.html). */
function assetUrls(): Record<string, string> {
  try { return JSON.parse(document.getElementById('i18nAssets')?.textContent || '{}') } catch { return {} /* no map: Dutch */ }
}
async function getDict(url: string): Promise<Dict | null> {
  try { const r = await fetch(url); return r.ok ? await r.json() as Dict : null } catch { return null }
}

/** Before the first render: load the catalogue for the wanted language. */
export function startLanguage(): Promise<Lang> {
  return loadLanguage(wanted(), assetUrls(), getDict);
}

const spoken = new Map<string, Promise<Speech | null>>();
/**
 * A bandmate's language for what is printed for them (E33): the cover and
 * labels in their catalogue. null when it is mine already, or when their
 * catalogue cannot load (offline, never cached): then the print speaks mine.
 */
export function speechOf(l: string): Promise<Speech | null> {
  if (!(LANGS as readonly string[]).includes(l) || l === lang()) return Promise.resolve(null);
  if (l === 'nl') return Promise.resolve(speech('nl', null));
  let p = spoken.get(l);
  if (!p) {
    const urls = assetUrls();
    p = Promise.all([urls[l] ? getDict(urls[l]) : null, l !== 'en' && urls.en ? getDict(urls.en) : null])
      .then(([cat, en]) => cat ? speech(l as Lang, cat, en) : null);
    // A failure is tried again next time.
    void p.then(sp => { if (!sp) spoken.delete(l) });
    spoken.set(l, p);
  }
  return p;
}

/** Switch language: stored in the account (or on this device signed out), then the page opens again in it. */
export function chooseLanguage(v: string) {
  rememberForPages(v);
  // Signed out, a language is a choice of this browser (the cookie the public pages share); the pseudo-locale stays a setting.
  const browserOnly = !app.me && (LANGS as readonly string[]).includes(v);
  const stored = browserOnly ? '' : v;
  if (stored !== settings.lang) setSetting('lang', stored);
  if (wanted() === lang()) return;
  toast(t('lang.reloading'), 2000);
  // Let the settings sync start (prefs.ts debounces); a pending change also survives the reload.
  setTimeout(() => location.reload(), 900);
}

/** Ik → Instellingen → Dit apparaat → Weergave → Taal (settingsui.ts). */
export function languageHtml(): string {
  const auto = negotiate('', browser());
  const opts: [string, string][] = [['', t('lang.auto', { name: LANG_NAME[auto] })], ...LANGS.map(l => [l, LANG_NAME[l]] as [string, string])];
  if (settings.lang === 'xx') opts.push(['xx', LANG_NAME.xx]);
  const now = opts.find(([v]) => v === settings.lang)?.[1] ?? opts[0][1];
  return row({ id: 'lang', label: esc(t('lang.h')), labelId: 'langH', value: esc(now), attrs: 'id="langField" data-field="lang"', words: 'taal language sprache langue vertaling',
    editor: `<div class="seg" role="group" aria-labelledby="langH">${opts.map(([v, l]) =>
        `<button class="${settings.lang === v ? 'on' : ''}" data-lang="${v}" aria-pressed="${settings.lang === v}"${v ? ` lang="${v === 'xx' ? 'en' : v}"` : ''}>${esc(l)}</button>`).join('')}</div>
      <span class="small">${esc(t('lang.hint'))}</span>
      ${MACHINE.has(lang()) ? `<p class="small" id="langMachine">${icon('info')} ${esc(t('lang.machine'))}</p>
      <div class="row"><button data-lang-improve id="langImprove">${icon('pencil')} ${esc(t('lang.improve'))}</button></div>` : ''}`,
  });
}

/** A compact picker (the landing page footer). */
export function languageSelect(id: string): string {
  return `<label class="langSel" for="${id}">${icon('globe')}<select id="${id}" aria-label="${esc(t('landing.language'))}">${LANGS.map(l =>
    `<option value="${l}"${l === lang() ? ' selected' : ''} lang="${l}">${esc(LANG_NAME[l])}</option>`).join('')}</select></label>`;
}

/** Wire clicks of languageHtml() inside root. */
export function wireLanguage(root: HTMLElement) {
  root.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-lang],[data-lang-improve]');
    if (!b) return;
    if (b.hasAttribute('data-lang-improve')) { improveTranslation(); return }
    chooseLanguage(b.dataset.lang ?? '');
  });
}

/** "Vertaling verbeteren": where, what it says, what it should say. Goes to the admin as a problem report. */
export function improveTranslation() {
  if (!app.me) { toast(t('lang.signInFirst')); return }
  const { dialog: d, show: showForm } = formDialog('ask');
  d.className = 'dlg'; d.id = 'langDlg'; d.setAttribute('aria-labelledby', 'langDlgH');
  d.innerHTML = `<form method="dialog"><h2 id="langDlgH">${icon('pencil')}<span>${esc(t('lang.improveH'))} · ${esc(LANG_NAME[lang()])}</span></h2>
    <p class="small">${esc(t('lang.improveNote'))}</p>
    <label class="dlgf"><span>${esc(t('lang.improveWhere'))}</span><input id="langWhere" maxlength="200" placeholder="${esc(t('lang.improveWherePh'))}"></label>
    <label class="dlgf"><span>${esc(t('lang.improveNow'))}</span><textarea id="langNow" rows="2" maxlength="600"></textarea></label>
    <label class="dlgf"><span>${esc(t('lang.improveBetter'))}</span><textarea id="langBetter" rows="2" maxlength="600" required></textarea></label>
    <div class="dlga"><button type="button" value="">${esc(t('common.cancel'))}</button><button class="pri" id="langSend">${esc(t('lang.send'))}</button></div></form>`;
  document.body.append(d);
  const end = () => { if (d.open) d.close(); d.remove() };
  d.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  d.onclose = () => d.remove();
  d.querySelector('form')!.onsubmit = async e => {
    e.preventDefault();
    const v = (id: string) => $<HTMLInputElement>(id).value.trim();
    if (!v('langBetter')) return;
    const note = `[Vertaling ${lang()}] ${v('langWhere')}\nNu: ${v('langNow')}\nBeter: ${v('langBetter')}`;
    const r = await api('POST', '/api/problems', { note, route: redactedRoute(), screen: '', errors: [] });
    if (!r.ok) { toast(t('lang.sendFailed'), 6000, 'shake'); return }
    end();
    toast(t('lang.sent'), 5000, 'nod');
  };
  showForm();
  $('langWhere').focus();
}
