// Money in the pot (pot.ts): euro cents as integers, Dutch notation. Pure.

/** 123450 → "€ 1.234,50"; negative with a minus. */
export function euro(cents: number): string {
  const neg = cents < 0, c = Math.abs(Math.round(cents));
  const whole = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '−' : '') + '€ ' + whole + ',' + String(c % 100).padStart(2, '0');
}

/** "12,50" | "12.50" | "€ 1.234,5" | "1234" → cents; null when it isn't an amount. */
export function parseEuro(s: string): number | null {
  let t = s.replace(/[€\s]/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ''); // 1.234 is a thousand
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  return Number(w) * 100 + Number((f + '00').slice(0, 2));
}

/** A balance in words: who gets what, who still has to pay out. */
export function balanceText(cents: number, pot = false): string {
  if (cents === 0) return 'quitte';
  if (pot) return cents > 0 ? `krijgt nog ${euro(cents)}` : `heeft ${euro(-cents)} te verdelen`;
  return cents > 0 ? `krijgt nog ${euro(cents)}` : `moet nog ${euro(-cents)} afdragen`;
}

// Already visible to the acting member at one event. Advances and pot
// entries live in separate ledgers and can have the same numeric id.
export interface EventCost {id:number; description:string; amount:number; ledger:'pot'|'advance'}
export interface EventCosts {
  pot_costs?: {id:number;description:string;amount:number;payer:string}[];
  expenses: {id:number;description:string;amount:number;deleted?:boolean}[];
}
export function eventCosts(page:EventCosts):EventCost[]{
  return [
    ...(page.pot_costs??[]).map(x=>({...x,ledger:'pot' as const})),
    ...page.expenses.filter(x=>!x.deleted).map(x=>({...x,ledger:'advance' as const})),
  ];
}
export function sameCost(costs:EventCost[], description:string, amount:number|null){
  const key=(s:string)=>s.normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('nl');
  const label=key(description);
  return label&&amount?costs.find(c=>c.amount===amount&&key(c.description)===label):undefined;
}
