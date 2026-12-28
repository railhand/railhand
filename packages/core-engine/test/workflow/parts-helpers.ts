import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CheckRun, Finding, PartRecord, PlanTask, PullRequestDetails, ReviewThread, Spec, StoryRecord } from '@railhand/core-api';
import type { GateReport } from '../../src/engine/services.ts';
import { partUnitId, planPassedMarker } from '../../src/workflow/ids.ts';
import type { PartObservation } from '../../src/workflow/part-types.ts';
import type { GatesDone, Observation, RebaseDone, UnitDone } from '../../src/workflow/types.ts';
import { buildObs, buildPartRecord, buildRecord, buildSpec, KEY } from '../builders.ts';

export { KEY };

let seq = 100;

function base(promptId: string, round: number, part: number, id?: string): { id: string; seq: number; promptId: string; round: number; partNumber: number; finishedAt: string } {
  seq += 1;
  return { id: id ?? partUnitId(KEY, part, promptId, round), seq, promptId, round, partNumber: part, finishedAt: '2026-10-28T10:00:00.000Z' };
}

/** A finished unit of a part. */
export function partUnit(part: number, promptId: string, result: unknown, round = 1, ref?: string): UnitDone {
  return { ...base(promptId, round, part), step: 'unit', ok: true, result, runDir: join(tmpdir(), 'run'), costUsd: 0.5, ...(ref === undefined ? {} : { ref }) };
}

/** A unit of a part that failed. */
export function partFailed(part: number, promptId: string, round = 1): Observation['outcomes'][number] {
  const unitId = partUnitId(KEY, part, promptId, round);
  return { ...base(promptId, round, part), step: 'unit', ok: false, failure: { storyKey: KEY, partNumber: part, unitId, step: promptId, state: 'CODING', kind: 'agent', message: 'stalled', time: '2026-10-28T10:00:00.000Z' } };
}

/** A gate report of one gate. */
export function report(gate: GateReport['gate'], status: GateReport['status'], extra: Partial<GateReport> = {}): GateReport {
  return { gate, status, command: `cmd-${String(gate)}`, durationMs: 5, excerpt: status === 'FAILED' ? 'error: the test failed\nline 2' : '', reason: status === 'PASSED' ? 'ok' : 'it failed', findings: [], ...extra };
}

/** A code gate run of a part. `stage` is `fix`, `pre-pr` or `review`. */
export function partGates(part: number, stage: 'fix' | 'pre-pr' | 'review', reports: GateReport[], round = 1): GatesDone {
  const promptId = stage === 'review' ? 'gate-6' : `gates-${stage}`;
  return { ...base(promptId, round, part), step: 'gates', ok: true, results: reports };
}

/** A rebase step of a part. */
export function partRebase(part: number, conflicts: string[], round = 1, ref?: string): RebaseDone {
  return { ...base('rebase', round, part), step: 'rebase', ok: true, conflicts, clean: conflicts.length === 0, ...(ref === undefined ? {} : { ref }) };
}

/** A plan task. */
export function task(id: string, patch: Partial<PlanTask> = {}): PlanTask {
  return { id, title: id, requirementIds: ['REQ-001'], testCaseIds: ['TC-001'], touches: [`src/${id}.kt`], dependsOn: [], ...patch };
}

/** A story with parts. The first plan of each part has passed unless `fresh` is true. */
export function storyWith(state: StoryRecord['state'], parts: PartRecord[], overrides: Partial<StoryRecord> = {}): StoryRecord {
  const record = buildRecord(state, { parts, ...overrides });
  for (const part of parts) {
    record.handled.commentIds.push(planPassedMarker(KEY, part.number));
  }
  return record;
}

/** A part record with a sub-task key. */
export function part(number: number, state: PartRecord['state'], patch: Partial<PartRecord> = {}): PartRecord {
  const nn = String(number).padStart(2, '0');
  return buildPartRecord({ number, title: `[AI] ${nn} Part ${String(number)}`, slug: `part-${String(number)}`, state, subTaskKey: `${KEY}-${nn}`, branch: `ai/${KEY.toLowerCase()}-${nn}-part-${String(number)}`, ...patch });
}

/** The observation with the facts of some parts. */
export function obsWith(parts: Record<number, PartObservation>, patch: Partial<Observation> = {}): Observation {
  return buildObs({ parts, spec: buildSpec(), ...patch });
}

/** An open pull request. */
export function pullRequest(patch: Partial<PullRequestDetails> = {}): PullRequestDetails {
  return {
    number: 7,
    url: 'https://github.yourcompany.example/yourcompany/sample/pull/7',
    state: 'open',
    draft: true,
    title: 'Add endpoint',
    headBranch: 'ai/x',
    baseBranch: 'main',
    headSha: 'a'.repeat(40),
    merged: false,
    mergeable: true,
    behind: false,
    mergeableState: 'clean',
    body: '',
    labels: [],
    files: [],
    commits: [],
    ...patch,
  };
}

/** A completed check run. */
export function check(name: string, conclusion: CheckRun['conclusion'] = 'success', status: CheckRun['status'] = 'completed'): CheckRun {
  return { id: `chk-${name}`, name, status, ...(status === 'completed' ? { conclusion } : {}), source: 'check-run' };
}

/** A review thread. */
export function thread(id: string, authorType: 'Bot' | 'User', patch: Partial<ReviewThread> = {}): ReviewThread {
  return { id, isResolved: false, isOutdated: false, path: 'src/a.kt', line: 3, authorType, comments: [{ id: `${id}-1`, author: authorType === 'Bot' ? 'copilot' : 'jdoe', authorType, body: 'Please check this line', createdAt: '2026-10-28T10:00:00Z' }], ...patch };
}

/** A high finding. */
export function finding(severity: Finding['severity'] = 'HIGH', ruleId = 'CODE-SPEC-MISSING'): Finding {
  return { id: `${ruleId}-1`, severity, ruleId, quote: 'x', text: 'A problem', fix: 'Fix it' };
}

/** The spec of the tests as a value. */
export function twoPartSpec(): Spec {
  return buildSpec();
}
