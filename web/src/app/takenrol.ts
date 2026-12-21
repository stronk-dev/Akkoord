import { accent, fermata, INK, STATUS_COLOUR } from './staff.ts';

/** Song performances, already filtered to the recordings the viewer can hear. */
export interface RollTake {
  key: string;
  day: string;
  recording: number;
  start: number;
  duration: number;
  rating: number;
  rated: boolean;
  gig: boolean;
  favourite: boolean;
  ref: boolean;
}

export function takeRoll(takes: RollTake[], width: number) {
  const ordered = [...takes].sort((a, b) => a.day.localeCompare(b.day) || a.recording - b.recording || a.start - b.start);
  const latest = ordered.at(-1), ref = ordered.find(t => t.ref);
  const since = ref ? ordered.slice(ordered.indexOf(ref) + 1) : [];
  const visible = width < 540 ? ordered.slice(-5) : ordered;
  // Keep the dates proportional where possible. Reserve one full tap target
  // per performance, including multiple takes recorded on the same evening.
  const step = 58, span = Math.max(width, visible.length * step);
  const time = (t: RollTake) => Date.parse(t.day) || 0;
  const first = visible.length ? time(visible[0]) : 0;
  const days = latest ? time(latest) - first : 0;
  let previous = -step / 2;
  const marks = visible.map((t, i) => {
    const fraction = days > 0 ? (time(t) - first) / days : (i + .5) / visible.length;
    const ideal = step / 2 + fraction * (span - step);
    const x = Math.max(previous + step, Math.min(ideal, span - (visible.length - i - .5) * step));
    previous = x;
    return { ...t, x, w: Math.max(12, Math.min(42, t.duration / 8)), h: 10 + 9 * t.rating, latest: t === latest };
  });
  return { marks, span, latest, ref, since };
}

/** Cached chapter peaks when present. The placeholder is deliberately the
 * same for every performance, so it cannot suggest a difference in sound. */
export function rollWave(t: { w: number; h: number; gig: boolean; ref: boolean }, peaks: number[]) {
  const values = peaks.length ? peaks : [.32, .7, .45, 1, .61, .8, .36];
  const pitch = t.w / values.length;
  const bars = values.map((value, i) => {
    const h = Math.max(2, value * t.h);
    return `<rect x="${28 - t.w / 2 + pitch * i}" y="${32 - h / 2}" width="${pitch * .7}" height="${h}" rx=".8" fill="${t.gig ? INK : STATUS_COLOUR.oefenen}"/>`;
  }).join('');
  return `<svg width="56" height="64" viewBox="0 0 56 64" aria-hidden="true">${bars}${t.gig ? accent(28, 57, INK) : ''}${t.ref ? fermata(28, 10, INK) : ''}</svg>`;
}
