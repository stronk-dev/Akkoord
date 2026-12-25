// Paths as flat number arrays: an opcode, then its points.
export const M = 0, L = 1, C = 2, Q = 3, Z = 4;
export type Path = number[];
/** Points per opcode. */
export const ARGS = [1, 1, 3, 2, 0];

/** Apply an affine matrix [a b c d e f] to every point. */
export function transformPath(p: Path, m: number[]): Path {
  const out: Path = [];
  for (let i = 0; i < p.length;) {
    const op = p[i++];
    out.push(op);
    for (let k = 0; k < ARGS[op]; k++) {
      const x = p[i++], y = p[i++];
      out.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
    }
  }
  return out;
}
export function mul(a: number[], b: number[]): number[] {
  return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
}
export function invert(m: number[]): number[] {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}
export const ID = [1, 0, 0, 1, 0, 0];
