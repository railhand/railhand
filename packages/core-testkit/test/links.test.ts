import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directoryLinkType } from '../src/util/link.ts';

test('directory links use a junction on Windows and a directory symlink elsewhere', () => {
  assert.equal(directoryLinkType('win32'), 'junction');
  assert.equal(directoryLinkType('linux'), 'dir');
  assert.equal(directoryLinkType('darwin'), 'dir');
  assert.equal(directoryLinkType(), process.platform === 'win32' ? 'junction' : 'dir');
});
