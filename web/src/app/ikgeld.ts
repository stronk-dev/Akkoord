// Ik → Geld (I09 §3.4): one home for "wat krijg ik, wat geef ik?". On top, per
// band where you play, your stand in that band's Geld (the pot's balance);
// a tap opens that band's Geld. Below stays Wie betaalde wat for what falls
// outside a band (a scene evening, a jam) and costs between people (wbw.ts).
import { api, app, esc, owner } from './core.ts';
import { t } from './i18n.ts';
import { icon } from './icons.ts';
import { euro } from './potmoney.ts';

export interface BandStand { slug: string; name: string; balance: number }

/** The line of one band: "De Wolven · jij krijgt nog € 12,50 ›", or "staat quitte". */
export function standLine(b: BandStand): string {
  const what = b.balance === 0 ? t('onehome.even') : t(b.balance > 0 ? 'onehome.youGet' : 'onehome.youGive', { amount: euro(Math.abs(b.balance)) });
  return `<li data-band="${esc(b.slug)}"><a href="/b/${encodeURIComponent(b.slug)}/band/geld"><b>${esc(b.name)}</b> <span>${esc(what)}</span>${icon('right')}</a></li>`;
}

let cache: { who: string; at: number; list: BandStand[] } | null = null;
let seq = 0;

async function stands(): Promise<BandStand[]> {
  const who = owner();
  if (cache && cache.who === who && Date.now() - cache.at < 30_000) return cache.list;
  const bands = (app.me?.bands ?? []).filter(b => (b.tier ?? 'lid') === 'lid' || b.tier === 'invaller');
  const got = await Promise.all(bands.map(b => api<{ balances: { member: number; balance: number }[] }>('GET', `/api/b/${b.slug}/pot`, undefined, true)));
  const list = bands.flatMap((b, i) => {
    const r = got[i];
    if (!r.ok) return [];
    return [{ slug: b.slug, name: b.name, balance: r.j.balances?.find(x => x.member === b.member)?.balance ?? 0 }];
  });
  cache = { who, at: Date.now(), list };
  return list;
}

/** Puts "Per band" under the heading of Ik → Geld (wbw.ts calls it after each draw). */
export function mountGeldBands(el: HTMLElement) {
  const n = ++seq;
  const at = el.querySelector(':scope > p') ?? el.querySelector(':scope > h2');
  if (!at) return;
  const host = document.createElement('section');
  host.id = 'ikGeldBands'; host.className = 'wbwcard wbwwide'; host.hidden = true;
  at.after(host);
  void stands().then(list => {
    if (n !== seq || !host.isConnected || !list.length) return;
    host.innerHTML = `<h3>${icon('euro')} ${t('onehome.perBand')}</h3><ul class="ikgeld">${list.map(standLine).join('')}</ul>`;
    host.hidden = false;
  });
}
export const geldCss = `#ikGeldBands h3{margin:0 0 4px;display:flex;gap:6px;align-items:center}.ikgeld{list-style:none;margin:0;padding:0}
.ikgeld a{display:flex;align-items:center;gap:8px;min-height:44px;border-bottom:1px solid var(--line);color:inherit;text-decoration:none}
.ikgeld a span{flex:1;color:var(--mut)}.ikgeld a svg{width:16px;height:16px;color:var(--accent-text)}`;
