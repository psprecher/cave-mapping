import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser test
import { fakeGitHub } from '../e2e/fakeGitHub.mjs';
import { openGitHub, parseRepo, type Conflict } from '../src/github';

const FILES = { 'README.md': 'hi', 'C/C.cave.json': '{}', 'C/surveys/A/A.survey.json': 'A1', 'C/surveys/A/scraps/1.scraps.json': 'one', '.github/x.survey.json': 'no' };
const SKETCH = 'C/surveys/A/scraps/1.scraps.json';
const SURVEY = 'C/surveys/A/A.survey.json';

async function setup(answer = false, token = 'key') {
  const gh = fakeGitHub('o/r', FILES);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = Object.fromEntries(Object.entries(init.headers as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const r = gh.handle(init.method ?? 'GET', url, headers, init.body);
    return new Response(r.body, { status: r.status });
  });
  const asked: Conflict[] = [];
  const open = () => openGitHub('o/r', token, async (c) => (asked.push(c), answer));
  return { gh, asked, open };
}
afterEach(() => (vi.unstubAllGlobals(), vi.useRealTimers()));

describe('repository names', () => {
  it('takes a name or an address', () => {
    for (const s of ['o/r-1.x', ' https://github.com/o/r-1.x ', 'github.com/o/r-1.x.git', 'https://github.com/o/r-1.x/tree/main/C']) expect(parseRepo(s)).toBe('o/r-1.x');
    for (const s of ['', 'o', 'https://example.com/o/r', 'o/..', 'o/r?x']) expect(parseRepo(s)).toBeNull();
  });
});

describe('a repository as files', () => {
  it('lists and reads the files the editor can open', async () => {
    const { open } = await setup();
    const set = await open();
    expect(set.paths).toEqual(['C/C.cave.json', SURVEY, SKETCH]);
    expect(await (await set.read(SKETCH))!.text()).toBe('one');
    expect(await set.read('C/none.json')).toBeNull();
  });

  it('saves several files as one commit, and nothing when nothing changed', async () => {
    const { gh, asked, open } = await setup();
    const set = await open();
    await set.read(SKETCH);
    await set.read(SURVEY);
    await set.write(new Map([[SURVEY, 'A2'], [SKETCH, 'two']]));
    expect([gh.read(SKETCH), gh.read(SURVEY), gh.read('README.md')]).toEqual(['two', 'A2', 'hi']);
    expect(gh.commits.map((c: { message: string }) => c.message)).toEqual(['Start', 'Update A.survey and 1.scraps']);
    await set.write(new Map([[SKETCH, 'two']]));
    expect(gh.commits).toHaveLength(2);
    await set.write(new Map([[SKETCH, 'three'], ['C/surveys/A/scraps/2.scraps.json', 'new']]));
    expect(set.paths).toContain('C/surveys/A/scraps/2.scraps.json');
    expect(asked).toEqual([]);
  });

  it('reads the latest version', async () => {
    const { gh, open } = await setup();
    const set = await open();
    gh.commit({ [SKETCH]: 'theirs', 'C/surveys/B/B.survey.json': 'B' });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 6000);
    expect(await (await set.read(SKETCH))!.text()).toBe('theirs');
    expect(set.paths).toContain('C/surveys/B/B.survey.json');
  });

  it('fetches the rest of a survey ahead, and each version of a file once', async () => {
    const { gh, open } = await setup();
    const set = await open();
    await set.read(SURVEY);
    await vi.waitFor(() => expect(gh.log.filter((l: string) => l.startsWith('GET /git/blobs'))).toHaveLength(2));
    const before = gh.log.length;
    expect(await (await set.read(SKETCH))!.text()).toBe('one');
    await set.read(SURVEY);
    expect(gh.log).toHaveLength(before);
  });

  it('asks before replacing a change from the seconds in which it does not ask GitHub again', async () => {
    const { gh, asked, open } = await setup(false);
    const set = await open();
    gh.commit({ [SKETCH]: 'theirs' });
    expect(await (await set.read(SKETCH))!.text()).toBe('one');
    await expect(set.write(new Map([[SKETCH, 'mine']]))).rejects.toMatchObject({ name: 'AbortError' });
    expect(asked).toHaveLength(1);
  });

  it('asks before replacing what someone else saved', async () => {
    const { gh, asked, open } = await setup(false);
    const set = await open();
    await set.read(SKETCH);
    gh.commit({ [SKETCH]: 'theirs' });
    await expect(set.write(new Map([[SKETCH, 'mine']]))).rejects.toMatchObject({ name: 'AbortError' });
    expect(asked).toEqual([{ path: SKETCH, text: 'mine', by: 'ana' }]);
    expect(gh.read(SKETCH)).toBe('theirs');
  });

  it('replaces it after a yes, and asks again only for a newer one', async () => {
    const { gh, asked, open } = await setup(true);
    const set = await open();
    await set.read(SKETCH);
    gh.commit({ [SKETCH]: 'theirs' });
    await set.write(new Map([[SKETCH, 'mine']]));
    await set.write(new Map([[SKETCH, 'mine 2']]));
    expect([gh.read(SKETCH), asked.length]).toEqual(['mine 2', 1]);
  });

  it('asks before a new file replaces one that has appeared', async () => {
    const { gh, asked, open } = await setup(false);
    const set = await open();
    gh.commit({ 'C/new.scraps.json': 'theirs' });
    await expect(set.write(new Map([['C/new.scraps.json', 'mine']]))).rejects.toMatchObject({ name: 'AbortError' });
    expect(asked).toHaveLength(1);
  });

  it('keeps a change to another file made during the save', async () => {
    const { gh, asked, open } = await setup();
    const set = await open();
    await set.read(SKETCH);
    let once = true;
    gh.before = (method: string) => {
      if (method !== 'PATCH' || !once) return;
      once = false;
      gh.commit({ [SURVEY]: 'theirs' });
    };
    await set.write(new Map([[SKETCH, 'mine']]));
    expect([gh.read(SKETCH), gh.read(SURVEY), asked.length]).toEqual(['mine', 'theirs', 0]);
  });

  it('knows its own save again when the answer got lost', async () => {
    const { gh, asked, open } = await setup();
    const set = await open();
    await set.read(SKETCH);
    const works = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const r = await works(url, init);
      if (init.method === 'PATCH') throw new TypeError('network');
      return r;
    });
    await expect(set.write(new Map([[SKETCH, 'two']]))).rejects.toThrow(/can't be reached.*save again/);
    vi.stubGlobal('fetch', works);
    await set.write(new Map([[SKETCH, 'three']]));
    expect([gh.read(SKETCH), asked.length]).toEqual(['three', 0]);
  });

  it('says what is wrong with the key', async () => {
    await expect((await setup(false, 'bad')).open()).rejects.toThrow(/did not accept the access key/);
    const { gh, open } = await setup();
    const set = await open();
    gh.canWrite = false;
    await expect(set.write(new Map([[SKETCH, 'x']]))).rejects.toThrow(/Contents: Read and write/);
  });
});
