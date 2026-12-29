import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The full example has no tracker, so alone it would stop the start in `service` mode. The page must say so.

const page = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'configuration.md');

test('TC-2310 the full example says that it is not a full config and that service mode needs the tracker atlassian', async () => {
  const section = (await readFile(page, 'utf8')).split('\n## Full example\n')[1]?.split('\n## ')[0] ?? '';

  assert.match(section, /not a full config/);
  assert.match(section, /tracker `atlassian`/);
});
