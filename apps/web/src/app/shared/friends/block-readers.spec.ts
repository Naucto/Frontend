import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { expect, it } from 'vitest';

/** Every source of the app under a directory: the templates too, the specs not. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return sources(path);
    }

    return /\.(ts|html)$/.test(entry.name) && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

/**
 * Who may be seen is the server's to say: a screen shows the people it is answered. The one that
 * shows a block shows the viewer's own, to undo it. A new file here filters people by itself, or
 * is a new place to unblock from: read "Blocking" in `AGENTS.md` before adding it.
 */
it('reads blocks where the viewer undoes one, and nowhere else in the app', () => {
  const app = join(import.meta.dirname, '..', '..');
  const files = sources(app);
  const found = files
    .filter((path) =>
      /'BLOCKED'|\bblocksController|injectBlockedPeople/.test(readFileSync(path, 'utf8')),
    )
    .map((path) => relative(app, path))
    .sort();

  // Several hundred today; a handful would mean the sources were not the ones read.
  expect(files.length).toBeGreaterThan(200);
  expect(found).toEqual([
    'features/friends/blocked-people.component.ts',
    'features/friends/friends.page.ts',
    'features/profile/profile.page.html',
    'features/profile/profile.page.ts',
    'shared/friends/person-block.service.ts',
    'shared/queries/blocks.queries.ts',
  ]);
});
