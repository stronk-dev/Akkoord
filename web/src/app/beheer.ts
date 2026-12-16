// Server admin (/beheer, DESIGN §6.4): pauses, access (open or only allowed
// bands) and plans, the Band aanvragen queue, bands (plan, allowlist, pause,
// badges), admins, the broadcast and Over deze server (about.ts), and the audit log. The server answers 404 to anyone who
// is not an admin and asks for a fresh sign-in (reauth). Data rights and
// operator pages (DESIGN §6.7): Probleem melden (under Meldingen, after the
// reports), Beleid (the /privacy, /huisregels and /cookies texts) and the
// server's health (under Mededeling en server). Also here: the
// "Beheerder worden" box in Ik → Account and the bar in a band whose plan runs
// out or that is read-only.
import { $, api, app, esc, on, toast, mascot, arm, modal, nav, copy, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { reauth } from './security.ts';
import { onLive } from './live.ts';
import { badgePills, bandStateText, type Badge } from './badges.ts';
import { drawServerTab } from './about.ts';

interface Pause { on: boolean; message: string }
interface Config { pauses: Record<string, Pause>; access: 'open' | 'allowlist'; bands_per_week: number; pow_bits: number }
interface Plan { key: string; label: string; max_members: number; storage_mb: number; media_mb: number; may_invite: boolean; may_public?: boolean; bands: number }
interface Overview { config: Config; plans: Plan[]; open_requests: number; open_problems: number; open_reports: number; held_invites: number; badges: Badge[]; badge_icons: string[]; me: number; admins: number }
interface Snap { id?: number; who?: string; text: string; at?: number; reported?: boolean }
interface Report { id: number; kind: string; target: number; target_label: string; target_band?: string; reporter: string; category: string; note?: string; snapshot: Snap[]; state: 'open' | 'actioned' | 'dismissed'; decided_by?: string; decided_at?: number; at: number; minor?: boolean; probation?: boolean; hidden?: boolean; frozen_until?: number; band_state?: string }
interface ModEntry { id: number; at: number; actor: string; action: string; target: string; report?: number; reason?: string }
interface Held { ref: string; band: string; band_id: number; by: string; tier: string; created: number }
interface Trust { probation_until?: number; frozen_until?: number; minor?: boolean; invited_by?: string[]; actions?: number }
interface Req { id: number; state: string; name: string; band: string; note: string; contact?: string; created: number; expires: number; decided_by?: string; decided_at?: number; decision_note?: string; same_client: number; band_id?: number }
interface BandState { state: 'active' | 'grace' | 'readonly'; reason?: 'admin' | 'plan' | 'rustend'; note?: string; since?: number }
interface ABand { id: number; name: string; slug: string; members: number; storage: number; plan: string; allowed: boolean; status: BandState; created: number; last_active?: number; badges: Badge[]; invite_review?: boolean }
interface Acct { id: number; name: string; names: string[]; bands: string[]; username?: string; admin: boolean; created: number; trust?: Trust }
interface Entry { id: number; at: number; actor: string; action: string; target: string; detail?: string }
interface Plein { id: number; title: string; kind: string; about?: string; audience: string; state: string; owner: string; slow: number; moderators: { name: string; band: string }[] }
interface PleinLog { id: number; plein: number; at: number; actor: string; action: string; reason?: string; snapshot?: string }

interface Problem { id: number; name: string; note: string; route: string; version: string; browser: string; screen?: string; errors?: string; created: number; done?: number; done_by?: string }
interface Policy { key: string; title: string; text: string; updated: number; template: string }
interface Disk { path?: string; bytes: number; free?: number }
interface Health { version: string; go: string; started: number; uptime: number; db: Disk; recordings: Disk; media: Disk; ffmpeg: boolean; open_problems: number;
  bands: { id: number; name: string; recordings: number; media: number }[]; backup: { configured: boolean; at?: number; age?: number; stale?: boolean; missing?: boolean; stale_after: number } }

const TABS = [['algemeen', 'Pauzes en toegang'], ['aanvragen', 'Aanvragen'], ['meldingen', 'Meldingen'], ['bands', 'Bands'], ['pleinen', 'Pleinen'], ['beheerders', 'Accounts'], ['beleid', 'Beleid'], ['server', 'Mededeling en server'], ['logboek', 'Logboek']] as const;
type Tab = typeof TABS[number][0];
const PAUSES: [string, string, string][] = [
  ['invites', 'Nieuwe uitnodigingen', 'Geen band kan nog iemand uitnodigen (Band → Leden).'],
  ['join', 'Aansluiten met een uitnodiging', 'Bestaande uitnodigingslinks werken even niet.'],
  ['bands', 'Nieuwe bands beginnen', 'Niemand kan via het bandmenu een band beginnen.'],
  ['requests', 'Band aanvragen', 'Het openbare formulier zegt “Aanmelden is even gesloten”.'],
];
const ACTION: Record<string, string> = {
  pause: 'pauze aan', unpause: 'pauze uit', access: 'toegang', set: 'instelling', plan: 'plan', plan_delete: 'plan verwijderd',
  band_plan: 'plan van band', band_allow: 'band toegestaan', band_disallow: 'band niet meer toegestaan', band_status: 'status van band',
  band_badges: 'badges', admin_grant: 'beheerder gemaakt', admin_revoke: 'beheerder ingetrokken', admin_claim_code: 'beheerderscode gemaakt',
  request_approve: 'aanvraag goedgekeurd', request_reject: 'aanvraag afgewezen',
  about: 'over deze server', notice: 'mededeling', notice_clear: 'mededeling weg',
  'plein-create': 'plein gemaakt', 'plein-open': 'plein goedgekeurd', 'plein-afgewezen': 'plein afgewezen', 'plein-update': 'plein bijgewerkt',
  account_delete: 'account verwijderd (door zichzelf)', band_orphaned: 'band zonder lid, alleen-lezen', policy: 'beleid gewijzigd', policy_reset: 'beleid terug naar sjabloon',
  problem_done: 'melding afgehandeld', problem_open: 'melding weer open',
};

const CSS = `
#vAdmin{overflow:auto;width:100%}
.admwrap{max-width:980px;margin:0 auto;padding:16px;display:grid;gap:12px;align-content:start}
.admwrap h2{margin:0;display:flex;gap:10px;align-items:center}
.admwrap>section,.admcard{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;display:grid;gap:8px;align-content:start;min-width:0}
.admtabs{display:flex;gap:4px;flex-wrap:wrap}
.admtabs button[aria-selected=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.admgrid{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))}
.admrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.admrow .grow{flex:1 1 200px;min-width:0}
.admcard h3,.admwrap h3{margin:0;font-size:16px;display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.admcard p{margin:0;overflow-wrap:anywhere}
.admswitch{display:flex;gap:8px;align-items:center;min-height:32px;font-weight:700}
.admswitch input{width:22px;height:22px}
.admcard.on{border-color:var(--acc)}
.admpedit{display:grid;gap:6px}.admpedit[hidden]{display:none}.admpedit label{display:grid;gap:2px;font-size:14px}.admpedit input,.admpedit textarea{width:100%;box-sizing:border-box}
.admpill{font-size:11px;font-weight:700;padding:2px 7px;border-radius:9px;background:var(--line)}
.admpill.warn{background:var(--acc);color:#fff}
.admtable{display:grid;gap:6px}
.admlog{list-style:none;margin:0;padding:0;display:grid;gap:4px;font-size:14px}
.admlog li{display:grid;grid-template-columns:150px 120px 1fr;gap:8px;padding:6px 8px;border-radius:8px;background:var(--card)}
.admplans input[type=number]{width:90px}
.admsnap{margin:0;padding-left:20px;display:grid;gap:4px;font-size:14px}
.admsnap li{overflow-wrap:anywhere}.admsnap li.rep{font-weight:600}
.admerr{white-space:pre-wrap;margin:0;background:var(--bg);padding:6px 8px;border-radius:8px;overflow-wrap:anywhere}
.admcard textarea{width:100%;min-width:0;font:13px/1.45 ui-monospace,Menlo,Consolas,monospace;box-sizing:border-box}
@media(max-width:700px){.admwrap{padding:8px}.admlog li{grid-template-columns:1fr}.admtabs button{flex:1 1 40%}}
#bandPausedBar{grid-column:1/-1;grid-row:2;display:flex;gap:10px;align-items:center;justify-content:center;padding:8px 12px;background:var(--acc);color:#fff;font-weight:600}
#bandPausedBar[hidden]{display:none}
#bandPausedBar[data-state=grace]{background:var(--card);color:var(--ink);border-bottom:2px solid var(--acc)}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const day = (t?: number) => t ? new Date(t * 1000).toLocaleString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';
const size = (n: number) => n >= 1 << 30 ? (n / (1 << 30)).toFixed(1) + ' GB' : (n / (1 << 20)).toFixed(n < 10 << 20 && n > 0 ? 1 : 0) + ' MB';

/** An admin call; a stale sign-in asks "Bevestig dat jij het bent" once. */
async function adm<T = any>(method: string, path: string, body?: unknown): Promise<ApiRes<T>> {
  let r = await api<T>(method, path, body, true);
  if (r.status === 403 && (r.j as any)?.reauth) {
    if (!await reauth()) return r;
    r = await api<T>(method, path, body, true);
  }
  return r;
}

let tab: Tab = 'algemeen';
let ov: Overview | null = null;

export async function showBeheer() {
  style();
  document.title = 'Beheer · Akkoord';
  const root = $('admWrap');
  if (!app.me?.admin) { root.innerHTML = '<section><h2>Niet gevonden</h2><p>Deze pagina bestaat niet.</p></section>'; return }
  const r = await adm<Overview>('GET', '/api/admin');
  if (r.status === 404) { root.innerHTML = '<section><h2>Niet gevonden</h2><p>Deze pagina bestaat niet.</p></section>'; return }
  if (!r.ok) {
    root.innerHTML = `<section><h2>${icon('lock')} Beheer</h2><p>Bevestig eerst dat jij het bent (een passkey, je wachtwoord of je herstelcode). Heb je die nog niet? Voeg er een toe onder <a href="/ik/account">Ik → Account</a>.</p>
      <div class="admrow"><button class="pri" id="admRetry">Bevestigen</button></div></section>`;
    $('admRetry').onclick = () => showBeheer();
    return;
  }
  ov = r.j;
  root.innerHTML = `<h2 id="admH">${icon('key')} Beheer van deze server</h2>
    <p class="small">Alleen voor beheerders. Alles wat je hier doet komt in het logboek. Inloggen (codes, passkeys, wachtwoorden, terugkoppelen) staat nooit op pauze.</p>
    <div class="admtabs" role="tablist">${TABS.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${k === tab}">${esc(l)}${k === 'aanvragen' && ov!.open_requests ? ` <span class="admpill warn" id="admOpen">${ov!.open_requests}</span>` : ''}${k === 'meldingen' && ov!.open_problems ? ` <span class="admpill" id="admProbN" data-tip="Probleem melden">${ov!.open_problems}</span>` : ''}${k === 'meldingen' && (ov!.open_reports + ov!.held_invites) ? ` <span class="admpill warn" id="admReportsN">${ov!.open_reports + ov!.held_invites}</span>` : ''}</button>`).join('')}</div>
    <div id="admBody"></div>`;
  root.querySelector('.admtabs')!.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
    if (b) { tab = b.dataset.tab as Tab; for (const x of root.querySelectorAll('[data-tab]')) x.setAttribute('aria-selected', String(x === b)); drawTab() }
  });
  drawTab();
}

async function drawTab() {
  const body = $('admBody');
  if (!body || !ov) return;
  if (tab === 'algemeen') drawGeneral(body);
  if (tab === 'aanvragen') await drawRequests(body);
  if (tab === 'meldingen') {
    // Melden (reports about people and messages), then Probleem melden (something broke).
    body.innerHTML = '<div id="admRepBox"></div><div id="admProbBox"></div>';
    await Promise.all([drawReports($('admRepBox')), drawProblems($('admProbBox'))]);
  }
  if (tab === 'bands') await drawBands(body);
  if (tab === 'pleinen') await drawPleinen(body);
  if (tab === 'beheerders') await drawAdmins(body);
  if (tab === 'server') {
    // The broadcast and Over deze server (about.ts), then the server's health (data rights).
    body.innerHTML = '<div id="admAboutBox"></div><div id="admHealthBox"></div>';
    await Promise.all([drawServerTab($('admAboutBox'), adm, saved), drawHealth($('admHealthBox'))]);
  }
  if (tab === 'beleid') await drawPolicies(body);
  if (tab === 'logboek') await drawLog(body);
}

async function reload() {
  const r = await adm<Overview>('GET', '/api/admin');
  if (r.ok) ov = r.j;
  drawTab();
}

function saved(r: ApiRes, ok = 'Opgeslagen.') {
  if (r.ok) { toast(ok, 3000, 'nod'); return true }
  toast(r.j?.last_admin ? 'De laatste beheerder kan niet weg.' : r.j?.in_use ? 'Dit plan is nog in gebruik.' : r.status === 400 ? 'Dat klopt niet: ' + (r.j?.error ?? '') : 'Opslaan lukte niet.', 6000, 'shake');
  return false;
}

// ---------- pauses, access, plans ----------
function drawGeneral(body: HTMLElement) {
  const c = ov!.config;
  body.innerHTML = `<div class="admgrid" id="admPauses">${PAUSES.map(([k, l, d]) => `<form class="admcard${c.pauses[k]?.on ? ' on' : ''}" data-pause="${k}">
      <label class="admswitch"><input type="checkbox" name="on"${c.pauses[k]?.on ? ' checked' : ''}> ${icon('pause')} ${esc(l)}</label>
      <p class="small">${esc(d)}</p>
      <label class="small" for="pm-${k}">Bericht voor iedereen die het tegenkomt</label>
      <input id="pm-${k}" name="message" maxlength="300" value="${esc(c.pauses[k]?.message ?? '')}" placeholder="Bijvoorbeeld: tot maandag dicht">
      <div class="admrow"><button class="sm">Bericht opslaan</button></div></form>`).join('')}</div>
    <section><h3>${icon('lock')} Toegang</h3>
      <label class="admswitch"><input type="radio" name="access" value="open"${c.access === 'open' ? ' checked' : ''}> Open</label>
      <p class="small">Elke band mag uitnodigen; elk goedgekeurd lid mag een band beginnen.</p>
      <label class="admswitch"><input type="radio" name="access" value="allowlist"${c.access === 'allowlist' ? ' checked' : ''}> Alleen toegestane bands</label>
      <p class="small">Alleen bands die je onder Bands toestaat mogen nieuwe mensen uitnodigen en nieuwe bands beginnen. De andere werken gewoon door, maar groeien niet.</p>
      <form id="admNums" class="admrow"><label>Nieuwe bands per persoon per week <input type="number" name="bands_per_week" min="0" max="100" value="${c.bands_per_week}"></label>
        <label>Rekenwerk tegen bots (bits) <input type="number" name="pow_bits" min="8" max="28" value="${c.pow_bits}"></label><button class="sm">Opslaan</button></form>
      <p class="small">Het aanvraagformulier laat de browser eerst wat rekenen (zoals Anubis): 16 bits is een paar tellen op een telefoon, elke bit erbij verdubbelt het.</p></section>
    <section class="admplans"><h3>${icon('layers')} Plannen</h3>
      <p class="small">Een plan zegt alleen hoeveel een band mag: leden, opslag, of hij mag uitnodigen en of hij een openbare bandpagina mag hebben. 0 is geen grens. Geen betalingen.</p>
      <div class="admtable">${ov!.plans.map(p => planRow(p)).join('')}${planRow({ key: '', label: '', max_members: 0, storage_mb: 0, media_mb: 0, may_invite: true, may_public: true, bands: 0 })}</div></section>`;
  body.querySelectorAll<HTMLFormElement>('[data-pause]').forEach(f => {
    const send = async () => {
      const r = await adm('PUT', '/api/admin/pauses/' + f.dataset.pause, { on: (f.elements.namedItem('on') as HTMLInputElement).checked, message: (f.elements.namedItem('message') as HTMLInputElement).value });
      if (saved(r, (f.elements.namedItem('on') as HTMLInputElement).checked ? 'Gepauzeerd.' : 'Pauze opgeheven.')) reload();
    };
    f.querySelector<HTMLInputElement>('[name=on]')!.onchange = send;
    f.onsubmit = e => { e.preventDefault(); send() };
  });
  body.querySelectorAll<HTMLInputElement>('[name=access]').forEach(x => x.onchange = async () => { if (saved(await adm('PUT', '/api/admin/access', { mode: x.value }))) reload() });
  $<HTMLFormElement>('admNums').onsubmit = async e => {
    e.preventDefault();
    const f = e.target as HTMLFormElement, n = (k: string) => +(f.elements.namedItem(k) as HTMLInputElement).value;
    if (saved(await adm('PUT', '/api/admin/numbers', { bands_per_week: n('bands_per_week'), pow_bits: n('pow_bits') }))) reload();
  };
  body.querySelectorAll<HTMLFormElement>('[data-plan]').forEach(f => {
    const val = (k: string) => (f.elements.namedItem(k) as HTMLInputElement);
    f.onsubmit = async e => {
      e.preventDefault();
      const key = f.dataset.plan || val('key').value.trim().toLowerCase();
      if (!key) return;
      const r = await adm('PUT', '/api/admin/plans/' + encodeURIComponent(key), { label: val('label').value, max_members: +val('max_members').value, storage_mb: +val('storage_mb').value, media_mb: +val('media_mb').value, may_invite: val('may_invite').checked, may_public: val('may_public').checked });
      if (saved(r)) reload();
    };
    f.querySelector<HTMLButtonElement>('[data-del]')?.addEventListener('click', e => arm(e.currentTarget as HTMLElement, 'Echt weg?', async () => { if (saved(await adm('DELETE', '/api/admin/plans/' + f.dataset.plan), 'Plan verwijderd.')) reload() }));
  });
}

function planRow(p: Plan) {
  return `<form class="admcard admrow" data-plan="${esc(p.key)}">
    ${p.key ? `<b class="grow">${esc(p.key)} <span class="small">${p.bands} band${p.bands === 1 ? '' : 's'}</span></b>` : '<label class="grow">Nieuw plan <input name="key" maxlength="24" placeholder="bijv. plus"></label>'}
    <label>Naam <input name="label" maxlength="40" value="${esc(p.label)}"></label>
    <label>Max. leden <input type="number" name="max_members" min="0" value="${p.max_members}"></label>
    <label>Opslag (MB) <input type="number" name="storage_mb" min="0" value="${p.storage_mb}"></label>
    <label>Media (MB) <input type="number" name="media_mb" min="0" value="${p.media_mb}"></label>
    <label><input type="checkbox" name="may_invite"${p.may_invite ? ' checked' : ''}> Mag uitnodigen</label>
    <label><input type="checkbox" name="may_public"${p.may_public !== false ? ' checked' : ''}> Openbare bandpagina</label>
    <button class="sm">${p.key ? 'Opslaan' : 'Toevoegen'}</button>${p.key && p.key !== 'basis' ? '<button type="button" class="sm" data-del>Verwijderen</button>' : ''}</form>`;
}

// ---------- the request queue ----------
async function drawRequests(body: HTMLElement) {
  const r = await adm<Req[]>('GET', '/api/admin/requests');
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const open = r.j.filter(x => x.state === 'open'), done = r.j.filter(x => x.state !== 'open');
  const card = (x: Req) => `<div class="admcard" data-req="${x.id}"><h3>${esc(x.band)} <span class="small">van ${esc(x.name)}</span>${x.state !== 'open' ? ` <span class="admpill">${esc(x.state)}</span>` : ''}</h3>
    <p>${esc(x.note)}</p>${x.contact ? `<p class="small">Contact: ${esc(x.contact)}</p>` : ''}
    <p class="small">Verstuurd ${day(x.created)} · ${x.same_client > 1 ? `<b>${x.same_client} aanvragen vanaf hetzelfde netwerk</b> (30 dagen)` : 'de enige vanaf dit netwerk'}${x.state === 'open' ? ` · vervalt ${day(x.expires)}` : ''}</p>
    ${x.decided_by ? `<p class="small">${esc(x.decided_by)}, ${day(x.decided_at)}${x.decision_note ? ': “' + esc(x.decision_note) + '”' : ''}</p>` : ''}
    ${x.state === 'open' ? `<div class="admrow"><button class="pri sm" data-approve="${x.id}">${icon('check')} Goedkeuren</button><button class="sm" data-reject="${x.id}">Afwijzen…</button></div>` : ''}</div>`;
  body.innerHTML = `<section><h3>${icon('users')} Open aanvragen (${open.length})</h3>
    <p class="small">Goedkeuren geeft de aanvrager een startcode op zijn eigen pagina: daarmee maakt hij de band en is hij het eerste lid. Afwijzen kan met een bericht dat hij te zien krijgt.</p></section>
    <div class="admgrid" id="admReqs">${open.map(card).join('') || '<p class="small">Geen open aanvragen.</p>'}</div>
    ${done.length ? `<details><summary>Eerder (${done.length})</summary><div class="admgrid">${done.map(card).join('')}</div></details>` : ''}`;
  body.onclick = async e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-approve],[data-reject]');
    if (!t) return;
    if (t.dataset.approve) { if (saved(await adm('POST', `/api/admin/requests/${t.dataset.approve}`, { approve: true }), 'Goedgekeurd.')) reload(); return }
    const note = await modal({ title: 'Aanvraag afwijzen', icon: 'x', ok: 'Afwijzen', field: { label: 'Bericht voor de aanvrager (mag leeg: typ een streepje)' }, note: 'Dit bericht ziet alleen de aanvrager, op zijn eigen pagina.' });
    if (note === null) return;
    if (saved(await adm('POST', `/api/admin/requests/${t.dataset.reject}`, { approve: false, note: note === '-' || note === true ? '' : note }), 'Afgewezen.')) reload();
  };
}

// ---------- bands ----------
async function drawBands(body: HTMLElement) {
  const r = await adm<ABand[]>('GET', '/api/admin/bands');
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const allow = ov!.config.access === 'allowlist';
  body.innerHTML = `<section><p class="small">${r.j.length} bands. ${allow ? 'Toegang staat op <b>alleen toegestane bands</b>: alleen aangevinkte bands groeien.' : 'Toegang staat op <b>open</b>: “Toegestaan” telt pas als je dat omzet.'} Status: <i>Plan loopt af</i> waarschuwt alleen; <i>Alleen-lezen</i> (gepauzeerd of plan verlopen) zet de hele band op slot voor wijzigingen, uploads en uitnodigingen, maar lezen, afspelen, downloaden en inloggen blijven werken en er gaat niets verloren. De leden zien waarom.</p>
    <label class="admrow"><input id="admBandQ" aria-label="Zoek een band" placeholder="Zoek een band" class="grow"></label></section>
    <div class="admgrid" id="admBands">${r.j.map(b => `<div class="admcard${b.status.state !== 'active' ? ' on' : ''}" data-band="${b.id}" data-name="${esc(b.name.toLowerCase())}">
      <h3>${esc(b.name)} ${badgePills(b.badges)}${stateLabel(b.status) ? ` <span class="admpill warn" data-state="${b.status.state}">${stateLabel(b.status)}</span>` : ''}</h3>
      <p class="small">${b.members} ${b.members === 1 ? 'lid' : 'leden'} · ${size(b.storage)} · actief ${day(b.last_active)} · sinds ${day(b.created)}</p>
      ${b.status.note ? `<p class="small">“${esc(b.status.note)}”${b.status.since ? ' · sinds ' + day(b.status.since) : ''}</p>` : ''}
      <div class="admrow"><label>Plan <select data-plan>${ov!.plans.map(p => `<option value="${esc(p.key)}"${p.key === b.plan ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</select></label>
        <label class="admswitch"><input type="checkbox" data-allow${b.allowed ? ' checked' : ''}> Toegestaan</label></div>
      ${b.invite_review ? `<p class="small" data-review>${icon('lock')} <b>Uitnodigingen ter controle</b>: nieuwe links van deze band werken pas als een beheerder ze goedkeurt (na maatregelen tegen twee mensen die één lid uitnodigde). <button class="sm" data-unreview>Weer vrijgeven</button></p>` : ''}
      <div class="admrow"><button class="sm" data-statebtn>${icon('lock')} Status…</button><button class="sm" data-badges>${icon('star')} Badges…</button></div></div>`).join('')}</div>`;
  $<HTMLInputElement>('admBandQ').oninput = e => { const q = (e.target as HTMLInputElement).value.toLowerCase(); body.querySelectorAll<HTMLElement>('[data-band]').forEach(c => c.hidden = !!q && !c.dataset.name!.includes(q)) };
  body.querySelectorAll<HTMLElement>('[data-band]').forEach(c => {
    const id = +c.dataset.band!, b = r.j.find(x => x.id === id)!;
    const put = async (x: object, ok?: string) => { if (saved(await adm('PUT', '/api/admin/bands/' + id, x), ok)) drawBands(body) };
    c.querySelector<HTMLSelectElement>('[data-plan]')!.onchange = e => put({ plan: (e.target as HTMLSelectElement).value });
    c.querySelector<HTMLInputElement>('[data-allow]')!.onchange = e => put({ allowed: (e.target as HTMLInputElement).checked });
    c.querySelector<HTMLButtonElement>('[data-statebtn]')!.onclick = () => stateDialog(b, x => put({ status: x }, 'Status opgeslagen.'));
    c.querySelector<HTMLButtonElement>('[data-badges]')!.onclick = () => badgeDialog(b, () => drawBands(body));
    c.querySelector<HTMLButtonElement>('[data-unreview]')?.addEventListener('click', () => put({ invite_review: false }, 'Uitnodigingen weer vrij.'));
  });
}

const stateLabel = (s: BandState) => s.state === 'grace' ? 'Plan loopt af' : s.state === 'readonly' ? (s.reason === 'plan' ? 'Alleen-lezen: plan verlopen' : s.reason === 'rustend' ? 'Rustend (door de band)' : 'Alleen-lezen: gepauzeerd') : '';

/** A band's state: active, grace (the plan runs out; it still works) or
 *  read-only (paused by the admin, or the plan expired). One state, one reason. */
function stateDialog(b: ABand, save: (s: BandState) => void) {
  const d = document.createElement('dialog');
  d.className = 'dlg'; d.id = 'admStateDlg';
  const s = b.status, opt = (v: string, l: string, hint: string) => `<label class="admswitch"><input type="radio" name="state" value="${v}"${s.state === v ? ' checked' : ''}> <span>${l}<br><span class="small">${hint}</span></span></label>`;
  d.innerHTML = `<form method="dialog"><h2>${icon('lock')}<span>Status van ${esc(b.name)}</span></h2>
    ${opt('active', 'Actief', 'Alles werkt.')}
    ${opt('grace', 'Plan loopt af', 'Alles werkt nog; de leden zien een melding.')}
    ${opt('readonly', 'Alleen-lezen', 'De hele band: niets wijzigen, uploaden of uitnodigen. Lezen, afspelen, downloaden en inloggen werken; er wordt niets verwijderd.')}
    <label for="admStateWhy">Reden</label><select id="admStateWhy" name="reason"><option value="admin"${s.reason !== 'plan' ? ' selected' : ''}>Gepauzeerd door de beheerder</option><option value="plan"${s.reason === 'plan' ? ' selected' : ''}>Plan verlopen</option></select>
    <label for="admStateNote">Bericht voor de leden (niet verplicht)</label><input id="admStateNote" name="note" maxlength="300" value="${esc(s.note ?? '')}">
    <div class="dlga"><button type="button" value="">Annuleren</button><button class="pri" value="ok">Opslaan</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  f.onsubmit = e => {
    e.preventDefault();
    const state = (f.querySelector<HTMLInputElement>('[name=state]:checked')?.value ?? 'active') as BandState['state'];
    save({ state, reason: (f.elements.namedItem('reason') as HTMLSelectElement).value as BandState['reason'], note: (f.elements.namedItem('note') as HTMLInputElement).value });
    end();
  };
  d.onclose = () => d.remove();
  d.showModal();
}

function badgeDialog(b: ABand, done: () => void) {
  const d = document.createElement('dialog');
  d.className = 'dlg'; d.id = 'admBadgeDlg';
  const has = new Set(b.badges.map(x => x.key));
  const custom = b.badges.filter(x => !ov!.badges.some(y => y.key === x.key));
  d.innerHTML = `<form method="dialog"><h2>${icon('star')}<span>Badges van ${esc(b.name)}</span></h2>
    <p class="small">Te zien in de bandgids, op de bandpagina, in ruimtes en bij “Bezet bij”. Alleen beheerders zetten ze; bands kunnen dat niet zelf. “Beheer” is de band van de beheerders: die staat in de bandgids als <i>Contact met beheer</i>.</p>
    ${ov!.badges.map(x => `<label class="admswitch"><input type="checkbox" name="b" value="${x.key}"${has.has(x.key) ? ' checked' : ''}> ${badgePills([x])}</label>`).join('')}
    <div id="admCustom">${custom.map(x => `<label class="admswitch"><input type="checkbox" name="c" value="${esc(JSON.stringify(x))}" checked> ${badgePills([x])}</label>`).join('')}</div>
    <fieldset class="admrow"><legend class="small">Eigen badge</legend><input name="label" maxlength="24" placeholder="bijv. Huisband" aria-label="Tekst van de badge">
      <select name="icon" aria-label="Pictogram">${ov!.badge_icons.map(i => `<option value="${i}">${i}</option>`).join('')}</select></fieldset>
    <div class="dlga"><button type="button" value="">Annuleren</button><button class="pri" value="ok">Opslaan</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = end;
  f.onsubmit = async e => {
    e.preventDefault();
    const list: Partial<Badge>[] = [...f.querySelectorAll<HTMLInputElement>('[name=b]:checked')].map(x => ({ key: x.value }));
    list.push(...[...f.querySelectorAll<HTMLInputElement>('[name=c]:checked')].map(x => JSON.parse(x.value)));
    const label = (f.elements.namedItem('label') as HTMLInputElement).value.trim();
    if (label) list.push({ label, icon: (f.elements.namedItem('icon') as HTMLSelectElement).value });
    if (saved(await adm('PUT', '/api/admin/bands/' + b.id, { badges: list }), 'Badges opgeslagen.')) { end(); done() }
  };
  d.onclose = () => d.remove();
  d.showModal();
}

// ---------- admins ----------
async function drawAdmins(body: HTMLElement, q = '') {
  const r = await adm<Acct[]>('GET', '/api/admin/accounts?q=' + encodeURIComponent(q));
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const admins = r.j.filter(a => a.admin);
  body.innerHTML = `<section><h3>${icon('key')} Beheerders en accounts</h3>
    <p class="small">Elke beheerder kan beheerders toevoegen en intrekken; de laatste kan niet weg. Iedereen die het aangaat krijgt een melding. Zoek op naam, band of gebruikersnaam: dan zie je ook wie iemand uitnodigde, de proeftijd van nieuwe accounts (14 dagen) en een bevriezing. Alleen beheerders zien dit.</p>
    <form id="admAcctQ" class="admrow"><input name="q" class="grow" value="${esc(q)}" placeholder="Zoek een account" aria-label="Zoek een account"><button class="sm">Zoeken</button></form></section>
    <div class="admgrid" id="admAccts">${(q ? r.j : admins).map(a => `<div class="admcard" data-acct="${a.id}"><h3>${esc(a.name)}${a.admin ? ' <span class="admpill warn">Beheerder</span>' : ''}${a.id === ov!.me ? ' <span class="admpill">jij</span>' : ''}</h3>
      <p class="small">${esc(a.bands.join(', ') || 'geen band')}${a.names.length > 1 ? ' · ook bekend als ' + esc(a.names.slice(1).join(', ')) : ''}${a.username ? ' · gebruikersnaam ' + esc(a.username) : ''} · account ${a.id}</p>
      ${trustLine(a)}
      <div class="admrow">${a.admin ? `<button class="sm" data-revoke="${a.id}">Intrekken</button>` : `<button class="sm pri" data-grant="${a.id}">Beheerder maken</button>`}${a.trust?.probation_until ? `<button class="sm" data-lift="${a.id}">Proeftijd opheffen</button>` : ''}${a.trust?.frozen_until ? `<button class="sm" data-unfreeze="${a.id}">Bevriezing opheffen</button>` : ''}</div></div>`).join('') || '<p class="small">Niets gevonden.</p>'}</div>`;
  $<HTMLFormElement>('admAcctQ').onsubmit = e => { e.preventDefault(); drawAdmins(body, ((e.target as HTMLFormElement).elements.namedItem('q') as HTMLInputElement).value) };
  body.onclick = async e => {
    const tr = (e.target as HTMLElement).closest<HTMLElement>('[data-lift],[data-unfreeze]');
    if (tr) {
      const id = +(tr.dataset.lift ?? tr.dataset.unfreeze!);
      if (saved(await adm('PUT', `/api/admin/accounts/${id}/trust`, tr.dataset.lift ? { lift_probation: true } : { unfreeze: true }), tr.dataset.lift ? 'Proeftijd opgeheven.' : 'Bevriezing opgeheven.')) drawAdmins(body, q);
      return;
    }
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-grant],[data-revoke]');
    if (!t) return;
    const id = +(t.dataset.grant ?? t.dataset.revoke!), on = !!t.dataset.grant;
    arm(t, on ? 'Echt beheerder maken?' : 'Echt intrekken?', async () => {
      if (saved(await adm('PUT', `/api/admin/accounts/${id}/admin`, { on }), on ? 'Beheerder gemaakt.' : 'Ingetrokken.')) {
        if (!on && id === ov!.me) { location.reload(); return }
        drawAdmins(body, q);
      }
    });
  };
}

function trustLine(a: Acct) {
  const t = a.trust;
  if (!t) return '';
  const bits = [
    t.invited_by?.length ? 'uitgenodigd door ' + esc(t.invited_by.join(', ')) : '',
    t.probation_until ? `<span class="admpill" data-probation>proeftijd tot ${day(t.probation_until)}</span>` : '',
    t.frozen_until ? `<span class="admpill warn" data-frozen>bevroren${t.frozen_until < 253402300000 ? ' tot ' + day(t.frozen_until) : ''}</span>` : '',
    t.minor ? '<span class="admpill">jonger dan 16</span>' : '',
    t.actions ? `${t.actions} maatregel${t.actions === 1 ? '' : 'en'}` : '',
  ].filter(Boolean);
  return bits.length ? `<p class="small" data-trust>${bits.join(' · ')}</p>` : '';
}

// ---------- reports (Melden), held invites, the moderation log ----------
const CAT: Record<string, string> = { spam: 'Spam of reclame', oplichting: 'Oplichting', intimidatie: 'Intimidatie', onwettig: 'Onwettig (DSA)', anders: 'Anders' };
const MOD: Record<string, string> = { hide: 'verborgen', freeze: 'bevroren', readonly: 'band alleen-lezen', dismiss: 'afgewezen', unfreeze: 'bevriezing opgeheven', lift_probation: 'proeftijd opgeheven',
  invite_review: 'uitnodigingen ter controle', invite_review_off: 'uitnodigingen weer vrij', invite_approve: 'uitnodiging goedgekeurd', invite_reject: 'uitnodiging geweigerd' };

async function drawReports(body: HTMLElement) {
  const [r, h, l] = await Promise.all([adm<Report[]>('GET', '/api/admin/reports'), adm<Held[]>('GET', '/api/admin/invites'), adm<ModEntry[]>('GET', '/api/admin/modlog')]);
  if (!r.ok || !h.ok || !l.ok) { body.textContent = 'Laden lukte niet.'; return }
  const open = r.j.filter(x => x.state === 'open'), done = r.j.filter(x => x.state !== 'open');
  const card = (x: Report) => `<div class="admcard${x.state === 'open' ? ' on' : ''}" data-report-card="${x.id}"><h3>${esc(x.target_label || x.kind)} <span class="admpill">${esc(CAT[x.category] ?? x.category)}</span>
      ${x.minor ? '<span class="admpill warn">minderjarig</span>' : ''}${x.probation ? '<span class="admpill">nieuw account</span>' : ''}${x.hidden ? '<span class="admpill">verborgen</span>' : ''}${x.frozen_until ? '<span class="admpill">bevroren</span>' : ''}${x.state !== 'open' ? ` <span class="admpill">${x.state === 'dismissed' ? 'afgewezen' : 'afgehandeld'}</span>` : ''}</h3>
    <p class="small">Gemeld door ${esc(x.reporter)} · ${day(x.at)} · ${esc(({ message: 'bericht', member: 'persoon', band: 'band' } as Record<string, string>)[x.kind] ?? x.kind)}${x.target_band ? ' · band ' + esc(x.target_band) : ''}</p>
    ${x.note ? `<p>“${esc(x.note)}”</p>` : ''}
    <ol class="admsnap">${x.snapshot.map(s => `<li${s.reported ? ' class="rep"' : ''}><b>${esc(s.who ?? '')}</b> ${esc(s.text)}</li>`).join('')}</ol>
    ${x.decided_by ? `<p class="small">${esc(x.decided_by)}, ${day(x.decided_at)}</p>` : ''}
    <div class="admrow"><input class="grow" data-why maxlength="500" placeholder="Toelichting voor de persoon (niet verplicht)" aria-label="Toelichting">
      ${!x.hidden && x.kind !== 'band' ? `<button class="sm pri" data-act="hide">Verbergen</button>` : ''}
      ${x.kind !== 'band' && !x.frozen_until ? `<button class="sm" data-act="freeze">Bevriezen…</button>` : ''}
      ${x.target_band && x.band_state !== 'readonly' ? `<button class="sm" data-act="readonly">Band alleen-lezen</button>` : ''}
      ${x.state === 'open' ? `<button class="sm" data-act="dismiss">Afwijzen</button>` : ''}</div></div>`;
  body.innerHTML = `<section><h3>${icon('flag')} Meldingen (${open.length})</h3>
    <p class="small">Je ziet alleen wat de melder meestuurde: nooit het gesprek, de ruimte of de band zelf. Elke maatregel (verbergen, bevriezen, alleen-lezen) gaat met uitleg naar de persoon: wat, welke regel, en hoe bezwaar maken. Wie meldde blijft geheim. Alles komt in het moderatielogboek.</p></section>
    <div class="admgrid" id="admReports">${open.map(card).join('') || '<p class="small">Geen open meldingen.</p>'}</div>
    ${done.length ? `<details><summary>Afgehandeld (${done.length})</summary><div class="admgrid">${done.map(card).join('')}</div></details>` : ''}
    <section id="admHeld"><h3>${icon('users')} Uitnodigingen ter controle (${h.j.length})</h3>
      <p class="small">Van bands waarvan twee mensen die één lid uitnodigde een maatregel kregen. De link werkt pas na goedkeuring.</p>
      ${h.j.map(x => `<div class="admrow" data-held="${esc(x.ref)}"><span class="grow"><b>${esc(x.band)}</b> · ${esc(x.by || '?')} · ${esc(x.tier)} · ${day(x.created)}</span><button class="sm pri" data-held-ok="${esc(x.ref)}">Goedkeuren</button><button class="sm" data-held-no="${esc(x.ref)}">Weigeren</button></div>`).join('') || '<p class="small">Geen.</p>'}</section>
    <section><h3>${icon('list')} Moderatielogboek</h3>
      <ul class="admlog" id="admModLog">${l.j.map(e => `<li><span class="small">${day(e.at)}</span><b>${esc(e.actor)}</b><span>${esc(MOD[e.action] ?? e.action)}${e.target ? ': ' + esc(e.target) : ''}${e.report ? ` <span class="small">(melding ${e.report})</span>` : ''}${e.reason ? ` <span class="small">“${esc(e.reason)}”</span>` : ''}</span></li>`).join('') || '<li>Nog niets.</li>'}</ul></section>`;
  body.onclick = async e => {
    const t = e.target as HTMLElement;
    const hb = t.closest<HTMLElement>('[data-held-ok],[data-held-no]');
    if (hb) {
      const ok = !!hb.dataset.heldOk;
      if (saved(await adm('POST', `/api/admin/invites/${encodeURIComponent(hb.dataset.heldOk ?? hb.dataset.heldNo!)}`, { approve: ok }), ok ? 'Uitnodiging werkt nu.' : 'Uitnodiging verwijderd.')) reload();
      return;
    }
    const b = t.closest<HTMLElement>('[data-act]'), c = t.closest<HTMLElement>('[data-report-card]');
    if (!b || !c) return;
    const action = b.dataset.act!, reason = c.querySelector<HTMLInputElement>('[data-why]')!.value;
    let days = 0;
    if (action === 'freeze') {
      const v = await modal({ title: 'Bevriezen', icon: 'lock', ok: 'Bevriezen', field: { label: 'Aantal dagen (0 = tot je het opheft)', value: '7', type: 'number' }, note: 'De persoon kan dan niets plaatsen in gedeelde plekken (ruimtes, contactverzoeken, de sociale onderdelen). In de eigen band werkt alles door.' });
      if (v === null) return;
      days = Math.max(0, Math.floor(+v || 0));
    }
    const msg: Record<string, string> = { hide: 'Verborgen. De persoon krijgt uitleg.', freeze: 'Bevroren. De persoon krijgt uitleg.', readonly: 'De band staat op alleen-lezen.', dismiss: 'Afgewezen.' };
    if (saved(await adm('POST', `/api/admin/reports/${c.dataset.reportCard}`, { action, days, reason }), msg[action])) reload();
  };
}

// ---------- Probleem melden ----------
function issueText(p: Problem) {
  return `### Wat ging er mis\n\n${p.note}\n\n### Omgeving\n\n- Versie: ${p.version}\n- Browser: ${p.browser}${p.screen ? `\n- Scherm: ${p.screen}` : ''}\n- Pagina: \`${p.route}\`\n${p.errors ? `\n### Foutmeldingen\n\n\`\`\`\n${p.errors}\n\`\`\`\n` : ''}\n_Gemeld via Probleem melden; geen namen of songteksten._\n`;
}

async function drawProblems(body: HTMLElement) {
  const r = await adm<Problem[]>('GET', '/api/admin/problems');
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const open = r.j.filter(p => !p.done), done = r.j.filter(p => p.done);
  const card = (p: Problem) => `<div class="admcard${p.done ? '' : ' on'}" data-prob="${p.id}"><h3>${esc(p.name || 'Iemand')} <span class="small">${day(p.created)}</span>${p.done ? ` <span class="admpill">afgehandeld</span>` : ''}</h3>
    <p>${esc(p.note)}</p>
    <p class="small">Pagina <code>${esc(p.route || '–')}</code> · versie ${esc(p.version)} · ${esc(p.browser)}${p.screen ? ' · ' + esc(p.screen) : ''}</p>
    ${p.errors ? `<pre class="small admerr">${esc(p.errors)}</pre>` : ''}
    ${p.done ? `<p class="small">Afgehandeld door ${esc(p.done_by ?? '')}, ${day(p.done)}</p>` : ''}
    <div class="admrow">${p.done ? `<button class="sm" data-reopen="${p.id}">Weer open</button>` : `<button class="sm pri" data-done="${p.id}">${icon('check')} Afgehandeld</button>`}
      <button class="sm" data-issue="${p.id}">${icon('copy')} Kopiëren als GitHub-issue</button></div></div>`;
  body.innerHTML = `<section><h3>${icon('flag')} Probleem melden (${open.length} open)</h3>
    <p class="small">Wat leden melden met <i>Probleem melden</i>. De pagina staat er zonder band of nummers in, foutmeldingen zonder tekst tussen aanhalingstekens. Ziet het eruit als een fout in Akkoord zelf? Kopieer het als GitHub-issue en plak het in je eigen browser op github.com/stronk-dev/Akkoord/issues. Er gaat niets vanzelf naar buiten.</p></section>
    <div class="admgrid" id="admProbs">${open.map(card).join('') || '<p class="small">Geen open meldingen.</p>'}</div>
    ${done.length ? `<details><summary>Afgehandeld (${done.length})</summary><div class="admgrid">${done.map(card).join('')}</div></details>` : ''}`;
  body.onclick = async e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-done],[data-reopen],[data-issue]');
    if (!t) return;
    if (t.dataset.issue) { const p = r.j.find(x => x.id === +t.dataset.issue!)!; toast(await copy(issueText(p)) ? 'Gekopieerd als GitHub-issue.' : 'Kopiëren lukte niet.', 4000, 'nod'); return }
    const id = t.dataset.done ?? t.dataset.reopen;
    if (saved(await adm('PUT', '/api/admin/problems/' + id, { done: !!t.dataset.done }), t.dataset.done ? 'Afgehandeld.' : 'Weer open.')) reload();
  };
}

// ---------- policy pages ----------
async function drawPolicies(body: HTMLElement) {
  const r = await adm<Policy[]>('GET', '/api/admin/policies');
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  body.innerHTML = `<section><h3>${icon('file')} Beleid</h3>
    <p class="small">Deze pagina's zijn voor iedereen te lezen, ook zonder in te loggen, en staan onder het inlogvak. Ze beginnen als sjabloon dat past bij wat Akkoord echt bewaart. Vul de stukken tussen <code>[[ ]]</code> in (wie je bent, waar de server staat, hoe lang back-ups blijven) en pas de rest aan. Opmaak: <code>## kop</code>, <code>- punt</code>, <code>1. punt</code>, <code>**vet**</code>, een lege regel tussen alinea's. Geen juridisch advies.</p></section>
    ${r.j.map(p => `<form class="admcard" data-policy="${p.key}"><h3>${esc(p.title)} <a class="small" href="/${p.key}" target="_blank" rel="noopener">/${p.key}</a>
        <span class="admpill${p.updated ? '' : ' warn'}">${p.updated ? 'laatst gewijzigd ' + day(p.updated) : 'nog het sjabloon'}</span></h3>
      <textarea name="text" rows="14" maxlength="30000" aria-label="Tekst van ${esc(p.title)}">${esc(p.text || p.template)}</textarea>
      <div class="admrow"><button class="pri sm">Opslaan</button>${p.updated ? '<button type="button" class="sm" data-reset>Terug naar het sjabloon</button>' : ''}</div></form>`).join('')}`;
  body.querySelectorAll<HTMLFormElement>('[data-policy]').forEach(f => {
    const key = f.dataset.policy!;
    f.onsubmit = async e => { e.preventDefault(); if (saved(await adm('PUT', '/api/admin/policies/' + key, { text: (f.elements.namedItem('text') as HTMLTextAreaElement).value }))) drawPolicies(body) };
    f.querySelector<HTMLButtonElement>('[data-reset]')?.addEventListener('click', e => arm(e.currentTarget as HTMLElement, 'Echt terug?', async () => { if (saved(await adm('PUT', '/api/admin/policies/' + key, { text: '' }), 'Terug naar het sjabloon.')) drawPolicies(body) }));
  });
}

// ---------- server health ----------
const ago = (s: number) => s < 90 ? `${s} seconden` : s < 5400 ? `${Math.round(s / 60)} minuten` : s < 129600 ? `${Math.round(s / 3600)} uur` : `${Math.round(s / 86400)} dagen`;

async function drawHealth(body: HTMLElement) {
  const r = await adm<Health>('GET', '/api/admin/health');
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const h = r.j, b = h.backup;
  const disk = (label: string, d: Disk, hint: string) => `<div class="admcard"><h3>${esc(label)}</h3><p><b>${size(d.bytes)}</b>${d.path ? ` <span class="small">(${esc(d.path)})</span>` : ''}</p>
    <p class="small">${d.free ? `${size(d.free)} vrij op die schijf. ` : ''}${hint}</p></div>`;
  const backup = !b.configured ? `<p>Niet ingesteld.</p><p class="small">Start de server met <code>-backup-stamp /pad/naar/laatste-backup</code> en laat je back-up (Litestream, rsync van opnames en media) dat bestand aanraken na elke geslaagde run (<code>touch</code>). Dan zie je hier hoe oud de laatste is.</p>`
    : b.missing ? `<p><b>${icon('warn')} Nog nooit</b></p><p class="small">Het stempelbestand bestaat (nog) niet. Draait de back-up wel?</p>`
    : `<p><b>${b.stale ? icon('warn') + ' ' : ''}${ago(b.age ?? 0)} geleden</b> <span class="small">(${day(b.at)})</span></p>${b.stale ? `<p class="small">Ouder dan ${Math.round(b.stale_after / 3600)} uur: kijk of de back-up nog draait.</p>` : '<p class="small">In orde.</p>'}`;
  body.innerHTML = `<section><h3>${icon('device')} Server</h3><p class="small">Een momentopname; herlaad dit tabblad voor nieuwe cijfers. Er gaat niets naar buiten.</p></section>
    <div class="admgrid" id="admHealth">
      <div class="admcard"><h3>Akkoord</h3><p>Versie <b id="admVersion">${esc(h.version)}</b></p><p class="small">Draait sinds ${day(h.started)} (${ago(h.uptime)}) · Go ${esc(h.go)} · ffmpeg ${h.ffmpeg ? 'aan' : 'uit'}</p></div>
      <div class="admcard${b.configured && !b.stale ? '' : ' on'}" id="admBackup" data-stale="${!!b.stale}"><h3>${icon('archive')} Laatste back-up</h3>${backup}</div>
      ${disk('Database', h.db, 'Met het WAL-bestand.')}
      ${disk('Opnames', h.recordings, 'Originelen, afgeleide bestanden en takes.')}
      ${disk("Foto's en video's", h.media, 'Originelen en afgeleide bestanden.')}
    </div>
    <section><h3>Per band</h3><div class="admtable" id="admUsage">${h.bands.map(x => `<div class="admrow"><b class="grow">${esc(x.name)}</b><span class="small">opnames ${size(x.recordings)} · foto's en video's ${size(x.media)}</span></div>`).join('') || '<p class="small">Nog geen bands.</p>'}</div></section>`;
}

// ---------- the audit log ----------
async function drawLog(body: HTMLElement) {
  const r = await adm<Entry[]>('GET', '/api/admin/log');
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  body.innerHTML = `<section><h3>${icon('list')} Logboek</h3><p class="small">Elke beheeractie, ook die op de server zelf (CLI).</p></section>
    <ul class="admlog" id="admLog">${r.j.map(e => `<li><span class="small">${day(e.at)}</span><b>${esc(e.actor)}</b><span>${esc(ACTION[e.action] ?? e.action)}${e.target ? ': ' + esc(e.target) : ''}${e.detail ? ` <span class="small">(${esc(e.detail)})</span>` : ''}</span></li>`).join('') || '<li>Nog niets.</li>'}</ul>`;
}

// ---------- pleinen ----------
// Seed pleinen (region, genre, instrument, topic), decide the bands'
// proposals, rename a plein or change its description (Bewerken), change
// who a plein is for or close it, and read every plein's
// moderation log. Moderators come from the owner band (pleinen.ts).
async function drawPleinen(body: HTMLElement) {
  const [r, bands, log] = await Promise.all([adm<{ pleinen: Plein[]; regions: string[] }>('GET', '/api/admin/pleinen'), adm<ABand[]>('GET', '/api/admin/bands'), adm<PleinLog[]>('GET', '/api/admin/pleinen/log')]);
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const ps = r.j.pleinen, prop = ps.filter(p => p.state === 'voorgesteld'), live = ps.filter(p => p.state === 'open' || p.state === 'gesloten');
  const mine = app.me?.workspace.id;
  const mods = (p: Plein) => p.moderators.map(m => `${m.name} · ${m.band}`).join(', ') || 'nog niemand';
  body.innerHTML = `<section><h3>${icon('globe')} Een plein klaarzetten</h3>
    <p class="small">Pleinen zijn de kanalen van de scene, alleen voor wie is ingelogd. Een band beheert elk plein; de eerste moderator is jij (als het jouw band is) of het eerste lid van die band.</p>
    <form class="form" id="admPlein">
      <div class="admrow"><label class="grow">Naam <input name="title" maxlength="60" placeholder="bij een regio mag dit leeg"></label>
        <label>Soort <select name="kind" id="admPKind"><option value="regio">Regio</option><option value="genre">Genre</option><option value="instrument">Instrument</option><option value="onderwerp" selected>Onderwerp</option></select></label>
        <label id="admPRegion" hidden>Regio <select name="region">${r.j.regions.map(x => `<option>${esc(x)}</option>`).join('')}</select></label></div>
      <label>Waarover <input name="about" maxlength="280" class="grow"></label>
      <div class="admrow"><label class="admswitch"><input type="radio" name="aud" value="muzikanten" checked> Muzikanten (geen aanhang)</label><label class="admswitch"><input type="radio" name="aud" value="iedereen"> Iedereen, ook aanhang</label></div>
      <label>Band die het beheert <select name="owner">${(bands.ok ? bands.j : []).map(b => `<option value="${b.id}"${b.id === mine ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
      <div class="admrow"><button class="pri">Klaarzetten</button></div></form></section>
    <section><h3>Voorstellen van bands (${prop.length})</h3><div class="admgrid" id="admPProps">${prop.map(p => `<div class="admcard" data-plein="${p.id}"><h3>${esc(p.title)} <span class="admpill">${esc(p.kind)}</span></h3>
      ${p.about ? `<p>${esc(p.about)}</p>` : ''}<p class="small">Van ${esc(p.owner)} · ${p.audience === 'iedereen' ? 'iedereen, ook aanhang' : 'muzikanten'} · moderatie: ${esc(mods(p))}</p>
      <div class="admrow"><button class="pri sm" data-papprove="${p.id}">${icon('check')} Goedkeuren</button><button class="sm" data-preject="${p.id}">Afwijzen…</button></div></div>`).join('') || '<p class="small">Geen open voorstellen.</p>'}</div></section>
    <section><h3>Pleinen (${live.length})</h3><div class="admgrid" id="admPList">${live.map(p => `<div class="admcard${p.state === 'gesloten' ? '' : ' on'}" data-plein="${p.id}"><h3>${esc(p.title)} <span class="admpill">${esc(p.kind)}</span>${p.state === 'gesloten' ? ' <span class="admpill warn">gesloten</span>' : ''}</h3>
      ${p.about ? `<p>${esc(p.about)}</p>` : ''}<p class="small">Van ${esc(p.owner)} · moderatie: ${esc(mods(p))}${p.slow ? ` · langzaam (${p.slow} s)` : ''}</p>
      <form class="admpedit" data-pedit hidden><label>Naam <input name="title" maxlength="60" required value="${esc(p.title)}"></label>
        <label>Waarover <textarea name="about" maxlength="280" rows="2">${esc(p.about ?? '')}</textarea></label>
        <div class="admrow"><button class="pri sm">Bewaren</button><button type="button" class="sm" data-pcancel>Annuleren</button></div></form>
      <div class="admrow"><button class="sm" data-pedit-open>${icon('pencil')} Bewerken</button><label>Voor <select data-paud><option value="muzikanten"${p.audience === 'muzikanten' ? ' selected' : ''}>muzikanten</option><option value="iedereen"${p.audience === 'iedereen' ? ' selected' : ''}>iedereen, ook aanhang</option></select></label>
        <button class="sm" data-pstate="${p.state === 'gesloten' ? 'open' : 'gesloten'}">${p.state === 'gesloten' ? 'Weer openen' : 'Sluiten (alleen-lezen)'}</button></div></div>`).join('') || '<p class="small">Nog geen pleinen.</p>'}</div></section>
    <section><h3>${icon('list')} Moderatie in de pleinen</h3><ul class="admlog" id="admPLog">${(log.ok ? log.j : []).map(e => `<li><span class="small">${day(Math.round(e.at / 1000))}</span><b>${esc(e.actor || 'Beheer')}</b><span>${esc(ps.find(p => p.id === e.plein)?.title ?? '')}: ${esc(e.action)}${e.reason ? ` (${esc(e.reason)})` : ''}${e.snapshot ? ` <span class="small">“${esc(e.snapshot.slice(0, 140))}”</span>` : ''}</span></li>`).join('') || '<li>Nog niets.</li>'}</ul></section>`;
  const f = $<HTMLFormElement>('admPlein');
  f.onchange = () => { $('admPRegion').hidden = (f.elements.namedItem('kind') as HTMLSelectElement).value !== 'regio' };
  f.onsubmit = async e => {
    e.preventDefault();
    const v = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
    const kind = v('kind');
    const x = await adm('POST', '/api/admin/pleinen', { title: v('title'), kind, region: kind === 'regio' ? v('region') : '', about: v('about'), audience: (f.elements.namedItem('aud') as RadioNodeList).value, owner: +v('owner') });
    if (saved(x, 'Klaargezet.')) drawPleinen(body);
  };
  body.onclick = async e => {
    const t = e.target as HTMLElement;
    const ap = t.closest<HTMLElement>('[data-papprove]'), rj = t.closest<HTMLElement>('[data-preject]'), st = t.closest<HTMLElement>('[data-pstate]');
    if (ap) { if (saved(await adm('POST', `/api/admin/pleinen/${ap.dataset.papprove}`, { approve: true }), 'Goedgekeurd: het plein is open.')) drawPleinen(body); return }
    if (rj) {
      const note = await modal({ title: 'Voorstel afwijzen', icon: 'x', ok: 'Afwijzen', field: { label: 'Waarom (de band ziet dit; mag leeg: typ een streepje)' } });
      if (note === null) return;
      if (saved(await adm('POST', `/api/admin/pleinen/${rj.dataset.preject}`, { approve: false, note: note === '-' || note === true ? '' : note }), 'Afgewezen.')) drawPleinen(body);
      return;
    }
    if (st) { const id = st.closest<HTMLElement>('[data-plein]')!.dataset.plein; if (saved(await adm('PUT', `/api/admin/pleinen/${id}`, { state: st.dataset.pstate }))) drawPleinen(body) }
    const ed = t.closest<HTMLElement>('[data-pedit-open],[data-pcancel]');
    if (ed) {
      const card = ed.closest<HTMLElement>('[data-plein]')!, f = card.querySelector<HTMLFormElement>('[data-pedit]')!;
      f.hidden = !!ed.dataset.pcancel || !f.hidden;
      card.querySelector<HTMLElement>('[data-pedit-open]')!.hidden = !f.hidden;
      if (!f.hidden) f.querySelector<HTMLInputElement>('[name=title]')!.focus();
    }
  };
  body.onsubmit = async e => {
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('[data-pedit]');
    if (!f) return;
    e.preventDefault();
    const id = f.closest<HTMLElement>('[data-plein]')!.dataset.plein;
    const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
    if (saved(await adm('PUT', `/api/admin/pleinen/${id}`, { title: v('title'), about: v('about') }), 'Bewaard.')) drawPleinen(body);
  };
  body.querySelectorAll<HTMLSelectElement>('[data-paud]').forEach(s => s.onchange = async () => {
    const id = s.closest<HTMLElement>('[data-plein]')!.dataset.plein;
    if (saved(await adm('PUT', `/api/admin/pleinen/${id}`, { audience: s.value }))) drawPleinen(body);
  });
}

// ---------- Ik → Account: becoming admin ----------
/** The "Beheer" box in Ik → Account (account.ts puts #aAdmin on the page). */
export function drawAdminBox() {
  const box = document.getElementById('aAdmin');
  if (!box || !app.me) return;
  const me = app.me;
  const html = me.admin ? `<h3>Beheer</h3><div class="accountBox"><b>${icon('key')} Je bent beheerder van deze server</b>
      <span class="small">Pauzes, toegang, aanvragen, bands en beheerders.</span><div class="row"><button data-adm="go" class="pri">Naar Beheer</button></div></div>`
    : me.admin_offer ? `<h3>Beheer</h3><div class="accountBox" id="admOffer"><b>${icon('key')} Jij bent de eerste op deze server</b>
      <span class="small">Er is nog geen beheerder. Wil jij het worden? Dan kun je uitnodigen pauzeren, aanvragen voor nieuwe bands goedkeuren en bands beheren. Dit wordt je maar één keer gevraagd; later kan het met <code>akkoord admin claim</code> op de server.</span>
      <div class="row"><button class="pri" data-adm="accept">Maak mij beheerder</button><button data-adm="decline">Niet nu</button></div></div>`
    : `<details id="admClaim"><summary>Beheerder van deze server worden</summary><form class="accountBox" id="admClaimForm">
      <span class="small">Draai op de server <code>akkoord admin claim</code> (of <code>make admin ARGS=claim</code>): dat geeft een code van 12 tekens, 10 minuten geldig. Typ hem hier. Je bevestigt eerst dat jij het bent.</span>
      <label for="admCode">Beheerderscode</label><input id="admCode" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="20" required placeholder="K7QM-3XPA-H4KD">
      <div class="row"><button class="pri">Beheerder worden</button></div><span class="small" role="alert" id="admClaimMsg"></span></form></details>`;
  if (box.dataset.html === html) return;
  box.dataset.html = html; box.innerHTML = html;
  box.querySelector('[data-adm=go]')?.addEventListener('click', () => nav('/beheer'));
  box.querySelector('[data-adm=accept]')?.addEventListener('click', () => offer(true));
  box.querySelector('[data-adm=decline]')?.addEventListener('click', () => offer(false));
  box.querySelector<HTMLFormElement>('#admClaimForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('admClaimMsg');
    let r = await api('POST', '/api/account/admin-claim', { code: $<HTMLInputElement>('admCode').value });
    if (r.status === 403 && r.j?.reauth) { if (!await reauth()) return; r = await api('POST', '/api/account/admin-claim', { code: $<HTMLInputElement>('admCode').value }) }
    if (!r.ok) { msg.textContent = r.status === 429 ? 'Te veel pogingen. Wacht een minuut.' : 'Die code klopt niet, is al gebruikt of verlopen.'; mascot('shake'); return }
    await becameAdmin();
  });
}

async function offer(accept: boolean) {
  let r = await api('POST', '/api/account/admin-offer', { accept });
  if (r.status === 403 && r.j?.reauth) { if (!await reauth()) return; r = await api('POST', '/api/account/admin-offer', { accept }) }
  if (!r.ok) { toast('Dat lukte niet.', 5000, 'shake'); return }
  if (accept) await becameAdmin();
  else if (app.me) { app.me.admin_offer = false; drawAdminBox() }
}

async function becameAdmin() {
  toast('Je bent nu beheerder van deze server.', 6000, 'nod');
  await refreshMe();
}

/** Admin status and a band pause changed: take them over from /api/me. */
async function refreshMe() {
  const r = await api('GET', '/api/me', undefined, true);
  if (!r.ok || !app.me) return;
  app.me.admin = r.j.admin; app.me.admin_offer = r.j.admin_offer; app.me.band_status = r.j.band_status;
  drawPausedBar(); drawAdminBox();
}

// ---------- a band in grace or read-only ----------
function drawPausedBar() {
  style();
  let el = document.getElementById('bandPausedBar');
  const p = app.me?.band_status;
  if (!p) { if (el) el.hidden = true; return }
  if (!el) { el = document.createElement('div'); el.id = 'bandPausedBar'; el.setAttribute('role', 'status'); $('inbox').after(el) }
  el.hidden = false;
  el.dataset.state = p.state;
  el.innerHTML = `${icon(p.state === 'grace' ? 'warn' : 'lock')}<span>${bandStateText(p)}${p.note ? ` Bericht van de beheerder: “${esc(p.note)}”` : ''}</span>`;
}

// The header button for admins (16 Dec): a lock icon
// left of search, with a count of what waits (requests, reports, held invites). Only for admins.
let admBtn: HTMLButtonElement | null = null;
async function drawAdmBtn() {
  const b = admBtn; if (!b) return;
  const on_ = !!app.me?.admin;
  b.hidden = !on_;
  b.setAttribute('aria-current', location.pathname.replace(/^\/b\/[^/]+/, '').startsWith('/beheer') ? 'page' : 'false');
  if (!on_) return;
  const r = await api<{ open_requests?: number; open_reports?: number; held_invites?: number; open_problems?: number }>('GET', '/api/admin', undefined, true);
  const n = r.ok ? (r.j.open_requests ?? 0) + (r.j.open_reports ?? 0) + (r.j.held_invites ?? 0) + (r.j.open_problems ?? 0) : 0;
  b.querySelector('.nb')?.remove();
  if (n) b.insertAdjacentHTML('beforeend', `<span class="nb" aria-hidden="true">${n > 99 ? '99+' : n}</span>`);
  b.setAttribute('aria-label', n ? `Beheer: ${n} ${n === 1 ? 'ding wacht' : 'dingen wachten'}` : 'Beheer');
}
export function initBeheer() {
  style();
  admBtn = Object.assign(document.createElement('button'), { id: 'admBtn', hidden: true, type: 'button' });
  admBtn.dataset.tip = 'Beheer van deze server: aanvragen, meldingen, bands, pauzes';
  admBtn.setAttribute('aria-label', 'Beheer');
  admBtn.innerHTML = icon('lock');
  (document.getElementById('srchBtn') ?? $('noticeBtn')).before(admBtn);
  admBtn.onclick = () => nav('/beheer');
  addEventListener('popstate', () => void drawAdmBtn());
  setInterval(() => { if (!document.hidden) void drawAdmBtn() }, 60000);
  on('me', () => { drawPausedBar(); drawAdminBox(); void drawAdmBtn() });
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'admin') void drawAdmBtn();
    if (e.topic === 'admin' && $('vAdmin')?.classList.contains('active')) drawTab();
    if (e.topic === 'band' || e.topic === 'security') refreshMe();
  });
}
