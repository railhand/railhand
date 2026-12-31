---
technology: typescript
updated: "2027-01-02"
---
# TypeScript: common rules

## Rules

### BP-TYPESCRIPT-001 Turn on strict mode
Set `"strict": true` in the config. For new code also set `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`, because `strict` does not include them.
Good: `"strict": true, "noUncheckedIndexedAccess": true`
Bad: `"strict": false`

### BP-TYPESCRIPT-002 Do not use any
`any` turns off checking for every value that it reaches. Use `unknown` and narrow it, or use a type parameter. `JSON.parse` returns `any`, so store its result as `unknown`.
Good: `const data: unknown = JSON.parse(text);`
Bad: `function parse(text: string): any { return JSON.parse(text); }`

### BP-TYPESCRIPT-003 Do not silence the compiler
Do not use `as`, `as unknown as T`, `!` or `@ts-ignore` to remove an error. Narrow the value or throw. `as const` is fine, and `@ts-expect-error` belongs in tests that prove a type error.
Good: `if (user === undefined) throw new Error("user not found");`
Bad: `const admin = users.get(id) as unknown as Admin;`

### BP-TYPESCRIPT-004 Validate data at the border
Types do not exist at run time, so a type on outside data checks nothing. Parse HTTP bodies, files, environment values and model output with a schema and take the type from the schema.
Good: `const user = User.parse(await response.json());`
Bad: `const user: User = await response.json();`

### BP-TYPESCRIPT-005 Model states with discriminated unions
Use a union with a literal `kind` field, not many optional fields. End each `switch` over it with a `never` check, so that a new member is a compile error.
Good: `default: return assertNever(state);`
Bad: `interface State { loading?: boolean; data?: Order; error?: Error }`

### BP-TYPESCRIPT-007 Take readonly arrays as input
A `T[]` parameter lets a function change the array of the caller with `sort`, `push` or `splice`. Use `readonly T[]` when the function only reads.
Good: `const top = (s: readonly number[]) => s.toSorted((a, b) => b - a)[0];`
Bad: `const top = (s: number[]) => s.sort((a, b) => b - a)[0];`

### BP-TYPESCRIPT-008 Use import type and verbatimModuleSyntax
Write `import type { X }` when all names are types. Under `verbatimModuleSyntax`, `import { type X }` stays in the output as an empty import, so the module still runs. With `emitDecoratorMetadata`, keep a normal import for classes that dependency injection needs.
Good: `import type { Order } from "./order.ts";`
Bad: `import { type Order } from "./order.ts";`

### BP-TYPESCRIPT-009 Prefer unions to enum
An `enum` creates run-time code and does not work with type stripping. Use a string union or an `as const` object. Do not export `const enum` from a library, because users with `isolatedModules` cannot use it.
Good: `type Color = "red" | "green";`
Bad: `export const enum Color { Red, Green }`

### BP-TYPESCRIPT-012 Use typed linting
Use typescript-eslint with `projectService: true` and at least `recommendedTypeChecked`, which holds `no-floating-promises`, `no-misused-promises` and rules against unsafe use of `any`. Also turn on `switch-exhaustiveness-check`, which no recommended or strict preset has.
Good: `extends: [tseslint.configs.recommendedTypeChecked]`
Bad: `/* eslint-disable @typescript-eslint/no-unsafe-assignment */`

### BP-TYPESCRIPT-013 Run type tests through the compiler
`expectTypeOf` checks nothing at run time. Put type tests in files that `tsc` checks, or run Vitest with `--typecheck` for `*.test-d.ts` files. Use `// @ts-expect-error` for a call that must not compile.
Good: `vitest --typecheck` with `expectTypeOf(toNumber).returns.toEqualTypeOf<number>()`
Bad: the same `expectTypeOf` line in a test file that no compiler run includes.

### BP-TYPESCRIPT-015 Use erasableSyntaxOnly for type stripping
Node.js runs `.ts` files by removing their types. Set `erasableSyntaxOnly`, so that `enum`, namespaces with code, parameter properties, `import x = require()`, `export =` and `<T>value` are errors. Node.js 26 has no flag that transforms them.
Good: `"erasableSyntaxOnly": true`
Bad: `class A { constructor(private name: string) {} }` in code that Node.js runs directly.

### BP-TYPESCRIPT-016 Write the extension that will exist
When Node.js runs `.ts` files directly, import `./run.ts`. When `tsc` also emits `.js` from such imports, set `rewriteRelativeImportExtensions`. It changes relative paths only. With `noEmit`, `allowImportingTsExtensions` is enough.
Good: `import { run } from "./run.ts";`
Bad: `import { run } from "./run.js";` when only `run.ts` exists at run time.

### BP-TYPESCRIPT-017 Use Node module rules for Node.js and libraries
Use `"module": "nodenext"` or the stable `"node20"` for code that Node.js loads, also in published libraries. `bundler` resolution accepts imports without extensions, which Node.js cannot load as ES modules. Set `target` to the oldest runtime, not only `module`.
Good: `"module": "node20", "target": "es2023"`
Bad: `"moduleResolution": "bundler"` in a package that runs on Node.js without a bundler.

### BP-TYPESCRIPT-018 Check object literals with satisfies
A type annotation such as `Record<string, string>` forgets the keys, so a typo compiles. `as` also accepts missing properties. `satisfies` checks the value and keeps its keys.
Good: `const routes = { home: "/" } satisfies Record<string, string>;`
Bad: `const routes: Record<string, string> = { home: "/" };` and later `routes.hmoe`.

### BP-TYPESCRIPT-020 Do not expect tsc to rewrite paths
`paths` only helps the type check. `tsc` leaves the alias in the output, and Node.js does not read `tsconfig.json`. Use the `imports` field of `package.json`, or a bundler that resolves the same aliases.
Good: `"imports": { "#db/*": "./dist/db/*" }` in `package.json`
Bad: `"paths": { "@app/*": ["./src/*"] }` in a service that runs `node dist/main.js`.

### BP-TYPESCRIPT-021 Run the type check in CI
Node.js, tsx, esbuild, SWC, Vite and Vitest remove types without a full check. Run `tsc` in CI for source and tests. It writes `.js` files also when it reports errors, so keep its exit code. Set `isolatedModules` when another tool compiles the files one by one.
Good: `tsc -p tsconfig.json --noEmit && vite build`
Bad: a pipeline with only `vite build` and `vitest run`.

### BP-TYPESCRIPT-022 Check project references with tsc -b
A root config with `"files": []` and `references` holds no files. `tsc --noEmit` on it checks nothing and succeeds. Use `tsc -b`.
Good: `"typecheck": "tsc -b"`
Bad: `"typecheck": "tsc --noEmit"` next to such a root config.

### BP-TYPESCRIPT-023 Match lib and @types/node to the runtime
Types add no code to the output. A `lib` or `@types/node` that is newer than the oldest runtime lets a missing API compile and fail in production. Do not add `dom` to server code.
Good: `"lib": ["es2024"]` and `@types/node` 24 for Node.js 24.
Bad: `"lib": ["esnext", "dom"]` in a Node.js 22 service.

### BP-TYPESCRIPT-024 Make type guards check what they claim
The compiler trusts a written `value is T`, so a weak check is a hidden cast. Check all that the type promises or use a schema. For simple filters, let TypeScript infer the guard.
Good: `items.filter((x) => x !== undefined)`
Bad: `const isUser = (v: unknown): v is User => typeof v === "object";`

### BP-TYPESCRIPT-025 Declare callbacks as function properties
Parameters of method syntax are checked loosely, also with `strict`. A handler that accepts only a narrower type is accepted and can fail at run time. Lint rule: `method-signature-style`.
Good: `interface Sink { on: (event: AppEvent) => void }`
Bad: `interface Sink { on(event: AppEvent): void }`

### BP-TYPESCRIPT-026 Be careful with Omit
On a union, `Omit` keeps only the common keys, so the fields of each member are lost. `Omit` also accepts a key that does not exist, so a renamed property is no longer removed.
Good: `type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;`
Bad: `type NewShape = Omit<Circle | Square, "id">;`

### BP-TYPESCRIPT-027 Do not rely on types to remove fields
An object with more properties can be assigned to a smaller type. The extra fields, such as a password hash, stay in the object that you send or save. Copy only the needed fields, or parse with a schema that drops unknown keys.
Good: `res.json({ id: user.id, name: user.name });`
Bad: `const dto: Omit<User, "passwordHash"> = user; res.json(dto);`

### BP-TYPESCRIPT-028 Do not declare a module without types
For a package without types, `declare module "x";` makes everything from it `any`. Install its types, or declare the members that you use.
Good: `declare module "legacy-lib" { export function parse(text: string): unknown; }`
Bad: `declare module "legacy-lib";`

### BP-TYPESCRIPT-029 Keep your own types in .ts files
`skipLibCheck` skips every `.d.ts` file, also your own. A wrong or unknown type name in such a file gives no error and can become `any`.
Good: `export type Order = { id: OrderId };` in `order.ts`
Bad: hand-written shared types in `types.d.ts` with `"skipLibCheck": true`.

### BP-TYPESCRIPT-030 Use declare to narrow an inherited field
With `useDefineForClassFields`, on by default from `target` `es2022`, a class field without a value is set to `undefined`. In a subclass it overwrites what the base constructor assigned, for example loaded model data. Use `declare` for a type-only field.
Good: `class User extends Model { declare name: string; }`
Bad: `class User extends Model { name!: string; }`

### BP-TYPESCRIPT-031 Do not fix byte array types with .buffer
A `Uint8Array` or a Node.js `Buffer` is not an `ArrayBuffer`. Its `.buffer` can hold more bytes than the view, such as other data from a shared pool. Copy the view, or keep the view type.
Good: `const body: ArrayBuffer = new Uint8Array(buf).buffer;`
Bad: `const body = buf.buffer as ArrayBuffer;`

### BP-TYPESCRIPT-032 Check a property again after await
The compiler keeps the narrowing of a property after a function call or an `await`, also when other code can change the property in between. Check it again.
Good: `await start(); if (this.conn) this.conn.send();`
Bad: `if (this.conn) { await start(); this.conn.send(); }`

### BP-TYPESCRIPT-033 Do not lose promises in void callbacks
A function type that returns `void` accepts an `async` function, so the compiler does not report the lost promise in event listeners, timers or `forEach`. Handle the error inside the callback.
Good: `bus.on("job", (job) => { run(job).catch(report); });`
Bad: `bus.on("job", async (job) => { await run(job); });`

### BP-TYPESCRIPT-034 Check the paths in a shared tsconfig
A relative path in an extended config starts at the folder of the file that contains it. Set `rootDir`, `outDir` and `include` in each package, or use `${configDir}` in the base.
Good: `"outDir": "${configDir}/dist"` in `tsconfig.base.json`
Bad: `"outDir": "dist"` in `tsconfig.base.json` at the repository root.

## Change log

- 2026-10-31: first version from the public TypeScript documentation.
- 2026-11-22: fact check. Rules 006, 011, 013 and 014 are softer or more exact. The Bad example of rule 002 is valid code now.
- 2026-11-22: second fact check. Rule 009 says that an enum is a style choice when the project compiles. Rule 012 starts with the recommended presets. Rule 013 says how Vitest checks type tests.
- 2026-11-22: rules 015 to 019 moved here from 5.9 (old IDs BP-TYPESCRIPT-5.9-001 to 005), because they are true for 5.9, 6.0 and 7.0 and the engine reads only one line file.
- 2026-11-28: third fact check. All rules are true for 5.9, 6.0 and 7.0. Rule 015 now lists all constructs that `erasableSyntaxOnly` rejects.
- 2027-01-02: review with the compilers 5.9.3 to 7.1.2. Removed 006 and 011 (team style) and 019 (covered by the JavaScript rules). Rules 003, 007, 008, 009, 010, 012, 013, 014, 017 and 018 are sharper. Rule 017 no longer says that the module setting fixes the target. Added 020 to 032.
- 2027-01-02: BP-TYPESCRIPT-010 is now BP-TYPESCRIPT-033, because its topic is not the topic of the released rule.
- 2027-01-02: BP-TYPESCRIPT-014 is now BP-TYPESCRIPT-034, because its topic is not the topic of the released rule.
