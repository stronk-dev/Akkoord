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

/** Use a band role first, then the member's instrument. */
export function withoutMe(roles: string[], instrument: string): PartPreset {
  // The section of the one list (instruments.ts); other families are in Rest.
  for (const role of [...roles, instrument]) {
    const s = sectionOf(role);
    if (s === 'vocals') return 'no-vocals';
    if (s === 'bass') return 'no-bass';
    if (s === 'drums' || s === 'percussion') return 'no-drums';
    if (s === 'guitar' || s === 'keys') return 'no-rest';
  }
  return 'no-rest';
}
