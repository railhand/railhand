import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideOutcome } from '../src/outcome.ts';
import type { Finished } from '../src/outcome.ts';
import { parseStream } from '../src/index.ts';

function errorRun(text: string, exitCode: number): Finished {
  const init = JSON.stringify({ type: 'system', subtype: 'init', session_id: 's-1', skills: [] });
  const result = JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 3, result: text, session_id: 's-1', total_cost_usd: 0.25 });
  return { summary: parseStream([init, result]), exitCode, timedOut: false, aborted: false, expectedSkills: [] };
}

test('TC-1305 only a real login problem is permanent: a bare 401 or 403 in the text is not', () => {
  for (const text of ['Invalid API key · Please run /login', 'OAuth token has expired', 'Not logged in', 'API Error (403 forbidden) for this key', 'authentication_error']) {
    const decision = decideOutcome(errorRun(text, 1));
    assert.ok('error' in decision && decision.error.kind === 'permanent', text);
    assert.equal(decision.error.details.costUsd, 0.25);
  }
  for (const text of ['expected HTTP 403 in test', 'the build log has the line 401 apples', 'exit 401']) {
    const decision = decideOutcome(errorRun(text, 1));
    assert.ok('outcome' in decision && decision.outcome.status === 'crashed', text);
    assert.equal(decision.outcome.costUsd, 0.25);
    assert.equal(decision.outcome.turns, 3);
  }
});

test('TC-1373 a broken stream without a result event is crashed, not transient, and failed with exit code 0', () => {
  const init = JSON.stringify({ type: 'system', subtype: 'init', session_id: 's-1', skills: [] });
  // The last line stops in the middle, as when the connection or the process breaks. The parser ignores it.
  const summary = parseStream([init, '{"type":"assistant","message":{"content":[{"type":"te']);
  const broken = (exitCode: number) => decideOutcome({ summary, exitCode, timedOut: false, aborted: false, expectedSkills: [] });
  for (const [exitCode, status] of [[1, 'crashed'], [0, 'failed']] as const) {
    const decision = broken(exitCode);
    assert.ok('outcome' in decision && decision.outcome.status === status, String(exitCode));
  }
});
