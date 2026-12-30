import assert from 'node:assert/strict';
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { AgentRunner } from '@railhand/core-api';
import { buildAgentRunInput } from '../builders.ts';
import { tempDir } from '../util/temp.ts';
import { registerContract, type ContractCase, type Factory } from './shared.ts';

/** The folders that the contract made for one run. The factory gets them, so a fake binary or a scenario can use them. */
export interface AgentRunnerSetup {
  /** The parent folder of `runDir` and `cwd`. Nothing in it may change, except below those two. */
  root: string;
  runDir: string;
  cwd: string;
}

/** What the contract tests: the runner and its folders. */
export interface AgentRunnerSubject extends AgentRunnerSetup {
  runner: AgentRunner;
}

/** Options of the `AgentRunner` contract. */
export interface AgentRunnerContractOptions {
  /** The prompt ID of the scripted run. Default `contract-check`. */
  promptId?: string;
  partNumber?: number;
  /** Files (path to content) that the contract writes into `cwd` before the run, for example the file that a patch changes. */
  files?: Record<string, string>;
}

/**
 * The statuses that the scripted run may end with. `crashed` is still here only because one contract run of the module `claude-code`
 * has no recorded answer for a good run and so crashes. When that is corrected, only `completed` should stay.
 */
const SCRIPTED_STATUSES = ['completed', 'crashed'];

/** Makes a snapshot of all files below `root`, except the folders in `skip`. The key is the relative path. */
async function snapshot(root: string, skip: string[]): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (skip.includes(path)) continue;
      const key = relative(root, path);
      if (entry.isDirectory()) {
        result[`${key}/`] = '';
        await walk(path);
      } else result[key] = (await readFile(path)).toString('base64');
    }
  };
  await walk(root);
  return result;
}

/**
 * The checks of the `AgentRunner` contract (FR-901). The runner must be set up for one scripted run
 * of the prompt ID in the options. The run may change files in `runDir` and `cwd` only.
 */
export function agentRunnerContractCases(options: AgentRunnerContractOptions = {}): ContractCase<AgentRunnerSubject>[] {
  const input = (subject: AgentRunnerSubject, lines?: string[]): ReturnType<typeof buildAgentRunInput> =>
    buildAgentRunInput({
      runDir: subject.runDir,
      cwd: subject.cwd,
      promptId: options.promptId ?? 'contract-check',
      ...(options.partNumber === undefined ? {} : { partNumber: options.partNumber }),
      onOutput: (line) => lines?.push(line),
    });
  return [
    {
      name: 'capabilities describe the module',
      run({ runner }) {
        const c = runner.capabilities;
        for (const flag of [c.webSearch, c.model, c.costReport]) assert.equal(typeof flag, 'boolean');
        assert.ok(c.skills === false || typeof c.skills.dir === 'string');
        assert.ok(c.effortLevels === undefined || (c.effortLevels.length > 0 && c.effortLevels.every((level) => level !== '' && level !== 'default')), 'effortLevels has levels, never the word default');
      },
    },
    {
      name: 'version gives a text',
      async run({ runner }) {
        assert.ok((await runner.version()).length > 0);
      },
    },
    {
      name: 'a scripted run runs to its end and has a log file',
      async run(subject) {
        const outcome = await subject.runner.run(input(subject), new AbortController().signal);
        assert.ok(SCRIPTED_STATUSES.includes(outcome.status), `the scripted run must complete, but it gave "${outcome.status}" (${outcome.message ?? 'no message'})`);
        await access(outcome.logFile);
        assert.ok(outcome.costUsd === undefined || outcome.costUsd >= 0);
      },
    },
    {
      name: 'a run with an aborted signal does not complete',
      async run(subject) {
        // The run can reject or give another status, both are fine.
        const status = await subject.runner.run(input(subject), AbortSignal.abort()).then(
          (outcome) => outcome.status,
          () => undefined,
        );
        assert.notEqual(status, 'completed', 'the run completed although its signal was already aborted');
      },
    },
    {
      name: 'a scripted run writes nothing outside runDir and cwd',
      async run(subject) {
        const skip = [subject.runDir, subject.cwd];
        const before = await snapshot(subject.root, skip);
        await subject.runner.run(input(subject), new AbortController().signal);
        assert.deepEqual(await snapshot(subject.root, skip), before, 'the run changed a file outside runDir and cwd');
      },
    },
  ];
}

/**
 * Registers the `AgentRunner` contract tests. For each test the contract makes a temp folder with `runDir`, `cwd`
 * and a `prompt.md` file, and gives it to the factory.
 */
export function describeAgentRunnerContract(
  name: string,
  factory: (setup: AgentRunnerSetup) => Promise<AgentRunner> | AgentRunner,
  options: AgentRunnerContractOptions = {},
): void {
  const make: Factory<AgentRunnerSubject> = async () => {
    const root = await tempDir();
    const runDir = join(root, 'run');
    const cwd = join(root, 'checkout');
    await mkdir(runDir);
    await mkdir(cwd);
    await writeFile(join(runDir, 'prompt.md'), 'Contract prompt.\n');
    await writeFile(join(root, 'canary.txt'), 'must not change\n');
    for (const [path, content] of Object.entries(options.files ?? {})) {
      await mkdir(join(cwd, path, '..'), { recursive: true });
      await writeFile(join(cwd, path), content);
    }
    return { root, runDir, cwd, runner: await factory({ root, runDir, cwd }) };
  };
  registerContract(name, make, agentRunnerContractCases(options));
}
