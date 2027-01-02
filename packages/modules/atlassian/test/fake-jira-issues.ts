import type { FakeHttpRoute, RecordedRequest } from '@railhand/core-testkit';
import { notFound, ok, STATUSES, type FakeIssue, type FakeJira } from './fake-jira.ts';

const BASE = '/rest/api/3';
const object = (value: unknown): Record<string, unknown> => (value ?? {}) as Record<string, unknown>;
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

function search(fake: FakeJira, request: RecordedRequest): object {
  const jql = str(object(request.json).jql);
  const parent = /parent = "([^"]+)"/.exec(jql)?.[1];
  const label = /labels = "([^"]+)"/.exec(jql)?.[1];
  const noSubTasks = jql.includes('issuetype not in subTaskIssueTypes()');
  const found = [...fake.issues.values()].filter((issue) => (parent === undefined ? true : issue.parent === parent) && (label === undefined || issue.labels.includes(label)) && !(noSubTasks && issue.type.subtask));
  return { issues: found.map((issue) => fake.issueJson(issue)), isLast: true };
}

function create(fake: FakeJira, request: RecordedRequest): object {
  const body = object(request.json);
  const fields = object(body.fields);
  const parent = (fields.parent as { key?: string } | undefined)?.key;
  const project = str((fields.project as { key?: string } | undefined)?.key, 'PAY');
  const key = `${project}-${String(fake.counter + 1)}`;
  const issue = fake.addIssue({
    key,
    summary: str(fields.summary, key),
    description: fields.description,
    labels: (fields.labels as string[] | undefined) ?? [],
    type: { id: '10002', name: str((fields.issuetype as { name?: string } | undefined)?.name, 'Task'), subtask: parent !== undefined },
    ...(parent === undefined ? {} : { parent }),
  });
  for (const property of (body.properties as { key: string; value: unknown }[] | undefined) ?? []) issue.properties.set(property.key, property.value);
  return { id: issue.id, key, self: `${BASE}/issue/${key}` };
}

function update(fake: FakeJira, request: RecordedRequest): ReturnType<typeof ok> {
  const issue = fake.issueOf(request);
  if (issue === undefined) return notFound();
  const body = object(request.json);
  const fields = object(body.fields);
  if (typeof fields.summary === 'string') issue.summary = fields.summary;
  if (fields.description !== undefined) issue.description = fields.description;
  for (const step of (object(body.update).labels as { add?: string; remove?: string }[] | undefined) ?? []) {
    if (step.add !== undefined && !issue.labels.includes(step.add)) issue.labels.push(step.add);
    if (step.remove !== undefined) issue.labels = issue.labels.filter((label) => label !== step.remove);
  }
  return { status: 204 };
}

function transitions(fake: FakeJira, issue: FakeIssue): object {
  const names = fake.projectStatuses.filter((name) => name !== issue.status.name && !fake.blockedTargets.has(name));
  return { transitions: names.map((name) => ({ id: `t-${STATUSES[name] ?? '0'}`, name: `Go to ${name}`, to: { id: STATUSES[name] ?? '0', name } })) };
}

function changelogPage(fake: FakeJira, issue: FakeIssue, startAt: number): object {
  const entries = issue.changelog ?? [{ author: issue.changelogAdder ?? fake.accountId, from: '', to: 'railhand' }];
  const values = entries.slice(startAt, startAt + fake.pageSize).map((entry, index) => ({
    id: String(startAt + index + 1),
    author: { accountId: entry.author },
    created: '2026-10-28T09:30:00.000+0100',
    items: [{ field: 'labels', fromString: entry.from, toString: entry.to }],
  }));
  return { startAt, maxResults: fake.pageSize, total: entries.length, isLast: startAt + values.length >= entries.length, values };
}

export function jiraIssueRoutes(fake: FakeJira): FakeHttpRoute[] {
  const withIssue = (build: (issue: FakeIssue, request: RecordedRequest) => ReturnType<typeof ok>) => (request: RecordedRequest) => {
    const issue = fake.issueOf(request);
    return issue === undefined ? notFound() : build(issue, request);
  };
  return [
    { method: 'POST', path: `${BASE}/search/jql`, reply: (request) => ok(search(fake, request)) },
    { method: 'POST', path: `${BASE}/issue`, reply: (request) => ok(create(fake, request), 201) },
    { method: 'GET', path: `${BASE}/issue/:key`, reply: withIssue((issue) => ok(fake.issueJson(issue))) },
    { method: 'PUT', path: `${BASE}/issue/:key`, reply: (request) => update(fake, request) },
    {
      method: 'GET',
      path: `${BASE}/issue/:key/changelog`,
      reply: withIssue((issue, request) => ok(changelogPage(fake, issue, Number(request.query.startAt ?? 0)))),
    },
    { method: 'GET', path: `${BASE}/issue/:key/remotelink`, reply: withIssue(() => ok([])) },
    { method: 'GET', path: `${BASE}/issue/:key/transitions`, reply: withIssue((issue) => ok(transitions(fake, issue))) },
    {
      method: 'POST',
      path: `${BASE}/issue/:key/transitions`,
      reply: withIssue((issue, request) => {
        const id = str(object(object(request.json).transition).id).replace('t-', '');
        const name = Object.entries(STATUSES).find(([, value]) => value === id)?.[0];
        if (name !== undefined) fake.setStatus(issue.key, name);
        return { status: 204 };
      }),
    },
    { method: 'GET', path: `${BASE}/issue/:key/properties/:name`, reply: withIssue((issue, request) => (issue.properties.has(request.params.name ?? '') ? ok({ key: request.params.name, value: issue.properties.get(request.params.name ?? '') }) : notFound())) },
    {
      method: 'PUT',
      path: `${BASE}/issue/:key/properties/:name`,
      reply: (request) => {
        const issue = fake.issueOf(request) ?? fake.addIssue({ key: request.params.key ?? '', labels: ['railhand'], assignee: fake.accountId });
        issue.properties.set(request.params.name ?? '', request.json);
        return { status: 200 };
      },
    },
    ...fakeCommentsAndFiles(fake, withIssue),
  ];
}

function fakeCommentsAndFiles(fake: FakeJira, withIssue: (build: (issue: FakeIssue, request: RecordedRequest) => ReturnType<typeof ok>) => (request: RecordedRequest) => ReturnType<typeof ok>): FakeHttpRoute[] {
  return [
    {
      method: 'GET',
      path: `${BASE}/issue/:key/comment`,
      reply: withIssue((issue, request) => {
        const startAt = Number(request.query.startAt ?? 0);
        return ok({ startAt, maxResults: fake.pageSize, total: issue.comments.length, comments: issue.comments.slice(startAt, startAt + fake.pageSize) });
      }),
    },
    {
      method: 'POST',
      path: `${BASE}/issue/:key/comment`,
      reply: withIssue((issue, request) => {
        const comment = { id: String(fake.counter++), author: { accountId: fake.accountId, displayName: 'Jane Doe' }, body: object(request.json).body, created: '2026-10-28T10:00:00.000+0000' };
        issue.comments.push(comment);
        return ok(comment, 201);
      }),
    },
    {
      method: 'POST',
      path: `${BASE}/issue/:key/attachments`,
      reply: withIssue((issue, request) => {
        const filename = /filename="([^"]+)"/.exec(request.body)?.[1] ?? 'file';
        const content = request.body.split(/\r?\n\r?\n/)[1]?.split(/\r?\n--/)[0] ?? '';
        const file = { id: String(fake.counter++), filename, content };
        issue.attachments.push(file);
        return ok([{ id: file.id, filename }]);
      }),
    },
    {
      method: 'DELETE',
      path: `${BASE}/attachment/:id`,
      reply: (request) => {
        for (const issue of fake.issues.values()) issue.attachments = issue.attachments.filter((file) => file.id !== request.params.id);
        return { status: 204 };
      },
    },
    {
      method: 'GET',
      path: `${BASE}/attachment/content/:id`,
      reply: (request) => {
        const file = [...fake.issues.values()].flatMap((issue) => issue.attachments).find((entry) => entry.id === request.params.id);
        return file === undefined ? notFound() : { status: 200, body: file.content, headers: { 'content-type': 'text/plain' } };
      },
    },
    {
      method: 'POST',
      path: `${BASE}/issueLink`,
      reply: (request) => {
        const body = object(request.json);
        fake.links.push({ id: String(fake.counter++), blocked: (body.outwardIssue as { key: string }).key, blocker: (body.inwardIssue as { key: string }).key });
        return { status: 201 };
      },
    },
    {
      method: 'DELETE',
      path: `${BASE}/issueLink/:id`,
      reply: (request) => {
        const index = fake.links.findIndex((link) => link.id === request.params.id);
        if (index >= 0) fake.links.splice(index, 1);
        return { status: 204 };
      },
    },
    { method: 'GET', path: `${BASE}/project/:project/statuses`, reply: () => ok(projectStatuses(fake)) },
    {
      method: 'GET',
      path: `${BASE}/mypermissions`,
      reply: () => ok({ permissions: Object.fromEntries(['CREATE_ATTACHMENTS', 'LINK_ISSUES', 'DELETE_OWN_ATTACHMENTS', 'EDIT_ISSUES'].map((id) => [id, { havePermission: !fake.denied.has(id) }])) }),
    },
  ];
}

function projectStatuses(fake: FakeJira): object[] {
  const statuses = fake.projectStatuses.map((name) => ({ id: STATUSES[name] ?? '0', name }));
  return [
    { id: '10001', name: 'Story', subtask: false, statuses },
    { id: '10002', name: 'Sub-task', subtask: true, statuses },
  ];
}
