// Pure helpers for session photos and videos (docs/SESSION_PHOTOS.md):
// the night key, the capture time from EXIF / MP4 metadata (read in the
// browser before upload, since the server strips it) and the lightbox's
// zoom and swipe math. No DOM; tested in mediapure.test.ts.

/** A night: the Opnames library's session key (store.NightKey), n2026-12-12_avond_5 (event 0 without one). */
export function nightKey(day: string, part?: string, event?: number): string {
  return `n${day}_${part ?? ''}_${event ?? 0}`;
}
export function parseNight(key: string): { day: string; part: string; event: number } | null {
  const m = /^n(\d{4}-\d{2}-\d{2})_(middag|avond|)_(\d{1,15})$/.exec(key);
  return m ? { day: m[1], part: m[2], event: +m[3] } : null;
}

/** Where a night opens (I09, one page per evening): an evening with an appointment is that
 *  appointment's page on Erna; a recording without one keeps the library's night page. */
export function nightHref(key: string, member = true): string {
  const n = parseNight(key);
  // Aanhang has no appointment page: their night stays the library's (main.ts).
  return n?.event && member ? `/afspraak/${n.event}?fase=erna` : `/opnames/sessie/${key}`;
}

/** The day a session belongs to at this moment (local time): until 04:00 it is still the evening before. */
export function sessionDay(now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() < 4 ? 1 : 0), 12);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** A night that is happening now: its day is today's session day, or the calendar day after midnight (the quick *Foto/video* action shows there). */
export function isTonight(key: string, now: Date) {
  const d = parseNight(key)?.day;
  return !!d && (d === sessionDay(now) || d === sessionDay(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)));
}

/** "2026:12:12 21:40:00" (+ "+01:00") to unix ms; local time when there is no offset. */
export function exifTime(dto: string, offset = ''): number {
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(dto);
  if (!m) return 0;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (y < 1990) return 0;
  const o = /^([+-])(\d{2}):(\d{2})$/.exec(offset);
  if (o) return Date.UTC(y, mo - 1, d, h, mi, s) - (o[1] === '-' ? -1 : 1) * (+o[2] * 60 + +o[3]) * 60000;
  return new Date(y, mo - 1, d, h, mi, s).getTime();
}

/** DateTimeOriginal (+ OffsetTimeOriginal) of a JPEG's first bytes, unix ms (0: none). */
export function jpegTaken(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 0;
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const m = b[p + 1], n = (b[p + 2] << 8) | b[p + 3];
    if (m === 0xda || n < 2) break;
    if (m === 0xe1 && String.fromCharCode(...b.subarray(p + 4, p + 10)) === 'Exif\0\0') return tiffTaken(b.subarray(p + 10, p + 2 + n));
    p += 2 + n;
  }
  return 0;
}
function tiffTaken(t: Uint8Array): number {
  if (t.length < 8) return 0;
  const le = t[0] === 0x49, u16 = (o: number) => le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1];
  const u32 = (o: number) => (le ? (t[o] | (t[o + 1] << 8) | (t[o + 2] << 16) | (t[o + 3] << 24)) : ((t[o] << 24) | (t[o + 1] << 16) | (t[o + 2] << 8) | t[o + 3])) >>> 0;
  const entries = (off: number) => { const out: [number, number, number, number][] = []; if (off + 2 > t.length) return out; const n = u16(off); for (let i = 0; i < n && i < 512; i++) { const p = off + 2 + i * 12; if (p + 12 > t.length) break; out.push([u16(p), u16(p + 2), u32(p + 4), p + 8]) } return out };
  const ascii = (e: [number, number, number, number]) => { const [, typ, count, vp] = e; if (typ !== 2 || !count || count > 64) return ''; const at = count <= 4 ? vp : u32(vp); return at + count > t.length ? '' : String.fromCharCode(...t.subarray(at, at + count)).replace(/[\0 ]+$/, '') };
  let dto = '', oto = '';
  for (const e of entries(u32(4))) if (e[0] === 0x8769) for (const x of entries(u32(e[3]))) { if (x[0] === 0x9003) dto = ascii(x); if (x[0] === 0x9011) oto = ascii(x) }
  return dto ? exifTime(dto, oto) : 0;
}

/** Reads bytes [at, at+n) of a file (a slice of a File, or a buffer in tests). */
export type ReadAt = (at: number, n: number) => Promise<Uint8Array>;

/** The creation time in an MP4/MOV's mvhd (UTC), unix ms (0: none). Walks top-level boxes only, reading their headers. */
export async function movTaken(read: ReadAt, size: number): Promise<number> {
  const be32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  for (let off = 0, k = 0; off + 8 <= size && k < 64; k++) {
    const h = await read(off, 16);
    let n = be32(h, 0), hl = 8;
    const typ = String.fromCharCode(...h.subarray(4, 8));
    if (n === 1) { n = be32(h, 8) * 2 ** 32 + be32(h, 12); hl = 16 } else if (n === 0) n = size - off;
    if (n < hl) return 0;
    if (typ === 'moov') {
      const body = await read(off + hl, Math.min(n - hl, 4096));
      for (let p = 0; p + 8 <= body.length;) {
        const cn = be32(body, p), ct = String.fromCharCode(...body.subarray(p + 4, p + 8));
        if (ct === 'mvhd') {
          const v = body[p + 8], secs = v === 1 ? be32(body, p + 12) * 2 ** 32 + be32(body, p + 16) : be32(body, p + 12);
          const ms = Date.UTC(1904, 0, 1) + secs * 1000;
          return secs && new Date(ms).getUTCFullYear() >= 2000 && ms < Date.now() + 2 * 864e5 ? ms : 0;
        }
        if (cn < 8) break;
        p += cn;
      }
      return 0;
    }
    off += n;
  }
  return 0;
}

// ---------- the lightbox ----------

export interface View { scale: number; x: number; y: number }
/** Keep a zoomed image covering its box: pan only as far as the edges. w,h: the fitted image size. */
export function clampView(v: View, w: number, h: number, min = 1, max = 5): View {
  const scale = Math.min(max, Math.max(min, v.scale));
  const mx = Math.max(0, (w * scale - w) / 2), my = Math.max(0, (h * scale - h) / 2);
  return { scale, x: Math.min(mx, Math.max(-mx, v.x)), y: Math.min(my, Math.max(-my, v.y)) };
}
/** Zoom by factor around point (px, py) relative to the box centre. */
export function zoomAt(v: View, factor: number, px: number, py: number, w: number, h: number): View {
  const s = Math.min(5, Math.max(1, v.scale * factor)), k = s / v.scale;
  return clampView({ scale: s, x: px - (px - v.x) * k, y: py - (py - v.y) * k }, w, h);
}
/** A horizontal swipe when not zoomed: -1 previous, 1 next, 0 none. */
export function swipeDir(dx: number, dy: number, dt: number, zoomed: boolean): -1 | 0 | 1 {
  if (zoomed || Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.8 || dt > 800) return 0;
  return dx < 0 ? 1 : -1;
}
/** The swipe-down-to-close gesture. */
export const swipeClose = (dx: number, dy: number, zoomed: boolean) => !zoomed && dy > 90 && Math.abs(dx) < dy * 0.6;

export interface VideoConnection { saveData?: boolean; effectiveType?: string; downlink?: number }

/** A hint at open time only. Never probe the connection or switch a playing
 * video mid-stream. Unknown speeds keep the usual copy. */
export function preferLowVideo(enabled: boolean, connection?: VideoConnection) {
  return enabled || !!connection?.saveData || ['slow-2g', '2g', '3g'].includes(connection?.effectiveType ?? '') ||
    (connection?.downlink !== undefined && connection.downlink > 0 && connection.downlink < 2);
}
