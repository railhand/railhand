import assert from 'node:assert/strict';
import { LeadDecisionSchema, type LeadAdvisor, type Notifier } from '@railhand/core-api';
import { buildIncident, buildNotification } from '../builders.ts';
import { registerContract, type ContractCase, type Factory } from './shared.ts';

/** The checks of the `Notifier` contract (FR-901). */
function notifierContractCases(): ContractCase<Notifier>[] {
  return [
    {
      name: 'the notifier has an ID',
      run(notifier) {
        assert.ok(notifier.id.length > 0);
      },
    },
    {
      name: 'notify accepts a notification',
      async run(notifier) {
        await assert.doesNotReject(notifier.notify(buildNotification()));
      },
    },
    {
      name: 'notify accepts a notification without a story and without recipients',
      async run(notifier) {
        await assert.doesNotReject(notifier.notify({ kind: 'process-crash', title: 'Crash', action: 'Look at the log', where: 'logs/run.log', recipients: [] }));
      },
    },
  ];
}

/** Registers the `Notifier` contract tests. */
export function describeNotifierContract(name: string, factory: Factory<Notifier>): void {
  registerContract(name, factory, notifierContractCases());
}

/** The checks of the `LeadAdvisor` contract (FR-901). */
function leadAdvisorContractCases(): ContractCase<LeadAdvisor>[] {
  return [
    {
      name: 'the advisor has an ID',
      run(advisor) {
        assert.ok(advisor.id.length > 0);
      },
    },
    {
      name: 'advise gives a decision that passes LeadDecisionSchema and uses an allowed action',
      async run(advisor) {
        const incident = buildIncident();
        const decision = await advisor.advise(incident, new AbortController().signal);
        const checked = LeadDecisionSchema.safeParse(decision);
        assert.ok(checked.success, `the decision is not valid: ${checked.success ? '' : checked.error.message}`);
        assert.ok(incident.allowedActions.includes(decision.action), `the action "${decision.action}" is not allowed`);
      },
    },
  ];
}

/** Registers the `LeadAdvisor` contract tests. */
export function describeLeadAdvisorContract(name: string, factory: Factory<LeadAdvisor>): void {
  registerContract(name, factory, leadAdvisorContractCases());
}
