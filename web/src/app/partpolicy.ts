// The server computes preview and eligibility. Admins see counts, never recording names.
import { esc, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';

type Rule = 'all' | 'takes';
interface Band {
  id: number; band: string; override: Rule | '';
  bytes: number; queued: number; deferred: number; running: number;
}
interface Report { rev: number; default: Rule; workspace: number; bands: Band[] }
interface Preview {
  rev: number; defer: number; resume: number; defer_bytes: number; resume_bytes: number;
  unknown: number; bytes: number; running: number;
}
const path = '/api/admin/parts-policy';
const labels = { all: 'Alles', takes: 'Alleen takes en liedtracks' };
const recordings = (n: number) => n + (n === 1 ? ' opname' : ' opnames');

export const partPolicyCSS = `
#admPartPolicy h3{margin-right:auto}
#admPartPolicy form{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
#admPartPolicy select,#admPartPolicy button{min-height:42px}
#admPartPolicy [role=status]:empty{display:none}
#admPartPolicy [data-impact]{display:grid;gap:6px;border-radius:10px;background:var(--bg);padding:12px;line-height:1.45}
#admPartPolicy [data-impact] b{color:var(--accent-text);font-variant-numeric:tabular-nums}
#admPartPolicy [data-impact] .admrow{justify-content:flex-end;margin-top:4px}
@container admin (max-width:560px){
 #admPartPolicy .field-pair{grid-template-columns:minmax(0,1fr)}
 #admPartPolicy [data-impact] button{flex:1}
}
`;

export async function drawPartPolicy(box: HTMLElement,
  adm: <T>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>,
  size: (bytes: number) => string, onSaved: () => void, initialBand=0) {
  box.innerHTML = `<div class="admrow"><h3>${icon('sliders')} Partijen maken</h3>
    <button class="sm" type="button" data-refresh>Vernieuwen</button></div><p class="small">Deze selectie geldt voor bands met automatische partijen. Plan en uitzonderingen bepalen of dat mag.</p><form>
      <div class="field-pair"><label class="field"><span>Geldt voor</span><select name="scope"></select></label>
      <label class="field"><span>Automatisch verwerken</span><select name="rule" aria-describedby="admRuleHint"></select></label></div>
      <p class="small" id="admRuleHint"></p><p class="small" data-parts-queue></p><p class="small" data-counts></p>
      <div role="status"></div>
    </form>`;
  const form = box.querySelector('form')!;
  const scope = form.querySelector<HTMLSelectElement>('[name=scope]')!;
  const rule = form.querySelector<HTMLSelectElement>('[name=rule]')!;
  const hint = form.querySelector<HTMLElement>('#admRuleHint')!;
  const counts = form.querySelector<HTMLElement>('[data-counts]')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;
  const refresh = box.querySelector<HTMLButtonElement>('[data-refresh]')!;
  let report: Report, initial: Rule | '', generation = 0;

  function selectScope() {
    generation++;
    const band = report.bands.find(b => b.id === +scope.value);
    const affected = band ? [band] : report.bands.filter(b => !b.override && (!report.workspace || b.id === report.workspace));
    const total = (key: 'bytes' | 'queued' | 'deferred' | 'running') => affected.reduce((n, b) => n + b[key], 0);
    initial = band ? band.override : report.default;
    rule.innerHTML = (band ? '<option value="">Standaard volgen</option>' : '') +
      Object.entries(labels).map(([v, label]) => `<option value="${v}">${label}</option>`).join('');
    // Mark the saved value so the admin live refresh preserves unsaved choices.
    for (const opt of rule.options) opt.defaultSelected = opt.value === initial;
    rule.value = initial;
    rule.disabled = !!(band && report.workspace && report.workspace !== band.id);
    hint.textContent = rule.disabled ? 'De bewerkingsmachine is voor deze band uitgeschakeld.' :
      (band ? 'Serverstandaard: ' + labels[report.default] + '. ' : 'Voor bands zonder eigen keuze. ') +
      'Onder liedtracks vallen thuisopnames en originele nummers. Kies je alleen takes en liedtracks, dan kun je andere opnames apart aanvragen.' +
      (report.workspace && !band ? ' Alleen de actieve band telt nu mee. De standaard geldt ook als er later bands bijkomen.' : '');
    counts.textContent = rule.disabled ? '' : `${size(total('bytes'))} in gebruik · ${total('queued')} in de wachtrij · ${total('running')} bezig · ${total('deferred')} op aanvraag`;
    status.replaceChildren();
  }
  function show(data: Report, selected: number) {
    report = data;
    scope.innerHTML = '<option value="0">Serverstandaard</option>' +
      report.bands.map(b => `<option value="${b.id}">${esc(b.band)}</option>`).join('');
    scope.disabled = refresh.disabled = false;
    scope.value = String(selected);
    if (scope.selectedIndex < 0) {
      rule.replaceChildren();
      rule.disabled = true;
      hint.textContent = counts.textContent = '';
      status.textContent = 'Deze band bestaat niet meer. Kies een andere band.';
      return;
    }
    selectScope();
  }
  function lock() {
    generation++;
    scope.disabled = rule.disabled = refresh.disabled = true;
  }
  async function load(stale = false) {
    lock();
    const id = scope.options.length ? Number(scope.value) : initialBand;
    status.textContent = 'Instellingen ophalen…';
    const r = await adm<Report>('GET', path);
    if (!form.isConnected) return;
    if (!r.ok) {
      status.textContent = 'Instellingen ophalen lukte niet. Kies Vernieuwen om het opnieuw te proberen.';
      refresh.disabled = false;
      return;
    }
    show(r.j, id);
    if (stale) {
      status.textContent = 'Iemand heeft de instellingen gewijzigd. Je ziet nu de nieuwste keuze. Controleer die voordat je opnieuw kiest.';
      rule.focus({ preventScroll: true });
    }
  }
  async function preview() {
    const n = ++generation;
    if (rule.value === initial) { status.replaceChildren(); return }
    const change = { band: +scope.value, policy: rule.value };
    status.textContent = 'Gevolgen berekenen…';
    const r = await adm<Preview>('POST', path, change);
    if (n !== generation || !form.isConnected) return;
    if (!r.ok) {
      status.innerHTML = '<div class="admrow">Berekenen lukte niet. <button class="sm" type="button">Opnieuw</button></div>';
      status.querySelector('button')!.onclick = preview;
      return;
    }
    const p = r.j;
    if (p.rev !== report.rev) return load(true);
    const impact = (n: number, bytes: number, action: string, delta: string) =>
      `<p><b>${recordings(n)}</b> ${action}${bytes ? ' · circa ' + size(bytes) + ' ' + delta + ' opslag nodig' : ''}</p>`;
    status.innerHTML = `<div data-impact>
      ${p.defer ? impact(p.defer, p.defer_bytes, 'uit de wachtrij', 'minder') : ''}
      ${p.resume ? impact(p.resume, p.resume_bytes, 'extra in de wachtrij', 'meer') : ''}
      ${!p.defer && !p.resume ? '<p>De wachtrij blijft gelijk.</p>' : ''}
      ${p.unknown ? `<p class="small">Duur onbekend voor ${recordings(p.unknown)}. Die tellen niet mee in de schatting.</p>` : ''}
      <p class="small">Bestaande partijen blijven bewaard. Deze keuze verandert lopende taken en handmatige aanvragen niet.</p>
      <div class="admrow"><button type="button" class="sm">Annuleren</button><button type="submit" class="sm pri">Toepassen</button></div>
      </div>`;
    status.querySelector('button')!.onclick = () => { selectScope(); rule.focus({ preventScroll: true }) };
    // Only the version that produced this visible preview can be applied.
    form.onsubmit = async e => {
      e.preventDefault();
      if (n !== generation) return;
      lock();
      status.textContent = 'Opslaan…';
      const saved = await adm<Report>('PUT', path, { ...change, rev: p.rev });
      if (!form.isConnected) return;
      if (saved.status === 409) return load(true);
      if (!saved.ok) {
        scope.disabled = rule.disabled = refresh.disabled = false;
        status.innerHTML = '<div class="admrow">Opslaan lukte niet. <button type="button" class="sm">Opnieuw berekenen</button></div>';
        status.querySelector('button')!.onclick = preview;
        return;
      }
      show(saved.j, change.band);
      rule.focus({ preventScroll: true });
      toast('Instelling voor partijen bewaard.', 3000, 'nod');
      onSaved();
    };
  }
  form.onsubmit = e => e.preventDefault();
  scope.onchange = selectScope;
  rule.onchange = preview;
  refresh.onclick = () => load();
  await load();
}
