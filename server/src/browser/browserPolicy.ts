import dns from 'node:dns';
import { isIP } from 'node:net';

const MAX_URL_LENGTH = 2_048;

function ipv4Number(host: string): number {
  return host.split('.').reduce((n, part) => ((n * 256) + Number(part)) >>> 0, 0);
}

function isPrivateV4(host: string): boolean {
  const n = ipv4Number(host);
  const a = n >>> 24;
  const b = (n >>> 16) & 255;
  const c = (n >>> 8) & 255;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 0 || b === 168) )
    || (a === 192 && b === 0 && c === 2)
    || (a === 198 && (b === 18 || b === 19 || b === 51))
    || (a === 203 && b === 0 && c === 113);
}

export function isNonPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateV4(address);
  if (version !== 6) return true;
  const host = address.toLowerCase().split('%')[0];
  // Browser navigation only accepts globally-routable unicast IPv6. This
  // intentionally rejects mapped, loopback, link-local, ULA, multicast,
  // documentation, transition and unspecified ranges.
  if (!host.startsWith('2')) return true;
  const first = parseInt(host.split(':')[0] || '0', 16);
  if ((first & 0xe000) !== 0x2000) return true;
  return host.startsWith('2001:db8:') || host.startsWith('2001:0:') || host.startsWith('2002:');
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
  url.hash = url.hash; // Preserve fragment while returning normalized URL.
  return url.href;
}
