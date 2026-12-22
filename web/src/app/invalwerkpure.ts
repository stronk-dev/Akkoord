// Invalwerk (E92, invalwerk.ts): the pure part. Which group a job is in,
// in which order, and the CSV of the list. No DOM, no catalogue.

export interface DepJob {
  id: number; source: 'band' | 'own'; day: string; band: string; part?: string; place?: string;
  band_fee?: number; own_fee?: number; fee?: number; paid_at?: number; note?: string;
  unconfirmed?: boolean; stale?: 'geschrapt' | 'weg' | 'los'; band_slug?: string;
}
export interface DepGroups { open: DepJob[]; coming: DepJob[]; paid: DepJob[] }

/** Nog niet betaald (past, oldest first: who to chase), Komend (soonest
 *  first), Betaald (newest first). A job of today counts as played. */
export function groupJobs(jobs: DepJob[], today: string): DepGroups {
  const g: DepGroups = { open: [], coming: [], paid: [] };
  for (const j of jobs) (j.paid_at ? g.paid : j.day > today ? g.coming : g.open).push(j);
  const asc = (a: DepJob, b: DepJob) => a.day.localeCompare(b.day) || a.id - b.id;
  g.open.sort(asc); g.coming.sort(asc); g.paid.sort((a, b) => asc(b, a));
  return g;
}

/** The band's figure differs from the person's own amount (shown as a hint). */
export const bandDiffers = (j: DepJob) => j.own_fee != null && j.band_fee != null && j.own_fee !== j.band_fee;

/** One CSV cell: quoted when needed, never a formula. */
export function cell(v: string): string {
  if (/^[=+@-]/.test(v) && !/^-?\d/.test(v)) v = "'" + v;
  return /[;"\n\r]/.test(v) ? '"' + v.replaceAll('"', '""') + '"' : v;
}

/** The list as CSV (semicolons; amounts with the locale's decimal sign, no
 *  thousands sign; dates as YYYY-MM-DD so every spreadsheet sorts them). */
export function depCsv(jobs: DepJob[], head: string[], words: { paid: string; open: string; own: string; band: string }, decimal: string): string {
  const amt = (c?: number) => c == null ? '' : (c / 100).toFixed(2).replace('.', decimal);
  const rows = [head.map(cell).join(';')];
  for (const j of [...jobs].sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id)) {
    rows.push([j.day, j.band, j.part ?? '', j.place ?? '', amt(j.fee), j.paid_at ? words.paid : words.open, j.source === 'own' ? words.own : words.band, j.note ?? ''].map(cell).join(';'));
  }
  return rows.join('\r\n') + '\r\n';
}
