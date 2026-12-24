import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseScraps } from '../src/model';
import { renderStation } from '../src/render';
import { addStation, namePrefix, nextLabel, station, stationName, Store } from '../src/store';
import { validateDoc } from '../src/validate';

const book37 = readFileSync(new URL('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json', import.meta.url), 'utf8');

describe('stations', () => {
  it('fills in the letters left out of a written number', () => {
    expect(namePrefix('CI127')).toBe('CI');
    expect(namePrefix('LA12b')).toBe('LA');
    expect(namePrefix('127')).toBe('');
    expect(stationName('128', 'CI')).toBe('CI128');
    expect(stationName('LA3', 'CI')).toBe('LA3');
    expect(stationName('sump', 'CI')).toBe('sump');
  });

  it('suggests the next number', () => {
    expect(nextLabel('127')).toBe('128');
    expect(nextLabel('CI129')).toBe('CI130');
    expect(nextLabel('sump')).toBe('');
    expect(nextLabel(undefined)).toBe('');
  });

  it('adds a station that validates and undoes', () => {
    const store = new Store(parseScraps(book37));
    const plan = store.scrap('plan-1')!;
    const st = store.change(() => addStation(store, plan, [100.6, 200.2], [120, 180], '123', 'CI123'));
    expect(st).toMatchObject({ id: 'plan-1-st10', name: 'CI123', at: [101, 200], label_at: [120, 180], label_text: '123', meta: { origin: 'manual' } });
    expect(station(store, st.id)!.scrap).toBe(plan);
    expect(validateDoc(store.doc)).toEqual([]);
    const bare = store.change(() => addStation(store, plan, [10, 10], null, '124', 'CI124'));
    expect(bare.label_at).toBeUndefined();
    store.undo();
    store.undo();
    expect(store.scrap('plan-1')!.stations ?? []).toHaveLength(9); // the Book 37 stations
  });

  it('centres the label on label_at', () => {
    const svg = renderStation({ id: 's', name: 'CI1', at: [0, 0], label_at: [20, 0], label_text: '1' }, 1);
    expect(svg).toContain('text-anchor="middle"');
    expect(renderStation({ id: 's', name: 'CI1', at: [0, 0] }, 1)).not.toContain('text-anchor');
  });
});
