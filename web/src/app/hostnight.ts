// The acting host follows the suggested running order on one phone. With no
// songs in the pool, rotate confirmed players in sign-up order instead.
import { esc } from './core.ts';

interface Slot { instrument: string; name: string }
interface Song { song: number; title: string; slots: Slot[] }
interface Signup { category: string; status: string; instrument?: string; name: string; band: string }

export function hostNight(panel: HTMLDetailsElement, event: number, offered: string[], songs: Song[], signups: Signup[]) {
  const players = new Map<string, string[]>();
  for (const r of signups) {
    if (r.category !== 'meespelen' || r.status !== 'going' || !r.instrument) continue;
    const queue = players.get(r.instrument) ?? [];
    queue.push(r.name + ' · ' + r.band);
    players.set(r.instrument, queue);
  }
  const instruments = [...new Set([...offered, ...players.keys(), ...songs.flatMap(r => r.slots.map(s => s.instrument))])];
  // Store only the pool item id or round number. Re-read names from the
  // authorised event on every refresh, including removals and promotions.
  const key = 'ak.jam.' + event + (songs.length ? '.song' : '.round');
  let saved = 0;
  try { saved = Number(sessionStorage.getItem(key)) } catch {}
  let index = songs.length ? Math.max(0, songs.findIndex(row => row.song === saved)) :
    Number.isSafeInteger(saved) && saved > 0 ? saved : 0;
  const title = (at: number) => songs.length ? songs[at]?.title ?? 'Einde' : 'Ronde ' + (at + 1);
  function name(at: number, instrument: string) {
    if (songs.length) {
      if (!songs[at]) return '—';
      return songs[at].slots.find(s => s.instrument === instrument)?.name || 'Open';
    }
    const queue = players.get(instrument);
    return queue ? queue[at % queue.length] : 'Open';
  }
  panel.innerHTML = `<summary>Avondlijst</summary>
    <div class="nightrows" aria-live="polite" aria-atomic="true"></div>
    <div class="nightsteps"><button type="button" data-step="-1">Vorige</button><button type="button" class="pri" data-step="1">Volgende</button></div>
    <p class="small">${songs.length ? 'Volgens de voorgestelde bezetting.' : 'Op volgorde van aanmelden.'} Alleen jij bladert op dit scherm.</p>`;
  const back = panel.querySelector<HTMLButtonElement>('[data-step="-1"]')!;
  const next = panel.querySelector<HTMLButtonElement>('[data-step="1"]')!;
  function render() {
    back.disabled = index === 0;
    next.disabled = songs.length ? index >= songs.length - 1 : !players.size;
    panel.querySelector<HTMLElement>('.nightrows')!.innerHTML = `<div class="nightpair"><div>Nu<strong>${esc(title(index))}</strong></div><div>Straks<strong>${esc(title(index+1))}</strong></div></div>
      ${instruments.map(i => `<div class="nightpart"><b>${esc(i)}</b><div class="nightpair"><span>${esc(name(index, i))}</span><span>${esc(name(index+1, i))}</span></div></div>`).join('') || '<p>Nog geen instrumenten.</p>'}`;
  }
  for (const button of [back, next]) button.onclick = () => {
    index += Number(button.dataset.step);
    try { sessionStorage.setItem(key, String(songs[index]?.song ?? index)) } catch {}
    render();
  };
  render();
}
