import { NextResponse } from 'next/server';
import { apiFetch } from '@/lib/api';

/** The impact report as CSV, fetched through the API as the signed-in user. Access is checked by the API. */
export async function GET(req: Request, { params }: { params: Promise<{ orgId: string; programmeId: string }> }) {
  const { orgId, programmeId } = await params;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(orgId) || !uuid.test(programmeId)) return new NextResponse('Not found', { status: 404 });
  const incoming = new URL(req.url).searchParams;
  const qs = new URLSearchParams();
  for (const k of ['from', 'to', 'evidence', 'edifFrom', 'edifTo']) {
    const v = incoming.get(k);
    if (v) qs.set(k, v);
  }
  const res = await apiFetch(`/v1/programmes/${programmeId}/impact.csv?${qs}`, { orgId });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    return new NextResponse(data?.error?.message ?? 'This report is not available.', { status: res.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(await res.text(), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="impact-report-${date}.csv"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
