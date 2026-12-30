import assert from 'node:assert/strict';
import { join } from 'node:path';
import { CoverageModelSchema, type CoverageReader } from '@railhand/core-api';
import { tempDir } from '../util/temp.ts';
import { expectOrchError, registerContract, type ContractCase, type Factory } from './shared.ts';

/** Options of the `CoverageReader` contract. */
export interface CoverageReaderContractOptions {
  /** The path of a report of the format of the reader. */
  reportPath: string;
}

/** The checks of the `CoverageReader` contract (FR-901). */
export function coverageReaderContractCases(options: CoverageReaderContractOptions): ContractCase<CoverageReader>[] {
  return [
    {
      name: 'the reader has a format name',
      run(reader) {
        assert.ok(reader.format.length > 0);
      },
    },
    {
      name: 'read gives a model that passes CoverageModelSchema with / separators',
      async run(reader) {
        const model = await reader.read(options.reportPath);
        const checked = CoverageModelSchema.safeParse(model);
        assert.ok(checked.success, `the model is not valid: ${checked.success ? '' : checked.error.message}`);
        assert.ok(model.files.length > 0, `the reader found no file in the report ${options.reportPath}`);
        for (const file of model.files) assert.ok(!file.path.includes('\\'), `the path "${file.path}" must use / separators`);
      },
    },
    {
      name: 'a report that does not exist fails with an OrchError',
      async run(reader) {
        const missing = join(await tempDir(), 'no-such-report.xml');
        await expectOrchError(() => reader.read(missing));
      },
    },
  ];
}

/** Registers the `CoverageReader` contract tests. */
export function describeCoverageReaderContract(name: string, factory: Factory<CoverageReader>, options: CoverageReaderContractOptions): void {
  registerContract(name, factory, coverageReaderContractCases(options));
}
