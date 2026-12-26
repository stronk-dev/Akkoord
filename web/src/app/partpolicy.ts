import { t as uiText, tn, uiTable } from './i18n.ts';
import { t as musicText } from './i18n.ts';
// The server computes preview and eligibility. Admins see counts, never recording names.
import { esc, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';

type Rule = 'all' | 'takes';
interface Band {
  id: number; band: string; override: Rule | '';
  bytes: number; queued: number; deferred: number; running: number;
}
interface Report { rev: number; default: Rule; bands: Band[] }
interface Preview {
  rev: number; defer: number; resume: number; defer_bytes: number; resume_bytes: number;
  unknown: number; bytes: number; running: number;
}
const path = '/api/admin/parts-policy';
const labels = uiTable(() => ({ all: uiText('talk.all'), takes: uiText('uiLiedjes.alleenTakesEnLiedtracks') }));
const recordings = (n: number) => tn('songs.sourcesCount', n);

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
  box.innerHTML = `<div class="admrow"><h3>${icon('sliders')} ${musicText('music.create')}</h3>
    <button class="sm" type="button" data-refresh>${uiText('uiLiedjes.vernieuwen')}</button></div><p class="small">${uiText('uiLiedjes.dezeSelectieGeldtVoorBands')}</p><form>
      <div class="field-pair"><label class="field"><span>${uiText('uiLiedjes.geldtVoor')}</span><select name="scope"></select></label>
      <label class="field"><span>${uiText('uiLiedjes.automatischVerwerken')}</span><select name="rule" aria-describedby="admRuleHint"></select></label></div>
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
    const affected = band ? [band] : report.bands.filter(b => !b.override);
    const total = (key: 'bytes' | 'queued' | 'deferred' | 'running') => affected.reduce((n, b) => n + b[key], 0);
    initial = band ? band.override : report.default;
    rule.innerHTML = (band ? `<option value="">${uiText('uiLiedjes.standaardVolgen')}</option>` : '') +
      Object.entries(labels).map(([v, label]) => `<option value="${v}">${label}</option>`).join('');
    // Mark the saved value so the admin live refresh preserves unsaved choices.
    for (const opt of rule.options) opt.defaultSelected = opt.value === initial;
    rule.value = initial;
    rule.disabled = false;
    hint.textContent = (band ? uiText('uiLiedjes.serverstandaardLabel', {label: labels[report.default]}) + ' ' : `${uiText('uiLiedjes.voorBandsZonderEigenKeuze')} `) +
      uiText('uiLiedjes.onderLiedtracksVallenThuisopnamesEn');
    counts.textContent = uiText('uiLiedjes.partijenTelling', {size: size(total('bytes')), queued: total('queued'), running: total('running'), deferred: total('deferred')});
    status.replaceChildren();
  }
  function show(data: Report, selected: number) {
    report = data;
    scope.innerHTML = `<option value="0">${uiText('uiLiedjes.serverstandaard')}</option>` +
      report.bands.map(b => `<option value="${b.id}">${esc(b.band)}</option>`).join('');
    scope.disabled = refresh.disabled = false;
    scope.value = String(selected);
    if (scope.selectedIndex < 0) {
      rule.replaceChildren();
      rule.disabled = true;
      hint.textContent = counts.textContent = '';
      status.textContent = uiText('uiLiedjes.dezeBandBestaatNietMeer');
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
    status.textContent = uiText('uiLiedjes.instellingenOphalen');
    const r = await adm<Report>('GET', path);
    if (!form.isConnected) return;
    if (!r.ok) {
      status.textContent = uiText('uiLiedjes.instellingenOphalenLukteNietKies');
      refresh.disabled = false;
      return;
    }
    show(r.j, id);
    if (stale) {
      status.textContent = uiText('uiLiedjes.iemandHeeftDeInstellingenGewijzigd');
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
      status.innerHTML = `<div class="admrow">${uiText('uiLiedjes.berekenenLukteNiet')} <button class="sm" type="button">${uiText('uiOpnames.opnieuw')}</button></div>`;
      status.querySelector('button')!.onclick = preview;
      return;
    }
    const p = r.j;
    if (p.rev !== report.rev) return load(true);
    const impact = (n: number, bytes: number, action: string, storage: string) =>
      `<p><b>${recordings(n)}</b> ${action}${bytes ? ' · ' + uiText(storage, { size: size(bytes) }) : ''}</p>`;
    status.innerHTML = `<div data-impact>
      ${p.defer ? impact(p.defer, p.defer_bytes, uiText('uiLiedjes.uitDeWachtrij'), 'partPolicy.lessStorage') : ''}
      ${p.resume ? impact(p.resume, p.resume_bytes, uiText('partPolicy.extraQueued'), 'partPolicy.moreStorage') : ''}
      ${!p.defer && !p.resume ? `<p>${uiText('copy.sameQueue')}</p>` : ''}
      ${p.unknown ? `<p class="small">${uiText('uiLiedjes.duurOnbekendVoor')} ${recordings(p.unknown)}${uiText('uiLiedjes.dieTellenNietMeeIn')}</p>` : ''}
      <p class="small">${uiText('uiLiedjes.bestaandePartijenBlijvenBewaardDeze')}</p>
      <div class="admrow"><button type="button" class="sm">${uiText('firstsub.cancel')}</button><button type="submit" class="sm pri">${uiText('setlist.apply')}</button></div>
      </div>`;
    status.querySelector('button')!.onclick = () => { selectScope(); rule.focus({ preventScroll: true }) };
    // Only the version that produced this visible preview can be applied.
    form.onsubmit = async e => {
      e.preventDefault();
      if (n !== generation) return;
      lock();
      status.textContent = uiText('setlist.saving');
      const saved = await adm<Report>('PUT', path, { ...change, rev: p.rev });
      if (!form.isConnected) return;
      if (saved.status === 409) return load(true);
      if (!saved.ok) {
        scope.disabled = rule.disabled = refresh.disabled = false;
        status.innerHTML = `<div class="admrow">${uiText('firstday.failedSave')} <button type="button" class="sm">${uiText('uiLiedjes.opnieuwBerekenen')}</button></div>`;
        status.querySelector('button')!.onclick = preview;
        return;
      }
      show(saved.j, change.band);
      rule.focus({ preventScroll: true });
      toast(uiText('uiLiedjes.instellingVoorPartijenBewaard'), 3000, 'nod');
      onSaved();
    };
  }
  form.onsubmit = e => e.preventDefault();
  scope.onchange = selectScope;
  rule.onchange = preview;
  refresh.onclick = () => load();
  await load();
}
