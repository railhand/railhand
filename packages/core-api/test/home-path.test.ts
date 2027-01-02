import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hideHome } from '../src/index.ts';

test('TC-1842 hideHome writes the home folder of macOS and Linux as ~ and leaves other folders and URLs', () => {
  for (const home of ['/Users/jroe', '/home/jroe', '/Users/jroe/']) {
    const folder = home.replace(/\/$/, '');
    assert.equal(hideHome(`cd ${folder}/work, then "${folder}" and file://${folder}/a.md`, home), 'cd ~/work, then "~" and file://~/a.md');
    const other = `${folder}-old/x ${folder}.bak https://github.yourcompany.example${folder}/pull/7`;
    assert.equal(hideHome(other, home), other);
  }
});

test('TC-1842 hideHome takes a Windows path in any letter case, with both separators and with escaped backslashes', () => {
  const home = 'C:\\Users\\jroe\\';
  assert.equal(hideHome('C:\\Users\\jroe\\work and c:/users/JRoe/notes.md', home), '~\\work and ~/notes.md');
  // The text of a JSON file or of a quoted program output has two backslashes.
  assert.equal(hideHome('{"dir":"C:\\\\Users\\\\jroe\\\\work"}', home), '{"dir":"~\\\\work"}');
  assert.equal(hideHome('D:\\Users\\jroe\\work', home), 'D:\\Users\\jroe\\work');
});

test('TC-1842 hideHome changes nothing when the home folder is the root or empty', () => {
  assert.equal(hideHome('/srv/a', '/'), '/srv/a');
  assert.equal(hideHome('/srv/a', ''), '/srv/a');
});
