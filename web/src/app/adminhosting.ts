// Beheer → Plannen → Hosten voor andere bands (E50, DESIGN §6.4;
// server/hosting.go, store/usage.go). For a place that hosts bands (a
// rehearsal complex, a pop centre, a school): terms and a processing
// agreement filled from what the server knows, marked as templates and
// not legal advice, and each band's usage for a month to settle up outside
// Akkoord. Nothing is typed or kept here: the templates and the usage are
// made on every read, so they follow the server; a document made before a
// service was switched on does not, and the card says so.
import { t, tn, lang, locale, dateFormatter } from './i18n.ts';
import { esc, toast, copy, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { link } from './adminlists.ts';

type Adm = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;
export interface Change { at: number; kind: 'first' | 'plan' | 'exceptions' | 'plan_edit'; plan: string; plan_label: string; from?: string; from_label?: string; exceptions: Record<string, unknown> | null }
export interface BandUse {
  band: number; name: string; state: string; plan: string; plan_label: string; plan_since: number; since_at_latest?: boolean; plan_until?: number;
  members: number; max_members: number; joined: number; left: number;
  storage: number; media: number; storage_max: number; live_seconds: number; live_hours: number; frameworks_bytes: number; frameworks_max: number;
  changes: Change[];
}
export interface Usage { month: string; from: number; to: number; now: number; bands: BandUse[] }
interface Template { text: string; open: number; file: string; operator_missing: boolean; where_missing: boolean }

export const hostingCSS = `
#admHosting h4{margin:10px 0 0;font-size:15px}
#admHosting form{display:grid;gap:10px;min-width:0}
#admHosting .admrow{flex-wrap:wrap}
#admHostTpl textarea{width:100%;box-sizing:border-box;min-height:220px;font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}
#admHosting .hostpick{display:grid;gap:10px;grid-template-columns:minmax(0,1fr)}
@media (min-width:900px){#admHosting .hostpick{grid-template-columns:repeat(3,minmax(0,1fr))}}
.hostbands{display:grid;gap:10px;grid-template-columns:minmax(0,1fr)}
@media (min-width:900px){.hostbands{grid-template-columns:repeat(2,minmax(0,1fr))}}
.hostband{border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:grid;gap:6px;min-width:0}
.hostband h5{margin:0;font-size:15px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;overflow-wrap:anywhere}
.hostband dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 12px;margin:0}
.hostband dt{color:var(--mut);font-size:13px}
.hostband dd{margin:0;overflow-wrap:anywhere}
.hostband ul{margin:0;padding-left:18px;font-size:13px}
`;

const day = dateFormatter({ day: 'numeric', month: 'long', year: 'numeric' });
const short = dateFormatter({ day: 'numeric', month: 'short' });
const monthName = dateFormatter({ month: 'long', year: 'numeric' });
const date = (s: number) => s ? day.format(s * 1000) : '';
const hours = (secs: number) => (secs / 3600).toLocaleString(locale(), { maximumFractionDigits: 1 });
// Sizes in the plan's own units (MB = 2^20 bytes, as the plan's limits
// are set and the band's Plan en gebruik shows them).
const size = (n: number) => {
  const gb = n >= 1 << 30, v = n / (gb ? 1 << 30 : 1 << 20);
  return v.toLocaleString(locale(), { maximumFractionDigits: v > 0 && v < 10 ? 1 : 0 }) + (gb ? ' GB' : ' MB');
};
const mib = (n: number) => (n / 1048576).toLocaleString(locale(), { maximumFractionDigits: 1, useGrouping: false });

const EXCEPTION: Record<string, string> = { parts: 'hostkit.exParts', video: 'hostkit.exVideo', alignment: 'hostkit.exAlignment', live: 'hostkit.exLive' };
const MODE: Record<string, string> = { auto: 'hostkit.modeAuto', request: 'hostkit.modeRequest', off: 'hostkit.modeOff' };
const STATE: Record<string, string> = { active: 'hostkit.stateActive', grace: 'hostkit.stateGrace', readonly: 'hostkit.stateReadonly' };
const COLUMNS = ['hostkit.colBand', 'hostkit.colState', 'hostkit.colPlan', 'hostkit.colPlanSince', 'hostkit.colMembers', 'hostkit.colJoined', 'hostkit.colLeft', 'hostkit.colMaxMembers',
  'hostkit.colStorageMB', 'hostkit.colMediaMB', 'hostkit.colMaxStorageMB', 'hostkit.colLiveHours', 'hostkit.colLiveLimit', 'hostkit.colFrameworksMB', 'hostkit.colChanges'];
function exceptions(ex: Record<string, unknown> | null) {
  const parts = Object.entries(ex ?? {}).map(([k, v]) => {
    const name = t(EXCEPTION[k] ?? k);
    return typeof v === 'boolean' ? t(v ? 'hostkit.exOn' : 'hostkit.exOff', { what: name }) : t('hostkit.exMode', { what: name, mode: MODE[String(v)] ? t(MODE[String(v)]) : String(v) });
  });
  return parts.length ? parts.join(', ') : t('hostkit.exNone');
}

/** One plan change in words, with its date. */
export function changeText(c: Change) {
  const when = short.format(c.at * 1000);
  const what = c.kind === 'plan' ? t('hostkit.chPlan', { from: c.from_label || c.from || '', to: c.plan_label })
    : c.kind === 'first' ? t('hostkit.chFirst', { to: c.plan_label, ex: exceptions(c.exceptions) })
    : c.kind === 'plan_edit' ? t('hostkit.chEdit', { plan: c.plan_label })
    : t('hostkit.chExceptions', { ex: exceptions(c.exceptions) });
  return `${when}: ${what}`;
}

const stateText = (s: string) => STATE[s] ? t(STATE[s]) : s;
const since = (b: BandUse) => t(b.since_at_latest ? 'hostkit.sinceAtLatest' : 'hostkit.since', { date: date(b.plan_since) });
const limit = (used: string, max: number, fmt: (n: number) => string) => max > 0 ? t('hostkit.ofMax', { used, max: fmt(max) }) : used;

/** The usage as a spreadsheet file: one row per band. */
export function usageCSV(u: Usage, bands = u.bands) {
  const sep = (1.5).toLocaleString(locale()).includes(',') ? ';' : ',';
  const cell = (v: string | number) => { const s = String(v); return /[";,\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s };
  const head = COLUMNS.map(k => t(k));
  const rows = bands.map(b => [b.name, stateText(b.state), b.plan_label, (b.since_at_latest ? '≤ ' : '') + date(b.plan_since), b.members, b.joined, b.left, b.max_members || '',
    mib(b.storage), mib(b.media), b.storage_max ? mib(b.storage_max) : '', hours(b.live_seconds), b.live_hours || '', mib(b.frameworks_bytes), b.changes.map(changeText).join('; ')]);
  const title = t('hostkit.csvTitle', { month: monthName.format(u.from * 1000), date: date(u.now) });
  return '\ufeff' + [[title], head, ...rows].map(r => r.map(cell).join(sep)).join('\r\n') + '\r\n';
}

function download(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function bandCard(b: BandUse) {
  const moved = [b.joined ? t('hostkit.joinedN', { n: b.joined }) : '', b.left ? t('hostkit.leftN', { n: b.left }) : ''].filter(Boolean).join(', ');
  return `<article class="hostband" data-usage-band="${b.band}">
    <h5>${esc(b.name)} <span class="admpill${b.state === 'active' ? '' : ' warn'}">${esc(stateText(b.state))}</span></h5>
    <dl>
      <dt>${esc(t('hostkit.plan'))}</dt><dd data-use="plan">${esc(b.plan_label)} · ${esc(since(b))}${b.plan_until ? ' · ' + esc(t('hostkit.until', { date: date(b.plan_until) })) : ''}</dd>
      <dt>${esc(t('hostkit.members'))}</dt><dd data-use="members">${esc(limit(String(b.members), b.max_members, String) + (moved ? ' · ' + moved : ''))}</dd>
      <dt>${esc(t('hostkit.storage'))}</dt><dd data-use="storage">${esc(limit(size(b.storage), b.storage_max, size))}</dd>
      <dt>${esc(t('hostkit.live'))}</dt><dd data-use="live">${esc(b.live_hours ? t('hostkit.liveOf', { used: hours(b.live_seconds), max: b.live_hours }) : t('hostkit.liveHours', { used: hours(b.live_seconds) }))}</dd>
      ${b.frameworks_bytes ? `<dt>${esc(t('hostkit.fw'))}</dt><dd data-use="fw">${esc(size(b.frameworks_bytes))}</dd>` : ''}
    </dl>
    ${b.changes.length ? `<p class="small">${esc(tn('hostkit.changes', b.changes.length))}</p><ul data-use="changes">${b.changes.map(c => `<li>${esc(changeText(c))}</li>`).join('')}</ul>`
      : `<p class="small" data-use="changes">${esc(t('hostkit.noChanges'))}</p>`}
    <div class="admrow"><button type="button" class="sm" data-usage-csv="${b.band}">${icon('download')} ${esc(t('hostkit.downloadBand'))}</button></div>
  </article>`;
}

/** Draw the card into box (Beheer → Plannen). */
export async function drawHosting(box: HTMLElement, adm: Adm) {
  const tplLang = lang() === 'nl' ? 'nl' : 'en';
  box.innerHTML = `<h3>${icon('file')} ${esc(t('hostkit.title'))}</h3>
    <p class="small">${esc(t('hostkit.lead'))}</p>
    <h4>${esc(t('hostkit.tplTitle'))}</h4>
    <form id="admHostTpl" novalidate>
      <p class="admstrip" data-state="warn" data-host-missing hidden></p>
      <div class="hostpick">
        <label class="field"><span>${esc(t('hostkit.doc'))}</span><select name="kind"><option value="terms">${esc(t('hostkit.terms'))}</option><option value="dpa">${esc(t('hostkit.dpa'))}</option></select></label>
        <label class="field"><span>${esc(t('hostkit.lang'))}</span><select name="lang"><option value="nl"${tplLang === 'nl' ? ' selected' : ''}>Nederlands</option><option value="en"${tplLang === 'en' ? ' selected' : ''}>English</option></select></label>
        <label class="field"><span>${esc(t('hostkit.band'))}</span><select name="band"><option value="">${esc(t('hostkit.anyBand'))}</option></select></label>
      </div>
      <p class="small">${esc(t('hostkit.tplNote'))}</p>
      <p class="small" role="status" data-host-tpl-status>${esc(t('hostkit.making'))}</p>
      <textarea name="text" readonly rows="12" aria-label="${esc(t('hostkit.preview'))}" hidden></textarea>
      <div class="admrow"><button type="button" class="pri sm" data-host-download disabled>${icon('download')} ${esc(t('hostkit.download'))}</button>
        <button type="button" class="sm" data-host-copy disabled>${icon('copy')} ${esc(t('hostkit.copy'))}</button></div>
    </form>
    <h4>${esc(t('hostkit.useTitle'))}</h4>
    <form id="admHostUse" class="admrow" novalidate>
      <label class="field"><span>${esc(t('hostkit.month'))}</span><input type="month" name="month" required></label>
      <button type="button" class="sm" data-usage-all disabled>${icon('download')} ${esc(t('hostkit.downloadAll'))}</button>
    </form>
    <p class="small">${esc(t('hostkit.useNote'))}</p>
    <div data-usage role="status">${esc(t('hostkit.loadingUse'))}</div>`;

  const tf = box.querySelector<HTMLFormElement>('#admHostTpl')!, uf = box.querySelector<HTMLFormElement>('#admHostUse')!;
  const el = <T extends HTMLElement>(sel: string) => box.querySelector<T>(sel)!;
  const area = el<HTMLTextAreaElement>('textarea[name=text]'), status = el<HTMLElement>('[data-host-tpl-status]');
  const dl = el<HTMLButtonElement>('[data-host-download]'), cp = el<HTMLButtonElement>('[data-host-copy]');
  const val = (f: HTMLFormElement, n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
  let tpl: Template | null = null, seq = 0;

  async function makeTemplate() {
    const mine = ++seq;
    dl.disabled = cp.disabled = true;
    status.textContent = t('hostkit.making');
    const q = new URLSearchParams({ kind: val(tf, 'kind'), lang: val(tf, 'lang') });
    if (val(tf, 'band')) q.set('band', val(tf, 'band'));
    const r = await adm<Template>('GET', '/api/admin/hosting/template?' + q);
    if (mine !== seq || !box.isConnected) return;
    if (!r.ok) { tpl = null; area.hidden = true; status.textContent = t('hostkit.tplFailed'); return }
    tpl = r.j;
    area.value = tpl.text; area.hidden = false;
    dl.disabled = cp.disabled = false;
    status.textContent = tpl.open ? tn('hostkit.open', tpl.open) : t('hostkit.openNone');
    const miss = el<HTMLElement>('[data-host-missing]');
    const lines = [tpl.operator_missing ? `${esc(t('hostkit.missOperator'))} ${link(t('hostkit.fillIn'), 'publiek', { view: 'informatie' })}` : '',
      tpl.where_missing ? `${esc(t('hostkit.missWhere'))} ${link(t('hostkit.toCard'), 'inrichten', { view: 'overdragen' })}` : ''].filter(Boolean);
    miss.innerHTML = lines.map(l => `<span>${icon('warn')} ${l}</span>`).join('');
    miss.hidden = !lines.length;
  }
  tf.onchange = () => void makeTemplate();
  dl.onclick = () => { if (tpl) { download(tpl.file, tpl.text, 'text/plain;charset=utf-8'); toast(t('hostkit.downloaded'), 4000, 'nod') } };
  cp.onclick = async () => { if (tpl) toast(await copy(tpl.text) ? t('hostkit.copied') : t('hostkit.copyFailed'), 3000, 'nod') };

  let use: Usage | null = null;
  const list = el<HTMLElement>('[data-usage]'), all = el<HTMLButtonElement>('[data-usage-all]');
  const file = (u: Usage, b?: BandUse) => `${t('hostkit.file')}-${b ? b.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') + '-' : ''}${u.month}.csv`;
  async function loadUsage(month = '') {
    all.disabled = true;
    list.textContent = t('hostkit.loadingUse');
    const r = await adm<Usage>('GET', '/api/admin/usage' + (month ? '?month=' + encodeURIComponent(month) : ''));
    if (!box.isConnected) return;
    if (!r.ok) {
      list.innerHTML = `<p>${esc(r.status === 400 ? t('hostkit.badMonth') : t('hostkit.useFailed'))}</p><button type="button" class="sm" data-usage-retry>${esc(t('hostkit.retry'))}</button>`;
      list.querySelector<HTMLButtonElement>('[data-usage-retry]')!.onclick = () => void loadUsage(month);
      return;
    }
    use = r.j;
    (uf.elements.namedItem('month') as HTMLInputElement).value = use.month;
    const sel = tf.elements.namedItem('band') as HTMLSelectElement, keep = sel.value;
    sel.innerHTML = `<option value="">${esc(t('hostkit.anyBand'))}</option>` + use.bands.map(b => `<option value="${b.band}">${esc(b.name)}</option>`).join('');
    sel.value = use.bands.some(b => String(b.band) === keep) ? keep : '';
    if (!use.bands.length) { list.innerHTML = `<p class="small" data-usage-empty>${esc(t('hostkit.noBands'))}</p>`; return }
    all.disabled = false;
    list.innerHTML = `<p class="small">${esc(t('hostkit.useMonth', { month: monthName.format(use.from * 1000), date: date(use.now) }))}</p><div class="hostbands">${use.bands.map(bandCard).join('')}</div>`;
  }
  uf.onchange = () => { const m = val(uf, 'month'); if (/^\d{4}-\d{2}$/.test(m)) void loadUsage(m) };
  uf.onsubmit = e => e.preventDefault();
  all.onclick = () => { if (use) { download(file(use), usageCSV(use), 'text/csv;charset=utf-8'); toast(t('hostkit.useDownloaded'), 4000, 'nod') } };
  list.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-usage-csv]');
    const band = use?.bands.find(x => String(x.band) === b?.dataset.usageCsv);
    if (use && band) { download(file(use, band), usageCSV(use, [band]), 'text/csv;charset=utf-8'); toast(t('hostkit.useDownloaded'), 4000, 'nod') }
  };
  await loadUsage();
  await makeTemplate();
}
