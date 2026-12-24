import { readdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatJson } from '../src/format';
import { linePlots } from '../src/linePlot';
import type { SurveyEntry } from '../src/surveyFile';
import { allSurveys, isSurveyText, parseSurveyDoc, readTeam, setField, touchSurvey } from '../src/surveyDoc';
import { validateSurvey } from '../src/validate';

const units = { length: 'm', azimuth: 'deg', inclination: 'deg' };
const entry = (more: object = {}): SurveyEntry => ({ id: 'A', units, shots: [], ...more });
const file = (...surveys: SurveyEntry[]) => JSON.stringify({ format: 'cavemap-survey', version: '0.1', surveys });

describe('survey files', () => {
  it('are told apart from scraps files, and refused when they cannot be read', () => {
    expect(isSurveyText(file(entry()))).toBe(true);
    expect(isSurveyText('{"format": "cavemap-scraps"}')).toBe(false);
    expect(isSurveyText('nonsense')).toBe(false);
    expect(() => parseSurveyDoc(file())).toThrow(/no surveys/);
    expect(() => parseSurveyDoc(file(entry()).replace('0.1', '0.9'))).toThrow(/0.9/);
  });

  it('list nested surveys by their Therion names', () => {
    const doc = parseSurveyDoc(file(entry({ surveys: [entry({ id: 'B' })] }), entry({ id: 'C' })));
    expect(allSurveys(doc).map((s) => s.name)).toEqual(['A', 'B.A', 'C']);
  });

  it('put a new field in its usual place', () => {
    const sv: SurveyEntry = { id: 'A', title: 'T', units, shots: [], lrud: [] };
    setField(sv, 'date', '1995');
    setField(sv, 'declination', { value: 2 });
    setField(sv, 'title', 'U');
    touchSurvey(sv);
    expect(Object.keys(sv)).toEqual(['id', 'title', 'date', 'meta', 'units', 'declination', 'shots', 'lrud']);
    setField(sv, 'date', undefined);
    expect('date' in sv).toBe(false);
    expect(validateSurvey(JSON.parse(file(sv)))).toEqual([]);
  });

  it('keep what else is known about the team', () => {
    expect(readTeam('B. Luke: sketch\nNew', [{ name: 'B. Luke', roles: ['tape'], 'x-club': 'NSS' }])).toEqual([{ name: 'B. Luke', roles: ['sketch'], 'x-club': 'NSS' }, { name: 'New' }]);
    expect(readTeam(' ', [{ name: 'B' }])).toBeUndefined();
  });

  it('are checked like tools/cavemap/validate.py does', () => {
    const doc = parseSurveyDoc(file(entry({ shots: [{ id: 's', from: '1', to: '2' }, { id: 's', from: '2' }], stations: [{ name: '9' }] })));
    expect(validateSurvey(doc)).toEqual(["surveys[0].shots[1]: id 's' already used at surveys[0].shots[0]", "surveys[0].stations[0]: no shot reaches station '9'"]);
    expect(validateSurvey(parseSurveyDoc(file(entry({ date: 'May' }))))[0]).toMatch(/surveys\/0\/date/);
  });
});

describe('the Book 37 survey', () => {
  const samples = resolve(import.meta.dirname, '../../samples');
  const path = (readdirSync(samples, { recursive: true }) as string[]).find((f) => /survey\.json$/.test(basename(f)) && isSurveyText(readFileSync(resolve(samples, f), 'utf8')));

  it.skipIf(!path)('is saved byte for byte, passes the checks and plots', () => {
    const text = readFileSync(resolve(samples, path!), 'utf8');
    const doc = parseSurveyDoc(text);
    expect(formatJson(doc)).toBe(text);
    expect(validateSurvey(doc)).toEqual([]);
    const { stats, problems } = linePlots(doc.surveys[0]);
    expect(stats.legs).toBeGreaterThan(15);
    expect(problems.join()).not.toMatch(/not connected/);
  });
});
