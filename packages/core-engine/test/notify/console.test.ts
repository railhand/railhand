import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildNotification, describeNotifierContract } from '@railhand/core-testkit';
import { createConsoleNotifier } from '../../src/notify/console.ts';
import { consoleOptions, fakeStdout, onlyLine, recordingLogger } from './helpers.ts';

const BEL = '\u0007';
const ESC = '\u001b';

describeNotifierContract('console notifier contract', () => createConsoleNotifier(consoleOptions()));

describe('console notifier', () => {
  test('TC-1601 writes the three lines of a questions notification', async () => {
    const options = consoleOptions({ stdout: fakeStdout(false) });
    await createConsoleNotifier(options).notify(buildNotification());
    assert.equal(
      options.stdout.text(),
      [
        '[railhand] ACTION NEEDED  TASK-0001  Questions for TASK-0001',
        '  Open: stories/TASK-0001/questions.md',
        '  Do:   Answer the questions',
        '',
      ].join('\n'),
    );
  });

  test('TC-1601 writes the facts to the log as fields', async () => {
    const options = consoleOptions({ stdout: fakeStdout(false) });
    await createConsoleNotifier(options).notify(buildNotification({ kind: 'blocked', report: 'Team Lead report' }));
    const line = onlyLine(options.logger);
    assert.equal(line.level, 'info');
    assert.equal(line.msg, 'ACTION NEEDED');
    assert.deepEqual(line.fields, {
      kind: 'blocked',
      storyKey: 'TASK-0001',
      title: 'Questions for TASK-0001',
      action: 'Answer the questions',
      where: 'stories/TASK-0001/questions.md',
      report: 'Team Lead report',
    });
  });

  test('TC-1601 uses the project key or the kind when the notification has no story', async () => {
    const options = consoleOptions({ stdout: fakeStdout(false) });
    const notifier = createConsoleNotifier(options);
    await notifier.notify({ kind: 'process-crash', title: 'Crash', action: 'Read the log', where: 'logs/run.log', recipients: [] });
    await notifier.notify({ kind: 'reminder', projectKey: 'PROJ', title: 'Wait', action: 'Answer', where: 'x', recipients: [] });
    const lines = options.stdout.text().split('\n').filter((line) => line.startsWith('[railhand]'));
    assert.deepEqual(lines, ['[railhand] ACTION NEEDED  process-crash  Crash', '[railhand] ACTION NEEDED  PROJ  Wait']);
  });

  test('TC-1601 keeps one line for each field of the block', async () => {
    const options = consoleOptions({ stdout: fakeStdout(false) });
    await createConsoleNotifier(options).notify(buildNotification({ title: 'two\nlines', action: 'a\r\nb', where: 'p\nq' }));
    assert.equal(options.stdout.text().split('\n').length, 4);
  });

});

describe('console notifier terminal signals', () => {
  test('TC-1602 writes BEL and OSC 9 on a TTY in WezTerm', async () => {
    const options = consoleOptions({ stdout: fakeStdout(true), env: { TERM_PROGRAM: 'WezTerm' } });
    await createConsoleNotifier(options).notify(buildNotification());
    const text = options.stdout.text();
    assert.ok(text.endsWith(`${BEL}${ESC}]9;Questions for TASK-0001${BEL}`), JSON.stringify(text));
    assert.equal(text.split(BEL).length - 1, 2);
  });

  for (const program of ['iTerm.app', 'ghostty']) {
    test(`TC-1602 writes OSC 9 in ${program}`, async () => {
      const options = consoleOptions({ env: { TERM_PROGRAM: program } });
      await createConsoleNotifier(options).notify(buildNotification());
      assert.ok(options.stdout.text().includes(`${ESC}]9;`));
    });
  }

  test('TC-1602 writes only BEL in Apple_Terminal', async () => {
    const options = consoleOptions({ env: { TERM_PROGRAM: 'Apple_Terminal' } });
    await createConsoleNotifier(options).notify(buildNotification());
    const text = options.stdout.text();
    assert.ok(text.endsWith(BEL));
    assert.equal(text.split(BEL).length - 1, 1);
    assert.ok(!text.includes(`${ESC}]9`));
  });

  test('TC-1602 writes only BEL when TERM_PROGRAM is not set', async () => {
    const options = consoleOptions();
    await createConsoleNotifier(options).notify(buildNotification());
    assert.ok(!options.stdout.text().includes(ESC));
    assert.ok(options.stdout.text().includes(BEL));
  });

  test('TC-1602 writes no signal when stdout is not a TTY', async () => {
    const options = consoleOptions({ stdout: fakeStdout(false), env: { TERM_PROGRAM: 'WezTerm' } });
    await createConsoleNotifier(options).notify(buildNotification());
    assert.ok(!options.stdout.text().includes(BEL));
    assert.ok(!options.stdout.text().includes(ESC));
  });

  test('TC-1602 writes no signal when terminalSignals is false', async () => {
    const options = consoleOptions({ terminalSignals: false, env: { TERM_PROGRAM: 'WezTerm' } });
    await createConsoleNotifier(options).notify(buildNotification());
    assert.ok(!options.stdout.text().includes(BEL));
  });

  test('TC-1602 removes control characters from the OSC 9 title', async () => {
    const options = consoleOptions({ env: { TERM_PROGRAM: 'WezTerm' } });
    await createConsoleNotifier(options).notify(buildNotification({ title: `a${ESC}]0;evil${BEL}b\nc` }));
    const text = options.stdout.text();
    assert.equal(text.split(ESC).length - 1, 1, 'only the own OSC 9 start is allowed');
    assert.equal(text.split(BEL).length - 1, 2, 'only the own BEL signals are allowed');
    assert.ok(text.includes(`${ESC}]9;a ]0;evil b c${BEL}`), JSON.stringify(text));
  });

});

describe('console notifier modes', () => {
  test('TC-1603 writes a notice line in github-actions mode', async () => {
    const options = consoleOptions({ mode: 'github-actions', stdout: fakeStdout(true), env: { TERM_PROGRAM: 'WezTerm' } });
    await createConsoleNotifier(options).notify(buildNotification());
    assert.equal(options.stdout.text(), '::notice title=TASK-0001::Questions for TASK-0001 - Answer the questions\n');
  });

  test('TC-1603 escapes the notice line for the workflow command syntax', async () => {
    const options = consoleOptions({ mode: 'github-actions' });
    await createConsoleNotifier(options).notify(
      buildNotification({ storyKey: 'A:1,2', title: '100% done\r\nnext', action: 'Do::it' }),
    );
    assert.equal(options.stdout.text(), '::notice title=A%3A1%2C2::100%25 done%0D%0Anext - Do::it\n');
  });

  test('TC-1603 writes one log line and nothing else in service mode', async () => {
    const options = consoleOptions({ mode: 'service', stdout: fakeStdout(true), env: { TERM_PROGRAM: 'WezTerm' } });
    await createConsoleNotifier(options).notify(buildNotification());
    assert.equal(options.stdout.text(), '');
    const line = onlyLine(options.logger);
    const fields = line.fields ?? {};
    assert.equal(fields.storyKey, 'TASK-0001');
    assert.equal(fields.kind, 'questions');
    assert.doesNotThrow(() => JSON.stringify(line));
  });

  test('FR-804 passes the block and the signals through the mask', async () => {
    const options = consoleOptions({ env: { TERM_PROGRAM: 'WezTerm' }, mask: (text) => text.replaceAll('secret', '***') });
    await createConsoleNotifier(options).notify(buildNotification({ title: 'a secret title', action: 'use secret', where: 'secret/path' }));
    assert.ok(!options.stdout.text().includes('secret'));
    assert.ok(options.stdout.text().includes('a *** title'));
  });

  test('FR-804 passes the notice line through the mask', async () => {
    const options = consoleOptions({ mode: 'github-actions', mask: (text) => text.replaceAll('secret', '***') });
    await createConsoleNotifier(options).notify(buildNotification({ title: 'a secret title' }));
    assert.ok(!options.stdout.text().includes('secret'));
  });

  test('TC-1601 has the ID console and works with the default stream and environment', () => {
    const notifier = createConsoleNotifier({ mode: 'service', logger: recordingLogger() });
    assert.equal(notifier.id, 'console');
  });
});
