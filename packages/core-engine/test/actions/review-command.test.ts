import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { FakeIssueTracker, FakeStateStore, fixedClock } from '@railhand/core-testkit';
import { SignalBox, reviewCommand } from '../../src/engine/requests.ts';
import type { RequestDeps } from '../../src/engine/requests.ts';

function deps(): RequestDeps {
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  return { tracker: new FakeIssueTracker({ clock }), state: new FakeStateStore(), clock, signals: new SignalBox(), extraStarts: [], knowledge: () => Promise.resolve(0) };
}

test('TC-344 a tracker that is not markdown gives exit code 2 and the text of AC-320.8', async () => {
  await assert.rejects(
    () => reviewCommand(deps(), 'https://github.com/o/r/pull/1'),
    (error: unknown) => {
      assert.ok(error instanceof OrchError);
      assert.equal(error.details?.exitCode, 2);
      assert.match(error.message, /Create an issue with the PR URL and the label railhand/);
      return true;
    },
  );
});

test('TC-344 a tracker with startReview saves the request', async () => {
  const input = deps();
  Object.assign(input.tracker, { startReview: (url: string) => Promise.resolve(`/inbox/${String(url.length)}.md`) });
  assert.match(await reviewCommand(input, 'https://github.com/o/r/pull/1'), /Review request saved: \/inbox\//);
});
