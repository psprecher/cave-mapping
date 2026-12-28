import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseScraps } from '../src/model';
import { POINT_TOOLS, POINT_TYPES } from '../src/points';
import { renderPoint } from '../src/render';
import { addPoint, computeBbox, setOrientation, setPointType, Store } from '../src/store';
import { validateDoc } from '../src/validate';

const book37 = readFileSync(new URL('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json', import.meta.url), 'utf8');
const schema = JSON.parse(readFileSync(new URL('../../schema/cavemap-scraps-0.1.schema.json', import.meta.url), 'utf8'));
const allowed: string[] = schema.$defs.point.properties.type.anyOf[0].enum;

describe('point types', () => {
  it('offers a tool only for types it can draw', () => {
    const tools = Object.values(POINT_TOOLS).flat();
    expect(tools).toHaveLength(15);
    expect(tools.filter((t) => !POINT_TYPES[t]?.glyph)).toEqual([]);
  });

  it('draws every Therion point type but the ones with a tool or no symbol of their own', () => {
    const left = allowed.filter((t) => !POINT_TYPES[t]);
    // borehole is newer than the Therion 6.2 that Ubuntu ships, which stops on it.
    expect(left.sort()).toEqual(['borehole', 'dimensions', 'extra', 'label', 'map-connection', 'section', 'station', 'station-name']);
    expect(Object.keys(POINT_TYPES).filter((t) => !allowed.includes(t))).toEqual([]);
  });

  it('has its own symbol for each type, or shows its text', () => {
    expect(POINT_TYPES.mud.glyph).toBe(POINT_TYPES.clay.glyph); // one symbol for both
    const glyphs = Object.entries(POINT_TYPES).filter(([id, t]) => !t.text && id !== 'mud').map(([, t]) => t.glyph);
    expect(glyphs.every(Boolean)).toBe(true);
    expect(new Set(glyphs).size).toBe(glyphs.length);
  });
});

describe('placing points', () => {
  it('adds a point of every type, and the file validates', () => {
    const store = new Store(parseScraps(book37));
    const plan = store.scrap('plan-3')!;
    for (const type of Object.values(POINT_TOOLS).flat()) {
      const p = store.change(() => addPoint(store, plan, type, [10.4, 20.6], 90));
      expect(p).toMatchObject({ type, at: [10, 21], orientation_deg: 90, meta: { origin: 'manual' } });
      expect(p.id).toMatch(/^plan-3-p\d+$/);
    }
    expect(validateDoc(store.doc)).toEqual([]);
  });

  it('counts symbols in the scrap box, but not text', () => {
    const store = new Store(parseScraps(book37));
    const plan = store.scrap('plan-3')!;
    plan.points = [];
    const before = computeBbox(plan);
    plan.points = [{ id: 'h', type: 'height', at: [0, 0], text: '5' }];
    expect(computeBbox(plan)).toEqual(before);
    addPoint(store, plan, 'clay', [0, 0]);
    expect(computeBbox(plan)!.slice(0, 2)).toEqual([0, 0]);
  });

  it('keeps the angle within 0 to 359, and leaves out up', () => {
    const p = { id: 'x', type: 'gradient', at: [0, 0] as [number, number] };
    setOrientation(p, -90.2);
    expect(p).toMatchObject({ orientation_deg: 270 });
    setOrientation(p, 360);
    expect(p).not.toHaveProperty('orientation_deg');
  });

  it('drops a subtype that the new type does not have', () => {
    const p = { id: 'x', type: 'air-draught', subtype: 'winter', at: [0, 0] as [number, number] };
    setPointType(p, 'water-flow');
    expect(p).not.toHaveProperty('subtype');
  });

  it('draws symbols larger and smaller by size', () => {
    const at: [number, number] = [0, 0];
    expect(renderPoint({ id: 'x', type: 'clay', at, size: 'xl' }, 1)).toContain('scale(2.8)');
    expect(renderPoint({ id: 'x', type: 'clay', at }, 1)).toContain('scale(1.4)');
  });
});

describe('written values', () => {
  const parse = (type: string, s: string) => POINT_TYPES[type].text!.parse(s);
  it.each([
    ['height', '+5', '+5'],
    ['height', ' 40?  ft ', '40? ft'],
    ['height', '-?', '-?'],
    ['height', 'tall', null],
    ['passage-height', '+2 -1', '+2 -1'],
    ['passage-height', '3?', null],
    ['altitude', 'fix 1300 m', 'fix 1300 m'],
    ['date', '5/29/95', '1995-05-29'],
    ['date', 'May', null],
    ['remark', ' ', null],
  ])('%s: %s', (type, typed, stored) => expect(parse(type, typed)).toBe(stored));
});
