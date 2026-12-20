// A perceptual pixel diff for the README gallery: decode two PNGs with the
// stdlib's zlib and report the share of pixels that differ by more than a
// small per-channel tolerance (anti-aliasing, palette reduction). No npm.
import zlib from 'node:zlib';

const SIGNATURE = '89504e470d0a1a0a';

// decode returns {width, height, rgba} for a non-interlaced PNG of any colour
// type (grey, RGB, palette, grey+alpha, RGBA) at bit depth 1 to 16.
export function decode(buf) {
  if (buf.length < 8 || buf.toString('hex', 0, 8) !== SIGNATURE) throw Error('not a PNG');
  let off = 8, ihdr, palette, trns;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (data.length !== len) throw Error('truncated PNG');
    if (type === 'IHDR') ihdr = data;
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (!ihdr || !idat.length) throw Error('PNG without IHDR or IDAT');
  const width = ihdr.readUInt32BE(0), height = ihdr.readUInt32BE(4);
  const depth = ihdr[8], color = ihdr[9];
  if (ihdr[12] !== 0) throw Error('interlaced PNG');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth)) throw Error(`unsupported PNG colour type ${color} depth ${depth}`);
  if (color === 3 && !palette) throw Error('palette PNG without PLTE');
  const bpp = Math.max(1, (channels * depth) >> 3); // bytes per pixel for the filters
  const stride = Math.ceil((width * channels * depth) / 8);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length < (stride + 1) * height) throw Error('short PNG image data');
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[dst + x - bpp] : 0;
      const b = y ? rows[dst - stride + x] : 0;
      const c = x >= bpp && y ? rows[dst - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      else if (f !== 0) throw Error('bad PNG filter ' + f);
      rows[dst + x] = v & 255;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  const max = (1 << depth) - 1;
  const sample = (y, i) => { // i-th sample of row y, scaled to 0..255
    if (depth === 8) return rows[y * stride + i];
    if (depth === 16) return rows[y * stride + i * 2];
    const bit = i * depth, byte = rows[y * stride + (bit >> 3)];
    return (byte >> (8 - depth - (bit & 7))) & max;
  };
  const scale = v => depth < 8 && color !== 3 ? Math.round(v * 255 / max) : v;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4, s = x * channels;
    if (color === 3) {
      const k = sample(y, s);
      rgba[o] = palette[k * 3]; rgba[o + 1] = palette[k * 3 + 1]; rgba[o + 2] = palette[k * 3 + 2];
      rgba[o + 3] = trns && k < trns.length ? trns[k] : 255;
    } else if (color === 0 || color === 4) {
      const g = scale(sample(y, s));
      rgba[o] = rgba[o + 1] = rgba[o + 2] = g;
      rgba[o + 3] = color === 4 ? sample(y, s + 1) : 255;
    } else {
      rgba[o] = sample(y, s); rgba[o + 1] = sample(y, s + 1); rgba[o + 2] = sample(y, s + 2);
      rgba[o + 3] = color === 6 ? sample(y, s + 3) : 255;
    }
  }
  return { width, height, rgba };
}

// compare returns the share (0..1) of pixels whose largest channel difference
// exceeds tolerance (0..255). Different sizes count as entirely changed.
export function compare(a, b, tolerance = 24) {
  return diff(a, b, tolerance).share;
}

// diff also returns the box around the changed pixels ({x, y, w, h}, or null).
export function diff(a, b, tolerance = 24) {
  const A = Buffer.isBuffer(a) ? decode(a) : a, B = Buffer.isBuffer(b) ? decode(b) : b;
  if (A.width !== B.width || A.height !== B.height) return { share: 1, box: null };
  let changed = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let i = 0; i < A.rgba.length; i += 4) {
    const d = Math.max(Math.abs(A.rgba[i] - B.rgba[i]), Math.abs(A.rgba[i + 1] - B.rgba[i + 1]),
      Math.abs(A.rgba[i + 2] - B.rgba[i + 2]), Math.abs(A.rgba[i + 3] - B.rgba[i + 3]));
    if (d > tolerance) {
      changed++;
      const p = i / 4, x = p % A.width, y = (p - x) / A.width;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  return { share: changed / (A.width * A.height), box: changed ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null };
}

// encode writes an 8-bit RGBA PNG (filter 0); for tests and fixtures.
export function encode(width, height, rgba) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from(SIGNATURE, 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
