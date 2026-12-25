import { t as uiText } from './i18n.ts';
// Signing in on a device (docs/BANDS.md §15). Signed out, the app shell
// renders the requested page as skeleton blocks (skeleton.ts) and one modal
// "Inloggen" dialog sits over it (docs/UX.md §3): a single Code field (a
// pairing code from another device (K7QM-3XPA), an invitation code, a
// reclaim code or a pasted link), passkeys and a password. The other way
// round, "Koppel dit apparaat" shows a code (and a QR) to type on a device
// that is signed in. Recovery words stay behind "Herstelcode gebruiken".
// The dialog cannot be dismissed: Esc only closes a sub-step. Pages that work
// signed out (OPEN) stay full pages without it. While a request to join waits,
// its strip stays usable above the dialog, which is then not modal.

import { pairPath } from './settingsui.ts';
import { $, esc, api, app, toast, mascot, here, band, type Me } from './core.ts';
import { icon } from './icons.ts';
import { crewInvite } from './crew.ts';
import { codePath } from './links.ts';
import { countdown, waitBars } from './aftellen.ts';
import { installStaffCss, motion } from './staff.ts';
import { qrSvg } from './qr.ts';
import { askDialog } from './bands.ts';
import { getAssertion, autofillHere } from './passkey.ts';
import { serverPasskeys, recoveryGuide, when, type Reclaim, type Recovery } from './security.ts';
import { requestLink } from './aanvraag.ts';
import { policyLinks } from './datarights.ts';
import { t, tn, fmtTime } from './i18n.ts';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTWXYZ'; // invite.PairAlphabet
/** The canonical pairing code in what someone typed (K7QM3XPA), or ''. Same rules as the server. */
export function pairCode(s: string): string {
  let t = s.trim();
  const slash = t.lastIndexOf('/'); if (slash >= 0) t = t.slice(slash + 1);
  t = t.toUpperCase().replace(/[\s\-–—]/g, '');
  return t.length === 8 && [...t].every(c => ALPHABET.includes(c)) ? t : '';
}
export const grouped = (c: string) => c.length === 8 ? c.slice(0, 4) + '-' + c.slice(4) : c;
/** A reclaim code from a band (12 symbols, K7QM-3XPA-H4KD), canonical, or ''. */
export function reclaimCode(s: string): string {
  const t = s.trim().toUpperCase().replace(/[\s\-–—]/g, '');
  return t.length === 12 && [...t].every(c => ALPHABET.includes(c)) ? t : '';
}

const CSS = `
#loginCard{position:fixed;inset:var(--above,0px) 0 0;margin:auto;width:min(540px,calc(var(--safe-w) - 24px));max-width:none;max-height:calc(var(--safe-h) - 24px - var(--above,0px));overflow:auto;overscroll-behavior:contain;padding:0;border:1px solid var(--line);border-radius:18px;background:var(--bg);color:var(--ink);box-shadow:0 20px 60px #0006}
#loginCard[hidden]{display:none}
#loginCard::backdrop{background:light-dark(#15100c55,#0000006e);backdrop-filter:blur(1.5px)}
#loginCard .lc{display:grid;gap:10px;padding:18px}
#loginCard p{margin:0}
#loginCard h2{margin:0;font-size:20px;display:flex;align-items:center;gap:10px}#loginCard h2 .ic{color:var(--accent-text)}
#loginCard h2 akkoord-mascot{width:40px;flex:none;margin:-4px 0}
#loginCard form{display:flex;gap:8px;flex-wrap:wrap}
#loginCode{flex:1 1 220px;min-height:52px;font-size:24px;letter-spacing:.08em;font-family:ui-monospace,Menlo,Consolas,monospace;padding:10px 12px;min-width:0}
#loginCard form .pri{font-size:16px;padding:0 20px;min-height:52px}
#loginCard .loginHead{display:flex;align-items:center;position:sticky;top:0;z-index:1;background:var(--bg);padding-block:6px;margin-block:-6px}
#loginHelp summary{cursor:pointer;min-height:44px;display:flex;align-items:center;justify-content:space-between;gap:6px}
#loginHelp[open] summary .ic{transform:rotate(180deg)}
#loginCard .ways .way{display:flex;gap:12px;align-items:center;text-align:left;width:100%;white-space:normal;min-height:56px;padding:8px 14px}
#loginCard .ways .way>span{display:grid;gap:1px;min-width:0}#loginCard .ways .way .small{font-weight:400;color:var(--mut)}#loginCard .ways .way.pri .small{color:inherit;opacity:.9}
#loginCard .ways .way .ic{flex:none;width:22px;height:22px}
#loginCodes summary{cursor:pointer;font-weight:600;min-height:44px;display:flex;gap:8px;align-items:center;justify-content:space-between}
#loginCodes summary::-webkit-details-marker{display:none}#loginCodes[open] summary .ic{transform:rotate(180deg)}
#loginCodes .codeWays{margin:2px 0 8px;padding-left:18px;display:grid;gap:3px}
#loginCodes #loginWords{margin-top:6px}#loginCodes .lnk{background:none;border:0;padding:0 2px;min-height:44px;color:var(--accent-text);text-decoration:underline}
:is(#loginPw,#loginCodes,#loginHelp){border-top:1px solid var(--line)}
#loginAanvraag{display:inline-block;line-height:28px}
#loginScene{display:flex;gap:10px;align-items:flex-start;background:var(--card);border:1px solid var(--line);border-left:3px solid var(--acc);border-radius:10px;padding:10px 12px;font-size:14.5px;line-height:1.4}
#loginScene .ic{color:var(--accent-text);flex:none;margin-top:1px}
#loginForm .pri{flex:auto}
#loginClose{margin-left:auto;background:none;border-color:transparent;color:var(--mut)}
#loginMsg,#loginPwMsg{color:var(--accent-text);font-size:14px}#loginMsg:empty,#loginPwMsg:empty{display:none}
#loginCard .ways{display:grid;gap:8px}
#loginPw summary{cursor:pointer;font-weight:600;min-height:44px;display:flex;gap:8px;align-items:center;justify-content:space-between}
#loginPw summary::-webkit-details-marker{display:none}
#loginPw[open] summary .ic{transform:rotate(180deg)}
#loginPwForm{display:grid!important;grid-template-columns:minmax(0,1fr);gap:6px;margin-top:6px}
#loginPwForm input{min-height:44px;font-size:16px}
#loginPwForm .pri{justify-self:start;min-height:44px!important}
#reclaimWait .due{font-size:18px;font-weight:700;margin:14px 0}
#reclaimDue svg{display:block;width:100%;height:auto;margin:6px 0}
#reclaimDue time{display:block;text-align:right;font-size:14px}
@media (prefers-reduced-motion:no-preference){
  #reclaimDue [data-motion=on] .st-now{animation:waitMinute 60s linear forwards}
}
@keyframes waitMinute{to{transform:translateX(var(--minute))}}
.pairCode{font:700 40px/1.1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.1em;text-align:center;margin:4px 0;user-select:all}
.pairQr{display:flex;justify-content:center}.pairQr svg{border-radius:8px;max-width:60vw;height:auto}
@media(max-width:700px){#loginCard{inset:auto 0 var(--safe-end) var(--safe-l);margin:0;width:var(--safe-w);max-height:calc(var(--safe-h) - 40px - var(--above,0px));border-radius:18px 18px 0 0;border-bottom:0;box-shadow:0 -8px 30px rgba(0,0,0,.25)}
  #loginCard .lc{padding:14px 12px calc(14px + var(--safe-b,0px));gap:8px}#loginCard h2{font-size:18px}#loginCard .lc>p.small:first-of-type{font-size:12.5px}#loginCode{font-size:20px;min-height:46px}#loginCard form .pri{min-height:46px}}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

let pairing: { ticket: string; stop: boolean } | null = null;

/** Pages that work signed out and stay full pages, without the Inloggen dialog
 *  (docs/UX.md §3): invite, device and space links, share links, /aanvragen,
 *  the chord library (share-code imports land there) and Ik → Instellingen /
 *  Account (device settings, Account herstellen). */
export const OPEN = /^\/(i|d|s|p|ruimte|koppel|aanhang)\/|^\/(aanvragen|over|afspraken|nieuw|grepen|ik\/instellingen|ik\/account)\/?$|^\/avond(\/|$)/;
const shareHash = () => /^#(ak2|AK1)/.test(decodeURIComponent(location.hash));
/** Signed out at `/`: the landing page (landing.ts); the dialog only when asked for. */
export const landing = () => !app.me && here() === '/' && !shareHash();
/** Signed out on a band page: skeletons behind the Inloggen dialog. */
/** Signed out on the Scene or one of its tabs: the place's public door (scenedoor.ts), no dialog.
 *  An event (/scene/{id}) keeps the dialog: the night page's "I have an account" signs in there. */
export const sceneDoor = () => !app.me && /^\/scene(\/[a-z-]+)?\/?$/.test(here());
export const gated = () => !app.me && here() !== '/' && !OPEN.test(here()) && !shareHash() && !sceneDoor() && here() !== unknownPath;
/** An address Akkoord has no page for (main.ts): its not-found page shows
 *  signed out too, without the Inloggen dialog over it (UX §4an). */
let unknownPath = '';
export function unknownAddress(path: string | null) { unknownPath = path ?? '' }
/** The landing page's "Ik heb een uitnodiging" (or Ik → Inloggen) asked for the dialog. */
let asked = false;
/** A public page's account door (S84): `/?terug=/p/…`, `/muzikant/…` or `/kijken/…` opens the
 *  dialog over the landing page (also under a remembered /b/{band}/ prefix); Terug, Esc and signing in
 *  all go back to that page. Only
 *  Akkoord's own public pages, never another site. */
export function loginReturn(): string {
  const v = new URLSearchParams(location.search).get('terug') ?? '';
  return here() === '/' && /^\/(?:p|muzikant|kijken)\/[a-z0-9\-/]+$/i.test(v) ? v : '';
}
function closeAsked() { const to = loginReturn(); if (to) { location.assign(to); return } asked = false; drawLogin() }
const onInvitation = () => /^\/i\//.test(here()) && !!document.getElementById('inbLogin');
let restoreInvite = '';
/** The twelve-word recovery form lives in Ik. Keep the unfinished invitation
 *  in memory for this tab only, never on a recovery URL or in browser storage. */
export function returnToInvite() {
  if (!restoreInvite) return false;
  location.replace(restoreInvite);
  return true;
}

const BEHIND = ['header.top', 'nav.rail', 'main', '#insp'];
function inertBehind(on: boolean) { for (const s of BEHIND) { const e = document.querySelector<HTMLElement>(s); if (e) e.inert = on } }

/** Show or hide the dialog: signed out, on a band page, no link banner open. */
export function drawLogin() {
  style();
  let el = document.getElementById('loginCard') as HTMLDialogElement | null;
  if (restoreInvite && here() === restoreInvite && !app.me) $('inbox').hidden = false;
  if (here() !== '/ik/account') restoreInvite = '';
  const invitation = !app.me && onInvitation();
  if (!landing() && !sceneDoor() && !invitation) asked = false;
  else if (!app.me && loginReturn()) asked = true; // the landing page and the Scene's door open it on request
  // Signed out with a join request waiting (main.ts waitForApproval): its strip
  // stays usable above the dialog, so the dialog is not modal then.
  const strip = !app.me && !$('inbox').hidden && $('inbox').dataset.wait === '1';
  const show = (gated() || asked) && ($('inbox').hidden || invitation || strip);
  if (!show) {
    if (el) { el.hidden = true; if (el.open) el.close() }
    inertBehind(false); stopAutofill(); if (!app.me && pairing) stopPairing(); return;
  }
  if (!el) {
    el = document.createElement('dialog');
    el.id = 'loginCard'; el.setAttribute('aria-labelledby', 'loginH'); el.setAttribute('closedby', 'none'); el.tabIndex = -1;
    document.body.append(el);
    el.addEventListener('submit', e => { e.preventDefault(); submit(e.target as HTMLFormElement) });
    el.addEventListener('click', e => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-l]')?.dataset.l;
      if (a === 'pair') startPairing();
      if (a === 'unpair') { stopPairing(); drawForm() }
      if (a === 'restore') {
        if (onInvitation()) { restoreInvite = location.pathname; $('inbox').hidden = true }
        history.pushState(null, '', '/ik/account'); dispatchEvent(new PopStateEvent('popstate'));
      }
      if (a === 'passkey') passkeyLogin();
      if (a === 'form') { showForm = true; drawForm() }
      if (a === 'forget') { forgetReclaim(); drawForm() }
      if (a === 'close') closeAsked();
    });
    // Not dismissable: there is nothing behind it to use. Esc only steps back.
    el.addEventListener('cancel', e => { e.preventDefault(); back() });
    el.addEventListener('close', () => { if ((gated() || asked) && $('inbox').hidden) queueMicrotask(drawLogin) });
  }
  el.hidden = false;
  inertBehind(true);
  if (el.open && el.matches(':modal') === strip) el.close(); // the strip came or went
  if (strip) el.style.setProperty('--above', $('inbox').getBoundingClientRect().bottom + 'px');
  else el.style.removeProperty('--above');
  const opened = !el.open;
  if (opened) { if (strip) el.show(); else el.showModal() }
  if (!pairing) {
    if (waiting() && !showForm) { if (!el.querySelector('#reclaimWait')) drawWait() }
    else if (!el.querySelector('#loginForm')) drawForm();
  }
  // A keyboard on a phone would cover the sheet: focus the field only with a fine pointer.
  if (opened) {
    const first = codeFirst ? document.getElementById('loginCode') : el.querySelector<HTMLElement>('.ways>button:not([hidden])');
    if (first && matchMedia('(pointer:fine)').matches) first.focus({ preventScroll: true }); else el.focus({ preventScroll: true });
  }
}
// closedby=none: Esc fires no cancel event, so it is caught here (focus may be anywhere in or on the dialog).
document.addEventListener('keydown', e => {
  const d = document.getElementById('loginCard') as HTMLDialogElement | null;
  if (e.key === 'Escape' && d?.open) { e.preventDefault(); e.stopImmediatePropagation(); back() }
}, true);
// The waiting strip wraps to another height when the window turns: keep the dialog below it.
addEventListener('resize', () => {
  const d = document.getElementById('loginCard');
  if (d?.style.getPropertyValue('--above')) d.style.setProperty('--above', $('inbox').getBoundingClientRect().bottom + 'px');
});
/** Esc in the dialog: close a sub-step (pairing, the password form), never the dialog. */
function back() {
  if (pairing) { stopPairing(); drawForm(); return }
  const pw = document.getElementById('loginPw') as HTMLDetailsElement | null;
  if (pw?.open) { pw.open = false; pw.querySelector('summary')?.focus(); return }
  const codes = document.getElementById('loginCodes') as HTMLDetailsElement | null;
  if (codes?.open) { codes.open = false; codeFirst = false; codes.querySelector('summary')?.focus(); return }
  if (showForm && waiting()) { showForm = false; drawWait(); return }
  if (!gated() && asked) closeAsked(); // over the landing page: Esc closes it
}
let showForm = false;
/** Show the dialog again (from the Ik menu when signed out). */
/** code: the person said they have a code (the landing page's Code invullen): the codes open first (A2 M47). */
let codeFirst = false;
export function openLogin(code = false) {
  asked = true; codeFirst = code === true;
  if (document.getElementById('loginForm')) drawForm(); // the dialog may be open already: redraw for the order asked
  drawLogin();
  if (codeFirst) $<HTMLInputElement>('loginCode')?.focus();
  else if (!onInvitation()) document.querySelector<HTMLElement>('#loginCard .ways>button:not([hidden])')?.focus();
}

/** Signed out on an event page (from the public agenda /uitagenda): say why to sign in. */
const sceneEvent = () => /^\/(?:overleg\/)?scene\/\d+\/?$/.test(here());
/** The night's own public page, where a signed-out visitor came from (M49). */
const sceneNight = () => '/uitagenda/' + (here().match(/scene\/(\d+)/)?.[1] ?? '');

function drawForm() {
  const el = $('loginCard');
  stopAutofill();
  const ev = sceneEvent();
  // A2 M47 (FT-6): ordered by what a returning member has. A passkey first (hidden until
  // the server offers passkeys); then Koppel dit apparaat, the way back for whoever joined
  // from a link and has only that browser's session; then the password; the codes (invite,
  // pairing, reclaim, return, the twelve words) folded, one sentence per way.
  const code = codeFirst;
  el.innerHTML = `<div class="lc">
    <div class="loginHead"><h2 id="loginH"><akkoord-mascot data-react aria-hidden="true"></akkoord-mascot> ${t(ev ? 'login.titleEvent' : 'login.title')}</h2>${gated() ? '' : `<button type="button" data-l="close" id="loginClose">${t('login.back')}</button>`}</div>
    ${ev ? `<div id="loginScene">${icon('calendar')}<p>${t('login.eventNote')}</p></div>` : ''}
    ${loginReturn() ? `<p class="small" id="loginReturn">${t('login.returnHint')}</p>` : ''}
    ${crewInvite()?`<div id="loginScene">${icon('people')}<p>${t('login.crewNote')}</p></div>`:''}
    ${onInvitation() ? `<p class="small" id="loginInvite">${t('invite.return')}</p>` : ''}
    <div class="ways">
      <button type="button" class="pri way" data-l="passkey" id="loginPasskey" hidden>${icon('key')}<span><b>${t('login.passkey')}</b><span class="small">${t('login.passkeyHint')}</span></span></button>
      <button type="button" class="way" data-l="pair" id="loginPair">${icon('device')}<span><b>${t('login.pair')}</b><span class="small">${t('login.pairWhy')}</span></span></button>
    </div>
    <div id="loginMsg" role="alert"></div>
    <details id="loginPw"><summary>${t('login.withPassword')} ${icon('down')}</summary>
      <form id="loginPwForm" autocomplete="on"><label for="loginUser" class="small">${t('login.username')}</label>
        <input id="loginUser" name="username" autocomplete="username webauthn" autocapitalize="off" spellcheck="false" maxlength="32" required>
        <label for="loginPass" class="small">${t('login.password')}</label><input id="loginPass" name="password" type="password" autocomplete="current-password" maxlength="256" required>
        <button class="pri">${t('login.submit')}</button><div id="loginPwMsg" role="alert"></div>
      </form></details>
    <details id="loginCodes"${code ? ' open' : ''}><summary>${t('login.haveCode')} ${icon('down')}</summary>
      <ul class="codeWays small"><li>${t('login.codeInvite')}</li><li>${t('login.codeDevice', { path: esc(pairPath('dev')) })}</li><li>${t('login.codeReclaim')}</li></ul>
      <form id="loginForm"><input id="loginCode" aria-label="${t('login.code')}" placeholder="${t('login.code')}" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" autocorrect="off" maxlength="300" required>
        <button class="pri">${t('login.submit')}</button></form>
      <p class="small" id="loginWords">${t('login.codeWords')} <button type="button" class="lnk" data-l="restore">${t('login.restore')}</button></p>
    </details>
    <details id="loginHelp"><summary>${t('login.lostPhone')} ${t('login.forgotQ')} ${icon('down')}</summary>
      <p class="small" id="loginForgot">${recoveryGuide()}</p></details>
    ${ev ? `<p class="small" id="loginSceneNew">${t('login.eventNew')} <a href="${sceneNight()}" id="loginSceneBack">${t('login.eventBack')}</a></p>` : ''}
    ${requestLink()}
    <p id="loginLegal">${policyLinks()}</p>
  </div>`;
  passkeyWays();
}

// ---------- passkeys and passwords (DESIGN §6.3) ----------
let autofill: AbortController | null = null;
function stopAutofill() { autofill?.abort(); autofill = null }

/** Show the passkey button, and offer passkeys in the username field's autofill where the browser can. */
async function passkeyWays() {
  const pk = await serverPasskeys();
  const f = document.getElementById('loginForgot'); // the server's ways are known now
  if (f) f.textContent = recoveryGuide();
  if (!pk) return;
  const b = document.getElementById('loginPasskey');
  if (b) b.hidden = false;
  if (!await autofillHere() || !document.getElementById('loginUser')) return;
  const o = await api('POST', '/api/passkey/options', undefined, true);
  if (!o.ok || !document.getElementById('loginUser')) return;
  stopAutofill();
  const ctl = autofill = new AbortController();
  try { const a = await getAssertion(o.j, ctl.signal, true); if (autofill === ctl) finishPasskey(a) } catch { /* aborted or dismissed */ }
}

async function passkeyLogin() {
  stopAutofill();
  const o = await api('POST', '/api/passkey/options');
  if (!o.ok) { say(t(o.status === 429 ? 'common.tooMany' : 'login.passkeyFail')); return }
  try { await finishPasskey(await getAssertion(o.j)) } catch { say(t('login.passkeyNone')) }
}

async function finishPasskey(a: Awaited<ReturnType<typeof getAssertion>>) {
  const r = await api<Me>('POST', '/api/passkey/login', a);
  if (r.ok) { signedIn(r.j); return }
  say(t(r.j?.no_band ? 'login.noBand' : r.status === 429 ? 'common.tooMany' : 'login.passkeyUnknown'));
  mascot('shake');
}

async function passwordLogin() {
  const msg = (t: string) => { const m = document.getElementById('loginPwMsg'); if (m) m.textContent = t };
  const r = await api<Me>('POST', '/api/login', { username: $<HTMLInputElement>('loginUser').value, password: $<HTMLInputElement>('loginPass').value });
  if (r.ok) { signedIn(r.j); return }
  $<HTMLInputElement>('loginPass').value = '';
  msg(r.status === 429 ? t('login.pwWait', { time: r.j?.wait > 90 ? tn('login.minutes', Math.ceil(r.j.wait / 60)) : tn('login.seconds', r.j?.wait ?? 60) })
    : t(r.j?.no_band ? 'login.noBand' : r.status === 401 ? 'login.pwWrong' : 'common.offline'));
  mascot('shake');
}

// ---------- reclaim: the person's new device waits 72 hours ----------
const RK = 'akkoord.reclaim';
// kind 'account': an admin's return code (the whole account, store/recover.go).
interface Wait { ticket: string; band?: string; member?: string; due?: number; kind?: 'account'; name?: string }
const waiting = (): Wait | null => { try { return JSON.parse(localStorage.getItem(RK) ?? 'null') } catch { return null } };
function forgetReclaim() { try { localStorage.removeItem(RK) } catch { /* storage off */ } }

async function redeem(code: string) {
  const r = await api<{ ticket: string; reclaim?: Reclaim; recovery?: Recovery }>('POST', '/api/reclaim/redeem', { code });
  if (!r.ok) {
    say(t(r.status === 429 ? 'common.tooMany' : r.j?.self ? 'login.reclaimSelf' : r.j?.member ? 'login.reclaimMember' : 'login.reclaimBad'));
    mascot('shake');
    return;
  }
  const w: Wait = r.j.recovery ? { ticket: r.j.ticket, kind: 'account', name: r.j.recovery.account_name, due: r.j.recovery.due }
    : { ticket: r.j.ticket, band: r.j.reclaim!.band, member: r.j.reclaim!.member_name, due: r.j.reclaim!.due };
  try { localStorage.setItem(RK, JSON.stringify(w)) } catch { /* the page shows it once */ }
  showForm = false;
  drawWait(w);
}

function waitDisplay(due?: number) {
  if (!due || !Number.isFinite(due)) return t('login.waitIn72');
  installStaffCss();
  const c = countdown(due, Date.now() / 1000);
  const days = tn('login.days', c.days), hours = tn('login.hours', c.hours);
  const label = !c.minutes ? t('login.checking')
    : c.days && c.hours ? t('login.remainingBoth', { days, hours })
    : t('login.remaining', { time: c.days ? days : c.minutes < 60 ? tn('login.minutes', c.minutes) : hours });
  const ends = when(due);
  const bars = waitBars(c, label + ' · ' + ends, [1, 2, 3].map(n => t('login.waitDay', { n })));
  // Advance by at most one poll interval, stopping at the final barline.
  const advance = 300 * Math.min(1 / (72 * 60), 1 - c.elapsed);
  return `<span>${esc(label)}</span><div data-motion="${motion()}" style="--minute:${advance}px">${bars}</div><time>${esc(ends)}</time>`;
}

let waitTimer = 0;
function drawWait(w = waiting()) {
  if (!w) { drawForm(); return }
  stopAutofill();
  if (w.kind === 'account') {
    $('loginCard').innerHTML = `<div class="lc" id="reclaimWait" data-kind="account">
    <h2 id="loginH">${icon('key')} ${uiText('uiLanding.jeAccountKomtTerug')}</h2>
    <p>${uiText('uiLanding.metDeTerugzetcodeVanDe')}${w.name ? ' (' + esc(w.name) + ')' : ''} ${uiText('uiLanding.naarDitApparaatMetAl')}</p>
    <div class="due" id="reclaimDue">${waitDisplay(w.due)}</div>
    <p class="small">${uiText('uiLanding.inDieTijdKrijgenAl')}</p>
    <p class="small">${uiText('uiLanding.daarnaZijnJeOudeApparaten')}</p>
    <p class="small">${t('login.waitLeave')}</p>
    <div id="loginMsg" role="alert"></div>
    <div class="alt"><button type="button" data-l="form">${t('login.otherWay')}</button><button type="button" data-l="forget">${t('login.forget')}</button></div>
  </div>`;
    pollWait();
    return;
  }
  const band = esc(w.band ?? t('login.yourBand')), who = esc(w.member ?? '');
  $('loginCard').innerHTML = `<div class="lc" id="reclaimWait">
    <h2 id="loginH">${icon('users')} ${t('login.waitTitle', { band })}</h2>
    <p>${who ? t('login.waitBodyAs', { band, name: who }) : t('login.waitBody', { band })}</p>
    <div class="due" id="reclaimDue">${waitDisplay(w.due)}</div>
    <p class="small">${t('login.waitNotice')}</p>
    <p class="small">${t('login.waitWhat', { band })}</p>
    <p class="small">${t('login.waitLeave')}</p>
    <div id="loginMsg" role="alert"></div>
    <div class="alt"><button type="button" data-l="form">${t('login.otherWay')}</button><button type="button" data-l="forget">${t('login.forget')}</button></div>
  </div>`;
  pollWait();
}

async function pollWait() {
  clearTimeout(waitTimer);
  const w = waiting();
  if (!w || app.me || !document.getElementById('reclaimWait')) return;
  const kind = w.kind === 'account' ? 'recover' : 'reclaim';
  const r = await api<Reclaim>('POST', `/api/${kind}/status`, { ticket: w.ticket }, true);
  if (r.status === 404) { forgetReclaim(); drawForm(); say(w.kind === 'account' ? uiText('uiLanding.hetTerugzettenIsGestoptOf') : t('login.reclaimGone')); return }
  if (r.ok && r.j.state === 'done') {
    const c = await api<Me>('POST', `/api/${kind}/claim`, { ticket: w.ticket });
    forgetReclaim();
    if (c.ok) { signedIn(c.j); return }
  }
  if (r.ok && (r.j.state === 'cancelled' || r.j.state === 'expired')) {
    forgetReclaim(); drawForm();
    say(w.kind === 'account' ? uiText('uiLanding.hetTerugzettenIsGestoptJe') : r.j.ended_by ? t('login.reclaimStoppedBy', { name: r.j.ended_by }) : t('login.reclaimStopped'));
    return;
  }
  const d = document.getElementById('reclaimDue');
  if (d) d.innerHTML = waitDisplay((r.ok && r.j.due) || w.due);
  waitTimer = window.setTimeout(pollWait, 60000);
}
document.addEventListener('visibilitychange', () => { if (document.getElementById('reclaimWait')) pollWait() });

const say = (t: string) => { const m = document.getElementById('loginMsg'); if (m) m.textContent = t };

async function submit(form?: HTMLFormElement) {
  if (form?.id === 'loginPwForm') { passwordLogin(); return }
  const v = $<HTMLInputElement>('loginCode').value;
  const rc = reclaimCode(v);
  if (rc) { say(''); redeem(rc); return }
  if (v.trim().split(/[\s-]+/).length >= 12) { say(t('login.isPhrase')); return }
  const code = pairCode(v);
  if (code) {
    say('');
    const r = await api<Me>('POST', '/api/join', { token: code });
    if (r.ok) { signedIn(r.j); return }
    say(t(r.status === 429 ? 'common.tooManyRetry' : !r.status || r.status >= 500 ? 'common.offline' : 'login.codeBad'));
    mascot('shake');
    return;
  }
  const path = codePath(v);
  if (path) { location.assign(path); return }
  say(t('login.invalid'));
  mascot('shake');
}

/** Signed in: the page that was asked for loads again, now with the band's data.
 *  A bare deep link (/opnames/sessie/…) opens in the band that has it (main.ts);
 *  a band in the URL that is not one of theirs falls back to their own band. */
function signedIn(me: Me) {
  const to = loginReturn(); // back to the public page that asked (S84)
  if (to) { location.assign(to); return }
  if (!me?.workspace) { location.reload(); return }
  sessionStorage.setItem('akkoord.hello', t('login.hello', { name: me.name }));
  // Assigning the same fragment may only scroll the document, skipping startup.
  if (crewInvite() || onInvitation()) { location.reload(); return }
  const mine = (me.bands ?? [me.workspace]).some(b => b.slug === band());
  const deep = here() !== '/' && !OPEN.test(here());
  if (deep && (!band() || mine)) { location.assign(location.pathname + location.search + location.hash); return }
  location.assign(me.workspace.slug ? '/b/' + me.workspace.slug + '/liedjes' : '/liedjes');
}

// ---------- the other way round: this device shows a code ----------
async function startPairing() {
  const r = await api<{ code: string; ticket: string; expires: number; path: string }>('POST', '/api/pair');
  if (!r.ok) { say(t(r.status === 429 ? 'common.tooMany' : 'common.offline')); return }
  pairing = { ticket: r.j.ticket, stop: false };
  const p = pairing, url = location.origin + r.j.path;
  const until = fmtTime(r.j.expires);
  $('loginCard').innerHTML = `<div class="lc">
    <h2 id="loginH">${icon('device')} ${t('login.pair')}</h2>
    <p class="small">${t('login.pairHint', { path: esc(pairPath('approve')) })}</p>
    <div class="pairCode" id="pairCode" aria-label="${t('login.pairCodeLabel', { code: esc([...r.j.code].join(' ')) })}">${esc(r.j.code)}</div>
    <div class="pairQr">${qrSvg(url, 200)}</div>
    <p class="small">${t('login.pairUntil', { time: esc(until) })}</p>
    <div class="alt"><button type="button" data-l="unpair">${t('common.cancel')}</button></div>
  </div>`;
  const poll = async () => {
    if (p.stop) return;
    const c = await api<Me>('POST', '/api/pair/claim', { ticket: p.ticket }, true);
    if (p.stop) return;
    if (c.status === 200) { pairing = null; signedIn(c.j); return }
    if (c.status === 404) { pairing = null; drawForm(); say(t('login.pairExpired')); return }
    setTimeout(poll, c.status === 429 ? 30000 : 2000);
  };
  setTimeout(poll, 2000);
}
function stopPairing() {
  if (!pairing) return;
  pairing.stop = true;
  api('POST', '/api/pair/claim', { ticket: pairing.ticket, cancel: true }, true);
  pairing = null;
}
addEventListener('pagehide', () => { if (pairing) stopPairing() });

/** Signed in: approve a device that shows a code (Ik → Account, or /koppel/<code>). */
export async function approveDevice(prefill = '') {
  const v = prefill || await askDialog(t('device.title'), t('device.field'), { ic: 'device', ok: t('device.ok'), note: t('device.note') });
  if (!v) return false;
  const r = await api<{ device: string }>('POST', '/api/pair/approve', { code: v });
  if (!r.ok) { toast(t(r.status === 429 ? 'common.tooMany' : 'device.bad'), 6000, 'shake'); return false }
  toast(r.j.device ? t('device.doneNamed', { device: r.j.device }) : t('device.done'), 6000, 'nod');
  return true;
}

/** main.ts links(): /koppel/<code>, opened from the QR on the waiting device. */
export function koppelLink(code: string, banner: (html: string, buttons: [string, () => void][]) => void, leave: () => void) {
  const c = pairCode(code);
  if (!c) { banner(t('device.linkBad'), [[t('common.close'), leave]]); return }
  if (!app.me) {
    banner(t('device.linkSignedOut', { path: esc(pairPath('approve')), code: esc(grouped(c)) }), [[t('common.close'), leave]]);
    return;
  }
  banner(t('device.linkAsk', { code: esc(grouped(c)), name: esc(app.me.name) }), [
    [t('device.ok'), async () => { if (await approveDevice(c)) leave() }],
    [t('common.notNow'), leave]]);
}
