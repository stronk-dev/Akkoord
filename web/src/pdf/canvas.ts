// The browser's canvas as the renderer's Gfx.
import type { FallbackText, Gfx, Paint, StrokeStyle } from './render.ts';
import type { ImageSpec } from './image.ts';
import { M, L, C, Q, Z, type Path } from './path.ts';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const paths = new WeakMap<Path, Path2D>();
function path2d(p: Path): Path2D {
  let x = paths.get(p);
  if (x) return x;
  x = new Path2D();
  for (let i = 0; i < p.length;) {
    switch (p[i++]) {
      case M: x.moveTo(p[i++], p[i++]); break;
      case L: x.lineTo(p[i++], p[i++]); break;
      case C: x.bezierCurveTo(p[i++], p[i++], p[i++], p[i++], p[i++], p[i++]); break;
      case Q: x.quadraticCurveTo(p[i++], p[i++], p[i++], p[i++]); break;
      case Z: x.closePath(); break;
    }
  }
  paths.set(p, x);
  return x;
}

function scratch(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  return Object.assign(document.createElement('canvas'), { width: w, height: h });
}

export class CanvasGfx implements Gfx {
  readonly ctx: Ctx;
  constructor(ctx: Ctx) { this.ctx = ctx }
  save() { this.ctx.save() }
  restore() { this.ctx.restore() }
  private set(m: number[]) { this.ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]) }
  private style(p: Paint, fill: boolean) {
    const c = this.ctx;
    if (typeof p === 'string') { if (fill) c.fillStyle = p; else c.strokeStyle = p; return }
    // Gradients are defined in their own space: set it, then paint.
    const g = p.type === 'axial' ? c.createLinearGradient(p.coords[0], p.coords[1], p.coords[2], p.coords[3])
      : c.createRadialGradient(p.coords[0], p.coords[1], p.coords[2], p.coords[3], p.coords[4], p.coords[5]);
    for (const [t, col] of p.stops) g.addColorStop(t, col);
    if (fill) c.fillStyle = g; else c.strokeStyle = g;
  }
  fill(p: Path, m: number[], evenOdd: boolean, paint: Paint, alpha: number) {
    const c = this.ctx;
    c.save();
    if (typeof paint !== 'string') {
      // Clip to the path in its space, then paint the gradient in the pattern's space.
      this.set(m); c.clip(path2d(p), evenOdd ? 'evenodd' : 'nonzero');
      this.set(paint.m); this.style(paint, true); c.globalAlpha = alpha;
      c.fillRect(-1e5, -1e5, 2e5, 2e5);
    } else {
      this.set(m); this.style(paint, true); c.globalAlpha = alpha;
      c.fill(path2d(p), evenOdd ? 'evenodd' : 'nonzero');
    }
    c.restore();
  }
  stroke(p: Path, m: number[], s: StrokeStyle, paint: Paint, alpha: number) {
    const c = this.ctx;
    c.save();
    this.set(m);
    // A zero-width line is the thinnest line the device can show.
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    c.lineWidth = Math.max(s.width, 0.6 / scale);
    c.lineCap = (['butt', 'round', 'square'] as const)[s.cap] ?? 'butt';
    c.lineJoin = (['miter', 'round', 'bevel'] as const)[s.join] ?? 'miter';
    c.miterLimit = Math.max(1, s.miter);
    const dash = s.dash.filter(x => x >= 0);
    if (dash.length && dash.some(x => x > 0)) { c.setLineDash(dash); c.lineDashOffset = s.phase }
    if (typeof paint === 'string') c.strokeStyle = paint; else c.strokeStyle = paint.stops[paint.stops.length >> 1]?.[1] ?? '#000';
    c.globalAlpha = alpha;
    c.stroke(path2d(p));
    c.restore();
  }
  clip(p: Path, m: number[], evenOdd: boolean) {
    const c = this.ctx;
    const t = c.getTransform();
    this.set(m);
    c.clip(path2d(p), evenOdd ? 'evenodd' : 'nonzero');
    c.setTransform(t);
  }
  paint(paint: Paint, alpha: number) {
    const c = this.ctx;
    c.save();
    if (typeof paint === 'string') { c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = paint }
    else { this.set(paint.m); this.style(paint, true) }
    c.globalAlpha = alpha;
    c.fillRect(-1e5, -1e5, 2e5, 2e5);
    c.restore();
  }
  async image(img: ImageSpec, m: number[], alpha: number, fill: string) {
    const c = this.ctx;
    let src: CanvasImageSource | null = null, w = 0, h = 0;
    if (img.kind === 'rgba') {
      const cv = scratch(img.w, img.h);
      (cv.getContext('2d') as Ctx).putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.w, img.h), 0, 0);
      src = cv; w = img.w; h = img.h;
    } else if (img.kind === 'mask') {
      const cv = scratch(img.w, img.h), x = cv.getContext('2d') as Ctx;
      const px = new Uint8ClampedArray(img.w * img.h * 4);
      const rgb = /rgb\((\d+),(\d+),(\d+)\)/.exec(fill)?.slice(1).map(Number) ?? [0, 0, 0];
      for (let i = 0; i < img.alpha.length; i++) { px[4 * i] = rgb[0]; px[4 * i + 1] = rgb[1]; px[4 * i + 2] = rgb[2]; px[4 * i + 3] = img.alpha[i] }
      x.putImageData(new ImageData(px, img.w, img.h), 0, 0);
      src = cv; w = img.w; h = img.h;
    } else if (img.kind === 'encoded') {
      try {
        const bmp = await createImageBitmap(new Blob([img.data as Uint8Array<ArrayBuffer>], { type: img.mime }));
        w = bmp.width; h = bmp.height;
        if (img.invert || img.smask) {
          const cv = scratch(w, h), x = cv.getContext('2d') as Ctx;
          x.drawImage(bmp, 0, 0);
          const d = x.getImageData(0, 0, w, h);
          const a = img.smask;
          for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
            const o = 4 * (y * w + xx);
            if (img.invert) { d.data[o] = 255 - d.data[o]; d.data[o + 1] = 255 - d.data[o + 1]; d.data[o + 2] = 255 - d.data[o + 2] }
            if (a) d.data[o + 3] = a.alpha[Math.min(a.h - 1, Math.floor(y * a.h / h)) * a.w + Math.min(a.w - 1, Math.floor(xx * a.w / w))];
          }
          x.putImageData(d, 0, 0);
          src = cv;
        } else src = bmp;
      } catch { return }
    }
    if (!src) return;
    c.save();
    this.set(m);
    c.globalAlpha = alpha;
    // Upscaled scans look sharper without smoothing; downscaled ones smoother with it.
    const scale = Math.hypot(m[0], m[1]) / w;
    c.imageSmoothingEnabled = scale < 2;
    c.imageSmoothingQuality = 'high';
    c.drawImage(src, 0, 0, w, h, 0, 0, 1, 1);
    c.restore();
  }
  text(t: FallbackText, m: number[], paint: string, alpha: number, mode: number) {
    const c = this.ctx;
    c.save();
    // Text space: y up; canvas text: y down at size 1 after a flip.
    this.set(m);
    c.scale(1, -1);
    c.font = `${t.italic ? 'italic ' : ''}${t.bold ? 'bold ' : ''}100px ${t.family}`;
    const w = c.measureText(t.text).width / 100;
    const sx = w > 0 && t.advance > 0 ? Math.min(1.6, Math.max(0.5, t.advance / w)) : 1;
    c.scale(sx / 100, 1 / 100);
    c.globalAlpha = alpha;
    if (mode === 1 || mode === 5) { c.strokeStyle = paint; c.lineWidth = 3; c.strokeText(t.text, 0, 0) }
    else { c.fillStyle = paint; c.fillText(t.text, 0, 0) }
    c.restore();
  }
  measure(t: string, family: string, bold: boolean, italic: boolean) {
    const c = this.ctx;
    c.save();
    c.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}100px ${family}`;
    const w = c.measureText(t).width / 100;
    c.restore();
    return w;
  }
}
