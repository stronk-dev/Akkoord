// The chosen date of a browser date or datetime-local field, in words in the
// member's language. The field's own display follows the browser's language
// in some browsers (Chrome shows 02/06/2027 on an English system even when
// <html lang> is nl or de), so a form that asks for a date says it beside the
// field: "zaterdag 6 februari 2027 om 20:30".
import { dateFormatter } from './i18n.ts';

const withTime = dateFormatter({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dayOnly = dateFormatter({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** A field value (yyyy-mm-dd or yyyy-mm-ddThh:mm[:ss]) in words; '' when empty or not a date. */
export function dateWords(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(v.trim());
  if (!m) return '';
  const [y, mo, d] = [+m[1], +m[2], +m[3]], timed = m[4] !== undefined;
  const at = new Date(y, mo - 1, d, timed ? +m[4] : 12, timed ? +m[5] : 0);
  if (isNaN(+at) || at.getMonth() !== mo - 1 || at.getDate() !== d) return '';
  return (timed ? withTime : dayOnly).format(at);
}

/** Keep out in step with input's value (drawn now and on every change). */
export function bindDateWords(input: HTMLInputElement | null, out: HTMLElement | null) {
  if (!input || !out) return;
  const draw = () => { out.textContent = dateWords(input.value) };
  input.addEventListener('input', draw);
  input.addEventListener('change', draw);
  draw();
}
