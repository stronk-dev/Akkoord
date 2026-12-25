// What the line on top of Vandaag says (I20 F18, design §5.1; tourline.ts
// draws it). Pure, for the tests.

/** The server's line for this membership (tour.go tourLine). */
export interface LineState { show: boolean; existing: boolean; persona: string }

/** The sentence key for a persona (server tour.go linePersona). */
export const SENTENCE: Record<string, string> = {
  founder_empty: 'tour.lineFounderEmpty', founder: 'tour.lineFounder', lid_few: 'tour.lineLidFew', lid: 'tour.lineLid',
  invaller: 'tour.lineInvaller', coach: 'tour.lineCoach', aanhang: 'tour.lineAanhang',
  admin: 'tour.lineAdmin', host: 'tour.lineHost', noband: 'tour.lineNoband',
};

/** What the line shows, from the progress (pure, so the tests can read it). */
export function lineModel(line: LineState | undefined, p: { top: string[]; done: Set<string>; resume: { chapter: string; step: number; shown: number } | null; list: { id: string }[] }, tier: string) {
  if (!line?.show || !p.list.length) return null;
  const has = (id: string) => p.list.some(c => c.id === id);
  // Done when every chapter Voor jou (that this person may open) has its tick.
  if (!p.resume && p.top.length && p.top.every(id => p.done.has(id))) return null;
  // Without a band (or as an organiser there): the two chapters for that, not the whole book.
  const noband = !['lid', 'invaller', 'aanhang'].includes(tier) && ['noband', 'host'].includes(line.persona);
  return {
    sentence: line.existing ? 'tour.lineExisting' : p.resume ? 'tour.lineResumeSentence' : SENTENCE[line.persona] ?? 'tour.lineExisting',
    resume: p.resume,
    // Not for the founder of an empty band (A2 FT-4): no date to answer, no set to print yet.
    essentials: tier === 'lid' && has('hoognodige') && !p.resume && line.persona !== 'founder_empty',
    noband: noband && !p.resume ? ['zonder-band', 'avond'].filter(has) : [],
  };
}

