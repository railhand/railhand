import { z } from 'zod';
import { isSecureUrl } from './url.ts';

/** The default scopes (AC-1901.1 and the design of FR-1901). */
export const DEFAULT_SCOPES = ['openid', 'profile', 'email', 'groups'];

function secureUrl(allowQuery: boolean): z.ZodString {
  return z
    .string()
    .min(1)
    .refine((value) => isSecureUrl(value, true), 'Must be an https URL (plain http only for 127.0.0.1 or localhost)')
    .refine((value) => {
      if (!URL.canParse(value)) return true;
      const url = new URL(value);
      return url.hash === '' && (allowQuery || url.search === '');
    }, 'Must not have a query or a fragment');
}

/** The `oidc` config block. It names the variable of the client secret and never holds the secret (FR-203). */
export const OidcBlockSchema = z.strictObject({
  /** The issuer URL. The module reads `<issuer>/.well-known/openid-configuration`. */
  issuer: secureUrl(false),
  clientId: z.string().min(1),
  /** The NAME of the environment variable that holds the client secret. */
  clientSecretEnv: z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Must be an environment variable name such as OIDC_CLIENT_SECRET, not the secret itself'),
  /** The address that the provider sends the browser back to: `<web.publicUrl>/login/callback`. */
  redirectUrl: secureUrl(false),
  scopes: z
    .array(z.string().min(1).regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/, 'A scope has no space, quote or backslash'))
    .min(1)
    .refine((scopes) => scopes.includes('openid'), 'The scopes must include openid')
    .default(DEFAULT_SCOPES),
  /** Allowed groups. An empty list lets every authenticated user in. */
  groups: z.array(z.string().min(1)).default([]),
});
export type OidcBlock = z.infer<typeof OidcBlockSchema>;

/** The schema of the module: the blocks of `configKeys`, strict. The block is optional, so an unused plugin does not stop the start. */
export const OidcConfigSchema = z.strictObject({
  oidc: OidcBlockSchema.optional(),
});
export type OidcConfig = z.infer<typeof OidcConfigSchema>;
