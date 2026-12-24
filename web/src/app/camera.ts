import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// "Foto maken" wherever a picture is set (member picture, band logo). On a
// phone or tablet a file input with capture opens the camera app. On a laptop
// or desktop a small dialog shows the webcam (getUserMedia), takes one frame
// and hands it on as if it were a picked file, so it goes through the same
// square crop and upload. Nothing leaves the browser here: the frame stays on
// this device until the caller uploads it. The stream stops when the dialog
// closes, however it closes.

import { formDialog, esc } from './core.ts';
import { icon } from './icons.ts';

/** A touch device (phone, iPad): the camera app through a capture input, not a webcam window. */
export const touchCamera = () => matchMedia('(pointer:coarse)').matches;

/** The hidden capture input that goes next to a picture's own file input. */
export const captureInput = (id: string, facing: 'user' | 'environment') =>
  `<input type="file" id="${id}" accept="image/*" capture="${facing}" hidden>`;

/** The *Foto maken* button. */
export const takeButton = (attr: string) => `<button type="button" class="sm" ${attr}>${icon('camera')} ${uiText('uiOpnames.fotoMaken')}</button>`;

/**
 * Take a picture: on touch, click the capture input (its change handler does the
 * rest); elsewhere the webcam dialog, which calls done with the frame as a file.
 * pick: open the ordinary file picker (offered when there is no camera).
 */
export function takePhoto(o: { input: HTMLInputElement; facing: 'user' | 'environment'; title: string; done: (f: File) => unknown; pick: () => void }) {
  if (touchCamera()) { o.input.click(); return }
  webcam(o);
}

const NO_CAM: Record<string, string> = uiTable(() => ({
  NotAllowedError: uiText('uiOpnames.geenToegangTotDeCamera'),
  SecurityError: uiText('uiOpnames.geenToegangTotDeCamera'),
  NotFoundError: uiText('uiOpnames.geenCameraGevondenKiesEen'),
  OverconstrainedError: uiText('uiOpnames.geenCameraGevondenKiesEen'),
  NotReadableError: uiText('uiOpnames.deCameraIsBezetEen'),
}));

function webcam(o: { facing: 'user' | 'environment'; title: string; done: (f: File) => unknown; pick: () => void }) {
  if (!document.getElementById('camCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'camCss', textContent: CAMERA_CSS }));
  const back = document.activeElement as HTMLElement | null;
  const { dialog: d, show: showForm } = formDialog('ask');
  d.className = 'dlg camdlg'; d.id = 'camDlg';
  d.setAttribute('aria-labelledby', 'camDlgT');
  const mirror = o.facing === 'user';
  d.innerHTML = `<form method="dialog"><h2 id="camDlgT">${icon('camera')}<span>${esc(o.title)}</span></h2>
    <div class="camv${mirror ? ' mirror' : ''}"><video autoplay playsinline muted aria-label="${uiAttribute('uiOpnames.camerabeeld')}"></video><canvas hidden aria-label="${uiAttribute('cameraDlg.photo')}"></canvas>
      <p class="camwait small">${uiText('uiOpnames.cameraAanzetten')}</p></div>
    <p class="small camerr" role="alert" hidden></p>
    <p class="small camnote">${uiText('uiOpnames.watBinnenHetVierkantValt')}</p>
    <div class="dlga"><button type="button" data-c="cancel">${uiText('firstsub.cancel')}</button><button type="button" data-c="pick" hidden>${icon('upload')} ${uiText('uiOpnames.fotoKiezen')}</button>
      <button type="button" data-c="again" hidden>${icon('undo')} ${uiText('uiOpnames.opnieuw')}</button><button type="button" class="pri" data-c="snap" disabled>${icon('camera')} ${uiText('uiOpnames.fotoMaken')}</button>
      <button type="button" class="pri" data-c="use" hidden>${icon('check')} ${uiText('uiLiedjes.gebruiken')}</button></div></form>`;
  document.body.append(d);
  const q = <T extends HTMLElement>(s: string) => d.querySelector<T>(s)!;
  const video = q<HTMLVideoElement>('video'), canvas = q<HTMLCanvasElement>('canvas'), err = q<HTMLElement>('.camerr');
  const btn = (c: string) => q<HTMLButtonElement>(`[data-c="${c}"]`);
  let stream: MediaStream | null = null, done = false, shot: Blob | null = null;
  const stop = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null };
  const end = () => { if (done) return; done = true; stop(); if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }) };
  const fail = (msg: string) => {
    stop();
    err.textContent = msg; err.hidden = false;
    q('.camv').hidden = true; q('.camnote').hidden = true;
    btn('snap').hidden = true; btn('again').hidden = true; btn('use').hidden = true;
    btn('pick').hidden = false; btn('pick').classList.add('pri'); btn('pick').focus();
  };
  const live = (on: boolean) => {
    video.hidden = !on; canvas.hidden = on;
    btn('snap').hidden = !on; btn('again').hidden = on; btn('use').hidden = on;
    (on ? btn('snap') : btn('use')).focus();
  };
  d.onclose = end;
  d.addEventListener('cancel', end);
  d.addEventListener('pointerdown', e => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) end() } });
  d.addEventListener('click', e => {
    const c = (e.target as HTMLElement).closest<HTMLElement>('[data-c]')?.dataset.c;
    if (c === 'cancel') end();
    if (c === 'pick') { end(); o.pick() }
    if (c === 'again') { shot = null; live(true) }
    if (c === 'snap') snap();
    if (c === 'use' && shot) { const f = new File([shot], 'camera.jpg', { type: 'image/jpeg', lastModified: Date.now() }); end(); void o.done(f) }
  });
  // The square the crop keeps (the centre), at the camera's own resolution, mirrored as shown.
  const snap = () => {
    const w = video.videoWidth, h = video.videoHeight, s = Math.min(w, h);
    if (!s) return;
    canvas.width = canvas.height = s;
    const g = canvas.getContext('2d')!;
    if (mirror) { g.translate(s, 0); g.scale(-1, 1) }
    g.drawImage(video, (w - s) / 2, (h - s) / 2, s, s, 0, 0, s, s);
    canvas.toBlob(b => { if (!b || done) return; shot = b; live(false) }, 'image/jpeg', 0.92);
  };
  showForm();
  btn('cancel').focus();
  if (!navigator.mediaDevices?.getUserMedia) { fail(uiText('uiOpnames.dezeBrowserKanDeCamera')); return }
  navigator.mediaDevices.getUserMedia({ video: { facingMode: o.facing, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false }).then(s => {
    if (done) { s.getTracks().forEach(t => t.stop()); return }
    stream = s; video.srcObject = s;
    video.onloadedmetadata = () => { q('.camwait').hidden = true; btn('snap').disabled = false; btn('snap').focus() };
    void video.play().catch(() => {});
  }, (e: DOMException) => { if (!done) fail(NO_CAM[e?.name] ?? uiText('uiOpnames.deCameraStartenLukteNiet')) });
}

const CAMERA_CSS = `
.camdlg{width:min(480px,calc(var(--safe-w) - 24px))}
.camv{position:relative;aspect-ratio:1;border-radius:12px;overflow:hidden;background:#111;display:grid;place-items:center}
.camv video,.camv canvas{width:100%;height:100%;object-fit:cover;display:block}
.camv.mirror video{transform:scaleX(-1)}
.camv .camwait{position:absolute;color:#ddd;margin:0}
.camerr{color:var(--ink);background:color-mix(in srgb,#e2462c 10%,var(--bg));border:1px solid color-mix(in srgb,#e2462c 35%,var(--line));border-radius:10px;padding:10px 12px}
@media(max-width:700px){.camdlg{width:var(--safe-w)}}
`;
