import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { describeModuleProviderContract, tempDir, testModuleContext } from '@railhand/core-testkit';
import { LdapBlockSchema } from '../src/config.ts';
import defaultProvider, { makeProvider } from '../src/index.ts';
import { ALICE, SERVICE_DN, SERVICE_PASSWORD, sampleDirectory } from './fake-ldap.ts';
import { BLOCK, form } from './helpers.ts';

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

describeModuleProviderContract('TC-1909 ldap ModuleProvider', () => defaultProvider, { packageDir: PACKAGE_DIR, validConfig: { ldap: BLOCK } });

const secrets = { RAILHAND_LDAP_PASSWORD: SERVICE_PASSWORD };

describe('create', () => {
  test('without the ldap block there is no adapter', async () => {
    const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap', secrets });
    const instance = await defaultProvider.create({}, ctx);
    assert.deepEqual(instance.adapters, []);
    assert.equal((await defaultProvider.check(instance)).ok, true);
  });

  test('TC-1909 with the block it gives the AuthProvider ldap, and a login works end to end', async () => {
    const directory = sampleDirectory();
    const provider = makeProvider(() => directory.connect);
    const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap', secrets });
    const instance = await provider.create(provider.configSchema.parse({ ldap: BLOCK }), ctx);
    assert.deepEqual(instance.adapters.map((entry) => `${entry.port}:${entry.id}`), ['AuthProvider:ldap']);
    const [adapter] = instance.adapters;
    assert.ok(adapter?.port === 'AuthProvider');
    assert.equal((await adapter.adapter.complete(form('alice', ALICE.password), {})).id, 'alice');
  });

  test('TC-1906 create fails for ldap:// even when the config schema was skipped', async () => {
    const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap', secrets });
    const config = { ldap: { ...LdapBlockSchema.parse(BLOCK), url: 'ldap://x' } };
    await assert.rejects(defaultProvider.create(config, ctx), /ldaps/);
  });

  test('TC-1926 create refuses a filter that cannot be read and names its key, and accepts the forms of the docs', async () => {
    const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap', secrets });
    const create = (patch: Record<string, string>) => defaultProvider.create(defaultProvider.configSchema.parse({ ldap: { ...BLOCK, ...patch } }), ctx);
    // A YAML value that is folded over two lines has a space between the two filters.
    await assert.rejects(create({ userFilter: '(&(objectClass=person) (uid={username}))' }), /ldap\.userFilter is not a valid LDAP filter/);
    await assert.rejects(create({ groupFilter: '(&(objectClass=group) (member={dn}))' }), /ldap\.groupFilter is not a valid LDAP filter/);
    await assert.rejects(create({ groupFilter: '(member={dn})(cn=x)' }), /ldap\.groupFilter is not a valid LDAP filter/);
    await create({ userFilter: '(|(uid={username})(mail={username}))' });
    await create({ groupFilter: '(memberOf:1.2.840.113556.1.4.1941:=CN=railhand-users,OU=Groups,DC=corp,DC=example,DC=com)' });
    await create({ groupFilter: '(&(objectClass=posixGroup)(memberUid={username}))' });
  });

  test('TC-1926 create fails when the service password variable is not set', async () => {
    const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap' });
    await assert.rejects(defaultProvider.create(defaultProvider.configSchema.parse({ ldap: BLOCK }), ctx), /RAILHAND_LDAP_PASSWORD/);
  });

  test('TC-1926 create fails when the CA file cannot be read and accepts one that exists', async () => {
    const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap', secrets });
    const missing = defaultProvider.configSchema.parse({ ldap: { ...BLOCK, caFile: join(ctx.dataDir, 'missing.pem') } });
    await assert.rejects(defaultProvider.create(missing, ctx), /CA file/);
    const dir = await tempDir();
    await writeFile(join(dir, 'ca.pem'), '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n');
    const found = defaultProvider.configSchema.parse({ ldap: { ...BLOCK, caFile: join(dir, 'ca.pem') } });
    assert.equal((await defaultProvider.create(found, ctx)).adapters.length, 1);
    let trusted: string[] | undefined;
    const provider = makeProvider((connection) => {
      trusted = connection.ca;
      return sampleDirectory().connect;
    });
    await provider.create(found, ctx);
    assert.equal(trusted?.length, rootCertificates.length + 1, 'the CA of the file is added to the built-in roots');
    assert.match(trusted.at(-1) ?? '', /AAAA/);
  });
});

describe('check', () => {
  test('binds the service account and reports ok', async () => {
    const directory = sampleDirectory();
    const ldap = makeProvider(() => directory.connect);
    const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap', secrets });
    const instance = await ldap.create(ldap.configSchema.parse({ ldap: BLOCK }), ctx);
    const result = await ldap.check(instance);
    assert.equal(result.ok, true);
    assert.match(result.message, /ldap\.yourcompany\.example/);
    assert.deepEqual(directory.binds, [SERVICE_DN]);
    assert.equal(directory.closed, directory.connections);
  });

  test('reports a refused service account and an unreachable directory', async () => {
    const directory = sampleDirectory();
    const ldap = makeProvider(() => directory.connect);
    const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap', secrets });
    const instance = await ldap.create(ldap.configSchema.parse({ ldap: BLOCK }), ctx);
    directory.serviceAccepted = false;
    const refused = await ldap.check(instance);
    assert.equal(refused.ok, false);
    assert.match(refused.message, /service account/);
    directory.failConnect = new Error('connect ECONNREFUSED');
    const down = await ldap.check(instance);
    assert.equal(down.ok, false);
    assert.equal(JSON.stringify(down).includes(SERVICE_PASSWORD), false);
  });

  test('TC-1909 an unreachable host with many addresses gives the messages of the inner errors, not an empty text', async () => {
    const directory = sampleDirectory();
    const ldap = makeProvider(() => directory.connect);
    const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap', secrets });
    const instance = await ldap.create(ldap.configSchema.parse({ ldap: BLOCK }), ctx);
    const first = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:636'), { code: 'ECONNREFUSED' });
    const second = Object.assign(new Error(''), { code: 'ENETUNREACH' });
    directory.failConnect = new AggregateError([first, second], '');
    const down = await ldap.check(instance);
    assert.equal(down.ok, false);
    assert.match(down.message, /is not reachable: connect ECONNREFUSED 10\.0\.0\.5:636, ENETUNREACH$/);
  });
});
