import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Data rights and help (DESIGN §6.5 decisions, §6.7): in Ik → Account
// "Je gegevens" (Mijn gegevens downloaden, Account verwijderen) and "Hulp"
// (Probleem melden, the policy pages). Probleem melden is also in the Ik
// menu. A small in-memory ring keeps the page's last errors, which a report
// may include when the person ticks it; the server redacts again.
import { t } from './i18n.ts';
import { $, api, app, formDialog, esc, toast, mascot } from './core.ts';
import { icon } from './icons.ts';
import { reauth } from './security.ts';
import { clearOffline } from './offline.ts';
import { row } from './settingsui.ts';

// ---------- the error ring (memory only, never stored or sent unasked) ----------
const ring: string[] = [];
function keep(s: string) {
  s = s.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!s || ring[ring.length - 1] === s) return;
  ring.push(s);
  if (ring.length > 10) ring.shift();
}
addEventListener('error', e => keep(`${e.message || 'Error'}${e.filename ? ` (${e.filename.replace(location.origin, '')}:${e.lineno})` : ''}`));
addEventListener('unhandledrejection', e => { const r = e.reason; keep(r instanceof Error ? `${r.name}: ${r.message}` : `Unhandled: ${String(r)}`) });
/** The page's last errors, oldest first (for Probleem melden). */
export const lastErrors = () => [...ring];

/** The page path with the band and every id left out, as the report sends it. */
export const redactedRoute = (p = location.pathname) => p.replace(/^\/b\/[a-z0-9-]+/, '/b/…').split('/').map(x => /\d/.test(x) || x.length > 24 ? '…' : x).join('/');
/** A server error as the ring keeps it: what kind, the method, the API path
 * without ids, and the request id the server's log line carries (A2
 * OPR-14). No digits: redactedError would blank them; the id has none. */
export const serverErrorLine = (status: number, method: string, path: string, request: string) =>
  `${status === 503 ? 'Server unavailable' : 'Server error'}: ${method} ${redactedRoute(path.split('?')[0])}${/^[a-z]{8}$/.test(request) ? ` (request ${request})` : ''}`;
addEventListener('akkoord-server-error', e => { const d = (e as CustomEvent).detail; keep(serverErrorLine(d.status, d.method, d.path, d.request)) });
/** Quoted text (lyrics, messages) and numbers out of an error line. */
export const redactedError = (e: string) => e.replace(/"[^"]{12,}"|'[^']{12,}'|“[^”]{12,}”/g, '"…"').replace(/\/b\/[a-z0-9-]+/g, '/b/…').replace(/\?[^\s)]*/g, '').replace(/\d{2,}/g, '#');
const screenSize = () => `${screen.width}×${screen.height}@${Math.round(devicePixelRatio * 100) / 100}x`;

const POLICIES: [string, string][] = [['/privacy', 'common.privacy'], ['/huisregels', 'common.houseRules'], ['/cookies', 'common.cookies']];
/** "Privacy · Huisregels · Cookies" (server pages, readable signed out). */
export const policyLinks = (cls = 'small') => `<span class="${cls} policyLinks">${POLICIES.map(([h, l]) => `<a href="${h}" target="_blank" rel="noopener">${t(l)}</a>`).join(' · ')}</span>`;

// ---------- Ik → Instellingen → Je gegevens en hulp, Ingrijpend ----------
/** The rows of "Je gegevens en hulp". */
export const dataRowsHtml = () => `<div id="aData">
  ${row({ id: 'export', label: uiText('uiIk.mijnGegevensDownloaden'), labelId: 'aDataH', words: 'download export zip gegevens avg',
    hint: uiText('uiIk.eenZipMetAllesVan'),
    action: `<a class="btn sm" id="aExport" href="/api/account/export" download>${icon('download')} ${uiText('account.download')}</a>` })}
  ${row({ id: 'problem', label: uiText('uiIk.probleemMelden'), words: 'hulp fout bug melden beheerder',
    hint: uiText('uiIk.jeMeldingGaatNaarDe'),
    action: `<button class="sm" id="aProblem">${icon('flag')} ${uiText('uiIk.melden')}</button>` })}
  ${row({ id: 'rules', label: uiText('copy.rules'), value: policyLinks(), words: 'privacy huisregels cookies regels' })}</div>`;

/** The last row of Ingrijpend. */
export const deleteRowHtml = () => row({ id: 'delete', label: uiText('uiBeheer.accountVerwijderen2'), danger: true, value: uiText('uiIk.ditGaatOverJeHele'), words: uiText('uiIk.accountVerwijderenOpzeggenWeg'),
  action: `<button class="sm" id="aDelete">${icon('leave')} ${uiText('firstmovie.delete')}</button>` });

/** Clicks on these rows (ik.ts wires the Instellingen page). */
export function dataRightsClick(el: HTMLElement): boolean {
  if (el.closest('#aDelete')) { void deleteAccount(); return true }
  if (el.closest('#aProblem')) { void reportProblem(); return true }
  return false;
}

// ---------- Account verwijderen ----------
interface LastLid { id: number; name: string; slug: string; others: number }
type InkChoice = 'keep' | 'give' | 'take';
/** One band's farewell (DESIGN §10.2b): the name in its history, and per song with ink the Vertrek's choice. */
interface FarewellBand { id: number; name: string; slug: string; tier: string; as: string; items: { song: number; title: string; strokes: number }[] }
const INK: [InkChoice, string, string][] = uiTable(() => ([
  ['keep', uiText('firstcard.save'), uiText('uiIk.blijftAlsJePartijIn')],
  ['give', uiText('uiIk.aanDeBand'), uiText('uiIk.gaatNaarDeGedeeldeBandlaag')],
  ['take', uiText('adminMsg.take'), uiText('adminMsg.takeHelp')],
]));
const tierWord: Record<string, string> = uiTable(() => ({ lid: uiText('adminMsg.member'), invaller: uiText('adminMsg.standIn'), aanhang: uiText('adminMsg.fan'), 'oud-lid': uiText('adminMsg.former') }));

/** Per band: keep the name or become "Oud-lid", and the ink choices. */
const farewellHtml = (bands: FarewellBand[]) => bands.length ? `<section id="delBands" aria-label="${uiAttribute('uiIk.perBand')}">
    <p class="small"><b>${uiText('uiIk.perBand')}</b> ${uiText('uiIk.kiesJeWatErAchterblijft')}</p>
    ${bands.map(b => `<fieldset class="delBand" data-band="${b.id}"><legend><b>${esc(b.name)}</b> <span class="small">${uiText('uiIk.als')} ${esc(b.as)}, ${esc(tierWord[b.tier] ?? b.tier)}</span></legend>
      <div class="small">${uiText('uiIk.jeNaamInDeGeschiedenis')}</div>
      <label class="small"><input type="radio" name="delName${b.id}" value="keep" checked> ${uiText('uiIk.blijft')}${esc(b.as)}”</label>
      <label class="small"><input type="radio" name="delName${b.id}" value="oud-lid"> ${uiText('uiIk.wordtOudLid')}</label>
      ${b.items.length ? `<div class="small">${uiText('uiIk.watJeInDeLiedjes')}</div><ul class="depitems">${b.items.map(it => `<li data-song="${it.song}"><b>${esc(it.title)}</b>
        <span class="seg" role="radiogroup" aria-label="${esc(it.title)}">${INK.map(([c, l, hint]) => `<button type="button" data-ink="${c}" role="radio" aria-checked="${c === 'keep'}" class="${c === 'keep' ? 'on' : ''}" data-tip="${esc(hint)}">${l}</button>`).join('')}</span></li>`).join('')}</ul>` : ''}
    </fieldset>`).join('')}</section>` : '';

/** The choices as POST /api/account/delete takes them. */
function farewellChoices(d: HTMLElement) {
  const out: Record<string, { name: string; ink: Record<string, InkChoice> }> = {};
  for (const f of d.querySelectorAll<HTMLElement>('.delBand')) {
    const ink: Record<string, InkChoice> = {};
    for (const li of f.querySelectorAll<HTMLElement>('[data-song]')) {
      const c = li.querySelector<HTMLElement>('[data-ink].on')?.dataset.ink as InkChoice | undefined;
      if (c && c !== 'keep') ink[li.dataset.song!] = c;
    }
    out[f.dataset.band!] = { name: f.querySelector<HTMLInputElement>('input[type=radio]:checked')?.value ?? 'keep', ink };
  }
  return out;
}

async function deleteAccount() {
  const r = await api<{ last_lid: LastLid[]; bands?: FarewellBand[] }>('GET', '/api/account/delete');
  if (!r.ok) { toast(uiText('uiIk.datLukteNietControleerJe'), 5000, 'shake'); return }
  const last = r.j.last_lid, bands = r.j.bands ?? [];
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg'; d.id = 'delDlg'; d.setAttribute('aria-labelledby', 'delH');
  const lastHtml = last.length ? `<div class="msgbox" id="delLast" role="alert"><p>${icon('warn')} ${uiText('uiIk.jeBentHetLaatste')} <b>${uiText('landing.whoLid')}</b> ${uiText('uiBeheer.van')} ${last.map(b => `<b>${esc(b.name)}</b>`).join(', ')}.</p>
      <p class="small">${uiText('uiIk.eenBandHeeftEenLid')}${last.some(b => b.others) ? '' : ` ${uiText('uiIk.jeBentErNuAlleen')}`}${uiText('uiIk.ofLaatDeBandAlleen')}</p>
      <label class="small"><input type="checkbox" id="delOrphan"> ${uiText(last.length === 1 ? 'copy.readOnlyOne' : 'copy.readOnlyMany')}</label></div>` : '';
  d.innerHTML = `<form method="dialog"><h2 id="delH">${icon('leave')}<span>${uiText('uiBeheer.accountVerwijderen')}</span></h2>
    <p>${esc(t('own.remove'))}</p>
    <ul class="small" style="margin:0;padding-left:18px">
      <li>${uiText('uiIk.jePasskeysWachtwoordHerstelcodeEn')}</li>
      <li>${uiText('uiIk.jeNeemtAfscheidVanJe')}</li>
      <li>${esc(t('own.shared'))}</li>
    </ul>
    <p class="small"><a href="/api/account/export" download id="delExport">${icon('download')} ${uiText('uiIk.downloadJeGegevensEerst')}</a>${uiText('uiIk.daarnaKanHetNietMeer')}</p>
    ${farewellHtml(bands)}
    ${lastHtml}
    <label class="dlgf"><span>${uiText('copy.confirmPrompt', {word: `<b>${uiText('copy.confirmWord')}</b>`})}</span><input id="delWord" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="20"></label>
    <p class="small" id="delMsg" role="alert"></p>
    <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri" id="delGo" disabled>${uiText('uiBeheer.accountVerwijderen')}</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!, word = $<HTMLInputElement>('delWord'), go = $<HTMLButtonElement>('delGo');
  const orphan = d.querySelector<HTMLInputElement>('#delOrphan');
  const ready = () => { go.disabled = word.value.trim().toLowerCase() !== uiText('copy.confirmWord') || (!!orphan && !orphan.checked) };
  word.oninput = ready; if (orphan) orphan.onchange = ready;
  d.addEventListener('click', e => {
    const c = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ink]');
    if (!c) return;
    for (const x of c.parentElement!.querySelectorAll<HTMLButtonElement>('[data-ink]')) { x.classList.toggle('on', x === c); x.setAttribute('aria-checked', String(x === c)) }
  });
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => { void surface.dismiss() };
  d.onclose = () => d.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    const body = { confirm: word.value.trim().toLowerCase() === uiText('copy.confirmWord') ? 'verwijderen' : '', orphan_ok: !!orphan?.checked, bands: farewellChoices(d) };
    let x = await api('POST', '/api/account/delete', body);
    if (x.status === 403 && x.j?.reauth) { if (await reauth()) x = await api('POST', '/api/account/delete', body) }
    if (!x.ok) {
      go.disabled = false;
      $('delMsg').textContent = x.status === 409 ? uiText('uiIk.jeBentNogHetLaatste') : x.status === 403 ? uiText('uiIk.bevestigEerstDatJijHet') : uiText('uiIk.verwijderenLukteNietProbeerHet');
      mascot('shake');
      return;
    }
    end();
    clearOffline();
    try { localStorage.removeItem('akkoord.band') } catch { /* storage off */ }
    sessionStorage.setItem('akkoord.hello', uiText('uiIk.jeAccountIsVerwijderdBedankt'));
    location.assign('/liedjes');
  };
  const surface = show();
  word.focus();
}

// ---------- Probleem melden ----------
export async function reportProblem() {
  if (!app.me) { toast(uiText('uiIk.logEerstInOmEen')); return }
  const errs = lastErrors().map(redactedError), route = redactedRoute(), size = screenSize();
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg'; d.id = 'probDlg'; d.setAttribute('aria-labelledby', 'probH');
  d.innerHTML = `<form method="dialog"><h2 id="probH">${icon('flag')}<span>${uiText('uiIk.probleemMelden')}</span></h2>
    <p class="small">${uiText('uiIk.jeMeldingGaatNaarDe2')}</p>
    <label class="dlgf"><span>${uiText('uiIk.watGingErMis')}</span><textarea id="probNote" rows="4" maxlength="2000" required placeholder="${uiAttribute('uiIk.watDeedJeWatVerwachtte')}"></textarea></label>
    <p class="small">${uiText('uiIk.gaatAltijdMeeDePagina')} <code>${esc(route)}</code> ${uiText('uiIk.zonderBandOfNummersDe')}</p>
    <label class="small"><input type="checkbox" id="probScreen" checked> ${uiText('uiIk.schermgrootteMeesturen')}${esc(size)})</label>
    <label class="small"><input type="checkbox" id="probErrs"${errs.length ? ' checked' : ' disabled'}> ${uiText('uiIk.deLaatsteFoutmeldingenMeesturen')}${errs.length})</label>
    ${errs.length ? `<details class="small"><summary>${uiText('uiIk.bekijkWatErMeegaat')}</summary><pre style="white-space:pre-wrap;margin:4px 0">${esc(errs.join('\n'))}</pre></details>` : ''}
    <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri" id="probSend">${uiText('firstcard.send')}</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => { void surface.dismiss() };
  d.onclose = () => d.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    const note = $<HTMLTextAreaElement>('probNote').value.trim();
    if (!note) return;
    const r = await api('POST', '/api/problems', { note, route,
      screen: $<HTMLInputElement>('probScreen').checked ? size : '', errors: $<HTMLInputElement>('probErrs').checked ? errs : [] });
    if (!r.ok) { toast(r.status === 429 ? uiText('uiIk.jeHebtVandaagAlVijf') : uiText('firstcard.sendFail'), 6000, 'shake'); return }
    end();
    toast(uiText('uiIk.verstuurdNaarDeBeheerderDank'), 5000, 'nod');
  };
  const surface = show();
  $('probNote').focus();
}
