import type { Clock } from '@railhand/core-api';
import { FakeCodeHost } from '@railhand/core-testkit';
import { fileStore } from './state.ts';

/** What `FileCodeHost` needs. */
export interface FileCodeHostOptions {
  hostId: string;
  /** `<workDir>/modules/fake-github/state.json`. */
  stateFile: string;
  /** The bare repository of each repository, by `owner/name`. */
  remotes: Record<string, string>;
  clock?: Clock;
  defaultBranch?: string;
}

/**
 * The `FakeCodeHost` of core-testkit with pull requests, threads and reviews in a JSON file (test-strategy section 3).
 * The code lives in a real bare repository that the harness made. A new process, or a person who edits the file
 * between two runs, sees the same state, so the state survives a kill.
 */
export class FileCodeHost extends FakeCodeHost {
  constructor({ stateFile, remotes, ...settings }: FileCodeHostOptions) {
    super({ ...settings, store: fileStore(stateFile) });
    for (const [key, bare] of Object.entries(remotes)) {
      const [owner = '', name = ''] = key.split('/');
      this.useRepository({ hostId: this.hostId, owner, name }, bare);
    }
  }
}
