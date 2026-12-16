import type { LocalModelTarget } from '@railhand/core-api';
import { LOCAL_PROVIDER } from './args.ts';

/** One model entry of the `models.json` file of `pi`. */
export interface PiModelEntry {
  id: string;
  reasoning: boolean;
  thinkingLevelMap: Record<string, string>;
  input: ('text' | 'image')[];
  contextWindow: number;
  maxTokens: number;
  compat?: { supportsMidConvoSystemMessages: boolean };
}

/** The `models.json` file of `pi` with one provider for the local server. */
export interface PiModelsFile {
  providers: Record<string, { baseUrl: string; api: 'openai-completions'; apiKey: string; models: PiModelEntry[] }>;
}

/**
 * The content of `<runDir>/pi-agent/models.json` for a local target (AC-1312.1 to AC-1312.3).
 * `apiKey` is `$<apiKeyEnv>` or `local`. The file never holds a key value and never an `!` command.
 */
export function piModelsJson(target: LocalModelTarget, model: string): PiModelsFile {
  return {
    providers: {
      [LOCAL_PROVIDER]: {
        baseUrl: `${target.baseUrl}/v1`,
        api: 'openai-completions',
        apiKey: target.apiKeyEnv === undefined || target.apiKeyEnv === '' ? 'local' : `$${target.apiKeyEnv}`,
        models: [
          {
            id: model,
            reasoning: true,
            thinkingLevelMap: { off: 'none' },
            input: target.inputModalities.includes('image') ? ['text', 'image'] : ['text'],
            contextWindow: target.contextWindow,
            maxTokens: target.maxOutputTokens,
            ...(target.laterSystem ? { compat: { supportsMidConvoSystemMessages: true } } : {}),
          },
        ],
      },
    },
  };
}
