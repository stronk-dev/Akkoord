// The chosen date of a browser date or datetime-local field, in words in the
// member's language. The field's own display follows the browser's language
// in some browsers (Chrome shows 02/06/2027 on an English system even when
// <html lang> is nl or de), so a form that asks for a date says it beside the
// field: "zaterdag 6 februari 2027 om 20:30", or with a form's begin and end
// time fields (which show 02:00 PM there too) "zaterdag 6 februari 2027 · 14:00–18:00".
import { dateFormatter } from './i18n.ts';

const withTime = dateFormatter({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dayOnly = dateFormatter({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const clock = dateFormatter({ hour: '2-digit', minute: '2-digit' });

/** A field value (yyyy-mm-dd or yyyy-mm-ddThh:mm[:ss]) in words; '' when empty or not a date. */
export function dateWords(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(v.trim());
  if (!m) return '';
  const [y, mo, d] = [+m[1], +m[2], +m[3]], timed = m[4] !== undefined;
  const at = new Date(y, mo - 1, d, timed ? +m[4] : 12, timed ? +m[5] : 0);
  if (isNaN(+at) || at.getMonth() !== mo - 1 || at.getDate() !== d) return '';
  return (timed ? withTime : dayOnly).format(at);
}

/** A time field value (hh:mm) in the member's clock ("20:30", or "08:30 PM" in English); '' when not a time. */
export function timeWords(v: string): string {
  const m = /^(\d{2}):(\d{2})/.exec(v.trim());
  return m && +m[1] < 24 && +m[2] < 60 ? clock.format(new Date(2000, 0, 1, +m[1], +m[2])) : '';
}

/** A day with its begin and end: "zaterdag 6 februari 2027 · 14:00–18:00" (the times only when both are set). */
export function whenWords(day: string, start = '', end = ''): string {
  const d = dateWords(day), a = timeWords(start), b = timeWords(end);
  return d && a && b ? `${d} · ${a}–${b}` : d;
}

/** Keep out in step with a date field (and its begin and end time fields, when given): drawn now and on every change. */
export function bindDateWords(input: HTMLInputElement | null, out: HTMLElement | null, start?: HTMLInputElement | null, end?: HTMLInputElement | null) {
  if (!input || !out) return;
  const draw = () => { out.textContent = whenWords(input.value, start?.value, end?.value) };
  for (const f of [input, start, end]) if (f) { f.addEventListener('input', draw); f.addEventListener('change', draw) }
  draw();
}

/** A fixed day with a begin and end being edited: "zaterdag 6 februari 2027 · 14:00–18:00", or the one time set. */
export function spanWords(day: string, start = '', end = ''): string {
  const a = timeWords(start), b = timeWords(end);
  return [dateWords(day), a && b ? `${a}–${b}` : a || b].filter(Boolean).join(' · ');
}

/** Keep out in step with a row's begin and end time fields on a fixed day (a programme row, a volunteer task). */
export function bindTimeWords(day: string, out: HTMLElement | null, start: HTMLInputElement | null, end: HTMLInputElement | null) {
  if (!out || !start || !end) return;
  const draw = () => { out.textContent = spanWords(day, start.value, end.value) };
  for (const f of [start, end]) { f.addEventListener('input', draw); f.addEventListener('change', draw) }
  draw();
}
