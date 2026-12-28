import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatJson } from '../src/format';
import { parseScraps, type Line } from '../src/model';
import {
  addLine,
  addScrap,
  computeBbox,
  deletePoint,
  insertPoint,
  joinLines,
  kindOf,
  nearestSegment,
  refreshBboxes,
  removeItem,
  renameScrap,
  setLineKind,
  splitLine,
  moveLine,
  Store,
  touchItem,
} from '../src/store';
import { validateDoc } from '../src/validate';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const files = {
  excerpt: read('../../schema/examples/book37-page10-excerpt.scraps.json'),
  book37: read('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json'),
};

describe('saving', () => {
  it.each(Object.entries(files))('writes %s back byte for byte when nothing changed', (_, text) => {
    expect(formatJson(JSON.parse(text))).toBe(text);
  });

  it.each(Object.entries(files))('finds no problems in %s', (_, text) => {
    expect(validateDoc(parseScraps(text))).toEqual([]);
  });

  it('reports schema problems and cross-check problems', () => {
    const doc = parseScraps(files.excerpt);
    doc.scraps[0].lines![0].points = [[1, 2]];
    expect(validateDoc(doc).join()).toMatch(/points/);
    const doc2 = parseScraps(files.excerpt);
    doc2.scraps[1].lines![0].id = 'plan-2-w1';
    expect(validateDoc(doc2).join()).toMatch(/already used/);
  });
});

describe('store', () => {
  const fresh = () => new Store(parseScraps(files.excerpt));

  it('gives new ids past the highest one, and never the same one twice', () => {
    const store = fresh();
    const scrap = store.scrap('plan-2')!;
    const a = addLine(store, scrap, 'wall', [[0, 0], [10, 10]], false);
    expect(a.id).toBe('plan-2-w3');
    removeItem(scrap, 'lines', a.id);
    expect(addLine(store, scrap, 'wall', [[0, 0], [10, 10]], false).id).toBe('plan-2-w4');
    expect(addLine(store, scrap, 'block', [[0, 0], [10, 0], [5, 5]], true).id).toBe('plan-2-b1');
    expect(addScrap(store, 'cross-section', 'scan').id).toBe('xs-2');
  });

  it('new lines are manual and valid', () => {
    const store = fresh();
    const line = addLine(store, store.scrap('plan-2')!, 'presumed', [[0.4, 0.6], [10, 10]], false);
    expect(line).toMatchObject({ type: 'wall', subtype: 'presumed', closed: false, points: [[0, 1], [10, 10]], meta: { origin: 'manual' } });
    expect(validateDoc(store.doc)).toEqual([]);
  });

  it('editing a tool item makes it manual, deleting it marks it rejected', () => {
    const store = fresh();
    const scrap = store.scrap('plan-2')!;
    const auto = scrap.lines![0];
    expect(auto.meta?.origin).toBe('auto');
    touchItem(auto);
    expect(auto.meta).toMatchObject({ origin: 'manual', review: 'confirmed' });
    const xs = store.scrap('xs-1')!;
    removeItem(xs, 'lines', 'xs-1-w1');
    expect(xs.lines![0].meta?.review).toBe('rejected');
    const manual = scrap.lines![1];
    removeItem(scrap, 'lines', manual.id);
    expect(scrap.lines!.map((l) => l.id)).toEqual(['plan-2-w1']);
  });

  it('undoing back to the saved state is not unsaved', () => {
    const store = fresh();
    expect(store.dirty).toBe(false);
    store.change(() => addLine(store, store.scrap('plan-2')!, 'wall', [[0, 0], [1, 1]], false));
    expect(store.dirty).toBe(true);
    store.undo();
    expect(store.dirty).toBe(false);
    store.redo();
    expect(store.dirty).toBe(true);
    store.markSaved();
    store.undo();
    expect(store.dirty).toBe(true);
    store.redo();
    expect(store.dirty).toBe(false);
    store.checkpoint();
    store.dropCheckpoint();
    expect(store.dirty).toBe(false);
  });

  it('undo and redo', () => {
    const store = fresh();
    store.change(() => addLine(store, store.scrap('plan-2')!, 'wall', [[0, 0], [1, 1]], false));
    expect(store.scrap('plan-2')!.lines!.length).toBe(3);
    store.undo();
    expect(store.scrap('plan-2')!.lines!.length).toBe(2);
    store.redo();
    expect(store.scrap('plan-2')!.lines!.length).toBe(3);
  });

  it('renames a scrap and the cuts pointing at it', () => {
    const store = fresh();
    expect(renameScrap(store.doc, store.allIds(), 'xs-1', 'xs-130')).toBeNull();
    expect(store.scrap('plan-2')!.cuts![0].section).toBe('xs-130');
    expect(renameScrap(store.doc, store.allIds(), 'xs-130', 'plan-2')).toMatch(/already used/);
  });

  it('bbox grows to cover new items but is never shrunk', () => {
    const store = fresh();
    const scrap = store.scrap('xs-1')!;
    expect(computeBbox(scrap)).toEqual([1803, 891, 1925, 964]);
    addLine(store, scrap, 'wall', [[1700, 800], [1750, 850]], false);
    refreshBboxes(store);
    expect(scrap.bbox).toEqual([1700, 800, 1928, 969]);
    const plan = store.scrap('plan-2')!;
    store.touched.add('plan-2');
    refreshBboxes(store);
    expect(plan.bbox).toEqual([1618, 940, 2528, 1301]);
  });

  it('a new scrap gets a bbox from its items', () => {
    const store = fresh();
    const scrap = addScrap(store, 'plan', 'scan');
    addLine(store, scrap, 'wall', [[10, 20], [30, 5]], false);
    refreshBboxes(store);
    expect(scrap.bbox).toEqual([10, 5, 30, 20]);
  });
});

describe('line edits', () => {
  const line = (pts: [number, number][], closed = false): Line => ({ id: 's-w1', type: 'wall', closed, points: pts });

  it('inserts at the nearest segment and deletes down to the minimum', () => {
    const l = line([[0, 0], [10, 0], [10, 10]]);
    const seg = nearestSegment(l, [5, 2])!;
    expect(seg.index).toBe(0);
    insertPoint(l, seg.index, seg.at);
    expect(l.points).toEqual([[0, 0], [5, 0], [10, 0], [10, 10]]);
    expect(deletePoint(l, 0) && deletePoint(l, 0)).toBe(true);
    expect(deletePoint(l, 0)).toBe(false);
  });

  it('splits an open line in two and opens a closed one', () => {
    const store = new Store(parseScraps(files.excerpt));
    const scrap = store.scrap('plan-2')!;
    const l = scrap.lines![0];
    const n = l.points.length;
    const second = splitLine(store, scrap, l, 3)!;
    expect(l.points.length + second.points.length).toBe(n + 1);
    expect(second.id).toBe('plan-2-w3');
    expect(scrap.lines!.map((x) => x.id)).toEqual(['plan-2-w1', 'plan-2-w3', 'plan-2-w2']);
    const loop = line([[0, 0], [10, 0], [10, 10], [0, 10]], true);
    expect(splitLine(store, scrap, loop, 2)).toBeNull();
    expect(loop).toMatchObject({ closed: false, points: [[10, 10], [0, 10], [0, 0], [10, 0], [10, 10]] });
  });

  it('does not split at the ends of an open line', () => {
    const store = new Store(parseScraps(files.excerpt));
    const scrap = store.scrap('plan-2')!;
    const l = scrap.lines![0];
    const before = JSON.stringify(scrap);
    expect(splitLine(store, scrap, l, 0)).toBeNull();
    expect(splitLine(store, scrap, l, l.points.length - 1)).toBeNull();
    expect(JSON.stringify(scrap)).toBe(before);
  });

  it('keeps an area bordered by both parts of a split line', () => {
    const store = new Store(parseScraps(files.excerpt));
    const scrap = store.scrap('plan-2')!;
    scrap.areas = [{ id: 'a1', type: 'water', border: ['plan-2-w1', 'plan-2-w2'] }];
    splitLine(store, scrap, scrap.lines![0], 3);
    expect(scrap.areas[0].border).toEqual(['plan-2-w1', 'plan-2-w3', 'plan-2-w2']);
  });

  it('moves a whole line without changing its shape', () => {
    const l = line([[0, 0], [10.5, 0], [10, 10]], false);
    moveLine(l, l.points, 4.6, -3.2);
    expect(l.points).toEqual([[5, -3], [15.5, -3], [15, 7]]);
    expect(l.meta?.origin).toBe('manual');
  });

  it('joins at the nearest ends, keeping the first line', () => {
    const store = new Store(parseScraps(files.excerpt));
    const scrap = store.scrap('plan-2')!;
    const [a, b] = scrap.lines!;
    const total = a.points.length + b.points.length;
    joinLines(scrap, a, b); // they share the point [1935, 1259]
    expect(a.points.length).toBe(total - 1);
    expect(a.points[0]).toEqual([1622, 1013]);
    expect(scrap.lines!.map((x) => x.id)).toEqual(['plan-2-w1']);
  });

  it('closed, a pit is turned so its ticks point inward, and a dome outward, to the lower ceiling', () => {
    const store = new Store(parseScraps(files.excerpt));
    const scrap = store.scrap('plan-2')!;
    // Clockwise as seen on the page: ticks (on the left) would point out, so it gets reversed.
    const cw: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const pit = addLine(store, scrap, 'ledge', cw, true);
    expect(pit).toMatchObject({ id: 'plan-2-l1', type: 'floor-step', closed: true, points: [[0, 10], [10, 10], [10, 0], [0, 0]] });
    const open = addLine(store, scrap, 'ledge', cw, false);
    expect(open.points).toEqual(cw);
    expect(kindOf(open)).toBe('ledge');
    const dome = addLine(store, scrap, 'ceiling', cw, true);
    // Its ticks are on the right, so counter-clockwise turns them outward.
    const ccw = [...cw].reverse();
    expect(dome).toMatchObject({ id: 'plan-2-c1', type: 'ceiling-step', points: ccw });
    expect(addLine(store, scrap, 'ceiling', ccw, true).points).toEqual(ccw);
    expect(addLine(store, scrap, 'ceiling', cw, false).points).toEqual(cw);
    expect(kindOf(dome)).toBe('ceiling');
  });

  it('switches between wall kinds', () => {
    const l = line([[0, 0], [10, 0], [10, 10]]);
    setLineKind(l, 'presumed');
    expect(kindOf(l)).toBe('presumed');
    l.closed = true;
    setLineKind(l, 'wall');
    expect(l).toMatchObject({ type: 'wall', closed: true });
    expect(l.subtype).toBeUndefined();
    expect(kindOf(l)).toBe('wall');
    setLineKind(l, 'block');
    expect(kindOf(l)).toBe('block');
  });
});
