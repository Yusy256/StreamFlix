export interface Env {
  ORIGIN_API_URL: string;
  ALLOWED_ORIGINS: string;
}

const FORWARD_REQUEST_HEADERS = [
  'authorization',
  'content-type',
  'range',
  'accept',
  'origin',
  'x-client-platform',
  'x-request-id',
];

function getAllowedOrigins(env: Env): Set<string> {
  return new Set(
    (env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const incomingUrl = new URL(request.url);
    const origin = request.headers.get('origin') || '';
    const allowed = getAllowedOrigins(env);

    if (origin && !allowed.has(origin)) {
      return new Response(JSON.stringify({ error: 'Origin not permitted.' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (request.method === 'OPTIONS') {
      const preflightHeaders = new Headers({
        'access-control-allow-methods': 'GET,HEAD,POST,OPTIONS',
        'access-control-allow-headers':
          'Authorization,Content-Type,Range,X-Client-Platform,X-Request-Id',
        'access-control-max-age': '600',
        vary: 'Origin',
      });
      if (origin) preflightHeaders.set('access-control-allow-origin', origin);
      return new Response(null, { status: 204, headers: preflightHeaders });
    }

    if (!env.ORIGIN_API_URL) {
      return new Response(JSON.stringify({ error: 'ORIGIN_API_URL is not configured.' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }

    const targetUrl = new URL(incomingUrl.pathname + incomingUrl.search, env.ORIGIN_API_URL);
    const headers = new Headers();
    for (const name of FORWARD_REQUEST_HEADERS) {
      const val = request.headers.get(name);
      if (val) headers.set(name, val);
    }
    const cfIp = request.headers.get('cf-connecting-ip');
    if (cfIp) headers.set('cf-connecting-ip', cfIp);

    const upstream = await fetch(targetUrl.toString(), {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
    });

    const responseHeaders = new Headers(upstream.headers);
    if (origin && allowed.has(origin)) {
      responseHeaders.set('access-control-allow-origin', origin);
      responseHeaders.set('vary', 'Origin');
    }
    // Prevent Cloudflare from publicly caching authenticated stream segments
    if (incomingUrl.pathname.startsWith('/api/stream/')) {
      responseHeaders.set('cache-control', 'private, no-store, no-transform');
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  },
};
