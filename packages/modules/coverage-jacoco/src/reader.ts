import { readFile } from 'node:fs/promises';
import type { CoverageModel, CoverageReader, FileCoverage, MethodCoverage, ModuleContext } from '@railhand/core-api';
import { parseXml, XmlError, type XmlAttrs } from './xml.ts';

interface RawMethod {
  name: string;
  firstLine: number;
  covered: number;
  missed: number;
  complexity: number | undefined;
  /** True for code that is written inside another method: a lambda, a local function or a method of an anonymous or local class. */
  nested: boolean;
}

interface RawClass {
  name: string;
  sourceFile: string;
  methods: RawMethod[];
}

interface RawFile {
  name: string;
  coveredLines: number[];
  missedLines: number[];
  lastLine: number;
}

function toInt(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  return Number(value);
}

function lineCoverage(method: RawMethod): number {
  const total = method.covered + method.missed;
  return total === 0 ? 0 : method.covered / total;
}

/** An anonymous or local class has a part after a `$` that starts with a digit, such as `Foo$1`, `Foo$run$1` or `Foo$1Local`. */
const ANONYMOUS_CLASS = /\$\d[^/]*$/;

/** A lambda as javac (`lambda$run$0`) and the Kotlin compiler (`run$lambda$0`, older `run$lambda-0`) name it. */
const LAMBDA = /^lambda\$|\$lambda[$-]\d/;

/**
 * Marks the nested methods of one class. Kotlin names a local function `outer$local`. An `internal` function has a `$` too
 * (`help$app_main`), so `outer$local` counts only when the class also has a method `outer` that starts before it.
 */
function markNested(entry: RawClass): RawMethod[] {
  const isLocalFunction = (method: RawMethod): boolean => {
    return entry.methods.some((other) => method.name.startsWith(`${other.name}$`) && other.firstLine < method.firstLine);
  };
  const anonymous = ANONYMOUS_CLASS.test(entry.name);
  return entry.methods.map((method) => ({ ...method, nested: anonymous || LAMBDA.test(method.name) || isLocalFunction(method) }));
}

/** For each method of a list that is sorted by first line: the first line of the next method that starts later. */
function nextStarts(sorted: readonly RawMethod[]): Map<RawMethod, number> {
  const result = new Map<RawMethod, number>();
  let boundary: number | undefined;
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const method = sorted[index];
    if (method === undefined) continue;
    const following = sorted[index + 1];
    if (following !== undefined && following.firstLine > method.firstLine) boundary = following.firstLine;
    if (boundary !== undefined) result.set(method, boundary);
  }
  return result;
}

/**
 * Sorts by first line. A method ends on the line before the next method that starts later, or on the last line of the file.
 * A nested method is part of the method around it, so it does not end the range of a method that is not nested. Else the lines
 * after a lambda would belong to the lambda, and a change there would not count for the outer method.
 */
function buildMethods(methods: RawMethod[], lastLineOfFile: number): MethodCoverage[] {
  const sorted = methods.toSorted((a, b) => a.firstLine - b.firstLine);
  const nextAny = nextStarts(sorted);
  const nextOuter = nextStarts(sorted.filter((method) => !method.nested));
  return sorted.map((method) => {
    const boundary = (method.nested ? nextAny : nextOuter).get(method);
    return {
      name: method.name,
      firstLine: method.firstLine,
      lastLine: Math.max(boundary === undefined ? lastLineOfFile : boundary - 1, method.firstLine),
      lineCoverage: lineCoverage(method),
      ...(method.complexity === undefined ? {} : { complexity: method.complexity }),
    };
  });
}

/** Collects the events of one report. It keeps only what the model needs. */
class ReportBuilder {
  readonly files: FileCoverage[] = [];
  private readonly stack: string[] = [];
  private packageName = '';
  private classes: RawClass[] = [];
  private sourceFiles: RawFile[] = [];
  private currentClass: RawClass | undefined;
  private currentMethod: RawMethod | undefined;
  private currentFile: RawFile | undefined;

  /** True when the file had a `report` root element. */
  rootSeen = false;

  open(name: string, attrs: XmlAttrs): void {
    if (this.stack.length === 0) {
      if (name !== 'report') throw new XmlError(`The root element is "${name}", not "report"`);
      this.rootSeen = true;
    }
    const parent = this.stack[this.stack.length - 1];
    this.stack.push(name);
    switch (name) {
      case 'package':
        this.packageName = attrs.get('name') ?? '';
        this.classes = [];
        this.sourceFiles = [];
        break;
      case 'class':
        this.currentClass = { name: attrs.get('name') ?? '', sourceFile: attrs.get('sourcefilename') ?? '', methods: [] };
        this.classes.push(this.currentClass);
        break;
      case 'method':
        this.openMethod(attrs);
        break;
      case 'sourcefile':
        this.currentFile = { name: attrs.get('name') ?? '', coveredLines: [], missedLines: [], lastLine: 0 };
        break;
      case 'line':
        if (parent === 'sourcefile') this.addLine(attrs);
        break;
      case 'counter':
        if (parent === 'method') this.addCounter(attrs);
        break;
      default:
        break;
    }
  }

  close(name: string): void {
    this.stack.pop();
    if (name === 'method') this.closeMethod();
    else if (name === 'sourcefile' && this.currentFile !== undefined) {
      this.sourceFiles.push(this.currentFile);
      this.currentFile = undefined;
    } else if (name === 'class') this.currentClass = undefined;
    else if (name === 'package') this.closePackage();
  }

  private openMethod(attrs: XmlAttrs): void {
    const line = toInt(attrs.get('line'));
    this.currentMethod = { name: attrs.get('name') ?? '', firstLine: line ?? 0, covered: 0, missed: 0, complexity: undefined, nested: false };
  }

  private closeMethod(): void {
    const method = this.currentMethod;
    this.currentMethod = undefined;
    if (method !== undefined && method.firstLine >= 1) this.currentClass?.methods.push(method);
  }

  private addLine(attrs: XmlAttrs): void {
    const file = this.currentFile;
    const nr = toInt(attrs.get('nr'));
    if (file === undefined || nr === undefined || nr < 1) return;
    const missedInstructions = toInt(attrs.get('mi')) ?? 0;
    const coveredInstructions = toInt(attrs.get('ci')) ?? 0;
    file.lastLine = Math.max(file.lastLine, nr);
    if (coveredInstructions > 0) file.coveredLines.push(nr);
    else if (missedInstructions > 0) file.missedLines.push(nr);
  }

  private addCounter(attrs: XmlAttrs): void {
    const method = this.currentMethod;
    const type = attrs.get('type');
    if (method === undefined || (type !== 'LINE' && type !== 'COMPLEXITY')) return;
    const covered = toInt(attrs.get('covered')) ?? 0;
    const missed = toInt(attrs.get('missed')) ?? 0;
    if (type === 'LINE') {
      method.covered = covered;
      method.missed = missed;
    } else {
      method.complexity = covered + missed;
    }
  }

  private closePackage(): void {
    for (const file of this.sourceFiles) {
      const methods = this.classes.filter((entry) => entry.sourceFile === file.name).flatMap(markNested);
      this.files.push({
        path: this.packageName === '' ? file.name : `${this.packageName}/${file.name}`,
        coveredLines: file.coveredLines,
        missedLines: file.missedLines,
        methods: buildMethods(methods, file.lastLine),
      });
    }
    this.classes = [];
    this.sourceFiles = [];
  }
}

/** Reads a JaCoCo XML report into the `CoverageModel` (FR-1501). It does no math and knows no thresholds. */
export class JacocoReader implements CoverageReader {
  readonly format = 'jacoco';
  private readonly ctx: ModuleContext;

  constructor(ctx: ModuleContext) {
    this.ctx = ctx;
  }

  async read(reportPath: string): Promise<CoverageModel> {
    let text: string;
    try {
      text = await readFile(reportPath, 'utf8');
    } catch (error) {
      throw this.ctx.error('permanent', `Cannot read the coverage report ${reportPath}: ${(error as Error).message}`, { path: reportPath });
    }
    const builder = new ReportBuilder();
    try {
      parseXml(text.startsWith('﻿') ? text.slice(1) : text, builder);
      if (!builder.rootSeen) throw new XmlError('There is no <report> element');
    } catch (error) {
      if (!(error instanceof XmlError)) throw error;
      throw this.ctx.error('permanent', `The file is not a JaCoCo XML report: ${reportPath} (${error.message})`, { path: reportPath });
    }
    return { files: builder.files };
  }
}
