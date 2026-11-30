import { OrchError, type AuthProvider, type AuthRequest, type AuthStep, type AuthUser } from '@railhand/core-api';

/** The text of an error that is not meant for people. */
export const LEAK_TEXT = 'connect ECONNREFUSED ldap.internal:636';

/** A login form provider (kind `form`). The only good login is user `anna` with password `secret-pw`. */
export class FormAuth implements AuthProvider {
  readonly id = 'ldap';
  readonly kind = 'form';
  readonly requests: AuthRequest[] = [];

  begin(): Promise<AuthStep> {
    return Promise.resolve({
      kind: 'form',
      fields: [
        { name: 'username', label: 'User <name>', type: 'text' },
        { name: 'password', label: 'Password', type: 'password' },
      ],
      saved: { nonce: 'n-1' },
    });
  }

  complete(req: AuthRequest, saved: Record<string, string>): Promise<AuthUser> {
    this.requests.push(req);
    if (saved.nonce !== 'n-1' || req.form.username !== 'anna' || req.form.password !== 'secret-pw') {
      return Promise.reject(new OrchError('permanent', 'Wrong user name or password', { system: 'ldap' }));
    }
    return Promise.resolve({ id: 'anna', name: 'Anna Example', email: 'anna@yourcompany.example', groups: ['orch-users'] });
  }
}

/** A form provider whose login fails with a plain `Error` that is not an `OrchError`. */
export class BrokenFormAuth extends FormAuth {
  override complete(): Promise<AuthUser> {
    return Promise.reject(new Error(LEAK_TEXT));
  }
}

/** A redirect provider (kind `redirect`). The callback needs `code=good` and the saved `state`. */
export class RedirectAuth implements AuthProvider {
  readonly id = 'oidc';
  readonly kind = 'redirect';

  begin(): Promise<AuthStep> {
    return Promise.resolve({ kind: 'redirect', url: 'https://idp.yourcompany.example/authorize?state=s-1', saved: { state: 's-1' } });
  }

  complete(req: AuthRequest, saved: Record<string, string>): Promise<AuthUser> {
    if (req.query.code !== 'good' || req.query.state !== saved.state) return Promise.reject(new OrchError('permanent', 'Access denied', { system: 'oidc' }));
    return Promise.resolve({ id: 'ben', name: 'Ben Example', groups: [] });
  }
}

/** A redirect provider whose callback fails with a plain `Error` that is not an `OrchError`. */
export class BrokenRedirectAuth extends RedirectAuth {
  override complete(): Promise<AuthUser> {
    return Promise.reject(new Error(LEAK_TEXT));
  }
}
