// Musicians invite musicians (DESIGN §6.4, internal/server/accountinvites.go).
//
// Ik → Uitnodigen (/ik/uitnodigen): "Ken je een muzikant die er nog niet
// is?". Up to three open single-use links (the admin may set another
// number), each with a note for yourself, 14 days valid; a used one comes
// back once that person's probation is over. Below: who you invited and
// who invited you, only for you. On probation, or paused after a moderation
// action of someone you invited, the button gives way to one line saying
// why. This is not a band invite: that stays in Band → Leden.
//
// The link /i/{code} (main.ts links → musicianJoin): who invites you, your
// name, instrument and region (for the Muzikantkaart, which stays off) and
// the 16+ tick; the account is made in no band and lands on Vandaag, where
// "Zo kom je weer binnen" asks for a passkey, a username and password, the
// 12 words or an e-mail address (openWelcomeWays).

import { $, api, app, esc, toast, copy, nav, arm, mascot } from './core.ts';
import { icon } from './icons.ts';
import { makePasskey, setPassword, serverPasskeys, type Acc } from './security.ts';
import { loadRegions, regionOptions } from './regions.ts';
import { openLogin } from './login.ts';

interface Open { ref: string; note?: string; created: number; expires: number }
interface Invitee { name: string; since: number; probation?: number; gone?: boolean }
interface Mine { quota: number; free: number; open: Open[]; invitees: Invitee[]; invited_by?: string; paused?: boolean; probation?: number; frozen?: boolean; no_home?: boolean }

const day = (s: number) => new Date(s * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
const dayLong = (s: number) => new Date(s * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' });

const CSS = `
#ikInvite .ivslots{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
#ikInvite .ivslot{width:14px;height:14px;border-radius:50%;border:2px solid var(--acc);display:inline-block}
#ikInvite .ivslot.used{background:var(--acc)}
#ikInvite .ivrow{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--line)}
#ikInvite .ivrow:first-child{border-top:0}
#ikInvite .ivrow b{overflow-wrap:anywhere}
#ikInvite .ivnew{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end}
#ikInvite .ivnew input{flex:1 1 220px;min-width:0;min-height:44px;font-size:16px}
#ikInvite .ivmade input{width:100%;min-height:44px;font-size:16px}
#ikInvite .ivnote{border-left:3px solid var(--acc);padding:6px 10px;margin:8px 0}
#inbox .mjform{display:grid;gap:8px;margin-top:8px;max-width:420px}
#inbox .mjform input,#inbox .mjform select{min-height:44px;font-size:16px;width:100%}
.wwdlg .wway{display:grid;gap:6px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:8px 0}
.wwdlg .wway.first{border-color:var(--acc)}
.wwdlg .wway b{display:flex;gap:8px;align-items:center}
.wwdlg .wway .row{display:flex;gap:8px;flex-wrap:wrap}
.wwdlg .wway input{min-height:44px;font-size:16px;flex:1 1 180px;min-width:0}
.wwdlg .wwok{display:flex;gap:6px;align-items:center}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

// ---------- Ik → Uitnodigen ----------

/** The pane (made once, next to the others; ik.ts shows it). */
export function invitePane(): HTMLElement {
  let s = document.getElementById('ikInvite');
  if (!s) {
    s = document.createElement('section');
    s.id = 'ikInvite'; s.className = 'ikpane'; s.hidden = true;
    $('ikCard').after(s);
  }
  return s;
}

let made: { url: string; note: string } | null = null; // the link just made: its code is shown only now

export async function showInvites(el: HTMLElement) {
  style();
  const r = await api<{ invites: Mine; server_paused?: boolean; message?: string }>('GET', '/api/me/uitnodigingen');
  if (!r.ok) { el.innerHTML = `<p class="small">Uitnodigen lukt nu niet.</p>`; return }
  const m = r.j.invites, used = m.quota - m.free;
  const slots = Array.from({ length: m.quota }, (_, i) => `<span class="ivslot${i < used ? ' used' : ''}"></span>`).join('');
  // Why you cannot invite now, in the order you could act on it.
  const why = m.no_home ? 'Uitnodigen kan zodra je bent toegelaten.'
    : m.probation ? `Uitnodigen kan vanaf ${dayLong(m.probation)}. Je proeftijd duurt 14 dagen.`
    : m.paused ? 'Je uitnodigingen staan stil tot de beheerder heeft gekeken. Iemand die jij uitnodigde kreeg een maatregel.'
    : m.frozen ? 'Je berichten in gedeelde plekken zijn bevroren; uitnodigen kan dan ook niet.'
    : r.j.server_paused ? 'Nieuwe uitnodigingen maken staat op deze server even stil.' + (r.j.message ? ` Bericht van de beheerder: “${esc(r.j.message)}”` : '')
    : m.quota === 0 ? 'Op deze server kun je (nog) geen muzikanten uitnodigen.' : '';
  const can = !why && m.free > 0;
  el.innerHTML = `<h2>${icon('users')} Uitnodigen</h2>
    <p>Ken je een muzikant die er nog niet is? Nodig hem of haar uit. Het geeft geen toegang tot je band.</p>
    ${made ? `<div class="accountBox ivmade" id="ivMade"><b>${icon('check')} Uitnodiging gemaakt${made.note ? ' · ' + esc(made.note) : ''}</b>
      <input readonly aria-label="Uitnodigingslink" value="${esc(made.url)}">
      <span class="small">Eén keer te gebruiken, 14 dagen geldig. Je ziet de link alleen nu: kwijt? Trek hem in en maak een nieuwe.</span>
      <div class="row">${'share' in navigator ? `<button class="pri" data-iv="share">${icon('share')} Delen</button>` : ''}<button data-iv="copy"${'share' in navigator ? '' : ' class="pri"'}>${icon('copy')} Kopiëren</button></div></div>` : ''}
    <div class="accountBox"><b>Je open uitnodigingen</b>
      <span class="ivslots" aria-label="${used} van ${m.quota} in gebruik">${slots} <span class="small">${m.free} van ${m.quota} vrij</span></span>
      ${why ? `<p class="ivnote" data-iv="why">${why}</p>`
        : can ? `<form class="ivnew" id="ivNew"><label class="field" style="flex:1 1 220px"><span>Notitie voor jezelf (optioneel)</span><input id="ivNote" maxlength="60" placeholder="voor Femke, gitaar" autocomplete="off"></label>
          <button class="pri">${icon('plus')} Uitnodiging maken</button></form>`
        : `<p class="small" data-iv="full">Alle uitnodigingen zijn in gebruik. Een gebruikte komt terug zodra die muzikant zijn proeftijd voorbij is; een open link kun je intrekken.</p>`}
      <div id="ivOpen">${m.open.map(o => `<div class="ivrow" data-ref="${esc(o.ref)}"><span><b>${esc(o.note || 'Uitnodiging')}</b><br><span class="small">Gemaakt ${day(o.created)} · geldig tot ${day(o.expires)}</span></span>
        <button class="sm" data-iv="revoke" data-ref="${esc(o.ref)}">${icon('x')} Intrekken</button></div>`).join('')}</div></div>
    <div class="accountBox"><b>Wie jij uitnodigde</b>
      ${m.invitees.length ? m.invitees.map(v => `<div class="ivrow"><span><b>${esc(v.name || 'Muzikant')}</b></span><span class="small">${v.gone ? 'account verwijderd' : v.probation ? `nog in proeftijd (tot ${day(v.probation)})` : `binnen sinds ${day(v.since)}`}</span></div>`).join('')
        : '<span class="small">Nog niemand.</span>'}
      <span class="small">Alleen jij ziet dit.</span></div>
    ${m.invited_by ? `<p class="small" data-iv="by">${icon('user')} Jij bent binnengekomen via <b>${esc(m.invited_by)}</b>.</p>` : ''}`;
  el.querySelector<HTMLFormElement>('#ivNew')?.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement, b = f.querySelector('button')!;
    const note = $<HTMLInputElement>('ivNote').value.trim();
    b.disabled = true;
    const c = await api<{ path: string }>('POST', '/api/me/uitnodigingen', { note });
    b.disabled = false;
    if (!c.ok) {
      toast(c.status === 409 ? 'Alle uitnodigingen zijn in gebruik.' : c.status === 429 ? 'Je hebt vandaag al veel uitnodigingen gemaakt. Probeer het morgen.' : c.j?.message ?? 'Uitnodiging maken lukte niet.', 6000, 'shake');
      return;
    }
    made = { url: location.origin + c.j.path, note };
    mascot('nod');
    await showInvites(el);
    el.querySelector<HTMLButtonElement>('#ivMade .pri')?.focus();
  });
  el.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-iv]');
    if (!b) return;
    if (b.dataset.iv === 'copy' && made) { b.innerHTML = (await copy(made.url)) ? `${icon('check')} Gekopieerd` : 'Selecteer de link en kopieer hem'; return }
    if (b.dataset.iv === 'share' && made) {
      try { await navigator.share({ title: 'Akkoord', text: 'Ik nodig je uit op Akkoord, een plek voor muzikanten.', url: made.url }) } catch { /* cancelled */ }
      return;
    }
    if (b.dataset.iv === 'revoke') {
      arm(b, 'Echt intrekken?', async () => {
        const d = await api('DELETE', '/api/me/uitnodigingen/' + encodeURIComponent(b.dataset.ref!));
        toast(d.ok ? 'Ingetrokken. Die link werkt niet meer.' : 'Intrekken lukte niet.', 4000, d.ok ? 'nod' : 'shake');
        if (d.ok && made) made = null;
        await showInvites(el);
      });
    }
  };
}

// ---------- the link: /i/{code} ----------

type Banner = (html: string, buttons: [string, () => void][], input?: boolean, age?: boolean) => void;
interface Info { musician: true; inviter: string; expires: number }

/** The page of a musician invite (main.ts links). welcome: after signing up. */
export async function musicianJoin(tok: string, info: Info, banner: Banner, leave: () => void, welcome: (me: any) => void) {
  style();
  const who = esc(info.inviter || 'Een muzikant');
  if (app.me) { // a musician invite never merges accounts or moves a member
    banner(`${who} nodigt iemand uit op Akkoord. Je hebt al een account, dus er verandert niets. Stuur de link terug als hij voor iemand anders was.`, [['Sluiten', leave]]);
    return;
  }
  await loadRegions();
  const insts = ['gitaar', 'basgitaar', 'drums', 'toetsen', 'zang', 'blazers', 'strijkers', 'anders'];
  banner(`<span><b>${who} nodigt je uit op Akkoord</b>, een plek alleen voor muzikanten. Je komt binnen zonder band: je vindt er bands, invalwerk en andere muzikanten.</span>
    <span class="mjform" id="mjForm">
      <label class="field"><span>Je naam</span><input id="mjName" maxlength="40" autocomplete="name" required></label>
      <label class="field"><span>Je instrument (optioneel)</span><select id="mjInst"><option value="">Kies later</option>${insts.map(x => `<option>${x}</option>`).join('')}</select></label>
      <label class="field"><span>Je regio (optioneel)</span><select id="mjRegion">${regionOptions('', 'Kies later')}</select></label>
      <span class="small">Je naam, instrument en regio komen op je Muzikantkaart, die nog uit staat.</span>
    </span>`, [['Account maken', go], ['Ik heb al een account. Inloggen', () => { leave(); openLogin() }]], false, true);
  $('mjName').focus();
  $('mjName').onkeydown = e => { if (e.key === 'Enter') go() };
  let sending = false;
  async function go() {
    const name = $<HTMLInputElement>('mjName').value.trim();
    if (!name) { $('mjName').focus(); return }
    if (!$<HTMLInputElement>('inbAgeBox').checked) { $('inbAgeBox').focus(); toast('Vink aan dat je 16 jaar of ouder bent (zie Onze afspraken).', 6000, 'shake'); return }
    if (sending) return;
    sending = true;
    const inst = $<HTMLSelectElement>('mjInst').value, region = $<HTMLSelectElement>('mjRegion').value;
    const r = await api('POST', '/api/join', { token: tok, name, instruments: inst ? [inst] : [], region, age16: true });
    sending = false;
    if (r.ok) { welcome(r.j); return }
    const msg = r.status === 423 ? 'Aanmelden staat op deze server even stil. Probeer het later met dezelfde link.' + (r.j?.message ? ` Bericht van de beheerder: “${esc(r.j.message)}”` : '')
      : r.status === 409 ? 'Dit apparaat is al ingelogd: er verandert niets.'
      : r.status === 429 ? 'Te veel pogingen. Probeer het over een minuut opnieuw.'
      : r.status === 404 ? 'Deze uitnodiging is al gebruikt, ingetrokken of verlopen. Vraag om een nieuwe.'
      : !r.status || r.status >= 500 ? 'Geen verbinding. Probeer het opnieuw.' : 'Dat lukte niet. Controleer je naam.';
    toast(msg, 8000, 'shake');
  }
}

// ---------- "Zo kom je weer binnen" ----------

const WELCOME = 'akkoord.musicianWelcome';
/** Called right before the page reloads into the new account. */
export function markWelcome() { try { sessionStorage.setItem(WELCOME, '1') } catch { /* private mode */ } }
/** On start (main.ts): the newcomer's sheet, once. */
export function welcomeDue(): boolean {
  try { if (sessionStorage.getItem(WELCOME)) { sessionStorage.removeItem(WELCOME); return true } } catch { /* private mode */ }
  return false;
}

/** One step right after signing up: how you will sign in again, so there is
 *  never a second account to merge later. A passkey first (a phone keeps it
 *  in its password manager), then a username and password, then the 12
 *  words, and an e-mail address when the server sends mail. */
export async function openWelcomeWays() {
  if (!app.me) return;
  style();
  const [ar, mr, pk] = await Promise.all([api<Acc>('GET', '/api/account'), api<{ available: boolean; address?: string; verified?: boolean }>('GET', '/api/mail', undefined, true), serverPasskeys()]);
  if (!ar.ok) return;
  let a = ar.j;
  const mail = mr.ok && mr.j.available ? mr.j : null;
  document.getElementById('welcomeWays')?.remove();
  const d = document.createElement('dialog');
  d.className = 'dlg wwdlg'; d.id = 'welcomeWays'; d.setAttribute('aria-labelledby', 'wwH');
  d.innerHTML = `<form method="dialog"><h2 id="wwH">${icon('key')}<span>Zo kom je weer binnen</span></h2>
    <p class="small">Welkom, ${esc(app.me.name)}. Kies hoe je later weer inlogt, op deze telefoon of een andere. Zo raak je je account nooit kwijt.</p>
    ${pk ? `<div class="wway first"><b>${icon('key')} Passkey</b><span class="small">Met je gezicht, vingerafdruk of pincode. Je telefoon bewaart hem.</span>
      <div class="row"><button type="button" class="pri" data-ww="passkey">${icon('key')} Passkey maken</button></div></div>` : ''}
    <div class="wway${pk ? '' : ' first'}"><b>${icon('lock')} Gebruikersnaam en wachtwoord</b>
      <div class="row"><input id="wwUser" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="32" placeholder="Gebruikersnaam" aria-label="Gebruikersnaam">
      <input id="wwPw" type="password" autocomplete="new-password" minlength="10" maxlength="256" placeholder="Wachtwoord (min. 10 tekens)" aria-label="Wachtwoord"></div>
      <div class="row"><button type="button" data-ww="password">Opslaan</button></div></div>
    <div class="wway"><b>${icon('key')} Herstelcode (12 woorden)</b><span class="small">Twaalf woorden om op te schrijven. Werkt altijd.</span>
      <div class="row"><button type="button" data-ww="phrase">Herstelcode maken</button></div></div>
    ${mail ? `<div class="wway"><b>${icon('send')} E-mailadres</b><span class="small">Met een link in je mail kom je weer binnen.</span>
      <div class="row"><input type="email" id="wwMail" autocomplete="email" placeholder="naam@voorbeeld.nl" aria-label="Je e-mailadres"><button type="button" data-ww="mail">Link sturen</button></div></div>` : ''}
    <p class="small" role="status" id="wwMsg"></p>
    <div class="dlga"><button type="button" data-ww="later">Later</button></div></form>`;
  document.body.append(d);
  const msg = (t: string, ok = false) => { const m = $('wwMsg'); m.innerHTML = ok ? `<span class="wwok">${icon('check')} ${esc(t)}</span>` : esc(t) };
  const done = () => { const l = d.querySelector<HTMLButtonElement>('[data-ww=later]')!; l.textContent = 'Klaar'; l.classList.add('pri') };
  d.onclose = () => d.remove();
  d.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ww]');
    if (!b) return;
    const what = b.dataset.ww;
    if (what === 'later') { d.close(); return }
    if (what === 'phrase') { d.close(); nav('/ik/account'); return }
    b.disabled = true;
    try {
      if (what === 'passkey') {
        const next = await makePasskey(a);
        if (next) { a = next; msg('Passkey gemaakt. Je kunt er voortaan mee inloggen.', true); done() }
      } else if (what === 'password') {
        const err = await setPassword(a, $<HTMLInputElement>('wwUser').value.trim(), $<HTMLInputElement>('wwPw').value);
        if (err) msg(err); else { msg('Gebruikersnaam en wachtwoord ingesteld. Je kunt nu overal inloggen.', true); done() }
      } else if (what === 'mail') {
        const v = $<HTMLInputElement>('wwMail').value.trim();
        if (!v.includes('@')) { msg('Vul je e-mailadres in.'); return }
        const r = await api('PUT', '/api/mail/address', { address: v });
        msg(r.ok ? `We stuurden een link naar ${v}. Tik erop om je adres te bevestigen.` : r.status === 429 ? 'Te veel pogingen. Probeer het later.' : 'Dat adres lukte niet. Controleer het.', r.ok);
      }
    } finally { b.disabled = false }
  });
  d.showModal();
}
