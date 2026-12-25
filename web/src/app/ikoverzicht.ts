import { dateFormatter, t as uiText } from './i18n.ts';
import {supporterFollow,type Supporter} from './volgen.ts';
import {mountCardLive} from './broadcast.ts';
// Ik → Overzicht (/ik, UX §4ad): you as a person. Your bands and roles, your
// own figures (Wie betaalde wat, storage, the Muzikantkaart), the state of
// your account and one line to Vandaag with its count. No task list: what
// waits for you lives on the start page. The figures come from
// GET /api/me/overzicht (internal/server/overzicht.go); the sentences are
// written here, in the interface language. Opening it marks nothing read.
import { api, app, band, esc, nav } from './core.ts';
import { accountTuning, tuner, type AccountState } from './accounttuner.ts';
import { motion } from './staff.ts';
import { t, tn } from './i18n.ts';
import { icon } from './icons.ts';
import { avatar } from './avatar.ts';
import { euro } from './potmoney.ts';
import { bytes } from './units.ts';
import { notifySummary } from './notify.ts';
import { switchTo, joinWithCode } from './bands.ts';
import { crewInbox, myCrew } from './crew.ts';
import { showWeek } from './weekly.ts';
import { kop, tiles, style, bindList, type Tile, type Kind } from './tiles.ts';

export interface OvBand { follow?: Supporter; slug: string; name: string; tier: string; coach?: boolean; logo?: number; roles: string[]; unread: number; until?: string; after?: string }
export interface Overzicht {
  machines?: {name:string; duties:number; running:number; free?:number; can_stop:boolean}[];
  bands: OvBand[];
  farewells?: OvBand[];
  money?: { total: number; owed_by: string[]; owe_to: string[]; check: number };
  storage?: { bytes: number; private: number };
  own?: { recordings: number; media: number; bytes: number };
  deps?: { open: number; open_jobs: number; open_bands: string[]; coming: number; year: number; year_jobs: number };
  notes_kept?: number;
  notes_here?: number;
  card?: { on: boolean; instruments: string[]; region?: string; invallerlijst?: boolean };
  account: AccountState & { password: boolean; passkeys: number; missing: number };
  todo_count: number;
  crew_count: number;
}

const short = dateFormatter({ day: 'numeric', month: 'short' });
/** "t/m 30 dec, daarna aanhang": an invaller's last day and what follows. */
export const untilLine = (b: Pick<OvBand, 'until' | 'after'>) => b.until
  ? t('ov.until', { day: short.format(new Date(b.until + 'T12:00')).replace('.', ''), after: t(b.after === 'oud-lid' ? 'ov.afterOud' : 'ov.afterAanhang') }) : '';
const names = (ns: string[]) => ns.length <= 2 ? ns.join(` ${t('ov.and')} `) : `${ns.slice(0, 2).join(', ')} +${ns.length - 2}`;

/** The Kop's line: who you are in each band ("Bas in De Wolven · Invaller in Koperkapel t/m 30 dec, daarna aanhang"). */
export function contextLine(bands: OvBand[]): string {
  if (!bands.length) return t('ov.noBand');
  return bands.map(b => {
    const roles = b.roles.join(', ');
    switch (b.tier) {
      case 'invaller': return [t(b.coach ? 'ov.ctxCoach' : 'ov.ctxInvaller', { band: b.name }), untilLine(b)].filter(Boolean).join(' ');
      case 'aanhang': return t('ov.ctxAanhang', { band: b.name });
      case 'wacht': return t('ov.ctxWacht', { band: b.name });
      default: return roles ? t('ov.ctxRoles', { roles: roles[0].toUpperCase() + roles.slice(1), band: b.name }) : t('ov.ctxLid', { band: b.name });
    }
  }).join(' · ');
}

/** The summary: the account first, then your balance when it is not zero. */
export function summaryOf(o: Overzicht): { text: string; kind: Kind } {
  const { missing } = accountTuning(o.account);
  const parts = [missing ? tn('ov.sumMissing', missing) : t('ov.sumOk')];
  const m = o.money;
  if (m && m.total > 0) parts.push(tn('ov.sumOwed', m.owed_by.length, { amount: euro(m.total) }));
  if (m && m.total < 0) parts.push(tn('ov.sumOwe', m.owe_to.length, { amount: euro(-m.total) }));
  return { text: parts.join(' '), kind: missing ? 'waiting' : 'calm' };
}

const TIER: Record<string, string> = { lid: 'ov.tierLid', invaller: 'ov.tierInvaller', aanhang: 'ov.tierAanhang', wacht: 'ov.tierWacht' };
/** The home of a band row: the band page for a player, the start page otherwise. */
const bandHome = (b: OvBand) => b.tier === 'lid' || b.tier === 'invaller' ? '/band' : '/vandaag';

function bandsTile(o: Overzicht): Tile {
  const rows = o.bands.map(b => {
    const bits = [t(TIER[b.tier] ?? 'ov.tierLid'), b.roles.join(', '), untilLine(b), b.unread ? t('ov.unread', { n: b.unread }) : ''].filter(Boolean).join(' · ');
    return `<a class="tsub ovband" href="/b/${esc(b.slug)}${bandHome(b)}" data-band-link data-switch="${esc(b.slug)}" data-path="${bandHome(b)}"><b>${esc(b.name)}</b> <small>${esc(bits)}</small></a>${b.follow?supporterFollow(b.follow):''}`;
  }).join('');
  return {
    id: 'ovBands', title: t('ov.bands'), wide: true, accent: true,
    extra: `${rows}${(o.farewells ?? []).map(b => `<a class="tsub" data-farewell href="/b/${esc(b.slug)}/afscheid" data-band-link data-switch="${esc(b.slug)}" data-path="/afscheid"><b>${uiText('uiIk.afscheidsmap')}</b> <small>${esc(b.name)}</small></a>`).join('')}<button type="button" class="tsub ovjoin" data-code>${icon('plus')} ${t('ov.join')}</button>`,
  };
}

function moneyTile(m: NonNullable<Overzicht['money']>): Tile {
  const value = m.total > 0 ? '+ ' + euro(m.total) : m.total < 0 ? '− ' + euro(-m.total) : euro(0);
  return {
    id: 'ovMoney', title: t('ov.money'), value, href: '/ik/geld',
    lines: [
      m.total > 0 ? t('ov.from', { names: names(m.owed_by) }) : m.total < 0 ? t('ov.to', { names: names(m.owe_to) }) : t('ov.even'),
      m.check ? tn('ov.check', m.check) : '',
    ].filter(Boolean),
  };
}

function accountTile(a: Overzicht['account']): Tile {
  const { missing, href } = accountTuning(a);
  const foot = [tn('ov.devices', a.devices), t('ov.push', { v: notifySummary().toLowerCase() })].join(' · ');
  return {
    id: 'ovAccount', title: t('ov.account'), wide: true, href,
    value: missing ? tn('ov.accMissing', missing) : t('ov.accOk'),
    extra: tuner(a, motion()) + `<p class="small">${esc(foot)}</p>`,
  };
}

/** The phone's section list (U92): one line per Ik tab, from the same figures as the tiles. */
export function ikSums(o: Overzicht): { wiebetaaldwat?: string; muzikantkaart?: string; opnames?: string; invalwerk?: string; instellingen: string } {
  const m = o.money, { missing } = accountTuning(o.account);
  const acc = missing ? tn('ov.accMissing', missing) : t('ov.accOk');
  return {
    wiebetaaldwat: m ? (m.total > 0 ? '+ ' + euro(m.total) : m.total < 0 ? '− ' + euro(-m.total) : t('ov.even')) + (m.check ? ' · ' + tn('ov.check', m.check) : '') : undefined,
    muzikantkaart: o.card ? [t(o.card.on ? 'ov.cardOn' : 'ov.cardOff'), o.card.instruments.join(', ')].filter(Boolean).join(' · ') : undefined,
    opnames: o.own ? (o.own.recordings + o.own.media ? `${bytes(o.own.bytes)} · ${t('ov.ownWhat')}` : t('ov.ownEmpty')) : undefined,
    invalwerk: o.deps ? depLine(o.deps) : undefined,
    instellingen: `${t('ov.account')}: ${acc.charAt(0).toLowerCase()}${acc.slice(1)}`,
  };
}

/** Invalwerk in one line: what is still to come in, else the jobs to come, else the year. */
function depLine(d: NonNullable<Overzicht['deps']>): string {
  if (d.open_jobs) return tn('ov.depOpen', d.open_jobs, { amount: euro(d.open) });
  if (d.coming) return tn('dep.sumComing', d.coming);
  return d.year_jobs ? tn('ov.depYear', d.year_jobs, { amount: euro(d.year) }) : t('ov.depWhat');
}

export function tilesOf(o: Overzicht): Tile[] {
  const out: Tile[] = [bandsTile(o)];
  if (o.money) out.push(moneyTile(o.money));
  if (o.storage) out.push({
    id: 'ovStorage', title: t('ov.storage'), value: bytes(o.storage.bytes), href: '/opnames',
    lines: [t('ov.storageWhat'), o.storage.private ? t('ov.storagePrivate', { size: bytes(o.storage.private) }) : ''].filter(Boolean),
  });
  // Recordings and media of no band (ownership step 5): yours alone, /ik/opnames.
  // In no band it is there empty too (the server sends it then): where to add one.
  if (o.own) out.push({ id: 'ovOwn', title: t('ov.own'), value: o.own.recordings + o.own.media ? bytes(o.own.bytes) : t('ov.ownEmpty'), href: '/ik/opnames', lines: [t('ov.ownWhat')] });
  // Own notes a former membership handed over (E93, /ik/aantekeningen): only when there are any.
  if (o.notes_kept || o.notes_here) out.push({ id: 'ovNotes', title: t('keptNotes.title'), value: tn('keptNotes.count', (o.notes_kept ?? 0) + (o.notes_here ?? 0)), href: '/ik/aantekeningen', lines: [t('keptNotes.what')] });
  if (o.card) out.push({
    id: 'ovCard', title: t('ik.tabCard'), value: t(o.card.on ? 'ov.cardOn' : 'ov.cardOff'), href: '/ik/muzikantkaart',
    lines: [[o.card.instruments.join(', '), o.card.region ?? ''].filter(Boolean).join(' · '), o.card.invallerlijst ? t('ov.cardInvaller') : ''].filter(Boolean),
  });
  out.push(accountTile(o.account));
  return out;
}

const CSS = `
.ovmachine{padding:12px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}.ovmachine h3,.ovmachine p{margin:4px 0}
@media(min-width:850px){.ovmachine{display:grid;grid-template-columns:1fr auto;align-items:center}.ovmachine p{grid-column:1/-1}}
#ikOverview{display:grid;gap:18px;grid-template-columns:minmax(0,1fr);container:overview / inline-size}
/* Two to six tiles depending on memberships, storage and account access.
   Keep the reading order and let a short last row share the available space. */
@container overview (min-width:720px){
  #ikOverview .tgrid{display:flex;flex-wrap:wrap}
  #ikOverview .tile{flex:1 1 232px}
  #ikOverview .tile.wide{flex:1.35 1 282px}
  #ikOverview .tgrid:has(>:nth-child(5))>.tile{flex-basis:max(232px,30%)}
}
#ikOverview .ovpic{display:block;border-radius:50%}
#ikOverview .ovband{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--line)}
#ikOverview [data-aanhang-follow]{min-height:44px}
#ikOverview .ovband:first-of-type{border-top:0}
#ikOverview .ovband b{font-weight:700}
#ikOverview .ovjoin{background:none;border:0;padding:6px 0;color:var(--accent-text);font:inherit;font-size:14px;font-weight:600;cursor:pointer;justify-self:start;display:inline-flex;gap:6px;align-items:center;min-height:40px}
#ikOverview .ovjoin svg{width:16px;height:16px}
#ikCrew{display:flex;align-items:center;gap:10px;min-height:48px;white-space:normal;text-align:left;padding-block:6px}
#ikCrew .ic{flex:none}#ikCrew span{margin-left:auto;text-align:right}
#ovDeps{display:flex;align-items:center;gap:10px;min-height:48px;padding:6px 12px;border:1px solid var(--line);border-radius:10px;color:var(--ink);text-decoration:none;min-width:0}
#ovDeps .ic{flex:none}#ovDeps span{margin-left:auto;text-align:right}#ovDeps:hover b{text-decoration:underline}
@media(max-width:700px){
  /* Make room for a second band and the gig tasks row on a phone. Keep
     two lines per section and let the membership text wrap in its column. */
  #ikOverview{gap:8px}
  #ikOverview #ovDeps{display:none} /* the section list has its row (like Wie betaalde wat, the card, Mijn opnames) */
  #ikOverview .secrow{min-height:48px;line-height:1.25;padding:4px 12px}
  #ikOverview .ovband{display:grid;grid-template-columns:fit-content(45%) minmax(0,1fr);overflow-wrap:anywhere}
}
#ikOverview .ovwait{margin:0;font-size:16px}
#ikOverview .ovwait a{display:flex;align-items:center;min-height:48px;line-height:1.35;color:var(--ink);font-weight:600;text-decoration:none}
#ikOverview .ovwait a:hover{text-decoration:underline}
#ikOverview .ovActions{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;align-items:start}
#ikOverview #ovWeek{max-width:none;min-width:0;margin:0}
#ikOverview #ovWeek>summary{cursor:pointer;line-height:48px}
#ikOverview #ovWeekBody a{color:var(--accent-text);text-underline-offset:3px} /* the plein lines (M67) read like Deze week in je pleinen */
#ikOverview #ovWeekBody .plwlines{padding-left:18px}
@container overview (min-width:880px){
  #ikOverview .ovActions{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
  #ikOverview .ovActions:has(#ikCrew),#ikOverview .ovActions:has(#ovDeps){grid-template-columns:repeat(3,minmax(0,1fr))}
  #ikOverview .ovActions:has(#ovWeek[open]){grid-template-columns:repeat(2,minmax(0,1fr))}
  #ikOverview #ovWeek[open],#ikOverview .ovActions:not(:has(#ikCrew)):has(#ovWeek[open]) .ovwait{grid-column:1/-1}
}
`;
let styled = false;
let render = 0;

/** Draw Ik → Overzicht into root; `list` is the phone's section list under the Kop (ik.ts, U92). */
export async function showOverview(root: HTMLElement, list: (o?: Overzicht) => string = () => '') {
  style();
  if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }
  const me = app.me;
  if (!me) return;
  crewInbox(); // /ik#crew=… and /ik?crew=… open the crew board, as before
  const turn = ++render;
  const pic = `<a class="ovpic" href="/ik/profiel" aria-label="${esc(t('ov.editProfile'))}" data-tip="${esc(t('ov.editProfile'))}">${avatar(me, 64)}</a>`;
  if (!root.querySelector('.tkop')) root.innerHTML = kop({ pic, title: me.name, context: '', summary: t('common.loading') }) + list();
  const r = await api<Overzicht>('GET', '/api/me/overzicht', undefined, true);
  if (turn !== render || me.id !== app.me?.id || root.hidden) return;
  if (!r.ok) { root.innerHTML = kop({ pic, title: me.name, summary: t('ov.unavailable') }) + list(); return }
  const o = r.j, sum = summaryOf(o);
  const wait = `<p class="ovwait" id="ovWait"><a href="/vandaag">${o.todo_count ? tn('ov.waits', o.todo_count) : t('ov.waitsNone')} · ${t('ov.toToday')} ›</a></p>`;
  const crew = !!me.account ? `<button type="button" id="ikCrew" aria-haspopup="dialog">
    ${icon('flag')}<b>${esc(t('myCrew.title'))}</b>
    <span class="small">${esc(o.crew_count ? t('myCrew.count', { n: o.crew_count }) : t('myCrew.gigs'))}</span>${icon('right')}</button>` : '';
  const machines=(o.machines??[]).map(m=>`<section class="ovmachine" data-my-machine>
    <h3>${esc(t('ov.machine'))} · ${esc(m.name)}</h3>
    <strong>${esc(m.can_stop?t('ov.stopOK'):t('ov.stopWait'))}</strong>
    <p class="small">${esc(tn('ov.assigned',m.duties))} · ${esc(t('ov.busy',{n:m.running}))} · ${esc(m.free==null?t('ov.noFree'):t('ov.free',{size:bytes(m.free)}))}</p>
    ${m.can_stop?'':'<p class="small">'+esc(t('ov.transfer'))+'</p>'}
  </section>`).join('');
  // Invalwerk (E92): your jobs as an invaller, fee and paid; yours alone. A row beside Mijn taken
  // (a personal list, like it), so bands, card and account stay one row of tiles on a laptop;
  // on a phone the section list has its row.
  const deps = o.deps ? `<a id="ovDeps" href="/ik/invalwerk">${icon('card')}<b>${esc(t('dep.title'))}</b>
    <span class="small">${esc(depLine(o.deps))}</span>${icon('right')}</a>` : '';
  root.innerHTML = kop({ pic, title: me.name, context: contextLine(o.bands), summary: sum.text, kind: sum.kind }) + machines + list(o) + tiles(tilesOf(o)) + '<div class="ovActions">' + crew + deps + wait
    + `<details id="ovWeek" class="tkpanel"><summary>${uiText('uiIk.mijnWeekoverzicht')}</summary><div id="ovWeekBody"></div></details></div>`;
  root.querySelector('#ikCrew')?.addEventListener('click', myCrew);
  if(o.card?.on){
    const live=document.createElement('span');
    live.id='ovLive';root.querySelector('.tkoptext')!.append(live);
    mountCardLive(live,true);
  }
  const week = root.querySelector<HTMLDetailsElement>('#ovWeek')!;
  week.ontoggle = () => { if (week.open) void showWeek(week.querySelector('#ovWeekBody')!) };
  if (location.hash === '#week') { week.open = true; week.scrollIntoView({ block: 'start' }) }
  bindList(root);
  root.querySelector<HTMLButtonElement>('[data-code]')?.addEventListener('click', () => void joinWithCode());
  root.querySelectorAll<HTMLAnchorElement>('a[data-switch]').forEach(a => a.onclick = e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    if (a.dataset.switch === band()) nav(a.dataset.path!); else switchTo(a.dataset.switch!, a.dataset.path!);
  });
}
