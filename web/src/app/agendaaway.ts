// Afwezig (M27, band leader 25 Dec 2026: "Ja, voor al je bands"): one
// personal period away, entered once in Ik → Mijn agenda. Every band reads
// it as kan niet and sees only "afwezig"; invalwerk always counts it; per
// band it can be switched off (Telt in). The rules are store/away.go.
import { api, esc, toast } from './core.ts';
import { t, locale } from './i18n.ts';
import { icon } from './icons.ts';
import { runLabel } from './freedays.ts';

interface AwayRange { id: number; from: string; to: string }
interface AwayBand { member: number; band: string; slug: string; counts: boolean }
interface AwayRes { away: AwayRange[]; bands: AwayBand[]; max_days: number }

export const AWAY_CSS = `
.agAway{display:grid;gap:10px;margin:6px 0 14px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card,var(--bg))}
.agAway h3{margin:0;font-size:15px;display:flex;gap:6px;align-items:center}.agAway h3 .ic{color:var(--sup);width:16px;height:16px}
.agAway .lead{margin:0}
.agAwayForm{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:8px 10px;align-items:end}
.agAwayForm label{display:grid;gap:4px;font-size:12.5px;font-weight:600;color:var(--mut);min-width:0}
.agAwayForm input{width:100%;min-width:0;min-height:44px;font-weight:400;color:var(--ink)}
.agAwayForm button{min-height:44px}
@media (max-width:520px){.agAwayForm{grid-template-columns:1fr 1fr}.agAwayForm button{grid-column:1/-1}}
.agAwayList{list-style:none;margin:0;padding:0;display:grid;border:1px solid var(--line);border-radius:12px;background:var(--bg);overflow:hidden}
.agAwayList li{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:6px 6px 6px 12px;min-height:48px}
.agAwayList li+li{border-top:1px solid var(--line)}
.agAwayList b{font-weight:600;font-size:14px}
.agAwayList button{min-width:44px;min-height:44px;border:0;background:none;color:var(--mut)}
.agAwayBands{border:0;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center}
.agAwayBands legend{float:left;font-weight:600;font-size:13px;margin-right:4px;padding:0}
.agAwayBands label{display:inline-flex;gap:6px;align-items:center;min-height:44px;font-size:14px}
.agAwayBands input{width:20px;height:20px;margin:0}
`;

const day = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Draws the Afwezig section into host and keeps it up to date. */
export async function awayPanel(host: HTMLElement) {
  const r = await api<AwayRes>('GET', '/api/me/afwezig', undefined, true);
  if (!r.ok) { host.hidden = true; return }
  draw(host, r.j);
}

function draw(host: HTMLElement, s: AwayRes, focus?: string) {
  const row = (a: AwayRange) => {
    const label = runLabel(a, locale());
    return `<li data-away="${a.id}"><b>${esc(label)}</b><button type="button" data-away-del="${a.id}" aria-label="${esc(t('agenda.awayRemove', { day: label }))}">${icon('x')}</button></li>`;
  };
  // Telt in: only with two or more bands is there a choice to make; with one
  // band, switching it off there is the same as not entering it.
  const bands = s.bands.length > 1 ? `<fieldset class="agAwayBands" id="agAwayBands" data-tip="${esc(t('agenda.awayCountsTip'))}"><legend>${t('agenda.awayCounts')}</legend>
    ${s.bands.map(b => `<label><input type="checkbox" data-away-band="${b.member}" data-name="${esc(b.band)}"${b.counts ? ' checked' : ''}> ${esc(b.band)}</label>`).join('')}</fieldset>` : '';
  host.className = 'agAway';
  host.innerHTML = `<h3 id="agAwayH">${icon('calendar')} ${t('agenda.awayHead')}</h3>
    <p class="small lead">${t('agenda.awayLead')}</p>
    <form class="agAwayForm" id="agAwayForm" aria-labelledby="agAwayH">
      <label>${t('agenda.awayFrom')}<input type="date" name="from" id="agAwayFrom" min="${day()}" max="${day(365)}" required></label>
      <label>${t('agenda.awayTo')}<input type="date" name="to" id="agAwayTo" min="${day()}" max="${day(365)}"></label>
      <button class="pri" id="agAwayAdd">${icon('plus')} ${t('agenda.awayAdd')}</button>
    </form>
    ${s.away.length ? `<ul class="agAwayList" id="agAwayList" aria-labelledby="agAwayH">${s.away.map(row).join('')}</ul>` : `<p class="small" id="agAwayEmpty">${t('agenda.awayEmpty')}</p>`}
    ${bands}`;
  const f = host.querySelector<HTMLFormElement>('#agAwayForm')!;
  const from = f.elements.namedItem('from') as HTMLInputElement, to = f.elements.namedItem('to') as HTMLInputElement;
  from.onchange = () => { to.min = from.value || day(); if (to.value && to.value < from.value) to.value = '' };
  const after = (j: AwayRes, msg: string, el: string) => { toast(msg, 3500, 'nod'); draw(host, j, el) };
  f.onsubmit = async e => {
    e.preventDefault();
    if (!from.value) { from.focus(); return }
    const btn = f.querySelector<HTMLButtonElement>('#agAwayAdd')!;
    btn.disabled = true;
    const res = await api<AwayRes & { code?: string }>('POST', '/api/me/afwezig', { from: from.value, to: to.value }, true);
    btn.disabled = false;
    if (!res.ok) { toast(res.j?.code === 'max' ? t('agenda.awayMax') : res.j?.code === 'range' ? t('agenda.awayRange', { n: s.max_days }) : t('agenda.awayFailed'), 5000, 'shake'); return }
    after(res.j, t('agenda.awaySaved'), 'agAwayFrom');
  };
  host.querySelector<HTMLElement>('#agAwayList')?.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-away-del]');
    if (!b) return;
    const res = await api<AwayRes>('DELETE', `/api/me/afwezig/${b.dataset.awayDel}`, undefined, true);
    if (!res.ok) { toast(t('agenda.awayFailed'), 4000, 'shake'); return }
    after(res.j, t('agenda.awayRemoved'), 'agAwayFrom');
  });
  host.querySelector<HTMLElement>('#agAwayBands')?.addEventListener('change', async e => {
    const c = e.target as HTMLInputElement;
    if (!c.dataset.awayBand) return;
    const res = await api<AwayRes>('PUT', '/api/me/afwezig/band', { member: +c.dataset.awayBand, counts: c.checked }, true);
    if (!res.ok) { c.checked = !c.checked; toast(t('agenda.awayFailed'), 4000, 'shake'); return }
    s = res.j;
    toast(t(c.checked ? 'agenda.awayCountsOn' : 'agenda.awayCountsOff', { band: c.dataset.name ?? '' }), 3500, 'nod');
  });
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
}
