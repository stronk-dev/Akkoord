import { localizeLabel, t as uiText } from './i18n.ts';
// Listening waveforms share hit testing, but each owns its time scale.
// Positions and the playhead are in CSS pixels from the left of the bar.
type Gesture = 'tap' | 'scrub' | 'loop';
interface Press {
  head: number | null; // null for the seek-only mini bar
  preview(x: number, gesture: Gesture): void;
  finish(x: number, gesture: Gesture, e: PointerEvent): void;
  cancel(): void;
  // Relative to the original view, keep the time under 'from' at 'to'.
  pan?(from: number, to: number, scale: number): void;
}

export let waveHint: string;
localizeLabel(() => { waveHint = uiText('uiOpnames.tikOmTeSpringenSleep') });

export function waveGestures(host: HTMLElement, begin: (e: PointerEvent, box: DOMRect) => Press | undefined) {
  const points = new Map<number, number>();
  let press: Press | undefined, left = 0, width = 0, start = 0;
  let mode: Gesture = 'tap', scrub = false, pinch: { mid: number; span: number } | null = null;
  const x = (e: PointerEvent) => Math.min(width, Math.max(0, e.clientX - left));
  const gesture = (e: PointerEvent) => {
    if (Math.abs(x(e) - start) > 6) mode = scrub ? 'scrub' : 'loop';
    return mode;
  };
  host.onpointerdown = e => {
    if (e.button !== 0 || points.size >= 2) return;
    if (!points.size) {
      const box = host.getBoundingClientRect();
      if (!box.width || !(press = begin(e, box))) return;
      left = box.left; width = box.width; start = x(e);
      mode = 'tap';
      scrub = press.head === null || Math.abs(start - press.head) <= (e.pointerType === 'touch' ? 16 : 7);
      pinch = press.pan && e.shiftKey ? { mid: start, span: 0 } : null;
      if (!pinch && e.pointerType === 'mouse') press.preview(start, mode);
    } else {
      if (!press || pinch || e.pointerType !== 'touch') return;
      press.cancel();
      const [a] = points.values(), b = x(e);
      pinch = { mid: (a + b) / 2, span: Math.max(1, Math.abs(a - b)) };
    }
    e.preventDefault();
    points.set(e.pointerId, x(e));
    if (e.isTrusted) host.setPointerCapture(e.pointerId);
  };
  host.onpointermove = e => {
    if (!press || !points.has(e.pointerId)) return;
    points.set(e.pointerId, x(e));
    if (pinch) {
      const [a, b] = points.values();
      if (!pinch.span) press.pan?.(start, a, 1);
      else if (points.size === 2) press.pan?.(pinch.mid, (a + b) / 2, Math.abs(a - b) / pinch.span);
    } else if (gesture(e) !== 'tap' || e.pointerType === 'mouse') press.preview(x(e), mode);
  };
  host.onpointerup = host.onpointercancel = host.onlostpointercapture = e => {
    if (!points.delete(e.pointerId) || !press || points.size) return;
    const p = press;
    press = undefined;
    if (pinch || e.type !== 'pointerup') p.cancel();
    else p.finish(x(e), gesture(e), e);
  };
}
