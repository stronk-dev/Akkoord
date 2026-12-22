// Verrekenen (DESIGN §10.6, UX §4p): the Pot's card that settles the running
// balances. A lid sees the fewest transfers for the balances as they are,
// sends them (Zo verrekenen) or lets the balance run on (Laat doorlopen);
// each transfer then waits for its receiver, who marks it Betaald (a lid for
// the pot). An invaller sees only her own transfers. A ledger only: no
// payment link, no payment processing; the transfer itself happens outside
// the app. The texts are pure so a test can pin them.

import { t as uiText, tn } from './i18n.ts';
import { escText as esc } from './convtext.ts';
import { icon } from './icons.ts';
import { euro } from './potmoney.ts';
import { payBoxHtml, noIbanHtml, askIbanHtml, PAY_CSS, type PayTo } from './ibanpure.ts';

export interface Transfer { from: number; to: number; amount: number }
export interface Settlement {
  id: number; from: number; to: number; from_name: string; to_name: string; amount: number;
  state: 'open' | 'betaald'; created_by?: string; created_at: number; paid_by?: string; paid_at?: number; can_pay?: boolean;
  /** The receiver's own account number, only for the viewer who pays it (E53). */
  pay_to?: PayTo; no_iban?: boolean;
}
export interface Money { suggestion: Transfer[]; open: Settlement[]; paid: Settlement[]; stale?: boolean; ask_iban?: boolean }

export interface SettleView {
  lid: boolean;
  me: number;
  name: (id: number) => string;
  /** The lid opened the suggestion (Verrekenen tapped). */
  showing: boolean;
  fmtDate: (ms: number) => string;
  /** The band's name, for the transfer's description. */
  band?: string;
  /** The decimal mark of the viewer's language, for the copied amount. */
  decimal?: string;
}

/** One transfer in words, from the viewer's side. */
export function transferText(from: number, to: number, amount: number, v: Pick<SettleView, 'me' | 'name'>) {
  const a = `<b>${euro(amount)}</b>`;
  if (from === v.me) return uiText('settle.youPay', { amount: a, to: esc(v.name(to)) });
  if (to === v.me) return uiText('settle.paysYou', { from: esc(v.name(from)), amount: a });
  return uiText('settle.pays', { from: esc(v.name(from)), amount: a, to: esc(v.name(to)) });
}

function openRow(s: Settlement, v: SettleView) {
  const nm = (id: number) => id === s.from ? s.from_name : id === s.to ? s.to_name : v.name(id);
  const line = transferText(s.from, s.to, s.amount, { me: v.me, name: nm });
  const wait = s.can_pay ? '' : `<span class="small potwait">${uiText('settle.waitsFor', { name: s.to === 0 ? uiText('settle.aLid') : esc(s.to_name) })}</span>`;
  // The payer (a lid for the pot) sees where to transfer it, nobody else (E53).
  const pay = s.pay_to ? payBoxHtml(s.pay_to, s.to_name, s.amount, uiText('iban.descSettle', { band: v.band ?? '' }), v.decimal)
    : s.no_iban ? noIbanHtml(s.to_name) : '';
  return `<li data-st="${s.id}"><span class="grow">${line} ${wait}${pay && !s.pay_to ? pay : ''}</span>
    ${s.can_pay ? `<button class="sm pri" data-p="stpaid">${icon('check')} ${uiText('settle.paid')}</button>` : ''}
    ${v.lid ? `<button class="sm" data-p="stdel">${uiText('settle.withdraw')}</button>` : ''}${s.pay_to ? pay : ''}</li>`;
}

/** The Verrekenen card's inside, or '' when there is nothing to show. */
export function settleHtml(m: Money, v: SettleView) {
  const parts: string[] = [];
  if (v.lid && v.showing && m.suggestion.length) {
    parts.push(`<p class="small">${tn('settle.fewest', m.suggestion.length)}${m.open.length ? ' ' + uiText('settle.replaces') : ''}</p>
      <ul class="potsettle" id="potSuggest">${m.suggestion.map(t => `<li>${transferText(t.from, t.to, t.amount, v)}</li>`).join('')}</ul>
      <div class="row"><button class="pri" data-p="stsend">${icon('send')} ${uiText('settle.send')}</button><button data-p="strun">${uiText(m.open.length ? 'firstsub.cancel' : 'settle.runOn')}</button></div>
      <p class="small">${uiText('settle.how')}</p>`);
  } else if (m.open.length) {
    parts.push(`<p class="small">${uiText(v.lid ? 'settle.openLid' : 'settle.openMine')}</p>`);
    if (m.stale && v.lid) parts.push(`<p class="potstale">${icon('warn')} ${uiText('settle.stale')} <button class="sm" data-p="stgo">${uiText('settle.again')}</button></p>`);
    parts.push(`<ul class="potsettle" id="potOpen">${m.open.map(s => openRow(s, v)).join('')}</ul>`);
    if (m.ask_iban) parts.push(askIbanHtml());
  } else if (v.lid && m.suggestion.length) {
    parts.push(`<p class="small">${tn('settle.intro', m.suggestion.length)}</p>
      <div class="row"><button class="pri" data-p="stgo" id="potSettleGo">${icon('euro')} ${uiText('settle.go')}</button></div>`);
  }
  if (m.paid.length) {
    parts.push(`<details class="potpaid"><summary class="small">${uiText('settle.paidList')}</summary><ul class="potsettle small">${m.paid.map(s =>
      `<li>${esc(v.fmtDate(s.paid_at ?? s.created_at))} · ${esc(s.from_name)} → ${esc(s.to_name)} <b>${euro(s.amount)}</b>${s.paid_by ? ` · ${uiText('settle.markedBy', { name: esc(s.paid_by) })}` : ''}</li>`).join('')}</ul></details>`);
  }
  return parts.join('');
}

export const SETTLE_CSS = `
#potSettle .potsettle{list-style:none;margin:0;padding:0;display:grid;gap:8px}
#potSettle .potsettle>li{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;border-bottom:1px solid var(--line);padding-bottom:8px}
#potSettle .potsettle>li .grow{flex:1 1 200px;min-width:0}
#potSettle .potwait{display:block}
#potSettle .potstale{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0;color:var(--warn,#b3541e)}
#potSettle .potpaid ul{margin-top:6px}#potSettle .potpaid li{display:block;border:0;padding:0}
${PAY_CSS}`;
