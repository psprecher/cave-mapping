// Saving in a copy hosted as a claude.ai page, where there are no files to write: each sketch is kept as
// text in the page's own database (window.claude), one document per file. Used when the page has
// <meta name="cavemap-store" content="db">; see "Hosted copies" in the README.

interface Snap {
  exists: boolean;
  data(): { text?: string; savedAt?: string } | undefined;
  metadata?: { fromCache?: boolean };
}
interface Doc {
  get(): Promise<Snap>;
  set(data: { file: string; text: string; savedAt: string }): Promise<void>;
}
interface Db {
  doc(path: string): Doc;
}

const TIMEOUT_MS = 10_000;

function inTime<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No answer from the storage.')), TIMEOUT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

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
    const snap = await inTime(doc.get());
    if (snap.metadata?.fromCache) throw new Error('The storage could not be reached.');
    return snap.exists ? snap.data() : undefined;
  };
  const found = await read();
  let seen = found?.savedAt;
  return {
    text: found?.text ?? null,
    async save(text) {
      // Saved from another device since this was opened?
      if ((await read())?.savedAt !== seen && !(await confirmOverwrite())) throw new DOMException('Not saved.', 'AbortError');
      const savedAt = new Date().toISOString();
      await inTime(doc.set({ file, text, savedAt }));
      seen = savedAt;
    },
  };
}
