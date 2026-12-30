import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthRequest, AuthStep } from '@railhand/core-api';
import { clientAddress } from '../src/client-address.ts';
import { WebBlockSchema } from '../src/config.ts';
import { FormAuth } from './fake-auth.ts';
import { send, startHarness } from './helpers.ts';

const PROXY = '10.0.0.1';

test('TC-1718 clientAddress trusts X-Forwarded-For only from a listed proxy and reads it from the right', () => {
  assert.equal(clientAddress(undefined, '203.0.113.5', [PROXY]), undefined);
  assert.equal(clientAddress(PROXY, '203.0.113.5', []), PROXY, 'no list: the header is ignored');
  assert.equal(clientAddress('192.0.2.9', '203.0.113.5', [PROXY]), '192.0.2.9', 'a socket that is not a proxy: the header is ignored');
  assert.equal(clientAddress(PROXY, undefined, [PROXY]), PROXY, 'no header: the socket address');
  assert.equal(clientAddress(PROXY, '203.0.113.5', [PROXY]), '203.0.113.5');
  assert.equal(clientAddress(PROXY, '198.51.100.1, 203.0.113.5', [PROXY]), '203.0.113.5', 'an entry that the client wrote on the left is not used');
  assert.equal(clientAddress(PROXY, '203.0.113.5, 10.0.0.2', [PROXY, '10.0.0.2']), '203.0.113.5', 'a chain of proxies');
  assert.equal(clientAddress(PROXY, '10.0.0.2', [PROXY, '10.0.0.2']), PROXY, 'only proxies in the header: the socket address');
  assert.equal(clientAddress(PROXY, 'not-an-address', [PROXY]), PROXY, 'a bad entry: the socket address');
  assert.equal(clientAddress(PROXY, '203.0.113.5, bad', [PROXY]), PROXY, 'a bad last entry: the socket address');
  assert.equal(clientAddress('::ffff:10.0.0.1', '203.0.113.5', [PROXY]), '203.0.113.5', 'a mapped IPv4 socket address matches the IPv4 entry');
  assert.equal(clientAddress(PROXY, ' 2001:DB8::1 ', [PROXY]), '2001:db8::1', 'spaces and letter case');
});

test('TC-1719 web.trustedProxies is a list of IP addresses and is empty by default', () => {
  assert.equal(WebBlockSchema.parse({}).trustedProxies, undefined);
  assert.deepEqual(WebBlockSchema.parse({ trustedProxies: [PROXY, '2001:db8::1'] }).trustedProxies, [PROXY, '2001:db8::1']);
  assert.throws(() => WebBlockSchema.parse({ trustedProxies: ['proxy.yourcompany.example'] }));
  assert.throws(() => WebBlockSchema.parse({ trustedProxies: ['10.0.0.0/8'] }));
  assert.throws(() => WebBlockSchema.parse({ trustedProxies: [''] }));
});

class RecordingAuth extends FormAuth {
  readonly seen: (string | undefined)[] = [];

  override begin(req?: AuthRequest): Promise<AuthStep> {
    this.seen.push(req?.remoteAddress);
    return super.begin();
  }
}

test('TC-1720 the login method and the audit line get the client address from a listed proxy only', async (t) => {
  const trusted = await startHarness(t, { web: { trustedProxies: ['127.0.0.1'] } });
  await trusted.login();
  await trusted.api('POST', '/api/issues', { input: 'PROJ-1234' }, { 'X-Forwarded-For': '198.51.100.1, 203.0.113.5' });
  const trustedAudit = trusted.ctx.logs.find((entry) => entry.message === 'audit' && entry.fields?.action === 'add-issue');
  assert.equal(trustedAudit?.fields?.remote, '203.0.113.5');

  const plain = await startHarness(t);
  await plain.login();
  await plain.api('POST', '/api/issues', { input: 'PROJ-1234' }, { 'X-Forwarded-For': '203.0.113.5' });
  const plainAudit = plain.ctx.logs.find((entry) => entry.message === 'audit' && entry.fields?.action === 'add-issue');
  assert.match(String(plainAudit?.fields?.remote), /127\.0\.0\.1$/, 'without the list the header is ignored');

  const auth = new RecordingAuth();
  const service = await startHarness(t, { mode: 'service', auth, web: { trustedProxies: ['127.0.0.1'] } });
  await send(service.port, { path: '/login', headers: { Host: service.host, 'X-Forwarded-For': '203.0.113.5' } });
  assert.deepEqual(auth.seen, ['203.0.113.5']);
});

test('TC-1718 a proxy written in another IPv6 form is the same proxy', () => {
  for (const proxy of ['2001:db8::1', '2001:0db8::1', '2001:db8:0:0:0:0:0:1', '2001:DB8::0001']) {
    assert.equal(clientAddress('2001:db8::1', '203.0.113.9', [proxy]), '203.0.113.9', proxy);
    assert.equal(clientAddress(PROXY, '203.0.113.9, 2001:db8::1', [PROXY, proxy]), '203.0.113.9', `in a chain: ${proxy}`);
  }
  assert.equal(clientAddress('2001:db8::2', '203.0.113.9', ['2001:db8::1']), '2001:db8::2', 'another address is not the proxy');
  assert.equal(clientAddress('fe80::1%en0', '203.0.113.9', ['2001:db8::1']), 'fe80::1%en0', 'a socket address with a zone');
});
