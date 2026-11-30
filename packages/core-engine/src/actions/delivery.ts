import { join } from 'node:path';
import { PlanTaskSchema } from '@railhand/core-api';
import type { PlanTask } from '@railhand/core-api';
import { z } from 'zod';
import { atomicWrite, readOptional } from '../platform/files.ts';
import type { PrText } from '../workflow/actions.ts';
import type { Delivery } from '../workflow/part-types.ts';
import { jsonObject, readJsonFile, readTextOr } from './json-file.ts';

const FILE = 'delivery.json';
const TEXT_FILE = 'pr-text.json';
const REPORT_FILE = 'gate-results.md';

/** Reads `delivery.json` of the sub-task folder. A missing file is an empty delivery. */
export async function readDelivery(subTaskDir: string): Promise<Delivery> {
  return (await readJsonFile(join(subTaskDir, FILE), jsonObject<Delivery>())) ?? {};
}

/** Changes `delivery.json`. A key with the value `undefined` is removed. */
export async function saveDelivery(subTaskDir: string, change: (old: Delivery) => Delivery): Promise<Delivery> {
  const next = change(await readDelivery(subTaskDir));
  await atomicWrite(join(subTaskDir, FILE), JSON.stringify(next, null, 2));
  return next;
}

/** The title and the text that `write-pr-description` made, saved for the next update of the pull request. */
export async function readPrText(subTaskDir: string): Promise<PrText | undefined> {
  return readJsonFile(join(subTaskDir, TEXT_FILE), jsonObject<PrText>());
}

/** Saves the text of the pull request. */
export async function savePrText(subTaskDir: string, text: PrText): Promise<void> {
  await atomicWrite(join(subTaskDir, TEXT_FILE), JSON.stringify(text, null, 2));
}

/** The path of the gate report of a part. It is the input of `write-pr-description`. */
export function gateReportFile(subTaskDir: string): string {
  return join(subTaskDir, REPORT_FILE);
}

/** Reads the saved gate report. */
export async function readGateReport(subTaskDir: string): Promise<string> {
  return readTextOr(gateReportFile(subTaskDir), '');
}

/** Reads `plan.md` and `tasks.json` of the sub-task folder as text. `undefined` when one of them is missing. */
export async function readPlanFiles(subTaskDir: string): Promise<{ plan: string; tasks: string } | undefined> {
  const plan = await readOptional(join(subTaskDir, 'plan.md'));
  const tasks = await readOptional(join(subTaskDir, 'tasks.json'));
  return plan === undefined || tasks === undefined ? undefined : { plan, tasks };
}

/** Reads `tasks.json` of the sub-task folder. A missing file gives no tasks. A broken file is a `permanent` error. */
export async function readPlanTasks(subTaskDir: string): Promise<PlanTask[]> {
  return (await readJsonFile(join(subTaskDir, 'tasks.json'), z.array(PlanTaskSchema))) ?? [];
}
