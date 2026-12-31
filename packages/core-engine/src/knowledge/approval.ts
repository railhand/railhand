import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { QuestionRound } from '@railhand/core-api';
import { z } from 'zod';
import { atomicWrite } from '../platform/files.ts';
import { COMMAND_NAMES, parseCommand } from './profile.ts';
import type { Profile } from './profile.ts';
import type { KnowledgeContext } from './types.ts';

/** The start of the question ID of the approval round. */
export const APPROVAL_QUESTION_ID = 'profile-approval';

/**
 * The question ID of one approval round: `profile-approval-<first 16 characters of the hash>`. The tracker keeps the ID with the answer,
 * so an "approve" is bound to the commands that the owner saw. The round number of the workflow cannot do this, it is not the
 * number of this service.
 */
export function approvalQuestionId(hash: string): string {
  return `${APPROVAL_QUESTION_ID}-${hash.slice(0, 16)}`;
}

const ApprovalsSchema = z.object({
  schemaVersion: z.literal(1),
  approved: z.object({ hash: z.string(), user: z.string(), time: z.string() }).optional(),
  round: z.number().int().min(0),
  pendingHash: z.string().optional(),
});

/** The content of `knowledge/approvals.json` (AC-512.3, D-20). */
export type Approvals = z.infer<typeof ApprovalsSchema>;

function fileOf(dir: string): string {
  return join(dir, 'approvals.json');
}

/** Reads `approvals.json`. A missing or broken file means "nothing approved". */
export async function readApprovals(dir: string): Promise<Approvals> {
  try {
    const parsed = ApprovalsSchema.safeParse(JSON.parse(await readFile(fileOf(dir), 'utf8')));
    if (parsed.success) return parsed.data;
  } catch {
    // A missing or broken file counts as no approval.
  }
  return { schemaVersion: 1, round: 0 };
}

export async function writeApprovals(dir: string, approvals: Approvals): Promise<void> {
  await atomicWrite(fileOf(dir), `${JSON.stringify(approvals, null, 2)}\n`);
}

function describeCommand(value: string | string[]): string {
  const parsed = parseCommand(value);
  return parsed.ok ? parsed.argv.join(' ') : typeof value === 'string' ? value : value.join(' ');
}

/** The lines that the question shows: each command, each tool check, each env name, the autonomy and the human review areas (AC-512.2). */
export function describeProfile(profile: Profile): string[] {
  const lines: string[] = [];
  for (const [name, value] of Object.entries(profile.commands)) {
    if (describeCommand(value) !== '') lines.push(`- ${name}: ${describeCommand(value)}`);
  }
  for (const tool of profile.tools) lines.push(`- tool ${tool.name}: ${describeCommand(tool.command)} (expects ${tool.expect ?? 'any output'})`);
  for (const [name, value] of Object.entries(profile.env)) lines.push(`- env ${name}: ${value === '' ? 'the current value' : value}`);
  const autonomy = (profile.autonomy ?? '').trim();
  if (autonomy !== '' && autonomy !== 'full') lines.push(`- autonomy: ${autonomy}`);
  const areas = (profile.humanReviewAreas ?? []).filter((area) => area.trim() !== '');
  if (areas.length > 0) lines.push(`- human review areas: ${areas.join(', ')}`);
  return lines.length === 0 ? ['- no commands'] : lines;
}

/**
 * Makes the question round of AC-512.2. The round number grows only when the commands changed since the last round,
 * so a repeated call for the same commands gives the same round and marker.
 */
export async function approvalRound(ctx: KnowledgeContext, dir: string, profile: Profile, hash: string): Promise<QuestionRound> {
  const approvals = await readApprovals(dir);
  const round = approvals.pendingHash === hash && approvals.round > 0 ? approvals.round : approvals.round + 1;
  if (approvals.pendingHash !== hash) await writeApprovals(dir, { ...approvals, round, pendingHash: hash });
  const lines = describeProfile(profile);
  return {
    round,
    marker: `railhand:knowledge-approval:${ctx.repo.name}:${hash.slice(0, 12)}`,
    mentions: [ctx.story.owner],
    questions: [
      {
        id: approvalQuestionId(hash),
        title: `Approve the commands that the profile of ${ctx.repo.name} runs`,
        context: `The orchestrator will run these commands in a clone of the repository. Nothing runs before you answer.\n${lines.join('\n')}\nAnswer "approve", or answer "change" and give new lines as "<name>: <command>", for example "fullCheck: mvn -B verify".`,
        options: ['approve', 'change'],
        recommended: 'approve',
      },
    ],
  };
}

/** What a person answered. */
export type ParsedAnswer = { kind: 'approve' } | { kind: 'change'; commands: Record<string, string> } | { kind: 'unknown' };

/**
 * An option letter at the start of an answer (the rule of AC-304.5). After the letter comes the end of the text, a line break
 * or one of `:.,)-`. A space alone is not enough: "A new JDK is needed" starts with a word, not with a choice.
 */
const LETTER = /^\s*([A-Ca-c])(?:[^\S\r\n]*[:.,)-]\s*|[^\S\r\n]*(?=[\r\n]|$))([\s\S]*)$/;

/** Markdown marks around the first letter, as a person types them in a tracker: `**A**`, `*A:*`, `` `A` ``, and a list mark `- A`. */
const MARKED_LETTER = /^\s*(?:[-*+][^\S\r\n]+)?(\*\*|__|\*|_|`)?([A-Ca-c](?![A-Za-z0-9])[:.,)]?)\1/;

/** The start of a note that takes the choice back, such as "no, wait". The commands run on the host, so such an answer is no approval. */
const REFUSAL = /^[\s*_>-]*(?:no|not|wait|stop|but|do not|don['’]t)\b/i;

/**
 * The word "approve", followed by the end, a line break or one of `.,!:`.
 * So a question such as "approve?" or a text such as "Approve nothing" is no approval: the commands run on the host.
 */
const APPROVE_WORD = /^\s*approve(?:[.,!:]|[^\S\r\n]*(?:[\r\n]|$))/i;

/** The question shows the options as letters (AC-304.5): A is "approve", B is "change", C is "other" and gives no answer (AC-512.5). */
function withoutLetter(text: string): string | undefined {
  const match = LETTER.exec(text.replace(MARKED_LETTER, '$2'));
  if (match?.[1] === undefined) return text;
  const letter = match[1].toLowerCase();
  if (letter === 'c' || (letter === 'a' && REFUSAL.test(match[2] ?? ''))) return undefined;
  return `${letter === 'a' ? 'approve' : 'change'}\n${match[2] ?? ''}`;
}

/** Reads the answer text of AC-512.4: "approve" or the letter A, or "change" (letter B) with lines `<name>: <command>`. */
export function parseAnswer(raw: string): ParsedAnswer {
  const text = withoutLetter(raw);
  if (text === undefined) return { kind: 'unknown' };
  const commands: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const match = /^\s*([A-Za-z][A-Za-z0-9]*)\s*:\s*(\S.*?)\s*$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) commands[match[1]] = match[2];
  }
  const names = Object.keys(commands);
  const approves = APPROVE_WORD.test(text);
  // A line such as "Note: ok" after "approve" is a comment, not a command (only a known command name changes an approval).
  if (names.length > 0 && (!approves || names.some((name) => (COMMAND_NAMES as readonly string[]).includes(name)))) return { kind: 'change', commands };
  if (approves) return { kind: 'approve' };
  return { kind: 'unknown' };
}

export { COMMAND_NAMES };
