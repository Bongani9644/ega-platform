import 'server-only';

/**
 * A small fixed-window limit for the web server's own routes (sign-in starts and callbacks), per
 * visitor address. Each web server instance counts separately. The identity provider applies its
 * own protection against password guessing (Keycloak brute-force detection).
 */
const windows = new Map<string, { start: number; count: number }>();

export function allow(key: string, limit: number, windowMs: number): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 50_000) for (const [k, v] of windows) if (now - v.start > windowMs) windows.delete(k);
    return { ok: true, retryAfter: 0 };
  }
  w.count++;
  return { ok: w.count <= limit, retryAfter: Math.ceil((w.start + windowMs - now) / 1000) };
}

export function clientAddress(headers: Headers): string {
  // Behind a trusted load balancer the first forwarded address is the visitor's.
  const fwd = process.env.TRUST_PROXY === 'true' ? headers.get('x-forwarded-for')?.split(',')[0]?.trim() : undefined;
  return fwd || headers.get('x-real-ip') || 'local';
}
