// Opt-in from Begin hier or Ik. Only route to screens in this band.
// The spotlight never clicks the underlying control, opens a player,
// submits a form, or moves an unsaved draft to another song.
import { app, esc, full, here, load, on, owner, store } from './core.ts';
import { t } from './i18n.ts';
import { isoLocal } from './quorum.ts';

type Route = (active?: () => boolean) => Promise<void>;
type Anchor = 'add' | 'songs' | 'along' | 'sets' | 'calendar';
interface Step { path: string; anchor: Anchor; title: string; text: string }
const eligible = () => !!app.me && full();
const seenKey = () => 'akkoord.tour.' + owner();

export function tourOffer() {
  if (!eligible() || load(seenKey(), false)) return '';
  return `<button type="button" class="sm" data-tour-start>${esc(t('tour.start'))}</button>`;
}

function target(anchor: Anchor) {
  const el = document.querySelector<HTMLElement>(`.view.active [data-tour="${anchor}"]`);
  return el && !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility === 'visible' ? el : null;
}

function steps(): Step[] {
  // Read only what this member can actually see in Liedjes. The empty
  // library has no Meespelen button. Never insert an example to show it.
  const key = document.querySelector<HTMLElement>('#sList [data-k^="b"]')?.dataset.k;
  const song = key && /^b[1-9][0-9]*$/.test(key) ? key.slice(1) : '';
  const list: Step[] = [target('songs')
    ? {path:'/liedjes', anchor:'songs', title:t('rail.liedjes'), text:t('tour.find')}
    : {path:'/liedjes', anchor:'add', title:t('rail.liedjes'), text:t('tour.add')}];
  if (song) list.push({path:'/liedjes/'+song, anchor:'along', title:t('tour.along'), text:t('tour.listen')});
  list.push({path:'/setlijsten', anchor:'sets', title:t('rail.setlijsten'), text:t('tour.order')},
    {path:'/planner/'+isoLocal(new Date()).slice(0,7), anchor:'calendar', title:t('rail.planner'), text:t('tour.date')});
  return list;
}

export function initTour(route: Route) {
  const replay = document.getElementById('ikTour') as HTMLButtonElement;
  let cancel: (() => void) | undefined;
  on('me', () => {
    replay.hidden = !eligible();
    cancel?.();
  });
  document.addEventListener('click', event => {
    const opener = (event.target as Element).closest<HTMLElement>('[data-tour-start]');
    if (!eligible() || !opener || cancel) return;
    const member = owner(), start = here()+location.search+location.hash;
    const active = () => dialog.open && member === owner() && eligible();
    const dialog = document.createElement('dialog');
    dialog.id = 'appTour';
    dialog.setAttribute('aria-labelledby', 'tourTitle');
    dialog.setAttribute('aria-describedby', 'tourText');
    dialog.innerHTML = `<div class="tourTarget" aria-hidden="true" hidden></div>
      <section><div class="tourRow"><strong id="tourCount">${esc(t('tour.start'))}</strong>
        <button type="button" class="sm" data-skip>${esc(t('tour.skip'))}</button></div>
        <div aria-live="polite" aria-atomic="true"><h2 id="tourTitle"></h2><p id="tourText"></p></div>
        <div class="tourRow"><button type="button" data-prev>${esc(t('tour.back'))}</button>
          <button type="button" class="pri" data-next>${esc(t('tour.next'))}</button></div>
      </section>`;
    const card = dialog.querySelector('section')!;
    const ring = dialog.querySelector<HTMLElement>('.tourTarget')!;
    const back = dialog.querySelector<HTMLButtonElement>('[data-prev]')!;
    const next = dialog.querySelector<HTMLButtonElement>('[data-next]')!;
    const skip = dialog.querySelector<HTMLButtonElement>('[data-skip]')!;
    let plan: Step[] = [], index = -1, busy = false;
    // With no recording, the phone layout puts Meespelen inside Liedacties.
    // Reveal the toolbar only for this step, without activating the player.
    let expanded: HTMLElement | null = null;
    function restoreToolbar() {
      expanded?.setAttribute('aria-expanded', 'false');
      expanded = null;
    }
    function place() {
      if (!active() || busy || !plan[index]) return;
      const el = target(plan[index].anchor);
      if (!el) { ring.hidden = true; return }
      el.scrollIntoView({block:'center', inline:'nearest', behavior:'instant'});
      const r = el.getBoundingClientRect();
      const w = dialog.clientWidth, h = dialog.clientHeight;
      const x = Math.max(12, Math.min(w-card.offsetWidth-12, r.left+(r.width-card.offsetWidth)/2));
      const above = r.top - card.offsetHeight - 18;
      const y = r.bottom + 18 + card.offsetHeight <= h-12 || above < 12 ? r.bottom + 18 : above;
      Object.assign(ring.style, {left:r.left-4+'px', top:r.top-4+'px', width:r.width+8+'px', height:r.height+8+'px'});
      ring.hidden = false;
      card.style.left = x+'px';
      card.style.top = Math.max(12, Math.min(h-card.offsetHeight-12, y))+'px';
    }
    const resize = new ResizeObserver(place);
    const leave = (restore = false) => {
      if (!dialog.open) return;
      const same = active();
      restoreToolbar();
      resize.disconnect();
      window.removeEventListener('popstate', stop);
      dialog.close(); dialog.remove(); cancel = undefined;
      if (!restore || !same) return;
      store(seenKey(), true);
      history.replaceState(history.state, '', start);
      void route().then(() => {
        if (member === owner() && opener === replay && replay.isConnected) replay.focus({ preventScroll:true });
      });
    };
    const stop = () => leave();
    async function move(direction: 1|-1) {
      if (busy || !active()) return;
      busy = true;
      back.disabled = next.disabled = true;
      ring.hidden = true;
      try {
        do {
          restoreToolbar();
          index += direction;
          if (index < 0 || plan.length && index >= plan.length) { leave(true); return }
          const path = plan[index]?.path ?? '/liedjes';
          history.replaceState(history.state, '', path);
          await route(active);
          await new Promise(requestAnimationFrame);
          if (!active()) return;
          if (!plan.length) plan = steps();
          if (plan[index].anchor === 'along' && !target('along')) {
            expanded = document.querySelector<HTMLElement>('.view.active #sActions[aria-expanded="false"]');
            expanded?.setAttribute('aria-expanded', 'true');
          }
        } while (!target(plan[index].anchor));
        const step = plan[index];
        dialog.dataset.step = step.anchor;
        card.querySelector('#tourCount')!.textContent = t('tour.step', {n:index+1, total:plan.length});
        card.querySelector('#tourTitle')!.textContent = step.title;
        card.querySelector('#tourText')!.textContent = step.text;
        back.disabled = !index;
        next.disabled = false;
        next.textContent = t(index === plan.length-1 ? 'tour.finish' : 'tour.next');
        busy = false;
        place();
        next.focus({preventScroll:true});
      } catch {
        leave(true);
      }
    }
    back.onclick = () => void move(-1);
    next.onclick = () => void move(1);
    skip.onclick = () => leave(true);
    dialog.oncancel = e => { e.preventDefault(); leave(true) };
    dialog.onkeydown = e => e.stopPropagation();
    document.body.append(dialog);
    dialog.showModal();
    cancel = () => { if (!active()) stop() };
    window.addEventListener('popstate', stop);
    resize.observe(dialog); resize.observe(card);
    void move(1);
  });
}
