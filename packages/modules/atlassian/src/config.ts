import { z } from 'zod';

const EnvName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Must be the name of an environment variable');

/** The default scopes of `oauth2-3lo`. `offline_access` gives the refresh token. */
export const DEFAULT_OAUTH_SCOPES = [
  'read:jira-work',
  'write:jira-work',
  'read:jira-user',
  'read:confluence-content.all',
  'write:confluence-content',
  'read:confluence-space.summary',
  'read:confluence-props',
  'write:confluence-props',
  'offline_access',
];

/** The auth methods: `api-token`, `oauth2-3lo` and `oauth2-client-credentials`. */
export const AuthSchema = z.discriminatedUnion('method', [
  z.strictObject({
    method: z.literal('api-token'),
    emailEnv: EnvName,
    tokenEnv: EnvName,
    /** Set it for a scoped token. Then the module uses `https://api.atlassian.com/ex/...` (AC-1809.1). */
    cloudId: z.string().min(1).optional(),
  }),
  z.strictObject({
    method: z.literal('oauth2-3lo'),
    /** The names of the variables with the client ID and the client secret of the OAuth app (AC-1809.2). */
    clientIdEnv: EnvName,
    clientSecretEnv: EnvName,
    scopes: z.array(z.string().min(1)).min(1).default(DEFAULT_OAUTH_SCOPES),
    /** The port of `http://127.0.0.1:<port>/callback`. The app must list this redirect URL. 0 picks a free port and is for tests only, because Atlassian refuses a redirect URL that the app does not list. */
    callbackPort: z.number().int().min(0).max(65535).default(8977),
  }),
  z.strictObject({
    method: z.literal('oauth2-client-credentials'),
    /** The names of the variables with the client ID and the client secret of a service account (AC-1809.3). */
    clientIdEnv: EnvName,
    clientSecretEnv: EnvName,
    /** Optional. Without it the module finds the cloud ID of `siteUrl` with `accessible-resources`. */
    cloudId: z.string().min(1).optional(),
  }),
]);
export type AuthConfig = z.infer<typeof AuthSchema>;

/**
 * The `atlassian` block. `userEmail` is an addition. The user sets it here. No config loader copies `user.email` into it.
 * The engine uses `user.email` itself to find the tracker account of the user (`findUserByEmail`).
 */
export const AtlassianBlockSchema = z.strictObject({
  siteUrl: z.url(),
  auth: AuthSchema,
  userEmail: z.string().min(1).optional(),
});

const StatusMap = z.record(z.string(), z.string());

/** The status map of a workflow. A value is a status name or a status ID. An empty value means no change. */
export const WorkflowSchema = z.strictObject({
  story: StatusMap.default({}),
  subTask: StatusMap.default({}),
  answered: z.string().min(1).optional(),
  final: z.array(z.string().min(1)).optional(),
  transitionFields: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
});
export type WorkflowConfig = z.infer<typeof WorkflowSchema>;

const ProjectSchema = z.strictObject({ workflow: WorkflowSchema.default(WorkflowSchema.parse({})) });

/** The `jira` block (spec section 3.2). `bugIssueTypes` is an addition. */
export const JiraBlockSchema = z.strictObject({
  label: z.string().min(1).regex(/^\S+$/, 'A Jira label has no white space').default('railhand'),
  pollIntervalMinutes: z.number().int().min(1).default(10),
  subTask: z
    .strictObject({
      issueType: z.string().min(1).default('Sub-task'),
      linkType: z.string().min(1).default('Blocks'),
    })
    .default({ issueType: 'Sub-task', linkType: 'Blocks' }),
  workflow: WorkflowSchema.default(WorkflowSchema.parse({})),
  projects: z.record(z.string(), ProjectSchema).default({}),
  bugIssueTypes: z.array(z.string().min(1)).default(['Bug']),
});
export type JiraConfig = z.infer<typeof JiraBlockSchema>;

/** The `confluence` block. `check()` reads only `basePageId`. */
export const ConfluenceBlockSchema = z.strictObject({
  basePageId: z.string().min(1).optional(),
  status: z
    .strictObject({
      review: z.string().min(1).default('Ready for review'),
      approved: z.string().min(1).default('Approved'),
      changes: z.string().min(1).default('Changes requested'),
    })
    .default({ review: 'Ready for review', approved: 'Approved', changes: 'Changes requested' }),
  mermaidMacro: z.string().default(''),
});

/** The config of the module: one entry for each key of `configKeys`. */
export const AtlassianConfigSchema = z.strictObject({
  atlassian: AtlassianBlockSchema,
  jira: JiraBlockSchema.default(JiraBlockSchema.parse({})),
  confluence: ConfluenceBlockSchema.default(ConfluenceBlockSchema.parse({})),
});
export type AtlassianConfig = z.infer<typeof AtlassianConfigSchema>;
