// Ik → Invalwerk (/ik/invalwerk, E92, UX §4ad): a dep's own ledger of jobs,
// fee and paid. Jobs of bands on this server come by themselves (derived:
// the gigs played as an invaller, with the band's fee); jobs of bands off
// Akkoord are typed here. Private to the person: no band, lid or admin sees
// it, it is never in a band's Pot; it is in the person's own export. No
// payment link and no payment processing: Betaald is the person's own tick.
// Reached from Ik → Overzicht (a tile, a section row on a phone) and from
// Ik → Wie betaalde wat; it has no tab of its own (like Mijn opnames).

import { api, esc, owner, toast, arm } from './core.ts';
import { dateFormatter, lang, t, tn } from './i18n.ts';
import { icon } from './icons.ts';
import { euro, parseEuro } from './potmoney.ts';
import { groupJobs, bandDiffers, depCsv, type DepJob } from './invalwerkpure.ts';

interface Summary { open: number; open_jobs: number; open_bands: string[]; coming: number; year: number; year_jobs: number }
interface Ledger { jobs: DepJob[]; summary: Summary; today: string }

let root: HTMLElement | null = null;
let data: Ledger | null = null;
let dataOf: unknown = null; // whose list data is (owner()): another person on this tab never sees it
let editing = 0;   // the job whose edit form is open (-1: a new one)

const dayFmt = dateFormatter({ weekday: 'short', day: 'numeric', month: 'short' });
const yearFmt = dateFormatter({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const when = (d: string, today: string) => (d.slice(0, 4) === today.slice(0, 4) ? dayFmt : yearFmt).format(new Date(d + 'T12:00')).replace(/\./g, '');
const plain = (c?: number) => c == null ? '' : euro(c).replace('€ ', '');

const CSS = `
#ikDeps{display:grid;gap:14px;max-width:900px}
#ikDeps h2{margin:0}
#ikDeps .dpcard{border:1px solid var(--line);border-radius:12px;padding:10px 14px;display:grid;gap:8px;background:var(--card,var(--bg))}
#ikDeps .dpcard h3{margin:0;display:flex;gap:6px;align-items:center;font-size:16px}
#ikDeps .dpsum{display:grid;gap:4px 18px;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))}
#ikDeps .dpsum b{font-variant-numeric:tabular-nums}
#ikDeps .dpacts{display:flex;flex-wrap:wrap;gap:8px}
#ikDeps .dplist{list-style:none;margin:0;padding:0;display:grid}
#ikDeps .dprow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
#ikDeps .dprow:first-child{border-top:0}
#ikDeps .dpwhat{display:grid;gap:2px;min-width:0;overflow-wrap:anywhere}
#ikDeps .dpwhat .small{color:var(--mut)}
#ikDeps .dpmark{display:inline-flex;gap:4px;align-items:center;color:var(--warn-text,var(--ink))}
#ikDeps .dpmark svg{width:14px;height:14px}
#ikDeps .dpright{display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:flex-end}
#ikDeps .dpamt{font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:600}
#ikDeps .dpamt.none{font-weight:400;color:var(--mut)}
#ikDeps [data-dp=paid]{min-height:40px}
#ikDeps [data-dp=paid][aria-pressed=true]{background:var(--ok-bg,var(--accent-soft));border-color:transparent}
#ikDeps .dpform{grid-column:1/-1;display:grid;gap:10px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--bg)}
#ikDeps .dpgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr));gap:8px 12px}
#ikDeps .dpgrid .field{margin:0}
#ikDeps details.dpcard>summary{cursor:pointer;font-weight:600;min-height:40px;display:flex;align-items:center}
@media(max-width:700px){#ikDeps .dprow{grid-template-columns:minmax(0,1fr)}#ikDeps .dpright{justify-content:flex-start}}
`;
function css() {
  if (!document.getElementById('dpCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'dpCss', textContent: CSS }));
}

/** Draw Ik → Invalwerk into el. */
export async function showDeps(el: HTMLElement) {
  css();
  root = el;
  if (!el.dataset.bound) { el.dataset.bound = '1'; bind(el) }
  const who = owner();
  if (dataOf !== who) { data = null; editing = 0 }
  if (!data) el.innerHTML = `<h2>${t('dep.title')}</h2><p class="small">${t('common.loading')}</p>`;
  const r = await api<Ledger>('GET', '/api/me/invalwerk', undefined, true);
  if (owner() !== who || el !== root) return;
  if (!r.ok) { el.innerHTML = `<h2>${t('dep.title')}</h2><p class="small">${t('dep.unavailable')}</p>`; return }
  data = r.j; dataOf = who;
  draw();
}

function markOf(j: DepJob): string {
  const stale = { geschrapt: () => t('dep.staleCancelled'), weg: () => t('dep.staleGone'), los: () => t('dep.staleOff') };
  const m = j.stale ? stale[j.stale]() : j.unconfirmed ? t('dep.unconfirmed') : '';
  return m ? `<span class="dpmark" data-stale="${esc(j.stale ?? 'optie')}">${icon('warn')} ${esc(m)}</span>` : '';
}

function rowHtml(j: DepJob, today: string): string {
  const head = [when(j.day, today), j.band, j.part, j.place].filter(Boolean).map(esc).join(' · ');
  const from = j.source === 'own' ? t('dep.fromOwn') : t('dep.fromBand');
  const hint = bandDiffers(j) ? t('dep.bandSaid', { amount: euro(j.band_fee!) }) : '';
  const fund = j.source === 'band' && j.band_slug ? `<a class="small" href="/b/${encodeURIComponent(j.band_slug)}/band/pot">${t('dep.toPot', { band: esc(j.band) })}</a>` : '';
  const amount = j.fee != null ? `<span class="dpamt">${euro(j.fee)}</span>` : `<span class="dpamt none">${t('dep.noFee')}</span>`;
  const form = editing === j.id ? formHtml(j) : '';
  return `<li class="dprow" data-dep="${j.id}">
    <div class="dpwhat"><b>${head}</b>
      <span class="small">${[esc(from), hint && esc(hint), j.note ? esc(j.note) : ''].filter(Boolean).join(' · ')}</span>
      ${markOf(j)}${fund}</div>
    <div class="dpright">${amount}
      <button type="button" class="sm" data-dp="paid" aria-pressed="${j.paid_at ? 'true' : 'false'}">${icon('check')} ${t('dep.paid')}</button>
      <button type="button" class="sm" data-dp="edit" aria-expanded="${editing === j.id}">${t('dep.edit')}</button></div>
    ${form}</li>`;
}

function formHtml(j?: DepJob): string {
  const own = !j || j.source === 'own';
  const fee = j ? plain(j.source === 'own' ? j.fee : j.own_fee) : '';
  return `<form class="dpform" id="dpForm" data-id="${j?.id ?? 0}">
    ${own ? `<div class="dpgrid">
      <label class="field">${t('dep.fDay')} <input type="date" name="day" required value="${esc(j?.day ?? '')}"></label>
      <label class="field">${t('dep.fBand')} <input name="band" required maxlength="120" value="${esc(j?.band ?? '')}"></label>
      <label class="field">${t('dep.fPlace')} <input name="place" maxlength="200" value="${esc(j?.place ?? '')}"></label></div>` : ''}
    <div class="dpgrid">
      <label class="field">${own ? t('dep.fFee') : t('dep.fOwnFee')} <input name="fee" inputmode="decimal" placeholder="${j?.band_fee != null && !own ? esc(plain(j.band_fee)) : '0,00'}" value="${esc(fee)}"></label>
      <label class="field">${t('dep.fNote')} <input name="note" maxlength="500" value="${esc(j?.note ?? '')}"></label>
    </div>
    ${!own ? `<p class="small">${t('dep.ownFeeHint')}</p>` : ''}
    ${!j ? `<label class="check"><input type="checkbox" name="paid"> <span>${t('dep.paidAlready')}</span></label>` : ''}
    <div class="dpacts"><button class="sm pri">${t('firstday.save')}</button><button type="button" class="sm" data-dp="cancel">${t('common.cancel')}</button>
      ${j ? `<button type="button" class="sm danger" data-dp="remove">${t(own ? 'dep.delete' : 'dep.hide')}</button>` : ''}</div>
    ${j && !own ? `<p class="small">${t('dep.hideHint')}</p>` : ''}
  </form>`;
}

function draw() {
  const el = root, d = data;
  if (!el || !d) return;
  const g = groupJobs(d.jobs, d.today), s = d.summary;
  const list = (id: string, jobs: DepJob[]) => `<ul class="dplist" id="${id}">${jobs.map(j => rowHtml(j, d.today)).join('')}</ul>`;
  const year = d.today.slice(0, 4);
  el.innerHTML = `<h2>${t('dep.title')}</h2>
    <p class="small">${t('dep.intro')}</p>
    <section class="dpcard" id="dpSum"><div class="dpsum">
      <p id="dpOpenSum">${s.open_jobs ? tn('dep.sumOpen', s.open_jobs, { amount: `<b>${euro(s.open)}</b>`, bands: esc(s.open_bands.join(', ')) }) : t('dep.sumOpenNone')}</p>
      <p id="dpYearSum">${tn('dep.sumYear', s.year_jobs, { year, amount: `<b>${euro(s.year)}</b>` })}${s.coming ? ' · ' + tn('dep.sumComing', s.coming) : ''}</p></div>
      <div class="dpacts"><button type="button" class="sm" data-dp="new" aria-expanded="${editing === -1}">${icon('plus')} ${t('dep.add')}</button>
        ${d.jobs.length ? `<button type="button" class="sm" data-dp="csv">${icon('download')} ${t('dep.csv')}</button>` : ''}</div>
      ${editing === -1 ? formHtml() : ''}
    </section>
    ${!d.jobs.length ? `<p class="small" id="dpEmpty">${t('dep.empty')}</p>` : ''}
    ${g.open.length ? `<section class="dpcard"><h3>${icon('euro')} ${t('dep.gOpen')}</h3>${list('dpOpen', g.open)}</section>` : ''}
    ${g.coming.length ? `<section class="dpcard"><h3>${icon('calendar')} ${t('dep.gComing')}</h3>${list('dpComing', g.coming)}</section>` : ''}
    ${g.paid.length ? `<details class="dpcard" id="dpPaidBox"${g.open.length + g.coming.length ? '' : ' open'}><summary>${tn('dep.gPaid', g.paid.length)}</summary>${list('dpPaid', g.paid)}</details>` : ''}
    <p class="small">${t('dep.private')}</p>`;
  const f = el.querySelector<HTMLFormElement>('#dpForm');
  if (f) (f.querySelector<HTMLInputElement>(editing === -1 ? '[name=day]' : '[name=fee]'))?.focus({ preventScroll: true });
}

const jobOf = (id: number) => data?.jobs.find(j => j.id === id);

async function save(f: HTMLFormElement) {
  const id = Number(f.dataset.id), j = id ? jobOf(id) : undefined, own = !j || j.source === 'own';
  const raw = (f.elements.namedItem('fee') as HTMLInputElement).value.trim();
  const fee = raw ? parseEuro(raw) : null;
  if (raw && fee == null) { toast(t('dep.badFee'), 4000, 'shake'); return }
  const body: Record<string, unknown> = { fee, note: (f.elements.namedItem('note') as HTMLInputElement).value };
  if (own) for (const k of ['day', 'band', 'place']) body[k] = (f.elements.namedItem(k) as HTMLInputElement).value;
  if (!j) body.paid = (f.elements.namedItem('paid') as HTMLInputElement).checked;
  const r = await api<DepJob>(j ? 'PUT' : 'POST', j ? `/api/me/invalwerk/${j.id}` : '/api/me/invalwerk', body);
  if (!r.ok) { toast(t(r.status === 400 ? 'dep.badInput' : 'dep.failed'), 4000, 'shake'); return }
  editing = 0;
  toast(t(j ? 'dep.saved' : 'dep.added'));
  if (root) await showDeps(root);
}

function download() {
  if (!data) return;
  const head = [t('dep.csvDay'), t('dep.csvBand'), t('dep.csvPart'), t('dep.csvPlace'), t('dep.csvFee'), t('dep.csvPaid'), t('dep.csvSource'), t('dep.csvNote')];
  const csv = depCsv(data.jobs, head, { paid: t('dep.paid'), open: t('dep.csvOpen'), own: t('dep.fromOwn'), band: t('dep.fromBand') }, lang() === 'en' ? '.' : ',');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })), download: `${t('dep.csvFile')}-${data.today.slice(0, 4)}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function bind(el: HTMLElement) {
  el.addEventListener('submit', e => {
    const f = (e.target as HTMLElement).closest<HTMLFormElement>('#dpForm');
    if (!f) return;
    e.preventDefault();
    void save(f);
  });
  el.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-dp]');
    if (!b || !data) return;
    const id = Number(b.closest<HTMLElement>('[data-dep]')?.dataset.dep), j = jobOf(id);
    switch (b.dataset.dp) {
      case 'new': editing = editing === -1 ? 0 : -1; draw(); break;
      case 'cancel': editing = 0; draw(); break;
      case 'edit': editing = editing === id ? 0 : id; draw(); break;
      case 'csv': download(); break;
      case 'paid': {
        if (!j) return;
        const paid = !j.paid_at;
        b.setAttribute('aria-pressed', String(paid));
        void api<DepJob>('PUT', `/api/me/invalwerk/${j.id}`, { paid }).then(r => {
          if (!r.ok) { toast(t('dep.failed'), 4000, 'shake'); b.setAttribute('aria-pressed', String(!paid)); return }
          toast(t(paid ? 'dep.markedPaid' : 'dep.markedOpen'), 3000, paid ? 'nod' : undefined);
          if (root) void showDeps(root);
        });
        break;
      }
      case 'remove': {
        if (!j) return;
        arm(b, t('dep.sure'), () => void api('DELETE', `/api/me/invalwerk/${j.id}`).then(r => {
          if (!r.ok) { toast(t('dep.failed'), 4000, 'shake'); return }
          editing = 0;
          toast(t(j.source === 'own' ? 'dep.deleted' : 'dep.hidden'));
          if (root) void showDeps(root);
        }));
        break;
      }
    }
  });
}
