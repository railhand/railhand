import assert from 'node:assert/strict';
import { test } from 'node:test';
import { absoluteSpec } from '../../src/plugins/npm-spec.ts';

test('TC-299 a path in a package spec becomes absolute on macOS and Linux, and every other spec stays', () => {
  const cases: [string, string][] = [
    ['.', '/work/my project'],
    ['./my plugin', '/work/my project/my plugin'],
    ['../plug', '/work/plug'],
    ['tools/plugins/plug', '/work/my project/tools/plugins/plug'],
    ['/opt/plug', '/opt/plug'],
    ['file:../plug', 'file:/work/plug'],
    ['FILE:plug', 'FILE:/work/my project/plug'],
    ['file:///opt/plug', 'file:///opt/plug'],
    ['file:~/plug', 'file:~/plug'],
    ['plug@./dist', 'plug@/work/my project/dist'],
    ['@yourcompany/plug@file:dist', '@yourcompany/plug@file:/work/my project/dist'],
  ];
  for (const [spec, expected] of cases) assert.equal(absoluteSpec(spec, '/work/my project', 'linux'), expected, spec);
  const kept = ['plug', 'plug@1.2.3', 'plug@~1.2.0', 'plug@latest', '@yourcompany/plug', '@yourcompany/plug@^1.0.0', 'yourcompany/plug', 'alias@npm:plug@1.0.0', 'git+https://github.yourcompany.example/a/b.git', 'git@github.yourcompany.example:a/b.git', 'https://yourcompany.example/a/plug.tgz', 'github:yourcompany/plug#feature/x'];
  for (const spec of kept) assert.equal(absoluteSpec(spec, '/work/my project', 'darwin'), spec, spec);
});

test('TC-299 Windows paths with drive letters and backslashes become absolute', () => {
  const cases: [string, string][] = [
    ['.\\my plugin', 'D:\\work dir\\my plugin'],
    ['..\\plug', 'D:\\plug'],
    ['tools\\plug', 'D:\\work dir\\tools\\plug'],
    ['\\opt\\plug', 'D:\\opt\\plug'],
    ['E:\\plug', 'E:\\plug'],
    ['E:/plug', 'E:\\plug'],
    ['file:.\\plug', 'file:D:\\work dir\\plug'],
    ['plug@.\\dist', 'plug@D:\\work dir\\dist'],
  ];
  for (const [spec, expected] of cases) assert.equal(absoluteSpec(spec, 'D:\\work dir', 'win32'), expected, spec);
  for (const spec of ['plug@1.2.3', '@yourcompany/plug', 'yourcompany/plug']) assert.equal(absoluteSpec(spec, 'D:\\work dir', 'win32'), spec);
});
