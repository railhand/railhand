import assert from 'node:assert/strict';
import { outputSchemas, type BestPracticesProvider, type PromptStore } from '@railhand/core-api';
import { expectOrchError, registerContract, type ContractCase, type Factory } from './shared.ts';

/** Options of the `PromptStore` contract. Each name that is given must exist in the store. */
export interface PromptStoreContractOptions {
  promptId?: string;
  roleId?: string;
  skillName?: string;
}

const SHA256 = /^[0-9a-f]{64}$/;

/** The checks of the `PromptStore` contract (FR-901). */
function promptStoreContractCases(options: PromptStoreContractOptions = {}): ContractCase<PromptStore>[] {
  const cases: ContractCase<PromptStore>[] = [
    {
      name: 'an unknown prompt, role or skill fails with an OrchError',
      async run(store) {
        await expectOrchError(() => store.get('no-such-prompt'));
        await expectOrchError(() => store.role('no-such-role'));
        await expectOrchError(() => store.skill('no-such-skill'));
      },
    },
  ];
  const { promptId, roleId, skillName } = options;
  if (promptId !== undefined) {
    cases.push({
      name: 'a known prompt has an output schema that exists and a SHA-256',
      run(store) {
        const prompt = store.get(promptId);
        assert.equal(prompt.id, promptId);
        assert.ok(Object.hasOwn(outputSchemas, prompt.outputSchema));
        assert.match(prompt.sha256, SHA256);
        assert.equal(typeof prompt.body, 'string');
      },
    });
  }
  if (roleId !== undefined) {
    cases.push({
      name: 'a known role has a charter',
      run(store) {
        const role = store.role(roleId);
        assert.equal(role.id, roleId);
        assert.equal(typeof role.charter, 'string');
      },
    });
  }
  if (skillName !== undefined) {
    cases.push({
      name: 'a known skill has a folder and a SHA-256',
      run(store) {
        const skill = store.skill(skillName);
        assert.equal(skill.name, skillName);
        assert.ok(skill.dir.length > 0);
        assert.match(skill.sha256, SHA256);
      },
    });
  }
  return cases;
}

/** Registers the `PromptStore` contract tests. */
export function describePromptStoreContract(name: string, factory: Factory<PromptStore>, options: PromptStoreContractOptions = {}): void {
  registerContract(name, factory, promptStoreContractCases(options));
}

/** Options of the `BestPracticesProvider` contract. */
export interface BestPracticesContractOptions {
  /** True (default) when the provider accepts `write`. A read-only provider must refuse it with an `OrchError`. */
  writable?: boolean;
}

const REF = { technology: 'contract-tech', file: 'common.md' };

/** The checks of the `BestPracticesProvider` contract (FR-901). */
export function bestPracticesContractCases(options: BestPracticesContractOptions = {}): ContractCase<BestPracticesProvider>[] {
  const cases: ContractCase<BestPracticesProvider>[] = [
    {
      name: 'the provider has an ID and list gives references',
      async run(provider) {
        assert.ok(provider.id.length > 0);
        for (const ref of await provider.list()) assert.ok(ref.technology.length > 0 && ref.file.length > 0);
      },
    },
    {
      name: 'read of an unknown file gives undefined',
      async run(provider) {
        const unknown = { technology: 'no-such-technology', file: 'none.md' };
        assert.equal(await provider.read(unknown), undefined);
        // The member is optional. A provider that has it must follow the same rule.
        if (provider.readWithoutOverrides !== undefined) assert.equal(await provider.readWithoutOverrides(unknown), undefined);
      },
    },
  ];
  if (options.writable === false) {
    cases.push({
      name: 'write is refused with an OrchError',
      async run(provider) {
        await expectOrchError(() => provider.write(REF, 'content'));
      },
    });
  } else {
    cases.push({
      name: 'write then read gives the same content, also after a second write',
      async run(provider) {
        await provider.write(REF, 'first content');
        await provider.write(REF, 'second content');
        assert.equal(await provider.read(REF), 'second content');
        // No override rule exists for the file of this test, so both reads give the written text.
        if (provider.readWithoutOverrides !== undefined) assert.equal(await provider.readWithoutOverrides(REF), 'second content');
        const listed = await provider.list();
        assert.ok(listed.some((ref) => ref.technology === REF.technology && ref.file === REF.file));
      },
    });
  }
  return cases;
}

/** Registers the `BestPracticesProvider` contract tests. */
export function describeBestPracticesProviderContract(
  name: string,
  factory: Factory<BestPracticesProvider>,
  options: BestPracticesContractOptions = {},
): void {
  registerContract(name, factory, bestPracticesContractCases(options));
}
