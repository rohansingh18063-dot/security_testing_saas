import { Resolver } from 'node:dns/promises';
import type { DnsPort, ResolvedAddress } from './target-validator';

/**
 * Real DnsPort using node:dns. Uses resolve4/resolve6 (actual DNS queries, not getaddrinfo), so /etc/hosts entries
 * and OS name-service tricks cannot make an internal address look public or vice versa.
 * TODO(pin on first install): if the deployment uses a split-horizon resolver, set LIVE_DNS_SERVERS to public
 * resolvers so internal zones are not visible to the verifier (setServers format "ip" or "ip:port").
 */
export class NodeDnsPort implements DnsPort {
  private readonly resolver = new Resolver({ timeout: 3000, tries: 2 });

  constructor(servers?: string[]) {
    if (servers && servers.length > 0) this.resolver.setServers(servers);
  }

  async resolveAddresses(host: string): Promise<ResolvedAddress[]> {
    const [v4, v6] = await Promise.all([
      this.resolver.resolve4(host).catch(noData),
      this.resolver.resolve6(host).catch(noData),
    ]);
    return [
      ...v4.map((address): ResolvedAddress => ({ address, family: 4 })),
      ...v6.map((address): ResolvedAddress => ({ address, family: 6 })),
    ];
  }

  async resolveTxt(name: string): Promise<string[]> {
    const records = await this.resolver.resolveTxt(name).catch(noData2);
    return records.map((chunks) => chunks.join('')); // a TXT record may be split into 255-byte chunks
  }
}

// "No such record" is an empty answer, not an error. Anything else (timeout, SERVFAIL) rethrows so callers fail closed.
function noData(err: NodeJS.ErrnoException): string[] {
  if (err.code === 'ENODATA' || err.code === 'ENOTFOUND') return [];
  throw err;
}
function noData2(err: NodeJS.ErrnoException): string[][] {
  if (err.code === 'ENODATA' || err.code === 'ENOTFOUND') return [];
  throw err;
}
