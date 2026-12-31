---
technology: nodejs
updated: "2027-01-02"
---
# Node.js: common rules

## Rules

### BP-NODEJS-001 Exit after an uncaught error
A handler for `uncaughtException` or `unhandledRejection` replaces the default crash, so the process continues in an unknown state. Exit with a code other than 0, or only log with `uncaughtExceptionMonitor`.
Good: `process.on('uncaughtExceptionMonitor', (err) => logger.fatal(err));`
Bad: `process.on('unhandledRejection', (reason) => console.log(reason));`

### BP-NODEJS-002 End the process after SIGTERM
A `SIGTERM` listener removes the default exit. Stop new work, close servers and pools, and set a deadline, because one open handle keeps the process alive until `SIGKILL`.
Good: `process.once('SIGTERM', () => { setTimeout(() => process.exit(1), 10_000).unref(); server.close(() => db.end()); });`
Bad: `process.on('SIGTERM', () => logger.info('stopping'));`

### BP-NODEJS-003 Start node directly in a container
`npm start` can swallow `SIGTERM`, so the app does not get it. Run `node` in the exec form of `CMD`. An init process such as `tini` also helps, because Node.js is not made to run as PID 1.
Good: `CMD ["node", "dist/server.js"]`
Bad: `CMD ["npm", "start"]`

### BP-NODEJS-004 Do not cut output with process.exit
`process.exit()` ends the process before pending writes to pipes finish. At the end of a normal run or a CLI error, set `process.exitCode` and let the process end.
Good: `process.exitCode = 1; return;`
Bad: `process.stdout.write(report); process.exit(1);`

### BP-NODEJS-005 Listen for error events
An `'error'` event without a listener is thrown and ends the process. Add a listener to each socket, client, stream and child process. An `async` listener must catch its own errors.
Good: `redis.on('error', (err) => logger.error(err));`
Bad: `spawn('worker').on('exit', done);`

### BP-NODEJS-006 Connect streams with pipeline
`.pipe()` does not forward errors or close the destination on an error. A loop that ignores `false` from `write()` buffers data without limit. Use `pipeline` from `node:stream/promises`.
Good: `await pipeline(createReadStream(file), createGzip(), res);`
Bad: `createReadStream(file).pipe(createGzip()).pipe(res);`

### BP-NODEJS-007 Do not block the event loop in a server
One long synchronous call stops all requests. Use the async file, crypto and zlib functions, and move heavy CPU work to a worker thread.
Good: `const key = await promisify(scrypt)(password, salt, 64);`
Bad: `const key = scryptSync(password, salt, 64);` in a request handler.

### BP-NODEJS-008 Do not keep request data in module variables
Requests run interleaved, so after an `await` a module variable can hold the data of another user. Pass the value as an argument or use `AsyncLocalStorage.run`.
Good: `context.run({ userId }, () => handle(req, res));`
Bad: `currentUser = req.user; await save(); audit(currentUser);`

### BP-NODEJS-009 Keep idle connections longer than the proxy does
The server closes an idle keep-alive connection after about 5 seconds. A load balancer with a longer idle timeout can then use a closed connection and return 502. Set `keepAliveTimeout` above the timeout of the proxy.
Good: `server.keepAliveTimeout = 65_000;` behind a proxy with 60 seconds.
Bad: the default value behind the same proxy.

### BP-NODEJS-010 Limit the data that you buffer
A client or a remote service can send more data than the memory holds. Set a body limit in the parser, or count the bytes while you read, because the length header can be missing.
Good: `size += chunk.length; if (size > MAX_BYTES) throw new PayloadTooLarge(); chunks.push(chunk);`
Bad: `for await (const chunk of req) chunks.push(chunk);`

### BP-NODEJS-011 Read or cancel each fetch body
An unread body keeps its connection busy until garbage collection, so the pool can run out of connections. Check error paths.
Good: `if (!res.ok) { await res.body?.cancel(); throw new HttpError(res.status); }`
Bad: `if (!res.ok) throw new HttpError(res.status);`

### BP-NODEJS-012 Stop http requests after a timeout
The `timeout` option of `http.request` only emits `'timeout'` and does not stop the request. Pass an abort signal, or call `req.destroy()` in the handler.
Good: `http.get(url, { signal: AbortSignal.timeout(5000) }, onResponse);`
Bad: `http.get(url, { timeout: 5000 }, onResponse);`

### BP-NODEJS-013 Do not disable TLS verification
`rejectUnauthorized: false` and `NODE_TLS_REJECT_UNAUTHORIZED=0` accept any certificate, so an attacker can read and change the traffic. Add the private CA instead.
Good: `NODE_EXTRA_CA_CERTS=/etc/ssl/yourcompany-ca.pem`
Bad: `new https.Agent({ rejectUnauthorized: false })`

### BP-NODEJS-014 Run programs without a shell
`exec` and `shell: true` let input add commands. Use `execFile` or `spawn` with an array, and put `--` before input values where the program supports it. Pass a small `env`, because by default the child gets all secrets.
Good: `execFile('git', ['clone', '--', url, dir], { env: { PATH: process.env.PATH } });`
Bad: `exec('git clone ' + url);`

### BP-NODEJS-015 Keep file paths inside the base folder
`join` and `resolve` accept `..` from input. Check the result with `relative`, because `startsWith(root)` also accepts a sibling such as `data-old`. If the folder has symbolic links, compare real paths.
Good: `const rel = relative(root, resolve(root, name)); if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error('bad path');`
Bad: `await readFile(join(root, req.params.name));`

### BP-NODEJS-016 Replace important files with rename
`writeFile` empties the file first, so a crash or a full disk leaves a partial file. Write a temporary file in the same folder, then `rename` it over the old one.
Good: `await writeFile(tmp, data, { flush: true }); await rename(tmp, path);`
Bad: `await writeFile('state.json', JSON.stringify(state));`

### BP-NODEJS-017 Compare secrets in constant time
`===` on a signature or token can leak it through timing. Use `timingSafeEqual` and check the byte length first, because it throws when the lengths differ.
Good: `a.length === b.length && timingSafeEqual(a, b)`
Bad: `if (signature === expectedSignature) accept();`

### BP-NODEJS-018 Set the tag length for GCM
Without `authTagLength`, Node.js 22 and 24 accept a short authentication tag, which is much easier to forge.
Good: `createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });`
Bad: `createDecipheriv('aes-256-gcm', key, iv);`

### BP-NODEJS-019 Do not use URL.pathname as a file path
`pathname` keeps `%20` for a space and gives `/C:/...` on Windows. Pass the URL object to `fs`, or use `fileURLToPath` or `import.meta.dirname`.
Good: `await readFile(new URL('./schema.sql', import.meta.url));`
Bad: `await readFile(new URL('./schema.sql', import.meta.url).pathname);`

### BP-NODEJS-020 Parse environment values at start
A value of `process.env` is a string or `undefined`, so `"false"` and `"0"` are truthy. Read and validate the settings once at start, and fail with a clear message.
Good: `const debug = process.env.DEBUG === 'true';`
Bad: `if (process.env.DEBUG) enableDebug();`

### BP-NODEJS-021 Install exactly the lockfile in CI and images
Commit the lockfile of one package manager. Use `npm ci`, `pnpm install --frozen-lockfile` or `yarn install --immutable`, so a build cannot change the resolved versions.
Good: `RUN npm ci`
Bad: `RUN npm install`

### BP-NODEJS-022 Declare each runtime import in dependencies
An import of a dev dependency, or of a package that only another package installs, works on a developer machine and can fail in production or after an update.
Good: `"dependencies": { "zod": "^4.0.0" }` for `import { z } from 'zod'`.
Bad: `zod` only in `devDependencies` and imported by `src/server.ts`.

### BP-NODEJS-023 Allow install scripts only for reviewed packages
Install scripts run code on developer and CI machines. List trusted packages in `allowScripts` (npm 11.16 or newer, with `strict-allow-scripts=true` on npm 11), `allowBuilds` (pnpm) or `dependenciesMeta` (Yarn). Do not allow all.
Good: `allowBuilds: { esbuild: true }` in `pnpm-workspace.yaml`
Bad: `dangerouslyAllowAllBuilds: true`, `dangerously-allow-all-scripts=true` or `enableScripts: true`.

### BP-NODEJS-024 Set a minimum age for new releases
Many malicious releases are removed soon after publishing, and npm has no minimum age by default. Check the units: npm `min-release-age` is days (11.10 or newer), pnpm `minimumReleaseAge` is minutes, Yarn `npmMinimalAgeGate` takes a value such as `3d`.
Good: `minimumReleaseAge: 4320` for three days in pnpm.
Bad: `minimumReleaseAge: 3` in pnpm, which is three minutes.

### BP-NODEJS-025 Keep registry tokens out of git and images
Never commit a token value. Current pnpm ignores `${...}` credentials in the project `.npmrc`, so with pnpm put them in a user or CI config. In Docker pass a config with a token as a build secret, because a copied file stays in an image layer.
Good: `RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci`
Bad: `//npm.yourcompany.example/:_authToken=npm_abc123` in a committed `.npmrc`.

### BP-NODEJS-026 Bind private scopes to your registry
Without a scope setting, `@yourcompany/auth` can come from the public registry, where another person may own that name. Set the registry of each private scope in the committed project config.
Good: `@yourcompany:registry=` with the internal registry in the project `.npmrc`.
Bad: the private registry set only in the user config of one developer.

### BP-NODEJS-027 Do not let npx download unknown packages
In CI or without a terminal, `npx` assumes `--yes` and downloads a package that is not installed, so a typo runs unknown code. Run a declared dependency with `npx --no`, or pin an exact version.
Good: `npx --no -- eslint .`
Bad: `npx -y some-tool@latest` in CI.

### BP-NODEJS-028 Publish only built files
Without a `files` list a package can contain secrets and local files. Check with `npm pack --dry-run`. Ship JavaScript, because Node.js does not strip types inside `node_modules`.
Good: `"files": ["dist"], "exports": "./dist/index.js"`
Bad: `"exports": "./src/index.ts"` and no `files` list.

### BP-NODEJS-029 Publish with trusted publishing
Publish from CI with OIDC and not with a stored npm token, which can leak. This needs npm 11.5.1 and Node.js 22.14 or newer.
Good: `permissions: { id-token: write }` and `npm publish`
Bad: `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`

### BP-NODEJS-030 Use strict assertions in tests
In `node:assert`, `equal` and `deepEqual` compare loosely, so a wrong type passes. Import `node:assert/strict`.
Good: `import assert from 'node:assert/strict';`
Bad: `import assert from 'node:assert'; assert.equal(total, '10');`

### BP-NODEJS-031 Create mocks with the test context
Mocks from `t.mock` are restored when the test ends. Mocks from the global `mock` object stay and can change later tests.
Good: `t.mock.method(Date, 'now', () => 0);`
Bad: `mock.method(Date, 'now', () => 0);` without `mock.restoreAll()`.

### BP-NODEJS-032 Put pnpm settings in pnpm-workspace.yaml
pnpm 11 and newer ignore the `pnpm` field of `package.json` and read only auth, registry and network settings from `.npmrc`. Overrides or safety settings left there have no effect.
Good: `overrides:` in `pnpm-workspace.yaml`
Bad: `"pnpm": { "overrides": { "semver": "^7.5.2" } }` in `package.json`

## Change log

- 2027-01-02: first version.
