// De mengtafel (J53-6): the Pot's "Wie krijgt wat" as a mixing desk. Pure:
// layout and SVG strings, no DOM. Every member is a channel with a
// centre-zero fader (up: still gets money, down: still has to pay out,
// on the line: square); the largest absolute balance is full travel. The
// master channel "De pot" is a VU meter of the kas against what came in
// this year. The amounts stay as text beside each fader (pot.ts draws them
// from balanceText); the drawing only shows the same numbers as positions.
// Only what the Pot already returns is drawn: an invaller's Pot has only
// their own balance and no kas, so they get one channel and no master.

import { t as uiText } from './i18n.ts';
import { euro, balanceText } from './potmoney.ts';
import { staffSvg } from './staff.ts';

export interface MixBal { member: number; name: string; balance: number }
export interface Channel { member: number; name: string; balance: number; side: 'pos' | 'neg' | 'zero'; frac: number; words: string }
export interface Master { kas: number; income: number; frac: number; lit: number; segs: number; words: string; part: string }
export interface Mix { channels: Channel[]; master: Master | null; words: string }

/** Segments in the master's VU meter. */
export const SEGS = 12;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * The desk for a Pot: channels in the order the Pot lists them (the pot's
 * own key 0 is the master, never a channel). frac is −1…1 of full travel.
 * master is null when the Pot is limited (an invaller's own lines only).
 */
export function mixLayout(balances: MixBal[], kas: number, income: number, limited: boolean, year: string): Mix {
  const rows = balances.filter(b => b.member !== 0);
  const max = rows.reduce((m, b) => Math.max(m, Math.abs(b.balance)), 0);
  const channels = rows.map<Channel>(b => ({
    member: b.member, name: b.name, balance: b.balance,
    side: b.balance > 0 ? 'pos' : b.balance < 0 ? 'neg' : 'zero',
    frac: max ? r3(b.balance / max) : 0,
    words: `${b.name} ${balanceText(b.balance)}`,
  }));
  let master: Master | null = null;
  if (!limited) {
    const frac = income > 0 ? r3(Math.min(1, Math.max(0, kas / income))) : 0;
    const lit = kas > 0 && income > 0 ? Math.max(1, Math.round(frac * SEGS)) : 0;
    master = { kas, income, frac, lit, segs: SEGS,
      words: income > 0 ? uiText('socialMsg.cashFlow', {cash: euro(kas), pct: Math.round(frac * 100), total: euro(income), year}) : uiText('socialMsg.cash', {cash: euro(kas)}),
      part: income > 0 ? uiText('potView.mixCashFlow', {cash: euro(kas), pct: Math.round(frac * 100), total: euro(income), year}) : uiText('potView.mixCash', {cash: euro(kas)}) };
  }
  const parts = channels.map(c => c.words);
  if (master) parts.push(master.part);
  const words = limited ? uiText('socialMsg.balance', {value: balanceText(channels[0]?.balance ?? 0)})
    : parts.length ? uiText('socialMsg.mix', {parts: parts.join('; ')}) : uiText('socialMsg.square');
  return { channels, master, words };
}

/** Fader geometry, in viewBox units: a 32-wide strip, the travel from TOP to BOT around MID. */
export const FW = 32, FH = 120, TOP = 10, BOT = 110, MID = 60;
const TRAVEL = (BOT - TOP) / 2 - 6;
/** The knob's centre for a channel: up for pos, down for neg, MID for square. */
export const knobY = (frac: number) => Math.round((MID - frac * TRAVEL) * 10) / 10;

/** One channel's fader: ticks with a bold 0, the track, the bar from 0 to the knob, the knob. Its name is the channel's words. */
export function faderSvg(c: Channel): string {
  const x = FW / 2, y = knobY(c.frac);
  let o = '';
  for (let k = -4; k <= 4; k++) {
    const ty = MID - k * TRAVEL / 4;
    o += `<line class="pmtick${k === 0 ? ' z' : ''}" x1="${k === 0 ? 2 : 5}" x2="${k === 0 ? 10 : 9}" y1="${ty}" y2="${ty}"/>`;
  }
  o += `<line class="pmtrack" x1="${x}" y1="${TOP}" x2="${x}" y2="${BOT}"/>`;
  if (c.side !== 'zero') o += `<line class="pmbar" x1="${x}" y1="${MID}" x2="${x}" y2="${y}"/>`;
  o += `<g class="pmknob" style="--d:${Math.round((MID - y) * 10) / 10}px"><rect x="${x - 11}" y="${y - 6}" width="22" height="12" rx="3"/><line x1="${x - 7}" x2="${x + 7}" y1="${y}" y2="${y}"/></g>`;
  return staffSvg(FW, FH, c.words, o, `pmfader ${c.side}`);
}

/** The master's VU meter: SEGS segments from the bottom, the lit ones are the kas's share of the year's income. */
export function vuSvg(m: Master): string {
  const segH = (BOT - TOP) / m.segs;
  let o = '';
  for (let k = 0; k < m.segs; k++) {
    const sy = Math.round((BOT - (k + 1) * segH + 1.2) * 10) / 10;
    o += `<rect class="pmseg${k < m.lit ? ' on' : ''}" style="--i:${k}" x="${FW / 2 - 8}" y="${sy}" width="16" height="${Math.round((segH - 2.4) * 10) / 10}" rx="1.5"/>`;
  }
  return staffSvg(FW, FH, m.words, o, 'pmvu');
}
