// Member avatars: the uploaded picture, else 1–2 initials on a colour derived
// from the member id (stable across renames and devices). Pure string helpers
// without DOM, so they are unit-tested (avatar.test.ts).

export interface AvMember { id: number; name: string; avatar?: number }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** "Anna" → "A", "Anna de Vries" → "AV" (first and last word), "" → "?". */
export function initials(name: string): string {
  const first = (w: string) => /[\p{L}\p{N}]/u.exec(w)?.[0] ?? '';
  const words = name.trim().split(/\s+/).map(first).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0] : words[0] + words[words.length - 1]).toLocaleUpperCase('nl');
}

/** Hue 0..359 for a member id: golden-angle steps, so neighbours differ. */
export const avatarHue = (id: number) => Math.round((Math.abs(id) * 137.508) % 360);
export const avatarColor = (id: number) => `hsl(${avatarHue(id)} 52% 40%)`;
let apiBase = '/api'; // '/api/b/{band}' once the app knows its band (main.ts)
export const setAvatarBase = (b: string) => { apiBase = b };
export const avatarUrl = (id: number, version: number) => `${apiBase}/members/${id}/avatar?v=${version}`;

// Avatar versions of the band, by member id, so places that only know an id and
// a name (presence, ink layers) can show the picture too.
const known = new Map<number, number>();
export function rememberAvatars(ms: { id: number; avatar?: number }[]) { for (const m of ms) known.set(m.id, m.avatar ?? 0) }
export const avatarOf = (id: number) => known.get(id) ?? 0;

/** Round avatar, size in px. Decorative: put the name in text or a label nearby. */
export function avatar(m: AvMember, size = 24, cls = ''): string {
  const v = m.avatar ?? avatarOf(m.id), c = `av${cls ? ' ' + cls : ''}`;
  if (v) return `<img class="${c}" src="${avatarUrl(m.id, v)}" alt="" width="${size}" height="${size}" style="--s:${size}px" decoding="async" draggable="false">`;
  return `<span class="${c}" aria-hidden="true" style="--s:${size}px;--av:${avatarColor(m.id)};font-size:${Math.max(7, Math.round(size * 0.42))}px">${esc(initials(m.name))}</span>`;
}

/** A picture from a scoped URL (a plein message, a Muzikantkaart: the server
 *  decides who gets it), else the initials. Decorative, like avatar(). */
export function picAvatar(url: string, m: { id: number; name: string }, size = 24, cls = ''): string {
  const c = `av${cls ? ' ' + cls : ''}`;
  if (url) return `<img class="${c}" src="${esc(url)}" alt="" width="${size}" height="${size}" style="--s:${size}px" decoding="async" draggable="false">`;
  return avatar({ id: m.id, name: m.name, avatar: 0 }, size, cls);
}

/** Overlapping row of avatars with "+n" for the rest. */
export function avatarStack(ms: AvMember[], size = 16, max = 4): string {
  if (!ms.length) return '';
  const shown = ms.length > max ? ms.slice(0, max - 1) : ms, rest = ms.length - shown.length;
  return `<span class="avs" aria-hidden="true">${shown.map(m => avatar(m, size)).join('')}${rest ? `<span class="av more" style="--s:${size}px;font-size:${Math.max(7, Math.round(size * 0.5))}px">+${rest}</span>` : ''}</span>`;
}
