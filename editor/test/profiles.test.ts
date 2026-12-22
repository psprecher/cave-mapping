import { describe, expect, it } from 'vitest';
import type { ScrapsDoc } from '../src/model';
import { directionArrow, renderDoc } from '../src/render';
import { addScrap, setProjection, setDirection, Store } from '../src/store';
import { setExtend, shotSummary, type Shot } from '../src/survey';
import { validateDoc } from '../src/validate';

const empty = (): ScrapsDoc => ({
  format: 'cavemap-scraps',
  version: '0.1',
  page: { id: 'p', images: [{ id: 'scan', path: 'p.jpg', width: 1000, height: 800 }] },
  scraps: [],
});

describe('profile scraps', () => {
  it('adds an extended profile that validates, with its up direction', () => {
    const store = new Store(empty());
    const scrap = addScrap(store, 'extended', 'scan');
    expect(scrap.id).toBe('extended-1');
    setDirection(scrap, -90);
    expect(scrap.up_deg).toBe(270);
    expect(validateDoc(store.doc)).toEqual([]);
  });

  it('drops up when the scrap stops being a profile', () => {
    const store = new Store(empty());
    const scrap = addScrap(store, 'extended', 'scan');
    setDirection(scrap, 90);
    setProjection(scrap, 'elevation');
    expect(scrap.up_deg).toBe(90);
    setProjection(scrap, 'plan');
    expect('up_deg' in scrap).toBe(false);
  });

  it("sets and clears a plan's own north, and drops it when the scrap stops being a plan", () => {
    const store = new Store(empty());
    const scrap = addScrap(store, 'plan', 'scan');
    setDirection(scrap, 0.7);
    expect(scrap.north_deg).toBe(0.7);
    expect('up_deg' in scrap).toBe(false);
    expect(validateDoc(store.doc)).toEqual([]);
    setDirection(scrap, null);
    expect('north_deg' in scrap).toBe(false);
    setDirection(scrap, 359.99);
    expect(scrap.north_deg).toBe(0);
    setProjection(scrap, 'extended');
    expect('north_deg' in scrap).toBe(false);
  });

  it('draws up on profiles, and north on plans that have their own', () => {
    const doc = empty();
    const base = { frame: { kind: 'image' as const, image: 'scan' }, bbox: [10, 10, 90, 90] as [number, number, number, number] };
    doc.scraps = [{ id: 'plan-1', projection: 'plan', ...base }];
    expect(renderDoc(doc, { scale: 1, showBoxes: true })).not.toContain('direction-arrow');
    doc.scraps = [{ id: 'plan-1', projection: 'plan', north_deg: 0.7, ...base }];
    expect(renderDoc(doc, { scale: 1, showBoxes: true })).toContain('N 0.7°');
    doc.scraps = [{ id: 'extended-1', projection: 'extended', up_deg: 90, ...base }];
    expect(renderDoc(doc, { scale: 1, showBoxes: true })).toContain('Up 90°');
  });

  it('points the arrow clockwise from page up', () => {
    expect(directionArrow([50, 50], 0)).toContain('M50 62L50 38');
    expect(directionArrow([50, 50], 90)).toContain('M38 50L62 50');
  });
});

describe('shot direction in the profile', () => {
  it('is set, shown in the list and cleared', () => {
    const s: Shot = { id: 's', from: 'CI124', to: 'CI125', length: 8.1, azimuth: 134, inclination: 23 };
    setExtend(s, 'right');
    expect(shotSummary(s, { length: 'm', angle: 'deg' })).toBe('CI124 → CI125  8.1 m  134°  +23°  →');
    const doc = empty();
    doc.survey = { units: { length: 'm', angle: 'deg' }, shots: [s] };
    expect(validateDoc(doc)).toEqual([]);
    setExtend(s, '');
    expect('extend' in s).toBe(false);
  });
});
