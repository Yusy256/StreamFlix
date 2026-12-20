import { signPlaybackTicket } from '../security/tokens.js';

export interface RewriteHlsOptions {
  manifestText: string;
  basePlaylistUrl: string;
  publicBaseUrl: string;
  userId: string;
  mediaId: string;
  ticketTtlSec: number;
  signingSecret: Buffer;
}

function makeProxiedHlsUrl(targetRaw: string, options: RewriteHlsOptions): string | null {
  let resolved: string;
  try {
    resolved = new URL(targetRaw, options.basePlaylistUrl).toString();
  } catch {
    return null;
  }
  if (!resolved.startsWith('https://')) return null;

  const ticket = signPlaybackTicket(
    {
      sub: options.userId,
      mediaId: options.mediaId,
      url: resolved,
      kind: 'hls',
    },
    options.ticketTtlSec,
    options.signingSecret
  );
  return `${options.publicBaseUrl}/api/stream/hls?ticket=${encodeURIComponent(ticket)}`;
}

/**
 * Rewrites HLS playlist segment links, variant playlists, and URI="..." tag attributes
 * (#EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA) to short-lived signed proxy URLs so clients
 * stay authorized without exposing raw upstream provider URLs or credentials.
 */
export function rewriteHlsManifest(options: RewriteHlsOptions): string {
  const lines = options.manifestText.split(/\r?\n/);
  const rewritten = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;

    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (match, rawUri: string) => {
        const proxied = makeProxiedHlsUrl(rawUri, options);
        return proxied ? `URI="${proxied}"` : match;
      });
    }

    const proxied = makeProxiedHlsUrl(trimmed, options);
    return proxied ?? line;
  });

  return rewritten.join('\n');
}
