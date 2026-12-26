import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { t as musicText } from './i18n.ts';
// Band → Instellingen → Plan en gebruik (DESIGN §6.4): the band's plan in the
// operator's words, what it uses against its limits, which features the
// plan includes, the plan period, and "Meer nodig?": a request to the
// operator. Akkoord shows no price; an operator who charges writes the terms
// in the plan's description. Lids only (the routes are lid-only).

import { esc, api, toast, arm } from './core.ts';
import { fmtDate, t as planText } from './i18n.ts';
import { icon } from './icons.ts';

type Parts = 'auto' | 'request' | 'off';
interface Offer { key: string; label: string; description?: string }
interface Request { id: number; plan: string; plan_label: string; note: string; state: 'open' | 'approved' | 'rejected' | 'withdrawn'; by: string; created: number; decided_at?: number; decision_note?: string }
export interface BandPlan {
  plan: Offer; until?: number; grace_until?: number; fallback: string; fallback_label: string;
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
export const lastDay = (t: number) => fmtDate(t - 1, { day: 'numeric', month: 'long', year: 'numeric' });
const when = (t: number) => new Date(t * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

function bar(name: string, used: number, max: number, bytes = true) {
  const fmt = (n: number) => bytes ? size(n) : String(n);
  const pct = max > 0 ? Math.round(used * 100 / max) : 0;
  return `<div class="bplbar${pct >= 80 ? ' near' : ''}" data-use="${esc(name)}"><span class="small">${esc(name)}</span>
    <span>${max ? uiText('bandPlan.usedOf', { used: `<b>${fmt(used)}</b>`, max: fmt(max) }) : `<b>${fmt(used)}</b> ${uiText('uiBand.geenLimiet')}`}</span>
    ${max ? `<progress aria-label="${esc(name)}: ${pct}%" value="${Math.min(max, used)}" max="${max}"></progress>` : ''}</div>`;
}

const PARTS: Record<Parts, string> = uiTable(() => ({ auto: uiText('uiBand.automatischBijNieuweOpnames'), request: uiText('uiBand.opAanvraagPerOpname'), off: '' }));
function features(p: BandPlan) {
  const row = (on: boolean, server: boolean, title: string, hint = '') => {
    const state = !on ? uiText('uiBand.nietInJulliePlan') : !server ? uiText('uiBand.inJulliePlanNogNiet') : uiText('uiBand.inJulliePlan');
    return `<li class="${on && server ? 'yes' : 'no'}">${icon(on && server ? 'check' : 'x')}<span><b>${title}</b> <span class="small">· ${state}${on && server && hint ? ' · ' + hint : ''}</span></span></li>`;
  };
  const f = p.features, a = p.available;
  // Live is not built yet: no band reads it as something their plan lacks.
  return `<ul class="bplfeat" aria-label="${uiAttribute('uiBand.watJulliePlanBevat')}">
    ${row(f.parts !== 'off', a.parts, musicText('music.stems'), PARTS[f.parts])}
    ${row(f.video, a.video, uiText('bandPlan.processVideos'))}
    ${row(f.alignment, a.alignment, uiText('bandPlan.autoAlign'))}
    ${a.live ? row(f.live, a.live, uiText('bandPlan.goLive')) : ''}
    ${row(p.may_invite, true, uiText('uiBand.nieuweMensenUitnodigen'))}
    ${row(p.may_public, true, uiText('uiBand.openbareBandpagina'))}
  </ul>`;
}

function period(p: BandPlan) {
  if (!p.until) return '';
  const grace = p.status.state === 'grace' && p.status.reason === 'plan';
  const back = p.grace_until ? lastDay(p.grace_until + 1) : '';
  const period = planText(grace ? 'plans.expired' : 'plans.ends', {date:lastDay(p.until)});
  const next = p.plan.key === p.fallback ? '' : planText('plans.back',{date:back,plan:p.fallback_label});
  return `<p class="bplnote" data-period>${icon(grace ? 'warn' : 'calendar')} ${esc(period)} ${esc(next)} ${esc(planText('plans.stays'))}</p>`;
}

function request(p: BandPlan) {
  const r = p.request;
  if (r?.state === 'open') return `<div class="bplask" data-request="open"><p style="margin:0"><b>${uiText('uiBand.aangevraagd')} ${esc(r.plan_label)}</b> <span class="small">${uiText('uiOpnames.door2')} ${esc(r.by)}, ${when(r.created)}</span></p>
    ${r.note ? `<p class="small" style="margin:0">“${esc(r.note)}”</p>` : ''}
    <p class="small" style="margin:0">${uiText('uiBand.deBeheerderVanDeServer')}</p>
    <div class="row"><button type="button" data-withdraw>${uiText('firstchannel.withdraw')}</button></div></div>`;
  const last = r && r.state !== 'withdrawn' && r.decided_at ? `<p class="small" data-request="${r.state}" style="margin:0">${r.state === 'approved' ? uiText('uiBand.goedgekeurd') : uiText('myCrew.declined')}: ${esc(r.plan_label)}, ${when(r.decided_at)}${r.decision_note ? ` · “${esc(r.decision_note)}”` : ''}</p>` : '';
  if (!p.offers.length) return `${last}<p class="small" style="margin:0">${uiText('uiBand.deBeheerderBiedtGeenAnder')}</p>`;
  return `${last}<form class="bplask" id="bplAsk"><h4 style="margin:0">${uiText('uiBand.meerNodig')}</h4>
    <label class="field"><span>${uiText('uiBand.plan')}</span><select name="plan">${p.offers.map(o => `<option value="${esc(o.key)}">${esc(o.label)}</option>`).join('')}</select></label>
    <p class="small bpldesc" data-offer-desc></p>
    <label class="field"><span>${uiText('uiBand.berichtVoorDeBeheerderMag')}</span><textarea name="note" rows="2" maxlength="500" placeholder="${uiAttribute('uiBand.bijvoorbeeldWeNemenElkeWeek')}"></textarea></label>
    <div class="row"><button class="pri" type="submit">${icon('send')} ${uiText('uiBand.aanvragen')}</button></div></form>`;
}

/** The plan in one line, for the row above the pane: "Basis · 3,2 GB van 20 GB". */
export function planLine(p: BandPlan) {
  const nl = (n: number) => size(n).replace('.', ',');
  return `${p.plan.label} · ${p.storage_max ? uiText('bandPlan.usedOf', { used: nl(p.storage), max: nl(p.storage_max) }) : nl(p.storage)}`;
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
    <h3 id="bplH">${icon('layers')} ${uiText('bandset.plan')}</h3>
    <p class="bplname"><b data-plan-label>${esc(p.plan.label)}</b><span class="small">${uiText('uiBand.hetPlanVanDezeBand')}</span></p>
    ${p.plan.description ? `<p class="bpldesc" data-plan-desc>${esc(p.plan.description)}</p>` : ''}
    ${period(p)}
    <div class="bplbars">${bar(uiText('bandtab.leden'), p.members, p.max_members, false)}${bar(uiText('ov.storage'), p.storage, p.storage_max)}${bar(uiText('adminMsg.media'), p.media, p.media_max)}</div>
    ${full ? `<p class="bplnote" data-full>${icon('warn')} ${uiText('uiBand.deOpslagIsVolNieuwe')}</p>`
      : near ? `<p class="bplnote" data-near>${icon('warn')} ${uiText('uiBand.bijnaVolMeerNodigVraag')}</p>` : ''}
    <p class="small" style="margin:0">${uiText('uiBand.opslagTeltOpnamesPartijenEn')}${p.max_file_mb ? ` Per bestand hoogstens ${p.max_file_mb} MB.` : ''}</p>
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
      if (res.ok) { toast(uiText('uiBand.aangevraagdDeBeheerderVanDe'), 5000, 'nod'); bandPlanPane(el) }
      else toast(res.status === 409 ? uiText('uiBand.erStaatAlEenAanvraag') : uiText('uiBand.aanvragenLukteNietBenJe'), 5000, 'shake');
    };
  }
  el.querySelector<HTMLElement>('[data-withdraw]')?.addEventListener('click', e => arm(e.currentTarget as HTMLElement, uiText('uiBand.echtIntrekken'), async () => {
    const res = await api('DELETE', '/api/band/plan/request');
    if (res.ok) { toast(uiText('request.withdrawn')); bandPlanPane(el) } else toast(uiText('uiBand.intrekkenLukteNiet'), 5000, 'shake');
  }));
  return p;
}
