---
technology: typescript
updated: "2026-11-28"
---
# TypeScript: common rules

## Rules

### BP-TYPESCRIPT-001 Turn on strict mode
Use `"strict": true` and add `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` for new code.
Good: `"strict": true, "noUncheckedIndexedAccess": true`
Bad: `"strict": false`

### BP-TYPESCRIPT-002 Do not use any
Use `unknown` for values of unknown type and narrow them. Use generics when the type depends on the input.
Good: `function parse(text: string): unknown { return JSON.parse(text); }`
Bad: `function parse(text: string): any { return JSON.parse(text); }`

### BP-TYPESCRIPT-003 Avoid type assertions and non-null assertions
Use type guards, `in` checks, discriminated unions and `satisfies`. Do not use `as` to silence the compiler or `!` to skip a null check.
Good: `if (typeof value === "string") { use(value); }`
Bad: `const user = data as User;` on unchecked data.

### BP-TYPESCRIPT-004 Validate data at the border
Types are removed at runtime. Parse HTTP bodies, files and environment values with a schema library (for example zod) and infer the type from the schema.
Good: `const User = z.object({ id: z.string() }); type User = z.infer<typeof User>;`
Bad: `const user: User = await response.json();`

### BP-TYPESCRIPT-005 Model states with discriminated unions
Use a literal `kind` field and an exhaustive `switch` with a `never` check at the end.
Good: `default: return assertNever(state);`
Bad: one interface with many optional fields.

### BP-TYPESCRIPT-006 Use one style for object shapes
The TypeScript handbook says that `interface` and `type` are both fine for most objects, so this is a team choice. Prefer `interface` for object shapes and `type` for unions, tuples and mapped types. Make the choice checkable with the typescript-eslint rule `consistent-type-definitions`.
Good: `interface Order { id: string }` and `type Result = Ok | Failed`
Bad: `interface` for some object shapes and `type` for others in the same project, with no lint rule.

### BP-TYPESCRIPT-007 Use readonly and immutable data
Mark properties and arrays `readonly` when they must not change. Use `as const` for fixed values.
Good: `const STATUSES = ["open", "closed"] as const;`
Bad: `const STATUSES = ["open", "closed"];` and a union written by hand.

### BP-TYPESCRIPT-008 Use import type and verbatimModuleSyntax
Write `import type` for types. Set `verbatimModuleSyntax` so that imports stay as written and the output is predictable.
Good: `import type { Order } from "./order.ts";`
Bad: `import { Order } from "./order";` when `Order` is only a type.

### BP-TYPESCRIPT-009 Do not use enum when a union is enough
Prefer string literal unions or `as const` objects. An enum creates runtime code, so it does not work when Node.js runs `.ts` files by type stripping. In a project that always compiles with `tsc` or a bundler, an enum is a style choice and not a defect.
Good: `type Color = "red" | "green";`
Bad: `enum Color { Red, Green }`

### BP-TYPESCRIPT-010 Handle promises and errors with types in mind
Await every promise. Type a `catch` variable as `unknown` (`useUnknownInCatchVariables` is part of `strict`) and narrow it before you use it. Use a result type for expected errors.
Good: `catch (error) { if (error instanceof Error) log(error.message); }`
Bad: `catch (error: any) { log(error.message); }`

### BP-TYPESCRIPT-011 Prefer built-in utility types to custom conditional types
Use `Pick`, `Omit`, `Partial`, `Record` and `ReturnType` for simple needs. When a custom conditional type is really needed, add a short comment and a type test for it, so that a reviewer can check what it does.
Good: `type Draft = Partial<Pick<Order, "note" | "tags">>;`
Bad: a long custom conditional type with no comment and no type test, where `Pick` and `Omit` are enough.

### BP-TYPESCRIPT-012 Use ESLint with typescript-eslint
Use typed linting. Start with the presets `recommendedTypeChecked` and `stylisticTypeChecked`. Use `strictTypeChecked` when most of the team knows the rules well, and expect its rules to change in minor versions. Keep `no-floating-promises`, `no-explicit-any` and the `no-unsafe-*` rules on.
Good: lint errors fail the build.
Bad: disable a rule for the whole file.

### BP-TYPESCRIPT-013 Test types and code
Use `node:test`, Vitest or Jest and test public behavior. For important public types, add type tests. `expectTypeOf` comes from Vitest (or the `expect-type` package) and does nothing at run time. Put it in a type test file (`*.test-d.ts` in Vitest) and run the Vitest type check, which calls `tsc`. Without that step nothing checks the types. With `node:test` or Jest, use a `// @ts-expect-error` line that `tsc` checks.
Good: `expectTypeOf(toNumber("1")).toEqualTypeOf<number>()`
Bad: a public type with no type test, and tests that only check that the code compiles.

### BP-TYPESCRIPT-014 Keep one tsconfig base and project references for big repos
Share a base `tsconfig`. Use `composite` and project references for packages that depend on each other. In each package config that writes output, set `rootDir`, `outDir` and the list of `types`. A path in an extended base config is relative to the base file, so set `rootDir` and `outDir` in the package config. A config that only checks types (`noEmit`) needs no `outDir`.
Good: `"extends": "../../tsconfig.base.json"` with `"rootDir": "src", "outDir": "dist"` in the package
Bad: a copy of all options in every package.

### BP-TYPESCRIPT-015 Use erasableSyntaxOnly for code that runs with type stripping
Node.js can run TypeScript files by removing types. This only works for erasable syntax. Set `erasableSyntaxOnly` so that enums, namespaces with runtime code, parameter properties, `import x = require()` aliases, `export =` assignments and angle bracket type assertions are errors. Node.js 26 has no flag that transforms such code, and Node.js does not read `tsconfig.json`.
Good: `"erasableSyntaxOnly": true`
Bad: `class A { constructor(private name: string) {} }` in a type-stripping project.

### BP-TYPESCRIPT-016 Rewrite relative import extensions
When the source runs directly as `.ts` (type stripping in Node.js), write `.ts` in relative imports. Set `rewriteRelativeImportExtensions` when the build must also emit `.js` files. The option rewrites relative paths only. A config that only checks types (`noEmit`) can use `allowImportingTsExtensions` instead. In a project that always compiles first, `.js` in imports is also valid under `nodenext`.
Good: `import { run } from "./run.ts";` with `"rewriteRelativeImportExtensions": true`
Bad: `import { run } from "./run.js";` in code that Node.js runs directly as `.ts`, because only `run.ts` exists.

### BP-TYPESCRIPT-017 Use the node20 or nodenext module setting for Node.js
Use `"nodenext"` to follow the current Node.js rules. It implies the floating target `esnext`, and its behavior can change with new TypeScript releases. Use `"node20"` for a fixed model that does not change (it implies target `es2023`). Set `target` yourself when your oldest runtime lacks newer features. Do not use `commonjs` for new ESM projects.
Good: `"module": "nodenext"`
Bad: `"module": "commonjs"` with `"type": "module"` in `package.json`.

### BP-TYPESCRIPT-018 Use satisfies and const type parameters
`satisfies` checks a value without widening its type. `const T` type parameters keep literal types of arguments.
Good: `const routes = { home: "/" } satisfies Record<string, string>;`
Bad: `const routes: Record<string, string> = { home: "/" };` that loses the keys.

### BP-TYPESCRIPT-019 Use using for resources when the target supports it
`using` and `await using` dispose resources at the end of a scope. Node.js 24 and newer run them natively. For an older runtime, TypeScript emits helper code when the target is lower, and the runtime must have `Symbol.dispose`. Check the runtime and the `lib` setting first.
Good: `await using conn = await pool.connect();`
Bad: a connection that is closed in only one branch of a `finally` block.

## Change log

- 2026-10-31: first version from the public TypeScript documentation.
- 2026-11-22: fact check. Rules 006, 011, 013 and 014 are softer or more exact. The Bad example of rule 002 is valid code now.
- 2026-11-22: second fact check. Rule 009 says that an enum is a style choice when the project compiles. Rule 012 starts with the recommended presets. Rule 013 says how Vitest checks type tests.
- 2026-11-22: rules 015 to 019 moved here from 5.9 (old IDs BP-TYPESCRIPT-5.9-001 to 005), because they are true for 5.9, 6.0 and 7.0 and the engine reads only one line file.
- 2026-11-28: third fact check. All rules are true for 5.9, 6.0 and 7.0. Rule 015 now lists all constructs that `erasableSyntaxOnly` rejects.
