// One small line-icon set (24x24, stroke = currentColor), used instead of
// emoji or symbol glyphs so everything looks the same on every device.

const P: Record<string, string> = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/>',
  repeat: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
  check: '<path d="M4.5 12.5l5 5L20 7"/>',
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  pencil: '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/><path d="M14.5 6.5l3 3"/>',
  warn: '<path d="M12 3.5L2.5 20h19z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  dots: '<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  up: '<path d="M5 15l7-7 7 7"/>',
  down: '<path d="M5 9l7 7 7-7"/>',
  listen: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  editor: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h6M7 13h10M7 17h5"/>',
  page: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
  chords: '<rect x="4" y="5" width="6" height="9" rx="1"/><rect x="14" y="5" width="6" height="9" rx="1"/><path d="M4 8h6M14 8h6M7 18v1M17 18v1"/>',
  marker: '<path d="M15 4l5 5-8.5 8.5H7v-4.5z"/><path d="M4 20h7"/><path d="M12.5 6.5l5 5"/>',
  eraser: '<path d="M8 20l-4-4L14.5 5.5a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L10 20z"/><path d="M8 20h12"/><path d="M9 11l5 5"/>',
  pointer: '<path d="M5 3l14 7-6 2-2 6z"/><path d="M13 12l6 6"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  layout: '<rect x="3.5" y="4" width="7" height="16" rx="1.5"/><rect x="13.5" y="4" width="7" height="16" rx="1.5"/>',
  scroll: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M12 8v8M9.5 13.5L12 16l2.5-2.5"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19h14"/>',
  upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M5 19h14"/>',
  maybe: '<circle cx="12" cy="12" r="8.5"/><path d="M9.8 9.6a2.3 2.3 0 0 1 4.4.9c0 1.5-2.2 1.9-2.2 3.3M12 16.6v.01"/>',
  open: '<circle cx="12" cy="12" r="8.5" stroke-dasharray="3 3"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  metro: '<path d="M9.5 3h5l4 18h-13z"/><path d="M12 15l5-9"/><path d="M8 17h8"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><circle cx="10.5" cy="16" r="2"/><path d="M12.5 16v-6l3 1"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  list: '<path d="M11 6h9M11 12h9M11 18h9"/><path d="M3.5 6l1.5 1.5L8 4.5"/><path d="M3.5 12l1.5 1.5L8 10.5"/><path d="M4 17.5h3"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  auto: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 12h8M13 9l3 3-3 3"/>',
  wave: '<path d="M3 12h1M6.5 8v8M10 4v16M13.5 7v10M17 10v4M20.5 11.5v1"/>',
  prev: '<path d="M6 5v14"/><path d="M18 5L9 12l9 7z"/>',
  next: '<path d="M18 5v14"/><path d="M6 5l9 7-9 7z"/>',
  scissors: '<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8 8.5L20 17M8 15.5L20 7"/>',
  merge: '<path d="M4 6h5l3 6-3 6H4"/><path d="M20 6h-5l-3 6 3 6h5"/>',
  hop: '<path d="M3 17c3-8 9-8 12 0"/><path d="M12 14l3 3 3-3"/><path d="M19 6v12"/>',
  start: '<path d="M7 4v16"/><path d="M11 12h9M16 8l4 4-4 4"/>',
  end: '<path d="M17 4v16"/><path d="M4 12h9M9 8l4 4-4 4"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
  rec: '<circle cx="12" cy="12" r="6" fill="currentColor"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/>',
  // Chords over a lyric with a guide: the Uitlijnen mode.
  align: '<rect x="4" y="4" width="5" height="5" rx="1"/><rect x="14" y="4" width="5" height="5" rx="1"/><path d="M6.5 9v5M16.5 9v5"/><path d="M3 18h18"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  back5: '<path d="M4 12a8 8 0 1 0 2.3-5.6"/><path d="M4 3.5V7h3.5"/><path d="M10.5 9.5h3.5M10.5 9.5v2.5h1.5a1.5 1.5 0 0 1 0 3h-1.5"/>',
  fwd5: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3.5V7h-3.5"/><path d="M10.5 9.5h3.5M10.5 9.5v2.5h1.5a1.5 1.5 0 0 1 0 3h-1.5"/>',
};
export type IconName = keyof typeof P;
export const icon = (n: string, label = '') =>
  `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>${P[n] ?? ''}</svg>`;

/** Fill elements that ask for an icon in the HTML: <span data-ic="dots"></span>. */
export function fillIcons(root: ParentNode = document) {
  for (const el of root.querySelectorAll<HTMLElement>('[data-ic]')) { el.innerHTML = icon(el.dataset.ic!); el.removeAttribute('data-ic') }
}
