// A range belongs to its maker, even when the source has been shared.
// Always use the current video's scoped endpoint, including on a card.
import { api, esc, overlay, owner, tier, toast } from './core.ts';
import { t } from './i18n.ts';
import { claimPlayback } from './playback.ts';
import type { MItem } from './media.ts';
import { publicArchive } from './archivepublic.ts';
import { archiveAudioActions } from './archiveaudio.ts';

export function bindArchive(root: HTMLElement, it: MItem, preview: string, refresh: () => void) {
  const who = owner();
  const add = (kind: string, label: string, run: () => void) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sm';
    button.dataset.archiveAction = kind;
    button.dataset.videoAction = 'archive-' + kind;
    button.textContent = label;
    button.onclick = e => {
      e.stopPropagation();
      if (who !== owner()) return;
      root.closest('article, dialog')?.querySelector('video')?.pause();
      run();
    };
    root.append(button);
  };
  if (it.can_public) add('public', t(it.card_video ? 'livepub.replay' : 'livepub.page'), () => publicArchive(it, refresh));
  if (it.can_clip && it.duration && preview) add('clip', t('live.clip'), () => void editClip(it, preview));
  if (it.mine && it.kind === 'video' && it.state === 'ready' && !it.warn && it.duration && (it.card_video || tier() === 'lid')) {
    add('release', t('firstchannel.publish'), async () => {
      const { releaseVideo } = await import('./releases.ts');
      if (who === owner() && root.isConnected) await releaseVideo(it);
    });
  }
  if (it.source_stream && it.mine && it.state === 'ready' && !it.warn) {
    archiveAudioActions({ ...it, ...it.night }, refresh).forEach(({key, label, run}) => add(key, label, run));
  }
}

function timestamp(ms: number) {
  const whole = Math.floor(ms / 1000);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0') + ',' + Math.floor(ms % 1000 / 100);
}

async function editClip(it: MItem, preview: string) {
  const who = owner(), end = Math.floor(it.duration! * 1000);
  const url = (it.card_video ? '/api/me/videos/' : '/api/media/') + it.id + '/clips';
  const d = document.createElement('dialog');
  d.id = 'archiveClip'; d.className = 'dlg'; d.setAttribute('aria-labelledby', 'archiveTitle');
  d.innerHTML = `<form method="dialog">
    <h2 id="archiveTitle">${esc(t('live.clip'))}</h2>
    <video src="${esc(preview)}" aria-label="${esc(it.name)}" controls preload="metadata" playsinline style="width:100%;max-height:34svh;background:#111;border-radius:10px"></video>
    <p class="row" style="flex-wrap:wrap" data-marks hidden></p>
    ${['from','to'].map((name,i)=>`<label class="dlgf"><span>${esc(t(i?'live.to':'live.from'))} · <output></output></span>
      <input type="range" min="0" max="${end}" step="1" name="${name}" style="width:100%;height:44px"></label>`).join('')}
    <p class="small">${esc(t('archiveClip.mine'))}</p>
    <p class="small" role="status" hidden></p>
    <div class="dlga"><button type="button" data-cancel>${esc(t('common.cancel'))}</button>
      <button type="button" data-preview>${esc(t('archiveClip.preview'))}</button><button type="button" id="archiveSave" class="pri">${esc(t('live.save'))}</button></div>
  </form>`;
  const video = d.querySelector('video')!;
  const from = d.querySelector<HTMLInputElement>('[name=from]')!;
  const to = d.querySelector<HTMLInputElement>('[name=to]')!;
  const save = d.querySelector<HTMLButtonElement>('#archiveSave')!;
  let release: (() => void) | undefined;
  const status = d.querySelector<HTMLElement>('[role=status]')!;
  const previewButton = d.querySelector<HTMLButtonElement>('[data-preview]')!;
  let saving = false;
  const draw = () => {
    for (const x of [from, to]) {
      const t = timestamp(x.valueAsNumber);
      x.closest('label')!.querySelector('output')!.value = t;
      x.setAttribute('aria-valuetext', t);
    }
    const invalid = from.valueAsNumber >= to.valueAsNumber;
    previewButton.disabled = save.disabled = invalid || saving;
    status.hidden = !invalid;
    status.textContent = invalid ? t('archiveClip.range') : '';
  };
  const select = (start: number) => {
    from.valueAsNumber = start;
    to.valueAsNumber = Math.min(end, start + 120000);
    draw();
    video.currentTime = start / 1000;
  };
  from.oninput = () => { draw(); video.currentTime = from.valueAsNumber / 1000 };
  to.oninput = () => { draw(); video.currentTime = to.valueAsNumber / 1000 };
  video.ontimeupdate = () => { if (!video.paused && video.currentTime * 1000 >= to.valueAsNumber) video.pause() };
  video.onplay = () => { release = claimPlayback('video', () => video.pause()) };
  video.onpause = () => { release?.(); release = undefined };
  previewButton.onclick = () => {
    if (save.disabled) return;
    video.currentTime = from.valueAsNumber / 1000;
    void video.play().catch(() => toast(t('archiveClip.playFailed')));
  };
  d.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick = () => { if (!saving) d.close() };
  d.addEventListener('close', () => { video.pause(); release?.(); d.remove() }, { once: true });
  save.onclick = async () => {
    if (who !== owner()) { d.close(); return }
    saving = true;
    to.disabled = from.disabled = true;
    draw();
    const r = await api('POST', url, {from:from.valueAsNumber, to:to.valueAsNumber});
    if (!d.open || who !== owner()) return;
    if (!r.ok) {
      saving = false;
      to.disabled = from.disabled = false;
      draw();
      status.hidden = false;
      status.textContent = r.status === 400 ? t('archiveClip.duplicate') : t('live.notSaved');
      return;
    }
    d.close();
    toast(it.card_video ? t('archiveClip.own') : it.night.day ? t('archiveClip.tray') : t('archiveClip.video'));
  };
  overlay({ root: d, kind: 'ask', dirty: () => false, busy: () => saving });
  select(0);
  const r = await api<{marks:number[]}>('GET', url, undefined, true);
  if (!d.open || who !== owner() || !r.ok || !r.j.marks.length) return;
  const row = d.querySelector<HTMLElement>('[data-marks]')!;
  row.hidden = false;
  row.textContent = t('archiveClip.marks');
  for (const at of r.j.marks) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'sm'; button.textContent = timestamp(at);
    button.onclick = () => { if (!saving) select(at) };
    row.append(button);
  }
}
