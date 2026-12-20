import { describe, expect, it } from 'vitest';
import { bearing } from '../src/calibration';
import { gridAngle, snapToGrid } from '../src/grid';

/** A w x h grayscale page with grid lines every `step` px, turned `deg` clockwise. */
function gridImage(w: number, h: number, deg: number, step = 37): Uint8Array {
  const t = (deg * Math.PI) / 180;
  const img = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x * Math.cos(t) + y * Math.sin(t) + 1000;
      const v = -x * Math.sin(t) + y * Math.cos(t) + 1000;
      img[y * w + x] = u % step < 1.5 || v % step < 1.5 ? 150 : 215;
    }
  }
  return img;
}

describe('grid angle', () => {
  it('finds how far the grid is turned', () => {
    expect(gridAngle(gridImage(240, 240, 0), 240, 240)).toBe(0);
    expect(gridAngle(gridImage(240, 240, 2), 240, 240)).toBeCloseTo(2, 1);
    expect(gridAngle(gridImage(240, 240, -3.5), 240, 240)).toBeCloseTo(-3.5, 1);
  });

  it('gives up on blank paper', () => {
    expect(gridAngle(new Uint8Array(100 * 100).fill(210), 100, 100)).toBeNull();
  });

  it('snaps a drawn line onto the nearest grid direction, keeping its length', () => {
    const up = snapToGrid([100, 100], [103, 60], 0);
    expect(up[0]).toBeCloseTo(100);
    expect(up[1]).toBeCloseTo(100 - Math.hypot(3, 40));
    expect(bearing([100, 100], snapToGrid([100, 100], [140, 98], 2))).toBeCloseTo(92, 0);
    expect(bearing([100, 100], snapToGrid([100, 100], [98, 60], 2))).toBeCloseTo(2, 0);
  });
});
