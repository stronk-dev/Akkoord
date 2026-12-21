// A match or a place on the lineup is not permission to read the band.
// Use the ordinary Invaller link, number check and second approval flow.
// Never post a bearer link automatically or into a shared conversation.
import { formDialog, api, app, copy, esc, owner, may } from './core.ts';
import { icon } from './icons.ts';
import { refusedText } from './badges.ts';
import { dayAfter } from './lineuppure.ts';

/** An invaller for one date (K47 step 3): the rehearsal or gig and the part. */
export interface ForDate { event: number; role: string; day: string; kind?: string }

const longDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });

export function offerTrial(button: HTMLElement, who: string, conv?: number, date?: ForDate) {
  if (!may('beheer') || !app.me || document.getElementById('trialInvite')) return;
  const member = owner(), band = app.me.workspace.name;
  const { dialog: d, show: showForm } = formDialog('ask');
  d.id = 'trialInvite';
  d.className = 'dlg';
  d.setAttribute('aria-labelledby', 'trialTitle');
  d.innerHTML = `<form method="dialog">
    <h2 id="trialTitle">${icon('users')} ${date ? 'Invaller voor deze datum' : 'Een keer meespelen?'}</h2>
    ${date ? `<p>Vraag ${esc(who || 'iemand')} als <b>invaller</b> voor <b>${esc(date.role)}</b> op ${esc(longDay(date.day))}.</p>
    <ul class="small trialdate">
      <li>${icon('people')} Staat meteen op ${esc(date.role)} in de bezetting van ${date.kind === 'repetitie' ? 'die repetitie' : 'dat optreden'}; andere datums blijven zoals ze zijn.</li>
      <li>${icon('list')} Krijgt een leerlijst met de setlijst van die avond.</li>
      <li>${icon('calendar')} Toegang tot en met ${esc(longDay(dayAfter(date.day)))}; daarna wordt het aanhang.</li>
    </ul>
    <p class="small">Tot dan ziet een invaller ook jullie songteksten, setlijsten, agenda en bandopnames.</p>`
    : `<p>Vraag ${esc(who || 'de muzikant')} als <b>invaller</b> bij ${esc(band)}.</p>
    <p class="small">Na goedkeuring ziet een invaller ook jullie songteksten, setlijsten, agenda en bandopnames. Die toegang blijft tot jullie die wijzigen bij Band → Leden.</p>`}
    <p class="small">De link werkt 14 dagen. Deel hem privé en vergelijk het nummer voor je iemand toelaat.</p>
    <div role="status" id="trialResult" hidden></div>
    <div class="dlga"><button value="close">Sluiten</button><button type="button" class="pri" data-create>Link maken</button></div>
  </form>`;
  document.body.append(d);
  const create = d.querySelector<HTMLButtonElement>('[data-create]')!;
  const result = d.querySelector<HTMLElement>('#trialResult')!;
  const controller = new AbortController();
  d.onclose = () => { controller.abort(); d.remove(); if (button.isConnected) button.focus({preventScroll:true}) };
  create.onclick = async () => {
    if (member !== owner() || !may('beheer')) { d.close(); return }
    create.disabled = true;
    const r = await api<{path:string;held?:boolean}>('POST','/api/invites',date ? {tier:'invaller', event: date.event, role: date.role} : {tier:'invaller'});
    if (!d.open || member !== owner() || !button.isConnected) { d.close(); return }
    result.hidden = false;
    if (!r.ok) {
      result.textContent = refusedText(r.j) || 'Link maken lukte niet. Probeer het opnieuw.';
      create.disabled = false;
      return;
    }
    const url = location.origin + r.j.path;
    create.remove();
    result.innerHTML = `<label class="field">Uitnodigingslink<input aria-label="Uitnodigingslink" readonly value="${esc(url)}"></label>
      <p class="small">${r.j.held ? 'Deze link werkt pas na goedkeuring door beheer.' : 'Er is nog niets verstuurd.'}</p>
      <div class="row"><button type="button" data-copy class="pri">${icon('copy')} Kopiëren</button>
      ${conv ? `<a class="btn" href="/overleg/${conv}">${icon('chat')} Naar gesprek</a>` : ''}</div>`;
    const field = result.querySelector('input')!;
    const copyLink = result.querySelector<HTMLButtonElement>('[data-copy]')!;
    copyLink.onclick = async () => {
      if (member !== owner()) { d.close(); return }
      if (await copy(url)) copyLink.textContent = 'Gekopieerd';
      else { field.select(); copyLink.textContent = 'Kopieer de selectie' }
    };
    result.querySelector('a')?.addEventListener('click', () => d.close());
    copyLink.focus();
  };
  window.addEventListener('popstate', () => d.close(), {once:true,signal:controller.signal});
  showForm();
}
