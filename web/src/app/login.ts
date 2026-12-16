// Signing in on a device (docs/BANDS.md §15). Signed out, every page shows
// one "Inloggen" card with a single Code field: a pairing code from another
// device (K7QM-3XPA), an invitation code, or a pasted link. The other way
// round, "Koppel dit apparaat" shows a code (and a QR) to type on a device
// that is signed in. Recovery words stay behind "Herstelcode gebruiken".

import { $, esc, api, app, toast, mascot, here, type Me } from './core.ts';
import { icon } from './icons.ts';
import { codePath } from './links.ts';
import { qrSvg } from './qr.ts';
import { askDialog } from './bands.ts';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTWXYZ'; // invite.PairAlphabet
/** The canonical pairing code in what someone typed (K7QM3XPA), or ''. Same rules as the server. */
export function pairCode(s: string): string {
  let t = s.trim();
  const slash = t.lastIndexOf('/'); if (slash >= 0) t = t.slice(slash + 1);
  t = t.toUpperCase().replace(/[\s\-–—]/g, '');
  return t.length === 8 && [...t].every(c => ALPHABET.includes(c)) ? t : '';
}
export const grouped = (c: string) => c.length === 8 ? c.slice(0, 4) + '-' + c.slice(4) : c;

const CSS = `
#loginCard{grid-column:1/-1;grid-row:2;display:flex;justify-content:center;padding:14px 12px;background:var(--bg);border-bottom:1px solid var(--line);max-height:75dvh;overflow:auto;overscroll-behavior:contain}
#loginCard[hidden]{display:none}
#loginCard .lc{width:min(560px,100%);background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;display:grid;gap:10px}
#loginCard p{margin:0}
#loginCard h2{margin:0;font-size:20px;display:flex;align-items:center;gap:10px}#loginCard h2 .ic{color:var(--accent-text)}
#loginCard form{display:flex;gap:8px;flex-wrap:wrap}
#loginCode{flex:1 1 220px;min-height:52px;font-size:24px;letter-spacing:.08em;font-family:ui-monospace,Menlo,Consolas,monospace;padding:10px 12px;min-width:0}
#loginCard form .pri{font-size:16px;padding:0 20px;min-height:52px}
#loginCard .alt{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
#loginCard .alt [data-l=later]{margin-left:auto;background:none;border-color:transparent;color:var(--mut)}
#loginMsg{color:var(--accent-text);font-size:14px}#loginMsg:empty{display:none}
.pairCode{font:700 40px/1.1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.1em;text-align:center;margin:4px 0;user-select:all}
.pairQr{display:flex;justify-content:center}.pairQr svg{border-radius:8px;max-width:60vw;height:auto}
@media(max-width:700px){#loginCard{padding:8px}#loginCard .lc{padding:12px;gap:8px}#loginCard h2{font-size:18px}#loginCard .lc>p.small:first-of-type{font-size:12.5px}#loginCode{font-size:20px;min-height:46px}#loginCard form .pri{min-height:46px}}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

let dismissed = false;
let pairing: { ticket: string; stop: boolean } | null = null;

/** Show or hide the card: signed out, not on a link page, not dismissed. */
export function drawLogin() {
  style();
  let el = document.getElementById('loginCard');
  const show = !app.me && !dismissed && !/^\/(i|d|s|ruimte|koppel)\//.test(here()) && $('inbox').hidden;
  if (!show) { if (el) el.hidden = true; if (!app.me && pairing) stopPairing(); return }
  if (!el) {
    el = document.createElement('section');
    el.id = 'loginCard'; el.setAttribute('aria-labelledby', 'loginH');
    $('inbox').after(el);
    el.addEventListener('submit', e => { e.preventDefault(); submit() });
    el.addEventListener('click', e => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-l]')?.dataset.l;
      if (a === 'pair') startPairing();
      if (a === 'unpair') { stopPairing(); drawForm() }
      if (a === 'later') { dismissed = true; drawLogin() }
      if (a === 'restore') { dismissed = true; drawLogin(); history.pushState(null, '', '/ik/account'); dispatchEvent(new PopStateEvent('popstate')) }
    });
  }
  el.hidden = false;
  if (!pairing && !el.querySelector('#loginForm')) drawForm();
}
/** Open the card again (from the menu when signed out). */
export function openLogin() { dismissed = false; drawLogin(); $<HTMLInputElement>('loginCode')?.focus() }

function drawForm() {
  const el = $('loginCard');
  el.innerHTML = `<div class="lc">
    <h2 id="loginH">${icon('key')} Inloggen</h2>
    <p class="small">Al ingelogd op een ander apparaat? Kies daar <b>Ik → Account → Op ander apparaat inloggen</b> en typ de code hier. Nieuw in een band? Vul je uitnodigingscode in.</p>
    <form id="loginForm"><input id="loginCode" aria-label="Code" placeholder="Code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" autocorrect="off" maxlength="300" required>
      <button class="pri">Inloggen</button></form>
    <div id="loginMsg" role="alert"></div>
    <div class="alt"><button type="button" data-l="pair">${icon('device')} Koppel dit apparaat</button><button type="button" data-l="restore">${icon('key')} Herstelcode gebruiken</button><button type="button" data-l="later">Niet nu</button></div>
  </div>`;
}

const say = (t: string) => { const m = document.getElementById('loginMsg'); if (m) m.textContent = t };

async function submit() {
  const v = $<HTMLInputElement>('loginCode').value;
  if (v.trim().split(/[\s-]+/).length >= 12) { say('Dat lijkt je herstelcode. Gebruik daarvoor “Herstelcode gebruiken”.'); return }
  const code = pairCode(v);
  if (code) {
    say('');
    const r = await api<Me>('POST', '/api/join', { token: code });
    if (r.ok) { signedIn(r.j); return }
    say(r.status === 429 ? 'Te veel pogingen. Wacht een minuut en probeer opnieuw.' : !r.status || r.status >= 500 ? 'Geen verbinding. Probeer het zo opnieuw.'
      : 'Deze code klopt niet of is verlopen. Maak op je andere apparaat een nieuwe.');
    mascot('shake');
    return;
  }
  const path = codePath(v);
  if (path) { location.assign(path); return }
  say('Dat is geen geldige code. Een inlogcode heeft 8 tekens (zoals K7QM-3XPA); een uitnodiging begint met de bandnaam.');
  mascot('shake');
}

/** Signed in: a fresh page in the band this device starts in. */
function signedIn(me: Me) {
  sessionStorage.setItem('akkoord.hello', `Ingelogd als ${me.name}.`);
  location.assign(me.workspace.slug ? '/b/' + me.workspace.slug + '/liedjes' : '/liedjes');
}

// ---------- the other way round: this device shows a code ----------
async function startPairing() {
  const r = await api<{ code: string; ticket: string; expires: number; path: string }>('POST', '/api/pair');
  if (!r.ok) { say(r.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : 'Geen verbinding. Probeer het zo opnieuw.'); return }
  pairing = { ticket: r.j.ticket, stop: false };
  const p = pairing, url = location.origin + r.j.path;
  const until = new Date(r.j.expires * 1000).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  $('loginCard').innerHTML = `<div class="lc">
    <h2 id="loginH">${icon('device')} Koppel dit apparaat</h2>
    <p class="small">Typ deze code op een apparaat waar je al bent ingelogd: <b>Ik → Account → Apparaat koppelen</b>. Of scan de QR-code met je telefoon.</p>
    <div class="pairCode" id="pairCode" aria-label="Code ${esc([...r.j.code].join(' '))}">${esc(r.j.code)}</div>
    <div class="pairQr">${qrSvg(url, 200)}</div>
    <p class="small">Geldig tot ${esc(until)}. Laat deze pagina open; je wordt vanzelf ingelogd.</p>
    <div class="alt"><button type="button" data-l="unpair">Annuleren</button></div>
  </div>`;
  const poll = async () => {
    if (p.stop) return;
    const c = await api<Me>('POST', '/api/pair/claim', { ticket: p.ticket }, true);
    if (p.stop) return;
    if (c.ok) { pairing = null; signedIn(c.j); return }
    if (c.status === 404) { pairing = null; drawForm(); say('De code is verlopen. Probeer het opnieuw.'); return }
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
  const v = prefill || await askDialog('Apparaat koppelen', 'Code op het andere apparaat', { ic: 'device', ok: 'Koppelen',
    note: 'Alleen doen als dat apparaat nu voor je ligt: het wordt ingelogd als jij, in al je bands.' });
  if (!v) return false;
  const r = await api<{ device: string }>('POST', '/api/pair/approve', { code: v });
  if (!r.ok) { toast(r.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : 'Die code klopt niet of is verlopen.', 6000, 'shake'); return false }
  toast(`Gekoppeld${r.j.device ? ': ' + r.j.device : ''}. Het apparaat logt nu in.`, 6000, 'nod');
  return true;
}

/** main.ts links(): /koppel/<code>, opened from the QR on the waiting device. */
export function koppelLink(code: string, banner: (html: string, buttons: [string, () => void][]) => void, leave: () => void) {
  const c = pairCode(code);
  if (!c) { banner('Deze koppelcode is ongeldig.', [['Sluiten', leave]]); return }
  if (!app.me) {
    banner(`Open deze link op een apparaat waar je al bent ingelogd, of typ de code <b>${esc(grouped(c))}</b> daar onder Ik → Account → Apparaat koppelen.`, [['Sluiten', leave]]);
    return;
  }
  banner(`Het apparaat met code <b>${esc(grouped(c))}</b> inloggen als <b>${esc(app.me.name)}</b>? Alleen doen als het nu voor je ligt.`, [
    ['Koppelen', async () => { if (await approveDevice(c)) leave() }],
    ['Niet nu', leave]]);
}
