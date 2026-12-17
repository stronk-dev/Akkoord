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
  const name = s.missing ? 'Liedje niet meer beschikbaar' : s.title || 'Naamloos';
  const sections = [...new Set(s.sections)].join(', ');
  return `<li><span><b>${esc(name)}</b>
    <small>${s.done}× afgevinkt · ${s.logged}× in Gespeeld</small>
    ${sections ? `<small>${esc(sections)}</small>` : ''}</span>
    ${available > 0 ? `<select data-song="${s.song}" aria-label="Extra keren gespeeld voor ${esc(name)}">
      <option value="0">Geen</option>
      ${Array.from({ length: available }, (_, i) => `<option value="${i+1}">+ ${i+1}×</option>`).join('')}
    </select>` : s.missing ? '' : `<span class="small">${icon('check')} Geteld</span>`}
  </li>`;
}

export async function reviewRehearsal(event: EventLike) {
  const user = owner();
  const url = `/api/played/rehearsal/${event.id}/review`;
  const panel = inspector('Gespeeld vergelijken');
  const box = document.createElement('div');
  box.id = 'rehReview';
  panel.replaceChildren(box);
  const current = () => box.isConnected && user === owner();
  function problem(status: number) {
    const message = status === 409 ? 'De agenda, opname of het logboek is veranderd. Vergelijk opnieuw voor je iets toevoegt.'
      : status === 403 || status === 404 ? 'Deze repetitie is niet meer beschikbaar.'
      : 'Vergelijken lukt nu niet. Controleer je verbinding en probeer het opnieuw.';
    box.innerHTML = `<p role="alert">${message}</p>${status === 403 || status === 404 ? '' : '<button>Opnieuw vergelijken</button>'}`;
    const again = box.querySelector('button');
    if (again) { again.onclick = () => void reviewRehearsal(event); again.focus() }
  }
  box.innerHTML = '<p role="status">Gespeeld ophalen…</p>';
  const result = await api<Review>('GET', url);
  if (!current()) return;
  if (!result.ok) { problem(result.status); return }
  const r = result.j, p = r.existing;
  const total = p?.items.length ?? 0;
  const left = r.songs.some(s => !s.missing && s.done > s.logged);
  const manual = p && !p.auto;
  box.innerHTML = `
    <p class="small">${esc([fmtDay(r.day), r.place].filter(Boolean).join(' · '))}</p>
    ${p ? `<details class="rrExisting"><summary>${total}× gespeeld · ${manual ? 'Handmatig' : 'Uit de opname'}</summary>
      <ol>${p.items.map(it => `<li>${esc(it.title || 'Naamloos')}</li>`).join('')}</ol>
      ${p.note ? `<p class="small">${esc(p.note)}</p>` : ''}</details>` : '<p>Nog niets in Gespeeld voor deze repetitie.</p>'}
    <h3>Afgevinkt op de agenda</h3>
    <p class="small">${left ? 'Hoe vaak hebben jullie elk liedje nog extra gespeeld? Alleen een stukje geoefend? Laat dan Geen staan.' : 'Er zijn geen ontbrekende uitvoeringen om toe te voegen.'}</p>
    <ul class="rrChoices">${r.songs.map(choice).join('')}</ul>
    ${left ? `<p class="small">${manual ? 'Je voegt alleen de gekozen uitvoeringen toe. De eerdere lijst en notitie blijven staan.' :
      'Na toevoegen staat deze avond op handmatig. Nieuwe opnames werken de lijst dan niet meer bij. Met ‘Terug naar opname’ vervang je je aanpassingen door de opname.'}</p>` : ''}
    <div class="rrActions">
      ${left ? '<button data-save class="pri" disabled>Toevoegen</button>' : ''}
      <button data-open>Gespeeld openen</button>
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
    save.textContent = n ? `${n}× toevoegen` : 'Toevoegen';
    status.textContent = total + n > 200 ? 'Maximaal 200 uitvoeringen per avond.' : n ? `Nieuw totaal voor deze avond: ${total+n}× gespeeld.` : '';
  };
  save.onclick = async () => {
    if (!current() || save.disabled) return;
    for (const control of [...picks, save, open]) control.disabled = true;
    const saved = await api('POST', url, { base: r.base, add });
    if (saved.ok && owner() === user) refreshPlayed();
    if (!current()) return;
    if (!saved.ok) { problem(saved.status); return }
    toast('Toegevoegd aan Gespeeld.', 3000, 'nod');
    void markPlayed({ event });
  };
}
