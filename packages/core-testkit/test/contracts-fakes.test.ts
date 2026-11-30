import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe } from 'node:test';
import {
  describeAgentRunnerContract,
  describeAuthProviderContract,
  describeBestPracticesProviderContract,
  describeCodeHostContract,
  describeCoverageReaderContract,
  describeDocsStoreContract,
  describeIssueTrackerContract,
  describeLeadAdvisorContract,
  describeModuleProviderContract,
  describeNotifierContract,
  describePromptStoreContract,
  describeRepoLocatorContract,
  describeStateStoreContract,
  describeWebUiContract,
  FakeAdvisor,
  FakeAgentRunner,
  FakeAuthProvider,
  FakeCodeHost,
  FakeDocsStore,
  FakeIssueTracker,
  FakeNotifier,
  FakeStateStore,
  FakeWebUi,
  tempDir,
} from '../src/index.ts';
import { stubBestPractices, stubCoverage, stubLocator, stubModule, stubPromptStore, stubRedirectAuth } from './stubs.ts';

const PATCH = ['diff --git a/hello.txt b/hello.txt', '--- a/hello.txt', '+++ b/hello.txt', '@@ -1 +1 @@', '-hello', '+hello world', ''].join('\n');

describe('TC-901 FakeIssueTracker passes the IssueTracker contract', () => {
  describeIssueTrackerContract('FakeIssueTracker', () => new FakeIssueTracker());
});

describe('TC-901 FakeStateStore passes the StateStore contract', () => {
  describeStateStoreContract('FakeStateStore', () => new FakeStateStore());
});

describe('TC-901 FakeDocsStore passes the DocsStore contract', () => {
  describeDocsStoreContract('FakeDocsStore', () => new FakeDocsStore());
});

describe('TC-901 FakeCodeHost passes the CodeHost contract', () => {
  const repo = { hostId: 'fake-github', owner: 'yourcompany', name: 'sample' };
  describeCodeHostContract('FakeCodeHost', async () => FakeCodeHost.create({ dir: await tempDir(), repos: [repo] }), { repo, head: 'ai/part-1', repositoryUrl: 'https://github.yourcompany.example/yourcompany/sample' });
});

describe('TC-901 FakeNotifier passes the Notifier contract', () => {
  describeNotifierContract('FakeNotifier', () => new FakeNotifier());
});

describe('TC-901 FakeAdvisor passes the LeadAdvisor contract', () => {
  describeLeadAdvisorContract('FakeAdvisor', () => new FakeAdvisor());
});

describe('TC-901 FakeAgentRunner passes the AgentRunner contract', () => {
  describeAgentRunnerContract(
    'FakeAgentRunner',
    async ({ root }) => {
      const scenarioDir = await tempDir();
      await mkdir(join(scenarioDir, 'results'));
      await mkdir(join(scenarioDir, 'patches'));
      await writeFile(join(scenarioDir, 'results', 'ok.json'), '{"summary":"ok"}');
      await writeFile(join(scenarioDir, 'patches', 'hello.diff'), PATCH);
      await writeFile(join(root, 'unused.txt'), 'x');
      const scenarioFile = join(scenarioDir, 'scenario.yaml');
      await writeFile(scenarioFile, 'schemaVersion: 1\nsteps:\n  contract-check:\n    - result: results/ok.json\n      patch: patches/hello.diff\n      costUsd: 0.1\n');
      return new FakeAgentRunner({ scenarioFile });
    },
    { files: { 'hello.txt': 'hello\n' } },
  );
});

const coverage = await stubCoverage();
const providerStub = await stubModule({ strict: true, zodRange: '^4.0.0' });

describe('TC-901 the stub ports in this test pass their contracts', () => {
  describeRepoLocatorContract('stub locator', () => stubLocator('sample', { 'README.md': 'Hello\n' }), { knownName: 'sample', readable: { path: 'README.md', text: 'Hello\n' } });
  describePromptStoreContract('stub prompt store', () => stubPromptStore(), { promptId: 'analyze-requirements', roleId: 'analyst', skillName: 'code-smells' });
  describeBestPracticesProviderContract('stub writable provider', () => stubBestPractices(true));
  describeBestPracticesProviderContract('stub read only provider', () => stubBestPractices(false), { writable: false });
  describeCoverageReaderContract('stub reader', () => coverage.reader, { reportPath: coverage.reportPath });
  describeAuthProviderContract('fake none provider', () => new FakeAuthProvider());
  describeAuthProviderContract('stub redirect provider', () => stubRedirectAuth());
  describeWebUiContract('fake web ui', () => new FakeWebUi());
  describeModuleProviderContract('stub provider', () => providerStub.provider, { packageDir: providerStub.packageDir });
});
