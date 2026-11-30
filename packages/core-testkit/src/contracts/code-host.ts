import assert from 'node:assert/strict';
import type { CodeHost, PullRequest, RepoRef } from '@railhand/core-api';
import { expectOrchError, registerContract, type ContractCase, type Factory } from './shared.ts';

/** Options of the `CodeHost` contract. */
export interface CodeHostContractOptions {
  /** A repository that the adapter can use. */
  repo: RepoRef;
  /** A branch name that has no pull request yet. The contract opens a draft pull request for it. */
  head: string;
  /** The base branch. Default: the default branch from `repoInfo`. */
  base?: string;
  /** The web URL of `repo` on this adapter. When it is set, the contract checks that `parseRepositoryUrl` reads it. */
  repositoryUrl?: string;
}

async function openPullRequest(host: CodeHost, options: CodeHostContractOptions): Promise<PullRequest> {
  const info = await host.repoInfo(options.repo);
  return host.openDraftPullRequest(options.repo, {
    title: 'Contract test pull request',
    body: 'Opened by the contract test.',
    head: options.head,
    base: options.base ?? info.defaultBranch,
  });
}

function readCases(options: CodeHostContractOptions): ContractCase<CodeHost>[] {
  const { repo } = options;
  return [
    {
      name: 'repoInfo gives a default branch and a clone URL without credentials',
      async run(host) {
        const info = await host.repoInfo(repo);
        assert.ok(info.defaultBranch.length > 0);
        assert.ok(info.cloneUrl.length > 0);
        assert.ok(!/\/\/[^/@\s]*@/.test(info.cloneUrl), 'the clone URL must not hold credentials');
        assert.ok(Array.isArray(info.requiredChecks));
        assert.equal(typeof info.requireUpToDate, 'boolean');
        assert.equal(typeof host.hostId, 'string');
      },
    },
    {
      name: 'gitAuthEnv gives text values',
      async run(host) {
        const env = await host.gitAuthEnv(repo);
        for (const value of Object.values(env)) assert.equal(typeof value, 'string');
      },
    },
    {
      name: 'findPullRequest gives undefined for a branch without a pull request',
      async run(host) {
        assert.equal(await host.findPullRequest(repo, options.head), undefined);
      },
    },
    {
      name: 'openDraftPullRequest opens a draft that findPullRequest finds',
      async run(host) {
        const pr = await openPullRequest(host, options);
        assert.equal(pr.draft, true);
        assert.equal(pr.headBranch, options.head);
        assert.ok(pr.number >= 1 && pr.url.length > 0 && pr.headSha.length > 0);
        const found = await host.findPullRequest(repo, options.head);
        assert.equal(found?.number, pr.number);
      },
    },
  ];
}

function pullRequestCases(options: CodeHostContractOptions): ContractCase<CodeHost>[] {
  const { repo } = options;
  return [
    {
      name: 'readPullRequest, updatePullRequest and markReady work on the pull request',
      async run(host) {
        const pr = await openPullRequest(host, options);
        await host.updatePullRequest(repo, pr.number, { title: 'Changed title' });
        await host.markReady(repo, pr.number);
        const details = await host.readPullRequest(repo, pr.number);
        assert.equal(details.number, pr.number);
        assert.equal(details.title, 'Changed title');
        assert.equal(details.draft, false);
        assert.equal(details.state, 'open');
        for (const list of [details.files, details.commits, details.labels]) assert.ok(Array.isArray(list));
        assert.equal(typeof details.mergeable, 'boolean');
        assert.equal(typeof details.behind, 'boolean');
        assert.equal(typeof details.merged, 'boolean');
      },
    },
    {
      name: 'addLabels twice keeps one label',
      async run(host) {
        const pr = await openPullRequest(host, options);
        await host.addLabels(repo, pr.number, ['railhand']);
        await host.addLabels(repo, pr.number, ['railhand']);
        const labels = (await host.readPullRequest(repo, pr.number)).labels;
        assert.equal(labels.filter((label) => label === 'railhand').length, 1);
      },
    },
    {
      name: 'reviewers and bot review requests are accepted',
      async run(host) {
        const pr = await openPullRequest(host, options);
        await host.requestReviewers(repo, pr.number, ['jdoe'], []);
        assert.ok(['requested', 'disabled'].includes(await host.requestBotReview(repo, pr.number)));
        const review = await host.latestBotReview(repo, pr.number, '1970-01-01T00:00:00Z');
        assert.ok(review === undefined || typeof review.id === 'string');
      },
    },
    {
      name: 'listChecks, listReviewThreads and searchCode give lists, and createReview gives a URL',
      async run(host) {
        const pr = await openPullRequest(host, options);
        assert.ok(Array.isArray(await host.listChecks(repo, pr.headSha)));
        assert.ok(Array.isArray(await host.listReviewThreads(repo, pr.number)));
        assert.ok(Array.isArray(await host.searchCode('contract')));
        const review = await host.createReview(repo, pr.number, { body: 'A comment only review.', comments: [] });
        assert.ok(review.url.length > 0);
      },
    },
    {
      name: 'parsePullRequestUrl reads the URL of a pull request and refuses other text',
      async run(host) {
        const pr = await openPullRequest(host, options);
        assert.deepEqual(host.parsePullRequestUrl(pr.url), { repo, number: pr.number });
        assert.equal(host.parsePullRequestUrl('this is not a pull request URL'), undefined);
      },
    },
    {
      name: 'parseRepositoryUrl reads the web URL of a repository and refuses other text',
      run(host) {
        if (options.repositoryUrl !== undefined) {
          assert.deepEqual(host.parseRepositoryUrl(options.repositoryUrl), repo);
          assert.deepEqual(host.parseRepositoryUrl(`${options.repositoryUrl}.git`), repo);
        }
        assert.equal(host.parseRepositoryUrl('this is not a repository URL'), undefined);
      },
    },
    {
      name: 'errors are OrchError with a valid kind',
      async run(host) {
        await expectOrchError(() => host.readPullRequest(repo, 999_999));
        await expectOrchError(() => host.listReviews(repo, 999_999));
        await expectOrchError(() => host.resolveThread(repo, 'no-such-thread'));
      },
    },
  ];
}

function reviewCases(options: CodeHostContractOptions): ContractCase<CodeHost>[] {
  const { repo } = options;
  return [
    {
      name: 'listReviews gives the reviews of a pull request and shows a review that createReview made, with its body',
      async run(host) {
        const pr = await openPullRequest(host, options);
        const before = await host.listReviews(repo, pr.number);
        assert.ok(Array.isArray(before));
        const marker = '<!-- railhand:contract-review -->';
        await host.createReview(repo, pr.number, { body: `A comment only review.\n\n${marker}`, comments: [] });
        const after = await host.listReviews(repo, pr.number);
        assert.equal(after.length, before.length + 1);
        const made = after.find((review) => review.body.includes(marker));
        assert.ok(made, 'the review with the marker must be listed');
        assert.ok(made.id.length > 0 && made.author.length > 0 && made.submittedAt.length > 0);
      },
    },
  ];
}

/** The checks of the `CodeHost` contract (FR-901). */
export function codeHostContractCases(options: CodeHostContractOptions): ContractCase<CodeHost>[] {
  return [...readCases(options), ...pullRequestCases(options), ...reviewCases(options)];
}

/** Registers the `CodeHost` contract tests. The factory must give a fresh adapter. */
export function describeCodeHostContract(name: string, factory: Factory<CodeHost>, options: CodeHostContractOptions): void {
  registerContract(name, factory, codeHostContractCases(options));
}
