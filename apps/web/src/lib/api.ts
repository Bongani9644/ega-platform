import 'server-only';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { config } from './config';
import { readSession } from './session';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  formData?: FormData;
  /** The organisation workspace to act in (sent as X-Org-Id). */
  orgId?: string;
}

async function currentPath() {
  return (await headers()).get('x-ega-path') ?? '/app';
}

/** Raw call to the EGA API as the signed-in user. */
export async function apiFetch(path: string, opts: ApiOptions = {}): Promise<Response> {
  const session = await readSession(await cookies());
  if (!session) redirect(`/auth/login?returnTo=${encodeURIComponent(await currentPath())}`);
  const h: Record<string, string> = { Authorization: `Bearer ${session.accessToken}` };
  if (opts.orgId) h['X-Org-Id'] = opts.orgId;
  let body: BodyInit | undefined;
  if (opts.formData) body = opts.formData;
  else if (opts.body !== undefined) {
    h['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${config.apiUrl}${path}`, { method: opts.method ?? 'GET', headers: h, body, cache: 'no-store' });
  if (res.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(await currentPath())}`);
  return res;
}

/** JSON call to the EGA API. Throws ApiError with the API's error code and plain-language message. */
export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const res = await apiFetch(path, opts);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'error', e.message ?? 'Something went wrong. Try again.', e.details);
  }
  return data as T;
}

export async function currentUser() {
  return (await readSession(await cookies()))?.user ?? null;
}
