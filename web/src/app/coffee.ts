// A personal invitation. A card, a shared stage or mutual interest
// identifies the person. The server checks that context again on send.
import { serverProblem } from './serverproblem.ts';
import { formDialog, app, api, esc, toast } from './core.ts';
import { icon } from './icons.ts';
import { t } from './i18n.ts';

type Recipient = { card: number } | { mutual: number } | { jam: number; player: number } | { jam: number; together: number };
const times = ['day', 'evening', 'weekend', 'jam'];
export function coffeeTime(key = '') {
  switch (key) {
    case 'day': return t('coffee.day');
    case 'evening': return t('coffee.evening');
    case 'weekend': return t('coffee.weekend');
    case 'jam': return t('coffee.jam');
    default: return '';
  }
}

export function coffeeButton(name: string, target: Recipient) {
  if (!app.me?.can_coffee) return '';
  return `<button type="button" class="sm" data-coffee="${esc(JSON.stringify(target))}" data-with="${esc(name)}" aria-label="${esc(t('coffee.ask', { name }))}">${esc(t('coffee.title'))}</button>`;
}

export function initCoffee() {
  document.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-coffee]');
    if (!b || document.getElementById('coffeeDlg')) return;
    e.preventDefault();
    invite(b.dataset.with!, JSON.parse(b.dataset.coffee!));
  });
}

function invite(name: string, target: Recipient) {
  const { dialog: d, show: showForm } = formDialog('ask');
  d.className = 'dlg'; d.id = 'coffeeDlg'; d.setAttribute('aria-labelledby', 'coffeeTitle');
  d.innerHTML = `<form id="coffeeForm">
    <h2 id="coffeeTitle">${esc(t('coffee.ask', { name }))}</h2>
    <p class="small">${esc(t('coffee.explain'))}</p>
    <label class="dlgf">${esc(t('coffee.note'))}<textarea name="text" maxlength="180" rows="3" required>${esc(t('coffee.default'))}</textarea></label>
    <label class="dlgf">${esc(t('coffee.when'))}<select name="preference"><option value="">${esc(t('coffee.any'))}</option>
      ${times.map(key => `<option value="${key}">${esc(coffeeTime(key))}</option>`).join('')}</select></label>
    <p class="small">${esc(t('coffee.hint'))}</p>
    <p class="small" role="alert" hidden></p>
    <div class="dlga"><button type="button">${esc(t('common.cancel'))}</button><button type="submit" class="pri" autofocus>${icon('send')} ${esc(t('coffee.send'))}</button></div>
  </form>`;
  document.body.append(d);
  const form = d.querySelector('form')!, send = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const error = form.querySelector<HTMLElement>('[role=alert]')!;
  d.onclose = () => d.remove();
  form.querySelector('button')!.onclick = () => d.close();
  form.onsubmit = async e => {
    e.preventDefault();
    if (send.disabled) return;
    const body = new FormData(form);
    send.disabled = true;
    const r = await api('POST', '/api/contact/koffie', { ...target, text: body.get('text'), preference: body.get('preference') });
    if (r.ok) {
      d.close();
      toast(t('coffee.sent'), 5000, 'nod');
      return;
    }
    send.disabled = false;
    error.hidden = false;
    error.textContent = serverProblem(r.j) ?? t(r.status === 429 ? 'coffee.limit' : r.status === 400 ? 'coffee.invalid' : r.j?.closed ? 'coffee.closed' : 'coffee.failed');
  };
  showForm();
}
