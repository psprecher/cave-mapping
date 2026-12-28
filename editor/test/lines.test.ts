import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { arrowHead, blocksAlong, scallopsAlong } from '../src/geometry';
import { parseScraps, type Pt } from '../src/model';
import { renderLine } from '../src/render';
import { addLine, computeBbox, kindOf, LINE_KINDS, setLineKind, Store } from '../src/store';
import { COLORS, lineStyle } from '../src/styles';
import { toolIcon } from '../src/toolIcons';
import { validateDoc } from '../src/validate';

const text = readFileSync(new URL('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json', import.meta.url), 'utf8');
const fresh = () => new Store(parseScraps(text));
const EAST: Pt[] = [[0, 0], [60, 0]];

describe('line kinds', () => {
  it('has the eleven kinds Peter picked, each with a tool, a style and an icon', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(Object.values(LINE_KINDS).map((k) => k.type + (k.subtype ? ':' + k.subtype : '')).sort()).toEqual(
      ['wall', 'wall:presumed', 'wall:blocks', 'rock-border', 'floor-step', 'ceiling-step', 'slope', 'rock-edge', 'flowstone', 'cm:pencil', 'arrow'].sort(),
    );
    for (const [key, kind] of Object.entries(LINE_KINDS)) {
      expect(html).toContain(`data-tool="${key}"`);
      expect(lineStyle(kind.type, kind.subtype, kind.closed).stroke).not.toBe(COLORS.unknown);
      expect(toolIcon(key)).not.toMatch(/NaN|undefined/);
    }
  });

  it('draws each kind into a valid file, and tells them apart again', () => {
    const store = fresh();
    const scrap = store.scrap('plan-2')!;
    for (const [key, kind] of Object.entries(LINE_KINDS)) {
      const line = addLine(store, scrap, key, [[900, 900], [950, 910], [940, 960]], kind.closed);
      expect(kindOf(line)).toBe(key);
      setLineKind(line, 'wall');
      setLineKind(line, key);
      expect(kindOf(line)).toBe(key);
    }
    expect(validateDoc(store.doc)).toEqual([]);
  });

  it('leaves types with no tool alone', () => {
    expect(kindOf({ id: 'a', type: 'contour', points: EAST })).toBeNull();
    expect(kindOf({ id: 'a', type: 'wall', subtype: 'clay', points: EAST })).toBeNull();
  });

  it('changes a type with no tool into one that has one', () => {
    const pit = { id: 'a', type: 'pit', closed: true, points: [[0, 10], [10, 10], [10, 0]] as Pt[] };
    setLineKind(pit, 'ledge');
    expect(pit).toMatchObject({ type: 'floor-step', closed: true });
    const clay = { id: 'b', type: 'wall', subtype: 'clay', points: EAST };
    setLineKind(clay, 'wall');
    expect(kindOf(clay)).toBe('wall');
    expect(clay.subtype).toBeUndefined();
  });

  it('pencil lines and arrows do not stretch the scrap box', () => {
    const store = fresh();
    const scrap = store.scrap('plan-2')!;
    const before = computeBbox(scrap);
    addLine(store, scrap, 'pencil', [[0, 0], [5, 5]], false);
    addLine(store, scrap, 'arrow', [[0, 0], [5, 5]], false);
    expect(computeBbox(scrap)).toEqual(before);
    addLine(store, scrap, 'slope', [[0, 0], [5, 5]], false);
    expect(computeBbox(scrap)!.slice(0, 2)).toEqual([0, 0]);
  });
});

describe('line symbols', () => {
  const drawn = (type: string, closed = false) => renderLine({ id: 'a', type, closed, points: EAST }, 1).split('class="hit"')[1].split('/>').slice(1).join('/>');

  it('a slope is long and short lines on the left, with no line along the top', () => {
    const ends = [...drawn('slope').matchAll(/M([\d.]+) 0L[\d.]+ (-\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]).sort((a, b) => a[0] - b[0]);
    expect(ends.slice(0, 4)).toEqual([[3, -14], [9, -7], [15, -14], [21, -7]]);
    expect(ends.length).toBe(10);
    expect(drawn('slope')).not.toContain('M0 0L60 0');
  });

  it('flowstone is whole scallops from end to end', () => {
    const d = scallopsAlong([[0, 0], [30, 0], [30, 27]], false, 10);
    expect(d.match(/A/g)!.length).toBe(6);
    expect(d.endsWith(' 30 27')).toBe(true);
    // Clockwise arcs bulge up, which is left when going east.
    expect(d).toContain(' 0 0 1 9.5 0');
    expect(scallopsAlong([[1, 1], [1, 1]], false, 10)).toBe('');
  });

  it('a breakdown wall is pieces with their ends turned to the right', () => {
    // Going east, right is down the page.
    expect(blocksAlong([[0, 0], [40, 0]], false, 20, 7)).toBe('M2 7L2 0L18 0L18 7M22 7L22 0L38 0L38 7');
    // A bend stays on the line, and the end turns with it.
    expect(blocksAlong([[0, 0], [10, 0], [10, 10]], false, 20, 7)).toBe('M2 7L2 0L10 0L10 8L3 8');
    expect(blocksAlong([[0, 0], [0, 0], [20, 0]], false, 20, 7)).toBe('M2 7L2 0L18 0L18 7');
    expect(blocksAlong([[0, 0], [20, 0], [20, 20], [0, 20]], true, 20, 5).match(/M/g)!.length).toBe(4);
    expect(blocksAlong([[1, 1], [1, 1]], false, 20, 7)).toBe('');
  });

  it('an arrow points at its last point', () => {
    expect(arrowHead(EAST, 10)).toBe('M60 0L50 -4L50 4Z');
    // A tiny last segment does not turn the head.
    expect(arrowHead([...EAST, [60, 1]], 10).startsWith('M60 1L50')).toBe(true);
    expect(drawn('arrow')).toContain('fill="#37474f"');
    expect(drawn('arrow', true)).not.toContain('fill="#37474f"');
  });
});
