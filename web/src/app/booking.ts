// The band's one direct agreement lives on the gig. Its code gives the
// organiser just the shared card, including that one line's confirmation.
import { api, copy, esc, toast } from './core.ts';
import { t as tr } from './i18n.ts';
import { icon } from './icons.ts';
import { cardHtml, type EveningCard } from './afspraken.ts';

type Booking = { card: EveningCard; shared: boolean; event_rev?: number; code?: string; asked_by?: string };
const copied = async (value: string) => toast(await copy(value) ? tr('firstday.copied') : tr('booking.copyFail'));

export async function directAgreement(box: HTMLElement, event: number, revision?: number) {
  // A planner notification can race the response to our own save. Never
  // replace a form, or lose the one-time code to the same revision.
  if (box.dataset.busy || box.querySelector('form') || (revision && +box.dataset.rev! === revision)) return;
  const path = `/api/planner/events/${event}/agreements`;
  async function load(action?: 'save'|'share'|'revoke', before?: Booking, terms?: object) {
    if (box.dataset.busy) return;
    box.dataset.busy = '1';
    box.inert = true;
    const r = await api<Booking>(action ? 'POST' : 'GET', path, action ? { action, rev: before!.card.rev, event_rev: before!.event_rev, terms } : undefined, true);
    delete box.dataset.busy;
    box.inert = false;
    if (!box.isConnected) return;
    if (r.ok) return draw(r.j);
    if (!action) box.innerHTML = `<p>${tr('booking.error')}</p>`;
    else if (r.status === 409) {
      toast(tr('booking.stale'), 6000);
      if (!box.querySelector('[data-reload]')) {
        const reload = document.createElement('button');
        reload.dataset.reload = '';
        reload.textContent = tr('booking.reload');
        reload.onclick = () => void load();
        box.append(reload);
      }
    } else toast(tr('booking.error'));
  }

  function edit(b: Booking) {
    const l = b.card.lines[0];
    const field = (name: string, label: string, value: string, attrs = 'maxlength="500"') =>
      `<label>${label}<input name="${name}" ${attrs} value="${esc(value)}"></label>`;
    box.innerHTML = `<form id="afTerms">
      <p class="small">${tr('booking.scope')}</p>
      ${b.asked_by ? `<p class="small" data-asked-by>${esc(tr('booking.askedBy', { name: b.asked_by }))}</p>` : ''}
      ${field('label', tr('booking.organiser'), l.label, 'required maxlength="100"')}
      ${field('set_start', tr('booking.start'), l.set_start, 'type="time"')}
      ${field('set_end', tr('booking.end'), l.set_end, 'type="time"')}
      ${field('fee', tr('booking.fee'), l.fee ? (l.fee / 100).toFixed(2) : '', 'type="number" step="0.01" min="0" max="10000000" inputmode="decimal"')}
      ${field('vat', tr('booking.vat'), l.vat)}
      ${field('fee_note', tr('booking.feeNote'), l.fee_note)}
      ${field('included', tr('booking.included'), l.included)}
      ${field('fee_form', tr('booking.form'), l.fee_form)}
      ${field('pay_status', tr('booking.status'), l.pay_status)}
      ${field('cancellation', tr('booking.cancel'), b.card.cancel_terms)}
      <div class="row"><button class="pri" type="submit">${tr('firstday.save')}</button>${b.card.rev ? `<button type="button" data-back>${tr('common.cancel')}</button>` : ''}</div>
    </form>`;
    box.querySelector('[data-back]')?.addEventListener('click', () => void load());
    const form = box.querySelector('form')!;
    form.onsubmit = e => {
      e.preventDefault();
      const f = new FormData(form);
      void load('save', b, { ...Object.fromEntries(f), fee: Math.round(Number(f.get('fee')) * 100) });
    };
  }

  function draw(b: Booking) {
    box.dataset.rev = String(b.card.rev);
    if (!b.card.rev) return edit(b);
    box.innerHTML = `${cardHtml(b.card)}
      <p class="small">${tr('booking.access')}</p>
      ${b.asked_by ? `<p class="small" data-asked-by>${esc(tr('booking.askedBy', { name: b.asked_by }))}</p>` : ''}
      ${b.code ? `<div class="row"><code data-direct-code>${esc(b.code)}</code><button data-copy>${icon('copy')} ${tr('firstday.copy')}</button></div>` : ''}
      <div class="row">
        <button data-change>${icon('pencil')} ${tr('set.change')}</button>
        <button data-share>${icon('key')} ${b.shared ? tr('booking.rotate') : tr('booking.create')}</button>
        ${b.shared ? `<button data-revoke>${tr('booking.revoke')}</button>` : ''}
      </div>`;
    box.querySelector('[data-change]')!.addEventListener('click', () => edit(b));
    box.querySelector('[data-share]')!.addEventListener('click', () => void load('share', b));
    box.querySelector('[data-revoke]')?.addEventListener('click', () => void load('revoke', b));
    box.querySelector('[data-copy]')?.addEventListener('click', () => void copied(b.code!));
  }
  await load();
}

export async function organiserCard(root: HTMLElement, code: string, forget: () => void, rev?: number) {
  const r = await api<Booking>('POST', '/api/avond/direct', { code, confirm: !!rev, rev }, true);
  if (!root.isConnected) return;
  if (r.status === 409 && rev) {
    toast(tr('booking.stale'), 6000);
    await organiserCard(root, code, forget);
    return;
  }
  root.innerHTML = `<h2>${tr('booking.title')}</h2>
    ${r.ok ? cardHtml(r.j.card, { canConfirm: () => true }) : `<p>${r.status === 429 ? tr('common.tooMany') : tr('booking.error')}</p>`}
    <div class="avrow"><button data-forget>${tr('booking.forget')}</button></div>`;
  root.querySelector('[data-forget]')!.addEventListener('click', forget);
  root.querySelector('[data-confirm]')?.addEventListener('click', () => void organiserCard(root, code, forget, r.j.card.rev));
}

export async function organiserSet(box: HTMLElement, event: number) {
  const r = await api<{ title: string; composer: string }[]>('GET', `/api/planner/events/${event}/organiser-set`, undefined, true);
  if (!box.isConnected) return;
  if (!r.ok || !r.j.length) { box.textContent = tr('booking.noSet'); return }
  // Use exactly the projected rows for both outputs. No event name, set
  // notes or other page content in the clipboard or the print root.
  const text = r.j.map(s => `${s.title || '–'} — ${s.composer || '–'}`).join('\n');
  box.innerHTML = `<p class="small">${tr('booking.columns')}</p>
    <pre class="afexport">${esc(text)}</pre>
    <div class="row"><button data-copy>${icon('copy')} ${tr('firstday.copy')}</button>
    <button data-print>${icon('printer')} ${tr('songs.print')}</button></div>`;
  box.querySelector('[data-copy]')!.addEventListener('click', () => void copied(text));
  box.querySelector('[data-print]')!.addEventListener('click', () => {
    const pre = document.createElement('pre');
    pre.className = 'afexport';
    pre.textContent = text;
    document.getElementById('print')!.replaceChildren(pre);
    window.print();
  });
}
