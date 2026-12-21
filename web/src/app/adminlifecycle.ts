// Beheer → Inrichten → Overdragen of stoppen, and the nudge on Overzicht
// (DESIGN §6.4; server/shutdown.go). Two things an operator rarely needs:
// giving the server to someone else, and stopping it properly. Every step
// has a CLI twin (akkoord admin handover-check, export-settings, handover,
// shutdown).
import { esc, arm, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { link } from './adminlists.ts';

type Adm = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;
type Saved = (r: ApiRes, ok?: string) => boolean;
export interface Shutdown { notice: string; readonly: string; final: string; readonly_at: number; closed_at: number; phase: 'announced' | 'readonly' | 'closed' }
interface Check { key: string; ok: boolean }
interface Lifecycle { shutdown: Shutdown | null; checks: Check[]; others: { id: number; name: string }[]; promise_days: number; today: string }

export const lifecycleCSS = `
.admchecks{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.admchecks li{display:grid;grid-template-columns:22px minmax(0,1fr);gap:8px;align-items:start;line-height:1.45}
.admchecks li .ic{margin-top:2px}
.admchecks li[data-ok=true] .ic{color:var(--accent-text)}
.admchecks li[data-ok=false] .ic{color:var(--action)}
.admsteps{margin:0;padding-left:20px;display:grid;gap:6px}
#admShutdownForm textarea{min-height:90px;font:inherit}
#admShutdownWarn{color:var(--action)}
#admShutdownState{font-weight:600}
`;

export const longDay = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

/** What the plan means now, in one sentence. */
export function shutdownState(sd: Shutdown) {
  if (sd.phase === 'closed') return `De server is gestopt (laatste dag ${longDay(sd.final)}).`;
  if (sd.phase === 'readonly') return `Alle bands zijn alleen-lezen. Na ${longDay(sd.final)} stopt de server.`;
  return `Aangekondigd: vanaf ${longDay(sd.readonly)} alleen-lezen, ${longDay(sd.final)} is de laatste dag.`;
}

/** Overzicht: one admin is a single point of failure; a planned stop stays in view. */
export function lifecycleCards(admins: number, sd: Shutdown | null | undefined) {
  let out = '';
  if (admins < 2) out += `<section class="admcard" id="admNudge"><h3>${icon('users')} Je bent de enige beheerder</h3>
    <p>Ben jij er even niet en gaat er iets mis, dan kan niemand anders de server beheren. Wijs iemand die je vertrouwt aan als tweede beheerder.</p>
    <div class="admrow">${link('Tweede beheerder kiezen', 'mensen', { view: 'accounts' }, 'admjump')}</div></section>`;
  if (sd) out += `<section class="admcard on" id="admShutdownNote"><h3>${icon('archive')} De server stopt</h3><p>${esc(shutdownState(sd))}</p>
    <div class="admrow">${link('Bekijken of afblazen', 'inrichten', { view: 'overdragen' }, 'admjump')}</div></section>`;
  return out;
}

const CHECKS: Record<string, [ok: string, missing: string, fix?: [string, string, Record<string, string>]]> = {
  second_admin: ['Er is meer dan één beheerder.', 'Jij bent de enige beheerder.', ['Tweede beheerder kiezen', 'mensen', { view: 'accounts' }]],
  operator: ['Naam en contact van wie de server draait staan op Over Akkoord.', 'Op Over Akkoord staat nog geen naam of contact van wie de server draait.', ['Invullen', 'publiek', { view: 'informatie' }]],
  privacy: ['De privacytekst is geschreven.', 'De privacytekst is nog het sjabloon.', ['Schrijven', 'publiek', { view: 'beleid' }]],
  backup: ['De back-up is recent.', 'Geen recente back-up gezien. Zonder back-up kan niemand de server overnemen (zie Back-ups in SELFHOST.md).'],
  public_url: ['Het openbare adres is ingesteld. Passkeys horen bij dat adres: houd het hetzelfde, dan blijven ze werken.', 'Er is geen openbaar adres ingesteld (-public-url), dus passkeys werken niet.'],
};

export async function drawLifecycle(body: HTMLElement, adm: Adm, saved: Saved, done: () => void) {
  const r = await adm<Lifecycle>('GET', '/api/admin/lifecycle');
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const { shutdown: sd, checks, others, promise_days: promise, today } = r.j;
  const checkRow = (c: Check) => {
    const [ok, missing, fix] = CHECKS[c.key] ?? [c.key, c.key];
    return `<li data-check="${esc(c.key)}" data-ok="${c.ok}">${icon(c.ok ? 'check' : 'warn')}<span>${esc(c.ok ? ok : missing)}${!c.ok && fix ? ' ' + link(fix[0], fix[1] as any, fix[2]) : ''}</span></li>`;
  };
  body.innerHTML = `<p class="small">Twee dingen die je hopelijk zelden nodig hebt: de server aan iemand anders geven, of hem netjes stoppen. Alles hier kan ook met <code>akkoord admin</code> op de server.</p>
    <section class="admcard" id="admHandover"><h3>${icon('key')} Overdragen aan een andere beheerder</h3>
      <p class="small">Neemt iemand anders de server over? Loop deze punten na. Het hele stappenplan, ook voor het verhuizen van de server zelf, staat in SELFHOST.md onder “Handing the server over”.</p>
      <ul class="admchecks" id="admChecks">${checks.map(checkRow).join('')}</ul>
      <div class="admrow"><button class="sm" id="admSettingsExport">${icon('download')} Instellingen downloaden</button>
        <span class="small grow">Een leesbaar overzicht, zonder wachtwoorden en sleutels. Verhuist de database mee, dan gaan alle instellingen vanzelf mee.</span></div>
      ${others.length ? `<form class="admrow" id="admHandoverForm"><label class="field grow"><span>Beheer overdragen aan</span>
          <select name="to">${others.map(o => `<option value="${o.id}">${esc(o.name)} (account ${o.id})</option>`).join('')}</select></label>
          <button class="sm danger" id="admHandoverGo">Overdragen en mijn beheer intrekken</button></form>
        <p class="small">Daarna ben jij geen beheerder meer; de ander krijgt een melding.</p>`
      : `<p class="small" id="admHandoverFirst">Om het beheer over te dragen maak je de nieuwe beheerder eerst beheerder (${link('Mensen → Accounts', 'mensen', { view: 'accounts' })}, Beheerder maken). Daarna trek je hier je eigen beheer in.</p>`}
    </section>
    <section class="admcard${sd ? ' on' : ''}" id="admShutdownCard"><h3>${icon('archive')} Server stoppen</h3>
      ${sd ? `<p id="admShutdownState" role="status">${esc(shutdownState(sd))}</p>` : ''}
      <ol class="small admsteps">
        <li><b>Aankondigen.</b> Iedereen ziet bovenin een balk met jouw bericht en de data, en krijgt een melding om alles te downloaden. Een band beginnen of aanvragen kan niet meer.</li>
        <li><b>Alleen-lezen</b> vanaf de eerste datum. Lezen, afspelen en downloaden werkt, wijzigen niet. Een week voor het einde komt nog een herinnering.</li>
        <li><b>Gestopt</b> na de laatste dag. Inloggen kan niet meer; iedereen ziet een afsluitpagina met jouw bericht.</li>
      </ol>
      <p class="small">Tot en met de laatste dag kun je het afblazen. Alles werkt dan weer zoals eerst.</p>
      <form class="form" id="admShutdownForm">
        <div class="field"><label class="small" for="admShutdownMsg">Bericht aan iedereen</label>
          <textarea id="admShutdownMsg" name="notice" maxlength="600" required placeholder="Bijvoorbeeld: ik stop met deze server. Download jullie liedjes en opnames; vraag gerust hoe je verder kunt.">${esc(sd?.notice ?? '')}</textarea></div>
        <div class="field-pair">
          <div class="field"><label class="small" for="admShutdownRo">Alleen-lezen vanaf</label><input id="admShutdownRo" name="readonly" type="date" required min="${esc(today)}" value="${esc(sd?.readonly ?? '')}"></div>
          <div class="field"><label class="small" for="admShutdownFinal">Laatste dag</label><input id="admShutdownFinal" name="final" type="date" required min="${esc(today)}" value="${esc(sd?.final ?? '')}"></div>
        </div>
        <p class="small" id="admShutdownWarn" hidden></p>
        <div class="admrow"><button class="pri sm" id="admShutdownGo">${sd ? 'Wijzigen' : 'Aankondigen'}</button>
          ${sd ? '<button type="button" class="sm" id="admShutdownCancel">Afblazen</button>' : ''}</div>
      </form>
    </section>`;

  $in(body, '#admSettingsExport').onclick = async () => {
    const x = await adm('GET', '/api/admin/settings-export');
    if (!x.ok) { saved(x); return }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(x.j, null, 2)], { type: 'application/json' }));
    a.download = `akkoord-instellingen-${today}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    toast('Instellingen gedownload, zonder geheimen.', 3000, 'nod');
  };
  const hf = body.querySelector<HTMLFormElement>('#admHandoverForm');
  if (hf) hf.onsubmit = e => {
    e.preventDefault();
    const sel = hf.elements.namedItem('to') as HTMLSelectElement;
    arm($in(body, '#admHandoverGo'), `Echt overdragen aan ${sel.selectedOptions[0]?.textContent ?? ''}?`, async () => {
      if (saved(await adm('POST', '/api/admin/handover', { to: +sel.value }), 'Overgedragen. Jij bent geen beheerder meer.')) setTimeout(() => location.assign('/'), 1200);
    });
  };

  const f = $in<HTMLFormElement>(body, '#admShutdownForm');
  const val = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
  const warn = () => {
    const fin = val('final'), ro = val('readonly'), w = $in(body, '#admShutdownWarn');
    const days = fin ? Math.round((Date.parse(fin) - Date.parse(today)) / 86_400_000) : Infinity;
    w.textContent = ro && fin && fin < ro ? 'De laatste dag moet op of na de eerste dag van alleen-lezen liggen.'
      : days < promise ? `Dat is minder dan ${Math.round(promise / 30)} maanden. In Onze afspraken staat standaard dat bands het minstens 3 maanden van tevoren horen; pas die tekst aan als je iets anders afsprak.` : '';
    w.hidden = !w.textContent;
  };
  f.oninput = warn;
  warn();
  f.onsubmit = e => {
    e.preventDefault();
    const go = $in(body, '#admShutdownGo');
    arm(go, sd ? 'Echt wijzigen? Iedereen krijgt opnieuw een melding' : 'Echt aankondigen? Iedereen krijgt een melding', async () => {
      if (saved(await adm('PUT', '/api/admin/shutdown', { notice: val('notice'), readonly: val('readonly'), final: val('final') }), sd ? 'Gewijzigd. Iedereen ziet de nieuwe data.' : 'Aangekondigd. Iedereen ziet het bericht.')) done();
    });
  };
  const cancel = body.querySelector<HTMLButtonElement>('#admShutdownCancel');
  if (cancel) cancel.onclick = () => arm(cancel, 'Echt afblazen?', async () => {
    if (saved(await adm('DELETE', '/api/admin/shutdown'), 'Afgeblazen. Alles werkt weer zoals eerst.')) done();
  });
}

function $in<T extends HTMLElement = HTMLElement>(root: HTMLElement, sel: string) { return root.querySelector<T>(sel)! }
