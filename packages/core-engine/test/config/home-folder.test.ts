import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { loadConfig } from '../../src/config/load.ts';
import { expandPathValues } from '../../src/config/paths.ts';
import type { LoadedConfig, Result } from '../../src/config/types.ts';
import { input, withFile } from './helpers.ts';

function value(result: Result<LoadedConfig, unknown>): LoadedConfig {
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
}

const WINDOWS = { platform: 'win32' as const, home: 'C:\\Users\\j' };

test('TC-278 RAILHAND_CONFIG and --config with ~ read the file of the home folder', () => {
  const files = { read: (path: string): string | undefined => (path === 'C:\\Users\\j\\cfg\\a.yaml' ? 'killSwitch: true\n' : undefined) };
  const byVariable = value(loadConfig(input({}, { RAILHAND_CONFIG: '~/cfg/a.yaml' }, { ...WINDOWS, files })));
  assert.equal(byVariable.config.killSwitch, true);
  const byArgument = value(loadConfig(input({}, {}, { ...WINDOWS, files, args: ['--config', '~\\cfg\\a.yaml'] })));
  assert.equal(byArgument.config.killSwitch, true);
});

test('TC-279 the command of a module block gets the home folder, and a name or another text is not changed', () => {
  const config: Record<string, unknown> = {
    claudeCode: { command: '~/bin/claude.cmd' },
    cursorCli: { command: 'agent' },
    copilotCli: { command: 'C:/tools/copilot.cmd' },
    pi: { command: '~' },
    other: { command: '/review' },
  };
  expandPathValues(config, [], 'win32', 'C:\\Users\\j');
  assert.deepEqual(config, {
    claudeCode: { command: 'C:\\Users\\j\\bin\\claude.cmd' },
    cursorCli: { command: 'agent' },
    copilotCli: { command: 'C:/tools/copilot.cmd' },
    pi: { command: 'C:\\Users\\j' },
    other: { command: '/review' },
  });
});

test('TC-279 a loaded config has the expanded command of a module block', () => {
  const blocks = { claudeCode: z.strictObject({ command: z.string() }) };
  const loaded = value(loadConfig(withFile('claudeCode:\n  command: ~/bin/claude\n', {}, { platform: 'linux', home: '/home/j', modules: { blocks } })));
  assert.deepEqual((loaded.config as unknown as { claudeCode: unknown }).claudeCode, { command: '/home/j/bin/claude' });
});
