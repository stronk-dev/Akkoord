import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Finite answers for the planner, independent of the standing rehearsal rule.
import { t as labelText } from './i18n.ts';
import { formDialog, api, esc, owner, toast } from './core.ts';
import { icon } from './icons.ts';
import { addMonths, monthGrid, parseMonth, type Answer } from './quorum.ts';
import { rangeDays, rangePreview, sixWeeks, type DateAnswer, type RangePart } from './availabilitypure.ts';

const names = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const week = [1, 2, 3, 4, 5, 6, 0];
const parts = uiTable(() => ({ middag: uiText('firstday.afternoon'), avond: uiText('firstday.evening'), dag: uiText('firstday.allDay') }));
const answers = uiTable(() => ({ kan: uiText('firstsub.can'), misschien: uiText('agenda.maybe'), niet: uiText('firstsub.cant') }));
const label = (day: string) => new Date(day).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const css = `
.plrange form{grid-template-columns:minmax(0,1fr)}
.plrange .rr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
.plrange .rr.dates{grid-template-columns:repeat(2,minmax(0,1fr))}
.plrange .dates input{min-width:0;min-height:44px;padding:4px}
.plrange :is(button,summary){min-height:44px;padding:4px;cursor:pointer}
.plrange button[aria-pressed=true]{background:var(--action);border-color:var(--action);color:white}
.plrange .week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:2px}
.plrange .calendar{touch-action:none;user-select:none;text-align:center}
.plrange .calendar button.out{color:var(--mut)}
.plrange .calendar button.out[aria-pressed=true]{color:white}
.plrange summary{line-height:36px;font-weight:600}
.plrange .row{justify-content:space-between}
.plrange .row button{min-width:44px;padding-inline:8px}
.plrange .rrlist{overflow:auto;max-height:45dvh;list-style:none;padding:0;margin:0}
.plrange li{padding:7px 0;border-bottom:1px solid var(--line);font-size:14px}
.plrange .keep:not([hidden]){display:flex;align-items:center;gap:6px;min-height:44px}
.plrange [role=alert]:empty{display:none}
.plrange .dlga button{padding-inline:10px;white-space:normal}
.plrange .dlga{position:sticky;bottom:0;background:var(--bg);padding-block:4px}
`;

export function openAvailabilityRange(start: string, member: number, refresh: () => Promise<void>) {
  const identity = owner(), weekdays = new Set<number>();
  const { dialog: d, show: showForm } = formDialog('ask');
  d.className = 'dlg plrange';
  d.setAttribute('aria-labelledby', 'rangeTitle');
  d.innerHTML = `<style>${css}</style><form>
    <h2 id="rangeTitle">${icon('calendar')} ${uiText('context.range')}</h2>
    <div class="row"><b>${uiText('uiAgenda.periode')}</b><button type="button" data-six>6 weken</button></div>
    <div class="rr dates"><label class="dlgf">${uiText('uiAgenda.vanaf')}<input name="from" type="date" required min="2000-01-01" max="2100-12-31" value="${start}"></label>
      <label class="dlgf">${uiText('firstday.through')}<input name="to" type="date" required min="2000-01-01" max="2100-12-31" value="${sixWeeks(start)}"></label></div>
    <details><summary>${uiText('uiAgenda.sleepOverDagen')}</summary>
      <div class="row"><button type="button" data-shift="-1" aria-label="${uiAttribute('firstday.prev')}">${icon('left')}</button>
      <b data-month></b><button type="button" data-shift="1" aria-label="${uiAttribute('firstday.nextMonth')}">${icon('right')}</button></div>
      <div class="week calendar"></div></details>
    <b data-filter>${uiText('uiAgenda.elkeDag')}</b>
    <div class="week" role="group" aria-label="${uiAttribute('uiAgenda.weekdagen')}">${week.map(i => `<button type="button" data-weekday="${i}" aria-label="${names[i]}" aria-pressed="false">${names[i].slice(0, 2)}</button>`).join('')}</div>
    ${choices('part', uiText('firstday.part'), parts)}${choices('answer', uiText('context.answer'), answers)}
    <p class="small" data-away-hint hidden>${uiText('uiAgenda.awayHint')}</p>
    <p class="small" role="status"></p><p role="alert"></p>
    <div class="dlga"><button type="button" data-close>${uiText('firstsub.cancel')}</button><button class="pri" data-preview>${uiText('uiLiedjes.voorbeeld')}</button></div>
  </form>`;
  const form = d.querySelector('form')!;
  const from = form.querySelector<HTMLInputElement>('[name=from]')!, to = form.querySelector<HTMLInputElement>('[name=to]')!;
  const cal = form.querySelector<HTMLElement>('.calendar')!;
  let month = start.slice(0, 7), part: RangePart = 'avond', answer: Answer = 'kan', pending = false;
  function choices(key: string, title: string, options: Record<string, string>) {
    return `<div class="rr" role="group" aria-label="${title}">${Object.entries(options).map(([v, word]) =>
      `<button type="button" data-${key}="${v}" aria-pressed="${v === 'avond' || v === 'kan'}">${word}</button>`).join('')}</div>`;
  }
  function drawMonth() {
    form.querySelector('[data-month]')!.textContent = new Date(month + '-01').toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
    cal.innerHTML = week.map(i => `<span class="small">${names[i].slice(0, 2)}</span>`).join('') + monthGrid(month).map(day =>
      `<button type="button" data-date="${day}" class="${day.startsWith(month) ? '' : 'out'}" aria-label="${label(day)}">${+day.slice(-2)}</button>`).join('');
  }
  const selection = () => rangeDays(from.value, to.value, weekdays);
  function update() {
    const days = new Set(selection());
    form.querySelector('[data-filter]')!.textContent = weekdays.size ? week.filter(i => weekdays.has(i)).map(i => names[i]).join(', ') : uiText('uiAgenda.elkeDag');
    for (const b of form.querySelectorAll<HTMLButtonElement>('[aria-pressed],[data-date]')) {
      const t = b.dataset;
      b.setAttribute('aria-pressed', String(t.date ? days.has(t.date) : t.weekday ? weekdays.has(+t.weekday) : t.part ? part === t.part : answer === t.answer));
    }
    form.querySelector('[role=status]')!.textContent = days.size ? `${days.size} ${days.size === 1 ? 'dag' : 'dagen'} · ${parts[part]} · ${answers[answer]}` : uiText('uiAgenda.kiesEenPeriodeVanMaximaal');
    form.querySelector<HTMLButtonElement>('[data-preview]')!.disabled = !days.size;
    // Kan niet over a period: point to the one afwezig that reaches every band (M27).
    form.querySelector<HTMLElement>('[data-away-hint]')!.hidden = answer !== 'niet';
  }
  let drag: { id: number; anchor: string; from: string; to: string } | undefined;
  function select(a: string, b: string) {
    from.value = a < b ? a : b;
    to.value = a < b ? b : a;
    update();
  }
  cal.onpointerdown = e => {
    const day = (e.target as HTMLElement).dataset.date;
    if (!day || e.button !== 0 || drag) return;
    cal.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, anchor: day, from: from.value, to: to.value };
    select(day, day);
  };
  cal.onpointermove = e => {
    if (e.pointerId !== drag?.id) return;
    const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    if (target?.dataset.date && cal.contains(target)) select(drag.anchor, target.dataset.date);
  };
  cal.onpointercancel = e => { if (drag?.id === e.pointerId) { select(drag.from, drag.to); drag = undefined } };
  cal.onlostpointercapture = () => { drag = undefined };
  form.oninput = () => { if (parseMonth(from.value.slice(0, 7))) { month = from.value.slice(0, 7); drawMonth() } update() };
  form.onclick = e => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    const t = b.dataset;
    if (t.date && !e.detail) select(e.shiftKey && from.value ? from.value : t.date, t.date);
    if (t.shift && parseMonth(addMonths(month, +t.shift))) { month = addMonths(month, +t.shift); drawMonth() }
    if (t.six !== undefined && from.value) to.value = sixWeeks(from.value);
    if (t.weekday) { const i = +t.weekday; if (weekdays.has(i)) weekdays.delete(i); else weekdays.add(i) }
    if (t.part) part = t.part as RangePart;
    if (t.answer) answer = t.answer as Answer;
    update();
  };
  function lock(value: boolean) {
    pending = value;
    d.querySelector('form')!.inert = value;
  }
  function error(text: string) { d.querySelector('[role=alert]')!.textContent = text }
  function step(content: string) {
    d.querySelector('form')!.remove();
    d.insertAdjacentHTML('beforeend', `<form>${content}</form>`);
    const title = d.querySelector('form h2')!;
    d.querySelector('.ovHead h2')!.replaceChildren(...title.childNodes);
    title.remove();
    d.scrollTop = 0;
    const h = d.querySelector('h2')!;
    h.tabIndex = -1; h.focus();
  }
  form.onsubmit = async e => {
    e.preventDefault();
    const days = selection();
    if (pending || !days.length || owner() !== identity) return;
    lock(true);
    const r = await api<{ availability: DateAnswer[] }>('GET', `/api/planner?from=${from.value}&to=${to.value}`);
    if (!d.open) return;
    lock(false);
    if (!r.ok) { error(uiText('uiAgenda.jeBeschikbaarheidOphalenLukteNiet')); return }
    step(`<h2 id="rangeTitle">${uiText('uiAgenda.voorbeeld')} ${parts[part]} · ${answers[answer]}</h2>
      <p class="small">${uiText('uiAgenda.jeVasteAntwoordVoorRepetities')}</p>
      <label class="keep"><input type="checkbox" data-replace> ${uiText('uiAgenda.ookBestaandeAntwoordenVervangen')}</label>
      <ul class="rrlist"></ul><p role="status"></p><p role="alert"></p>
      <div class="dlga"><button type="button" data-back>${uiText('venue.back')}</button><button type="button" class="pri" data-save>${uiText('firstday.save')}</button></div>`);
    const save = d.querySelector<HTMLButtonElement>('[data-save]')!, replace = d.querySelector<HTMLInputElement>('[data-replace]')!;
    d.querySelector<HTMLButtonElement>('[data-back]')!.onclick = () => {
      d.querySelector('form')!.replaceWith(form); error(''); form.querySelector<HTMLButtonElement>('[data-preview]')!.focus();
    };
    function preview() {
      const rows = rangePreview(days, part, answer, member, r.j.availability || [], replace.checked);
      const batch = rows.filter(x => !x.skip).map(x => x.base);
      replace.parentElement!.hidden = !replace.checked && !rows.some(x => x.skip === 'keep');
      d.querySelector('ul')!.innerHTML = rows.map(({ base, previous, skip }) => {
        const old = previous ? answers[previous] + (base.weekly ? ' (vast)' : '') : uiText('firstday.open');
        const text = skip === 'away' ? uiText('agenda.awayHead') : skip === 'busy' ? uiText('uiAgenda.bezetBijAndereBand') : skip ? old + ' · blijft' : `${old} → <b>${answers[answer]}</b>`;
        return `<li class="${skip ? 'small' : ''}"><time datetime="${base.day}">${esc(label(base.day))}</time> · ${base.part} · ${text}</li>`;
      }).join('');
      d.querySelector('[role=status]')!.textContent = `${uiText('uiAgenda.teWijzigenDagdelen')} ${batch.length} ${uiText('uiAgenda.van')} ${rows.length}`;
      save.disabled = !batch.length;
      save.onclick = () => void submit({ batch, answer }, batch.length);
    }
    replace.onchange = preview;
    preview();
  };
  async function submit(body: object, count: number) {
    if (pending || owner() !== identity) return;
    lock(true);
    const res = await api<{ undo: string }>('PUT', '/api/planner/availability', body);
    lock(false);
    if (!res.ok) {
      error(res.status === 409 ? count ? uiText('uiAgenda.jeAgendaIsVeranderdGa') :
        uiText('uiAgenda.ongedaanMakenKanNietMeer') : uiText('uiAgenda.opslaanLukteNietProbeerHet'));
      return;
    }
    void refresh();
    if (!count) { d.close(); toast(uiText('uiAgenda.wijzigingenOngedaan')); return }
    step(`<h2 id="rangeTitle">${icon('check')} ${uiText('uiAgenda.beschikbaarheidOpgeslagen')}</h2>
      <p>${count} ${count === 1 ? 'dagdeel' : 'dagdelen'} ${uiText('uiAgenda.ingevuldJeKuntDitHier')}</p>
      <p role="alert"></p><div class="dlga"><button type="button" data-undo>${uiText('uiAgenda.ongedaanMaken')}</button><button type="button" class="pri" data-close>${labelText('runband.finish')}</button></div>`);
    d.querySelector<HTMLButtonElement>('[data-undo]')!.onclick = () => void submit({ undo: res.j.undo }, 0);
  }
  d.onclick = e => { if (!pending && (e.target as HTMLElement).closest('[data-close]')) d.close() };
  d.oncancel = e => { if (pending) e.preventDefault() };
  d.onclose = () => d.remove();
  drawMonth(); update();
  document.body.append(d);
  showForm({busy:()=>pending});
}
