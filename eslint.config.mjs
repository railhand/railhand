// ESLint config of the workspace (architecture section 7, NFR-10).
// Typed rules use the nearest tsconfig.json of each file (projectService).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import eslint from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const root = import.meta.dirname;

// Libraries that code may import. Everything else is an error (NFR-11).
const ALLOWED_IMPORT = '(node:|@railhand/|\\.{1,2}(/|$))|((zod|yaml|marked|ldapts)(/|$))';
const NOT_ALLOWED_PACKAGES = `^(?!(${ALLOWED_IMPORT}))`;
// `scripts/` may also use the TypeScript compiler API (a dev tool).
const NOT_ALLOWED_PACKAGES_SCRIPTS = `^(?!(${ALLOWED_IMPORT}|typescript$))`;

const EXEC_PATHS = ['node:child_process', 'child_process'].map((name) => ({
  name,
  importNames: ['exec', 'execSync'],
  message: 'Use spawn with an argument list. Never exec, execSync or a shell.',
}));

// `node:http` is only for `web-ui`, its tests and the fake server of `core-testkit` (architecture section 7).
const HTTP_PATHS = ['node:http', 'http'].map((name) => ({
  name,
  message: 'node:http is only for web-ui and the fake server of core-testkit. Use the global fetch or ctx.http.',
}));

// A module (`packages/modules/*/src`) depends only on `core-api`, with `import type` only (architecture section 4).
const MODULE_PATHS = [
  {
    name: '@railhand/core-api',
    allowTypeImports: true,
    message: 'A module imports core-api with `import type` only. Use ctx.error or a local check at run time.',
  },
];
const MODULE_PATTERNS = [
  {
    regex: '^@railhand/(?!core-api($|/))',
    message: 'A module never imports core-engine, core-testkit or another module.',
  },
];

// Namespace and default imports of child_process hide `exec` from the rule above.
const CHILD_PROCESS_SYNTAX = ['ImportNamespaceSpecifier', 'ImportDefaultSpecifier'].map((kind) => ({
  selector: `ImportDeclaration[source.value=/^(node:)?child_process$/] > ${kind}`,
  message: 'Import only `spawn` (or another named function) from child_process, never the whole module. Never exec or a shell.',
}));

// A `shell` option starts a shell, unless it is `false`. It is looked for in the options of the functions of child_process.
const SHELL_SYNTAX = [
  {
    selector:
      "CallExpression[callee.name=/^(spawn|spawnSync|execFile|execFileSync)$/] > ObjectExpression > Property:matches([key.name='shell'], [key.value='shell']):not([value.value=false])",
    message: 'Never use a shell. Give the program and an argument list to spawn or execFile, without the `shell` option.',
  },
];

/**
 * Options of `no-restricted-imports`.
 * `maxUp` is the number of `../` that stay inside the package for the file depth.
 * `extra` adds paths and patterns for one kind of package.
 */
function restrictedImports(notAllowed, maxUp, extra = {}) {
  const patterns = [
    {
      regex: notAllowed,
      message: 'This library is not allowed. Allowed: zod, yaml, marked, ldapts, @railhand/*, node:* and relative files.',
    },
    ...(extra.patterns ?? []),
  ];
  if (maxUp !== undefined) {
    patterns.push({
      regex: `^(\\.\\./){${maxUp + 1},}`,
      message: 'A package imports other packages by package name, never by a relative path outside its folder.',
    });
  }
  return ['error', { paths: [...EXEC_PATHS, ...(extra.paths ?? []), ...(extra.http === false ? [] : HTTP_PATHS)], patterns }];
}

// Workspace folders, for the rule "no relative import outside the package".
function workspaceDirs() {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const dirs = [];
  for (const pattern of manifest.workspaces ?? []) {
    if (existsSync(join(root, pattern, 'package.json'))) dirs.push(pattern);
    else if (pattern.endsWith('/*')) {
      const base = pattern.slice(0, -2);
      for (const entry of readdirSync(join(root, base), { withFileTypes: true })) {
        if (entry.isDirectory()) dirs.push(`${base}/${entry.name}`);
      }
    }
  }
  return dirs;
}

// A file that lies `depth` folders below the package folder may use `depth` times `../`.
// Depth 0 is a file in the package folder itself. The spec pattern `../../*` is the case depth 1.
const MAX_DEPTH = 8;
const HTTP_ALLOWED = ['packages/modules/web-ui', 'packages/core-testkit'];
const isModule = (dir) => dir.startsWith('packages/modules/');
const packageOverrides = workspaceDirs().flatMap((dir) => {
  const http = HTTP_ALLOWED.includes(dir) ? false : undefined;
  const levels = Array.from({ length: MAX_DEPTH + 1 }, (_unused, depth) => ({
    files: [`${dir}/${'*/'.repeat(depth)}*.ts`],
    rules: { 'no-restricted-imports': restrictedImports(NOT_ALLOWED_PACKAGES, depth, { http }) },
  }));
  // The source files of a module also follow the module boundary rules.
  const sources = isModule(dir)
    ? Array.from({ length: MAX_DEPTH }, (_unused, depth) => ({
        files: [`${dir}/src/${'*/'.repeat(depth)}*.ts`],
        rules: { 'no-restricted-imports': restrictedImports(NOT_ALLOWED_PACKAGES, depth + 1, { http, paths: MODULE_PATHS, patterns: MODULE_PATTERNS }) },
      }))
    : [];
  return [...levels, ...sources];
});

export default defineConfig(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', '**/build/**', 'fixtures/repos/**', 'docs/**'],
  },
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: root },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          // node:test returns a promise that the runner awaits. Top-level test calls need no `await`.
          allowForKnownSafeCalls: [
            { from: 'package', package: 'node:test', name: ['test', 'it', 'describe', 'suite', 'before', 'after', 'beforeEach', 'afterEach'] },
          ],
        },
      ],
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports', fixStyle: 'separate-type-imports' }],
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/require-await': 'error',
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 80 }],
      complexity: ['error', 15],
      'no-restricted-imports': restrictedImports(NOT_ALLOWED_PACKAGES, undefined),
      'no-restricted-syntax': ['error', ...CHILD_PROCESS_SYNTAX, ...SHELL_SYNTAX],
    },
  },
  ...packageOverrides,
  {
    // The login command of the atlassian module opens a short local server for the OAuth callback on 127.0.0.1.
    // This is the one module outside web-ui that needs node:http. The spec does not list it, so the owner decides (see the core-engine README).
    files: ['packages/modules/atlassian/src/commands/login.ts'],
    rules: { 'no-restricted-imports': restrictedImports(NOT_ALLOWED_PACKAGES, 2, { http: false, paths: MODULE_PATHS, patterns: MODULE_PATTERNS }) },
  },
  {
    // Tests have no file size limit (NFR-10 counts non-test files).
    files: ['**/test/**/*.ts', '**/*.test.ts'],
    rules: { 'max-lines': 'off' },
  },
  {
    // Repository scripts use the TypeScript compiler API to read source files.
    files: ['scripts/**/*.ts'],
    rules: { 'no-restricted-imports': restrictedImports(NOT_ALLOWED_PACKAGES_SCRIPTS, undefined) },
  },
  {
    // Plain JavaScript files (this config, browser code of web-ui) have no type information.
    files: ['**/*.{js,mjs,cjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ['packages/modules/web-ui/static/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        window: 'readonly',
        document: 'readonly',
        fetch: 'readonly',
        console: 'readonly',
        location: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        FormData: 'readonly',
        localStorage: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        AbortController: 'readonly',
      },
    },
  },
  {
    // The config file itself runs in Node.js and imports the lint tools.
    files: ['eslint.config.mjs'],
    rules: { 'no-restricted-imports': 'off' },
  },
);
