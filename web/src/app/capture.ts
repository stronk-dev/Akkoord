// A recording is a byte stream. Never close a missing interval by concatenating
// the pieces on either side. An unsealed prefix can be rescued but not finished.
export interface Piece { off: number; blob: Blob }
export interface Draft {
  who: string; id: number; name: string; mime: string;
  saved: number; sealed: boolean;
}

export function prefix(pieces: Piece[], start = 0): Blob {
  const parts: Blob[] = [];
  let next = start;
  for (const p of pieces) {
    if (p.off !== next || !p.blob.size) break;
    parts.push(p.blob);
    next += p.blob.size;
  }
  return new Blob(parts);
}

export function ready(d: Draft, bytes: number) {
  return d.sealed && bytes > 0 && bytes === d.saved;
}

export function accepted(offset: number, length: number, received: number) {
  return Number.isSafeInteger(received) && received > offset && received <= offset + length;
}
