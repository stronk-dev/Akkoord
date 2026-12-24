// The pupil's recorder on /lesbrief/{token}/stuur (S98 P4): the parts that
// need no browser, so they are unit-tested.

/** The server's cap on a pupil's take, in seconds (lessonMaxSeconds). */
export const MAX_SECONDS = 15 * 60;

/** "mm:ss" of a number of seconds (whole seconds, never negative). */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** The first container the browser records, in the order the server sniffs best;
 *  '' lets the browser pick its own default. */
export function pickType(supported: (t: string) => boolean): string {
  for (const t of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/aac']) {
    try { if (supported(t)) return t } catch { /* an old browser throws on unknown types */ }
  }
  return '';
}

/** A file name for the upload; the server ignores it and sniffs the bytes. */
export function fileName(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('mp4') || m.includes('aac') || m.includes('m4a')) return 'opname.m4a';
  if (m.includes('ogg')) return 'opname.ogg';
  return 'opname.webm';
}

/** The level of one analyser frame (byte time-domain samples around 128), 0..1.
 *  RMS with a gentle curve, so speech and a quiet keyboard both move the meter. */
export function level(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) { const v = (samples[i] - 128) / 128; sum += v * v }
  const rms = Math.sqrt(sum / samples.length);
  return Math.min(1, Math.sqrt(rms * 2.5));
}

/** The upload's progress as a whole percentage, 0..100. */
export function percent(loaded: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round(loaded / total * 100)));
}

/** A word with {name} placeholders filled in. */
export function fill(text: string, p: Record<string, string | number> = {}): string {
  return text.replace(/\{(\w+)\}/g, (all, k) => k in p ? String(p[k]) : all);
}

/** The refusal the send page wrote (its role=alert line), or '' when there is none. */
export function refusal(page: string): string {
  const m = /<p class="err" role="alert">([^<]*)<\/p>/.exec(page);
  if (!m) return '';
  return m[1].replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k[0] === '#') return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[k];
  });
}

/** Where a finished upload landed: the receipt page, or '' when it did not get there. */
export function receiptOf(url: string, base: string): string {
  try {
    const u = new URL(url);
    return u.pathname.startsWith(base + '/jij/') ? u.pathname + u.search : '';
  } catch { return '' }
}
