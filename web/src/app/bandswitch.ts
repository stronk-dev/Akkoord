import type { Tier } from './core.ts';

// Keep only destinations whose meaning carries across workspaces. Never
// replay an object ID, invitation, filter, edit mode or action on another band.
export function switchPath(path: string, search: string, tier: Tier = 'lid', musician = false): string {
  const p = path.replace(/\/$/, '');
  const full = tier === 'lid' || tier === 'invaller';
  if (/^\/ik(?:\/(?:profiel|instellingen|account|agenda|privacy|muzikantkaart|uitnodigen|wiebetaaldwat|opnames|invalwerk|aantekeningen))?$/.test(p)) return p;
  if (tier === 'wacht' || tier === 'geen') return '/vandaag';
  if (/^\/(?:vandaag|overleg|scene(?:\/(?:luisteren|spelen))?)$/.test(p)) return p;
  if ((full || musician) && p === '/scene/pleinen') return p;
  if ((full || musician || tier === 'oud-lid') && /^\/scene\/(?:prikbord|muzikanten)$/.test(p)) return p;
  if ((full || tier === 'aanhang') && /^\/(?:opnames|agenda)$/.test(p)) return p;
  if (!full) return '/vandaag';
  if (/^\/(?:liedjes|setlijsten|oefenen|grepen|agenda\/geweest|scene\/bands)$/.test(p)) return p;
  if (/^\/band(?:\/(?:leden|leerlijst|statistiek|kroniek|afspraken|spullen|pot|podium|podiumplan|videos|bandpagina|instellingen))?$/.test(p)) return p;
  if (/^\/planner(?:\/\d{4}-(?:0[1-9]|1[0-2]))?$/.test(p)) {
    const day = new URLSearchParams(search).get('dag') || '';
    if (/^\d{4}-\d\d-\d\d$/.test(day) && p === '/planner/' + day.slice(0, 7)) {
      const date = new Date(day + 'T00:00Z');
      if (Number.isFinite(+date) && date.toISOString().slice(0, 10) === day) return p + '?dag=' + day;
    }
    return p;
  }
  return '/vandaag';
}
