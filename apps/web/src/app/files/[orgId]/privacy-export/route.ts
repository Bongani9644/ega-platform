import { NextResponse } from 'next/server';
import { apiFetch } from '@/lib/api';

/** Downloads everything held about the organisation (?scope=organisation) or the signed-in person (?scope=me), as JSON. */
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) return new NextResponse('Not found', { status: 404 });
  const me = new URL(req.url).searchParams.get('scope') === 'me';
  const res = await apiFetch(me ? '/v1/privacy/export/me' : '/v1/privacy/export', me ? {} : { orgId });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    return new NextResponse(data?.error?.message ?? 'This download is not available.', { status: res.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(await res.text(), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="ega-connect-${me ? 'my-data' : 'organisation-data'}-${date}.json"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
