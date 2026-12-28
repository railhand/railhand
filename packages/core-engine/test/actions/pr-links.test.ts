import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safePrLink } from '../../src/actions/pr-links.ts';

const REJECTED = [
  'C:\\Users\\yourcompany\\project\\story.md',
  'C:/Users/yourcompany/project/story.md',
  '/home/yourcompany/story.md',
  '/Users/yourcompany/story.md',
  'stories/TASK-0001/story.md',
  'file:///C:/Users/yourcompany/story.md',
  'ftp://github.yourcompany.example/x',
  'https://user:password@github.yourcompany.example/x',
  'https://user@github.yourcompany.example/x',
  'http://localhost:3000/x',
  'http://127.0.0.1:8080/x',
  'http://[::1]:8080/x',
  'http://127.0.0.2:8080/x',
  'http://127.255.255.254/x',
  'http://127.1/x',
  'http://[::ffff:127.0.0.1]/x',
  'http://localhost./x',
  'http://app.localhost:3000/x',
  'https://',
];
const ACCEPTED = [
  'https://github.yourcompany.example/yourcompany/sample/pull/1',
  'http://github.yourcompany.example:8080/yourcompany/sample',
  'https://github.yourcompany.example/yourcompany/sample/pull/1?tab=files',
  'https://127.yourcompany.example/x',
  'https://localhost.yourcompany.example/x',
];

test('TC-362 safePrLink prints only a browser http or https URL and else the fallback', () => {
  for (const value of REJECTED) {
    assert.equal(safePrLink(value, 'TASK-0001-01'), 'TASK-0001-01', value);
    assert.equal(safePrLink(value, 'TASK-0001, part 1'), 'TASK-0001, part 1', value);
  }
  for (const value of ACCEPTED) {
    assert.equal(safePrLink(value, 'TASK-0001-01'), value);
    assert.equal(safePrLink(value, 'TASK-0001, part 1'), value);
  }
});
