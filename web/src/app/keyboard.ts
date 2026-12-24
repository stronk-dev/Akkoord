// The on-screen keyboard: keep the active editor above it. The layout viewport does
// not shrink on every phone, so the app's height follows the visual viewport
// while a text field in a conversation or the phone song editor has focus.
import { PHONE } from './widths.ts';
let kbHooked = false;
export function hookKeyboard() {
  if (kbHooked || !window.visualViewport) return;
  kbHooked = true;
  const vv = window.visualViewport;
  const fit = () => {
    const f = document.activeElement as HTMLElement | null;
    const editor = f?.id === 'src' && matchMedia(PHONE).matches;
    const typing = editor || (!!f?.closest('.cv') && f.matches('textarea,input'));
    const kb = innerHeight - vv.height > 120 && vv.scale === 1 && typing;
    document.documentElement.style.setProperty('--app-h', kb ? `${vv.height}px` : '');
    document.body.classList.toggle('kb', kb);
    if (kb) { scrollTo(0, 0); if (!editor) f?.scrollIntoView({ block: 'nearest' }) }
  };
  vv.addEventListener('resize', fit);
  document.addEventListener('focusin', fit);
  document.addEventListener('focusout', () => setTimeout(fit, 50));
}
