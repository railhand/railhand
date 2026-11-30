import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkDoctorOutput, checkImageConfig, cpuOf, dockerSmoke, gitleaksBuildArgs, main } from '../docker-smoke.ts';
import type { Runner, RunnerResult } from '../lib/pack.ts';
import { makeTree, pkg } from './helpers.ts';

const PINS = { version: '8.28.0', assets: { 'gitleaks_8.28.0_linux_x64.tar.gz': 'a'.repeat(64), 'gitleaks_8.28.0_linux_arm64.tar.gz': null } };

test('TC-1004 cpuOf maps the CPU names of Docker to the names of the gitleaks assets', () => {
  assert.equal(cpuOf('x86_64'), 'x64');
  assert.equal(cpuOf('aarch64'), 'arm64');
  assert.throws(() => cpuOf('riscv64'), /riscv64/);
});

test('TC-1004 gitleaksBuildArgs gives the version and the pinned SHA-256, and stops with a clear message when none is pinned', () => {
  assert.deepEqual(gitleaksBuildArgs(PINS, 'x64'), { version: '8.28.0', sha256: 'a'.repeat(64), pinned: true });
  assert.throws(() => gitleaksBuildArgs(PINS, 'arm64'), /No SHA-256 is pinned for gitleaks_8.28.0_linux_arm64.tar.gz/);
  assert.deepEqual(gitleaksBuildArgs(PINS, 'arm64', 'b'.repeat(64)), { version: '8.28.0', sha256: 'b'.repeat(64), pinned: false });
});

test('TC-1004 checkImageConfig needs user 10001, the entrypoint, the command, the volume, the service environment and a health check', () => {
  const good = {
    User: '10001:10001',
    Entrypoint: ['railhand'],
    Cmd: ['serve'],
    Volumes: { '/data': {} },
    Env: ['RAILHAND__MODE=service', 'RAILHAND__WORK_DIR=/data/work'],
    Healthcheck: { Test: ['CMD', 'railhand', 'health'] },
  };
  assert.deepEqual(checkImageConfig(good), []);
  const findings = checkImageConfig({ User: 'root', Entrypoint: ['sh'], Cmd: [], Env: [] }).join('\n');
  for (const part of ['user', 'entrypoint', 'command', 'volume', 'RAILHAND__MODE', 'RAILHAND__WORK_DIR', 'health check']) assert.match(findings, new RegExp(part, 'i'), part);
});

const DOCTOR = ['Plugins:', '@s/mod 0.1.0 (module x, distribution)', 'Module checks:', '  x: ok (fine)', 'git: 2.39.5', 'gitleaks: 8.28.0'].join('\n');

test('TC-1004 checkDoctorOutput accepts the listing and needs git and gitleaks', () => {
  assert.deepEqual(checkDoctorOutput(DOCTOR, ['@s/mod'], ['@s/login']), []);
  assert.match(checkDoctorOutput(DOCTOR.replace('gitleaks: 8.28.0', 'gitleaks: MISSING'), ['@s/mod'], []).join('\n'), /gitleaks/);
  assert.match(checkDoctorOutput(DOCTOR.replace('git: 2.39.5\n', ''), ['@s/mod'], []).join('\n'), /git/);
  assert.match(checkDoctorOutput(`${DOCTOR}\nStart problem: nope`, ['@s/mod'], []).join('\n'), /Start problem/);
});

function tree(): Record<string, string> {
  return {
    'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/mod', 'packages/cli'] }),
    'packages/mod/package.json': pkg({ name: '@s/mod', railhand: { kind: 'module', id: 'x', coreApi: 1 } }),
    'packages/cli/package.json': pkg({ name: '@s/cli', dependencies: { '@s/mod': '0.1.0' } }),
    'packages/cli/Dockerfile': 'FROM scratch\n',
    'packages/cli/.dockerignore': '*.md\n',
  };
}

interface Call {
  command: string;
  args: string[];
}

interface Fake {
  uid?: string;
  doctor?: string;
  doctorCode?: number;
  build?: number;
  config?: unknown;
}

const GOOD_CONFIG = { User: '10001:10001', Entrypoint: ['railhand'], Cmd: ['serve'], Volumes: { '/data': {} }, Env: ['RAILHAND__MODE=service', 'RAILHAND__WORK_DIR=/data/work'], Healthcheck: { Test: ['CMD'] } };

function fakeRunner(calls: Call[], fake: Fake = {}): Runner {
  return async (command, args, run): Promise<RunnerResult> => {
    calls.push({ command, args });
    if (command === 'npm' && args[0] === 'pack') {
      const name = (JSON.parse(await readFile(join(run.cwd, 'package.json'), 'utf8')) as { name: string }).name;
      const files = ['dist/index.js', ...(name === '@s/cli' ? ['dist/bin.js', ...['local-markdown', 'local-atlassian', 'github-actions', 'service'].map((entry) => `examples/config/${entry}.yaml`)] : [])];
      return { code: 0, stdout: JSON.stringify([{ filename: `${name.replace('@', '').replace('/', '-')}.tgz`, files: files.map((path) => ({ path })) }]), stderr: '' };
    }
    if (command === 'npm') return { code: 0, stdout: '', stderr: '' };
    if (args[0] === 'info') return { code: 0, stdout: 'aarch64\n', stderr: '' };
    if (args[0] === 'build') return { code: fake.build ?? 0, stdout: '', stderr: 'build failed' };
    if (args[0] === 'image') return { code: 0, stdout: JSON.stringify(fake.config ?? GOOD_CONFIG), stderr: '' };
    if (args.includes('id')) return { code: 0, stdout: `${fake.uid ?? '10001'}\n`, stderr: '' };
    return { code: fake.doctorCode ?? 1, stdout: fake.doctor ?? DOCTOR, stderr: '' };
  };
}

async function smoke(t: Parameters<typeof makeTree>[0], fake: Fake, extra: { sha?: string } = {}): Promise<{ code: number; log: string[]; calls: Call[] }> {
  const calls: Call[] = [];
  const log: string[] = [];
  const root = await makeTree(t, tree());
  const work = await makeTree(t, {});
  const code = await dockerSmoke({
    root,
    contextDir: join(work, 'context'),
    tag: 'railhand:test',
    cliName: '@s/cli',
    notBundled: ['@s/login'],
    pins: PINS,
    ...(extra.sha === undefined ? {} : { gitleaksSha256: extra.sha }),
    run: fakeRunner(calls, fake),
    log: (line) => log.push(line),
    env: { PATH: '/bin' },
  });
  return { code, log, calls };
}

test('TC-1004 dockerSmoke on x86 pins: arm64 has no pin, so it stops before the build and names the missing pin', async (t) => {
  const { code, log, calls } = await smoke(t, {});
  assert.equal(code, 1);
  assert.match(log.join('\n'), /No SHA-256 is pinned/);
  assert.ok(!calls.some((call) => call.args[0] === 'build'));
});

test('TC-1004 dockerSmoke builds with the given checksum, checks the image and accepts doctor exit code 1', async (t) => {
  const { code, log, calls } = await smoke(t, {}, { sha: 'c'.repeat(64) });
  assert.equal(code, 0, log.join('\n'));
  const build = calls.find((call) => call.args[0] === 'build');
  assert.ok(build !== undefined);
  assert.ok(build.args.includes(`GITLEAKS_SHA256=${'c'.repeat(64)}`));
  assert.ok(build.args.includes('GITLEAKS_VERSION=8.28.0'));
  assert.ok(build.args.includes('railhand:test'));
  assert.match(log.join('\n'), /NOT a pinned value/);
  const doctor = calls.find((call) => call.args.includes('doctor'));
  assert.ok(doctor !== undefined);
  assert.ok(doctor.args.includes('--rm'));
  assert.ok(doctor.args.some((arg) => arg.endsWith('examples/config/service.yaml')));
});

test('TC-1004 dockerSmoke fails for a wrong user ID, a wrong image config, a failed build and a doctor that cannot run', async (t) => {
  const sha = { sha: 'c'.repeat(64) };
  assert.match((await smoke(t, { uid: '1000' }, sha)).log.join('\n'), /UID is 1000/);
  assert.match((await smoke(t, { config: { User: 'root' } }, sha)).log.join('\n'), /user/i);
  const build = await smoke(t, { build: 1 }, sha);
  assert.equal(build.code, 1);
  assert.match(build.log.join('\n'), /docker build failed/);
  assert.equal((await smoke(t, { doctorCode: 2 }, sha)).code, 1);
  assert.equal((await smoke(t, { doctor: 'Plugins:' }, sha)).code, 1);
});

test('TC-1004 main prints a usage text for an unknown option', async () => {
  const log: string[] = [];
  assert.equal(await main(['--bogus'], (line) => log.push(line)), 2);
  assert.match(log.join('\n'), /--tag/);
});
