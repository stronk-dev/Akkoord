import { t as uiText } from './i18n.ts';
// Source identifiers are shared by Bronnen, Meespelen, stage and the
// performance clock. A mix is a different sound on the same timeline.
import { mediaOf } from '../song/media.ts';
import type { Alignment } from '../song/performance.ts';
import { specific, type PracticeTake } from '../music/practicetake.ts';
import { trackSources, type Track } from './trackplay.ts';

export function linkSources(value = '') {
  return value.split('\n').map(s => s.trim()).flatMap(url => {
    const m = mediaOf(url);
    if (!m) return [];
    const label = m.kind === 'spotify' ? 'Spotify' : /music\.youtube/.test(url) ? 'YouTube Music' : 'YouTube';
    return [{ m, label, clock: m.kind + ':' + m.id }];
  });
}

export function songSources(tracks: Track[], takes: PracticeTake[], value = '') {
  return {
    links: linkSources(value),
    tracks: trackSources(tracks).map(t => ({ ...t, clock: 't' + t.tracks[0].id })),
    takes: takes.map(t => ({ ...t, clock: specific(t) })),
  };
}

export function timingLabel(m?: Alignment, inherited = false) {
  if (m?.stale) return uiText('uiLiedjes.gewijzigdNalopen');
  if (m?.blocks?.length) return m.author ? `${uiText('uiLiedjes.uitgelijndDoor')} ` + m.author : uiText('uiLiedjes.uitgelijnd');
  return inherited ? uiText('uiLiedjes.overgenomenUitDeTekstNalopen') : m?.proposal?.blocks.length ? uiText('uiLiedjes.sectiesGeschatVoorstelNalopen') : uiText('uiLiedjes.sectiesGeschat');
}

export function capabilities(kind: string, embed: boolean) {
  if (kind === 'youtube' || kind === 'spotify') {
    if (!embed) return uiText('uiLiedjes.handmatigeKlokAudioVolgtHet');
    return (kind === 'youtube' ? 'Snelheid indien beschikbaar · ' : '') + 'herhalen · vaste toonhoogte';
  }
  return 'Snelheid · herhalen · toonhoogte';
}
