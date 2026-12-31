import type { CheckResult, ModuleContext, Notification, Notifier } from '@railhand/core-api';
import { DEFAULT_WEBHOOK } from './config.ts';
import { projectKeyOf, slackText } from './message.ts';

const POST_TIMEOUT_MS = 10_000;
/**
 * A Slack post cannot be looked up, so a repeat after a lost answer can give a second message (D-47).
 * One retry keeps most of the delivery chance. The wait is about 21 s at most (two timeouts and a 1 s pause),
 * or up to 60 s longer when Slack sends Retry-After. The core does not wait for a Retry-After of more than 60 s.
 * It throws at once and there is no retry.
 */
const POST_RETRIES = 1;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
/** The notifications `breaker` and `process-crash` are about the whole process, so no project entry gets them. */
const NO_DEFAULT_WARNING = 'slackWebhook.webhooks has no default entry, so notifications without a project, such as breaker and process-crash, are not sent to Slack.';

/** Options of `createSlackNotifier`. */
export interface SlackNotifierOptions {
  ctx: ModuleContext;
  /** Project key to the name of the environment variable that holds the webhook URL. */
  webhooks: Readonly<Record<string, string>>;
}

function isWebhookUrl(value: string): boolean {
  try {
    const { protocol, hostname } = new URL(value);
    // Plain http would send the secret path in clear text, so it is allowed only for a local fake server.
    return protocol === 'https:' || (protocol === 'http:' && LOOPBACK_HOSTS.has(hostname));
  } catch {
    return false;
  }
}

/** The Slack notifier (FR-1603). It posts one JSON message to an incoming webhook. */
export class SlackWebhookNotifier implements Notifier {
  readonly id = 'slack-webhook';
  private readonly ctx: ModuleContext;
  private readonly webhooks: Readonly<Record<string, string>>;

  constructor(options: SlackNotifierOptions) {
    this.ctx = options.ctx;
    this.webhooks = options.webhooks;
  }

  /**
   * Posts the notification. It does nothing, with an info line, when no webhook is named for the project (AC-1603.1).
   * It rejects when the variable is empty or the call fails, so the dispatcher logs a warning.
   * No message of an error has the URL, because the URL is a secret.
   */
  async notify(n: Notification): Promise<void> {
    const variable = this.variableFor(n);
    if (variable === undefined) {
      // Not `debug`: the logger of the CLI starts at `info`, and a person has to see why no message came.
      this.ctx.logger.info('No webhook is named for this notification, so it is not sent to Slack', { project: projectKeyOf(n) ?? null });
      return;
    }
    const url = await this.ctx.secrets.get(variable);
    if (url === undefined) throw this.ctx.error('permanent', `The environment variable ${variable} for the Slack webhook is empty or not set`);
    if (!isWebhookUrl(url)) throw this.ctx.error('permanent', `The value of ${variable} is not an https URL (http is allowed only for a loopback host)`);
    await this.post(url, slackText(n, this.ctx.paths.home));
  }

  /** Checks every named variable and warns when there is no `default` entry. It sends no message (AC-1603.3). */
  async checkWebhooks(): Promise<CheckResult> {
    const names = [...new Set(Object.values(this.webhooks))];
    if (names.length === 0) {
      return { ok: true, message: 'slack-webhook: no webhook is configured', warnings: ['slackWebhook.webhooks is empty, so no Slack message is sent.'] };
    }
    const empty: string[] = [];
    const invalid: string[] = [];
    for (const name of names) {
      const value = await this.ctx.secrets.get(name);
      if (value === undefined) empty.push(name);
      else if (!isWebhookUrl(value)) invalid.push(name);
    }
    if (empty.length === 0 && invalid.length === 0) {
      const warnings = Object.hasOwn(this.webhooks, DEFAULT_WEBHOOK) ? {} : { warnings: [NO_DEFAULT_WARNING] };
      return { ok: true, message: `slack-webhook: ${String(names.length)} webhook variable(s) are set`, ...warnings };
    }
    const problems = [
      ...(empty.length > 0 ? [`empty or not set: ${empty.join(', ')}`] : []),
      ...(invalid.length > 0 ? [`not an https URL (http only for a loopback host): ${invalid.join(', ')}`] : []),
    ];
    return { ok: false, message: `slack-webhook: ${problems.join('. ')}` };
  }

  private variableFor(n: Notification): string | undefined {
    const project = projectKeyOf(n);
    // `Object.hasOwn` keeps a key such as `constructor` from reading a property of `Object`.
    const own = project !== undefined && Object.hasOwn(this.webhooks, project) ? this.webhooks[project] : undefined;
    return own ?? this.webhooks[DEFAULT_WEBHOOK];
  }

  private async post(url: string, text: string): Promise<void> {
    try {
      await this.ctx.http.text(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        timeoutMs: POST_TIMEOUT_MS,
        retries: POST_RETRIES,
        // A followed redirect can turn the POST into a GET that answers 200, and then a lost message counts as sent.
        redirect: 'manual',
      });
    } catch (error) {
      // Only the message changes: the URL is a secret. The kind, the status and the Retry-After time stay.
      const known = this.ctx.isOrchError(error) ? error : undefined;
      const { kind = 'transient', httpStatus, retryAfterMs } = known ?? {};
      const what = httpStatus === undefined ? 'the call failed' : `Slack answered HTTP ${String(httpStatus)}`;
      const failure = this.ctx.error(kind, `Slack webhook: ${what}`, httpStatus === undefined ? undefined : { httpStatus });
      throw Object.assign(failure, { ...(httpStatus === undefined ? {} : { httpStatus }), ...(retryAfterMs === undefined ? {} : { retryAfterMs }) });
    }
  }
}

/** Makes the Slack notifier. */
export function createSlackNotifier(options: SlackNotifierOptions): SlackWebhookNotifier {
  return new SlackWebhookNotifier(options);
}
