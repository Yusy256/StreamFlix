import dns from 'dns/promises';
import net from 'net';

const MAX_REDIRECT_HOPS = 3;

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7);
    if (net.isIPv4(mapped)) return isPrivateOrReservedIp(mapped);
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // Carrier-grade NAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // Unique local
    if (normalized.startsWith('fe80:')) return true; // Link-local
    if (normalized.startsWith('ff')) return true; // Multicast
    return false;
  }

  return true;
}

export function isHostAllowlisted(hostname: string, allowlist: string[]): boolean {
  if (allowlist.length === 0) return false;
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return allowlist.some((entry) => {
    const allowed = entry.toLowerCase().replace(/^\.+|\.+$/g, '');
    return allowed.length > 0 && (host === allowed || host.endsWith(`.${allowed}`));
  });
}

export async function validateOutboundMediaUrl(
  rawUrl: string,
  allowedMediaHosts: string[]
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid media URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS media URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in media URLs are forbidden.');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Media host is not allowed.');
  }
  if (net.isIP(host) !== 0) {
    throw new Error('Direct IP media URLs are not permitted.');
  }
  if (!isHostAllowlisted(host, allowedMediaHosts)) {
    throw new Error('Media host is not in ALLOWED_MEDIA_HOSTS.');
  }

  // DNS check prevents hostnames resolving to loopback or private networks (DNS rebinding guard)
  const resolved = await dns.lookup(host, { all: true });
  if (resolved.length === 0) {
    throw new Error('Unable to resolve media host.');
  }
  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Media host resolves to a restricted network address.');
    }
  }

  return parsed;
}

export interface SafeFetchOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs: number;
  allowedMediaHosts: string[];
  method?: 'GET' | 'HEAD';
}

export async function safeMediaFetch(
  initialUrl: string,
  options: SafeFetchOptions
): Promise<{ response: Response; finalUrl: URL }> {
  let currentUrl = await validateOutboundMediaUrl(initialUrl, options.allowedMediaHosts);
  let activeHeaders = options.headers ? { ...options.headers } : undefined;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
    const combinedSignal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    const response = await fetch(currentUrl.toString(), {
      method: options.method ?? 'GET',
      headers: activeHeaders,
      redirect: 'manual',
      signal: combinedSignal,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      response.body?.cancel().catch(() => {});
      if (!location || hop === MAX_REDIRECT_HOPS) {
        throw new Error('Invalid or excessive upstream redirect.');
      }
      const prevOrigin = currentUrl.origin;
      const nextRaw = new URL(location, currentUrl).toString();
      currentUrl = await validateOutboundMediaUrl(nextRaw, options.allowedMediaHosts);
      if (activeHeaders && currentUrl.origin !== prevOrigin) {
        delete activeHeaders.Authorization;
        delete activeHeaders.authorization;
      }
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Too many upstream redirects.');
}
