import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatJson } from '../src/format';
import { placementOf, placeLocalScraps, toLocal, unplacedDoc } from '../src/local';
import { parseScraps, type ScrapsDoc } from '../src/model';
import { renderDoc } from '../src/render';
import { addScrap, Store } from '../src/store';
import { validateDoc } from '../src/validate';

const text = readFileSync(new URL('../examples/local-demo.scraps.json', import.meta.url), 'utf8');
const open = () => {
  const doc = parseScraps(text);
  placeLocalScraps(doc);
  return doc;
};

describe('scraps without a scan', () => {
  it('are saved exactly as they were opened', () => {
    const doc = open();
    expect(formatJson(unplacedDoc(doc))).toBe(text);
    expect(validateDoc(unplacedDoc(doc))).toEqual([]);
  });

  it('are laid out one below the other, with y down', () => {
    const [plan, profile] = open().scraps;
    const [a, b] = [placementOf(plan)!, placementOf(profile)!];
    expect(b.sheet[1]).toBeGreaterThan(a.sheet[3]);
    const [st1, st2] = plan.stations!;
    expect(st2.at[0] - st1.at[0]).toBe(525); // 5.25 m east: right
    expect(st2.at[1] - st1.at[1]).toBe(-150); // 1.5 m north: up
    expect(plan.bbox![1]).toBeLessThan(plan.bbox![3]);
    for (const l of plan.lines!) for (const [x, y] of l.points) {
      expect(x > a.sheet[0] && x < a.sheet[2] && y > a.sheet[1] && y < a.sheet[3]).toBe(true);
    }
  });

  it('go below a scan, and feet are scaled', () => {
    const doc = parseScraps(text) as ScrapsDoc;
    doc.page = { images: [{ id: 'scan', path: 'a.jpg', width: 10, height: 2000 }] };
    doc.scraps[0].frame.unit = 'ft';
    placeLocalScraps(doc);
    expect(placementOf(doc.scraps[0])!.sheet[1]).toBeGreaterThan(2000);
    expect(placementOf(doc.scraps[0])!.scale).toBeCloseTo(30.48);
    expect(unplacedDoc(doc).scraps[0].lines).toEqual(JSON.parse(text).scraps[0].lines);
  });

  it('can be added, and keep their place through undo', () => {
    const store = new Store(open());
    const scrap = store.change(() => addScrap(store, 'plan', null));
    const p = placementOf(scrap)!;
    expect(p.sheet[1]).toBeGreaterThan(placementOf(store.doc.scraps[1])!.sheet[3]);
    expect(toLocal(p, [p.origin[0] + 100, p.origin[1] - 50])).toEqual([1, 0.5]);
    store.undo();
    expect(formatJson(unplacedDoc(store.doc))).toBe(text);
  });

  it('keep their cuts, and the spot of a cross section, through a save', () => {
    const doc = parseScraps(text);
    doc.scraps[0].cuts = [{ id: 'c1', from: [1, -1], to: [1, 2], look: 'left', section: 'xs', section_at: [2.5, 3] }];
    const before = structuredClone(doc.scraps[0].cuts);
    placeLocalScraps(doc);
    const { origin } = placementOf(doc.scraps[0])!;
    expect(doc.scraps[0].cuts[0].section_at).toEqual([origin[0] + 250, origin[1] - 300]);
    expect(unplacedDoc(doc).scraps[0].cuts).toEqual(before);
  });

  it('are drawn on a sheet with a grid', () => {
    const svg = renderDoc(open(), { scale: 1 });
    expect(svg.match(/class="sheet"/g)).toHaveLength(2);
    expect(svg).toContain('1 m squares');
  });
});
