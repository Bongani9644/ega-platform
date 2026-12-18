import { NextResponse } from 'next/server';
import { apiFetch } from '@/lib/api';

/** Funding outcomes as CSV, fetched through the API as the signed-in user. */
export async function GET(_: Request, { params }: { params: Promise<{ orgId: string; oppId: string }> }) {
  const { orgId, oppId } = await params;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(orgId) || !uuid.test(oppId)) return new NextResponse('Not found', { status: 404 });
  const res = await apiFetch(`/v1/funding/opportunities/${oppId}/pipeline.csv`, { orgId });
  if (!res.ok) return new NextResponse('This export is not available.', { status: res.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  return new NextResponse(await res.text(), {
    status: 200,
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="funding-outcomes-${new Date().toISOString().slice(0, 10)}.csv"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' },
  });
}
