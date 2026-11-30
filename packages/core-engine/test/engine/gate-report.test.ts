import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toReport } from '../../src/engine/gate-adapter.ts';
import type { GateResult } from '../../src/gates/types.ts';

const BASE: GateResult = { gate: 3, name: 'Build and tests', status: 'FAILED', command: 'mvn test', exitCode: 0, durationMs: 4, excerpt: '', reason: 'crap: 2 methods are over the CRAP limit 30', checks: [] };

test('the CRAP list is in the excerpt of the report that the fix agent reads', () => {
  const crap = [
    { path: 'src/A.kt', method: 'big', firstLine: 10, crap: 72.5, complexity: 12, coverage: 0.1 },
    { path: 'src/B.kt', method: 'next', firstLine: 4, crap: 31, complexity: 6, coverage: 0.2 },
  ];
  const report = toReport({ ...BASE, crap });
  assert.match(report.excerpt, /Methods over the CRAP limit, highest first/);
  assert.ok(report.excerpt.indexOf('big') < report.excerpt.indexOf('next'));
  assert.match(report.excerpt, /src\/A\.kt big \(line 10\): CRAP 72\.5/);
  const withLog = toReport({ ...BASE, excerpt: 'BUILD FAILURE', crap });
  assert.match(withLog.excerpt, /^BUILD FAILURE\n\nMethods over the CRAP limit/);
  assert.equal(toReport({ ...BASE, crap: [] }).excerpt, '');
  assert.equal(toReport(BASE).excerpt, '');
});
