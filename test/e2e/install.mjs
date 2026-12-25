// Device hints and install events are simulated. No OS prompt in headless Chrome.
import { page, check, finish } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);
const card = 'return !!document.querySelector("#sInstallGo")?.offsetHeight';
const action = '[data-ik=install]';
const dialog = 'dialog[open]:has(#installTitle)';
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const shot = async (a, name) => { if (!SHOTS) return; await a.shot(`${SHOTS}/install-${name}.png`); if (!/^m47/.test(name)) return; await a.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await new Promise(r => setTimeout(r, 300)); await a.shot(`${SHOTS}/install-${name}-dark.png`); await a.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }) };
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
  // A2 M47 (FT-11): Vandaag offers install once, after the member's first own answer; on an iPhone
  // without a second way in, the steps ask for a passkey first.
  const offer = 'return !!document.querySelector("#vToday.active #tInstallGo")?.offsetHeight';
  await a.go('/vandaag');
  await a.until(`return document.getElementById('vToday').classList.contains('active')&&document.body.dataset.ready==='1'`);
  check(!await a.ev(offer), 'Vandaag: no install offer before the first answer');
  await a.ev(`dispatchEvent(new Event('akkoord-answered'))`);
  await a.go('/vandaag');
  check(await a.until(offer), 'Vandaag: after the first answer, Akkoord installeren is offered');
  await shot(a, 'm47-vandaag-390');
  await a.click('#tInstallGo');
  check(await a.until(`return document.querySelector('${dialog} #installKey')?.textContent.includes('passkey')`), 'iPhone without a second way in: the steps ask for a passkey first');
  await shot(a, 'm47-keyfirst-390');
  await a.click(dialog + ' .dlga button');
  await a.go('/liedjes');
  check(await a.ev(card), 'iPhone offers installation above songs');
  await shot(a, 'phone');
  await a.click('#sInstallGo');
  await a.until(`return !!document.querySelector('${dialog}')`); // the steps wait for the account check on an iPhone (A2 M47)
  await shot(a, 'steps');
  check((await a.text(dialog)).includes('Zet op beginscherm') && (await a.text(dialog)).includes('Wat er komt offline'), 'Safari steps explain offline status');
  check(await a.ev('const d=document.querySelector("dialog[open]"); return d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().right<=innerWidth+1'), 'instructions fit phone width');
  await a.click(dialog + ' .dlga button');
  await a.click('#sInstallHide');
  await a.go('/liedjes');
  check(!await a.ev(card), 'dismissal survives reload');
  await a.go('/vandaag');
  await a.until(`return document.getElementById('vToday').classList.contains('active')&&document.body.dataset.ready==='1'`);
  check(!await a.ev(offer), 'offered once: dismissed in Liedjes, gone from Vandaag too');
  await a.go('/ik/instellingen');
  check(await a.ev(`return document.querySelector('[data-ios-offline]')?.textContent.includes('zeven dagen')`), 'Safari storage advice');
  await a.click('[data-ios-offline] [data-ik=install]');
  await a.until(`return !!document.querySelector('${dialog}')`);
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
  // iOS/iPadOS 26+ Home Screen app (U94): WebKit hit-tests the top centre 4px
  // down and walks up to the first fixed or sticky box; one that is at least
  // 90% wide (minus 8px) and opaque fills the status bar with its colour and
  // hides the scroll-edge blur. Without one, the blur covers the header.
  const topEdge = `const el = document.elementFromPoint(innerWidth / 2, 4);
    let n = el; while (n && n !== document.documentElement && !/^(fixed|sticky)$/.test(getComputedStyle(n).position)) n = n.parentElement;
    if (!n || n === document.documentElement) return 'none';
    const r = n.getBoundingClientRect(), cs = getComputedStyle(n);
    return [n.matches('body>.top'), r.top === 0, r.width >= innerWidth * 0.9 - 8, cs.backgroundColor, cs.backdropFilter || 'none'].join('|')`;
  for (const [w, h] of [[390, 844], [820, 1180]]) {
    await a.size(w, h);
    await a.go('/liedjes');
    const edge = await a.ev(topEdge);
    check(edge === 'true|true|true|rgb(42, 29, 22)|none', `top edge at ${w}: the sticky header is the solid edge iOS colours the status bar with`, edge);
  }
  // A covered status bar: the header grows under it and keeps its content below.
  const inset = await a.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47 } }).then(() => true, () => false);
  if (inset) {
    await a.go('/liedjes');
    check(await a.ev(`const t = document.querySelector('body>.top'); const c = [...t.children].filter(e => e.offsetHeight);
      return t.getBoundingClientRect().top === 0 && c.length && c.every(e => e.getBoundingClientRect().top >= 47)`), 'header reaches under the status bar with its content below it');
    await a.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  }
  finish();
} catch (e) { finish(e) }
