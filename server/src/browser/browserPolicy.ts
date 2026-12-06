import dns from 'node:dns';
import { isIP } from 'node:net';

const MAX_URL_LENGTH = 2_048;

function ipv4Number(host: string): number {
  return host.split('.').reduce((n, part) => ((n * 256) + Number(part)) >>> 0, 0);
}

function inV4Cidr(host: string, network: string, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipv4Number(host) & mask) === (ipv4Number(network) & mask);
}

function isPrivateV4(host: string): boolean {
  const blocked: Array<[string, number]> = [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ];
  return blocked.some(([network, prefix]) => inV4Cidr(host, network, prefix));
}

export function isNonPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateV4(address);
  if (version !== 6) return true;
  const host = address.toLowerCase().split('%')[0];
  // Browser navigation only accepts globally-routable unicast IPv6. This
  // intentionally rejects mapped, loopback, link-local, ULA, multicast,
  // documentation, transition and unspecified ranges.
  if (!host.startsWith('2') && !host.startsWith('3')) return true;
  const first = parseInt(host.split(':')[0] || '0', 16);
  if ((first & 0xe000) !== 0x2000) return true;
  return host.startsWith('2001:db8:') || host.startsWith('2001:0:') || host.startsWith('2002:') || host.startsWith('3fff:');
}

export async function validateBrowserUrl(input: unknown): Promise<string> {
  const raw = String(input ?? '').trim();
  if (!raw || raw.length > MAX_URL_LENGTH) throw new Error('URL invalide ou trop longue.');
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('URL invalide.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Seuls les protocoles http et https sont autorisés.');
  if (url.username || url.password) throw new Error('Les identifiants intégrés dans une URL sont interdits.');
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('Les hôtes locaux sont interdits.');
  }
  if (isIP(host)) {
    if (isNonPublicAddress(host)) throw new Error('Les adresses IP privées ou spéciales sont interdites.');
  } else {
    let records: Awaited<ReturnType<typeof dns.promises.lookup>>;
    try { records = await dns.promises.lookup(host, { all: true, verbatim: true }); }
    catch { throw new Error('Hôte introuvable ou non résolvable.'); }
    if (!records.length || records.some((record) => isNonPublicAddress(record.address))) {
      throw new Error('La destination résout vers une adresse IP privée ou spéciale.');
    }
  }
  return url.href;
}
