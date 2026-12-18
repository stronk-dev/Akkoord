// Data rights and help (docs/META.md decisions, DESIGN §6.7): in Ik → Account
// "Je gegevens" (Mijn gegevens downloaden, Account verwijderen) and "Hulp"
// (Probleem melden, the policy pages). Probleem melden is also in the Ik
// menu. A small in-memory ring keeps the page's last errors, which a report
// may include when the person ticks it; the server redacts again.
import { t } from './i18n.ts';
import { $, api, app, esc, toast, mascot } from './core.ts';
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
/** Quoted text (lyrics, messages) and numbers out of an error line. */
export const redactedError = (e: string) => e.replace(/"[^"]{12,}"|'[^']{12,}'|“[^”]{12,}”/g, '"…"').replace(/\/b\/[a-z0-9-]+/g, '/b/…').replace(/\?[^\s)]*/g, '').replace(/\d{2,}/g, '#');
const screenSize = () => `${screen.width}×${screen.height}@${Math.round(devicePixelRatio * 100) / 100}x`;

const POLICIES: [string, string][] = [['/privacy', 'common.privacy'], ['/huisregels', 'common.houseRules'], ['/cookies', 'common.cookies']];
/** "Privacy · Huisregels · Cookies" (server pages, readable signed out). */
export const policyLinks = (cls = 'small') => `<span class="${cls} policyLinks">${POLICIES.map(([h, l]) => `<a href="${h}" target="_blank" rel="noopener">${t(l)}</a>`).join(' · ')}</span>`;

// ---------- Ik → Instellingen → Je gegevens en hulp, Ingrijpend ----------
/** The rows of "Je gegevens en hulp". */
export const dataRowsHtml = () => `<div id="aData">
  ${row({ id: 'export', label: 'Mijn gegevens downloaden', labelId: 'aDataH', words: 'download export zip gegevens avg',
    hint: 'Eén zip met alles van jou: je account en apparaten (zonder geheimen), je bands en rollen, de versies van liedjes die jij opsloeg, je berichten, je beschikbaarheid, je eigen opnames en foto\'s (ook privé). Wat anderen maakten zit er niet in.',
    action: `<a class="btn sm" id="aExport" href="/api/account/export" download>${icon('download')} Downloaden</a>` })}
  ${row({ id: 'problem', label: 'Probleem melden', words: 'hulp fout bug melden beheerder',
    hint: 'Je melding gaat naar de beheerder van deze server, niet naar internet. Songteksten gaan nooit mee.',
    action: `<button class="sm" id="aProblem">${icon('flag')} Melden…</button>` })}
  ${row({ id: 'rules', label: 'De regels', value: policyLinks(), words: 'privacy huisregels cookies regels' })}</div>`;

/** The last row of Ingrijpend. */
export const deleteRowHtml = () => row({ id: 'delete', label: 'Account verwijderen…', danger: true, value: 'Dit gaat over je hele account, niet over één band.', words: 'account verwijderen opzeggen weg',
  action: `<button class="sm" id="aDelete">${icon('leave')} Verwijderen…</button>` });

/** Clicks on these rows (ik.ts wires the Instellingen page). */
export function dataRightsClick(el: HTMLElement): boolean {
  if (el.closest('#aDelete')) { void deleteAccount(); return true }
  if (el.closest('#aProblem')) { void reportProblem(); return true }
  return false;
}

// ---------- Account verwijderen ----------
interface LastLid { id: number; name: string; slug: string; others: number }
type InkChoice = 'keep' | 'give' | 'take';
/** One band's farewell (DESIGN §10.2b): the name in its history, and per song with ink the Overdracht's choice. */
interface FarewellBand { id: number; name: string; slug: string; tier: string; as: string; items: { song: number; title: string; strokes: number }[] }
const INK: [InkChoice, string, string][] = [
  ['keep', 'Bewaren', 'Blijft als je partij in de band (alleen lezen).'],
  ['give', 'Aan de band', 'Gaat naar de gedeelde bandlaag.'],
  ['take', 'Meenemen', 'Zit in je download (inkt.json) en verdwijnt uit de band.'],
];
const tierWord: Record<string, string> = { lid: 'lid', invaller: 'invaller', aanhang: 'aanhang', 'oud-lid': 'oud-lid' };

/** Per band: keep the name or become "Oud-lid", and the ink choices. */
const farewellHtml = (bands: FarewellBand[]) => bands.length ? `<section id="delBands" aria-label="Per band">
    <p class="small"><b>Per band</b> kies je wat er achterblijft. Zonder keuze blijft alles zoals het is.</p>
    ${bands.map(b => `<fieldset class="delBand" data-band="${b.id}"><legend><b>${esc(b.name)}</b> <span class="small">als ${esc(b.as)}, ${esc(tierWord[b.tier] ?? b.tier)}</span></legend>
      <div class="small">Je naam in de geschiedenis van de band (liedjes, berichten, opnames):</div>
      <label class="small"><input type="radio" name="delName${b.id}" value="keep" checked> Blijft “${esc(b.as)}”</label>
      <label class="small"><input type="radio" name="delName${b.id}" value="oud-lid"> Wordt “Oud-lid”</label>
      ${b.items.length ? `<div class="small">Wat je in de liedjes tekende:</div><ul class="depitems">${b.items.map(it => `<li data-song="${it.song}"><b>${esc(it.title)}</b>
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
  if (!r.ok) { toast('Dat lukte niet. Controleer je verbinding.', 5000, 'shake'); return }
  const last = r.j.last_lid, bands = r.j.bands ?? [];
  const d = document.createElement('dialog');
  d.className = 'dlg'; d.id = 'delDlg'; d.setAttribute('aria-labelledby', 'delH');
  const lastHtml = last.length ? `<div class="msgbox" id="delLast" role="alert"><p>${icon('warn')} Je bent het laatste <b>lid</b> van ${last.map(b => `<b>${esc(b.name)}</b>`).join(', ')}.</p>
      <p class="small">Een band heeft een lid nodig om te beheren. Maak eerst iemand anders lid onder Band → Leden${last.some(b => b.others) ? '' : ' (je bent er nu alleen)'}. Of laat de band alleen-lezen worden: wat er staat blijft leesbaar en te downloaden, maar niemand kan nog iets veranderen of uitnodigen tot het beheer hem weer openzet.</p>
      <label class="small"><input type="checkbox" id="delOrphan"> Laat ${last.length === 1 ? 'deze band' : 'deze bands'} alleen-lezen worden</label></div>` : '';
  d.innerHTML = `<form method="dialog"><h2 id="delH">${icon('leave')}<span>Account verwijderen</span></h2>
    <p>Alles blijft, alleen je login gaat.</p>
    <ul class="small" style="margin:0;padding-left:18px">
      <li>Je passkeys, wachtwoord, herstelcode en apparaten worden verwijderd. Je bent overal uitgelogd en kunt niet meer inloggen.</li>
      <li>Je neemt afscheid van je bands, zoals bij een vertrek: daarna ben je oud-lid.</li>
      <li>Wat je maakte (liedjes, versies, berichten, opnames, foto's) blijft bij de band, onder je naam of als “Oud-lid”.</li>
    </ul>
    <p class="small"><a href="/api/account/export" download id="delExport">${icon('download')} Download je gegevens eerst</a>: daarna kan het niet meer. Je inkt zit erin.</p>
    ${farewellHtml(bands)}
    ${lastHtml}
    <label class="dlgf"><span>Typ <b>verwijderen</b> om te bevestigen</span><input id="delWord" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="20"></label>
    <p class="small" id="delMsg" role="alert"></p>
    <div class="dlga"><button type="button" value="">Annuleren</button><button class="pri" id="delGo" disabled>Account verwijderen</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!, word = $<HTMLInputElement>('delWord'), go = $<HTMLButtonElement>('delGo');
  const orphan = d.querySelector<HTMLInputElement>('#delOrphan');
  const ready = () => { go.disabled = word.value.trim().toLowerCase() !== 'verwijderen' || (!!orphan && !orphan.checked) };
  word.oninput = ready; if (orphan) orphan.onchange = ready;
  d.addEventListener('click', e => {
    const c = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ink]');
    if (!c) return;
    for (const x of c.parentElement!.querySelectorAll<HTMLButtonElement>('[data-ink]')) { x.classList.toggle('on', x === c); x.setAttribute('aria-checked', String(x === c)) }
  });
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  d.onclose = () => d.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    const body = { confirm: word.value, orphan_ok: !!orphan?.checked, bands: farewellChoices(d) };
    let x = await api('POST', '/api/account/delete', body);
    if (x.status === 403 && x.j?.reauth) { if (await reauth()) x = await api('POST', '/api/account/delete', body) }
    if (!x.ok) {
      go.disabled = false;
      $('delMsg').textContent = x.status === 409 ? 'Je bent nog het laatste lid van een band. Vink aan dat die alleen-lezen mag worden, of maak eerst iemand anders lid.' : x.status === 403 ? 'Bevestig eerst dat jij het bent.' : 'Verwijderen lukte niet. Probeer het opnieuw.';
      mascot('shake');
      return;
    }
    end();
    clearOffline();
    try { localStorage.removeItem('akkoord.band') } catch { /* storage off */ }
    sessionStorage.setItem('akkoord.hello', 'Je account is verwijderd. Wat je maakte blijft bij de band. Bedankt voor het samen spelen.');
    location.assign('/liedjes');
  };
  d.showModal();
  word.focus();
}

// ---------- Probleem melden ----------
export async function reportProblem() {
  if (!app.me) { toast('Log eerst in om een probleem te melden.'); return }
  const errs = lastErrors().map(redactedError), route = redactedRoute(), size = screenSize();
  const d = document.createElement('dialog');
  d.className = 'dlg'; d.id = 'probDlg'; d.setAttribute('aria-labelledby', 'probH');
  d.innerHTML = `<form method="dialog"><h2 id="probH">${icon('flag')}<span>Probleem melden</span></h2>
    <p class="small">Je melding gaat naar de beheerder van deze server. Schrijf geen songteksten of berichten van anderen over.</p>
    <label class="dlgf"><span>Wat ging er mis?</span><textarea id="probNote" rows="4" maxlength="2000" required placeholder="Wat deed je, wat verwachtte je, wat gebeurde er?"></textarea></label>
    <p class="small">Gaat altijd mee: de pagina <code>${esc(route)}</code> (zonder band of nummers), de versie van Akkoord en je soort browser.</p>
    <label class="small"><input type="checkbox" id="probScreen" checked> Schermgrootte meesturen (${esc(size)})</label>
    <label class="small"><input type="checkbox" id="probErrs"${errs.length ? ' checked' : ' disabled'}> De laatste foutmeldingen meesturen (${errs.length})</label>
    ${errs.length ? `<details class="small"><summary>Bekijk wat er meegaat</summary><pre style="white-space:pre-wrap;margin:4px 0">${esc(errs.join('\n'))}</pre></details>` : ''}
    <div class="dlga"><button type="button" value="">Annuleren</button><button class="pri" id="probSend">Versturen</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  d.onclose = () => d.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    const note = $<HTMLTextAreaElement>('probNote').value.trim();
    if (!note) return;
    const r = await api('POST', '/api/problems', { note, route,
      screen: $<HTMLInputElement>('probScreen').checked ? size : '', errors: $<HTMLInputElement>('probErrs').checked ? errs : [] });
    if (!r.ok) { toast(r.status === 429 ? 'Je hebt vandaag al vijf meldingen gedaan. Morgen weer.' : 'Versturen lukte niet.', 6000, 'shake'); return }
    end();
    toast('Verstuurd naar de beheerder. Dank je!', 5000, 'nod');
  };
  d.showModal();
  $('probNote').focus();
}
