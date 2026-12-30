import assert from 'node:assert/strict';
import type { AuthProvider, AuthRequest, WebUi } from '@railhand/core-api';
import { FakeAuthProvider, FakeControlApi } from '../fakes/web.ts';
import { expectOrchError, registerContract, type ContractCase, type Factory } from './shared.ts';

/** The checks of the `WebUi` contract (FR-901). The contract gives the page a `FakeControlApi` and a `FakeAuthProvider`. */
function webUiContractCases(): ContractCase<WebUi>[] {
  return [
    {
      // The contract does not call the URL, so it does not prove that the server answers or that `stop` ends it.
      name: 'start gives an http URL and stop can be called',
      async run(ui) {
        const started = await ui.start(new FakeControlApi(), new FakeAuthProvider());
        try {
          assert.ok(started.url.startsWith('http'), 'the URL must be an http URL');
        } finally {
          await ui.stop();
        }
      },
    },
  ];
}

/** Registers the `WebUi` contract tests. */
export function describeWebUiContract(name: string, factory: Factory<WebUi>): void {
  registerContract(name, factory, webUiContractCases());
}

const REQUEST: AuthRequest = { query: {}, form: {}, origin: 'http://127.0.0.1:8787' };
const KINDS = ['none', 'redirect', 'form'];

/** The checks of the `AuthProvider` contract (FR-901). */
function authProviderContractCases(): ContractCase<AuthProvider>[] {
  return [
    {
      name: 'the provider has an ID and a valid kind',
      run(provider) {
        assert.ok(provider.id.length > 0);
        assert.ok(KINDS.includes(provider.kind));
      },
    },
    {
      name: 'begin gives a step that fits the kind',
      async run(provider) {
        const step = await provider.begin(REQUEST);
        const allowed = provider.kind === 'none' ? ['redirect', 'form'] : [provider.kind];
        assert.ok(allowed.includes(step.kind), `the step kind "${step.kind}" does not fit "${provider.kind}"`);
        assert.equal(typeof step.saved, 'object');
      },
    },
    {
      name: 'complete gives a user for kind none and refuses wrong data for the other kinds',
      async run(provider) {
        if (provider.kind === 'none') {
          const user = await provider.complete(REQUEST, {});
          assert.ok(user.id.length > 0 && user.name.length > 0);
          assert.ok(Array.isArray(user.groups));
        } else {
          await expectOrchError(() => provider.complete(REQUEST, {}));
        }
      },
    },
  ];
}

/** Registers the `AuthProvider` contract tests. */
export function describeAuthProviderContract(name: string, factory: Factory<AuthProvider>): void {
  registerContract(name, factory, authProviderContractCases());
}
