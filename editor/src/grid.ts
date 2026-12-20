// The notebook grid's angle near a point, so scale bars and north arrows can snap to it.
// Same method as tools/calibration/grid_angle.py.

import type { Pt } from './model';

const MAX_DEG = 6;
const STEP_DEG = 0.1;

/**
 * Grid rotation in degrees, clockwise on the page (the bearing of the grid's "up" lines),
 * for a grayscale window of w x h pixels. Null if the window shows no clear grid.
 */
export function gridAngle(gray: ArrayLike<number>, w: number, h: number, minRatio = 1.15): number | null {
  const sorted = Array.from(gray).sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) if (gray[y * w + x] < median - 18) { xs.push(x); ys.push(y); }
  }
  if (xs.length < 50) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const scores: number[] = [];
  const angles: number[] = [];
  for (let k = -Math.round(MAX_DEG / STEP_DEG); k <= Math.round(MAX_DEG / STEP_DEG); k++) {
    const t = (k * STEP_DEG * Math.PI) / 180;
    const c = Math.cos(t), s = Math.sin(t);
    let score = 0;
    for (const across of [(x: number, y: number) => x * c + y * s, (x: number, y: number) => -x * s + y * c]) {
      const hist = new Map<number, number>();
      for (let i = 0; i < xs.length; i++) {
        const b = Math.round(across(xs[i] - mx, ys[i] - my));
        hist.set(b, (hist.get(b) ?? 0) + 1);
      }
      for (const n of hist.values()) score += n * n;
    }
    scores.push(score);
    angles.push(Math.round(k * STEP_DEG * 10) / 10);
  }
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
  const med = [...scores].sort((a, b) => a - b)[scores.length >> 1];
  if (scores[best] < minRatio * med) return null;
  return angles[best] + 0; // no -0
}

/** Turn `to` about `from` onto the nearest grid direction (the grid angle plus a multiple of 90 degrees), keeping its length. */
export function snapToGrid(from: Pt, to: Pt, gridDeg: number): Pt {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (!len) return to;
  const bearing = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const snapped = gridDeg + Math.round((bearing - gridDeg) / 90) * 90;
  const r = (snapped * Math.PI) / 180;
  return [from[0] + Math.sin(r) * len, from[1] - Math.cos(r) * len];
}

/** Grid angles per scan, measured near a point from the loaded image. */
export class GridReader {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private cache = new Map<string, number | null>();

  constructor(private image: HTMLImageElement) {}

  /** The grid angle in a window around p (image px), or null when there is no clear grid there. */
  angleAt(p: Pt, radius = 200): number | null {
    // Windows are cached on a coarse lattice: the angle barely changes over a page.
    const key = `${Math.round(p[0] / radius)},${Math.round(p[1] / radius)}`;
    if (this.cache.has(key)) return this.cache.get(key)!;
    const img = this.image;
    if (!img.naturalWidth) return null;
    if (!this.ctx) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = img.naturalWidth;
      this.canvas.height = img.naturalHeight;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.ctx!.drawImage(img, 0, 0);
    }
    const x0 = Math.max(0, Math.round(p[0] - radius));
    const y0 = Math.max(0, Math.round(p[1] - radius));
    const w = Math.min(img.naturalWidth, Math.round(p[0] + radius)) - x0;
    const h = Math.min(img.naturalHeight, Math.round(p[1] + radius)) - y0;
    if (w < 20 || h < 20) return null;
    const rgba = this.ctx!.getImageData(x0, y0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) gray[i] = (rgba[i * 4] * 299 + rgba[i * 4 + 1] * 587 + rgba[i * 4 + 2] * 114) / 1000;
    const a = gridAngle(gray, w, h);
    this.cache.set(key, a);
    return a;
  }
}
