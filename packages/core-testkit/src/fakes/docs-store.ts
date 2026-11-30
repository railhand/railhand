import type { DocsStore, SpecComment, SpecDecision, SpecFiles, SpecLinks, SpecReview } from '@railhand/core-api';
import { CallLog } from '../util/call-log.ts';

/** In-memory `DocsStore`. A test plays the reviewer with `setReview`. */
export class FakeDocsStore implements DocsStore {
  readonly calls = new CallLog();
  readonly #published = new Map<string, SpecFiles>();
  readonly #reviews = new Map<string, SpecReview>();

  /** The specs that were published, by story key. */
  published(key: string): SpecFiles | undefined {
    return this.#published.get(key);
  }

  /** Sets the review that `readReview` returns. */
  setReview(key: string, decision: SpecDecision, comments: SpecComment[] = []): void {
    this.#reviews.set(key, { decision, comments });
  }

  publishSpec(key: string, spec: SpecFiles): Promise<SpecLinks> {
    this.calls.record('publishSpec', key, spec);
    this.#published.set(key, structuredClone(spec));
    const base = `fake-docs://${key}`;
    const links: SpecLinks = {
      root: `${base}/index.md`,
      parts: spec.parts.map((part) => ({ number: part.number, link: `${base}/${String(part.number).padStart(2, '0')}-${part.slug}.md` })),
      ...(spec.clarifications === undefined ? {} : { clarifications: `${base}/decisions.md` }),
    };
    return Promise.resolve(links);
  }

  readReview(key: string): Promise<SpecReview> {
    this.calls.record('readReview', key);
    return Promise.resolve(structuredClone(this.#reviews.get(key) ?? { decision: 'pending', comments: [] }));
  }

  startNewReview(key: string): Promise<void> {
    this.calls.record('startNewReview', key);
    this.#reviews.set(key, { decision: 'pending', comments: [] });
    return Promise.resolve();
  }
}
