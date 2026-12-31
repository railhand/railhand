import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoDir = join(packageDir, '..', '..');
const dockerfile = readFileSync(join(packageDir, 'Dockerfile'), 'utf8');
const readme = readFileSync(join(packageDir, 'README.md'), 'utf8');

/** The Dockerfile without comment lines and with line continuations joined, so one instruction is one line. */
const instructions = dockerfile
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('#'))
  .join('\n')
  .replace(/\\\n\s*/g, ' ')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '');

function find(prefix: string): string[] {
  return instructions.filter((line) => line.startsWith(`${prefix} `));
}

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
}

interface Job {
  needs?: string | string[];
  uses?: string;
  secrets?: string;
  environment?: string;
  permissions?: Record<string, string>;
  steps?: Step[];
}

interface Workflow {
  on: Record<string, unknown>;
  jobs: Record<string, Job>;
}

function workflow(name: string): Workflow {
  return parse(readFileSync(join(repoDir, '.github', 'workflows', name), 'utf8')) as Workflow;
}

function needsOf(job: Job | undefined): string[] {
  return [job?.needs ?? []].flat();
}

test('TC-1004 every stage of the Dockerfile starts from node:26-bookworm-slim', () => {
  const stages = find('FROM');
  assert.equal(stages.length, 3);
  for (const stage of stages) assert.match(stage, /^FROM node:26-bookworm-slim( AS \w+)?$/);
});

test('TC-1004 gitleaks comes from build arguments, is checked with sha256sum and an empty checksum stops the build', () => {
  const text = instructions.join('\n');
  assert.match(text, /^ARG GITLEAKS_VERSION=\d+\.\d+\.\d+$/m);
  assert.match(text, /^ARG GITLEAKS_SHA256=$/m);
  assert.match(text, /if \[ -z "\$\{GITLEAKS_SHA256\}" \]; then\s+echo "ERROR: [^"]*GITLEAKS_SHA256 is empty[^"]*" >&2;\s+exit 1;\s+fi/);
  assert.match(text, /sha256sum -c -/);
  assert.ok(text.indexOf('-z "${GITLEAKS_SHA256}"') < text.indexOf('curl -fsSL'), 'the empty check must come before the download');
  assert.match(text, /apt-get install -y --no-install-recommends git ca-certificates/);
});

test('TC-1004 the packages are installed with npm ci --omit=dev --ignore-scripts', () => {
  assert.ok(find('RUN').some((line) => line.includes('npm ci --omit=dev --ignore-scripts')));
});

test('TC-1004 the image runs as user orch with UID 10001, has /app, /app/plugins and the volume /data', () => {
  const text = instructions.join('\n');
  assert.match(text, /useradd --uid 10001/);
  assert.match(text, /^USER 10001:10001$/m);
  assert.match(text, /\/app\/plugins/);
  assert.match(text, /^VOLUME \["\/data"\]$/m);
  assert.match(text, /^WORKDIR \/app$/m);
});

test('TC-1004 the entry point is railhand serve, the mode is service, the work folder is /data/work and a health check runs railhand health', () => {
  assert.deepEqual(find('ENTRYPOINT'), ['ENTRYPOINT ["railhand"]']);
  assert.deepEqual(find('CMD'), ['CMD ["serve"]']);
  const env = find('ENV').join(' ');
  assert.match(env, /RAILHAND__MODE=service/);
  assert.match(env, /RAILHAND__WORK_DIR=\/data\/work/);
  assert.match(env, /RAILHAND__PLUGINS__DIR=\/app\/plugins/);
  assert.ok(find('HEALTHCHECK').some((line) => line.endsWith('CMD ["railhand", "health"]')));
});

test('TC-1004 the image has no secret, no agent CLI and no language toolchain', () => {
  const text = instructions.join('\n');
  assert.doesNotMatch(find('ENV').join(' '), /TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE/i);
  assert.doesNotMatch(text, /\bARG \w*(TOKEN|SECRET|PASSWORD)/i);
  assert.doesNotMatch(text, /openjdk|maven|gradle-\d|claude-code|golang|python3/i);
  assert.doesNotMatch(text, /\bADD\b/);
});

test('TC-1004 .dockerignore keeps secrets, keys and node_modules out of the build', () => {
  const lines = readFileSync(join(packageDir, '.dockerignore'), 'utf8').split('\n');
  for (const entry of ['**/node_modules', '**/.git', '**/.env', '**/*.pem', '**/*.key']) assert.ok(lines.includes(entry), entry);
  assert.ok(!lines.includes('tarballs'), 'the build needs the tarballs folder');
});

test('TC-1004 the CI job docker builds the image with the docker smoke script and never pushes', () => {
  const ci = workflow('ci.yml');
  const steps = ci.jobs.docker?.steps ?? [];
  assert.ok(steps.some((step) => step.run === 'npm run build'));
  assert.ok(steps.some((step) => step.run === 'npm run docker:smoke'));
  assert.ok(!steps.some((step) => /docker (push|login)|docker\/login-action/.test(`${step.run ?? ''}${step.uses ?? ''}`)));
  assert.ok('workflow_call' in ci.on, 'the release workflow calls ci.yml');
});

test('TC-1005 the release workflow runs only for the tags v*, and its jobs need the CI jobs', () => {
  const release = workflow('release.yml');
  assert.deepEqual(release.on, { push: { tags: ['v*'] } });
  assert.equal(release.jobs.ci?.uses, './.github/workflows/ci.yml');
  assert.equal(release.jobs.ci.secrets, 'inherit');
  assert.deepEqual(needsOf(release.jobs.ci), ['guard']);
  for (const name of ['publish-npm', 'publish-image']) assert.ok(needsOf(release.jobs[name]).includes('ci'), name);
  assert.ok(needsOf(release.jobs['publish-image']).includes('publish-npm'));
});

test('TC-1005 the guard checks that the tag is on main and that it matches the package versions', () => {
  const guard = (workflow('release.yml').jobs.guard?.steps ?? []).map((step) => step.run ?? '').join('\n');
  assert.match(guard, /merge-base --is-ancestor "\$GITHUB_SHA" origin\/main/);
  assert.match(guard, /npm pkg get version --workspaces/);
});

test('TC-1005 npm publish uses provenance and trusted publishing, and only that job may write the id token', () => {
  const jobs = workflow('release.yml').jobs;
  const steps = jobs['publish-npm']?.steps ?? [];
  const publish = steps.map((step) => step.run ?? '').join('\n');
  assert.match(publish, /npm publish --workspaces --provenance --access public/);
  // With `registry-url`, setup-node writes an auth token line to `.npmrc`. Trusted publishing needs no such line.
  assert.ok(!steps.some((step) => step.with?.['registry-url'] !== undefined), 'setup-node writes no token line');
  assert.equal(jobs['publish-npm']?.permissions?.['id-token'], 'write');
  assert.equal(jobs['publish-image']?.permissions?.['id-token'], undefined);
  assert.equal(jobs['publish-image']?.permissions?.packages, 'write');
});

test('TC-1005 the image push targets GHCR with secrets by name only and guards against placeholders', () => {
  const text = readFileSync(join(repoDir, '.github', 'workflows', 'release.yml'), 'utf8');
  const secrets = [...text.matchAll(/\$\{\{\s*secrets\.(\w+)\s*\}\}/g)].map((match) => match[1]).sort();
  assert.deepEqual(secrets, ['GITHUB_TOKEN']);
  assert.doesNotMatch(text, /NPM_TOKEN|NODE_AUTH_TOKEN/);
  const job = workflow('release.yml').jobs['publish-image'] as Job & { env?: Record<string, string> };
  assert.deepEqual(job.env, { DOCKER_REGISTRY: 'ghcr.io', IMAGE_NAME: 'railhand/railhand' });
  const runs = (job.steps ?? []).map((step) => step.run ?? '').join('\n');
  assert.match(runs, /\*yourcompany\*\) echo "[^"]*"; exit 1/);
  assert.match(runs, /npm run docker:smoke|docker tag/);
});

test('TC-1005 a pre-release tag publishes with the npm tag next and pushes no latest image', () => {
  const jobs = workflow('release.yml').jobs;
  const script = (name: string): string => (jobs[name]?.steps ?? []).map((step) => step.run ?? '').join('\n');
  assert.match(script('publish-npm'), /dist_tag=latest\s+case "\$TAG_NAME" in \*-\*\) dist_tag=next ;; esac/);
  assert.match(script('publish-image'), /case "\$version" in\s+\*-\*\) ;;\s+\*\)\s+docker tag railhand:release "\$target:latest"/);
});

test('TC-1005 the publish jobs install no program with a floating version and run no install script', () => {
  const jobs = workflow('release.yml').jobs;
  for (const name of ['publish-npm', 'publish-image']) {
    const installs = (jobs[name]?.steps ?? []).flatMap((step) => (step.run ?? '').split('\n')).filter((line) => /\bnpm (install|i) /.test(line));
    // These jobs may publish, and the `min-release-age` of `.npmrc` does not count for a global install.
    for (const line of installs) assert.match(line.trim(), /^npm install --global --ignore-scripts npm@11\.\d+\.\d+$/, name);
    assert.equal(installs.length, 1, `${name} updates npm once`);
    const minor = Number(/npm@11\.(\d+)/.exec(installs[0] ?? '')?.[1]);
    assert.ok(minor >= 10, `${name}: the repository needs npm 11.10 or newer`);
  }
});

test('TC-1005 the README has the service mode section with the volume, the variables, the health check and a Kubernetes example', () => {
  assert.match(readme, /^## Docker image and service mode/m);
  for (const part of ['/data', 'RAILHAND__MODE', 'RAILHAND__WORK_DIR', 'RAILHAND__PLUGINS__DIR', 'railhand health', 'GITLEAKS_SHA256']) assert.ok(readme.includes(part), part);
  const yamlBlock = /```yaml\n(kind: Deployment[\s\S]*?)```/.exec(readme)?.[1];
  assert.ok(yamlBlock !== undefined, 'a Kubernetes example in a yaml block');
  const deployment = parse(yamlBlock) as {
    spec: { replicas: number; strategy: { type: string }; template: { spec: { terminationGracePeriodSeconds: number; securityContext: { runAsUser: number; fsGroup: number }; containers: { env: { name: string; valueFrom?: unknown }[]; livenessProbe: { exec: { command: string[] } }; readinessProbe: { exec: { command: string[] } } }[] } } };
  };
  assert.equal(deployment.spec.replicas, 1);
  assert.equal(deployment.spec.strategy.type, 'Recreate');
  assert.equal(deployment.spec.template.spec.terminationGracePeriodSeconds, 30);
  assert.equal(deployment.spec.template.spec.securityContext.runAsUser, 10001);
  assert.equal(deployment.spec.template.spec.securityContext.fsGroup, 10001);
  const container = deployment.spec.template.spec.containers[0];
  assert.deepEqual(container?.livenessProbe.exec.command, ['railhand', 'health']);
  assert.deepEqual(container.readinessProbe.exec.command, ['railhand', 'health']);
  assert.ok(container.env.some((entry) => entry.valueFrom !== undefined), 'secrets come from environment variables');
});

test('TC-1005 the README shows how a team adds its toolchains with its own FROM image', () => {
  assert.match(readme, /^### Add toolchains with your own image/m);
  assert.match(readme, /^FROM yourcompany\/railhand:/m);
});
