import { OrchError, type AddIssueResult, type AuthUser, type FailureDetails, type FailureRecord, type ProcessStatus, type QueueEntry, type StorySummary } from '@railhand/core-api';
import { FakeControlApi } from '@railhand/core-testkit';
import { DemoSettings } from './settings-demo.ts';

const NOW = Date.now();
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();

const STORIES: StorySummary[] = [
  {
    key: 'DEMO-1', title: 'Add a retry to the export job', url: 'https://tracker.yourcompany.example/DEMO-1', kind: 'feature', state: 'SPEC_REVIEW',
    owner: 'local', attention: true, actsNext: 'You (review the spec)', updated: ago(12), specUrl: 'https://docs.yourcompany.example/DEMO-1',
    pullRequestUrls: [], openFailures: 0, parts: [{ number: 1, title: 'Retry policy', state: 'PLANNING' }, { number: 2, title: 'Tests', state: 'PLANNING' }],
  },
  {
    key: 'DEMO-2', title: 'Fix a null pointer in the parser', kind: 'bug', state: 'IMPLEMENTING', owner: 'local',
    attention: false, actsNext: 'Developer agent', updated: ago(3), pullRequestUrls: ['https://github.yourcompany.example/org/repo/pull/7'],
    queue: { position: 1, reason: 'Waiting for a free agent slot' }, openFailures: 2,
    parts: [{ number: 1, title: 'Fix and test', state: 'CODING', pullRequestUrl: 'https://github.yourcompany.example/org/repo/pull/7' }],
  },
  {
    key: 'DEMO-3', title: 'Update the build image', kind: 'feature', state: 'BLOCKED', owner: 'other', attention: true, actsNext: 'Team Lead report',
    updated: ago(90), pullRequestUrls: [], blockReason: 'Gate 3 failed three times', report: 'The Team Lead stopped this story.\nSee the failure list.', openFailures: 1, parts: [],
  },
];

const FAILURES: FailureRecord[] = [
  { id: 'f-1', time: ago(5), storyKey: 'DEMO-2', part: 1, step: 'implement-part', what: 'error', kind: 'transient', message: 'The model service answered 503', attempt: 2, limit: 3, decision: 'retry', status: 'retrying' },
  { id: 'f-2', time: ago(95), storyKey: 'DEMO-3', step: 'gates-fix', what: 'limit', kind: 'permanent', message: 'Gate 3 failed three times', attempt: 3, limit: 3, status: 'blocked' },
  { id: 'f-3', time: ago(60 * 30), step: 'poll', what: 'breaker', kind: 'transient', message: 'The tracker breaker closed again', attempt: 1, status: 'resolved' },
];

/** A fake control API with sample data for `npm run demo` and for the manual check list (TC-1709). */
export class DemoControl extends FakeControlApi {
  /** The two demo sections of the page "Settings" (TC-1725). */
  settings = new DemoSettings();

  override listStories(filter: { owner?: string; attention?: boolean }): Promise<StorySummary[]> {
    const rows = STORIES.filter((story) => (filter.owner === undefined || story.owner === filter.owner) && (filter.attention !== true || story.attention));
    return Promise.resolve(rows);
  }

  override queue(): Promise<QueueEntry[]> {
    return Promise.resolve([{ position: 1, unit: 'DEMO-2:implement-part:1', reason: 'Waiting for a free agent slot', storyKey: 'DEMO-2' }]);
  }

  override listFailures(filter: { open?: boolean; story?: string; sinceHours?: number }): Promise<FailureRecord[]> {
    const since = filter.sinceHours === undefined ? 0 : NOW - filter.sinceHours * 3_600_000;
    return Promise.resolve(
      FAILURES.filter((item) => (filter.open !== true || ['retrying', 'waiting', 'blocked'].includes(item.status)) && (filter.story === undefined || item.storyKey === filter.story) && Date.parse(item.time) >= since),
    );
  }

  override getFailure(id: string): Promise<FailureDetails | undefined> {
    const found = FAILURES.find((item) => item.id === id);
    if (found === undefined) return Promise.resolve(undefined);
    const details: FailureDetails = {
      ...found,
      logExcerpt: 'step started\nHTTP 503 from the model service\nwait 30 s',
      logPath: '/home/user/railhand/logs/process.log',
      history: [{ time: found.time, status: found.status, ...(found.decision === undefined ? {} : { decision: found.decision }), reason: 'Demo data' }],
    };
    return Promise.resolve(details);
  }

  override status(): Promise<ProcessStatus> {
    return Promise.resolve({
      startedAt: ago(180), uptimeSeconds: 180 * 60, killSwitch: this.killSwitch,
      lastCrash: { time: ago(60), units: ['DEMO-2-01:implement-part:1'] },
      breakers: [{ system: 'tracker', open: false, failures: 0 }],
      moduleChecks: [{ module: 'markdown', ok: true, message: 'Folder is ready', checkedAt: ago(180) }],
      lastPolls: [{ system: 'tracker', time: ago(1), ok: true }],
      // `DEMO_SETUP=1 npm run demo` shows the page as in `railhand serve --setup` (AC-1706.13).
      ...(process.env.DEMO_SETUP === '1' ? { setupMode: true } : {}),
    });
  }

  override addIssue(input: string, user: AuthUser): Promise<AddIssueResult> {
    this.calls.record('addIssue', input, user);
    if (input.includes('1234')) return Promise.reject(new OrchError('permanent', 'No permission to edit PROJ-1234', { system: 'demo' }));
    return Promise.resolve({ key: input, message: `Added ${input} for ${user.name}` });
  }
}
