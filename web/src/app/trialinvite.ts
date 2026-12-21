// A match or a place on the lineup is not permission to read the band.
// Use the ordinary Invaller link, number check and second approval flow.
// Never post a bearer link automatically or into a shared conversation.
import { formDialog, api, app, copy, esc, owner, may } from './core.ts';
import { t, locale } from './i18n.ts';
import { icon } from './icons.ts';
import { refusedText } from './badges.ts';
import { dayAfter } from './lineuppure.ts';

/** An invaller for one date (K47 step 3): the rehearsal or gig and the part. */
export interface ForDate { event: number; role: string; day: string; kind?: string; after?: string; prepare?: boolean }

const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });

export function offerTrial(button: HTMLElement, who: string, conv?: number, date?: ForDate) {
  if (!may('beheer') || !app.me || document.getElementById('trialInvite')) return;
  const member = owner(), band = app.me.workspace.name;
  const { dialog: d, show: showForm } = formDialog('ask');
  d.id = 'trialInvite';
  d.className = 'dlg';
  d.setAttribute('aria-labelledby', 'trialTitle');
  d.innerHTML = `<form method="dialog">
    <h2 id="trialTitle">${icon('users')} ${date ? t('gigsub.title') : 'Een keer meespelen?'}</h2>
    ${date?.prepare ? `<p>${esc(t('gigsub.choice',{name:who,day:longDay(date.day),role:date.role}))}</p>
    <p class="small">${esc(t('gigsub.until',{day:longDay(dayAfter(date.day)),after:t(date.after==='oud-lid'?'gigsub.former':'gigsub.fan')}))}</p>`
    : date ? `<p>Vraag ${esc(who || 'iemand')} als <b>invaller</b> voor <b>${esc(date.role)}</b> op ${esc(longDay(date.day))}.</p>
    <ul class="small trialdate">
      <li>${icon('people')} Staat meteen op ${esc(date.role)} in de bezetting van ${date.kind === 'repetitie' ? 'die repetitie' : 'dat optreden'}; andere datums blijven zoals ze zijn.</li>
      <li>${icon('list')} Krijgt een leerlijst met de setlijst van die avond.</li>
      <li>${icon('calendar')} Toegang tot en met ${esc(longDay(dayAfter(date.day)))}; daarna wordt het aanhang.</li>
    </ul>
    <p class="small">Tot dan ziet een invaller ook jullie songteksten, setlijsten, agenda en bandopnames.</p>`
    : `<p>Vraag ${esc(who || 'de muzikant')} als <b>invaller</b> bij ${esc(band)}.</p>
    <p class="small">Na goedkeuring ziet een invaller ook jullie songteksten, setlijsten, agenda en bandopnames. Die toegang blijft tot jullie die wijzigen bij Band → Leden.</p>`}
    <p class="small">${t('gigsub.care')}</p>
    <div role="status" id="trialResult" hidden></div>
    <div class="dlga"><button value="close">${t('common.close')}</button><button type="button" class="pri" data-create>${t('gigsub.make')}</button></div>
  </form>`;
  document.body.append(d);
  const create = d.querySelector<HTMLButtonElement>('[data-create]')!;
  const result = d.querySelector<HTMLElement>('#trialResult')!;
  const controller = new AbortController();
  d.onclose = () => { controller.abort(); d.remove(); if (button.isConnected) button.focus({preventScroll:true}) };
  create.onclick = async () => {
    if (member !== owner() || !may('beheer')) { d.close(); return }
    create.disabled = true;
    const r = await api<{path:string;held?:boolean}>('POST','/api/invites',date ? {tier:'invaller', event: date.event, role: date.role, after:date.after} : {tier:'invaller'});
    if (!d.open || member !== owner() || (!button.isConnected && !date?.prepare)) { d.close(); return }
    result.hidden = false;
    if (!r.ok) {
      result.textContent = refusedText(r.j) || t('gigsub.retry');
      create.disabled = false;
      return;
    }
    const url = location.origin + r.j.path;
    create.remove();
    result.innerHTML = `<label class="field">${t('gigsub.link')}<input aria-label="${esc(t('gigsub.link'))}" readonly value="${esc(url)}"></label>
      <p class="small">${t(r.j.held ? 'gigsub.held' : 'gigsub.private')}</p>
      <div class="row"><button type="button" data-copy class="pri">${icon('copy')} ${t('gigsub.copy')}</button>
      ${conv ? `<a class="btn" href="/overleg/${conv}">${icon('chat')} Naar gesprek</a>` : ''}</div>`;
    const field = result.querySelector('input')!;
    const copyLink = result.querySelector<HTMLButtonElement>('[data-copy]')!;
    copyLink.onclick = async () => {
      if (member !== owner()) { d.close(); return }
      if (await copy(url)) copyLink.textContent = t('gigsub.copied');
      else { field.select(); copyLink.textContent = t('gigsub.selection') }
    };
    result.querySelector('a')?.addEventListener('click', () => d.close());
    copyLink.focus();
  };
  window.addEventListener('popstate', () => d.close(), {once:true,signal:controller.signal});
  showForm();
  if (date?.prepare) create.click();
}
