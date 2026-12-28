import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { archiveOf, groupFiles, labelOf, newScrapsPath, openZip, separateSurveys, surveyFileFor, type FileSet } from '../src/archive';

const SURVEY = ['CI/CI.survey.json', 'CI/pages/p10.jpg', 'CI/scraps/p10.scraps.json'];
const CAVE = ['C.cave.json', 'surveys/A/A.survey.json', 'surveys/A/pages/1.jpg', 'surveys/A/scraps/1.scraps.json', 'surveys/B/B.survey.json'];

/** A stand-in for a zip on disk. */
function disk(data: Uint8Array) {
  const state = { data, modified: 1 };
  const handle = {
    getFile: async () => new File([state.data as BlobPart], 'CI.survey.zip', { lastModified: state.modified }),
    createWritable: async () => ({ write: async (d: Uint8Array) => void ((state.data = d), state.modified++), close: async () => {} }),
  };
  return { state, handle: handle as unknown as FileSystemFileHandle };
}

const zipOf = (names: string[]) => zipSync(Object.fromEntries(names.map((n) => [n, strToU8(`<${n}>`)])));

describe('archive layout', () => {
  it('tells survey and cave archives from other folders', () => {
    expect(archiveOf(SURVEY)).toEqual({ kind: 'survey', id: 'CI', prefix: 'CI/' });
    expect(archiveOf(SURVEY.map((p) => p.slice(3)))).toEqual({ kind: 'survey', id: 'CI', prefix: '' });
    expect(archiveOf(CAVE)).toEqual({ kind: 'cave', id: 'C', prefix: '' });
    expect(archiveOf(['a/A.survey.json', 'b/B.survey.json'])).toBeNull();
    expect(archiveOf(['p10.jpg', 'p10.scraps.json'])).toBeNull();
  });

  it('shortens names in the list', () => {
    expect(labelOf('CI/scraps/p10.scraps.json')).toBe('p10');
    expect(labelOf('CI/pages/p10.jpg')).toBe('p10.jpg');
    expect(labelOf('surveys/A/A.survey.json')).toBe('A');
  });

  it('groups the files by kind, and by survey in a cave', () => {
    expect(groupFiles(SURVEY)).toEqual([{ dir: '', surveys: ['CI/CI.survey.json'], scraps: ['CI/scraps/p10.scraps.json'], scans: ['CI/pages/p10.jpg'] }]);
    expect(groupFiles([...CAVE, 'loose.png'])).toEqual([
      { dir: 'surveys/A/', surveys: ['surveys/A/A.survey.json'], scraps: ['surveys/A/scraps/1.scraps.json'], scans: ['surveys/A/pages/1.jpg'] },
      { dir: 'surveys/B/', surveys: ['surveys/B/B.survey.json'], scraps: [], scans: [] },
      { dir: '', surveys: [], scraps: [], scans: ['loose.png'] },
    ]);
  });

  it('groups separate surveys that are not in a cave', () => {
    const paths = CAVE.slice(1);
    expect(separateSurveys(paths)).toEqual(['surveys/A/A.survey.json', 'surveys/B/B.survey.json']);
    expect(groupFiles(paths)).toEqual(groupFiles(CAVE));
    expect(separateSurveys(SURVEY)).toEqual([]);
    expect(separateSurveys(['imports/x.survey.json', 'y.survey.json'])).toEqual([]);
  });

  it('finds the survey file of a sketch or scan', () => {
    expect(surveyFileFor(SURVEY, 'CI/scraps/p10.scraps.json')).toBe('CI/CI.survey.json');
    expect(surveyFileFor(CAVE, 'surveys/A/pages/1.jpg')).toBe('surveys/A/A.survey.json');
    expect(surveyFileFor(CAVE, 'scraps/x.scraps.json')).toBeNull();
    // A TopoDroid import: the survey file is beside the scraps files, not an archive.
    expect(surveyFileFor(['x.survey.json', 'x.scraps.json'], 'x.scraps.json')).toBeNull();
  });

  it('puts a new sketch in scraps/, or next to a loose scan', async () => {
    const files = (paths: string[]) => ({ paths, read: async (p: string) => (paths.includes(p) ? new File([], p) : null) }) as unknown as FileSet;
    expect(await newScrapsPath(files(SURVEY), 'CI/pages/p11.jpg', 'p11')).toEqual({ path: 'CI/scraps/p11.scraps.json', image: '../pages/p11.jpg' });
    expect(await newScrapsPath(files(SURVEY), 'CI/pages/p10.jpg', 'p10')).toEqual({ path: 'CI/scraps/p10-2.scraps.json', image: '../pages/p10.jpg' });
    expect(await newScrapsPath(files(['a/p.jpg']), 'a/p.jpg', 'p')).toEqual({ path: 'a/p.scraps.json', image: 'p.jpg' });
  });
});

describe('zip', () => {
  it('saves in place and keeps the other files', async () => {
    const { state, handle } = disk(zipOf([...SURVEY, 'CI/sources/a.zip', 'CI/.hidden.jpg']));
    const zip = await openZip(await handle.getFile(), handle, async () => false);
    expect(zip.paths).toEqual(SURVEY);
    expect(await (await zip.read('CI/pages/p10.jpg'))!.text()).toBe('<CI/pages/p10.jpg>');
    expect(await zip.read('CI/none.jpg')).toBeNull();
    for (const text of ['one', 'two']) {
      expect(await zip.write(new Map([['CI/scraps/new.scraps.json', text]]))).toBe('saved');
      const after = unzipSync(state.data);
      expect(strFromU8(after['CI/scraps/new.scraps.json'])).toBe(text);
      expect(strFromU8(after['CI/sources/a.zip'])).toBe('<CI/sources/a.zip>');
      expect(Object.keys(after)).toHaveLength(6);
    }
    expect(zip.paths).toContain('CI/scraps/new.scraps.json');
  });

  it('asks before replacing a zip that changed on disk', async () => {
    const { state, handle } = disk(zipOf(SURVEY));
    let replace = false;
    const zip = await openZip(await handle.getFile(), handle, async () => replace);
    state.modified = 99;
    const before = state.data;
    await expect(zip.write(new Map([['CI/scraps/p10.scraps.json', 'x']]))).rejects.toThrow('Cancelled');
    expect(state.data).toBe(before);
    expect(await (await zip.read('CI/scraps/p10.scraps.json'))!.text()).toBe('<CI/scraps/p10.scraps.json>');
    replace = true;
    expect(await zip.write(new Map([['CI/scraps/p10.scraps.json', 'x']]))).toBe('saved');
  });

  it('refuses a file that is not a zip', async () => {
    await expect(openZip(new File(['nope'], 'x.zip'), null, async () => true)).rejects.toThrow('x.zip could not be read');
  });
});
