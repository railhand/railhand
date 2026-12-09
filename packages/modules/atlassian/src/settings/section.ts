import type {
  SettingsActionDecl,
  SettingsChanges,
  SettingsEffect,
  SettingsInput,
  SettingsMessage,
  SettingsProvider,
  SettingsView,
} from '@railhand/core-api';
import { JiraBlockSchema, type JiraConfig } from '../config.ts';
import type { JiraSession } from '../jira/session.ts';
import { changesOf } from './changes.ts';
import { ALL, draftFromConfig, draftFromInput, normalizeDraft, type WorkflowDraft } from './draft.ts';
import { Knowledge, statusProjectOf } from './knowledge.ts';
import type { SourceOf } from './layers.ts';
import { validateDraft } from './validate.ts';
import { SECTION_ID, buildView, knownProjects } from './view.ts';

const READS_JIRA: SettingsEffect = { kind: 'reads-external', label: 'Reads Jira' };

const ACTIONS: readonly SettingsActionDecl[] = [
  { id: 'load-from-jira', label: 'Load projects and statuses from Jira', effect: READS_JIRA, discardsDraft: false },
  { id: 'change-scope', label: 'Change the scope', effect: READS_JIRA, discardsDraft: true },
  { id: 'validate', label: 'Check', effect: READS_JIRA, discardsDraft: false },
];

/** The function of the input as an arrow, so it does not lose `this`. */
function sourceFn(input: SettingsInput): SourceOf {
  return (path) => input.sourceOf(path);
}

/** The `jira` block of the input, checked again, because the core gives a copy of the blocks of the module. */
function jiraOf(input: SettingsInput): JiraConfig {
  return JiraBlockSchema.parse(input.config.jira ?? {});
}

/**
 * The settings section "Jira workflow" (FR-1811). The host keeps no state (D-77). The section keeps only what it read
 * from Jira for the life of the module instance (D-76), and it sends only `GET` requests.
 */
export class JiraWorkflowSection implements SettingsProvider {
  readonly id = SECTION_ID;
  readonly title = 'Jira workflow';
  readonly description = 'The Jira status of each story state and part state, the answered and final statuses, and the field values of a transition.';
  readonly configPaths = ['jira.workflow', 'jira.projects.*.workflow'] as const;
  readonly actions = ACTIONS;
  readonly changesEffect = READS_JIRA;
  private readonly session: JiraSession;
  private readonly knowledge = new Knowledge();

  constructor(session: JiraSession) {
    this.session = session;
  }

  /** The default of the reference project: the first key of `jira.projects` in sort order, else the first project of Jira. */
  private defaultReference(config: JiraConfig): string {
    return Object.keys(config.projects).sort()[0] ?? knownProjects(config, this.knowledge.projects)[0] ?? '';
  }

  private modelOf(input: SettingsInput, config: JiraConfig): WorkflowDraft {
    const model =
      input.draft === undefined
        ? draftFromConfig(config, ALL, this.defaultReference(config), sourceFn(input))
        : draftFromInput(input.draft, config, sourceFn(input));
    const reference = model.referenceProject === '' ? this.defaultReference(config) : model.referenceProject;
    return { ...model, referenceProject: reference };
  }

  private render(input: SettingsInput, config: JiraConfig, model: WorkflowDraft, messages: SettingsMessage[]): SettingsView {
    const lists = this.knowledge.listsOf(statusProjectOf(model), config.subTask.issueType);
    return buildView({
      config,
      model: normalizeDraft(model, lists, this.knowledge.names),
      sourceOf: sourceFn(input),
      lists,
      loaded: this.knowledge.loaded,
      projects: this.knowledge.projects,
      messages,
    });
  }

  open(input: SettingsInput): Promise<SettingsView> {
    const config = jiraOf(input);
    return Promise.resolve(this.render(input, config, this.modelOf(input, config), []));
  }

  async run(actionId: string, input: SettingsInput, signal: AbortSignal): Promise<SettingsView> {
    const config = jiraOf(input);
    switch (actionId) {
      case 'load-from-jira':
        return this.load(input, config, signal);
      case 'change-scope':
        return this.changeScope(input, config, signal);
      case 'validate':
        return this.validate(input, config, signal);
      default:
        throw this.session.ctx.error('permanent', `The section ${SECTION_ID} has no action "${actionId}"`);
    }
  }

  /** `load-from-jira`: reads the projects and the statuses of the scope project from Jira (AC-1811.6). */
  private async load(input: SettingsInput, config: JiraConfig, signal: AbortSignal): Promise<SettingsView> {
    const { client } = this.session;
    let model = this.modelOf(input, config);
    await this.knowledge.fetchProjects(client, signal);
    if (model.scope === ALL && model.referenceProject === '') model = { ...model, referenceProject: this.defaultReference(config) };
    const project = statusProjectOf(model);
    if (project !== '') await this.knowledge.fetch(client, project, signal);
    this.knowledge.loaded = true;
    return this.render(input, config, model, []);
  }

  /** `change-scope`: builds the view of the new scope from the config and drops the draft (AC-1811.8). */
  private async changeScope(input: SettingsInput, config: JiraConfig, signal: AbortSignal): Promise<SettingsView> {
    const draft = this.modelOf(input, config);
    const model = draftFromConfig(config, draft.scope, draft.referenceProject, sourceFn(input));
    const project = statusProjectOf(model);
    if (this.knowledge.loaded && project !== '' && !this.knowledge.has(project)) await this.knowledge.fetch(this.session.client, project, signal);
    return this.render(input, config, model, []);
  }

  /** `validate`: reads Jira and shows the messages of the rules of section 3.5 (AC-1811.10). */
  private async validate(input: SettingsInput, config: JiraConfig, signal: AbortSignal): Promise<SettingsView> {
    const model = this.readyModel(input, config);
    const facts = await this.knowledge.facts(this.session.client, config, model, signal);
    return this.render(input, config, model, validateDraft(model, facts));
  }

  async changes(input: SettingsInput, signal: AbortSignal): Promise<SettingsChanges> {
    const config = jiraOf(input);
    const model = this.readyModel(input, config);
    const facts = await this.knowledge.facts(this.session.client, config, model, signal);
    return { changes: changesOf(model, config, facts.statuses), messages: validateDraft(model, facts) };
  }

  /** The draft with its choices turned into choices of the loaded list. */
  private readyModel(input: SettingsInput, config: JiraConfig): WorkflowDraft {
    const model = this.modelOf(input, config);
    return normalizeDraft(model, this.knowledge.listsOf(statusProjectOf(model), config.subTask.issueType), this.knowledge.names);
  }
}

/** Makes the section for the module instance (`ModuleInstance.settings`). */
export function makeJiraWorkflowSection(session: JiraSession): SettingsProvider {
  return new JiraWorkflowSection(session);
}
