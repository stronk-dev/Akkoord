// A second way in, and getting the account back (DESIGN §6.3).
//
// openSecondWay: "Kom je er ook in als je telefoon kwijt is?". Akkoord asks it
// right after someone joins a band (main.ts welcome), on the evening before
// their first gig (a notice and push, store.GigEveCandidates, and the Vandaag
// row) and from Ik → Account. One sheet, in the order that works for most
// people: a synced passkey first (the phone keeps it in iCloud Keychain or
// Google Password Manager, so it is on the next phone too), then the e-mail
// address (when the server sends mail), then the 12 words. Only what still
// works without this device counts (store.SecondWay).
//
// openReturn: "Ik had al een account", from a fresh account (say tonight's
// invite after a stolen phone): prove the earlier account with its passkey,
// password, e-mail link or 12 words, and this account folds into it (both
// keep everything; the two seats in one band become one). An admin's return
// code goes here too when signed in.
import { t as labelText } from './i18n.ts';
import { formDialog, $, api, app, esc, nav, toast, uid, type Me } from './core.ts';
import { icon } from './icons.ts';
import { makePasskey, serverPasskeys, when, type Acc, type Recovery } from './security.ts';
import { getAssertion } from './passkey.ts';
import { phraseWords } from './recoverywords.ts';

interface MailState { available: boolean; address?: string; verified?: boolean }

// "Later" on this device: the joining sheet waits two weeks before it asks
// again here (the evening-before-the-gig notice still comes).
const LATER = 'akkoord.secondWayLater', LATER_DAYS = 14;
const laterRecently = () => { try { return Date.now() - Number(localStorage.getItem(LATER) || 0) < LATER_DAYS * 864e5 } catch { return false } };
const later = () => { try { localStorage.setItem(LATER, String(Date.now())) } catch { /* private mode */ } };

const CSS = `
.swdlg{max-width:min(520px,calc(100vw - 24px))}
.swdlg .swway{display:grid;gap:6px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:8px 0}
.swdlg .swway.first{border-color:var(--acc)}
.swdlg .swway b{display:flex;gap:8px;align-items:center}
.swdlg .swway .row{display:flex;gap:8px;flex-wrap:wrap}
.swdlg .swway input{min-height:44px;font-size:16px;flex:1 1 200px;min-width:0}
.swdlg .swok{color:var(--ok,#2a7a3b);display:flex;gap:6px;align-items:center}
.swdlg .swfoot{display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap;align-items:center;margin-top:8px}
.swdlg .swfoot .lnk{background:none;border:0;color:var(--accent-text);text-decoration:underline;padding:6px 0;min-height:44px}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

function dialog(id: string, title: string, ic: string, body: string): HTMLDialogElement {
  style();
  document.getElementById(id)?.remove();
  const { dialog: d, show: showForm } = formDialog('ask'), h = 'dlg' + uid();
  d.className = 'dlg swdlg'; d.id = id; d.setAttribute('aria-labelledby', h);
  d.innerHTML = `<form method="dialog"><h2 id="${h}">${icon(ic)}<span>${esc(title)}</span></h2>${body}</form>`;
  document.body.append(d);
  d.onclose = () => d.remove();
  showForm();
  return d;
}

const wayLine = (a: Acc) => {
  const w = a.second_way;
  if (!w) return '';
  const have = [w.synced && 'een passkey die meegaat naar je nieuwe telefoon', w.password && 'een wachtwoord', w.mail && 'je bevestigde e-mailadres', w.devices > 0 && (w.devices === 1 ? 'een ander apparaat' : `${w.devices} andere apparaten`)].filter(Boolean);
  return have.length ? `<p class="swok" data-sw="ok">${icon('check')} In orde: je komt er ook in met ${have.join(', ')}.</p>`
    : a.passkeys.length ? `<p class="small" data-sw="device-only">Je passkey staat alleen op dit apparaat: raak je het kwijt, dan is hij ook weg.</p>` : '';
};

/** "Kom je er ook in als je telefoon kwijt is?" (reason: when it is asked). */
export async function openSecondWay(reason: 'join' | 'gig' | 'row' = 'row') {
  if (!app.me) return;
  const [ar, mr, pk] = await Promise.all([api<Acc>('GET', '/api/account'), api<MailState>('GET', '/api/mail', undefined, true), serverPasskeys()]);
  if (!ar.ok) return;
  const a = ar.j, mail = mr.ok && mr.j.available ? mr.j : null;
  const lead = reason === 'join' ? `Welkom${app.me.workspace?.name ? ' bij ' + esc(app.me.workspace.name) : ''}. Nu je erin zit: zorg dat je er ook in komt als deze telefoon kwijt, stuk of gestolen is.`
    : reason === 'gig' ? 'Je eerste optreden komt eraan. Raak je je telefoon kwijt, dan wil je er morgen nog in kunnen.'
    : 'Raak je dit apparaat kwijt, dan kom je met een van deze manieren terug in je account, met al je bands.';
  const d = dialog('secondWay', 'Kom je er ook in als je telefoon kwijt is?', 'lock', `
    <p class="small">${lead}</p>
    <div id="swState">${wayLine(a)}</div>
    ${pk ? `<div class="swway first" id="swPasskey"><b>${icon('key')} Passkey</b>
      <span class="small">Met je gezicht, vingerafdruk of pincode. Je telefoon bewaart hem in de iCloud-sleutelhanger of Google Wachtwoordmanager, dus hij staat ook op je nieuwe telefoon.</span>
      <div class="row"><button type="button" class="pri" data-sw="passkey">${icon('key')} Passkey maken</button></div></div>` : ''}
    ${mail ? `<div class="swway${pk ? '' : ' first'}" id="swMail"><b>${icon('send')} E-mailadres</b>
      ${mail.verified ? `<span class="swok">${icon('check')} Bevestigd: ${esc(mail.address)}</span>`
        : `<span class="small">Met een link in je mail log je weer in. We sturen alleen meldingen als je dat zelf aanzet.</span>
      <div class="row"><input type="email" id="swAddress" autocomplete="email" placeholder="naam@voorbeeld.nl" value="${esc(mail.address ?? '')}" aria-label="Je e-mailadres"><button type="button" data-sw="mail">Link sturen</button></div>`}</div>` : ''}
    <div class="swway${pk || mail ? '' : ' first'}" id="swPhrase"><b>${icon('key')} Herstelcode (12 woorden)</b>
      <span class="small">${a.recovery ? 'Je hebt er een. Bewaar hem op papier of in je wachtwoordmanager.' : 'Twaalf woorden die je opschrijft of bewaart. Werkt altijd, ook zonder e-mail of telefoon.'}</span>
      <div class="row"><button type="button" data-sw="phrase">${a.recovery ? 'Nieuwe herstelcode maken' : 'Herstelcode maken'}</button></div></div>
    <p class="small" role="status" data-sw="msg"></p>
    <div class="swfoot"><button type="button" class="lnk" data-sw="return">Ik had al een account</button><button type="button" value="" data-sw="later">${a.second_way?.ok ? labelText('runband.finish') : 'Later'}</button></div>`);
  const msg = (t: string) => { d.querySelector<HTMLElement>('[data-sw=msg]')!.textContent = t };
  d.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sw]');
    if (!b) return;
    const what = b.dataset.sw;
    if (what === 'later') { if (!d.querySelector('#swState .swok')) later(); d.close(); return }
    if (what === 'phrase') { d.close(); nav('/ik/account'); return } // the Account group with the 12 words, as Ik's other links
    if (what === 'return') { d.close(); openReturn(); return }
    if (what === 'passkey') {
      b.disabled = true;
      const next = await makePasskey(a);
      b.disabled = false;
      if (!next) return;
      const synced = next.passkeys.some(p => p.synced);
      const r = await api<Acc>('GET', '/api/account');
      if (r.ok) $('swState').innerHTML = wayLine(r.j);
      msg(synced ? 'Passkey gemaakt. Die gaat mee naar je nieuwe telefoon.' : 'Passkey gemaakt, maar die staat alleen op dit apparaat. Kies er ook een van hieronder.');
      if (synced) d.querySelector('[data-sw=later]')!.textContent = labelText('runband.finish');
      return;
    }
    if (what === 'mail') {
      const v = (d.querySelector<HTMLInputElement>('#swAddress')?.value ?? '').trim();
      if (!v.includes('@')) { msg('Vul je e-mailadres in.'); return }
      b.disabled = true;
      const r = await api('PUT', '/api/mail/address', { address: v });
      b.disabled = false;
      msg(r.ok ? `We stuurden een link naar ${v}. Tik erop om je adres te bevestigen; dan telt het.` : r.status === 429 ? 'Te veel pogingen. Probeer het later.' : 'Dat adres lukte niet. Controleer het.');
    }
  });
}

// ---------- "Ik had al een account" ----------

/** Fold this (fresh) account into the earlier one the person proves. */
export async function openReturn() {
  if (!app.me) return;
  const [pk, mr] = await Promise.all([serverPasskeys(), api<MailState>('GET', '/api/auth/methods', undefined, true)]);
  const mailOn = mr.ok && !!(mr.j as any).mail_recovery;
  const d = dialog('returnDlg', 'Ik had al een account', 'link', `
    <p class="small">Telefoon kwijt en net opnieuw binnengekomen, bijvoorbeeld met een nieuwe uitnodiging? Log hier in op je oude account. Dit nieuwe account gaat erin op: alles van beide blijft, en in een band waar je twee keer in staat, worden de twee plekken één.</p>
    ${pk ? `<div class="swway first"><b>${icon('key')} Passkey van je oude account</b><span class="small">Een passkey die je telefoon heeft gesynchroniseerd, of een op een ander apparaat.</span>
      <div class="row"><button type="button" class="pri" data-rt="passkey">${icon('key')} Met passkey</button></div></div>` : ''}
    ${mailOn ? `<div class="swway"><b>${icon('send')} E-mail</b><span class="small">We sturen een link naar het bevestigde adres van je oude account. Open hem op dit apparaat en kies <i>samenvoegen</i>.</span>
      <div class="row"><input type="email" id="rtMail" autocomplete="email" aria-label="E-mailadres van je oude account"><button type="button" data-rt="mail">Link sturen</button></div></div>` : ''}
    <div class="swway"><b>${icon('key')} Herstelcode (12 woorden)</b><span class="small">De woorden van je oude account. Daarna zijn je oude apparaten, passkeys en wachtwoord eruit (tegen een dief); maak meteen een nieuwe herstelcode.</span>
      <div class="row"><input id="rtWords" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="De 12 woorden van je oude account"><button type="button" data-rt="phrase">Terughalen</button></div></div>
    <details class="swway"><summary><b>${icon('lock')} Gebruikersnaam en wachtwoord</b></summary>
      <div class="row"><input id="rtUser" autocomplete="username" autocapitalize="off" spellcheck="false" aria-label="Gebruikersnaam"><input id="rtPass" type="password" autocomplete="current-password" aria-label="Wachtwoord"><button type="button" data-rt="password">Terughalen</button></div></details>
    <details class="swway"><summary><b>${icon('user')} Code van de beheerder</b></summary>
      <span class="small">Lukt niets hiervan? De beheerder van deze server kan een terugzetcode maken. Daarna wacht het 72 uur; je oude account krijgt een melding.</span>
      <div class="row"><input id="rtCode" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="K7QM-3XPA-H4KD" aria-label="Terugzetcode"><button type="button" data-rt="code">Code gebruiken</button></div></details>
    <p class="small" role="status" data-rt="msg"></p>
    <div class="swfoot"><span></span><button type="button" value="">Sluiten</button></div>`);
  const msg = (t: string) => { d.querySelector<HTMLElement>('[data-rt=msg]')!.textContent = t };
  const done = (me: Me) => {
    d.close();
    sessionStorage.setItem('akkoord.hello', `Welkom terug, ${me.name}. Je nieuwe account is samengevoegd met je oude.`);
    location.assign(me.workspace?.slug ? '/b/' + me.workspace.slug + '/' : '/');
  };
  const answer = (r: { ok: boolean; status: number; j: any }) => {
    if (r.ok) { done(r.j); return }
    msg(r.status === 409 && r.j?.self ? 'Dat is dit account al.' : r.status === 429 ? 'Te veel pogingen. Wacht even.' : r.status === 404 || r.status === 403 ? 'Dat klopt niet. Controleer het en probeer opnieuw.' : 'Dat lukte niet. Probeer het opnieuw.');
  };
  d.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-rt]');
    if (!b || b.dataset.rt === 'msg') return;
    b.disabled = true;
    try {
      switch (b.dataset.rt) {
        case 'passkey': {
          const o = await api('POST', '/api/account/return/options');
          if (!o.ok) { msg('Passkey lukt nu niet.'); return }
          let a;
          try { a = await getAssertion(o.j) } catch { msg('Geen passkey gebruikt.'); return }
          answer(await api<Me>('POST', '/api/account/return/passkey', a));
          return;
        }
        case 'phrase': {
          const w = phraseWords($<HTMLInputElement>('rtWords').value);
          if (w.length !== 12) { msg('Vul alle 12 woorden in.'); return }
          answer(await api<Me>('POST', '/api/account/return', { phrase: w.join(' ') }));
          return;
        }
        case 'password':
          answer(await api<Me>('POST', '/api/account/return', { username: $<HTMLInputElement>('rtUser').value, password: $<HTMLInputElement>('rtPass').value }));
          return;
        case 'mail': {
          const v = $<HTMLInputElement>('rtMail').value.trim();
          if (!v.includes('@')) { msg('Vul het e-mailadres van je oude account in.'); return }
          const r = await api('POST', '/api/mail/recover', { address: v });
          msg(r.ok || r.status === 202 ? 'Als dat adres bij een account hoort, staat er nu een link in je mail (30 minuten geldig). Open hem op dit apparaat en kies “samenvoegen”.' : 'Versturen lukte niet. Probeer het later.');
          return;
        }
        case 'code': {
          const r = await api<{ ticket: string; recovery?: Recovery }>('POST', '/api/reclaim/redeem', { code: $<HTMLInputElement>('rtCode').value });
          if (!r.ok || !r.j.recovery) { msg(r.status === 429 ? 'Te veel pogingen. Wacht even.' : r.status === 409 ? 'Met die code kan dit account niet.' : 'Die code klopt niet of is verlopen.'); return }
          msg(`Code gebruikt. ${r.j.recovery.due ? 'Op ' + when(r.j.recovery.due) : 'Na 72 uur'} wordt dit account samengevoegd met je oude account. Je oude account krijgt nu een melding.`);
          return;
        }
      }
    } finally { b.disabled = false }
  });
}

/** main.ts: after joining a band, ask once when there is no second way in yet. */
export async function afterJoin() {
  if (laterRecently()) return;
  document.body.dataset.secondWay = 'asking';
  const r = await api<Acc>('GET', '/api/account', undefined, true);
  const ask = r.ok && !r.j.second_way?.ok && !r.j.recovering;
  if (ask) await openSecondWay('join');
  document.body.dataset.secondWay = ask ? 'asked' : 'fine';
}
