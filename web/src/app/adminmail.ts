// Beheer → Server → E-mail (DESIGN §10.15): the operator's own mail server
// (SMTP relay), a test mail, and the uses members can then switch on. The
// password is write-only: the page only knows whether one is set.
import { esc, type ApiRes } from './core.ts';
import { icon } from './icons.ts';

type Fetch = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;
export interface MailStatus {
  rev: number; env: boolean; host: string; port: number; mode: string; user: string; password_set: boolean; from: string; from_name: string;
  configured: boolean; on: boolean; organisers: boolean; notices: boolean; digest: boolean; recovery: boolean; hourly: number; daily: number;
  test_at: number; test_ok: boolean; test_class: string; sent_today: number; failed_today: number; addresses: number; failing: number; links: boolean;
}

/** What a test's outcome class means, in the step that failed. */
export const MAIL_CLASS: Record<string, string> = {
  sent: 'Verzonden', connect: 'Kan de mailserver niet bereiken', tls: 'Beveiligde verbinding mislukt (geen TLS, of het certificaat klopt niet)',
  auth: 'Inloggen geweigerd: controleer gebruiker en wachtwoord', sender: 'Afzender geweigerd: mag dit account met dit adres versturen?',
  recipient: 'Ontvanger geweigerd', temporary: 'Tijdelijk geweigerd: probeer het later opnieuw', timeout: 'Geen antwoord van de mailserver',
  invalid: 'Een instelling klopt niet', limit: 'Limiet bereikt',
};

const MODES: [string, string, number][] = [['starttls', 'STARTTLS (verplicht)', 587], ['tls', 'TLS', 465], ['local', 'Geen: alleen een mailserver op deze machine', 25]];

const mailStyle = `
#admMail{display:grid;gap:10px;container:mail-setup / inline-size}
#admMail h3{margin:0;display:flex;gap:8px;align-items:center}
#admMail form{display:grid;gap:8px}
#admMail .mailgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:8px}
#admMail label{display:grid;gap:2px;font-size:14px}
#admMail input:not([type=checkbox]),#admMail select{min-height:40px;min-width:0}
#admMail .admswitch{display:flex;gap:8px;align-items:flex-start}
#admMail hr{border:0;border-top:1px solid var(--line);margin:4px 0;width:100%}
#admMail .limits{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#admMail .limits input{width:80px}
#admMail fieldset{border:0;padding:0;margin:0;display:grid;gap:6px}
#admMail fieldset[disabled]{opacity:.55}
/* Keep host, mode and port together, with credentials and sender below.
   Wide panels can show both pairs of notification options in one glance. */
@container mail-setup (min-width:940px){
  #admMail .mailgrid{grid-template-columns:repeat(12,minmax(0,1fr));gap:12px;align-items:end}
  #admMail .mailgrid label{grid-column:span 3;min-width:0}
  #admMail .mailgrid label:has([name=host],[name=mode]){grid-column:span 5}
  #admMail .mailgrid label:has([name=port]){grid-column:span 2}
  #admMail .mailgrid :is(input,select){height:44px}
  #admMailUse fieldset{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px}
  #admMailUse fieldset>:not(.admswitch),#admMailUse .admswitch:has([name=on]){grid-column:1/-1}
}
#admMail .maildomain{list-style:none;margin:0;padding:0;display:grid;gap:8px}
#admMail .maildomain code{overflow-wrap:anywhere}
#admMail details summary{cursor:pointer;min-height:32px;display:flex;align-items:center;gap:6px}
#admMail .mailprev{display:grid;gap:6px;margin-top:6px}
#admMail .mailprev iframe{width:100%;max-width:640px;height:760px;border:1px solid var(--line);border-radius:8px;background:#fff7ec}
`;

function state(s: MailStatus) {
  if (!s.configured) return 'Uit';
  if (!s.on) return 'Uitgezet';
  return s.test_ok ? 'Aan' : 'Nog niet getest';
}

let styled = false, previewOpen = false, last: { at: number; html: string } | null = null, domainOut = '', domainSel = '';
const DOMAIN_KIND: Record<string, string> = { spf: 'SPF', dmarc: 'DMARC', dkim: 'DKIM' };
const DOMAIN_STATE: Record<string, [string, string]> = { ok: ['check', 'In orde'], warn: ['warn', 'Kan beter'], missing: ['warn', 'Ontbreekt'], error: ['warn', 'Niet gelukt'] };
interface DomainCheck { kind: string; state: string; record?: string; note: string }
export async function drawMailAdmin(box: HTMLElement, adm: Fetch, saved: (r: ApiRes, ok?: string) => boolean) {
  if (!styled) { styled = true; const st = document.createElement('style'); st.textContent = mailStyle; document.head.append(st) }
  const r = await adm<MailStatus>('GET', '/api/admin/mail');
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML = '<section class="admcard"><p class="small">E-mail laden lukte niet.</p></section>'; return }
  let s = r.j;
  // A redraw of the tab (live admin events) keeps the last test's answer.
  const draw = (result = last && last.at === s.test_at ? last.html : '') => {
    const day = s.test_at ? new Date(s.test_at * 1000).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    const relay = s.env
      ? `<p class="small">${icon('lock')} <b>Ingesteld op de server</b> (-smtp): ${esc(s.host)}:${s.port} · ${esc(MODES.find(m => m[0] === s.mode)?.[1] ?? s.mode)} · afzender ${esc(s.from)}. Wijzigen doe je daar.</p>`
      : `<form id="admMailRelay"><div class="mailgrid">
        <label><span>Mailserver <span data-tip="De server waar Akkoord de mail afgeeft (SMTP), bijvoorbeeld die van je mailprovider of hoster. Akkoord bezorgt nooit zelf rechtstreeks.">${icon('info')}</span></span><input name="host" value="${esc(s.host)}" placeholder="smtp.voorbeeld.nl" autocomplete="off" spellcheck="false"></label>
        <label><span>Beveiliging</span><select name="mode">${MODES.map(([v, l]) => `<option value="${v}"${(s.mode || 'starttls') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label><span>Poort</span><input name="port" type="number" min="1" max="65535" value="${s.port || 587}"></label>
        <label><span>Gebruiker</span><input name="user" value="${esc(s.user)}" autocomplete="off" spellcheck="false"></label>
        <label><span>Wachtwoord</span><input name="password" type="password" autocomplete="new-password" placeholder="${s.password_set ? 'ingesteld · leeg laten om te houden' : ''}"></label>
        <label><span>Afzendernaam</span><input name="from_name" value="${esc(s.from_name || 'Akkoord')}" maxlength="60"></label>
        <label><span>Afzenderadres</span><input name="from" type="email" value="${esc(s.from)}" placeholder="akkoord@voorbeeld.nl"></label></div>
        <p class="small">Het wachtwoord staat in de database en dus in je back-up. Liever niet? Zet de mailserver op de server met <code>-smtp</code> en <code>-smtp-password-file</code>. Zonder versleuteling alleen naar een mailserver op deze machine.</p>
        <div class="admrow"><button class="pri">Opslaan</button></div></form>`;
    box.innerHTML = `<section class="admcard" id="admMail" data-state="${esc(state(s))}"><div class="admrow"><h3 class="grow">${icon('send')} E-mail</h3><span class="admpill${s.configured && s.on && s.test_ok ? '' : ' warn'}">${state(s)}</span></div>
      <p class="small">Akkoord stuurt mail alleen via jouw eigen mailserver, en alleen naar wie daar zelf om vraagt: meldingen per soort, een weekoverzicht en een herstellink. Nooit songteksten of de tekst van berichten.</p>
      ${relay}
      <details id="admMailPreview"${previewOpen ? ' open' : ''}><summary>${icon('eye')} Voorbeeld van een mail</summary>
        <div class="mailprev"><p class="small">Zo ziet een melding eruit, met verzonnen voorbeelden. Elke mail heeft ook een gewone tekstversie; afbeeldingen en lettertypes komen nooit van een andere server.</p><div id="admMailPreviewFrame"></div></div></details>
      ${s.configured ? `<hr><form id="admMailTest"><div class="admrow"><label class="grow"><span>Testmail naar</span><input name="to" type="email" placeholder="jij@voorbeeld.nl"></label><button>Testmail sturen</button></div>
        <p class="small" role="status" id="admMailResult">${result || (s.test_at ? (s.test_ok ? icon('check') + ' Laatste test geslaagd, ' + esc(day) + '. Kijk ook in je spam.' : icon('warn') + ' Laatste test: ' + esc(MAIL_CLASS[s.test_class] ?? s.test_class)) : 'Stuur een testmail om de mailserver te controleren.')}</p></form>
      ${s.links ? '' : `<p class="small">${icon('warn')} Links in mail hebben het adres van deze server nodig: sla op of test vanaf het adres dat leden gebruiken.</p>`}
      <form id="admMailDomain"><div class="admrow"><label class="grow"><span>DKIM-selector (mag leeg) <span data-tip="De naam waaronder je mailprovider de DKIM-sleutel in de DNS zet, zoals 'default' of 's1'. Leeg: alleen SPF en DMARC.">${icon('info')}</span></span><input name="selector" maxlength="63" autocomplete="off" spellcheck="false" value="${esc(domainSel)}"></label><button>Domein controleren</button></div>
        <p class="small">Zoekt in de DNS op of het domein van het afzenderadres (${esc(s.from.split('@')[1] ?? '')}) klaar is voor mail: SPF, DMARC en DKIM. Alleen als je hier tikt; er wordt niets bewaard.</p>
        <div id="admMailDomainOut" role="status">${domainOut}</div></form>` : ''}
      <hr><form id="admMailUse"><fieldset${s.test_ok ? '' : ' disabled'}><b>Gebruik</b>${s.test_ok ? '' : '<span class="small">Kan aan na een geslaagde testmail.</span>'}
        <label class="admswitch"><input type="checkbox" name="notices"${s.notices ? ' checked' : ''}> <span>Meldingen per e-mail<br><span class="small">Leden kiezen zelf welke soorten; alleen wat ze na 15 minuten nog niet zagen.</span></span></label>
        <label class="admswitch"><input type="checkbox" name="organisers"${s.organisers ? ' checked' : ''}> <span>Organisatoren<br><span class="small">Nieuws over een aangevraagde avond, alleen na bevestiging van het adres.</span></span></label>
        <label class="admswitch"><input type="checkbox" name="digest"${s.digest ? ' checked' : ''}> <span>Weekoverzicht<br><span class="small">Maandag 8:00, voor wie het aanzet.</span></span></label>
        <label class="admswitch"><input type="checkbox" name="recovery"${s.recovery ? ' checked' : ''}> <span>Herstellen per e-mail<br><span class="small">Een link die iemand met een bevestigd adres meteen inlogt. Andere apparaten krijgen een melding.</span></span></label>
        <div class="limits small">Hoogstens <input name="hourly" type="number" min="1" max="10000" value="${s.hourly}" aria-label="mails per uur"> mails per uur · <input name="daily" type="number" min="1" max="1000" value="${s.daily}" aria-label="mails per persoon per dag"> per persoon per dag <button class="sm" data-limits>Opslaan</button></div>
        <label class="admswitch"><input type="checkbox" name="on"${s.on ? ' checked' : ''}> <span>E-mail aan<br><span class="small">Uit: er gaat niets meer de deur uit; adressen en keuzes blijven. Ook met <code>akkoord admin set mail off</code>.</span></span></label>
      </fieldset></form>
      <p class="small" id="admMailCounts">Vandaag ${s.sent_today} verstuurd · ${s.failed_today} niet · ${s.addresses} bevestigde adressen${s.failing ? ` · ${s.failing} werken niet` : ''}</p></section>`;
    wire();
  };
  const put = async (body: Record<string, unknown>, ok: string) => {
    const res = await adm<MailStatus>('PUT', '/api/admin/mail', { rev: s.rev, ...body });
    if (res.status === 409 && (res.j as any)?.test) { draw(icon('warn') + ' Stuur eerst een testmail die aankomt.'); return }
    if (res.status === 400 && (res.j as any)?.local) { draw(icon('warn') + ' Zonder versleuteling kan alleen naar een mailserver op deze machine (localhost).'); return }
    if (saved(res, ok)) s = res.j;
    draw();
  };
  const preview = async () => {
    const slot = box.querySelector<HTMLElement>('#admMailPreviewFrame');
    if (!slot || slot.firstChild) return;
    const res = await adm<{ html: string }>('GET', '/api/admin/mail/preview');
    if (!res.ok || !slot.isConnected) { slot.innerHTML = '<p class="small">Voorbeeld laden lukte niet.</p>'; return }
    // Sandboxed, no scripts, no same-origin: the mail renders as a mail client would.
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', '');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.title = 'Voorbeeld van een mail';
    f.srcdoc = res.j.html;
    slot.replaceChildren(f);
  };
  const wire = () => {
    const det = box.querySelector<HTMLDetailsElement>('#admMailPreview');
    det?.addEventListener('toggle', () => { previewOpen = det.open; if (det.open) preview() });
    if (det?.open) preview();
    box.querySelector<HTMLFormElement>('#admMailRelay')?.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target as HTMLFormElement, v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
      const body: Record<string, unknown> = { host: v('host').trim(), mode: v('mode'), port: +v('port') || 0, user: v('user').trim(), from: v('from').trim(), from_name: v('from_name').trim() };
      if (v('password')) body.password = v('password');
      put(body, 'Mailserver opgeslagen. Stuur nu een testmail.');
    });
    box.querySelector<HTMLSelectElement>('#admMailRelay [name=mode]')?.addEventListener('change', e => {
      const port = box.querySelector<HTMLInputElement>('#admMailRelay [name=port]')!;
      port.value = String(MODES.find(m => m[0] === (e.target as HTMLSelectElement).value)?.[2] ?? port.value);
    });
    box.querySelector<HTMLFormElement>('#admMailTest')?.addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target as HTMLFormElement, b = f.querySelector('button')!, out = f.querySelector('#admMailResult')!;
      b.disabled = true; out.textContent = 'Versturen…';
      const res = await adm<{ ok: boolean; class: string; status: MailStatus; invalid?: boolean }>('POST', '/api/admin/mail/test', { to: (f.elements.namedItem('to') as HTMLInputElement).value });
      b.disabled = false;
      if (!res.ok) { out.textContent = res.j?.invalid ? 'Vul een e-mailadres in (of bevestig eerst je eigen adres onder Ik → Instellingen → Account).' : 'Testen lukte niet.'; return }
      s = res.j.status;
      last = { at: s.test_at, html: res.j.ok ? icon('check') + ' Verzonden. Kijk ook in je spam.' : icon('warn') + ' ' + esc(MAIL_CLASS[res.j.class] ?? res.j.class) };
      draw(last.html);
    });
    const use = box.querySelector<HTMLFormElement>('#admMailUse');
    use?.addEventListener('change', e => {
      const t = e.target as HTMLInputElement;
      if (t.type === 'checkbox') put({ [t.name]: t.checked }, t.checked ? 'Aangezet.' : 'Uitgezet.');
    });
    box.querySelector<HTMLFormElement>('#admMailDomain')?.addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target as HTMLFormElement, b = f.querySelector('button')!, out = f.querySelector('#admMailDomainOut')!;
      domainSel = (f.elements.namedItem('selector') as HTMLInputElement).value.trim();
      b.disabled = true; out.textContent = 'Opzoeken…';
      const res = await adm<{ domain: string; checks: DomainCheck[]; invalid?: boolean }>('POST', '/api/admin/mail/domain', { selector: domainSel });
      b.disabled = false;
      domainOut = !res.ok ? `<p class="small">${icon('warn')} ${res.j?.invalid ? 'Een selector is één woord: letters, cijfers, punt, - of _.' : 'Controleren lukte niet.'}</p>`
        : `<ul class="maildomain">${res.j.checks.map(c => { const [ic, label] = DOMAIN_STATE[c.state] ?? ['warn', c.state];
          return `<li data-check="${esc(c.kind)}" data-state="${esc(c.state)}">${icon(ic)} <b>${DOMAIN_KIND[c.kind] ?? esc(c.kind)}: ${label}</b><br><span class="small">${esc(c.note)}</span>${c.record ? `<br><code class="small">${esc(c.record)}</code>` : ''}</li>` }).join('')}</ul>`;
      const now = document.getElementById('admMailDomainOut'); // the tab may have been redrawn meanwhile
      if (now) now.innerHTML = domainOut;
    });
    use?.addEventListener('submit', e => {
      e.preventDefault();
      const v = (n: string) => +(use.elements.namedItem(n) as HTMLInputElement).value;
      put({ hourly: v('hourly'), daily: v('daily') }, 'Limieten opgeslagen.');
    });
  };
  draw();
}
