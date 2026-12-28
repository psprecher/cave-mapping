import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AREA_TOOLS, AREA_TYPES, areaPatternDefs, areaTool, toolArea } from '../src/areas';
import { parseScraps, type Pt } from '../src/model';
import { renderScrap } from '../src/render';
import { addArea, addLine, areaOf, computeBbox, joinLines, outlineOf, removeItem, setAreaType, Store } from '../src/store';
import { toolIcon } from '../src/toolIcons';
import { validateDoc } from '../src/validate';

const text = readFileSync(new URL('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json', import.meta.url), 'utf8');
const fresh = () => {
  const store = new Store(parseScraps(text));
  return { store, scrap: store.scrap('plan-2')! };
};
const POOL: Pt[] = [[900.4, 900], [950, 910], [940, 960]];

describe('area types', () => {
  it('are Therion types, each with a pattern and an icon', () => {
    const schema = JSON.parse(readFileSync(new URL('../../schema/cavemap-scraps-0.1.schema.json', import.meta.url), 'utf8'));
    const therion: string[] = schema.$defs.area.properties.type.anyOf[0].enum;
    const defs = areaPatternDefs();
    for (const type of Object.keys(AREA_TYPES)) {
      expect(therion).toContain(type);
      expect(defs).toContain(`id="area-fill-${type}"`);
    }
    for (const type of AREA_TOOLS) expect(toolIcon(areaTool(type))).toContain(`url(#area-fill-${type})`);
  });

  it('have a tool for the six that Peter picked', () => {
    expect(AREA_TOOLS).toEqual(['water', 'sand', 'clay', 'pebbles', 'debris', 'bedrock']);
  });

  it('do not mix up the box selection tool with an area', () => {
    expect(toolArea('area')).toBeNull();
    expect(toolArea('area:water')).toBe('water');
  });
});

describe('areas', () => {
  it('are drawn with an outline of their own, in a valid file', () => {
    const { store, scrap } = fresh();
    const box = computeBbox(scrap);
    const { area, outline } = addArea(store, scrap, 'water', POOL);
    expect(area).toMatchObject({ type: 'water', border: [outline.id] });
    expect(outline).toMatchObject({ type: 'border', subtype: 'invisible', closed: true, points: [[900, 900], [950, 910], [940, 960]] });
    expect(outlineOf(scrap, area)).toBe(outline);
    expect(areaOf(scrap, outline)).toBe(area);
    expect(computeBbox(scrap)).toEqual(box);
    expect(validateDoc(store.doc)).toEqual([]);
  });

  it('change type, and drop a subtype', () => {
    const { store, scrap } = fresh();
    const { area } = addArea(store, scrap, 'water', POOL);
    area.subtype = 'x';
    setAreaType(area, 'sand');
    expect(area.type).toBe('sand');
    expect(area.subtype).toBeUndefined();
  });

  it('between walls have no outline of their own', () => {
    const { scrap } = fresh();
    scrap.areas = [{ id: 'a1', type: 'water', border: ['plan-2-w1'] }];
    expect(outlineOf(scrap, scrap.areas[0])).toBeNull();
    expect(areaOf(scrap, scrap.lines!.find((l) => l.id === 'plan-2-w1')!)).toBeNull();
  });

  it('never point at a line that is gone', () => {
    const { store, scrap } = fresh();
    const a = addLine(store, scrap, 'wall', [[0, 0], [10, 0]], false);
    const b = addLine(store, scrap, 'wall', [[10, 0], [10, 10]], false);
    const c = addLine(store, scrap, 'wall', [[10, 10], [0, 0]], false);
    scrap.areas = [{ id: 'a1', type: 'water', border: [a.id, b.id, c.id] }];
    joinLines(scrap, a, b);
    expect(scrap.areas[0].border).toEqual([a.id, c.id]);
    removeItem(scrap, 'lines', c.id);
    expect(scrap.areas[0].border).toEqual([a.id]);
    removeItem(scrap, 'lines', a.id);
    expect(scrap.areas).toBeUndefined();
    expect(validateDoc(store.doc)).toEqual([]);
  });

  it('show as selected with their outline', () => {
    const { store, scrap } = fresh();
    const { area, outline } = addArea(store, scrap, 'clay', POOL);
    const svg = renderScrap(scrap, { scale: 1, selected: new Set([outline.id]) });
    expect(svg).toContain(`<g class="item area selected" data-id="${area.id}" data-type="clay">`);
  });
});
