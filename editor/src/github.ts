// A GitHub repository as a set of files, so that a shared survey database opens like a folder. Every save is one
// commit on the default branch, by the person whose access key is used.

import { hidden, IMAGE_TYPES, surveyFileFor, SURVEY_EXT, wanted, type FileSet } from './archive';

const API = 'https://api.github.com';
/** Saves that meet another save made at the same moment start again this many times. */
const TRIES = 4;
/** Opening one sketch reads several files. Within this time they count as the latest without asking GitHub again. */
const FRESH_MS = 5000;
/** Files kept in memory, and how much of one survey is fetched ahead. */
const KEEP_BYTES = 150e6;
const AHEAD_BYTES = 25e6;
const AHEAD_AT_ONCE = 4;

/** A file that someone else changed after it was opened here. */
export interface Conflict {
  path: string;
  /** What is being saved. */
  text: string;
  /** Who changed it last, or null when that is not known. */
  by: string | null;
}

/** "owner/name" from what a person typed or pasted, such as the repository's web address. Null when it is neither. */
export function parseRepo(text: string): string | null {
  const m = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([\w-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/i.exec(text.trim());
  return m && !/^\.+$/.test(m[2]) ? `${m[1]}/${m[2]}` : null;
}

class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function explain(status: number, repo: string, writing: boolean): string {
  if (status === 401) return 'GitHub did not accept the access key. It may have expired: make a new one.';
  if (writing && (status === 403 || status === 404)) return `Not saved: this access key can't change ${repo}. It needs the permission Contents: Read and write.`;
  if (status === 404) return `GitHub can't find ${repo}. Check the name, and that the access key includes this repository.`;
  if (status === 403 || status === 429) return `GitHub refused access to ${repo}. The access key may still need approval, or there were too many requests in the last hour.`;
  return `GitHub answered with an error (${status}).${writing ? ' Not saved.' : ''}`;
}

/** `confirmReplace` is asked before a save replaces changes made by someone else. */
export async function openGitHub(repo: string, token: string, confirmReplace: (c: Conflict) => Promise<boolean>): Promise<FileSet> {
  async function call(path: string, init: { method?: string; body?: unknown; raw?: boolean } = {}): Promise<Response> {
    const writing = !!init.method;
    let r: Response;
    try {
      r = await fetch(`${API}/repos/${repo}${path}`, {
        method: init.method,
        headers: { Authorization: `Bearer ${token}`, Accept: init.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        // Browsers may keep GitHub's answers for a minute, which would hide a change someone just made. A blob never changes.
        cache: init.raw ? 'default' : 'no-store',
      });
    } catch {
      throw new Error(`GitHub can't be reached.${writing ? ' The save may not have gone through. Your changes are still here, so save again.' : ''}`);
    }
    if (!r.ok) throw new GitHubError(explain(r.status, repo, writing), r.status);
    return r;
  }
  const get = async (path: string) => (await call(path)).json();
  const post = async (path: string, body: unknown) => (await call(path, { method: 'POST', body })).json();

  const branch: string = (await get('')).default_branch;
  const branchPath = branch.split('/').map(encodeURIComponent).join('/');

  let head = '';
  let tree = '';
  /** Every file on the branch at `head`, with the id of its content. */
  let blobs = new Map<string, string>();
  const sizes = new Map<string, number>();
  /** The versions of a file that this page has read or written: replacing one of these loses nothing. Null: no such file. */
  const known = new Map<string, Set<string | null>>();

  async function refresh() {
    let now: string;
    try {
      now = (await get(`/git/ref/heads/${branchPath}`)).object.sha;
    } catch (err) {
      if (err instanceof GitHubError && err.status === 409) throw new Error(`${repo} is empty. Add a survey or cave archive to it first.`);
      throw err;
    }
    if (now !== head) {
      const [commit, list] = await Promise.all([get(`/git/commits/${now}`), get(`/git/trees/${now}?recursive=1`)]);
      if (list.truncated) throw new Error(`${repo} has too many files to list.`);
      const files: { path: string; sha: string; size?: number }[] = list.tree.filter((e: { type: string }) => e.type === 'blob');
      blobs = new Map(files.map((e) => [e.path, e.sha]));
      for (const e of files) sizes.set(e.sha, e.size ?? 0);
      tree = commit.tree.sha;
      head = now;
      set.paths = [...blobs.keys()].filter((p) => wanted(p.split('/').pop()!) && !p.split('/').some(hidden)).sort((a, b) => a.localeCompare(b));
    }
    checked = Date.now();
  }

  let checked = 0;
  let checking: Promise<void> | null = null;
  /** For reading: the state of a few seconds ago will do, as saving checks again. */
  function recent(): Promise<void> {
    if (Date.now() - checked < FRESH_MS) return Promise.resolve();
    return (checking ??= refresh().finally(() => (checking = null)));
  }

  /** File contents by id, least recently used first. The content of an id never changes. */
  const cache = new Map<string, Promise<Blob>>();
  function content(sha: string): Promise<Blob> {
    const data = cache.get(sha) ?? call(`/git/blobs/${sha}`, { raw: true }).then((r) => r.blob());
    cache.delete(sha);
    cache.set(sha, data);
    data.catch(() => cache.get(sha) === data && cache.delete(sha));
    let total = 0;
    for (const id of [...cache.keys()].reverse()) {
      total += sizes.get(id) ?? 0;
      if (total > KEEP_BYTES && id !== sha) cache.delete(id);
    }
    return data;
  }

  let ahead: string[] = [];
  let running = 0;
  function fetchAhead() {
    while (running < AHEAD_AT_ONCE && ahead.length) {
      const sha = ahead.shift()!;
      if (cache.has(sha)) continue;
      running++;
      content(sha)
        .catch(() => {}) // it is asked for again when it is needed
        .finally(() => (running--, fetchAhead()));
    }
  }

  /** Get what opening this file needs next, such as a sketch's scan, and then the rest of its survey. */
  function prepare(path: string) {
    const survey = SURVEY_EXT.test(path) ? path : surveyFileFor(set.paths, path);
    if (!survey) return;
    const dir = survey.slice(0, survey.lastIndexOf('/') + 1);
    const page = (p: string) => p.split('/').pop()!.replace(/\.(scraps\.json|\w+)$/i, '');
    const rank = (p: string) => (p === survey ? 0 : page(p) === page(path) ? 1 : p.endsWith('.json') ? 2 : 3);
    const wants = set.paths.filter((p) => p !== path && p.startsWith(dir)).sort((a, b) => rank(a) - rank(b));
    let total = 0;
    ahead = wants.map((p) => blobs.get(p)!).filter((sha) => (total += sizes.get(sha) ?? 0) <= AHEAD_BYTES);
    fetchAhead();
  }

  async function lastAuthor(path: string): Promise<string | null> {
    try {
      const [last] = await get(`/commits?sha=${head}&per_page=1&path=${encodeURIComponent(path)}`);
      return last?.author?.login ?? last?.commit?.author?.name ?? null;
    } catch {
      return null;
    }
  }

  const set: FileSet = {
    name: repo,
    remote: true,
    paths: [],
    async read(path) {
      // Start with the version known so far: it is nearly always still the latest.
      const guess = blobs.get(path);
      if (guess) content(guess).catch(() => {});
      prepare(path);
      await recent();
      const sha = blobs.get(path) ?? null;
      const data = sha && (await content(sha));
      known.set(path, new Set([sha]));
      if (!data) return null;
      const name = path.split('/').pop()!;
      return new File([data], name, { type: IMAGE_TYPES[name.split('.').pop()!.toLowerCase()] ?? '' });
    },
    async write(files) {
      const mine = new Map<string, string>();
      for (const [path, text] of files) {
        const { sha } = await post('/git/blobs', { content: text, encoding: 'utf-8' });
        mine.set(path, sha);
        sizes.set(sha, text.length);
        if (!known.has(path)) known.set(path, new Set([null]));
        // Also when the answer to a save gets lost: the next save then finds this version, not a stranger's.
        known.get(path)!.add(sha);
      }
      for (let n = 1; ; n++) {
        await refresh();
        for (const path of mine.keys()) {
          const theirs = blobs.get(path) ?? null;
          if (known.get(path)!.has(theirs)) continue;
          if (!(await confirmReplace({ path, text: files.get(path)!, by: await lastAuthor(path) }))) throw new DOMException('Not saved.', 'AbortError');
          known.get(path)!.add(theirs);
        }
        const changed = [...mine].filter(([path, sha]) => blobs.get(path) !== sha);
        if (!changed.length) return 'saved';
        const names = changed.map(([path]) => path.split('/').pop()!.replace(/\.json$/i, ''));
        const next = await post('/git/trees', { base_tree: tree, tree: changed.map(([path, sha]) => ({ path, mode: '100644', type: 'blob', sha })) });
        const commit = await post('/git/commits', { message: `Update ${names.join(' and ')}`, tree: next.sha, parents: [head] });
        try {
          await call(`/git/refs/heads/${branchPath}`, { method: 'PATCH', body: { sha: commit.sha, force: false } });
        } catch (err) {
          // Someone saved in the meantime. Look at what they changed, then put this on top of it.
          if (err instanceof GitHubError && (err.status === 422 || err.status === 409) && n < TRIES) continue;
          throw err;
        }
        for (const [path, sha] of changed) {
          blobs.set(path, sha);
          if (!set.paths.includes(path)) set.paths = [...set.paths, path].sort((a, b) => a.localeCompare(b));
        }
        head = commit.sha;
        tree = next.sha;
        return 'saved';
      }
    },
  };
  await refresh();
  return set;
}

// ---- The access key ----

const KEY = 'cavemap-github';
export interface Login {
  repo: string;
  token: string;
}

/** The repository and key used last: in this tab, or on this device if the person chose that. */
export function savedLogin(): (Login & { remembered: boolean }) | null {
  for (const store of [sessionStorage, localStorage]) {
    try {
      const v = JSON.parse(store.getItem(KEY) ?? 'null');
      if (typeof v?.repo === 'string' && typeof v?.token === 'string') return { repo: v.repo, token: v.token, remembered: store === localStorage };
    } catch {
      // not ours, or storage is off
    }
  }
  return null;
}

export function saveLogin(login: Login, remember: boolean) {
  forgetLogin();
  (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify({ repo: login.repo, token: login.token }));
}

export function forgetLogin() {
  sessionStorage.removeItem(KEY);
  localStorage.removeItem(KEY);
}
