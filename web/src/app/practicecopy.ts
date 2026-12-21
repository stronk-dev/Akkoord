import nl from '../../i18n/nl.json' with { type: 'json' };
// The framework-free fingering calculator also serves the Dutch standalone
// sheet. Keep its stable level names for CSS and translate the hints here.
import type { Level } from '../music/changes.ts';
import { t, tn } from './i18n.ts';

export const levelKey: Record<Level,string> = {
  makkelijk: 'learn.easy', gemiddeld: 'learn.medium', lastig: 'learn.hard',
};

const fingers: Record<string,string> = {
  wijsvinger:'learn.index', middelvinger:'learn.middle', ringvinger:'learn.ring',
  pink:'learn.little', duim:'learn.thumb',
};

const hints: Record<string,string> = {
  [nl['learn.unknown']]:'learn.unknown',
  [nl['learn.barOn']]:'learn.barOn', [nl['learn.barOff']]:'learn.barOff',
  [nl['learn.barShift']]:'learn.barShift', [nl['learn.stretch']]:'learn.stretch',
  [nl['learn.bass']]:'learn.bass',
};

export function changeHint(s:string):string {
  if (Object.hasOwn(hints,s)) return t(hints[s]);
  const move = /^(\d+) vingers? verplaatsen$/.exec(s);
  if (move) return tn('learn.move', Number(move[1]));
  const shift = /^(\d+) fretten verschuiven$/.exec(s);
  if (shift) return t('learn.shift',{n:shift[1]});
  const hand = /^(\w+) (blijft staan|schuift over de snaar)$/.exec(s);
  if (hand && Object.hasOwn(fingers,hand[1])) {
    return t(hand[2] === 'blijft staan' ? 'learn.stay' : 'learn.slide',{finger:t(fingers[hand[1]])});
  }
  return s;
}
