import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { Clock, CoverageReader, Finding, ModuleLogger, ReviewCheck } from '@railhand/core-api';
import { z } from 'zod';
import type { CoreConfig } from '../config/core-schema.ts';
import { crapSection } from '../gates/excerpt.ts';
import { runGates } from '../gates/runner.ts';
import { runGate1 } from '../gates/spec-gates.ts';
import { installDependencies, installFailure } from '../gates/install.ts';
import type { GateDeps, GateExec, GateResult, ReviewRunner } from '../gates/types.ts';
import { knowledgeDirOf } from '../knowledge/kinds.ts';
import { atomicWrite, isDir } from '../platform/files.ts';
import { GitGuard } from '../runs/git-guard.ts';
import { buildAgentEnv } from '../runs/sandbox.ts';
import { workPaths } from '../work/layout.ts';
import { forAutonomy } from '../workflow/autonomy.ts';
import type { FileProfileService, ProfileFacts } from './profile-service.ts';
import { readOverridePaths } from './override-paths.ts';
import { runPullRequestGates } from './review-gates.ts';
import type { CodeGateRequest, GateReport, GateRequest, GateService, InstallRequest, PullRequestGateRequest, PullRequestGateResult, SpecGateRequest } from './services.ts';
import { readJsonFile, readTextOr } from '../actions/json-file.ts';

/** What the gate adapter needs from the composition root. */
export interface GateAdapterOptions {
  workDir: string;
  config: Pick<CoreConfig, 'gates' | 'limits'>;
  exec: GateExec;
  coverage: readonly CoverageReader[];
  agents: ReviewRunner;
  clock: Clock;
  /** Hides secrets in the log excerpt that goes to a fix agent (AC-804.5). */
  mask(text: string): string;
  logger?: ModuleLogger;
  profiles: FileProfileService;
  reviewChecks: readonly ReviewCheck[];
  /** A copy of `process.env` for the sandbox filter. */
  baseEnv: Record<string, string>;
  /** Names of build credentials (`buildCredentials` of the sandbox). */
  buildCredentials?: readonly string[];
  folderOf: (repository: string) => string;
  /** The guard around the profile commands (AC-606.11). Default: one with its records in `<workDir>/git-state/`. */
  gitGuard?: GitGuard;
}

const KNOWLEDGE_FILES = ['profile.md', 'standards.md', 'limitations.md', 'overrides.md'];

/** The file in the folder of a part that names the files that the format command changed. */
const FORMAT_CHANGED_FILE = 'format-changed.json';
const FormatChanged = z.object({ schemaVersion: z.literal(1), files: z.array(z.string()) });

/** The files that the format command changed in the earlier gate runs of a part. */
async function readFormatChanged(baseDir: string): Promise<string[]> {
  return (await readJsonFile(join(baseDir, FORMAT_CHANGED_FILE), FormatChanged))?.files ?? [];
}

/**
 * Adds the files that the format command changed in this run to the record of the part. They stay in the diff of the part,
 * but the next run of the formatter does not change them again. Without the record the `touches` check of that run fails on them (AC-408.6).
 */
async function saveFormatChanged(baseDir: string, earlier: readonly string[], results: readonly GateResult[]): Promise<void> {
  const changed = results.find((result) => result.gate === 2)?.changedFiles ?? [];
  const files = [...new Set([...earlier, ...changed])].sort();
  if (files.length === earlier.length) return;
  await atomicWrite(join(baseDir, FORMAT_CHANGED_FILE), `${JSON.stringify({ schemaVersion: 1, files }, null, 2)}\n`);
}

/** The knowledge text of a repository for the reviews: the rule files and the best practices. */
export async function knowledgeText(workDir: string, folder: string): Promise<string> {
  const dir = knowledgeDirOf(workDir, folder);
  const parts: string[] = [];
  for (const name of KNOWLEDGE_FILES) {
    const content = await readTextOr(join(dir, name), '');
    if (content !== '') parts.push(`<!-- file: ${name} -->\n${content}`);
  }
  const practices = await readdir(join(dir, 'best-practices')).catch(() => [] as string[]);
  for (const name of practices.filter((entry) => entry.endsWith('.md')).sort()) {
    parts.push(`<!-- file: best-practices/${name} -->\n${await readTextOr(join(dir, 'best-practices', name), '')}`);
  }
  return parts.join('\n\n');
}

function allFindings(result: GateResult): Finding[] {
  return [...(result.scriptFindings ?? []), ...(result.reviews ?? []).flatMap((review) => review.findings)];
}

/** Makes the `GateReport` of one `GateResult`. Gate 5 gives `conflicts`, Gate 3 gives `notRun`, Gates 1 and 6 give all findings. */
export function toReport(result: GateResult): GateReport {
  return {
    gate: result.gate,
    status: result.status,
    ...(result.errorKind === undefined ? {} : { errorKind: result.errorKind }),
    ...(result.errorFacts === undefined ? {} : { errorFacts: result.errorFacts }),
    command: result.command,
    ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
    durationMs: result.durationMs,
    excerpt: [result.excerpt, crapSection(result)].filter((part) => part !== '').join('\n\n'),
    reason: result.reason,
    findings: allFindings(result),
    name: result.name,
    ...(result.conflicts === undefined ? {} : { conflicts: result.conflicts }),
    ...(result.notRun === undefined ? {} : { notRun: result.notRun }),
    checks: result.checks,
    ...(result.reviews === undefined ? {} : { reviews: result.reviews }),
    ...(result.scriptFindings === undefined ? {} : { scriptFindings: result.scriptFindings }),
  };
}

/** The `GateService` of the executor: Gate 1 for the spec, and Gates 2 to 6 for the code of a part (FR-401, AC-312.7). */
export class GateAdapter implements GateService {
  readonly #options: GateAdapterOptions;
  readonly #gitGuard: GitGuard;

  constructor(options: GateAdapterOptions) {
    this.#options = options;
    this.#gitGuard = options.gitGuard ?? new GitGuard(workPaths(options.workDir).gitStateDir, options.logger);
  }

  async run(input: GateRequest): Promise<GateReport[]> {
    return input.gate === 'code' ? this.#code(input) : [await this.#spec(input)].map(toReport);
  }

  /** The diff only checks of a review request. No command of the profile runs (AC-320.4). */
  async runPullRequest(input: PullRequestGateRequest): Promise<PullRequestGateResult> {
    const { config, profiles, reviewChecks } = this.#options;
    const facts = await profiles.facts(input.repository);
    const env = this.#envOf(facts);
    const overridePaths = await readOverridePaths(this.#options.workDir, this.#options.folderOf(input.repository));
    return runPullRequestGates({ deps: this.#deps, profile: facts.gate, settings: { gates: config.gates, maxFixRounds: config.limits.maxFixRounds }, env, overridePaths, reviewChecks, toReport }, input);
  }

  /** Installs the dependencies of a part checkout. `facts` has no command of a profile that is not approved (D-27). */
  async install(input: InstallRequest): Promise<string | undefined> {
    const { exec, clock, profiles } = this.#options;
    const facts = await profiles.facts(input.repository);
    const context = { exec, clock, checkout: input.checkout, env: this.#envOf(facts), profile: facts.gate, mask: (text: string) => this.#options.mask(text), gitGuard: this.#gitGuard };
    const run = await installDependencies(context, input.signal);
    return run === undefined ? undefined : installFailure(run);
  }

  #envOf(facts: ProfileFacts): Record<string, string> {
    const { baseEnv, buildCredentials } = this.#options;
    return buildAgentEnv(baseEnv, { profileEnv: facts.env, ...(buildCredentials === undefined ? {} : { buildCredentials }) });
  }

  get #deps(): GateDeps {
    const { exec, coverage, agents, clock, logger } = this.#options;
    return { exec, coverage, agents, clock, mask: (text) => this.#options.mask(text), gitGuard: this.#gitGuard, ...(logger === undefined ? {} : { logger }) };
  }

  async #spec(input: SpecGateRequest): Promise<GateResult> {
    const { workDir, clock, agents, logger, folderOf } = this.#options;
    const name = input.repository === undefined ? undefined : folderOf(input.repository);
    const repoKnowledge = input.repoKnowledge ?? (name === undefined ? '' : await knowledgeText(workDir, name));
    const settings = { ...this.#options.config.gates.spec, sections: { ...this.#options.config.gates.spec.sections, [input.storyKind === 'bug' ? 'bug' : 'feature']: input.sections }, vagueWords: input.vagueWords };
    const stop = input.signal === undefined ? {} : { signal: input.signal };
    return runGate1({ storyKey: input.storyKey, round: input.round, baseDir: input.baseDir, files: input.spec, kind: input.storyKind, decisions: input.decisions, settings, repoKnowledge, ...stop }, agents, clock, logger);
  }

  async #code(input: CodeGateRequest): Promise<GateReport[]> {
    // Without the folder every command fails with ENOENT on its own program name, and a retry cannot help (AC-401.5).
    if (!(await isDir(join(input.checkout, '.git')))) {
      throw new OrchError('permanent', `The checkout folder of the part is missing: ${input.checkout}. Put the folder back, then resume the story.`, { system: 'engine' });
    }
    const { workDir, config, profiles, reviewChecks, folderOf } = this.#options;
    const facts = await (input.stage === 'review' ? profiles.facts(input.repository) : profiles.approvedFacts(input.repository));
    const profile = forAutonomy(facts.gate, input.autonomy);
    const folder = folderOf(input.repository);
    const env = this.#envOf(facts);
    const gates = input.stage === 'review' ? ([6] as const) : ([2, 3, 4, 5] as const);
    const formatChanged = await readFormatChanged(input.baseDir);
    const results = await runGates(
      {
        storyKey: input.storyKey,
        partNumber: input.partNumber,
        round: input.round,
        checkout: input.checkout,
        baseDir: input.baseDir,
        baseRef: input.baseRef,
        profile,
        settings: { gates: config.gates, maxFixRounds: config.limits.maxFixRounds },
        plan: input.plan,
        others: input.others,
        changedModules: [],
        formatChanged,
        overridePaths: await readOverridePaths(workDir, folder),
        testMode: input.stage === 'pre-pr' ? 'pre-pr' : 'fix',
        gates,
        env,
        specPart: input.specPart,
        repoKnowledge: input.repoKnowledge === '' ? await knowledgeText(workDir, folder) : input.repoKnowledge,
        ...(input.gateResults === undefined ? {} : { gateResults: input.gateResults }),
        ...(input.contextFiles === undefined ? {} : { contextFiles: input.contextFiles }),
        reviewChecks,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      },
      this.#deps,
    );
    await saveFormatChanged(input.baseDir, formatChanged, results);
    return results.map(toReport);
  }
}
