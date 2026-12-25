import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Beheer → Server → E-mail (DESIGN §10.15): the operator's own mail server
// (SMTP relay), a test mail, and the uses members can then switch on. The
// password is write-only: the page only knows whether one is set.
import { esc, type ApiRes } from './core.ts';
import { icon } from './icons.ts';

type Fetch = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;
export interface MailStatus {
  rev: number; env: boolean; host: string; port: number; mode: string; user: string; password_set: boolean; from: string; from_name: string;
  configured: boolean; on: boolean; organisers: boolean; fans: boolean; notices: boolean; digest: boolean; recovery: boolean; hourly: number; daily: number;
  test_at: number; test_ok: boolean; test_class: string; sent_today: number; failed_today: number; addresses: number; failing: number; links: boolean; relay_failing?: string; key_lost?: boolean;
}

/** What a test's outcome class means, in the step that failed. */
export const MAIL_CLASS: Record<string, string> = uiTable(() => ({
  sent: uiText('uiBeheer.verzonden'), connect: uiText('uiBeheer.kanDeMailserverNietBereiken'), tls: uiText('uiBeheer.beveiligdeVerbindingMisluktGeenTLS'),
  auth: uiText('uiBeheer.inloggenGeweigerdControleerGebruikerEn'), sender: uiText('uiBeheer.afzenderGeweigerdMagDitAccount'),
  recipient: uiText('uiBeheer.ontvangerGeweigerd'), temporary: uiText('uiBeheer.tijdelijkGeweigerdProbeerHetLater'), timeout: uiText('uiBeheer.geenAntwoordVanDeMailserver'),
  invalid: uiText('copy.invalidSetting'), limit: uiText('uiBeheer.limietBereikt'),
}));

const MODES: [string, string, number][] = uiTable(() => ([['starttls', uiText('uiBeheer.starttlsVerplicht'), 587], ['tls', 'TLS', 465], ['local', uiText('uiBeheer.geenAlleenEenMailserverOp'), 25]]));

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
  if (!s.configured) return uiText('firstday.off');
  if (!s.on) return 'Uitgezet';
  return s.test_ok ? uiText('common.on') : uiText('uiBeheer.nogNietGetest');
}

let styled = false, previewOpen = false, last: { at: number; html: string } | null = null, domainOut = '', domainSel = '';
const DOMAIN_KIND: Record<string, string> = { spf: 'SPF', dmarc: 'DMARC', dkim: 'DKIM' };
const DOMAIN_STATE: Record<string, [string, string]> = uiTable(() => ({ ok: ['check', uiText('ov.accOk')], warn: ['warn', uiText('uiBeheer.kanBeter')], missing: ['warn', uiText('uiBeheer.ontbreekt')], error: ['warn', uiText('uiBeheer.nietGelukt')] }));
interface DomainCheck { kind: string; state: string; record?: string; note: string }
export async function drawMailAdmin(box: HTMLElement, adm: Fetch, saved: (r: ApiRes, ok?: string) => boolean) {
  if (!styled) { styled = true; const st = document.createElement('style'); st.textContent = mailStyle; document.head.append(st) }
  const r = await adm<MailStatus>('GET', '/api/admin/mail');
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML = `<section class="admcard"><p class="small">${uiText('uiBeheer.eMailLadenLukteNiet')}</p></section>`; return }
  let s = r.j;
  // A redraw of the tab (live admin events) keeps the last test's answer.
  const draw = (result = last && last.at === s.test_at ? last.html : '') => {
    const day = s.test_at ? new Date(s.test_at * 1000).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    const relay = s.env
      ? `<p class="small">${icon('lock')} <b>${uiText('uiBeheer.ingesteldOpDeServer')}</b> (-smtp): ${esc(s.host)}:${s.port} · ${esc(MODES.find(m => m[0] === s.mode)?.[1] ?? s.mode)} · ${uiText('uiBeheer.afzenderVan',{from:esc(s.from)})}${uiText('uiBeheer.wijzigenDoeJeDaar')}</p>`
      : `<form id="admMailRelay"><div class="mailgrid">
        <label><span>${uiText('uiBeheer.mailserver')} <span data-tip="${uiAttribute('uiBeheer.deServerWaarAkkoordDe')}">${icon('info')}</span></span><input name="host" value="${esc(s.host)}" placeholder="smtp.voorbeeld.nl" autocomplete="off" spellcheck="false"></label>
        <label><span>${uiText('uiBeheer.beveiliging')}</span><select name="mode">${MODES.map(([v, l]) => `<option value="${v}"${(s.mode || 'starttls') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label><span>${uiText('uiBeheer.poort')}</span><input name="port" type="number" min="1" max="65535" value="${s.port || 587}"></label>
        <label><span>${uiText('uiBeheer.gebruiker')}</span><input name="user" value="${esc(s.user)}" autocomplete="off" spellcheck="false"></label>
        <label><span>${uiText('login.password')}</span><input name="password" type="password" autocomplete="new-password" placeholder="${s.password_set ? uiText('uiBeheer.ingesteldLeegLatenOmTe') : ''}"></label>
        <label><span>${uiText('uiBeheer.afzendernaam')}</span><input name="from_name" value="${esc(s.from_name || 'Akkoord')}" maxlength="60"></label>
        <label><span>${uiText('uiBeheer.afzenderadres')}</span><input name="from" type="email" value="${esc(s.from)}" placeholder="akkoord@voorbeeld.nl"></label></div>
        <p class="small">${uiText('uiBeheer.hetWachtwoordStaatInDe')} <code>-smtp</code> ${uiText('uiBeheer.en')} <code>-smtp-password-file</code>${uiText('uiBeheer.zonderVersleutelingAlleenNaarEen')}</p>
        <div class="admrow"><button class="pri">${uiText('firstday.save')}</button></div></form>`;
    box.innerHTML = `<section class="admcard" id="admMail" data-state="${esc(state(s))}"><div class="admrow"><h3 class="grow">${icon('send')} E-mail</h3><span class="admpill${s.configured && s.on && s.test_ok ? '' : ' warn'}">${state(s)}</span></div>
      <p class="small">${uiText('uiBeheer.akkoordStuurtMailAlleenVia')}</p>
      ${s.relay_failing ? `<p role="alert" data-mail-failing>${icon('warn')} ${uiText('provkey.relayFailing', {why: esc(MAIL_CLASS[s.relay_failing] ?? s.relay_failing)})}</p>` : ''}
      ${s.key_lost ? `<p role="alert" data-mail-key-lost>${uiText('provkey.mailLine')}</p>` : ''}
      ${relay}
      <details id="admMailPreview"${previewOpen ? ' open' : ''}><summary>${icon('eye')} ${uiText('uiBeheer.voorbeeldVanEenMail')}</summary>
        <div class="mailprev"><p class="small">${uiText('uiBeheer.zoZietEenMeldingEruit')}</p><div id="admMailPreviewFrame"></div></div></details>
      ${s.configured ? `<hr><form id="admMailTest"><div class="admrow"><label class="grow"><span>${uiText('uiBeheer.testmailNaar')}</span><input name="to" type="email" placeholder="jij@voorbeeld.nl"></label><button>${uiText('uiBeheer.testmailSturen')}</button></div>
        <p class="small" role="status" id="admMailResult">${result || (s.test_at ? (s.test_ok ? icon('check') + ` ${uiText('uiBeheer.laatsteTestGeslaagd')} ` + esc(day) + uiText('uiBeheer.kijkOokInJeSpam') : icon('warn') + ` ${uiText('uiBeheer.laatsteTest')} ` + esc(MAIL_CLASS[s.test_class] ?? s.test_class)) : uiText('uiBeheer.stuurEenTestmailOmDe'))}</p></form>
      ${s.links ? '' : `<p class="small">${icon('warn')} ${uiText('uiBeheer.linksInMailHebbenHet')}</p>`}
      <form id="admMailDomain"><div class="admrow"><label class="grow"><span>${uiText('uiBeheer.dkimSelectorMagLeeg')} <span data-tip="${uiAttribute('uiBeheer.deNaamWaaronderJeMailprovider')}">${icon('info')}</span></span><input name="selector" maxlength="63" autocomplete="off" spellcheck="false" value="${esc(domainSel)}"></label><button>${uiText('uiBeheer.domeinControleren')}</button></div>
        <p class="small">${uiText('uiBeheer.zoektInDeDNSOp')}${esc(s.from.split('@')[1] ?? '')}${uiText('uiBeheer.klaarIsVoorMailSPF')}</p>
        <div id="admMailDomainOut" role="status">${domainOut}</div></form>` : ''}
      <hr><form id="admMailUse"><fieldset${s.test_ok ? '' : ' disabled'}><b>${uiText('uiBeheer.gebruik')}</b>${s.test_ok ? '' : `<span class="small">${uiText('uiBeheer.kanAanNaEenGeslaagde')}</span>`}
        <label class="admswitch"><input type="checkbox" name="notices"${s.notices ? ' checked' : ''}> <span>${uiText('uiBeheer.meldingenPerEMail')}<br><span class="small">${uiText('uiBeheer.ledenKiezenZelfWelkeSoorten')}</span></span></label>
        <label class="admswitch"><input type="checkbox" name="organisers"${s.organisers ? ' checked' : ''}> <span>${uiText('uiBeheer.organisatoren')}<br><span class="small">${uiText('uiBeheer.nieuwsOverEenAangevraagdeAvond')}</span></span></label>
        <label class="admswitch"><input type="checkbox" name="fans"${s.fans ? ' checked' : ''}> <span>${uiText('uiBeheer.volgenPerEMail')}<br><span class="small">${uiText('uiBeheer.bezoekersZonderAccountVolgenEen')}</span></span></label>
        <label class="admswitch"><input type="checkbox" name="digest"${s.digest ? ' checked' : ''}> <span>${uiText('uiBeheer.weekoverzicht')}<br><span class="small">${uiText('uiBeheer.maandag800VoorWie')}</span></span></label>
        <label class="admswitch"><input type="checkbox" name="recovery"${s.recovery ? ' checked' : ''}> <span>${uiText('uiBeheer.herstellenPerEMail')}<br><span class="small">${uiText('uiBeheer.eenLinkDieIemandMet')}</span></span></label>
        <div class="limits small">${uiText('uiBeheer.hoogstens')} <input name="hourly" type="number" min="1" max="10000" value="${s.hourly}" aria-label="${uiAttribute('uiBeheer.mailsPerUur')}"> ${uiText('uiBeheer.mailsPerUur')} · <input name="daily" type="number" min="1" max="1000" value="${s.daily}" aria-label="${uiAttribute('uiBeheer.mailsPerPersoonPerDag')}"> ${uiText('uiBeheer.perPersoonPerDag')} <button class="sm" data-limits>${uiText('firstday.save')}</button></div>
        <label class="admswitch"><input type="checkbox" name="on"${s.on ? ' checked' : ''}> <span>${uiText('uiBeheer.eMailAan')}<br><span class="small">${uiText('uiBeheer.uitErGaatNietsMeer')} <code>akkoord admin set mail off</code>.</span></span></label>
      </fieldset></form>
      <p class="small" id="admMailCounts">${uiText('uiBeheer.mailTellingVandaag',{sent:s.sent_today,failed:s.failed_today,addresses:s.addresses})}${s.failing ? ` · ${s.failing} ${uiText('uiBeheer.werkenNiet')}` : ''}</p></section>`;
    wire();
  };
  const put = async (body: Record<string, unknown>, ok: string) => {
    // Every use shares this revision. The optimistic checkmark is visible
    // before the response brings back the next revision. Only draw() with
    // the saved state (or the previous state on failure) unlocks the form.
    box.querySelector<HTMLFieldSetElement>('#admMailUse fieldset')!.disabled = true;
    const res = await adm<MailStatus>('PUT', '/api/admin/mail', { rev: s.rev, ...body });
    if (res.status === 409 && (res.j as any)?.test) { draw(icon('warn') + ` ${uiText('uiBeheer.stuurEerstEenTestmailDie')}`); return }
    if (res.status === 400 && (res.j as any)?.local) { draw(icon('warn') + ` ${uiText('uiBeheer.zonderVersleutelingKanAlleenNaar')}`); return }
    if (saved(res, ok)) s = res.j;
    draw();
  };
  const preview = async () => {
    const slot = box.querySelector<HTMLElement>('#admMailPreviewFrame');
    if (!slot || slot.firstChild) return;
    const res = await adm<{ html: string }>('GET', '/api/admin/mail/preview');
    if (!res.ok || !slot.isConnected) { slot.innerHTML = `<p class="small">${uiText('uiBeheer.voorbeeldLadenLukteNiet')}</p>`; return }
    // Sandboxed, no scripts, no same-origin: the mail renders as a mail client would.
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', '');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.title = uiText('uiBeheer.voorbeeldVanEenMail');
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
      put(body, uiText('uiBeheer.mailserverOpgeslagenStuurNuEen'));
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
      if (!res.ok) { out.textContent = res.j?.invalid ? uiText('uiBeheer.vulEenEMailadresIn') : uiText('uiBeheer.testenLukteNiet'); return }
      s = res.j.status;
      last = { at: s.test_at, html: res.j.ok ? icon('check') + ` ${uiText('uiBeheer.verzondenKijkOokInJe')}` : icon('warn') + ' ' + esc(MAIL_CLASS[res.j.class] ?? res.j.class) };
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
      domainOut = !res.ok ? `<p class="small">${icon('warn')} ${res.j?.invalid ? uiText('uiBeheer.eenSelectorIsEenWoord') : uiText('uiBeheer.controlerenLukteNiet')}</p>`
        : `<ul class="maildomain">${res.j.checks.map(c => { const [ic, label] = DOMAIN_STATE[c.state] ?? ['warn', c.state];
          return `<li data-check="${esc(c.kind)}" data-state="${esc(c.state)}">${icon(ic)} <b>${DOMAIN_KIND[c.kind] ?? esc(c.kind)}: ${label}</b><br><span class="small">${esc(c.note)}</span>${c.record ? `<br><code class="small">${esc(c.record)}</code>` : ''}</li>` }).join('')}</ul>`;
      const now = document.getElementById('admMailDomainOut'); // the tab may have been redrawn meanwhile
      if (now) now.innerHTML = domainOut;
    });
    use?.addEventListener('submit', e => {
      e.preventDefault();
      const v = (n: string) => +(use.elements.namedItem(n) as HTMLInputElement).value;
      put({ hourly: v('hourly'), daily: v('daily') }, uiText('uiBeheer.limietenOpgeslagen'));
    });
  };
  draw();
}
