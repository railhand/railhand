import ts from 'typescript';

/** A string or template literal that is longer than the limit. */
export interface LongString {
  readonly line: number;
  readonly length: number;
}

/** The name of one `test`, `it`, `describe` or `suite` call. */
export interface TestName {
  readonly name: string;
  readonly line: number;
  /** True for `.skip`, `.todo` and for the options `skip` or `todo`, also when a suite around the call has one of them. */
  readonly skipped: boolean;
}

function parse(text: string, fileName: string): ts.SourceFile {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

function visit(node: ts.Node, fn: (node: ts.Node) => void): void {
  fn(node);
  ts.forEachChild(node, (child) => {
    visit(child, fn);
  });
}

function literalLength(node: ts.Node): number | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text.length;
  if (ts.isTemplateExpression(node)) {
    return node.head.text.length + node.templateSpans.reduce((sum, span) => sum + span.literal.text.length, 0);
  }
  return undefined;
}

/** Finds string and template literals with more than `max` characters (the text, not the quotes). */
export function findLongStrings(text: string, max: number): LongString[] {
  const source = parse(text, 'file.ts');
  const found: LongString[] = [];
  visit(source, (node) => {
    const length = literalLength(node);
    if (length !== undefined && length > max) found.push({ line: lineOf(source, node), length });
  });
  return found;
}

const TEST_CALLEES = new Set(['test', 'it', 'describe', 'suite']);
const SKIP_MARKS = new Set(['skip', 'todo']);

function calleeInfo(expression: ts.Expression): { skipped: boolean } | undefined {
  if (ts.isIdentifier(expression)) return TEST_CALLEES.has(expression.text) ? { skipped: false } : undefined;
  if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
    if (!TEST_CALLEES.has(expression.expression.text)) return undefined;
    return { skipped: SKIP_MARKS.has(expression.name.text) };
  }
  return undefined;
}

/** True for `skip: value`, `todo: value` (not for `false`) and for the short forms `{ skip }` and `{ todo }`. */
function isSkipProperty(property: ts.ObjectLiteralElementLike): boolean {
  if (ts.isShorthandPropertyAssignment(property)) return SKIP_MARKS.has(property.name.text);
  return (
    ts.isPropertyAssignment(property) &&
    ts.isIdentifier(property.name) &&
    SKIP_MARKS.has(property.name.text) &&
    property.initializer.kind !== ts.SyntaxKind.FalseKeyword
  );
}

function optionSkips(args: readonly ts.Expression[]): boolean {
  return args.some((arg) => ts.isObjectLiteralExpression(arg) && arg.properties.some(isSkipProperty));
}

/** Finds the literal names of `test`, `it`, `describe` and `suite` calls. Names built at run time are not found. */
export function findTestNames(text: string): TestName[] {
  const source = parse(text, 'file.test.ts');
  const found: TestName[] = [];
  // `inSkipped` is true inside a skipped call: the tests of a skipped suite do not run.
  const walk = (node: ts.Node, inSkipped: boolean): void => {
    let skipped = inSkipped;
    if (ts.isCallExpression(node)) {
      const info = calleeInfo(node.expression);
      const first = node.arguments[0];
      if (info !== undefined) skipped ||= info.skipped || optionSkips(node.arguments);
      if (info !== undefined && first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
        found.push({ name: first.text, line: lineOf(source, first), skipped });
      }
    }
    ts.forEachChild(node, (child) => {
      walk(child, skipped);
    });
  };
  walk(source, false);
  return found;
}
