import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { DocsStore, SpecFiles, SpecLinks, SpecReview } from '@railhand/core-api';
import { nowIso, permanent, type Env } from './env.ts';
import { listNames, statOrUndefined, writeText, writeTextIfMissing } from './files.ts';
import { checkedStoryKey } from './keys.ts';
import { parseComments, renderReviewFile } from './spec-review.ts';
import { checkReviewFile } from './story-file.ts';

const REVIEW = 'spec-review.md';

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The file name of a part. The slug comes from an agent result, so it must be a plain name (no separator, no dot). */
function partFile(env: Env, number: number, slug: string): string {
  if (!SLUG.test(slug)) throw permanent(env, `The part slug "${slug}" is not allowed. Use lower case letters, digits and hyphens only`, { slug });
  return `${String(number).padStart(2, '0')}-${slug}.md`;
}

/** `DocsStore` in `spec/` and `spec-review.md` (FR-1104). */
export class MarkdownDocsStore implements DocsStore {
  private readonly env: Env;

  constructor(env: Env) {
    this.env = env;
  }

  private async storyDir(key: string): Promise<string> {
    const story = checkedStoryKey(this.env, key);
    const dir = (await this.env.layout.locate(story)) ?? this.env.layout.storyDir(story);
    await mkdir(dir, { recursive: true });
    return dir;
  }

  async publishSpec(key: string, spec: SpecFiles): Promise<SpecLinks> {
    const files = spec.parts.map((part) => ({ part, name: partFile(this.env, part.number, part.slug) }));
    const dir = await this.storyDir(key);
    const specDir = join(dir, 'spec');
    const names = new Set(['index.md', ...files.map((file) => file.name)]);
    await writeText(this.env.ctx, join(specDir, 'index.md'), spec.index);
    for (const { part, name } of files) await writeText(this.env.ctx, join(specDir, name), part.content);
    for (const name of await listNames(specDir)) {
      if (/^\d{2,}-.*\.md$/.test(name) && !names.has(name)) await rm(join(specDir, name), { force: true });
    }
    const links: SpecLinks = { root: join(specDir, 'index.md'), parts: files.map(({ part, name }) => ({ number: part.number, link: join(specDir, name) })) };
    if (spec.clarifications !== undefined) {
      links.clarifications = join(dir, 'files', 'decisions.md');
      await writeText(this.env.ctx, links.clarifications, spec.clarifications);
    }
    await writeTextIfMissing(this.env.ctx, join(dir, REVIEW), renderReviewFile(checkedStoryKey(this.env, key), nowIso(this.env)));
    await this.env.overview.refresh();
    return links;
  }

  async readReview(key: string): Promise<SpecReview> {
    const dir = await this.storyDir(key);
    const path = join(dir, REVIEW);
    const loaded = await this.env.cache.load(path);
    const location = this.env.layout.rel(path);
    if (loaded.kind === 'missing') return { decision: 'pending', comments: [] };
    const checked = loaded.kind === 'invalid' ? { reason: loaded.reason } : checkReviewFile(loaded.doc);
    if ('reason' in checked) {
      if (this.env.attention.report(location, checked.reason)) {
        this.env.ctx.logger.warn('Cannot read spec-review.md', { file: location, reason: checked.reason });
        await this.env.overview.refresh();
      }
      return { decision: 'pending', comments: [] };
    }
    this.env.attention.resolve(location);
    return { decision: checked.decision, comments: parseComments(loaded.kind === 'ok' ? loaded.doc.body : '') };
  }

  async startNewReview(key: string): Promise<void> {
    const dir = await this.storyDir(key);
    const current = join(dir, REVIEW);
    if ((await statOrUndefined(current)) !== undefined) {
      let highest = 0;
      for (const name of await listNames(dir)) {
        const found = /^spec-review-(\d+)\.md$/.exec(name);
        if (found?.[1] !== undefined) highest = Math.max(highest, Number(found[1]));
      }
      await rename(current, join(dir, `spec-review-${String(highest + 1).padStart(2, '0')}.md`));
      this.env.cache.forget(current);
    }
    await writeText(this.env.ctx, current, renderReviewFile(checkedStoryKey(this.env, key), nowIso(this.env)));
    await this.env.overview.refresh();
  }
}
