import { posix } from 'node:path';
import { scanMarkdown } from './markdown-scan.ts';

/** The code of a page: the text of each inline code span and each line of a fenced block. */
export interface PageCode {
  readonly spans: ReadonlySet<string>;
  readonly lines: readonly string[];
}

/** Reads the inline code spans and the lines of the fenced blocks of a Markdown text. */
export function pageCode(text: string): PageCode {
  const spans = new Set<string>();
  const lines: string[] = [];
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
    } else if (fenced) {
      lines.push(line.trim().replace(/^[$>]\s+/, ''));
    } else {
      for (const match of line.matchAll(/`([^`]+)`/g)) spans.add((match[1] ?? '').trim());
    }
  }
  return { spans, lines };
}

/** One finding for each key path that is not alone in a code span of the page. */
export function checkKeysShown(path: string, label: string, text: string, keys: readonly string[]): string[] {
  const { spans } = pageCode(text);
  return keys.filter((key) => !spans.has(key)).map((key) => `${path} (${label}): the config key \`${key}\` is not in code format on this page`);
}

function startsWithCommand(code: string, command: string): boolean {
  const rest = code.replace(/^railhand\s+/, '');
  return rest === command || rest.startsWith(`${command} `);
}

/** One finding for each command that no code span or code line of the page starts with (with or without `railhand`). */
export function checkCommandsShown(path: string, label: string, text: string, commands: readonly string[]): string[] {
  const { spans, lines } = pageCode(text);
  const all = [...spans, ...lines];
  return commands
    .filter((command) => !all.some((code) => startsWithCommand(code, command)))
    .map((command) => `${path} (${label}): the command \`${command}\` is not in code format on this page`);
}

/** One finding for each module folder that the page does not link to its `docs/overview.md`. */
export function checkModuleLinks(path: string, label: string, text: string, modules: readonly string[]): string[] {
  const dir = posix.dirname(path);
  const linked = new Set(scanMarkdown(text).links.map((link) => posix.join(dir, link.target)));
  return modules
    .map((id) => posix.join('packages', 'modules', id, 'docs', 'overview.md'))
    .filter((target) => !linked.has(target))
    .map((target) => {
      const id = target.split('/')[2] ?? target;
      return `${path} (${label}): the module \`${id}\` has no link to ${posix.relative(dir, target)}`;
    });
}
