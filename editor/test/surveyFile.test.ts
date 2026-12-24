import { describe, expect, it } from 'vitest';
import type { ScrapsDoc } from '../src/model';
import type { Shot } from '../src/survey';
import { pageRecord, parseSurveyFile, syncSurvey, type SurveyEntry } from '../src/surveyFile';

const shot = (id: string, from: string, to: string | undefined, length: number, more: Partial<Shot> = {}): Shot => ({ id, from, ...(to && { to }), length, azimuth: 10, inclination: 0, ...more });
const page = (shots: Shot[], info?: object): ScrapsDoc =>
  ({ format: 'cavemap-scraps', version: '0.1', scraps: [], survey: { units: { length: 'm', angle: 'deg' }, shots }, survey_info: info }) as ScrapsDoc;
const survey = (shots: Shot[], more = {}): SurveyEntry => ({ id: 'S', units: { length: 'm', azimuth: 'deg', inclination: 'deg' }, shots: structuredClone(shots), ...more });

const A = shot('s1', 'C1', 'C2', 5);
const B = shot('s2', 'C2', 'C3', 6);

describe('syncSurvey', () => {
  it('leaves the survey file alone when nothing changed', () => {
    const s = survey([A, B]);
    expect(syncSurvey(s, pageRecord(page([A, B])), page([A, B]), 'p')).toEqual({ changed: false, notes: [] });
    expect(s.shots).toEqual([A, B]);
  });

  it('adds new shots, without their place on the page', () => {
    const s = survey([A, shot('s2', 'X1', 'X2', 1)]);
    const splay = shot('s3', 'C2', undefined, 2, { flags: ['splay'] });
    const result = syncSurvey(s, pageRecord(page([A])), page([A, { ...B, source: { image: 'scan' } }, splay]), 'p10');
    expect(result.notes).toEqual(['2 shots added to the survey file.']);
    expect(s.shots.slice(2)).toEqual([{ ...B, id: 'p10_s2' }, splay]);
  });

  it('passes on a correction, but does not overrule another reading', () => {
    const fixed = { ...A, length: 5.5, to: 'C9' };
    const s = survey([{ ...A, id: 'other' }, { ...B, length: 6.2 }]);
    const result = syncSurvey(s, pageRecord(page([A, B])), page([fixed, { ...B, azimuth: 11 }]), 'p');
    expect(s.shots).toEqual([{ ...fixed, id: 'other' }, { ...B, length: 6.2 }]);
    expect(result.notes).toEqual(['1 shot changed in the survey file.', 'The survey file has another reading for C2 to C3, and was left as it is.']);
  });

  it('knows a leg measured the other way', () => {
    const s = survey([shot('x', 'C2', 'C1', 5)]);
    expect(syncSurvey(s, pageRecord(page([])), page([A]), 'p').changed).toBe(false);
  });

  it('keeps shots deleted from the page', () => {
    const s = survey([A, B]);
    const result = syncSurvey(s, pageRecord(page([A, B])), page([A]), 'p');
    expect(result).toEqual({ changed: false, notes: ['1 shot deleted here is still in the survey file.'] });
    expect(s.shots).toHaveLength(2);
  });

  it('passes on a confirmed review without counting it as a change', () => {
    const before = { ...A, meta: { review: 'unreviewed' as const } };
    const s = survey([before]);
    const result = syncSurvey(s, pageRecord(page([before])), page([{ ...A, meta: { review: 'confirmed' } }]), 'p');
    expect(result).toEqual({ changed: true, notes: [] });
    expect(s.shots[0].meta).toEqual({ review: 'confirmed' });
  });

  it('passes on survey info that was the same', () => {
    const s = survey([], { title: 'Old', date: '1995' });
    syncSurvey(s, pageRecord(page([], { title: 'Old', date: '1994' })), page([], { title: 'New', date: '1996', notes: 'Wet' }), 'p');
    expect(s).toMatchObject({ title: 'New', date: '1995', notes: 'Wet' });
  });

  it('does not mix units', () => {
    const s = survey([], { units: { length: 'ft', azimuth: 'deg', inclination: 'deg' } });
    expect(syncSurvey(s, pageRecord(page([])), page([A]), 'p').notes[0]).toMatch(/different units/);
    expect(s.shots).toEqual([]);
  });
});

it('reads only survey files with one survey', () => {
  expect(parseSurveyFile(JSON.stringify({ format: 'cavemap-survey', surveys: [survey([A])] })).survey.id).toBe('S');
  expect(() => parseSurveyFile('{"format":"cavemap-survey","surveys":[]}')).toThrow();
});
