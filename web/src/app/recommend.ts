import { t as uiText, uiAttribute } from './i18n.ts';
import { t as pubText } from './i18n.ts';
import { formDialog, api, app, esc, toast } from './core.ts';
import { icon } from './icons.ts';
import { reportButton } from './report.ts';
import type { Release } from './releases.ts';

export interface RecOwner { band?: number; card?: number; name: string }
export interface Recommendation extends RecOwner { id: number; note?: string; mine?: boolean }

const signedBy = (r: RecOwner) => r.card ? '/scene/muzikanten/' + r.card : '/scene/bands/' + r.band;
export function recButton(x: Release) {
  const sent = x.recs?.some(t => t.mine);
  if (!sent && !x.recommendable && !x.rec_owners?.length) return '';
  return `<button type="button" class="sm" data-recommend="${x.id}">${icon('star')} ${sent ? uiText('publish.recommended') : uiText('copy.recommend')}</button>`;
}

export function recLines(x: Release, report = false) {
  return (x.recs ?? []).map(r => `<div class="small" data-recommendation="${r.id}">
    ${uiText('uiShell.aangeradenDoor')} <a href="${signedBy(r)}">${esc(r.name)}</a>${r.note ? ' · ' + esc(r.note) : ''}
    ${report && !r.mine ? reportButton('rec', r.id).replace('class="ctxi"', `class="sm" aria-label="${uiAttribute('uiShell.aanbevelingMelden')}"`) : ''}
  </div>`).join('');
}

// Signing as a band is a separate choice from sharing a link or saving
// music. Re-read eligibility and existing signatures before each action.
export async function recommend(x: Release, done: (sent: boolean) => void) {
  const path = '/api/releases/' + x.id;
  const fresh = await api<Release>('GET', path);
  if (!fresh.ok || document.getElementById('recDlg')) return;
  const mine = (fresh.j.recs ?? []).filter(r => r.mine);
  const owners = [...(fresh.j.rec_owners ?? [])];
  for (const r of mine) if (!owners.some(o => signedBy(o) === signedBy(r))) owners.push(r);
  // Keep the band the musician is working in first, even with multiple
  // memberships. Opening the form never publishes a recommendation.
  const active = owners.findIndex(o => o.band && o.band === app.me?.workspace.id);
  if (active > 0) owners.unshift(...owners.splice(active, 1));
  if (!owners.length) return toast(pubText('publish.noRecommend'));
  const { dialog: d, show: showForm } = formDialog('ask');
  d.className = 'dlg'; d.id = 'recDlg'; d.setAttribute('aria-labelledby', 'recDlgTitle');
  const label = (o: RecOwner) => (o.card ? uiText('firstcard.musician') : uiText('rail.band')) + ' · ' + esc(o.name);
  d.innerHTML = `<form id="recForm"><h2 id="recDlgTitle">${esc(uiText('recommend.title', { title: fresh.j.title }))}</h2>
    ${owners.length > 1 ? `<label class="dlgf"><span>${uiText('uiScene.namens')}</span><select name="as">${owners.map((o,i) => `<option value="${i}">${label(o)}</option>`).join('')}</select></label>` : `<p>${label(owners[0])}</p>`}
    <p data-rec-reach></p>
    <label class="dlgf"><span>${uiText('uiShell.waaromWilJeDitLaten')}</span>
      <input name="note" maxlength="280" placeholder="${uiAttribute('uiShell.luisterNaarDeBaslijnIn')}"></label>
    <p role="alert"></p>
    <div class="dlga"><button type="button">${uiText('firstsub.cancel')}</button><button type="submit" class="pri"></button></div></form>`;
  document.body.append(d);
  const form = d.querySelector('form')!, select = d.querySelector('select'), note = d.querySelector('input')!;
  const submit = d.querySelector<HTMLButtonElement>('[type=submit]')!, error = d.querySelector<HTMLElement>('[role=alert]')!;
  const owner = () => owners[Number(select?.value ?? 0)];
  const current = () => mine.find(r => signedBy(r) === signedBy(owner()));
  const paint = () => {
    const o = owner(), sent = current();
    note.value = sent?.note ?? ''; note.readOnly = !!sent;
    d.querySelector('[data-rec-reach]')!.textContent = sent
      ? `${uiText('uiAgenda.volgersVan')} ` + o.name + ` ${uiText('uiShell.zienDezeAanbevelingInLuisteren')}`
      : pubText('publish.shareAudience', { name: o.name });
    submit.textContent = sent ? uiText('recommend.withdraw') : uiText('copy.recommend');
    error.textContent = '';
  };
  if (select) select.onchange = paint;
  d.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => d.close();
  form.onsubmit = async ev => {
    ev.preventDefault();
    if (submit.disabled) return;
    const o = owner(), sent = current();
    submit.disabled = true; if (select) select.disabled = true;
    const r = await api<{lyrics?: boolean}>(sent ? 'DELETE' : 'PUT', path + '/recommend' + (sent ? '/' + sent.id : ''),
      sent ? undefined : { band: o.band, card: o.card, note: note.value.trim() }, true);
    if (!r.ok) {
      submit.disabled = false; if (select) select.disabled = false;
      error.textContent = r.j?.lyrics ? uiText('recommend.noLyrics') : pubText('publish.retry');
      return;
    }
    d.close();
    done(sent ? mine.length > 1 : true);
    toast(sent ? uiText('uiShell.aanbevelingIngetrokken') : `${uiText('uiShell.aangeradenDoor')} ` + o.name + '.');
  };
  d.onclose = () => d.remove();
  paint(); showForm();
}
