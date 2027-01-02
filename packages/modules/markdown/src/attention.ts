import type { Notification, Notifier } from '@railhand/core-api';
import type { Env } from './env.ts';
import { nowIso } from './env.ts';

const KINDS = new Set(['questions', 'spec-review', 'blocked', 'pr-ready', 'story-ready', 'best-practices-missing', 'reminder']);

/** The notifier `markdown-attention`: adds each notification to `ATTENTION.md` until its item is done (AC-1108.2). */
export class AttentionNotifier implements Notifier {
  readonly id = 'markdown-attention';
  private readonly env: Env;

  constructor(env: Env) {
    this.env = env;
  }

  async notify(n: Notification): Promise<void> {
    if (!KINDS.has(n.kind)) return;
    await this.env.attention.load();
    this.env.attention.addItem({
      kind: n.kind,
      title: n.title,
      action: n.action,
      where: n.where,
      created: nowIso(this.env),
      ...(n.storyKey === undefined ? {} : { storyKey: n.storyKey }),
      ...(n.part === undefined ? {} : { part: n.part }),
      ...(n.report === undefined ? {} : { report: n.report }),
    });
    await this.env.overview.refresh();
  }
}
