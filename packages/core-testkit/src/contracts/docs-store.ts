import assert from 'node:assert/strict';
import type { DocsStore } from '@railhand/core-api';
import { buildSpecFiles } from '../builders.ts';
import { registerContract, type ContractCase, type Factory } from './shared.ts';

/** Options of the `DocsStore` contract. */
export interface DocsStoreContractOptions {
  /** The story key that the docs store may use. Default `TASK-0001`. */
  storyKey?: string;
}

/** The checks of the `DocsStore` contract (FR-901). */
function docsStoreContractCases(options: DocsStoreContractOptions = {}): ContractCase<DocsStore>[] {
  const key = options.storyKey ?? 'TASK-0001';
  return [
    {
      name: 'publishSpec returns a link for the root and for each part',
      async run(docs) {
        const spec = buildSpecFiles();
        const links = await docs.publishSpec(key, spec);
        assert.ok(links.root.length > 0);
        assert.deepEqual(
          links.parts.map((part) => part.number),
          spec.parts.map((part) => part.number),
        );
        for (const part of links.parts) assert.ok(part.link.length > 0);
      },
    },
    {
      name: 'publishSpec twice with the same files gives the same links',
      async run(docs) {
        const first = await docs.publishSpec(key, buildSpecFiles());
        const second = await docs.publishSpec(key, buildSpecFiles());
        assert.deepEqual(second, first);
      },
    },
    {
      name: 'a new spec waits for a decision',
      async run(docs) {
        await docs.publishSpec(key, buildSpecFiles());
        const review = await docs.readReview(key);
        assert.equal(review.decision, 'pending');
      },
    },
    {
      name: 'startNewReview keeps the decision pending',
      async run(docs) {
        await docs.publishSpec(key, buildSpecFiles());
        await docs.startNewReview(key);
        const review = await docs.readReview(key);
        assert.equal(review.decision, 'pending');
      },
    },
  ];
}

/** Registers the `DocsStore` contract tests. */
export function describeDocsStoreContract(name: string, factory: Factory<DocsStore>, options: DocsStoreContractOptions = {}): void {
  registerContract(name, factory, docsStoreContractCases(options));
}
