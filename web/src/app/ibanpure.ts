// An optional own account number (E53, DESIGN §10.6): the check as the
// person types it (the server checks again: pot.NormIBAN) and the block a
// payer sees next to one transfer: the number with Kopieer, the amount and
// a description. Akkoord moves no money and makes no payment link; the
// payer types this into their own bank app. Pure, so a test pins it.

import { t as uiText } from './i18n.ts';
import { escText as esc } from './convtext.ts';
import { icon } from './icons.ts';
import { euro } from './potmoney.ts';

/** The fixed length per country (as internal/pot/iban.go). */
const LEN: Record<string, number> = {
  AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GI: 23, GR: 27, HR: 21, HU: 28,
  IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27,
};

/** The IBAN without spaces in upper case, or null when the form, the length or the mod-97 check fails. */
export function normIban(s: string): string | null {
  const v = s.toUpperCase().replace(/[\s.\-\u00a0]/g, '');
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return null;
  const n = LEN[v.slice(0, 2)];
  if (n && v.length !== n) return null;
  let r = 0;
  for (const c of v.slice(4) + v.slice(0, 4)) {
    const d = c >= 'A' ? String(c.charCodeAt(0) - 55) : c;
    for (const x of d) r = (r * 10 + Number(x)) % 97;
  }
  return r === 1 ? v : null;
}

/** NL91ABNA0417164300 → "NL91 ABNA 0417 1643 00". */
export const groupIban = (v: string) => v.replace(/\s/g, '').replace(/(.{4})(?=.)/g, '$1 ');

/** 5280 → "52,80": the amount as a bank app takes it (no € sign, no thousands dot). */
export function plainAmount(cents: number, decimal = ','): string {
  const c = Math.abs(Math.round(cents));
  return `${Math.floor(c / 100)}${decimal}${String(c % 100).padStart(2, '0')}`;
}

export interface PayTo { iban: string; name?: string }

/** The payer's block under one transfer: to whom, the number, the amount
 *  and the description, each with Kopieer (data-copy holds what is copied). */
export function payBoxHtml(pay: PayTo, toName: string, cents: number, description: string, decimal = ','): string {
  const copyBtn = (what: string, label: string) =>
    `<button type="button" class="sm paycopy" data-copy="${esc(what)}" aria-label="${esc(uiText('iban.copyWhat', { what: label }))}">${icon('copy')} ${uiText('iban.copy')}</button>`;
  return `<div class="paybox" role="group" aria-label="${esc(uiText('iban.boxLabel', { name: toName }))}">
    <span class="small payfor">${uiText('iban.payTo', { name: esc(toName) })}</span>
    <span class="payrow"><span class="payk small">${uiText('iban.number')}</span><code class="payiban">${esc(groupIban(pay.iban))}</code>${copyBtn(pay.iban.replace(/\s/g, ''), uiText('iban.number'))}</span>
    ${pay.name ? `<span class="payrow"><span class="payk small">${uiText('iban.holder')}</span><span>${esc(pay.name)}</span></span>` : ''}
    <span class="payrow"><span class="payk small">${uiText('iban.amount')}</span><b>${euro(cents)}</b>${copyBtn(plainAmount(cents, decimal), uiText('iban.amount'))}</span>
    <span class="payrow"><span class="payk small">${uiText('iban.desc')}</span><span>${esc(description)}</span>${copyBtn(description, uiText('iban.desc'))}</span>
  </div>`;
}

/** The payer's line when the receiver has no number. */
export const noIbanHtml = (toName: string) => `<span class="small paynone">${uiText('iban.none', { name: esc(toName) })}</span>`;

/** The receiver's hint when someone owes them and they have no number yet. */
export const askIbanHtml = () =>
  `<p class="small payask">${icon('info')} ${uiText('iban.ask')} <a href="/ik/profiel#prIban">${uiText('iban.askLink')}</a></p>`;

export const PAY_CSS = `
.paybox{display:grid;gap:8px;margin:6px 0 2px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;min-width:0;flex:1 1 100%}
.paybox .payrow{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:8px;min-width:0}
.paybox .payk{grid-column:1/-1;color:var(--muted);font-size:12px;line-height:1.3}
.paybox .payiban{user-select:all;-webkit-user-select:all;font:inherit;font-size:15px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:.01em;white-space:nowrap;min-width:0;padding:0;background:none}
.paybox .payrow>.paycopy{grid-column:2;grid-row:2}
.paynone{display:block;color:var(--muted)}
.payask{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap}
`;
