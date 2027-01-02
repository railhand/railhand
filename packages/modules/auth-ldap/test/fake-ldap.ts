import type { LdapConnect, LdapConnection, LdapEntry } from '../src/connection.ts';

export interface FakeUser {
  dn: string;
  uid: string;
  password: string;
  cn?: string;
  mail?: string;
  /** DNs of the groups that the user is in, for `memberOf` filters. */
  memberOf?: string[];
}

export interface FakeGroup {
  cn: string;
  dn: string;
  members: string[];
  /** User names for `memberUid` filters. They are compared with letter case, like on a case-sensitive server. */
  memberUids?: string[];
}

export const SERVICE_DN = 'cn=svc-orch,ou=services,dc=yourcompany,dc=example';
export const SERVICE_PASSWORD = 'service-secret-value';

function unescapeFilter(text: string): string {
  return text.replace(/\\([0-9a-f]{2})/g, (_all, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

/** A small in-memory directory behind the `LdapConnect` seam. It records what the plugin does. */
export class FakeDirectory {
  users: FakeUser[] = [];
  groups: FakeGroup[] = [];
  readonly binds: string[] = [];
  readonly searches: { base: string; filter: string; attributes: string[] }[] = [];
  connections = 0;
  closed = 0;
  failConnect: Error | undefined;
  serviceAccepted = true;

  connect: LdapConnect = () => {
    if (this.failConnect !== undefined) throw this.failConnect;
    this.connections++;
    return this.makeConnection();
  };

  private makeConnection(): LdapConnection {
    return {
      bind: (dn, password) => {
        this.binds.push(dn);
        if (dn === SERVICE_DN) return Promise.resolve(this.serviceAccepted && password === SERVICE_PASSWORD);
        return Promise.resolve(this.users.some((user) => user.dn === dn && user.password === password && password !== ''));
      },
      search: (base, filter, attributes) => {
        this.searches.push({ base, filter, attributes });
        return Promise.resolve(this.answer(filter));
      },
      close: () => {
        this.closed++;
        return Promise.resolve();
      },
    };
  }

  private userEntry(user: FakeUser): LdapEntry {
    return { dn: user.dn, attributes: { uid: [user.uid], cn: user.cn === undefined ? [] : [user.cn], mail: user.mail === undefined ? [] : [user.mail] } };
  }

  private answer(filter: string): LdapEntry[] {
    // `(&(&(objectClass=user)(uid=<name>))(memberOf=<group DN>))` or `(&(uid=<name>)(memberOf=<group DN>))`,
    // also with the nested rule `memberOf:1.2.840.113556.1.4.1941:=`.
    const anded = /^\(&(?:\(&\(objectClass=user\)\(uid=([^)]*)\)\)|\(uid=([^)]*)\))\(memberOf(?::1\.2\.840\.113556\.1\.4\.1941:)?=([^)]*)\)\)$/.exec(filter);
    const andedName = anded?.[1] ?? anded?.[2];
    if (andedName !== undefined && anded?.[3] !== undefined) {
      const name = unescapeFilter(andedName).toLowerCase();
      const group = unescapeFilter(anded[3]).toLowerCase();
      return this.users
        .filter((user) => user.uid.toLowerCase() === name && (user.memberOf ?? []).some((dn) => dn.toLowerCase() === group))
        .map((user) => this.userEntry(user));
    }
    const uid = /^\(uid=(.*)\)$/.exec(filter);
    if (uid?.[1] !== undefined) {
      const wanted = unescapeFilter(uid[1]).toLowerCase();
      return this.users
        .filter((user) => user.uid.toLowerCase() === wanted)
        .map((user) => this.userEntry(user));
    }
    // `(|(uid=<name>)(mail=<name>))`: one entry that the user can name in two ways.
    const either = /^\(\|\(uid=([^)]*)\)\(mail=[^)]*\)\)$/.exec(filter);
    if (either?.[1] !== undefined) {
      const wanted = unescapeFilter(either[1]).toLowerCase();
      return this.users.filter((user) => user.uid.toLowerCase() === wanted || user.mail?.toLowerCase() === wanted).map((user) => this.userEntry(user));
    }
    const memberUid = /^\(memberUid=(.*)\)$/.exec(filter);
    if (memberUid?.[1] !== undefined) {
      const wanted = unescapeFilter(memberUid[1]);
      return this.groups.filter((group) => group.memberUids?.includes(wanted)).map((group) => this.groupEntry(group));
    }
    const member = /member=(.*)\)\)$/.exec(filter);
    const dn = member?.[1] === undefined ? '' : unescapeFilter(member[1]);
    return this.groups.filter((group) => group.members.includes(dn)).map((group) => this.groupEntry(group));
  }

  private groupEntry(group: FakeGroup): LdapEntry {
    return { dn: group.dn, attributes: { cn: [group.cn] } };
  }
}

export const ALICE: FakeUser = { dn: 'uid=alice,ou=people,dc=yourcompany,dc=example', uid: 'alice', password: 'alice-password-123', cn: 'Alice Example', mail: 'alice@yourcompany.example' };
export const BOB: FakeUser = { dn: 'uid=bob,ou=people,dc=yourcompany,dc=example', uid: 'bob', password: 'bob-password-456' };

export function sampleDirectory(): FakeDirectory {
  const directory = new FakeDirectory();
  directory.users = [ALICE, BOB];
  directory.groups = [
    { cn: 'orch-users', dn: 'cn=orch-users,ou=groups,dc=yourcompany,dc=example', members: [ALICE.dn] },
    { cn: 'staff', dn: 'cn=staff,ou=groups,dc=yourcompany,dc=example', members: [ALICE.dn, BOB.dn] },
  ];
  return directory;
}
