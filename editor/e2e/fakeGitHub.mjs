// A stand-in for the parts of GitHub's REST API that src/github.ts uses, with one repository in memory.
import { createHash } from 'node:crypto';

const shaOf = (kind, data) => createHash('sha1').update(`${kind} ${data.length}\0`).update(data).digest('hex');

export function fakeGitHub(repo, files, token = 'key') {
  const blobs = new Map();
  const trees = new Map(); // sha -> Map(path -> blob sha)
  const commits = new Map();
  const putBlob = (data) => {
    const sha = shaOf('blob', Buffer.from(data));
    blobs.set(sha, Buffer.from(data));
    return sha;
  };
  const putTree = (tree) => {
    const sha = shaOf('tree', Buffer.from(JSON.stringify([...tree])));
    trees.set(sha, tree);
    return sha;
  };
  const putCommit = (tree, parents, message, author) => {
    const sha = shaOf('commit', Buffer.from(JSON.stringify([tree, parents, message, commits.size])));
    commits.set(sha, { tree, parents, message, author });
    return sha;
  };
  const gh = {
    head: putCommit(putTree(new Map(Object.entries(files).map(([p, d]) => [p, putBlob(d)]))), [], 'Start', 'peter'),
    /** Called before a request is answered. */
    before: (_method, _path) => {},
    canWrite: true,
    log: [],
    read: (path) => blobs.get(trees.get(commits.get(gh.head).tree).get(path))?.toString(),
    get commits() {
      const out = [];
      for (let sha = gh.head; sha; sha = commits.get(sha).parents[0]) out.unshift(commits.get(sha));
      return out;
    },
    /** A commit by someone else. */
    commit(changes, author = 'ana') {
      const tree = new Map(trees.get(commits.get(gh.head).tree));
      for (const [p, d] of Object.entries(changes)) tree.set(p, putBlob(d));
      gh.head = putCommit(putTree(tree), [gh.head], 'Theirs', author);
    },
    handle(method, url, headers, body) {
      const u = new URL(url);
      const json = (status, value) => ({ status, body: Buffer.from(JSON.stringify(value)), type: 'application/json' });
      const root = `/repos/${repo}`;
      const path = u.pathname.slice(root.length);
      gh.before(method, path);
      gh.log.push(`${method} ${path}`);
      if (headers.authorization !== `Bearer ${token}`) return json(401, { message: 'Bad credentials' });
      if (!u.pathname.startsWith(root)) return json(404, { message: 'Not Found' });
      if (method !== 'GET' && !gh.canWrite) return json(403, { message: 'Resource not accessible by personal access token' });
      const data = body ? JSON.parse(body) : null;
      const [, kind, id] = /^\/git\/(blobs|trees|commits)(?:\/(\w+))?$/.exec(path) ?? [];
      if (method === 'GET') {
        if (path === '') return json(200, { default_branch: 'main' });
        if (path === '/git/ref/heads/main') return json(200, { object: { sha: gh.head } });
        if (path === '/commits') return json(200, [{ author: { login: gh.commits.at(-1).author } }]);
        if (kind === 'commits') return json(200, { tree: { sha: commits.get(id).tree } });
        if (kind === 'trees') {
          const sha = commits.get(id)?.tree ?? id; // GitHub takes a commit too, and answers with the id it was given
          return json(200, { sha: id, truncated: false, tree: [...trees.get(sha)].map(([p, b]) => ({ path: p, type: 'blob', sha: b, size: blobs.get(b).length })) });
        }
        if (kind === 'blobs') return { status: 200, body: blobs.get(id), type: 'application/octet-stream' };
      }
      if (method === 'POST') {
        if (kind === 'blobs') return json(201, { sha: putBlob(data.content) });
        if (kind === 'trees') {
          if (!trees.has(data.base_tree)) return json(422, { message: 'base_tree is not a tree' });
          const tree = new Map(trees.get(data.base_tree));
          for (const e of data.tree) tree.set(e.path, e.sha);
          return json(201, { sha: putTree(tree) });
        }
        if (kind === 'commits') return json(201, { sha: putCommit(data.tree, data.parents, data.message, 'peter') });
      }
      if (method === 'PATCH' && path === '/git/refs/heads/main') {
        if (commits.get(data.sha).parents[0] !== gh.head) return json(422, { message: 'Update is not a fast forward' });
        gh.head = data.sha;
        return json(200, {});
      }
      return json(404, { message: `Not in the stand-in: ${method} ${path}` });
    },
  };
  return gh;
}
