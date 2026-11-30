import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ERROR_KINDS, isOrchError, type OrchError } from '@railhand/core-api';

/** One check of a contract. `run` gets the subject that the factory made and throws when the check fails. */
export interface ContractCase<S> {
  name: string;
  run(subject: S): Promise<void> | void;
}

/** A factory of the adapter under test. A contract calls it once for each case, so every case gets a fresh adapter. */
export type Factory<S> = () => Promise<S> | S;

/** Runs one case against a fresh subject. The contract tests of the testkit use it to see that a broken adapter fails. */
export async function runContractCase<S>(factory: Factory<S>, entry: ContractCase<S>): Promise<void> {
  await entry.run(await factory());
}

/** Registers the cases as `node:test` tests in a `describe` block. */
export function registerContract<S>(name: string, factory: Factory<S>, cases: ContractCase<S>[]): void {
  describe(name, () => {
    for (const entry of cases) {
      test(entry.name, async () => {
        await runContractCase(factory, entry);
      });
    }
  });
}

function describeError(value: unknown): string {
  return value instanceof Error ? `${value.name}: ${value.message}` : JSON.stringify(value);
}

/** Checks that an action throws or rejects with an `OrchError` that has a valid kind and a system. */
export async function expectOrchError(action: () => unknown): Promise<OrchError> {
  let thrown: unknown;
  try {
    await action();
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown !== undefined, 'The call must fail with an OrchError, but it did not fail');
  assert.ok(isOrchError(thrown), `The call must fail with an OrchError, but it failed with: ${describeError(thrown)}`);
  assert.ok(ERROR_KINDS.includes(thrown.kind), `The error kind "${thrown.kind}" is not valid`);
  assert.equal(typeof thrown.system, 'string');
  return thrown;
}
