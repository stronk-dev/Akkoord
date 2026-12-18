// Band → Instellingen → Plan en gebruik (DESIGN §6.4): the band's plan in the
// operator's words, what it uses against its limits, which features the
// plan includes, the plan period, and "Meer nodig?": a request to the
// operator. Akkoord shows no price; an operator who charges writes the terms
// in the plan's description. Lids only (the routes are lid-only).

import { esc, api, toast, arm } from './core.ts';
import { icon } from './icons.ts';

type Parts = 'auto' | 'request' | 'off';
interface Offer { key: string; label: string; description?: string }
interface Request { id: number; plan: string; plan_label: string; note: string; state: 'open' | 'approved' | 'rejected' | 'withdrawn'; by: string; created: number; decided_at?: number; decision_note?: string }
export interface BandPlan {
  plan: Offer; until?: number; grace_until?: number; fallback: string;
  status: { state: string; reason?: string };
  members: number; max_members: number; storage: number; storage_max: number; media: number; media_max: number;
  features: { parts: Parts; video: boolean; alignment: boolean; live: boolean };
  available: { parts: boolean; video: boolean; alignment: boolean; live: boolean };
  may_invite: boolean; may_public: boolean; max_file_mb: number;
  offers: Offer[]; request?: Request;
}

const CSS = `
.bpl{display:grid;gap:12px;max-width:720px;margin-top:6px}
.bpl h3{margin:0;display:flex;gap:8px;align-items:center}.bpl h3 .ic{color:var(--sup)}
.bplname{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;margin:0}.bplname b{font-size:17px}
.bpldesc{margin:0;white-space:pre-line;line-height:1.5;overflow-wrap:anywhere}
.bplbars{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
.bplbar{display:grid;gap:4px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--bg)}
.bplbar progress{width:100%;height:8px;accent-color:var(--sup)}.bplbar.near progress{accent-color:var(--warn,#c80)}
.bplbar .small{color:var(--mut)}
.bplfeat{margin:0;padding:0;list-style:none;display:grid;gap:6px;font-size:14px}
.bplfeat li{display:flex;gap:8px;align-items:flex-start}.bplfeat .ic{flex:none;width:16px;height:16px;margin-top:2px;color:var(--sup)}
.bplfeat li.no .ic{color:var(--mut)}.bplfeat li.no>span>b{font-weight:500;color:var(--mut)}
.bplfeat .small{color:var(--mut)}
.bplnote{margin:0;padding:10px 12px;border-radius:12px;background:color-mix(in srgb,var(--sup) 10%,transparent);line-height:1.45}
.bplask{display:grid;gap:10px;padding:12px;border:1px solid var(--line);border-radius:12px}
.bplask select,.bplask textarea{width:100%;box-sizing:border-box}
.bplask .row{display:flex;gap:8px;flex-wrap:wrap}
`;
function css() {
  if (document.getElementById('bplCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'bplCss', textContent: CSS }));
}

const size = (n: number) => n >= 1 << 30 ? (n / (1 << 30)).toFixed(1) + ' GB' : (n / (1 << 20)).toFixed(n < 10 << 20 && n > 0 ? 1 : 0) + ' MB';
/** A period end is exclusive: the last day that counts is the day before. */
const lastDay = (t: number) => new Date((t - 1) * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
const when = (t: number) => new Date(t * 1000).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });

function bar(name: string, used: number, max: number, bytes = true) {
  const fmt = (n: number) => bytes ? size(n) : String(n);
  const pct = max > 0 ? Math.round(used * 100 / max) : 0;
  return `<div class="bplbar${pct >= 80 ? ' near' : ''}" data-use="${esc(name)}"><span class="small">${esc(name)}</span>
    <span><b>${fmt(used)}</b>${max ? ' van ' + fmt(max) : ' · geen limiet'}</span>
    ${max ? `<progress aria-label="${esc(name)}: ${pct}%" value="${Math.min(max, used)}" max="${max}"></progress>` : ''}</div>`;
}

const PARTS: Record<Parts, string> = { auto: 'automatisch bij nieuwe opnames', request: 'op aanvraag per opname', off: '' };
function features(p: BandPlan) {
  const row = (on: boolean, server: boolean, title: string, hint = '') => {
    const state = !on ? 'Niet in jullie plan' : !server ? 'In jullie plan · nog niet beschikbaar op deze server' : 'In jullie plan';
    return `<li class="${on && server ? 'yes' : 'no'}">${icon(on && server ? 'check' : 'x')}<span><b>${title}</b> <span class="small">· ${state}${on && server && hint ? ' · ' + hint : ''}</span></span></li>`;
  };
  const f = p.features, a = p.available;
  // Live is not built yet: no band reads it as something their plan lacks.
  return `<ul class="bplfeat" aria-label="Wat jullie plan bevat">
    ${row(f.parts !== 'off', a.parts, 'Partijen', PARTS[f.parts])}
    ${row(f.video, a.video, 'Video’s verwerken')}
    ${row(f.alignment, a.alignment, 'Automatisch uitlijnen')}
    ${a.live ? row(f.live, a.live, 'Live uitzenden') : ''}
    ${row(p.may_invite, true, 'Nieuwe mensen uitnodigen')}
    ${row(p.may_public, true, 'Openbare bandpagina')}
  </ul>`;
}

function period(p: BandPlan) {
  if (!p.until) return '';
  const grace = p.status.state === 'grace' && p.status.reason === 'plan';
  const back = p.grace_until ? lastDay(p.grace_until + 1) : '';
  return `<p class="bplnote" data-period>${icon(grace ? 'warn' : 'calendar')} ${grace
    ? `Het plan liep tot en met ${lastDay(p.until)}. Alles werkt nog. Vanaf ${back} gaat de band terug naar Basis, tenzij de beheerder het plan verlengt.`
    : `Dit plan loopt tot en met ${lastDay(p.until)}. Daarna werkt alles nog even. Vanaf ${back} gaat de band terug naar Basis, tenzij de beheerder het plan verlengt.`}
    Er gaat niets verloren: wat jullie hebben blijft, afspelen en alles downloaden blijft werken. Alleen nieuwe extra’s stoppen.</p>`;
}

function request(p: BandPlan) {
  const r = p.request;
  if (r?.state === 'open') return `<div class="bplask" data-request="open"><p style="margin:0"><b>Aangevraagd: ${esc(r.plan_label)}</b> <span class="small">· door ${esc(r.by)}, ${when(r.created)}</span></p>
    ${r.note ? `<p class="small" style="margin:0">“${esc(r.note)}”</p>` : ''}
    <p class="small" style="margin:0">De beheerder van de server ziet de aanvraag en laat weten wat er nodig is.</p>
    <div class="row"><button type="button" data-withdraw>Intrekken</button></div></div>`;
  const last = r && r.state !== 'withdrawn' && r.decided_at ? `<p class="small" data-request="${r.state}" style="margin:0">${r.state === 'approved' ? 'Goedgekeurd' : 'Afgewezen'}: ${esc(r.plan_label)}, ${when(r.decided_at)}${r.decision_note ? ` · “${esc(r.decision_note)}”` : ''}</p>` : '';
  if (!p.offers.length) return `${last}<p class="small" style="margin:0">De beheerder biedt geen ander plan aan. Meer nodig? Vraag het de beheerder van de server.</p>`;
  return `${last}<form class="bplask" id="bplAsk"><h4 style="margin:0">Meer nodig?</h4>
    <label class="field"><span>Plan</span><select name="plan">${p.offers.map(o => `<option value="${esc(o.key)}">${esc(o.label)}</option>`).join('')}</select></label>
    <p class="small bpldesc" data-offer-desc></p>
    <label class="field"><span>Bericht voor de beheerder (mag leeg)</span><textarea name="note" rows="2" maxlength="500" placeholder="Bijvoorbeeld: we nemen elke week op en de opslag raakt vol."></textarea></label>
    <div class="row"><button class="pri" type="submit">${icon('send')} Aanvragen</button></div></form>`;
}

/** The plan in one line, for the row above the pane: "Basis · 3,2 GB van 20 GB". */
export function planLine(p: BandPlan) {
  const nl = (n: number) => size(n).replace('.', ',');
  return `${p.plan.label} · ${nl(p.storage)}${p.storage_max ? ' van ' + nl(p.storage_max) : ''}`;
}

export async function bandPlanPane(el: HTMLElement): Promise<BandPlan | null> {
  css();
  const r = await api<BandPlan>('GET', '/api/band/plan', undefined, true);
  if (!r.ok) { el.hidden = true; return null }
  const p = r.j;
  if (el.contains(document.activeElement) && el.querySelector('#bplAsk textarea')?.matches(':focus')) return p; // keep a half-typed request
  el.hidden = false;
  const full = p.storage_max > 0 && p.storage >= p.storage_max;
  const near = [[p.storage, p.storage_max], [p.media, p.media_max], [p.members, p.max_members]].some(([u, m]) => m > 0 && u >= m * 0.8);
  el.innerHTML = `<section class="bpl" id="plan" aria-labelledby="bplH">
    <h3 id="bplH">${icon('layers')} Plan en gebruik</h3>
    <p class="bplname"><b data-plan-label>${esc(p.plan.label)}</b><span class="small">· het plan van deze band op deze server</span></p>
    ${p.plan.description ? `<p class="bpldesc" data-plan-desc>${esc(p.plan.description)}</p>` : ''}
    ${period(p)}
    <div class="bplbars">${bar('Leden', p.members, p.max_members, false)}${bar('Opslag', p.storage, p.storage_max)}${bar('Foto’s en video’s', p.media, p.media_max)}</div>
    ${full ? `<p class="bplnote" data-full>${icon('warn')} De opslag is vol. Nieuwe opnames, foto’s en partijen wachten tot er ruimte is. Ruim oude opnames op of vraag hieronder meer ruimte. Alles wat er al is blijft werken.</p>`
      : near ? `<p class="bplnote" data-near>${icon('warn')} Bijna vol. Meer nodig? Vraag het hieronder aan.</p>` : ''}
    <p class="small" style="margin:0">Opslag telt opnames, partijen en media samen.${p.max_file_mb ? ` Per bestand hoogstens ${p.max_file_mb} MB.` : ''}</p>
    ${features(p)}
    ${request(p)}
  </section>`;
  const form = el.querySelector<HTMLFormElement>('#bplAsk');
  if (form) {
    const sel = form.elements.namedItem('plan') as HTMLSelectElement;
    const desc = form.querySelector<HTMLElement>('[data-offer-desc]')!;
    const show = () => { desc.textContent = p.offers.find(o => o.key === sel.value)?.description || ''; desc.hidden = !desc.textContent };
    sel.onchange = show; show();
    form.onsubmit = async e => {
      e.preventDefault();
      const btn = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
      btn.disabled = true;
      const res = await api('POST', '/api/band/plan/request', { plan: sel.value, note: (form.elements.namedItem('note') as HTMLTextAreaElement).value });
      btn.disabled = false;
      if (res.ok) { toast('Aangevraagd. De beheerder van de server ziet het.', 5000, 'nod'); bandPlanPane(el) }
      else toast(res.status === 409 ? 'Er staat al een aanvraag open.' : 'Aanvragen lukte niet. Ben je online?', 5000, 'shake');
    };
  }
  el.querySelector<HTMLElement>('[data-withdraw]')?.addEventListener('click', e => arm(e.currentTarget as HTMLElement, 'Echt intrekken?', async () => {
    const res = await api('DELETE', '/api/band/plan/request');
    if (res.ok) { toast('Ingetrokken.'); bandPlanPane(el) } else toast('Intrekken lukte niet.', 5000, 'shake');
  }));
  return p;
}
