// Device preference for a deliberate tab choice. Never persist URLs, object
// identifiers, filters, drafts, or parameters from notices and shared links.
import type { Me } from './core.ts';
import { tabs, views } from './adminroute.ts';

export type Section = 'agenda' | 'band' | 'ik' | 'scene' | 'beheer' | 'oefenen' | 'opnames';

export function tabKey(me: Me | null, section: Section): string | undefined {
  if (!me?.account || (!me.id && me.tier !== 'geen')) return;
  return `akkoord.tabs.${me.account}.${me.workspace.id}.${me.id}.${section}`;
}

// Re-check current access on every read. A changed tier or an old or edited
// value must be as safe as opening the normal landing. Routes enforce access
// again, independently of this preference.
export function tabPath(me: Me | null, section: Section, value: unknown, phone: boolean): string | undefined {
  if (!me || typeof value !== 'string') return;
  const tier = me.tier ?? 'lid';
  const player = tier === 'lid' || tier === 'invaller';
  switch (section) {
    case 'agenda':
      if (!player) return;
      if (value === 'maand') return '/planner';
      if (value === 'week') return '/planner'; // Week is gone (G24): a remembered Week opens Maand
      if (value === 'geweest') return '/agenda/geweest';
      // Setlists have a separate rail entry on a wide screen.
      if (value === 'sets' && phone) return '/setlijsten';
      break;
    case 'ik':
      if (value === 'instellingen' || value === 'opnames') return '/ik/' + value;
      if ((tier !== 'geen' || me.home) && ['agenda', 'muzikantkaart', 'uitnodigen', 'wiebetaaldwat'].includes(value)) return '/ik/' + (value === 'wiebetaaldwat' ? 'geld' : value);
      break;
    case 'band':
      if (!player) return;
      if (value === 'spullen' && !(me.may?.includes('beheer') ?? tier === 'lid')) return;
      if (['leden', 'bandpagina', 'pot', 'podium', 'spullen', 'instellingen'].includes(value)) return '/band/' + (value === 'pot' ? 'geld' : value);
      break;
    case 'scene':
      if (tier === 'wacht' || (tier === 'geen' && !me.home)) return;
      if (value === 'luisteren') return '/scene/luisteren';
      if (value === 'agenda') return '/scene/spelen';
      if (value === 'bands' && player) return '/scene/bands';
      if (value === 'pleinen' && (player || me.musician)) return '/scene/pleinen';
      if (!(player || me.musician || tier === 'oud-lid' || tier === 'geen')) return;
      if (value === 'prikbord') return '/scene/prikbord';
      if (value === 'gids' || value === 'muzikanten') return '/scene/muzikanten';
      break;
    case 'beheer': {
      if (!me.admin) return;
      const [tab, view, extra] = value.split('.');
      const key = tabs.find(([k]) => k === tab)?.[0];
      if (!key || key === 'overzicht' || extra !== undefined) return;
      if (view === undefined) return '/beheer?tab=' + key;
      if (views[key]?.some(([k]) => k === view)) return `/beheer?tab=${key}&view=${view}`;
      break;
    }
    case 'oefenen':
      if (player && value === 'wissels') return '/oefenen?tab=wissels';
      break;
    case 'opnames':
      if (player && (value === 'loose' || value === 'whole')) return '/opnames?scope=' + value;
  }
}
