import { locale, t as uiText, uiTable } from './i18n.ts';
// Band badges set by the server admin (Beheer, Officieel, Geverifieerd,
// custom ones), and the words for what the server's rules refuse (pauses,
// the allowlist, plans, a paused band). DESIGN §6.4.
import { esc, tier } from './core.ts';
import { t as planText } from './i18n.ts';
import { icon } from './icons.ts';

export interface Badge { key: string; label: string; icon: string }

const CSS = `
.bdg{display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;line-height:1;padding:3px 7px 3px 5px;border-radius:10px;background:var(--line);color:var(--ink);vertical-align:.1em;white-space:nowrap}
.bdg .ic{width:12px;height:12px}
.bdg.b-beheer{background:#2a1d16;color:#f4ece4}
.bdg.b-officieel{background:var(--action);color:#fff}
.bdg.b-geverifieerd{background:var(--ok-fill);color:#fff}
.bdgs{display:inline-flex;gap:4px;flex-wrap:wrap;vertical-align:middle}
.tkfilter{display:flex;gap:12px;flex-wrap:wrap;align-items:center;font-size:14px}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const TIP: Record<string, string> = uiTable(() => ({
  beheer: uiText('uiIk.deBandVanDeBeheerders'),
  officieel: uiText('uiIk.doorDeBeheerderVanDeze'),
  geverifieerd: uiText('uiIk.doorDeBeheerderVanDeze2'),
}));

/** Pills for a band's badges ('' for none). */
export function badgePills(bs?: Badge[] | null): string {
  if (!bs?.length) return '';
  style();
  return `<span class="bdgs">${bs.map(b => `<span class="bdg b-${esc(b.key)}" data-badge="${esc(b.key)}" data-tip="${esc(TIP[b.key] ?? uiText('uiIk.gegevenDoorDeBeheerderVan'))}">${icon(b.icon)}${esc(b.label)}</span>`).join('')}</span>`;
}

const PAUSE: Record<string, string> = uiTable(() => ({
  invites: uiText('uiBand.nieuweUitnodigingenMakenStaatOp'),
  join: uiText('uiIk.aansluitenBijEenBandMet'),
  bands: uiText('uiIk.nieuweBandsBeginnenStaatOp'),
  requests: uiText('uiLanding.aanmeldenIsEvenGesloten'),
}));

/** A band's state (grace or read-only) and why, in words. */
export function bandStateText(s: { state: string; reason?: string; closes?: number; fallback?: string; move?: { role: string; state: string; peer?: string } }): string {
  if (s.reason === 'move') return moveText(s.move);
  if (s.state === 'draft') return uiText('draft.bar'); // M36: the request waits
  if (s.reason === 'afgewezen') return s.closes ? uiText('draft.refusedBar', { date: new Date(s.closes).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) }) : uiText('draft.refusedShort');
  if (s.reason === 'opheffen') {
    const when = s.closes ? `${uiText('uiBeheer.op')} ${new Date(s.closes).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })}` : uiText('uiIk.over30Dagen');
    const t = tier();
    if (t === 'aanhang') return `${uiText('uiIk.dezeBandWordt')} ${when} ${uiText('uiIk.opgehevenTotDanKunJe')}`;
    return `${uiText('uiIk.dezeBandWordt')} ${when} opgeheven: alles is alleen-lezen. Daarna wordt alles van de band gewist: liedjes, opnames, foto's en video's, en alle kanalen. Bewaar wat je wilt houden: je eigen gegevens onder Ik → Instellingen → Je gegevens en hulp${t === 'lid' ? uiText('uiIk.allesVanDeBandMet') : ''}. ${t === 'lid' ? uiText('uiIk.terugdraaienKanTotDieDag') : uiText('uiIk.eenLidKanHetTot')}`;
  }
  if (s.state === 'grace') return planText('plans.grace',{plan:s.fallback??'Basis'});
  if (s.reason === 'rustend') return uiText('uiIk.dezeBandRustAllesIs');
  if (s.reason === 'shutdown') return uiText('uiIk.dezeServerStoptAlleBands');
  if (s.reason === 'plan') return uiText('uiIk.hetPlanVanDezeBand');
  return uiText('uiIk.deBeheerderVanDezeServer');
}

/** A band read-only for a move (V10, DESIGN §9f): which side, and who must act. */
function moveText(m?: { role: string; state: string; peer?: string }): string {
  const host = m?.peer ?? ''; // the other server's host
  if (m?.role === 'target' && m.state === 'accepted') return uiText('moved.waitOld', { host: host || '?' });
  if (m?.role === 'target') return uiText('moved.received', { host: host || '?' });
  return uiText('moved.fenced');
}

/** What the server's rules said no to, in words (null: not such an answer). */
export function refusedText(j: any): string | null {
  if (!j) return null;
  const msg = j.message ? ` ${uiText('uiIk.berichtVanDeBeheerder')}${esc(j.message)}”` : '';
  if (j.paused && PAUSE[j.paused]) return PAUSE[j.paused] + msg;
  if ((j.readonly || j.refused === 'readonly') && j.reason === 'move') return uiText('moved.notSaved');
  if (j.readonly || j.refused === 'readonly') return bandStateText({ state: 'readonly', reason: j.reason }) + msg;
  if (j.draft || j.refused === 'draft') return uiText('draft.blocked');
  if (j.refused === 'allowlist') return uiText('uiIk.dezeServerLaatAlleenToegestane');
  if (j.refused === 'plan') return uiText('uiIk.hetPlanVanDezeBand2');
  if (j.refused === 'members') return uiText('uiIk.dezeBandHeeftHetMaximum');
  if (j.waiting) return uiText('uiIk.jeWachtNogOpGoedkeuring');
  if (j.limit) return `${uiText('uiIk.jeKunt')} ${j.per_week ?? 3} ${uiText('uiIk.nieuweBandsPerWeekBeginnen')}`;
  if (j.quota) return uiText('uiIk.deOpslagVanDezeBand');
  return null;
}
