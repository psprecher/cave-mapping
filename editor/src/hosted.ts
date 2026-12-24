// Saving in a copy hosted as a claude.ai page, where there are no files to write: each sketch is kept as
// text in the page's own database (window.claude), one document per file. Used when the page has
// <meta name="cavemap-store" content="db">; see "Hosted copies" in the README.

interface Snap {
  exists: boolean;
  data(): { text?: string; savedAt?: string } | undefined;
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}
interface Doc {
  onSnapshot(next: (snap: Snap) => void, error: (e: unknown) => void): () => void;
  set(data: { file: string; text: string; savedAt: string }): Promise<void>;
}
interface Db {
  doc(path: string): Doc;
}

const TIMEOUT_MS = 10_000;
/** The database takes documents of at most 256 KiB. */
const MAX_BYTES = 256 * 1024;

function inTime<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No answer from the storage.')), TIMEOUT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

const NOT_SAVED = 'Not saved: the storage did not answer. Your changes are still here, so try again.';

export const docPath = (file: string) => `sketches/${file.replace(/[^\w-]+/g, '_')}`;

export interface HostedSketch {
  /** The saved copy, or null when this file was never saved here. */
  text: string | null;
  /** Rejects with an AbortError when `confirmOverwrite` says no. */
  save(text: string): Promise<void>;
}

/**
 * Find the saved copy of a file. Throws when that can't be told for sure (no storage, no answer, only a cached
 * answer): the caller must then not save, or it could overwrite a saved copy it never saw.
 */
export async function openHosted(file: string, confirmOverwrite: () => Promise<boolean>): Promise<HostedSketch> {
  const claude = (window as { claude?: { use(name: string): Promise<unknown> } }).claude;
  const db = claude ? ((await inTime(claude.use('db'))) as Db | null) : null;
  if (!db) throw new Error('No storage here.');
  const doc = db.doc(docPath(file));
  const read = async () => {
    // The first answer can be an old copy kept in the browser: wait for one that the storage has confirmed.
    let stop = () => {};
    try {
      const snap = await inTime(
        new Promise<Snap>((resolve, reject) => {
          stop = doc.onSnapshot((s) => !s.metadata.fromCache && !s.metadata.hasPendingWrites && resolve(s), reject);
        }),
      );
      return snap.exists ? snap.data() : undefined;
    } finally {
      stop();
    }
  };
  const found = await read();
  // The saves this page has seen or made, also one that timed out but may have arrived.
  const known = new Set([found?.savedAt]);
  return {
    text: found?.text ?? null,
    async save(text) {
      // Saved from another device since this was opened?
      const data = { file, text, savedAt: new Date().toISOString() };
      if (new TextEncoder().encode(JSON.stringify(data)).length > MAX_BYTES) throw new Error('This sketch is too large to save here (the limit is 256 KB).');
      let now;
      try {
        now = await read();
      } catch {
        throw new Error(NOT_SAVED);
      }
      if (!known.has(now?.savedAt) && !(await confirmOverwrite())) throw new DOMException('Not saved.', 'AbortError');
      known.add(data.savedAt);
      try {
        await inTime(doc.set(data));
      } catch (err) {
        console.error(err); // the storage's errors are plain objects, not Errors
        throw new Error(NOT_SAVED);
      }
    },
  };
}
