import { RunModeSchema, SeveritySchema } from '@railhand/core-api';
import { z } from 'zod';
import { LocalModelSchema } from '../local-model/config.ts';

/** A duration: `<integer>m`, `<integer>h` or `<integer>d`. */
const Duration = z.string().regex(/^\d+[mhd]$/, 'Expected <integer>m, <integer>h or <integer>d');

/** The name of an environment variable. A secret is only named, never given (FR-203). */
export const EnvName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'value must be a variable name');

const GRADLE_PROPERTY_NAME = /^ORG_GRADLE_PROJECT_[A-Za-z0-9_]+$/;

/**
 * The name of a build credential: an `EnvName`, or a Gradle project property name.
 * Gradle reads a project property from a variable with the prefix `ORG_GRADLE_PROJECT_` followed by a name in any case.
 * Only `agent.buildCredentials` uses this schema. `EnvName` stays strict, so a `*Env` key still refuses a pasted secret (AC-203.1).
 */
export const BuildCredentialName = z
  .string()
  .refine((name) => EnvName.safeParse(name).success || GRADLE_PROPERTY_NAME.test(name), 'value must be a variable name');

const Count = z.number().int().nonnegative();
const Positive = z.number().int().positive();

const AuthSchema = z
  .strictObject({
    tokenEnv: EnvName.optional(),
    appIdEnv: EnvName.optional(),
    privateKeyEnv: EnvName.optional(),
    installationId: Positive.optional(),
  })
  .superRefine((auth, ctx) => {
    const app = auth.appIdEnv !== undefined || auth.privateKeyEnv !== undefined;
    if (auth.tokenEnv !== undefined && app) {
      ctx.addIssue({ code: 'custom', message: 'use tokenEnv or appIdEnv with privateKeyEnv, not both' });
    } else if (auth.tokenEnv === undefined && (auth.appIdEnv === undefined || auth.privateKeyEnv === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'needs tokenEnv, or appIdEnv together with privateKeyEnv' });
    }
  });

const CodeHostSchema = z.strictObject({
  id: z.string().min(1),
  type: z.string().min(1),
  apiUrl: z.url().refine((value) => new URL(value).username === '' && new URL(value).password === '', 'the URL must not hold a user name or a password'),
  orgs: z.array(z.string()).default([]),
  botReviewer: z.enum(['copilot', 'none']).default('none'),
  reviewers: z.array(z.string()).default([]),
  reviewerTeams: z.array(z.string()).default([]),
  auth: AuthSchema,
});

const RoleConfigSchema = z.strictObject({
  model: z.string().default(''),
  /** The effort of the role. An empty text means "ask the next level". The word `default` means "pass no effort" (D-63). */
  effort: z.string().default(''),
  skills: z.array(z.string()).default([]),
});

export const FEATURE_SECTIONS = ['API Endpoints', 'Data Models', 'Error Handling', 'Test Scenarios', 'Acceptance Criteria', 'Out of Scope'];
export const BUG_SECTIONS = ['Symptom', 'Root Cause', 'Fix', 'Verification'];
export const VAGUE_WORDS = ['fast', 'robust', 'as needed', 'etc.', 'user-friendly', 'appropriate', 'scalable'];

const TeamLeadSchema = z.strictObject({
  advisor: z.enum(['agent', 'none']).default('agent'),
  maxTransientRetries: Count.default(10),
  maxTurns: Positive.default(20),
  maxCostUsd: z.number().positive().default(1),
  maxAdviceCalls: Count.default(5),
  maxLogLines: Positive.default(200),
  maxWaitMinutes: Positive.default(60),
  maxReadyHours: Positive.default(8),
  onError: z.partialRecord(z.enum(['transient', 'permanent', 'agent', 'unknown']), z.enum(['retry', 'ask', 'block'])).default({}),
  breaker: z.strictObject({ failures: Positive.default(5), cooldownMinutes: Positive.default(10) }).prefault({}),
});

/**
 * The core keys of section 3.1 (FR-202). The TypeScript type `CoreConfig` comes from this schema.
 * Objects use `prefault({})` so that the defaults of their keys are applied.
 */
export const CoreConfigSchema = z.strictObject({
  mode: RunModeSchema.default('local'),
  killSwitch: z.boolean().default(false),
  plugins: z.strictObject({ dir: z.string().min(1).default('~/.railhand/plugins') }).prefault({}),
  modules: z
    .strictObject({
      tracker: z.string().min(1).default('markdown'),
      agent: z.string().min(1).default('claude-code'),
      bestPractices: z.string().min(1).default('library'),
      coverage: z.array(z.string()).default(['coverage-jacoco']),
      notifiers: z.array(z.string()).default([]),
      extensions: z.array(z.string()).default([]),
      allowed: z.array(z.string()).optional(),
    })
    .prefault({}),
  user: z
    .strictObject({
      name: z.string().min(1).optional(),
      githubLogin: z.string().min(1).optional(),
      email: z.string().min(1).optional(),
    })
    .prefault({}),
  codeHosts: z.array(CodeHostSchema).default([]),
  repositories: z
    .strictObject({
      roots: z.array(z.string()).default([]),
      pullDefaultBranch: z.boolean().default(true),
      catalog: z.record(z.string(), z.string()).default({}),
      cacheMaxMb: Positive.default(5000),
    })
    .prefault({}),
  agent: z
    .strictObject({
      maxTurns: Positive.default(80),
      maxCostUsd: z.number().positive().default(10),
      timeoutMinutes: Positive.default(90),
      stallMinutes: Positive.default(10),
      /** The model of every role that has none of its own. An empty text means the default model of the agent module (D-63). */
      model: z.string().default(''),
      /** The effort of every role that has none of its own. An empty text or `default` means that no effort is passed (D-63). */
      effort: z.string().default(''),
      /** Names of environment variables with build credentials, for example a registry token. Agent runs and profile commands may see them (AC-606.1). */
      buildCredentials: z.array(BuildCredentialName).default([]),
      /**
       * Agent runs load the settings of the user: plugins, skills, MCP servers and so on (AC-606.15). Off by default, because
       * a run can then use the tools of the user and read their data. It has no effect on a review request (AC-606.16).
       */
      loadUserSettings: z.boolean().default(false),
    })
    .prefault({}),
  prompts: z
    .strictObject({ pack: z.string().min(1).default('@railhand/prompts'), overrideDir: z.string().min(1).optional() })
    .prefault({}),
  skills: z.strictObject({ overrideDir: z.string().min(1).optional() }).prefault({}),
  roles: z.record(z.string(), RoleConfigSchema).default({}),
  review: z.strictObject({ minSeverity: SeveritySchema.default('MEDIUM'), maxComments: Positive.default(20) }).prefault({}),
  workDir: z.string().min(1).default('~/.railhand/work'),
  knowledge: z
    .strictObject({ ttl: Duration.default('7d'), maxFileKb: Positive.default(40), knownFiles: z.string().min(1).optional() })
    .prefault({}),
  bestPractices: z.strictObject({ maxAge: Duration.default('90d'), maxTechnologies: Positive.default(6) }).prefault({}),
  notify: z
    .strictObject({
      reminderWorkingDays: Positive.default(2),
      console: z.strictObject({ terminalSignals: z.boolean().default(true) }).prefault({}),
    })
    .prefault({}),
  gates: z
    .strictObject({
      newCodeCoverage: z.number().min(0).max(100).default(90),
      maxCrap: z.number().positive().default(8),
      maxDiffLines: Positive.default(1000),
      spec: z
        .strictObject({
          bugIssueTypes: z.array(z.string()).default(['Bug']),
          sections: z
            .strictObject({
              feature: z.array(z.string()).default(FEATURE_SECTIONS),
              bug: z.array(z.string()).default(BUG_SECTIONS),
            })
            .prefault({}),
          vagueWords: z.array(z.string()).default(VAGUE_WORDS),
        })
        .prefault({}),
    })
    .prefault({}),
  ci: z.strictObject({ waitMinutes: Positive.default(30) }).prefault({}),
  limits: z
    .strictObject({
      maxFixRounds: Count.default(3),
      maxRefinementRounds: Count.default(5),
      maxParallelParts: Positive.default(1),
      maxParallelRuns: Positive.default(1),
      maxRestarts: Count.default(3),
      maxStoryCostUsd: z.number().positive().default(50),
    })
    .prefault({}),
  teamLead: TeamLeadSchema.prefault({}),
  logs: z.strictObject({ retentionDays: Positive.default(90) }).prefault({}),
  /** The automatic cleanup of finished stories (FR-816). */
  cleanup: z.strictObject({ enabled: z.boolean().default(true), afterDays: Count.default(0) }).prefault({}),
  extraContext: z.string().default(''),
  /** A local inference server that the person starts (M7, FR-217). Without the block no local model is used. */
  localModel: LocalModelSchema.optional(),
});

/**
 * Core keys that a module may also list in its `configKeys` (D-25). The core schema owns and checks the key,
 * the module only reads it. This is the list of code hosts, so a later `gitlab` module can read it too.
 */
export const SHARED_CORE_KEYS: readonly string[] = ['codeHosts'];

/** The type of the core config. It comes from the schema (AC-202.3). */
export type CoreConfig = z.infer<typeof CoreConfigSchema>;

/** The keys of the core schema. */
export const CORE_KEYS: readonly string[] = Object.keys(CoreConfigSchema.shape);
