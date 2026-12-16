/** The kinds of local inference server that the core knows (D-89). */
export type LocalModelProvider = 'splash' | 'openai-compatible' | 'anthropic-compatible';

/** The API that an agent module can use with a local server. */
export type LocalModelApi = 'anthropic-messages' | 'openai-completions';

/** The APIs that each provider offers. A module needs one of them in `AgentCapabilities.localModelApis`. */
export const LOCAL_MODEL_APIS: Readonly<Record<LocalModelProvider, readonly LocalModelApi[]>> = {
  splash: ['anthropic-messages', 'openai-completions'],
  'openai-compatible': ['openai-completions'],
  'anthropic-compatible': ['anthropic-messages'],
};

/** The local server of the config block `localModel`, in the context of the agent module. */
export interface LocalModelRef {
  provider: LocalModelProvider;
  /** No trailing slash and no `/v1`, for example `http://127.0.0.1:8000`. */
  baseUrl: string;
  /** Roles that use the local model in mixed mode (D-101). When omitted, every run uses the local model (D-93). */
  roles?: readonly string[];
}

/** The local server of one run. The model of the run is `AgentRunInput.model` (D-95). */
export interface LocalModelTarget extends LocalModelRef {
  contextWindow: number;
  maxOutputTokens: number;
  inputModalities: readonly ('text' | 'image')[];
  /** True when the server keeps a later system message in place. */
  laterSystem: boolean;
  /** The name of the variable with the key of the server, never a value. */
  apiKeyEnv?: string;
}
