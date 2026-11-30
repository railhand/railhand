import { z } from 'zod';
import { deriveSite } from './site.ts';

const EnvName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Must be the name of an environment variable');

/** Token auth, or GitHub App auth. */
const AuthSchema = z.union([
  z.strictObject({ tokenEnv: EnvName }),
  z.strictObject({ appIdEnv: EnvName, privateKeyEnv: EnvName, installationId: z.number().int().positive().optional() }),
]);

/** One entry of the core list `codeHosts[]` (D-25). */
export const CodeHostEntrySchema = z.strictObject({
  id: z.string().min(1),
  type: z.string().min(1),
  apiUrl: z
    .string()
    .refine((value) => deriveSite(value) !== undefined, 'Use https://api.github.com or https://<host>/api/v3'),
  orgs: z.array(z.string().min(1)).default([]),
  botReviewer: z.enum(['copilot', 'none']).default('none'),
  reviewers: z.array(z.string().min(1)).default([]),
  reviewerTeams: z.array(z.string().min(1)).default([]),
  auth: AuthSchema,
});

/** The config blocks of this module: the key `codeHosts` (manifest `configKeys`). */
export const GithubConfigSchema = z.strictObject({
  codeHosts: z.array(CodeHostEntrySchema).default([]),
});

export type CodeHostEntry = z.infer<typeof CodeHostEntrySchema>;
export type CodeHostAuth = CodeHostEntry['auth'];
export type GithubConfig = z.infer<typeof GithubConfigSchema>;
