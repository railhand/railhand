import { join } from 'node:path';
import type { PartRecord, StoryRecord } from '@railhand/core-api';
import type { AttentionItem } from './attention-store.ts';
import { renderAttention, renderBoard, type BoardRow, type ShownItem } from './overview-render.ts';
import type { Env, OverviewWriter } from './env.ts';
import { listNames, writeText } from './files.ts';
import { parseKey } from './layout.ts';
import { isEmptyStory } from './person-files.ts';
import { checkStoryFile } from './story-file.ts';
import type { MarkdownStateStore } from './state-store.ts';
import { latestRound } from './state-store.ts';
import { nextAction, waitsForPerson } from './status.ts';

const ITEM_TTL_DAYS = 14;
const DAY_MS = 86_400_000;

interface Summary {
  key: string;
  dir: string;
  title: string;
  record?: StoryRecord;
  round?: number;
}

/** True for a part whose pull request waits for a review. A rebase of such a part ends without a new notification. */
function waitsForReview(part: PartRecord): boolean {
  const state = part.state === 'REBASING' ? part.stateBefore : part.state;
  return part.removed !== true && (state === 'PR_REVIEW' || state === 'HUMAN_REVIEW');
}

/**
 * True while the story or one of its parts is in the state that an item of this kind is about. An item of a part looks
 * at that part only, so it goes when its part moves on, also while another part is still in the state.
 */
function isInStateOf(item: AttentionItem, record: StoryRecord): boolean {
  const parts = record.parts.filter((part) => item.part === undefined || part.number === item.part);
  const story = item.part === undefined ? record.state : undefined;
  switch (item.kind) {
    case 'questions':
      return record.state === 'NEEDS_REFINEMENT';
    case 'spec-review':
      return record.state === 'SPEC_REVIEW';
    case 'blocked':
      return story === 'BLOCKED' || parts.some((part) => part.removed !== true && part.state === 'BLOCKED');
    case 'pr-ready':
    case 'story-ready':
      return story === 'HUMAN_REVIEW' || story === 'REVIEWED' || parts.some(waitsForReview);
    default:
      return waitsForPerson(record.state);
  }
}

/**
 * True when the item of a notification is done (AC-1108.2).
 * An item is done when the story is finished. It is not done while the story or a part is in the state of the item. Else it is done
 * when a refresh saw that state before (`confirmed`), or when the state of the story changed after the item was made. A notification
 * comes before the state change, so the current state alone does not tell.
 * An item that is older than 14 days is dropped in any case.
 */
export function isItemDone(item: AttentionItem, summary: Summary | undefined, now: Date): boolean {
  if (now.getTime() - Date.parse(item.created) > ITEM_TTL_DAYS * DAY_MS) return true;
  if (item.storyKey === undefined) return false;
  if (summary === undefined) return true;
  const record = summary.record;
  if (record === undefined) return false;
  if (record.state === 'DONE' || record.state === 'CANCELLED') return true;
  if (isInStateOf(item, record)) return false;
  return item.confirmed === true || Date.parse(record.history.at(-1)?.time ?? item.created) > Date.parse(item.created);
}

function derivedItem(summary: Summary, record: StoryRecord, created: string): AttentionItem {
  const next = nextAction(record, summary.round);
  const base = { storyKey: record.key, created };
  const dir = `stories/${record.key}`;
  if (record.state === 'NEEDS_REFINEMENT') {
    const file = summary.round === undefined ? `${dir}/questions` : `${dir}/questions/round-${String(summary.round).padStart(2, '0')}.md`;
    return { ...base, kind: 'questions', title: 'Questions wait for your answer', action: 'Write your answer after each "Answer:", then set status: answered.', where: file };
  }
  if (record.state === 'SPEC_REVIEW') {
    return { ...base, kind: 'spec-review', title: 'The spec waits for your review', action: 'Read spec/index.md, write comments and set the decision.', where: `${dir}/spec-review.md` };
  }
  if (record.state === 'BLOCKED') return { ...base, kind: 'blocked', title: 'The story is blocked', action: next.text, where: `${dir}/status.md` };
  const prs = record.parts.flatMap((part) => (part.pr === undefined ? [] : [part.pr.url]));
  const where = prs[0] ?? record.pullRequestUrl ?? `${dir}/status.md`;
  return { ...base, kind: record.state === 'REVIEWED' ? 'story-ready' : 'pr-ready', title: 'Ready for your review', action: next.text, where };
}

/** Writes `BOARD.md` and `ATTENTION.md` (FR-1108). */
export class Overview implements OverviewWriter {
  private readonly env: Env;
  private readonly state: MarkdownStateStore;

  constructor(env: Env, state: MarkdownStateStore) {
    this.env = env;
    this.state = state;
  }

  private async titleOf(dir: string, key: string): Promise<string> {
    const loaded = await this.env.cache.load(join(dir, 'story.md'));
    if (loaded.kind !== 'ok') return key;
    const checked = checkStoryFile(loaded.doc);
    return checked.ok ? checked.story.title : key;
  }

  private async summaries(): Promise<Summary[]> {
    const result: Summary[] = [];
    for (const key of await listNames(this.env.layout.stories)) {
      const parsed = parseKey(key);
      if (parsed === undefined || parsed.part !== undefined) continue;
      const dir = this.env.layout.storyDir(key);
      if (await isEmptyStory(dir)) continue;
      const record = await this.state.load(key).catch(() => undefined);
      const summary: Summary = { key, dir, title: await this.titleOf(dir, key) };
      if (record !== undefined) summary.record = record;
      const round = await latestRound(dir);
      if (round !== undefined) summary.round = round;
      result.push(summary);
    }
    return result;
  }

  /** The items to show: the open notifications of a story, else the item that its state gives. */
  private shown(summaries: Summary[], now: string): ShownItem[] {
    const shown: ShownItem[] = [];
    for (const summary of summaries) {
      const open = this.env.attention.items.filter((item) => item.storyKey === summary.key);
      const items = open.length > 0 ? open : summary.record !== undefined && waitsForPerson(summary.record.state) ? [derivedItem(summary, summary.record, now)] : [];
      for (const item of items) {
        const part = item.part === undefined ? '' : ` (part ${String(item.part)})`;
        shown.push({ item, heading: `${summary.key}: ${summary.title}${part}` });
      }
    }
    for (const item of this.env.attention.items.filter((entry) => entry.storyKey === undefined)) shown.push({ item, heading: item.title });
    return shown;
  }

  async refresh(): Promise<void> {
    await this.env.locks.run('overview', async () => {
      const attention = this.env.attention;
      await attention.load();
      const summaries = await this.summaries();
      const now = this.env.ctx.clock.now();
      const byKey = new Map(summaries.map((summary) => [summary.key, summary]));
      const summaryOfItem = (item: AttentionItem): Summary | undefined => (item.storyKey === undefined ? undefined : byKey.get(item.storyKey));
      attention.dropItems((item) => isItemDone(item, summaryOfItem(item), now));
      attention.confirmItems((item) => {
        const record = summaryOfItem(item)?.record;
        return record !== undefined && isInStateOf(item, record);
      });
      const rows: BoardRow[] = summaries.map((summary) => ({
        key: summary.key,
        title: summary.title,
        state: summary.record?.state ?? 'NEW',
        next: summary.record === undefined ? 'railhand: has not started yet' : nextAction(summary.record, summary.round).text,
        prs: summary.record === undefined ? [] : [...new Set([...(summary.record.pullRequestUrl === undefined ? [] : [summary.record.pullRequestUrl]), ...summary.record.parts.flatMap((part) => (part.pr === undefined ? [] : [part.pr.url]))])],
      }));
      await writeText(this.env.ctx, this.env.layout.board, renderBoard(rows));
      await writeText(this.env.ctx, this.env.layout.attention, renderAttention(this.shown(summaries, now.toISOString()), attention.problems, this.env.layout.root));
      await attention.save();
    });
  }
}
