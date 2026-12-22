// Beheer → Inrichten → Server overdragen of stoppen → Beheerderskaart (E49,
// DESIGN §6.4; server/admincard.go). What lives outside the database, for
// whoever takes the server over: the server's own facts (derived on every
// read, never typed), what only an admin knows (with who wrote it and when),
// a check that ages, and a text export. When nobody maintains it the card
// says since when it was not checked, and the values are marked as such in
// the export: a stale value is never presented as a fact.
import { t, tn, dateFormatter } from './i18n.ts';
import { esc, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';

type Adm = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;
interface Value { key: string; value: string; at?: number; by?: string }
interface Machine { id: string; name: string; seen: number; paused?: boolean; duties: number; new?: boolean; owner: Value; access: Value }
export interface Card {
  state: 'new' | 'checked' | 'changed' | 'stale';
  changed: string[]; missing: string[]; checked: { at: number; by: string } | null; check_days: number;
  fields: Value[]; machines: Machine[]; viewer: string;
  facts: {
    public_url: string; data_dir: string; sheet_needed: boolean; listen: string[]; admins: string[];
    backup: { folder?: string; machine?: string; stamp?: boolean; last?: number; stale?: boolean };
    restore_test: { at: number; ok: boolean; where: 'folder' | 'machine'; name?: string } | null;
    sheet: { at: number; by: string } | null;
    updates: { managed: boolean; operator?: string; targets: string[] };
  };
}

export const cardCSS = `
#admCard [data-card-status]{margin:0;line-height:1.45;flex-wrap:nowrap;align-items:flex-start}
#admCard [data-card-status] .ic{width:17px;height:17px;flex:none}
#admCard h4{margin:6px 0 0;font-size:15px}
.admfacts{display:grid;grid-template-columns:minmax(0,1fr);gap:6px 18px;margin:0}
.admfacts>div{display:grid;grid-template-columns:minmax(0,1fr);gap:2px;min-width:0}
.admfacts dt{font-size:13px;color:var(--mut)}
.admfacts dd{margin:0;overflow-wrap:anywhere}
@media (min-width:900px){.admfacts{grid-template-columns:repeat(2,minmax(0,1fr))}}
#admCardForm{display:grid;gap:12px;min-width:0}
#admCardForm .field{margin:0}
#admCardForm textarea{min-height:44px;font:inherit;resize:vertical;width:100%;box-sizing:border-box}
#admCardForm .admmeta{font-size:12px;color:var(--mut)}
#admCardForm fieldset{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:0;display:grid;gap:10px;min-width:0}
#admCardForm legend{font-weight:600;padding:0 4px;overflow-wrap:anywhere}
#admCardForm [data-card-error]{color:var(--action);margin:0}
#admCardForm [data-missing] .admmeta{color:var(--action)}
@media (min-width:900px){#admCardForm .admfields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}}
#admCard .admrow{flex-wrap:wrap}
`;

const longDate = dateFormatter({ day: 'numeric', month: 'long', year: 'numeric' });
const date = (at?: number) => at ? longDate.format(at * 1000) : '';

const CHANGED: Record<string, string> = { admins: 'card.changedAdmins', machines: 'card.changedMachines', fields: 'card.changedFields' };
const FIELD: Record<string, [label: string, hint: string]> = {
  host: ['card.fHost', 'card.hHost'], host_payer: ['card.fHostPayer', 'card.hHostPayer'], domain_payer: ['card.fDomainPayer', 'card.hDomainPayer'],
  config: ['card.fConfig', 'card.hConfig'], keys: ['card.fKeys', 'card.hKeys'], backups: ['card.fBackups', 'card.hBackups'],
  management_host: ['card.fManagementHost', 'card.hManagementHost'],
};
const label = (k: string) => FIELD[k] ? t(FIELD[k][0]) : k;
const hint = (k: string) => FIELD[k] ? t(FIELD[k][1]) : '';

/** The card's state in one line. */
export function cardStatus(c: Card) {
  const ch = c.checked;
  const what = c.changed.map(k => t(CHANGED[k] ?? k)).join(', ');
  let s = c.state === 'new' || !ch ? t('card.statusNew')
    : c.state === 'stale' ? t('card.statusStale', { date: date(ch.at), name: ch.by })
    : c.state === 'changed' ? t('card.statusChanged', { date: date(ch.at), name: ch.by, what })
    : t('card.statusChecked', { date: date(ch.at), name: ch.by });
  if (c.missing.length) s += ' ' + tn('card.missing', c.missing.length);
  return s;
}

/** The server's own facts as [key, label, text]. */
function facts(c: Card): [string, string, string][] {
  const f = c.facts, b = f.backup;
  const where: string[] = [];
  if (b.folder) where.push(t('card.backupFolder', { path: b.folder }));
  if (b.machine) where.push(t('card.backupMachine', { name: b.machine }));
  if (b.stamp) where.push(t('card.backupStamp'));
  let backup = where.length ? where.join(' · ') : t('card.notSet');
  if (where.length) backup += '; ' + (b.last ? t('card.backupLast', { date: date(b.last) }) : t('card.backupNone')) + (b.stale ? ' (' + t('card.backupStale') + ')' : '');
  const rt = f.restore_test;
  const rtWhere = rt ? (rt.where === 'machine' ? rt.name ?? '' : t('card.restoreFolder')) : '';
  const restore = !rt ? t('card.never') : t(rt.ok ? 'card.restoreOk' : 'card.restoreFail', { date: date(rt.at), where: rtWhere });
  const sheet = f.sheet ? t('card.sheetKept', { date: date(f.sheet.at), name: f.sheet.by }) : f.sheet_needed ? t('card.sheetOpen') : t('card.sheetNone');
  const up = f.updates;
  const updates = !up.managed ? t('card.updatesOff') : (up.operator ? t('card.updatesOn', { name: up.operator }) : t('card.updatesOnNoOp')) + (up.targets.length ? ' · ' + up.targets.join(', ') : '');
  return [
    ['public_url', t('card.factPublicUrl'), f.public_url || t('card.notSet')],
    ['data_dir', t('card.factDataDir'), f.data_dir ? f.data_dir + ' · ' + t('card.dataDirNote') : t('card.notSet')],
    ['backup', t('card.factBackup'), backup],
    ['restore_test', t('card.factRestoreTest'), restore],
    ['sheet', t('card.factSheet'), sheet],
    ['listen', t('card.factListen'), f.listen.length ? f.listen.join(', ') : t('card.listenOff')],
    ['updates', t('card.factUpdates'), updates],
    ['admins', t('card.factAdmins'), f.admins.join(', ')],
  ];
}

const meta = (v: Value) => v.at ? t('card.by', { name: v.by || '', date: date(v.at) }) : t('card.empty');
const machineLine = (m: Machine) => [m.seen ? t('card.machineSeen', { date: date(m.seen) }) : t('card.machineNever'),
  tn('card.machineDuties', m.duties), m.paused ? t('card.machinePaused') : '', m.new ? t('card.machineNew') : ''].filter(Boolean).join(' · ');

/** The card as a text file: the export a next admin keeps beside the recovery sheet. */
export function cardText(c: Card, today: number) {
  const unchecked = c.state !== 'checked';
  const val = (v: Value) => v.value ? v.value + ' (' + meta(v) + (unchecked ? ', ' + t('card.unchecked') : '') + ')' : '– ' + t('card.empty');
  const lines = [t('card.title'), t('card.exportMade', { date: date(today), name: c.viewer }), '', cardStatus(c), t('card.exportNever'), '',
    t('card.factsTitle'), ...facts(c).map(([, l, v]) => `- ${l}: ${v}`), '',
    t('card.typedTitle'), ...c.fields.map(v => `- ${label(v.key)} ${val(v)}`), '',
    t('card.machines'), ...(c.machines.length ? c.machines.flatMap(m => [`- ${m.name} (${machineLine(m)})`,
      `  ${t('card.owner')}: ${val(m.owner)}`, `  ${t('card.access')}: ${val(m.access)}`]) : ['- ' + t('card.machinesNone')])];
  return lines.join('\n') + '\n';
}

/** Draw the card into box; onState tells the hand-over list whether the card passes. */
export async function drawCard(box: HTMLElement, adm: Adm, onState: (ok: boolean) => void, today: number) {
  box.innerHTML = `<h3>${icon('key')} ${esc(t('card.title'))}</h3><p class="small" role="status">${esc(t('card.loading'))}</p>`;
  const r = await adm<Card>('GET', '/api/admin/card');
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML = `<p role="status">${esc(t('card.load'))}</p>`; return }
  render(r.j);

  function render(c: Card, error = '', focus = '') {
    box.dataset.state = c.state;
    onState(c.state === 'checked' && !c.missing.length);
    const missing = new Set(c.missing);
    const input = (v: Value, label: string, hint = '') => `<div class="field"${missing.has(v.key) ? ' data-missing' : ''}><label for="admCard-${esc(v.key)}">${esc(label)}</label>
      <textarea id="admCard-${esc(v.key)}" name="${esc(v.key)}" rows="1" maxlength="400" data-was="${esc(v.value)}"${hint ? ` placeholder="${esc(hint)}"` : ''}>${esc(v.value)}</textarea>
      <span class="admmeta" data-card-meta="${esc(v.key)}">${esc(meta(v))}</span></div>`;
    box.innerHTML = `<h3>${icon('key')} ${esc(t('card.title'))}</h3>
      <p class="small">${esc(t('card.lead'))}</p>
      <p class="admstrip" data-card-status data-state="${c.state === 'checked' && !c.missing.length ? 'ok' : 'warn'}" role="status"><span class="admstripword">${icon(c.state === 'checked' && !c.missing.length ? 'check' : 'warn')}</span><span>${esc(cardStatus(c))}</span></p>
      <h4>${esc(t('card.factsTitle'))}</h4>
      <dl class="admfacts">${facts(c).map(([k, l, v]) => `<div><dt>${esc(l)}</dt><dd data-card-fact="${k}">${esc(v)}</dd></div>`).join('')}</dl>
      <form id="admCardForm" novalidate>
        <h4>${esc(t('card.typedTitle'))}</h4>
        <p class="small">${esc(t('card.typedNote'))}</p>
        <div class="admfields">${c.fields.map(v => input(v, label(v.key), hint(v.key))).join('')}</div>
        <h4>${esc(t('card.machines'))}</h4>
        ${c.machines.length ? c.machines.map(m => `<fieldset data-card-machine="${esc(m.id)}"><legend>${icon('device')} ${esc(m.name)}</legend>
            <p class="small">${esc(machineLine(m))}</p>
            ${input(m.owner, t('card.owner'), t('card.ownerHint'))}${input(m.access, t('card.access'), t('card.accessHint'))}</fieldset>`).join('')
          : `<p class="small" data-card-machines-none>${esc(t('card.machinesNone'))}</p>`}
        <p data-card-error role="alert"${error ? '' : ' hidden'}>${esc(error)}</p>
        <div class="admrow">
          <button class="pri sm" id="admCardSave">${esc(t('card.save'))}</button>
          <button type="button" class="sm" id="admCardCheck">${icon('check')} ${esc(t('card.check'))}</button>
          <button type="button" class="sm" id="admCardExport">${icon('download')} ${esc(t('card.export'))}</button>
        </div>
      </form>`;
    const form = box.querySelector<HTMLFormElement>('#admCardForm')!;
    if (focus) box.querySelector<HTMLElement>(focus)?.focus();
    const busy = (on: boolean) => { for (const b of form.querySelectorAll<HTMLButtonElement>('button')) b.disabled = on; form.setAttribute('aria-busy', String(on)) };
    form.onsubmit = async e => {
      e.preventDefault();
      const fields: Record<string, { value: string; was: string }> = {};
      for (const a of form.querySelectorAll<HTMLTextAreaElement>('textarea')) {
        if (a.value.trim() !== (a.dataset.was ?? '')) fields[a.name] = { value: a.value, was: a.dataset.was ?? '' };
      }
      if (!Object.keys(fields).length) { toast(t('card.nothing'), 2500); return }
      busy(true);
      const x = await adm<Card & { error?: string; field?: string }>('PUT', '/api/admin/card', { fields });
      busy(false);
      if (x.ok) { render(x.j, '', '#admCardSave'); toast(t('card.saved'), 2500, 'nod'); return }
      const why = x.j?.error;
      if (x.status === 409) {
        const fresh = await adm<Card>('GET', '/api/admin/card');
        if (fresh.ok) render(fresh.j, t('card.errStale'));
        return;
      }
      const msg = why === 'secret' ? t('card.errSecret') : why === 'too long' ? t('card.errLong') : t('card.errSave');
      const err = box.querySelector<HTMLElement>('[data-card-error]')!;
      err.textContent = msg; err.hidden = false;
      const bad = x.j?.field ? form.querySelector<HTMLTextAreaElement>(`textarea[name="${CSS.escape(x.j.field)}"]`) : null;
      if (bad) { bad.setAttribute('aria-invalid', 'true'); bad.focus() }
    };
    box.querySelector<HTMLButtonElement>('#admCardCheck')!.onclick = async () => {
      busy(true);
      const x = await adm<Card>('POST', '/api/admin/card/check', {});
      busy(false);
      if (x.ok) { render(x.j, '', '#admCardCheck'); toast(t('card.checkedToast'), 2500, 'nod') }
      else toast(t('card.errSave'));
    };
    box.querySelector<HTMLButtonElement>('#admCardExport')!.onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([cardText(c, today)], { type: 'text/plain;charset=utf-8' }));
      a.download = `akkoord-${t('card.file')}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      toast(t('card.exported'), 4000, 'nod');
    };
  }
}
