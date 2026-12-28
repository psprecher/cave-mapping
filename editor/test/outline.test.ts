import { describe, expect, it } from 'vitest';
import type { Line, Pt, Scrap } from '../src/model';
import { insidePath } from '../src/outline';
import { renderScrap } from '../src/render';

const wall = (id: string, points: Pt[], more: Partial<Line> = {}): Line => ({ id, type: 'wall', points, ...more });
const scrap = (...lines: Line[]): Scrap => ({ id: 's', projection: 'plan', frame: { kind: 'image', image: 'i' }, lines });
const TOP = wall('t', [[0, 0], [100, 0]]);
const BOTTOM = wall('b', [[0, 50], [100, 50]]);
const COLUMN: Pt[] = [[40, 20], [60, 20], [60, 30], [40, 30]];

describe('the inside of a scrap', () => {
  it('is between the walls, whichever way they were drawn', () => {
    expect(insidePath(scrap(TOP, BOTTOM), 1)).toBe('M0 0L100 0L100 50L0 50Z');
    expect(insidePath(scrap(TOP, wall('b', [[100, 50], [0, 50]])), 2)).toBe('M0 0L200 0L200 100L0 100Z');
  });

  it('follows walls in several pieces, over the gaps', () => {
    const d = insidePath(scrap(BOTTOM, wall('t1', [[0, 0], [45, 0]]), wall('t2', [[50, 0], [100, 0]])), 1);
    expect(d).toBe('M0 0L45 0L50 0L100 0L100 50L0 50Z');
  });

  it('keeps passages that are apart as they are', () => {
    const d = insidePath(scrap(wall('a', COLUMN, { closed: true }), wall('b', COLUMN.map(([x, y]) => [x + 200, y]), { closed: true })), 1)!;
    expect(d.match(/M/g)).toHaveLength(2);
  });

  it('leaves out columns, which run the other way round', () => {
    const d = insidePath(scrap(TOP, BOTTOM, wall('c', COLUMN, { closed: true, outline: 'in' })), 1);
    expect(d).toBe('M0 0L100 0L100 50L0 50ZM40 30L60 30L60 20L40 20Z');
  });

  it('is not known without walls', () => {
    expect(insidePath(scrap(), 1)).toBeNull();
    expect(insidePath(scrap({ id: 'l', type: 'floor-step', points: COLUMN }, wall('w', COLUMN, { outline: 'none' })), 1)).toBeNull();
    expect(insidePath(scrap(wall('w', COLUMN, { meta: { origin: 'auto', review: 'rejected' } })), 1)).toBeNull();
  });
});

describe('areas', () => {
  const pool = { id: 'p', type: 'border', subtype: 'invisible', closed: true, points: [[-10, 10], [50, 10], [50, 40]] as Pt[] };
  const areas = [{ id: 'a', type: 'water', border: ['p'] }];
  it('are cut off at the walls', () => {
    const svg = renderScrap({ ...scrap(TOP, BOTTOM, pool), areas }, { scale: 1 });
    expect(svg).toContain('<clipPath id="inside-s"><path d="M0 0L100 0L100 50L0 50Z"/></clipPath>');
    expect(svg).toContain('clip-path="url(#inside-s)"');
  });
  it('show whole where there are no walls yet', () => {
    expect(renderScrap({ ...scrap(pool), areas }, { scale: 1 })).not.toContain('clip');
  });
});
