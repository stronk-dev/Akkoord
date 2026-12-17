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
import { drawStemLoad, stemLoadCSS, type StemInfo } from './stemload.ts';
import { drawPartPolicy, partPolicyCSS } from './partpolicy.ts';
import { drawServerTab } from './about.ts';

interface Pause { on: boolean; message: string }
interface Config { pauses: Record<string, Pause>; access: 'open' | 'allowlist'; bands_per_week: number; pow_bits: number; push: boolean; public_agenda: boolean }
interface Plan { key: string; label: string; max_members: number; storage_mb: number; media_mb: number; may_invite: boolean; may_public?: boolean; bands: number }
interface Overview { config: Config; plans: Plan[]; open_requests: number; open_problems: number; open_reports: number; held_invites: number; badges: Badge[]; badge_icons: string[]; me: number; admins: number }
interface Snap { id?: number; who?: string; text: string; at?: number; reported?: boolean }
interface Report { id: number; kind: string; target: number; target_label: string; target_band?: string; reporter: string; category: string; note?: string; snapshot: Snap[]; state: 'open' | 'actioned' | 'dismissed'; decided_by?: string; decided_at?: number; at: number; minor?: boolean; probation?: boolean; hidden?: boolean; frozen_until?: number; band_state?: string }
interface ModEntry { id: number; at: number; actor: string; action: string; target: string; report?: number; reason?: string }
interface Held { ref: string; band: string; band_id: number; by: string; tier: string; created: number }
interface Trust { probation_until?: number; frozen_until?: number; minor?: boolean; invited_by?: string[]; actions?: number }
interface Req { id: number; state: string; name: string; band: string; note: string; contact?: string; created: number; expires: number; decided_by?: string; decided_at?: number; decision_note?: string; same_client: number; band_id?: number }
interface BandState { state: 'active' | 'grace' | 'readonly'; reason?: 'admin' | 'plan' | 'rustend'; note?: string; since?: number }
interface ABand { id: number; name: string; slug: string; members: number; storage: number; parts_bytes?: number; plan: string; allowed: boolean; status: BandState; created: number; last_active?: number; badges: Badge[]; invite_review?: boolean }
interface Acct { id: number; name: string; names: string[]; bands: string[]; username?: string; admin: boolean; created: number; trust?: Trust }
interface Entry { id: number; at: number; actor: string; action: string; target: string; detail?: string }
interface Plein { id: number; title: string; kind: string; about?: string; audience: string; state: string; owner: string; slow: number; moderators: { name: string; band: string }[] }
interface PleinLog { id: number; plein: number; at: number; actor: string; action: string; reason?: string; snapshot?: string }

interface Problem { id: number; name: string; note: string; route: string; version: string; browser: string; screen?: string; errors?: string; created: number; done?: number; done_by?: string }
interface Policy { key: string; title: string; text: string; updated: number; template: string }
interface Disk { path?: string; bytes: number; free?: number }
interface Health extends StemInfo { version: string; go: string; started: number; uptime: number; db: Disk; recordings: Disk; media: Disk; ffmpeg: boolean; open_problems: number;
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
  storage_revoke: 'toegang van opslagwerker ingetrokken', storage: 'opslagkeuze gewijzigd',
  job_retry: 'verwerking opnieuw gestart', parts_policy: 'automatische verwerking van partijen gewijzigd',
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
${stemLoadCSS}
${partPolicyCSS}
#vAdmin{overflow:auto;width:100%;container:admin / inline-size}
.admwrap{max-width:1024px;margin:0 auto;padding:20px;display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-content:start;overflow-wrap:anywhere}
.admwrap h2,.admwrap h3{margin:0;display:flex;align-items:center;gap:8px;line-height:1.3}
.admwrap h2{font-size:22px}
.admwrap h3{font-size:17px;flex-wrap:wrap}
.admwrap :is(h2,h3)>.ic{flex:none;color:var(--accent-text)}
.admwrap p{margin:0;line-height:1.5}
.admwrap>p{margin-top:-6px}
.admheading{display:grid;gap:4px}
.admwrap button{white-space:normal;min-width:0;max-width:100%;padding-block:6px;line-height:1.25}
.admwrap button.sm{min-height:38px;padding-inline:12px}
.admSelect{display:none}
.admtabs{display:grid;grid-auto-rows:1fr;grid-template-columns:1.75fr 1.15fr 1.15fr .8fr .85fr 1fr .85fr 1.95fr .95fr;gap:5px}
.admtabs button{font-size:14px;padding-inline:4px;min-height:40px}
.admtabs button[aria-selected=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
#admBody,.admabout,.admtable{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-content:start}
.admwrap>section,#admBody>section,.admcard,#admBody>details{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0;align-content:start}
.admwrap>section,#admBody>section,.admcard{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}
#admBody>section:has(.admgrid),#admBody>section.admplans{background:none;border:0;padding:4px 0}
#admBody>details summary{cursor:pointer;padding:8px 0;font-weight:600}
.admgrid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}
.admgrid>p:only-child{grid-column:1/-1}
.admgrid>.admcard{display:flex;flex-direction:column;gap:10px}
.admgrid>.admcard>.admrow:last-child{margin-top:auto}
.admrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center;min-width:0}
.admrow .grow{flex:1 1 200px;min-width:0}
.admwrap .form{max-width:none}
.admwrap .field,.admwrap .form,.admwrap .admrow>*{min-width:0}
.admwrap :is(input:not([type=checkbox],[type=radio]),select,textarea){min-width:0;max-width:100%;width:100%;text-overflow:ellipsis}
.admwrap .field{margin:0}
.admswitch{display:flex;gap:8px;align-items:center;min-height:32px;font-weight:600;cursor:pointer;min-width:0}
.admswitch input{width:20px;height:20px;flex:none;margin:0}
.admswitch>.ic{flex:none;width:17px;height:17px}
.admswitch .small{font-weight:400}
.admcard.on{border-color:var(--acc)}
.admpedit{display:grid;gap:6px}.admpedit[hidden]{display:none}.admpedit label{display:grid;gap:2px;font-size:14px}.admpedit input,.admpedit textarea{width:100%;box-sizing:border-box}
.admpill{font-size:11px;font-weight:700;padding:2px 7px;border-radius:9px;background:var(--line)}
.admpill.warn{background:var(--action);color:#fff}
#admPauses,.admchoices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
#admPauses p{flex:1}
#admPauses .admswitch{line-height:1.3}
#admPauses .admswitch:has(:checked){color:var(--accent-text)}
.admwrap .admchoices .check{padding:12px;border:1px solid var(--line);border-radius:10px}
.admchoices .check:has(:checked){border-color:var(--acc)}
.admchoices .check>span{gap:4px}
#admNums{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;align-items:end;gap:12px;border-top:1px solid var(--line);padding-top:14px}
.admplanfields{display:grid;gap:12px;grid-template-columns:1fr 1.65fr repeat(3,minmax(100px,.8fr));align-items:end}
.admplanfields .plan-id{display:grid;gap:2px;align-self:center;line-height:1.3}
.admplanfoot{display:flex;align-items:center;gap:10px 18px;flex-wrap:wrap}
.admplanfoot .admrow{margin-left:auto}
.admplanfoot .admswitch{font-weight:500;font-size:14px}
.admsearch,.admbandplan,.admmessage{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:10px}
.admbandplan .admswitch{min-height:38px;font-size:14px}
#admJobs{display:grid;gap:12px}
#admJobs h3,#admStorage h3{margin-right:auto}
.admWorker{display:grid;gap:10px;padding:12px;background:var(--bg);border-radius:10px}
.admWorker .admrow{justify-content:space-between}
.admWorker dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(126px,100%),1fr));gap:10px;margin:0}
.admWorker dd{margin:2px 0 0;font-weight:650;font-variant-numeric:tabular-nums}
.admWorker button{min-height:42px}
.admWorker [role=alert]{color:var(--accent-text)}
.admpl{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr) auto;gap:12px;align-items:end;border-top:1px solid var(--line);padding-top:12px}
.admpl label,.admpl>div{display:grid;gap:6px;min-width:0}
.admpl select{width:100%;min-width:0;text-overflow:ellipsis}
.admpl select,.admpl button{min-height:40px}
@container admin (max-width:680px){
 .admpl{grid-template-columns:minmax(0,1fr) auto;gap:10px}
 .admpl>:first-child{grid-column:1/-1}
 .admpl select,.admpl button{min-height:44px}
}
.admjob{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) 9em 10em;gap:8px 16px;align-items:center;padding:12px 0;border-top:1px solid var(--line)}
.admjob .admpill{justify-self:start}
.admjob button{justify-self:end}
.admjob b,.admjob .small{display:block}
.admjob b{line-height:1.35}
@container admin (max-width:740px){
 .admjob{grid-template-columns:minmax(0,1fr) auto}
 .admjob .admpill{grid-row:1;grid-column:2;justify-self:end}
 .admjob button{min-height:40px}
}
.admcard .admreason{margin-block:4px}
#admPlein .checks,#admAbout .checks{gap:4px}
#admPlein .check,#admAbout .check{align-items:center;min-height:36px}
#admLinks{display:grid;gap:12px}
#admLinks .field-pair{grid-template-columns:minmax(0,1fr) minmax(0,2fr)}
#admAbout>h3:not(:first-child){border-top:1px solid var(--line);padding-top:16px}
#admShutdown{min-height:140px;resize:vertical;line-height:1.5}
#admAbout .actions a{display:inline-flex;align-items:center;min-height:36px;margin-left:auto}
#admStateDlg .admswitch{align-items:flex-start}
#admStateDlg .admswitch input{margin-top:1px}
:is(#admStateDlg,#admBadgeDlg) form{grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere}
:is(#admStateDlg,#admBadgeDlg) .field{margin:0}
:is(#admStateDlg,#admBadgeDlg) :is(input:not([type=checkbox],[type=radio]),select){width:100%;min-width:0}
#admCustom:empty{display:none}
#admCustom{display:grid;gap:10px}
#admBadgeDlg fieldset{min-width:0;margin:0;border:1px solid var(--line);border-radius:10px;padding:12px}
#admBadgeDlg .field-pair{grid-template-columns:repeat(auto-fit,minmax(min(100%,135px),1fr))}
.admlog{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:4px;font-size:14px}
.admlog li{display:grid;grid-template-columns:145px minmax(100px,1fr) minmax(0,3fr);gap:8px;padding:10px;border-radius:8px;background:var(--card)}
.admlog li>*{min-width:0}
.admlog li:has(>span){border-bottom:1px solid var(--line)}
.admsnap{margin:0;padding-left:20px;display:grid;gap:4px;font-size:14px}
.admsnap li{overflow-wrap:anywhere}.admsnap li.rep{font-weight:600}
@container admin (max-width:940px){
  .admtabs{grid-template-columns:repeat(4,minmax(0,1fr))}
}
@container admin (max-width:790px){
  .admwrap{padding:14px}
  .admplanfields{grid-template-columns:repeat(6,minmax(0,1fr))}
  .admplanfields>*{grid-column:span 2}
  .admplanfields>:nth-child(-n+2){grid-column:span 3}
  #admPauses .admmessage{grid-template-columns:minmax(0,1fr)}
  #admPauses .admmessage button{justify-self:start}
}
@container admin (max-width:660px){
  .admwrap{padding:12px;gap:12px}
  .admwrap h2{font-size:19px}
  .admtabs{display:none}
  .admSelect{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:10px;font-size:14px}
  .admSelect select{width:100%;font-size:16px}
  .admtabs button{font-size:13px;padding-inline:3px}
  .admwrap>section,#admBody>section,.admcard{padding:12px}
  .admwrap button.sm,.admwrap :is(select,input:not([type=checkbox],[type=radio])){min-height:42px}
  #admPauses,.admchoices,#admLinks .field-pair{grid-template-columns:minmax(0,1fr)}
  #admPauses .admmessage{grid-template-columns:minmax(0,1fr) auto}
  .admlog li{grid-template-columns:minmax(0,1fr);gap:4px}
  #admNums{grid-template-columns:repeat(2,minmax(0,1fr))}
  #admNums button{grid-column:1/-1}
  .admplanfoot{display:grid;grid-template-columns:minmax(0,1fr);gap:5px}
  .admplanfoot .admrow{margin:5px 0 0}
  .admplanfoot button{flex:1}
  .admplanfields{gap:10px 8px}
  .admplanfields .field>span{font-size:12px}
  .admwrap .admrow[data-held] .grow{flex-basis:100%}
  #admAbout .actions button{flex:auto}
  #admAbout .actions a{margin-left:0;width:100%;justify-content:center}
  #admNotice .admrow .small{flex-basis:100%}
}
@container admin (max-width:420px){
  #admPauses .admmessage,#admNums,.admbandplan{grid-template-columns:minmax(0,1fr)}
  #admPauses .admmessage button{justify-self:stretch}
  .admbandplan{gap:4px}
}
.admerr{white-space:pre-wrap;margin:0;background:var(--bg);padding:6px 8px;border-radius:8px;overflow-wrap:anywhere}
.admcard textarea{width:100%;min-width:0;font:13px/1.45 ui-monospace,Menlo,Consolas,monospace;box-sizing:border-box}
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
  const requested = new URLSearchParams(location.search).get('tab');
  tab = TABS.find(([key]) => requested === key)?.[0] ?? 'algemeen';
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
    <label class="admSelect">Onderdeel<select aria-label="Beheeronderdeel">${TABS.map(([k,l])=>`<option value="${k}"${k===tab?' selected':''}>${esc(l)}${k==='aanvragen' && ov!.open_requests ? ' ('+ov!.open_requests+')' : k==='meldingen' && (ov!.open_problems+ov!.open_reports+ov!.held_invites) ? ' ('+(ov!.open_problems+ov!.open_reports+ov!.held_invites)+')' : ''}</option>`).join('')}</select></label>
    <div class="admtabs" role="tablist" aria-label="Beheer">${TABS.map(([k, l]) => `<button role="tab" id="admTab-${k}" aria-controls="admBody" tabindex="${k === tab ? 0 : -1}" data-tab="${k}" aria-selected="${k === tab}">${esc(l)}${k === 'aanvragen' && ov!.open_requests ? ` <span class="admpill warn" id="admOpen">${ov!.open_requests}</span>` : ''}${k === 'meldingen' && ov!.open_problems ? ` <span class="admpill" id="admProbN" data-tip="Probleem melden">${ov!.open_problems}</span>` : ''}${k === 'meldingen' && (ov!.open_reports + ov!.held_invites) ? ` <span class="admpill warn" id="admReportsN">${ov!.open_reports + ov!.held_invites}</span>` : ''}</button>`).join('')}</div>
    <div id="admBody"></div>`;
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('.admtabs button')];
  const selector = root.querySelector<HTMLSelectElement>('.admSelect select')!;
  selector.onchange = () => tabs.find(b=>b.dataset.tab===selector.value)?.click();
  for (const [i, b] of tabs.entries()) {
    b.onclick = () => {
      if (b.getAttribute('aria-selected') === 'true') return;
      tab = b.dataset.tab as Tab;
      selector.value = tab;
      history.pushState(null,'','/beheer?tab='+tab);
      for (const x of tabs) { x.setAttribute('aria-selected', String(x === b)); x.tabIndex = x === b ? 0 : -1 }
      drawTab();
    };
    b.onkeydown = e => {
      const col = getComputedStyle(b.parentElement!).gridTemplateColumns.split(' ').length;
      const next = new Map([['ArrowLeft', i - 1], ['ArrowRight', i + 1], ['ArrowUp', i - col], ['ArrowDown', i + col], ['Home', 0], ['End', tabs.length - 1]]).get(e.key);
      if (next === undefined) return;
      e.preventDefault(); e.stopPropagation();
      const dest = tabs[(next + tabs.length) % tabs.length];
      dest.focus(); dest.click();
    };
  }
  drawTab();
}

function drawTab() {
  const old = $('admBody');
  if (!old || !ov) return;
  // A slow response for a previous tab must never redraw the active panel.
  const body = document.createElement('div');
  body.id = 'admBody';
  body.setAttribute('role', 'tabpanel');
  body.setAttribute('aria-labelledby', 'admTab-' + tab);
  old.replaceWith(body);
  switch (tab) {
    case 'algemeen': return drawGeneral(body);
    case 'aanvragen': return drawRequests(body);
    case 'meldingen': {
      // Melden (reports about people and messages), then Probleem melden (something broke).
      body.innerHTML = '<div id="admRepBox"></div><div id="admProbBox"></div>';
      return Promise.all([drawReports($('admRepBox')), drawProblems($('admProbBox'))]);
    }
    case 'bands': return drawBands(body);
    case 'pleinen': return drawPleinen(body);
    case 'beheerders': return drawAdmins(body);
    case 'beleid': return drawPolicies(body);
    case 'server': {
      // The broadcast and Over deze server (about.ts), then the server's health (data rights).
      body.innerHTML = '<div id="admAboutBox"></div><div id="admPushBox"></div><div id="admAgendaBox"></div><section class="admcard" id="admStorage"></section><section class="admcard" id="admPartPolicy"></section><section class="admcard" id="admJobs"></section><div id="admHealthBox"></div>';
      drawPush($('admPushBox'));
      drawPublicAgenda($('admAgendaBox'));
      return Promise.all([drawServerTab($('admAboutBox'), adm, saved), drawHealth($('admHealthBox')), drawJobs($('admJobs')), drawStorage($('admStorage')),
        drawPartPolicy($('admPartPolicy'), adm, size, () => {
          void drawJobs($('admJobs'));
          body.querySelector<HTMLButtonElement>('#admStems button')?.click();
        })]);
    }
    case 'logboek': return drawLog(body);
  }
}

async function reload() {
  const panel = $('admBody');
  const r = await adm<Overview>('GET', '/api/admin');
  if (r.ok) ov = r.j;
  if (panel?.isConnected) drawTab();
}

function saved(r: ApiRes, ok = 'Opgeslagen.') {
  if (r.ok) { toast(ok, 3000, 'nod'); return true }
  toast(r.j?.last_admin ? 'De laatste beheerder kan niet weg.' : r.j?.in_use ? 'Dit plan is nog in gebruik.' : r.status === 400 ? 'Dat klopt niet: ' + (r.j?.error ?? '') : 'Opslaan lukte niet.', 6000, 'shake');
  return false;
}

// ---------- pauses, access, plans ----------
function drawGeneral(body: HTMLElement) {
  const c = ov!.config;
  body.innerHTML = `<div class="admheading"><h3>${icon('pause')} Pauzes</h3>
    <p class="small">Aan- en uitzetten werkt meteen. Je kunt het bericht ook apart opslaan.</p></div>
    <div class="admgrid" id="admPauses">${PAUSES.map(([k, l, d]) => `<form class="admcard form${c.pauses[k]?.on ? ' on' : ''}" data-pause="${k}">
      <label class="admswitch"><input type="checkbox" name="on"${c.pauses[k]?.on ? ' checked' : ''}> ${esc(l)}</label>
      <p class="small">${esc(d)}</p>
      <div class="admmessage"><label class="field"><span>Bericht tijdens de pauze</span>
      <input id="pm-${k}" name="message" maxlength="300" value="${esc(c.pauses[k]?.message ?? '')}" placeholder="Bijv. tot maandag dicht"></label>
      <button class="sm">Bericht opslaan</button></div></form>`).join('')}</div>
    <section><h3>${icon('lock')} Toegang</h3>
      <div class="admchoices" role="radiogroup" aria-label="Toegang">
        <label class="check"><input type="radio" name="access" value="open"${c.access === 'open' ? ' checked' : ''}><span><b>Open</b>
          <span class="small">Elke band mag uitnodigen. Elk goedgekeurd lid mag een band beginnen.</span></span></label>
        <label class="check"><input type="radio" name="access" value="allowlist"${c.access === 'allowlist' ? ' checked' : ''}><span><b>Alleen toegestane bands</b>
          <span class="small">Alleen de bands die je onder Bands toestaat mogen mensen uitnodigen en nieuwe bands beginnen. De andere werken gewoon door.</span></span></label>
      </div>
      <form id="admNums"><label class="field"><span>Nieuwe bands per persoon per week</span><input type="number" name="bands_per_week" min="0" max="100" required value="${c.bands_per_week}"></label>
        <label class="field"><span>Rekenwerk tegen bots (bits)</span><input type="number" name="pow_bits" min="8" max="28" required value="${c.pow_bits}"></label><button class="sm">Opslaan</button></form>
      <p class="small">Bij 16 bits rekent een telefoon een paar tellen om een band aan te vragen. Elke extra bit verdubbelt die tijd.</p></section>
    <section class="admplans"><h3>${icon('layers')} Plannen</h3>
      <p class="small">Stel per plan de rechten en limieten van een band in. Gebruik 0 voor onbeperkt. Alle plannen zijn gratis.</p>
      <div class="admtable">${ov!.plans.map(p => planRow(p)).join('')}${planRow({ key: '', label: '', max_members: 0, storage_mb: 0, media_mb: 0, may_invite: true, may_public: true, bands: 0 })}</div></section>`;
  // These forms are independent. Updating one must leave drafts and focus in the others alone.
  body.querySelectorAll<HTMLFormElement>('[data-pause]').forEach(f => {
    const key = f.dataset.pause!, toggle = f.querySelector<HTMLInputElement>('[name=on]')!;
    const submit = f.querySelector('button')!;
    const send = async () => {
      if (submit.disabled) return;
      const pause = { on: toggle.checked, message: (f.elements.namedItem('message') as HTMLInputElement).value };
      toggle.disabled = submit.disabled = true;
      try {
        const r = await adm('PUT', '/api/admin/pauses/' + key, pause);
        if (saved(r, pause.on ? 'Gepauzeerd.' : 'Pauze opgeheven.')) {
          c.pauses[key] = pause;
          f.classList.toggle('on', pause.on);
        } else toggle.checked = !!c.pauses[key]?.on;
      } finally { toggle.disabled = submit.disabled = false }
    };
    toggle.onchange = send;
    f.onsubmit = e => { e.preventDefault(); send() };
  });
  const access = body.querySelectorAll<HTMLInputElement>('[name=access]');
  access.forEach(x => x.onchange = async () => {
    access.forEach(b => b.disabled = true);
    try {
      if (saved(await adm('PUT', '/api/admin/access', { mode: x.value }))) c.access = x.value as Config['access'];
      else access.forEach(b => b.checked = b.value === c.access);
    } finally { access.forEach(b => b.disabled = false) }
  });
  $<HTMLFormElement>('admNums').onsubmit = async e => {
    e.preventDefault();
    const f = e.target as HTMLFormElement, n = (k: string) => +(f.elements.namedItem(k) as HTMLInputElement).value;
    const values = { bands_per_week: n('bands_per_week'), pow_bits: n('pow_bits') };
    if (saved(await adm('PUT', '/api/admin/numbers', values))) Object.assign(c, values);
  };
  const plans = body.querySelector<HTMLElement>('.admtable')!;
  // Reconcile just the submitted row with the server's normalized plan.
  // Leave other forms in place, including a half-filled new plan.
  async function refreshPlan(f: HTMLFormElement) {
    const r = await adm<Overview>('GET', '/api/admin');
    if (!r.ok || !ov) return;
    ov.plans = r.j.plans;
    if (!body.isConnected) return;
    const add = plans.querySelector<HTMLFormElement>('form[data-plan=""]')!;
    const plan = ov.plans.find(p => p.key === f.dataset.plan);
    if (plan) {
      f.insertAdjacentHTML('afterend', planRow(plan));
      bindPlan(f.nextElementSibling as HTMLFormElement);
      f.remove();
      return;
    }
    if (f === add) add.reset();
    else f.remove();
    const keys = new Set([...plans.querySelectorAll('form')].map(row => row.dataset.plan));
    for (const p of ov.plans) {
      if (keys.has(p.key)) continue;
      add.insertAdjacentHTML('beforebegin', planRow(p));
      bindPlan(add.previousElementSibling as HTMLFormElement);
    }
  }
  function bindPlan(f: HTMLFormElement) {
    const val = (k: string) => (f.elements.namedItem(k) as HTMLInputElement);
    f.onsubmit = async e => {
      e.preventDefault();
      const key = f.dataset.plan || val('key').value.trim().toLowerCase();
      if (!key) { val('key').focus(); return }
      if (!f.dataset.plan && ov?.plans.some(p => p.key === key)) {
        toast('Dit plan bestaat al. Pas het aan in de rij hierboven.', 5000, 'shake');
        val('key').focus(); return;
      }
      const r = await adm('PUT', '/api/admin/plans/' + encodeURIComponent(key), { label: val('label').value, max_members: +val('max_members').value, storage_mb: +val('storage_mb').value, media_mb: +val('media_mb').value, may_invite: val('may_invite').checked, may_public: val('may_public').checked });
      if (saved(r)) await refreshPlan(f);
    };
    f.querySelector<HTMLButtonElement>('[data-del]')?.addEventListener('click', e => arm(e.currentTarget as HTMLElement, 'Echt weg?', async () => { if (saved(await adm('DELETE', '/api/admin/plans/' + f.dataset.plan), 'Plan verwijderd.')) await refreshPlan(f) }));
  }
  plans.querySelectorAll<HTMLFormElement>('form').forEach(bindPlan);
}

function planRow(p: Plan) {
  return `<form class="admcard form" data-plan="${esc(p.key)}">
    <div class="admplanfields">
      ${p.key ? `<div class="plan-id"><b>${esc(p.key)}</b><span class="small">${p.bands} band${p.bands === 1 ? '' : 's'}</span></div>` : '<label class="field"><span>Nieuwe plancode</span><input name="key" maxlength="24" placeholder="bijv. plus" required></label>'}
      <label class="field"><span>Naam</span><input name="label" maxlength="40" value="${esc(p.label)}"></label>
      <label class="field"><span>Max. leden</span><input type="number" name="max_members" min="0" required value="${p.max_members}"></label>
      <label class="field"><span>Opslag (MB)</span><input type="number" name="storage_mb" min="0" required value="${p.storage_mb}"></label>
      <label class="field"><span>Media (MB)</span><input type="number" name="media_mb" min="0" required value="${p.media_mb}"></label>
    </div>
    <div class="admplanfoot">
      <label class="admswitch"><input type="checkbox" name="may_invite"${p.may_invite ? ' checked' : ''}> Mag uitnodigen</label>
      <label class="admswitch"><input type="checkbox" name="may_public"${p.may_public !== false ? ' checked' : ''}> Openbare bandpagina</label>
      <div class="admrow">${p.key && p.key !== 'basis' ? '<button type="button" class="sm" data-del>Verwijderen</button>' : ''}<button type="submit" class="sm${p.key ? '' : ' pri'}">${p.key ? 'Opslaan' : 'Toevoegen'}</button></div>
    </div></form>`;
}

// ---------- the request queue ----------
async function drawRequests(body: HTMLElement) {
  const r = await adm<Req[]>('GET', '/api/admin/requests');
  if (!body.isConnected) return;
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
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const allow = ov!.config.access === 'allowlist';
  body.innerHTML = `<section><h3>${icon('users')} Bands (${r.j.length})</h3><p class="small"> ${allow ? 'Toegang staat op <b>alleen toegestane bands</b>: alleen aangevinkte bands groeien.' : 'Toegang staat op <b>open</b>: “Toegestaan” telt pas als je dat omzet.'} Status: <i>Plan loopt af</i> waarschuwt alleen; <i>Alleen-lezen</i> (gepauzeerd of plan verlopen) zet de hele band op slot voor wijzigingen, uploads en uitnodigingen, maar lezen, afspelen, downloaden en inloggen blijven werken en er gaat niets verloren. De leden zien waarom.</p>
    <label class="field"><span>Zoek een band</span><input id="admBandQ" aria-label="Zoek een band" placeholder="Bandnaam"></label></section>
    <div class="admgrid" id="admBands">${r.j.map(b => `<div class="admcard${b.status.state !== 'active' ? ' on' : ''}" data-band="${b.id}" data-name="${esc(b.name.toLowerCase())}">
      <h3>${esc(b.name)} ${badgePills(b.badges)}${stateLabel(b.status) ? ` <span class="admpill warn" data-state="${b.status.state}">${stateLabel(b.status)}</span>` : ''}</h3>
      <p class="small">${b.members} ${b.members === 1 ? 'lid' : 'leden'} · ${size(b.storage)}${b.parts_bytes ? ` (waarvan ${size(b.parts_bytes)} partijen)` : ''} · actief ${day(b.last_active)} · sinds ${day(b.created)}</p>
      ${b.status.note ? `<p class="small">“${esc(b.status.note)}”${b.status.since ? ' · sinds ' + day(b.status.since) : ''}</p>` : ''}
      <div class="admbandplan"><label class="field"><span>Plan</span><select data-plan>${ov!.plans.map(p => `<option value="${esc(p.key)}"${p.key === b.plan ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</select></label>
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
  d.className = 'dlg'; d.id = 'admStateDlg'; d.setAttribute('aria-labelledby', d.id + 'Title');
  const s = b.status, opt = (v: string, l: string, hint: string) => `<label class="admswitch"><input type="radio" name="state" value="${v}"${s.state === v ? ' checked' : ''}> <span>${l}<br><span class="small">${hint}</span></span></label>`;
  d.innerHTML = `<form method="dialog"><h2 id="${d.id}Title">${icon('lock')}<span>Status van ${esc(b.name)}</span></h2>
    ${opt('active', 'Actief', 'Alles werkt.')}
    ${opt('grace', 'Plan loopt af', 'Alles werkt nog; de leden zien een melding.')}
    ${opt('readonly', 'Alleen-lezen', 'De hele band: niets wijzigen, uploaden of uitnodigen. Lezen, afspelen, downloaden en inloggen werken; er wordt niets verwijderd.')}
    <div class="field"><label for="admStateWhy">Reden</label><select id="admStateWhy" name="reason"><option value="admin"${s.reason !== 'plan' ? ' selected' : ''}>Gepauzeerd door de beheerder</option><option value="plan"${s.reason === 'plan' ? ' selected' : ''}>Plan verlopen</option></select></div>
    <div class="field"><label for="admStateNote">Bericht voor de leden (niet verplicht)</label><input id="admStateNote" name="note" maxlength="300" value="${esc(s.note ?? '')}"></div>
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
  d.className = 'dlg'; d.id = 'admBadgeDlg'; d.setAttribute('aria-labelledby', d.id + 'Title');
  const has = new Set(b.badges.map(x => x.key));
  const custom = b.badges.filter(x => !ov!.badges.some(y => y.key === x.key));
  d.innerHTML = `<form method="dialog"><h2 id="${d.id}Title">${icon('star')}<span>Badges van ${esc(b.name)}</span></h2>
    <p class="small">Te zien in de bandgids, op de bandpagina, in ruimtes en bij “Bezet bij”. Alleen beheerders zetten ze; bands kunnen dat niet zelf. “Beheer” is de band van de beheerders: die staat in de bandgids als <i>Contact met beheer</i>.</p>
    ${ov!.badges.map(x => `<label class="admswitch"><input type="checkbox" name="b" value="${x.key}"${has.has(x.key) ? ' checked' : ''}> ${badgePills([x])}</label>`).join('')}
    <div id="admCustom">${custom.map(x => `<label class="admswitch"><input type="checkbox" name="c" value="${esc(JSON.stringify(x))}" checked> ${badgePills([x])}</label>`).join('')}</div>
    <fieldset><legend class="small">Eigen badge</legend><div class="field-pair"><label class="field"><span>Tekst</span><input name="label" maxlength="24" placeholder="bijv. Huisband" aria-label="Tekst van de badge"></label>
      <label class="field"><span>Pictogram</span><select name="icon" aria-label="Pictogram">${ov!.badge_icons.map(i => `<option value="${i}">${i}</option>`).join('')}</select></label></div></fieldset>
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
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const admins = r.j.filter(a => a.admin);
  body.innerHTML = `<section><h3>${icon('key')} Beheerders en accounts</h3>
    <p class="small">Elke beheerder kan beheerders toevoegen en intrekken; de laatste kan niet weg. Iedereen die het aangaat krijgt een melding. Zoek op naam, band of gebruikersnaam: dan zie je ook wie iemand uitnodigde, de proeftijd van nieuwe accounts (14 dagen) en een bevriezing. Alleen beheerders zien dit.</p>
    <form id="admAcctQ" class="admsearch"><label class="field"><span>Zoek een account</span><input name="q" value="${esc(q)}" placeholder="Naam, gebruikersnaam of band" aria-label="Zoek een account"></label><button class="sm">Zoeken</button></form></section>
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
  if (!body.isConnected) return;
  if (!r.ok || !h.ok || !l.ok) { body.textContent = 'Laden lukte niet.'; return }
  const open = r.j.filter(x => x.state === 'open'), done = r.j.filter(x => x.state !== 'open');
  const card = (x: Report) => `<div class="admcard${x.state === 'open' ? ' on' : ''}" data-report-card="${x.id}"><h3>${esc(x.target_label || x.kind)} <span class="admpill">${esc(CAT[x.category] ?? x.category)}</span>
      ${x.minor ? '<span class="admpill warn">minderjarig</span>' : ''}${x.probation ? '<span class="admpill">nieuw account</span>' : ''}${x.hidden ? '<span class="admpill">verborgen</span>' : ''}${x.frozen_until ? '<span class="admpill">bevroren</span>' : ''}${x.state !== 'open' ? ` <span class="admpill">${x.state === 'dismissed' ? 'afgewezen' : 'afgehandeld'}</span>` : ''}</h3>
    <p class="small">Gemeld door ${esc(x.reporter)} · ${day(x.at)} · ${esc(({ message: 'bericht', member: 'persoon', band: 'band' } as Record<string, string>)[x.kind] ?? x.kind)}${x.target_band ? ' · band ' + esc(x.target_band) : ''}</p>
    ${x.note ? `<p>“${esc(x.note)}”</p>` : ''}
    <ol class="admsnap">${x.snapshot.map(s => `<li${s.reported ? ' class="rep"' : ''}><b>${esc(s.who ?? '')}</b> ${esc(s.text)}</li>`).join('')}</ol>
    ${x.decided_by ? `<p class="small">${esc(x.decided_by)}, ${day(x.decided_at)}</p>` : ''}
    <label class="field admreason"><span>Toelichting voor de persoon (niet verplicht)</span><input data-why maxlength="500" aria-label="Toelichting"></label>
    <div class="admrow">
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
async function drawPolicies(body: HTMLElement, savedForm?: HTMLFormElement) {
  const r = await adm<Policy[]>('GET', '/api/admin/policies');
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  if (savedForm && !body.contains(savedForm)) return;
  const target = savedForm ? document.createElement('div') : body;
  target.innerHTML = `<section><h3>${icon('file')} Beleid</h3>
    <p class="small">Deze pagina's zijn voor iedereen te lezen, ook zonder in te loggen, en staan onder het inlogvak. Ze beginnen als sjabloon dat past bij wat Akkoord echt bewaart. Vul de stukken tussen <code>[[ ]]</code> in (wie je bent, waar de server staat, hoe lang back-ups blijven) en pas de rest aan. Opmaak: <code>## kop</code>, <code>- punt</code>, <code>1. punt</code>, <code>**vet**</code>, een lege regel tussen alinea's. Geen juridisch advies.</p></section>
    ${r.j.map(p => `<form class="admcard" data-policy="${p.key}"><h3>${esc(p.title)} <a class="small" href="/${p.key}" target="_blank" rel="noopener">/${p.key}</a>
        <span class="admpill${p.updated ? '' : ' warn'}">${p.updated ? 'laatst gewijzigd ' + day(p.updated) : 'nog het sjabloon'}</span></h3>
      <textarea name="text" rows="14" maxlength="30000" aria-label="Tekst van ${esc(p.title)}">${esc(p.text || p.template)}</textarea>
      <div class="admrow"><button class="pri sm">Opslaan</button>${p.updated ? '<button type="button" class="sm" data-reset>Terug naar het sjabloon</button>' : ''}</div></form>`).join('')}`;
  target.querySelectorAll<HTMLFormElement>('[data-policy]').forEach(f => {
    const key = f.dataset.policy!;
    f.onsubmit = async e => { e.preventDefault(); if (saved(await adm('PUT', '/api/admin/policies/' + key, { text: (f.elements.namedItem('text') as HTMLTextAreaElement).value }))) drawPolicies(body, f) };
    f.querySelector<HTMLButtonElement>('[data-reset]')?.addEventListener('click', e => arm(e.currentTarget as HTMLElement, 'Echt terug?', async () => { if (saved(await adm('PUT', '/api/admin/policies/' + key, { text: '' }), 'Terug naar het sjabloon.')) drawPolicies(body, f) }));
    if (savedForm?.dataset.policy === key) savedForm.replaceWith(f);
  });
}

// ---------- server health ----------
const ago = (s: number) => s < 90 ? `${s} seconden` : s < 5400 ? `${Math.round(s / 60)} minuten` : s < 129600 ? `${Math.round(s / 3600)} uur` : `${Math.round(s / 86400)} dagen`;

interface PlacementBand { id:number; band:string; override:string; Total:number; Local:number; Remote:number; Failed:number }
interface StorageWorker {
  enabled:boolean; connected:boolean; healthy:boolean; ready:boolean; revoked:boolean; session?:string;
  encrypted:boolean; private:boolean; remote_only:boolean; seen:number; expires:number;
  free:number; used:number; cache:number; limit:number; missing:number; unknown:number;
}

function storageWorkerCard(w:StorageWorker) {
  const bytes=(n:number)=>n>=2**40?(n/2**40).toLocaleString('nl-NL',{maximumFractionDigits:2})+' TiB':
    n>=2**30?(n/2**30).toLocaleString('nl-NL',{maximumFractionDigits:1})+' GiB':Math.ceil(n/2**20)+' MiB';
  const state=w.revoked?'Toegang ingetrokken':!w.enabled?'Uitgeschakeld':!w.connected?'Geen verbinding':
    !w.healthy?'Opslag niet beschikbaar':w.missing?'Kopieën ontbreken':w.ready?'Verbonden':'Bestanden controleren';
  const warning=w.revoked?'Laat de beheerder van de machines de koppeling controleren en nieuwe certificaten uitgeven.':
    !w.enabled?'Controleer de instellingen op de server.':
    !w.healthy?'Lokale opnames blijven beschikbaar. Kopiëren gaat verder zodra de opslag terug is.':
    w.missing?`${w.missing} ontbrekende kopieën. Controleer de schijven. Opruimen wacht op de controle.`:'';
  const expiring=w.expires && w.expires<Date.now()/1000+30*86400;
  const stat=(label:string,value:string)=>`<div><dt class="small">${label}</dt><dd>${value}</dd></div>`;
  return `<div class="admWorker">
    <div class="admrow"><b>Opslagwerker</b><span class="admpill ${w.ready?'':'warn'}">${state}</span></div>
    ${warning?`<p class="small" role="alert">${warning}</p>`:''}
    ${w.healthy?`<dl>${stat('Beschikbaar',bytes(w.free))}${stat('In gebruik',bytes(w.used))}${stat('Lokale cache',bytes(w.cache)+' / '+bytes(w.limit))}</dl>`:''}
    ${w.unknown?`<p class="small">${w.unknown} onbekende bestanden blijven staan.</p>`:''}
    <p class="small">${w.private?'Inclusief privéopnames.':'Privéopnames blijven lokaal.'}
    ${w.encrypted?'Nieuwe kopieën worden versleuteld.':'De opslagbeheerder kan nieuwe kopieën beluisteren.'}</p>
    ${w.expires?`<p class="small" ${expiring?'role="alert"':''}>Certificaat geldig tot ${day(w.expires)}.${expiring?' Vernieuw de koppeling.':''}</p>`:''}
    <div class="admrow"><span class="small">${w.seen?'Laatste contact · '+day(w.seen):'Nog geen contact'}</span>
      ${w.session?'<button type="button" class="sm" data-revoke>Toegang intrekken</button>':''}</div>
  </div>`;
}
interface PlacementReport {
  worker?:StorageWorker;
  space: { known:boolean; free:number; reserve:number; pending:number; paused:boolean };
  transfers: { queued:number; waiting:number; running:number; access:number; checksum:number; target:number; generation:number; other:number };
  default:string; s3:boolean; foreign:number; pending_delete:number; bands:PlacementBand[] }
async function drawStorage(box:HTMLElement, band=0) {
  const r=await adm<PlacementReport>('GET','/api/admin/storage');
  if(!r.ok){box.textContent='Opnameopslag laden lukte niet.';return}
  const data=r.j;
  const {space, transfers:t,worker}=data;
  const problems=[t.access && `${t.access} geen toegang`, t.checksum && `${t.checksum} afwijkende inhoud`,
    t.target && `${t.target} andere bestemming`, t.generation && `${t.generation} verouderde versie`, t.other && `${t.other} overige fouten`].filter(Boolean);
  const labels:Record<string,string>=worker?
    {local:'Alleen lokaal','local+s3':'Lokaal + kopie bij werker',s3:'Alleen bij werker','s3+local':'Werker + lokale kopie'}:
    {local:'Alleen lokaal','local+s3':'Lokaal + kopie in S3',s3:'Alleen S3','s3+local':'S3 + lokale kopie'};
  const pick=(key:string,inherit=false)=>`<label class="small"><span>${inherit?'Opslag voor deze band':'Standaardopslag'}</span><select name="policy">
    ${inherit?`<option value="" ${worker&&!worker.session?"disabled":""}>Standaard · ${labels[data.default]}</option>`:''}
    ${Object.entries(labels).map(([v,label])=>`<option value="${v}" ${key===v?'selected':''} ${v.includes('s3')&&(!data.s3&&!worker?.healthy||v==='s3'&&worker&&!worker.remote_only)?'disabled':''}>${label}</option>`).join('')}</select></label>`;
  const save='<button class="sm" disabled>Opslaan</button>';
  box.innerHTML=`<div class="admrow"><h3>${icon('wave')} Opslag van opnames</h3><button class="sm" data-refresh>Vernieuwen</button></div>
    <p class="small" data-space>${space.known?size(space.free)+' vrij':'Vrije ruimte onbekend'} · ${size(space.reserve)} reserve · ${size(space.pending)} voor lopende uploads</p>
    ${space.paused?'<p role="alert">Weinig schijfruimte. Verwerking wacht tot er weer ruimte is. Maak ruimte vrij voor nieuwe uploads.</p>':''}
    ${worker?storageWorkerCard(worker):''}
    ${worker||data.s3||t.queued+t.waiting+t.running?`<p class="small">Kopieën · ${t.running} bezig · ${t.queued} in de wachtrij · ${t.waiting} wachten op een nieuwe poging</p>`:''}
    ${problems.length?`<p class="small" role="alert">Kopiëren mislukt · ${problems.join(' · ')}. Controleer de opslag en probeer het opnieuw bij Verwerking.</p>`:''}
    <p class="small">${worker||data.s3?'De keuze geldt voor originelen en partijen. Luisterkopieën blijven lokaal. Akkoord controleert de nieuwe kopie voordat de vorige verdwijnt.':'S3 is niet ingesteld op deze server. De luisterkopieën blijven altijd lokaal.'}</p>
    ${data.foreign?`<p class="small" role="alert">${data.foreign} bestanden horen bij een andere of niet-bereikbare opslag. Controleer de serverinstellingen.</p>`:''}
    ${data.pending_delete?`<p class="small">Nog op te ruimen · ${data.pending_delete}</p>`:''}
    <form class="admpl"><div><b>Hele server</b><span class="small">Voor bands zonder eigen keuze</span></div>${pick(data.default)}${save}</form>
    ${data.bands.length?`<form class="admpl"><label class="small"><span>Band</span><select name="band">${data.bands.map(b=>`<option value="${b.id}" ${b.id===band?'selected':''}>${esc(b.band)}</option>`).join('')}</select></label>
    <div></div>${save}</form><p class="small" role="status"></p>`:''}`;
  const [global,one]=box.querySelectorAll<HTMLFormElement>('form');
  const current=()=>Number(one?.querySelector<HTMLSelectElement>('[name=band]')?.value)||0;
  box.querySelector<HTMLButtonElement>('[data-refresh]')!.onclick=()=>void drawStorage(box,current());
  const revoke=box.querySelector<HTMLButtonElement>('[data-revoke]');
  if(revoke&&worker) revoke.onclick=async()=>{
    if(!await modal({title:'Toegang intrekken?',note:'De opslagwerker wordt direct losgekoppeld. Bestanden blijven bewaard. Alleen de beheerder van de machines kan de verbinding herstellen.',ok:'Toegang intrekken'})) return;
    if(!revoke.isConnected)return;
    revoke.disabled=true;
    const r=await adm('POST','/api/admin/storage/revoke',{session:worker.session});
    if(!r.ok) toast('Controleer de koppeling op de server. Intrekken kon niet worden bevestigd.',7000,'shake');
    else toast('Toegang ingetrokken.');
    await drawStorage(box,current());
  };
  const bind=(form:HTMLFormElement,id:number,initial:string)=>{
    const choice=form.querySelector<HTMLSelectElement>('[name=policy]')!, button=form.querySelector('button')!;
    choice.onchange=()=>{button.disabled=choice.value===initial};
    button.disabled=true;
    form.onsubmit=async e=>{
      e.preventDefault();
      if(button.disabled)return;
      button.disabled=true;
      const policy=choice.value;
      if(worker&&(policy||data.default).includes('s3')){
        const who=id?data.bands.find(b=>b.id===id)?.band:'alle bands zonder eigen keuze';
        const scope=worker.private?'Ook privéopnames gaan mee.':'Privéopnames blijven lokaal.';
        const note=`Dit geldt voor bestaande en nieuwe opnames van ${esc(who||"deze band")}. ${scope} ${worker.encrypted?'Nieuwe kopieën worden versleuteld.':'De opslagbeheerder kan deze kopieën beluisteren.'}`+
          ((policy||data.default)==='s3'?' Na controle verwijdert Akkoord de lokale originelen.':'');
        if(!await modal({title:'Opnames kopiëren?',note,ok:'Opslaan'})||!form.isConnected||policy!==choice.value){button.disabled=choice.value===initial;return}
      }
      const res=await adm('PUT','/api/admin/storage',{band:id,policy,session:worker?.session});
      if(saved(res,'Opslagkeuze bewaard.'))await drawStorage(box,current());
      else button.disabled=false;
    };
  };
  bind(global,0,data.default);
  if(!one)return;
  const show=()=>{
    const b=data.bands.find(b=>b.id===current())!;
    one.querySelector('div')!.innerHTML=pick(b.override,true);
    bind(one,b.id,b.override);
    box.querySelector('[role=status]')!.textContent=`${b.Total} ${b.Total===1?'opname':'opnames'} · ${b.Local} lokaal · ${b.Remote} gecontroleerd ${worker?'bij de werker':'in S3'}`+(b.Failed?` · ${b.Failed} mislukt, zie Verwerking`:'');
  };
  one.querySelector<HTMLSelectElement>('[name=band]')!.onchange=show;
  show();
}

interface Job { id:number; kind:string; state:string; band:string; since:number; attempt:number; retry:boolean }
const jobLabels:Record<string,string> = {
  probe: 'Bestand uitlezen', peaks: 'Golfvorm maken', proxy: 'Luisterkopie maken', short: 'Ingekorte versie maken',
  chapter: 'Hoofdstuk exporteren', publish: 'Takes publiceren', parts: 'Partijen maken', storage: 'Opname kopiëren en controleren', mprep: 'Foto of video verwerken', mstream: 'Videokopie maken'
};
const states:Record<string,string> = { failed: 'Mislukt', queued: 'Wacht', leased: 'Bezig', done: 'Klaar' };

async function drawJobs(body: HTMLElement) {
  const r = await adm<Job[]>('GET', '/api/admin/jobs');
  const rows = r.ok ? r.j.map(j => `<div class="admjob" data-job="${j.id}">
    <div><b>${esc(jobLabels[j.kind] || j.kind)}</b><span class="small">${esc(j.band)}</span></div>
    <div class="small">${ago(Math.max(0, Math.floor((Date.now() - j.since)/1000)))} geleden${j.attempt ? `<span class="small">Poging ${j.attempt}</span>` : ''}</div>
    <span class="admpill${j.state === 'failed' ? ' warn' : ''}">${esc(states[j.state] || j.state)}</span>
    ${j.retry ? `<button type="button" class="sm" data-retry="${j.id}">Opnieuw proberen</button>` : ''}
  </div>`).join('') : '';
  body.innerHTML = `<div class="admrow"><h3>${icon('list')} Verwerking</h3><button class="sm" data-refresh>Vernieuwen</button></div>
    <div aria-live="polite">${rows || `<p class="small">${r.ok ? 'Nog geen taken.' : 'Laden lukte niet.'}</p>`}</div>
    ${r.ok && r.j.length === 50 ? '<p class="small">Maximaal 50 taken. Mislukte taken staan bovenaan.</p>' : ''}`;
  body.querySelectorAll<HTMLButtonElement>('button').forEach(btn => {
    btn.onclick = async () => {
      body.querySelectorAll<HTMLButtonElement>('button').forEach(b => b.disabled = true);
      if (btn.dataset.retry) {
        const res = await adm('POST', '/api/admin/jobs/'+btn.dataset.retry+'/retry', {});
        toast(res.ok ? 'Taak opnieuw ingepland.' : 'Opnieuw starten lukte niet. Controleer of de taak nog actueel is.');
      }
      await drawJobs(body);
    };
  });
}

async function drawHealth(body: HTMLElement) {
  const r = await adm<Health>('GET', '/api/admin/health');
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const h = r.j, b = h.backup;
  const disk = (label: string, d: Disk, hint: string) => `<div class="admcard"><h3>${esc(label)}</h3><p><b>${size(d.bytes)}</b>${d.path ? ` <span class="small">(${esc(d.path)})</span>` : ''}</p>
    <p class="small">${d.free ? `${size(d.free)} vrij op die schijf. ` : ''}${hint}</p></div>`;
  const backup = !b.configured ? `<p>Niet ingesteld.</p><p class="small">Start de server met <code>-backup-stamp /pad/naar/laatste-backup</code> en laat je back-up (Litestream, rsync van opnames en media) dat bestand aanraken na elke geslaagde run (<code>touch</code>). Dan zie je hier hoe oud de laatste is.</p>`
    : b.missing ? `<p><b>${icon('warn')} Nog nooit</b></p><p class="small">Het stempelbestand bestaat (nog) niet. Draait de back-up wel?</p>`
    : `<p><b>${b.stale ? icon('warn') + ' ' : ''}${ago(b.age ?? 0)} geleden</b> <span class="small">(${day(b.at)})</span></p>${b.stale ? `<p class="small">Ouder dan ${Math.round(b.stale_after / 3600)} uur: kijk of de back-up nog draait.</p>` : '<p class="small">In orde.</p>'}`;
  body.innerHTML = `${h.stems || h.stems_queue ? '<section class="admcard" id="admStems"></section>' : ''}<section><h3>${icon('device')} Server</h3><p class="small">Een momentopname; herlaad dit tabblad voor nieuwe cijfers. Er gaat niets naar buiten.</p></section>
    <div class="admgrid" id="admHealth">
      <div class="admcard"><h3>Akkoord</h3><p>Versie <b id="admVersion">${esc(h.version)}</b></p><p class="small">Draait sinds ${day(h.started)} (${ago(h.uptime)}) · Go ${esc(h.go)} · ffmpeg ${h.ffmpeg ? 'aan' : 'uit'}</p></div>
      <div class="admcard${b.configured && !b.stale ? '' : ' on'}" id="admBackup" data-stale="${!!b.stale}"><h3>${icon('archive')} Laatste back-up</h3>${backup}</div>
      ${disk('Database', h.db, 'Met het WAL-bestand.')}
      ${disk('Opnames', h.recordings, 'Originelen, afgeleide bestanden en takes.')}
      ${disk("Foto's en video's", h.media, 'Originelen en afgeleide bestanden.')}
    </div>
    <section><h3>Per band</h3><div class="admtable" id="admUsage">${h.bands.map(x => `<div class="admrow"><b class="grow">${esc(x.name)}</b><span class="small">opnames ${size(x.recordings)} · foto's en video's ${size(x.media)}</span></div>`).join('') || '<p class="small">Nog geen bands.</p>'}</div></section>`;
  if (h.stems || h.stems_queue) drawStemLoad(body.querySelector<HTMLElement>('#admStems')!, h, async () => {
    const status = await adm<Health>('GET', '/api/admin/health');
    return status.ok ? status.j : null;
  });
}

// ---------- browser notifications (push.go) ----------
function drawPush(box: HTMLElement) {
  const c = ov!.config;
  box.innerHTML = `<section><h3>${icon('bell')} Meldingen via pushdiensten</h3>
    <form class="admcard form${c.push ? '' : ' on'}" id="admPush"><label class="admswitch"><input type="checkbox" name="push"${c.push ? ' checked' : ''}> Web Push aan</label>
    <p class="small">Mensen die op hun apparaat meldingen aanzetten krijgen die ook als Akkoord dicht is. De server stuurt ze versleuteld naar de pushdienst van de browsermaker (Google, Mozilla, Apple of Microsoft): die ziet dat er iets binnenkomt, niet wat. Uit: alle apparaten worden afgemeld en meldingen komen alleen nog zolang Akkoord open is. Ook met <code>akkoord admin set push off</code>.</p></form></section>`;
  const t = box.querySelector<HTMLInputElement>('[name=push]')!;
  t.onchange = async () => {
    t.disabled = true;
    try {
      if (saved(await adm('PUT', '/api/admin/push', { on: t.checked }), t.checked ? 'Web Push staat aan.' : 'Web Push staat uit.')) { c.push = t.checked; t.closest('form')!.classList.toggle('on', !c.push) }
      else t.checked = c.push;
    } finally { t.disabled = false }
  };
}

// ---------- the public agenda (publicagenda.go) ----------
function drawPublicAgenda(box: HTMLElement) {
  const c = ov!.config;
  box.innerHTML = `<section><h3>${icon('calendar')} Openbare agenda</h3>
    <form class="admcard form${c.public_agenda ? '' : ' on'}" id="admAgenda"><label class="admswitch"><input type="checkbox" name="agenda"${c.public_agenda ? ' checked' : ''}> Openbare agenda aan</label>
    <p class="small">Bands kunnen een bevestigd evenement op de scene <b>Openbaar</b> maken: dan staat het op <a href="/uitagenda" target="_blank" rel="noopener">/uitagenda</a> en in de iCal- en RSS-feeds, ook voor mensen zonder account. Soort, band, dag, regio en tekst; nooit het adres of wie er komen. Uit: die pagina en feeds geven 404 en bands zien het vinkje niet. Ook met <code>akkoord admin set public_agenda off</code>.</p></form></section>`;
  const t = box.querySelector<HTMLInputElement>('[name=agenda]')!;
  t.onchange = async () => {
    t.disabled = true;
    try {
      if (saved(await adm('PUT', '/api/admin/public-agenda', { on: t.checked }), t.checked ? 'De openbare agenda staat aan.' : 'De openbare agenda staat uit.')) { c.public_agenda = t.checked; t.closest('form')!.classList.toggle('on', !c.public_agenda) }
      else t.checked = c.public_agenda;
    } finally { t.disabled = false }
  };
}

// ---------- the audit log ----------
async function drawLog(body: HTMLElement) {
  const r = await adm<Entry[]>('GET', '/api/admin/log');
  if (!body.isConnected) return;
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
  const [r, bands, log] = await Promise.all([adm<{ pleinen: Plein[]; regions: { id: string; name: string }[] }>('GET', '/api/admin/pleinen'), adm<ABand[]>('GET', '/api/admin/bands'), adm<PleinLog[]>('GET', '/api/admin/pleinen/log')]);
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = 'Laden lukte niet.'; return }
  const ps = r.j.pleinen, prop = ps.filter(p => p.state === 'voorgesteld'), live = ps.filter(p => p.state === 'open' || p.state === 'gesloten');
  const mine = app.me?.workspace.id;
  const mods = (p: Plein) => p.moderators.map(m => `${m.name} · ${m.band}`).join(', ') || 'nog niemand';
  body.innerHTML = `<section><h3>${icon('globe')} Een plein klaarzetten</h3>
    <p class="small">Pleinen zijn de kanalen van de scene, alleen voor wie is ingelogd. Een band beheert elk plein; de eerste moderator is jij (als het jouw band is) of het eerste lid van die band.</p>
    <form class="form" id="admPlein">
      <div class="field-pair"><label class="field"><span>Naam</span><input name="title" maxlength="60" placeholder="Bij een regio mag dit leeg"></label>
        <label class="field"><span>Soort</span><select name="kind" id="admPKind"><option value="regio">Regio</option><option value="genre">Genre</option><option value="instrument">Instrument</option><option value="onderwerp" selected>Onderwerp</option></select></label></div>
      <label class="field" id="admPRegion" hidden><span>Regio</span><select name="region">${r.j.regions.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Waarover</span><input name="about" maxlength="280"></label>
      <fieldset class="field"><legend>Voor wie</legend><div class="checks">
        <label class="check"><input type="radio" name="aud" value="muzikanten" checked><span>Muzikanten (geen aanhang)</span></label>
        <label class="check"><input type="radio" name="aud" value="iedereen"><span>Iedereen, ook aanhang</span></label>
      </div></fieldset>
      <label class="field"><span>Band die het beheert</span><select name="owner">${(bands.ok ? bands.j : []).map(b => `<option value="${b.id}"${b.id === mine ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
      <div class="admrow"><button class="pri">Klaarzetten</button></div></form></section>
    <section><h3>Voorstellen van bands (${prop.length})</h3><div class="admgrid" id="admPProps">${prop.map(p => `<div class="admcard" data-plein="${p.id}"><h3>${esc(p.title)} <span class="admpill">${esc(p.kind)}</span></h3>
      ${p.about ? `<p>${esc(p.about)}</p>` : ''}<p class="small">Van ${esc(p.owner)} · ${p.audience === 'iedereen' ? 'iedereen, ook aanhang' : 'muzikanten'} · moderatie: ${esc(mods(p))}</p>
      <div class="admrow"><button class="pri sm" data-papprove="${p.id}">${icon('check')} Goedkeuren</button><button class="sm" data-preject="${p.id}">Afwijzen…</button></div></div>`).join('') || '<p class="small">Geen open voorstellen.</p>'}</div></section>
    <section><h3>Pleinen (${live.length})</h3><div class="admgrid" id="admPList">${live.map(p => `<div class="admcard${p.state === 'gesloten' ? '' : ' on'}" data-plein="${p.id}"><h3>${esc(p.title)} <span class="admpill">${esc(p.kind)}</span>${p.state === 'gesloten' ? ' <span class="admpill warn">gesloten</span>' : ''}</h3>
      ${p.about ? `<p>${esc(p.about)}</p>` : ''}<p class="small">Van ${esc(p.owner)} · moderatie: ${esc(mods(p))}${p.slow ? ` · langzaam (${p.slow} s)` : ''}</p>
      <form class="admpedit" data-pedit hidden><label>Naam <input name="title" maxlength="60" required value="${esc(p.title)}"></label>
        <label>Waarover <textarea name="about" maxlength="280" rows="2">${esc(p.about ?? '')}</textarea></label>
        <div class="admrow"><button class="pri sm">Bewaren</button><button type="button" class="sm" data-pcancel>Annuleren</button></div></form>
      <label class="field"><span>Voor wie</span><select data-paud><option value="muzikanten"${p.audience === 'muzikanten' ? ' selected' : ''}>muzikanten</option><option value="iedereen"${p.audience === 'iedereen' ? ' selected' : ''}>iedereen, ook aanhang</option></select></label>
        <div class="admrow"><button class="sm" data-pedit-open>${icon('pencil')} Bewerken</button>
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
// The admin channel includes our own saves. Do not replace a panel with
// unsaved fields, a search in progress or an open editing dialog.
function editingPanel(panel: HTMLElement) {
  if (document.querySelector('#admStateDlg[open],#admBadgeDlg[open]') ||
      panel.querySelector('input:focus,select:focus,textarea:focus')) return true;
  return [...panel.querySelectorAll('input,textarea,select')].some(el => {
    if (el instanceof HTMLSelectElement) {
      const initial = [...el.options].findIndex(o => o.defaultSelected);
      return el.selectedIndex !== Math.max(0, initial);
    }
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) return el.checked !== el.defaultChecked;
    return (el as HTMLInputElement).value !== (el as HTMLInputElement).defaultValue;
  });
}

async function drawAdmBtn(refresh = false) {
  const b = admBtn; if (!b) return;
  const on_ = !!app.me?.admin;
  b.hidden = !on_;
  b.setAttribute('aria-current', location.pathname.replace(/^\/b\/[^/]+/, '').startsWith('/beheer') ? 'page' : 'false');
  if (!on_) return;
  const panel = refresh && $('vAdmin')?.classList.contains('active') ? document.getElementById('admBody') : null;
  const r = await api<Overview>('GET', '/api/admin', undefined, true);
  if (r.ok && panel?.isConnected && $('vAdmin').classList.contains('active')) {
    ov = r.j;
    for (const [name, id, count] of [['aanvragen', 'admOpen', ov.open_requests], ['meldingen', 'admReportsN', ov.open_reports + ov.held_invites + (ov.open_problems ?? 0)]] as const) {
      document.getElementById(id)?.remove();
      if (count) document.getElementById('admTab-' + name)?.insertAdjacentHTML('beforeend', ` <span class="admpill warn" id="${id}">${count}</span>`);
    }
    if (!editingPanel(panel)) drawTab();
  }
  const n = r.ok ? (r.j.open_requests ?? 0) + (r.j.open_reports ?? 0) + (r.j.held_invites ?? 0) : 0;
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
    if (e.topic === 'admin') void drawAdmBtn(true);
    if (e.topic === 'band' || e.topic === 'security') refreshMe();
  });
}
