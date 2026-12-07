import type { WebBlock } from './config.ts';

/** The role of a logged-in user (AC-1705.3). A viewer reads, an operator changes stories, an admin also uses the kill switch. */
export type WebRole = 'viewer' | 'operator' | 'admin';

/** The actions that change something. The names are the names in the audit log. */
export type WebAction = 'add-issue' | 'issue-check' | 'issue-cancel' | 'issue-resume' | 'kill-switch-on' | 'kill-switch-off' | 'settings';

const ORDER: Record<WebRole, number> = { viewer: 0, operator: 1, admin: 2 };

/** The role that an action needs. */
function needed(action: WebAction): WebRole {
  return action === 'kill-switch-on' || action === 'kill-switch-off' || action === 'settings' ? 'admin' : 'operator';
}

/** The role of a user from the groups of the login method. Without `web.roles` each logged-in user is an admin, the page has no roles then. */
export function roleOf(groups: readonly string[], roles: WebBlock['roles']): WebRole {
  if (roles === undefined) return 'admin';
  if (roles.admin.some((group) => groups.includes(group))) return 'admin';
  if (roles.operator.some((group) => groups.includes(group))) return 'operator';
  return 'viewer';
}

/** True when the role may do the action. */
export function roleAllows(role: WebRole, action: WebAction): boolean {
  return ORDER[role] >= ORDER[needed(action)];
}
