import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { fixedClock, tempDir, testModuleContext, type FixedClock } from '@railhand/core-testkit';
import { createRuntime, type Runtime } from '../src/runtime.ts';
import { ensureLayout } from '../src/first-start.ts';
import type { ParseFn } from '../src/doc-cache.ts';
import type { MarkdownConfig } from '../src/config.ts';

export const START = '2026-10-28T10:00:00Z';

export interface Fixture {
  dir: string;
  clock: FixedClock;
  runtime: Runtime;
  parseCalls: string[];
}

/** Makes a runtime on a temp folder with the first files. `parseCalls` has the text start of each parsed file. */
export async function makeFixture(t: TestContext | undefined, block: Partial<MarkdownConfig['markdown']> = {}, wrap?: (parse: ParseFn) => ParseFn): Promise<Fixture> {
  const made = await tempDir(t);
  const dataDir = await tempDir(t);
  const clock = fixedClock(START);
  const ctx = await testModuleContext({ moduleId: 'markdown', clock, dataDir });
  const parseCalls: string[] = [];
  const counting = (parse: ParseFn): ParseFn => (raw) => {
    parseCalls.push(raw.slice(0, 40));
    return (wrap ?? ((p) => p))(parse)(raw);
  };
  const runtime = createRuntime({ markdown: { dir: made, keyPrefix: 'TASK', pollSeconds: 60, archiveAfterDays: 30, owner: 'jdoe', ...block } }, ctx, counting);
  await ensureLayout(ctx, runtime.env.layout);
  return { dir: runtime.env.layout.root, clock, runtime, parseCalls };
}

export async function put(dir: string, rel: string, text: string): Promise<string> {
  const path = join(dir, rel);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  return path;
}

export async function read(dir: string, rel: string): Promise<string> {
  return readFile(join(dir, rel), 'utf8');
}

/** Moves the modification time of a file, so a change is seen even on a coarse file system clock. */
export async function touch(path: string, secondsFromNow: number): Promise<void> {
  const time = new Date(Date.now() + secondsFromNow * 1000);
  await utimes(path, time, time);
}

export function storyText(overrides: Record<string, string> = {}, body = '## Goal\nDo it.\n', eol = '\n'): string {
  const fields = { status: 'ready', type: 'feature', title: 'Add discount endpoint', ...overrides };
  const lines = Object.entries(fields).map(([name, value]) => `${name}: ${value}`);
  return `---\n${lines.join('\n')}\n---\n${body}`.replace(/\n/g, eol);
}

/** Puts a story file in the inbox and starts it. Returns the key. */
export async function openStory(fixture: Fixture, name = 'story.md'): Promise<string> {
  await put(fixture.dir, `inbox/${name}`, storyText());
  const [start] = await fixture.runtime.tracker.findStarts();
  return fixture.runtime.tracker.acceptStart(at(start === undefined ? [] : [start]));
}

/** The item at an index. It fails the test when there is none, so a test needs no optional chain. */
export function at<T>(list: readonly T[], index = 0): T {
  const item = list[index];
  if (item === undefined) throw new Error(`The list has no item at index ${String(index)} (length ${String(list.length)})`);
  return item;
}
