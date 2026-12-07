import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { runCapture } from '../lib/run.ts';

test('runCapture collects the output and the exit code', async () => {
  const result = await runCapture(process.execPath, ['-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exitCode = 3'], process.cwd());
  assert.deepEqual({ code: result.code, stdout: result.stdout.toString('utf8'), stderr: result.stderr }, { code: 3, stdout: 'out', stderr: 'err' });
});

test('runCapture passes the given environment to the program', async () => {
  const result = await runCapture(process.execPath, ['-e', 'process.stdout.write(process.env.RUN_TEST_VALUE ?? "none")'], process.cwd(), { env: { RUN_TEST_VALUE: 'yes' } });
  assert.equal(result.stdout.toString('utf8'), 'yes');
});

test('runCapture stops a program that runs longer than the timeout', async () => {
  const result = await runCapture(process.execPath, ['-e', 'setTimeout(() => undefined, 30000)'], process.cwd(), { timeoutMs: 100 });
  assert.notEqual(result.code, 0);
});

test('runCapture gives the code 127 for a program that cannot start', async () => {
  const result = await runCapture('no-such-program-for-the-test', [], process.cwd());
  assert.equal(result.code, 127);
});

test('runCapture leaves no timer that keeps the process alive after a program that cannot start', async () => {
  const module = pathToFileURL(fileURLToPath(new URL('../lib/run.ts', import.meta.url))).href;
  const script = `import(${JSON.stringify(module)}).then((m) => m.runCapture('no-such-program-for-the-test', [], process.cwd()))`;
  const result = await runCapture(process.execPath, ['-e', script], process.cwd(), { timeoutMs: 20000 });
  assert.equal(result.code, 0);
});
