// Solo notes (K81, DESIGN §4 "Solos"): the tab a lead player reads during a
// solo, which a singer or rhythm player may hide from their own sheet while
// keeping every other staff (a riff they play) and the chords under the solo.
//
// No new syntax: a solo is what bands already write.
//   - A section named for it: [Solo], [Solo 2], [Gitaarsolo], [Guitar solo],
//     [Solo outro], or a header comment that is just that: [Brug] gitaarsolo
//     (ChordPro {start_of_tab: Solo} imports as [Solo]).
//   - A label line inside any section: "Solo", "Solo:", "(Gitaarsolo)",
//     "Guitar solo x2", a pencil note "> solo" or ChordPro {c: Solo}. It
//     covers the staves after it, up to the next label, sung line or a note
//     that names another part ("> riff").
// Only tab staves are solo notes. The header, the label, chord lines, bar
// lines and notes stay, so everyone still sees that the solo comes and how
// long it lasts.
import { sameHead, type Line, type Section } from './parse.ts';

const SOLO_WORD = /(?<![a-zà-ÿ])solo|solo(?![a-zà-ÿ])/i;
// A pencil note that names another part ends a solo's run: "> riff", {c: Intro}.
const PART_NOTE = /^\s*[([]?\s*(?:riff|lick|fill|intro|outro|bridge|brug|couplet|verse|refrein|chorus|tussenspel|interlude|instrumental|break|thema|theme|melodie|melody)\b/i;
// A whole line or comment that only names a solo: at most one word before or
// after "solo", optional brackets, a colon, a count (2, x2).
const SOLO_LABEL = /^\s*[([]?\s*(?:[a-zà-ÿ]+[\s-]?)?solo(?:[\s-]+[a-zà-ÿ]+)?\s*[)\]]?\s*(?:[:.\-–]|x\s*\d+|\d+|\s)*$/i;

/** True when a section's name (or its whole header comment) says it is a solo. */
export function isSoloSection(s: Pick<Section, 'name' | 'remark'>): boolean {
  return SOLO_WORD.test(s.name) || (!!s.remark && SOLO_LABEL.test(s.remark));
}

/** True when a line inside a section is a label that announces a solo. */
export function isSoloLabel(l: Line): boolean {
  if (l.kind === 'label' || l.kind === 'note') return SOLO_LABEL.test(l.text);
  if (l.kind === 'lyric') return SOLO_LABEL.test(l.lyric);
  return false;
}

/** The tab lines of a section that are solo notes. */
export function soloTabs(s: Section): Set<Line> {
  const out = new Set<Line>();
  if (isSoloSection(s)) { for (const l of s.lines) if (l.kind === 'tab') out.add(l); return out }
  let on = false;
  for (const l of s.lines) {
    if (isSoloLabel(l)) { on = true; continue }
    if (l.kind === 'label' || l.kind === 'lyric' || l.kind === 'pair' || (l.kind === 'note' && PART_NOTE.test(l.text))) { on = false; continue }
    if (on && l.kind === 'tab') out.add(l);
  }
  return out;
}

/** Note added to a section header when its solo notes are hidden. */
export const SOLO_HIDDEN = 'solonoten verborgen';

/**
 * The section without its solo notes; the same section when it has none.
 * Blank lines left doubled by the removal fold into one. The header comment
 * says the notes are hidden, so the reader knows why the staff is gone.
 */
export function withoutSolo(s: Section): Section {
  const drop = soloTabs(s);
  if (!drop.size) return s;
  const lines = s.lines.filter(l => !drop.has(l))
    .filter((l, i, a) => !(l.kind === 'blank' && (i === 0 || a[i - 1].kind === 'blank')));
  const remark = s.remark ? s.remark + ' · ' + SOLO_HIDDEN : SOLO_HIDDEN;
  return sameHead(s, { ...s, lines, remark });
}
