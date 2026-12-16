// The server exposes one aligned set. "Rest" is a single residual, never
// individual guitar or keyboard tracks. Only file presets can be downloaded.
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
  for (const role of [...roles, instrument]) {
    const name = role.trim().toLowerCase();
    if (/^(zang|zanger(es)?|vocals?|lead vocals?|achtergrondzang)$/.test(name)) return 'no-vocals';
    if (/^(bas(gitaar)?|bass[56]?|bassist|contrabas)$/.test(name)) return 'no-bass';
    if (/^(drums?|drummer|percussie|slagwerk|percussion)$/.test(name)) return 'no-drums';
    if (/^(gitaar|guitar7?|toetsen|piano|keyboard|ukulele|bariuke)$/.test(name)) return 'no-rest';
  }
  return 'no-rest';
}
