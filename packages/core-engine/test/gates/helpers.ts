import type { TestContext } from 'node:test';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { CoverageModel, CoverageReader, ExecOptions, ExecResult, Finding } from '@railhand/core-api';
import { fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import type { FileDiff } from '../../src/gates/diff.ts';
import type { GateDeps, GateExec, GateInput, ReviewRunner } from '../../src/gates/types.ts';
import type { UnitInput, UnitResult } from '../../src/runs/types.ts';

/** A diff of one file with the given added line numbers. */
export function fileDiff(path: string, lines: number[]): FileDiff {
  return {
    path,
    status: 'modified',
    binary: false,
    added: lines.map((line) => ({ line, text: `line ${String(line)}` })),
    removed: [],
    addedCount: lines.length,
    removedCount: 0,
  };
}

/** A diff of one file with the given texts of added and removed lines. Line numbers start at 1. */
export function textDiff(path: string, added: string[], removed: string[] = [], status: FileDiff['status'] = 'modified'): FileDiff {
  return {
    path,
    status,
    binary: false,
    added: added.map((text, index) => ({ line: index + 1, text })),
    removed: removed.map((text, index) => ({ line: index + 1, text })),
    addedCount: added.length,
    removedCount: removed.length,
  };
}

/** One call of the fake `exec`. `line` is the program and the arguments with one space between. */
export interface ExecCall {
  line: string;
  program: string;
  args: string[];
  options: ExecOptions;
}

export type ExecHandler = (call: ExecCall) => Partial<ExecResult> | undefined | Promise<Partial<ExecResult> | undefined>;

/** A fake `exec` that records each call and answers with a scripted result. It may also change files. */
export class FakeExec {
  readonly calls: ExecCall[] = [];
  readonly #handler: ExecHandler;

  constructor(handler: ExecHandler = () => undefined) {
    this.#handler = handler;
  }

  readonly fn: GateExec = async (program, args, options = {}) => {
    const call: ExecCall = { line: [program, ...args].join(' '), program, args, options };
    this.calls.push(call);
    const patch = await this.#handler(call);
    return { exitCode: 0, stdout: '', stderr: '', timedOut: false, ...patch };
  };

  lines(): string[] {
    return this.calls.map((call) => call.line);
  }
}

/** A git repository with one commit on `main` that has `src/A.kt`. */
export async function makeRepo(t: TestContext, files: Record<string, string> = { 'src/A.kt': 'class A\n' }): Promise<string> {
  const dir = await tempDir(t);
  await runGit(['init', '-b', 'main'], { cwd: dir });
  await writeFiles(dir, files);
  await runGit(['add', '-A'], { cwd: dir });
  await runGit(['commit', '-m', 'base'], { cwd: dir });
  return dir;
}

/** Writes files (relative paths) into a folder. */
export async function writeFiles(dir: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), content);
  }
}

/** The input of `runGates` with the defaults of the tests. */
export async function gateInput(t: TestContext, checkout: string, patch: Partial<GateInput> = {}): Promise<GateInput> {
  const baseDir = await tempDir(t);
  return {
    storyKey: 'AB-1',
    partNumber: 1,
    round: 1,
    checkout,
    baseDir,
    baseRef: 'main',
    profile: { commands: {} },
    settings: { gates: CoreConfigSchema.parse({}).gates, maxFixRounds: 3 },
    plan: { part: 1, touches: ['src/', 'pom.xml'], task: 'Do the task' },
    others: [],
    changedModules: [],
    testMode: 'fix',
    env: { PATH: process.env.PATH ?? '' },
    specPart: '# Part 1\n',
    repoKnowledge: 'knowledge',
    ...patch,
  };
}

/** A coverage reader that gives a fixed model and records the path it was asked for. */
export function fakeReader(format: string, model: CoverageModel): CoverageReader & { paths: string[] } {
  const paths: string[] = [];
  return {
    format,
    paths,
    read(path) {
      paths.push(path);
      return Promise.resolve(model);
    },
  };
}

/** A finding for the review tests. */
export function finding(severity: Finding['severity'], ruleId = 'rule-1', id = 'F1'): Finding {
  return { id, severity, ruleId, quote: 'q', text: 'text', fix: 'fix' };
}

/** A review runner that records the inputs and answers by prompt ID with raw findings. */
export class FakeReviewer implements ReviewRunner {
  readonly inputs: UnitInput[] = [];
  readonly #answers: Record<string, unknown[] | undefined>;

  constructor(answers: Record<string, unknown[] | undefined> = {}) {
    this.#answers = answers;
  }

  run(input: UnitInput): Promise<UnitResult> {
    this.inputs.push(input);
    const findings = this.#answers[input.promptId];
    if (findings === undefined && input.promptId in this.#answers) {
      return Promise.resolve({ ok: false, unitId: 'u', promptId: input.promptId, runDir: '/x', error: new OrchError('agent', 'agent failed'), outcome: 'failed', costUsd: 0, runs: 1 });
    }
    return Promise.resolve({
      ok: true,
      unitId: `${input.storyKey}:${input.promptId}:${String(input.round)}`,
      promptId: input.promptId,
      outputSchema: 'findings',
      runDir: '/x',
      result: { findings: findings ?? [], summary: 'done' },
      costUsd: 0.5,
      repaired: false,
      runs: 1,
    });
  }
}

/** The dependencies of `runGates` for the tests. */
export function gateDeps(patch: Partial<GateDeps> & { exec?: GateExec } = {}): GateDeps {
  return {
    exec: new FakeExec().fn,
    coverage: [],
    agents: new FakeReviewer(),
    clock: fixedClock('2026-01-01T00:00:00Z'),
    mask: (text) => text,
    ...patch,
  };
}

/** A fake `gitleaks` program in a new folder. Returns the PATH that finds it first. */
export async function fakeGitleaks(t: TestContext, script: string): Promise<string> {
  const dir = await tempDir(t);
  const file = join(dir, 'gitleaks');
  await writeFile(file, `#!/bin/sh\n${script}\n`);
  await chmod(file, 0o755);
  return `${dir}:${process.env.PATH ?? ''}`;
}

/** The item at an index. It throws when there is none, so a test fails with a clear message and the type is not `undefined`. */
export function at<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error(`no item at index ${String(index)}`);
  return item;
}
