// Kopieer in the payer's block (ibanpure.ts payBoxHtml): copies the number,
// the amount or the description for the person's own bank app. When the
// browser refuses the clipboard, the toast says to press and hold instead
// (the number is selectable as a whole).
import { copy, toast } from './core.ts';
import { t as uiText, locale } from './i18n.ts';

/** Handle a click on a [data-copy] button; true when it was one. */
export async function payCopyClick(e: Event): Promise<boolean> {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]');
  if (!b) return false;
  const what = b.closest('.payrow')?.querySelector('.payk')?.textContent ?? '';
  if (await copy(b.dataset.copy ?? '')) toast(uiText('iban.copied', { what: what.toLowerCase() }), 2500, 'nod');
  else toast(uiText('iban.copyFailed'), 5000);
  return true;
}

/** The decimal mark of the person's language ("," or "."), for the copied amount. */
export const decimalMark = () => (1.5).toLocaleString(locale()).replace(/\d/g, '') || ',';
