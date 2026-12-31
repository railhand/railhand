import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Notifier } from '@railhand/core-api';
import { buildNotification, describeNotifierContract, FakeNotifier } from '@railhand/core-testkit';
import { Masker } from '../../src/log/mask.ts';
import { createNotifyDispatcher } from '../../src/notify/dispatch.ts';
import { onlyLine, recordingLogger } from './helpers.ts';

describeNotifierContract('dispatcher contract', () =>
  createNotifyDispatcher({ console: new FakeNotifier('console'), others: [], logger: recordingLogger(), masker: new Masker() }),
);

describe('notify dispatcher', () => {
  test('TC-1608 logs a warning and still calls the other notifiers', async () => {
    const logger = recordingLogger();
    const consoleNotifier = new FakeNotifier('console');
    const broken = new FakeNotifier('broken');
    broken.failWith = new Error('boom');
    const other = new FakeNotifier('other');
    const dispatcher = createNotifyDispatcher({ console: consoleNotifier, others: [broken, other], logger, masker: new Masker() });
    await dispatcher.notify(buildNotification());
    assert.equal(consoleNotifier.notifications.length, 1);
    assert.equal(other.notifications.length, 1);
    const warning = onlyLine(logger, 'warn');
    const fields = warning.fields ?? {};
    assert.equal(fields.notifier, 'broken');
    assert.equal(fields.error, 'boom');
  });

  test('TC-1608 handles a notifier that throws before it returns a promise', async () => {
    const logger = recordingLogger();
    const sync: Notifier = {
      id: 'sync',
      notify() {
        throw new Error('sync boom');
      },
    };
    const other = new FakeNotifier('other');
    await createNotifyDispatcher({ console: sync, others: [other], logger, masker: new Masker() }).notify(buildNotification());
    assert.equal(other.notifications.length, 1);
    onlyLine(logger, 'warn');
  });

  test('TC-1608 handles a value that is not an error', async () => {
    const logger = recordingLogger();
    const odd: Notifier = { id: 'odd', notify: () => Promise.reject(new Error('x')) };
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the test needs a value that is not an Error
    const strange: Notifier = { id: 'strange', notify: () => Promise.reject('plain text') };
    await createNotifyDispatcher({ console: odd, others: [strange], logger, masker: new Masker() }).notify(buildNotification());
    const errors = logger.lines.filter((line) => line.level === 'warn').map((line) => line.fields?.error);
    assert.deepEqual(errors, ['x', 'plain text']);
  });

  test('TC-1608 calls the console notifier first and keeps the order of the others', async () => {
    const order: string[] = [];
    const make = (id: string): Notifier => ({
      id,
      notify() {
        order.push(id);
        return Promise.resolve();
      },
    });
    await createNotifyDispatcher({ console: make('console'), others: [make('a'), make('b')], logger: recordingLogger(), masker: new Masker() }).notify(
      buildNotification(),
    );
    assert.deepEqual(order, ['console', 'a', 'b']);
  });

  test('TC-1608 waits for all notifiers before it returns', async () => {
    let done = false;
    const slow: Notifier = {
      id: 'slow',
      async notify() {
        await new Promise((resolve) => setImmediate(resolve));
        done = true;
      },
    };
    await createNotifyDispatcher({ console: new FakeNotifier('console'), others: [slow], logger: recordingLogger(), masker: new Masker() }).notify(buildNotification());
    assert.equal(done, true);
  });
});

test('TC-1610 AC-804.3 every notifier gets a masked notification, the console too', async () => {
  const masker = new Masker();
  masker.register('very-secret-value-123');
  const consoleNotifier = new FakeNotifier('console');
  const other = new FakeNotifier('other');
  const n = buildNotification({ title: 'token very-secret-value-123', action: 'use ghp_abcdef123456', report: 'crash: very-secret-value-123' });
  await createNotifyDispatcher({ console: consoleNotifier, others: [other], logger: recordingLogger(), masker }).notify(n);
  for (const notifier of [consoleNotifier, other]) {
    const got = notifier.notifications[0];
    assert.ok(got);
    assert.equal(got.title, 'token ***');
    assert.equal(got.action, 'use ***');
    assert.equal(got.report, 'crash: ***');
    assert.deepEqual(got.recipients, n.recipients);
  }
});
