// A recording is a byte stream. Never close a missing interval by concatenating
// the pieces on either side. An unsealed prefix can be rescued but not finished.
export interface Piece { off: number; blob: Blob }
export interface CaptureRequest {
  name:string; broadcast?:number; day:string; part:string; event:number; setlist:number; started?:string;
  kind?:string; song?:number; own_work?:boolean; continuation_of?:number; continuation_client_id?:string;
  client_id:string; size:number; type:string; channels:number;
}
export interface Draft {
  // Negative keys are local to this browser. Positive v2 keys already are
  // server IDs. Never rename a draft or copy its audio during registration.
  request?: CaptureRequest; remote?:number; duration?:number; ended?:boolean;
  marks?:number[]; auto?:boolean; created?:number;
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
