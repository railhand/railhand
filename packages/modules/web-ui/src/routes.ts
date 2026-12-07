import { actOnIssue, addIssue, getFailure, getStatus, listFailures, listIssues, setKillSwitch, type ApiCall } from './api.ts';
import { sendJson } from './headers.ts';
import { generateSection, listSettings, openSection, runSectionAction, saveSection } from './settings-api.ts';

/** One API route. `post` routes need the origin check and the CSRF token. */
export interface ApiRoute {
  method: 'GET' | 'POST';
  pattern: RegExp;
  handler(call: ApiCall): Promise<void>;
}

function logout({ res, session, env }: ApiCall): Promise<void> {
  const setCookie = env.sessions.end(session);
  env.audit({ action: 'logout', user: session.user, ok: true });
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': setCookie });
  return Promise.resolve();
}

/** The routes of the API (AC-1701.1). A `/api/` path that is not here is a 404. */
export const API_ROUTES: readonly ApiRoute[] = [
  { method: 'GET', pattern: /^\/api\/status$/, handler: getStatus },
  { method: 'GET', pattern: /^\/api\/issues$/, handler: listIssues },
  { method: 'POST', pattern: /^\/api\/issues$/, handler: addIssue },
  { method: 'POST', pattern: /^\/api\/issues\/([^/]+)\/([^/]+)$/, handler: actOnIssue },
  { method: 'POST', pattern: /^\/api\/kill-switch$/, handler: setKillSwitch },
  { method: 'GET', pattern: /^\/api\/failures$/, handler: listFailures },
  { method: 'GET', pattern: /^\/api\/failures\/([^/]+)$/, handler: getFailure },
  { method: 'GET', pattern: /^\/api\/settings$/, handler: listSettings },
  { method: 'POST', pattern: /^\/api\/settings\/([^/]+)\/open$/, handler: openSection },
  { method: 'POST', pattern: /^\/api\/settings\/([^/]+)\/actions\/([^/]+)$/, handler: runSectionAction },
  { method: 'POST', pattern: /^\/api\/settings\/([^/]+)\/generate$/, handler: generateSection },
  { method: 'POST', pattern: /^\/api\/settings\/([^/]+)\/save$/, handler: saveSection },
  { method: 'POST', pattern: /^\/logout$/, handler: logout },
];

/** The result of a route lookup. */
export type RouteMatch = { route: ApiRoute; params: string[] } | { allow: string[] } | undefined;

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return '\u0000';
  }
}

/** Finds the route of a method and path. When the path exists with other methods, the result lists them. */
export function matchRoute(method: string, pathname: string): RouteMatch {
  const allow: string[] = [];
  for (const route of API_ROUTES) {
    const match = route.pattern.exec(pathname);
    if (match === null) continue;
    if (route.method === method) return { route, params: match.slice(1).map(decode) };
    allow.push(route.method);
  }
  return allow.length > 0 ? { allow } : undefined;
}
