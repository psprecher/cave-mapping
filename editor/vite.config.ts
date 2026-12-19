import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');

export default defineConfig({
  // Relative asset paths, so a build can be hosted from any folder.
  base: './',
  define: {
    __REPO_ROOT__: JSON.stringify(repoRoot),
  },
  server: {
    // Let the dev server read the schema examples and samples in the repo.
    fs: { allow: [repoRoot] },
  },
  test: {
    environment: 'node',
  },
});
