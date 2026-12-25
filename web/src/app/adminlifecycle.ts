import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Beheer → Inrichten → Server overdragen of stoppen, and the nudge on Overzicht
// (DESIGN §6.4; server/shutdown.go). Two things an operator rarely needs:
// giving the server to someone else, and stopping it properly. Every step
// has a CLI twin (akkoord admin handover-check, export-settings, handover,
// shutdown).
import { t as labelText } from './i18n.ts';
import { t } from './i18n.ts';
import { esc, arm, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { link } from './adminlists.ts';
import { cardCSS, drawCard } from './admincard.ts';
import { MANUAL } from './serversetup.ts';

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
${cardCSS}`;

export const longDay = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });

/** What the plan means now, in one sentence. */
export function shutdownState(sd: Shutdown) {
  if (sd.phase === 'closed') return `${uiText('uiBeheer.deServerIsGestoptLaatste')} ${longDay(sd.final)}).`;
  if (sd.phase === 'readonly') return `${uiText('uiBeheer.alleBandsZijnAlleenLezen')} ${longDay(sd.final)} stopt de server.`;
  return `Aangekondigd: vanaf ${longDay(sd.readonly)} ${uiText('uiLanding.alleenLezen')} ${longDay(sd.final)} ${uiText('uiLanding.isDeLaatsteDag')}`;
}

/** Overzicht: one admin is a single point of failure; a planned stop stays in view. */
export function lifecycleCards(admins: number, sd: Shutdown | null | undefined) {
  let out = '';
  if (admins < 2) out += `<section class="admcard" id="admNudge"><h3>${icon('users')} ${uiText('uiBeheer.jeBentDeEnigeBeheerder')}</h3>
    <p>${uiText('uiBeheer.benJijErEvenNiet')}</p>
    <div class="admrow">${link(uiText('uiBeheer.tweedeBeheerderKiezen'), 'mensen', { view: 'accounts' }, 'admjump')}</div></section>`;
  if (sd) out += `<section class="admcard on" id="admShutdownNote"><h3>${icon('archive')} ${uiText('beheer.shutdownHead')}</h3><p>${esc(shutdownState(sd))}</p>
    <div class="admrow">${link(uiText('beheer.shutdownReview'), 'inrichten', { view: 'overdragen' }, 'admjump')}</div></section>`;
  return out;
}

const CHECKS: Record<string, [ok: string, missing: string, fix?: [string, string, Record<string, string>]]> = uiTable(() => ({
  second_admin: [uiText('uiBeheer.erIsMeerDanEen'), uiText('uiBeheer.jijBentDeEnigeBeheerder'), [uiText('uiBeheer.tweedeBeheerderKiezen'), 'mensen', { view: 'accounts' }]],
  operator: [uiText('uiBeheer.naamEnContactVanWie'), uiText('uiBeheer.opOverAkkoordStaatNog'), [uiText('plf.fillIn'), 'publiek', { view: 'informatie' }]],
  privacy: [uiText('uiBeheer.dePrivacytekstIsGeschreven'), uiText('uiBeheer.dePrivacytekstIsNogHet'), [uiText('firstscene.write'), 'publiek', { view: 'beleid' }]],
  backup: [uiText('beheer.backupRecent'), uiText('uiBeheer.geenRecenteBackUpGezien'), [uiText('handover.backupFix'), 'bewaken', { focus: 'admBackup' }]],
  // A hand-over makes a new backup.key (M66): the successor's list waits for its sheet.
  sheet: [uiText('handover.sheetOk'), uiText('handover.sheetMissing'), [uiText('handover.sheetFix'), 'bewaken', { focus: 'admBackup', row: 'recovery' }]],
  public_url: [uiText('uiBeheer.hetOpenbareAdresIsIngesteld'), uiText('uiBeheer.erIsGeenOpenbaarAdres')],
  card: [t('card.checkOk'), t('card.checkMissing')],
}));

export async function drawLifecycle(body: HTMLElement, adm: Adm, saved: Saved, done: () => void) {
  const r = await adm<Lifecycle>('GET', '/api/admin/lifecycle');
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = uiText('firstday.load'); return }
  const { shutdown: sd, checks, others, promise_days: promise, today } = r.j;
  const checkRow = (c: Check) => {
    const [ok, missing, fix] = CHECKS[c.key] ?? [c.key, c.key];
    const jump = c.key === 'card' && !c.ok ? ` <a href="#admCard" data-card-jump>${esc(t('card.jump'))}</a>`
      : c.key === 'public_url' && !c.ok ? ` <a href="${MANUAL}#the-public-address" target="_blank" rel="noopener" data-fix="public_url">${esc(uiText('basis.howTo'))}</a>` : '';
    return `<li data-check="${esc(c.key)}" data-ok="${c.ok}">${icon(c.ok ? 'check' : 'warn')}<span>${esc(c.ok ? ok : missing)}${!c.ok && fix ? ' ' + link(fix[0], fix[1] as any, fix[2]) : ''}${jump}</span></li>`;
  };
  body.innerHTML = `<p class="small">${uiText('beheer.lifecycleIntro', { cmd: '<code>akkoord admin</code>' })}</p>
    <section class="admcard" id="admCard" aria-live="polite"></section>
    <section class="admcard" id="admHandover"><h3>${icon('key')} ${t('terms.server')}</h3>
      <p class="small">${uiText('uiBeheer.neemtIemandAndersDeServer')}</p>
      <ul class="admchecks" id="admChecks">${checks.map(checkRow).join('')}</ul>
      <div class="admrow"><button class="sm" id="admSettingsExport">${icon('download')} ${uiText('uiBeheer.instellingenDownloaden')}</button>
        <span class="small grow">${uiText('uiBeheer.eenLeesbaarOverzichtZonderWachtwoorden')}</span></div>
      ${others.length ? `<form class="admrow" id="admHandoverForm"><label class="field grow"><span>${t('terms.successor')}</span>
          <select name="to">${others.map(o => `<option value="${o.id}">${esc(o.name)} (account ${o.id})</option>`).join('')}</select></label>
          <button class="sm danger" id="admHandoverGo">${t('terms.handOff')}</button></form>
        <p class="small">${uiText('uiBeheer.daarnaBenJijGeenBeheerder')}</p>
        <p class="small" id="admHandoverKey">${uiText('handover.newKey')}</p>`
      : `<p class="small" id="admHandoverFirst">${uiText('uiBeheer.omHetBeheerOverTe')}${link('Mensen → Accounts', 'mensen', { view: 'accounts' })}${uiText('uiBeheer.beheerderMakenDaarnaTrekJe')}</p>`}
    </section>
    <section class="admcard${sd ? ' on' : ''}" id="admShutdownCard"><h3>${icon('archive')} ${uiText('uiBeheer.serverStoppen')}</h3>
      ${sd ? `<p id="admShutdownState" role="status">${esc(shutdownState(sd))}</p>` : ''}
      <ol class="small admsteps">
        <li><b>${uiText('uiBeheer.aankondigen')}</b> ${uiText('uiBeheer.iedereenZietBoveninEenBalk')}</li>
        <li><b>${uiText('copy.readOnly')}</b> ${uiText('uiBeheer.vanafDeEersteDatumLezen')}</li>
        <li><b>${uiText('uiBeheer.gestopt')}</b> ${uiText('uiBeheer.naDeLaatsteDagInloggen')}</li>
      </ol>
      <p class="small">${uiText('uiBeheer.totEnMetDeLaatste')}</p>
      <form class="form" id="admShutdownForm">
        <div class="field"><label class="small" for="admShutdownMsg">${uiText('uiBeheer.berichtAanIedereen')}</label>
          <textarea id="admShutdownMsg" name="notice" maxlength="600" required placeholder="${uiAttribute('uiBeheer.bijvoorbeeldIkStopMetDeze')}">${esc(sd?.notice ?? '')}</textarea></div>
        <div class="field-pair">
          <div class="field"><label class="small" for="admShutdownRo">${uiText('uiBeheer.alleenLezenVanaf')}</label><input id="admShutdownRo" name="readonly" type="date" required min="${esc(today)}" value="${esc(sd?.readonly ?? '')}"></div>
          <div class="field"><label class="small" for="admShutdownFinal">${uiText('uiBeheer.laatsteDag')}</label><input id="admShutdownFinal" name="final" type="date" required min="${esc(today)}" value="${esc(sd?.final ?? '')}"></div>
        </div>
        <p class="small" id="admShutdownWarn" hidden></p>
        <div class="admrow"><button class="pri sm" id="admShutdownGo">${sd ? uiText('set.change') : 'Aankondigen'}</button>
          ${sd ? `<button type="button" class="sm" id="admShutdownCancel">${uiText('uiBeheer.afblazen')}</button>` : ''}</div>
      </form>
    </section>`;

  const cardRow = (ok: boolean) => {
    const li = body.querySelector<HTMLElement>('[data-check=card]');
    if (li && li.dataset.ok !== String(ok)) li.outerHTML = checkRow({ key: 'card', ok });
    const jump = body.querySelector<HTMLAnchorElement>('[data-card-jump]');
    if (jump) jump.onclick = e => { e.preventDefault(); $in(body, '#admCard').scrollIntoView({ block: 'start' }); body.querySelector<HTMLElement>('#admCardForm textarea')?.focus({ preventScroll: true }) };
  };
  void drawCard($in(body, '#admCard'), adm, cardRow, Date.parse(today + 'T12:00:00') / 1000);
  $in(body, '#admSettingsExport').onclick = async () => {
    const x = await adm('GET', '/api/admin/settings-export');
    if (!x.ok) { saved(x); return }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(x.j, null, 2)], { type: 'application/json' }));
    a.download = `akkoord-instellingen-${today}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    toast(uiText('uiBeheer.instellingenGedownloadZonderGeheimen'), 3000, 'nod');
  };
  const hf = body.querySelector<HTMLFormElement>('#admHandoverForm');
  if (hf) hf.onsubmit = e => {
    e.preventDefault();
    const sel = hf.elements.namedItem('to') as HTMLSelectElement;
    arm($in(body, '#admHandoverGo'), t('terms.confirmServer', {name:sel.selectedOptions[0]?.textContent ?? ''}), async () => {
      if (saved(await adm('POST', '/api/admin/handover', { to: +sel.value }), uiText('uiBeheer.overgedragenJijBentGeenBeheerder'))) setTimeout(() => location.assign('/'), 1200);
    });
  };

  const f = $in<HTMLFormElement>(body, '#admShutdownForm');
  const val = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
  const warn = () => {
    const fin = val('final'), ro = val('readonly'), w = $in(body, '#admShutdownWarn');
    const days = fin ? Math.round((Date.parse(fin) - Date.parse(today)) / 86_400_000) : Infinity;
    w.textContent = ro && fin && fin < ro ? uiText('uiBeheer.deLaatsteDagMoetOp')
      : days < promise ? labelText('runband.notice',{n:Math.round(promise / 30)}) : '';
    w.hidden = !w.textContent;
  };
  f.oninput = warn;
  warn();
  f.onsubmit = e => {
    e.preventDefault();
    const go = $in(body, '#admShutdownGo');
    arm(go, sd ? uiText('uiBeheer.echtWijzigenIedereenKrijgtOpnieuw') : uiText('uiBeheer.echtAankondigenIedereenKrijgtEen'), async () => {
      if (saved(await adm('PUT', '/api/admin/shutdown', { notice: val('notice'), readonly: val('readonly'), final: val('final') }), sd ? uiText('uiBeheer.gewijzigdIedereenZietDeNieuwe') : uiText('uiBeheer.aangekondigdIedereenZietHetBericht'))) done();
    });
  };
  const cancel = body.querySelector<HTMLButtonElement>('#admShutdownCancel');
  if (cancel) cancel.onclick = () => arm(cancel, 'Echt afblazen?', async () => {
    if (saved(await adm('DELETE', '/api/admin/shutdown'), uiText('uiBeheer.afgeblazenAllesWerktWeerZoals'))) done();
  });
}

function $in<T extends HTMLElement = HTMLElement>(root: HTMLElement, sel: string) { return root.querySelector<T>(sel)! }
