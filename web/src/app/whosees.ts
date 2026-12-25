// Who reads what you write (M54, A2 COH-2): every composer says it out loud,
// one line under the field. Two axes: talk (others read it; who, by the place)
// and the own note (only you). The keys are the catalogue's; the server stays
// the one that decides who may read a place.

/** The line for a conversation, by its scope; a plein's thread is read by every musician on Akkoord. */
export function convAudienceKey(scope: string, plein?: number): string {
  if (plein) return 'whoSees.plein';
  switch (scope) {
    case 'internal': return 'whoSees.internal';
    case 'aanhang': return 'whoSees.aanhang';
    case 'private': return 'whoSees.private';
    case 'space': return 'whoSees.space';
    case 'direct': return 'whoSees.direct';
    default: return 'whoSees.band';
  }
}

/** The icon beside the line: a lock when the circle is closed small, people otherwise. */
export const audienceIcon = (key: string) => key === 'whoSees.direct' || key === 'whoSees.private' || key === 'whoSees.internal' || key === 'whoSees.me' ? 'lock' : 'people';
