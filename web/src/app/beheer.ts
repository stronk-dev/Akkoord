import { serverProblem } from './serverproblem.ts';
import { gateBand } from './bandgate.ts';
import { locale, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
import { showInst } from './instpick.ts';
import { nightLabel } from './nightlabel.ts';
// Operator views. The server verifies both admin rights and a fresh credential.
// Never fetch band content to explain access or account state here.
import { sectionHome } from './sectionlinks.ts';
import { tabs as tabRoutes, views, route, path, link, positive, list, listStyle, type Tab, type Page } from './adminlists.ts';
import { dashboard, dashboardStyle, count, attentionCount, type Attention } from './admindashboard.ts';
import type { PublicFacts } from './serversetup.ts';
import { $, api, app, formDialog, esc, on, toast, mascot, arm, modal, nav, copy, type ApiRes } from './core.ts';
import { lastDay } from './bandplan.ts';
import { t as planText } from './i18n.ts';
import { icon } from './icons.ts';
import { missingStarter, starterCard } from './pleinstarter.ts';
import { row } from './settingsui.ts';
import { reauth } from './security.ts';
import { onLive } from './live.ts';
import { badgePills, bandStateText, type Badge } from './badges.ts';
import { workerCSS, partsState, storageState, type StorageWorker, type PlacementBand, type PlacementReport } from './adminworkers.ts';
import { drawRuns, runsCSS } from './adminruns.ts';
import { sealBlock, bindSeal, sealCSS } from './adminseal.ts';
import { storesBlock, bindStores, storesCSS } from './adminstores.ts';
import { paintMove, drawMachineCards, linkedCSS, machinesLayout, showCard } from './adminmachines.ts';
import type { OvMachine, Overview as MachinesOverview } from './machinesview.ts';
import { bytes } from './units.ts';
import { drawStemLoad, stemLoadCSS, type StemInfo } from './stemload.ts';
import { readyKey } from './machineready.ts';
import { drawPartPolicy, partPolicyCSS } from './partpolicy.ts';
import { catalogueAdmin, catalogueWhere } from './catalogueadmin.ts';
import { drawServerTab } from './about.ts';
import { drawFrameworks } from './adminframeworks.ts';
import { drawMailAdmin } from './adminmail.ts';
import { drawLifecycle, lifecycleCards, lifecycleCSS, type Shutdown } from './adminlifecycle.ts';
import { drawUpdate, updateCSS } from './adminupdate.ts';
import { drawAbuse, abuseCSS } from './adminabuse.ts';
import { versionNotesHtml, versionNotesCSS, type VersionNotes, versionCheckHtml, versionCheckCSS, drawVersionCheck, type VersionCheck } from './adminversion.ts';
import { drawBackup } from './adminbackup.ts';
import { drawServerLog, lastStopHtml, requestIds, serverLogCSS, type LastStop } from './adminserverlog.ts';
import { moveBar } from './movebar.ts';
import { drawMoves } from './adminmoves.ts';
import { drawHosting, hostingCSS } from './adminhosting.ts';

interface Pause { on: boolean; message: string }
interface Config { pauses: Record<string, Pause>; access: 'open' | 'allowlist'; bands_per_week: number; pow_bits: number; push: boolean; public_agenda: boolean; public_discover: boolean; secret_caps: {days:number;plays:number}; release_covers: boolean; default_plan: string; plan_grace_days: number; inactive_months: number }
type Parts = 'auto'|'request'|'off';
interface Features { parts: Parts; video:boolean; alignment:boolean; live:boolean }
interface Ceilings extends Omit<Features,'parts'> { parts:boolean; parts_online:boolean; media:boolean; max_recording_mb:number; max_media_mb:number; media_quota_mb:number }
interface Plan extends Features { live_hours?: number; frameworks_gb?: number; rank?: number; max_file_mb:number; rev:number; key: string; label: string; max_members: number; storage_mb: number; media_mb: number; may_invite: boolean; may_public?: boolean; bands: number; description?: string; offered?: boolean }
interface Overview extends Attention { ceilings: Ceilings; config: Config; plans: Plan[]; open_requests: number; open_problems: number; open_reports: number; held_invites: number; badges: Badge[]; badge_icons: string[]; me: number; admins: number; shutdown?: Shutdown | null; advanced?: { machines: boolean; video: boolean }; public?: PublicFacts }
interface Snap { id?: number; who?: string; text: string; at?: number; reported?: boolean }
interface Report { id: number; kind: string; target: number; target_label: string; target_band?: string; reporter: string; category: string; note?: string; snapshot: Snap[]; state: 'open' | 'actioned' | 'dismissed'; decided_by?: string; decided_at?: number; at: number; probation?: boolean; hidden?: boolean; frozen_until?: number; band_state?: string;
  /** Said in a plein (store/pleinreports.go); moderators: its moderators answer it, so it is not in Beheer's count. */
  plein?: number; plein_title?: string; moderators?: boolean;
  /** Sent without an account through /melden: the reference and the notifier's contact (admins only, never the band). */
  notice?: { code: string; target_kind: string; work?: string; role?: string; name?: string; contact?: string; state: string } }
interface ModEntry { id: number; at: number; actor: string; action: string; target: string; report?: number; reason?: string }
interface Held { ref: string; band: string; band_id: number; by: string; tier: string; created: number }
interface Trust { probation_until?: number; frozen_until?: number; invited_by?: string[]; actions?: number; musician_invited_by?: string; invites_paused?: boolean }
interface PlanReq { id: number; band: number; band_name: string; current_plan: string; by: string; plan: string; plan_label: string; note: string; state: string; created: number; decided_by?: string; decision_note?: string; decided_at?: number }
interface Req { region?: string; instruments?: string[]; known?: string; id: number; state: string; name: string; band: string; note: string; contact?: string; created: number; expires: number; decided_by?: string; decided_at?: number; decision_note?: string; same_client: number; band_id?: number; /** E95: band or solo (Solo of duo) */ kind?: 'band' | 'solo'; night?: { id: number; kind: string; host: string; day: string; instrument?: string } }
interface BandState { state: 'active' | 'grace' | 'readonly'; reason?: 'admin' | 'plan' | 'rustend' | 'opheffen' | 'shutdown' | 'move'; note?: string; since?: number; closes?: number }
interface ABand { rev:number; effective:Features; overrides:Partial<Features>; recordings:number; media:number; id: number; name: string; slug: string; members: number; storage: number; parts_bytes?: number; plan: string; allowed: boolean; status: BandState; created: number; last_active?: number; badges: Badge[]; invite_review?: boolean; plan_until?: number }
interface Acct { email?:string; has_password:boolean; passkeys:number; last_active?:number; id: number; name: string; names: string[]; bands: string[]; username?: string; admin: boolean; created: number; trust?: Trust; mediator?: boolean; deleted?: boolean; last_lid?: string[] }
interface Entry { category:string; id: number; at: number; actor: string; action: string; target: string; detail?: string }
interface ForumPerson { id: number; name: string; band: string }
interface Plein { id: number; title: string; kind: string; about?: string; audience: string; state: string; slow: number; moderators: ForumPerson[]; orphan?: boolean; orphan_why?: string; offer_to?: string; offer_by?: string }
interface History extends ModEntry { category:string; plein?:number; snapshot?:string }

interface Problem { id: number; name: string; note: string; route: string; version: string; browser: string; screen?: string; errors?: string; created: number; done?: number; done_by?: string; reply?: string; reply_by?: string; reply_at?: number; reporter?: boolean }
interface Policy { key: string; title: string; text: string; updated: number; template: string; differences?:string[]; destinations?:{host:string;label:string;enabled:boolean}[] }

function privacyChecks(p:Policy) {
  if (!p.destinations) return '';
  const count=p.destinations.filter(d=>d.enabled).length;
  return `${p.differences?.length ? `<section data-policy-diff><h4>${uiText('uiBeheer.controleerJePrivacytekst')}</h4>
    <ul>${p.differences.map(d=>`<li>${esc(d)}</li>`).join('')}</ul>
    <details><summary>${uiText('uiBeheer.vergelijkMetHetHuidigeSjabloon')}</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(p.template)}</pre></details>
    <p class="small">${uiText('uiBeheer.jeEigenTekstBlijftStaan')}</p></section>`:''}
    <details data-policy-hosts><summary>${uiText('uiBeheer.uitgaandeVerbindingenActief',{n:count})}</summary>
      <p class="small">${uiText('uiBeheer.dezeInstellingenBepalenWelkeDiensten')}</p>
      <ul style="overflow-wrap:anywhere">${p.destinations.map(d=>`<li>${esc(d.label)} · <code>${esc(d.host)}</code> · ${d.enabled?'aan':'uit'}</li>`).join('')}</ul>
    </details>`;
}
interface Disk { total?:number; path?: string; bytes: number; free?: number }
interface Health extends StemInfo { version: string; notes?: VersionNotes; version_check?: VersionCheck; go: string; started: number; uptime: number; db: Disk; recordings: Disk; media: Disk; ffmpeg: boolean; open_problems: number;
  /** The previous run's unclean stop (server/serverlog.go). */
  last_stop?: LastStop | null;
  /** Pupil takes through lesbrieven (S98): a count and bytes only. */
  pupil_takes?: { n: number; bytes: number };
  bands: { id: number; name: string; recordings: number; media: number }[]; backup: { configured: boolean; machine?: string; folder?: string; error?: string; at?: number; age?: number; stale?: boolean; missing?: boolean; stale_after: number } }

const PAUSES: [string, string, string][] = uiTable(() => ([
  ['invites', uiText('uiBeheer.nieuweUitnodigingen'), uiText('uiBeheer.niemandKanNogIemandUitnodigen')],
  ['join', uiText('uiBeheer.aansluitenMetEenUitnodiging'), uiText('uiBeheer.bestaandeUitnodigingslinksOokDieVan')],
  ['bands', uiText('uiBeheer.nieuweBandsBeginnen'), uiText('uiBeheer.niemandKanViaHetBandmenu')],
  ['requests', uiText('uiBeheer.bandAanvragen'), uiText('uiBeheer.hetOpenbareFormulierZegtAanmelden')],
]));
const ACTION: Record<string, string> = uiTable(() => ({
  band_capabilities:uiText('uiBeheer.uitzonderingenVanBand'), public_agenda:uiText('uiScene.openbareAgenda'), public_discover:uiText('beheer.actPublicDiscover'), release_covers:uiText('beheer.actReleaseCovers'), release_secret_caps:uiText('beheer.actReleaseSecretCaps'), push:uiText('beheer.actPush'), version_check:uiText('beheer.actVersionCheck'),
  abuse_disposable_fetch:uiText('afweer.actDisposable'), abuse_tor_fetch:uiText('afweer.actTor'), abuse_mx:uiText('afweer.actMx'), abuse_allow:uiText('afweer.actAllow'),
  mail_public_hourly:uiText('afweer.actCapPublic'), mail_worked_hourly:uiText('afweer.actCapWorked'), abuse_lift:uiText('afweer.actLift'),
  storage_revoke: uiText('uiBeheer.toegangVanOpslagmachineIngetrokken'), storage: uiText('uiBeheer.opslagkeuzeGewijzigd'),
  job_retry: uiText('uiBeheer.verwerkingOpnieuwGestart'), parts_policy: uiText('uiBeheer.automatischeVerwerkingVanPartijenGewijzigd'),
  pause: uiText('uiBeheer.pauzeAan'), unpause: uiText('uiBeheer.pauzeUit'), access: uiText('beheer.actAccess'), set: uiText('beheer.actSet'), plan: uiText('beheer.actPlan'), plan_delete: uiText('beheer.actPlanDelete'),
  band_plan: uiText('uiBeheer.planVanBand'), band_allow: uiText('beheer.actBandAllow'), band_disallow: uiText('uiBeheer.bandNietMeerToegestaan'), band_status: uiText('uiBeheer.statusVanBand'),
  band_badges: uiText('beheer.actBandBadges'), admin_grant: uiText('beheer.actAdminGrant'), admin_revoke: uiText('beheer.actAdminRevoke'), admin_claim_code: uiText('beheer.actAdminClaimCode'),
  request_approve: uiText('beheer.actRequestApprove'), request_reject: uiText('beheer.actRequestReject'),
  catalogue:uiText('beheer.actCatalogue'),song_lookup:uiText('beheer.actSongLookup'),spotify_link:uiText('uiBeheer.spotifyKoppelenPerLid'),about: uiText('uiBeheer.overDezeServer'), notice: uiText('beheer.actNotice'), notice_clear: uiText('beheer.actNoticeClear'),
  'plein-create': uiText('beheer.actPleinCreate'), 'plein-open': uiText('beheer.actPleinOpen'), 'plein-afgewezen': uiText('beheer.actPleinAfgewezen'), 'plein-update': uiText('beheer.actPleinUpdate'),
  account_delete: uiText('uiBeheer.accountVerwijderdDoorZichzelf'), account_delete_kin: uiText('uiBeheer.accountVerwijderdVoorNabestaanden'), account_delete_inactive: uiText('uiBeheer.accountVerwijderdLangNietGebruikt'), band_memoriam: uiText('beheer.actBandMemoriam'), band_memoriam_undo: uiText('beheer.actBandMemoriamUndo'), band_orphaned: uiText('uiBeheer.bandZonderLidAlleenLezen'), band_closed: uiText('beheer.actBandClosed'), policy: uiText('uiBeheer.beleidGewijzigd'), policy_reset: uiText('uiBeheer.beleidTerugNaarSjabloon'),
  problem_done: uiText('uiBeheer.probleemAfgehandeld'), problem_open: uiText('uiBeheer.probleemWeerOpen'),
  shutdown: uiText('beheer.actShutdown'), shutdown_cancel: uiText('beheer.actShutdownCancel'), admin_handover: uiText('uiBeheer.beheerOvergedragen'),
}));

const CSS = `
${listStyle}
${dashboardStyle}
${stemLoadCSS}
${workerCSS}
${sealCSS}
${storesCSS}
${linkedCSS}
${runsCSS}
${partPolicyCSS}
${lifecycleCSS}
${hostingCSS}
#vAdmin{overflow:auto;width:100%;container:admin / inline-size}
#vAdmin.active{display:block}
@media(min-width:901px){#vAdmin{scrollbar-gutter:stable}}
.admwrap{width:100%;max-width:1376px;margin:0 auto;padding:20px;display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-content:start;overflow-wrap:anywhere}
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
.admtabs{display:grid;grid-auto-rows:1fr;grid-template-columns:repeat(var(--tabs,11),minmax(0,1fr));gap:5px}
.admtabs button{font-size:14px;padding-inline:4px;min-height:40px}
.admtabs button[aria-selected=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.admpanel,#admBody,.admabout,.admtable{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-content:start}
.admwrap>section,.admpanel>section,.admcard,.admpanel>details{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0;align-content:start}
.admwrap>section,.admpanel>section,.admcard{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}
.admpanel>section:has(.admgrid),.admpanel>section.admplans{background:none;border:0;padding:4px 0}
.admpanel>details summary{cursor:pointer;padding:8px 0;font-weight:600}
.admcard.admfocus{border-color:var(--accent,var(--ink));box-shadow:0 0 0 2px var(--accent,var(--ink))}
.admgrid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}
.admgrid>p:only-child{grid-column:1/-1}
.admgrid>.admcard{display:flex;flex-direction:column;gap:10px}
.admgrid>.admcard>.admrow:last-child{margin-top:auto}
.admrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center;min-width:0}
.admrow .grow{flex:1 1 200px;min-width:0}
[data-recovery]{display:grid;gap:10px;margin-top:14px}[data-recovery]>h4,[data-recovery]>p{margin:0}[data-recovery-form]{align-items:flex-end}[data-recovery-form] .grow{flex:0 1 15em}
.admwrap .form{max-width:none}
.admwrap .field,.admwrap .form,.admwrap .admrow>*{min-width:0}
.admwrap :is(input:not([type=checkbox],[type=radio]),select,textarea){min-width:0;max-width:100%;width:100%;text-overflow:ellipsis}
.admwrap .field{margin:0}
.admswitch{display:flex;gap:8px;align-items:center;min-height:32px;font-weight:600;cursor:pointer;min-width:0}
#admDiscover .admswitch{min-height:44px}
.admswitch input{width:20px;height:20px;flex:none;margin:0}
.admswitch>.ic{flex:none;width:17px;height:17px}
.admswitch .small{font-weight:400}
.admcard.on{border-color:var(--acc)}
.admgrid>.admwide{grid-column:1/-1}
${updateCSS}
${serverLogCSS}
${versionNotesCSS}
${versionCheckCSS}
${abuseCSS}
.admver{flex-direction:row!important;flex-wrap:wrap;align-items:baseline;gap:4px 14px!important}.admver p{margin:0}
.admstrip{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--bg)}
.admstripword{display:inline-flex;gap:6px;align-items:center;font-weight:700}
[data-folder-backup]>p,[data-folder-extra]>p{margin:8px 0}
[data-folder-form]{align-items:flex-end;margin:12px 0 4px}
[data-folder-form] .field{display:grid;gap:4px}
[data-folder-extra]{margin-top:12px}
.admstripword .ic{width:17px;height:17px;flex:none}
.admstrip[data-state=ok] .admstripword{color:var(--ok,#2f7d4f)}
.admstrip[data-state=warn]{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 8%,var(--bg))}
.admstrip[data-state=warn] .admstripword{color:var(--accent-text)}
.admstrip[data-state=none] .admstripword{color:var(--mut)}
.admstriplast{font-variant-numeric:tabular-nums}
.admmeters{display:grid;gap:14px 24px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}
.admmeter{display:grid;gap:4px;align-content:start;min-width:0}
.admmeter p{margin:0}
.admmeterhead{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.admmeternum{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums}
.admbar{display:flex;height:10px;border-radius:5px;overflow:hidden;background:color-mix(in srgb,var(--line) 60%,transparent)}
.admbar i,.admlegend i{display:block;height:100%}
.admbar .mine,.admlegend .mine{background:color-mix(in srgb,var(--ink) 70%,transparent)}
.admbar .rest,.admlegend .rest{background:color-mix(in srgb,var(--ink) 28%,transparent)}
.admlegend .free{background:color-mix(in srgb,var(--line) 60%,transparent)}
.admmeter.full .admbar .mine,.admmeter.full .admbar .rest{background:var(--acc)}
.admmeter.full .admmeternum{color:var(--accent-text)}
.admmeterhint .admpath{display:block;overflow-wrap:anywhere;color:var(--mut)}
.admlegend{display:flex;flex-wrap:wrap;gap:4px 14px;margin:0}
.admlegend span{display:inline-flex;gap:5px;align-items:center}.admlegend i{width:12px;height:8px;border-radius:2px}
.admpedit{display:grid;gap:6px}.admpedit[hidden]{display:none}.admpedit label{display:grid;gap:2px;font-size:14px}.admpedit input,.admpedit textarea{width:100%;box-sizing:border-box}
.admpill{font-size:11px;font-weight:700;padding:2px 7px;border-radius:9px;background:var(--line)}
.admpill.warn{background:var(--action);color:#fff}
#admChain{display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
#admChain details{padding:10px 12px;border:1px solid var(--line);border-left:4px solid var(--line);border-radius:10px;background:var(--card);overflow-wrap:anywhere}
#admChain details[data-flag]{border-left-color:var(--action)}
#admChain summary{cursor:pointer;min-height:44px}
#admChain summary .small{display:block}
#admChain input{width:7em}
#admChain .admrow{margin-top:8px}
#admChain button{min-height:44px}
#admPauses,.admchoices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
#admPauses p{flex:1}
.admsettings>div,#admAccess>section{display:grid;align-content:start;gap:12px;min-width:0}
#admPauses .admswitch{line-height:1.3}
#admPauses .admswitch:has(:checked){color:var(--accent-text)}
.admwrap .admchoices .check{padding:12px;border:1px solid var(--line);border-radius:10px}
.admchoices .check:has(:checked){border-color:var(--acc)}
.admchoices .check>span{gap:4px}
#admNums{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;align-items:end;gap:12px;border-top:1px solid var(--line);padding-top:14px}
.admplanfields,.admfeature,.admplanname,.admusage,.admplanopts,.admmembers{display:grid;gap:12px;grid-template-columns:repeat(4,minmax(0,1fr));align-items:end}
.admfeature{align-items:start}
.admfeature small,.admplanopts small{display:block;font-weight:400}
.admplanname,.admplanopts,.admmembers{grid-template-columns:repeat(auto-fit,minmax(min(100%,165px),1fr))}
.admplanopts,.admmembers{align-items:start}
.admplanopts .admswitch{font-size:14px;font-weight:500;min-height:44px}
.admusage{grid-template-columns:repeat(3,minmax(0,1fr))}
.admcapacity{display:grid;gap:4px;align-self:start;font-size:13px;font-variant-numeric:tabular-nums}
.admcapacity progress{width:100%;height:8px;accent-color:var(--acc)}
.admcapacity .near{accent-color:light-dark(#a51f21,#ff7c74)}
#admBands{display:grid;gap:8px}
.admbandrow{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) repeat(2,minmax(0,1.3fr)) 20px;align-items:center;gap:16px;padding:14px;border:1px solid var(--line);border-radius:12px;color:var(--ink);text-decoration:none;background:var(--card)}
.admbandrow:hover{border-color:var(--accent-text)}
.admbandrow>*{min-width:0}
.admbandrow h3{margin-bottom:4px;font-size:16px}
.admmembers>div{display:grid;gap:3px;padding:8px 0;border-top:1px solid var(--line)}
#admExceptions [role=status]:empty{display:none}
@container admin (max-width:760px){
 .admplanfields,.admfeature{grid-template-columns:repeat(2,minmax(0,1fr))}
 .admbandrow{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
 .admbandrow>:first-child{grid-column:1/-1;padding-right:24px}
 .admbandrow>.ic{grid-column:3;grid-row:1;justify-self:end}
 .admbandrow>:first-child{grid-row:1}
}
@container admin (max-width:420px){
 .admfeature,.admplanname{grid-template-columns:minmax(0,1fr)}
 .admcapacity{font-size:12px}
 .admbandrow,.admusage{gap:7px}
}
.admplanfoot{display:flex;align-items:center;gap:10px 18px;flex-wrap:wrap}
.admplanfoot .admrow{margin-left:auto}
.admplanfoot .admswitch{font-weight:500;font-size:14px}
.admplandesc textarea{width:100%;box-sizing:border-box;min-height:56px}
#admPlanDefaults{align-items:end;flex-wrap:wrap}#admUntil{align-items:end;flex-wrap:wrap}
.admsearch,.admbandplan,.admmessage{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:10px}
.admbandplan .admswitch{min-height:38px;font-size:14px}
#admJobs{display:grid;gap:12px}
#admJobs h3,#admStorage h3{margin-right:auto}
.admWorker{display:grid;gap:10px;padding:12px;background:var(--bg);border-radius:10px}
.admWorker .admrow{justify-content:space-between}
.admWorker dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(126px,100%),1fr));gap:10px;margin:0}
.admWorker dd{margin:2px 0 0;font-weight:650;font-variant-numeric:tabular-nums}
.admWorker button{min-height:42px}
.admWorker summary{cursor:pointer;min-height:40px;line-height:1.55;padding-block:9px;font-weight:600}
.admWorker details,.admWorker code,.admWorker dd,.admWorker dl,.admWorker>div{min-width:0;overflow-wrap:anywhere}
.admWorker code{user-select:all;font-size:.86em}
.admWorker .admPin{display:block;max-width:100%;margin-block:4px}
#admStorage h4{margin:4px 0 0}
.admderived{display:grid;gap:4px}
.admderived:empty{display:none}
#admStorage [data-audit-results]{display:grid;gap:6px;overflow-wrap:anywhere}
#admStorage [data-audit-results]:empty{display:none}
.admStorageUsage{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:10px}
.admStorageUsage>div{display:grid;gap:4px;min-width:0}
.admStorageUsage progress{width:100%;height:8px;accent-color:var(--accent)}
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
.admsettings,.admallow{display:grid;gap:18px}
.admallow{grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr))}
.admallow .admrow{border-bottom:1px solid var(--line);padding-bottom:8px}
@container admin (min-width:1080px){
  .admsettings,.admabout{grid-template-columns:minmax(0,2fr) minmax(0,3fr);align-items:start}
  #admNotice .field-pair{grid-template-columns:minmax(0,1fr)}
  .admsettings .admchoices,.admsettings #admNums,#admPauses .admmessage{grid-template-columns:minmax(0,1fr)}
}
@container admin (max-width:1079px){
  .admtabs{grid-template-columns:repeat(6,minmax(0,1fr))}
}
@container admin (max-width:790px){
  .admwrap{padding:14px}
  #admPauses .admmessage{grid-template-columns:minmax(0,1fr)}
  #admPauses .admmessage button{justify-self:start}
}
/* The navigation model switches with the phone (widths.ts, S97 §5): the tabs give way to the select at 700 px,
   like Ik, Band and Instellingen. What fits inside the panel follows the panel's own width (the container). */
@media (max-width:700px){
  .admtabs{display:none}
  .admSelect{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:10px;font-size:14px}
  .admSelect select{width:100%;font-size:16px}
}
@container admin (max-width:660px){
  .admwrap{padding:12px;gap:12px}
  .admwrap h2{font-size:19px}
  .admtabs button{font-size:13px;padding-inline:3px}
  .admwrap>section,.admpanel>section,.admcard{padding:12px}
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
  .admwrap .admrow[data-held] .grow,#admBand>.admrow>h2{flex-basis:100%}
  #admBand>.admrow>:is([data-statebtn],[data-badges]){flex:1}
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
.admreply{display:grid;gap:6px;border-top:1px solid var(--line);padding-top:10px}
.admreply textarea{font-size:16px;width:100%;box-sizing:border-box;min-height:64px}
.admreply .admrow{align-items:center;flex-wrap:wrap}
.admquote{margin:0;padding:6px 10px;border-inline-start:3px solid var(--accent,var(--ink));white-space:pre-wrap;overflow-wrap:anywhere}
.admnolid{display:grid;gap:8px;border-color:var(--warn,var(--accent,var(--ink)))}
.admnolid form{display:flex;gap:8px;flex-wrap:wrap;align-items:end}
.admnolid select{min-height:44px;font-size:16px}
.admcard textarea{width:100%;min-width:0;font:13px/1.45 ui-monospace,Menlo,Consolas,monospace;box-sizing:border-box}
.admwrap :is(.admpanel,#admBody,section,.admgrid,.admtable)>*{min-width:0}
.admwrap [tabindex="-1"]:focus-visible:not(button){outline:2px solid var(--accent-text);outline-offset:3px;border-radius:12px}
.admwrap [id]{scroll-margin-top:16px}
.admwrap [hidden]{display:none!important}
.admwrap .admpanel section:not(.admcard){display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
.admwrap :is(#admPushBox,#admAgendaBox,#admDiscoverBox,#admCoversBox,#admAccess)>section{height:100%;padding:14px;background:var(--card);border:1px solid var(--line);border-radius:14px}
#bandPausedBar{grid-column:1/-1;grid-row:2;display:flex;gap:10px;align-items:center;justify-content:center;padding:8px 12px;background:var(--action);color:#fff;font-weight:600}
#bandPausedBar[hidden]{display:none}
body:has(#bandPausedBar:not([hidden])){grid-template-rows:auto auto minmax(0,1fr)}
body:has(#bandPausedBar:not([hidden])) nav.rail,body:has(#bandPausedBar:not([hidden])) main,body:has(#bandPausedBar:not([hidden])) #insp{grid-row:3}
@media (max-width:700px){body:has(#bandPausedBar:not([hidden])){grid-template-rows:auto auto minmax(0,1fr) auto}body:has(#bandPausedBar:not([hidden])) nav.rail{grid-row:4}}
#bandPausedBar[data-state=grace],#bandPausedBar[data-state=move]{background:var(--card);color:var(--ink);border-bottom:2px solid var(--acc)}
#bandPausedBar .btn{flex:none;background:var(--card);color:var(--ink);border-color:transparent}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const day = (t?: number) => t ? new Date(t * 1000).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';
const size = bytes;

/** An admin call; a stale sign-in asks "Bevestig dat jij het bent" once. */
async function adm<T = any>(method: string, path: string, body?: unknown): Promise<ApiRes<T>> {
  let r = await api<T>(method, path, body, true);
  if (r.status === 403 && (r.j as any)?.reauth) {
    if (!await reauth()) return r;
    r = await api<T>(method, path, body, true);
  }
  return r;
}

let tab: Tab = 'overzicht';
let ov: Overview | null = null;
let sequence = 0;

function updateNavigation() {
  if (!ov) return;
  const root = $('admWrap');
  if(!root.querySelector('#admIncident'))return;
  const paused = PAUSES.filter(([k])=>ov!.config.pauses[k]?.on);
  const warning = root.querySelector<HTMLElement>('#admIncident')!;
  warning.hidden = !paused.length;
  warning.innerHTML = paused.length ? `${icon('warn')}<b>${uiText('uiBeheer.gepauzeerd2')} ${paused.map(([,label])=>label).join(' · ')}</b> ${link(uiText('uiBeheer.pauzesBeheren'),'toelaten',{focus:'admPauses'})}` : '';
  for (const [k] of tabRoutes) {
    const label=adminTab(k);
    const n=count(ov,k);
    const button=root.querySelector('#admTab-'+k), option=root.querySelector('option[value="'+k+'"]');
    if (!button || !option) continue; // Machines, out of sight on one box
    button.innerHTML=label+(n?` <span class="admpill warn">${n}</span>`:'');
    option.textContent=label+(n?' ('+n+')':'');
  }
}

function adminTab(k:Tab) { return ({overzicht:uiText('ik.tabOverzicht'),toelaten:uiText('copy.admit'),bewaken:uiText('journeyAdmin.watch'),inrichten:uiText('journeyAdmin.setup'),publiek:uiText('uiBeheer.tabPubliek'),bands:uiText('firstguide.bands'),plannen:uiText('uiBeheer.plannen'),mensen:uiText('firstday.people'),moderatie:uiText('journeyAdmin.moderate'),machines:uiText('uiBeheer.machines'),logboek:uiText('uiOverleg.logboek')})[k] }

export async function showBeheer() {
  style();
  const ticket=++sequence;
  tab = route().tab;
  document.title = uiText('uiBeheer.beheerAkkoord');
  const root = $('admWrap');
  const missing = () => { ov=null; root.innerHTML = `<section><h2>${uiText('uiBeheer.nietGevonden')}</h2><p>${uiText('uiBeheer.dezePaginaBestaatNiet')}</p></section>` };
  if (!app.me?.admin) { missing(); return }
  const r = await adm<Overview>('GET', '/api/admin');
  if (ticket!==sequence) return;
  if (r.status === 404 || !app.me?.admin) { missing(); return }
  if (!r.ok) {
    // A stale sign-in (403 reauth) whose dialog was closed: confirm again right here, never via another page (W27, A1 F22).
    const stale = r.status === 403 && !!(r.j as any)?.reauth;
    root.innerHTML = stale
      ? `<section id="admReauth"><h2>${icon('lock')} ${uiText('adm.reauthTitle')}</h2><p>${uiText('adm.reauthLine')}</p>
        <div class="admrow"><button class="pri" id="admReauthGo">${icon('key')} ${uiText('adm.reauthGo')}</button></div>
        <p class="small">${uiText('adm.reauthNone')} <a href="/ik/account">${uiText('adm.reauthWhere')}</a>.</p></section>`
      : `<section><h2>${icon('lock')} ${uiText('firstday.admin')}</h2><p>${r.status===403?`${uiText('uiBeheer.bevestigEerstDatJijHet')} <a href="/ik/account">${uiText('uiBeheer.ikInstellingenAccount')}</a>.`:uiText('uiBeheer.beheerLadenLukteNietControleer')}</p>
      <div class="admrow"><button class="pri" id="admRetry">${uiText('learn.retry')}</button></div></section>`;
    if (stale) $('admReauthGo').onclick = async () => { if (await reauth()) await showBeheer() };
    else $('admRetry').onclick = () => showBeheer();
    return;
  }
  ov = r.j;
  // Machines stays out of sight on one box until the operator sets up the
  // listener, a machine, S3 or a catalogue worker, or connects Frameworks
  // (where video originals live is chosen there); a link still opens it.
  const adv = ov.advanced;
  const shown = tabRoutes.filter(([k]) => k !== 'machines' || !adv || adv.machines || adv.video || tab === 'machines');
  root.innerHTML = `<div class="admrow"><h2 id="admH" class="grow">${icon('key')} ${uiText('firstday.admin')}</h2>
    <span class="small">${uiText('uiBeheer.wijzigingenStaanInHetLogboek')}</span></div>
    <div role="alert" id="admIncident" hidden></div>
    <label class="admSelect">${uiText('uiBeheer.onderdeel')}<select aria-label="${uiAttribute('uiBeheer.beheeronderdeel')}">${shown.map(([k])=>`<option value="${k}"${k===tab?' selected':''}>${adminTab(k)}</option>`).join('')}</select></label>
    <div class="admtabs" role="tablist" aria-label="${uiAttribute('firstday.admin')}" style="--tabs:${shown.length}">${shown.map(([k])=>`<button role="tab" id="admTab-${k}" aria-controls="admBody" tabindex="${k===tab?0:-1}" data-tab="${k}" aria-selected="${k===tab}">${adminTab(k)}</button>`).join('')}</div>
    <div id="admBody"></div>`;
  $('vAdmin').scrollTop=0;
  updateNavigation();
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('.admtabs button')];
  const selector = root.querySelector<HTMLSelectElement>('.admSelect select')!;
  selector.onchange = () => buttons.find(b=>b.dataset.tab===selector.value)?.click();
  for (const [i,b] of buttons.entries()) {
    b.onclick = () => {
      const next = b.dataset.tab as Tab;
      if (next===tab && !location.search.includes('&')) return;
      tab = next; selector.value=tab;
      history.pushState(null,'',path(tab));
      for (const x of buttons) { x.setAttribute('aria-selected', String(x === b)); x.tabIndex = x === b ? 0 : -1 }
      void drawTab();
    };
    b.onkeydown = e => {
      const col = getComputedStyle(b.parentElement!).gridTemplateColumns.split(' ').length;
      const next = new Map([['ArrowLeft', i - 1], ['ArrowRight', i + 1], ['ArrowUp', i - col], ['ArrowDown', i + col], ['Home', 0], ['End', buttons.length - 1]]).get(e.key);
      if (next === undefined) return;
      e.preventDefault(); e.stopPropagation();
      const dest = buttons[(next + buttons.length) % buttons.length];
      dest.focus(); dest.click();
    };
  }
  await drawTab();
}

async function drawTab() {
  const old = $('admBody');
  if (!old || !ov) return;
  // Detached panels cannot overwrite a later navigation.
  const body = document.createElement('div');
  body.id = 'admBody';
  body.setAttribute('role','tabpanel');
  body.setAttribute('aria-labelledby','admTab-'+tab);
  const {view,params} = route();
  const sub = views[tab];
  const counts:Record<string,number> = {taken:ov.attention?.failed_jobs||0,meldingen:tab==='moderatie'?ov.open_reports:0,problemen:ov.open_problems};
  if (sub) body.innerHTML=`<nav class="admsubs" aria-label="${uiAttribute('uiBeheer.onderdeel')}">${sub.map(([k,label])=>`<a data-view="${k}" href="${esc(path(tab,{view:k}))}"${k===view?' aria-current="page"':''}>${esc(k==='overdragen'?planText('terms.lifecycle'):label)}${counts[k]?' ('+counts[k]+')':''}</a>`).join('')}</nav>`;
  const panel=document.createElement('div');
  panel.className='admpanel';
  body.append(panel);
  old.replaceWith(body);
  const band=positive(params.get('band'));
  switch(tab) {
    case 'overzicht': {
      panel.innerHTML='<div id="admDashboard"></div>';
      const task=dashboard($('admDashboard'),ov,adm,ago,lifecycleCards(ov.admins,ov.shutdown));
      panel.querySelector<HTMLButtonElement>('[data-refresh]')!.onclick=()=>void reload();
      await task;
      break;
    }
    case 'toelaten': {
      const links=[['admAccess',uiText('adm.jumpAccess')],['admPauses',uiText('adm.jumpPauses')],['admAdmissions',uiText('adm.jumpRequests',{n:ov.open_requests})],
        ['admChecks',uiText('adm.jumpInvites',{n:ov.held_invites})],['admAllowed',uiText('adm.jumpAllowed')]];
      panel.innerHTML=`<div class="admrow">${links.map(([id,label])=>`<button class="sm" data-jump="${id}">${label}</button>`).join('')}</div>
        <div class="admsettings"><div id="admAccess"></div><div id="admEmergency"></div></div>
        <section id="admAdmissions"></section><section id="admChecks"></section><section id="admAllowed"></section>`;
      panel.querySelectorAll<HTMLButtonElement>('[data-jump]').forEach(b=>b.onclick=()=>jump(panel,b.dataset.jump!));
      drawAccess($('admAccess'));
      drawPauses($('admEmergency'));
      await Promise.all([drawRequests($('admAdmissions')),drawHeld($('admChecks')),drawBands($('admAllowed'),true)]);
      break;
    }
    case 'bands': await (band?drawBand(panel,band):drawBands(panel));break;
    case 'plannen': drawPlans(panel,params.get('plan')||'');break;
    case 'mensen': await (view==='keten'?drawChain:drawAdmins)(panel);break;
    case 'moderatie': await (view==='pleinen'?drawPleinen:view==='geschiedenis'?drawHistory:drawReports)(panel);break;
    case 'publiek':
      if(view==='agenda'){panel.innerHTML='<div id="admAgendaBox"></div>';drawPublicAgenda($('admAgendaBox'))}
      else if(view==='luisteren'){panel.innerHTML='<div id="admDiscoverBox"></div>';drawPublicDiscover($('admDiscoverBox'))}
      else if(view==='covers'){panel.innerHTML='<div id="admCoversBox"></div>';drawReleaseCovers($('admCoversBox'))}
      else if(view==='beleid') await drawPolicies(panel);
      else await drawServerTab(panel,adm,saved);
      break;
    case 'logboek': await drawLog(panel);break;
    case 'machines': await drawMachines(panel);break;
    case 'bewaken': {
      if(view==='problemen'){await drawProblems(panel,positive(params.get('item')));break}
      if(view==='status'){await drawHealth(panel);break}
      if(view==='afgeweerd'){panel.innerHTML='<div id="admAbuseBox"></div>';await drawAbuse($('admAbuseBox'),adm,m=>toast(m));break}
      panel.innerHTML='<div id="admRuns"><section class="admcard" id="admJobs"></section></div>';
      const jobs=$('admJobs');
      const queue=params.get('jobs');
      if(queue&&['running','queued','failed','today'].includes(queue))jobs.dataset.view=queue;
      jobs.dataset.machine=params.get('machine')||'';
      await withQueue(panel,drawRuns(jobs,{adm,ago,title: uiText('beheer.jobsTitle'),after:updateQueue},params.get('kind')||''));
      break;
    }
    case 'inrichten': {
      if(view==='overdragen'){await drawLifecycle(panel,adm,saved,()=>void reload());break}
      if(view==='partijen'){
        panel.innerHTML=`<section class="admcard" id="admPartPolicy"></section><div>${link(uiText('beheer.viewJobs'),'bewaken',{view:'taken'})}</div>`;
        await withQueue(panel,drawPartPolicy($('admPartPolicy'),adm,size,()=>updateQueue(panel),band));
      }else if(view==='meldingen'){
        panel.innerHTML='<div id="admPushBox"></div>';drawPush($('admPushBox'));
      }else if(view==='video'){
        panel.innerHTML='<div id="admFWBox"></div>';await drawFrameworks($('admFWBox'),adm,ov!.plans);
      }else if(view==='email'){
        panel.innerHTML='<div id="admMailBox"></div>';await drawMailAdmin($('admMailBox'),adm,saved);
      }else{
        panel.innerHTML='<div id="admCatalogue"></div>';
        await catalogueAdmin($('admCatalogue'),adm,saved,view==='spotify');
      }
      break;
    }
  }
  const sections:Record<string,string>={aanvragen:'admAdmissions',uitnodigingen:'admChecks',toegangslijst:'admAllowed'};
  const id=params.get('focus')||sections[view];
  if(id && panel.isConnected) jump(panel,id);
}

async function withQueue(panel:HTMLElement,task:Promise<void>){
  async function refresh(){
    const latest=await adm<Health>('GET','/api/admin/health');
    if(latest.ok && panel.isConnected && ov){
      healthSeen.set(panel,latest.j);
      if(latest.j.stems_queue)ov.ceilings.parts_online=!!latest.j.stems;
      updateQueue(panel);
    }
  }
  panel.addEventListener('click',e=>{
    if((e.target as HTMLElement).closest('[data-refresh]'))void refresh();
  });
  await Promise.all([task,refresh()]);
  if(panel.isConnected) updateQueue(panel);
}

function jump(panel:HTMLElement,id:string) {
  const target=document.getElementById(id);
  if (!target || !panel.contains(target))return;
  target.tabIndex=-1;
  target.focus({preventScroll:true});
  target.scrollIntoView({block:'start'});
}

async function reload() {
  const panel = $('admBody');
  const r = await adm<Overview>('GET', '/api/admin');
  if (r.ok && panel?.isConnected) ov = r.j;
  if (panel?.isConnected) { updateNavigation(); await drawTab() }
}

function saved(r: ApiRes, ok = uiText('livepub.saved')) {
  if (r.ok) { toast(ok, 3000, 'nod'); return true }
  toast(r.j?.last_admin ? uiText('uiBeheer.deLaatsteBeheerderKanNiet') : r.j?.in_use ? uiText('uiBeheer.ditPlanIsNogIn') : r.status === 409 ? uiText('uiBeheer.iemandWijzigdeDitIntussenHerlaad') : r.status === 400 ? serverProblem(r.j, 'admin') ?? uiText('uiError.admin_fields') : uiText('firstday.failedSave'), 6000, 'shake');
  return false;
}

// ---------- pauses, access, plans ----------
function drawPauses(body: HTMLElement) {
  const c = ov!.config;
  body.innerHTML = `<div class="admheading"><h3>${icon('pause')} ${uiText('uiBeheer.pauzes')}</h3>
    <p class="small">${uiText('uiBeheer.eenWijzigingWerktMeteenInloggen')}</p></div>
    <div class="admgrid" id="admPauses">${PAUSES.map(([k, l, d]) => `<form class="admcard form${c.pauses[k]?.on ? ' on' : ''}" data-pause="${k}">
      <label class="admswitch"><input type="checkbox" name="on"${c.pauses[k]?.on ? ' checked' : ''}> ${esc(l)}</label>
      <p class="small">${esc(d)}</p>
      <div class="admmessage"><label class="field"><span>${uiText('uiBeheer.berichtTijdensDePauze')}</span>
      <input id="pm-${k}" name="message" maxlength="300" value="${esc(c.pauses[k]?.message ?? '')}" placeholder="${uiAttribute('uiBeheer.bijvTotMaandagDicht')}"></label>
      <button class="sm">${uiText('uiBeheer.berichtOpslaan')}</button></div></form>`).join('')}</div>
`;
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
          if (f.isConnected && ov) { ov.config.pauses[key]=pause; updateNavigation() }
          f.classList.toggle('on', pause.on);
        } else toggle.checked = !!c.pauses[key]?.on;
      } finally { toggle.disabled = submit.disabled = false }
    };
    toggle.onchange = send;
    f.onsubmit = e => { e.preventDefault(); send() };
  });
}
function drawAccess(body:HTMLElement) {
  const c=ov!.config;
  body.innerHTML=`    <section><h3>${icon('lock')} ${uiText('bandset.access')}</h3>
      <div class="admchoices" role="radiogroup" aria-label="${uiAttribute('bandset.access')}">
        <label class="check"><input type="radio" name="access" value="open"${c.access === 'open' ? ' checked' : ''}><span><b>${uiText('uiBeheer.open')}</b>
          <span class="small">${uiText('uiBeheer.elkeBandMagUitnodigenElk')}</span></span></label>
        <label class="check"><input type="radio" name="access" value="allowlist"${c.access === 'allowlist' ? ' checked' : ''}><span><b>${uiText('uiBeheer.alleenToegestaneBands')}</b>
          <span class="small">${uiText('uiBeheer.alleenDeBandsDieJe')}</span></span></label>
      </div>
      <form id="admNums"><label class="field"><span>${uiText('uiBeheer.nieuweBandsPerPersoonPer')}</span><input type="number" name="bands_per_week" min="0" max="100" required value="${c.bands_per_week}"></label>
        <label class="field"><span>${uiText('uiBeheer.rekenwerkTegenBotsBits')}</span><input type="number" name="pow_bits" min="8" max="28" required value="${c.pow_bits}"></label><button class="sm">${uiText('firstday.save')}</button></form>
      <p class="small">${uiText('uiBeheer.bij16BitsRekentEen')}</p></section>
`;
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
}
function drawPlans(body:HTMLElement,focus='') {
  const c=ov!.config;
  body.innerHTML=`<section class="admcard" id="admPlanReqs" tabindex="-1" hidden></section>
    <section class="admplans"><h3>${icon('layers')} ${uiText('uiBeheer.plannen')}</h3>
      <form class="admrow" id="admPlanDefaults"><label class="field"><span>${uiText('uiBeheer.nieuweBandsKrijgen')}</span><select name="default_plan">${ov!.plans.map(p=>`<option value="${esc(p.key)}"${p.key===c.default_plan?' selected':''}>${esc(p.label)}</option>`).join('')}</select></label>
        <label class="field"><span>${uiText('uiBeheer.respijtNaEinddatumDagen')}</span><input type="number" name="grace_days" min="0" max="365" required value="${c.plan_grace_days}"></label>
        <button class="sm">${uiText('firstday.save')}</button></form>
      <p class="small">${uiText('beheer.plansNote')}
        ${esc(planText('plans.order'))}</p>
      ${ov!.ceilings.live?'':`<p class="small" data-live-later>${uiText('uiBeheer.liveViaFrameWorksStaatUit')} <a href="/beheer?tab=inrichten&amp;view=video">${uiText('uiBeheer.videoEnLive')}</a> ${uiText('uiBeheer.voorDeVerbinding')}</p>`}
      <div class="admtable">${ov!.plans.map(p => planRow(p)).join('')}${planRow({ key: '', label: '', max_members: 0, storage_mb: 0, media_mb: 0, may_invite: true, may_public: true, bands: 0, rev:0, parts:'off', max_file_mb:0, video:false, alignment:false, live:false, description:'', offered:true })}</div></section>
    <section class="admcard" id="admHosting" tabindex="-1"></section>`;
  drawPlanRequests(body.querySelector<HTMLElement>('#admPlanReqs')!);
  void drawHosting(body.querySelector<HTMLElement>('#admHosting')!, adm);
  const defaults=body.querySelector<HTMLFormElement>('#admPlanDefaults')!;
  defaults.onsubmit=async e=>{
    e.preventDefault();
    const v={default_plan:(defaults.elements.namedItem('default_plan') as HTMLSelectElement).value,grace_days:+(defaults.elements.namedItem('grace_days') as HTMLInputElement).value};
    if(saved(await adm('PUT','/api/admin/plan-defaults',v))){c.default_plan=v.default_plan;c.plan_grace_days=v.grace_days;await reload()}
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
    const sorted = () => {
      const rows = new Map([...plans.querySelectorAll<HTMLFormElement>('form[data-plan]')].map(row => [row.dataset.plan,row]));
      for (const p of ov!.plans) {
        const row = rows.get(p.key);
        if (row) add.before(row);
      }
    };
    const plan = ov.plans.find(p => p.key === f.dataset.plan);
    if (plan) {
      f.insertAdjacentHTML('afterend', planRow(plan));
      bindPlan(f.nextElementSibling as HTMLFormElement);
      f.remove();
      sorted();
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
    sorted();
  }
  function bindPlan(f: HTMLFormElement) {
    const val = (k: string) => (f.elements.namedItem(k) as HTMLInputElement);
    f.onsubmit = async e => {
      e.preventDefault();
      const key = f.dataset.plan || val('key').value.trim().toLowerCase();
      if (!key) { val('key').focus(); return }
      if (!f.dataset.plan && ov?.plans.some(p => p.key === key)) {
        toast(uiText('uiBeheer.ditPlanBestaatAlPas'), 5000, 'shake');
        val('key').focus(); return;
      }
      const r = await adm('PUT', '/api/admin/plans/' + encodeURIComponent(key), {
        rev: Number(f.dataset.rev), rank: +val('rank').value, parts:val('parts').value, video:val('video').checked,
        alignment:val('alignment').checked, live:val('live').checked, max_file_mb:+val('max_file_mb').value,
        description:(f.elements.namedItem('description') as HTMLTextAreaElement).value, offered:val('offered').checked,
        label: val('label').value, max_members: +val('max_members').value, storage_mb: +val('storage_mb').value, media_mb: +val('media_mb').value, may_invite: val('may_invite').checked, may_public: val('may_public').checked });
      if (saved(r)) await refreshPlan(f);
    };
    f.querySelector<HTMLButtonElement>('[data-del]')?.addEventListener('click', e => arm(e.currentTarget as HTMLElement, uiText('mvp.dropSure'), async () => { if (saved(await adm('DELETE', '/api/admin/plans/' + f.dataset.plan+'?rev='+f.dataset.rev), uiText('beheer.planDeleted'))) await refreshPlan(f) }));
  }
  plans.querySelectorAll<HTMLFormElement>('form').forEach(bindPlan);
  // From Video en live: open on that plan's Live switch.
  const target=focus?[...plans.querySelectorAll<HTMLFormElement>('form[data-plan]')].find(f=>f.dataset.plan===focus):undefined;
  const live=target?.querySelector<HTMLInputElement>('input[name=live]:not([hidden])');
  if(target){
    target.classList.add('admfocus');
    (live??target).scrollIntoView({block:'center'});
    live?.focus({preventScroll:true});
  }
}

// A period end covers the whole named day: it ends at the next midnight.
const untilOf=(v:string)=>{ if(!v)return 0; const d=new Date(v+'T00:00'); d.setDate(d.getDate()+1); return Math.floor(d.getTime()/1000) };
const untilValue=(t?:number)=>{ if(!t)return ''; const d=new Date((t-1)*1000); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` };

// Bands asking for another plan (Bandinstellingen → Plan en gebruik).
async function drawPlanRequests(box:HTMLElement) {
  const r=await adm<PlanReq[]>('GET','/api/admin/plan-requests');
  if(!box.isConnected||!r.ok)return;
  const open=r.j.filter(x=>x.state==='open'), done=r.j.filter(x=>x.state!=='open').slice(0,5);
  const item=positive(route().params.get('item')); // a notice for one request opens it (S86)
  box.hidden=!r.j.length;
  const label=(k:string)=>ov!.plans.find(p=>p.key===k)?.label||k;
  const states:Record<string,string>={approved:'goedgekeurd',rejected:'afgewezen',withdrawn:'ingetrokken'};
  box.innerHTML=`<h3>${icon('bell')} Planaanvragen${open.length?` (${open.length})`:''}</h3>
    ${open.length?'':`<p class="small">${uiText('uiScene.geenOpenAanvragen')}</p>`}
    ${open.map(x=>`<form class="admcard${x.id===item?' admfocus':''}" data-plan-req="${x.id}" id="admPlanReq-${x.id}"><h3>${link(x.band_name,'bands',{band:x.band})} <span class="small">${uiText('uiBeheer.van')} ${esc(label(x.current_plan))} ${uiText('uiBeheer.naar')} <b>${esc(x.plan_label)}</b></span></h3>
      <p class="small">${esc(x.by)}, ${day(x.created)}</p>${x.note?`<p>“${esc(x.note)}”</p>`:''}
      <div class="admrow"><label class="field"><span>${uiText('uiBeheer.looptTotEnMetMag')}</span><input type="date" name="until"></label>
        <label class="field grow"><span>${uiText('uiBeheer.berichtVoorDeBandMag')}</span><input name="note" maxlength="300"></label></div>
      <div class="admrow"><button class="pri sm" type="submit" data-approve>${icon('check')} ${uiText('uiBeheer.goedkeuren')}</button><button class="sm" type="button" data-reject>${uiText('uiBeheer.afwijzen')}</button></div></form>`).join('')}
    ${done.length?`<details><summary class="small">${uiText('agenda.earlier')}</summary>${done.map(x=>`<p class="small">${esc(x.band_name)} · ${esc(x.plan_label)} · ${states[x.state]||esc(x.state)}${x.decided_by?' '+esc(uiText('beheer.byName',{name:x.decided_by})):''}${x.decided_at?', '+day(x.decided_at):''}${x.decision_note?' · “'+esc(x.decision_note)+'”':''}</p>`).join('')}</details>`:''}`;
  box.querySelectorAll<HTMLFormElement>('[data-plan-req]').forEach(f=>{
    const decide=async(approve:boolean)=>{
      const v=(k:string)=>(f.elements.namedItem(k) as HTMLInputElement).value;
      const until=untilOf(v('until'));
      const res=await adm('POST','/api/admin/plan-requests/'+f.dataset.planReq,{approve,note:v('note'),...(approve&&until?{until}:{})});
      if(saved(res,approve?uiText('uiBeheer.goedgekeurdDeBandHeeftHet'):uiText('adminMsg.decline')))await reload();
    };
    f.onsubmit=e=>{e.preventDefault();decide(true)};
    f.querySelector<HTMLButtonElement>('[data-reject]')!.onclick=()=>decide(false);
  });
  if(item)document.getElementById('admPlanReq-'+item)?.scrollIntoView({block:'start'});
}

const partsText:Record<Parts,string>=uiTable(() => ({auto:uiText('set.spAuto'),request:uiText('beheer.onRequest'),off:uiText('firstday.off')}));
const features:Record<keyof Features,string>=uiTable(() => ({parts:uiText('uiBeheer.partijen'),video:uiText('beheer.featVideo'),alignment:uiText('bandPlan.autoAlign'),live:uiText('beheer.featLive')}));
const partsOptions=(key?:Parts)=>Object.entries(partsText).map(([v,label])=>`<option value="${v}"${key===v?' selected':''}>${label}</option>`).join('');
const capText=(value:boolean|Parts)=>typeof value==='boolean'?value?uiText('common.on'):uiText('firstday.off'):partsText[value] || uiText('firstday.off');
const keys=Object.keys(features) as (keyof Features)[];
const numeric=(n:number)=>n?n+' MB':uiText('uiBeheer.geenLimiet');
const smaller=(a:number,b:number)=>a&&b?Math.min(a,b):a||b||0;
function ceiling(k:keyof Features) {
  const c=ov!.ceilings;
  if (k==='parts' && c.parts && !c.parts_online) return 'Machine offline';
  if (k==='video' && c.media && !c.video) return uiText('uiBeheer.uitOpDeServerGeen');
  if (k==='alignment' && !c.alignment) return uiText('uiBeheer.uitOpDeServerGeen2');
  return c[k]?'':k==='live'?uiText('uiBeheer.frameworksStaatUit'):uiText('uiBeheer.uitOpDeServer');
}

function planRow(p:Plan) {
  const num=(key:string,label:string,n:number)=>`<label class="field"><span>${label}</span><input type="number" name="${key}" required min="0" value="${n}"></label>`;
  const toggle=(key:string,label:string,on:boolean,note='')=>`<label class="admswitch"><input type="checkbox" name="${key}"${on?' checked':''}>
    <span>${label}${note?`<small class="small">${note}</small>`:''}</span></label>`;
  const standard=p.key&&p.key===ov!.config.default_plan;
  return `<form class="admcard form" data-plan="${esc(p.key)}" data-rev="${p.rev}"${p.key==='basis'?' id="admBasis"':''}>
    <div class="admrow"><h3 class="grow">${esc(p.key || uiText('uiBeheer.nieuwPlan'))}${standard?` <span class="admpill">${uiText('uiOpnames.standaard')}</span>`:''}${p.key==='basis'?` <span class="admpill">${uiText('uiBeheer.terugval')}</span>`:''}</h3>
      ${p.key?link(p.bands+' band'+(p.bands===1?'':'s'),'bands',{plan:p.key}):''}</div>
    <div class="admplanname">${p.key?'':`<label class="field"><span>${uiText('uiBeheer.plancode')}</span><input name="key" maxlength="24" placeholder="${uiAttribute('uiBeheer.bijvPlus')}" required></label>`}
      <label class="field"><span>${uiText('set.name')}</span><input name="label" maxlength="40" value="${esc(p.label)}"></label>
      <label class="field"><span>${esc(planText('plans.rank'))}</span><input name="rank" type="number" step="1" min="${p.key==='basis'?0:1}" max="1000000000" value="${p.rank??''}" ${p.key==='basis'?'disabled':p.key?'required':''}></label>
      <label class="field"><span>${uiText('uiBeheer.partijen')} ${ceiling('parts')?'· '+ceiling('parts'):''}</span><select name="parts">${partsOptions(p.parts)}</select></label></div>
    <div class="admplanfields">
      ${num('max_members',uiText('bandtab.leden'),p.max_members)}${num('storage_mb','Opslag (MB)',p.storage_mb)}
      ${num('media_mb','Media (MB)',p.media_mb)}${num('max_file_mb','Per bestand (MB)',p.max_file_mb)}
    </div>
    <div class="admplanopts">
      ${toggle('may_invite',uiText('ik.tabInvite'),p.may_invite)}${toggle('may_public',uiText('uiBand.openbareBandpagina'),p.may_public!==false)}
      ${(['video','alignment'] as const).map(k=>toggle(k,features[k],p[k],ceiling(k))).join('')}
      ${ov!.ceilings.live?toggle('live',features.live,p.live):`<input type="checkbox" name="live" hidden${p.live?' checked':''}>`}
      ${toggle('offered',uiText('uiBeheer.bandsKunnenDitPlanAanvragen'),p.offered!==false)}
    </div>
    <label class="field admplandesc"><span>${uiText('uiBeheer.beschrijvingVoorBands')}</span><textarea name="description" maxlength="600" rows="2" placeholder="${uiAttribute('uiBeheer.watZitErinEnWaar')}">${esc(p.description||'')}</textarea></label>
    <div class="admplanfoot"><div class="admrow">${p.key&&p.key!=='basis'?`<button type="button" class="sm" data-del>${uiText('firstday.delete')}</button>`:''}
      <button type="submit" class="sm pri">${p.key?uiText('firstday.save'):uiText('firstbook.add')}</button></div></div></form>`;
}

// ---------- the request queue ----------
// A decision must not discard an unsaved pause message on the same page.
async function admissionDecision(owner:HTMLElement,draw:(section:HTMLElement)=>Promise<void>){
  if(!owner.isConnected)return;
  const panel=owner.closest<HTMLElement>('#admBody')!;
  if(!editingPanel(panel)){await reload();return}
  const latest=await adm<Overview>('GET','/api/admin');
  if(!owner.isConnected)return;
  if(latest.ok){
    ov=latest.j;
    updateNavigation();
    panel.querySelector('[data-jump=admAdmissions]')!.textContent=`Aanvragen (${ov.open_requests})`;
    panel.querySelector('[data-jump=admChecks]')!.textContent=`Uitnodigingen (${ov.held_invites})`;
  }
  await draw(owner);
}
async function drawRequests(body: HTMLElement) {
  const r = await adm<Req[]>('GET', '/api/admin/requests');
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = uiText('firstday.load'); return }
  const ui=list({scope:'aanvragen',title:uiText('uiBeheer.aanvragenVanBandsEnMuzikanten'),placeholder:uiText('uiBeheer.bandMuzikantInstrumentOfRegio'),category:'open',categories:{open:uiText('uiBeheer.open'),done:uiText('agenda.earlier'),all:uiText('songs.all')}});
  const rows=ui.local(r.j,x=>({at:x.created,category:x.state==='open'?'open':'done',terms:[x.name,x.band,x.note,x.contact,x.region,x.instruments?.join(' ')]}));
  const card = (x: Req) => `<div class="admcard" data-req="${x.id}"><h3>${x.region ? `${uiText('uiBeheer.muzikant')} ${esc(x.name)}` : `${esc(x.band)} <span class="small">${uiText('uiBeheer.van')} ${esc(x.name)}</span>${x.kind === 'solo' ? ` <span class="admpill" data-kind="solo">${uiText('small.kindSolo')}</span>` : ''}`}${x.state !== 'open' ? ` <span class="admpill">${esc(x.state)}</span>` : ''}</h3>
    ${x.region ? `<p>${esc(x.instruments?.join(', ') || '')} · ${esc(x.region)}</p>${x.known ? `<p class="small">${uiText('uiBeheer.kentHierAlIemand')} ${esc(x.known)}</p>` : ''}` : ''}
    ${x.night ? `<p class="small" data-req-night="${x.night.id}">${uiText('night.adminFrom', { night: esc(nightLabel(x.night) + (x.night.instrument ? ' · ' + showInst(x.night.instrument) : '')) })}</p>` : ''}
    <p>${esc(x.note)}</p>${x.contact ? `<p class="small">${uiText('uiLanding.contact')} ${esc(x.contact)}</p>` : ''}
    <p class="small">${uiText('uiBeheer.verstuurd')} ${day(x.created)} · ${x.same_client > 1 ? `<b>${uiText('adm.sameNetwork', { n: x.same_client })}</b> ${uiText('adm.days30')}` : uiText('uiBeheer.deEnigeVanafDitNetwerk')}${x.state === 'open' ? ` · ${uiText('adm.expires', { day: day(x.expires) })}` : ''}</p>
    ${x.decided_by ? `<p class="small">${esc(x.decided_by)}, ${day(x.decided_at)}${x.decision_note ? ': “' + esc(x.decision_note) + '”' : ''}</p>` : ''}
    ${x.state === 'open' ? `<div class="admrow"><button class="pri sm" data-approve="${x.id}"${x.region ? ' data-musician' : ''}>${icon('check')} ${x.region ? uiText('adm.admitDots') : uiText('uiBeheer.goedkeuren')}</button><button class="sm" data-reject="${x.id}">${uiText('uiBeheer.afwijzen2')}</button></div>` : ''}</div>`;
  body.innerHTML=`${ui.controls(rows)}<p class="small">${uiText('uiBeheer.deAanvragerZietJeBesluit')}</p>
    <div class="admgrid" id="admReqs">${rows.items.map(card).join('')}</div>${ui.paging(rows)}`;
  ui.bind(body);
  body.onclick = async e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-approve],[data-reject]');
    if (!t) return;
    if (t.hasAttribute('data-musician')) {
      const note = await modal({ title: uiText('uiBeheer.muzikantToelaten'), icon: 'check', ok: uiText('copy.admit'), field: { label: uiText('uiBeheer.berichtVoorDeAanvragerOptioneel'), optional: true }, note: uiText('uiBeheer.deAanvragerLeestJeBericht') });
      if (note === null) return;
      if (saved(await adm('POST', `/api/admin/requests/${t.dataset.approve}`, { approve: true, note: note === true ? '' : note }), uiText('beheer.admitted'))) await admissionDecision(body,drawRequests);
      return;
    }
    if (t.dataset.approve) { if (saved(await adm('POST', `/api/admin/requests/${t.dataset.approve}`, { approve: true }), uiText('adminMsg.approve'))) await admissionDecision(body,drawRequests); return }
    const note = await modal({ title: uiText('uiBeheer.aanvraagAfwijzen'), icon: 'x', ok: uiText('uiLiedjes.afwijzen'), field: { label: uiText('uiBeheer.berichtVoorDeAanvragerOptioneel'), optional: true }, note: uiText('uiBeheer.ditBerichtZietAlleenDe') });
    if (note === null) return;
    if (saved(await adm('POST', `/api/admin/requests/${t.dataset.reject}`, { approve: false, note: note === '-' || note === true ? '' : note }), uiText('adminMsg.decline'))) await admissionDecision(body,drawRequests);
  };
}

// ---------- bands ----------
const capacity=(name:string,used:number,max:number,bytes=true)=>{
  const fmt=(n:number)=>bytes?size(n):String(n);
  const percent=max>0?Math.round(used*100/max):0;
  return `<div class="admcapacity"><span class="small">${name}</span>
    <span><b>${fmt(used)}</b>${max?' / '+fmt(max):' · '+uiText('beheer.unlimited')}</span>
    ${max?`<progress aria-label="${name}" value="${Math.min(max,used)}" max="${max}"${percent>=80?' class="near"':''}></progress>`:''}</div>`;
};
function usage(b: ABand) {
  const p=ov!.plans.find(x=>x.key===b.plan);
  const media=smaller(p?.media_mb||0,ov!.ceilings.media_quota_mb);
  return capacity(uiText('bandtab.leden'),b.members,p?.max_members||0,false)+capacity(uiText('ov.storage'),b.storage,(p?.storage_mb||0)*1048576)+capacity('Media',b.media,media*1048576);
}
const bandHeading=(b:ABand)=>`${badgePills(b.badges)}${stateLabel(b.status)?`<span class="admpill warn" data-state="${b.status.state}">${stateLabel(b.status)}</span>`:''}`;

async function drawBands(body:HTMLElement,access=false) {
  const ui=list(access?{scope:'toegangslijst',form:'admAllowedFind',title:uiText('uiBeheer.toegangslijstPerBand'),placeholder:uiText('uiBeheer.naamOfCode'),
    categories:{'':uiText('songs.all'),allowed:uiText('uiBeheer.toegestaan'),blocked:uiText('uiBeheer.nietOpLijst')},sorts:{name:uiText('set.name'),newest:uiText('uiOpnames.nieuwsteEerst')}}:{title:uiText('firstguide.bands'),placeholder:uiText('uiBeheer.naamOfCode'),plans:ov!.plans,
    categories:{'':uiText('songs.all'),active:uiText('uiBeheer.actief'),grace:uiText('uiBeheer.planLooptAf'),readonly:uiText('uiBeheer.alleenLezen'),allowed:uiText('uiBeheer.toegestaan'),blocked:uiText('uiBeheer.nietOpLijst'),usage:uiText('uiBeheer.vanaf80'),parts:uiText('uiBeheer.partijen'),video:uiText('uiLiedjes.video')},
    sorts:{name:uiText('set.name'),activity:uiText('uiBeheer.laatstActief'),size:uiText('uiBeheer.meesteOpslag'),newest:uiText('uiOpnames.nieuwsteEerst')}});
  const r=await adm<Page<ABand>>('GET','/api/admin/bands?'+ui.query);
  if (!body.isConnected)return;
  if (!r.ok){body.textContent=uiText('uiBeheer.bandsLadenLukteNiet');return}
  if(access){
    body.innerHTML=`${ui.controls(r.j)}
      <p class="small">${uiText('uiBeheer.dezeLijstGeldtAlleenAls')}</p>
      <div class="admallow">${r.j.items.map(b=>`<div class="admrow"><label class="admswitch grow">
        <input type="checkbox" data-allow-band="${b.id}"${b.allowed?' checked':''}> ${esc(b.name)}</label>
        ${link(uiText('beheer.viewBand'),'bands',{band:b.id})}</div>`).join('')}</div>${ui.paging(r.j)}`;
    ui.bind(body);
    body.querySelectorAll<HTMLInputElement>('[data-allow-band]').forEach(box=>box.onchange=async()=>{
      const b=r.j.items.find(b=>b.id===Number(box.dataset.allowBand))!;
      box.disabled=true;
      const res=await adm('PUT','/api/admin/bands/'+b.id,{allowed:box.checked,rev:b.rev});
      if(saved(res,uiText('beheer.allowListSaved'))){
        if(body.isConnected)await drawBands(body,true);
      }else{box.checked=b.allowed;box.disabled=false}
    });
    return;
  }
  body.innerHTML=`<div id="admMovesBox"></div>${ui.controls(r.j)}
    <div id="admBands">${r.j.items.map(b=>`<a class="admbandrow" data-band="${b.id}" href="${esc(path('bands',{...ui.fields,band:b.id}))}">
      <div><h3>${esc(b.name)} ${bandHeading(b)}</h3>
      <span class="small">${esc(b.plan)} · ${b.allowed?uiText('beheer.onAllowList'):uiText('uiBeheer.nietOpLijst2')} · ${b.last_active?uiText('beheer.activeOn',{day:day(b.last_active)}):uiText('uiBeheer.nogGeenActiviteit')}</span></div>
      ${usage(b)}${icon('right')}</a>`).join('')}</div>
    ${ui.paging(r.j)}`;
  ui.bind(body);
  void drawMoves($('admMovesBox')); // Verhuizen and Ontvangen (adminmoves.ts)
}
interface BandDetail {
  parts_policy:'takes'|'all'; parts_processors:{id:string;name:string}[];
  band:ABand; members:{id:number;account:number;name:string;tier:string}[];
  /** No lid with an account is left (S86): Lid aanwijzen. */
  no_lid?:boolean;
  max_recording_mb:number; max_media_mb:number; media_quota_mb:number;
}
function bandParts({band,parts_policy,parts_processors}:BandDetail){
  const mode=band.effective.parts;
  const source=band.overrides?.parts ? 'banduitzondering' : link('plan','plannen');
  const rule=parts_policy==='takes'?uiText('beheer.takesAndSongTracks'):uiText('uiBeheer.alleOpnames');
  const by=parts_processors.map(m=>link(m.id==='app'?uiText('uiBeheer.dezeServer2'):m.name||m.id,'machines',{card:m.id})).join(', ');
  const reason=!ov!.ceilings.parts?uiText('uiBeheer.uitOpDeServer2'):mode==='off'?'uit':
    `${partsText[mode]}${mode==='auto'?' · '+rule:''} · ${by?'via '+by:link(uiText('uiBeheer.wachtOpEenMachine'),'machines')}`;
  return `${uiText('uiBeheer.partijen2')} ${reason} (${source}) · ${link(uiText('uiBeheer.selectieWijzigen'),'inrichten',{view:'partijen',focus:'admPartPolicy',band:band.id})}`;
}
async function drawBand(body:HTMLElement,id:number) {
  const params=route().params;
  const back=link(uiText('uiOverleg.alleBands'),'bands',Object.fromEntries(['page','q','sort','category','plan'].map(k=>[k,params.get(k)||''])),'admjump');
  const r=await adm<BandDetail>('GET','/api/admin/bands/'+id);
  if(!body.isConnected)return;
  if(!r.ok){body.innerHTML=`<div>${back}</div><p>${r.status===404?uiText('uiBeheer.dezeBandBestaatNietMeer'):uiText('uiBeheer.bandLadenLukteNiet')}</p>`;return}
  const {band:b,members,max_recording_mb,max_media_mb}=r.j;
  const plan=ov!.plans.find(p=>p.key===b.plan);
  if(!plan){body.textContent=uiText('uiBeheer.hetPlanIsGewijzigdHerlaad');return}
  const select=(k:keyof Features)=>{
    const choice=b.overrides?.[k];
    const value=b.effective[k];
    const unavailable=ceiling(k);
    const inherited=capText(plan[k]);
    return `<label class="field"><span>${features[k]}</span><select name="${k}">
      <option value=""${choice==null?' selected':''}>${uiText('uiBeheer.plan2')} ${inherited}</option>
      ${k==='parts'?partsOptions(choice as Parts):`<option value="on"${choice===true?' selected':''}>${uiText('common.on')}</option><option value="off"${choice===false?' selected':''}>${uiText('firstday.off')}</option>`}
      </select><small class="small">${unavailable || `${uiText('uiLiedjes.nu4')} `+capText(value)}${choice==null?'':' · '+uiText('uiBeheer.eigenKeuze')}</small></label>`;
  };
  body.innerHTML=`<div class="admrow">${back}<span class="small">${uiText('rail.band')} ${id} · ${uiText('beheer.since',{day:day(b.created)})} · ${b.last_active?uiText('beheer.lastActiveOn',{day:day(b.last_active)}):uiText('uiBeheer.nogGeenActiviteit')}</span></div>
    <section class="admcard" id="admBand" data-band="${id}">
      <div class="admrow"><h2 class="grow">${esc(b.name)} ${bandHeading(b)}</h2>
      <button class="sm" data-statebtn>${icon('lock')} ${uiText('uiBeheer.status')}</button><button class="sm" data-badges>${icon('star')} ${uiText('uiBeheer.badges')}</button></div>
      ${b.status.note?`<p>${esc(b.status.note)} · ${day(b.status.since)}</p>`:''}
      <div class="admbandplan"><label class="field"><span>${uiText('uiBeheer.plan')}</span><select data-plan>${ov!.plans.map(p=>`<option value="${esc(p.key)}"${p.key===b.plan?' selected':''}>${esc(p.label)}</option>`).join('')}</select></label>
        <label class="admswitch"><input type="checkbox" data-allow${b.allowed?' checked':''}> ${uiText('beheer.onAllowListLabel')}</label></div>
      <form class="admrow" id="admUntil"><label class="field"><span>${uiText('uiBeheer.planLooptTotEnMet')}</span><input type="date" name="until" value="${untilValue(b.plan_until)}"></label>
        <button class="sm" type="submit">${uiText('uiBeheer.einddatumOpslaan')}</button>${b.plan_until?`<button class="sm" type="button" data-until-clear>${uiText('uiBand.geenEinddatum')}</button>`:''}</form>
      <p class="small" data-plan-next>${b.plan_until?esc(b.plan==='basis'?planText('plans.ends',{date:lastDay(b.plan_until)}):planText('plans.back',{date:lastDay(b.plan_until+ov!.config.plan_grace_days*86400+1),plan:ov!.plans[Math.max(0,ov!.plans.findIndex(p=>p.key===b.plan)-1)]?.label??''})):uiText('uiBeheer.geenEinddatumHetPlanLoopt')}</p>
      <p class="small">${ov!.config.access==='allowlist'?uiText('uiBeheer.alleenBandsOpDeLijst'):uiText('uiBeheer.deServerStaatOpenDe')}
        ${link(uiText('uiBeheer.toegangWijzigen'),'toelaten',{focus:'admAccess'})}</p>
      ${b.invite_review?`<p class="small" data-review>${uiText('uiBeheer.nieuweUitnodigingenVanDezeBand')} ${link(uiText('set.view'),'toelaten',{view:'uitnodigingen'})} <button class="sm" data-unreview>${uiText('uiBeheer.weerVrijgeven')}</button></p>`:''}
      <div class="admusage">${usage(b)}</div>
      <p class="small">${uiText('rail.opnames')} ${size(b.recordings)} · ${uiText('uiBeheer.partijen')} ${size(b.parts_bytes || 0)} · ${uiText('beheer.mediaLower')} ${size(b.media)}</p>
      <p class="small">${uiText('uiBeheer.perOpname')} ${numeric(smaller(max_recording_mb,plan.max_file_mb))} · ${uiText('beheer.perMediaFile')} ${numeric(smaller(max_media_mb,plan.max_file_mb))}</p>
    </section>
    ${r.j.no_lid?noLidCard(members):''}
    <form class="admcard" id="admExceptions"><h3>${uiText('uiBeheer.rechtenEnUitzonderingen')}</h3>
      ${!ov!.ceilings.live && b.effective.live?`<p class="small">${uiText('uiBeheer.liveToegestaanVoorDezeBand')}</p>`:''}
      <p class="small">${uiText('beheer.planCaps',{plan:esc(plan.label),invite:capText(plan.may_invite),public:capText(plan.may_public!==false)})}</p>
      <div class="admfeature">${keys.map(k=>k!=='live'||ov!.ceilings.live?select(k):`<select name="live" hidden><option value=""${b.overrides?.live==null?' selected':''}></option><option value="on"${b.overrides?.live===true?' selected':''}></option><option value="off"${b.overrides?.live===false?' selected':''}></option></select>`).join('')}</div>
      <p class="small" id="admBandParts">${bandParts(r.j)}</p>
      <div class="admrow"><button class="sm pri" disabled>${uiText('uiBeheer.uitzonderingenOpslaan')}</button>
        <button type="button" class="sm" data-inherit>${uiText('uiBeheer.allesVolgensPlan')}</button></div>
      <p role="status" class="small"></p>
    </form>
    <section class="admcard"><div class="admrow"><h3 class="grow">${uiText('uiBeheer.leden')}${members.length})</h3>
      ${link(uiText('beheer.viewAccounts'),'mensen',{band:id})}</div>
      <div class="admmembers">${members.map(m=>`<div>${m.account?link(m.name,'mensen',{account:m.account,band:id}):esc(m.name)} <span class="small">${esc(m.tier)}</span></div>`).join('')}</div>
    </section>
    <section class="admcard" id="admStorage"></section>
    <section><div class="admrow"><h3 class="grow">${uiText('uiBeheer.laatsteWijzigingen')}</h3>${link(uiText('uiBeheer.volledigLogboek'),'logboek',{band:id})}</div><div id="admBandLog"></div></section>`;
  const box=body.querySelector<HTMLElement>('#admBand')!;
  const form=body.querySelector<HTMLFormElement>('#admExceptions')!;
  const apply=form.querySelector('button')!;
  const controls=[...form.querySelectorAll('select')];
  const changed=()=>controls.some(x=>x.value!==[...x.options].find(o=>o.defaultSelected)?.value);
  form.onchange=()=>{apply.disabled=!changed()};
  form.querySelector<HTMLButtonElement>('[data-inherit]')!.onclick=()=>{for(const x of controls)x.value='';apply.disabled=!changed()};
  const put=async(data:object,message=uiText('livepub.saved'))=>{
    const res=await adm('PUT','/api/admin/bands/'+id,{...data,rev:b.rev});
    if (saved(res,message)) {
      if (body.isConnected) await reload();
      return true;
    }
    if (res.status===409) form.querySelector('[role=status]')!.textContent=uiText('uiBeheer.deRechtenVeranderdenIntussenHerlaad');
    return false;
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(apply.disabled)return;
    const overrides=Object.fromEntries(controls.filter(x=>x.value).map(x=>[x.name,x.name==='parts'?x.value:x.value==='on']));
    apply.disabled=true;
    if(!await put({overrides}))apply.disabled=false;
  };
  const draft=()=>{
    if(!changed())return false;
    toast(uiText('beheer.saveExceptionsFirst'));
    form.scrollIntoView({block:'center'});
    return true;
  };
  const picker=box.querySelector<HTMLSelectElement>('[data-plan]')!;
  picker.onchange=async()=>{if(draft()||!await put({plan:picker.value}))picker.value=b.plan};
  const allow=box.querySelector<HTMLInputElement>('[data-allow]')!;
  allow.onchange=async()=>{if(draft()||!await put({allowed:allow.checked}))allow.checked=b.allowed};
  box.querySelector<HTMLButtonElement>('[data-statebtn]')!.onclick=()=>{if(!draft())stateDialog(b,x=>put({status:x},uiText('adminMsg.change')))};
  box.querySelector<HTMLButtonElement>('[data-badges]')!.onclick=()=>{if(!draft())badgeDialog(b,()=>{if(body.isConnected)void reload()})};
  box.querySelector<HTMLButtonElement>('[data-unreview]')?.addEventListener('click',()=>{if(!draft())void put({invite_review:false},uiText('beheer.invitesFree'))});
  const until=box.querySelector<HTMLFormElement>('#admUntil')!;
  until.onsubmit=e=>{e.preventDefault();const v=untilOf((until.elements.namedItem('until') as HTMLInputElement).value);if(!draft())void put({plan_until:v||null},v?uiText('adminMsg.date'):uiText('adminMsg.clear'))};
  until.querySelector<HTMLButtonElement>('[data-until-clear]')?.addEventListener('click',()=>{if(!draft())void put({plan_until:null},uiText('adminMsg.clear'))});
  // Lid aanwijzen (S86): a band whose only lid is gone gets one again.
  const appoint=body.querySelector<HTMLFormElement>('#admAppoint');
  if(appoint)appoint.onsubmit=async e=>{
    e.preventDefault();
    const pick=appoint.querySelector('select')!;
    const m=members.find(x=>x.id===+pick.value);
    if(!m)return;
    if(await modal({title:uiText('adminCalls.appointAsk',{name:m.name,band:b.name}),icon:'users',ok:uiText('adminCalls.appoint'),note:uiText('adminCalls.appointNote',{name:m.name})})!==true||!body.isConnected)return;
    const res=await adm<{reopened:boolean}>('POST','/api/admin/bands/'+id+'/lid',{member:m.id});
    if(res.status===409&&res.j?.has_lid){toast(uiText('adminCalls.hasLid'),5000);await reload();return}
    if(saved(res,uiText(res.j?.reopened?'adminCalls.appointedOpen':'adminCalls.appointed',{name:m.name})))await reload();
  };
  const log=$('admBandLog');
  await Promise.all([drawStorage($('admStorage'),id,true),
    adm<Page<Entry>>('GET','/api/admin/log?page=1&band='+id).then(res=>{
      log.innerHTML=res.ok?logRows(res.j.items.slice(0,5)):uiText('uiBeheer.logboekLadenLukteNiet');
    })]);
}

// A band whose only lid is gone (S86): the people who are still in it and
// signed up may become lid; seats without an account get a claim link.
function noLidCard(members:BandDetail['members']) {
  const can=members.filter(m=>m.account>0&&m.tier!=='wacht');
  return `<section class="admcard admnolid" id="admNoLid"><h3>${icon('users')} ${esc(uiText('adminCalls.noLidTitle'))}</h3>
    <p class="small">${esc(uiText('adminCalls.noLidText'))}</p>
    ${can.length?`<form id="admAppoint"><label class="field grow"><span>${esc(uiText('adminCalls.appointLabel'))}</span>
      <select name="member">${can.map(m=>`<option value="${m.id}">${esc(m.name)} · ${esc(m.tier)}</option>`).join('')}</select></label>
      <button class="sm pri" type="submit">${esc(uiText('adminCalls.appoint'))}</button></form>`
    :`<p class="small" data-no-candidates>${esc(uiText('adminCalls.noCandidates'))}</p>`}</section>`;
}

const stateLabel = (s: BandState) => s.state === 'grace' ? uiText('uiBeheer.planLooptAf') : s.state === 'readonly' ? (s.reason === 'move' ? uiText('moved.fenced') : s.reason === 'plan' ? uiText('uiBeheer.alleenLezenPlanVerlopen') : s.reason === 'rustend' ? uiText('uiBeheer.rustendDoorDeBand') : s.reason === 'opheffen' ? `${s.closes ? uiText('beheer.closesOn', { day: new Date(s.closes).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) }) : uiText('uiBeheer.wordtOpgeheven')} ${uiText('uiBeheer.actiefDraaitHetTerug')}` : uiText('uiBeheer.alleenLezenGepauzeerd')) : '';

/** A band's state: active, grace (the plan runs out; it still works) or
 *  read-only (paused by the admin, or the plan expired). One state, one reason. */
function stateDialog(b: ABand, save: (s: BandState) => void) {
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg'; d.id = 'admStateDlg'; d.setAttribute('aria-labelledby', d.id + 'Title');
  const s = b.status, opt = (v: string, l: string, hint: string) => `<label class="admswitch"><input type="radio" name="state" value="${v}"${s.state === v ? ' checked' : ''}> <span>${l}<br><span class="small">${hint}</span></span></label>`;
  d.innerHTML = `<form method="dialog"><h2 id="${d.id}Title">${icon('lock')}<span>${uiText('uiBeheer.statusVan')} ${esc(b.name)}</span></h2>
    ${s.reason === 'opheffen' ? `<p class="small" id="admStateClose">${uiText('uiBeheer.deLedenHeffenDezeBand')}${s.closes ? ` ${uiText('uiBeheer.gewistOp', {date: new Date(s.closes).toLocaleDateString(locale(), { day: 'numeric', month: 'long' })})}` : ''}${uiText('uiBeheer.eenAndereStatusDraaitDat')}</p>` : ''}
    ${opt('active', uiText('uiBeheer.actief'), uiText('uiBeheer.allesWerkt'))}
    ${opt('grace', uiText('uiBeheer.planLooptAf'), uiText('uiBeheer.allesWerktNogDeLeden'))}
    ${opt('readonly', uiText('uiBeheer.alleenLezen'), uiText('uiBeheer.deHeleBandNietsWijzigen'))}
    <div class="field"><label for="admStateWhy">${uiText('uiScene.reden')}</label><select id="admStateWhy" name="reason"><option value="admin"${s.reason !== 'plan' ? ' selected' : ''}>${uiText('uiBeheer.gepauzeerdDoorDeBeheerder')}</option><option value="plan"${s.reason === 'plan' ? ' selected' : ''}>${uiText('uiBeheer.planVerlopen')}</option></select></div>
    <div class="field"><label for="admStateNote">${uiText('uiBeheer.berichtVoorDeLedenNiet')}</label><input id="admStateNote" name="note" maxlength="300" value="${esc(s.note ?? '')}"></div>
    <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri" value="ok">${uiText('firstday.save')}</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => { void surface.dismiss() };
  f.onsubmit = e => {
    e.preventDefault();
    const state = (f.querySelector<HTMLInputElement>('[name=state]:checked')?.value ?? 'active') as BandState['state'];
    save({ state, reason: (f.elements.namedItem('reason') as HTMLSelectElement).value as BandState['reason'], note: (f.elements.namedItem('note') as HTMLInputElement).value });
    end();
  };
  d.onclose = () => d.remove();
  const surface = show();
}

function badgeDialog(b: ABand, done: () => void) {
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg'; d.id = 'admBadgeDlg'; d.setAttribute('aria-labelledby', d.id + 'Title');
  const has = new Set(b.badges.map(x => x.key));
  const custom = b.badges.filter(x => !ov!.badges.some(y => y.key === x.key));
  d.innerHTML = `<form method="dialog"><h2 id="${d.id}Title">${icon('star')}<span>${uiText('uiBeheer.badgesVan')} ${esc(b.name)}</span></h2>
    <p class="small">${uiText('uiBeheer.teZienInDeBandgids')} <i>${uiText('uiBeheer.contactMetBeheer')}</i>.</p>
    ${ov!.badges.map(x => `<label class="admswitch"><input type="checkbox" name="b" value="${x.key}"${has.has(x.key) ? ' checked' : ''}> ${badgePills([x])}</label>`).join('')}
    <div id="admCustom">${custom.map(x => `<label class="admswitch"><input type="checkbox" name="c" value="${esc(JSON.stringify(x))}" checked> ${badgePills([x])}</label>`).join('')}</div>
    <fieldset><legend class="small">${uiText('uiBeheer.eigenBadge')}</legend><div class="field-pair"><label class="field"><span>${uiText('songs.textTab')}</span><input name="label" maxlength="24" placeholder="${uiAttribute('uiBeheer.bijvHuisband')}" aria-label="${uiAttribute('uiBeheer.tekstVanDeBadge')}"></label>
      <label class="field"><span>${uiText('uiBeheer.pictogram')}</span><select name="icon" aria-label="${uiAttribute('uiBeheer.pictogram')}">${ov!.badge_icons.map(i => `<option value="${i}">${i}</option>`).join('')}</select></label></div></fieldset>
    <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri" value="ok">${uiText('firstday.save')}</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => { void surface.dismiss() };
  f.onsubmit = async e => {
    e.preventDefault();
    const list: Partial<Badge>[] = [...f.querySelectorAll<HTMLInputElement>('[name=b]:checked')].map(x => ({ key: x.value }));
    list.push(...[...f.querySelectorAll<HTMLInputElement>('[name=c]:checked')].map(x => JSON.parse(x.value)));
    const label = (f.elements.namedItem('label') as HTMLInputElement).value.trim();
    if (label) list.push({ label, icon: (f.elements.namedItem('icon') as HTMLSelectElement).value });
    if (saved(await adm('PUT', '/api/admin/bands/' + b.id, { badges: list }), 'Badges opgeslagen.')) { end(); done() }
  };
  d.onclose = () => d.remove();
  const surface = show();
}

// ---------- invitation chain ----------
interface ChainEntry {
  id: number; parent?: number; name: string; band?: string; band_inviter?: string; via: 'musician'|'request'|'band'|'admin';
  created: number; probation?: number; frozen?: boolean; deleted?: boolean; paused?: boolean;
  quota: number; actions: number; depth: number; total: number;
}

async function drawChain(body: HTMLElement) {
  const url = '/api/admin/invite-chain';
  const first = positive(route().params.get('account'));
  let rows: ChainEntry[] = [], shown = 50;
  body.innerHTML = `<h3>${uiText('uiBeheer.uitnodigingsketen')}</h3>
    <p class="small">${uiText('uiBeheer.onderElkeMuzikantStaanDe')}</p>
    <label class="field"><span>${uiText('uiBeheer.zoekOpNaamBandOf')}</span><input type="search" id="admChainQ"></label>
    <div id="admChain">${uiText('firstguide.loading')}</div>`;
  const query = body.querySelector<HTMLInputElement>('#admChainQ')!;
  const tree = body.querySelector<HTMLElement>('#admChain')!;
  const name = (x: ChainEntry) => (x.deleted ? uiText('uiBeheer.verwijderd') : x.name || uiText('menu.account')) + ' #' + x.id;
  const count = (n: number) => n + (n === 1 ? ' maatregel' : ' maatregelen');
  const render = (focus?: number) => {
    const byId = new Map(rows.map((x, i) => [x.id, i]));
    const needle = query.value.toLowerCase().trim();
    const matches = needle ? rows.filter(x => (name(x)+' '+(x.band || '')).toLowerCase().includes(needle)) : rows;
    if (focus) shown = Math.max(shown, 1 + matches.findIndex(x => x.id === focus));
    tree.innerHTML = matches.slice(0, shown).map(x => {
      const parent = x.parent && rows[byId.get(x.parent)!];
      const origin = x.via === 'request' ? uiText('uiBeheer.aanvraagGoedgekeurd') : parent ? uiText('uiBeheer.uitgenodigd') : x.via === 'band' ? (x.band_inviter ? `${uiText('uiBeheer.banduitnodigingVan')} ` + esc(x.band_inviter) : uiText('uiBeheer.viaBand')) : uiText('uiBeheer.viaBeheer');
      return `<details data-chain="${x.id}"${x.total >= 2 ? ' data-flag' : ''} style="margin-left:${needle ? 0 : Math.min(x.depth, 6)*12}px">
        <summary><b>${esc(name(x))}</b> ${x.total ? `<span class="admpill${x.total >= 2 ? ' warn' : ''}">${count(x.total)} in tak</span>` : ''}
          ${x.paused ? `<span class="admpill">${uiText('uiBeheer.uitnodigingenStil')}</span>` : ''}${x.frozen ? `<span class="admpill">${uiText('uiBeheer.bevroren')}</span>` : ''}
          <span class="small">${origin}${parent ? ' '+esc(uiText('beheer.byName',{name:name(parent)})) : ''}${x.band ? ' · '+esc(x.band) : ''} · ${day(x.created)}</span>
          <span class="small">${x.deleted ? uiText('uiBeheer.verwijderd') : x.probation ? `${uiText('uiBeheer.proeftijdTot')} `+day(x.probation) : uiText('uiBeheer.geenProeftijd')} · ${count(x.actions)} ${uiText('uiBeheer.voorDitAccount')}</span></summary>
        ${x.deleted ? `<p class="small">${uiText('uiBeheer.ditAccountIsVerwijderd')}</p>` : `<div class="admrow">
          ${link(uiText('beheer.viewAccount'),'mensen',{account:x.id},'admjump')}
          <button data-switch>${uiText(x.paused ? 'uiBeheer.uitnodigingenHervatten' : 'uiBeheer.uitnodigingenPauzeren')}</button>
          <button class="danger" data-freeze>${uiText('uiBeheer.takBevriezen')}</button></div>
          <form class="admrow"><label>${uiText('uiBeheer.maximaalOpenUitnodigingen')} <input type="number" min="0" max="9007199254740991" required name="quota" value="${x.quota}"></label>
            <button type="submit">${uiText('uiBeheer.limietOpslaan')}</button></form>`}</details>`;
    }).join('') || `<p>${uiText('uiBeheer.geenAccountsGevonden')}</p>`;
    if (shown < matches.length) {
      const more = document.createElement('button');
      more.textContent = uiText('uiBeheer.meerTonen') + (matches.length - shown) + ')';
      more.onclick = () => { shown += 50; render() };
      tree.append(more);
    }
    for (const el of tree.querySelectorAll<HTMLDetailsElement>('[data-chain]')) {
      const index = byId.get(Number(el.dataset.chain))!;
      const x = rows[index];
      if (x.id === focus) { el.open = true; el.scrollIntoView({block:'nearest'}) }
      if (x.deleted) continue;
      const save = async (change: object, message: string) => {
        const r = await adm('PUT', url + '/' + x.id, change);
        if (saved(r, message) || r.status === 409) await load(x.id);
      };
      el.querySelector<HTMLButtonElement>('[data-switch]')!.onclick = () => save({action: x.paused ? 'resume' : 'pause'}, x.paused ? uiText('adminMsg.again') : uiText('adminMsg.pause'));
      const form = el.querySelector('form')!;
      form.onsubmit = e => {
        e.preventDefault();
        const quota = Number(new FormData(form).get('quota'));
        if (quota !== x.quota) void save({action:'quota', previous:x.quota, quota}, uiText('adminMsg.limitSaved'));
      };
      el.querySelector<HTMLButtonElement>('[data-freeze]')!.onclick = async () => {
        const targets = [];
        for (let i = index; i < rows.length && (i === index || rows[i].depth > x.depth); i++) {
          const y = rows[i];
          if (!y.deleted && !y.frozen && (y === x || y.probation)) targets.push(y);
        }
        if (!targets.length) { toast(uiText('uiBeheer.geenAccountsMeerOmTe')); return }
        const note = `${uiText('uiBeheer.ditBlokkeertBerichtenInGedeelde')}<br><br><b>${tn('beheer.toFreeze', targets.length)}</b><br>${targets.map(y => esc(name(y))).join('<br>')}`;
        if (await modal({title:uiText('uiBeheer.takBevriezenVraag', {name: name(x)}), ok:uiText('uiBeheer.takBevriezen2'), note})) {
          await save({action:'freeze', accounts:targets.map(y => y.id)}, 'Tak bevroren.');
        }
      };
    }
  };
  async function load(focus?: number) {
    const r = await adm<ChainEntry[]>('GET', url);
    if (!body.isConnected) return;
    if (!r.ok) { tree.textContent = uiText('firstday.load'); return }
    rows = r.j;
    render(focus);
  }
  query.oninput = () => { shown = 50; render() };
  await load(first);
}

// ---------- admins ----------
async function drawAdmins(body: HTMLElement) {
  const ui=list({title: uiText('copy.accounts'),form:'admAcctQ',placeholder:uiText('uiBeheer.naamGebruikersnaamOfBand'),band:true,account:true,
    categories:{'':uiText('songs.all'),admin:uiText('card.factAdmins'),probation:uiText('beheer.probation'),frozen:uiText('uiBeheer.bevroren'),mediator:uiText('beheer.mediators'),member:uiText('uiBeheer.geenBeheerder'),inactive:uiText('uiBeheer.langNietGebruikt')},sorts:{name:uiText('set.name'),activity:uiText('uiBeheer.laatstActief'),newest:uiText('uiOpnames.nieuwsteEerst')}});
  const r=await adm<Page<Acct>>('GET','/api/admin/accounts?'+ui.query);
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = uiText('firstday.load'); return }
  const idle = ui.fields.category === 'inactive', months = ov!.config.inactive_months;
  // Lang niet gebruikt (U17): nothing goes on its own; the admin decides per account.
  const idleNote = `<div class="admcard" id="admIdle"><p class="small">${uiText('uiBeheer.accountsWaarop')} ${months} ${uiText('uiBeheer.maandenNiemandIsIngelogdOf')}${link('Publiek → Beleid','publiek',{view:'beleid'})}).</p>
      <form class="admrow" id="admIdleForm"><label class="field"><span>${uiText('uiBeheer.naHoeveelMaanden')}</span><input type="number" name="months" min="3" max="120" required value="${months}"></label><button class="sm">${uiText('firstday.save')}</button></form></div>`;
  body.innerHTML = `${ui.controls(r.j)}${idle ? idleNote : `<p class="small">${uiText('uiBeheer.beheerdersKunnenElkaarToevoegenEn')}</p>`}
    <div class="admgrid" id="admAccts">${r.j.items.map(a => `<div class="admcard" data-acct="${a.id}"><h3>${esc(a.name)}${a.admin ? ` <span class="admpill warn">${uiText('landing.rAdmH')}</span>` : ''}${a.mediator ? ` <span class="admpill" data-mediator-pill>${uiText('uiBeheer.bemiddelaar')}</span>` : ''}${a.id === ov!.me ? ` <span class="admpill">${uiText('uiBeheer.jij')}</span>` : ''}${a.deleted ? ' <span class="admpill" data-deleted>verwijderd</span>' : ''}</h3>
      <p class="small">${esc(a.bands.join(', ') || uiText('uiBeheer.geenBand'))}${a.names.length > 1 ? ` ${uiText('uiBeheer.ookBekendAls')} ` + esc(a.names.slice(1).join(', ')) : ''}${a.username ? ' · gebruikersnaam ' + esc(a.username) : ''} · account ${a.id}</p>
      <p class="small">${tn('beheer.passkeys', a.passkeys||0)} · ${a.has_password?uiText('uiBeheer.wachtwoordIngesteld'):uiText('uiBeheer.geenWachtwoord')}${a.email?` · ${uiText('beheer.email')} <span data-email>${esc(a.email)}</span>`:''}${a.last_active?` · <span data-last-active>${uiText(idle?'beheer.lastUsedOn':'beheer.activeOn',{day:day(a.last_active)})}</span>`:''} · ${link(uiText('uiOverleg.logboek'),'logboek',{account:a.id})} · ${link(uiText('beheer.chain'),'mensen',{view:'keten',account:a.id})}</p>
      ${idle && a.last_lid?.length ? `<p class="small" data-last-lid>${uiText('uiBeheer.laatsteLidVan')} ${esc(a.last_lid.join(', '))}${uiText('uiBeheer.verwijderenZetDieBandOp')}</p>` : ''}
      ${trustLine(a)}
      <label class="check small admmed" data-tip="${uiAttribute('uiBeheer.bemiddelaarZietAanvragenVanOrganisatoren')}"><input type="checkbox" data-mediator="${a.id}"${a.mediator ? ' checked' : ''}> ${uiText('uiBeheer.bemiddelaar')}</label>
      <div class="admrow">${a.admin ? `<button class="sm" data-revoke="${a.id}">${uiText('firstchannel.withdraw')}</button>` : `<button class="sm pri" data-grant="${a.id}">${uiText('uiBeheer.beheerderMaken')}</button>`}${a.trust?.probation_until ? `<button class="sm" data-lift="${a.id}">${uiText('uiBeheer.proeftijdOpheffen')}</button>` : ''}${a.trust?.frozen_until ? `<button class="sm" data-unfreeze="${a.id}">${uiText('uiBeheer.bevriezingOpheffen')}</button>` : ''}${a.trust?.invites_paused ? `<button class="sm" data-resume="${a.id}">${uiText('uiBeheer.uitnodigingenHervatten')}</button>` : ''}${idle && a.id !== ov!.me && !a.deleted ? `<button class="sm danger" data-idle="${a.id}">${uiText('firstmovie.delete')}</button>` : ''}${a.id !== ov!.me && !a.deleted ? `<button class="sm" data-recover="${a.id}" data-tip="${uiAttribute('uiBeheer.laatsteRedmiddelAlsIemandEr')}">${uiText('uiBeheer.terugzetcode')}</button><button class="sm danger" data-kin="${a.id}" data-tip="${uiAttribute('uiBeheer.alsIemandIsOverledenEn')}">${uiText('uiBeheer.verwijderenVoorNabestaanden')}</button>` : ''}</div></div>`).join('')}</div>${ui.paging(r.j)}`;
  void drawRecoveries(body);
  ui.bind(body);
  // The Bemiddelaar role: a plain switch, separate from admin (mediation.go).
  body.querySelectorAll<HTMLInputElement>('[data-mediator]').forEach(c => c.onchange = async () => {
    const on = c.checked;
    c.disabled = true;
    if (saved(await adm('PUT', `/api/admin/accounts/${c.dataset.mediator}/mediator`, { on }), on ? uiText('uiBeheer.bemiddelaarGemaakt') : uiText('uiBeheer.geenBemiddelaarMeer'))) drawAdmins(body);
    else { c.checked = !on; c.disabled = false }
  });
  const idleForm = body.querySelector<HTMLFormElement>('#admIdleForm');
  if (idleForm) idleForm.onsubmit = async e => {
    e.preventDefault();
    const n = +(idleForm.elements.namedItem('months') as HTMLInputElement).value;
    if (saved(await adm('PUT', '/api/admin/numbers', { inactive_months: n }), uiText('livepub.saved'))) { ov!.config.inactive_months = n; drawAdmins(body) }
  };
  body.onclick = async e => {
    const gone = (e.target as HTMLElement).closest<HTMLElement>('[data-idle]');
    if (gone) {
      const a = r.j.items.find(x => x.id === +gone.dataset.idle!);
      if (!a) return;
      const v = await modal({ title: `${a.name} ${uiText('uiOpnames.verwijderen')}`, icon: 'warn', ok: uiText('uiBeheer.accountVerwijderen'), field: { label: uiText('copy.confirmPrompt', { word: uiText('copy.confirmWord') }) },
        note: `${esc(a.name)} ${uiText('uiBeheer.kanDaarnaNietMeerInloggen')}${a.last_lid?.length ? ' ' + esc(a.last_lid.join(', ')) + ` ${uiText('uiBeheer.heeftDanGeenLidMeer')}` : ''} ${uiText('uiBeheer.ditKanNietTerug')}` });
      if (typeof v !== 'string') return;
      if (saved(await adm('POST', `/api/admin/accounts/${a.id}/delete-inactive`, { confirm: v.trim().toLowerCase() === uiText('copy.confirmWord') ? 'verwijderen' : '' }), uiText('uiBeheer.accountVerwijderdHetStaatIn'))) drawAdmins(body);
      return;
    }
    const rc = (e.target as HTMLElement).closest<HTMLElement>('[data-recover]');
    if (rc) { const a = r.j.items.find(x => x.id === +rc.dataset.recover!); if (a) recoverDialog(a, () => drawRecoveries(body)); return }
    const rs = (e.target as HTMLElement).closest<HTMLElement>('[data-rcvstop]');
    if (rs) {
      arm(rs, uiText('uiBeheer.echtStoppen'), async () => { if (saved(await adm('POST', `/api/admin/recoveries/${rs.dataset.rcvstop}/stop`), uiText('uiBeheer.gestoptHetStaatInHet'))) drawRecoveries(body) });
      return;
    }
    const kin = (e.target as HTMLElement).closest<HTMLElement>('[data-kin]');
    if (kin) { const a = r.j.items.find(x => x.id === +kin.dataset.kin!); if (a) kinDialog(a, () => drawAdmins(body)); return }
    const tr = (e.target as HTMLElement).closest<HTMLElement>('[data-lift],[data-unfreeze],[data-resume]');
    if (tr) {
      const id = +(tr.dataset.lift ?? tr.dataset.unfreeze ?? tr.dataset.resume!);
      const body_ = tr.dataset.lift ? { lift_probation: true } : tr.dataset.resume ? { resume_invites: true } : { unfreeze: true };
      if (saved(await adm('PUT', `/api/admin/accounts/${id}/trust`, body_), tr.dataset.lift ? 'Proeftijd opgeheven.' : tr.dataset.resume ? uiText('adminMsg.again') : 'Bevriezing opgeheven.')) drawAdmins(body);
      return;
    }
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-grant],[data-revoke]');
    if (!t) return;
    const id = +(t.dataset.grant ?? t.dataset.revoke!), on = !!t.dataset.grant;
    arm(t, on ? uiText('uiBeheer.echtBeheerderMaken') : uiText('uiBeheer.echtIntrekken'), async () => {
      if (saved(await adm('PUT', `/api/admin/accounts/${id}/admin`, { on }), on ? uiText('adminMsg.grant') : uiText('request.withdrawn'))) {
        if (!on && id === ov!.me) { location.reload(); return }
        drawAdmins(body);
      }
    });
  };
}

// ---------- getting an account back: the admin's return code (DESIGN §6.3) ----------

interface Rcv { id: number; state: string; account: number; account_name: string; made_by: string; note: string; created: number; code_until?: number; redeemed?: number; due?: number; ended?: number; ended_by?: string; ended_how?: string; can_stop?: boolean; code?: string }
const RCV_STATE: Record<string, string> = uiTable(() => ({ code: uiText('uiBeheer.codeNogNietGebruikt'), waiting: 'gebruikt: 72 uur wachten', done: 'teruggezet', cancelled: 'gestopt', expired: 'verlopen' }));
const rcvWhen = (s?: number) => s ? new Date(s * 1000).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

/** Beheer → Accounts: open return codes first, then the last that ended. */
async function drawRecoveries(body: HTMLElement) {
  let box = body.querySelector<HTMLElement>('#admRecoveries');
  if (!box) { box = document.createElement('div'); box.id = 'admRecoveries'; body.querySelector('#admAccts')?.before(box) }
  const r = await adm<Rcv[]>('GET', '/api/admin/recoveries');
  if (!r.ok || !box.isConnected) return;
  box.hidden = !r.j.length;
  box.innerHTML = r.j.length ? `<div class="admcard"><h3>${uiText('uiBeheer.terugzetcodes')}</h3><p class="small">${uiText('uiBeheer.voorWieErOpGeen')}</p>
    ${r.j.map(x => `<div class="admrow" data-rcv="${x.id}" data-state="${x.state}"><span class="small"><b>${esc(x.account_name)}</b> · ${esc(RCV_STATE[x.state] ?? x.state)}${x.state === 'waiting' && x.due ? ' ' + uiText('beheer.until', { day: rcvWhen(x.due) }) : x.state === 'code' && x.code_until ? ' ' + uiText('beheer.validUntil', { day: rcvWhen(x.code_until) }) : x.ended ? ' ' + (x.ended_by ? esc(uiText('beheer.endedOnBy', { day: rcvWhen(x.ended), name: x.ended_by })) : uiText('beheer.onDay', { day: rcvWhen(x.ended) })) : ''} · ${esc(uiText('beheer.madeByOn', { name: x.made_by, day: rcvWhen(x.created) }))} · ${esc(x.note)}</span>
      ${x.can_stop ? `<button class="sm" data-rcvstop="${x.id}">${uiText('learn.stop')}</button>` : ''}</div>`).join('')}</div>` : '';
}

/** Terugzetcode…: the note for the audit log, then the code, shown once. */
function recoverDialog(a: Acct, done: () => void) {
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg'; d.id = 'admRecoverDlg'; d.setAttribute('aria-labelledby', 'admRecoverH');
  d.innerHTML = `<form method="dialog"><h2 id="admRecoverH">${icon('key')}<span>${uiText('uiBeheer.terugzetcodeVoor')} ${esc(a.name)}</span></h2>
    <p class="small">${uiText('uiBeheer.alleenAls')} ${esc(a.name)} ${uiText('uiBeheer.erOpGeenEnkeleManier')} ${esc(a.name)} ${uiText('uiBeheer.typtDeCode24Uur')}</p>
    <label class="dlgf"><span>${uiText('uiBeheer.hoeHebJeGecontroleerdDat')} ${esc(a.name)} ${uiText('uiBeheer.isKomtInHetLogboek')}</span><textarea id="admRecoverNote" rows="3" maxlength="300" required></textarea></label>
    <div id="admRecoverOut" role="status"></div>
    <div class="dlga"><button type="button" value="">${uiText('firstcard.close')}</button><button class="pri" id="admRecoverGo" disabled>${uiText('uiBeheer.codeMaken')}</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!, note = d.querySelector<HTMLTextAreaElement>('#admRecoverNote')!, go = d.querySelector<HTMLButtonElement>('#admRecoverGo')!;
  note.oninput = () => { go.disabled = !note.value.trim() };
  const end = () => { if (d.open) d.close(); d.remove(); done() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => { void surface.dismiss() };
  d.onclose = end;
  f.onsubmit = async e => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    const r = await adm<Rcv>('POST', `/api/admin/accounts/${a.id}/recover`, { note: note.value.trim() });
    if (!r.ok) { toast(r.status === 409 ? uiText('uiBeheer.voorDitAccountLooptAl') : uiText('uiBeheer.codeMakenLukteNiet'), 6000, 'shake'); go.disabled = false; return }
    note.disabled = true; go.hidden = true; surface.clean();
    d.querySelector('#admRecoverOut')!.innerHTML = `<p class="small">${uiText('uiBeheer.geefDezeCodeZelfAan')} ${esc(a.name)} ${uiText('uiBeheer.nietViaEenKanaalWaar')} ${rcvWhen(r.j.code_until)}.</p>
      <strong class="plate" id="admRecoverCode">${esc(r.j.code ?? '')}</strong> <button type="button" class="sm" id="admRecoverCopy">${uiText('gigsub.copy')}</button>`;
    d.querySelector<HTMLButtonElement>('#admRecoverCopy')!.onclick = async () => toast(await copy(r.j.code ?? '') ? uiText('copy.codeDone') : uiText('copy.codeAbove'));
  };
  const surface = show();
  note.focus();
}

/** Delete an account at the request of next of kin (DESIGN §10.2d): the
 *  typed word and a note for the audit log; everything stays with the bands. */
function kinDialog(a: Acct, done: () => void) {
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg'; d.id = 'admKinDlg'; d.setAttribute('aria-labelledby', 'admKinH');
  d.innerHTML = `<form method="dialog"><h2 id="admKinH">${icon('heart')}<span>${esc(a.name)} ${uiText('uiBeheer.verwijderenVoorNabestaanden2')}</span></h2>
    <p class="small">${uiText('uiBeheer.doeDitAlleenOpVerzoek')} ${esc(a.name)} ${uiText('uiBeheer.kanDaarnaNietMeerInloggen2')}</p>
    <label class="dlgf"><span>${uiText('uiBeheer.wieVroegHetEnHoe')}</span><textarea id="admKinNote" rows="3" maxlength="300" required></textarea></label>
    <label class="dlgf"><span>${uiText('copy.confirmPrompt', {word: `<b>${uiText('copy.confirmWord')}</b>`})}</span><input id="admKinWord" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="20"></label>
    <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri danger" id="admKinGo" disabled>${uiText('uiBeheer.accountVerwijderen')}</button></div></form>`;
  document.body.append(d);
  const f = d.querySelector('form')!, note = d.querySelector<HTMLTextAreaElement>('#admKinNote')!, word = d.querySelector<HTMLInputElement>('#admKinWord')!, go = d.querySelector<HTMLButtonElement>('#admKinGo')!;
  const ready = () => { go.disabled = !note.value.trim() || word.value.trim().toLowerCase() !== uiText('copy.confirmWord') };
  note.oninput = ready; word.oninput = ready;
  const end = () => { if (d.open) d.close(); d.remove() };
  f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => { void surface.dismiss() };
  d.onclose = () => d.remove();
  f.onsubmit = async e => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    if (saved(await adm('POST', `/api/admin/accounts/${a.id}/delete`, { confirm: word.value.trim().toLowerCase() === uiText('copy.confirmWord') ? 'verwijderen' : '', note: note.value.trim() }), uiText('uiBeheer.accountVerwijderdHetStaatIn'))) { end(); done() }
    else go.disabled = false;
  };
  const surface = show();
  note.focus();
}

function trustLine(a: Acct) {
  const t = a.trust;
  if (!t) return '';
  const bits = [
    t.invited_by?.length ? `${uiText('uiBeheer.uitgenodigdDoor')} ` + esc(t.invited_by.join(', ')) : '',
    t.musician_invited_by ? `${uiText('uiBeheer.alsMuzikantBinnenVia')} ` + esc(t.musician_invited_by) : '',
    t.invites_paused ? `<span class="admpill warn" data-invpaused>${uiText('beheer.invitesPausedPill')}</span>` : '',
    t.probation_until ? `<span class="admpill" data-probation>${uiText('beheer.probationUntil',{day:day(t.probation_until)})}</span>` : '',
    t.frozen_until ? `<span class="admpill warn" data-frozen>${t.frozen_until < 253402300000 ? uiText('beheer.frozenUntil', { day: day(t.frozen_until) }) : uiText('beheer.frozen')}</span>` : '',
    t.actions ? `${t.actions} maatregel${t.actions === 1 ? '' : 'en'}` : '',
  ].filter(Boolean);
  return bits.length ? `<p class="small" data-trust>${bits.join(' · ')}</p>` : '';
}

// ---------- reports (Melden), held invites, the moderation log ----------
const CAT: Record<string, string> = uiTable(() => ({ spam: uiText('modr.catSpam'), oplichting: 'Oplichting', intimidatie: 'Intimidatie', onwettig: uiText('uiShell.onwettigDSA'), anders: uiText('uiAgenda.anders'), jonger16: uiText('modr.catJonger16'), auteursrecht: 'Auteursrecht' }));
const MOD: Record<string, string> = uiTable(() => ({ hide: 'verborgen', freeze: 'bevroren', readonly: uiText('uiBeheer.bandAlleenLezen'), dismiss: 'afgewezen', unfreeze: 'bevriezing opgeheven', lift_probation: 'proeftijd opgeheven',
  invite_review: 'uitnodigingen ter controle', invite_review_off: 'uitnodigingen weer vrij', invite_approve: 'uitnodiging goedgekeurd', invite_reject: 'uitnodiging geweigerd', remove: 'account verwijderd',
  invites_paused: 'uitnodigingen stilgezet', invites_resumed: 'uitnodigingen hervat', invite_quota: uiText('uiBeheer.uitnodigingslimietGewijzigd') }));

async function drawReports(body: HTMLElement) {
  const r = await adm<Report[]>('GET','/api/admin/reports');
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = uiText('firstday.load'); return }
  const ui=list({title:uiText('beheerRoute.reports'),placeholder:uiText('uiBeheer.naamBandOfCategorie'),category:'open',categories:{open:uiText('uiBeheer.open'),actioned:'Maatregel',dismissed:uiText('myCrew.declined'),all:uiText('songs.all')}});
  const rows=ui.local(r.j,x=>({at:x.at,category:x.state,terms:[x.id,x.target_label,x.target_band,x.reporter,x.category,CAT[x.category],x.note]}));
  // A notice for one report opens that report (S86): first, marked.
  const item = positive(route().params.get('item'));
  const focus = item ? r.j.find(x => x.id === item) : undefined;
  const items = focus ? [focus, ...rows.items.filter(x => x !== focus)] : rows.items;
  const card = (x: Report) => `<div class="admcard${x.state === 'open' ? ' on' : ''}${x === focus ? ' admfocus' : ''}" data-report-card="${x.id}" id="admReport-${x.id}"><h3>${esc(x.target_label || x.kind)} <span class="admpill">${esc(CAT[x.category] ?? x.category)}</span>
      ${x.plein ? `<span class="admpill" data-report-plein="${x.plein}">${esc(uiText(x.moderators ? 'modr.withMods' : 'modr.inPlein', {plein: x.plein_title ?? ''}))}</span>` : ''}
      ${x.probation ? `<span class="admpill">${uiText('uiBeheer.nieuwAccount')}</span>` : ''}${x.hidden ? '<span class="admpill">verborgen</span>' : ''}${x.frozen_until ? '<span class="admpill">bevroren</span>' : ''}${x.state !== 'open' ? ` <span class="admpill">${x.state === 'dismissed' ? 'afgewezen' : 'afgehandeld'}</span>` : ''}</h3>
    <p class="small">${uiText('uiBeheer.gemeldDoor')} ${esc(x.reporter)} · ${day(x.at)} · ${esc(({ message: uiText('beheer.kindMessage'), member: uiText('beheer.kindMember'), band: uiText('beheer.kindBand'), release: planText('publish.releaseItem'), secret_link: uiText('beheer.kindSecretLink'), rec: uiText('beheer.kindRec'), release_comment: planText('publish.comment'), live_chat: uiText('beheer.kindLiveChat') } as Record<string, string>)[x.kind] ?? x.kind)}${x.target_band ? ' · ' + esc(uiText('beheer.bandNamed', { name: x.target_band })) : ''}</p>
    ${x.note ? `<p>“${esc(x.note)}”</p>` : ''}
    ${x.notice ? `<p class="small" data-notice="${esc(x.notice.code)}">${uiText('uiBeheer.meldingZonderAccountKenmerk')} <b>${esc(x.notice.code)}</b>${x.notice.role ? ` · ${x.notice.role === 'rechthebbende' ? uiText('beheer.rightsHolder') : uiText('beheer.onBehalfOfRightsHolder')}` : ''}${x.notice.name || x.notice.contact ? ` · ${esc(x.notice.name ?? '')} (${esc(x.notice.contact ?? '')})` : ' · ' + uiText('beheer.contactExpired')}${uiText('uiBeheer.jeToelichtingEnDeBeslissing')}${esc(x.notice.code)}${x.notice.contact?.includes('@') ? ` ${uiText('uiBeheer.enGaanPerMailAls')}` : ''}.</p>` : ''}
    <ol class="admsnap">${x.snapshot.map(s => `<li${s.reported ? ' class="rep"' : ''}><b>${esc(s.who ?? '')}</b> ${esc(s.text)}</li>`).join('')}</ol>
    ${x.decided_by ? `<p class="small">${esc(x.decided_by)}, ${day(x.decided_at)}</p>` : ''}
    <label class="field admreason"><span>${uiText('uiBeheer.toelichtingVoorDePersoonNiet')}</span><input data-why maxlength="500" aria-label="${uiAttribute('uiScene.toelichting')}"></label>
    <div class="admrow">
      ${!x.hidden && x.kind !== 'band' ? `<button class="sm pri" data-act="hide">${uiText('uiAgenda.verbergen')}</button>` : ''}
      ${x.kind !== 'band' && !x.frozen_until ? `<button class="sm" data-act="freeze">${uiText('uiBeheer.bevriezen')}</button>` : ''}
      ${x.target_band && x.band_state !== 'readonly' ? `<button class="sm" data-act="readonly">${uiText('uiBeheer.bandAlleenLezen2')}</button>` : ''}
      ${x.category === 'jonger16' && x.kind !== 'band' && x.state === 'open' ? `<button class="sm" data-act="remove">${uiText('uiBeheer.accountVerwijderen2')}</button>` : ''}
      ${x.state === 'open' ? `<button class="sm" data-act="dismiss">${uiText('uiBeheer.afwijzen')}</button>` : ''}</div></div>`;
  body.innerHTML=`${ui.controls(rows)}<p class="small">${uiText('uiBeheer.jeZietAlleenHetMeegestuurde')}</p>
    <div class="admgrid" id="admReports">${items.map(card).join('')}</div>${ui.paging(rows)}`;
  ui.bind(body);
  if (focus) requestAnimationFrame(() => document.getElementById('admReport-' + focus.id)?.scrollIntoView({block:'start'}));
  body.onclick=async e=>{
    const t=e.target as HTMLElement;
    const b = t.closest<HTMLElement>('[data-act]'), c = t.closest<HTMLElement>('[data-report-card]');
    if (!b || !c) return;
    const action = b.dataset.act!, reason = c.querySelector<HTMLInputElement>('[data-why]')!.value;
    let days = 0;
    if (action === 'freeze') {
      const v = await modal({ title: uiText('copy.freeze'), icon: 'lock', ok: uiText('copy.freeze'), field: { label: uiText('uiBeheer.aantalDagen0TotJe'), value: '7', type: 'number' }, note: uiText('uiBeheer.dePersoonKanDanNiets') });
      if (v === null) return;
      days = Math.max(0, Math.floor(+v || 0));
    }
    if (action === 'remove') { // reported as younger than 16 (U12): the same removal as Account verwijderen
      const ok = await modal({ title: uiText('uiBeheer.accountVerwijderen3'), icon: 'warn', ok: uiText('firstday.delete'),
        note: uiText('uiBeheer.verwijderenHaaltDeInloggegevensApparaten') });
      if (ok !== true) return;
    }
    const msg: Record<string, string> = { hide: uiText('uiBeheer.verborgenDePersoonKrijgtUitleg'), freeze: uiText('uiBeheer.bevrorenDePersoonKrijgtUitleg'), readonly: uiText('uiBeheer.deBandStaatOpAlleen'), dismiss: uiText('adminMsg.decline'), remove: uiText('uiBeheer.hetAccountIsVerwijderd') };
    if (saved(await adm('POST', `/api/admin/reports/${c.dataset.reportCard}`, { action, days, reason }), msg[action])) reload();
  };
}

async function drawHeld(body:HTMLElement) {
  const h=await adm<Held[]>('GET','/api/admin/invites');
  if(!body.isConnected)return;
  if(!h.ok){body.textContent=uiText('uiBeheer.uitnodigingenLadenLukteNiet');return}
  const ui=list({scope:'uitnodigingen',form:'admCheckFind',title: uiText('copy.invites'),placeholder: uiText('copy.creator'),categories:{'':uiText('songs.all'),lid:'Leden',invaller:uiText('firstguide.sub'),aanhang:uiText('gigsub.fan')}});
  const rows=ui.local(h.j,x=>({at:x.created,category:x.tier,terms:[x.band,x.by,x.tier]}));
  body.innerHTML=`${ui.controls(rows)}
    <section id="admHeld">
      <p class="small">${uiText('uiBeheer.vanBandsWaarvanTweeMensen')}</p>
      ${rows.items.map(x => `<div class="admrow" data-held="${esc(x.ref)}"><span class="grow"><b>${link(x.band,'bands',{band:x.band_id})}</b> · ${esc(x.by || '?')} · ${esc(x.tier)} · ${day(x.created)}</span><button class="sm pri" data-held-ok="${esc(x.ref)}">${uiText('uiBeheer.goedkeuren')}</button><button class="sm" data-held-no="${esc(x.ref)}">${uiText('uiBeheer.weigeren')}</button></div>`).join('')}</section>
    ${ui.paging(rows)}`;
  ui.bind(body);
  body.onclick = async e => {
    const t = e.target as HTMLElement;
    const hb = t.closest<HTMLElement>('[data-held-ok],[data-held-no]');
    if (hb) {
      const ok = !!hb.dataset.heldOk;
      if (saved(await adm('POST', `/api/admin/invites/${encodeURIComponent(hb.dataset.heldOk ?? hb.dataset.heldNo!)}`, { approve: ok }), ok ? uiText('uiBeheer.uitnodigingWerktNu') : uiText('uiBeheer.uitnodigingVerwijderd'))) await admissionDecision(body,drawHeld);
      return;
    }
  };
}

// ---------- Probleem melden ----------
function issueText(p: Problem) {
  return `### Wat ging er mis\n\n${p.note}\n\n### Omgeving\n\n- Versie: ${p.version}\n- Browser: ${p.browser}${p.screen ? `\n- Scherm: ${p.screen}` : ''}\n- Pagina: \`${p.route}\`\n${p.errors ? `\n### Foutmeldingen\n\n\`\`\`\n${p.errors}\n\`\`\`\n` : ''}\n_Gemeld via Probleem melden; geen namen of songteksten._\n`;
}

async function drawProblems(body: HTMLElement, item = 0) {
  const r = await adm<Problem[]>('GET', '/api/admin/problems');
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = uiText('firstday.load'); return }
  const ui=list({title: uiText('copy.problems'),placeholder:uiText('uiBeheer.naamPaginaOfVersie'),category:'open',categories:{open:uiText('uiBeheer.open'),done:'Afgehandeld',all:uiText('songs.all')}});
  const rows=ui.local(r.j,p=>({at:p.created,category:p.done?'done':'open',terms:[p.name,p.route,p.version,p.note,p.browser]}));
  // A notice or Vandaag's line for one report opens that report (S86): first, marked.
  const focus = item ? r.j.find(x => x.id === item) : undefined;
  const items = focus ? [focus, ...rows.items.filter(x => x !== focus)] : rows.items;
  const who = (p: Problem) => p.name || 'Iemand';
  // A short answer to the reporter's bell (S86); without an account it would reach no one.
  const reply = (p: Problem) => p.reporter
    ? `<form class="admreply" data-reply="${p.id}"><label class="field"><span>${esc(uiText('adminCalls.replyLabel', {name: who(p)}))}</span>
        <textarea name="reply" rows="2" maxlength="500" required></textarea></label>
        <p class="small">${esc(uiText('adminCalls.replyHint', {name: who(p)}))}</p>
        <div class="admrow">${p.done ? '' : `<label class="small"><input type="checkbox" name="done" checked> ${esc(uiText('adminCalls.replyDone'))}</label>`}
        <button class="sm pri" type="submit">${icon('reply')} ${esc(uiText('adminCalls.replySend'))}</button></div></form>`
    : `<p class="small" data-no-reporter>${esc(uiText('adminCalls.replyNoOne'))}</p>`;
  const card = (p: Problem) => `<div class="admcard${p.done ? '' : ' on'}${p === focus ? ' admfocus' : ''}" data-prob="${p.id}" id="admProb-${p.id}"><h3>${esc(who(p))} <span class="small">${day(p.created)}</span>${p.done ? ` <span class="admpill">afgehandeld</span>` : ''}</h3>
    <p>${esc(p.note)}</p>
    <p class="small">${uiText('places.page')} <code>${esc(p.route || '–')}</code> · versie ${esc(p.version)} · ${esc(p.browser)}${p.screen ? ' · ' + esc(p.screen) : ''}</p>
    ${p.errors ? `<pre class="small admerr">${esc(p.errors)}</pre>` : ''}
    ${requestIds(p.errors || '').map(id => `<button type="button" class="sm" data-log-request="${id}">${icon('search')} ${esc(uiText('serverLog.findIn', { id }))}</button>`).join(' ')}
    ${p.done ? `<p class="small">${uiText('uiBeheer.afgehandeldDoor')} ${esc(p.done_by ?? '')}, ${day(p.done)}</p>` : ''}
    ${p.reply ? `<p class="small" data-replied>${esc(uiText('adminCalls.repliedBy', {name: p.reply_by ?? '', date: day(p.reply_at)}))}</p><blockquote class="admquote">${esc(p.reply)}</blockquote>` : ''}
    ${reply(p)}
    <div class="admrow">${p.done ? `<button class="sm" data-reopen="${p.id}">${uiText('uiBeheer.weerOpen')}</button>` : `<button class="sm" data-done="${p.id}">${icon('check')} ${uiText('uiBeheer.afgehandeld')}</button>`}
      <button class="sm" data-issue="${p.id}">${icon('copy')} ${uiText('uiBeheer.kopierenAlsGitHubIssue')}</button></div></div>`;
  body.innerHTML=`${ui.controls(rows)}<p class="small">${uiText('uiBeheer.technischeProblemenVanLedenControleer')}</p>
    <div class="admgrid" id="admProbs">${items.map(card).join('')}</div>${ui.paging(rows)}
    <div data-server-log></div>`;
  ui.bind(body);
  // Logboek van de server: the server's own lines, findable by a report's request id.
  const logged = drawServerLog(body.querySelector<HTMLElement>('[data-server-log]')!, adm);
  if (focus) requestAnimationFrame(() => document.getElementById('admProb-' + focus.id)?.scrollIntoView({block:'start'}));
  body.onsubmit = async e => {
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('form[data-reply]');
    if (!f) return;
    e.preventDefault();
    const text = (f.elements.namedItem('reply') as HTMLTextAreaElement).value.trim();
    if (!text) return;
    const done = !!(f.elements.namedItem('done') as HTMLInputElement | null)?.checked;
    f.querySelector('button')!.disabled = true;
    if (saved(await adm('PUT', '/api/admin/problems/' + f.dataset.reply, { reply: text, ...(done ? { done: true } : {}) }), uiText('adminCalls.replySent'))) reload();
    else f.querySelector('button')!.disabled = false;
  };
  body.onclick = async e => {
    const find = (e.target as HTMLElement).closest<HTMLElement>('[data-log-request]');
    if (find) { (await logged)?.find(find.dataset.logRequest!); return }
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-done],[data-reopen],[data-issue]');
    if (!t) return;
    if (t.dataset.issue) { const p = r.j.find(x => x.id === +t.dataset.issue!)!; toast(await copy(issueText(p)) ? uiText('uiBeheer.gekopieerdAlsGitHubIssue') : uiText('uiBeheer.kopierenLukteNiet'), 4000, 'nod'); return }
    const id = t.dataset.done ?? t.dataset.reopen;
    if (saved(await adm('PUT', '/api/admin/problems/' + id, { done: !!t.dataset.done }), t.dataset.done ? 'Afgehandeld.' : 'Weer open.')) reload();
  };
}

// ---------- policy pages ----------
async function drawPolicies(body: HTMLElement, savedForm?: HTMLFormElement) {
  const r = await adm<Policy[]>('GET', '/api/admin/policies');
  if (!r.ok) { body.textContent = uiText('firstday.load'); return }
  if (savedForm && !body.contains(savedForm)) return;
  const target = savedForm ? document.createElement('div') : body;
  target.innerHTML = `<section><h3>${icon('file')} ${uiText('uiBeheer.beleid')}</h3>
    <p class="small">${uiText('uiBeheer.dezePaginaSZijnVoor')} <code>[[ ]]</code> ${uiText('uiBeheer.inWieJeBentWaar')} <code>## kop</code>, <code>- punt</code>, <code>1. punt</code>, <code>**vet**</code>${uiText('uiBeheer.eenLegeRegelTussenAlinea')}</p></section>
    ${r.j.map(p => `<form class="admcard" data-policy="${p.key}"><h3>${esc(p.title)} <a class="small" href="/${p.key}" target="_blank" rel="noopener">/${p.key}</a>
        <span class="admpill${p.updated ? '' : ' warn'}">${p.updated ? `${uiText('uiBeheer.laatstGewijzigd')} ` + day(p.updated) : uiText('uiBeheer.nogHetSjabloon')}</span></h3>
      ${privacyChecks(p)}
      <textarea name="text" rows="14" maxlength="30000" aria-label="${uiAttribute('uiBeheer.tekstVan')} ${esc(p.title)}">${esc(p.text || p.template)}</textarea>
      <div class="admrow"><button class="pri sm">${uiText('firstday.save')}</button>${p.updated ? `<button type="button" class="sm" data-reset>${uiText('uiBeheer.terugNaarHetSjabloon')}</button>` : ''}</div></form>`).join('')}`;
  target.querySelectorAll<HTMLFormElement>('[data-policy]').forEach(f => {
    const key = f.dataset.policy!;
    f.onsubmit = async e => { e.preventDefault(); if (saved(await adm('PUT', '/api/admin/policies/' + key, { text: (f.elements.namedItem('text') as HTMLTextAreaElement).value }))) drawPolicies(body, f) };
    f.querySelector<HTMLButtonElement>('[data-reset]')?.addEventListener('click', e => arm(e.currentTarget as HTMLElement, uiText('uiBeheer.echtTerug'), async () => { if (saved(await adm('PUT', '/api/admin/policies/' + key, { text: '' }), uiText('uiBeheer.terugNaarHetSjabloon2'))) drawPolicies(body, f) }));
    if (savedForm?.dataset.policy === key) savedForm.replaceWith(f);
  });
}

// ---------- server health ----------
const ago = (s: number) => {
  const [unit, scale] = s < 90 ? ['second',1] as const : s < 5400 ? ['minute',60] as const : s < 129600 ? ['hour',3600] as const : ['day',86400] as const;
  return Math.round(s / scale).toLocaleString(locale(), {style:'unit',unit,unitDisplay:'long'});
};

const storageProtection=(w:StorageWorker)=>w.encrypted?
  uiText('uiBeheer.akkoordVersleuteltDeBestandenVoor'):uiText('uiBeheer.deOpslagbeheerderKanOokPriveopnames');

type FileGroup={files:number;bytes:number};
interface LocalAudit {
  originals:FileGroup;parts:FileGroup;derived:FileGroup;temporary:FileGroup;retiring:FileGroup;unknown:FileGroup;
  missing:number;size_mismatch:number;
}
const storageSize=bytes;
function bindStorageAudit(box:HTMLElement) {
  const button=box.querySelector<HTMLButtonElement>('[data-audit]');
  if(!button)return;
  const results=box.querySelector<HTMLElement>('[data-audit-results]')!;
  button.onclick=async()=>{
    button.disabled=true;
    results.textContent='Bestanden vergelijken…';
    const r=await adm<LocalAudit>('GET','/api/admin/storage?audit=local');
    if(!button.isConnected)return;
    button.disabled=false;
    if(!r.ok){results.textContent=uiText('uiBeheer.controleNietAfgerondProbeerHet');return}
    const a=r.j;
    const line=(label:string,g:FileGroup)=>`<div>${label} · ${g.files} · ${storageSize(g.bytes)}</div>`;
    const issues=a.missing+a.size_mismatch+a.unknown.files;
    results.innerHTML=`<b>${issues?uiText('uiBeheer.controleerDeAfwijkingen'):uiText('uiBeheer.geenAfwijkingenGevonden')}</b>
      <div class="admStorageUsage"><div>${line(uiText('adminMsg.originals'),a.originals)}${line(uiText('uiBeheer.partijen'),a.parts)}${line(uiText('beheer.derivedFiles'),a.derived)}</div>
      <div>${line(uiText('beheer.temporary'),a.temporary)}${line(uiText('beheer.toClean'),a.retiring)}${line(uiText('uiBeheer.onbekend'),a.unknown)}</div></div>
      <span>${tn('beheer.missing', a.missing)} · ${tn('beheer.sizeMismatch', a.size_mismatch)}</span>
      <span>${uiText('uiBeheer.momentopnameVanDeLokaleOpnamemap')}${issues?` ${uiText('uiBeheer.controleerOpnieuwAlsHetKopieren')}`:''}</span>`;
  };
}
// The Sporen machine's state, from the last health snapshot: its Sporen
// row and the device load in its card's Details. Also the queue notes.
const healthSeen=new WeakMap<HTMLElement,Health>();

// ---------- Beheer → Machines ----------
async function drawMachines(panel:HTMLElement) {
  panel.innerHTML=machinesLayout();
  const root=$('admMachines');
  let health:Health|null=null, placement:PlacementReport|null=null;
  const readHealth=async()=>{
    const r=await adm<Health>('GET','/api/admin/health');
    health=r.ok?r.j:null;
    if(health)healthSeen.set(panel,health);
    return health;
  };
  // The machine that makes Sporen: the one the health report names, else
  // the first with the duty.
  const partsMachine=(o:MachinesOverview)=>{
    const live=o.machines.filter(m=>m.state!=='revoked'&&m.duties.includes('job:parts'));
    return live.find(m=>m.id===health?.stems_worker?.machine)||live[0];
  };
  let current:MachinesOverview|null=null;
  const paintParts=(o:MachinesOverview)=>{
    const m=partsMachine(o);
    if(!m)return;
    const row=root.querySelector<HTMLElement>(`[data-machine="${m.id}"] [data-row="job:parts"]`);
    if(!row)return;
    const [label,hint,warn]=partsState(health,placement);
    const st=row.querySelector<HTMLElement>('[data-status]')!;
    st.innerHTML=`<span class="admpill${warn?' warn':''}" data-parts-state>${esc(label)}</span>${st.innerHTML?' '+st.innerHTML:''}`;
    if(hint)row.insertAdjacentHTML('beforeend',`<p class="small admworkerhint${warn?' warn':''}" data-parts-hint>${hint}</p>`);
  };
  const hooks={
    // The overview being drawn decides, not the previous one: a duty given
    // since the last draw puts the device load on its card at once.
    extra:(m:OvMachine,o:MachinesOverview)=>partsMachine(o)?.id===m.id?'<div id="admLoad"></div>':'',
    drawn:(o:MachinesOverview)=>{
      current=o;
      paintMove(root,placement);
      paintParts(o);
      const box=root.querySelector<HTMLElement>('#admLoad');
      if(box&&health)drawStemLoad(box,health,async()=>{ const h=await readHealth(); if(current){ const st=root.querySelectorAll('[data-parts-state],[data-parts-hint]'); st.forEach(e=>e.remove()); paintParts(current) } return h });
    },
    changed:()=>{ void drawStorage($('admStorage'),0,false,p=>{placement=p;paintMove(root,p)}) },
    catalogue:(box:HTMLElement)=>{ void catalogueWhere(box,adm,saved,()=>{}) },
  };
  const params=route().params;
  root.addEventListener('click',e=>{
    const b=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-machine-jobs]');
    if(b)nav(path('bewaken',{view:'taken',focus:'admRuns',machine:b.dataset.machineJobs}));
  });
  await readHealth();
  const first=await drawMachineCards(root,adm,hooks);
  current=first;
  await drawStorage($('admStorage'),0,false,p=>{ placement=p; paintMove(root,p); if(current){ root.querySelectorAll('[data-parts-state],[data-parts-hint]').forEach(e=>e.remove()); paintParts(current) } });
  // A link from elsewhere (?card=&row=) opens the row that owns a setting.
  const goCard=params.get('card');
  if(goCard)showCard(root,goCard,params.get('row')||undefined);
  // Live: a fresh snapshot every 5 s while the page is visible. Cards are
  // redrawn only when something changed and nothing in them has focus.
  // What a redraw would change: states, duties and the summary, not the
  // queue counts that move with every job.
  const key=(o:MachinesOverview)=>JSON.stringify([o.listener,o.storage_encrypted,o.summary,o.subjects.map(x=>[x.subject,x.waiting,Object.entries(x.cells).map(([id,c])=>[id,c.mark,c.delay_s])]),
    o.machines.map(m=>[m.id,m.status,m.paused,m.duties,m.rows.map(r=>[r.subject,r.held,r.can,r.reserve_s,r.status,r.mode,r.left,r.cleanup,r.bands]),readyKey(m.offers?.ready)]),(o as {replace?:unknown}).replace]);
  let last=current?key(current):'';
  const timer=setInterval(async()=>{
    if(!root.isConnected){clearInterval(timer);return}
    if(document.hidden||document.querySelector('dialog[open]')||root.querySelector('#admMachineCards :focus'))return;
    const r=await adm<MachinesOverview>('GET','/api/admin/machines/overview');
    if(!r.ok||!root.isConnected)return;
    if(root.querySelector('[data-move-steps]')){
      const storage=await adm<PlacementReport>('GET','/api/admin/storage');
      if(!root.isConnected||document.querySelector('dialog[open]'))return;
      placement=storage.ok?storage.j:null;
      paintMove(root,placement);
    }
    if(key(r.j)===last)return;
    last=key(r.j);
    await readHealth();
    await drawMachineCards(root,adm,hooks,r.j);
  },5000);
}
interface DerivedBand { id:number; band:string; proxy:number; peaks:number; short:number; chapter:number; video:number; images:number }
// What one band's derived files take, by kind: no titles, no per-recording list.
function derivedLine(d:DerivedBand|undefined) {
  if(!d)return '';
  const parts:[string,number][]=[[uiText('journeyAdmin.workerListenTitle'),d.proxy],[uiText('journeyAdmin.workerWaveTitle'),d.peaks],[uiText('uiBeheer.ingekorteVersies'),d.short],[uiText('copy.chapters'),d.chapter],[uiText('journeyAdmin.workerVideo'),d.video],[uiText('beheer.imageCopies'),d.images]];
  const total=parts.reduce((n,[,b])=>n+b,0);
  return `<b>${uiText('uiBeheer.afgeleideBestandenVanDezeBand')} ${storageSize(total)}</b>
    <span>${parts.map(([l,b])=>`${l} ${storageSize(b)}`).join(' · ')}</span>
    <span>${uiText('uiBeheer.blijvenOpDezeServerAkkoord')}</span>
    <span><button type="button" class="sm" data-derive>${uiText('uiBeheer.opnieuwMakenWatOntbreekt')}</button></span>`;
}
async function drawStorage(box:HTMLElement, band=0, fixed=false, report?:(p:PlacementReport|null)=>void) {
  const derivedReq=fixed?null:adm<{bands:DerivedBand[]}>('GET','/api/admin/storage/derived');
  const r=await adm<PlacementReport>('GET','/api/admin/storage');
  const derived=derivedReq?(await derivedReq):null;
  report?.(r.ok?r.j:null);
  if(!r.ok){box.textContent=uiText('uiBeheer.opnameopslagLadenLukteNiet');return}
  const data=r.j;
  const {space, transfers:t,worker}=data;
  if(fixed) {
    data.bands=data.bands.filter(b=>b.id===band);
    if(!data.bands.length){box.textContent=uiText('uiBeheer.opslagVanDezeBandIs');return}
  }
  const problems=[t.access && `${t.access} ${uiText('uiBeheer.geenToegang')}`, t.checksum && `${t.checksum} afwijkende inhoud`,
    t.target && `${t.target} ${uiText('uiBeheer.andereBestemming')}`, t.generation && `${t.generation} verouderde versie`, t.other && `${t.other} overige fouten`].filter(Boolean);
  // Legacy worker-first mirrors have exactly the same durable copies.
  if(worker){
    if(data.default==='s3+local')data.default='local+s3';
    for(const b of data.bands)if(b.override==='s3+local')b.override='local+s3';
  }
  const totals=(...keys:(keyof PlacementBand)[])=>data.bands.reduce((n,b)=>n+keys.reduce((v,k)=>v+Number(b[k]||0),0),0);
  // Both stores (M65): the verified copies in S3, beside the machine's.
  type S3Copy=NonNullable<PlacementReport['s3_copies']>[number];
  const s3Totals=(k:keyof S3Copy)=>(data.s3_copies||[]).filter(c=>data.bands.some(b=>b.id===c.id)).reduce((n,c)=>n+Number(c[k]||0),0);
  const copies=(label:string,total:number,verified:number,bytes:number,verifiedBytes:number)=>`
    <div><b>${label} · ${storageSize(bytes)}</b>
    <progress aria-label="${esc(uiText('beheer.labelChecked',{label}))}" max="${Math.max(bytes,1)}" value="${verifiedBytes}"></progress>
    <span class="small">${uiText('beheer.checkedOf',{n:verified,total})} · ${storageSize(verifiedBytes)}</span></div>`;
  const on=worker?.name?uiText('beheer.onMachine',{name:worker.name}):uiText('journeyAdmin.storage');
  const labels:Record<string,string>=worker?
    {local:uiText('uiLiedjes.alleenLokaal'),'local+s3':`${uiText('uiBeheer.lokaalKopie')} `+on,s3:`${uiText('uiBeheer.alleen')} `+on}:
    {local:uiText('uiLiedjes.alleenLokaal'),'local+s3':uiText('uiBeheer.lokaalKopieInS3'),s3:uiText('uiBeheer.alleenS3'),'s3+local':uiText('uiBeheer.s3LokaleKopie')};
  // Only choices that can be made now; a choice that cannot is left out
  // (S3 without a bucket), never shown disabled.
  const can=(v:string)=>!v.includes('s3')||data.s3||key0===v;
  const key0=data.default;
  const pick=(key:string,inherit=false)=>`<label class="small"><span>${inherit?uiText('uiBeheer.opslagVoorDezeBand'):uiText('adminMsg.base')}</span><select name="policy">
    ${inherit?`<option value="">${uiText('uiBeheer.standaard')} ${labels[data.default]}</option>`:''}
    ${Object.entries(labels).filter(([v])=>can(v)||key===v).map(([v,label])=>`<option value="${v}" ${key===v?'selected':''}>${label}</option>`).join('')}</select></label>`;
  // With a storage machine the choice lives on its card (Opnames); here
  // only progress, and in a band's page a line with a link to that row.
  const onCard=!!worker?.machine;
  const words:Record<string,string>={local:uiText('uiBeheer.nietOpDeMachine'),'local+s3':uiText('uiBeheer.kopieWaar',{where:on}),'s3+local':uiText('uiBeheer.kopieWaar',{where:on}),s3:`${uiText('uiBeheer.alleen')} `+on};
  const cardLink=(title:string)=>worker?.machine?link(title,'machines',{card:worker.machine,row:'class:recordings'}):link(title,'machines');
  const save=`<button class="sm" hidden>${uiText('firstday.save')}</button>`;
  const [stLabel,stHint,stWarn]=storageState(data);
  box.innerHTML=`<div class="admrow"><h3 class="grow">${icon('wave')} ${uiText('uiBeheer.opslagVanOpnames')}</h3>${fixed?'':`<span class="admpill${stWarn?' warn':''}" data-storage-state>${esc(worker?.name&&worker.machine?worker.name+' · ':'')}${esc(stLabel)}</span>`}<button class="sm" data-refresh>${uiText('uiLiedjes.vernieuwen')}</button></div>
    ${!fixed&&stHint?`<p class="small admworkerhint${stWarn?' warn':''}" data-storage-hint>${stHint}</p>`:''}
    ${!fixed&&data.encryption?sealBlock(data.encryption,worker?.name||uiText('adminMsg.storage'),!!data.both):!fixed&&worker?.machine?`<p class="small" data-protection>${storageProtection(worker)}</p>`:''}
    ${!fixed&&data.encryption_s3?sealBlock(data.encryption_s3,'S3',true):''}
    ${storesBlock(data,worker?.name||uiText('adminMsg.storage'),fixed,band)}
    ${!fixed?`<p class="small" data-durable><b>${esc(labels[data.default]||uiText('uiOverleg.opDezeServer'))}</b> · ${storageSize(totals('LocalBytes'))} ${uiText('uiBeheer.aanOpnamesEn')} ${storageSize(totals('LocalPartBytes'))} ${uiText('uiBeheer.aanPartijenLokaal')} ${worker?.machine?`${uiText('adminMsg.cache', {used:storageSize(worker.cache),max:storageSize(worker.limit)})}`:''}</p>`:''}
    <p class="small" data-space>${space.known?uiText('beheer.free',{size:size(space.free)}):uiText('ov.noFree')} · ${uiText('beheer.reserve',{size:size(space.reserve)})} · ${size(space.pending)} ${uiText('uiBeheer.voorLopendeUploads')}</p>
    ${space.paused?`<p role="alert">${uiText('uiBeheer.weinigSchijfruimteVerwerkingWachtTot')}</p>`:''}
    ${(worker||data.s3)&&totals('Total','Media')?`<h4>${worker?uiText('beheer.onMachineHead',{name:worker.name||uiText('adminMsg.storage')}):uiText('uiBeheer.inS3')} · ${fixed?uiText('uiBand.dezeBand'):uiText('uiBeheer.alleBands')}</h4>
    <div class="admStorageUsage">
    ${copies('Originelen',totals('Total'),totals('Remote'),totals('OriginalBytes'),totals('RemoteBytes'))}
    ${copies(uiText('uiBeheer.partijen'),totals('Sets'),totals('RemoteSets'),totals('PartBytes'),totals('RemotePartBytes'))}
    ${totals('Media')?copies(uiText('adminMsg.media'),totals('Media'),totals('RemoteMedia'),totals('MediaBytes'),totals('RemoteMediaBytes')):''}
    </div>${data.both?`<h4>${uiText('uiBeheer.inS3')} · ${fixed?uiText('uiBand.dezeBand'):uiText('uiBeheer.alleBands')}</h4><div class="admStorageUsage" data-s3-usage>
    ${copies('Originelen',totals('Total'),s3Totals('remote'),totals('OriginalBytes'),s3Totals('remote_bytes'))}
    ${copies(uiText('uiBeheer.partijen'),totals('Sets'),s3Totals('remote_sets'),totals('PartBytes'),s3Totals('remote_part_bytes'))}
    ${totals('Media')?copies(uiText('adminMsg.media'),totals('Media'),s3Totals('remote_media'),totals('MediaBytes'),s3Totals('remote_media_bytes')):''}
    </div>`:''}<p class="small">${uiText('uiBeheer.lokaleBestanden')} ${storageSize(totals('LocalBytes','LocalPartBytes','LocalMediaBytes'))} ${uiText('uiBeheer.aanOriginelenPartijenFotoS')}</p>`:''}
    ${worker?`<p class="small">${uiText('uiBeheer.bijEenDubbeleKopieSpeelt')}</p>`:''}

    ${worker||data.s3||t.queued+t.waiting+t.running?`<p class="small">${uiText('beheer.copiesState',{running:t.running,queued:t.queued,waiting:t.waiting})}</p>`:''}
    ${problems.length?`<p class="small" role="alert">${uiText('uiBeheer.kopierenMislukt2')} ${problems.join(' · ')}${uiText('uiBeheer.controleerDeOpslagEnProbeer')}</p>`:''}
    <p class="small">${onCard?`${uiText('uiBeheer.waarDeOriginelenStaanKies')} ${esc(worker!.name||uiText('adminMsg.storage'))}. ${cardLink(uiText('uiBeheer.naarOpnames'))}`:data.s3?uiText('uiBeheer.deKeuzeGeldtVoorOriginelen'):`${uiText('uiBeheer.allesStaatOpDezeServer')} ${link(uiText('uiBeheer.machineToevoegen'),'machines')}.`}</p>
    ${data.foreign?`<p class="small" role="alert">${data.foreign} ${uiText('uiBeheer.bestandenHorenBijEenAndere')}</p>`:''}
    ${data.pending_delete?`<p class="small">${uiText('uiBeheer.nogOpTeRuimen')} ${data.pending_delete}</p>`:''}
    ${!fixed?`<div class="admrow"><button class="sm" type="button" data-audit>${uiText('uiBeheer.lokaleBestandenControleren')}</button></div><div class="small" aria-live="polite" data-audit-results></div>`:''}
    ${data.s3&&!onCard?`<form class="admpl"><div><b>${uiText('uiBeheer.heleServer')}</b><span class="small">${uiText('uiBeheer.voorBandsZonderEigenKeuze')}</span></div>${pick(data.default)}${save}</form>`:''}
    ${data.bands.length&&!fixed?`<form class="admpl"><label class="small"><span>${uiText('rail.band')}</span><select name="band">${data.bands.map(b=>`<option value="${b.id}" ${b.id===band?'selected':''}>${esc(b.band)}</option>`).join('')}</select></label>
    <div></div>${data.s3&&!onCard?save:''}</form>`:''}
    ${fixed?`<p data-band-storage>${(()=>{const b=data.bands[0];const k=b.override||data.default;
      return onCard?`${uiText('uiBeheer.opslagVanDezeBand')} <b>${esc(words[k]||labels[k]||k)}</b> · ${uiText(b.override?'beheer.ownChoice':'beheer.likeServer')}. ${cardLink(`${uiText('uiBeheer.wijzigenBij')} `+(worker!.name||uiText('beheer.theStorageMachine')))}`
        :data.s3?'':`${uiText('uiBeheer.opslagVanDezeBand')} <b>${uiText('uiLiedjes.opDezeServer')}</b>. ${link('Machines','machines')}`})()}</p>${data.s3&&!onCard?`<form class="admpl"><div></div><div></div>${save}</form>`:''}`:''}
    <p class="small" role="status"></p><p class="small admderived" data-derived></p>`;
  bindStorageAudit(box);
  if(!fixed)bindSeal(box,data.encryption,worker?.session,()=>void drawStorage(box,current(),fixed,report));
  if(!fixed)bindSeal(box,data.encryption_s3,worker?.session,()=>void drawStorage(box,current(),fixed,report));
  if(!fixed)bindStores(box,data,worker?.name||uiText('adminMsg.storage'),worker?.session,()=>void drawStorage(box,current(),fixed,report));
  const forms=[...box.querySelectorAll<HTMLFormElement>('form')];
  const global=forms.find(f=>!f.querySelector('[name=band]')&&f.querySelector('[name=policy]'));
  const one=forms.find(f=>f.querySelector('[name=band]'))||(fixed?forms[forms.length-1]:undefined);
  if(fixed) {
    for(const node of [...box.children]) if (!node.querySelector('h3') && node!==one && !node.hasAttribute('data-band-storage') && !node.hasAttribute('data-band-store') && node.getAttribute('role')!=='status')node.remove();
  }
  const current=()=>fixed?band:Number(one?.querySelector<HTMLSelectElement>('[name=band]')?.value)||0;
  box.querySelector<HTMLButtonElement>('[data-refresh]')!.onclick=()=>void drawStorage(box,current(),fixed,report);
  // Opslaan shows once the choice differs; nothing waits disabled.
  const bind=(form:HTMLFormElement,id:number,initial:string)=>{
    const choice=form.querySelector<HTMLSelectElement>('[name=policy]'), button=form.querySelector('button');
    if(!choice||!button)return;
    choice.onchange=()=>{button.hidden=choice.value===initial};
    button.disabled=false;
    button.hidden=true;
    form.onsubmit=async e=>{
      e.preventDefault();
      if(button.hidden)return;
      button.hidden=true;
      const policy=choice.value;
      const res=await adm('PUT','/api/admin/storage',{band:id,policy});
      if(saved(res,uiText('adminMsg.saved')))await drawStorage(box,current(),fixed,report);
      else button.hidden=false;
    };
  };
  if (!fixed&&global) bind(global,0,data.default);
  if(!one)return;
  const show=()=>{
    const b=data.bands.find(b=>b.id===current())!;
    if(!b)return;
    const slot=one.querySelector('div');
    if(slot&&data.s3&&!onCard){slot.innerHTML=pick(b.override,true);bind(one,b.id,b.override)}
    const inS3=data.both?` · ${uiText('beheer.checkedWhere',{n:data.s3_copies?.find(c=>c.id===b.id)?.remote||0,where:uiText('beheer.inS3')})}`:'';
    box.querySelector('[role=status]')!.textContent=`${tn('beheer.recCount',b.Total)} · ${uiText('beheer.localCount',{n:b.Local})} · ${uiText('beheer.checkedWhere',{n:b.Remote,where:worker?uiText('beheer.onMachine',{name:worker.name||uiText('adminMsg.storage')}):data.s3?uiText('beheer.inS3'):uiText('firstday.other')})}`+inS3+(b.Failed?` · ${b.Failed} ${uiText('uiBeheer.misluktZieVerwerking')}`:'');
    const extra=box.querySelector<HTMLElement>('[data-derived]');
    if(extra&&derived?.ok){
      extra.innerHTML=derivedLine(derived.j.bands.find(d=>d.id===b.id));
      const again=extra.querySelector<HTMLButtonElement>('[data-derive]');
      if(again)again.onclick=async()=>{
        again.hidden=true;
        const res=await adm('POST','/api/admin/storage/derived',{});
        toast(res.ok?uiText('uiBeheer.ontbrekendeBestandenWordenGemaaktBekijk'):uiText('uiBeheer.datLukteNietProbeerHet'));
      };
    }
  };
  const sel=one.querySelector<HTMLSelectElement>('[name=band]');
  if(sel)sel.onchange=show;
  show();
}

// The queue survives a disabled processor and an offline worker. Update both
// cards in place so a new heartbeat never discards an open policy preview.
function updateQueue(panel: HTMLElement) {
  if (!ov) return;
  const c=ov.ceilings;
  const w=healthSeen.get(panel.closest<HTMLElement>('.admpanel')!)?.stems_worker;
  const detail=w?.paused?uiText('beheer.machinePaused'):w?.stale?uiText('beheer.contactExpired'):w?.model==='missing'?uiText('beheer.modelMissing'):w?.model==='failed'?uiText('uiBeheer.modelcontroleMislukt2'):uiText('beheer.machineOffline');
  const reason=!c.parts?uiText('uiBeheer.partijenStaanUitOpDe'):!c.parts_online?`${uiText('uiBeheer.partijenWachten')} `+detail:'';
  for (const note of panel.querySelectorAll<HTMLElement>('[data-parts-queue]')) {
    note.hidden=!reason;
    note.textContent=reason ? reason+uiText('uiOpnames.takenBlijvenInDeWachtrij') : '';
  }
  for (const badge of panel.querySelectorAll<HTMLElement>('[data-parts-wait]')) {
    badge.textContent=!c.parts?uiText('uiBeheer.wachtUitOpDeServer'):!c.parts_online?`${uiText('uiBeheer.wacht3')} `+detail:uiText('uiBeheer.wacht2');
  }
}

async function drawHealth(body: HTMLElement) {
  const r = await adm<Health>('GET', '/api/admin/health');
  if (!r.ok) { body.textContent = uiText('firstday.load'); return }
  const h = r.j, b = h.backup;
  // Disk use as labelled meters: this store, the rest of that disk, what is free.
  const meter = (key: string, label: string, d: Disk, hint: string) => {
    const known = d.total != null && d.total > 0 && d.free != null;
    const total = known ? d.total! : 0, used = known ? total - d.free! : 0, pct = known ? Math.round(used / total * 100) : 0;
    const mine = known ? Math.min(100, d.bytes / total * 100) : 0, rest = known ? Math.max(0, used / total * 100 - mine) : 0;
    const level = pct >= 90 ? ' full' : '';
    return `<div class="admmeter${level}" id="admDisk-${key}" role="group" aria-label="${esc(label)}">
      <div class="admmeterhead"><b>${esc(label)}</b><span class="admmeternum">${size(d.bytes)}</span></div>
      ${known ? `<div class="admbar" role="meter" aria-label="${esc(label)}: schijf ${pct}% bezet" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i class="mine" style="width:${mine.toFixed(1)}%"></i><i class="rest" style="width:${rest.toFixed(1)}%"></i></div>
      <p class="small">${pct}${uiText('uiBeheer.vanDieSchijfBezet')} <b>${size(d.free!)}</b> ${uiText('uiBeheer.vrijVan')} ${size(total)}${pct >= 90 ? ' · ' + uiText('uiBeheer.maakRuimteVrij') : ''}</p>` : `<p class="small">${uiText('uiBeheer.vrijeRuimteOnbekend')}</p>`}
      <p class="small admmeterhint">${hint}${d.path ? ` <span class="admpath">${esc(d.path)}</span>` : ''}</p></div>`;
  };
  // The backup as a status strip: one word for the state, then the last run.
  const strip = (state: 'ok' | 'warn' | 'none', word: string, last: string) => `<div class="admstrip" data-state="${state}" data-backup-strip><span class="admstripword">${state === 'ok' ? icon('check') : icon('warn')} ${word}</span><span class="admstriplast">${last}</span></div>`;
  // The Back-up card: a folder on this server or a machine (adminbackup.ts), and with neither the form to pick a folder.
  const backup = b.machine !== undefined || b.folder !== undefined || !b.configured ? `<div data-machine-backup><p class="small">${uiText('uiBeheer.backUpsLaden')}</p></div>`
    : b.missing ? `${strip('warn', uiText('uiBeheer.nogNooit'), uiText('uiBeheer.hetStempelbestandBestaatNogNiet'))}<p class="small">${uiText('uiBeheer.draaitDeBackUpWel')}</p>`
    : `${strip(b.stale ? 'warn' : 'ok', b.stale ? uiText('uiBeheer.teOud') : uiText('ov.accOk'), `${uiText('uiBeheer.laatste')} <b>${ago(b.age ?? 0)} geleden</b> · ${day(b.at)}`)}${b.stale ? `<p class="small">${uiText('uiBeheer.ouderDan')} ${Math.round(b.stale_after / 3600)} ${uiText('uiBeheer.uurKijkOfDeBack')}</p>` : ''}`;
  body.innerHTML = `<section><h3>${icon('device')} ${uiText('uiBeheer.server')}</h3><p class="small">${uiText('uiBeheer.eenMomentopnameHerlaadDitTabblad')} ${link('Machines','machines')}.</p></section>
    <div class="admgrid" id="admHealth">
      <div class="admcard admwide${b.configured && !b.stale ? '' : ' on'}" id="admBackup" tabindex="-1" data-configured="${!!b.configured}" data-stale="${!!b.stale}"><h3>${icon('archive')} Back-up</h3>${backup}</div>
      <div class="admcard admwide" id="admDisks"><h3>${uiText('uiBeheer.schijfruimte')}</h3>
        <div class="admmeters">
        ${meter('db', 'Database', h.db, uiText('uiBeheer.metHetWALBestand'))}
        ${meter('recordings', uiText('rail.opnames'), h.recordings, uiText('beheer.meterRecordings'))}
        ${meter('media', uiText('uiOpnames.fotoSEnVideoS'), h.media, uiText('beheer.meterMedia'))}
        </div>
        ${h.pupil_takes ? `<p class="small" id="admPupilTakes">${icon('mic')} <b>${uiText('lbinbox.adminCount')}</b> · ${h.pupil_takes.n} · ${size(h.pupil_takes.bytes)} <span class="admmeterhint">${uiText('lbinbox.adminHint')}</span></p>` : ''}
        <p class="small admlegend"><span><i class="mine"></i> ${uiText('uiBeheer.ditOnderdeel')}</span><span><i class="rest"></i> ${uiText('uiBeheer.deRestVanDieSchijf')}</span><span><i class="free"></i> ${uiText('beheer.legendFree')}</span></p></div>
      <div class="admcard admwide admver"><p><b>${uiText('copy.brand')}</b> ${uiText('setlist.version')} <b id="admVersion">${esc(h.version)}</b></p><p class="small">${uiText('uiBeheer.draaitSinds')} ${day(h.started)} (${ago(h.uptime)}) · Go ${esc(h.go)} · ffmpeg ${h.ffmpeg ? uiText('firstchannel.on') : uiText('firstchannel.off')}</p>${lastStopHtml(h.last_stop, true)}${versionNotesHtml(h.notes,/^v\d{4}\.\d{2}\.\d{2}(\.\d+)?$/.test(h.version))}${versionCheckHtml(h.version_check,day)}<div id="admUpdates" hidden></div></div>
    </div>
    <div id="admUsage" class="admrow"><span class="small grow">${uiText('uiBeheer.verbruikVanOpnamesEnMedia')}</span>${link(uiText('uiBeheer.bekijkPerBand'),'bands',{sort:'size'},'admjump')}</div>`;
  const mb = body.querySelector<HTMLElement>('[data-machine-backup]');
  if (mb) void drawBackup(mb, adm, { size, day, ago });
  updateCard = drawUpdate(body.querySelector<HTMLElement>('#admUpdates')!,adm,day);
  drawVersionCheck(body,adm,day,m=>toast(m));
}

// The update card, while Status en back-ups shows.
let updateCard: { refresh(): void } | null = null;
/** Beheer keeps a panel that is being edited; the update card and the
 * backup card still follow the server while nobody types in them (a backup
 * made while an offer is open, a helper's report). */
function refreshHeld(panel: HTMLElement) {
  updateCard?.refresh();
  const mb = panel.querySelector<HTMLElement>('[data-machine-backup]');
  if (mb && !mb.querySelector('details[open],input:focus,select:focus,textarea:focus') &&
    ![...mb.querySelectorAll<HTMLInputElement>('input')].some(i => i.type === 'checkbox' || i.type === 'radio' ? i.checked !== i.defaultChecked : i.value !== i.defaultValue))
    void drawBackup(mb, adm, { size, day, ago });
}

// ---------- browser notifications (push.go) ----------
function drawPush(box: HTMLElement) {
  const c = ov!.config;
  box.innerHTML = `<section><h3>${icon('bell')} ${uiText('uiBeheer.meldingenViaPushdiensten')}</h3>
    <form class="admcard form${c.push ? '' : ' on'}" id="admPush"><label class="admswitch"><input type="checkbox" name="push"${c.push ? ' checked' : ''}> ${uiText('uiBeheer.webPushAan')}</label>
    <p class="small">${uiText('uiBeheer.mensenDieOpHunApparaat')} <code>akkoord admin set push off</code>.</p></form></section>`;
  const t = box.querySelector<HTMLInputElement>('[name=push]')!;
  t.onchange = async () => {
    t.disabled = true;
    try {
      if (saved(await adm('PUT', '/api/admin/push', { on: t.checked }), t.checked ? uiText('uiBeheer.webPushStaatAan') : uiText('uiBeheer.webPushStaatUit'))) { c.push = t.checked; t.closest('form')!.classList.toggle('on', !c.push) }
      else t.checked = c.push;
    } finally { t.disabled = false }
  };
}

// ---------- the public agenda (publicagenda.go) ----------
function drawPublicAgenda(box: HTMLElement) {
  const c = ov!.config;
  box.innerHTML = `<section><h3>${icon('calendar')} ${uiText('uiBeheer.openbareAgenda')}</h3>
    <form class="admcard form${c.public_agenda ? '' : ' on'}" id="admAgenda"><label class="admswitch"><input type="checkbox" name="agenda"${c.public_agenda ? ' checked' : ''}> ${uiText('uiBeheer.openbareAgendaAan')}</label>
    <p class="small">${uiText('uiBeheer.bandsKunnenEenBevestigdEvenement')} <b>${uiText('firstchannel.everyone')}</b> ${uiText('uiBeheer.makenDanStaatHetOp')} <a href="/uitagenda" target="_blank" rel="noopener">/uitagenda</a> ${uiText('uiBeheer.enInDeICalEn')} <code>akkoord admin set public_agenda off</code>.</p></form></section>`;
  const t = box.querySelector<HTMLInputElement>('[name=agenda]')!;
  t.onchange = async () => {
    t.disabled = true;
    try {
      if (saved(await adm('PUT', '/api/admin/public-agenda', { on: t.checked }), t.checked ? uiText('uiBeheer.deOpenbareAgendaStaatAan') : uiText('uiBeheer.deOpenbareAgendaStaatUit'))) { c.public_agenda = t.checked; t.closest('form')!.classList.toggle('on', !c.public_agenda) }
      else t.checked = c.public_agenda;
    } finally { t.disabled = false }
  };
}

function drawPublicDiscover(box: HTMLElement) {
  const c = ov!.config;
  box.innerHTML = `<section><h3>${uiText('uiBeheer.openbareLuisterpagina')}</h3>
    <form class="admcard form" id="admDiscover">
      <label class="admswitch"><input type="checkbox" name="discover"${c.public_discover ? ' checked' : ''}> ${uiText('uiBeheer.luisterpaginaEnRSSFeedAan')}</label>
      <p class="small">${planText('publish.discover')}</p>
      <p class="small">${uiText('uiBeheer.alsJeDitUitzetBlijven')}</p>
      <div class="admrow"${c.public_discover ? '' : ' hidden'}><a class="btn" href="/luisteren" target="_blank" rel="noopener">${uiText('uiBeheer.luisterpaginaOpenen')}</a>
        <a class="btn" href="/luisteren/feed.rss" target="_blank" rel="noopener">${uiText('copy.feed')}</a></div>
    </form></section>`;
  const t = box.querySelector<HTMLInputElement>('[name=discover]')!;
  t.onchange = async () => {
    t.disabled = true;
    try {
      if (saved(await adm('PUT', '/api/admin/public-discover', { on: t.checked }), t.checked ? uiText('uiBeheer.deOpenbareLuisterpaginaStaatAan') : uiText('uiBeheer.deOpenbareLuisterpaginaStaatUit'))) {
        c.public_discover = t.checked;
        box.querySelector<HTMLElement>('.admrow')!.hidden = !t.checked;
      } else t.checked = c.public_discover;
    } finally { t.disabled = false }
  };
}

// ---------- covers in releases (releases.go) ----------
function drawReleaseCovers(box: HTMLElement) {
  const c = ov!.config;
  box.innerHTML = `<section><h3>${icon('send')} ${uiText('uiBeheer.coversUitbrengen')}</h3>
    <form class="admcard form${c.release_covers ? '' : ' on'}" id="admCovers"><label class="admswitch"><input type="checkbox" name="covers"${c.release_covers ? ' checked' : ''}> ${uiText('uiBeheer.coversUitbrengenBinnenDeServer')}</label>
    <p class="small">${planText('publish.covers')} ${planText('publish.adminCommand')} <code>akkoord admin set release_covers off</code>.</p></form>
    <form class="admcard form" id="admSecretCaps"><h3>${uiText('uiBeheer.geheimeLuisterlinks')}</h3>
    <p class="small">${planText('publish.previewLimit')}</p>
    <div class="admrow">
      <label class="field"><span>${uiText('uiBeheer.maximaalAantalDagen')}</span><input required name="days" type="number" min="1" max="90" value="${c.secret_caps.days}"></label>
      <label class="field"><span>${uiText('uiBeheer.maximaalAantalLuisterbeurten')}</span><input required name="plays" type="number" min="1" max="500" value="${c.secret_caps.plays}"></label>
    </div>
    <p class="small">${uiText('uiBeheer.lagereLimietenGeldenMeteenVoor')}</p>
    <button class="sm" type="submit">${uiText('uiBeheer.limietenOpslaan')}</button><span class="small" role="status"></span></form></section>`;
  const caps = box.querySelector<HTMLFormElement>('#admSecretCaps')!;
  caps.onsubmit=async e=>{
    e.preventDefault();
    const button=caps.querySelector('button')!;
    const next={days:caps.querySelector<HTMLInputElement>('[name=days]')!.valueAsNumber, plays:caps.querySelector<HTMLInputElement>('[name=plays]')!.valueAsNumber};
    button.disabled=true;
    try {
      const result=await adm('PUT','/api/admin/secret-links',{...next,base:c.secret_caps});
      if(result.ok)c.secret_caps=next;
      caps.querySelector('[role=status]')!.textContent=result.ok?uiText('uiBeheer.limietenOpgeslagen'):result.status===409?uiText('uiBeheer.deLimietenZijnGewijzigdOpen'):uiText('uiBeheer.opslaanIsNietGelukt');
    } finally {button.disabled=false}
  };
  const t = box.querySelector<HTMLInputElement>('[name=covers]')!;
  t.onchange = async () => {
    t.disabled = true;
    try {
      if (saved(await adm('PUT', '/api/admin/release-covers', { on: t.checked }), t.checked ? uiText('uiBeheer.coversMogenDeHeleServer') : uiText('uiBeheer.coversBlijvenBijDeEigen'))) { c.release_covers = t.checked; t.closest('form')!.classList.toggle('on', !c.release_covers) }
      else t.checked = c.release_covers;
    } finally { t.disabled = false }
  };
}

// ---------- the audit log ----------
const auditKinds:Record<string,string>=uiTable(() => ({'':uiText('songs.all'),access:uiText('bandset.access'),bands:uiText('firstguide.bands'),plans:uiText('uiBeheer.plannen'),moderation:'Moderatie',server:'Server',cli:'CLI'}));
function logDetail(e: Entry) {
  if(e.action!=='band_capabilities')return e.detail;
  try {
    const data=JSON.parse(e.detail || '{}');
    return keys.filter(k=>data[k]!=null).map(k=>features[k]+' '+capText(data[k])).join(', ') || uiText('uiBeheer.allesVolgensPlan');
  }catch{return e.detail}
}
function logRows(items:Entry[]) {
  return `<ul class="admlog" id="admLog">${items.map(e=>`<li><span class="small">${day(e.at)}</span><b>${esc(e.actor)}</b>
    <span><span class="admpill">${esc(auditKinds[e.category]||e.category)}</span> ${esc(ACTION[e.action] || MOD[e.action] || e.action)}${e.target?' · '+esc(e.target):''}${e.detail?` <span class="small">(${esc(logDetail(e))})</span>`:''}</span></li>`).join('') || `<li>${uiText('uiOverleg.nogNiets')}</li>`}</ul>`;
}
async function drawLog(body:HTMLElement) {
  const ui=list({title: uiText('uiOverleg.logboek'),placeholder:uiText('uiBeheer.wieOfWat'),band:true,account:true,categories:auditKinds});
  const r=await adm<Page<Entry>>('GET','/api/admin/log?'+ui.query);
  if(!body.isConnected)return;
  if(!r.ok){body.textContent=uiText('uiBeheer.logboekLadenLukteNiet');return}
  body.innerHTML=`${ui.controls(r.j)}${r.j.items.length?logRows(r.j.items):''}${ui.paging(r.j)}`;
  ui.bind(body);
}
async function drawHistory(body:HTMLElement) {
  const categories:Record<string,string>={'':uiText('songs.all'),reports:uiText('shell.noticesLabel'),accounts:uiText('beheerRoute.accounts'),bands:uiText('firstguide.bands'),pleinen:uiText('talk.pleinen'),problems:uiText('beheerRoute.problems'),other:uiText('beheer.other')};
  const ui=list({title: uiText('copy.history'),placeholder:uiText('uiBeheer.naamActieOfReden'),categories});
  const r=await adm<Page<History>>('GET','/api/admin/moderation?'+ui.query);
  if(!body.isConnected)return;
  if(!r.ok){body.textContent=uiText('uiBeheer.geschiedenisLadenLukteNiet');return}
  body.innerHTML=`${ui.controls(r.j)}<ul class="admlog" id="admModLog">${r.j.items.map(e=>`<li>
    <span class="small">${day(e.at)}</span><b>${esc(e.actor||uiText('firstday.admin'))}</b>
    <span><span class="admpill">${esc(categories[e.category]||e.category)}</span> ${esc(MOD[e.action] || ACTION[e.action] || e.action)}
    ${e.target?' · '+esc(e.target):''}${e.report?` ${uiText('uiBeheer.melding')} `+e.report:''}
    ${e.reason?' · '+esc(e.reason):''}${e.snapshot?`<details><summary>${uiText('uiBeheer.fragment')}</summary>${esc(e.snapshot)}</details>`:''}</span></li>`).join('')}</ul>${ui.paging(r.j)}`;
  ui.bind(body);
}

// ---------- pleinen ----------
// One person may have a band identity and a separate musician card.
async function drawPleinen(body: HTMLElement) {
  const r = await adm<{ pleinen: Plein[]; people: ForumPerson[] }>('GET', '/api/admin/pleinen');
  if (!body.isConnected) return;
  if (!r.ok) { body.textContent = uiText('firstday.load'); return }
  const label = (m: ForumPerson) => m.band ? `${m.name} · ${m.band}` : m.name;
  const mods = (p: Plein) => p.moderators.map(label).join(', ') || uiText('uiAgenda.nogNiemand');
  const ui=list({title:uiText('talk.pleinen'),placeholder:uiText('uiBeheer.naamSoortOfModerator'),
    categories:{'':uiText('songs.all'),voorgesteld:uiText('uiBeheer.voorstellen'),open:uiText('uiBeheer.open'),gesloten:uiText('uiBeheer.gesloten')},
    sorts:{newest:uiText('uiOpnames.nieuwsteEerst'),oldest:'Oudste eerst',name:uiText('set.name')}});
  const rows=ui.local(r.j.pleinen.filter(p=>['voorgesteld','open','gesloten'].includes(p.state)),p=>({
    at:p.id,category:p.state,name:p.title,terms:[p.title,p.kind,p.about,mods(p)]}));
  const prop=rows.items.filter(p=>p.state==='voorgesteld'),live=rows.items.filter(p=>p.state!=='voorgesteld');
  const owners = r.j.people;
  const options = (chosen?: number) => owners.map(m => `<option value="${m.id}"${m.id === chosen ? ' selected' : ''}>${esc(label(m))}</option>`).join('');
  const firstDay = !r.j.pleinen.some(p => p.kind !== 'cafe'), starter = missingStarter(r.j.pleinen.map(p => p.title));
  // The Café: every musician is in it; beheer chooses up to five moderators (none: beheer moderates).
  const cafeCard = (p: Plein) => {
    // The current ones as ticks to keep, one more from a list (a server may have many musicians).
    const on = new Set(p.moderators.map(m => m.id)), more = owners.filter(m => !on.has(m.id));
    return `<div class="admcard" data-cafe="${p.id}"><h3>${uiText('uiBeheer.cafe')}</h3><p>${uiText('uiBeheer.iedereMuzikantDoetMeeEn')}</p>
      <form class="form" data-cafe-mods><h4>${uiText('modr.cafeModsTitle')}</h4>
        <p class="small">${uiText('modr.cafeModsHint')}</p>
        ${p.moderators.length ? `<div class="checks">${p.moderators.map(m => `<label class="check"><input type="checkbox" name="m" value="${m.id}" checked><span>${esc(label(m))}</span></label>`).join('')}</div>`
          : `<p class="small" data-cafe-now>${uiText('modr.cafeNone')}</p>`}
        ${more.length && p.moderators.length < 5 ? `<label class="field"><span>${uiText('uiBeheer.moderatorKiezen')}</span><select name="add"><option value="">${uiText('uiBeheer.kiesEenMuzikant')}</option>${more.map(m => `<option value="${m.id}">${esc(label(m))}</option>`).join('')}</select></label>` : ''}
        <div class="admrow"><button class="sm pri">${uiText('firstcard.save')}</button></div></form></div>`;
  };
  body.innerHTML = `${ui.controls(rows)}${starterCard(starter, firstDay, owners.length ? options(app.me?.id) : '')}<details class="admcard" id="admCreatePlein"><summary>${uiText('uiBeheer.eenPleinKlaarzetten')}</summary>
    <p class="small">${uiText('uiBeheer.kiesWieHetPleinBeheert')}</p>
    <form class="form" id="admPlein">
      <div class="field-pair"><label class="field"><span>${uiText('set.name')}</span><input name="title" maxlength="60" required></label>
        <label class="field"><span>${uiText('firstday.type')}</span><select name="kind" id="admPKind"><option value="genre">${uiText('uiScene.genre')}</option><option value="instrument">${uiText('firstguide.instrument')}</option><option value="onderwerp" selected>${uiText('daypanel.topic')}</option></select></label></div>
      <label class="field"><span>${uiText('uiBeheer.waarover')}</span><input name="about" maxlength="280"></label>
      <p class="small">${uiText('uiBeheer.eenPleinIsAlleenVoor')}</p>
      ${owners.length ? `<label class="field"><span>${uiText('uiBeheer.eersteModerator')}</span><select name="owner">${options(app.me?.id)}</select></label>`
        : `<p class="small" id="admPNoModerator">${uiText('uiBeheer.erIsNogGeenMuzikant')}</p>`}
      <div class="admrow"><button class="pri"${owners.length ? '' : ' disabled'}>${uiText('live.prepare')}</button></div></form></details>
    <section${prop.length?'':' hidden'}><h3>${uiText('uiBeheer.voorstellenVanMuzikanten')}${prop.length})</h3><div class="admgrid" id="admPProps">${prop.map(p => `<div class="admcard" data-plein="${p.id}"><h3>${esc(p.title)} <span class="admpill">${esc(p.kind)}</span></h3>
      ${p.about ? `<p>${esc(p.about)}</p>` : ''}<p class="small">${uiText('uiBeheer.eersteModerator2')} ${esc(mods(p))}</p>
      <div class="admrow"><button class="pri sm" data-papprove="${p.id}">${icon('check')} ${uiText('uiBeheer.goedkeuren')}</button><button class="sm" data-preject="${p.id}">${uiText('uiBeheer.afwijzen2')}</button></div></div>`).join('') || `<p class="small">${uiText('uiBeheer.geenOpenVoorstellen')}</p>`}</div></section>
    <section${live.length?'':' hidden'}><h3>${uiText('uiBeheer.pleinen')}${live.length})</h3><div class="admgrid" id="admPList">${live.map(p => p.kind==='cafe' ? cafeCard(p) : p.kind==='regio' ? `<div class="admcard"><h3>${esc(p.title)}</h3><button data-archive-plein="${p.id}">${uiText('uiBeheer.archiverenInCafe')}</button></div>` : `<div class="admcard${p.state === 'gesloten' ? '' : ' on'}" data-plein="${p.id}"><h3>${esc(p.title)} <span class="admpill">${esc(p.kind)}</span>${p.state === 'gesloten' ? ' <span class="admpill warn">gesloten</span>' : ''}${p.orphan ? ` <span class="admpill warn">${uiText('uiOverleg.geenModerator2')}</span>` : ''}</h3>
      ${p.about ? `<p>${esc(p.about)}</p>` : ''}<p class="small">${uiText('uiBeheer.moderatie')} ${esc(mods(p))}${p.slow ? ` · ${uiText('uiBeheer.langzaamSeconden', {n: p.slow})}` : ''}${p.offer_to ? ` · ${esc(planText('terms.pleinOffer', {name:p.offer_to}))}` : ''}</p>
      ${p.state === 'open' && owners.length ? `<form class="admrow" data-passign><label class="field"><span>${p.orphan ? uiText('uiBeheer.moderatorKiezen') : uiText('uiBeheer.moderatorenVervangenDoor')}</span><select name="moderator" required><option value="">${uiText('uiBeheer.kiesEenMuzikant')}</option>${options()}</select></label>
        <button class="sm${p.orphan ? ' pri' : ''}">${uiText('chart.assign')}</button></form>` : ''}
      <form class="admpedit" data-pedit hidden><label>${uiText('set.name')} <input name="title" maxlength="60" required value="${esc(p.title)}"></label>
        <label>${uiText('uiBeheer.waarover')} <textarea name="about" maxlength="280" rows="2">${esc(p.about ?? '')}</textarea></label>
        <div class="admrow"><button class="pri sm">${uiText('firstcard.save')}</button><button type="button" class="sm" data-pcancel>${uiText('firstsub.cancel')}</button></div></form>
        <div class="admrow"><button class="sm" data-pedit-open>${icon('pencil')} ${uiText('firstchannel.edit')}</button>
        <button class="sm" data-pstate="${p.state === 'gesloten' ? 'open' : 'gesloten'}">${p.state === 'gesloten' ? uiText('uiBeheer.weerOpenen') : uiText('uiBeheer.sluitenAlleenLezen')}</button></div></div>`).join('') || `<p class="small">${uiText('uiBeheer.nogGeenPleinen')}</p>`}</div></section>
    ${ui.paging(rows)}`;
  ui.bind(body);
  const f = $<HTMLFormElement>('admPlein');
  // The first day opens the starter set; the single form stays folded beside it.
  if (firstDay && !starter.length) (f.parentElement as HTMLDetailsElement).open=true;
  const sf = document.getElementById('admStarterForm') as HTMLFormElement | null;
  if (sf) sf.onsubmit = async e => {
    e.preventDefault();
    const btn = sf.querySelector('button')!;
    if (btn.disabled) return;
    btn.disabled = true;
    const x = await adm('POST', '/api/admin/pleinen/starter', { moderator: +(sf.elements.namedItem('owner') as HTMLSelectElement).value, pleinen: starter });
    btn.disabled = false;
    if (saved(x, uiText('firstStep.starterDone'))) drawPleinen(body);
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const v = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
    const kind = v('kind');
    const x = await adm('POST', '/api/admin/pleinen', { title: v('title'), kind, about: v('about'), moderator: +v('owner') });
    if (saved(x, uiText('beheer.prepared'))) drawPleinen(body);
  };
  body.onclick = async e => {
    const t = e.target as HTMLElement;
    const archive = t.closest<HTMLElement>('[data-archive-plein]');
    if (archive) {
      if (await modal({title:uiText('uiBeheer.archiverenInCafe2'), note:uiText('uiBeheer.deChatEnDeOnderwerpen'), ok:uiText('talk.archive')})) {
        if (saved(await adm('POST', `/api/admin/pleinen/${archive.dataset.archivePlein}/archive`, {}), 'Gearchiveerd in Café.')) drawPleinen(body);
      }
      return;
    }
    const ap = t.closest<HTMLElement>('[data-papprove]'), rj = t.closest<HTMLElement>('[data-preject]'), st = t.closest<HTMLElement>('[data-pstate]');
    if (ap) { if (saved(await adm('POST', `/api/admin/pleinen/${ap.dataset.papprove}`, { approve: true }), uiText('uiBeheer.goedgekeurdHetPleinIsOpen'))) drawPleinen(body); return }
    if (rj) {
      const note = await modal({ title: uiText('copy.reject'), icon: 'x', ok: uiText('uiLiedjes.afwijzen'), field: { label: uiText('uiBeheer.waaromDeBandZietDit') } });
      if (note === null) return;
      if (saved(await adm('POST', `/api/admin/pleinen/${rj.dataset.preject}`, { approve: false, note: note === '-' || note === true ? '' : note }), uiText('adminMsg.decline'))) drawPleinen(body);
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
    const cafe = (e.target as HTMLElement).closest<HTMLFormElement>('[data-cafe-mods]');
    if (cafe) {
      e.preventDefault();
      const add = +((cafe.elements.namedItem('add') as HTMLSelectElement | null)?.value || 0);
      const ids = [...cafe.querySelectorAll<HTMLInputElement>('[name=m]:checked')].map(x => +x.value).concat(add ? [add] : []);
      if (ids.length > 5) { toast(uiText('modr.tooMany'), 4000, 'shake'); return }
      if (saved(await adm('PUT', `/api/admin/pleinen/${cafe.closest<HTMLElement>('[data-cafe]')!.dataset.cafe}/moderators`, { members: ids }), uiText('modr.cafeSaved'))) drawPleinen(body);
      return;
    }
    const as = (e.target as HTMLElement).closest<HTMLFormElement>('[data-passign]');
    if (as) {
      e.preventDefault();
      const moderator = +(as.elements.namedItem('moderator') as HTMLSelectElement).value;
      if (moderator && saved(await adm('PUT', `/api/admin/pleinen/${as.closest<HTMLElement>('[data-plein]')!.dataset.plein}/owner`, { moderator }), uiText('uiBeheer.deNieuweModeratorBeheertHet'))) drawPleinen(body);
      return;
    }
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('[data-pedit]');
    if (!f) return;
    e.preventDefault();
    const id = f.closest<HTMLElement>('[data-plein]')!.dataset.plein;
    const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
    if (saved(await adm('PUT', `/api/admin/pleinen/${id}`, { title: v('title'), about: v('about') }), uiText('firstsub.saved'))) drawPleinen(body);
  };
}

// ---------- Ik → Account: becoming admin ----------
/** The "Beheer" box in Ik → Account (account.ts puts #aAdmin on the page). */
export function drawAdminBox() {
  const box = document.getElementById('aAdmin');
  if (!box || !app.me) return;
  const me = app.me;
  // Beheer itself is the header lock; this row only says it, or offers it.
  const html = me.admin ? row({ id: 'admin', label: uiText('firstday.admin'), value: `${icon('key')} ${uiText('uiBeheer.jeBentBeheerderVanDeze')}`, words: uiText('uiBeheer.beheerBeheerderAdmin') })
    : me.admin_offer ? row({ id: 'admin', label: uiText('uiBeheer.beheerderWorden'), value: uiText('uiBeheer.jijBentDeEersteOp'), open: true, words: uiText('uiBeheer.beheerBeheerderAdmin'),
      editor: `<div class="accountBox" id="admOffer"><b>${icon('key')} ${uiText('uiBeheer.jijBentDeEersteOp')}</b>
      <span class="small">${uiText('beheer.claimIntro', { cmd: '<code>akkoord admin claim</code>' })}</span>
      <div class="row"><button class="pri" data-adm="accept">${uiText('uiBeheer.maakMijBeheerder')}</button><button data-adm="decline">${uiText('common.notNow')}</button></div></div>` })
    : row({ id: 'admin', label: uiText('uiBeheer.beheerderVanDezeServerWorden'), more: uiText('set.open'), attrs: 'id="admClaim"', words: uiText('uiBeheer.beheerBeheerderAdminClaimCode'),
      editor: `<form class="accountBox" id="admClaimForm">
      <span class="small">${uiText('uiBeheer.draaiOpDeServer')} <code>akkoord admin claim</code> (of <code>make admin ARGS=claim</code>${uiText('uiBeheer.datGeeftEenCodeVan')}</span>
      <label for="admCode">${uiText('uiBeheer.beheerderscode')}</label><input id="admCode" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="20" required placeholder="K7QM-3XPA-H4KD">
      <div class="row"><button class="pri">${uiText('uiBeheer.beheerderWorden')}</button></div><span class="small" role="alert" id="admClaimMsg"></span></form>` });
  if (box.dataset.html === html) return;
  box.dataset.html = html; box.innerHTML = html;
  box.querySelector('[data-adm=accept]')?.addEventListener('click', () => offer(true));
  box.querySelector('[data-adm=decline]')?.addEventListener('click', () => offer(false));
  box.querySelector<HTMLFormElement>('#admClaimForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('admClaimMsg');
    let r = await api('POST', '/api/account/admin-claim', { code: $<HTMLInputElement>('admCode').value });
    if (r.status === 403 && r.j?.reauth) { if (!await reauth()) return; r = await api('POST', '/api/account/admin-claim', { code: $<HTMLInputElement>('admCode').value }) }
    if (!r.ok) { msg.textContent = r.status === 429 ? uiText('uiLanding.teVeelPogingenWachtEen') : uiText('uiBeheer.dieCodeKloptNietIs'); mascot('shake'); return }
    await becameAdmin();
  });
}

async function offer(accept: boolean) {
  let r = await api('POST', '/api/account/admin-offer', { accept });
  if (r.status === 403 && r.j?.reauth) { if (!await reauth()) return; r = await api('POST', '/api/account/admin-offer', { accept }) }
  if (!r.ok) { toast(uiText('firstsub.failed'), 5000, 'shake'); return }
  if (accept) await becameAdmin();
  else if (app.me) { app.me.admin_offer = false; drawAdminBox() }
}

async function becameAdmin() {
  toast(uiText('uiBeheer.jeBentNuBeheerderVan'), 6000, 'nod');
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
  gateBand(); // the same state hides the band's create and edit controls (bandgate.ts, S38)
  let el = document.getElementById('bandPausedBar');
  const p = app.me?.band_status, bar = moveBar(app.me as any);
  if (!p && !bar) { if (el) el.hidden = true; return }
  if (!el) { el = document.createElement('div'); el.id = 'bandPausedBar'; el.setAttribute('role', 'status'); $('inbox').after(el) }
  el.hidden = false;
  el.dataset.state = p?.state ?? 'move';
  el.innerHTML = p ? `${icon(p.state === 'grace' ? 'warn' : p.state === 'draft' ? 'pencil' : 'lock')}<span>${esc(bandStateText(p))}${p.note && p.reason !== 'shutdown' ? ` ${uiText('uiIk.berichtVanDeBeheerder')}${esc(p.note)}”` : ''}</span>${bar}` // shutdown: its notice is in the bar on top (about.ts)
    : `${icon('move')}${bar}`;
}

// The header button for admins (16 Dec): a lock icon
// left of search, with a count of what waits (requests, reports, held invites). Only for admins.
let admBtn: HTMLButtonElement | null = null;
// The admin channel includes our own saves. Do not replace a panel with
// unsaved fields, a search in progress or an open editing dialog.
function editingPanel(panel: HTMLElement) {
  if (document.querySelector('#admStateDlg[open],#admBadgeDlg[open],#admMachineDlg[open]') ||
      panel.querySelector('#admChain details[open],#admUpdates details[open],input:focus,select:focus,textarea:focus')) return true;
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
  if (!on_) { sequence++; ov=null; document.getElementById('admWrap')?.replaceChildren(); return }
  const panel = refresh && $('vAdmin')?.classList.contains('active') ? document.getElementById('admBody') : null;
  let n = 0;
  // An open Beheer (signed in afresh) refreshes from the overview; every
  // other page reads only the count, which needs no fresh sign-in.
  if (panel && ov) {
    const r = await api<Overview>('GET', '/api/admin', undefined, true);
    if (r.ok && panel.isConnected && $('vAdmin').classList.contains('active')) {
      ov = r.j;
      updateNavigation();
      if (!editingPanel(panel)) drawTab(); else refreshHeld(panel);
    }
    n = r.ok ? attentionCount(r.j) : 0;
  } else {
    const r = await api<{ count: number }>('GET', '/api/admin/badge', undefined, true);
    n = r.ok ? r.j.count : 0;
  }
  b.querySelector('.nb')?.remove();
  if (n) b.insertAdjacentHTML('beforeend', `<span class="nb" aria-hidden="true">${n > 99 ? '99+' : n}</span>`);
  b.setAttribute('aria-label', n ? `${uiText('firstday.admin')}: ${tn('menu.adminWaiting', n)}` : uiText('firstday.admin'));
  b.dataset.waiting = String(n);
}
export function initBeheer() {
  style();
  admBtn = Object.assign(document.createElement('button'), { id: 'admBtn', hidden: true, type: 'button' });
  admBtn.dataset.tip = uiText('uiBeheer.beheerVanDezeServerAanvragen');
  admBtn.setAttribute('aria-label', uiText('firstday.admin'));
  admBtn.innerHTML = icon('lock');
  (document.getElementById('srchBtn') ?? $('noticeBtn')).before(admBtn);
  admBtn.onclick = () => nav(sectionHome('/beheer'));
  addEventListener('popstate', () => void drawAdmBtn());
  setInterval(() => { if (!document.hidden) void drawAdmBtn() }, 60000);
  on('me', () => { drawPausedBar(); drawAdminBox(); void drawAdmBtn() });
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'admin') void drawAdmBtn(true);
    if (e.topic === 'band' || e.topic === 'security') refreshMe();
  });
}
