import type { AuthProvider, AuthStep, AuthUser } from '@railhand/core-api';

/**
 * The built-in login method `none`: everybody who reaches the server is the same local user.
 * The server allows it only in local mode on `127.0.0.1` (AC-1702.3).
 */
export class NoneAuthProvider implements AuthProvider {
  readonly id = 'none';
  readonly kind = 'none';
  readonly #user: AuthUser;

  constructor(userName = 'Local user') {
    this.#user = { id: 'local', name: userName, groups: [] };
  }

  begin(): Promise<AuthStep> {
    return Promise.resolve({ kind: 'redirect', url: '/', saved: {} });
  }

  complete(): Promise<AuthUser> {
    return Promise.resolve({ ...this.#user, groups: [] });
  }
}
