import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectOrchError, tempDir, testModuleContext } from '@railhand/core-testkit';
import { z } from 'zod';
import { requestJson } from '../src/remote.ts';

const CUT_SECRET = 'tok-3f9a1c7e5b2d8a4f';

test('TC-868 a secret that the cut of the logged reason would divide is masked before the cut', async (t) => {
  const ctx = await testModuleContext({ moduleId: 'oidc', dataDir: await tempDir(t) });
  ctx.mask = (text) => text.replaceAll(CUT_SECRET, '***');
  ctx.http.json = () => Promise.reject(new Error(`${'x'.repeat(190)} ${CUT_SECRET}`));
  await expectOrchError(() => requestJson(ctx, 'token request', 'https://idp.yourcompany.example/token', z.object({})));
  const reason = String(ctx.logs.find((entry) => entry.level === 'warn')?.fields?.reason);
  assert.match(reason, /xxx \*\*\*/);
  assert.ok(!reason.includes('tok-3'), reason);
});
