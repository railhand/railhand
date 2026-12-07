import type {
  AuthUser,
  GenerateResult,
  SaveResult,
  SettingsControl,
  SettingsDraft,
  SettingsSectionInfo,
  SettingsTarget,
  SettingsView,
  SettingsViewResult,
} from '@railhand/core-api';
import { CallLog, FakeControlApi } from '@railhand/core-testkit';

export const TARGET: SettingsTarget = { file: '/home/user/.railhand/config.yaml', exists: true, otherFiles: [], fileHash: 'abc123', save: { available: true } };
export const VIEW: SettingsView = { format: 1, sectionId: 'example.a', elements: [], messages: [] };
export const SECTION: SettingsSectionInfo = {
  id: 'example.a',
  moduleId: 'example',
  title: 'Example A',
  actions: [],
  changesEffect: { kind: 'none' },
};

/** A fake of the settings calls of the control API. A test sets the result of each call. */
export class FakeSettings implements SettingsControl {
  readonly calls = new CallLog();
  sections: SettingsSectionInfo[] = [SECTION];
  view: SettingsViewResult = { ok: true, view: VIEW, target: TARGET };
  generated: GenerateResult = { ok: true, blocks: [], messages: [], target: TARGET, note: 'Done' };
  saved: SaveResult = { ok: true, file: TARGET.file, note: 'Saved' };

  list(user: AuthUser): Promise<SettingsSectionInfo[]> {
    this.calls.record('list', user);
    return Promise.resolve(this.sections);
  }

  open(sectionId: string, user: AuthUser): Promise<SettingsViewResult> {
    this.calls.record('open', sectionId, user);
    return Promise.resolve(this.view);
  }

  run(sectionId: string, actionId: string, draft: SettingsDraft, user: AuthUser): Promise<SettingsViewResult> {
    this.calls.record('run', sectionId, actionId, draft, user);
    return Promise.resolve(this.view);
  }

  generate(sectionId: string, draft: SettingsDraft, user: AuthUser): Promise<GenerateResult> {
    this.calls.record('generate', sectionId, draft, user);
    return Promise.resolve(this.generated);
  }

  save(sectionId: string, draft: SettingsDraft, fileHash: string, user: AuthUser): Promise<SaveResult> {
    this.calls.record('save', sectionId, draft, fileHash, user);
    return Promise.resolve(this.saved);
  }
}

/** A fake control API that has the settings calls. `FakeControlApi` of the testkit has none. */
export class SettingsControlApi extends FakeControlApi {
  settings: SettingsControl;

  constructor(settings: SettingsControl = new FakeSettings()) {
    super();
    this.settings = settings;
  }
}
