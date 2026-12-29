import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALICE, sampleDirectory } from './fake-ldap.ts';
import { form, setup } from './helpers.ts';

// The login diagram of `how-it-works.md` must show the message that the code gives.

const page = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'how-it-works.md');

/** The label of the node at the end of the edge with the text `edge`. */
async function targetOf(edge: string): Promise<string> {
  const text = await readFile(page, 'utf8');
  const id = new RegExp(`-->\\|${edge}\\| (\\w+)`).exec(text)?.[1];
  assert.ok(id !== undefined, `the diagram has the edge "${edge}"`);
  const label = new RegExp(`\\b${id}\\["([^"]*)"\\]`).exec(text)?.[1];
  assert.ok(label !== undefined, `the node ${id} has a label`);
  return label.replaceAll('<br/>', ' ');
}

test('TC-1910 a user who is not found gets the message of a wrong password, in the code and in the login diagram', async () => {
  const directory = sampleDirectory();
  const { provider } = await setup({}, directory);
  await assert.rejects(provider.complete(form('nobody', ALICE.password), {}), { message: 'Wrong user name or password' });
  assert.equal(await targetOf('0 or >1 entries'), 'Wrong user name or password');
  assert.equal(await targetOf('bind refused'), 'Setup error');
});
