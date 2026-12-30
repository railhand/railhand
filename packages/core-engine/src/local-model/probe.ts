import { OrchError } from '@railhand/core-api';
import type { LocalModelTarget } from '@railhand/core-api';
import type { LocalModelConfig } from './config.ts';

/** The time limit of one probe request (AC-218.2). */
export const PROBE_TIMEOUT_MS = 5000;

/** What the probe learned. `defaultModel` is always set when the probe passes (AC-218.4, AC-218.5). */
export interface LocalModelProbe {
  target: LocalModelTarget;
  servedModels: string[];
  defaultModel?: string;
}

/** What the probe needs besides the config. */
export interface ProbeDeps {
  /** The value of the variable `apiKeyEnv`. */
  apiKey?: string;
  timeoutMs?: number;
  signal: AbortSignal;
}

type Modality = 'text' | 'image';

interface ModelItem {
  id: string;
  ownedBy?: unknown;
  contextLength?: unknown;
  inputModalities?: unknown;
}

function fail(message: string): never {
  throw new OrchError('permanent', message, { system: 'local-model' });
}

/** The list of IDs for a text (AC-219.4): at most 20, then ` (+<n> more)`. */
export function formatIds(ids: readonly string[]): string {
  const shown = ids.slice(0, 20).join(', ');
  return ids.length > 20 ? `${shown} (+${String(ids.length - 20)} more)` : shown;
}

/** The text of AC-219.2 for a model that the server does not serve. */
export function notServedText(model: string, key: string, baseUrl: string, served: readonly string[]): string {
  return `The model ${model} of ${key} is not served at ${baseUrl}. Served: ${formatIds(served)}`;
}

/** Sends a GET request to a path below `baseUrl`. A network failure or a time-out gives "no answer". */
type Requester = (path: string) => Promise<Response>;

function createRequester(config: LocalModelConfig, deps: ProbeDeps): Requester {
  const { baseUrl, provider } = config;
  const headers: Record<string, string> = {};
  if (deps.apiKey !== undefined && config.apiKeyEnv !== undefined) {
    headers.authorization = `Bearer ${deps.apiKey}`;
    headers['x-api-key'] = deps.apiKey;
  }
  return async (path) => {
    const timeout = AbortSignal.timeout(deps.timeoutMs ?? PROBE_TIMEOUT_MS);
    try {
      // A followed redirect would send the header `x-api-key` to another server, so a redirect is an error answer.
      return await fetch(`${baseUrl}${path}`, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.any([deps.signal, timeout]) });
    } catch (error) {
      if (deps.signal.aborted) throw error;
      const hint = provider === 'splash' ? ' For example: splash serve --model <Hugging Face repo ID>' : '';
      return fail(`No local model server answers at ${baseUrl}. Start it first.${hint}`);
    }
  };
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function refusedOrOther(response: Response, path: string, baseUrl: string): never {
  const { status } = response;
  if (status === 401 || status === 403) {
    return fail(`The local model server at ${baseUrl} refused the key (HTTP ${String(status)}). Check the variable of localModel.apiKeyEnv`);
  }
  return fail(`The local model server at ${baseUrl} answered HTTP ${String(status)} for GET ${path}`);
}

async function checkHealth(requester: Requester, config: LocalModelConfig): Promise<void> {
  const response = await requester('/health');
  await discard(response);
  const { status } = response;
  if (status === 200) return;
  if (status === 404 && config.provider !== 'splash') return;
  if (status === 503) {
    return fail(`The local model server at ${config.baseUrl} is not ready (HTTP 503). Wait until it has loaded the model, then start railhand again`);
  }
  return refusedOrOther(response, '/health', config.baseUrl);
}

function unreadable(baseUrl: string): never {
  return fail(`The local model server at ${baseUrl} gave an answer to GET /v1/models that railhand cannot read`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readModels(requester: Requester, baseUrl: string): Promise<ModelItem[]> {
  const response = await requester('/v1/models');
  if (!response.ok) {
    await discard(response);
    return refusedOrOther(response, '/v1/models', baseUrl);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return unreadable(baseUrl);
  }
  if (!isRecord(body) || !Array.isArray(body.data)) return unreadable(baseUrl);
  const items = (body.data as unknown[]).map((entry): ModelItem => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '') return unreadable(baseUrl);
    return { id: entry.id, ownedBy: entry.owned_by, contextLength: entry.context_length, inputModalities: entry.input_modalities };
  });
  if (items.length === 0) return fail(`The local model server at ${baseUrl} serves no model`);
  return items;
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function modalitiesOf(value: unknown): Modality[] {
  const list = Array.isArray(value) ? (value as unknown[]).filter((item): item is Modality => item === 'text' || item === 'image') : [];
  return list.length > 0 ? [...new Set(list)] : ['text'];
}

/**
 * True when `chat_template.later_system` of `/status` says that the server keeps a later system message (AC-218.4).
 * This is the rule of Splash 1.8.0 (`_renders_later_system`): every value must be `native` or `patched`.
 * A map gives its values, so an empty map is true. Any other value is one value, so a missing value is false.
 */
function laterSystemOf(status: unknown): boolean {
  if (!isRecord(status) || !isRecord(status.chat_template)) return false;
  const later = status.chat_template.later_system;
  const values = isRecord(later) ? Object.values(later) : [later];
  return values.every((value) => value === 'native' || value === 'patched');
}

/** `GET /status` is best effort: any failure gives false and no error, except a stop signal abort. */
async function readLaterSystem(requester: Requester, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await requester('/status');
    if (!response.ok) {
      await discard(response);
      return false;
    }
    return laterSystemOf(await response.json());
  } catch (error) {
    if (signal.aborted) throw error;
    return false;
  }
}

interface Facts {
  defaultModel: string;
  contextWindow: number;
  inputModalities: Modality[];
  laterSystem: boolean;
}

async function splashFacts(requester: Requester, items: ModelItem[], baseUrl: string, signal: AbortSignal): Promise<Facts> {
  const [first] = items;
  const context = positiveInt(first?.contextLength);
  if (first?.ownedBy !== 'splash' || context === undefined) {
    return fail(`The server at ${baseUrl} is not a Splash server. Set localModel.provider to openai-compatible or anthropic-compatible`);
  }
  return { defaultModel: first.id, contextWindow: context, inputModalities: modalitiesOf(first.inputModalities), laterSystem: await readLaterSystem(requester, signal) };
}

function otherFacts(items: ModelItem[], config: LocalModelConfig, served: string[]): Facts {
  const { baseUrl } = config;
  const only = served.length === 1 ? served[0] : undefined;
  const defaultModel = config.model ?? only;
  if (defaultModel === undefined) {
    return fail(`Set localModel.model. The server at ${baseUrl} serves ${String(served.length)} models: ${formatIds(served)}`);
  }
  const entry = items.find((item) => item.id === defaultModel);
  const context = config.contextWindow ?? positiveInt(entry?.contextLength);
  if (context === undefined) {
    return fail(`Set localModel.contextWindow. The server at ${baseUrl} does not report the context size of ${defaultModel}`);
  }
  return { defaultModel, contextWindow: context, inputModalities: ['text'], laterSystem: false };
}

/**
 * Probes the local server with GET requests only (FR-218): `/health`, `/v1/models` and, for `splash`, `/status`.
 * A failure of the first two throws an `OrchError` of kind `permanent` with system `local-model` and the text of section 3.6.
 * The probe never sends a model request and never puts the key in a message.
 */
export async function probeLocalModel(config: LocalModelConfig, deps: ProbeDeps): Promise<LocalModelProbe> {
  const { baseUrl } = config;
  if (config.apiKeyEnv !== undefined && (deps.apiKey === undefined || deps.apiKey === '')) {
    return fail(`The variable ${config.apiKeyEnv} of localModel.apiKeyEnv is empty`);
  }
  const requester = createRequester(config, deps);
  await checkHealth(requester, config);
  const items = await readModels(requester, baseUrl);
  const servedModels = [...new Set(items.map((item) => item.id))];
  if (config.model !== undefined && !servedModels.includes(config.model)) {
    return fail(notServedText(config.model, 'localModel.model', baseUrl, servedModels));
  }
  const facts = config.provider === 'splash' ? await splashFacts(requester, items, baseUrl, deps.signal) : otherFacts(items, config, servedModels);
  const target: LocalModelTarget = {
    provider: config.provider,
    baseUrl,
    contextWindow: config.contextWindow ?? facts.contextWindow,
    maxOutputTokens: config.maxOutputTokens,
    inputModalities: config.inputModalities ?? facts.inputModalities,
    laterSystem: config.laterSystem ?? facts.laterSystem,
    ...(config.apiKeyEnv === undefined ? {} : { apiKeyEnv: config.apiKeyEnv }),
  };
  return { target, servedModels, defaultModel: facts.defaultModel };
}
