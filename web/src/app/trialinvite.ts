import { t as uiText } from './i18n.ts';
// A match or a place on the lineup is not permission to read the band.
// For a named musician the link is personal (DESIGN §6.1): single use, in
// at once, and the lids may refuse for 24 hours; four eyes still holds.
// Without a name it is the ordinary Invaller link with the number check.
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
    <h2 id="trialTitle">${icon('users')} ${date ? t('gigsub.title') : uiText('uiLanding.eenKeerMeespelen')}</h2>
    ${date?.prepare ? `<p>${esc(t('gigsub.choice',{name:who,day:longDay(date.day),role:date.role}))}</p>
    <p class="small">${esc(t('gigsub.until',{day:longDay(dayAfter(date.day)),after:t(date.after==='oud-lid'?'gigsub.former':'gigsub.fan')}))}</p>`
    : date ? `<p>${uiText('uiLanding.vraag')} ${esc(who || 'iemand')} ${uiText('uiIk.als')} <b>invaller</b> ${uiText('uiBeheer.voor')} <b>${esc(date.role)}</b> ${uiText('uiBeheer.op')} ${esc(longDay(date.day))}.</p>
    <ul class="small trialdate">
      <li>${icon('people')} ${uiText('uiLanding.staatMeteenOp')} ${esc(date.role)} ${uiText('uiLanding.inDeBezettingVan')} ${date.kind === 'repetitie' ? uiText('uiLanding.dieRepetitie') : uiText('uiLanding.datOptreden')}${uiText('uiLanding.andereDatumsBlijvenZoalsZe')}</li>
      <li>${icon('list')} ${uiText('uiLanding.krijgtEenLeerlijstMetDe')}</li>
      <li>${icon('calendar')} Toegang tot en met ${esc(longDay(dayAfter(date.day)))}${uiText('uiLanding.daarnaWordtHetAanhang')}</li>
    </ul>
    <p class="small">${uiText('uiLanding.totDanZietEenInvaller')}</p>`
    : `<p>${uiText('uiLanding.vraag')} ${esc(who || 'de muzikant')} ${uiText('uiIk.als')} <b>invaller</b> ${uiText('uiLanding.bij')} ${esc(band)}.</p>
    <p class="small">${uiText(who ? 'personal.trialSees' : 'uiLanding.naGoedkeuringZietEenInvaller')}</p>`}
    <p class="small" id="trialCare">${esc(who ? t('personal.trialCare', { name: who }) : t('gigsub.care'))}</p>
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
    const personal = who ? { for: who } : {};
    const r = await api<{path:string;held?:boolean}>('POST','/api/invites',date ? {tier:'invaller', event: date.event, role: date.role, after:date.after, ...personal} : {tier:'invaller', ...personal});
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
      ${conv ? `<a class="btn" href="/overleg/${conv}">${icon('chat')} ${uiText('uiLanding.naarGesprek')}</a>` : ''}</div>`;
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
