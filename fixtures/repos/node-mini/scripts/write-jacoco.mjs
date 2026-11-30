// Turns the lcov file of the Node.js test runner into a JaCoCo XML report: build/jacoco.xml.
// The report has LINE counters only. It has no COMPLEXITY counters, so the CRAP check is NOT_VERIFIED here.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lcov = readFileSync(join(root, 'build', 'lcov.info'), 'utf8');

/** Reads the records of the lcov file: the lines and the functions of each source file. */
function readRecords(text) {
  const records = [];
  let current;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('SF:')) current = { file: line.slice(3).replaceAll('\\', '/'), lines: new Map(), methods: [] };
    else if (line.startsWith('FN:') && current) {
      const [nr, name] = line.slice(3).split(/,(.*)/s);
      current.methods.push({ name, line: Number(nr) });
    } else if (line.startsWith('DA:') && current) {
      const [nr, hits] = line.slice(3).split(',');
      current.lines.set(Number(nr), Number(hits));
    } else if (line === 'end_of_record' && current) {
      records.push(current);
      current = undefined;
    }
  }
  return records;
}

function counter(lines, from, to) {
  let covered = 0;
  let missed = 0;
  for (const [nr, hits] of lines) {
    if (nr < from || nr > to) continue;
    if (hits > 0) covered += 1;
    else missed += 1;
  }
  return `<counter type="LINE" missed="${missed}" covered="${covered}"/>`;
}

function methodXml(record, method, index) {
  const next = record.methods[index + 1];
  const last = next ? next.line - 1 : Math.max(...record.lines.keys());
  return `      <method name="${method.name}" desc="()V" line="${method.line}">\n        ${counter(record.lines, method.line, last)}\n      </method>`;
}

function packageXml(name, records) {
  const classes = records.map((record) => {
    const file = posix.basename(record.file);
    const methods = record.methods.map((method, index) => methodXml(record, method, index));
    return `    <class name="${name}/${file}" sourcefilename="${file}">\n${methods.join('\n')}\n    </class>`;
  });
  const sources = records.map((record) => {
    const rows = [...record.lines].map(([nr, hits]) => `      <line nr="${nr}" mi="${hits > 0 ? 0 : 1}" ci="${hits > 0 ? 1 : 0}"/>`);
    return `    <sourcefile name="${posix.basename(record.file)}">\n${rows.join('\n')}\n    </sourcefile>`;
  });
  return `  <package name="${name}">\n${classes.join('\n')}\n${sources.join('\n')}\n  </package>`;
}

const byFolder = new Map();
for (const record of readRecords(lcov)) {
  const folder = posix.dirname(record.file);
  byFolder.set(folder, [...(byFolder.get(folder) ?? []), record]);
}
const packages = [...byFolder].map(([folder, records]) => packageXml(folder, records));
const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<report name="node-mini">\n${packages.join('\n')}\n</report>\n`;
mkdirSync(join(root, 'build'), { recursive: true });
writeFileSync(join(root, 'build', 'jacoco.xml'), xml);
