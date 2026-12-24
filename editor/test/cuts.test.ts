import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseScraps } from '../src/model';
import { addCut, addLine, cut, flipCut, moveCutEnd, sectionScraps, sideOf, Store } from '../src/store';
import { validateDoc } from '../src/validate';

const book37 = readFileSync(new URL('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json', import.meta.url), 'utf8');
const fresh = () => new Store(parseScraps(book37));
const planOf = (store: Store) => store.doc.scraps.find((s) => s.projection === 'plan')!;

describe('cross-section cuts', () => {
  it('picks the look side from the third click (left of from->to on a y-down page)', () => {
    // Going right along the page, left is up (smaller y).
    expect(sideOf([0, 0], [10, 0], [5, -3])).toBe('left');
    expect(sideOf([0, 0], [10, 0], [5, 3])).toBe('right');
    // Going down the page, left is towards larger x.
    expect(sideOf([0, 0], [0, 10], [4, 5])).toBe('left');
  });

  it('adds a cut with a new linked cross-section scrap sharing its number', () => {
    const store = fresh();
    const plan = planOf(store);
    const before = sectionScraps(store.doc).length;
    const imageId = store.doc.page!.images![0].id;
    const { cut: c, section } = store.change(() => addCut(store, plan, [100.4, 200], [180, 210.6], 'right', imageId));
    expect(c.id).toBe('cut-9');
    expect(section.id).toBe('xs-9');
    expect(c).toMatchObject({ from: [100, 200], to: [180, 211], look: 'right', section: 'xs-9', meta: { origin: 'manual' } });
    expect(section).toMatchObject({ projection: 'cross-section', frame: { kind: 'image', image: imageId } });
    expect(sectionScraps(store.doc).length).toBe(before + 1);
    expect(cut(store, 'cut-9')!.scrap).toBe(plan);
    // With its outline drawn, the file still validates (cut.section points at a cross section).
    store.change(() => addLine(store, section, 'wall', [[100, 300], [140, 290], [150, 330]], true));
    expect(validateDoc(store.doc)).toEqual([]);
    store.undo();
    store.undo();
    expect(store.scrap('xs-9')).toBeUndefined();
    expect(cut(store, 'cut-9')).toBeNull();
  });

  it('never reuses a number, even after the cut is undone', () => {
    const store = fresh();
    store.change(() => addCut(store, planOf(store), [0, 0], [10, 0], 'left', null));
    store.undo();
    const { cut: c } = store.change(() => addCut(store, planOf(store), [0, 0], [10, 0], 'left', null));
    expect(c.id).toBe('cut-10');
  });

  it('editing a cut drops the traced tick and makes it manual', () => {
    const store = fresh();
    const found = cut(store, 'cut-1')!;
    expect(found.cut.tick).toBeDefined();
    flipCut(found.cut);
    expect(found.cut.look).toBe('right');
    expect(found.cut.tick).toBeUndefined();
    moveCutEnd(found.cut, 'to', [1730.6, 948.2]);
    expect(found.cut.to).toEqual([1731, 948]);
    expect(found.cut.meta).toMatchObject({ origin: 'manual', tool: 'editor/0.1', review: 'confirmed' });
  });
});
