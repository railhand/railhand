import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findLocalPath, localPathError, safePrLink } from '../../src/actions/pr-links.ts';
import type { PrPathType, PrTextFinding } from '../../src/actions/pr-links.ts';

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

const lines = (...entries: string[]): string => entries.join('\n');

/** The finding of a body with a safe title. */
function inBody(body: string, roots: readonly string[] = []): PrTextFinding | undefined {
  return findLocalPath('Add the endpoint', body, roots);
}

/** Each title alone gives a finding of this type. */
function assertTitles(type: PrPathType, titles: readonly string[], roots: readonly string[] = []): void {
  for (const title of titles) assert.deepEqual(findLocalPath(title, '', roots), { section: 'title', line: 1, type }, title);
}

test('TC-362 findLocalPath gives the section, the line and the type of each path type', () => {
  assertTitles('drive path', ['Fix C:\\Users\\yourcompany\\a.md']);
  assert.deepEqual(inBody(lines('line one', '', '## Links', '', '- Story: /home/yourcompany/story.md')), { section: 'Links', line: 5, type: 'user path' });
  assertTitles('UNC path', ['\\\\server\\share\\yourcompany\\a.txt', '//server/share']);
  assertTitles('file URL', ['file:///C:/Users/yourcompany/a.md']);
  assertTitles('user path', ['/root/secret.txt', '/Users/yourcompany/secret.txt']);
  assertTitles('user path', ['/USERS/yourcompany/secret.txt', '/HOME/yourcompany/secret.txt', '/ROOT/secret.txt']);
});

test('TC-362 findLocalPath names the nearest heading, and a heading line inside a fence does not change it', () => {
  const path = '/home/yourcompany/story.md';
  assert.deepEqual(inBody(lines('intro', path)), { section: 'body', line: 2, type: 'user path' });
  assert.deepEqual(inBody(lines('###   Open comments  ', path)), { section: 'Open comments', line: 2, type: 'user path' });
  assert.deepEqual(inBody(lines('## Links', '', '```', path, '```')), { section: 'Links', line: 4, type: 'user path' });
  assert.deepEqual(inBody(lines('## Warnings', '', '```', '# Not a heading', '```', '', path)), { section: 'Warnings', line: 7, type: 'user path' });
  assert.deepEqual(inBody(lines('## Links', '', '```', `# ${path}`, '```')), { section: 'Links', line: 4, type: 'user path' });
  assert.deepEqual(inBody(lines('## Links', '  ```sh', '# Not a heading', path)), { section: 'Links', line: 4, type: 'user path' });
});

test('TC-362 a finding on a heading line has the section body and the message has no heading text', () => {
  const finding = inBody(lines('## Links', '## Story /home/yourcompany/story.md'));
  assert.ok(finding !== undefined);
  assert.deepEqual(finding, { section: 'body', line: 2, type: 'user path' });
  assert.doesNotMatch(localPathError(finding), /Story|Links|yourcompany|story\.md/);
});

test('TC-362 findLocalPath finds a root of the run with either separator and only as a whole name', () => {
  const posix = '/tmp/railhand-run';
  assertTitles('run root', ['/tmp/railhand-run/story.md', '\\tmp\\railhand-run\\story.md', 'see /TMP/Railhand-Run'], [posix]);
  assertTitles('run root', ['/tmp/railhand-run/story.md'], [`${posix}//`]);
  assertTitles('run root', ['see /tmp/railhand-run.', 'see /tmp/railhand-run. Then retry.', 'see /tmp/railhand-run...'], [posix]);
  assert.deepEqual(inBody(lines('The logs are in /tmp/railhand-run.', 'Retry.'), [posix]), { section: 'body', line: 1, type: 'run root' });
  for (const text of ['/tmp/railhand-run2/story.md', '/var/x/tmp/railhand-run', '/tmp/railhand-run.bak', '/tmp/railhand-run..bak']) assert.equal(findLocalPath(text, '', [posix]), undefined, text);
  const windows = 'C:\\Users\\yourcompany\\railhand-work';
  assertTitles('run root', ['C:/Users/yourcompany/railhand-work/story.md', 'C:\\Users\\yourcompany\\railhand-work\\stories\\TASK-0001\\story.md'], [windows]);
  assertTitles('run root', ['C%3A\\\\railhand\\\\run\\\\story.md'], ['C:\\railhand\\run']);
  assertTitles('run root', ['/tmp/run (1)+[a]/story.md'], ['/tmp/run (1)+[a]']);
  assert.equal(findLocalPath('npm run lint / a.b', '', ['', '/', '\\']), undefined);
});

test('TC-362 findLocalPath finds an encoded path after up to two levels of decoding', () => {
  assertTitles('drive path', [
    'C%3A%5CUsers%5Cyourcompany%5Ca.md',
    'C%253A%255CUsers%255Cyourcompany%255Ca.md',
    'C:\\\\Users\\\\yourcompany\\\\a.md',
    '&#67;:&#92;Users&#92;yourcompany',
    '&#x43;:&#x5C;Users&#x5C;yourcompany',
    'C&colon;&bsol;Users&bsol;yourcompany&bsol;a.md',
  ]);
  assertTitles('user path', ['%2Fhome%2Fyourcompany%2Fsecret', '&sol;home&sol;yourcompany&sol;secret', '&bsol;Users&bsol;yourcompany&bsol;secret']);
  assertTitles('UNC path', ['%5C%5Cserver%5Cshare%5Ca.txt', '%255c%255cserver%255cshare', '&bsol;&bsol;server&bsol;share']);
  for (const text of ['C%25253A%25255CUsers', '&#1114112; &#x110000;', '&amp;sol;home&amp;sol;']) assert.equal(findLocalPath(text, '', []), undefined, text);
});

test('TC-362 findLocalPath returns the first finding, with the title before the body', () => {
  assert.deepEqual(findLocalPath('/home/yourcompany/title.md', '/home/yourcompany/story.md', []), { section: 'title', line: 1, type: 'user path' });
  assert.deepEqual(inBody(lines('intro', '/home/yourcompany/a.md', '', 'C:\\Users\\yourcompany\\b.md')), { section: 'body', line: 2, type: 'user path' });
});

const ALLOWED = [
  '[page](https://github.yourcompany.example/home/yourcompany/page.md)',
  '`https://github.yourcompany.example/home/yourcompany/page.md`',
  'diff --git a/src/main/App.java b/src/main/App.java',
  '+++ b/src/main/App.java',
  'https://github.yourcompany.example/yourcompany/sample/pull/1',
  'https://github.yourcompany.example/home/yourcompany/page.md',
  'HTTPS://github.yourcompany.example/home/yourcompany/page.md',
  'https://github.yourcompany.example/yourcompany/sample?file=%2Fhome%2Fyourcompany',
  'src/main/App.java',
  'packages/core-engine/src/actions/pr-body.ts',
  'a/src/A.kt',
  'npm run lint',
  'mvn -q test',
  '/v1/models',
  '/opt/app/story.md',
];

test('TC-362 findLocalPath allows web URLs, relative paths, diff names, commands and example paths', () => {
  for (const text of ALLOWED) {
    assert.equal(findLocalPath(text, '', []), undefined, text);
    assert.equal(inBody(text), undefined, text);
  }
  const after = '[page](https://github.yourcompany.example/a) /home/yourcompany/a.md';
  assert.deepEqual(inBody(after), { section: 'body', line: 1, type: 'user path' });
});

test('TC-362 findLocalPath reads file: as a URL only when no name character is before it', () => {
  for (const text of ['The Dockerfile:/app line changed', 'docker/Dockerfile:/opt/app', 'Makefile:\\build', 'env_file:/app', 'compose-file:/app', 'app.file:/app']) {
    assert.equal(findLocalPath(text, '', []), undefined, text);
    assert.equal(inBody(text), undefined, text);
  }
  assertTitles('file URL', ['FILE:/opt/app', '(file:///opt/app)', '<file:/opt/app>', 'url=file:///opt/app', 'git+file:///opt/app', 'see%2Ffile:/opt/app']);
});

test('TC-362 findLocalPath allows web routes that start with users, home or root', () => {
  const routes = [
    'GET /users/{id}',
    'GET /users/42/orders',
    'Redirect /users/jdoe to the profile page',
    'Open `/Users/{id}` in the admin page',
    'The /home/dashboard page',
    'See /home/dashboard?next=/settings',
    'Links: /home/dashboard,/settings and `/home/dashboard/`',
    'The /home/{section}/edit route',
    'POST /root/items',
    'POST /root/items.',
    'GET /root/items/ and /ROOT/Items',
    'Call /root/items?sort=name.asc',
    'The users\\jdoe key',
  ];
  for (const text of routes) {
    assert.equal(findLocalPath(text, '', []), undefined, text);
    assert.equal(inBody(text), undefined, text);
  }
});

test('TC-362 findLocalPath finds each form of a user folder path', () => {
  assertTitles('user path', [
    'See /Users/jdoe',
    'See /uSers/jdoe',
    'See /Users/.hidden',
    'See /Users/Jürgen',
    'See \\users\\jdoe',
    'See \\USERS\\jdoe\\notes',
    'See /home/jdoe/notes',
    'See \\Home\\jdoe\\notes',
    'See `/home/jdoe/.ssh`',
    'See /root/.ssh',
    'See /root/.bashrc.',
    'See /Root/notes.txt',
    'See /root/work/notes',
    'See \\root\\work\\notes',
  ]);
  assertTitles('user path', ['%2FUsers%2Fjdoe', '&#92;users&#92;jdoe', '%2Froot%2F.ssh']);
});

test('TC-362 findLocalPath still finds a run folder or the home folder that looks like a web route', () => {
  const roots = ['/home/jdoe', '/root', '/users/jdoe'];
  assertTitles('run root', ['See /home/jdoe', 'See /root/items', 'See /users/jdoe/orders'], roots);
});

test('TC-362 localPathError names the section, the line and the type only', () => {
  assert.equal(localPathError({ section: 'Links', line: 14, type: 'run root' }), 'The pull request text has a local path in section "Links" at line 14 (type: run root).');
});
