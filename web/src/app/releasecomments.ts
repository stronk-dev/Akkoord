import { t as uiText, uiAttribute } from './i18n.ts';
import { t as pubText } from './i18n.ts';
import { api, arm, esc, toast } from './core.ts';
import { icon } from './icons.ts';
import { previewFrom } from './preview.ts';
import { clock } from './recplayer.ts';
import { openReport } from './report.ts';
import type { Release } from './releases.ts';

interface Line {
  id: number; at: number; parent?: number; body: string; name: string; mine?: boolean; hidden?: boolean;
}
interface Discussion { name: string; items: Line[] }
const stamp = (ms: number) => clock(ms / 1000);
const duration = (x: Release) => Math.floor((x.duration ?? 0) * 1000);

export function releaseWave(x: Release) {
  const shape = x.wave ? `<svg class="relwave" viewBox="0 0 480 60" width="100%" preserveAspectRatio="none" aria-hidden="true"><path stroke="currentColor" d="${esc(x.wave)}"/></svg>` : '';
  if (!x.comment_mode || !duration(x)) return shape;
  // A take can be published before its peaks are ready. Keep the same
  // keyboard and pointer timeline even without a waveform.
  return `<div class="relTimeline">
      <div class="relPins" hidden></div>
      <div class="relScrub">${shape}<i></i>
      <input type="range" min="0" max="${duration(x)}" step="1" value="0" aria-label="${pubText('publish.position')}"></div>
      <div class="row"><button class="sm" type="button" data-at-comment>${icon('chat')} ${uiText('uiOpnames.reageerOp')} <span>0:00</span></button>
      <button class="sm" type="button" data-at-now>${uiText('uiOpnames.waarIkNuLuister')}</button></div>
    </div>`;
}

export function discussionHtml(x: Release) {
  if (!x.comment_mode) return '';
  return `<section id="releaseComments">
    <h3>${uiText('uiOpnames.reactiesOpDeOpname')}</h3>
    <form hidden>
      <label class="dlgf"><span data-writing></span><textarea rows="2" maxlength="500" required placeholder="${uiAttribute('uiOpnames.watValtJeHierOp')}"></textarea></label>
      <p class="small" data-reach></p>
      <div class="row"><button type="submit" class="pri">${uiText('firstchannel.post')}</button><button type="button" data-unreply hidden>${uiText('uiOpnames.antwoordAnnuleren')}</button></div>
      <p role="alert"></p>
    </form>
    <div data-comments></div>
  </section>`;
}

export function bindDiscussion(root: HTMLElement, x: Release) {
  const box = root.querySelector<HTMLElement>('#releaseComments');
  if (!box) return;
  const path = '/api/releases/' + x.id + '/comments';
  const form = box.querySelector('form')!, text = form.querySelector('textarea')!, submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const list = box.querySelector<HTMLElement>('[data-comments]')!, error = form.querySelector('[role=alert]')!;
  const timeline = root.querySelector<HTMLElement>('.relTimeline');
  const range = timeline?.querySelector('input'), end = duration(x);
  let lines: Line[] = [], at = 0, parent: Line | undefined, requested = 0, picked = false;
  function select(ms: number, reply?: Line) {
    parent = reply; at = Math.max(0, Math.min(end, ms));
    if (range && timeline) {
      range.value = String(at);
      range.setAttribute('aria-valuetext',stamp(at));
      timeline.style.setProperty('--pos', (at * 100 / end) + '%');
      timeline.querySelector('[data-at-comment] span')!.textContent = stamp(at);
    }
    form.querySelector('[data-writing]')!.textContent = (reply ? `${uiText('uiOpnames.antwoordOp')} ` + reply.name : 'Reactie') + ' bij ' + stamp(at);
    form.querySelector<HTMLElement>('[data-unreply]')!.hidden = !reply;
  }
  function focus() {
    text.focus({ preventScroll: true });
    form.scrollIntoView({ block: 'center' });
  }
  function now() {
    const bar = root.querySelector<HTMLInputElement>('ak-preview[data-current] input[type=range]');
    if (bar) select(Math.round(Number(bar.value) * 1000));
    else toast(pubText('publish.pickTime'));
  }
  text.onfocus = () => {
    if (!parent && !picked && !text.value && root.querySelector('ak-preview[data-current]')) now();
    picked = true;
  };
  if (range && timeline) {
    range.oninput = () => { picked = true; select(Number(range.value)) };
    range.onchange = () => previewFrom(root, at / 1000);
    range.onkeydown = ev => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault(); picked = true;
      select(at + (ev.key === 'ArrowLeft' ? -1000 : 1000));
      previewFrom(root, at / 1000);
    };
    timeline.querySelector<HTMLButtonElement>('[data-at-comment]')!.onclick = () => { select(at); picked = true; focus() };
    timeline.querySelector<HTMLButtonElement>('[data-at-now]')!.onclick = () => { now(); picked = true; focus() };
  }
  form.querySelector<HTMLButtonElement>('[data-unreply]')!.onclick = () => select(at);

  // A dense cluster gets one touch target. Every distinct instant
  // retains its exact tick and a play button next to the written line.
  const pins = timeline?.querySelector<HTMLElement>('.relPins');
  let marks: number[] = [];
  function placePins() {
    if (!pins || !pins.clientWidth) return;
    let last = -44;
    pins.innerHTML = marks.map(t => {
      const px = Math.max(22,Math.min(pins.clientWidth - 22,t * pins.clientWidth / end));
      if (px - last < 44) return '';
      last = px;
      return `<button data-pin="${t}" style="left:${px}px" aria-label="${uiAttribute('uiOpnames.reactieBij')} ${stamp(t)}">${icon('chat')}</button>`;
    }).join('');
  }
  if (pins) new ResizeObserver(placePins).observe(pins);
  function render() {
    const byId = new Map(lines.map(l => [l.id,l]));
    list.innerHTML = lines.map(l => {
      const parent = l.parent && byId.get(l.parent);
      return `<article data-line="${l.id}" tabindex="-1">
        <div class="row"><button class="sm" data-jump="${l.at}" aria-label="${uiAttribute('uiOpnames.beluisterVanaf')} ${stamp(l.at)}">${icon('play')} ${stamp(l.at)}</button>
          <b>${esc(l.name)}</b>${parent ? `<span class="small">${uiText('uiOpnames.antwoordOp2')} ${esc(parent.name)}</span>` : ''}</div>
        ${l.hidden ? `<p class="small">${uiText('uiOpnames.verborgenDoorDeMaker')}</p>` : ''}
        <p>${esc(l.body)}</p>
        <div class="row">
          ${!l.parent && !l.hidden ? `<button class="sm" data-answer>${uiText('uiOpnames.antwoorden')}</button>` : ''}
          ${x.mine ? `<button class="sm" data-hide-comment>${l.hidden ? uiText('uiLiedjes.terugzetten') : 'Verbergen'}</button>` : ''}
          ${l.mine ? `<button class="sm" data-remove-comment>${uiText('firstday.delete')}</button>` : l.hidden ? '' : `<button class="sm" data-report-line>${uiText('uiOpnames.melden')}</button>`}
        </div></article>`;
    }).join('');
    if (!pins) return;
    marks = [...new Set(lines.filter(l => !l.hidden).map(l => l.at))];
    pins.hidden = !marks.length;
    placePins();
    const ticks = timeline!.querySelector('.relScrub')!;
    ticks.querySelectorAll('em').forEach(e => e.remove());
    for (const t of marks) {
      const tick = document.createElement('em'); tick.style.left = (t * 100 / end) + '%'; ticks.append(tick);
    }
    pins.onclick = e => {
      const b = (e.target as Element).closest<HTMLElement>('[data-pin]');
      if (!b) return;
      const t = Number(b.dataset.pin);
      picked = true; select(t); previewFrom(root, t / 1000);
      list.querySelector<HTMLElement>(`[data-line="${lines.find(l => l.at === t && !l.hidden)?.id}"]`)?.focus();
    };
  }
  async function load() {
    const token = ++requested;
    const r = await api<Discussion>('GET', path, undefined, true);
    if (!box!.isConnected || token !== requested) return;
    if (!r.ok) {
      form.hidden = true; lines = []; render();
      list.textContent = uiText('uiOpnames.reactiesZijnNuNietBeschikbaar');
      return;
    }
    form.hidden = false; lines = r.j.items;
    const reach = x.comment_mode === 'aanhang' || x.audience === 'aanhang' ? 'de band en de aanhang' : 'ingelogde luisteraars';
    form.querySelector('[data-reach]')!.textContent = `${uiText('firstsub.hat')} ` + r.j.name + `${uiText('uiOpnames.zichtbaarVoor')} ` + reach + '.';
    render();
  }
  form.onsubmit = async ev => {
    ev.preventDefault();
    if (submit.disabled || !text.value.trim()) return;
    submit.disabled = true; error.textContent = '';
    const r = await api<{lyrics?: boolean; id: number}>('POST', path, { at, body: text.value.trim(), parent: parent?.id }, true);
    submit.disabled = false;
    if (!r.ok) {
      error.textContent = r.j?.lyrics ? uiText('uiOpnames.geenSongtekstInReacties') : r.status === 403 ? uiText('uiOpnames.jeKuntDezeReactieNu') : uiText('uiOpnames.plaatsenLukteNietControleerOf');
      return;
    }
    text.value = ''; select(at); picked = false;
    await load();
    list.querySelector<HTMLElement>(`[data-line="${r.j.id}"]`)?.focus();
  };
  list.onclick = async ev => {
    const b = (ev.target as Element).closest<HTMLButtonElement>('button');
    if (!b) return;
    const l = lines.find(row => row.id === Number(b.closest<HTMLElement>('[data-line]')?.dataset.line));
    if (!l) return;
    if (b.hasAttribute('data-jump')) { picked = true; select(l.at); previewFrom(root, l.at / 1000) }
    if (b.hasAttribute('data-answer')) { select(l.at,l); focus() }
    if (b.hasAttribute('data-remove-comment')) arm(b, uiText('uiOpnames.zekerVerwijderen'), async () => {
      if ((await api('DELETE',path + '/' + l.id)).ok) await load();
    });
    if (b.hasAttribute('data-hide-comment') && (await api('PUT',path + '/' + l.id, { hide: !l.hidden })).ok) await load();
    if (b.hasAttribute('data-report-line')) {
      const earlier = lines.slice(0,lines.indexOf(l)).filter(x => !x.hidden).slice(-3).map(x => ({ id:x.id, who:x.name, text:x.body }));
      void openReport('release_comment',l.id,{label:l.name, earlier});
    }
  };
  select(0);
  void load().then(() => {
    if (location.hash === '#releaseComments' && box.isConnected) box.scrollIntoView({block:'start'});
  });
}
