import { t as uiText, uiAttribute } from './i18n.ts';
// Both the floating player and the recording workspace use this transport.
// Inline actions acquire the viewed recording before moving the playhead.
import { icon } from './icons.ts';

export function transport(unit: string, playing: boolean, mode: 'along' | 'recording' | 'inline') {
  const along = mode === 'along', inline = mode === 'inline';
  const action = inline ? 'data-a' : 'data-n';
  return `<div class="np-ctl" role="group" aria-label="${uiAttribute('context.play')}">
      <button ${action}="prev" aria-label="${unit ? `${uiText('firstmovie.prev')} ${unit}` : uiText('uiLiedjes.naarHetBegin')}" data-tip="${unit ? `${uiText('firstmovie.prev')} ${unit}` : uiText('uiLiedjes.naarHetBegin')} ([)">${icon('prev')}</button>
      <button ${action}="b15" aria-label="${uiAttribute('uiOpnames.n15SecondenTerug')}" data-tip="${uiAttribute('uiOpnames.n15SecondenTerugShift')}">${icon('rew')}<small>15</small></button>
      <button ${action}="b5" ${along ? 'data-a="back"' : ''} aria-label="${uiAttribute('uiOpnames.n5SecondenTerug2')}" data-tip="${uiAttribute('uiOpnames.n5SecondenTerug')}">${icon('rew')}<small>5</small></button>
      <button class="pri np-play" ${action}="play" ${along ? 'id="dkPlay" data-a="play"' : inline ? 'id="rPlay"' : ''} aria-label="${uiAttribute('uiOpnames.afspelenOfPauzeren')}" data-tip="${uiAttribute('uiOpnames.afspelenPauzerenSpatie')}">${icon(playing ? 'pause' : 'play')}</button>
      <button ${action}="f5" ${along ? 'data-a="fwd"' : ''} aria-label="5 seconden vooruit" data-tip="5 seconden vooruit (→)">${icon('ffw')}<small>5</small></button>
      <button ${action}="f15" aria-label="15 seconden vooruit" data-tip="${uiAttribute('uiOpnames.n15SecondenVooruitShift')}">${icon('ffw')}<small>15</small></button>
      <button ${action}="next" aria-label="${unit ? `${uiText('firstmovie.next')} ${unit}` : uiText('firstmovie.next')}" data-tip="${unit ? `${uiText('firstmovie.next')} ${unit}` : uiText('firstmovie.next')} (])"${unit ? '' : ' disabled'}>${icon('next')}</button>
    </div>`;
}
