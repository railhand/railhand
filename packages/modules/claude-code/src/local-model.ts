import type { AgentRunInput } from '@railhand/core-api';

/** The credentials of the cloud that a local run never passes to `claude` (AC-1309.1). Compared without regard to case. */
const CLOUD_CREDENTIALS = new Set(['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']);

/**
 * The environment of a run with a local model (AC-1309.1): the environment of the input without the cloud credentials,
 * and the variables that point `claude` to the local server. The names of the credentials are matched without regard to case
 * on every system, which is stricter than the rule of AC-608.2 and never lets a cloud key through.
 * Call it only for an input that has `localModel` and `model`.
 */
export function localModelEnv(input: AgentRunInput): Record<string, string> {
  const target = input.localModel;
  const model = input.model ?? '';
  if (target === undefined) return { ...input.env };
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(input.env)) {
    if (!CLOUD_CREDENTIALS.has(name.toUpperCase())) env[name] = value;
  }
  const key = target.apiKeyEnv === undefined ? undefined : input.env[target.apiKeyEnv];
  return {
    ...env,
    ANTHROPIC_BASE_URL: target.baseUrl,
    ANTHROPIC_AUTH_TOKEN: key === undefined || key === '' ? 'local' : key,
    ANTHROPIC_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    ANTHROPIC_SMALL_FAST_MODEL: model,
    CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(target.contextWindow),
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(target.contextWindow),
    CLAUDE_CODE_USE_BEDROCK: '0',
    CLAUDE_CODE_USE_VERTEX: '0',
    CLAUDE_CODE_USE_FOUNDRY: '0',
    CLAUDE_CODE_AUTO_MODE_SERVER: '0',
  };
}
