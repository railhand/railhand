import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { Finding, RepoRef, Severity } from '@railhand/core-api';
import type { FakeCodeHost } from '@railhand/core-testkit';
import { runGit, tempDir } from '@railhand/core-testkit';
import { writeFile, mkdir } from 'node:fs/promises';
import type { GateReport, PullRequestGateRequest, PullRequestGateResult } from '../../src/engine/services.ts';
import type { PlannedReview } from '../../src/runs/review-checks.ts';
import type { Harness } from './harness.ts';

export const REPO: RepoRef = { hostId: 'github', owner: 'yourcompany', name: 'sample' };
export const PR_URL = 'https://github.yourcompany.example/yourcompany/sample/pull/1';

const PATCH = '@@ -0,0 +1,3 @@\n+class App {\n+  val a = 1\n+}';

/** Makes a branch with one new file in the bare repository of the fake host, and opens a pull request with the number 1. */
export async function openPullRequest(t: TestContext, host: FakeCodeHost, title = 'ABC-12 Add the app'): Promise<string> {
  const work = await tempDir(t);
  const bare = host.bareRepoPath(REPO);
  await runGit(['clone', bare, '.'], { cwd: work });
  await runGit(['checkout', '-b', 'feature/abc-12'], { cwd: work });
  await mkdir(join(work, 'src'), { recursive: true });
  await writeFile(join(work, 'src/App.kt'), 'class App {\n  val a = 1\n}\n');
  await runGit(['add', '-A'], { cwd: work });
  await runGit(['commit', '-m', 'ABC-12 add the app'], { cwd: work });
  await runGit(['push', 'origin', 'feature/abc-12'], { cwd: work });
  const sha = (await runGit(['rev-parse', 'HEAD'], { cwd: work })).trim();
  await runGit(['update-ref', 'refs/pull/1/head', sha], { cwd: bare });
  const pr = await host.openDraftPullRequest(REPO, { title, body: 'Adds the app', head: 'feature/abc-12', base: 'main' });
  host.setPullRequestContent(REPO, pr.number, { files: [{ path: 'src/App.kt', status: 'added', patch: PATCH, additions: 3, deletions: 0 }], commits: [{ sha, message: 'ABC-12 add the app' }] });
  return sha;
}

/** A finding on a line of `src/App.kt`. */
export function appFinding(id: string, severity: Severity, line: number | undefined, quote = `quote ${id}`): Finding {
  return { id, severity, ruleId: `RULE-${id}`, location: line === undefined ? { path: 'src/App.kt' } : { path: 'src/App.kt', line }, quote, text: `Problem ${id}`, fix: `Fix ${id}` };
}

const PASSED: GateReport = { gate: 5, status: 'PASSED', command: '', durationMs: 1, excerpt: '', reason: 'ok', findings: [], name: 'Diff checks' };

/** Gives the fake gate service of the harness the diff checks of a review request. `order` records the calls. */
export function addPullRequestGates(h: Harness, order: string[], planned: PlannedReview[] = [{ id: 'review-code-spec', promptId: 'review-code-spec', origin: 'core' }, { id: 'review-code-standards', promptId: 'review-code-standards', origin: 'core' }]): PullRequestGateRequest[] {
  const requests: PullRequestGateRequest[] = [];
  Object.assign(h.gates, {
    runPullRequest(input: PullRequestGateRequest): Promise<PullRequestGateResult> {
      requests.push(input);
      order.push('gate-5');
      return Promise.resolve({ reports: [PASSED], planned });
    },
  });
  return requests;
}
