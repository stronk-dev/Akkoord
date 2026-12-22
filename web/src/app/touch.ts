// Touch-aware wording (U88, U78 M4). A mouse or trackpad as the main pointer
// may read "klik" and "rechtsklik"; a finger reads "tik", "lang drukken" and
// "houd vast". Every hint that names a gesture picks its words here, so a
// phone never tells its user to right-click (the long press is the twin of
// every context menu, `onCtx` in core.ts).

import { t, uiTable } from './i18n.ts';

/** A mouse or trackpad is the main pointer (hover and a fine pointer). */
export const finePointer = (): boolean => typeof matchMedia === 'function' && matchMedia('(hover:hover) and (pointer:fine)').matches;

/** The mouse wording or the touch wording, by the main pointer. */
export const byPointer = (mouse: string, touch: string): string => finePointer() ? mouse : touch;

/** The verbs, as pairs (mouse, touch), capitalised and not. */
export const GESTURE = uiTable(() => ({
  click: [t('gesture.click'), t('gesture.tap')],
  clickLow: [t('gesture.clickLow'), t('gesture.tapLow')],
  context: [t('gesture.context'), t('gesture.hold')],
  contextLow: [t('gesture.contextLow'), t('gesture.holdLow')],
  dblclick: [t('gesture.dblclick'), t('gesture.dbltap')],
} as const));

/** One verb in the current pointer's words: `verb('click')` is "Klik" or "Tik". */
export const verb = (k: keyof typeof GESTURE): string => byPointer(GESTURE[k][0], GESTURE[k][1]);
