import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { LocatedRepo, RepoHints, RepoLocator } from '@railhand/core-api';
import { registerContract, type ContractCase, type Factory } from './shared.ts';

/** Options of the `RepoLocator` contract. */
export interface RepoLocatorContractOptions {
  /** The name of a repository that the locator can find. Without it only the unknown name is checked. */
  knownName?: string;
  hints?: RepoHints;
  /** A file of the known repository. When it is set, `readFile` must give its text. */
  readable?: { path: string; text: string };
}

/** Writes a real file next to the repository folder and checks that `readFile` does not give it. The file is removed again. */
async function refusesFileOutside(locator: RepoLocator, found: LocatedRepo): Promise<void> {
  // A file that does not exist would be refused by every locator, so it would prove nothing.
  const name = `outside-of-the-repository-${randomUUID()}.txt`;
  const file = join(dirname(found.path), name);
  await writeFile(file, 'outside');
  try {
    await assert.rejects(locator.readFile(found, `../${name}`));
  } finally {
    await rm(file, { force: true });
  }
}

/** The checks of the `RepoLocator` contract (FR-901). */
export function repoLocatorContractCases(options: RepoLocatorContractOptions = {}): ContractCase<RepoLocator>[] {
  const hints = options.hints ?? {};
  const cases: ContractCase<RepoLocator>[] = [
    {
      name: 'locate gives undefined for a name that does not exist',
      async run(locator) {
        assert.equal(await locator.locate('no-such-repository-for-the-contract', hints), undefined);
      },
    },
  ];
  if (options.knownName !== undefined) {
    const name = options.knownName;
    cases.push({
      name: 'locate finds a known repository and gives its folder',
      async run(locator) {
        const found = await locator.locate(name, hints);
        assert.ok(found, `the locator must find ${name}`);
        assert.equal(found.name, name);
        assert.ok(found.path.length > 0);
        assert.ok(['local', 'clone'].includes(found.origin));
      },
    });
    cases.push({
      name: 'readFile refuses a path outside the repository and a file that does not exist',
      async run(locator) {
        const found = await locator.locate(name, hints);
        assert.ok(found, `the locator must find ${name}`);
        await refusesFileOutside(locator, found);
        await assert.rejects(locator.readFile(found, 'no-such-file-for-the-contract.txt'));
      },
    });
    const readable = options.readable;
    if (readable !== undefined) {
      cases.push({
        name: 'readFile gives the text of a file of the repository',
        async run(locator) {
          const found = await locator.locate(name, hints);
          assert.ok(found, `the locator must find ${name}`);
          assert.equal(await locator.readFile(found, readable.path), readable.text);
        },
      });
    }
  }
  return cases;
}

/** Registers the `RepoLocator` contract tests. */
export function describeRepoLocatorContract(name: string, factory: Factory<RepoLocator>, options: RepoLocatorContractOptions = {}): void {
  registerContract(name, factory, repoLocatorContractCases(options));
}
