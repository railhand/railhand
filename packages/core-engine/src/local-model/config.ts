import { z } from 'zod';

/** The default address of a Splash server (A-06). */
export const SPLASH_BASE_URL = 'http://127.0.0.1:8000';

const Positive = z.number().int().positive();

/** The variable name of a key. It is the same rule as `EnvName` of the core schema, written again so that the two files do not import each other. */
const KeyName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'value must be a variable name');

const Modalities = z
  .array(z.enum(['text', 'image']))
  .refine((list) => list.includes('text'), 'the list must hold text');

/** What is wrong with a `baseUrl`, or `undefined`. The text never holds the value (FR-203). */
function baseUrlProblem(text: string): string | undefined {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return 'value must be a URL with http or https';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'value must use http or https';
  if (url.username !== '' || url.password !== '') return 'the URL must not hold a user name or a password';
  if (url.search !== '' || url.hash !== '' || text.includes('?') || text.includes('#')) return 'the URL must not hold a query or a fragment';
  if (url.pathname.replace(/\/+$/, '').endsWith('/v1')) return 'Write localModel.baseUrl without /v1';
  return undefined;
}

/** The URL without the trailing `/` (AC-217.5). */
function normalizeBaseUrl(text: string): string {
  return text.replace(/\/+$/, '');
}

/** The block `localModel` of FR-217. The result has the default `baseUrl` of Splash and no trailing `/`. */
export const LocalModelSchema = z
  .strictObject({
    provider: z.enum(['splash', 'openai-compatible', 'anthropic-compatible']),
    baseUrl: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    apiKeyEnv: KeyName.optional(),
    contextWindow: Positive.optional(),
    maxOutputTokens: Positive.default(32768),
    inputModalities: Modalities.optional(),
    laterSystem: z.boolean().optional(),
    roles: z.array(z.string().min(1)).min(1).optional(),
  })
  .superRefine((block, ctx) => {
    if (block.baseUrl === undefined) {
      if (block.provider !== 'splash') ctx.addIssue({ code: 'custom', path: ['baseUrl'], message: 'baseUrl is required for this provider' });
      return;
    }
    const problem = baseUrlProblem(block.baseUrl);
    if (problem !== undefined) ctx.addIssue({ code: 'custom', path: ['baseUrl'], message: problem });
  })
  .transform((block) => ({ ...block, baseUrl: normalizeBaseUrl(block.baseUrl ?? SPLASH_BASE_URL) }));

/** The checked block. `baseUrl` is always set. */
export type LocalModelConfig = z.output<typeof LocalModelSchema>;

/** True when `roleId` uses the local model: `localModel` is set and either `roles` is omitted (all-local, D-93) or `roles` includes `roleId` (D-101). */
export function isLocalRole(config: Pick<LocalModelConfig, 'roles'> | undefined, roleId: string): boolean {
  return config !== undefined && (config.roles === undefined || config.roles.includes(roleId));
}

/** True when every role uses the local model (`localModel` is set and `roles` is omitted, D-93). */
export function isAllLocal(config: Pick<LocalModelConfig, 'roles'> | undefined): boolean {
  return config !== undefined && config.roles === undefined;
}

/** The text of AC-217.3 for the mode `github-actions`. */
export const LOCAL_MODEL_IN_ACTIONS =
  'localModel is not allowed in mode github-actions. A GitHub runner has no local model server. Remove the block or use mode local or service';
