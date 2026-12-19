// The band's own numbers (DESIGN §7.0.5, U29): plays per release per ISO
// week and the follower total, for lids, in Band → Bandpagina → Uitgaven.
// Pure helpers; the section itself is releases.ts (showOwnReleases).
// Counts only: the server never says who listened or who follows.

export interface WeekPlays { week: string; plays: number }
export interface ReleaseNumbers { id: number; total: number; weeks: WeekPlays[] }
export interface BandNumbers { followers: number; week: string; releases: ReleaseNumbers[] }

/** The ISO week of d as the server writes it: "2026-W51". */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day); // the Thursday of this week names its year
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
}

/** The plays of the last n weeks up to now, oldest first, 0 for a quiet week. */
export function lastWeeks(weeks: WeekPlays[], now: Date, n = 12): { week: string; plays: number }[] {
  const by = new Map(weeks.map(w => [w.week, w.plays]));
  const out: { week: string; plays: number }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const wk = isoWeek(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7 * i));
    out.push({ week: wk, plays: by.get(wk) ?? 0 });
  }
  return out;
}

const times = (n: number) => n === 1 ? '1 keer' : `${n} keer`;

/** The quiet line on a release's row: "30 keer beluisterd · 12 deze week". */
export function playsLine(r: ReleaseNumbers | undefined, week: string): string {
  if (!r || !r.total) return 'Nog niet beluisterd';
  const now = r.weeks.find(w => w.week === week)?.plays ?? 0;
  return `${times(r.total)} beluisterd${now ? ` · ${now} deze week` : ''}`;
}

/** The two figures above the list. */
export function summary(n: BandNumbers): { followers: string; week: string } {
  const week = n.releases.reduce((s, r) => s + (r.weeks.find(w => w.week === n.week)?.plays ?? 0), 0);
  return {
    followers: n.followers === 1 ? '1 volger' : `${n.followers} volgers`,
    week: week ? `${times(week)} beluisterd deze week` : 'Deze week nog niet beluisterd',
  };
}

/** The overview tile's extra line ('' when nothing was played this week). */
export function weekTileLine(plays: number | undefined): string {
  return plays ? `${times(plays)} beluisterd deze week` : '';
}
