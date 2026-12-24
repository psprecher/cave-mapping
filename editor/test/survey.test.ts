import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatJson } from '../src/format';
import { parseScraps } from '../src/model';
import { Store } from '../src/store';
import { addShot, missing, normBox, parseReading, removeShot, renderShots, setShotField, shot, shotSummary, surveyOf } from '../src/survey';
import { validateDoc } from '../src/validate';

// Book 37 without its shots, to add them from scratch.
const book37 = JSON.stringify({ ...JSON.parse(readFileSync(new URL('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json', import.meta.url), 'utf8')), survey: null });

describe('survey shots', () => {
  it('reads numbers as written in survey notes', () => {
    expect(parseReading('+23')).toEqual({ value: 23, approx: false });
    expect(parseReading('−3,5')).toEqual({ value: -3.5, approx: false });
    expect(parseReading('6,62')).toEqual({ value: 6.62, approx: false });
    expect(parseReading('≈3m')).toEqual({ value: 3, approx: true });
    expect(parseReading('~ 3')).toEqual({ value: 3, approx: true });
    expect(parseReading('-')).toEqual({ value: null, approx: false });
    expect(parseReading('')).toEqual({ value: null, approx: false });
    expect(parseReading('12a')).toBeNull();
  });

  it('boxes a shot, fills it in and validates', () => {
    const store = new Store(parseScraps(book37));
    const image = store.doc.page!.images![0].id;
    const a = store.change(() => addShot(store, image, normBox([700, 300], [100, 260])));
    expect(a).toMatchObject({ id: 'shot-1', from: '', source: { image, bbox: [100, 260, 700, 300] }, meta: { origin: 'page' } });
    const doc = store.doc;
    expect(setShotField(doc, a, 'from', 'CI124')).toBeNull();
    expect(setShotField(doc, a, 'to', '125')).toBeNull(); // takes the letters of the other station
    expect(setShotField(doc, a, 'length', '8,10')).toBeNull();
    expect(setShotField(doc, a, 'azimuth', '134')).toBeNull();
    expect(setShotField(doc, a, 'inclination', '+23')).toBeNull();
    expect(setShotField(doc, a, 'comment', ' Dive line at sump ')).toBeNull();
    expect(a).toMatchObject({ from: 'CI124', to: 'CI125', length: 8.1, azimuth: 134, inclination: 23, comment: 'Dive line at sump' });
    expect(missing(a)).toEqual([]);
    expect(shotSummary(a, surveyOf(doc)!.units)).toBe('CI124 → CI125  8.1 m  134°  +23°');

    // The next box guesses the stations from the shot before.
    const b = store.change(() => addShot(store, image, [100, 300, 700, 340]));
    expect(b).toMatchObject({ id: 'shot-2', from: 'CI125', to: 'CI126' });
    expect(setShotField(doc, b, 'length', '≈3')).toBeNull();
    expect(b.flags).toEqual(['approximate']);
    expect(setShotField(doc, b, 'length', '3.2')).toBeNull();
    expect(b.flags).toBeUndefined();
    expect(setShotField(doc, b, 'length', '-1')).toMatch(/negative/);
    expect(setShotField(doc, b, 'azimuth', 'abc')).toMatch(/not a number/);
    expect(missing(b)).toEqual(['azimuth', 'inclination']);
    // A vertical shot needs no azimuth.
    setShotField(doc, b, 'inclination', '-90');
    expect(missing(b)).toEqual([]);

    expect(validateDoc(doc)).toEqual([]);
    const again = parseScraps(formatJson(doc));
    expect(again.survey).toEqual(doc.survey);
    expect(renderShots(surveyOf(doc), image, 1, new Set(['shot-1']))).toContain('class="item shot selected" data-id="shot-1"');

    store.change(() => removeShot(store.doc, 'shot-1'));
    expect(shot(store.doc, 'shot-1')).toBeNull();
    store.undo();
    expect(shot(store.doc, 'shot-1')).not.toBeNull();
    // Ids are not reused.
    const c = store.change(() => addShot(store, image, [0, 0, 10, 10]));
    expect(c.id).toBe('shot-3');
  });

  it('reads the Book 37 sample shots', () => {
    const doc = parseScraps(readFileSync(new URL('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json', import.meta.url), 'utf8'));
    const sv = surveyOf(doc)!;
    expect(sv.shots).toHaveLength(22);
    expect(shotSummary(sv.shots[6], sv.units)).toBe('CI127 → CI128  4.75 m  99.5°  +33°  ←');
    expect(validateDoc(doc)).toEqual([]);
  });

  it('flags a shot on an unknown scan', () => {
    const store = new Store(parseScraps(book37));
    store.change(() => addShot(store, 'nope', [0, 0, 10, 10]));
    expect(validateDoc(store.doc)).toEqual(["survey.shots[0].source: unknown image 'nope'"]);
  });
});
