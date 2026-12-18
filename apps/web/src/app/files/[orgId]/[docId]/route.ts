import { NextResponse } from 'next/server';
import { apiFetch } from '@/lib/api';

/** Downloads a document through the API, as the signed-in user in the given workspace. Access is checked and logged by the API. */
export async function GET(_: Request, { params }: { params: Promise<{ orgId: string; docId: string }> }) {
  const { orgId, docId } = await params;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(orgId) || !uuid.test(docId)) return new NextResponse('Not found', { status: 404 });
  const res = await apiFetch(`/v1/documents/${docId}/download`, { orgId });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    return new NextResponse(data?.error?.message ?? 'This document is not available.', { status: res.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const headers = new Headers();
  for (const h of ['content-type', 'content-length', 'content-disposition']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cache-Control', 'private, no-store');
  return new NextResponse(res.body, { status: 200, headers });
}
