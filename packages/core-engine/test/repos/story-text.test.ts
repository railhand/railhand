import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storyDeclarations } from '../../src/repos/story-text.ts';

/** Stands for `parseRepositoryUrl` of the configured code host. */
function isRepositoryUrl(url: string): boolean {
  return /^https:\/\/github\.yourcompany\.example\/[\w.-]+\/[\w.-]+\/?$/.test(url);
}

test('TC-389 a story names repository links anywhere, and folders and values on the Related repositories line', () => {
  const text = [
    'Add a field. The client is in https://github.yourcompany.example/yourcompany/lib.',
    'See [the schema](https://github.yourcompany.example/yourcompany/schema) and [docs|https://github.yourcompany.example/yourcompany/docs].',
    'Issue https://github.yourcompany.example/yourcompany/lib/issues/7 and https://example.invalid/a/b are no repositories.',
    'The file /etc/hosts is not a folder of this line.',
    'Related repositories: /home/jdoe/libs, `~/dev/client`, github:yourcompany/tools',
    '',
    '## Related repositories',
    '',
    '- C:\\dev\\shared',
    '- https://example.invalid/other/repo',
    '',
    'More text. https://github.yourcompany.example/yourcompany/lib',
  ].join('\n');
  assert.deepEqual(storyDeclarations(text, isRepositoryUrl), {
    folders: ['/home/jdoe/libs', '~/dev/client', 'C:\\dev\\shared'],
    repositories: [
      'https://github.yourcompany.example/yourcompany/lib',
      'https://github.yourcompany.example/yourcompany/schema',
      'https://github.yourcompany.example/yourcompany/docs',
      'github:yourcompany/tools',
      'https://example.invalid/other/repo',
    ],
  });
});

test('TC-389 a story without a link and without the line declares nothing', () => {
  assert.deepEqual(storyDeclarations('Related work: /etc\n\n- /etc\nThe related repositories are unknown.', isRepositoryUrl), { folders: [], repositories: [] });
});
