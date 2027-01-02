import { join } from 'node:path';
import type { BestPracticesProvider, Clock, OrchError, RoundAnswers, TrackerUser } from '@railhand/core-api';
import { errorMessage, isOrchError } from '@railhand/core-api';
import { GitGuard } from '../runs/git-guard.ts';
import { workPaths } from '../work/layout.ts';
import type { SkillScan } from '../prompts/skills.ts';
import { atomicWrite } from '../platform/files.ts';
import { KeyedMutex } from '../work/keyed-mutex.ts';
import { analyzeRepository } from './analysis.ts';
import { APPROVAL_QUESTION_ID, approvalQuestionId, approvalRound, parseAnswer, readApprovals, writeApprovals } from './approval.ts';
import { syncBestPractices } from './bp-sync.ts';
import { KnowledgeStore } from './files.ts';
import type { KnowledgeFile } from './files.ts';
import { isFresh } from './freshness.ts';
import { buildInventory, readInventory } from './inventory.ts';
import { isoSeconds, knowledgeDirOf, sourceDirOf } from './kinds.ts';
import { loadKnownFiles } from './known-files.ts';
import type { KnownFiles } from './known-files.ts';
import { approvalHash, readProfile, setProfileCommands } from './profile.ts';
import type { Profile } from './profile.ts';
import { gateProfile } from './profile-check.ts';
import { refreshFile } from './refresh.ts';
import { inputsHashFor, prepareProfile, saveCoreFile, withChangeLog } from './save.ts';
import { CORE_KINDS } from './types.ts';
import type { AnswerResult, CoreKind, KnowledgeContext, KnowledgeGit, KnowledgeOptions, KnowledgeUnits, PrepareResult, RepoRef, StoryRef } from './types.ts';

type Provider = Pick<BestPracticesProvider, 'id' | 'list' | 'read'>;

/** The options of one `prepare` call. */
interface PrepareFlags {
  force?: boolean;
  signal?: AbortSignal;
  nextStep?: string;
}

/** The knowledge step of a story (FR-501): files, freshness, refresh, best practices and the profile gate. */
export class KnowledgeService {
  private readonly git: KnowledgeGit;
  private readonly units: KnowledgeUnits;
  private readonly provider: Provider;
  private readonly scan: SkillScan;
  private readonly clock: Clock;
  private readonly options: KnowledgeOptions;
  private readonly mutex: KeyedMutex;
  private known: KnownFiles | undefined;

  /**
   * The file system is the real one. `options.mutex` is the lock per repository (AC-802.6),
   * all callers inside the process must share the same object.
   */
  constructor(git: KnowledgeGit, units: KnowledgeUnits, provider: Provider, scan: SkillScan, clock: Clock, options: KnowledgeOptions) {
    this.git = git;
    this.units = units;
    this.provider = provider;
    this.scan = scan;
    this.clock = clock;
    // One guard for the service, because runs of two stories can check the same source clone at the same time.
    this.options = { ...options, gitGuard: options.gitGuard ?? new GitGuard(workPaths(options.workDir).gitStateDir, options.logger) };
    this.mutex = options.mutex ?? new KeyedMutex();
  }

  /** The store of a repository. */
  store(repository: string): KnowledgeStore {
    return new KnowledgeStore(knowledgeDirOf(this.options.workDir, repository));
  }

  /**
   * Makes sure that the knowledge of a repository is ready (AC-501.1).
   * The workflow posts the round of `needs-approval` and calls `prepare` again after the answer.
   * `force` treats all files as expired (the command `knowledge refresh`).
   * `nextStep` replaces the "resume the story" text of a blocked reason when no story exists.
   */
  prepare(repo: RepoRef, story: StoryRef, flags: PrepareFlags = {}): Promise<PrepareResult> {
    return this.mutex.run(repo.name, () => this.prepareLocked(repo, story, flags));
  }

  private async knownFiles(): Promise<KnownFiles> {
    this.known ??= this.options.knownFiles ?? (await loadKnownFiles(this.options.config.knowledge.knownFiles));
    return this.known;
  }

  private sourceDir(repo: RepoRef): string {
    return sourceDirOf(this.options.cloneRoot, repo.sourceKey ?? repo.name);
  }

  private makeContext(repo: RepoRef, story: StoryRef, parts: Pick<KnowledgeContext, 'files' | 'inventory' | 'previous' | 'commit' | 'force' | 'signal' | 'nextStep'>): KnowledgeContext {
    return {
      git: this.git,
      units: this.units,
      provider: this.provider,
      scan: this.scan,
      clock: this.clock,
      options: this.options,
      repo,
      story,
      dir: knowledgeDirOf(this.options.workDir, repo.name),
      sourceDir: this.sourceDir(repo),
      warnings: [],
      ...parts,
    };
  }

  private async openContext(repo: RepoRef, story: StoryRef, { force, signal, nextStep }: PrepareFlags): Promise<KnowledgeContext> {
    const dir = knowledgeDirOf(this.options.workDir, repo.name);
    const sourceDir = this.sourceDir(repo);
    const commit = await this.git.sync(repo, sourceDir, signal);
    const files = await this.git.listFiles(sourceDir, repo.defaultBranch);
    const inventory = await buildInventory(files, (path) => this.git.readFile(sourceDir, path), await this.knownFiles(), commit);
    const optional = { ...(signal === undefined ? {} : { signal }), ...(nextStep === undefined ? {} : { nextStep }) };
    return this.makeContext(repo, story, { files, inventory, previous: await readInventory(dir), commit, force: force === true, ...optional });
  }

  private async prepareLocked(repo: RepoRef, story: StoryRef, flags: PrepareFlags): Promise<PrepareResult> {
    let ctx: KnowledgeContext;
    try {
      ctx = await this.openContext(repo, story, flags);
    } catch (error) {
      if (isOrchError(error) && error.kind === 'transient') throw error;
      return { status: 'blocked', reason: `The repository ${repo.name} could not be read: ${errorMessage(error)}` };
    }
    const store = this.store(repo.name);
    const problem = await this.ensureCoreFiles(ctx, store);
    if (problem !== undefined) return { status: 'blocked', reason: problem };
    await atomicWrite(join(ctx.dir, 'inventory.json'), `${JSON.stringify(ctx.inventory, null, 2)}\n`);
    await syncBestPractices(ctx, store);
    const gate = await gateProfile(ctx, store);
    if (gate.status !== 'ok') return gate;
    return { status: 'ready', versions: await this.versionsOf(store), warnings: ctx.warnings };
  }

  private warn(ctx: KnowledgeContext, message: string): void {
    ctx.options.logger.warn(message, { repository: ctx.repo.name });
    ctx.warnings.push(message);
  }

  /** Logs each distinct failure message of one `analyze-repository` run once and returns the failure of `profile`, if any. */
  private recordAnalysisFailures(ctx: KnowledgeContext, failed: Partial<Record<CoreKind, string>>): string | undefined {
    const seen = new Set<string>();
    for (const message of Object.values(failed)) {
      if (seen.has(message)) continue;
      seen.add(message);
      this.warn(ctx, message);
    }
    return failed.profile;
  }

  /** Creates missing files, refreshes expired ones. Only a missing `profile.md` gives a message that blocks (FR-511). */
  private async ensureCoreFiles(ctx: KnowledgeContext, store: KnowledgeStore): Promise<string | undefined> {
    const existing = new Map<CoreKind, KnowledgeFile>();
    for (const kind of CORE_KINDS) {
      const file = await store.read(`${kind}.md`);
      if (file !== undefined) existing.set(kind, file);
    }
    const missing = CORE_KINDS.filter((kind) => !existing.has(kind));
    let profileProblem: string | undefined;
    let transientError: OrchError | undefined;
    if (missing.length > 0) {
      const outcome = await analyzeRepository(ctx, store, missing, existing);
      profileProblem = this.recordAnalysisFailures(ctx, outcome.failed);
      transientError = outcome.transientError;
    }
    for (const [kind, file] of existing) {
      const now = ctx.clock.now();
      const current = file.meta !== undefined && !ctx.force && isFresh(file.meta, ctx.options.config.knowledge.ttl, inputsHashFor(ctx, kind), now);
      if (current) continue;
      const result = await refreshFile(ctx, store, kind, file);
      if (!result.ok) this.warn(ctx, `${file.name} was not refreshed, the old file stays: ${result.message}`);
    }
    if ((await store.read('profile.md')) !== undefined) return undefined;
    if (transientError !== undefined) throw transientError;
    return `profile.md could not be made${profileProblem === undefined ? '' : `: ${profileProblem}`}`;
  }

  /** The `updated` time of each knowledge file that exists now (AC-501.2). */
  async versionsOf(store: KnowledgeStore): Promise<Record<string, string>> {
    const versions: Record<string, string> = {};
    const names = [...CORE_KINDS.map((kind) => `${kind}.md`), ...(await store.listBestPractices()).map((tech) => `best-practices/${tech}.md`)];
    for (const name of names) {
      const updated = (await store.read(name))?.meta?.updated;
      if (updated !== undefined) versions[name] = updated;
    }
    return versions;
  }

  /**
   * Handles the answer to the approval round (AC-512.2 to AC-512.4). "approve" saves the approval of the current
   * commands, only when the question ID of the answer names these commands (`approvalQuestionId`). Otherwise the owner gets a new round. "change" with lines `<name>: <command>` writes them into `profile.md` and asks again.
   */
  answer(repo: RepoRef, story: StoryRef, answers: RoundAnswers, user: TrackerUser): Promise<AnswerResult> {
    return this.mutex.run(repo.name, () => this.answerLocked(repo, story, answers, user));
  }

  private async answerLocked(repo: RepoRef, story: StoryRef, answers: RoundAnswers, user: TrackerUser): Promise<AnswerResult> {
    const store = this.store(repo.name);
    const file = await store.read('profile.md');
    const read = file === undefined ? undefined : readProfile(file.text);
    if (file === undefined || !read?.ok) return { status: 'invalid', reason: 'profile.md is missing or not valid' };
    const answered = answers.answers.find((entry) => entry.questionId.startsWith(APPROVAL_QUESTION_ID));
    const parsed = parseAnswer(answered?.text ?? '');
    if (parsed.kind === 'unknown') return { status: 'invalid', reason: 'Answer "approve", or "change" with lines like "fullCheck: mvn -B verify"' };
    if (parsed.kind === 'approve') return this.approve(repo, story, store, read.profile, { questionId: answered?.questionId, user });
    const changed = setProfileCommands(file.text, parsed.commands);
    if (!changed.ok) return { status: 'invalid', reason: changed.reason };
    const ctx = await this.contextForAnswer(repo, story, store);
    const line = `The owner ${user.name} changed commands: ${Object.keys(parsed.commands).join(', ')}`;
    const saved = await saveCoreFile(ctx, store, 'profile', prepareProfile(withChangeLog(changed.text, ctx, line), []), file);
    if (!saved.ok) return { status: 'invalid', reason: saved.message };
    const next = readProfile((await store.read('profile.md'))?.text ?? '');
    if (!next.ok) return { status: 'invalid', reason: next.reason };
    return { status: 'needs-approval', round: await approvalRound(ctx, store.dir, next.profile, approvalHash(next.profile)) };
  }

  /**
   * Saves the approval of the current commands. It counts only when the question ID of the answer names these commands.
   * Otherwise the owner saw other commands, and gets a new round.
   */
  private async approve(repo: RepoRef, story: StoryRef, store: KnowledgeStore, profile: Profile, answer: { questionId: string | undefined; user: TrackerUser }): Promise<AnswerResult> {
    const hash = approvalHash(profile);
    if (answer.questionId !== approvalQuestionId(hash)) {
      const ctx = await this.contextForAnswer(repo, story, store);
      return { status: 'needs-approval', round: await approvalRound(ctx, store.dir, profile, hash) };
    }
    const approvals = await readApprovals(store.dir);
    await writeApprovals(store.dir, { ...approvals, approved: { hash, user: answer.user.name, time: isoSeconds(this.clock.now()) } });
    return { status: 'approved' };
  }

  /** A context without `git` work, for a save after an answer. It keeps the commit of the last inventory. */
  private async contextForAnswer(repo: RepoRef, story: StoryRef, store: KnowledgeStore): Promise<KnowledgeContext> {
    const inventory = (await readInventory(store.dir)) ?? { schemaVersion: 1 as const, sourceCommit: '', extensions: {}, inputs: [] };
    return this.makeContext(repo, story, { files: [], inventory, previous: undefined, commit: inventory.sourceCommit, force: false });
  }
}
