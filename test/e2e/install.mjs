// Device hints and install events are simulated. No OS prompt in headless Chrome.
import { page, check, finish } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
const card = 'return !!document.querySelector("#sInstallGo")?.offsetHeight';
const action = '[data-ik=install]';
const dialog = 'dialog[open]:has(#installTitle)';
const shot = (a, name) => process.env.SHOTS && a.shot(`${process.env.SHOTS}/install-${name}.png`);
try {
  const a = await page(base);
  await a.join(invite, 'Mila');
  // The installed app starts at the start page (UX §4ad): start_url is /.
  const mf = await a.ev(`return (await (await fetch('/manifest.webmanifest')).json()).start_url`);
  check(mf === '/', 'manifest: the installed app starts at /', mf);
  await a.go('/');
  check(await a.until(`return location.pathname.endsWith('/vandaag')&&document.getElementById('vToday').classList.contains('active')`), 'opening the app opens Vandaag');
  await a.go('/liedjes');
  check(!await a.ev(card), 'desktop song list has no installation tip');
  await a.size(375, 740);
  await a.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile Safari/604.1' });
  await a.go('/liedjes');
  check(await a.ev(card), 'iPhone offers installation above songs');
  await shot(a, 'phone');
  await a.click('#sInstallGo');
  await shot(a, 'steps');
  check((await a.text(dialog)).includes('Zet op beginscherm') && (await a.text(dialog)).includes('Wat er komt offline'), 'Safari steps explain offline status');
  check(await a.ev('const d=document.querySelector("dialog[open]"); return d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().right<=innerWidth+1'), 'instructions fit phone width');
  await a.click(dialog + ' button');
  await a.click('#sInstallHide');
  await a.go('/liedjes');
  check(!await a.ev(card), 'dismissal survives reload');
  await a.go('/ik/instellingen');
  check(await a.ev(`return document.querySelector('[data-ios-offline]')?.textContent.includes('zeven dagen')`), 'Safari storage advice');
  await a.click('[data-ios-offline] [data-ik=install]');
  check((await a.text(dialog)).includes('Safari'), 'settings still offers installation');
  await a.ev("localStorage.removeItem('akkoord.install.hidden')");
  await a.size(1024, 820);
  await a.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await a.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605.1.15' });
  await a.go('/liedjes');
  check(await a.ev(card), 'iPad desktop mode with touch is recognised');
  await shot(a, 'tablet');
  await a.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130' });
  await a.go('/liedjes');
  await a.click('#sInstallGo');
  check((await a.text(dialog)).includes('Chrome'), 'Android fallback before browser offers installation');
  await a.click(dialog + ' button');
  check(await a.ev(`window.prompts = 0;
    const e = new Event('beforeinstallprompt', {cancelable: true});
    e.prompt = async () => { window.prompts++ };
    e.userChoice = Promise.resolve({ outcome: 'dismissed' });
    dispatchEvent(e); return e.defaultPrevented && window.prompts === 0`), 'browser prompt waits for user action');
  await a.click('#sInstallGo');
  check(await a.ev('return window.prompts === 1 && !document.querySelector("dialog[open]")'), 'tap triggers native prompt');
  await a.click('#sInstallGo');
  check(await a.ev('return window.prompts === 1 && !!document.querySelector("#installTitle")'), 'consumed prompt is never reused');
  await a.click(dialog + ' button');
  await a.ev("dispatchEvent(new Event('appinstalled'))");
  check(!await a.ev(card), 'installed event hides the card');
  await a.ev("localStorage.removeItem('akkoord.install.hidden')");
  // Headless Chromium ignores display-mode in Emulation.setEmulatedMedia.
  const { identifier } = await a.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const media = window.matchMedia.bind(window);
    window.matchMedia = q => media(q === '(display-mode: standalone)' ? 'all' : q);
  ` });
  await a.go('/liedjes');
  check(!await a.ev(card), 'standalone launches skip installation');
  await a.go('/ik/instellingen');
  check(await a.ev(`return !document.querySelector('[data-ik=install]') && !!document.querySelector('[data-ik=offline]')`), 'installed settings retain offline action only');
  await a.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await a.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    Object.defineProperty(navigator, 'standalone', { value: true });
  ` });
  await a.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile' });
  await a.go('/liedjes');
  check(!await a.ev(card), 'iOS standalone flag also suppresses the tip');
  finish();
} catch (e) { finish(e) }
