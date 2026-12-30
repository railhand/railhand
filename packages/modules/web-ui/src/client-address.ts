import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';

const MAPPED_IPV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/;

/** The same address in one form: no spaces, lower case, and an IPv4 address mapped into IPv6 as IPv4. */
function normalize(address: string): string {
  const text = address.trim().toLowerCase();
  return MAPPED_IPV4.exec(text)?.[1] ?? text;
}

function typeOf(address: string): 'ipv4' | 'ipv6' {
  return isIP(address) === 6 ? 'ipv6' : 'ipv4';
}

/** A test for "is this address a listed proxy". It compares addresses, not texts, so every IPv6 form of a proxy matches. */
function proxyCheck(trustedProxies: readonly string[]): (address: string) => boolean {
  const list = new BlockList();
  for (const proxy of trustedProxies.map(normalize)) list.addAddress(proxy, typeOf(proxy));
  return (address) => isIP(address) !== 0 && list.check(address, typeOf(address));
}

/**
 * The address of the client of a request (AC-1705.4).
 * `X-Forwarded-For` counts only when the socket address is in `trustedProxies`. The list is read from the right,
 * because each proxy adds the address that it saw at the end. The first entry that is not a listed proxy is the client.
 * The entries on the left can be written by the client, so they are not used. When the header has no usable entry
 * the socket address is the answer.
 */
export function clientAddress(socketAddress: string | undefined, forwardedFor: string | undefined, trustedProxies: readonly string[]): string | undefined {
  if (socketAddress === undefined) return undefined;
  const isProxy = proxyCheck(trustedProxies);
  if (forwardedFor === undefined || !isProxy(normalize(socketAddress))) return socketAddress;
  const entries = forwardedFor.split(',').map(normalize);
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index] ?? '';
    if (isProxy(entry)) continue;
    return isIP(entry) === 0 ? socketAddress : entry;
  }
  return socketAddress;
}

/** The address of the client of a request, with the proxies of the config. */
export function addressOf(req: IncomingMessage, trustedProxies: readonly string[] | undefined): string | undefined {
  const header = req.headers['x-forwarded-for'];
  return clientAddress(req.socket.remoteAddress, typeof header === 'string' ? header : undefined, trustedProxies ?? []);
}
