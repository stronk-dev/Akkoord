// Band badges set by the server admin (Beheer, Officieel, Geverifieerd,
// custom ones), and the words for what the server's rules refuse (pauses,
// the allowlist, plans, a paused band). DESIGN §6.4.
import { esc, tier } from './core.ts';
import { icon } from './icons.ts';

export interface Badge { key: string; label: string; icon: string }

const CSS = `
.bdg{display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;line-height:1;padding:3px 7px 3px 5px;border-radius:10px;background:var(--line);color:var(--ink);vertical-align:.1em;white-space:nowrap}
.bdg .ic{width:12px;height:12px}
.bdg.b-beheer{background:#2a1d16;color:#f4ece4}
.bdg.b-officieel{background:var(--acc);color:#fff}
.bdg.b-geverifieerd{background:#2f9e44;color:#fff}
.bdgs{display:inline-flex;gap:4px;flex-wrap:wrap;vertical-align:middle}
.tkfilter{display:flex;gap:12px;flex-wrap:wrap;align-items:center;font-size:14px}
`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const TIP: Record<string, string> = {
  beheer: 'De band van de beheerders van deze server',
  officieel: 'Door de beheerder van deze server als officieel gemarkeerd',
  geverifieerd: 'Door de beheerder van deze server gecontroleerd',
};

/** Pills for a band's badges ('' for none). */
export function badgePills(bs?: Badge[] | null): string {
  if (!bs?.length) return '';
  style();
  return `<span class="bdgs">${bs.map(b => `<span class="bdg b-${esc(b.key)}" data-badge="${esc(b.key)}" data-tip="${esc(TIP[b.key] ?? 'Gegeven door de beheerder van deze server')}">${icon(b.icon)}${esc(b.label)}</span>`).join('')}</span>`;
}

const PAUSE: Record<string, string> = {
  invites: 'Nieuwe uitnodigingen maken staat op deze server even stil.',
  join: 'Aansluiten bij een band met een uitnodiging staat op deze server even stil.',
  bands: 'Nieuwe bands beginnen staat op deze server even stil.',
  requests: 'Aanmelden is even gesloten.',
};

/** A band's state (grace or read-only) and why, in words. */
export function bandStateText(s: { state: string; reason?: string; closes?: number }): string {
  if (s.reason === 'opheffen') {
    const when = s.closes ? `op ${new Date(s.closes).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })}` : 'over 30 dagen';
    const t = tier();
    if (t === 'aanhang') return `Deze band wordt ${when} opgeheven. Tot dan kun je alles nog lezen en beluisteren; daarna verdwijnt de band, ook uit je lijst met bands.`;
    return `Deze band wordt ${when} opgeheven: alles is alleen-lezen. Daarna wordt alles van de band gewist: liedjes, opnames, foto's en video's, en alle kanalen. Bewaar wat je wilt houden: je eigen gegevens onder Ik → Instellingen → Je gegevens en hulp${t === 'lid' ? ', alles van de band met Exporteren' : ''}. ${t === 'lid' ? 'Terugdraaien kan tot die dag onder Band → Bandinstellingen.' : 'Een lid kan het tot die dag terugdraaien.'}`;
  }
  if (s.state === 'grace') return 'Het plan van deze band is afgelopen. Alles werkt nog; na de respijttijd gaat de band terug naar Basis. Er gaat niets verloren. Zie Band → Bandinstellingen → Plan en gebruik.';
  if (s.reason === 'rustend') return 'Deze band rust: alles is alleen-lezen. Lezen, afspelen, de Bandkroniek en alles downloaden werkt; twee leden van toen (of het enige lid) kunnen de band wekken onder Band → Bandinstellingen.';
  if (s.reason === 'shutdown') return 'Deze server stopt: alle bands zijn alleen-lezen. Lezen, afspelen en downloaden werkt nog tot en met de laatste dag.';
  if (s.reason === 'plan') return 'Het plan van deze band is verlopen: de band is alleen-lezen. Lezen, afspelen en downloaden werkt nog, er gaat niets verloren; wijzigen, uploaden en uitnodigen kan pas weer als de beheerder de band weer aanzet.';
  return 'De beheerder van deze server heeft deze band op pauze gezet: de band is alleen-lezen. Lezen, afspelen en downloaden werkt nog, er gaat niets verloren; wijzigen, uploaden en uitnodigen kan even niet.';
}

/** What the server's rules said no to, in words (null: not such an answer). */
export function refusedText(j: any): string | null {
  if (!j) return null;
  const msg = j.message ? ` Bericht van de beheerder: “${esc(j.message)}”` : '';
  if (j.paused && PAUSE[j.paused]) return PAUSE[j.paused] + msg;
  if (j.readonly || j.refused === 'readonly') return bandStateText({ state: 'readonly', reason: j.reason }) + msg;
  if (j.refused === 'allowlist') return 'Deze server laat alleen toegestane bands groeien. Deze band staat (nog) niet op die lijst: vraag de beheerder van de server.';
  if (j.refused === 'plan') return 'Het plan van deze band staat geen nieuwe mensen toe. Meer nodig? Band → Bandinstellingen → Plan en gebruik.';
  if (j.refused === 'members') return 'Deze band heeft het maximum aantal leden van zijn plan bereikt. Meer nodig? Band → Bandinstellingen → Plan en gebruik.';
  if (j.waiting) return 'Je wacht nog op goedkeuring in je band. Daarna kun je zelf een band beginnen.';
  if (j.limit) return `Je kunt ${j.per_week ?? 3} nieuwe bands per week beginnen. Probeer het later opnieuw.`;
  if (j.quota) return 'De opslag van deze band is vol (het plan van de band). Ruim oude opnames op of vraag meer ruimte onder Band → Bandinstellingen → Plan en gebruik.';
  return null;
}
