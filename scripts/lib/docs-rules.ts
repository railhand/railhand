/** One page that a package must have under `docs/` (documentation sections 3.2 to 3.4). */
export interface PageRule {
  /** The path under `docs/`, for example `guide/concepts.md`. */
  readonly file: string;
  /** The task of the plan. The page is required when the task is in `docs/tasks-done.json`. */
  readonly task: string;
  /** The `##` headings in order. `Next steps` is added by the check. */
  readonly headings: readonly string[];
  /** The least number of Mermaid diagrams. */
  readonly diagrams: number;
  /** True for an index page, which has no `Next steps`. */
  readonly index?: boolean;
}

/** The guide pages of documentation section 3.2. */
export const GUIDE_PAGES: readonly Omit<PageRule, 'task'>[] = [
  { file: 'README.md', index: true, diagrams: 1, headings: ['What is railhand', 'Which page do I read', 'The big picture'] },
  {
    file: 'architecture.md',
    diagrams: 3,
    headings: [
      'What railhand is made of',
      'The core',
      'Modules and packs',
      'How the parts work together',
      'How a module is connected',
      'Why a module can be replaced',
      'Example: from Markdown files to Jira and Confluence',
    ],
  },
  {
    file: 'concepts.md',
    diagrams: 2,
    headings: ['Story, part and review request', 'Ports and adapters', 'Modules, packs and plugins', 'Words used in these docs'],
  },
  {
    file: 'getting-started-local.md',
    diagrams: 1,
    headings: [
      'Before you start',
      'Install',
      'Create the configuration YAML',
      'Provide the GitHub and Claude Code tokens',
      'Get a Claude Code OAuth token',
      'Check the setup',
      'Run your first story',
      'Answer questions',
      'Approve the specification',
      'Monitor the story',
      'What happened',
      'macOS Linux and Windows',
    ],
  },
  {
    file: 'configuration.md',
    diagrams: 2,
    headings: [
      'Where values come from',
      'Create a configuration YAML',
      'Environment variables',
      'Provide GitHub and Claude Code tokens',
      'Presets with extends',
      'Secrets',
      'Core keys',
      'Module keys',
      'Check your config',
    ],
  },
  {
    file: 'run-modes.md',
    diagrams: 1,
    headings: ['The three modes', 'Which modules work in which mode', 'Local', 'GitHub Actions', 'Service', 'Debug GitHub Actions mode locally'],
  },
  {
    file: 'processing-workflow.md',
    diagrams: 5,
    headings: [
      'The big flow',
      'Story states',
      'Part states',
      'Review requests',
      'Quality gates',
      'Team Lead',
      'Where people take part',
      'How to monitor a story',
      'Limits and BLOCKED',
    ],
  },
  {
    file: 'local-model.md',
    diagrams: 1,
    headings: [
      'What it is for',
      'Requirements',
      'How railhand talks to the server',
      'Configure',
      'Check the setup',
      'How the probe works',
      'Cost and budgets',
      'Slow runs',
      'Parallel runs',
      'Limits',
      'What was checked',
      'Troubleshooting',
    ],
  },
  {
    file: 'replace-modules.md',
    diagrams: 2,
    headings: [
      'How a module is chosen',
      'What you can replace',
      'Replace the tracker setup',
      'Replace the agent',
      'Replace the code host',
      'Notifiers',
      'Coverage and best practices',
      'Web login',
      'Replace prompts, roles and skills',
      'Check the result',
    ],
  },
  {
    file: 'write-a-custom-module.md',
    diagrams: 3,
    headings: [
      'What a module is',
      'Choose the port',
      'Create the package',
      'Write the manifest',
      'Write the provider',
      'Use ModuleContext',
      'Test the module',
      'Install the module',
      'Other plugin kinds',
      'Rules to follow',
    ],
  },
  {
    file: 'customize-workflow.md',
    diagrams: 2,
    headings: [
      'Choose the right level',
      'Change settings',
      'Add context to every prompt',
      'Change prompts roles and skills',
      'Add review checks',
      'Share a team preset',
      'Change the code',
      'What config cannot change',
    ],
  },
  { file: 'cli-reference.md', diagrams: 0, headings: ['Global options', 'Commands', 'Exit codes'] },
  {
    file: 'troubleshooting.md',
    diagrams: 1,
    headings: ['First steps', 'Start errors', 'Stories that wait', 'Agent runs fail', 'Where are the logs'],
  },
];

/** The four pages of every module (documentation section 3.4). */
const MODULE_PAGES: readonly (Omit<PageRule, 'task'>)[] = [
  { file: 'overview.md', diagrams: 1, headings: ['What it does', 'Ports and modes', 'Where it fits', 'What you need'] },
  { file: 'configuration.md', diagrams: 0, headings: ['Minimal example', 'All keys', 'Environment variables and secrets', 'Full example'] },
  { file: 'how-it-works.md', diagrams: 1, headings: ['Main flow', 'Functions', 'Files and data', 'Limits and safety'] },
  { file: 'troubleshooting.md', diagrams: 0, headings: ['Check the module', 'Common problems'] },
];

/** The task of each module group (documentation section 3.3). */
const MODULE_TASKS: Readonly<Record<string, string>> = {
  markdown: 'T-42',
  github: 'T-42',
  atlassian: 'T-42',
  'claude-code': 'T-43',
  'cursor-cli': 'T-43',
  'copilot-cli': 'T-43',
  pi: 'T-57',
  'best-practices-library': 'T-43',
  'coverage-jacoco': 'T-43',
  desktop: 'T-44',
  'slack-webhook': 'T-44',
  'web-ui': 'T-44',
  'auth-oidc': 'T-44',
  'auth-ldap': 'T-44',
};

type Pages = readonly (readonly [file: string, diagrams: number])[];

const INTERNALS: Pages = [
  ['overview.md', 2],
  ['config-and-plugins.md', 1],
  ['workflow.md', 2],
  ['quality-gates.md', 1],
  ['knowledge.md', 1],
  ['agent-runs.md', 2],
  ['team-lead.md', 1],
  ['platform.md', 1],
];

/** The pages of the packages that are not modules and not `core-engine` (documentation section 3.3, task T-41). */
const OTHER_PACKAGES: Readonly<Record<string, Pages>> = {
  'packages/core-api': [['overview.md', 1], ['ports.md', 1], ['manifest-and-provider.md', 1], ['module-context.md', 1], ['errors-and-schemas.md', 1]],
  'packages/core-testkit': [['overview.md', 1], ['contract-tests.md', 1], ['fakes.md', 1], ['fake-http.md', 1]],
  'packages/cli': [['overview.md', 1], ['install.md', 0], ['examples.md', 0], ['github-actions.md', 1], ['docker.md', 1]],
  'packages/packs/prompts': [['overview.md', 1], ['prompt-catalog.md', 1], ['roles-and-skills.md', 1], ['override-prompts.md', 1]],
  'packages/packs/best-practices': [['overview.md', 1], ['file-format.md', 0], ['add-a-technology.md', 1]],
};

function plain(file: string, task: string, diagrams: number): PageRule {
  return { file, task, diagrams, headings: [] };
}

/**
 * The pages that the workspace package in `dir` (for example `packages/modules/markdown`) must have.
 * A package that the documentation spec does not name has no page rule.
 */
export function rulesForPackage(dir: string): readonly PageRule[] {
  if (dir === 'packages/core-engine') {
    return [
      plain('STYLE.md', 'T-39', 0),
      ...GUIDE_PAGES.map((page) => ({ ...page, file: `guide/${page.file}`, task: 'T-39' })),
      ...INTERNALS.map(([file, diagrams]) => plain(`internals/${file}`, 'T-40', diagrams)),
    ];
  }
  const module = /^packages\/modules\/([^/]+)$/.exec(dir)?.[1];
  const task = module === undefined ? undefined : MODULE_TASKS[module];
  if (task !== undefined) return MODULE_PAGES.map((page) => ({ ...page, task }));
  return (OTHER_PACKAGES[dir] ?? []).map(([file, diagrams]) => plain(file, 'T-41', diagrams));
}
