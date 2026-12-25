import { t as uiText, uiAttribute } from './i18n.ts';
// Signing in without this device (DESIGN §6.3), the signed-in side:
//   - Ik → Account: passkeys (add, list, remove) and a username + password;
//   - re-auth before a credential change (a passkey, the current password or
//     the recovery phrase), when the session did not sign in in the last 10 minutes;
//   - security notices on every device of the person ("Er is een passkey
//     toegevoegd…", a band that wants to move your member: "Dit ben ik niet, stoppen").
import { locale, t } from './i18n.ts';
import { formDialog, $, api, app, esc, on, toast, nav, uid, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { createPasskey, getAssertion, passkeysHere, deviceName } from './passkey.ts';
import { openSecondWay } from './secondway.ts';

export interface Passkey { id: number; name: string; synced: boolean; created: number; last_used?: number }
export interface Acc { recovery: boolean; devices?: unknown[]; username?: string; password?: number; passkeys: Passkey[]; fresh?: number; first?: boolean; second_way?: SecondWay; recovering?: boolean }
export interface Reclaim {
  id: number; state: string; side: 'lid' | 'old' | 'new' | 'peer'; band?: string; band_slug?: string; member?: number; member_name: string;
  started_by?: string; approvals?: { name: string; at: number }[]; need?: number; created: number; code_until?: number; redeemed?: number; due?: number;
  ended?: number; ended_by?: string; ended_how?: string; can_cancel?: boolean; can_approve?: boolean; can_code?: boolean; code?: string; asked?: boolean;
}
/** An admin's return code for an account (store/recover.go), as one reader sees it. */
export interface Recovery {
  id: number; state: string; side: 'admin' | 'old' | 'new'; account?: number; account_name?: string; made_by?: string; note?: string;
  created: number; code_until?: number; redeemed?: number; due?: number; ended?: number; ended_by?: string; ended_how?: string;
  can_stop?: boolean; credential?: boolean; code?: string;
}
/** How the person gets in when this device is lost (store.SecondWay). */
export interface SecondWay { ok: boolean; synced: boolean; password: boolean; mail: boolean; devices: number }
/** In memoriam (DESIGN §10.2d): two lids marked this person; undoable until `until` (unix s). */
interface Memoriam { id: number; band: string; until: number; active: boolean }
interface Alert { id: number; kind: string; detail?: string; at: number; seen: boolean; mine?: boolean; reclaim?: Reclaim; memoriam?: Memoriam; recovery?: Recovery }

export const when = (s: number) => new Date(s * 1000).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const day = (s: number) => new Date(s * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });

let methods: { passkeys: boolean; mail_recovery?: boolean } | null = null;
/** Does the server do passkeys (it needs its public address)? */
export async function serverPasskeys() {
  if (!methods) { const r = await api<{ passkeys: boolean }>('GET', '/api/auth/methods', undefined, true); if (!r.ok) return false; methods = r.j }
  return methods.passkeys && passkeysHere();
}

// ---------- re-auth ----------

/** Ask the person to prove it is them (passkey, password or phrase). True when done. */
export async function reauth(acc?: Acc, why = uiText('uiIk.inloggegevensWijzigenMagAlleenKort')): Promise<boolean> {
  if (!acc) { const r = await api<Acc>('GET', '/api/account'); if (!r.ok) return false; acc = r.j }
  const pk = acc.passkeys.length > 0 && await serverPasskeys();
  const back = document.activeElement as HTMLElement | null;
  return new Promise(resolve => {
    const { dialog: d, show: showForm } = formDialog('ask'), id = 'dlg' + uid();
    d.className = 'dlg'; d.id = 'reauthDlg'; d.setAttribute('aria-labelledby', id);
    d.innerHTML = `<form method="dialog"><h2 id="${id}">${icon('lock')}<span>${uiText('uiIk.bevestigDatJijHetBent')}</span></h2>
      <p class="small">${esc(why)} ${uiText('uiIk.bevestigMetWays', { ways: new Intl.ListFormat(locale(), { type: 'disjunction' }).format([pk && uiText('uiIk.eenPasskey'), acc!.password && uiText('uiIk.jeWachtwoord'), uiText('uiIk.jeHerstelcode')].filter((w): w is string => !!w)) })}</p>
      ${pk ? `<button type="button" class="pri" data-r="pk">${icon('key')} ${uiText('uiIk.metPasskeyBevestigen')}</button>` : ''}
      ${acc!.password ? `<label class="dlgf"><span>${uiText('uiIk.huidigWachtwoord')}</span><input name="pw" type="password" autocomplete="current-password" maxlength="256"></label>` : ''}
      <details${acc!.password ? '' : ' open'}><summary class="small">${uiText('uiIk.metHerstelcode')}</summary><label class="dlgf"><span>${uiText('uiIk.je12Woorden')}</span><input name="ph" type="password" autocomplete="off" maxlength="256"></label>
        <p class="small">${uiText('uiIk.deCodeBlijftGeldigBevestigen')}</p></details>
      <p class="small" role="alert" data-r="msg"></p>
      <div class="dlga"><button type="button" value="" data-r="no">${uiText('firstsub.cancel')}</button><button class="pri" value="ok">${uiText('agenda.confirm')}</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: boolean) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    const msg = (t: string) => { d.querySelector<HTMLElement>('[data-r=msg]')!.textContent = t };
    const answer = (r: ApiRes<unknown>) => {
      if (r.ok) { end(true); return }
      msg(r.status === 429 ? uiText('uiShell.teVeelPogingenWachtEven') : uiText('uiIk.datKloptNietProbeerHet'));
    };
    d.querySelector<HTMLButtonElement>('[data-r=no]')!.onclick = () => end(false);
    d.querySelector<HTMLButtonElement>('[data-r=pk]')?.addEventListener('click', async () => {
      const o = await api('POST', '/api/account/reauth/options');
      if (!o.ok) { msg(uiText('uiIk.passkeyBevestigenLuktNuNiet')); return }
      try { answer(await api('POST', '/api/account/reauth/passkey', await getAssertion(o.j))) } catch { msg(uiText('uiShell.geenPasskeyGebruikt')) }
    });
    d.querySelector('form')!.onsubmit = async e => {
      e.preventDefault();
      const f = d.querySelector('form')!, pw = (f.elements.namedItem('pw') as HTMLInputElement | null)?.value ?? '', ph = (f.elements.namedItem('ph') as HTMLInputElement).value;
      if (!pw && !ph) { msg(acc!.password ? uiText('uiIk.vulJeWachtwoordIn') : uiText('uiIk.vulJeHerstelcodeIn')); return }
      answer(await api('POST', '/api/account/reauth', pw ? { password: pw } : { phrase: ph }));
    };
    d.onclose = () => end(false);
    showForm();
    (d.querySelector<HTMLElement>('[data-r=pk]') ?? d.querySelector<HTMLInputElement>('input'))?.focus();
  });
}

/** A credential change: when the server wants a re-auth first, ask and try once more. */
async function changing<T>(acc: Acc, call: () => Promise<ApiRes<T>>): Promise<ApiRes<T> | null> {
  let r = await call();
  if (r.status === 403 && (r.j as any)?.reauth) {
    if (!await reauth(acc)) return null;
    r = await call();
  }
  return r;
}

// ---------- Ik → Account: passkeys and password ----------

let acc: Acc | null = null;
// Use the same capability report as the sign-in buttons.
export const recoveryGuide = (setup = false) => [
  setup ? t('account.secondAccess') : t('login.forgot'),
  methods?.mail_recovery ? t('login.recoverMail') : '',
  t('login.recoverLast'),
].filter(Boolean).join(' ');

// The account indicator follows sign-in changes without another fetch.
type SigninState = { recovery: boolean; second_way: boolean; devices: number };
let updateSignin: ((state: SigninState) => void) | undefined;
export function onSigninState(update: (state: SigninState) => void) { updateSignin = update }

/** account.ts calls this with /api/account. */
export async function drawSignin(a: Acc) {
  acc = a;
  if (!document.getElementById('aSignin')) return;
  if (a.devices && a.second_way) updateSignin?.({ recovery: a.recovery, second_way: a.second_way.ok, devices: a.devices.length });
  const pk = await serverPasskeys();
  const box = document.getElementById('aSignin'); // after the await: the page may have been redrawn
  if (!box) return;
  const keys = a.passkeys.map(p => `<div class="grant" data-pk="${p.id}"><div><b>${icon('key')} ${esc(p.name || uiText('uiShell.passkey'))}</b>
      <span class="small">${uiText('uiIk.toegevoegd')} ${day(p.created)}${p.synced ? ` ${uiText('uiIk.gesynchroniseerdOokOpJeNieuwe')}` : ` ${uiText('uiIk.alleenOpDitApparaat')}`} · ${p.last_used ? uiText('uiIk.laatstGebruikt', { when: esc(when(p.last_used)) }) : uiText('uiIk.nogNietGebruikt')}</span></div>
      <button class="sm" data-pkrm="${p.id}" aria-label="${uiAttribute('uiShell.passkey')} ${esc(p.name)} ${uiAttribute('uiIk.verwijderen')}">${uiText('firstday.delete')}</button></div>`).join('');
  const html = `<p class="small" id="accountRecoveryGuide">${esc(recoveryGuide(true))}</p>
    <div class="accountBox" id="pkBox"><b>${uiText('uiIk.passkeys')}</b>
      <span class="small">${pk ? uiText('uiIk.eenPasskeyBewaartJeApparaat') : uiText('uiIk.dezeBrowserOfServerKan')}</span>
      <div id="pkList">${keys || `<span class="small">${uiText('uiIk.nogGeenPasskey')}</span>`}</div>
      ${pk ? `<div class="row"><button data-b="pkAdd"${a.passkeys.length ? '' : ' class="pri"'}>${icon('plus')} ${uiText('uiIk.passkeyToevoegen')}</button></div>` : ''}</div>
    <form class="accountBox" id="pwForm" autocomplete="on"><b>${uiText('uiShell.gebruikersnaamEnWachtwoord')}</b>
      <span class="small">${a.password ? uiText('uiIk.ingesteldAlsSinds', { user: `<b>${esc(a.username ?? '')}</b>`, day: day(a.password) }) : uiText('uiIk.nogNietIngesteldEenGebruikersnaam')}</span>
      <div class="field-pair">
        <div class="field"><label for="pwUser">${uiText('login.username')}</label><input id="pwUser" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="32" value="${esc(a.username ?? '')}" required></div>
        <div class="field"><label for="pwNew">${a.password ? uiText('uiIk.nieuwWachtwoord') : uiText('login.password')}</label><input id="pwNew" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="256" required></div>
      </div>
      <span class="small">${uiText('uiIk.minstens10Tekens')} ${methods?.mail_recovery ? '' : esc(t('account.noMailRecovery'))}</span>
      <div class="row"><button class="pri">${a.password ? uiText('uiIk.wachtwoordWijzigen') : uiText('firstday.save')}</button>${a.password ? `<button type="button" data-b="pwRm">${uiText('firstday.delete')}</button>` : ''}</div>
      <span role="alert" id="pwMsg" class="small"></span></form>
    <div id="secList"></div>`;
  if (box.dataset.html !== html && !box.contains(document.activeElement)) { box.dataset.html = html; box.innerHTML = html }
  drawAlertList();
}

async function refresh() {
  const r = await api<Acc>('GET', '/api/account');
  if (r.ok) { const box = document.getElementById('aSignin'); if (box) delete box.dataset.html; drawSignin(r.j) }
}

/** Add a passkey on this device (re-auth first when needed). The new
 *  account state, or null when nothing was added (a toast said why). */
export async function makePasskey(a?: Acc): Promise<Acc | null> {
  if (!a) { const r = await api<Acc>('GET', '/api/account'); if (!r.ok) return null; a = r.j }
  const o = await changing(a, () => api('POST', '/api/passkeys/options'));
  if (!o) return null;
  if (o.status === 409 && (o.j as any)?.recovering) { toast(uiText('uiIk.erLooptEenTerugzetcodeVoor'), 8000, 'shake'); return null }
  if (!o.ok) { toast(uiText('uiIk.passkeyToevoegenLuktNuNiet'), 5000, 'shake'); return null }
  let made;
  try { made = await createPasskey(o.j) } catch { toast(uiText('uiIk.geenPasskeyGemaakt')); return null }
  const r = await api<Acc>('POST', '/api/passkeys', { name: deviceName(), ...made });
  if (r.status === 409) { toast(uiText('uiIk.dezePasskeyStaatErAl')); return null }
  if (!r.ok) { toast(uiText('uiIk.dePasskeyIsNietGeaccepteerd'), 5000, 'shake'); return null }
  return r.j;
}

/** A2 M28: the passkey made in the Meedoen gesture, right after the join signed this
 *  device in (a fresh session). Quiet: whoever cancels just goes on to Vandaag.
 *  'gesture': the browser refused at once without asking (no user gesture left
 *  after the join's round trips), so the invite strip offers one more tap. */
export async function joinPasskey(): Promise<'synced' | 'device' | 'gesture' | null> {
  const o = await api('POST', '/api/passkeys/options', undefined, true);
  if (!o.ok) return null;
  const t0 = performance.now();
  let made;
  try { made = await createPasskey(o.j) } catch (e) { return (e as DOMException)?.name === 'NotAllowedError' && performance.now() - t0 < 400 ? 'gesture' : null }
  const r = await api<Acc>('POST', '/api/passkeys', { name: deviceName(), ...made }, true);
  if (!r.ok) return null;
  return r.j.passkeys.some(p => p.synced) ? 'synced' : 'device';
}

async function addPasskey(b: HTMLButtonElement) {
  if (!acc) return;
  b.disabled = true;
  try {
    const r = await makePasskey(acc);
    if (!r) return;
    toast(uiText('uiIk.passkeyToegevoegdJeAndereApparaten'), 5000, 'nod');
    acc = r; refresh();
  } finally { b.disabled = false }
}

async function removePasskey(id: number) {
  if (!acc) return;
  const r = await changing(acc, () => api<Acc>('DELETE', '/api/passkeys/' + id));
  if (!r) return;
  toast(r.ok ? uiText('uiIk.passkeyVerwijderd') : uiText('uiIk.verwijderenLukteNiet'), 4000, r.ok ? 'nod' : 'shake');
  refresh();
}

async function savePassword(f: HTMLFormElement) {
  if (!acc) return;
  const user = $<HTMLInputElement>('pwUser').value.trim(), pw = $<HTMLInputElement>('pwNew').value;
  const msg = (t: string) => { $('pwMsg').textContent = t };
  if (pw.length < 10) { msg(uiText('uiIk.kiesEenWachtwoordVanMinstens')); return }
  const had = !!acc.password;
  const r = await changing(acc, () => api<any>('PUT', '/api/account/password', { username: user, password: pw }));
  if (!r) return;
  if (r.status === 409 && r.j?.recovering) { msg(uiText('uiIk.erLooptEenTerugzetcodeVoor')); return }
  if (!r.ok) {
    msg(r.j?.taken ? uiText('uiIk.dieGebruikersnaamIsAlIn') : r.j?.username ? uiText('uiIk.eenGebruikersnaamHeeft3Tot')
      : r.j?.password ? uiText('uiIk.kiesEenWachtwoordVanMinstens2') : uiText('firstday.failedSave'));
    return;
  }
  f.reset();
  toast(had ? uiText('uiIk.wachtwoordGewijzigd') : uiText('uiIk.gebruikersnaamEnWachtwoordIngesteldJe'), 5000, 'nod');
  refresh();
}

async function removePassword() {
  if (!acc) return;
  const r = await changing(acc, () => api('DELETE', '/api/account/password'));
  if (!r) return;
  toast(r.ok ? uiText('uiIk.gebruikersnaamEnWachtwoordVerwijderd') : uiText('uiIk.verwijderenLukteNiet'));
  refresh();
}

/** account.ts delegates clicks and submits in #aSignin here. True when handled. */
export function signinClick(b: HTMLButtonElement): boolean {
  if (b.dataset.b === 'pkAdd') { addPasskey(b); return true }
  if (b.dataset.pkrm) {
    if (b.dataset.armed) { delete b.dataset.armed; removePasskey(+b.dataset.pkrm); return true }
    b.dataset.armed = '1'; b.textContent = uiText('setlist.really');
    setTimeout(() => { if (b.dataset.armed) { delete b.dataset.armed; b.textContent = uiText('firstday.delete') } }, 4000);
    return true;
  }
  if (b.dataset.b === 'pwRm') { removePassword(); return true }
  if (b.dataset.stop) { stopReclaim(+b.dataset.stop, b); return true }
  if (b.dataset.stopRecovery) { stopRecovery(+b.dataset.stopRecovery, b); return true }
  return false;
}
export function signinSubmit(f: HTMLFormElement): boolean {
  if (f.id !== 'pwForm') return false;
  savePassword(f);
  return true;
}

// ---------- security notices ----------

let alerts: Alert[] = [];
const hidden = new Set<number>();

function alertText(a: Alert): string {
  const r = a.reclaim, who = esc(r?.member_name ?? ''), band = esc(r?.band ?? uiText('firstday.theBand')), due = r?.due ? esc(when(r.due)) : '';
  switch (a.kind) {
    case 'passkey_added': return `${uiText('uiIk.erIsEenPasskeyToegevoegd')}${esc(a.detail)}${uiText('uiIk.wasJijDitNietVerwijder')}`;
    case 'passkey_removed': return `${uiText('uiIk.erIsEenPasskeyVan')}${esc(a.detail)}”.`;
    case 'password_set': return `${uiText('uiIk.erIsEenGebruikersnaamEn')}${esc(a.detail)}).`;
    case 'password_changed': return uiText('uiIk.hetWachtwoordVanJeAccount');
    case 'password_removed': return uiText('uiIk.deGebruikersnaamEnHetWachtwoord');
    case 'accounts_linked': return `${uiText('uiIk.eenAnderAccountIsMet')}${esc(a.detail === 'herstelcode' ? uiText('copy.words') : a.detail === 'beheer' ? uiText('uiIk.doorDeBeheerder') : uiText('uiIk.metEenKoppelcode'))}${uiText('uiIk.allesVanBeideStaatNu')}`;
    case 'reclaim_target': return r?.state === 'waiting'
      ? `${uiText('uiBand.ledenVan')} <b>${band}</b> ${uiText('uiIk.zettenJouwPlekInDe')}${who}${uiText('uiIk.overNaarEenNieuwAccount')} ${due}${uiText('uiOpnames.alleen2')} ${band} ${uiText('uiIk.gaatMeeJeAndereBands')}`
      : `${uiText('uiIk.hetOverzettenVanJouwPlek')} ${band} ${r?.state === 'done' ? uiText('copy.done') : uiText('copy.stopped')}.`;
    case 'reclaim_peer': return r?.state === 'waiting'
      ? `${uiText('uiIk.inEenAndereBandWordt')} <b>${who}</b> ${uiText('uiIk.overgezetNaarEenNieuwAccount')}${due}), ${uiText('copy.because')} ${who} ${uiText('uiIk.deToegangKwijtZouZijn')}`
      : `${uiText('uiIk.hetOverzettenVan')} ${who} ${uiText('uiIk.inEenAndereBand')} ${r?.state === 'done' ? uiText('copy.done') : uiText('copy.stopped')}.`;
    case 'reclaim_ask': return r?.asked
      ? `${who} ${uiText('copy.asked')} <b>${band}</b> ${uiText('uiIk.terugVanafHetAccountWaar')} ${who} ${uiText('uiIk.alNaartoeZetteKloptDat')}`
      : `${esc(r?.started_by ?? uiText('uiAgenda.eenLid'))} ${uiText('copy.wants')} ${who} ${uiText('uiIk.terugkoppelenAanEenNieuwAccount')}`;
    case 'reclaim_wait': return `${who} ${uiText('uiIk.heeftDeTerugkoppelcodeGebruikt')} ${due ? uiText('copy.onDate', {date: due}) + ` ${uiText('uiIk.gaatDePlekOver')}` : ''}`;
    case 'reclaim_new': return `${uiText('uiIk.jeHebtDeTerugkoppelcodeGebruikt')} ${due ? uiText('copy.onDate', {date: due}) + ' ' : uiText('uiIk.na72Uur') + ' '}${uiText('uiIk.krijgJeJePlekIn')} <b>${band}</b> ${uiText('uiIk.terugAls')} ${who}.`;
    case 'reclaim_done': return r?.side === 'old' ? `${uiText('uiIk.jePlekIn')} <b>${band}</b> (${who}${uiText('uiIk.isOvergezetNaarEenNieuw')}`
      : r?.side === 'new' ? `${uiText('uiIk.welkomTerugIn')} <b>${band}</b> ${uiText('uiIk.als')} ${who}${uiText('uiIk.zatJeOudeAccountOok')}` : `${who} ${uiText('uiIk.isOvergezetNaarEenNieuw2')}`;
    case 'recover_admin': return `${esc(a.detail)} ${uiText('uiIk.jeZietHetOnderBeheer')}`;
    case 'recover_target': { const x = a.recovery; return x?.state === 'waiting'
      ? `${uiText('uiIk.iemandHeeftEen')} <b>${uiText('uiIk.terugzetcodeVanDeBeheerder')}</b> ${uiText('uiIk.gebruiktVoorDitAccount')} ${x.due ? uiText('copy.onDate', {date: esc(when(x.due))}) : uiText('uiIk.na72Uur')} ${uiText('uiIk.wordtDatNieuweAccountMet')} ${x.credential ? uiText('uiIk.wasJijDitNietStop') : uiText('uiIk.ditAccountHeeftGeenPasskey')}`
      : `${uiText('uiIk.deTerugzetcodeVoorDitAccount')} ${x?.state === 'done' ? uiText('uiIk.isGebruiktHetAccountIs') : uiText('copy.stopped')}.` }
    case 'recover_new': { const x = a.recovery; return `${uiText('uiIk.jeHebtDeTerugzetcodeGebruikt')} ${x?.due ? uiText('copy.onDate', {date: esc(when(x.due))}) : uiText('uiIk.na72Uur')} ${uiText('uiIk.krijgJeJeAccount')}${x?.account_name ? ' (' + esc(x.account_name) + ')' : ''} ${uiText('uiIk.terugMetAlJeBands')}` }
    case 'recover_done': return uiText('uiIk.jeAccountIsTeruggezetDe');
    case 'recover_stopped': return `${uiText('uiIk.deTerugzetcodeIsGestopt')}${a.recovery?.ended_how === 'admin' ? ` ${uiText('uiIk.doorDeBeheerder')}` : a.recovery?.ended_how === 'old_account' ? ` ${uiText('uiIk.vanafHetAccountZelf')}` : ''}.`;
    case 'second_way_gig': return `${uiText('uiIk.morgenSpeelJeMet')} <b>${esc(a.detail || uiText('login.yourBand'))}</b>${uiText('uiIk.raakJeJeTelefoonKwijt')}`;
    case 'admin_granted': return `${uiText('uiIk.jeAccountIsNu')} <b>${uiText('uiIk.beheerderVanDezeServer')}</b> ${uiText('uiIk.door')} ${esc(a.detail)}${uiText('uiIk.wasJijDitNietVraag')}`;
    case 'admin_revoked': return `${uiText('uiIk.jeAccountIsGeenBeheerder')} ${esc(a.detail)}).`;
    case 'admin_changed': return `${uiText('uiIk.beheerVanDezeServer')} ${esc(a.detail)}.`;
    case 'contact_request': return t('chatlabels.contact', {name:`<b>${esc(a.detail)}</b>`});
    case 'mod_action': return esc(a.detail);
    case 'server_shutdown': return esc(a.detail); // the server stops: the reminders to download (shutdown.go)
    case 'mail_added': return `${uiText('uiIk.erIsEenEMailadres')}${esc(a.detail)}).`;
    case 'mail_changed': return `${uiText('uiIk.hetEMailadresVanJe2')} ${esc(a.detail)}${uiText('uiIk.wasJijDitNietVerwijder2')}`;
    case 'mail_removed': return `${uiText('uiIk.hetEMailadresVanJe3')}${esc(a.detail)}).`;
    case 'mail_recovered': return `${uiText('uiIk.iemandIsIngelogdOpJe')}${esc(a.detail || uiText('copy.unknown'))}${uiText('uiIk.wasJijDitNietLog')}`;
    case 'invites_paused': return uiText('uiIk.jeUitnodigingenStaanStilTot');
    case 'invites_resumed': return uiText('uiIk.jeKuntWeerMuzikantenUitnodigen');
    case 'invite_review': return `${uiText('uiIk.nieuweUitnodigingenVan')} <b>${esc(a.detail)}</b> ${uiText('uiIk.gaanVoorlopigEerstLangsBeheer')}`;
    case 'memoriam': return a.memoriam?.active
      ? `${uiText('uiBand.ledenVan')} <b>${esc(a.memoriam.band)}</b> ${uiText('uiIk.hebbenJeOp')} <b>${uiText('uiIk.inMemoriam')}</b> ${uiText('uiIk.gezetZeDenkenDatJe')} ${esc(day(a.memoriam.until))} ${uiText('uiIk.kunJeHetHierTerugdraaien')}`
      : `${uiText('uiIk.inMemoriamIn')} <b>${esc(a.memoriam?.band ?? uiText('uiIk.eenBand'))}</b> ${a.memoriam?.until ? uiText('uiIk.kanNietMeerWordenTeruggedraaid') : uiText('copy.undo')}`;
    case 'reclaim_stopped': return `${uiText('uiIk.hetTerugkoppelenVan')} ${who} ${uiText('copy.stopped')}${r?.ended_by ? ' ' + uiText('copy.stoppedBy', {name: esc(r.ended_by)}) : r?.ended_how === 'expired' ? uiText('copy.expired') : ''}.`;
  }
  return uiText('uiIk.erIsIetsAanJe');
}

const stoppable = (a: Alert) => !!a.reclaim?.can_cancel && a.reclaim.state === 'waiting' && (a.kind === 'reclaim_target' || a.kind === 'reclaim_peer')
  || a.kind === 'memoriam' && !!a.memoriam?.active
  || a.kind === 'recover_target' && !!a.recovery?.can_stop;

function stopLabel(a: Alert) { return a.kind === 'memoriam' ? uiText('uiIk.kloptNietTerugdraaien') : a.kind === 'reclaim_target' || a.kind === 'recover_target' ? uiText('uiIk.ditBenIkNietStoppen') : uiText('uiIk.kloptNietStoppen') }
function stopButton(a: Alert, cls = '') {
  return a.memoriam ? `<button class="${cls}danger" data-undo-memoriam="${a.memoriam.id}">${stopLabel(a)}</button>`
    : a.recovery ? `<button class="${cls}danger" data-stop-recovery="${a.recovery.id}">${stopLabel(a)}</button>`
    : `<button class="${cls}danger" data-stop="${a.reclaim!.id}">${stopLabel(a)}</button>`;
}

async function loadAlerts() {
  if (!app.me) { alerts = []; drawBanner(); return }
  const r = await api<Alert[]>('GET', '/api/account/alerts', undefined, true);
  if (!r.ok) return;
  alerts = r.j;
  drawBanner();
  drawAlertList();
}

/** The banner: one card at a time. A reclaim this person can still stop
 *  comes first; else the newest unseen notice from elsewhere (one per
 *  reclaim: its latest). "Alles gezien" clears the rest. */
function drawBanner() {
  let el = document.getElementById('secAlerts');
  const seenRc = new Set<number>();
  const fresh = alerts.filter(a => {
    if (a.reclaim) { if (seenRc.has(a.reclaim.id)) return false; seenRc.add(a.reclaim.id) }
    return !hidden.has(a.id) && (stoppable(a) || !a.seen && !a.mine);
  });
  const a = fresh.find(stoppable) ?? fresh[0];
  if (!a) { if (el) { el.hidden = true; el.replaceChildren() } return }
  if (!el) {
    el = document.createElement('section'); el.id = 'secAlerts'; el.setAttribute('aria-label', 'Beveiligingsmeldingen'); el.setAttribute('role', 'status');
    el.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!b) return;
      if (b.dataset.stop) { stopReclaim(+b.dataset.stop, b); return }
      if (b.dataset.undoMemoriam) { undoMemoriam(+b.dataset.undoMemoriam, b); return }
      if (b.dataset.stopRecovery) { stopRecovery(+b.dataset.stopRecovery, b); return }
      if (b.dataset.secondWay) { const ids = (b.dataset.seen ?? '').split(',').filter(Boolean).map(Number); for (const id of ids) hidden.add(id); api('POST', '/api/account/alerts/seen', { ids }, true); drawBanner(); void openSecondWay('gig'); return }
      const ids = (b.dataset.seen ?? '').split(',').filter(Boolean).map(Number);
      if (ids.length) { for (const id of ids) hidden.add(id); api('POST', '/api/account/alerts/seen', { ids }, true); drawBanner() }
      if (b.dataset.go) nav(b.dataset.go);
    });
  }
  el.hidden = false;
  const rest = fresh.filter(x => x !== a && !stoppable(x));
  const stop = stoppable(a);
  // Older notices about the same reclaim go with it.
  const same = alerts.filter(x => x.reclaim && x.reclaim.id === a.reclaim?.id).map(x => x.id);
  const mine = [...new Set([a.id, ...same])].join(',');
  el.innerHTML = `<div class="secA${stop ? ' urgent' : ''}" data-alert="${a.id}" data-kind="${a.kind}">${icon(stop || a.kind === 'mod_action' ? 'warn' : a.kind === 'contact_request' ? 'chat' : 'lock')}<p>${alertText(a)}</p>
    <div class="row">${stop ? stopButton(a) : ''}
    ${a.kind === 'second_way_gig' ? `<button class="pri" data-second-way="1" data-seen="${mine}">${uiText('uiIk.nuRegelen')}</button>` : ''}
    ${a.kind === 'recover_admin' ? `<button data-go="/beheer?tab=mensen" data-seen="${mine}">${uiText('uiIk.naarBeheer')}</button>` : ''}
    ${a.kind === 'reclaim_done' && a.reclaim?.side === 'new' ? `<button data-go="${a.reclaim.band_slug ? '/b/' + esc(a.reclaim.band_slug) : ''}/band" data-seen="${mine}">${uiText('uiIk.naarBand')}</button>` : ''}
    ${a.kind === 'reclaim_ask' ? `<button data-go="${a.reclaim?.band_slug ? '/b/' + esc(a.reclaim.band_slug) : ''}/band/leden" data-seen="${mine}">${uiText('uiIk.naarLeden')}</button>` : ''}
    ${a.kind === 'contact_request' ? `<button class="pri" data-go="/overleg/inbox#pvIn" data-seen="${mine}">${uiText('set.view')}</button>` : ''}
    ${a.kind === 'mail_recovered' ? `<button class="pri" data-go="/ik/account" data-seen="${mine}">${t('account.devicesH')}</button>` : ''}
    ${rest.length ? `<button data-seen="${[a.id, ...rest.map(x => x.id)].join(',')}" data-all>${uiText('uiIk.allesGezien')}${rest.length + 1})</button>` : ''}
    <button data-seen="${mine}">${stop ? uiText('uiScene.later') : uiText('firstday.seen')}</button></div></div>`;
  placeBanner(el);
}

// Keep routine notices in the admin scroll area. A time-sensitive reclaim
// must stay visible even if the administrator is far down the page.
function placeBanner(el = document.getElementById('secAlerts')) {
  if (!el) return;
  const admin = document.querySelector('#vAdmin.active');
  if (admin && !el.querySelector('.urgent')) {
    if (el.parentElement !== admin) admin.prepend(el);
  } else if (el.parentElement !== document.body) document.body.append(el);
}

/** Ik → Account: the person's notices of the last 30 days. */
function drawAlertList() {
  const box = document.getElementById('secList');
  if (!box) return;
  const html = alerts.length ? `<h3>${uiText('uiIk.meldingenOverJeAccount')}</h3>` + alerts.map(a => `<div class="grant" data-alert="${a.id}"><div><span class="small">${esc(when(a.at))}${a.mine ? ` ${uiText('uiIk.ditApparaat')}` : ''}</span><p>${alertText(a)}</p></div>
    ${stoppable(a) ? stopButton(a, 'sm ') : ''}</div>`).join('') : '';
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
}

/** The person undoes an In memoriam mark (only their own devices can). */
async function undoMemoriam(id: number, b: HTMLButtonElement) {
  b.disabled = true;
  // The tier change reloads the page (live), maybe before the answer: say it after the reload.
  const hello = uiText('uiIk.teruggedraaidJeBentWeerGewoon');
  sessionStorage.setItem('akkoord.hello', hello);
  const r = await api('POST', `/api/account/memoriam/${id}/undo`);
  b.disabled = false;
  if (!r.ok) { sessionStorage.removeItem('akkoord.hello'); toast(r.status === 409 ? uiText('uiIk.de30DagenZijnVoorbij') : uiText('uiIk.terugdraaienLukteNietProbeerHet'), 7000, 'shake'); loadAlerts(); return }
  location.reload(); // your tier in that band changed
}

/** "Dit ben ik niet, stoppen" on an admin's return code: only with a passkey,
 *  password or phrase, proved now (a phone in someone else's hands cannot). */
async function stopRecovery(id: number, b: HTMLButtonElement) {
  b.disabled = true;
  let r = await api('POST', `/api/account/recoveries/${id}/stop`);
  if (r.status === 403 && (r.j as any)?.reauth) {
    if (!await reauth(undefined, uiText('uiIk.omDeTerugzetcodeTeStoppen'))) { b.disabled = false; return }
    r = await api('POST', `/api/account/recoveries/${id}/stop`);
  }
  b.disabled = false;
  toast(r.ok ? uiText('uiIk.gestoptErVerandertNietsAan') : r.status === 409 ? uiText('uiIk.datWasAlAfgerondOf') : r.status === 403 ? uiText('uiIk.stoppenLuktAlleenMetJe') : uiText('uiIk.stoppenLukteNietProbeerHet'), 7000, r.ok ? 'nod' : 'shake');
  loadAlerts();
}

async function stopReclaim(id: number, b: HTMLButtonElement) {
  b.disabled = true;
  const r = await api('POST', `/api/reclaims/${id}/cancel`);
  b.disabled = false;
  toast(r.ok ? uiText('uiIk.gestoptErVerandertNietsAan2') : r.status === 409 ? uiText('uiIk.datWasAlAfgerondOf') : uiText('uiIk.stoppenLukteNietProbeerHet'), 6000, r.ok ? 'nod' : 'shake');
  loadAlerts();
}

const CSS = `
#secAlerts{position:fixed;z-index:60;top:64px;right:12px;width:min(440px,calc(100vw - 24px));display:grid;gap:8px}
#vAdmin>#secAlerts{position:static;width:min(984px,calc(100% - 24px));margin:12px auto 0}
#vAdmin>#secAlerts .secA{box-shadow:none}
#secAlerts[hidden]{display:none}
#secAlerts .secA{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:12px;display:grid;grid-template-columns:22px minmax(0,1fr);gap:6px 10px;box-shadow:0 8px 30px #0003}
#secAlerts .secA.urgent{border-color:var(--acc)}
#secAlerts .secA>.ic{color:var(--accent-text);margin-top:2px}
#secAlerts p{margin:0;overflow-wrap:anywhere}
#secAlerts .row{grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
#secList .grant p{margin:4px 0 0}
#secAlerts button.danger,#secList button.danger{background:var(--action);color:#fff;border-color:var(--action)}
#aSignin #pkList{display:grid;gap:6px}
#reauthDlg details{margin:6px 0}
@media(max-width:700px){#secAlerts{top:auto;bottom:calc(72px + env(safe-area-inset-bottom));left:8px;right:8px;width:auto}}
`;

export function initSecurity() {
  const s = document.createElement('style'); s.textContent = CSS; document.head.append(s);
  new MutationObserver(() => placeBanner()).observe(document.getElementById('vAdmin')!, {attributeFilter:['class']});
  on('me', loadAlerts);
  onLive(e => { if (e.type === 'changed' && (e.topic === 'security' || e.topic === 'bands')) { loadAlerts(); if (document.getElementById('aSignin')?.isConnected && acc) refresh() } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && app.me) loadAlerts() });
}
