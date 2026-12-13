import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render, renderPromptDocument, READ_SKILL_HINT, UNTRUSTED_NOTICE } from '../../src/prompts/render.ts';
import type { PromptDocument } from '../../src/prompts/render.ts';
import { replaceVariables, usedVariables } from '../../src/prompts/variables.ts';

function doc(overrides: Partial<PromptDocument> = {}): PromptDocument {
  return {
    prompt: { body: 'Task for {{issueKey}}.', variables: ['issueKey'] },
    role: { title: 'Architect', charter: 'CHARTER TEXT' },
    vars: { issueKey: 'TASK-1' },
    extraContext: '',
    leadHint: '',
    toolProfile: 'read-only',
    runDir: '/run',
    resultFile: '/run/result.json',
    schemaFile: '/run/output-schema.json',
    contextFiles: [],
    skills: [],
    skillsLoadedByAgent: true,
    ...overrides,
  };
}

test('TC-609 the parts appear in the order: role charter, body, untrusted notice, extraContext, leadHint, context files', () => {
  const text = renderPromptDocument(doc({ extraContext: 'EXTRA TEXT', leadHint: 'HINT TEXT', contextFiles: ['/run/context/issue.md'] }));
  const order = ['CHARTER TEXT', 'Task for TASK-1.', UNTRUSTED_NOTICE, 'EXTRA TEXT', 'HINT TEXT', '- /run/context/issue.md'].map((part) => text.indexOf(part));
  assert.ok(order.every((index) => index >= 0), JSON.stringify(order));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(text, /Run directory: \/run\nResult file: \/run\/result\.json\nOutput schema: \/run\/output-schema\.json/);
});

test('TC-628 previousRun has its own section before the hint of the Team Lead, and an empty one has none', () => {
  const text = renderPromptDocument(doc({ previousRun: 'PREVIOUS FACTS', leadHint: 'HINT TEXT' }));
  assert.match(text, /# Earlier run of this unit\n\nPREVIOUS FACTS/);
  assert.ok(text.indexOf('PREVIOUS FACTS') < text.indexOf('HINT TEXT'));
  assert.doesNotMatch(renderPromptDocument(doc({ previousRun: '  ' })), /Earlier run of this unit/);
  assert.doesNotMatch(renderPromptDocument(doc()), /Earlier run of this unit/);
});

test('TC-609 empty extraContext and leadHint have no section, and the notice is always there', () => {
  const text = renderPromptDocument(doc());
  assert.doesNotMatch(text, /Extra context|Hint from the Team Lead|Context files/);
  assert.ok(text.includes(UNTRUSTED_NOTICE));
  assert.doesNotMatch(text, /# Skills/);
});

test('TC-609 a body that uses {{leadHint}} or {{extraContext}} gets no extra section', () => {
  const text = renderPromptDocument(
    doc({ prompt: { body: 'Use {{extraContext}} and {{leadHint}}.', variables: ['extraContext', 'leadHint'] }, vars: { extraContext: 'XQ1', leadHint: 'LH1' }, extraContext: 'XQ1', leadHint: 'LH1' }),
  );
  assert.match(text, /Use XQ1 and LH1\./);
  assert.equal(text.split('XQ1').length - 1, 1);
  assert.doesNotMatch(text, /# Extra context/);
});

test('TC-607 render replaces each {{name}} once, with spaces allowed, and does not read the values again', () => {
  assert.equal(render('A {{a}} B {{ b }} C {{a}}', { a: '{{b}}', b: 'x$&y' }), 'A {{b}} B x$&y C {{b}}');
  assert.throws(() => render('{{a}} {{missing}} {{other}}', { a: '1' }), /\{\{missing\}\}, \{\{other\}\}, but no value was given/);
});

test('TC-607 usedVariables lists names once in order, and replaceVariables reports missing names', () => {
  assert.deepEqual(usedVariables('{{b}} {{a}} {{b}} {not} {{1x}}'), ['b', 'a']);
  assert.deepEqual(replaceVariables('{{a}}{{z}}', { a: '1' }), { text: '1{{z}}', missing: ['z'] });
  assert.deepEqual(replaceVariables('{{toString}}', {}), { text: '{{toString}}', missing: ['toString'] });
});

test('TC-615 an agent without the skills capability gets the skill list with the hint text', () => {
  const skills = [{ name: 'code-smells', description: 'Use when you review', file: '/run/skills/code-smells/SKILL.md', hasScripts: false }];
  const text = renderPromptDocument(doc({ skills, skillsLoadedByAgent: false }));
  assert.match(text, /# Skills\n\n- code-smells: Use when you review\n {2}Path: \/run\/skills\/code-smells\/SKILL\.md\n {2}Read this file when the task matches\./);
  assert.equal(READ_SKILL_HINT, 'Read this file when the task matches.');
  const loaded = renderPromptDocument(doc({ skills, skillsLoadedByAgent: true }));
  assert.doesNotMatch(loaded, /# Skills/);
});

test('TC-616 scripts of a skill are only allowed in edit-build runs', () => {
  const skills = [{ name: 'tooling', description: 'd', file: '/f', hasScripts: true }];
  assert.match(renderPromptDocument(doc({ skills, toolProfile: 'web-research' })), /scripts of the skill tooling cannot run in this run\. The tool profile is web-research\./);
  assert.doesNotMatch(renderPromptDocument(doc({ skills, toolProfile: 'edit-build' })), /cannot run/);
});
