import 'server-only';
import { config } from './config';

/** Public API calls (no sign-in). Not cached, so a newly published or closed opportunity shows at once. */
export async function publicGet<T>(path: string): Promise<T | null> {
  const res = await fetch(`${config.apiUrl}${path}`, { cache: 'no-store' });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`public api ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}
