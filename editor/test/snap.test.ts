import { describe, expect, it } from 'vitest';
import type { Scrap } from '../src/model';
import { joinPoints, nearestJoin } from '../src/snap';
import { joinDrawnLine, Store } from '../src/store';

const scrap = (): Scrap => ({
  id: 's',
  projection: 'plan',
  frame: { kind: 'image', image: 'scan' },
  lines: [
    { id: 's-w1', type: 'wall', closed: false, points: [[0, 0], [10, 0]], meta: { origin: 'manual' } },
    { id: 's-w2', type: 'wall', subtype: 'presumed', closed: false, points: [[20, 0], [30, 0]], meta: { origin: 'manual' } },
    { id: 's-w3', type: 'wall', closed: true, points: [[0, 50], [10, 50], [5, 60]], meta: { origin: 'manual' } },
    { id: 's-w4', type: 'wall', closed: false, points: [[100, 0], [110, 0], [110, 10], [100, 10]], meta: { origin: 'manual' } },
  ],
});

describe('join points', () => {
  it('are open line ends; same type joins, other types only snap; closed lines have none', () => {
    const pts = joinPoints({ scrap: scrap(), type: 'wall' });
    expect(pts.map((t) => `${t.lineId}:${t.end}:${t.join}`)).toEqual([
      's-w1:0:true', 's-w1:1:true', 's-w2:0:false', 's-w2:1:false', 's-w4:0:true', 's-w4:1:true',
    ]);
  });

  it('include the draft start once there are 3 points', () => {
    const s = scrap();
    expect(nearestJoin({ scrap: s, type: 'wall', draft: [[50, 50], [60, 50]] }, [51, 51], 5)).toBeNull();
    expect(nearestJoin({ scrap: s, type: 'wall', draft: [[50, 50], [60, 50], [60, 60]] }, [51, 51], 5)).toMatchObject({ lineId: null, join: true });
  });

  it('when dragging an end: the own other end closes, a middle point only snaps', () => {
    const s = scrap();
    const own = joinPoints({ scrap: s, type: 'wall', dragging: { lineId: 's-w4', end: 1 } }).filter((t) => t.lineId === 's-w4');
    expect(own).toEqual([{ at: [100, 0], lineId: 's-w4', end: 0, join: true }]);
    const mid = joinPoints({ scrap: s, type: 'wall', dragging: { lineId: 's-w4', end: null } });
    expect(mid.every((t) => !t.join)).toBe(true);
  });

  it('picks the nearest within the radius', () => {
    expect(nearestJoin({ scrap: scrap(), type: 'wall' }, [12, 1], 5)).toMatchObject({ lineId: 's-w1', end: 1 });
    expect(nearestJoin({ scrap: scrap(), type: 'wall' }, [15, 0], 4)).toBeNull();
  });
});

describe('joining a drawn line', () => {
  const doc = () => ({ format: 'cavemap-scraps' as const, version: '0.1', scraps: [scrap()] });

  it('merges into the line it starts on, keeping that line\'s id', () => {
    const store = new Store(doc());
    const s = store.scrap('s')!;
    const drawn = { id: 's-w9', type: 'wall', closed: false, points: [[10, 0], [15, 5]] as [number, number][], meta: { origin: 'manual' as const } };
    s.lines!.push(drawn);
    const out = joinDrawnLine(store, s, drawn, 's-w1', null);
    expect(out.id).toBe('s-w1');
    expect(out.points).toEqual([[0, 0], [10, 0], [15, 5]]);
    expect(s.lines!.some((l) => l.id === 's-w9')).toBe(false);
  });

  it('closes a line when drawn from one of its ends to the other', () => {
    const store = new Store(doc());
    const s = store.scrap('s')!;
    const drawn = { id: 's-w9', type: 'wall', closed: false, points: [[10, 0], [5, -8], [0, 0]] as [number, number][], meta: { origin: 'manual' as const } };
    s.lines!.push(drawn);
    const out = joinDrawnLine(store, s, drawn, 's-w1', 's-w1');
    expect(out).toMatchObject({ id: 's-w1', closed: true, points: [[0, 0], [10, 0], [5, -8]] });
  });
});
