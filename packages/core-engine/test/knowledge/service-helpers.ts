import type { BestPracticesUpdate, KnowledgeRefresh, Notification, RepoKnowledge } from '@railhand/core-api';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import type { FixedClock } from '@railhand/core-testkit';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { createLogger } from '../../src/log/logger.ts';
import { Masker } from '../../src/log/mask.ts';
import { renderDocument } from '../../src/knowledge/frontmatter.ts';
import { approvalQuestionId, readApprovals } from '../../src/knowledge/approval.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { KnowledgeService } from '../../src/knowledge/service.ts';
import type { CommandResult, InputHistory, KnowledgeGit, KnowledgeOptions, KnowledgeUnits, RepoRef, StoryRef, UnitCall, UnitOutcome } from '../../src/knowledge/types.ts';

export const REPO: RepoRef = { name: 'demo-service', sourceUrl: '/local/demo', defaultBranch: 'main' };
export const STORY: StoryRef = { key: 'TASK-0001', owner: { id: 'u1', name: 'jdoe' } };

const LOG = '\n## Change log\n\n- 2026-10-01: first version\n';

export function profileText(commands: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): string {
  const data = {
    kind: 'profile',
    languages: ['kotlin'],
    technologies: [{ name: 'spring-boot', version: '4.1.3' }],
    tools: [{ name: 'java', command: ['java', '-version'], expect: 'version "21' }],
    env: { JAVA_HOME: '' },
    commands: { fullCheck: 'mvn clean verify', fastTest: 'mvn -pl {module} -am test', lint: '', ...commands },
    autonomy: 'full',
    ...extra,
  };
  return renderDocument(data, `# Profile\n${LOG}`);
}

export function rulesText(kind: string, id: string): string {
  return renderDocument({ kind }, `# ${kind}\n\n## Rules\n\n### ${id} A rule\nThe rule text.\n${LOG}`);
}

export function knowledge(overrides: Partial<RepoKnowledge> = {}): RepoKnowledge {
  return {
    profile: profileText(),
    standards: rulesText('standards', 'STD-001'),
    limitations: rulesText('limitations', 'LIM-001'),
    glossary: renderDocument({ kind: 'glossary' }, `# Glossary\n\nA term.\n${LOG}`),
    differences: [],
    ...overrides,
  };
}

/** An in-memory repository. */
export class FakeGit implements KnowledgeGit {
  files: Record<string, string> = { 'pom.xml': '<project/>', 'README.md': '# Demo', 'src/A.kt': 'class A' };
  commit = 'c1';
  calls: string[] = [];
  syncDirs: string[] = [];
  signals: (AbortSignal | undefined)[] = [];
  sync(_repo?: RepoRef, dir?: string, signal?: AbortSignal): Promise<string> {
    this.calls.push('sync');
    this.syncDirs.push(dir ?? '');
    this.signals.push(signal);
    return Promise.resolve(this.commit);
  }
  resets: string[] = [];
  reset(_repo: RepoRef, dir: string): Promise<void> {
    this.resets.push(dir);
    return Promise.resolve();
  }
  listFiles(): Promise<string[]> {
    return Promise.resolve(Object.keys(this.files));
  }
  readFile(_dir: string, path: string): Promise<Buffer> {
    return Promise.resolve(Buffer.from(this.files[path] ?? ''));
  }
  history(): Promise<InputHistory> {
    return Promise.resolve({ log: 'abc1 2026-10-10 change', diff: 'diff text', added: [], deleted: [] });
  }
}

type Queue<T> = (UnitOutcome<T> | ((call: UnitCall) => Promise<UnitOutcome<T>> | UnitOutcome<T>))[];

/** A unit runner with scripted answers. The last answer of a queue repeats. */
export class FakeUnits implements KnowledgeUnits {
  calls: { unit: string; call: UnitCall }[] = [];
  analyzeQueue: Queue<RepoKnowledge> = [{ ok: true, result: knowledge() }];
  refreshQueue: Queue<KnowledgeRefresh> = [{ ok: true, result: { changed: false } }];
  fixQueue: Queue<KnowledgeRefresh> = [{ ok: false, message: 'no fix' }];
  updateQueue: Queue<BestPracticesUpdate> = [{ ok: true, result: { changed: false, files: [] } }];
  private next<T>(unit: string, queue: Queue<T>, call: UnitCall): Promise<UnitOutcome<T>> {
    this.calls.push({ unit, call });
    const count = this.calls.filter((entry) => entry.unit === unit).length;
    const entry = queue[Math.min(count, queue.length) - 1];
    if (entry === undefined) throw new Error('empty queue');
    return Promise.resolve(typeof entry === 'function' ? entry(call) : entry);
  }
  analyze = (call: UnitCall): Promise<UnitOutcome<RepoKnowledge>> => this.next('analyze', this.analyzeQueue, call);
  refresh = (call: UnitCall): Promise<UnitOutcome<KnowledgeRefresh>> => this.next('refresh', this.refreshQueue, call);
  fixProfile = (call: UnitCall): Promise<UnitOutcome<KnowledgeRefresh>> => this.next('fix', this.fixQueue, call);
  updateBestPractices = (call: UnitCall): Promise<UnitOutcome<BestPracticesUpdate>> => this.next('update', this.updateQueue, call);
  count(unit: string): number {
    return this.calls.filter((entry) => entry.unit === unit).length;
  }
}

/** The library in memory. A key is `<technology>/<file>`. */
export class MemoryProvider {
  readonly id = 'library';
  files = new Map<string, string>();
  list(): Promise<{ technology: string; file: string; updated?: string }[]> {
    return Promise.resolve(
      [...this.files.entries()].map(([key, text]) => {
        const [technology = '', file = ''] = key.split('/');
        const updated = /updated:\s*(\S+)/.exec(text)?.[1];
        return { technology, file, ...(updated === undefined ? {} : { updated }) };
      }),
    );
  }
  read(ref: { technology: string; file: string }): Promise<string | undefined> {
    return Promise.resolve(this.files.get(`${ref.technology}/${ref.file}`));
  }
}

export function libraryFile(updated: string, rules: string): string {
  return `---\nupdated: ${updated}\n---\n${rules}\n## Change log\n\n- first\n`;
}

export const SPRING_INDEX = '---\ntechnology: spring-boot\nversionModel: minor\nlines: ["4.1", "4.2"]\nupdated: 2026-10-01\n---\n## Change log\n\n- first\n';

export function springLibrary(updated = '2026-10-02'): MemoryProvider {
  const provider = new MemoryProvider();
  provider.files.set('spring-boot/index.md', SPRING_INDEX);
  provider.files.set('spring-boot/common.md', libraryFile(updated, '### BP-SPRING-001 Use constructor injection\nText.\n'));
  provider.files.set('spring-boot/4.1.md', libraryFile(updated, '### BP-SPRING-4.1-001 Use the new client\nText.\n'));
  return provider;
}

export interface Rig {
  root: string;
  clock: FixedClock;
  git: FakeGit;
  units: FakeUnits;
  provider: MemoryProvider;
  service: KnowledgeService;
  commands: string[][];
  notifications: Notification[];
  logLines: string[];
  commandResults: Record<string, CommandResult>;
}

const OK: CommandResult = { exitCode: 0, output: '', timedOut: false };

/** A service with fakes at the seams and a real work folder. */
export async function makeRig(t: TestContext, extra: Partial<KnowledgeOptions> = {}, provider: MemoryProvider = springLibrary(), git: FakeGit = new FakeGit()): Promise<Rig> {
  const root = await tempDir(t);
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const logLines: string[] = [];
  const commands: string[][] = [];
  const commandResults: Record<string, CommandResult> = { java: { exitCode: 0, output: 'openjdk version "21.0.4"', timedOut: false } };
  const config = CoreConfigSchema.parse({});
  const notifications: Notification[] = [];
  const units = new FakeUnits();
  const options: KnowledgeOptions = {
    workDir: root,
    cloneRoot: join(root, 'checkouts'),
    config,
    logger: createLogger({ clock, masker: new Masker(), stdout: (line) => logLines.push(line) }),
    baseEnv: { PATH: '/usr/bin' },
    notifier: { notify: (n) => Promise.resolve(void notifications.push(n)) },
    runCommand: (argv) => {
      commands.push(argv);
      return Promise.resolve(commandResults[argv[0] ?? ''] ?? OK);
    },
    ...extra,
  };
  const service = new KnowledgeService(git, units, provider, () => Promise.resolve({ clean: true }), clock, options);
  return { root, clock, git, units, provider, service, commands, notifications, logLines, commandResults };
}

/** Approves the commands of the current profile and returns the result of `prepare`. */
export async function approveAndPrepare(rig: Rig): Promise<ReturnType<KnowledgeService['prepare']>> {
  await rig.service.answer(REPO, STORY, { round: 1, answers: [{ questionId: await askedQuestionId(rig), text: 'approve' }] }, STORY.owner);
  return rig.service.prepare(REPO, STORY);
}

/** The question ID that the owner was asked last. An approval must name the commands that the owner saw (H-1). */
export async function askedQuestionId(rig: Rig): Promise<string> {
  return approvalQuestionId((await readApprovals(knowledgeDirOf(rig.root, REPO.name))).pendingHash ?? '');
}
