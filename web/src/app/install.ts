// Home Screen installation belongs to this browser. Downloading band data
// and enabling notifications remain separate choices in the installed app.
import { t } from './i18n.ts';
import { formDialog, $, app, full, load, on, store } from './core.ts';
import { icon } from './icons.ts';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const HIDDEN = 'akkoord.install.hidden';
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1); // iPad desktop mode
const mobile = apple || /Android/.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)');
let installed = false;
let deferred: InstallPrompt | null = null;
const eligible = () => mobile && window.isSecureContext && !installed && !standalone.matches &&
  !(navigator as Navigator & { standalone?: boolean }).standalone;

export function installHtml() {
  return eligible() ? `<button data-ik="install">${icon('download')} Akkoord installeren</button>` : '';
}

export function safariAdvice() {
  return apple && eligible() ? `<p class="small" data-ios-offline>Safari kan de kopieën na zeven dagen zonder gebruik wissen. <button class="sm" data-ik="install">Zet Akkoord op je beginscherm</button></p>` : '';
}

function hideTip() {
  $('sInstall').hidden = true;
  store(HIDDEN, true);
}

function instructions() {
  const { dialog: d, show: showForm } = formDialog('ask');
  d.className = 'dlg';
  d.setAttribute('aria-labelledby', 'installTitle');
  d.innerHTML = `<form method="dialog">
    <h2 id="installTitle">${icon('device')}${t('set.install')}</h2>
    <ol class="install-steps">${apple ? `
      <li>Open Akkoord in <b>Safari</b> en tik op <b>Deel</b> (soms onder <b>Meer</b>).</li>
      <li>Kies <b>Zet op beginscherm</b>. Scrol zo nodig omlaag.</li>
      <li>Zet <b>Open als webapp</b> aan als je die optie ziet en tik op <b>Voeg toe</b>.</li>` : `
      <li>Open Akkoord in <b>Chrome</b> en tik op <b>⋮</b> naast de adresbalk.</li>
      <li>Kies <b>Installeren en snelkoppeling maken</b> of <b>Toevoegen aan startscherm</b>.</li>
      <li>Tik op <b>Installeren</b> en volg de stappen.</li>`}
    </ol>
    ${app.me && full() ? '<p class="small">Open Akkoord via het nieuwe icoon met internet. Controleer daarna <b>Ik → Instellingen → Wat er komt offline</b>.</p>' : ''}
    <div class="dlga"><button class="pri">Begrepen</button></div>
  </form>`;
  d.onclose = () => d.remove();
  document.body.append(d);
  showForm();
}

async function install() {
  if (!eligible()) return;
  const prompt = deferred;
  if (!prompt) return instructions();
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
