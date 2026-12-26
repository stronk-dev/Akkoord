import { localizeLabel, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { t as musicText } from './i18n.ts';
// Loose recordings and song tracks (Sporen): docs/TRACKS.md, UX §4d. A
// recording is a session (a night's recorder file, or a take published from
// one) or a loose recording: a home take of ours, or a track of a song (the
// original, an instrumental, a karaoke track, a stem of a stem group). The
// recordings pipeline is the same; this module holds what the upload form,
// the Opnames page and library, and the song's Opnames panel (Sporen) say
// about kinds. The server enforces the rights (server/tracks.go mayShareTrack).

import { esc } from './core.ts';
import { icon } from './icons.ts';

export type Kind = 'session' | 'home' | 'original' | 'backing' | 'karaoke' | 'stem';
/** A recording as far as its kind goes (Rec, LibRow and the tracks endpoint carry these). */
export interface Kinded { kind?: string; origin?:string; master?:boolean; release_master?:boolean; own_work?: boolean; stem_group?: string; stem_label?: string }

export const KIND_NL: Record<Kind, string> = uiTable(() => ({
  session: uiText('uiOpnames.heleOpnameVanEenAvond'), home: uiText('uiOpnames.soortThuisopname'), original: uiText('uiOpnames.origineel'),
  backing: uiText('uiOpnames.soortInstrumentaal'), karaoke: uiText('uiOpnames.soortKaraoke'), stem: uiText('uiOpnames.soortLossePartij'),
}));
/** Short labels for chips and filters. */
export const KIND_SHORT: Record<Kind, string> = uiTable(() => ({ session: uiText('uiOpnames.heleOpname'), home: uiText('uiOpnames.soortThuis'), original: uiText('uiOpnames.origineel'), backing: uiText('uiOpnames.soortInstrumentaal'), karaoke: uiText('uiOpnames.soortKaraoke'), stem: uiText('uiOpnames.stem2') }));
export const KIND_TIP: Record<Kind, string> = uiTable(() => ({
  session: uiText('uiOpnames.eenOpnameVanEenAvond'),
  home: uiText('uiOpnames.eenTakeVanOnsThuis'),
  original: uiText('uiOpnames.hetOrigineelWaarHetLiedje'),
  backing: uiText('uiOpnames.eenInstrumentaleVersieZonderZang'),
  karaoke: uiText('uiOpnames.eenKaraokeVersieOmMee'),
  stem: uiText('uiOpnames.eenPartijBasDrumsZang'),
}));
const KIND_IC: Record<Kind, string> = { session: 'calendar', home: 'mic', original: 'note', backing: 'listen', karaoke: 'chat', stem: 'layers' };
export const LOOSE_KINDS: Kind[] = ['home', 'original', 'backing', 'karaoke', 'stem'];
export const TRACK_KINDS: Kind[] = ['original', 'backing', 'karaoke'];

export const isLoose = (r: Kinded) => !!r.kind && r.kind !== 'session';
export const otherArtists = (k?: string) => k === 'original' || k === 'backing' || k === 'karaoke';
/** Whether the eigen-werk tick applies to a kind (other artists' tracks are never own work). */
export const ownWorkKind = (k?: string) => k === 'home' || k === 'stem';
/** May it leave the band (a shared space, …)? The server's mayShareTrack, for what the app offers. */
export const mayLeave = (r: Kinded) => !r.release_master && (!isLoose(r) || (!otherArtists(r.kind) && !!r.own_work));

/**
 * Where a recording comes from (K27, migration 0131): a night (repetitie, optreden, jam, soundcheck), a studio day,
 * an idea, a home take, a lesson (personal: never the band's) or the original (referentie). The kind above stays what
 * the pipeline needs; the origin is what a musician means by "what is it?".
 */
export type Origin = '' | 'repetitie' | 'optreden' | 'jam' | 'soundcheck' | 'studio' | 'idee' | 'thuis' | 'les' | 'referentie';
export const AVOND: Origin[] = ['repetitie', 'optreden', 'jam', 'soundcheck'];
import { ORIGIN_NL } from './growth.ts';
export { ORIGIN_NL };
/** The first question of Toevoegen: what is it? (an evening first asks which kind of evening). */
export const ORIGIN_KINDS: { o: Origin | 'avond'; label: string; ic: string; tip: string }[] = uiTable(() => ([
  { o: 'avond', label: uiText('uiOpnames.eenAvond'), ic: 'calendar', tip: uiText('uiOpnames.repetitieOptredenJamOfSoundcheck') },
  { o: 'studio', label: uiText('uiOpnames.studio'), ic: 'layers', tip: uiText('uiOpnames.eenStudiodagMixenOfLosse') },
  { o: 'idee', label: uiText('uiOpnames.idee'), ic: 'bulb', tip: uiText('uiOpnames.eenRiffOfSpraakmemoMag') },
  { o: 'thuis', label: uiText('copy.home'), ic: 'mic', tip: uiText('uiOpnames.thuisIngespeeldAlleenOfTegen') },
  { o: 'les', label: uiText('copy.lesson'), ic: 'user', tip: uiText('uiOpnames.vanJeDocentOfEen') },
  { o: 'referentie', label: uiText('uiOpnames.origineel'), ic: 'note', tip: uiText('uiOpnames.hetOrigineelOfEenReferentie') },
]));
export const AVOND_TIP: Record<string, string> = uiTable(() => ({
  repetitie: uiText('uiOpnames.eenRepetitie'), optreden: uiText('uiOpnames.eenOptreden'), jam: uiText('uiOpnames.eenJamZonderPlan'), soundcheck: uiText('uiOpnames.eenSoundcheck'),
}));
/** The kind the pipeline needs for an origin (several files of a studio day are one stem group). */
export function kindOfOrigin(o: Origin | 'avond', files = 1): Kind {
  if (o === 'avond' || AVOND.includes(o as Origin)) return 'session';
  if (o === 'referentie') return 'original';
  if (o === 'studio' && files > 1) return 'stem';
  return 'home';
}
/** A recording's origin, also for one stored before origins existed (the server backfills; this is the same rule). */
export function originOf(r: Kinded & { origin?: string; event_kind?: string; song?: number }): Origin {
  if (r.origin) return r.origin as Origin;
  switch (r.kind) {
    case 'home': return r.song ? 'thuis' : 'idee';
    case 'stem': return 'studio';
    case 'original': return 'referentie';
    case 'backing': case 'karaoke': return '';
    default: return r.event_kind === 'optreden' ? 'optreden' : 'repetitie';
  }
}
/** "Wat is het?": one button per origin; avond: the kind of evening (pressed: chosen). */
export function originPicker(sel: Origin | 'avond' | '', avond: Origin | '', only?: (Origin | 'avond')[]): string {
  const isAvond = sel === 'avond' || AVOND.includes(sel as Origin);
  const main = ORIGIN_KINDS.filter(k => !only || only.includes(k.o)).map(k => {
    const on = k.o === 'avond' ? isAvond : sel === k.o;
    const kk = k.o === 'thuis' ? ' data-kind="home"' : k.o === 'referentie' ? ' data-kind="original"' : '';
    return `<button type="button" class="sm" role="radio" data-origin="${k.o}"${kk} aria-checked="${on}" aria-pressed="${on}" data-tip="${esc(k.tip)}">${icon(k.ic)} ${esc(k.label)}</button>`;
  }).join('');
  const sub = isAvond && (!only || only.includes('avond')) ? `<div class="rkinds rk-avond" role="radiogroup" aria-label="${uiAttribute('uiOpnames.watVoorAvond')}">${AVOND.map(a => `<button type="button" class="sm" role="radio" data-origin="${a}" aria-checked="${avond === a}" aria-pressed="${avond === a}" data-tip="${esc(AVOND_TIP[a])}">${esc(ORIGIN_NL[a])}</button>`).join('')}</div>` : '';
  return `<div class="rkinds" role="radiogroup" aria-label="${uiAttribute('uiOpnames.watIsHet')}">${main}</div>${sub}`;
}

export let RIGHTS_NOTE: string;
localizeLabel(() => { RIGHTS_NOTE = uiText('uiOpnames.eenNummerVanEenAndere') });
export let OWN_TIP: string;
localizeLabel(() => { OWN_TIP = uiText('uiOpnames.eigenWerkDeBandMaakte2') });

/** A new stem group key (8–16 a-z0-9, the server's rule). */
export function newStemGroup(): string {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789', b = crypto.getRandomValues(new Uint8Array(10));
  return [...b].map(x => abc[x % abc.length]).join('');
}

/** A studio mix and a voice memo both use the home upload pipeline. */
export function recordingKind(r:Kinded,short=false):string {
  const k=(r.kind||'session') as Kind;
  if(k==='home'&&r.origin&&r.origin!=='thuis')return ORIGIN_NL[originOf(r)];
  return (short?KIND_SHORT:KIND_NL)[k];
}

/** The kind as a small chip ("Origineel", "Stem · Bas"), with its icon. */
export function kindChip(r: Kinded): string {
  const k = (r.kind || 'session') as Kind;
  if (k === 'session') return '';
  const label = recordingKind(r,true) + (k === 'stem' && r.stem_label ? ` · ${r.stem_label}` : '');
  const tip=k==='home'&&r.origin?label:KIND_TIP[k];
  const mark=r.master?`<span class="rchip">${icon('flag')} ${uiText('songWork.master')}</span>`:'';
  return `<span class="rchip rkind k-${k}" data-tip="${esc(tip)}">${icon(KIND_IC[k])} ${esc(label)}</span>${mark}`;
}

/** The "what is it?" question: one button per kind (pressed: chosen). */
export function kindPicker(sel: Kind | '', kinds: Kind[] = ['session', ...LOOSE_KINDS]): string {
  return `<div class="rkinds" role="radiogroup" aria-label="${uiAttribute('uiOpnames.watIsHet')}">${kinds.map(k => `<button type="button" class="sm" role="radio" data-kind="${k}" aria-checked="${sel === k}" aria-pressed="${sel === k}" data-tip="${esc(KIND_TIP[k])}">${icon(KIND_IC[k])} ${esc(KIND_NL[k])}</button>`).join('')}</div>`;
}

/** A track of the tracks endpoint (GET /api/songs/{id}/tracks): enough to play and open it. */
export interface Track extends Kinded { id: number; parts_ready?: boolean; name: string; duration: number; visibility: string; state: string; uploaded_by: string; uploader: number; version_name?: string }
export type Tracks = Partial<Record<Kind, Track[]>>;

/** The stems of a song, by group (newest group first, its stems in upload order). */
export function stemGroups(ts: Track[]): Track[][] {
  const by = new Map<string, Track[]>();
  for (const t of ts) { const k = t.stem_group || `s${t.id}`; by.set(k, [...(by.get(k) ?? []), t]) }
  return [...by.values()].map(g => [...g].sort((a, b) => a.id - b.id));
}

/**
 * The song's Sporen (its Opnames panel): Origineel, Instrumentaal and Karaoke, each with play (or an
 * upload button when there is none), then each stem group. playing: the track that plays now.
 */
export function sporenHtml(t: Tracks, clock: (s: number) => string, playing: number, along?: (id: number) => string): string {
  const line = (r: Track, label: string) => `<li class="sr-t sp-t" data-tk="${r.id}">
      <button class="sm rl-play" data-tp="${r.id}" aria-label="${uiAttribute('context.play')}" data-tip="${uiAttribute('uiOpnames.dezeOpnameAfspelen')}">${icon(playing === r.id ? 'pause' : 'play')}</button>
      <span class="rl-when"><b class="sp-k">${esc(label)}</b></span>
      <span class="sr-i"><a class="sr-o" href="/opnames/${r.id}" data-tip="${uiAttribute('set.open')}">${esc(r.name || label)}${r.parts_ready ? ` <span data-tip="${musicText('music.available')}">${icon('sliders')}</span>` : ''}</a>${r.version_name ? ` <span class="vertag" title="${uiAttribute('uiOpnames.hoortBijDeVersie')} ${esc(r.version_name)}">${icon('branch')}${esc(r.version_name)}</span>` : ''}${r.visibility === 'private' ? `<span class="rbadge own">${uiText('uiOpnames.eigenRonde')}</span>` : ''}${r.state === 'uploading' ? `<span class="rbadge">${uiText('uiOpnames.onderbroken')}</span>` : ''}</span>
      <span class="small rtime">${r.duration ? clock(r.duration) : ''}</span><span class="sr-a"></span>${r.state !== 'uploading' && along ? along(r.id) : ''}</li>`;
  const add = (k: Kind, label: string) => `<li class="sr-t sp-t sp-miss"><span class="rl-play rl-ic" aria-hidden="true">${icon(KIND_IC[k])}</span>
      <span class="rl-when"><b class="sp-k">${esc(KIND_SHORT[k])}</b></span>
      <span class="sr-i small">${esc(label)}</span><span></span>
      <span class="sr-a"><button class="sm" data-tadd="${k}" data-tip="${esc(KIND_TIP[k])}">${icon('upload')} ${uiText('firstbook.add')}</button></span></li>`;
  const out: string[] = [];
  for (const k of TRACK_KINDS) {
    const rs = t[k] ?? [];
    if (rs.length) out.push(...rs.map(r => line(r, KIND_SHORT[k])));
    else out.push(add(k, uiText(k === 'original' ? 'uiOpnames.nogGeenOrigineel' : k === 'backing' ? 'uiOpnames.nogGeenInstrumentaleVersie' : 'uiOpnames.nogGeenKaraokeversie')));
  }
  const groups = stemGroups(t.stem ?? []);
  for (const g of groups) {
    out.push(`<li class="sr-g sp-g">${icon('layers')} <b>${musicText('music.stems')}</b><span>${g.length}</span></li>`);
    out.push(...g.map(r => line(r, r.stem_label || uiText('uiOpnames.stem2'))));
  }
  out.push(`<li class="sp-more"><button class="sm" data-tadd="stem" data-tip="${esc(KIND_TIP.stem)}">${icon('layers')} ${uiText('uiOpnames.partijenToevoegen')}</button><button class="sm" data-tadd="home" data-tip="${esc(KIND_TIP.home)}">${icon('mic')} ${uiText('uiOpnames.thuisopnameToevoegen')}</button></li>`);
  // Song tracks go by their kind, with no group word (W41): the line names the kinds.
  return `<section class="sporen" aria-label="${musicText('music.trackKinds')}"><p class="srh small"><span class="srh-n">${icon('layers')} ${musicText('music.trackKinds')}</span></p><ol class="rsong sp-l">${out.join('')}</ol></section>`;
}

export const TRACKS_CSS = `
.rkinds{display:flex;flex-wrap:wrap;gap:6px}.rk-avond{margin-top:6px;padding-left:10px;border-left:3px solid var(--line)}.rkinds button[aria-pressed=true]{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 14%,var(--card));font-weight:700}
.rchip.rkind{display:inline-flex;align-items:center;gap:3px}.rchip.rkind .ic{width:12px;height:12px}
.rchip.k-original,.rchip.k-backing,.rchip.k-karaoke{background:color-mix(in srgb,#7a5cff 16%,var(--card))}
.rights{border-left:3px solid #7a5cff;padding:4px 10px;margin:6px 0}
.sporen{margin:0 0 14px}.sporen .sp-k{font-size:12px}.sp-miss .sr-i{color:var(--mut)}
.sp-more{display:flex;flex-wrap:wrap;gap:6px;padding:6px 0;list-style:none}
.rstems{display:grid;gap:6px;margin:6px 0}.rstems label{display:flex;gap:8px;align-items:center}.rstems input{flex:1;min-width:0}
`;
