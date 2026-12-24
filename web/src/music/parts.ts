// The server exposes one aligned set. "Rest" is a single residual, never
// individual guitar or keyboard tracks. Only file presets can be downloaded.
import { sectionOf } from './instruments.ts';
export const PARTS = { vocals: 'Zang', drums: 'Drums', bass: 'Bas', rest: 'Rest' };
export type Part = keyof typeof PARTS;
export const PRESETS = {
  all: 'Alles', 'no-vocals': 'Zonder zang', vocals: 'Alleen zang', 'no-drums': 'Zonder drums',
  'no-bass': 'Zonder bas', 'no-rest': 'Zonder gitaar, toetsen en de rest', mix: 'Mixer',
};
export type PartPreset = keyof typeof PRESETS;
export type PartFile = Part | Exclude<PartPreset, 'mix' | 'all'>;
export const singleFile = (k: unknown): k is Exclude<PartPreset, 'mix' | 'all'> =>
  typeof k === 'string' && k !== 'all' && k !== 'mix' && Object.hasOwn(PRESETS, k);

/**
 * Zonder mij (W82): the preset that mutes the member's own stem. The first
 * known band role decides, else the instrument. Only vocals, drums and bass
 * have a stem of their own; guitar, keys, horns, strings and electronics share
 * Rest with each other, so for them there is none (null) and the app says so
 * instead of muting bandmates too.
 */
export function withoutMe(roles: string[], instrument: string): PartPreset | null {
  for (const role of [...roles, instrument]) {
    const s = sectionOf(role);
    if (!s) continue;
    if (s === 'vocals') return 'no-vocals';
    if (s === 'bass') return 'no-bass';
    if (s === 'drums' || s === 'percussion') return 'no-drums';
    return null;
  }
  return null;
}
/** What to say next to Zonder mij: 'shared' when the own part sits in Rest,
 *  'vocals' because lead and backing vocals are one stem, else nothing. */
export const meNote = (me: PartPreset | null): '' | 'shared' | 'vocals' =>
  me === null ? 'shared' : me === 'no-vocals' ? 'vocals' : '';
