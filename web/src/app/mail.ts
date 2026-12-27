import { locale, t as uiText, tn, uiAttribute } from './i18n.ts';
// E-mail (DESIGN §10.15), the person's side. Optional: nothing shows until
// the server's operator set up a mail server, and nothing is sent until the
// person adds and confirms an address.
//   - Ik → Account → E-mailadres: add (a link to confirm), change, remove;
//   - Ik → Instellingen → Meldingen per e-mail: the push kinds and the
//     Monday overview (security notices always come);
//   - signed out, /ik/account → Account herstellen → Via e-mail: a link
//     that signs you in (one answer for every address).
import { t } from './i18n.ts';
import { api, app, esc, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { reauth } from './security.ts';
import { row, reveal } from './settingsui.ts';

export interface MailInfo {
  available: boolean; off: boolean; notices: boolean; digest: boolean; recovery: boolean;
  address?: string; verified?: boolean; kinds: string[]; digest_on?: boolean; failing?: boolean;
}

/** The kinds mail starts with on a new address (migration 0093). */
export const MAIL_DEFAULT = ['events', 'requests', 'datum'];

let info: MailInfo | null = null;
const listeners: Array<() => void> = [];
/** Called whenever the mail settings were (re)loaded or saved: the
 *  Meldingen grid (notify.ts) draws its e-mail column from them. */
export const onMailInfo = (f: () => void) => { listeners.push(f) };
/** What the grid needs: null while mail is not offered for notices here. */
export function mailColumn(): { verified: boolean; kinds: string[]; address: string } | null {
  const i = info;
  if (!app.me || !i || !i.available || !i.notices) return null;
  return { verified: !!i.verified, kinds: i.kinds ?? [], address: i.address ?? '' };
}
/** Save the kinds that go by mail (the Weekoverzicht stays as it is). */
export async function saveMailKinds(kinds: string[]): Promise<boolean> {
  if (!info) return false;
  const r = await api<MailInfo>('PUT', '/api/mail/prefs', { kinds });
  if (r.ok) info = r.j;
  for (const f of listeners) f();
  return r.ok;
}
async function load(): Promise<MailInfo | null> {
  if (!app.me) { info = null; return null }
  const r = await api<MailInfo>('GET', '/api/mail', undefined, true);
  if (r.ok) info = r.j;
  for (const f of listeners) f();
  return info;
}

const CSS = `
#aMail .mailrow,#ikMail .mailrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#aMail input[type=email],#mailRecover input[type=email]{flex:1 1 220px;min-width:0;min-height:44px;font-size:16px}
#aMail .mailaddr{font-weight:600;overflow-wrap:anywhere}
#aMail .ok{color:var(--accent-text)}
#ikMail .ntsw{display:flex;gap:10px;align-items:flex-start;margin:6px 0}#ikMail .ntsw input{flex:none;width:20px;height:20px;margin-top:2px}
#mailRecover form{display:flex;gap:8px;flex-wrap:wrap}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

/** A call that may need "Bevestig dat jij het bent" first. */
async function changing<T>(call: () => Promise<ApiRes<T>>): Promise<ApiRes<T> | null> {
  let r = await call();
  if (r.status === 403 && (r.j as any)?.reauth) {
    if (!await reauth()) return null;
    r = await call();
  }
  return r;
}

// ---------- Ik → Account → E-mailadres ----------

let editing = false;

function formHtml(i: MailInfo) {
  return `<form id="mailForm" class="mailrow"><input type="email" id="mailAddr" autocomplete="email" maxlength="254" required placeholder="jij@voorbeeld.nl" aria-label="E-mailadres" value="${editing ? '' : esc(i.address ?? '')}">
    <button class="pri">${uiText('uiIk.linkSturen')}</button>${i.address ? `<button type="button" data-mail="cancel">${uiText('firstsub.cancel')}</button>` : ''}</form>`;
}

/** The value of the E-mailadres row in Account. */
function accountValue(i: MailInfo): string {
  if (!i.available && !i.address) return i.off ? uiText('uiIk.uitgezetDoorDeBeheerder') : '';
  return !i.address ? uiText('uiAgenda.geen') : `${esc(i.address)} · ${i.verified ? uiText('agenda.confirmed') : uiText('uiIk.wachtOpBevestiging')}`;
}

function accountHtml(i: MailInfo): string {
  if (!i.available && !i.address) return i.off ? `<p class="small">${icon('lock')} ${uiText('uiIk.eMailIsUitgezetDoor')}</p>` : '';
  const uses = new Intl.ListFormat(locale(), { type: 'conjunction' }).format([i.notices || i.digest ? uiText('uiIk.meldingenPerMailJeKiest') : '', i.recovery ? uiText('uiIk.weerInloggenAlsJeJe') : ''].filter(Boolean));
  const intro = `<p class="small">${uses ? `${uiText('copy.for')} ` + uses + '. ' : ''}${uiText('uiIk.jeBandledenZienDitAdres')}</p>`;
  let body: string;
  if (!i.address || editing) body = formHtml(i);
  else if (!i.verified) body = `<p><span class="mailaddr">${esc(i.address)}</span> · ${icon('maybe')} ${uiText('booking.wait')}</p>
    <p class="small">${uiText('uiIk.kijkInJeMailOok')}</p>
    <div class="mailrow"><button data-mail="resend">${uiText('uiIk.opnieuwSturen')}</button><button data-mail="edit">${uiText('uiIk.anderAdres')}</button><button data-mail="remove">${uiText('firstday.delete')}</button></div>`;
  else body = `<p><span class="mailaddr">${esc(i.address)}</span> · <span class="ok">${icon('check')} ${uiText('venue.confirmed')}</span></p>
    ${i.failing ? `<p class="small">${icon('warn')} ${uiText('uiIk.mailNaarDitAdresKomt')}</p>` : ''}
    ${i.recovery ? `<p class="small">${uiText('uiIk.telefoonKwijtKiesBijInloggen')}</p>` : ''}
    <div class="mailrow"><button data-mail="edit">${uiText('set.change')}</button><button data-mail="remove">${uiText('firstday.delete')}</button></div>`;
  return `${intro}<div class="accountBox" id="mailBox">${body}<span role="alert" class="small" id="mailMsg"></span></div>`;
}

/** account.ts calls this when Ik → Account is shown. */
export async function drawMailAccount() {
  style();
  const i = await load();
  const box = document.getElementById('aMail');
  if (!box || !i) return;
  const html = accountHtml(i);
  if (box.dataset.html !== html && !box.querySelector('input:focus')) { box.dataset.html = html; box.innerHTML = html }
  accountRow(i);
}
// The tuner needs the state of this setting, never the address.
type MailState = '' | 'none' | 'unconfirmed' | 'confirmed';
let updateAccountMail: ((state: MailState) => void) | undefined;
export function onAccountMail(update: (state: MailState) => void) { updateAccountMail = update }

/** Show the row only where mail exists; its value says the address. */
function accountRow(i: MailInfo) {
  const v = document.getElementById('aMailVal'), r = v?.closest<HTMLElement>('.srow');
  if (!v || !r) return;
  updateAccountMail?.(!i.available ? '' : !i.address ? 'none' : i.verified ? 'confirmed' : 'unconfirmed');
  v.innerHTML = accountValue(i);
  r.hidden = !accountHtml(i);
  if (location.hash === '#aMail' && !r.hidden) { reveal(document.getElementById('aMail')); r.scrollIntoView({ block: 'start' }) }
}

async function saveAddress(f: HTMLFormElement) {
  const input = f.querySelector<HTMLInputElement>('#mailAddr')!, b = f.querySelector<HTMLButtonElement>('button.pri')!;
  const msg = (t: string) => { const m = document.getElementById('mailMsg'); if (m) m.textContent = t };
  b.disabled = true;
  const r = await changing<MailInfo & { invalid?: boolean; off?: boolean; refused?: string }>(() => api('PUT', '/api/mail/address', { address: input.value }));
  b.disabled = false;
  if (!r) return;
  if (!r.ok) { msg(r.j?.refused === 'disposable' ? uiText('abuse.disposable') : r.j?.invalid ? uiText('uiIk.datIsGeenGeldigE') : r.status === 429 ? uiText('uiIk.wachtEvenVoorJeEen') : r.j?.off ? uiText('uiIk.eMailStaatUitOp') : uiText('firstday.failedSave')); return }
  editing = false;
  info = r.j;
  toast(uiText('uiIk.weSturenEenLinkNaarBevestig', { address: r.j.address ?? uiText('uiIk.jeAdres') }), 6000, 'nod');
  redraw();
}

async function click(b: HTMLButtonElement) {
  const a = b.dataset.mail;
  if (a === 'edit') { editing = true; redraw(); document.getElementById('mailAddr')?.focus(); return }
  if (a === 'cancel') { editing = false; redraw(); return }
  if (a === 'resend') {
    b.disabled = true;
    const r = await api('POST', '/api/mail/resend');
    b.disabled = false;
    toast(r.ok ? uiText('uiIk.nieuweLinkGestuurd') : r.status === 429 ? uiText('uiIk.wachtEvenVoorJeEen') : uiText('uiIk.sturenLukteNiet'), 4000, r.ok ? 'nod' : 'shake');
    return;
  }
  if (a === 'remove') {
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = uiText('setlist.really'); setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = uiText('firstday.delete') } }, 4000); return }
    const r = await changing<MailInfo>(() => api('DELETE', '/api/mail/address'));
    if (!r) return;
    if (r.ok) { info = r.j; editing = false; toast(uiText('uiIk.eMailadresVerwijderdJeKrijgt'), 5000, 'nod') }
    else toast(uiText('uiIk.verwijderenLukteNiet'), 4000, 'shake');
    redraw();
  }
}

// ---------- Ik → Instellingen → Meldingen per e-mail ----------

function settingsHtml(i: MailInfo): string {
  if (!i.available || !i.notices && !i.digest) return '';
  const head = '';
  if (!i.verified) return head + `<p class="small">${uiText('uiIk.nogGeenBevestigdEMailadres')} <a href="/ik/account#aMail">${uiText('uiIk.eMailadresToevoegen')}</a></p>`;
  // Which kinds go by mail is chosen in the grid above (Wat komt waar).
  const kinds = i.notices ? `<p class="small">${uiText('uiIk.welkeSoortenPerMailKomen')} <b>${uiText('uiIk.watKomtWaar')}</b>.</p>` : '';
  return head + `<p class="small" id="mailSetNote">${uiText('uiIk.mailNaar')} <b>${esc(i.address ?? '')}</b> (<a href="/ik/account#aMail">${uiText('uiIk.wijzigen')}</a>). ${i.notices ? `${uiText('uiIk.perAccountNietPerApparaat')} <span class="small" data-tip="${uiAttribute('uiIk.eenOpenTabbladEnMeldingen')}">${icon('info')}</span>` : ''}</p>
    ${kinds}<p class="small">${uiText('uiIk.nooitSongtekstenOfDeTekst')}</p>`;
}

/** ik.ts calls this after drawing Instellingen. */
export async function drawMailSettings() {
  style();
  const i = await load();
  const box = document.getElementById('ikMailRow');
  if (!box || !i) return;
  const html = settingsRow(i);
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
}
/** Meldingen → Per e-mail: a row while the server sends mail. */
function settingsRow(i: MailInfo): string {
  const body = settingsHtml(i);
  if (!body) return '';
  const n = i.notices ? i.kinds.length : 0;
  const value = !i.verified ? uiText('uiIk.geenBevestigdAdres') : [n ? tn('uiIk.aantalSoorten', n) : ''].filter(Boolean).join(' · ') || t('common.off');
  return row({ id: 'mail', label: t('set.mailRow'), labelId: 'mailSetH', value, words: 'mail email e-mail afmelden uitschrijven', editor: `<div id="ikMail">${body}</div>` });
}

// ---------- signed out: Account herstellen → Via e-mail ----------

/** account.ts puts this under Account herstellen when the server offers it. */
export async function drawMailRecover() {
  style();
  const box = document.getElementById('mailRecover');
  if (!box || box.childElementCount) return;
  const r = await api<{ mail_recovery?: boolean }>('GET', '/api/auth/methods', undefined, true);
  if (!r.ok || !r.j.mail_recovery || !box.isConnected) return;
  box.innerHTML = `<details id="restoreMail" open><summary>${uiText('uiIk.viaEMail')}</summary>
    <form id="mailRecoverForm" class="accountBox" autocomplete="on"><label for="mailRecoverAddr">${uiText('uiIk.hetEMailadresVanJe')}</label>
      <div class="mailrow"><input type="email" id="mailRecoverAddr" autocomplete="email" maxlength="254" required><button class="pri">${uiText('uiIk.herstellinkSturen')}</button></div>
      <p class="small">${uiText('uiIk.jeKrijgtEenLinkDie')}</p>
      <p role="status" class="small" id="mailRecoverMsg"></p></form></details>`;
}

async function recover(f: HTMLFormElement) {
  const input = f.querySelector<HTMLInputElement>('#mailRecoverAddr')!, b = f.querySelector<HTMLButtonElement>('button')!, msg = f.querySelector('#mailRecoverMsg')!;
  b.disabled = true;
  const r = await api<{ invalid?: boolean; off?: boolean }>('POST', '/api/mail/recover', { address: input.value });
  b.disabled = false;
  msg.textContent = r.ok ? uiText('uiIk.alsDitAdresBijEen')
    : r.j?.invalid ? uiText('uiIk.datIsGeenGeldigE') : r.status === 429 ? uiText('uiLanding.teVeelPogingenWachtEen') : r.j?.off ? uiText('uiIk.herstellenPerEMailStaat') : uiText('account.restoreOffline');
}

// ---------- wiring ----------

function redraw() {
  const a = document.getElementById('aMail'); if (a) delete a.dataset.html;
  const s = document.getElementById('ikMailRow'); if (s) delete s.dataset.html;
  if (a?.isConnected && info) { a.dataset.html = accountHtml(info); a.innerHTML = a.dataset.html; accountRow(info) }
  if (s?.isConnected && info) { s.dataset.html = settingsRow(info); s.innerHTML = s.dataset.html }
}

export function initMail() {
  document.addEventListener('submit', e => {
    const f = e.target as HTMLFormElement;
    if (f.id === 'mailForm') { e.preventDefault(); saveAddress(f) }
    if (f.id === 'mailRecoverForm') { e.preventDefault(); recover(f) }
  });
  document.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('#aMail button[data-mail]');
    if (b) click(b);
  });
  // Confirmed on another device, a setting changed elsewhere, the admin's switch.
  const fresh = async () => {
    if (!document.getElementById('aMail')?.isConnected && !document.getElementById('ikMailRow')?.isConnected) return;
    if (await load()) { if (!document.querySelector('#aMail input:focus')) redraw() }
  };
  onLive(ev => { if (ev.type === 'changed' && ev.topic === 'mail') void fresh() });
  // Back from the mail app where the link was opened: a background tab may have missed the live event.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void fresh() });
}
