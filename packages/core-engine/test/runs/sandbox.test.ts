import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAgentEnv, isSecretName, prependPath, snapshotEnv } from '../../src/runs/sandbox.ts';

test('TC-617 buildAgentEnv keeps the allowlist and the model credential and drops secrets and unknown names', () => {
  const base = {
    PATH: '/usr/bin',
    PATHEXT: '.COM;.EXE',
    GITHUB_TOKEN: 'ghp_secret',
    GH_PAT: 'pat',
    MY_API_KEY: 'key',
    KEYBOARD_LAYOUT: 'us',
    RAILHAND__X: 'x',
    ANTHROPIC_API_KEY: 'sk-ant-x',
  };
  const env = buildAgentEnv(base, { modelCredentials: ['ANTHROPIC_API_KEY'] });
  assert.deepEqual(env, { PATH: '/usr/bin', PATHEXT: '.COM;.EXE', ANTHROPIC_API_KEY: 'sk-ant-x' });
});

test('TC-617 every fixed name of the allowlist is kept', () => {
  const names = ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'PATHEXT', 'LANG', 'TERM'];
  const base = Object.fromEntries(names.map((name) => [name, `v-${name}`]));
  assert.deepEqual(buildAgentEnv({ ...base, OTHER: 'x' }, {}), base);
});

test('TC-617 a name that is not in the base env is not invented', () => {
  assert.deepEqual(buildAgentEnv({ PATH: '/bin' }, { modelCredentials: ['ANTHROPIC_API_KEY'], buildCredentials: ['NEXUS_TOKEN'] }), { PATH: '/bin' });
});

test('TC-617 build credentials are kept, secret looking profile variables and RAILHAND_ names are not', () => {
  const base = { PATH: '/bin', NEXUS_TOKEN: 'n', RAILHAND_NEXUS_KEY: 'k' };
  const env = buildAgentEnv(base, {
    buildCredentials: ['NEXUS_TOKEN', 'RAILHAND_NEXUS_KEY'],
    profileEnv: { JAVA_OPTS: '-Xmx1g', DEPLOY_PASSWORD: 'x', MY_TOKEN: 'y', RAILHAND_MODE: 'z', SECRET: 's', NOTES: 'ok' },
  });
  assert.deepEqual(env, { PATH: '/bin', NEXUS_TOKEN: 'n', JAVA_OPTS: '-Xmx1g', NOTES: 'ok' });
});

test('TC-617 a mixed case build credential is kept without case change, even when it looks like a secret', () => {
  const base = { PATH: '/bin', ORG_GRADLE_PROJECT_artifactorycloud_user: 'u', ORG_GRADLE_PROJECT_artifactorycloud_password: 'p', ORG_GRADLE_PROJECT_unlisted_token: 't', railhand_Mixed: 'm' };
  const env = buildAgentEnv(base, {
    buildCredentials: ['ORG_GRADLE_PROJECT_artifactorycloud_user', 'ORG_GRADLE_PROJECT_artifactorycloud_password', 'railhand_Mixed'],
  });
  assert.deepEqual(env, { PATH: '/bin', ORG_GRADLE_PROJECT_artifactorycloud_user: 'u', ORG_GRADLE_PROJECT_artifactorycloud_password: 'p' });
  assert.deepEqual(buildAgentEnv(base, { profileEnv: { ORG_GRADLE_PROJECT_artifactorycloud_password: 'x' } }), { PATH: '/bin' });
});

test('TC-617 a model credential that starts with RAILHAND_ is refused too', () => {
  assert.deepEqual(buildAgentEnv({ PATH: '/bin', RAILHAND_LOGIN: 'x' }, { modelCredentials: ['RAILHAND_LOGIN'] }), { PATH: '/bin' });
});

test('TC-617 isSecretName splits at the underscore and ignores case', () => {
  for (const name of ['GITHUB_TOKEN', 'gh_pat', 'MY_API_KEY', 'DB_PASSWORD', 'APIKEY', 'AWS_CREDENTIALS', 'SECRET']) assert.equal(isSecretName(name), true, name);
  for (const name of ['KEYBOARD_LAYOUT', 'PATH', 'PATHEXT', 'PATTERN', 'TOKENIZER', 'JAVA_OPTS']) assert.equal(isSecretName(name), false, name);
});

test('TC-617 on Windows the names are matched without case and the original name is kept', () => {
  const env = buildAgentEnv({ Path: 'C:\\Windows', SYSTEMROOT: 'C:\\Windows', anthropic_api_key: 'k' }, { platform: 'win32', modelCredentials: ['ANTHROPIC_API_KEY'] });
  assert.deepEqual(env, { Path: 'C:\\Windows', SYSTEMROOT: 'C:\\Windows', anthropic_api_key: 'k' });
  assert.deepEqual(buildAgentEnv({ Path: 'x' }, { platform: 'linux' }), {});
});

test('TC-617 snapshotEnv drops undefined values', () => {
  assert.deepEqual(snapshotEnv({ A: '1', B: undefined }), { A: '1' });
});

test('TC-618 prependPath puts the folder first and uses the right separator and key', () => {
  assert.deepEqual(prependPath({ PATH: '/usr/bin', HOME: '/h' }, '/w/bin', 'linux'), { PATH: '/w/bin:/usr/bin', HOME: '/h' });
  assert.deepEqual(prependPath({ HOME: '/h' }, '/w/bin', 'darwin'), { HOME: '/h', PATH: '/w/bin' });
  assert.deepEqual(prependPath({ Path: 'C:\\x' }, 'C:\\w', 'win32'), { Path: 'C:\\w;C:\\x' });
});

test('TC-644 the sandbox keeps the Windows variables that name system folders and the Git Bash of Claude Code', () => {
  const windows = {
    SystemDrive: 'C:',
    windir: 'C:\\Windows',
    ProgramData: 'C:\\ProgramData',
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe',
  };
  assert.deepEqual(buildAgentEnv({ ...windows, GITHUB_TOKEN: 'x', OTHER: 'y' }, { platform: 'win32' }), windows);
});

test('TC-651 the sandbox keeps USER, without which claude on macOS does not find its claude.ai login', () => {
  assert.deepEqual(buildAgentEnv({ USER: 'jdoe', LOGNAME: 'jdoe' }, { platform: 'darwin' }), { USER: 'jdoe' });
});
