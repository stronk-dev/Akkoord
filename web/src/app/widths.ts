// One breakpoint set (S97 §5, the band leader's decision V3 of 23 Dec 2026).
// Three widths switch the navigation model or the number of panes, and only
// these three:
//   phone  ≤ 700   the bottom bar and Meer, section lists for Ik, Band,
//                  Instellingen and Beheer, object pages without the top bar
//   wide   ≥ 1100  two panes: list beside page, editor beside sheet
//   xl     ≥ 1280  the inspector docks beside the page instead of covering it
// Between 701 and 1099 a page is always one pane with the desk navigation.
// Content that fits itself inside a component (a strip that wraps, a font
// that steps down) uses a container query on that component instead, never
// a viewport width. widths.test.ts guards both rules.

export const PHONE_MAX = 700;
export const WIDE_MIN = 1100;
export const XL_MIN = 1280;

export const PHONE = `(max-width:${PHONE_MAX}px)`;
export const DESK = `(min-width:${PHONE_MAX + 1}px)`;
export const WIDE = `(min-width:${WIDE_MIN}px)`;
export const NARROW = `(max-width:${WIDE_MIN - 1}px)`;
export const XL = `(min-width:${XL_MIN}px)`;
export const COVERING = `(max-width:${XL_MIN - 1}px)`;

const query = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches;
/** The phone's navigation model (the bottom bar, section lists). */
export const isPhone = () => query(PHONE);
/** Two panes side by side. */
export const isWide = () => query(WIDE);
/** The inspector docks beside the page. */
export const isXl = () => query(XL);
