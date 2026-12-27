// Translate structured refusals at the point of display. api() must keep
// machine codes intact for callers. A message on a successful response or
// a pause may be written by a person and is deliberately not handled here.
import { t, locale, fmtDate } from './i18n.ts';

interface Refusal {
  code?: string;
  error?: string;
  reach?: string;
  until?: number;
  available_from?: string;
  band_blocked?: boolean;
  refused?: string;
  invites_paused?: boolean;
  everyone?: boolean;
  as_band?: boolean;
  slow?: number;
  wait?: number;
  promo?: boolean;
}

const validation = new Map([
  ['gig_member', 'uiError.gig_member'],
  ['gig_upcoming', 'uiError.gig_upcoming'],
  ['gig_stale', 'uiError.gig_stale'],
  ['gig_scope', 'uiError.gig_scope'],
  ['gig_public', 'uiError.gig_public'],
  ['gig_region', 'uiError.gig_region'],
  ['gig_length', 'uiError.gig_length'],
  ['gig_forum', 'uiError.gig_forum'],
  ['gig_slow', 'uiError.gig_slow'],
  ['gig_support', 'uiError.gig_support'],
  ['gig_open', 'uiError.gig_open'],
  ['gig_daily', 'uiError.gig_daily'],
  ['gig_promo', 'uiError.gig_promo'],
  ['topic_fields', 'uiError.topic_fields'],
  ['topic_reason', 'uiError.topic_reason'],
  ['topic_limit', 'uiError.topic_limit'],
  ['pin_limit', 'uiError.pin_limit'],
]);
const booking = new Map([
  ['ask_limit', 'uiError.ask_limit'],
  ['band_week', 'uiError.band_week'],
  ['not_called', 'uiError.not_called'],
  ['not_candidate', 'uiError.not_candidate'],
  ['state', 'uiError.state'],
  ['decided', 'uiError.decided'],
  ['busy', 'uiError.busy'],
]);
type Scope = 'pair' | 'common' | 'booking' | 'forum' | 'board' | 'invites' | 'admin';

// The board returns a local calendar day. Display the same day even on
// devices west of UTC. Older servers still get an undated explanation.
function boardDay(iso?: string) {
  if (!iso || !/^\d{4}-\d\d-\d\d$/.test(iso)) return '';
  const day = new Date(iso);
  if (!Number.isFinite(day.getTime())) return '';
  return day.toLocaleDateString(locale(), { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

/** Only known codes yield copy. Leave the screen's contextual fallback
 * intact for unknown errors, offline responses and provider diagnostics. */
export function serverProblem(reply: unknown, scope: Scope = 'common'): string | undefined {
  if (!reply || typeof reply !== 'object') return;
  const r = reply as Refusal;
  if (r.band_blocked) return t('firstsub.bandBlocked');
  if (r.refused === 'tor') return t('abuse.tor');
  if (r.refused === 'busy') return t('abuse.busy');
  if (r.refused === 'disposable') return t('abuse.disposable');
  if (r.reach === 'blocked') return t('firstsub.blocked');
  if (r.reach === 'frozen') return t('uiError.frozen');
  if (r.reach === 'probation') {
    if (scope === 'invites' && r.until && Number.isFinite(r.until)) {
      return t('uiError.invites_after', { day: fmtDate(r.until, { day: 'numeric', month: 'long' }) });
    }
    return t('uiError.probation');
  }
  const key = r.code && validation.get(r.code);
  if (key) return t(key);
  switch (scope) {
    case 'board':
      switch (r.code) {
        case 'frozen': return t('uiError.frozen');
        case 'lid': return t('uiError.board_lid');
        case 'tier': return t('uiError.board_tier');
        case 'band': return t('uiError.board_band');
        case 'card': return t('uiError.board_card');
        case 'young': case 'probation': {
          const day = boardDay(r.available_from);
          return day ? t(r.code === 'young' ? 'uiError.board_young' : 'uiError.board_probation', { day })
            : t(r.code === 'young' ? 'uiError.board_later' : 'firstsub.probation');
        }
      }
      break;
    case 'invites':
      if (r.invites_paused) return t('uiError.invites_paused');
      if (r.error === 'allowlist') return t('uiError.allowlist');
      break;
    case 'booking':
      if (r.code && booking.has(r.code)) return t(booking.get(r.code)!);
      if (r.error === 'region and kinds') return t('uiError.booking_fields');
      break;
    case 'forum':
      if (r.everyone) return t('uiError.forum_everyone');
      if (r.as_band) return t('uiError.forum_band');
      if (r.promo) return t('uiError.forum_promo');
      if (r.slow) {
        const seconds = r.wait ?? r.slow;
        return Number.isFinite(seconds) ? t('uiError.forum_wait', { seconds }) : t('uiError.gig_slow');
      }
      break;
    case 'admin':
      switch (r.error) {
        case 'unknown plan': return t('uiError.plan');
        case 'unknown badge': return t('uiError.badge');
        case 'unknown policy page': return t('uiError.policy');
        case 'unknown band status': return t('uiError.band_status');
        case 'bands_per_week 0–100, pow_bits 8–28 or card_quota_mb 1–100000': return t('uiError.admin_number');
        case 'access mode must be open or allowlist': return t('uiError.admin_access');
      }
      return t('uiError.admin_fields');
  }
  // An explicit self-block has different guidance from a private refusal.
  // Never infer that another person blocked the requester.
  if (r.error === 'blocked' && scope === 'pair') return t('uiError.own_block');
  if (r.error === 'for band members') return t('uiError.pair');
  if (r.error === 'spaces are for lids and invallers') return t('uiError.space');
}

/** Default for forms without more specific guidance. */
export function saveProblem(status: number): string {
  if (!status) return t('uiError.offline');
  if (status === 404 || status === 410) return t('uiError.absent');
  if (status === 400 || status === 422) return t('uiError.invalid');
  return t('uiError.save');
}
