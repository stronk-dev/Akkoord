// Account and request refusals carry a stable reason, sometimes with a more
// specific Dutch explanation (including dates). Never expose a block reason.
import { lang, t } from './i18n.ts';

interface Refusal { code?: string; reach?: string; message?: string; closed?: boolean; band_blocked?: boolean; error?: string }

export function invalReason(reply: unknown, fallback: string): string {
  const r = reply as Refusal | undefined;
  if (lang() === 'nl' && r?.message) return r.message;
  if (r?.band_blocked) return t('firstsub.bandBlocked');
  if (r?.closed) return t('firstsub.closed');
  if (r?.error === 'weekly limit') return t('firstsub.week');
  switch (r?.code || r?.reach) {
    case 'tier': return t('firstsub.tier');
    case 'young': return t('firstsub.young');
    case 'probation': return t('firstsub.probation');
    case 'frozen': return t('firstsub.frozen');
    case 'blocked': return t('firstsub.blocked');
    case 'dates': return t('firstsub.dates');
    case 'last_minute': return t('firstsub.lastLimit');
    case 'open': return t('firstsub.inProgress');
    case 'event': return t('firstsub.event');
    case 'forbidden': return t('firstsub.forbidden');
    case 'region': return t('firstsub.regionFirst');
    case 'instruments': return t('firstsub.select');
    case 'link': return t('firstsub.links');
    case 'instrument': return t('firstsub.jamInst');
    case 'range': return t('firstsub.freeRange');
    case 'list': return t('firstsub.freeOff');
    case 'max': return t('firstsub.freeMax');
    default: return fallback;
  }
}
