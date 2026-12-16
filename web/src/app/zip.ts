// Read a .zip in the browser (bulk import, "Verhuizen naar Akkoord"). Pure, no
// deps: the central directory gives names and offsets, entries are stored
// (method 0) or deflated (method 8, via DecompressionStream('deflate-raw')).
// No ZIP64, no encryption: those entries are skipped with a reason.

export interface ZipEntry { name: string; data: Uint8Array }
export interface ZipResult { entries: ZipEntry[]; skipped: { name: string; why: string }[] }

const MAX_ENTRIES = 2000;
const MAX_TOTAL = 400 * 1024 * 1024; // uncompressed bytes in all

async function inflate(raw: Uint8Array, size: number): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const reader = new Blob([raw as BlobPart]).stream().pipeThrough(ds).getReader();
  const out = new Uint8Array(size);
  let at = 0;
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      out.set(value,at);
      at += value.length;
    }
  } finally { await reader.cancel() }
  if (at !== size) throw new Error('Afwijkende grootte.');
  return out;
}

const utf8 = new TextDecoder('utf-8');
// CP437 for names without the UTF-8 flag: ASCII is the same; others are rare in chart folders.
const cp437 = new TextDecoder('latin1');

/** Every file in the zip (folders, __MACOSX and dot files left out). */
export async function unzip(buf: ArrayBuffer | Uint8Array, include?: (name:string, bytes:number)=>boolean): Promise<ZipResult> {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // End of central directory: the last 0x06054b50 within the final 64 KiB + 22.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Geen geldig zip-bestand.');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  if (count === 0xffff || p === 0xffffffff) throw new Error('Dit zip-bestand is te groot (ZIP64). Pak het eerst uit en sleep de map.');
  const res: ZipResult = { entries: [], skipped: [] };
  let total = 0;
  if (count > MAX_ENTRIES) throw new Error('Meer dan 2000 bestanden in de zip. Pak hem uit en kies een kleinere selectie.');
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) throw new Error('Beschadigd zip-bestand.');
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    if (p + 46 + nlen + xlen + clen > b.length || nlen > 4096) throw new Error('Ongeldige bestandsnaam in de zip.');
    const crc = v.getUint32(p + 16,true);
    const nameBytes = b.subarray(p + 46, p + 46 + nlen);
    const name = (flags & 0x800 ? utf8 : cp437).decode(nameBytes);
    p += 46 + nlen + xlen + clen;
    const base = name.split('/').pop() ?? '';
    if (name.endsWith('/') || /(^|\/)__MACOSX\//.test(name) || /(^|\/)\./.test(name) || !base) continue;
    if (flags & 1) { res.skipped.push({ name, why: 'versleuteld' }); continue }
    if (method !== 0 && method !== 8) { res.skipped.push({ name, why: 'onbekende compressie' }); continue }
    if (include && !include(name,usize)) continue;
    total += usize;
    if (total > MAX_TOTAL) { res.skipped.push({ name, why: 'te groot' }); continue }
    if (local + 30 > b.length || v.getUint32(local, true) !== 0x04034b50) { res.skipped.push({ name, why: 'beschadigd' }); continue }
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = b.subarray(start, start + csize);
    try {
      if (raw.length !== csize || method === 0 && csize !== usize) throw new Error();
      const data = method === 0 ? raw.slice() : await inflate(raw,usize);
      if (crc32(data) !== crc) throw new Error();
      res.entries.push({ name, data });
    } catch { res.skipped.push({ name, why: 'beschadigd' }) }
  }
  return res;
}

/** Build a zip (stored, or deflated when CompressionStream exists): tests and fixtures. */
export async function zip(files: { name: string; data: Uint8Array | string }[], deflate = true): Promise<Uint8Array> {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], dir: Uint8Array[] = [];
  let off = 0;
  for (const f of files) {
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, name = enc.encode(f.name);
    let body = data, method = 0;
    if (deflate && typeof CompressionStream !== 'undefined') {
      const cs = new Response(new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw')));
      body = new Uint8Array(await cs.arrayBuffer()); method = 8;
    }
    const crc = crc32(data);
    const loc = new Uint8Array(30 + name.length), lv = new DataView(loc.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true); lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, body.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true);
    loc.set(name, 30);
    const cen = new Uint8Array(46 + name.length), cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true); cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, body.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true);
    cv.setUint32(42, off, true); cen.set(name, 46);
    parts.push(loc, body); dir.push(cen); off += loc.length + body.length;
  }
  const dirLen = dir.reduce((a, d) => a + d.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, dirLen, true); ev.setUint32(16, off, true);
  const all = [...parts, ...dir, end], out = new Uint8Array(all.reduce((a, x) => a + x.length, 0));
  let o = 0; for (const x of all) { out.set(x, o); o += x.length }
  return out;
}

let table: Uint32Array | null = null;
function crc32(d: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0 }
  }
  let c = 0xffffffff;
  for (const x of d) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
