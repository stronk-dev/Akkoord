// Both the floating player and the recording workspace use this transport.
// Inline actions acquire the viewed recording before moving the playhead.
import { icon } from './icons.ts';

export function transport(unit: string, playing: boolean, mode: 'along' | 'recording' | 'inline') {
  const along = mode === 'along', inline = mode === 'inline';
  const action = inline ? 'data-a' : 'data-n';
  return `<div class="np-ctl" role="group" aria-label="Afspelen">
      <button ${action}="prev" aria-label="${unit ? `Vorige ${unit}` : 'Naar het begin'}" data-tip="${unit ? `Vorige ${unit}` : 'Naar het begin'} ([)">${icon('prev')}</button>
      <button ${action}="b15" aria-label="15 seconden terug" data-tip="15 seconden terug (Shift+←)">${icon('rew')}<small>15</small></button>
      <button ${action}="b5" ${along ? 'data-a="back"' : ''} aria-label="5 seconden terug" data-tip="5 seconden terug (←)">${icon('rew')}<small>5</small></button>
      <button class="pri np-play" ${action}="play" ${along ? 'id="dkPlay" data-a="play"' : inline ? 'id="rPlay"' : ''} aria-label="Afspelen of pauzeren" data-tip="Afspelen / pauzeren (spatie)">${icon(playing ? 'pause' : 'play')}</button>
      <button ${action}="f5" ${along ? 'data-a="fwd"' : ''} aria-label="5 seconden vooruit" data-tip="5 seconden vooruit (→)">${icon('ffw')}<small>5</small></button>
      <button ${action}="f15" aria-label="15 seconden vooruit" data-tip="15 seconden vooruit (Shift+→)">${icon('ffw')}<small>15</small></button>
      <button ${action}="next" aria-label="${unit ? `Volgende ${unit}` : 'Volgende'}" data-tip="${unit ? `Volgende ${unit}` : 'Volgende'} (])"${unit ? '' : ' disabled'}>${icon('next')}</button>
    </div>`;
}
