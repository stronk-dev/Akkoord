import { DESK } from './widths.ts';
import { billFromReaction } from './doublebill.ts';
import { serverProblem } from './serverproblem.ts';
import { localizeLabel, locale, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
import { t as tx } from './i18n.ts';
import { coffeeButton } from './coffee.ts';
import { offerTrial } from './trialinvite.ts';
import { viewSwitch, type Mode } from './regionmap.ts';
// The prikbord (Scene → Prikbord; DESIGN §10.9, UX §4v,
// docs/SOCIAL.md §8.1–8.2). Routes under Scene (sceneview.ts):
//
//   /scene/prikbord                  the board with filters and "Laat me weten"
//   /scene/prikbord/mijn             my band's posts and my own (renew, close)
//   /scene/prikbord/zoekopdrachten   my saved searches (pause, delete)
//   /scene/prikbord/nieuw?soort=…    placing a post
//   /scene/prikbord/{id}             one post: react, Interesse, the band's reactions, the person's interest
//   /scene/prikbord/{id}/bewerken
//
// Bands post, people are asked: a band post names the band; a person post
// names nobody until a band's Interesse is answered. The server decides who
// may do what and trims every answer (internal/server/prikbord.go); this file
// only draws and sends.

import { $, esc, api, app, toast, menu, here, type CtxItem, full, may, settings, setSetting, tier, musician, suggestedInstruments, owner } from './core.ts';
import { bindDraft, dropDraft, sceneOwner } from './drafts.ts';
import { bindComposer, sent } from './composer.ts';
import { deleteLater } from './undo.ts';
import { listOf } from './quorum.ts';
import { instOptions, instGroups } from './instpick.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { loadRegions, regionOptions, regionName, type Region } from './regions.ts';
import { openReport, blockPerson } from './report.ts';
import { choosePair, pairPath, type PairRes } from './gesprek.ts';
import { knowsHint, type Knows } from './repertoire.ts';

export type PrikRoute = { kind: 'prikbord'; view: 'board' | 'mine' | 'searches' | 'new' } | { kind: 'prikPost'; id: number; edit?: boolean };

export interface Post {
  id: number; kind: string; band?: number; band_name?: string; person?: boolean; commitments: string[]; instruments: string[]; region?: string; region_name?: string;
  genres: string[]; title?: string; text?: string; rhythm?: string; gigs?: number; trial?: string; visibility: string; federable: boolean;
  created_at: number; expires_at: number; closed_at?: number; outcome?: string;
  mine?: boolean; full?: boolean; open?: number; reacted?: boolean; interested?: boolean; mutual?: boolean; coffee?: number; space?: number; conv?: number;
}
interface Can { ok: boolean; code?: string; available_from?: string }
const boardReason = (c: Can) => serverProblem(c, 'board') ?? uiText('firstcard.notNow');
interface Board { posts: Post[]; can: Record<string, Can>; kinds: string[]; commitments: string[]; instruments: string[]; regions: Region[]; searches: number; searches_max: number; cap: number; days: number }
interface Reaction { band?: number; genres?: string[]; region_name?: string; id: number; member: number; who: string; text: string; state: string; space?: number; conv?: number; direct?: boolean; at: number; knows?: Knows }
interface Interest { id: number; state: string; region?: string; region_name?: string; genres: string[]; about?: Post; band?: string; who?: string; space?: number; conv?: number; at: number }
interface Hat { member: number; band: string; name: string; current: boolean }
interface Page { post: Post; cap: number; lid: boolean; reactions?: Reaction[]; interests?: Interest[]; hats?: Hat[]; about?: { id: number; title: string }[]; can: Record<string, Can> }
interface Search { id: number; kind: string; commitment: string; instrument: string; region: string; region_name?: string; genre: string; paused: boolean; created_at: number }

export const KIND: Record<string, string> = uiTable(() => ({ gezocht: uiText('landing.pinWanted'), beschikbaar: uiText('landing.pinAvail'), support: uiText('uiScene.supportOfCoHeadliner'), ruimte: uiText('uiScene.ruimteTeDelen'), teleen: uiText('uiScene.teLeen'), les: 'Les' }));
const KIND_SHORT: Record<string, string> = uiTable(() => ({ gezocht: uiText('landing.pinWanted'), beschikbaar: uiText('landing.pinAvail'), support: 'Support', ruimte: uiText('uiScene.ruimte'), teleen: uiText('uiScene.teLeen'), les: 'Les' }));
const KIND_HINT: Record<string, string> = uiTable(() => ({
  gezocht: uiText('uiScene.jullieBandZoektEenMuzikant'),
  beschikbaar: uiText('uiScene.jijZoektEenBandJe'),
  support: uiText('uiScene.jullieZoekenEenBandOm'),
  ruimte: uiText('uiScene.jullieOefenruimteDelenOfEen'),
  teleen: uiText('uiScene.spullenUitlenenOfLenenAlleen'),
  les: uiText('uiScene.lesGevenOfZoeken'),
}));
export const COMMIT: Record<string, [string, string]> = uiTable(() => ({
  vast: [uiText('uiScene.vastBandlid'), uiText('uiScene.voorDeLangeTermijn')],
  invaller: [uiText('firstday.sub'), uiText('uiScene.eenOfMeerOptredens')],
  project: [uiText('uiScene.project'), uiText('uiScene.eenOpnameOfEenShow')],
  jammen: [uiText('uiScene.jammen'), uiText('uiScene.zonderVerplichting')],
  sessie: [uiText('uiScene.eenAvondSamen'), uiText('uiScene.eenKeerSamenSpelenOfOpnemen')],
}));
const COLOR: Record<string, string> = { gezocht: 'var(--acc)', beschikbaar: '#1f8a70', support: '#7a5af5', ruimte: '#b7791f', teleen: '#3b6fb6', les: '#b23a8e' };

const go = (path: string) => { if (here() !== path) history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')) };
const back = (href: string, label: string) => `<a class="sm btn tkback" href="${href}" aria-label="${esc(label)}">${icon('back')}</a>`;
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);

/** Parse a /scene/prikbord… path (null: not the prikbord). */
export function prikRoute(p: string): PrikRoute | null {
  let m: RegExpExecArray | null;
  if ((m = /^\/scene\/spelen\/(support|wil-spelen)(\/nieuw)?\/?$/.exec(p))) return {kind: 'prikbord', view: m[2] ? 'new' : 'board'};
  if ((m = /^\/scene\/spelen\/bericht\/(\d+)(\/bewerken)?\/?$/.exec(p))) return {kind:'prikPost', id:+m[1], edit:!!m[2]};
  if (/^\/scene\/prikbord\/?$/.test(p)) return { kind: 'prikbord', view: 'board' };
  if (/^\/scene\/prikbord\/mijn\/?$/.test(p)) return { kind: 'prikbord', view: 'mine' };
  if (/^\/scene\/prikbord\/zoekopdrachten\/?$/.test(p)) return { kind: 'prikbord', view: 'searches' };
  if (/^\/scene\/prikbord\/nieuw\/?$/.test(p)) return { kind: 'prikbord', view: 'new' };
  if ((m = /^\/scene\/prikbord\/(\d+)(\/bewerken)?\/?$/.exec(p))) return { kind: 'prikPost', id: +m[1], edit: !!m[2] };
  return null;
}

const CSS = `
.pkwrap{display:grid;gap:12px;align-content:start;max-width:860px;width:100%}
.pkintro{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.pkintro p{margin:0;flex:1 1 320px}
.pkintro .row{flex:none}
.pkfilters{display:grid;gap:8px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--card)}
.pkfrow{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.pkfrow .lbl{font-size:12px;color:var(--mut);min-width:62px}
.pkfrow button{min-height:32px;padding:0 10px;font-size:13px}
.pkfrow button[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:var(--bg)}
.pkfrow select,.pkfrow input{min-height:34px;font-size:14px}
.pkfrow input{width:130px}
.pkfrow .sp{flex:1}
.pkfilters[hidden]{display:none}
.pksum{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center}
.pksum .sp{flex:1}
.pksumchip{display:inline-flex;align-items:center;gap:6px;min-height:34px;border-radius:999px;padding:0 14px;font-size:13.5px;max-width:100%}
.pksumchip>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pksumchip u{text-decoration:none;color:var(--accent-text);font-weight:600}
.pksumchip[aria-expanded=true]{border-color:var(--ink)}
.pklist{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.pkcard{--k:var(--acc);display:grid;gap:6px;border:1px solid var(--line);border-left:4px solid var(--k);border-radius:12px;padding:11px 14px;background:var(--bg);color:inherit;text-decoration:none;min-width:0}
.pklist.pinboard{background:radial-gradient(var(--line) 1px,transparent 1.5px) 0 0/9px 9px, color-mix(in srgb,#bd8046 11%,var(--bg));border-radius:16px;padding:14px;gap:16px;grid-template-columns:repeat(auto-fill,minmax(min(100%,242px),1fr))}
.pinboard>li{min-width:0}
.pinboard .pkcard{height:100%;position:relative;padding:23px 14px 14px;display:flex;flex-direction:column;gap:10px;background:color-mix(in srgb,var(--k) 7%,var(--bg));border-left-width:1px;border-top:3px solid var(--k);border-radius:3px 3px 10px 3px;box-shadow:0 3px 6px #0002}
.pinboard .pkcard::before{content:'';position:absolute;top:6px;left:calc(50% - 5px);width:10px;height:10px;border-radius:50%;background:var(--k);box-shadow:inset 2px 2px 2px #fff6,1px 2px 2px #0004}
.pinboard .pkcard .pktext{-webkit-line-clamp:5}
.pinboard .pkfoot{margin-top:auto;border-top:1px solid var(--line);padding-top:8px}
.pinboard .pktop{flex-wrap:wrap}
.pinboard .pkcard :is(.pkby,.pktitle){overflow-wrap:anywhere;white-space:normal}
a.pkcard:hover{border-color:var(--mut);border-left-color:var(--k)}
.pkcard.closed{opacity:.72}
.pktop{display:flex;gap:6px 10px;align-items:baseline;flex-wrap:wrap}
.pkkind{font-size:11px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:color-mix(in srgb,var(--k) 70%,var(--ink))}
.pktitle{font-family:Archivo,Inter,sans-serif;font-weight:700;font-size:17px;line-height:1.2;overflow-wrap:anywhere}
.pkby{font-size:13px;color:var(--mut)}
.pkby a{color:inherit}
.pkpills{display:flex;flex-wrap:wrap;gap:4px}
.pkpill{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line);border-radius:999px;padding:1px 9px;font-size:12px;white-space:nowrap;line-height:1.6}
.pkpill .ic{width:12px;height:12px}
.pkpill.c{background:color-mix(in srgb,var(--k) 13%,var(--bg));border-color:color-mix(in srgb,var(--k) 30%,var(--line));font-weight:600}
.pkexp{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:2px 12px;margin:2px 0 0;font-size:13.5px}
.pkexp dt{color:var(--mut)}.pkexp dd{margin:0;overflow-wrap:anywhere}
.pktext{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px}
.pkcard .pktext{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.pkfoot{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;color:var(--mut);align-items:center}
.pkfoot .st{font-weight:600;color:var(--ink)}
.pkfoot .st.full,.pkfoot .st.gone{color:var(--accent-text)}
.pkfoot .st.ok{color:#1f8a70}
.pkpost{max-width:720px}
.pkpost .pkcard{padding:14px 16px}
.pkpost .pktitle{font-size:21px}
.pksec{border:1px solid var(--line);border-radius:12px;padding:12px 14px;background:var(--card);display:grid;gap:8px;max-width:720px}
.pksec h3{margin:0;font-size:15px;display:flex;gap:6px;align-items:center}
.pksec h3 .ic{width:16px;height:16px;color:var(--mut)}
.pksec p{margin:0}
.pksec textarea{width:100%;resize:vertical;min-height:84px}
.pkitems{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.pkitems>li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 10px;align-items:start;border:1px solid var(--line);border-radius:10px;padding:9px 11px;background:var(--bg)}
.pkitems>li .acts{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.pkitems>li p{margin:2px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.pkitems>li.done{border-color:color-mix(in srgb,#1f8a70 45%,var(--line))}
.pkabout{border-left:3px solid var(--line);padding-left:9px;margin-top:4px;display:grid;gap:3px}
.pkowner{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.pkcount{font-size:12px;color:var(--mut);font-weight:500}
.form.pkform{max-width:none;padding-bottom:24px}
/* The kind picker: six equal cells in one row, a clean 3×2 grid on a phone (never a crooked wrap). */
.pkform .seg{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));justify-self:stretch}
.pkform .seg button{min-width:0;padding-inline:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pkfam{display:grid;gap:4px;margin-top:6px}.pkfam>.small{color:var(--mut)}
.pkinst{display:grid;grid-template-columns:repeat(auto-fill,minmax(122px,1fr));gap:6px}
.pkinst label{display:flex;gap:6px;align-items:center;border:1px solid var(--line);border-radius:9px;padding:5px 8px;font-size:14px;cursor:pointer;background:var(--bg)}
.pkinst label:has(input:checked){border-color:var(--ink);background:var(--card);font-weight:600}
.pkinst input{margin:0}
.pknote{border-left:3px solid var(--sup);padding:2px 0 2px 10px;font-size:13px;color:var(--mut)}
.pkexpect{border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:grid;gap:10px}
.pkexpect legend{font-size:13px;color:var(--mut);padding:0 4px}
.pkempty{display:grid;justify-items:start;gap:8px;border:1px dashed var(--line);border-radius:12px;padding:16px}
.pkempty p{margin:0}
@media (max-width:700px){
  .pkform .seg{grid-template-columns:repeat(3,minmax(0,1fr))}
  .pkform .seg button{min-height:38px}
  .pkfilters{padding:8px 10px;gap:6px}
  .pkfrow .lbl{display:none}
  .pkfrow[role=group]{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;margin:0 -10px;padding:0 10px}
  .pkfrow[role=group]::-webkit-scrollbar{display:none}
  .pkfrow[role=group] button{flex:none}
  .pkfrow select,.pkfrow input{flex:1 1 40%;width:auto;min-width:0}
  .pkfrow .sp{display:none}
  .pksum #pkSave{flex:1 1 100%}
  .pkitems>li{grid-template-columns:minmax(0,1fr)}
  .pkitems>li .acts{justify-content:flex-start}
  .pkpost .pktitle{font-size:19px}
}
`;
function css() {
  if (document.getElementById('prikCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'prikCss', textContent: CSS }));
}

// ---------- shared bits ----------

const daysLeft = (p: Post) => Math.ceil((p.expires_at - now()) / DAY);
function stateLine(p: Post): string {
  if (p.closed_at) return `<span class="st">${p.outcome === 'gevonden' ? uiText('firstsub.found') : uiText('firstsub.stop')}</span>`;
  const d = daysLeft(p);
  if (d <= 0) return `<span class="st gone">${uiText('uiOpnames.verlopen')}</span>`;
  return d === 1 ? 'Verloopt morgen' : `${uiText('uiOpnames.nog')} ${d} dagen`;
}
const posted = (p: Post) => new Date(p.created_at * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

/** "Gezocht: basgitaar" (as the server's PostTitle). */
export function postTitle(p: Post): string {
  const what = (p.kind === 'gezocht' || p.kind === 'beschikbaar') ? p.instruments.join(', ') : (p.title || p.instruments.join(', '));
  return what ? `${KIND[p.kind]}: ${what}` : KIND[p.kind];
}
function byLine(p: Post, link: boolean): string {
  if (p.band) return p.mine ? `${icon('users')} ${esc(p.band_name)} (jullie band)` : link ? `${icon('users')} <a href="/scene/bands/${p.band}">${esc(p.band_name)}</a>` : `${icon('users')} ${esc(p.band_name)}`;
  return p.mine ? `${icon('user')} ${uiText('uiScene.jouwBerichtZonderNaam')}` : `${icon('user')} ${uiText('uiScene.eenMuzikant')} <span class="small">${uiText('uiScene.naamVolgtAlsJullieAllebei')}</span>`;
}
function pills(p: Post): string {
  return `<div class="pkpills">${p.commitments.map(c => `<span class="pkpill c">${esc(COMMIT[c]?.[0] ?? c)}</span>`).join('')}
    ${p.instruments.length && p.title && p.kind !== 'gezocht' && p.kind !== 'beschikbaar' ? p.instruments.map(i => `<span class="pkpill">${esc(i)}</span>`).join('') : ''}
    ${p.region_name ? `<span class="pkpill">${icon('globe')}${esc(p.region_name)}</span>` : ''}${p.genres.map(g => `<span class="pkpill">${esc(g)}</span>`).join('')}</div>`;
}
function expect(p: Post): string {
  if (p.kind !== 'gezocht' || !p.rhythm) return '';
  return `<dl class="pkexp"><dt>${uiText('uiOpnames.repetities')}</dt><dd>${esc(p.rhythm)}</dd>${p.gigs ? `<dt>${uiText('firstday.gigs')}</dt><dd>${uiText('uiScene.ongeveerPerJaar', { count: p.gigs })}</dd>` : ''}${p.trial ? `<dt>${uiText('uiScene.proefrepetitie')}</dt><dd>${esc(p.trial)}</dd>` : ''}</dl>`;
}
function status(p: Post): string {
  const bits: string[] = [];
  if (p.mine && p.band && !p.closed_at) bits.push(p.full ? `<span class="st full">${tn('uiScene.volReactiesOpen', p.open ?? 0)}</span>` : p.open ? `<span class="st">${tn('uiScene.reactiesOpen', p.open)}</span>` : '');
  if (!p.mine && p.band && p.full && !p.reacted) bits.push(`<span class="st full">${uiText('uiScene.vol2')}</span>`);
  if (p.reacted) bits.push(p.space ? `<span class="st ok">${uiText('uiScene.kennismakingGeopend')}</span>` : `<span class="st">${uiText('uiScene.jeReageerde')}</span>`);
  if (p.interested) bits.push(p.mutual ? `<span class="st ok">${uiText('uiScene.wederzijdseInteresse')}</span>` : `<span class="st">${uiText('uiScene.interesseGestuurd')}</span>`);
  return bits.filter(Boolean).join('');
}

const shortTerm = (c: string) => c === 'jammen' || c === 'sessie';
const sectionOf = (p: Post) => p.kind === 'support' ? 'support' : p.commitments.some(shortTerm) ? 'wil-spelen' : '';
const postLink = (p: Post) => (sectionOf(p) ? '/scene/spelen/bericht/' : '/scene/prikbord/') + p.id;
const section = () => here().startsWith('/scene/spelen/support') ? 'support' : here().startsWith('/scene/spelen/wil-spelen') ? 'wil-spelen' : '';
const eveningLinks = () => `<nav class="row small" aria-label="${tx('publish.adHere')}"><b>${tx('landing.ss1H')}</b><a href="/scene/spelen/support">${uiText('uiScene.gezochtVoorEenAvond')}</a><a href="/scene/spelen/wil-spelen">${uiText('uiScene.wilSpelen')}</a></nav>`;

/** A post as a card (a link in lists; the page draws it without the link). */
function card(p: Post, link = true): string {
  const tag = link ? 'a' : 'article';
  return `<${tag} class="pkcard${p.closed_at || daysLeft(p) <= 0 ? ' closed' : ''}"${link ? ` href="${postLink(p)}"` : ''} data-post="${p.id}" style="--k:${COLOR[p.kind] ?? 'var(--acc)'}">
    <div class="pktop"><span class="pkkind">${esc(KIND_SHORT[p.kind] ?? p.kind)}</span><span class="pkby">${byLine(p, !link)}</span></div>
    <div class="pktitle">${esc(postTitle(p).replace(/^[^:]+: /, ''))}</div>
    ${pills(p)}${expect(p)}${p.text ? `<p class="pktext">${esc(p.text)}</p>` : ''}
    ${link && sectionOf(p) && !p.mine && !p.full && !p.reacted && !p.interested ? `<b class="small">${p.kind === 'support' && may('beheer') ? uiText('uiScene.wijWillenWel') : p.person && full() ? uiText('uiScene.interesse') : uiText('set.view')}</b>` : ''}
    <div class="pkfoot">${status(p)}<span>${stateLine(p)}</span><span>${uiText('uiScene.geplaatst', { when: esc(posted(p)) })}</span></div></${tag}>`;
}

const errMsg = (r: { status: number; j: any }, fallback: string) => serverProblem(r.j, 'board') ?? (r.status === 429 ? uiText('uiScene.evenRustigAanDatLukt') : fallback);

// ---------- the board ----------

/** The view the board opens in until a member picks one (band leader, 20 Dec 2026):
 *  the board on a wide screen, the list on a phone. */
export const PRIKBORD_VIEW = (): Mode => matchMedia(DESK).matches ? 'bord' : 'lijst';
const BLANK = { kind: '', commitment: '', instrument: '', region: '', genre: '' };
/** The filters: the account's last choice (J42), read again whenever the board is opened. */
const filter = { ...BLANK };
function keptFilter(): typeof BLANK {
  const k: Record<string, unknown> = settings.prikFilter ?? {}, f = { ...BLANK };
  for (const key of Object.keys(f) as (keyof typeof BLANK)[]) if (typeof k[key] === 'string') f[key] = (k[key] as string).slice(0, 60);
  if (f.kind && !Object.hasOwn(KIND, f.kind)) f.kind = '';
  return f;
}
const keepFilter = () => { if (!section()) setSetting('prikFilter', { ...filter }) };
let lastBoard: Board | null = null;
let filtersOpen = false; // the three filter rows fold into one summary line (U65)

/** The filters in one line: "Gezocht · basgitaar · Utrecht e.o." ('' when none). */
function filterSummary() {
  return [filter.kind ? KIND_SHORT[filter.kind] ?? filter.kind : '', filter.commitment ? COMMIT[filter.commitment]?.[0] ?? filter.commitment : '',
    filter.instrument, filter.region ? regionName(filter.region) || filter.region : '', filter.genre].filter(Boolean).join(' · ');
}

/** Draw a prikbord route into Scene's pane. */
export async function showPrikbord(main: HTMLElement, r: PrikRoute) {
  css();
  if (r.kind === 'prikPost') return r.edit ? showForm(main, r.id) : showPost(main, r.id);
  if (r.view === 'mine') return showMine(main);
  if (r.view === 'searches') return showSearches(main);
  if (r.view === 'new') return showForm(main, 0);
  Object.assign(filter, section() ? BLANK : keptFilter());
  if (filter.kind === 'support') filter.kind = '';
  if (shortTerm(filter.commitment)) filter.commitment = '';
  if (section() === 'support') filter.kind = 'support';
  if (section()) {
    const region = settings.agendaFilter?.region;
    if (typeof region === 'string') filter.region = region;
    return showBoard(main);
  }
  // A link's ?soort= sets the kind for this visit and keeps the other filters.
  const kind = new URLSearchParams(location.search).get('soort');
  if (kind === 'support') return go('/scene/spelen/support');
  if (kind && Object.hasOwn(KIND, kind)) { filter.kind = kind; if (kind !== 'gezocht' && kind !== 'beschikbaar') filter.commitment = '' }
  return showBoard(main);
}

function query() {
  const q = new URLSearchParams({section: section() || 'prikbord'});
  for (const [k, v] of Object.entries(filter)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? '?' + s : '';
}

function placeMenu(b: Board): CtxItem[] {
  const items: CtxItem[] = [];
  const reasons = new Set<string>();
  for (const k of b.kinds) {
    // Gezocht voor een avond follows Gezocht's young-band rule (leader, 24 Dec): its own can, its own date.
    const who = k === 'beschikbaar' || k === 'gezocht' ? b.can[k] : k === 'support' ? (b.can.avond ?? b.can.band) : k === 'ruimte' ? b.can.band : (b.can.band.ok ? b.can.band : b.can.person);
    const reason = !who.ok && boardReason(who);
    if (reason && !reasons.has(reason)) {
      reasons.add(reason);
      items.push({ label: reason, off:true, run: () => {} });
    }
    // Gezocht voor een avond (W40, A1 4F): a band asks for or offers an evening where bands put their notes; it lives on Uitagenda's list.
    if (k === 'support') { items.push({ label: uiText('uiScene.gezochtVoorEenAvond'), icon: 'users', hint: who.ok ? KIND_HINT[k] : undefined, off: !who.ok, run: () => go('/scene/spelen/support/nieuw') }); continue }
    items.push({ label: KIND[k], icon: k === 'beschikbaar' ? 'user' : 'users', hint: who.ok ? KIND_HINT[k] : undefined, off: !who.ok, run: () => go(`/scene/prikbord/nieuw?soort=${k}`) });
  }
  return items;
}

async function showBoard(main: HTMLElement, pre?: Board) {
  const area = section(), support = area === 'support';
  const label = support ? uiText('uiScene.gezochtVoorEenAvond') : area ? uiText('uiScene.wilSpelen') : uiText('landing.ss2H');
  document.title = label + ' · Akkoord';
  main.innerHTML = `<header>${area ? back(full() ? '/scene/spelen' : '/scene/prikbord', uiText('venue.back')) : icon('flag')}<h2>${label}</h2><span class="sp"></span>
      <span class="tkacts"><button class="sm pri caret" id="pkPlace" aria-haspopup="menu">${icon('plus')}<span> ${uiText('firstchannel.post')}</span></button></span></header>
    <div class="pkwrap" id="pkBoard"><p class="small">${uiText('firstguide.loading')}</p></div>`;
  // Uitagenda has one destination. Its first tap must already work while
  // the list is loading. Only the general menu needs the board's choices.
  lastBoard = null;
  const wrap = $('pkBoard'), place = $('pkPlace');
  if (area) {
    place.removeAttribute('aria-haspopup'); place.classList.remove('caret'); // one destination, no menu
    if (support && !may('beheer')) place.hidden = true;
    place.onclick = () => go(`/scene/spelen/${area}/nieuw`);
  } else place.hidden = true;
  const [r] = await Promise.all([pre ? { ok: true, status: 200, j: pre } : api<Board>('GET', '/api/prikbord' + query()), loadRegions()]);
  if (!wrap.isConnected || area !== section()) return;
  if (!r.ok) { wrap.innerHTML = `<p>${r.status === 403 ? uiText('uiScene.hetPrikbordIsErVoor') : uiText('firstday.load')}</p>`; return }
  const b = lastBoard = r.j;
  if (!area) {
    place.onclick = e => menu(e.currentTarget as HTMLElement, placeMenu(b), uiText('firstchannel.post'), 'end');
    place.hidden = false;
  }
  const chip = (group: string, v: string, label: string) => `<button type="button" data-f="${group}" data-v="${v}" aria-pressed="${(filter as Record<string, string>)[group] === v}">${esc(label)}</button>`;
  const showCommit = !filter.kind || filter.kind === 'gezocht' || filter.kind === 'beschikbaar';
  const anyFilter = Object.entries(filter).some(([k,v]) => v && !(support && k === 'kind'));
  const commits = b.commitments.filter(c => shortTerm(c) === !!area);
  const blocked = Object.values(b.can).find(c => c.code === 'frozen');
  wrap.innerHTML = `<div class="pkintro">${area ? `<p class="small">${support ? uiText('uiScene.eenVoorprogrammaOfSamenDe') : uiText('uiScene.vindIemandVoorEenJam')}</p>` : `${eveningLinks()}<p class="small">${uiText('uiScene.bandsZoekenMuzikantenMuzikantenZoeken')} ${b.days} ${uiText('uiScene.dagenEenBandNoemtZijn')}</p>`}
      <div class="row"><a class="btn sm" href="/scene/prikbord/mijn" id="pkMine">${icon('list')} ${uiText('uiBand.vanMij')}</a><a class="btn sm" href="/scene/prikbord/zoekopdrachten" id="pkSearchesLink">${icon('bell')} ${uiText('uiScene.zoekopdrachten')} <span class="pkcount">${b.searches}/${b.searches_max}</span></a></div></div>
    ${blocked ? `<p class="pknote" id="pkWhy">${esc(boardReason(blocked))}</p>` : ''}
    <div class="pksum" id="pkSum"><button type="button" class="pksumchip" id="pkSumBtn" aria-expanded="${filtersOpen}" aria-controls="pkFilters">${icon('sliders')}<span>${esc(filterSummary() || uiText('uiScene.alleBerichten'))}</span><u>${filtersOpen ? tx('runband.finish') : uiText('set.change')}</u></button>
      ${anyFilter ? `<button type="button" class="sm" id="pkClear">${icon('x')} ${uiText('firstday.erase')}</button>` : ''}<span class="sp"></span>
      <button type="button" id="pkSave" ${support || (area ? shortTerm(filter.commitment) : anyFilter) ? '' : 'disabled '}data-tip="${esc(b.can.search.ok ? uiText('uiScene.bewaarDezeFiltersJeKrijgt') : boardReason(b.can.search))}">${icon('bell')} ${uiText('uiScene.laatMeWeten')}</button></div>
    <form class="pkfilters" id="pkFilters" aria-label="${uiAttribute('uiOpnames.filters')}" onsubmit="return false"${filtersOpen ? '' : ' hidden'}>
      ${support ? '' : `<div class="pkfrow" role="group" aria-label="${uiAttribute('firstday.type')}"><span class="lbl">${uiText('firstday.type')}</span>${chip('kind', '', uiText('talk.all'))}${b.kinds.filter(k => area ? k === 'gezocht' || k === 'beschikbaar' : k !== 'support').map(k => chip('kind', k, KIND_SHORT[k])).join('')}</div>`}
      ${showCommit ? `<div class="pkfrow" role="group" aria-label="${uiAttribute('uiScene.vorm')}"><span class="lbl">${uiText('uiScene.vorm')}</span>${chip('commitment', '', uiText('uiScene.elkeVorm'))}${commits.map(c => chip('commitment', c, COMMIT[c][0])).join('')}</div>` : ''}
      <div class="pkfrow"><span class="lbl">${uiText('uiScene.watEnWaar')}</span>
        <select name="instrument" aria-label="${uiAttribute('firstguide.instrument')}"><option value="">${uiText('uiScene.elkInstrument')}</option>${instOptions(b.instruments, filter.instrument)}</select>
        <select name="region" aria-label="${uiAttribute('firstsub.region')}">${regionOptions(filter.region, uiText('firstguide.anywhere'))}</select>
        <input name="genre" placeholder="${uiAttribute('uiScene.genre')}" aria-label="${uiAttribute('uiScene.genre')}" maxlength="30" value="${esc(filter.genre)}"></div>
    </form>
    <div id="pkViews"></div><ul class="pklist" id="pkList"></ul>
    ${b.posts.length ? '' : `<div class="pkempty" id="pkEmpty"><p><b>${anyFilter ? uiText('uiScene.nietsMetDezeFilters') : area ? uiText('uiScene.nogGeenOproepen') : uiText('uiScene.nogNietsOpHetPrikbord')}</b></p>
      <p class="small">${anyFilter ? `${uiText('uiScene.bewaarZeMet')} <i>${uiText('uiScene.laatMeWeten')}</i>${uiText('uiScene.danHoorJeHetAls')}` : support ? uiText('uiScene.eenBandKanOokVia') : area ? uiText('uiScene.plaatsZelfEenOproepOm') : uiText('uiScene.plaatsHetEersteBerichtEen')}</p></div>`}`;
  viewSwitch($('pkViews'), b.posts, (mode, region) => {
    const list = $('pkList');
    list.classList.toggle('pinboard', mode === 'bord');
    list.innerHTML = b.posts.filter(p => !region || p.region === region).map(p => `<li>${card(p)}</li>`).join('');
  }, { board: true, memo: 'prikView', start: PRIKBORD_VIEW() });
  const form = $<HTMLFormElement>('pkFilters');
  $('pkSumBtn').onclick = () => {
    filtersOpen = !filtersOpen;
    form.hidden = !filtersOpen;
    const b = $('pkSumBtn');
    b.setAttribute('aria-expanded', String(filtersOpen));
    b.querySelector('u')!.textContent = filtersOpen ? tx('runband.finish') : uiText('set.change');
  };
  const clear = document.getElementById('pkClear');
  if (clear) clear.onclick = () => { Object.assign(filter, BLANK); if (support) filter.kind = 'support'; keepFilter(); showBoard(main) };
  form.onclick = e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-f]');
    if (!t) return;
    (filter as Record<string, string>)[t.dataset.f!] = t.dataset.v!;
    if (t.dataset.f === 'kind' && t.dataset.v !== 'gezocht' && t.dataset.v !== 'beschikbaar' && t.dataset.v !== '') filter.commitment = '';
    keepFilter();
    const url = new URL(location.href);
    url.searchParams.delete('soort');
    history.replaceState(history.state,'',url);
    showBoard(main);
  };
  form.onchange = e => {
    const t = e.target as HTMLInputElement;
    if (t.name in filter) { (filter as Record<string, string>)[t.name] = t.value.trim(); keepFilter(); showBoard(main) }
  };
  $('pkSave').onclick = async () => {
    if (!b.can.search.ok) { toast(boardReason(b.can.search), 6000, 'shake'); return }
    const s = await api<Search>('POST', '/api/prikbord-searches', filter);
    if (s.ok) toast(uiText('uiScene.bewaardKomtErEenNieuw'), 6000, 'nod');
    else toast(s.j?.already ? uiText('uiScene.dezeZoekopdrachtHadJeAl') : s.status === 409 ? `${uiText('uiScene.jeHebtErAl')} ${b.searches_max}${uiText('uiScene.haalErEerstEenWeg')}` : errMsg(s, uiText('firstchannel.saveError')), 6000, 'shake');
    if (s.ok) showBoard(main);
  };
}

// ---------- live (W39) ----------
// R10 on the Prikbord: a new or closed post (prikbord.go boardChanged, a bare
// ping) and a reaction or Interesse on her own post (its notices ping) show
// without leaving the page. The page is redrawn only when what it shows
// changed, never while someone types in it; keepview.ts keeps focus, scroll
// and what was opened. Band → Leden's own posts follow the same way.
let liveT = 0;
onLive(e => {
  if (e.type !== 'changed' || (e.topic !== 'prikbord' && e.topic !== 'notices')) return;
  clearTimeout(liveT);
  liveT = window.setTimeout(() => void prikLive(e.topic === 'prikbord'), 300);
});
async function prikLive(board: boolean) {
  const leden = document.getElementById('lnPrikbord');
  if (leden?.isConnected && !leden.closest('[hidden]')) void ledenPrikbord(leden);
  const main = document.getElementById('scMain');
  if (!main || !document.getElementById('vScene')?.classList.contains('active')) return;
  if ((document.activeElement as HTMLElement | null)?.closest('#scMain form')) return; // typing: their next step decides
  const r = prikRoute(here());
  if (r?.kind === 'prikPost' && !r.edit && cur?.post.id === r.id && document.getElementById('pkPost')) {
    const was = JSON.stringify(cur);
    const now = await api<Page>('GET', `/api/prikbord/${r.id}`, undefined, true);
    if (main.isConnected && prikRoute(here())?.kind === 'prikPost' && (!now.ok || JSON.stringify(now.j) !== was)) await showPost(main, r.id);
    return;
  }
  if (r?.kind !== 'prikbord') return;
  if (r.view === 'mine' && document.getElementById('pkMineList')) { await showMine(main); return }
  if (r.view !== 'board' || !board || !lastBoard || !document.getElementById('pkList')) return;
  const was = JSON.stringify(lastBoard), area = section();
  const now = await api<Board>('GET', '/api/prikbord' + query(), undefined, true);
  if (now.ok && main.isConnected && area === section() && document.getElementById('pkList') && JSON.stringify(now.j) !== was) await showBoard(main, now.j);
}

// ---------- my posts ----------

async function showMine(main: HTMLElement) {
  document.title = uiText('uiScene.vanMijPrikbordAkkoord');
  const r = await api<Post[]>('GET', '/api/prikbord/mine');
  const ps = r.ok ? r.j : [];
  const band = ps.filter(p => p.band), own = ps.filter(p => !p.band);
  const list = (xs: Post[]) => `<ul class="pklist">${xs.map(p => `<li>${card(p)}</li>`).join('')}</ul>`;
  main.innerHTML = `<header>${back('/scene/prikbord', uiText('uiScene.terugNaarHetPrikbord'))}${icon('list')}<h2>${uiText('uiBand.vanMij')}</h2></header>
    <div class="pkwrap" id="pkMineList">
      ${full() ? `<h3>${esc(app.me?.workspace.name ?? uiText('firstsub.band'))}</h3>
      ${band.length ? list(band) : `<p class="small">${uiText('uiScene.jullieBandHeeftNogNiets')}${may('beheer') ? ` <a href="/scene/prikbord/nieuw?soort=gezocht">${uiText('uiScene.gezochtPlaatsen')}</a>` : ''}</p>`}` : ''}
      <h3>${uiText('uiBand.jij')}</h3>
      ${own.length ? list(own) : `<p class="small">${uiText('uiScene.jeHebtZelfNogNiets')} <a href="/scene/prikbord/nieuw?soort=beschikbaar">${uiText('firstchannel.offering')}</a></p>`}
    </div>`;
}

// ---------- saved searches ----------

export function describeSearch(x: { kind: string; commitment: string; instrument: string; region_name?: string; region: string; genre: string }): string {
  const parts = [x.kind ? KIND[x.kind] : uiText('uiScene.alleBerichten'), x.commitment ? COMMIT[x.commitment]?.[0] : '', x.instrument, x.region_name || x.region, x.genre].filter(Boolean);
  return parts.join(' · ');
}

async function showSearches(main: HTMLElement) {
  document.title = 'Zoekopdrachten · Prikbord · Akkoord';
  const r = await api<{ searches: Search[]; max: number }>('GET', '/api/prikbord-searches');
  const xs = r.ok ? r.j.searches : [], max = r.ok ? r.j.max : 5;
  main.innerHTML = `<header>${back('/scene/prikbord', uiText('uiScene.terugNaarHetPrikbord'))}${icon('bell')}<h2>${uiText('uiScene.zoekopdrachten')}</h2></header>
    <div class="pkwrap" id="pkSearches">
      <p class="small">${uiText('uiScene.eenBewaardeZoekopdrachtWachtOp')} ${max}.</p>
      ${xs.length ? `<ul class="pkitems">${xs.map(x => `<li data-search="${x.id}"><div><b>${esc(describeSearch(x))}</b>${x.paused ? ' <span class="small">(gepauzeerd)</span>' : ''}<br><span class="small">${uiText('uiAgenda.sinds')} ${esc(new Date(x.created_at * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long' }))}</span></div>
        <span class="acts"><button class="sm" data-pause="${x.id}" data-on="${x.paused ? 0 : 1}">${icon(x.paused ? 'play' : 'pause')} ${x.paused ? 'Hervatten' : uiText('learn.pause')}</button>
        <button class="sm" data-del="${x.id}" aria-label="${uiAttribute('firstday.delete')}">${icon('x')} ${uiText('firstday.delete')}</button></span></li>`).join('')}</ul>`
        : `<div class="pkempty"><p><b>${uiText('uiScene.nogGeenZoekopdrachten')}</b></p><p class="small">${uiText('uiScene.kiesFiltersOpHetPrikbord')} <i>${uiText('uiScene.laatMeWeten')}</i>.</p><a class="btn sm" href="/scene/prikbord">${uiText('firstchannel.goBoard')}</a></div>`}
    </div>`;
  $('pkSearches').onclick = async e => {
    const t = e.target as HTMLElement, p = t.closest<HTMLElement>('[data-pause]'), d = t.closest<HTMLElement>('[data-del]');
    if (p) { await api('PUT', `/api/prikbord-searches/${p.dataset.pause}`, { paused: p.dataset.on === '1' }); showSearches(main) }
    if (d) { await api('DELETE', `/api/prikbord-searches/${d.dataset.del}`); toast(uiText('musicMsg.deleted'), 3000, 'nod'); showSearches(main) }
  };
}

// ---------- one post ----------

let cur: Page | null = null;

async function showPost(main: HTMLElement, id: number) {
  const r = await api<Page>('GET', `/api/prikbord/${id}`, undefined, true);
  if (!r.ok) {
    main.innerHTML = `<header>${back('/scene/prikbord', uiText('uiScene.terugNaarHetPrikbord'))}<h2>${uiText('landing.ss2H')}</h2></header>
      <div class="pkwrap"><p>${uiText('uiScene.ditBerichtBestaatNietMeer')}</p><p><a href="/scene/prikbord">${uiText('firstchannel.goBoard')}</a></p></div>`;
    return;
  }
  cur = r.j;
  const p = cur.post;
  const area = sectionOf(p);
  // The old URL in a saved-search notice still opens the same post.
  if (area && full() && !here().startsWith('/scene/spelen/')) {
    history.replaceState(history.state,'',postLink(p));
    dispatchEvent(new PopStateEvent('popstate'));
    return;
  }
  document.title = `${postTitle(p)} · ${area ? tx('landing.ss1H') : uiText('landing.ss2H')} · Akkoord`;
  main.innerHTML = `<header>${area ? back('/scene/spelen/'+area, tx('publish.back')) : back('/scene/prikbord', uiText('uiScene.terugNaarHetPrikbord'))}${icon('flag')}<h2>${esc(postTitle(p))}</h2><span class="sp"></span>
      <span class="tkacts">${p.mine ? '' : `<button class="sm" id="pkMore" aria-label="${uiAttribute('firstday.more')}" aria-haspopup="menu">${icon('dots')}</button>`}</span></header>
    <div class="pkwrap pkpost" id="pkPost">
      ${card(p, false)}
      ${p.mine ? ownerHtml(cur) : viewerHtml(cur)}
    </div>`;
  $('pkMore')?.addEventListener('click', e => menu(e.currentTarget as HTMLElement, [{ label: uiText('uiIk.melden'), icon: 'flag', hint: uiText('uiScene.naarBeheerJeZietDit'), run: async () => { if (await openReport('prikbord', p.id, { label: postTitle(p) })) go('/scene/prikbord') } }], uiText('firstday.more'), 'end'));
  const root = $('pkPost');
  root.onclick = e => click(e, main);
  root.onsubmit = e => submit(e, main);
  // A half reaction to a band's post survives a reload or a band switch (W54); it is written as this band.
  const react = root.querySelector<HTMLTextAreaElement>('#pkReactForm textarea');
  if (react) bindDraft(react, 'prikbord', 'react' + p.id);
}

function viewerHtml(c: Page): string {
  const p = c.post;
  if (p.band) {
    if (p.reacted) return `<section class="pksec" id="pkReact"><h3>${icon('chat')} ${uiText('uiScene.jeReactie')}</h3>
      ${p.conv ? `<p>${esc(p.band_name)} ${uiText('uiScene.wilKennismakenJulliePratenVerder')}</p><div class="row"><a class="btn pri" href="/overleg/${p.conv}">${icon('chat')} ${uiText('firstsub.chat')}</a></div>`
        : p.space ? `<p>${esc(p.band_name)} ${uiText('uiScene.wilKennismakenJulliePratenVerder2')}</p><div class="row"><a class="btn pri" href="/overleg/ruimte/${p.space}">${icon('space')} ${uiText('firstsub.space')}</a></div>`
        : `<p>${uiText('uiScene.verstuurdDeBandLeestHet')} ${p.kind === 'support' ? uiText('uiScene.eenRuimteTussenJullieBands') : uiText('uiScene.eenGesprekOfEenRuimte')}.</p><div class="row"><button class="sm" data-a="unreact">${uiText('uiScene.terugnemen')}</button></div>`}</section>`;
    if (p.full) return `<section class="pksec" id="pkReact"><h3>${icon('chat')} ${uiText('uiOpnames.reageren')}</h3><p>${uiText('uiScene.volDeBandHeeftAl')} ${c.cap} ${uiText('uiScene.reactiesOmTeLezenKijk')}</p></section>`;
    if (!c.can.react.ok) return `<section class="pksec" id="pkReact"><h3>${icon('chat')} ${uiText('uiOpnames.reageren')}</h3><p class="small">${esc(boardReason(c.can.react))}</p></section>`;
    if (p.kind === 'support') return `<section class="pksec" id="pkReact"><h3>${uiText('uiScene.wijWillenWel')}</h3>
      <form id="pkReactForm" class="form"><label class="field"><span>${uiText('uiScene.berichtAan')} ${esc(p.band_name)}</span>
      <textarea name="text" maxlength="500" required rows="3" placeholder="${uiAttribute('uiScene.watSpelenJullieEnWaarom')}"></textarea></label>
      <p class="small">${uiText('uiScene.deAndereBandZietJullie')}</p>
      <div class="actions"><button class="pri">${uiText('uiScene.versturenAls')} ${esc(app.me?.workspace.name)}</button></div></form></section>`;
    return `<section class="pksec" id="pkReact"><h3>${icon('chat')} ${uiText('uiOpnames.reageren')}</h3>
      <form id="pkReactForm" class="form">
        <label class="field"><span>${uiText('uiScene.eenKortBerichtAan')} ${esc(p.band_name)}</span><textarea name="text" maxlength="500" rows="4" required placeholder="${uiAttribute('uiScene.wieBenJeWatSpeel')}"></textarea></label>
        <p class="small">${uiText('uiScene.deBandZietJeAls')} <b>${esc(app.me?.name ?? '')} · ${esc(app.me?.workspace.name ?? '')}</b>${uiText('uiScene.wilDeBandKennismakenDan')}</p>
        <div class="actions"><button class="pri">${icon('send')} ${uiText('firstcard.send')}</button></div></form></section>`;
  }
  // A person post: Interesse.
  if (p.interested) return `<section class="pksec" id="pkInterest"><h3>${icon('heart')} ${uiText('uiScene.interesse')}</h3>
    ${p.coffee ? coffeeButton(uiText('uiScene.jeMatch'), { mutual: p.coffee }) : ''}
    ${p.mutual ? (p.conv ? `<p>${uiText('uiScene.jullieHebbenAllebeiInteresseJullie')}</p><div class="row"><a class="btn pri" href="/overleg/${p.conv}">${icon('chat')} ${uiText('firstsub.chat')}</a>${c.lid ? trialButton : ''}</div>`
      : p.space ? `<p>${uiText('uiScene.jullieHebbenAllebeiInteressePraat')}</p><div class="row"><a class="btn pri" href="/overleg/ruimte/${p.space}">${icon('space')} ${uiText('firstsub.space')}</a>${c.lid ? trialButton : ''}</div>`
      : `<p>${uiText('uiScene.jullieHebbenAllebeiInteresseDe')}</p>`)
      : `<p>${uiText('uiScene.gestuurdNamens')} ${esc(app.me?.workspace.name ?? uiText('firstsub.yourBand'))}${uiText('uiScene.dezeMuzikantZietDatEen')}</p>
        <div class="row"><button class="sm" data-a="uninterest">${uiText('uiScene.terugnemen')}</button></div>`}</section>`;
  if (!c.can.interest.ok) return `<section class="pksec" id="pkInterest"><h3>${icon('heart')} ${uiText('uiScene.interesse')}</h3><p class="small">${esc(boardReason(c.can.interest))}</p></section>`;
  return `<section class="pksec" id="pkInterest"><h3>${icon('heart')} ${uiText('uiScene.interesse')}</h3>
    <form id="pkInterestForm" class="form">
      <p>${uiText('uiOpnames.tik')} <b>${uiText('uiScene.interesse')}</b> ${esc(uiText('prikbord.onBehalf', { band: app.me?.workspace.name ?? uiText('login.yourBand') }))}${uiText('uiScene.dezeMuzikantZietEenBand')}${c.about?.length ? uiText('uiScene.enHetBerichtDatJe') : ''}${uiText('uiScene.maarNietJullieNaamPas')}</p>
      ${c.about?.length ? `<label class="field"><span>${uiText('uiScene.laatDitBerichtVanJullie')}</span><select name="about"><option value="0">${uiText('uiAgenda.geen')}</option>${c.about.map(a => `<option value="${a.id}">${esc(a.title)}</option>`).join('')}</select></label>` : ''}
      <div class="actions"><button class="pri" id="pkInterestBtn">${icon('heart')} ${uiText('uiScene.interesse')}</button></div></form></section>`;
}

function ownerHtml(c: Page): string {
  const p = c.post, live = !p.closed_at && daysLeft(p) > 0, manage = !p.band || c.lid;
  const owner = manage ? `<div class="pkowner" id="pkOwner">${!p.closed_at ? `<a class="btn sm" href="/scene/prikbord/${p.id}/bewerken">${icon('pencil')} ${uiText('firstchannel.edit')}</a>
      <button class="sm" data-a="renew" data-tip="${uiAttribute('uiScene.nog30DagenVanafVandaag')}">${icon('repeat')} ${uiText('uiScene.verlengen')}</button>
      <button class="sm" data-a="close" aria-haspopup="menu">${icon('check')} ${uiText('firstcard.close')}</button>` : `<span class="small">${uiText(p.outcome === 'gevonden' ? 'uiScene.geslotenGevonden' : 'uiScene.geslotenNietMeerNodig')}</span>`}
      <span class="small">${live ? uiText('socialMsg.expires', {day: new Date(p.expires_at * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'long' })}) : p.closed_at ? '' : uiText('uiScene.verlopenNiemandZietHetMeer')}</span></div>`
    : `<p class="small" id="pkOwner">${uiText('uiScene.eenLidBeheertDeBerichten')}</p>`;
  if (p.band) {
    const rs = c.reactions ?? [];
    return `${owner}<section class="pksec" id="pkReactions"><h3>${icon('chat')} ${uiText('uiOverleg.reacties')} <span class="pkcount">${p.open ?? 0} ${uiText('uiBand.van')} ${c.cap} open</span></h3>
      <p class="small">${uiText('uiScene.alleenJullieBandZietDe')} ${p.kind === 'support' ? uiText('uiScene.bijEenMatchOpenenJullie') : c.lid ? `<b>${uiText('uiScene.kennismaken')}</b>${uiText('uiScene.jeKiestEenGesprekMet')} <b>${uiText('uiScene.latenLiggen')}</b> ${uiText('uiScene.haaltDeReactieWegZonder')}` : uiText('uiScene.eenLidBeslist')} ${uiText('uiBand.bij')} ${c.cap} ${uiText('uiScene.openReactiesStaatHetBericht')}</p>
      ${rs.length ? `<ul class="pkitems">${rs.map(x => `<li data-reaction="${x.id}" class="${x.state === 'accepted' ? 'done' : ''}"><div><b>${esc(x.who)}</b>${x.band ? ` · <a href="/scene/bands/${x.band}">${uiText('bandtab.bandpagina')}</a> <span class="small">${esc([x.region_name, ...(x.genres ?? [])].filter(Boolean).join(' · '))}</span>` : ''}${knowsHint(x.knows, true)} <span class="small">${esc(new Date(x.at * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }))}</span><p>${esc(x.text)}</p></div>
        <span class="acts">${x.state === 'accepted' ? (x.conv ? `<a class="btn sm" href="/overleg/${x.conv}">${icon('chat')} ${uiText('context.chat')}</a>` : x.direct ? `<span class="small">${uiText('uiScene.gesprekMetZNTweeen')}</span>` : `<a class="btn sm" href="/overleg/ruimte/${x.space}">${icon('space')} ${uiText('uiScene.ruimte')}</a>`)
          : c.lid ? `<button class="sm pri" data-accept="${x.id}">${icon('check')} ${p.kind === 'support' ? uiText('uiScene.ruimteOpenen') : uiText('uiScene.kennismaken')}</button><button class="sm" data-ignore="${x.id}">${uiText('uiScene.latenLiggen')}</button>` : ''}
          ${c.lid && live && p.kind === 'gezocht' && x.state === 'accepted' && (x.conv || x.space) ? trialButton : ''}
          ${c.lid && p.kind === 'support' && x.state === 'accepted' && x.band ? `<button class="sm" data-bill-from="${x.id}">${icon('users')} ${uiText('bill.fromReaction')}</button>` : ''}
          <button class="sm" data-rmore="${x.id}" aria-label="${uiAttribute('firstday.more')}" aria-haspopup="menu">${icon('dots')}</button></span></li>`).join('')}</ul>`
        : `<p class="small">${uiText('uiOverleg.nogGeenReacties')}</p>`}</section>`;
  }
  const is = c.interests ?? [], hats = c.hats ?? [];
  return `${owner}<section class="pksec" id="pkInterests"><h3>${icon('heart')} ${uiText('uiScene.interesseVanBands')}</h3>
    <p class="small">${uiText('uiScene.jeZietNietWelkeBand')}</p>
    ${hats.length > 1 ? `<label class="field" id="pkHatField"><span>${uiText('uiScene.kennismakenVanuit')}</span><select id="pkHat">${hats.map(h => `<option value="${h.member}"${h.current ? ' selected' : ''}>${esc(h.name)} · ${esc(h.band)}</option>`).join('')}</select><span class="small">${uiText('uiScene.zoZieJijEruitVoor')}</span></label>` : ''}
    ${is.length ? `<ul class="pkitems">${is.map(x => `<li data-interest="${x.id}" class="${x.state === 'mutual' ? 'done' : ''}"><div>
        ${x.state === 'mutual' ? `<b>${esc(x.band)}</b> <span class="small">(${esc(x.who)})</span>` : `<b>${uiText('uiScene.eenBand')}</b>`}
        <span class="small">${esc([x.region_name, x.genres.join(', ')].filter(Boolean).join(' · ') || uiText('uiScene.geenRegioOfGenresIngevuld'))}</span>
        ${x.about ? `<div class="pkabout"><span class="small">${esc(postTitle(x.about))}${x.about.commitments.length ? ' · ' + esc(x.about.commitments.map(k => COMMIT[k]?.[0] ?? k).join(', ')) : ''}</span>${x.about.rhythm ? `<span class="small">${uiText('uiScene.repetities')} ${esc(x.about.rhythm)}${x.about.gigs ? ` · ongeveer ${x.about.gigs} optredens per jaar` : ''}</span>` : ''}${x.about.text ? `<span class="small">${esc(x.about.text)}</span>` : ''}</div>` : ''}</div>
      <span class="acts">${x.state === 'mutual' && p.kind === 'beschikbaar' && p.commitments.some(v => v === 'jammen' || v === 'sessie') ? coffeeButton(x.who || x.band, { mutual: x.id }) : ''}${x.state === 'mutual' ? (x.conv ? `<a class="btn sm" href="/overleg/${x.conv}">${icon('chat')} ${uiText('context.chat')}</a>` : x.space ? `<a class="btn sm" href="/overleg/ruimte/${x.space}">${icon('space')} ${uiText('uiScene.ruimte')}</a>` : '') : live && c.can.interest.ok ? `<button class="sm pri" data-answer="${x.id}">${icon('heart')} ${uiText('uiScene.ookInteresse')}</button>` : ''}</span></li>`).join('')}</ul>`
      : `<p class="small">${uiText('uiScene.nogGeenInteresseJeKrijgt')}</p>`}</section>`;
}

let trialButton: string;
localizeLabel(() => { trialButton = `<button class="sm" data-a="trial">${icon('link')} ${uiText('uiScene.proefrepetitie')}</button>` });

async function click(e: MouseEvent, main: HTMLElement) {
  const t = e.target as HTMLElement, c = cur;
  if (!c) return;
  const p = c.post, a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
  const reload = () => showPost(main, p.id);
  if (a === 'trial' && c.lid) {
    const button = t.closest('button')!;
    const row = button.closest<HTMLElement>('[data-reaction]');
    const match = c.reactions?.find(x => x.id === Number(row?.dataset.reaction));
    if (match?.state === 'accepted') offerTrial(button, match.who, match.conv);
    else if (p.interested && p.mutual) offerTrial(button, '', p.conv);
    return;
  }
  if (a === 'renew') {
    const r = await api('POST', `/api/prikbord/${p.id}/renew`);
    toast(r.ok ? uiText('uiScene.verlengdWeer30Dagen') : errMsg(r, uiText('uiScene.verlengenLukteNiet')), 4000, r.ok ? 'nod' : 'shake');
    return reload();
  }
  if (a === 'close') {
    menu(t.closest('button')!, [
      { label: uiText('firstsub.found'), icon: 'check', hint: uiText('uiScene.fijnHetBerichtGaatVan'), run: () => close('gevonden') },
      { label: uiText('firstsub.stop'), icon: 'x', hint: uiText('uiScene.hetBerichtGaatVanHet'), run: () => close('niet-nodig') },
    ], uiText('firstcard.close'));
    return;
  }
  // Taking a reaction or interest back: at once, with a moment to undo it (W37).
  if (a === 'unreact' || a === 'uninterest') {
    const sec = t.closest<HTMLElement>('.pksec');
    deleteLater({
      path: `/api/prikbord/${p.id}/${a === 'unreact' ? 'react' : 'interest'}`, label: uiText('prikbord.takenBack'),
      hide: () => { if (sec) sec.hidden = true },
      restore: () => { if (sec?.isConnected) sec.hidden = false },
      done: ok => { if (ok) void reload() },
    });
    return;
  }
  const fromBill = t.closest<HTMLElement>('[data-bill-from]');
  if (fromBill) { await billFromReaction(+fromBill.dataset.billFrom!); return }
  const acc = t.closest<HTMLElement>('[data-accept]'), ign = t.closest<HTMLElement>('[data-ignore]'), ans = t.closest<HTMLElement>('[data-answer]'), more = t.closest<HTMLElement>('[data-rmore]');
  if (acc || ign) {
    let mode: string | null = '';
    if (acc && p.kind === 'support') mode = 'bands';
    else if (acc) {
      const x = c.reactions?.find(y => y.id === +acc.dataset.accept!);
      mode = await choosePair({ title: `${uiText('uiScene.kennismakenMet')} ${x?.who ?? uiText('uiScene.dezeMuzikant')}`, other: x?.who ?? uiText('uiScene.dezeMuzikant'), mine: app.me?.workspace.name ?? uiText('firstsub.yourBand'), theirs: x?.who.split(' · ').slice(1).join(' · '), ok: uiText('copy.meet'), note: uiText('uiScene.deReactieStaatErAls') });
      if (!mode) return;
    }
    const r = await api<PairRes>('POST', `/api/prikbord/${p.id}/reactions/${(acc ?? ign)!.dataset.accept ?? ign!.dataset.ignore}`, acc ? { action: 'accept', mode } : { action: 'ignore' });
    if (!r.ok) { toast(r.j?.band_blocked ? uiText('request.blockedBands') : errMsg(r, uiText('firstsub.failed')), 5000, 'shake'); return }
    if (acc) { toast(r.j.mode === 'pair' ? tx('chatlabels.react') : uiText('uiScene.erIsEenRuimteGeopend'), 5000, 'nod'); go(pairPath(r.j)); return }
    toast(uiText('uiScene.latenLiggenErIsWeer'), 3500);
    return reload();
  }
  if (ans) {
    const sel = document.getElementById('pkHat') as HTMLSelectElement | null, hat = +(sel?.value ?? 0);
    const mine = sel ? (c.hats ?? []).find(h => h.member === hat)?.band : (c.hats ?? [])[0]?.band;
    const mode = await choosePair({ title: uiText('uiScene.ookInteresse'), other: uiText('uiScene.wieVanDieBandInteresse'), mine: mine ?? app.me?.workspace.name ?? uiText('request.yourBand'), theirs: uiText('firstguide.otherBand'), ok: uiText('uiScene.ookInteresse'), note: uiText('uiScene.daarnaZienJullieElkaarsNaam') });
    if (!mode) return;
    const r = await api<PairRes>('POST', `/api/prikbord/${p.id}/interest/${ans.dataset.answer}`, { member: hat, mode });
    if (!r.ok) { toast(r.j?.band_blocked ? uiText('request.blockedBands') : errMsg(r, uiText('firstsub.failed')), 5000, 'shake'); return }
    toast(r.j.mode === 'pair' ? tx('chatlabels.interest') : uiText('uiScene.jullieHebbenAllebeiInteresseEr'), 5000, 'nod');
    return reload();
  }
  if (more) {
    const x = c.reactions?.find(y => y.id === +more.dataset.rmore!);
    if (!x) return;
    menu(more, [
      { label: uiText('uiIk.melden'), icon: 'flag', hint: uiText('uiScene.naarBeheerMetDezeReactie'), run: () => { openReport('prikbord-reactie', x.id, { label: x.who }) } },
      { label: uiText('copy.block'), icon: 'x', danger: true, hint: uiText('uiScene.jeZietDezePersoonNiet'), run: () => { blockPerson(x.member, x.who).then(ok => { if (ok) reload() }) } },
    ], uiText('firstday.more'), 'end');
  }
  async function close(outcome: string) {
    const r = await api('POST', `/api/prikbord/${p.id}/close`, { outcome });
    toast(r.ok ? (outcome === 'gevonden' ? uiText('uiScene.geslotenGevondenVeelPlezier') : uiText('uiOverleg.gesloten')) : errMsg(r, uiText('uiScene.sluitenLukteNiet')), 4000, r.ok ? 'nod' : 'shake');
    reload();
  }
}

async function submit(e: SubmitEvent, main: HTMLElement) {
  const f = e.target as HTMLFormElement, p = cur?.post;
  if (!p) return;
  e.preventDefault();
  if (f.id === 'pkReactForm') {
    const text = (f.elements.namedItem('text') as HTMLTextAreaElement).value;
    const r = await api('POST', `/api/prikbord/${p.id}/react`, { text });
    if (!r.ok) { toast(p.kind === 'support' && r.status === 409 && !r.j?.full ? uiText('uiScene.jullieBandHeeftAlGereageerd') : r.j?.full ? uiText('uiScene.netVolDeBandHeeft') : errMsg(r, uiText('firstcard.sendFail')), 5000, 'shake'); return }
    dropDraft('prikbord', 'react' + p.id);
    toast(uiText('uiBand.verstuurd'), 3500, 'nod');
    return showPost(main, p.id);
  }
  if (f.id === 'pkInterestForm') {
    const about = +((f.elements.namedItem('about') as HTMLSelectElement | null)?.value ?? 0);
    const r = await api('POST', `/api/prikbord/${p.id}/interest`, { about });
    if (!r.ok) { toast(r.status === 409 ? uiText('uiScene.jullieToondenOnlangsAlInteresse') : errMsg(r, uiText('firstsub.failed')), 6000, 'shake'); return }
    toast(uiText('uiScene.interesseGestuurdJeHoortHet'), 5000, 'nod');
    return showPost(main, p.id);
  }
}

// ---------- the form ----------

/** The board's words for what someone plays ("bas" on a card is "basgitaar" on the board). */
function boardWords(words: readonly string[], list: string[]): string[] {
  return [...new Set(words.flatMap(w => listOf(w, list).slice(0, 1)))].slice(0, 6);
}

async function showForm(main: HTMLElement, id: number) {
  const [b, page] = await Promise.all([lastBoard ? Promise.resolve({ ok: true, status: 200, j: lastBoard }) : api<Board>('GET', '/api/prikbord'), id ? api<Page>('GET', `/api/prikbord/${id}`) : Promise.resolve(null), loadRegions()]);
  if (!b.ok) { main.innerHTML = `<p>${uiText('uiScene.hetPrikbordIsErVoor')}</p>`; return }
  const board = b.j as Board;
  const edit = page?.ok ? page.j.post : null;
  if (id && !edit?.mine) { go(`/scene/prikbord/${id}`); return }
  const area = section();
  const wantKind = area === 'support' ? 'support' : area ? 'beschikbaar' : new URLSearchParams(location.search).get('soort') ?? '';
  if (!area && !edit && wantKind === 'support') return go('/scene/spelen/support/nieuw');
  let kind = edit?.kind ?? (board.kinds.includes(wantKind) ? wantKind : 'gezocht');
  let asBand = edit ? !!edit.band : kind !== 'beschikbaar';
  document.title = `${edit ? uiText('firstchannel.edit') : uiText('firstchannel.post')} · ${area ? tx('landing.ss1H') : uiText('landing.ss2H')} · Akkoord`;
  // The draft of a new post: as this band's member, or the account outside a band.
  const postDraft = { kind: 'prikbord' as const, id: 'new', who: owner() || sceneOwner() };
  const v = edit ?? { commitments: [] as string[], instruments: [] as string[], region: '', genres: [] as string[], title: '', text: '', rhythm: '', gigs: 0, trial: '' } as Partial<Post>;
  // A draft from elsewhere (a moment card, moments.ts): ?inst=basgitaar,zang&vorm=vast prefill the form; nothing is placed until Plaatsen.
  if (!edit) {
    const q = new URLSearchParams(location.search);
    v.instruments = (q.get('inst') ?? '').split(',').filter(x => board.instruments.includes(x));
    const vorm = q.get('vorm') ?? '';
    if (board.commitments.includes(vorm)) v.commitments = [vorm];
    if (area === 'wil-spelen') {
      const mine = await api<Post[]>('GET','/api/prikbord/mine');
      if (!main.isConnected || section() !== area) return;
      const active = mine.ok && mine.j.find(p => p.kind === 'beschikbaar' && !p.closed_at && daysLeft(p)>0);
      if (active) {
        toast(uiText('uiScene.jeHebtAlEenOproep'), 4500);
        return go(postLink(active)+'/bewerken');
      }
      v.commitments = [shortTerm(vorm) ? vorm : 'jammen'];
      const me = await api<{card: {instruments: string[]; genres: string[]; region: string}}>('GET', '/api/me/muzikantkaart');
      if (!main.isConnected || section() !== area) return;
      if (me.ok && me.j.card) {
        v.instruments = boardWords(me.j.card.instruments || [], board.instruments);
        v.genres = (me.j.card.genres || []).slice(0,6);
        v.region = me.j.card.region;
      }
    }
    // Beschikbaar asks "Wat speel je": start from the one answer (the card, else the usual
    // roles), ticked in sight; nothing is placed until Plaatsen (P0-30).
    if (kind === 'beschikbaar' && !v.instruments?.length) {
      const card = app.me?.card_instruments ?? [];
      v.instruments = boardWords(card.length ? card : suggestedInstruments(), board.instruments);
    }
  }
  const draw = () => {
    const bandOnly = kind === 'gezocht' || kind === 'support' || kind === 'ruimte', personOnly = kind === 'beschikbaar';
    if (bandOnly) asBand = true;
    if (personOnly) asBand = false;
    const can = kind === 'beschikbaar' || kind === 'gezocht' ? board.can[kind] : kind === 'support' ? (board.can.avond ?? board.can.band) : asBand ? board.can.band : board.can.person;
    const forms = board.commitments.filter(c => edit || shortTerm(c) === (area === 'wil-spelen' || !!v.commitments?.some(shortTerm)));
    const commits = v.commitments?.length ? v.commitments : kind === 'gezocht' ? ['vast'] : kind === 'beschikbaar' ? ['vast'] : [];
    const instReq = kind === 'gezocht' || kind === 'beschikbaar' || kind === 'les';
    main.innerHTML = `<header>${back(edit ? postLink(edit) : area ? '/scene/spelen/'+area : '/scene/prikbord', uiText('venue.back'))}${icon(edit ? 'pencil' : 'plus')}<h2>${edit ? uiText('uiOverleg.berichtBewerken') : area === 'support' ? uiText('uiScene.supportOfDoubleBill') : area ? uiText('uiScene.wilSpelen') : uiText('uiScene.opHetPrikbordPlaatsen')}</h2></header>
    <form class="form pkform" id="pkForm" novalidate>
      ${area ? `<p class="small">${esc(KIND_HINT[kind])}</p>` : edit ? `<p class="small">${esc(KIND[kind])}${edit.band ? ` · ${esc(uiText('prikbord.onBehalf', { band: edit.band_name ?? '' }))}` : ` ${uiText('uiScene.alsJezelf')}`}</p>` : `<fieldset class="field"><legend>${uiText('uiScene.watWilJePlaatsen')}</legend>
        <div class="seg" role="radiogroup" aria-label="${uiAttribute('firstday.type')}">${board.kinds.map(k => `<button type="button" role="radio" aria-checked="${k === kind}" class="${k === kind ? 'on' : ''}" data-kind="${k}">${esc(k === 'support' ? 'Support ↗' : KIND_SHORT[k])}</button>`).join('')}</div>
        <span class="small">${esc(KIND_HINT[kind])}</span></fieldset>
      ${!bandOnly && !personOnly ? `<fieldset class="field"><legend>${uiText('uiScene.namens')}</legend><div class="checks">
        <label class="check"><input type="radio" name="as" value="band"${asBand ? ' checked' : ''}><span>${esc(app.me?.workspace.name ?? uiText('firstsub.band'))}<span class="small">${uiText('uiScene.metJullieBandnaam')}</span></span></label>
        <label class="check"><input type="radio" name="as" value="person"${asBand ? '' : ' checked'}><span>${uiText('uiScene.mezelf')}<span class="small">${uiText('uiScene.zonderNaamMetJeMuzikantkaart')}</span></span></label></div></fieldset>` : ''}`}
      ${can.ok || edit ? '' : `<p class="pknote" id="pkFormWhy">${esc(boardReason(can))}${can.code === 'card' ? ` <a href="/ik/muzikantkaart">${uiText('uiScene.naarJeMuzikantkaart')}</a>` : ''}</p>`}
      <p class="pknote">${asBand ? `${uiText('uiScene.iedereenDieAlsLidOf')} <b>${esc(edit?.band_name ?? app.me?.workspace.name ?? '')}</b>${uiText('uiScene.reactiesLezenJullieLedenEn')}` : uiText('uiScene.jeBerichtToontGeenNaam')}</p>
      ${kind === 'gezocht' ? `<fieldset class="field"><legend>${uiText('uiScene.waarvoor')}</legend><div class="checks cols">${forms.map(c => `<label class="check"><input type="radio" name="commit" value="${c}"${commits[0] === c ? ' checked' : ''}><span>${esc(COMMIT[c][0])}<span class="small">${esc(COMMIT[c][1])}</span></span></label>`).join('')}</div></fieldset>` : ''}
      ${kind === 'beschikbaar' ? `<fieldset class="field"><legend>${uiText('uiScene.waarZoekJeNaarMeer')}</legend><div class="checks cols">${forms.map(c => `<label class="check"><input type="checkbox" name="commit" value="${c}"${commits.includes(c) ? ' checked' : ''}><span>${esc(COMMIT[c][0])}<span class="small">${esc(COMMIT[c][1])}</span></span></label>`).join('')}</div></fieldset>` : ''}
      ${!area && !edit && (kind === 'beschikbaar' || kind === 'gezocht') ? `<a href="/scene/spelen/wil-spelen">${uiText('uiScene.jammenOfEenAvondNaar')}</a>` : ''}
      ${kind !== 'gezocht' && kind !== 'beschikbaar' ? `<label class="field"><span>${kind === 'teleen' ? uiText('uiAgenda.wat') : kind === 'ruimte' ? uiText('uiScene.welkeRuimte') : kind === 'support' ? uiText('uiScene.waarvoor') : uiText('uiScene.onderwerpNietVerplicht')}</span><input name="title" maxlength="60" value="${esc(v.title ?? '')}" placeholder="${kind === 'teleen' ? uiText('uiScene.bvBasversterkerPAVoorEen') : kind === 'ruimte' ? uiAttribute('prikbord.exRoom') : kind === 'support' ? uiAttribute('prikbord.exSupport') : uiText('uiScene.bvZanglesVoorBeginners')}"></label>` : ''}
      <fieldset class="field"><legend>${kind === 'gezocht' ? uiText('firstcard.which') : kind === 'beschikbaar' ? uiText('uiScene.watSpeelJe') : uiText('firstcard.instruments')}${instReq ? '' : ` ${uiText('uiScene.nietVerplicht')}`}</legend>
        ${instGroups(board.instruments).map(([fam, ws]) => `<div class="pkfam"><span class="small">${esc(fam)}</span><div class="pkinst">${ws.map(i => `<label><input type="checkbox" name="inst" value="${esc(i)}"${v.instruments?.includes(i) ? ' checked' : ''}>${esc(i)}</label>`).join('')}</div></div>`).join('')}</fieldset>
      <div class="field-pair">
        <label class="field"><span>${uiText('firstsub.region')}${kind === 'gezocht' || kind === 'beschikbaar' ? '' : ` ${uiText('uiScene.nietVerplicht')}`}</span><select name="region">${regionOptions(v.region ?? '', uiText('uiScene.kiesEenRegio'))}</select></label>
        <label class="field"><span>${uiText('uiScene.genresKommaSErtussen')}</span><input name="genres" maxlength="200" value="${esc((v.genres ?? []).join(', '))}" placeholder="${uiAttribute('prikbord.exGenres')}"></label>
      </div>
      ${kind === 'gezocht' ? `<fieldset class="pkexpect" id="pkExpect"${commits[0] === 'vast' ? '' : ' hidden'}><legend>${uiText('uiScene.watJullieVerwachtenVanEen')}</legend>
        <div class="field-pair">
          <label class="field"><span>${uiText('uiOpnames.repetities')}</span><input name="rhythm" maxlength="80" value="${esc(v.rhythm ?? '')}" placeholder="${uiAttribute('uiScene.bvDonderdagavond2PerMaand')}"></label>
          <label class="field"><span>${uiText('uiScene.optredensPerJaarOngeveer')}</span><input name="gigs" type="number" min="0" max="300" inputmode="numeric" value="${v.gigs || ''}" placeholder="${uiAttribute('prikbord.exGigs')}"></label>
        </div>
        <label class="field"><span>${uiText('uiScene.proefrepetitieNietVerplicht')}</span><input name="trial" maxlength="120" value="${esc(v.trial ?? '')}" placeholder="${uiAttribute('uiScene.bvEenKeerMeespelenIn')}"><span class="small">${uiText('uiScene.spreekAfInEenOefenruimte')}</span></label>
      </fieldset>` : ''}
      <label class="field"><span>${uiText('uiScene.toelichting')}</span><textarea name="text" maxlength="600" rows="4" placeholder="${kind === 'beschikbaar' ? uiText('uiScene.watJeSpeeltWatJe') : uiText('uiScene.watVoorMuziekWieJullie')}">${esc(v.text ?? '')}</textarea><span class="small" id="pkLeft"></span></label>
      <p class="small">${edit ? '' : `${uiText('uiScene.jeBerichtStaat')} ${board.days} ${uiText('uiScene.dagenDaarnaVerlengJeHet')} `}${uiText('uiScene.geenNamenVanAnderenGeen')}</p>
      <div class="actions"><button class="pri" id="pkSubmit"${can.ok || edit ? '' : ' disabled'}>${icon(edit ? 'check' : 'plus')} ${edit ? uiText('firstcard.save') : uiText('firstchannel.post')}</button></div>
    </form>`;
    const f = $<HTMLFormElement>('pkForm');
    const left = () => { const t = f.elements.namedItem('text') as HTMLTextAreaElement; $('pkLeft').textContent = `${600 - t.value.length} ${uiText('uiScene.tekensOver')}` };
    // One composer (W37): a new post's words survive a reload; no mentions on a public board.
    if (!edit) bindComposer(f.elements.namedItem('text') as HTMLTextAreaElement, { draft: postDraft });
    left();
    f.oninput = e => { if ((e.target as HTMLElement).getAttribute('name') === 'text') left() };
    f.onclick = e => {
      const k = (e.target as HTMLElement).closest<HTMLElement>('[data-kind]');
      if (!k) return;
      if (k.dataset.kind === 'support') return go('/scene/spelen/support/nieuw');
      keep(f);
      kind = k.dataset.kind!;
      v.commitments = [];
      history.replaceState(null, '', `${location.pathname}?soort=${kind}`);
      draw();
    };
    f.onchange = e => {
      const t = e.target as HTMLInputElement;
      if (t.name === 'as') { keep(f); asBand = t.value === 'band'; draw() }
      if (t.name === 'commit' && kind === 'gezocht') { const x = document.getElementById('pkExpect'); if (x) x.hidden = t.value !== 'vast' }
    };
    f.onsubmit = async e => {
      e.preventDefault();
      keep(f);
      const body = { kind, as: asBand ? 'band' : 'person', commitments: v.commitments, instruments: v.instruments, region: v.region, genres: v.genres, title: v.title, text: v.text, rhythm: v.rhythm, gigs: v.gigs || 0, trial: v.trial };
      const miss = !body.instruments?.length && instReq ? uiText('uiScene.kiesMinstensEenInstrument') : !body.region && (kind === 'gezocht' || kind === 'beschikbaar') ? uiText('uiScene.kiesEenRegio2')
        : kind === 'beschikbaar' && !body.commitments?.length ? uiText('uiScene.kiesWaarJeNaarZoekt') : kind === 'gezocht' && body.commitments?.[0] === 'vast' && !body.rhythm ? uiText('uiScene.vulInHoeVaakJullie')
        : !body.title && kind !== 'gezocht' && kind !== 'beschikbaar' && kind !== 'les' ? uiText('uiScene.vulInWatHetIs') : '';
      if (miss) { toast(miss, 5000, 'shake'); return }
      const r = edit ? await api<Post>('PUT', `/api/prikbord/${edit.id}`, body) : await api<Post>('POST', '/api/prikbord', body);
      if (!r.ok) { toast(r.j?.limit ? (kind === 'gezocht' ? uiText('uiScene.jullieHebbenAl3Open') : `${uiText('uiScene.erStaatAlEenOpen')}`) : errMsg(r, uiText('uiOverleg.plaatsenLukteNiet')), 6000, 'shake'); return }
      lastBoard = null;
      if (!edit) sent(null, postDraft);
      toast(edit ? uiText('firstsub.saved') : sectionOf(r.j) ? tx('publish.adPlaced') : uiText('uiScene.geplaatstHetStaat30Dagen'), 4000, 'nod');
      go(postLink(r.j));
    };
  };
  // keep: the form's values into v (switching kind keeps what fits).
  const keep = (f: HTMLFormElement) => {
    const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
    v.instruments = [...f.querySelectorAll<HTMLInputElement>('[name=inst]:checked')].map(x => x.value);
    v.commitments = [...f.querySelectorAll<HTMLInputElement>('[name=commit]:checked')].map(x => x.value);
    v.region = val('region'); v.genres = val('genres').split(',').map(x => x.trim()).filter(Boolean);
    v.title = val('title'); v.text = (f.elements.namedItem('text') as HTMLTextAreaElement).value;
    v.rhythm = val('rhythm'); v.gigs = +val('gigs') || 0; v.trial = val('trial');
  };
  draw();
}

// ---------- entry points elsewhere ----------

/** Band → Leden: "Iemand zoeken" with the band's open Gezocht posts. */
export async function ledenPrikbord(el: HTMLElement) {
  css();
  const r = await api<Post[]>('GET', '/api/prikbord/mine', undefined, true);
  if (!r.ok) { el.hidden = true; return }
  const open = r.j.filter(p => p.band && p.kind === 'gezocht' && !p.closed_at && daysLeft(p) > 0);
  el.hidden = false;
  el.innerHTML = `<h3>${uiText('uiBand.iemandZoeken')}</h3>
    <p class="small">${uiText('uiScene.eenNieuwBandlidEenInvaller')} <b>${uiText('landing.pinWanted')}</b> ${uiText('uiScene.opHetPrikbordVanDe')}</p>
    ${open.length ? `<ul class="pklist">${open.map(p => `<li>${card(p)}</li>`).join('')}</ul>` : ''}
    <div class="row">${may('beheer') ? `<a class="btn pri" href="/scene/prikbord/nieuw?soort=gezocht" id="bGezocht">${icon('plus')} ${uiText('uiScene.gezochtPlaatsen')}</a>` : ''}<a class="btn" href="/scene/prikbord">${icon('flag')} ${uiText('firstchannel.goBoard')}</a></div>`;
}

/** Ik → Muzikantkaart: "Beschikbaar op het prikbord". cardOn: the card as saved
 *  now (app.me.musician may still be catching up after the save). */
export async function cardPrikbord(el: HTMLElement, cardOn = false) {
  css();
  // The Prikbord is for musicians (tiers.go musicianRoutes): aanhang reach it once their card is on.
  if (tier() === 'aanhang' && !musician() && !cardOn) { el.hidden = true; return }
  const r = await api<Post[]>('GET', '/api/prikbord/mine', undefined, true);
  if (!r.ok) { el.hidden = true; return }
  const mine = r.j.filter(p => !p.band && p.kind === 'beschikbaar');
  const open = mine.find(p => !p.closed_at && daysLeft(p) > 0);
  el.hidden = false;
  el.innerHTML = `<h3>${tx('firstchannel.board')}</h3>
    <p class="small">${tx('firstchannel.boardHow')}</p>
    ${open ? `<ul class="pklist">${[open].map(p => `<li>${card(p)}</li>`).join('')}</ul>` : ''}
    <div class="row">${open ? `<a class="btn" href="/scene/prikbord/${open.id}">${icon('heart')} ${tx('firstchannel.interest')}</a>` : `<a class="btn pri" href="/scene/prikbord/nieuw?soort=beschikbaar" id="mkBeschikbaar">${icon('plus')} ${tx('firstchannel.offering')}</a>`}<a class="btn" href="/scene/prikbord">${icon('flag')} ${tx('firstchannel.goBoard')}</a></div>`;
}

/** Posts as list items with their cards (a musician's page: the bands on the card). */
export function postItems(ps: Post[]) {
  css();
  return ps.map(p => `<li>${card(p)}</li>`).join('');
}
