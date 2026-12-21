// Signing in without this device (DESIGN §6.3), the signed-in side:
//   - Ik → Account: passkeys (add, list, remove) and a username + password;
//   - re-auth before a credential change (a passkey, the current password or
//     the recovery phrase), when the session did not sign in in the last 10 minutes;
//   - security notices on every device of the person ("Er is een passkey
//     toegevoegd…", a band that wants to move your member: "Dit ben ik niet, stoppen").
import { locale } from './i18n.ts';
import { $, api, app, esc, on, toast, nav, uid, type ApiRes } from './core.ts';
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
const day = (s: number) => new Date(s * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

let methods: { passkeys: boolean; mail_recovery?: boolean } | null = null;
/** Does the server do passkeys (it needs its public address)? */
export async function serverPasskeys() {
  if (!methods) { const r = await api<{ passkeys: boolean }>('GET', '/api/auth/methods', undefined, true); if (!r.ok) return false; methods = r.j }
  return methods.passkeys && passkeysHere();
}

// ---------- re-auth ----------

/** Ask the person to prove it is them (passkey, password or phrase). True when done. */
export async function reauth(acc?: Acc, why = 'Inloggegevens wijzigen mag alleen kort na het inloggen.'): Promise<boolean> {
  if (!acc) { const r = await api<Acc>('GET', '/api/account'); if (!r.ok) return false; acc = r.j }
  const pk = acc.passkeys.length > 0 && await serverPasskeys();
  const back = document.activeElement as HTMLElement | null;
  return new Promise(resolve => {
    const d = document.createElement('dialog'), id = 'dlg' + uid();
    d.className = 'dlg'; d.id = 'reauthDlg'; d.setAttribute('aria-labelledby', id);
    d.innerHTML = `<form method="dialog"><h2 id="${id}">${icon('lock')}<span>Bevestig dat jij het bent</span></h2>
      <p class="small">${esc(why)} Bevestig met ${[pk && 'een passkey', acc!.password && 'je wachtwoord', 'je herstelcode'].filter(Boolean).join(' of ')}.</p>
      ${pk ? `<button type="button" class="pri" data-r="pk">${icon('key')} Met passkey bevestigen</button>` : ''}
      ${acc!.password ? `<label class="dlgf"><span>Huidig wachtwoord</span><input name="pw" type="password" autocomplete="current-password" maxlength="256"></label>` : ''}
      <details${acc!.password ? '' : ' open'}><summary class="small">Met herstelcode</summary><label class="dlgf"><span>Je 12 woorden</span><input name="ph" type="password" autocomplete="off" maxlength="256"></label>
        <p class="small">De code blijft geldig: bevestigen gebruikt hem niet op.</p></details>
      <p class="small" role="alert" data-r="msg"></p>
      <div class="dlga"><button type="button" value="" data-r="no">Annuleren</button><button class="pri" value="ok">Bevestigen</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: boolean) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    const msg = (t: string) => { d.querySelector<HTMLElement>('[data-r=msg]')!.textContent = t };
    const answer = (r: ApiRes<unknown>) => {
      if (r.ok) { end(true); return }
      msg(r.status === 429 ? 'Te veel pogingen. Wacht even.' : 'Dat klopt niet. Probeer het opnieuw.');
    };
    d.querySelector<HTMLButtonElement>('[data-r=no]')!.onclick = () => end(false);
    d.querySelector<HTMLButtonElement>('[data-r=pk]')?.addEventListener('click', async () => {
      const o = await api('POST', '/api/account/reauth/options');
      if (!o.ok) { msg('Passkey bevestigen lukt nu niet.'); return }
      try { answer(await api('POST', '/api/account/reauth/passkey', await getAssertion(o.j))) } catch { msg('Geen passkey gebruikt.') }
    });
    d.querySelector('form')!.onsubmit = async e => {
      e.preventDefault();
      const f = d.querySelector('form')!, pw = (f.elements.namedItem('pw') as HTMLInputElement | null)?.value ?? '', ph = (f.elements.namedItem('ph') as HTMLInputElement).value;
      if (!pw && !ph) { msg(acc!.password ? 'Vul je wachtwoord in.' : 'Vul je herstelcode in.'); return }
      answer(await api('POST', '/api/account/reauth', pw ? { password: pw } : { phrase: ph }));
    };
    d.onclose = () => end(false);
    d.showModal();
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
export const FORGOT = 'Er is geen e-mail, dus een vergeten wachtwoord kan niemand herstellen. Kom dan binnen met een passkey, je herstelcode, een ander ingelogd apparaat, of als laatste met een terugzetcode van de beheerder.';
/** The forgotten-password line: with recovery by e-mail on this server, that way first. */
export const forgot = (none = FORGOT) => methods?.mail_recovery
  ? 'Kom binnen via je e-mail (Account herstellen → Via e-mail), met een passkey, je herstelcode, een ander ingelogd apparaat, of als laatste met een terugzetcode van de beheerder.'
  : none;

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
  const keys = a.passkeys.map(p => `<div class="grant" data-pk="${p.id}"><div><b>${icon('key')} ${esc(p.name || 'Passkey')}</b>
      <span class="small">Toegevoegd ${day(p.created)}${p.synced ? ' · gesynchroniseerd, ook op je nieuwe telefoon' : ' · alleen op dit apparaat'} · ${p.last_used ? 'laatst gebruikt ' + esc(when(p.last_used)) : 'nog niet gebruikt'}</span></div>
      <button class="sm" data-pkrm="${p.id}" aria-label="Passkey ${esc(p.name)} verwijderen">Verwijderen</button></div>`).join('');
  const html = `<p class="small">Telefoon kwijt of een nieuwe computer? Dan kom je terug in je account, met al je bands, met een passkey die meegaat naar je nieuwe telefoon, je gebruikersnaam en wachtwoord, je bevestigde e-mailadres, je herstelcode of een ander ingelogd apparaat. Lukt geen van die, dan kan de beheerder van de server een terugzetcode maken (daarna 72 uur wachten). Een band zet alleen je plek in die band over, nooit je account.</p>
    <div class="accountBox" id="pkBox"><b>Passkeys</b>
      <span class="small">${pk ? 'Een passkey bewaart je apparaat of wachtwoordmanager; inloggen gaat met je vingerafdruk, gezicht of pincode. Voeg er alleen een toe op een apparaat dat van jou is.' : 'Deze browser of server kan (nog) geen passkeys.'}</span>
      <div id="pkList">${keys || '<span class="small">Nog geen passkey.</span>'}</div>
      ${pk ? `<div class="row"><button data-b="pkAdd"${a.passkeys.length ? '' : ' class="pri"'}>${icon('plus')} Passkey toevoegen</button></div>` : ''}</div>
    <form class="accountBox" id="pwForm" autocomplete="on"><b>Gebruikersnaam en wachtwoord</b>
      <span class="small">${a.password ? `Ingesteld als <b>${esc(a.username ?? '')}</b> sinds ${day(a.password)}.` : 'Nog niet ingesteld. Een gebruikersnaam is uniek op deze server; hoofdletters tellen niet.'}</span>
      <div class="field-pair">
        <div class="field"><label for="pwUser">Gebruikersnaam</label><input id="pwUser" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="32" value="${esc(a.username ?? '')}" required></div>
        <div class="field"><label for="pwNew">${a.password ? 'Nieuw wachtwoord' : 'Wachtwoord'}</label><input id="pwNew" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="256" required></div>
      </div>
      <span class="small">Minstens 10 tekens. ${forgot()}</span>
      <div class="row"><button class="pri">${a.password ? 'Wachtwoord wijzigen' : 'Opslaan'}</button>${a.password ? '<button type="button" data-b="pwRm">Verwijderen</button>' : ''}</div>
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
  if (o.status === 409 && (o.j as any)?.recovering) { toast('Er loopt een terugzetcode voor dit account: tot die klaar of gestopt is, kun je geen inlogmanier toevoegen.', 8000, 'shake'); return null }
  if (!o.ok) { toast('Passkey toevoegen lukt nu niet.', 5000, 'shake'); return null }
  let made;
  try { made = await createPasskey(o.j) } catch { toast('Geen passkey gemaakt.'); return null }
  const r = await api<Acc>('POST', '/api/passkeys', { name: deviceName(), ...made });
  if (r.status === 409) { toast('Deze passkey staat er al.'); return null }
  if (!r.ok) { toast('De passkey is niet geaccepteerd.', 5000, 'shake'); return null }
  return r.j;
}

async function addPasskey(b: HTMLButtonElement) {
  if (!acc) return;
  b.disabled = true;
  try {
    const r = await makePasskey(acc);
    if (!r) return;
    toast('Passkey toegevoegd. Je andere apparaten krijgen een melding.', 5000, 'nod');
    acc = r; refresh();
  } finally { b.disabled = false }
}

async function removePasskey(id: number) {
  if (!acc) return;
  const r = await changing(acc, () => api<Acc>('DELETE', '/api/passkeys/' + id));
  if (!r) return;
  toast(r.ok ? 'Passkey verwijderd.' : 'Verwijderen lukte niet.', 4000, r.ok ? 'nod' : 'shake');
  refresh();
}

async function savePassword(f: HTMLFormElement) {
  if (!acc) return;
  const user = $<HTMLInputElement>('pwUser').value.trim(), pw = $<HTMLInputElement>('pwNew').value;
  const msg = (t: string) => { $('pwMsg').textContent = t };
  if (pw.length < 10) { msg('Kies een wachtwoord van minstens 10 tekens.'); return }
  const had = !!acc.password;
  const r = await changing(acc, () => api<any>('PUT', '/api/account/password', { username: user, password: pw }));
  if (!r) return;
  if (r.status === 409 && r.j?.recovering) { msg('Er loopt een terugzetcode voor dit account: tot die klaar of gestopt is, kun je geen inlogmanier toevoegen.'); return }
  if (!r.ok) {
    msg(r.j?.taken ? 'Die gebruikersnaam is al in gebruik.' : r.j?.username ? 'Een gebruikersnaam heeft 3 tot 32 letters, cijfers, punt, streep of liggend streepje.'
      : r.j?.password ? 'Kies een wachtwoord van minstens 10 tekens, dat niet je gebruikersnaam is.' : 'Opslaan lukte niet.');
    return;
  }
  f.reset();
  toast(had ? 'Wachtwoord gewijzigd.' : 'Gebruikersnaam en wachtwoord ingesteld. Je kunt nu overal inloggen.', 5000, 'nod');
  refresh();
}

async function removePassword() {
  if (!acc) return;
  const r = await changing(acc, () => api('DELETE', '/api/account/password'));
  if (!r) return;
  toast(r.ok ? 'Gebruikersnaam en wachtwoord verwijderd.' : 'Verwijderen lukte niet.');
  refresh();
}

/** account.ts delegates clicks and submits in #aSignin here. True when handled. */
export function signinClick(b: HTMLButtonElement): boolean {
  if (b.dataset.b === 'pkAdd') { addPasskey(b); return true }
  if (b.dataset.pkrm) {
    if (b.dataset.armed) { delete b.dataset.armed; removePasskey(+b.dataset.pkrm); return true }
    b.dataset.armed = '1'; b.textContent = 'Echt verwijderen?';
    setTimeout(() => { if (b.dataset.armed) { delete b.dataset.armed; b.textContent = 'Verwijderen' } }, 4000);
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
  const r = a.reclaim, who = esc(r?.member_name ?? ''), band = esc(r?.band ?? 'de band'), due = r?.due ? esc(when(r.due)) : '';
  switch (a.kind) {
    case 'passkey_added': return `Er is een passkey toegevoegd aan je account: “${esc(a.detail)}”. Was jij dit niet? Verwijder hem onder Ik → Instellingen → Account en log onbekende apparaten uit.`;
    case 'passkey_removed': return `Er is een passkey van je account verwijderd: “${esc(a.detail)}”.`;
    case 'password_set': return `Er is een gebruikersnaam en wachtwoord ingesteld voor je account (${esc(a.detail)}).`;
    case 'password_changed': return 'Het wachtwoord van je account is gewijzigd.';
    case 'password_removed': return 'De gebruikersnaam en het wachtwoord van je account zijn verwijderd.';
    case 'accounts_linked': return `Een ander account is met dit account samengevoegd (${esc(a.detail === 'herstelcode' ? 'met de 12 woorden' : a.detail === 'beheer' ? 'door de beheerder' : 'met een koppelcode')}). Alles van beide staat nu hier. Was jij dit niet? Log onbekende apparaten uit onder Ik → Instellingen → Apparaten.`;
    case 'reclaim_target': return r?.state === 'waiting'
      ? `Leden van <b>${band}</b> zetten jouw plek in de band (${who}) over naar een nieuw account, omdat je je toegang kwijt zou zijn. Dat gebeurt ${due}. Alleen ${band} gaat mee; je andere bands, persoonlijke collecties, instellingen, herstelcode, passkeys en wachtwoord blijven van dit account.`
      : `Het overzetten van jouw plek in ${band} ${r?.state === 'done' ? 'is gebeurd' : 'is gestopt'}.`;
    case 'reclaim_peer': return r?.state === 'waiting'
      ? `In een andere band wordt de plek van <b>${who}</b> overgezet naar een nieuw account (${due}), omdat ${who} de toegang kwijt zou zijn. Klopt dat niet, stop het dan. Jullie band verandert er niet door.`
      : `Het overzetten van ${who} in een andere band ${r?.state === 'done' ? 'is gebeurd' : 'is gestopt'}.`;
    case 'reclaim_ask': return r?.asked
      ? `${who} vraagt de plek in <b>${band}</b> terug, vanaf het account waar een andere band de plek van ${who} al naartoe zette. Klopt dat? Keur het goed in Band → Leden; daarna wacht het 72 uur.`
      : `${esc(r?.started_by ?? 'Een lid')} wil ${who} terugkoppelen aan een nieuw account. Kijk in Band → Leden.`;
    case 'reclaim_wait': return `${who} heeft de terugkoppelcode gebruikt. ${due ? 'Op ' + due + ' gaat de plek over.' : ''}`;
    case 'reclaim_new': return `Je hebt de terugkoppelcode gebruikt. ${due ? 'Op ' + due + ' ' : 'Na 72 uur '}krijg je je plek in <b>${band}</b> terug als ${who}.`;
    case 'reclaim_done': return r?.side === 'old' ? `Je plek in <b>${band}</b> (${who}) is overgezet naar een nieuw account. Je andere bands en de rest van je account blijven hier.`
      : r?.side === 'new' ? `Welkom terug in <b>${band}</b> als ${who}. Zat je oude account ook in andere bands? Elke band beslist zelf: vraag je plek terug op de pagina Band.` : `${who} is overgezet naar een nieuw account.`;
    case 'recover_admin': return `${esc(a.detail)} Je ziet het onder Beheer → Accounts → Terugzetcodes en kunt het daar stoppen.`;
    case 'recover_target': { const x = a.recovery; return x?.state === 'waiting'
      ? `Iemand heeft een <b>terugzetcode van de beheerder</b> gebruikt voor dit account. ${x.due ? 'Op ' + esc(when(x.due)) : 'Na 72 uur'} wordt dat nieuwe account met dit account samengevoegd en worden alle apparaten, passkeys, het wachtwoord en de herstelcode van dit account gewist. ${x.credential ? 'Was jij dit niet? Stop het: je bevestigt met je passkey, wachtwoord of herstelcode.' : 'Dit account heeft geen passkey, wachtwoord of herstelcode om het mee te stoppen: neem contact op met de beheerder als jij dit niet was.'}`
      : `De terugzetcode voor dit account ${x?.state === 'done' ? 'is gebruikt: het account is teruggezet' : 'is gestopt'}.` }
    case 'recover_new': { const x = a.recovery; return `Je hebt de terugzetcode gebruikt. ${x?.due ? 'Op ' + esc(when(x.due)) : 'Na 72 uur'} krijg je je account${x?.account_name ? ' (' + esc(x.account_name) + ')' : ''} terug, met al je bands. Het oude account krijgt een melding en kan het alleen stoppen met een passkey, wachtwoord of herstelcode.` }
    case 'recover_done': return 'Je account is teruggezet. De oude apparaten zijn uitgelogd en de oude passkeys, het wachtwoord en de herstelcode werken niet meer. Zorg nu voor een tweede manier om in te loggen.';
    case 'recover_stopped': return `De terugzetcode is gestopt${a.recovery?.ended_how === 'admin' ? ' door de beheerder' : a.recovery?.ended_how === 'old_account' ? ' vanaf het account zelf' : ''}.`;
    case 'second_way_gig': return `Morgen speel je met <b>${esc(a.detail || 'je band')}</b>. Raak je je telefoon kwijt, kom je er dan nog in? Regel nu een tweede manier: een passkey die meegaat naar je nieuwe telefoon, je e-mailadres of je herstelcode.`;
    case 'admin_granted': return `Je account is nu <b>beheerder van deze server</b> (door ${esc(a.detail)}). Was jij dit niet? Vraag een andere beheerder het in te trekken en log onbekende apparaten uit.`;
    case 'admin_revoked': return `Je account is geen beheerder van deze server meer (door ${esc(a.detail)}).`;
    case 'admin_changed': return `Beheer van deze server: ${esc(a.detail)}.`;
    case 'contact_request': return `Nieuw contactverzoek van <b>${esc(a.detail)}</b>. Accepteren, negeren of blokkeren doe je onder Ik → Instellingen → Privacy.`;
    case 'mod_action': return esc(a.detail);
    case 'server_shutdown': return esc(a.detail); // the server stops: the reminders to download (shutdown.go)
    case 'mail_added': return `Er is een e-mailadres bevestigd voor je account (${esc(a.detail)}).`;
    case 'mail_changed': return `Het e-mailadres van je account is gewijzigd (nu ${esc(a.detail)}). Was jij dit niet? Verwijder het onder Ik → Instellingen → Account.`;
    case 'mail_removed': return `Het e-mailadres van je account is verwijderd (${esc(a.detail)}).`;
    case 'mail_recovered': return `Iemand is ingelogd op je account met een herstellink uit je e-mail (${esc(a.detail || 'onbekend apparaat')}). Was jij dit niet? Log dat apparaat uit onder Ik → Instellingen → Apparaten en verwijder of wijzig je e-mailadres.`;
    case 'invites_paused': return 'Je uitnodigingen staan stil tot de beheerder ze hervat. Je account blijft bruikbaar.';
    case 'invites_resumed': return 'Je kunt weer muzikanten uitnodigen (Ik → Uitnodigen).';
    case 'invite_review': return `Nieuwe uitnodigingen van <b>${esc(a.detail)}</b> gaan voorlopig eerst langs beheer. Dat gebeurt automatisch na een paar meldingen over mensen die via jouw link binnenkwamen; je hoeft niets te doen.`;
    case 'memoriam': return a.memoriam?.active
      ? `Leden van <b>${esc(a.memoriam.band)}</b> hebben je op <b>In memoriam</b> gezet: ze denken dat je bent overleden. Je naam en opnames blijven, maar de band vraagt je niets meer. Klopt dat niet? Tot ${esc(day(a.memoriam.until))} kun je het hier terugdraaien.`
      : `In memoriam in <b>${esc(a.memoriam?.band ?? 'een band')}</b> ${a.memoriam?.until ? 'kan niet meer worden teruggedraaid.' : 'is teruggedraaid.'}`;
    case 'reclaim_stopped': return `Het terugkoppelen van ${who} is gestopt${r?.ended_by ? ' door ' + esc(r.ended_by) : r?.ended_how === 'expired' ? ': de code of goedkeuring verliep' : ''}.`;
  }
  return 'Er is iets aan je account veranderd.';
}

const stoppable = (a: Alert) => !!a.reclaim?.can_cancel && a.reclaim.state === 'waiting' && (a.kind === 'reclaim_target' || a.kind === 'reclaim_peer')
  || a.kind === 'memoriam' && !!a.memoriam?.active
  || a.kind === 'recover_target' && !!a.recovery?.can_stop;

function stopLabel(a: Alert) { return a.kind === 'memoriam' ? 'Klopt niet, terugdraaien' : a.kind === 'reclaim_target' || a.kind === 'recover_target' ? 'Dit ben ik niet, stoppen' : 'Klopt niet, stoppen' }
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
    ${a.kind === 'second_way_gig' ? `<button class="pri" data-second-way="1" data-seen="${mine}">Nu regelen</button>` : ''}
    ${a.kind === 'recover_admin' ? `<button data-go="/beheer?tab=mensen" data-seen="${mine}">Naar Beheer</button>` : ''}
    ${a.kind === 'reclaim_done' && a.reclaim?.side === 'new' ? `<button data-go="${a.reclaim.band_slug ? '/b/' + esc(a.reclaim.band_slug) : ''}/band" data-seen="${mine}">Naar Band</button>` : ''}
    ${a.kind === 'reclaim_ask' ? `<button data-go="${a.reclaim?.band_slug ? '/b/' + esc(a.reclaim.band_slug) : ''}/band/leden" data-seen="${mine}">Naar Leden</button>` : ''}
    ${a.kind === 'contact_request' ? `<button class="pri" data-go="/ik/privacy" data-seen="${mine}">Bekijken</button>` : ''}
    ${a.kind === 'mail_recovered' ? `<button class="pri" data-go="/ik/account" data-seen="${mine}">Mijn apparaten</button>` : ''}
    ${rest.length ? `<button data-seen="${[a.id, ...rest.map(x => x.id)].join(',')}" data-all>Alles gezien (${rest.length + 1})</button>` : ''}
    <button data-seen="${mine}">${stop ? 'Later' : 'Gezien'}</button></div></div>`;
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
  const html = alerts.length ? `<h3>Meldingen over je account</h3>` + alerts.map(a => `<div class="grant" data-alert="${a.id}"><div><span class="small">${esc(when(a.at))}${a.mine ? ' · dit apparaat' : ''}</span><p>${alertText(a)}</p></div>
    ${stoppable(a) ? stopButton(a, 'sm ') : ''}</div>`).join('') : '';
  if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html }
}

/** The person undoes an In memoriam mark (only their own devices can). */
async function undoMemoriam(id: number, b: HTMLButtonElement) {
  b.disabled = true;
  // The tier change reloads the page (live), maybe before the answer: say it after the reload.
  const hello = 'Teruggedraaid. Je bent weer gewoon lid van de band.';
  sessionStorage.setItem('akkoord.hello', hello);
  const r = await api('POST', `/api/account/memoriam/${id}/undo`);
  b.disabled = false;
  if (!r.ok) { sessionStorage.removeItem('akkoord.hello'); toast(r.status === 409 ? 'De 30 dagen zijn voorbij. Vraag een lid van de band om je opnieuw uit te nodigen.' : 'Terugdraaien lukte niet. Probeer het opnieuw.', 7000, 'shake'); loadAlerts(); return }
  location.reload(); // your tier in that band changed
}

/** "Dit ben ik niet, stoppen" on an admin's return code: only with a passkey,
 *  password or phrase, proved now (a phone in someone else's hands cannot). */
async function stopRecovery(id: number, b: HTMLButtonElement) {
  b.disabled = true;
  let r = await api('POST', `/api/account/recoveries/${id}/stop`);
  if (r.status === 403 && (r.j as any)?.reauth) {
    if (!await reauth(undefined, 'Om de terugzetcode te stoppen, bevestig je dat jij het bent.')) { b.disabled = false; return }
    r = await api('POST', `/api/account/recoveries/${id}/stop`);
  }
  b.disabled = false;
  toast(r.ok ? 'Gestopt. Er verandert niets aan je account.' : r.status === 409 ? 'Dat was al afgerond of gestopt.' : r.status === 403 ? 'Stoppen lukt alleen met je passkey, wachtwoord of herstelcode.' : 'Stoppen lukte niet. Probeer het opnieuw.', 7000, r.ok ? 'nod' : 'shake');
  loadAlerts();
}

async function stopReclaim(id: number, b: HTMLButtonElement) {
  b.disabled = true;
  const r = await api('POST', `/api/reclaims/${id}/cancel`);
  b.disabled = false;
  toast(r.ok ? 'Gestopt. Er verandert niets aan je account of de band.' : r.status === 409 ? 'Dat was al afgerond of gestopt.' : 'Stoppen lukte niet. Probeer het opnieuw.', 6000, r.ok ? 'nod' : 'shake');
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
#secAlerts button.danger,#secList button.danger{background:var(--acc);color:#fff;border-color:var(--acc)}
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
