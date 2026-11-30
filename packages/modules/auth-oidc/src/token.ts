import type { ModuleContext } from '@railhand/core-api';
import { z } from 'zod';
import type { Discovery } from './discovery.ts';
import { requestJson } from './remote.ts';

const TokenResponseSchema = z.looseObject({ id_token: z.string().min(1) });

/** What the token request needs. */
export interface TokenRequest {
  discovery: Discovery;
  clientId: string;
  clientSecret: string;
  redirectUrl: string;
  code: string;
  codeVerifier: string;
}

/** Form encoding of client ID and secret for HTTP Basic (RFC 6749 section 2.3.1). */
function formEncode(value: string): string {
  return new URLSearchParams({ x: value }).toString().slice(2);
}

/**
 * Sends the code to the token endpoint (Authorization Code flow with PKCE) and returns the raw ID token.
 * The client secret goes in the `Authorization` header, or in the body when the provider supports only `client_secret_post`.
 */
export async function exchangeCode(ctx: ModuleContext, request: TokenRequest): Promise<string> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: request.code,
    redirect_uri: request.redirectUrl,
    client_id: request.clientId,
    code_verifier: request.codeVerifier,
  });
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (request.discovery.authMethod === 'basic') {
    headers.authorization = `Basic ${Buffer.from(`${formEncode(request.clientId)}:${formEncode(request.clientSecret)}`).toString('base64')}`;
  } else {
    form.set('client_secret', request.clientSecret);
  }
  const answer = await requestJson(ctx, 'token request', request.discovery.tokenEndpoint, TokenResponseSchema, {
    method: 'POST',
    body: form.toString(),
    headers,
  });
  return answer.id_token;
}
