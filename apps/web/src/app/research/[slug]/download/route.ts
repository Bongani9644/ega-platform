import { NextResponse } from 'next/server';
import { config } from '@/lib/config';

/** Public download of a published research PDF, passed through from the API. */
export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return new NextResponse('Not found', { status: 404 });
  const res = await fetch(`${config.apiUrl}/v1/public/content/${slug}/file`, { cache: 'no-store' });
  if (!res.ok) return new NextResponse('This file is not available.', { status: res.status === 404 ? 404 : 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  const headers = new Headers();
  for (const h of ['content-type', 'content-length', 'content-disposition']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cache-Control', 'public, max-age=300');
  return new NextResponse(res.body, { status: 200, headers });
}
