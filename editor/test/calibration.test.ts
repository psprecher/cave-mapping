import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bearing, calibrationOf, clearScale, parseLength, pxPerM, setNorthArrow, setNorthDeg, setScaleBar, setScaleLength } from '../src/calibration';
import { parseScraps } from '../src/model';
import { validateDoc } from '../src/validate';

const book37 = readFileSync(new URL('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json', import.meta.url), 'utf8');

describe('calibration', () => {
  it('measures north clockwise from page up', () => {
    expect(bearing([0, 10], [0, 0])).toBe(0);
    expect(bearing([0, 0], [10, 0])).toBe(90);
    expect(bearing([0, 0], [0, 10])).toBe(180);
    expect(bearing([0, 0], [-10, -10])).toBe(315);
  });

  it('reads bar lengths and units', () => {
    expect(parseLength('5')).toEqual({ length: 5, unit: 'm' });
    expect(parseLength('10 ft')).toEqual({ length: 10, unit: 'ft' });
    expect(parseLength("20'")).toEqual({ length: 20, unit: 'ft' });
    expect(parseLength('2,5 metres')).toEqual({ length: 2.5, unit: 'm' });
    expect(parseLength('3', 'ft')).toEqual({ length: 3, unit: 'ft' });
    expect(parseLength('five')).toBeNull();
    expect(parseLength('0 m')).toBeNull();
  });

  it('works out pixels per metre, in feet too', () => {
    expect(pxPerM({ from: [1577, 212], to: [1765, 212], length: 5, unit: 'm' })).toBe(37.6);
    expect(pxPerM({ from: [0, 0], to: [304.8, 0], length: 10, unit: 'ft' })).toBe(100);
  });

  it('fills page.calibration for the scan, and the file still validates', () => {
    const doc = parseScraps(book37);
    setNorthArrow(doc, 'scan', [100, 300], [100, 200]);
    expect(calibrationOf(doc, 'scan')).toMatchObject({ image: 'scan', north_deg: 0, north_arrow: { from: [100, 300], to: [100, 200] } });
    expect(validateDoc(doc)).toEqual([]); // north alone, no scale yet
    setScaleBar(doc, 'scan', [1577, 212], [1765, 212], 5, 'm');
    expect(calibrationOf(doc, 'scan')).toMatchObject({ px_per_m: 37.6, scale_bar: { length: 5, unit: 'm' } });
    setScaleLength(doc, 'scan', 10, 'm');
    expect(calibrationOf(doc, 'scan')!.px_per_m).toBe(18.8);
    setNorthDeg(doc, 'scan', -90);
    expect(calibrationOf(doc, 'scan')!.north_deg).toBe(270);
    expect(calibrationOf(doc, 'scan')!.north_arrow).toBeUndefined();
    setNorthDeg(doc, 'scan', null);
    expect(validateDoc(doc)).toEqual([]);
    clearScale(doc, 'scan');
    expect(calibrationOf(doc, 'scan')!.px_per_m).toBeUndefined();
    expect((doc.page!.calibration as unknown[]).length).toBe(1);
  });
});
