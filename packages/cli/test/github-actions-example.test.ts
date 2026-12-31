import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, '..');
const workflowFile = join(packageDir, 'examples', 'github-actions', 'railhand.yml');
const text = readFileSync(workflowFile, 'utf8');

interface Step {
  name?: string;
  id?: string;
  uses?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
  'timeout-minutes'?: number;
}

interface Job {
  if?: string;
  needs?: string;
  'timeout-minutes'?: number;
  concurrency?: { group: string; 'cancel-in-progress'?: boolean };
  strategy?: { 'max-parallel'?: number; matrix?: Record<string, string> };
  permissions?: Record<string, string>;
  steps: Step[];
}

interface Workflow {
  on: {
    schedule: { cron: string }[];
    workflow_dispatch: { inputs: Record<string, unknown> };
    issue_comment?: unknown;
    pull_request_review?: unknown;
  };
  jobs: Record<string, Job>;
}

const workflow = parse(text) as Workflow;

function job(name: string): Job {
  const found = workflow.jobs[name];
  assert.ok(found !== undefined, `the job ${name} exists`);
  return found;
}

function stepsOf(name: string): Step[] {
  return job(name).steps;
}

/** The steps of the job `run` that restore or save a cache with one of the actions `actions/cache`, `/restore` or `/save`. */
function cacheSteps(action: 'cache' | 'cache/restore' | 'cache/save'): Step[] {
  return stepsOf('run').filter((step) => step.uses?.startsWith(`actions/${action}@`) === true);
}

test('TC-1003 the triggers are a schedule every 10 minutes, a manual start with the input issue, and the two optional events', () => {
  assert.ok(workflow.on.schedule.some((entry) => entry.cron === '*/10 * * * *'));
  assert.ok('issue' in workflow.on.workflow_dispatch.inputs);
  assert.ok('issue_comment' in workflow.on);
  assert.ok('pull_request_review' in workflow.on);
});

test('TC-1003 the first job lists the due stories as JSON and the matrix job runs one story with a concurrency group and max-parallel 1', () => {
  const list = stepsOf('list-due').map((step) => step.run ?? '').join('\n');
  assert.match(list, /railhand run-once --list-due --json/);
  const run = job('run');
  assert.equal(run.needs, 'list-due');
  const { strategy, concurrency } = run;
  assert.ok(strategy !== undefined && concurrency !== undefined);
  assert.equal(strategy['max-parallel'], 1);
  assert.match(String(strategy.matrix?.key), /fromJson\(needs\.list-due\.outputs\.keys\)/);
  assert.equal(concurrency.group, 'railhand-${{ matrix.key }}');
  assert.equal(concurrency['cancel-in-progress'], false);
  assert.ok(stepsOf('run').some((step) => /railhand run-once .*--issue/.test(step.run ?? '')));
  assert.match(text, /# This number must equal limits\.maxParallelRuns/);
});

test('TC-1003 the matrix job uses an App token, the work folder, both caches, a step limit below the job limit and an upload that always runs', () => {
  const steps = stepsOf('run');
  assert.ok(steps.some((step) => step.uses?.startsWith('actions/create-github-app-token@') === true));
  const agent = steps.find((step) => (step.run ?? '').includes('railhand run-once'));
  assert.ok(agent !== undefined);
  assert.equal(agent.env?.RAILHAND__WORK_DIR, '${{ runner.temp }}/railhand');
  const caches = [...cacheSteps('cache/restore'), ...cacheSteps('cache')];
  const knowledge = caches.find((step) => step.with?.path?.includes('repos/*/knowledge') === true);
  assert.match(knowledge?.with?.key ?? '', /github\.repository.*steps\.week\.outputs\.iso/);
  const build = caches.find((step) => step.with?.path?.includes('~/.m2') === true);
  for (const folder of ['~/.m2', '~/.gradle', '~/.npm']) assert.ok(build?.with?.path?.includes(folder) === true, folder);
  assert.match(build?.with?.key ?? '', /github\.repository.*steps\.week\.outputs\.iso/);
  const jobLimit = job('run')['timeout-minutes'];
  assert.ok(agent['timeout-minutes'] !== undefined && jobLimit !== undefined && agent['timeout-minutes'] < jobLimit);
  const upload = steps.find((step) => step.uses?.startsWith('actions/upload-artifact@') === true);
  assert.equal(upload?.if, 'always()');
});

test('TC-1003 the watchdog runs on the second schedule with actions write and the GITHUB_TOKEN, and starts the workflow after 30 minutes', () => {
  assert.equal(workflow.on.schedule.length, 2);
  const watchdog = job('watchdog');
  assert.equal(watchdog.permissions?.actions, 'write');
  assert.equal(watchdog.if, `github.event.schedule == '${workflow.on.schedule[1]?.cron ?? ''}'`);
  const step = watchdog.steps[0];
  assert.ok(step !== undefined);
  assert.equal(step.env?.GITHUB_TOKEN, '${{ secrets.GITHUB_TOKEN }}');
  const script = step.run ?? '';
  assert.match(script, /gh run list/);
  assert.match(script, /-gt 1800/);
  assert.match(script, /gh workflow run railhand\.yml/);
  assert.ok((job('list-due').if ?? '').startsWith(`github.event.schedule != '${workflow.on.schedule[1]?.cron ?? ''}'`));
});

test('TC-1003 a comment or a review of a bot does not start the first job, so the own comments of the orchestrator make no loop', () => {
  const condition = job('list-due').if ?? '';
  assert.match(condition, /github\.event\.comment\.user\.type != 'Bot'/);
  assert.match(condition, /github\.event\.review\.user\.type != 'Bot'/);
});

test('TC-1003 both global installs pin the version, the agent version is a placeholder to replace, and no install script runs', () => {
  assert.match(text, /RAILHAND_CLAUDE_CODE_VERSION: "X\.Y\.Z"/);
  const installs = Object.values(workflow.jobs).flatMap((entry) => entry.steps.map((step) => step.run ?? '')).filter((run) => run.includes('npm install'));
  assert.ok(installs.length >= 2);
  for (const run of installs) {
    assert.doesNotMatch(run, /@anthropic-ai\/claude-code"/, 'the agent package has a version');
    assert.match(run, /@railhand\/cli@\$\{RAILHAND_VERSION\}/);
  }
  assert.match(installs.join('\n'), /@anthropic-ai\/claude-code@\$\{RAILHAND_CLAUDE_CODE_VERSION\}/);
  for (const run of installs) assert.match(run, /--ignore-scripts /);
});

test('TC-1003 secrets are used by name only, and input and matrix values go through environment variables, not into scripts', () => {
  assert.doesNotMatch(text, /(ghp_|github_pat_|sk-ant-|-----BEGIN)/);
  for (const [name, entry] of Object.entries(workflow.jobs)) {
    for (const step of entry.steps) {
      assert.doesNotMatch(step.run ?? '', /\$\{\{\s*(inputs|matrix|github\.event|secrets)\./, `${name}: ${step.name ?? step.run ?? ''}`);
    }
  }
});

test('TC-1003 the example workflow calls no external jq program', () => {
  for (const step of Object.values(workflow.jobs).flatMap((entry) => entry.steps)) {
    assert.doesNotMatch(step.run ?? '', /(^|\s)jq(\s|$)/);
  }
});

test('TC-1005 the core guide has the section "Debug GitHub Actions mode locally" with the three ways', () => {
  const guide = readFileSync(join(packageDir, '..', 'core-engine', 'README.md'), 'utf8');
  const heading = '## Debug GitHub Actions mode locally';
  assert.ok(guide.includes(heading), 'the heading exists');
  const section = (guide.split(heading)[1] ?? '').split('\n## ')[0] ?? '';
  assert.match(section, /railhand run-once --mode github-actions --fresh-work-dir/);
  assert.match(section, /--issue/);
  assert.match(section, /--dry-run/);
  assert.match(section, /\bact\b/);
});

const LIST_FILTER = String.raw`.[] | "\(.databaseId) \(.createdAt | fromdateiso8601)"`;
const VIEW_FILTER = '[.jobs[] | select(.name == "list-due" and .conclusion == "success")] | length';

// The fake `gh` answers `run list` and `run view` from JSON files with Node.js, so the test needs no external `jq`.
// It accepts only the two `--jq` filters of the workflow, so a changed filter fails here too. `gh workflow run` writes a line to `calls.txt`.
const FAKE_GH = [
  '#!/usr/bin/env node',
  "import { appendFileSync, readFileSync } from 'node:fs';",
  "import { join } from 'node:path';",
  'const args = process.argv.slice(2);',
  "const dir = process.env.FAKE_DIR ?? '';",
  "const at = args.indexOf('--jq');",
  "const filter = at === -1 ? '' : (args[at + 1] ?? '');",
  `const listFilter = ${JSON.stringify(LIST_FILTER)};`,
  `const viewFilter = ${JSON.stringify(VIEW_FILTER)};`,
  "if (args[0] === 'run' && args[1] === 'list') {",
  "  if (filter !== listFilter) throw new Error('unexpected --jq filter: ' + filter);",
  "  for (const run of JSON.parse(readFileSync(join(dir, 'runs.json'), 'utf8'))) {",
  "    console.log(run.databaseId + ' ' + Math.floor(Date.parse(run.createdAt) / 1000));",
  '  }',
  "} else if (args[0] === 'run' && args[1] === 'view') {",
  "  if (filter !== viewFilter) throw new Error('unexpected --jq filter: ' + filter);",
  "  const jobs = JSON.parse(readFileSync(join(dir, 'jobs-' + args[2] + '.json'), 'utf8')).jobs;",
  "  console.log(jobs.filter((job) => job.name === 'list-due' && job.conclusion === 'success').length);",
  "} else if (args[0] === 'workflow' && args[1] === 'run') {",
  "  appendFileSync(join(dir, 'calls.txt'), 'dispatch ' + args[2] + '\\n');",
  '} else {',
  "  console.error('unexpected gh call: ' + args.join(' '));",
  '  process.exit(1);',
  '}',
].join('\n');

/** The bash of Git for Windows, because the `bash` on PATH can be the WSL stub. */
function bashPath(): string {
  if (process.platform !== 'win32') return 'bash';
  const gitBash = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe');
  return existsSync(gitBash) ? gitBash : 'bash';
}

interface BashResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Runs a workflow script from a file, so no command text goes through `bash -c`. */
function runBash(script: string, env: Record<string, string>): BashResult {
  const dir = mkdtempSync(join(tmpdir(), 'railhand-bash-'));
  try {
    const file = join(dir, 'script.sh');
    writeFileSync(file, script);
    const result = spawnSync(bashPath(), [file.replaceAll('\\', '/')], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' });
    if (result.error !== undefined) return { status: null, stdout: '', stderr: result.error.message };
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface FakeRun {
  id: number;
  minutesAgo: number;
  /** Conclusion of the job `list-due`. A run of the watchdog has `skipped`. */
  listDue: 'success' | 'skipped';
}

/** Runs the script of the watchdog with a fake `gh`. Returns true when it started the workflow. */
function watchdogStarts(runs: FakeRun[]): boolean {
  const dir = mkdtempSync(join(tmpdir(), 'railhand-watchdog-'));
  try {
    const now = Date.now();
    const list = runs.map((run) => ({ databaseId: run.id, createdAt: new Date(now - run.minutesAgo * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z') }));
    writeFileSync(join(dir, 'runs.json'), JSON.stringify(list));
    for (const run of runs) {
      const jobs = [
        { name: 'list-due', conclusion: run.listDue },
        { name: 'run', conclusion: 'skipped' },
        { name: 'watchdog', conclusion: run.listDue === 'success' ? 'skipped' : 'success' },
      ];
      writeFileSync(join(dir, `jobs-${String(run.id)}.json`), JSON.stringify({ jobs }));
    }
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), FAKE_GH);
    chmodSync(join(bin, 'gh'), 0o755);
    const script = job('watchdog').steps[0]?.run ?? '';
    const result = runBash(script, { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, FAKE_DIR: dir });
    assert.equal(result.status, 0, result.stderr);
    const calls = join(dir, 'calls.txt');
    return existsSync(calls) && readFileSync(calls, 'utf8').trim() === 'dispatch railhand.yml';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('TC-1003 the watchdog ignores its own successful runs and counts only runs where list-due ended with success', () => {
  // The last work run is 3 hours old. The runs of the watchdog are newer, and they also ended with success.
  assert.equal(
    watchdogStarts([
      { id: 5, minutesAgo: 3, listDue: 'skipped' },
      { id: 4, minutesAgo: 33, listDue: 'skipped' },
      { id: 3, minutesAgo: 180, listDue: 'success' },
    ]),
    true,
  );
  // A fresh work run is behind a newer watchdog run: nothing to do.
  assert.equal(
    watchdogStarts([
      { id: 9, minutesAgo: 3, listDue: 'skipped' },
      { id: 8, minutesAgo: 10, listDue: 'success' },
    ]),
    false,
  );
  // Only watchdog runs, or no run at all: start the workflow.
  assert.equal(watchdogStarts([{ id: 7, minutesAgo: 3, listDue: 'skipped' }]), true);
  assert.equal(watchdogStarts([]), true);
});

// `gh` runs its `--jq` filters with its own jq engine. The fake above only compares their text, so these tests run the
// filters of the workflow with the program `jq`. CI must have it. On a computer without `jq` only these tests are skipped.
const jqMissing = spawnSync('jq', ['--version']).status !== 0;
const jqSkip = jqMissing && process.env.CI !== 'true' && 'jq is not installed';

/** The output lines of one `--jq` filter of the watchdog for a JSON value. `command` is the start of the `gh` call. */
function filterOfWatchdog(command: 'gh run list' | 'gh run view', input: unknown): string[] {
  const script = job('watchdog').steps[0]?.run ?? '';
  const filter = new RegExp(`${command} [^)]*?--jq '([^']*)'`).exec(script)?.[1];
  assert.ok(filter !== undefined, `the call of ${command} has a --jq filter`);
  const result = spawnSync('jq', ['-r', filter], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  // `jq` for Windows ends a line with CR LF.
  return result.stdout.split(/\r?\n/).filter((line) => line !== '');
}

test('TC-1003 jq runs the run list filter of the watchdog: one line with the ID and the time in seconds for each run', { skip: jqSkip }, () => {
  const runs = [
    { databaseId: 5, createdAt: '2026-01-01T00:00:00Z' },
    { databaseId: 4, createdAt: '2025-12-31T23:59:00Z' },
  ];
  assert.deepEqual(filterOfWatchdog('gh run list', runs), ['5 1767225600', '4 1767225540']);
  assert.deepEqual(filterOfWatchdog('gh run list', []), []);
});

test('TC-1003 jq runs the run view filter of the watchdog: it counts only a job list-due that ended with success', { skip: jqSkip }, () => {
  const count = (...jobs: [string, string][]): string[] => filterOfWatchdog('gh run view', { jobs: jobs.map(([name, conclusion]) => ({ name, conclusion })) });
  assert.deepEqual(count(['list-due', 'success'], ['run', 'skipped']), ['1']);
  assert.deepEqual(count(['list-due', 'skipped'], ['watchdog', 'success']), ['0']);
  assert.deepEqual(count(['list-due', 'failure'], ['run', 'success']), ['0']);
});

/** Runs the `list-due` script for one issue input and returns its result and `GITHUB_OUTPUT` text. */
function listDueWith(issue: string): BashResult & { output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'railhand-list-due-'));
  try {
    const output = join(dir, 'github-output.txt');
    writeFileSync(output, '');
    const script = stepsOf('list-due').find((step) => step.name === 'List the stories that are due')?.run;
    assert.ok(script !== undefined);
    const result = runBash(script, { GITHUB_OUTPUT: output, ISSUE_INPUT: issue, ACTION: 'run' });
    return { ...result, output: readFileSync(output, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('TC-1003 the issue input check accepts one issue key only', () => {
  const valid = listDueWith('PAY-123');
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.output, /^keys=\["PAY-123"\]$/m);
  assert.match(valid.output, /^has-work=true$/m);
  for (const issue of ['PAY-123\nanything', 'PAY-123\n', 'PAY-123\r']) {
    const rejected = listDueWith(issue);
    assert.notEqual(rejected.status, 0, JSON.stringify(issue));
    assert.match(rejected.stderr, /The input issue must look like PAY-123\./);
    assert.equal(rejected.output, '');
  }
});

test('TC-1006 the manual start has the input action (run, resume, cancel) that runs the CLI command of the block report', () => {
  const inputs = workflow.on.workflow_dispatch.inputs as Record<string, { options?: string[]; default?: string; type?: string } | undefined>;
  const action = inputs.action;
  assert.ok(action !== undefined);
  assert.deepEqual(action.options, ['run', 'resume', 'cancel']);
  assert.equal(action.default, 'run');
  const run = stepsOf('run').map((step) => step.run ?? '').join('\n');
  assert.match(run, /railhand resume "\$\{ISSUE_KEY\}" --mode github-actions/);
  assert.match(run, /railhand cancel "\$\{ISSUE_KEY\}" --mode github-actions/);
  assert.match(run, /railhand run-once --mode github-actions --issue "\$\{ISSUE_KEY\}"/);
  // The job has the folder of its own story only, so no other story may run in it.
  for (const command of ['resume', 'cancel']) assert.match(run, new RegExp(`railhand ${command} "\\$\\{ISSUE_KEY\\}" [^\n]*--issue "\\$\\{ISSUE_KEY\\}"`));
  const list = stepsOf('list-due').map((step) => step.run ?? '').join('\n');
  assert.match(list, /ACTION/, 'an action other than run needs an issue');
});

test('TC-1006 both jobs install gitleaks, and the install of the agent runs its own postinstall script', () => {
  for (const name of ['list-due', 'run']) {
    assert.ok(stepsOf(name).some((step) => (step.run ?? '').includes('gitleaks_${GITLEAKS_VERSION}_linux_x64')), `${name} installs gitleaks`);
  }
  const install = stepsOf('run').map((step) => step.run ?? '').join('\n');
  assert.match(install, /install\.cjs/);
  assert.match(install, /claude --version/);
});

test('TC-1006 the knowledge cache has a new key for each run and story, and keeps repository.md next to knowledge', () => {
  const knowledge = cacheSteps('cache/restore').find((step) => step.with?.path?.includes('repos/*/knowledge') === true);
  assert.ok(knowledge !== undefined);
  const path = knowledge.with?.path ?? '';
  assert.ok(path.includes('repos/*/repository.md'), 'a restored folder keeps its name');
  const key = knowledge.with?.key ?? '';
  assert.match(key, /github\.run_id/, 'a cache is never overwritten, so each run saves its own');
  assert.match(key, /matrix\.key/, 'the runs of the stories of one workflow run do not use one key');
  const restore = knowledge.with?.['restore-keys'] ?? '';
  assert.match(restore, /railhand-knowledge-\$\{\{ github\.repository \}\}-\$\{\{ steps\.week\.outputs\.iso \}\}-/);
});

test('TC-1006 the story folder is cached for each story, because the spec of a story in SPEC_REVIEW is a file of that folder', () => {
  const story = cacheSteps('cache/restore').find((step) => step.with?.path?.includes('railhand/stories/') === true);
  assert.ok(story !== undefined);
  assert.match(story.with?.path ?? '', /stories\/\$\{\{ matrix\.key \}\}/);
  assert.match(story.with?.key ?? '', /matrix\.key.*github\.run_id/);
  assert.match(story.with?.['restore-keys'] ?? '', /matrix\.key/);
});

test('TC-1003 a review only starts a run on the default branch, so no job works with a cache or the secrets in the scope of the pull request', () => {
  // GitHub runs a `pull_request_review` workflow for the merge commit. A cache saved there is not seen by the scheduled runs.
  assert.match(job('list-due').if ?? '', /github\.event_name != 'pull_request_review'/);
  assert.equal(job('run').needs, 'list-due');
  const review = job('after-review');
  const condition = review.if ?? '';
  assert.match(condition, /github\.event_name == 'pull_request_review'/);
  assert.match(condition, /github\.event\.review\.user\.type != 'Bot'/, 'the own reviews of the orchestrator start no run');
  assert.match(condition, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.deepEqual(review.permissions, { actions: 'write' });
  assert.deepEqual(review.steps.map((step) => step.uses), [undefined]);
  const start = review.steps[0];
  assert.ok(start !== undefined);
  assert.deepEqual(start.env, { GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}', GH_REPO: '${{ github.repository }}' });
  assert.equal(start.run?.trim(), 'gh workflow run railhand.yml');
});

test('TC-1003 the upload takes log files only, never a run folder with the prompts and the story text', () => {
  const upload = stepsOf('run').find((step) => step.uses?.startsWith('actions/upload-artifact@') === true);
  const paths = (upload?.with?.path ?? '').split('\n').filter((line) => line !== '');
  assert.deepEqual(paths, ['${{ runner.temp }}/railhand/logs/', '${{ runner.temp }}/railhand/stories/*/logs/run-log.jsonl']);
});

test('TC-1003 the tools are installed before the build caches are restored, so a cache of an earlier story cannot reach the install', () => {
  const steps = stepsOf('run');
  const install = steps.findIndex((step) => (step.run ?? '').includes('npm install --global'));
  const restore = steps.findIndex((step) => step.with?.path?.includes('~/.npm') === true);
  assert.ok(install >= 0 && restore >= 0);
  assert.ok(install < restore, 'the build caches hold ~/.npm, which the builds of earlier stories wrote');
});

/** The restore and the save step of the Railhand state that has `part` in its path. */
function stateCache(part: string): { restore: Step; save: Step } {
  const restore = cacheSteps('cache/restore').find((step) => step.with?.path?.includes(part) === true);
  const save = cacheSteps('cache/save').find((step) => step.with?.path?.includes(part) === true);
  assert.ok(restore !== undefined && save !== undefined, `${part} has a restore step and a save step`);
  return { restore, save };
}

test('TC-1006 the state of Railhand is saved also after a failed or cancelled run, and a re-run can save again', () => {
  const steps = stepsOf('run');
  const agent = steps.findIndex((step) => step.id === 'railhand');
  const check = steps.findIndex((step) => step.id === 'state');
  assert.ok(agent >= 0 && check > agent);
  // Without the step `railhand` the folders are only what the restore gave, or parts of it. Then nothing is saved.
  assert.equal(steps[check]?.if, "always() && steps.railhand.outcome != 'skipped'");
  for (const [part, output] of [['railhand/stories/', 'story'], ['repos/*/knowledge', 'knowledge']] as const) {
    const { restore, save } = stateCache(part);
    assert.equal(save.if, `always() && steps.state.outputs.${output} == 'true'`);
    assert.ok(steps.indexOf(restore) < agent && steps.indexOf(save) > check);
    // The path is a part of the version of a cache, so another path would never be found again.
    assert.equal(save.with?.path, restore.with?.path);
    assert.ok(restore.id !== undefined);
    assert.equal(save.with?.key, `\${{ steps.${restore.id}.outputs.cache-primary-key }}`);
    assert.match(restore.with?.key ?? '', /github\.run_id.*github\.run_attempt/);
    assert.doesNotMatch(restore.with?.['restore-keys'] ?? '', /run_id|run_attempt/, 'the newest state of an earlier run is found');
  }
  assert.equal(cacheSteps('cache').filter((step) => step.with?.path?.includes('railhand') === true).length, 0, 'actions/cache saves only after a successful job');
});

test('TC-1006 no cache holds the whole work folder, so the lock file of a killed job is never restored', () => {
  const paths = [...cacheSteps('cache/restore'), ...cacheSteps('cache/save')].flatMap((step) => (step.with?.path ?? '').split('\n')).filter((line) => line !== '');
  for (const path of paths) assert.match(path, /^\$\{\{ runner\.temp \}\}\/railhand\/(stories\/\$\{\{ matrix\.key \}\}|repos\/\*\/(knowledge|repository\.md))$/);
});

/** Runs the script of the step that checks the state, on a work folder with the given files. */
function checkState(files: string[], outcome: string): { output: string; left: string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'railhand-state-'));
  try {
    const output = join(dir, 'github-output.txt');
    writeFileSync(output, '');
    const work = join(dir, 'work');
    for (const file of files) {
      mkdirSync(dirname(join(work, file)), { recursive: true });
      // A name with a slash at the end is an empty folder.
      if (!file.endsWith('/')) writeFileSync(join(work, file), 'x');
      else mkdirSync(join(work, file), { recursive: true });
    }
    const script = stepsOf('run').find((step) => step.id === 'state')?.run;
    assert.ok(script !== undefined);
    const result = runBash(script, { GITHUB_OUTPUT: output, STATE_DIR: work.replaceAll('\\', '/'), ISSUE_KEY: 'PAY-1', RUN_OUTCOME: outcome });
    assert.equal(result.status, 0, result.stderr);
    return { output: readFileSync(output, 'utf8'), left: files.filter((file) => existsSync(join(work, file))) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('TC-1006 a missing or empty state folder is not saved, so it never replaces a good state', () => {
  assert.equal(checkState([], 'failure').output, '');
  assert.equal(checkState(['stories/PAY-1/logs/', 'repos/a/knowledge/'], 'failure').output, '');
  assert.equal(checkState(['stories/PAY-2/spec.md'], 'success').output, '', 'the folder of another story is not saved');
  assert.equal(checkState(['stories/PAY-1/spec.md'], 'failure').output, 'story=true\n');
  assert.equal(checkState(['repos/a/repository.md'], 'cancelled').output, 'knowledge=true\n');
  assert.equal(checkState(['stories/PAY-1/spec.md', 'repos/a/knowledge/map.md'], 'success').output, 'story=true\nknowledge=true\n');
});

test('TC-1006 after a run that did not succeed the agent logs are removed before the save, because a killed run did not mask them', () => {
  const logs = ['stories/PAY-1/logs/agents/u1/agent.log', 'stories/PAY-1/PAY-1-01/logs/agents/u2/agent.log'];
  const files = ['stories/PAY-1/spec.md', 'stories/PAY-1/logs/agents/u1/report.md', ...logs];
  for (const outcome of ['failure', 'cancelled']) assert.deepEqual(checkState(files, outcome).left, files.slice(0, 2), outcome);
  assert.deepEqual(checkState(files, 'success').left, files, 'a run that ended well has masked its logs');
});
