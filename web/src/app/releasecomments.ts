import { t, uiAttribute } from './i18n.ts';
import { api, esc } from './core.ts';
import { sceneOwner } from './drafts.ts';
import { bindComposer, sent } from './composer.ts';
import { deleteLater, deleting } from './undo.ts';
import { icon } from './icons.ts';
import { previewFrom } from './preview.ts';
import { clock } from './recplayer.ts';
import { openReport } from './report.ts';
import type { Release } from './releases.ts';

interface Line {
  id: number; at?: number; parent?: number; body: string; name: string; mine?: boolean; hidden?: boolean;
  post?: number; page?: string; root?: boolean; answer?: boolean;
}
interface Discussion { name: string; items: Line[] }
const stamp = (ms: number) => clock(ms / 1000);
const duration = (x: Release) => Math.floor((x.duration ?? 0) * 1000);

export function releaseWave(x: Release) {
  const shape = x.wave ? `<svg class="relwave" viewBox="0 0 480 60" width="100%" preserveAspectRatio="none" aria-hidden="true"><path stroke="currentColor" d="${esc(x.wave)}"/></svg>` : '';
  if (!duration(x)) return shape;
  return `<div class="relTimeline">
      <div class="relPins" hidden></div>
      <div class="relScrub">${shape}<i></i>
      <input type="range" min="0" max="${duration(x)}" step="1" value="0" aria-label="${uiAttribute('publish.position')}"></div>
      <div class="row"><span class="small" data-elapsed>0:00</span>
      ${x.comment_mode?`<button class="sm" type="button" data-at-comment>${icon('chat')} ${t('uiOpnames.reageerOp')} <span>0:00</span></button>`:''}
      <span class="small">${stamp(duration(x))}</span></div></div>`;
}

export function discussionHtml(x: Release) {
  return `<section id="releaseComments">
    <h3>${t('discussion.title')}</h3>
    ${!x.comment_mode ? `<p class="small">${t('discussion.off')}</p>` : `<div data-comments></div>
    <form hidden>
      <label class="dlgf"><span data-writing></span><textarea rows="2" maxlength="500" required placeholder="${uiAttribute('discussion.write')}"></textarea></label>
      <p class="small" data-reach></p>
      <div class="row"><button type="submit" class="pri">${t('firstchannel.post')}</button><button type="button" data-unreply hidden>${t('uiOpnames.antwoordAnnuleren')}</button></div>
      <p role="alert"></p>
    </form>`}
  </section>`;
}

export function bindDiscussion(root: HTMLElement, x: Release) {
  const box = root.querySelector<HTMLElement>('#releaseComments')!;
  const path = '/api/releases/' + x.id + '/comments';
  const timeline = root.querySelector<HTMLElement>('.relTimeline');
  const range = timeline?.querySelector('input'), end = duration(x);
  const mark = timeline?.querySelector<HTMLButtonElement>('[data-at-comment]');
  const elapsed = timeline?.querySelector<HTMLElement>('[data-elapsed]');
  let lines: Line[] = [], at:number|undefined, parent:Line|undefined, requested = 0;
  function show(ms: number) {
    if (!range || !timeline) return;
    range.value = String(ms);
    range.setAttribute('aria-valuetext',stamp(ms));
    timeline.style.setProperty('--pos', (ms * 100 / end) + '%');
    if (elapsed) elapsed.textContent=stamp(ms);
    if(mark) mark.querySelector('span')!.textContent=stamp(ms);
  }
  if (range && timeline) {
    const seek = () => previewFrom(root, Number(range.value)/1000);
    range.oninput = () => show(Number(range.value));
    range.onchange = seek;
    range.onkeydown = ev => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      show(Math.min(end,Math.max(0,Number(range.value) + (ev.key === 'ArrowLeft' ? -1000 : 1000))));
      seek();
    };
    root.querySelector('ak-preview')?.addEventListener('position',e=>{
      if(!range.matches(':active'))show(Math.round((e as CustomEvent<number>).detail*1000));
    });
    const video=root.querySelector('video');
    video?.addEventListener('timeupdate',()=>{if(!video.paused&&!range.matches(':active'))show(Math.round(video.currentTime*1000))});
  }
  const form = box.querySelector('form');
  if (!form) return;
  const text = form.querySelector('textarea')!, submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const list = box.querySelector<HTMLElement>('[data-comments]')!, error = form.querySelector('[role=alert]')!;
  const cancel=form.querySelector<HTMLButtonElement>('[data-unreply]')!;
  const writing=form.querySelector('[data-writing]')!;
  // A half reaction stays on this device under the signed-in account (W54); signed out there is none.
  const draft = { kind: 'release' as const, id: x.id, who: sceneOwner() };
  bindComposer(text, { draft }); // no mentions: the listeners are not people the band tells
  const linePath = (l: Line) => path + '/' + l.id;
  function select(ms?: number, reply?: Line) {
    parent=reply; at=ms;
    writing.textContent=(reply ? t('uiOpnames.antwoordOp')+' '+reply.name : t('discussion.write'))+(ms===undefined?'':' · '+stamp(ms));
    cancel.hidden=!reply&&ms===undefined;
  }
  function focus() {
    text.focus({ preventScroll: true });
    form!.scrollIntoView({ block: 'center' });
  }
  if (mark && range) mark.onclick=()=>{select(Number(range.value));focus()};
  cancel.onclick=()=>select();

  // A dense cluster gets one touch target. Every distinct instant
  // retains its exact tick and a play button next to the written line.
  const pins = timeline?.querySelector<HTMLElement>('.relPins');
  let marks: number[] = [];
  function placePins() {
    if (!pins || !pins.clientWidth) return;
    let last = -44;
    pins.innerHTML = marks.map(ms => {
      const px = Math.max(22,Math.min(pins.clientWidth - 22,ms * pins.clientWidth / end));
      if (px - last < 44) return '';
      last = px;
      const name=lines.find(l=>l.at===ms&&!l.hidden)?.name||'';
      return `<button data-pin="${ms}" style="left:${px}px" aria-label="${uiAttribute('uiOpnames.reactieBij')} ${stamp(ms)} · ${esc(name)}">${esc([...name][0]||'♪')}</button>`;
    }).join('');
  }
  if (pins) new ResizeObserver(placePins).observe(pins);
  function render() {
    const byId = new Map(lines.map(l => [l.id,l]));
    list.innerHTML = lines.filter(l => !deleting(linePath(l))).map(l => {
      const parent = l.parent && byId.get(l.parent);
      const time = l.at===undefined ? '' : `<button class="sm" data-jump="${l.at}" aria-label="${uiAttribute('uiOpnames.beluisterVanaf')} ${stamp(l.at)}">${icon('play')} ${stamp(l.at)}</button>`;
      return `<article ${l.post?'data-post-line':'data-line'}="${l.id}" tabindex="-1">
        <div class="row">${time}
          <b>${l.root && l.page ? `<a href="${esc(l.page)}">${esc(l.name)}</a>` : esc(l.name)}</b>${parent ? `<span class="small">${t('uiOpnames.antwoordOp2')} ${esc(parent.name)}</span>` : ''}</div>
        ${l.hidden ? `<p class="small">${t('uiOpnames.verborgenDoorDeMaker')}</p>` : ''}
        <p>${esc(l.body)}</p>
        <div class="row">
          ${l.post ? l.answer ? `<button class="sm" data-answer-post>${t('uiOpnames.antwoorden')}</button>`:'' : `
          ${!l.parent && !l.hidden ? `<button class="sm" data-answer>${t('uiOpnames.antwoorden')}</button>` : ''}
          ${x.mine ? `<button class="sm" data-hide-comment>${l.hidden ? t('uiLiedjes.terugzetten') : t('discussion.hide')}</button>` : ''}
          ${l.mine ? `<button class="sm" data-remove-comment>${t('firstday.delete')}</button>` : l.hidden ? '' : `<button class="sm" data-report-line>${t('uiOpnames.melden')}</button>`}`}
        </div></article>`;
    }).join('');
    if (!pins) return;
    marks = [...new Set(lines.flatMap(l => !l.hidden&&l.at!==undefined&&!deleting(linePath(l))?[l.at]:[]))].sort((a,b)=>a-b);
    pins.hidden = !marks.length;
    placePins();
    const ticks = timeline!.querySelector('.relScrub')!;
    ticks.querySelectorAll('em').forEach(e => e.remove());
    for (const ms of marks) {
      const tick = document.createElement('em'); tick.style.left = (ms * 100 / end) + '%'; ticks.append(tick);
    }
    pins.onclick = e => {
      const b = (e.target as Element).closest<HTMLElement>('[data-pin]');
      if (!b) return;
      const ms = Number(b.dataset.pin);
      show(ms); previewFrom(root, ms / 1000);
      list.querySelector<HTMLElement>(`[data-line="${lines.find(l => l.at === ms && !l.hidden)?.id}"]`)?.focus();
    };
  }
  async function load() {
    const token = ++requested;
    const r = await api<Discussion>('GET', path+'?all=1', undefined, true);
    if (!box.isConnected || token !== requested) return;
    if (!r.ok) {
      form!.hidden = true; lines = []; render();
      list.textContent = t('uiOpnames.reactiesZijnNuNietBeschikbaar');
      return;
    }
    form!.hidden = false; lines = r.j.items;
    const reach = x.comment_mode === 'aanhang' || x.audience === 'aanhang' ? t('discussion.fans') : t('discussion.listeners');
    form!.querySelector('[data-reach]')!.textContent = t('discussion.reach',{name:r.j.name,reach});
    render();
  }
  form.onsubmit = async ev => {
    ev.preventDefault();
    if (submit.disabled || !text.value.trim()) return;
    submit.disabled = true; error.textContent = '';
    const body = text.value.trim();
    const post=parent?.post;
    const r = await api<{lyrics?: boolean; id: number}>('POST',post?'/api/convs/'+post+'/messages':path,post?{text:body}:{at,plain:at===undefined&&!parent,body,parent:parent?.id},true);
    submit.disabled = false;
    if (!r.ok) {
      error.textContent = r.j?.lyrics ? t('uiOpnames.geenSongtekstInReacties') : r.status === 403 ? t('uiOpnames.jeKuntDezeReactieNu') : t('uiOpnames.plaatsenLukteNietControleerOf');
      return;
    }
    sent(text, draft); select();
    await load();
    list.querySelector<HTMLElement>(`[${post?'data-post-line':'data-line'}="${r.j.id}"]`)?.focus();
  };
  list.onclick = async ev => {
    const b = (ev.target as Element).closest<HTMLButtonElement>('button');
    if (!b) return;
    const row=b.closest<HTMLElement>('article');
    const l = lines.find(line => line.id === Number(row?.dataset.line??row?.dataset.postLine));
    if (!l) return;
    if (b.hasAttribute('data-jump')&&l.at!==undefined) { show(l.at); previewFrom(root, l.at / 1000) }
    if (b.matches('[data-answer],[data-answer-post]')) { select(l.at,l); focus() }
    // At once, with a moment to take it back (W37).
    if (b.hasAttribute('data-remove-comment')) deleteLater({ path: linePath(l), label: t('undo.responseDeleted'), hide: render, restore: render, done: ok => { if (ok) void load() } });
    if (b.hasAttribute('data-hide-comment') && (await api('PUT',path + '/' + l.id, { hide: !l.hidden })).ok) await load();
    if (b.hasAttribute('data-report-line')) {
      const earlier = lines.slice(0,lines.indexOf(l)).filter(x => !x.hidden&&!x.post).slice(-3).map(x => ({ id:x.id, who:x.name, text:x.body }));
      void openReport('release_comment',l.id,{label:l.name, earlier});
    }
  };
  select();
  void load().then(() => {
    if (location.hash === '#releaseComments' && box.isConnected) box.scrollIntoView({block:'start'});
  });
}
