import { t as uiText } from './i18n.ts';
// The Dutch city regions (DESIGN §6.6) for band pages, the Muzikantkaart,
// pleinen and scene events. The one list lives on the server
// (internal/server/regions.go) and comes from GET /api/regions: the app keeps
// no copy. A coarse region, never an address.

export interface Region { id: string; name: string }

let list: Region[] = [];
let loading: Promise<Region[]> | null = null;

/** Fetch the list once (later calls share it). */
export function loadRegions(): Promise<Region[]> {
  if (list.length) return Promise.resolve(list);
  loading ??= fetch('/api/regions', { credentials: 'same-origin' })
    .then(r => r.ok ? r.json() as Promise<Region[]> : [])
    .then(rs => (list = Array.isArray(rs) ? rs : [], list))
    .catch(() => [])
    .finally(() => { loading = null });
  return loading;
}

/** The list as loaded ([] before loadRegions resolved). */
export const regions = (): readonly Region[] => list;

/** The label of a region id ('' for none or unknown). */
export function regionName(id: string): string {
  return list.find(r => r.id === id)?.name ?? '';
}

/** <option>s for a region select, with an empty first choice. A stored value
 *  that is not on the list (older free text) stays selectable as itself. */
export function regionOptions(selected: string, empty = uiText('firstcard.noRegion')): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const old = selected && !list.some(r => r.id === selected) ? `<option value="${esc(selected)}" selected>${esc(selected)}</option>` : '';
  return `<option value="">${esc(empty)}</option>${old}` + list.map(({ id, name }) => `<option value="${id}"${id === selected ? ' selected' : ''}>${esc(name)}</option>`).join('');
}
