import { t as uiText, uiAttribute } from './i18n.ts';
// Confirm missing plays after rehearsal. Only explicit extra occurrences
// travel to the server, never a reconstructed copy of the night's history.
import { api, esc, inspector, owner, toast } from './core.ts';
import { fmtDay, markPlayed, refreshPlayed, type EventLike } from './played.ts';
import { type Played } from './playlog.ts';
import { icon } from './icons.ts';

interface ReviewSong {
  song: number; title: string; done: number; logged: number; sections?: string[]; missing?: boolean;
}
interface Review { base: string; day: string; place: string; existing?: Played; songs: ReviewSong[] }

function choice(s: ReviewSong) {
  const available = s.missing ? 0 : s.done - s.logged;
  const name = s.missing ? uiText('uiAgenda.liedjeNietMeerBeschikbaar') : s.title || uiText('firstday.untitled');
  const sections = [...new Set(s.sections)].join(', ');
  return `<li><span><b>${esc(name)}</b>
    <small>${uiText('uiAgenda.afgevinktInGespeeld', { done: s.done, logged: s.logged })}</small>
    ${sections ? `<small>${esc(sections)}</small>` : ''}</span>
    ${available > 0 ? `<select data-song="${s.song}" aria-label="${uiAttribute('uiAgenda.extraKerenGespeeldVoor')} ${esc(name)}">
      <option value="0">${uiText('uiAgenda.geen')}</option>
      ${Array.from({ length: available }, (_, i) => `<option value="${i+1}">+ ${i+1}×</option>`).join('')}
    </select>` : s.missing ? '' : `<span class="small">${icon('check')} ${uiText('uiAgenda.geteld')}</span>`}
  </li>`;
}

export async function reviewRehearsal(event: EventLike) {
  const user = owner();
  const url = `/api/played/rehearsal/${event.id}/review`;
  const panel = inspector(uiText('uiAgenda.gespeeldVergelijken'));
  const box = document.createElement('div');
  box.id = 'rehReview';
  panel.replaceChildren(box);
  const current = () => box.isConnected && user === owner();
  function problem(status: number) {
    const message = status === 409 ? uiText('uiAgenda.deAgendaOpnameOfHet')
      : status === 403 || status === 404 ? uiText('uiAgenda.dezeRepetitieIsNietMeer')
      : uiText('uiAgenda.vergelijkenLuktNuNietControleer');
    box.innerHTML = `<p role="alert">${message}</p>${status === 403 || status === 404 ? '' : `<button>${uiText('uiAgenda.opnieuwVergelijken')}</button>`}`;
    const again = box.querySelector('button');
    if (again) { again.onclick = () => void reviewRehearsal(event); again.focus() }
  }
  box.innerHTML = `<p role="status">${uiText('uiAgenda.gespeeldOphalen')}</p>`;
  const result = await api<Review>('GET', url);
  if (!current()) return;
  if (!result.ok) { problem(result.status); return }
  const r = result.j, p = r.existing;
  const total = p?.items.length ?? 0;
  const left = r.songs.some(s => !s.missing && s.done > s.logged);
  const manual = p && !p.auto;
  box.innerHTML = `
    <p class="small">${esc([fmtDay(r.day), r.place].filter(Boolean).join(' · '))}</p>
    ${p ? `<details class="rrExisting"><summary>${total}× gespeeld · ${manual ? 'Handmatig' : uiText('uiLiedjes.uitDeOpname')}</summary>
      <ol>${p.items.map(it => `<li>${esc(it.title || uiText('firstday.untitled'))}</li>`).join('')}</ol>
      ${p.note ? `<p class="small">${esc(p.note)}</p>` : ''}</details>` : `<p>${uiText('uiAgenda.nogNietsInGespeeldVoor')}</p>`}
    <h3>${uiText('uiAgenda.afgevinktOpDeAgenda')}</h3>
    <p class="small">${left ? uiText('uiAgenda.hoeVaakHebbenJullieElk') : uiText('uiAgenda.erZijnGeenOntbrekendeUitvoeringen')}</p>
    <ul class="rrChoices">${r.songs.map(choice).join('')}</ul>
    ${left ? `<p class="small">${manual ? uiText('uiAgenda.jeVoegtAlleenDeGekozen') :
      uiText('uiAgenda.naToevoegenStaatDezeAvond')}</p>` : ''}
    <div class="rrActions">
      ${left ? `<button data-save class="pri" disabled>${uiText('firstbook.add')}</button>` : ''}
      <button data-open>${uiText('uiAgenda.gespeeldOpenen')}</button>
    </div>
    <p class="small" role="status" aria-live="polite"></p>`;
  const open = box.querySelector<HTMLButtonElement>('[data-open]')!;
  open.onclick = () => void markPlayed({ event });
  const save = box.querySelector<HTMLButtonElement>('[data-save]');
  if (!save) return;
  const status = box.querySelector<HTMLElement>('[role=status]')!;
  const picks = [...box.querySelectorAll<HTMLSelectElement>('select[data-song]')];
  let add: Record<number, number> = {};
  box.onchange = () => {
    add = {};
    let n = 0;
    for (const pick of picks) if (+pick.value) {
      add[+pick.dataset.song!] = +pick.value;
      n += +pick.value;
    }
    save.disabled = n === 0 || total + n > 200;
    save.textContent = n ? `${n}${uiText('uiAgenda.toevoegen2')}` : uiText('firstbook.add');
    status.textContent = total + n > 200 ? uiText('copy.performanceLimit') : n ? uiText('uiAgenda.nieuwTotaalVoorDezeAvond', {n: total+n}) : '';
  };
  save.onclick = async () => {
    if (!current() || save.disabled) return;
    for (const control of [...picks, save, open]) control.disabled = true;
    const saved = await api('POST', url, { base: r.base, add });
    if (saved.ok && owner() === user) refreshPlayed();
    if (!current()) return;
    if (!saved.ok) { problem(saved.status); return }
    toast(uiText('uiAgenda.toegevoegdAanGespeeld'), 3000, 'nod');
    void markPlayed({ event });
  };
}
