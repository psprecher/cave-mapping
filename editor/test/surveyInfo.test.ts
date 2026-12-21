import { describe, expect, it } from 'vitest';
import type { ScrapsDoc } from '../src/model';
import { editInfo, formatTeam, infoOf, parseDate, parseTeam } from '../src/survey';
import { validateDoc } from '../src/validate';

describe('survey info', () => {
  it('reads dates as written, month first', () => {
    expect(parseDate('5/29/95')).toBe('1995-05-29');
    expect(parseDate('05/29/2024')).toBe('2024-05-29');
    expect(parseDate('3/24')).toBe('2024-03');
    expect(parseDate('1995-5-9')).toBe('1995-05-09');
    expect(parseDate('1995.05')).toBe('1995-05');
    expect(parseDate('1995')).toBe('1995');
    expect(parseDate(' ')).toBe('');
    expect(parseDate('29/5/95')).toBeNull();
    expect(parseDate('May 1995')).toBeNull();
  });

  it('reads the team, roles first or last, abbreviated', () => {
    expect(parseTeam('SK: B. Luke\nInst: C. Sawas\nCh: J. Horton')).toEqual([
      { name: 'B. Luke', roles: ['sketch'] },
      { name: 'C. Sawas', roles: ['instruments'] },
      { name: 'J. Horton', roles: ['tape'] },
    ]);
    expect(parseTeam('A. Bee: inst, bk; C. Dee (sk)\nE. Eff')).toEqual([
      { name: 'A. Bee', roles: ['instruments', 'book'] },
      { name: 'C. Dee', roles: ['sketch'] },
      { name: 'E. Eff' },
    ]);
    expect(formatTeam(parseTeam('SK: B. Luke\nE. Eff'))).toBe('B. Luke: sketch\nE. Eff');
  });

  it('keeps one survey_info per file, dropped when emptied', () => {
    const doc = { format: 'cavemap-scraps', version: '0.1', page: { id: 'p', images: [{ id: 'scan', path: 'p.jpg', width: 10, height: 10 }] }, scraps: [] } as ScrapsDoc;
    editInfo(doc, (i) => {
      i.title = 'Calenturas: Knee Print Passage';
      i.date = '1995-05-29';
      i.team = parseTeam('SK: B. Luke');
      i.source = { image: 'scan', bbox: [300, 160, 1460, 400] };
    });
    expect(infoOf(doc)).toMatchObject({ title: 'Calenturas: Knee Print Passage', meta: { origin: 'page' } });
    expect(validateDoc(doc)).toEqual([]);
    editInfo(doc, (i) => (i.source = { image: 'other' }));
    expect(validateDoc(doc)).toEqual(["survey_info.source: unknown image 'other'"]);
    editInfo(doc, (i) => {
      delete i.title;
      delete i.date;
      delete i.team;
      delete i.source;
    });
    expect(doc.survey_info).toBeUndefined();
    doc.survey_info = { date: '5/29/95' };
    expect(validateDoc(doc)[0]).toMatch(/survey_info\/date/);
  });
});
