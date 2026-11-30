import { isIP } from 'node:net';
import { z } from 'zod';
import type { RunMode } from '@railhand/core-api';

/** The `web` config block (spec section 3). */
export const WebBlockSchema = z.strictObject({
  host: z.string().min(1).default('127.0.0.1'),
  port: z.number().int().min(0).max(65535).default(8787),
  auth: z.enum(['none', 'oidc', 'ldap']).default('none'),
  sessionSecretEnv: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use the name of an environment variable')
    .optional(),
  sessionHours: z.number().positive().max(720).default(12),
  publicUrl: z.url().optional(),
  /** Groups (of the login method) for each role. Without this key each logged-in user is an admin (AC-1705.3). */
  roles: z
    .strictObject({
      admin: z.array(z.string().min(1)).default([]),
      operator: z.array(z.string().min(1)).default([]),
    })
    .optional(),
  /** IP addresses of reverse proxies. Only a request from one of them may set the client address with `X-Forwarded-For` (AC-1705.4). */
  trustedProxies: z.array(z.string().refine((value) => isIP(value) !== 0, 'Use an IP address, not a name or a range')).optional(),
});
export type WebBlock = z.infer<typeof WebBlockSchema>;

/** The config of the module: one entry for each key of `configKeys`. Without `web` no server starts. */
export const WebConfigSchema = z.strictObject({ web: WebBlockSchema.optional() });
export type WebConfig = z.infer<typeof WebConfigSchema>;

/** The shortest session secret that the module accepts. */
export const MIN_SECRET_LENGTH = 32;

/** The address that the local mode allows. */
export const LOOPBACK = '127.0.0.1';

/**
 * Checks the config against the mode (AC-1702.3, AC-1702.4).
 * Returns a list of problems in plain words. An empty list means the config is allowed.
 */
export function configProblems(web: WebBlock, mode: RunMode): string[] {
  const problems: string[] = [];
  if (mode === 'local') {
    if (web.host !== LOOPBACK) problems.push(`web.host must be ${LOOPBACK} in local mode, not "${web.host}"`);
    return problems;
  }
  if (web.auth === 'none') problems.push('web.auth "none" is allowed only in local mode: set web.auth to a login plugin');
  if (web.publicUrl === undefined) problems.push('web.publicUrl is required in service mode');
  else if (new URL(web.publicUrl).protocol !== 'https:') problems.push('web.publicUrl must start with https:// in service mode');
  if (web.sessionSecretEnv === undefined) problems.push('web.sessionSecretEnv is required in service mode');
  return problems;
}

/** The text of a start error that lists all problems. */
export function problemsMessage(problems: string[]): string {
  return `The web page cannot start: ${problems.join(', ')}`;
}
