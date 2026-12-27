import { describe, expect, it } from 'vitest';
import type { ScrapsDoc } from '../src/model';
import { boxAround, idsInside, selectables, shiftItem } from '../src/select';

const doc = (): ScrapsDoc => ({
  format: 'cavemap-scraps',
  version: '0.1',
  scraps: [
    {
      id: 'plan-1',
      projection: 'plan',
      frame: { kind: 'image', image: 'scan' },
      lines: [
        { id: 'in', type: 'wall', points: [[10, 10], [20, 20]] },
        { id: 'half', type: 'wall', points: [[10, 10], [200, 20]] },
        { id: 'gone', type: 'wall', points: [[10, 10], [20, 20]], meta: { origin: 'auto', review: 'rejected' } },
      ],
      points: [{ id: 'p', type: 'sand', at: [30, 30] }],
      stations: [{ id: 'st', name: '1', at: [40, 40], label_at: [300, 40] }],
      cuts: [{ id: 'cut', from: [5, 5], to: [50, 5], look: 'left', tick: [5, 9] }],
    },
    { id: 'plan-2', projection: 'plan', frame: { kind: 'image', image: 'scan' }, points: [{ id: 'q', type: 'sand', at: [30, 30] }] },
  ],
});

describe('selecting with a box', () => {
  it('takes what is completely inside, in visible scraps', () => {
    expect(idsInside(doc(), new Set(['plan-1']), [0, 0, 100, 100])).toEqual(['in', 'p', 'st', 'cut']);
    expect(idsInside(doc(), new Set(['plan-1', 'plan-2']), [25, 25, 35, 35])).toEqual(['p', 'q']);
  });

  it('moves every kind of item by the same amount', () => {
    const d = doc();
    const items = selectables(d.scraps[0]);
    const from = structuredClone(items);
    items.forEach((now, i) => shiftItem(now, from[i], 1, 1));
    items.forEach((now, i) => shiftItem(now, from[i], 100, -5)); // from the start, not on top of the last move
    const s = d.scraps[0];
    expect(s.lines![0].points).toEqual([[110, 5], [120, 15]]);
    expect(s.points![0].at).toEqual([130, 25]);
    expect(s.stations![0]).toMatchObject({ at: [140, 35], label_at: [400, 35] });
    expect(s.cuts![0]).toMatchObject({ from: [105, 0], to: [150, 0], tick: [105, 4] });
    expect(s.lines![2].points[0]).toEqual([10, 10]);
    expect(boxAround(items)).toEqual([105, 0, 300, 35]);
  });
});
