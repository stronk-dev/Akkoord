// A small waveform from the server's thumbnail bins (store.ThumbOf: a few
// dozen loudness values 0..99), for lists: the take strips in Opnames and
// the Sessies timeline. Pure string helper, no DOM; decorative (the row says
// what it is in words), drawn in currentColor so the page's calm palette
// decides its colour.

/** An inline SVG of mirrored bars, or '' without bins. */
export function thumbSvg(bins: readonly number[] | undefined, cls = 'thumbw'): string {
  if (!bins?.length) return '';
  const w = 3, h = 24, mid = h / 2;
  const bars = bins.map((v, i) => {
    const b = Math.max(1, Math.round(Math.min(99, Math.max(0, v)) / 99 * mid));
    return `<rect x="${i * w}" y="${mid - b}" width="2" height="${b * 2}" rx="1"/>`;
  }).join('');
  return `<svg class="${cls}" viewBox="0 0 ${bins.length * w - 1} ${h}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${bars}</svg>`;
}
