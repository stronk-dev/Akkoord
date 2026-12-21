import { t as uiText, uiAttribute } from './i18n.ts';
// A social track is a capability of the view that offered it. Keep the
// original URL and lifetime. Never turn it into a band recording by ID.
import { esc, on, owner } from './core.ts';
import { icon } from './icons.ts';
import { volHtml } from './listen.ts';
import * as P from './recplayer.ts';

let active: Preview | null = null;
const clock = P.clock;

export function previewHtml(url: string, title: string, context: string, seconds = 0, inline = false) {
  return `<ak-preview data-url="${esc(url)}" data-title="${esc(title)}" data-context="${esc(context)}"
    data-duration="${Number(seconds) || 0}" data-lv-scope${inline ? ' data-inline' : ''}></ak-preview>`;
}

// Native controls in a dialog would run a second <audio>. This control is
// just a view on the same transport, including when a modal makes the mini
// player inert. Closing it only releases its own source.
class Preview extends HTMLElement {
  private member = '';
  private toggle!: HTMLButtonElement;
  private bar!: HTMLInputElement;
  private time!: HTMLElement;
  private playing = false;
  connectedCallback() {
    this.member = owner();
    const name = this.dataset.title || uiText('firstcard.recording');
    this.innerHTML = `<button type="button" class="sm" data-listen aria-label="${uiAttribute('songs.playShort')} ${esc(name)}">${icon('play')}${uiText('songs.playShort')}</button>
      <span class="pv-track" hidden><input type="range" min="0" max="0" step="0.1" aria-label="${uiAttribute('uiShell.positieIn')} ${esc(name)}"><span class="pv-time small"></span></span>`;
    this.toggle = this.querySelector('button')!;
    this.time = this.querySelector('.pv-time')!;
    this.bar = this.querySelector('input')!;
    this.toggle.onclick = () => this.listen();
    this.bar.oninput = () => { if (active === this) P.seek(+this.bar.value) };
    this.playing = false;
  }
  disconnectedCallback() { this.stop() }
  stop() { if (active === this) P.closePreview() }
  listen(start?: number) {
    if (!this.isConnected || this.member !== owner() || !this.member) return;
    if (active === this) {
      if (start == null) P.toggle();
      else { P.seek(start); P.play() }
      return;
    }
    const url = this.dataset.url;
    if (!url) return;
    active?.stop();
    active = this;
    P.playPreview({ name: this.dataset.title!, url, context: this.dataset.context!,
      duration: +this.dataset.duration! || undefined, start,
      onClose: () => { if (active === this) { active = null; this.draw() } } });
    this.draw();
  }
  draw() {
    const current = active === this, playing = current && P.isPlaying();
    if (playing !== this.playing) {
      this.playing = playing;
      const label = playing ? uiText('uiLiedjes.pauze') : uiText('songs.playShort');
      this.toggle.innerHTML = icon(playing ? 'pause' : 'play') + label;
      this.toggle.setAttribute('aria-label', label + ' ' + this.dataset.title);
    }
    this.toggleAttribute('data-current', current);
    const track = this.bar.parentElement!;
    track.hidden = !current || !this.hasAttribute('data-inline');
    if (track.hidden) return;
    const pos = Math.max(0, P.pos() || 0), end = P.duration() || +this.dataset.duration! || 0;
    this.bar.disabled = !Number.isFinite(end) || end <= 0;
    this.bar.max = String(this.bar.disabled ? 0 : end);
    this.bar.value = String(pos);
    if(this.closest('#relPage')) this.dispatchEvent(new CustomEvent('position',{detail:pos}));
    const text = clock(pos) + (this.bar.disabled ? '' : ' / ' + clock(end));
    if (this.time.textContent !== text) {
      this.bar.setAttribute('aria-valuetext', text);
      this.time.textContent = text;
    }
  }
}

export function previewFrom(root: HTMLElement, seconds: number) {
  root.querySelector<Preview>('ak-preview')?.listen(Math.max(0, seconds));
}
export function stopPreview(root: HTMLElement) { root.querySelector<Preview>('ak-preview')?.stop() }
export function localPreview(url: string, name: string, seconds: number) {
  return previewHtml(url, name, uiText('songs.import'), seconds, true) + volHtml({kind:'pop'});
}

export function initPreviews() {
  customElements.define('ak-preview', Preview);
  P.onPlayer(() => active?.draw());
  on('me', () => active?.stop());
  window.addEventListener('pagehide', () => active?.stop());
}
