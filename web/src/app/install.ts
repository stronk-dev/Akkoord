import { t as uiText } from './i18n.ts';
// Home Screen installation belongs to this browser. Downloading band data
// and enabling notifications remain separate choices in the installed app.
import { t } from './i18n.ts';
import { formDialog, $, api, app, full, load, on, store } from './core.ts';
import { icon } from './icons.ts';
import { appleMobile } from './appledevice.ts';
import { makePasskey, type Acc } from './security.ts';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const HIDDEN = 'akkoord.install.hidden';
const apple = appleMobile(navigator.userAgent, navigator.maxTouchPoints); // also an iPad in desktop mode
const mobile = apple || /Android/.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)');
let installed = false;
let deferred: InstallPrompt | null = null;
const eligible = () => mobile && window.isSecureContext && !installed && !standalone.matches &&
  !(navigator as Navigator & { standalone?: boolean }).standalone;

export function installHtml() {
  return eligible() ? `<button data-ik="install">${icon('download')} ${uiText('uiIk.akkoordInstalleren')}</button>` : '';
}

export function safariAdvice() {
  return apple && eligible() ? `<p class="small" data-ios-offline>${uiText('uiIk.safariKanDeKopieenNa')} <button class="sm" data-ik="install">${uiText('uiIk.zetAkkoordOpJeBeginscherm')}</button></p>` : '';
}

function hideTip() {
  $('sInstall').hidden = true;
  store(HIDDEN, true);
  document.getElementById('tInstall')?.remove();
}

// A2 M47 (FT-11): install is offered once on Vandaag, to a phone member after their first
// own answer, where they look; Niet nu (or installing) hides it here and in Liedjes for good.
const ANSWERED = 'akkoord.install.answered';
addEventListener('akkoord-answered', () => store(ANSWERED, true));
/** The Vandaag card (today.ts), or ''. */
export function installOffer(): string {
  if (!eligible() || !app.me || load(HIDDEN, false) || !load(ANSWERED, false)) return '';
  return `<section id="tInstall" class="jcard"><button type="button" id="tInstallGo"><img src="/brand/icon-192.png" width="36" height="36" alt=""><span><b>${t('set.install')}</b><span class="small">${uiText('install.offer')}</span></span></button><button type="button" id="tInstallHide" aria-label="${uiText('common.notNow')}">${icon('x')}</button></section>`;
}
document.addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest('#tInstallGo,#tInstallHide');
  if (!b) return;
  if (b.id === 'tInstallHide') hideTip(); else void install();
});

// FT-11: on an iPhone, an app on the Home Screen may start without Safari's session (to be
// checked on a device, field partner E36/K95). Without a second way in, the sheet asks for the
// passkey first, so installing never locks a newcomer out.
function instructions(keyFirst = false) {
  const { dialog: d, show: showForm } = formDialog('ask');
  d.className = 'dlg';
  d.setAttribute('aria-labelledby', 'installTitle');
  d.innerHTML = `<form method="dialog">
    <h2 id="installTitle">${icon('device')}${t('set.install')}</h2>
    ${keyFirst ? `<div id="installKey" class="note"><p>${uiText('install.keyFirst')}</p><button type="button" class="pri" data-install-key>${icon('key')} ${uiText('invite.keyMake')}</button></div>` : ''}
    <ol class="install-steps">${apple ? `
      <li>${uiText('install.safariShare', { browser: `<b>${uiText('uiIk.safari')}</b>`, share: `<b>${uiText('uiIk.deel')}</b>`, more: `<b>${uiText('firstday.more')}</b>` })}</li>
      <li>${uiText('uiIk.kies')} <b>${uiText('uiIk.zetOpBeginscherm')}</b>${uiText('uiIk.scrolZoNodigOmlaag')}</li>
      <li>${uiText('uiIk.zetOptieAan')} <b>${uiText('uiIk.openAlsWebapp')}</b> ${uiText('uiIk.aanAlsJeDieOptie')} <b>${uiText('uiIk.voegToe')}</b>.</li>` : `
      <li>${uiText('install.chromeMenu', { browser: `<b>${uiText('uiIk.chrome')}</b>` })}</li>
      <li>${uiText('uiIk.kies')} <b>${uiText('uiIk.installerenEnSnelkoppelingMaken')}</b> of <b>${uiText('uiIk.toevoegenAanStartscherm')}</b>.</li>
      <li>${uiText('install.chromeInstall', { button: `<b>${uiText('uiIk.installeren')}</b>` })}</li>`}
    </ol>
    ${app.me && full() ? `<p class="small">${uiText('uiIk.openAkkoordViaHetNieuwe')} <b>${uiText('uiIk.ikInstellingenWatErKomt')}</b>.</p>` : ''}
    <div class="dlga"><button class="pri">${uiText('uiIk.begrepen')}</button></div>
  </form>`;
  d.onclose = () => d.remove();
  d.querySelector<HTMLButtonElement>('[data-install-key]')?.addEventListener('click', async e => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    const a = await makePasskey();
    b.disabled = false;
    if (a) d.querySelector('#installKey')!.innerHTML = `<p>${icon('check')} ${uiText('install.keyDone')}</p>`;
  });
  document.body.append(d);
  showForm();
}

async function keyFirst(): Promise<boolean> {
  if (!apple || !app.me) return false;
  const r = await api<Acc>('GET', '/api/account', undefined, true);
  return r.ok && !r.j.second_way?.ok;
}

async function install() {
  if (!eligible()) return;
  const prompt = deferred;
  if (!prompt) return instructions(await keyFirst());
  deferred = null; // A browser prompt can only be used once, from a user gesture.
  try {
    await prompt.prompt();
    if ((await prompt.userChoice).outcome === 'accepted') hideTip();
  } catch { if (eligible()) instructions() }
}

export function initInstall(settings: HTMLElement) {
  if (!mobile) return;
  const refresh = () => {
    $('sInstall').hidden = !eligible() || !app.me || !full() || load(HIDDEN, false);
    for (const item of settings.querySelectorAll<HTMLElement>('[data-ik=install],[data-ios-offline]')) item.hidden = !eligible();
  };
  on('me', refresh);
  standalone.addEventListener('change', refresh);
  window.addEventListener('beforeinstallprompt', e => {
    if (!eligible()) return;
    e.preventDefault();
    deferred = e as InstallPrompt;
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    hideTip();
    refresh();
  });
  $('sInstallGo').onclick = install;
  $('sInstallHide').onclick = hideTip;
  settings.addEventListener('click', e => {
    if ((e.target as HTMLElement).closest('[data-ik=install]')) install();
  });
}
