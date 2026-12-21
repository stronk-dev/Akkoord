import { t as uiText } from './i18n.ts';
// Musical notation for the existing song rows and facts. Only the
// evening pattern and metadata are needed here, never the song body.
import { keySignature } from '../music/keysig.ts';
import { accent, finalBar, head, keySig, lines, multiRest, restQ, staffSvg, stem } from './staff.ts';
import type { RhythmBeat } from './playlog.ts';

/** Use real time on the horizontal axis even where a long rest is one symbol. */
export function rhythmSvg(beats: readonly RhythmBeat[], title: string) {
  if (!beats.length) return '';
  const count = beats.reduce((n, b) => n + (b.kind === 'rest' ? b.count : 1), 0);
  const hits = beats.filter(b => b.kind !== 'rest').length;
  const gigs = beats.filter(b => b.kind === 'gig').length;
  const step = 14, y = 22, w = step * count + 4;
  let x = 2, ink = lines(1, w - 1, y, 0, 1);
  for (const b of beats) {
    if (b.kind === 'rest') {
      ink += b.count > 1 ? multiRest(x + 5, x + step * b.count - 5, y, b.count) : restQ(x + 7, y + 3, undefined, .72);
      x += step * b.count;
    } else {
      ink += head(x + 6, y, { rx: 3.8, ry: 2.8, w: 1 }) + stem(x + 9.5, y, 12);
      if (b.kind === 'gig') ink += accent(x + 6, 5);
      x += step;
    }
  }
  const words = count === 1 ? (hits ? uiText('uiLiedjes.gespeeldOpDeLaatsteAvond') : uiText('uiLiedjes.nietGespeeldOpDeLaatste'))
    : `Gespeeld op ${hits} ${uiText('uiLiedjes.vanDeLaatste')} ${count} avonden`;
  const label = (title ? title + ': ' : '') + words + (gigs ? `, waarvan ${gigs} ${uiText('uiLiedjes.keerOpEenOptreden')}` : '');
  return staffSvg(w, 30, label, ink, 'sl-rhythm');
}

export function signatureSvg(key: string) {
  const sig = keySignature(key);
  if (!sig) return '';
  const accidentals = keySig(8, 10, 5.2, key);
  const w = Math.max(36, 20 + accidentals.w);
  return staffSvg(w, 40, `${uiText('chart.key')} ${sig.key}, ${sig.words}`,
    lines(1, w - 2, 10, 5.2) + accidentals.svg + finalBar(w - 2, 10, 30.8), 'score-key');
}

/** The button already has a spoken tempo and pressed state. */
export const beatNote = '<svg aria-hidden="true" class="score-note" width="13" height="22" viewBox="0 0 13 22">' +
  head(5.5, 17, { rx: 4.3, ry: 3.2, fill: 'currentColor', w: 1 }) + stem(9.4, 17, 15, 'currentColor') + '</svg>';
