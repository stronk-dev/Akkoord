import { api, esc } from './core.ts';
import { t, locale, uiAttribute } from './i18n.ts';
import { icon } from './icons.ts';
import { coverHtml } from './releases.ts';

export interface Upcoming {
  id: number; band: number; card?: number; band_name: string; title: string; page: string; cover_url?: string;
  release_at: number; premiere?: boolean; server_now: number; reminded: boolean;
}

const when = (x: Upcoming) => new Date(x.release_at).toLocaleString(locale(), {
  weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

function reminder(x: Upcoming) {
  const title = x.reminded ? t('soon.cancel') : t('watch.remind');
  const label = x.reminded ? t('soon.confirmed', { time: new Date(x.release_at).toLocaleTimeString(locale(), {hour:'2-digit',minute:'2-digit'}) }) : title;
  return `<button data-remind class="sm" type="button" aria-pressed="${x.reminded}" title="${esc(title)}" aria-label="${esc(title+' · '+x.title)}">${icon(x.reminded?'check':'bell')} ${esc(label)}</button>`;
}

function bindReminder(root: HTMLElement, x: Upcoming) {
  const button = root.querySelector<HTMLButtonElement>('[data-remind]')!;
  button.onclick = async () => {
    button.disabled = true;
    const r = await api<{reminded:boolean}>('PUT',`/api/releases/${x.id}/reminder`,{on:!x.reminded});
    if (!button.isConnected) return;
    if (!r.ok) {
      button.disabled = false;
      button.textContent = t('uiScene.opnieuwLaden');
      return;
    }
    x.reminded = r.j.reminded;
    button.outerHTML = reminder(x);
    bindReminder(root,x);
    root.querySelector<HTMLButtonElement>('[data-remind]')!.focus({preventScroll:true});
  };
}

export function upcomingList(root: HTMLElement, items: Upcoming[]) {
  root.hidden = !items.length;
  if (!items.length) { root.replaceChildren(); return }
  root.innerHTML = `<h2>${t('firstday.soon')}</h2><ul class="rellist">${items.map(x=>`
    <li data-upcoming="${x.id}">${coverHtml(x,48)}
      <span class="grow"><a class="relt" href="${esc(x.page)}">${esc(x.title)}</a>
      <br><small class="small">${esc(x.band_name)} · ${x.premiere ? t('watch.premiere')+' · ' : ''}${esc(when(x))}</small></span>
      ${reminder(x)}</li>`).join('')}</ul>`;
  for (const x of items) bindReminder(root.querySelector<HTMLElement>(`[data-upcoming="${x.id}"]`)!,x);
}

export async function listenUpcoming(root: HTMLElement) {
  const r = await api<{items:Upcoming[]}>('GET','/api/scene/luisteren?part=binnenkort',undefined,true);
  if (root.isConnected) upcomingList(root,r.ok ? r.j.items : []);
}

// A separate projection cannot accidentally mount a player. Refresh the
// ordinary release route when the scheduler reaches the announced time.
export async function showUpcoming(main: HTMLElement, band: number, card: number, id: number, back: string, refresh: () => void) {
  const r = await api<Upcoming>('GET',`/api/releases/${id}/upcoming`,undefined,true);
  if (!r.ok || r.j.band !== band || (r.j.card ?? 0) !== card) return false;
  const x = r.j;
  document.title = x.title+' · '+x.band_name+' · Akkoord';
  main.innerHTML = `<header><a class="sm btn tkback" href="${esc(back)}" aria-label="${uiAttribute('venue.back')}">${icon('back')}</a><h2>${t('firstday.soon')}</h2></header>
    <div class="tkpanel relpage" id="relSoon">${coverHtml(x,220)}
      <div class="relmeta"><h2>${esc(x.title)}</h2><a href="${esc(back)}">${esc(x.band_name)}</a>
        <strong>${x.premiere ? t('watch.premiere')+' · ' : ''}${esc(when(x))}</strong>
        <span data-countdown></span><div>${reminder(x)}</div>
        <p class="small">${esc(t('soon.until',{time:when(x)}))}</p>
      </div>
    </div>`;
  const panel = main.querySelector<HTMLElement>('#relSoon')!;
  bindReminder(panel,x);
  const el = panel.querySelector<HTMLElement>('[data-countdown]')!;
  const end = performance.now() + x.release_at - x.server_now;
  const tick = () => {
    if (!el.isConnected) return;
    const seconds = Math.ceil((end-performance.now())/1000);
    if (seconds <= 0) {
      el.textContent = t('soon.checking');
      window.setTimeout(()=>{if(el.isConnected)refresh()},2000);
      return;
    }
    const time = [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
    el.textContent = t('watch.starts',{time});
    window.setTimeout(tick,1000);
  };
  tick();
  return true;
}
